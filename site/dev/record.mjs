// Re-records the website simulation: one complete run of the live journey (journey/server.mjs), driven
// exactly as journey/app.js drives it (POST /api/reset, then the SSE jobs in scene order), every streamed
// event kept verbatim with its time offset. Writes site/data/run.json.
//   node journey/server.mjs          # in another tab; brain: local Gemma (llama-server on :8081) or Gemini
//   node site/dev/record.mjs         # resets the journey's own temp stage, so the booking is DW-0001
// Only talks to 127.0.0.1. Node 22, built-ins only.
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
const BASE = process.env.JOURNEY_URL || "http://127.0.0.1:8100";
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) { console.error("JOURNEY_URL must be on 127.0.0.1"); process.exit(2); }
const H = { "content-type": "application/json", origin: BASE };
const out = process.argv[2] || fileURLToPath(new URL("../data/run.json", import.meta.url));
const t0 = Date.now();
const run = { recordedAt: new Date().toISOString(), source: "journey/server.mjs on 127.0.0.1:8100", steps: {} };

async function post(path, body = {}) {
  const r = await fetch(BASE + path, { method: "POST", headers: H, body: JSON.stringify(body) });
  return r;
}
async function stream(job, body) {
  const start = Date.now();
  const res = await post(`/api/run/${job}`, body);
  if (!res.ok) throw new Error(`${job}: HTTP ${res.status}`);
  const dec = new TextDecoder(); let buf = ""; const events = [];
  for await (const chunk of res.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const frame = buf.slice(0, i); buf = buf.slice(i + 2);
      let ev = "message", data = "";
      for (const l of frame.split("\n")) { if (l.startsWith("event: ")) ev = l.slice(7); else if (l.startsWith("data: ")) data += l.slice(6); }
      events.push({ t: Date.now() - start, event: ev, data: data ? JSON.parse(data) : {} });
    }
  }
  const done = events.find((e) => e.event === "done"), err = events.find((e) => e.event === "error");
  const step = { job, startedAt: new Date(start).toISOString(), durationMs: Date.now() - start, ok: !!done && !err, events };
  console.log(`${job}: ${step.ok ? "ok" : "FAILED"} in ${step.durationMs} ms, ${events.length} events${err ? " :: " + JSON.stringify(err.data) : ""}`);
  return step;
}

console.log("reset…");
const rr = await post("/api/reset");
run.reset = { status: rr.status };
const st = await (await fetch(BASE + "/api/status", { cache: "no-store" })).json();
run.status = { runId: st.runId, ready: st.ready, brain: st.brain, request: st.request, startedAt: st.startedAt,
  urls: st.urls, services: st.services, mesh: st.mesh };
console.log("status:", st.ready, st.brain, st.request);
const request = st.request;
run.steps.agentBefore = await stream("agent-before", { request });
run.steps.scanPlain = await stream("scan-plain", {});
run.steps.scanDoorway = await stream("scan-doorway", {});
// the sign itself, as published by the Doorway café site of this stage
try {
  const r = await fetch(st.urls.doorwaySite.replace(/\/$/, "") + "/.well-known/mcp.json");
  run.sign = { url: "/.well-known/mcp.json", status: r.status, contentType: r.headers.get("content-type"), body: await r.json() };
} catch (e) { run.sign = { error: e.message }; }
run.steps.agentAfter = await stream("agent-after", { request });
const ds = await (await fetch(st.urls.dashboard.replace(/\?.*$/, "").replace(/\/$/, "") + "/api/state")).json();
run.dashboardState = ds;
run.steps.hood = await stream("hood", {});
run.steps.mesh = await stream("mesh", {});
run.totalMs = Date.now() - t0;
const failed = Object.entries(run.steps).filter(([, s]) => !s.ok).map(([k]) => k);
// A run can "finish" without telling the story (e.g. the model never booked). Refuse those too.
const sum = (k) => run.steps[k].events.find((e) => e.event === "done")?.data.summary || {};
const before = sum("agentBefore"), after = sum("agentAfter"), mesh = sum("mesh");
if (before.confirmation) failed.push("agent-before booked (expected no booking without Doorway)");
if (!after.confirmation) failed.push("agent-after made no booking");
if (!after.dashboard?.has_confirmation) failed.push("the owner dashboard does not show the booking");
if (mesh.answered !== mesh.total) failed.push(`mesh answered ${mesh.answered}/${mesh.total}`);
if (!run.sign?.body) failed.push("the sign (/.well-known/mcp.json) was not captured");
if (!run.dashboardState?.bookings?.length) failed.push("dashboard state has no booking");
if (failed.length) { console.error(`Not saved: ${failed.join("; ")}. Fix the stage and record again (never publish a failed run).`); process.exit(1); }
// Which local model answered (llama-server lists it); only the file name is kept.
let brainModel = null;
if (run.status.brain === "local") {
  try {
    const m = await (await fetch("http://127.0.0.1:8081/v1/models")).json();
    brainModel = { id: String(m.data?.[0]?.id || "").split("/").pop(), runtime: "llama.cpp llama-server on the host laptop (127.0.0.1:8081)", how: "read from the server /v1/models at recording time" };
  } catch { /* unknown */ }
} else brainModel = { id: "Gemini (model chosen by agent/demo.mjs)", runtime: "Gemini API", how: "brain label from /api/status" };
const final = { about: "Replay data for the Doorway website simulation. Captured from one complete run of journey/server.mjs (the live demo) on 127.0.0.1:8100: every event it streamed, verbatim, with its time offset (t, ms) from the start of that step. Nothing was edited except this header and brainModel.", brainModel, ...run };
const text = JSON.stringify(final, null, 1);
if (/AIza[0-9A-Za-z_-]{20}|sk-[A-Za-z0-9]{20}|\/Users\//.test(text)) { console.error("Not saved: something secret-looking or a local path is in the recording."); process.exit(1); }
await writeFile(out, text);
console.log("wrote", out, "total", run.totalMs, "ms");
