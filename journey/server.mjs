// Doorway "live journey": a full-screen, self-running demo page for the stage and the video.
// Everything on the page comes from running the real code:
//   - its own MCP runtime, plain café site, Doorway café site and owner dashboard, spawned on
//     spare ports with a fresh temp data dir (so every run starts at DW-0001, runtime/data untouched)
//   - agent/demo.mjs before|after, scanner/scan.mjs --json, and the Mesh scheduler, streamed to the
//     page as Server-Sent Events over a POST response.
//
//   node journey/server.mjs                     # brain: local Gemma (llama-server on 8081)
//   node --env-file=.env journey/server.mjs     # brain: Gemini, if .env sets GEMINI_API_KEY
//   open http://127.0.0.1:8100
//
// Node built-ins only. Listens on 127.0.0.1 only.
import { createServer, request as httpRequest } from "node:http";
import { createServer as createNetServer } from "node:net";
import { spawn } from "node:child_process";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const ROOT = here("../");
const HOST = "127.0.0.1";
const num = (name, def) => Number(process.env[name] || def);
const PORTS = {
  journey: num("JOURNEY_PORT", 8100),
  mcp: num("JOURNEY_MCP_PORT", 8788),
  site: num("JOURNEY_SITE_PORT", 8093),
  doorwaySite: num("JOURNEY_DOORWAY_SITE_PORT", 8094),
  dashboard: num("JOURNEY_DASHBOARD_PORT", 8098),
};
// The user's own running demo (and local Gemma). Never bind or stop these.
const RESERVED = new Set([8081, 8090, 8092, 8095, 8787]);
for (const [k, p] of Object.entries(PORTS)) {
  if (RESERVED.has(p)) { console.error(`journey: port ${p} (${k}) is reserved for the main demo; pick another`); process.exit(2); }
}
const MESH_BACKENDS = process.env.JOURNEY_MESH_BACKENDS || "m5=http://127.0.0.1:8081,m4-offline=http://127.0.0.1:8099";
// Same rule as agent/demo.mjs. Only the label is ever shown, never a key.
const BRAIN = process.env.AGENT_BRAIN || (process.env.GEMINI_API_KEY ? "gemini" : "local");
const MCP_URL = `http://${HOST}:${PORTS.mcp}/mcp`;
const url = (port, path = "/") => `http://${HOST}:${port}${path}`;

// Secret-looking env values must never reach the page or the console, even inside an error message.
const SECRETS = Object.entries(process.env)
  .filter(([k, v]) => /KEY|TOKEN|SECRET|PASSWORD|PASS/i.test(k) && v && v.length >= 6).map(([, v]) => v);
const redact = (s) => SECRETS.reduce((t, v) => t.split(v).join("[redacted]"), String(s));
const stripAnsi = (s) => s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");

// ---------------------------------------------------------------- stage (child servers)
const SERVICES = [
  { name: "mcp", label: "Doorway MCP runtime", port: PORTS.mcp, path: "/mcp", script: "runtime/mcp-server.mjs",
    env: (d) => ({ DOORWAY_PORT: String(PORTS.mcp), DOORWAY_DATA_DIR: d }) },
  { name: "site", label: "Café site (plain)", port: PORTS.site, path: "/", script: "demo/serve-site.mjs",
    env: () => ({ SITE_PORT: String(PORTS.site), DOORWAY: "" }) },
  { name: "doorwaySite", label: "Café site (Doorway on)", port: PORTS.doorwaySite, path: "/", script: "demo/serve-site.mjs",
    env: () => ({ SITE_PORT: String(PORTS.doorwaySite), DOORWAY: "1", DOORWAY_MCP_URL: MCP_URL }) },
  { name: "dashboard", label: "Owner dashboard", port: PORTS.dashboard, path: "/api/state", script: "dashboard/server.mjs",
    env: (d) => ({ DASHBOARD_PORT: String(PORTS.dashboard), DOORWAY_DATA_DIR: d }) },
];

const stage = { runId: 0, dataDir: null, children: new Map(), logs: new Map(), ready: false, error: null, startedAt: null };
const jobs = new Set(); // running tool processes (agent, scanner, mesh)
let stageOp = Promise.resolve();

