// Doorway owner dashboard: a live view of what AI agents did for one business.
// Reads the MCP runtime's files (never writes them):
//   <data>/bookings.json      confirmed bookings (replaced atomically via rename)
//   <data>/agent-calls.jsonl  one JSON line per agent tool call
// Serves http://127.0.0.1:8095 (this Mac only). Node built-ins only.
//   GET /            the page
//   GET /api/state   JSON snapshot
//   GET /api/events  Server-Sent Events: a "state" event on connect and whenever the data changes
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { watch, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PORT = Number(process.env.DASHBOARD_PORT || 8095);
const HOST = "127.0.0.1";
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const DATA_DIR = (process.env.DOORWAY_DATA_DIR || here("../runtime/data/")).replace(/\/+$/, "");
const BOOKINGS = `${DATA_DIR}/bookings.json`;
const CALL_LOG = `${DATA_DIR}/agent-calls.jsonl`;
const BUSINESS_FILE = here("../runtime/businesses/cafe-lahore-brew.json");
const POLL_MS = 2000;
const HEARTBEAT_MS = 15000;
const MAX_CALLS = 50;

// Asia/Karachi is UTC+5 all year (no daylight saving), same rule as the runtime.
const karachiDate = (ms = Date.now()) => new Date(ms + 5 * 3600_000).toISOString().slice(0, 10);

// Last good copy of each source, so one bad read shows a warning instead of blanking the screen.
const lastGood = { business: null, bookings: [] };

async function readOptional(path) {
  try { return await readFile(path, "utf8"); }
  catch (e) { if (e.code === "ENOENT") return null; throw e; }
}

async function loadBusiness(errors) {
  try {
    const b = JSON.parse(await readFile(BUSINESS_FILE, "utf8"));
    const { id, name, description, address, timezone, hours } = b;
    lastGood.business = { id, name, description, address, timezone, hours };
  } catch (e) {
    errors.push(`business file unreadable: ${e.message}`);
  }
  return lastGood.business;
}

async function loadBookings(errors) {
  try {
    const raw = await readOptional(BOOKINGS);
    if (raw === null || raw.trim() === "") return (lastGood.bookings = []);
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) throw new Error("not a JSON array");
    // Phone numbers are not shown on the dashboard, so they are not sent to the page either.
    lastGood.bookings = list.filter((b) => b && typeof b === "object").map(({ phone, ...rest }) => rest);
  } catch (e) {
    errors.push(`bookings.json unreadable (${e instanceof SyntaxError ? "invalid JSON" : e.message}); showing the last good copy`);
  }
  return lastGood.bookings;
}

async function loadCalls(errors) {
  let raw;
  try { raw = await readOptional(CALL_LOG); }
  catch (e) { errors.push(`agent-calls.jsonl unreadable: ${e.message}`); return { calls: [], skipped: 0 }; }
  if (!raw) return { calls: [], skipped: 0 };
  const calls = [];
  let skipped = 0;
  const lines = raw.split("\n");
  lines.forEach((line, i) => {
    if (!line.trim()) return;
    try {
      const c = JSON.parse(line);
      if (c && typeof c === "object" && typeof c.tool === "string") calls.push(c);
      else skipped++;
    } catch {
      // The last line may be mid-append; only count it as bad if more text follows.
      if (i < lines.length - 1) skipped++;
    }
  });
  return { calls, skipped };
}

async function buildState() {
  const errors = [];
  const business = await loadBusiness(errors);
  const allBookings = await loadBookings(errors);
  const { calls: allCalls, skipped } = await loadCalls(errors);

  const bizId = business?.id;
  const mine = (x) => !bizId || !x.business || x.business === bizId;
  const bookings = allBookings.filter(mine)
    .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")) ||
      String(b.id || "").localeCompare(String(a.id || "")));
  const calls = allCalls.filter(mine);

  const confirmed = bookings.filter((b) => b.status === "confirmed");
  const today = karachiDate();
  const okCalls = calls.filter((c) => c.ok === true).length;
  const byTool = {};
  for (const c of calls) {
    const t = (byTool[c.tool] ||= { calls: 0, ok: 0, failed: 0 });
    t.calls++;
    c.ok === true ? t.ok++ : t.failed++;
  }
  if (skipped) errors.push(`agent-calls.jsonl: skipped ${skipped} unreadable line(s)`);

  return {
    business,
    today,
    bookings,
    calls: calls.slice(-MAX_CALLS).reverse(),
    stats: {
      agent_visits: calls.length, // every tool call an agent made
      bookings_today: confirmed.filter((b) => Number.isFinite(Date.parse(b.created_at)) && karachiDate(Date.parse(b.created_at)) === today).length,
      bookings_total: confirmed.length,
      guests_total: confirmed.reduce((n, b) => n + (Number(b.party_size) || 0), 0),
      success_rate: calls.length ? Math.round((okCalls / calls.length) * 100) : null, // percent, null = no calls yet
      by_tool: byTool,
    },
    error: errors.length ? errors.join("; ") : null,
  };
}

