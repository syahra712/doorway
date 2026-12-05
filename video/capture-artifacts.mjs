// Captures the real MCP exchange for the "Under the hood" scene.
// Starts its OWN copy of the Doorway server (port 8789, throwaway data folder),
// sends real JSON-RPC requests, and writes video/data/artifacts.json (+ artifacts.js for the page).
//   node video/capture-artifacts.mjs
import { spawn } from "node:child_process";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const PORT = 8789;
const URL_ = `http://127.0.0.1:${PORT}/mcp`;
// Honest label: these calls are replayed by this script, not made by a model.
const AGENT = "doorway-replay-script";
const dataDir = await mkdtemp(join(tmpdir(), "doorway-video-"));
const serverPath = fileURLToPath(new URL("../runtime/mcp-server.mjs", import.meta.url));
const server = spawn(process.execPath, [serverPath],
  { env: { ...process.env, DOORWAY_PORT: String(PORT), DOORWAY_DATA_DIR: dataDir }, stdio: "ignore" });

let id = 0;
async function rpc(method, params) {
  const body = { jsonrpc: "2.0", id: ++id, method, params };
  const res = await fetch(URL_, { method: "POST", body: JSON.stringify(body), headers: {
    "Content-Type": "application/json", Accept: "application/json, text/event-stream", "User-Agent": AGENT } });
  const text = await res.text();
  const line = text.split("\n").find((l) => l.startsWith("data:"));
  return { request: body, response: JSON.parse(line ? line.slice(5) : text) };
}

try {
  for (let i = 0; ; i++) {
    try { await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "doorway-demo-agent", version: "0.1.0" } }); break; }
    catch (e) { if (i > 50) throw e; await new Promise((r) => setTimeout(r, 100)); }
  }
  const list = await rpc("tools/list", {});
  const info = await rpc("tools/call", { name: "get_business_info", arguments: {} });
  const karachi = new Date(Date.now() + 5 * 3600_000);
  let date = karachi.toISOString().slice(0, 10);
  let avail = await rpc("tools/call", { name: "check_availability", arguments: { date, time: "20:00", party_size: 4 } });
  if (!JSON.parse(avail.response.result.content[0].text).available) {
    date = new Date(karachi.getTime() + 86400_000).toISOString().slice(0, 10);
    avail = await rpc("tools/call", { name: "check_availability", arguments: { date, time: "20:00", party_size: 4 } });
  }
  const book = await rpc("tools/call", { name: "book_table", arguments: { date, time: "20:00", party_size: 4, name: "Ali" } });
  const bookings = JSON.parse(await readFile(join(dataDir, "bookings.json"), "utf8"));
  const calls = (await readFile(join(dataDir, "agent-calls.jsonl"), "utf8")).trim().split("\n").map((l) => JSON.parse(l));
  const out = { captured_at: new Date().toISOString(), server: "runtime/mcp-server.mjs on 127.0.0.1:8789", agent: AGENT,
    tools: list.response.result.tools.map((t) => ({ name: t.name, description: t.description, inputs: Object.keys(t.inputSchema?.properties || {}) })),
    tools_list_request: list.request, business_info: info, availability: avail, booking: book, saved_booking: bookings[0], call_log: calls };
  await writeFile(fileURLToPath(new URL("./data/artifacts.json", import.meta.url)), JSON.stringify(out, null, 2));
  // Same data as a script, so index.html can load it from file:// without fetch.
  await writeFile(fileURLToPath(new URL("./data/artifacts.js", import.meta.url)), `window.ARTIFACTS = ${JSON.stringify(out, null, 2)};\n`);
  console.log(JSON.stringify(out, null, 2));
} finally { server.kill(); await rm(dataDir, { recursive: true, force: true }); }