function portFree(port) {
  return new Promise((resolve) => {
    const s = createNetServer().once("error", () => resolve(false))
      .once("listening", () => s.close(() => resolve(true))).listen(port, HOST);
  });
}
function probe(port, path) {
  return new Promise((resolve) => {
    const req = httpRequest({ host: HOST, port, path, method: "GET", timeout: 1000 }, (res) => { res.resume(); resolve(true); });
    req.on("error", () => resolve(false));
    req.on("timeout", () => { req.destroy(); resolve(false); });
    req.end();
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function remember(name, chunk) {
  const lines = stage.logs.get(name) || [];
  for (const l of stripAnsi(String(chunk)).split("\n")) if (l.trim()) lines.push(l);
  stage.logs.set(name, lines.slice(-20));
}

async function startStage() {
  stage.ready = false; stage.error = null;
  stage.runId += 1;
  stage.dataDir = await mkdtemp(join(tmpdir(), "doorway-journey-"));
  stage.logs = new Map();
  for (const s of SERVICES) {
    if (!(await portFree(s.port))) throw new Error(`Port ${s.port} (${s.label}) is already in use. Stop whatever is on it, then press Reset.`);
  }
  for (const s of SERVICES) {
    const child = spawn(process.execPath, [join(ROOT, s.script)], {
      cwd: ROOT, env: { ...process.env, ...s.env(stage.dataDir) }, stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", (c) => remember(s.name, c));
    child.stderr.on("data", (c) => remember(s.name, c));
    child.on("exit", (code, sig) => {
      if (stage.children.get(s.name) === child) {
        stage.children.delete(s.name);
        if (!child.stopping) { stage.ready = false; stage.error = `${s.label} stopped unexpectedly (${sig || `exit ${code}`}). Press Reset.`; }
      }
    });
    stage.children.set(s.name, child);
  }
  const deadline = Date.now() + 15000;
  for (const s of SERVICES) {
    while (!(await probe(s.port, s.path))) {
      if (!stage.children.has(s.name)) throw new Error(`${s.label} failed to start: ${redact((stage.logs.get(s.name) || []).slice(-3).join(" | ")) || "no output"}`);
      if (Date.now() > deadline) throw new Error(`${s.label} did not answer on port ${s.port} within 15 s`);
      await sleep(150);
    }
  }
  stage.ready = true;
  stage.startedAt = new Date().toISOString();
  console.log(`journey: stage #${stage.runId} ready (mcp ${PORTS.mcp}, sites ${PORTS.site}/${PORTS.doorwaySite}, dashboard ${PORTS.dashboard}; fresh temp data dir)`);
}

async function stopStage() {
  for (const j of jobs) j.kill("SIGTERM");
  const waits = [];
  for (const [, child] of stage.children) {
    child.stopping = true;
    waits.push(new Promise((r) => { if (child.exitCode !== null || child.signalCode) return r(); child.once("exit", r); }));
    child.kill("SIGTERM");
    setTimeout(() => { if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL"); }, 2000).unref();
  }
  await Promise.all(waits);
  stage.children.clear();
  stage.ready = false;
  for (const s of SERVICES) { for (let i = 0; i < 40 && !(await portFree(s.port)); i++) await sleep(50); }
  if (stage.dataDir) { await rm(stage.dataDir, { recursive: true, force: true }).catch(() => {}); stage.dataDir = null; }
}

function resetStage() {
  stageOp = stageOp.catch(() => {}).then(async () => {
    await stopStage();
    try { await startStage(); }
    catch (e) { stage.error = redact(e.message); stage.ready = false; console.error(`journey: ${stage.error}`); }
  });
  return stageOp;
}

function killAllSync() {
  for (const j of jobs) { try { j.kill("SIGTERM"); } catch {} }
  for (const [, c] of stage.children) { try { c.stopping = true; c.kill("SIGTERM"); } catch {} }
  if (stage.dataDir) { try { rmSync(stage.dataDir, { recursive: true, force: true }); } catch {} }
}
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => { killAllSync(); process.exit(0); });
process.on("exit", killAllSync);

// ---------------------------------------------------------------- the request the customer types
// Same rule as agent/demo.mjs: after 19:30 in Lahore, "tonight at 8pm" has passed, so ask for tomorrow.
function customerRequest() {
  const k = new Date(Date.now() + 5 * 3600_000);
  const when = k.getUTCHours() * 60 + k.getUTCMinutes() < 19 * 60 + 30 ? "tonight" : "tomorrow";
  return `Book a table for 4 at Café Lahore Brew ${when} at 8pm under the name Hamza.`;
}

// ---------------------------------------------------------------- jobs streamed as SSE
function sse(res) {
  res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" });
  return (event, data) => { if (!res.writableEnded) res.write(`event: ${event}\ndata: ${redact(JSON.stringify(data))}\n\n`); };
}

// Runs a command, calls onLine for each stdout line (ANSI stripped), resolves with { code, stdout, stderr }.
// Killed if the page goes away (res "close": req has already closed once its body was read) or after timeoutMs.
function runProcess(cmd, args, env, onLine, res, timeoutMs) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    jobs.add(child);
    let buf = "", stdout = "", stderr = "", timedOut = false;
    const aborted = () => { if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM"); };
    res.on("close", aborted);
    const timer = setTimeout(() => { timedOut = true; aborted(); }, timeoutMs);
    child.stdout.on("data", (c) => {
      const s = stripAnsi(String(c)); stdout += s; buf += s;
      let i; while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); onLine(line); }
    });
    child.stderr.on("data", (c) => { stderr += stripAnsi(String(c)); });
    child.on("error", (e) => { stderr += e.message; });
    child.on("close", (code, signal) => {
      jobs.delete(child); res.off("close", aborted); clearTimeout(timer);
      if (buf) onLine(buf);
      if (timedOut) stderr += `\nTimed out after ${timeoutMs / 1000} s and was stopped.`;
      resolve({ code: code ?? (signal ? 1 : 0), signal, stdout, stderr, timedOut });
    });
  });
}
const tail = (s, n = 4) => s.trim().split("\n").filter(Boolean).slice(-n).join("\n");

async function jobAgent(mode, body, res, send) {
  const request = String(body.request || customerRequest()).slice(0, 300);
  const env = {
    SITE_URL: url(mode === "after" ? PORTS.doorwaySite : PORTS.site),
    DOORWAY_URL: MCP_URL,
  };
  send("start", { job: `agent-${mode}`, command: `node agent/demo.mjs ${mode} "<request>"`, site: env.SITE_URL });
  const summary = { mode, brain: null, request: null, tools: [], calls: [], answer: null, elapsed: null, confirmation: null, notes: [] };
  let inAnswer = false, answer = [];
  const flushAnswer = () => { if (inAnswer) { summary.answer = answer.join("\n").trim(); send("answer", { text: summary.answer }); inAnswer = false; } };
  const onLine = (line) => {
    let m;
    send("line", { text: line });
    if ((m = line.match(/^\((\d+(?:\.\d+)?)s\)\s*$/))) { flushAnswer(); summary.elapsed = Number(m[1]); return send("elapsed", { seconds: summary.elapsed }); }
    if (inAnswer) { answer.push(line); return; }
    if ((m = line.match(/^Doorway demo — (\S+)\s+\(brain: ([^)]+)\)/))) { summary.brain = m[2]; return send("brain", { brain: m[2], mode: m[1] }); }
    if ((m = line.match(/^User: (.*)$/))) { summary.request = m[1]; return send("user", { text: m[1] }); }
    if ((m = line.match(/^Doorway found (\d+) agent tools: (.*)$/))) {
      summary.tools = m[2].split(",").map((s) => s.trim()).filter(Boolean);
      return send("tools", { count: Number(m[1]), names: summary.tools });
    }
    if ((m = line.match(/^🔧 (\S+)\s?(.*)$/))) {
      let args = m[2]; try { args = JSON.parse(m[2] || "{}"); } catch { /* show as text */ }
      summary.calls.push({ name: m[1], args, result: null, ok: null });
      return send("call", { name: m[1], args });
    }
    if ((m = line.match(/^\s+↳ (error: )?(.*)$/))) {
      const call = summary.calls.at(-1);
      const ok = !m[1];
      if (call) { call.result = m[2]; call.ok = ok; }
      const conf = m[2].match(/"confirmation":"(DW-\d+)"/);
      if (conf && call?.name === "book_table" && /"booked":true/.test(m[2])) summary.confirmation = conf[1];
      return send("result", { name: call?.name || null, ok, text: m[2], confirmation: conf ? conf[1] : null });
    }
    if ((m = line.match(/^Assistant: ?(.*)$/))) { inAnswer = true; answer = [m[1]]; return; }
    if ((m = line.match(/^\s+\((.*)\)\s*$/))) { summary.notes.push(m[1]); return send("note", { text: m[1] }); }
  };
  const r = await runProcess(process.execPath, [join(ROOT, "agent/demo.mjs"), mode, request], env, onLine, res, 150_000);
  flushAnswer();
  if (r.code !== 0 || !summary.answer) {
    return send("error", { message: r.timedOut ? "The agent run timed out." : `The agent run failed (exit ${r.code}${r.signal ? `, ${r.signal}` : ""}).`, detail: tail(r.stderr) || tail(r.stdout) });
  }
  if (mode === "after") {
    // Check the owner's side: does the dashboard (reading the same temp data dir) show the booking?
    try {
      const state = JSON.parse(await (await fetch(url(PORTS.dashboard, "/api/state"))).text());
      summary.dashboard = { ids: state.bookings.map((b) => b.id), bookings_total: state.stats?.bookings_total ?? null,
        agent_visits: state.stats?.agent_visits ?? null, has_confirmation: !!summary.confirmation && state.bookings.some((b) => b.id === summary.confirmation) };
    } catch (e) { summary.dashboard = { error: `dashboard check failed: ${e.message}` }; }
  }
  send("done", { ok: true, summary });
}

async function jobScan(which, res, send) {
  const target = url(which === "doorway" ? PORTS.doorwaySite : PORTS.site);
  send("start", { job: `scan-${which}`, command: `node scanner/scan.mjs ${target} --json`, target });
  const r = await runProcess(process.execPath, [join(ROOT, "scanner/scan.mjs"), target, "--json"], {}, () => {}, res, 60_000);
  let result = null;
  try { result = JSON.parse(r.stdout); } catch { /* reported below */ }
  if (!result || result.error || r.code !== 0) {
    return send("error", { message: `The scanner failed (exit ${r.code}).`, detail: result?.error || tail(r.stderr) || tail(r.stdout) });
  }
  const { url: scanned, score, grade, categories, mcp, humanOnlyChannels, fixes } = result;
  send("done", { ok: true, summary: { url: scanned, score, grade, mcp, humanOnlyChannels, fixes,
    categories: categories.map((c) => ({ name: c.name, score: c.score, max: c.max,
      checks: c.checks.map((k) => ({ label: k.label, points: k.points, earned: k.earned, pass: k.pass, detail: k.detail })) })) } });
}

async function jobMesh(res, send) {
  send("start", { job: "mesh", command: "python3 journey/mesh_trace.py   (imports mesh/poc/scheduler.py, calls its ask())" });
  const events = [];
  const onLine = (line) => {
    let ev; try { ev = JSON.parse(line); } catch { return; }
    events.push(ev); send("mesh", ev);
  };
  const r = await runProcess("python3", [join(ROOT, "journey/mesh_trace.py")],
    { MESH_BACKENDS, MESH_MAX_TOKENS: process.env.MESH_MAX_TOKENS || "80" }, onLine, res, 120_000);
  const summary = events.find((e) => e.type === "summary");
  if (!summary) return send("error", { message: `The mesh run failed (exit ${r.code}).`, detail: tail(r.stderr) });
  send("done", { ok: summary.answered === summary.total, summary: { ...summary, events } });
  if (summary.answered !== summary.total) send("error", { message: `Mesh answered ${summary.answered} of ${summary.total} requests.`, detail: "" });
}

// "Under the hood": real artefacts of this run. tools/list from the journey's own MCP server
// (listing only: it never calls a tool, so it never books), plus the temp data dir's files.
async function jobHood(send) {
  send("start", { job: "hood", command: `MCP tools/list on ${MCP_URL}; read bookings.json and agent-calls.jsonl from this run's temp data dir` });
  const client = new Client({ name: "doorway-journey-hood", version: "0.1.0" });
  let tools;
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(MCP_URL),
      { requestInit: { headers: { "User-Agent": "doorway-journey (under the hood view)" } } }));
    tools = (await client.listTools()).tools.map((t) => {
      const props = t.inputSchema?.properties || {}, req = new Set(t.inputSchema?.required || []);
      return { name: t.name, description: t.description,
        fields: Object.entries(props).map(([k, v]) => ({ name: k, type: v.type || "any", required: req.has(k), description: v.description || "" })) };
    });
  } finally { await client.close().catch(() => {}); }
  const readOpt = async (f) => { try { return await readFile(join(stage.dataDir, f), "utf8"); } catch (e) { if (e.code === "ENOENT") return null; throw e; } };
  const rawBookings = await readOpt("bookings.json");
  const bookings = rawBookings ? JSON.parse(rawBookings).map(({ phone, ...rest }) => rest) : [];
  const rawCalls = await readOpt("agent-calls.jsonl");
  const callLines = rawCalls ? rawCalls.split("\n").filter((l) => l.trim()) : [];
  send("done", { ok: true, summary: { mcpUrl: MCP_URL, tools, bookings, callLog: { total: callLines.length, last: callLines.slice(-5) } } });
}