// ---- live updates: fs.watch on the data directory + a poll fallback ----
const clients = new Set();
let lastJson = null;
let refreshing = null;
let pending = false;

async function refresh() {
  if (refreshing) { pending = true; return refreshing; }
  refreshing = (async () => {
    do {
      pending = false;
      let state;
      try { state = await buildState(); }
      catch (e) { state = { business: lastGood.business, bookings: lastGood.bookings, calls: [], stats: null, error: `dashboard failed to read data: ${e.message}` }; }
      const json = JSON.stringify(state);
      if (json !== lastJson) {
        lastJson = json;
        for (const res of clients) res.write(`event: state\ndata: ${json}\n\n`);
      }
    } while (pending);
  })().finally(() => { refreshing = null; });
  return refreshing;
}

let debounce = null;
const scheduleRefresh = () => { clearTimeout(debounce); debounce = setTimeout(refresh, 60); };

let watcher = null;
function ensureWatcher() {
  if (watcher || !existsSync(DATA_DIR)) return;
  try {
    watcher = watch(DATA_DIR, { persistent: false }, (_evt, file) => {
      if (!file || /^(bookings\.json|agent-calls\.jsonl)/.test(String(file))) scheduleRefresh();
    });
    watcher.on("error", () => { watcher?.close(); watcher = null; }); // e.g. directory deleted; poll re-arms it
  } catch { watcher = null; }
}
ensureWatcher();
setInterval(() => { ensureWatcher(); refresh(); }, POLL_MS).unref();
setInterval(() => { for (const res of clients) res.write(": keep-alive\n\n"); }, HEARTBEAT_MS).unref();

// ---- HTTP ----
const STATIC = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/index.html": ["index.html", "text/html; charset=utf-8"],
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/style.css": ["style.css", "text/css; charset=utf-8"],
};
// Only answer requests addressed to this machine (blocks DNS-rebinding pages from reading the data).
const allowedHost = (h) => /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(String(h || ""));

// One bad request must never take the dashboard down mid-demo.
createServer((req, res) => handle(req, res).catch((e) => {
  console.error("request failed:", e.message);
  if (!res.headersSent) res.writeHead(500).end("error"); else res.end();
})).listen(PORT, HOST, () => {
  console.log(`Doorway dashboard on http://${HOST}:${PORT}  (data: ${DATA_DIR})`);
});

async function handle(req, res) {
  let path;
  try { path = new URL(req.url, "http://x").pathname; } catch { return res.writeHead(400).end("bad request"); }
  if (!allowedHost(req.headers.host)) return res.writeHead(403).end("forbidden host");
  if (req.method !== "GET" && req.method !== "HEAD") return res.writeHead(405).end("GET only");

  if (path === "/api/state") {
    await refresh();
    res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    return res.end(lastJson);
  }

  if (path === "/api/events") {
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    res.write("retry: 2000\n\n");
    clients.add(res);
    req.on("close", () => clients.delete(res));
    await refresh();
    res.write(`event: state\ndata: ${lastJson}\n\n`);
    return;
  }

  const file = STATIC[path];
  if (!file) return res.writeHead(404, { "content-type": "text/plain" }).end("not found");
  try {
    const body = await readFile(here(`./${file[0]}`));
    res.writeHead(200, { "content-type": file[1], "cache-control": "no-store" });
    res.end(req.method === "HEAD" ? undefined : body);
  } catch {
    res.writeHead(500, { "content-type": "text/plain" }).end(`missing ${file[0]}`);
  }
}