// ---------------------------------------------------------------- HTTP
const STATIC = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/index.html": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/style.css": ["style.css", "text/css; charset=utf-8"],
};
// Only this machine, and only this page may POST (no DNS rebinding, no cross-site requests that spawn processes).
const allowedHost = (h) => /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(String(h || ""));
const allowedOrigin = (o) => !o || /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+$/i.test(o) && Number(o.split(":").pop()) === PORTS.journey;

function status() {
  return {
    runId: stage.runId, ready: stage.ready, error: stage.error, startedAt: stage.startedAt, brain: BRAIN,
    request: customerRequest(),
    urls: { site: url(PORTS.site), doorwaySite: url(PORTS.doorwaySite), dashboard: url(PORTS.dashboard) + "?theme=light", mcp: MCP_URL },
    services: SERVICES.map((s) => ({ name: s.name, label: s.label, port: s.port, running: stage.children.has(s.name) })),
    mesh: { backends: MESH_BACKENDS.split(",").map((p) => p.split("=")[0].trim()).filter(Boolean) },
  };
}

async function readBody(req) {
  let raw = "";
  for await (const c of req) { raw += c; if (raw.length > 10_000) throw new Error("body too large"); }
  return raw ? JSON.parse(raw) : {};
}
const json = (res, code, obj) => res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }).end(redact(JSON.stringify(obj)));

async function handle(req, res) {
  const path = new URL(req.url, "http://x").pathname;
  if (!allowedHost(req.headers.host)) return res.writeHead(403).end("forbidden host");
  if (req.method === "GET" && path === "/api/status") return json(res, 200, status());
  if (req.method === "GET" && STATIC[path]) {
    const [file, type] = STATIC[path];
    return res.writeHead(200, { "content-type": type, "cache-control": "no-store" }).end(await readFile(here(`./${file}`)));
  }
  if (req.method !== "POST") return res.writeHead(404).end("not found");
  if (!allowedOrigin(req.headers.origin) || !/application\/json/i.test(req.headers["content-type"] || ""))
    return res.writeHead(403).end("forbidden");
  const body = await readBody(req);
  if (path === "/api/reset") { await resetStage(); return json(res, stage.ready ? 200 : 503, status()); }
  const m = path.match(/^\/api\/run\/(agent-before|agent-after|scan-plain|scan-doorway|mesh|hood)$/);
  if (!m) return res.writeHead(404).end("not found");
  await stageOp.catch(() => {});
  const send = sse(res);
  if (!stage.ready && m[1] !== "mesh") { send("error", { message: stage.error || "The stage is not ready. Press Reset.", detail: "" }); return res.end(); }
  try {
    if (m[1] === "agent-before") await jobAgent("before", body, res, send);
    else if (m[1] === "agent-after") await jobAgent("after", body, res, send);
    else if (m[1] === "scan-plain") await jobScan("plain", res, send);
    else if (m[1] === "scan-doorway") await jobScan("doorway", res, send);
    else if (m[1] === "hood") await jobHood(send);
    else await jobMesh(res, send);
  } catch (e) { send("error", { message: e.message, detail: "" }); }
  res.end();
}

if (!(await portFree(PORTS.journey))) { console.error(`journey: port ${PORTS.journey} is in use`); process.exit(2); }
createServer((req, res) => handle(req, res).catch((e) => {
  console.error("journey: request failed:", redact(e.message));
  if (!res.headersSent) res.writeHead(500).end("error"); else res.end();
})).listen(PORTS.journey, HOST, () => console.log(`Doorway journey on http://${HOST}:${PORTS.journey}  (brain: ${BRAIN})`));
resetStage();
