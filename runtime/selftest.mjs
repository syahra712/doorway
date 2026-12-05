// Self-test for the Doorway runtime. Starts its own server on a spare port with a
// throwaway data folder, checks the booking rules, then shuts it down.
//   node runtime/selftest.mjs
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const PORT = 8799;
const dataDir = await mkdtemp(join(tmpdir(), "doorway-selftest-"));
const server = spawn(process.execPath, [fileURLToPath(new URL("./mcp-server.mjs", import.meta.url))],
  { env: { ...process.env, DOORWAY_PORT: String(PORT), DOORWAY_DATA_DIR: dataDir }, stdio: "ignore" });

const karachi = new Date(Date.now() + 5 * 3600_000);
const today = karachi.toISOString().slice(0, 10);
const tomorrow = new Date(karachi.getTime() + 86400_000).toISOString().slice(0, 10);
const yesterday = new Date(karachi.getTime() - 86400_000).toISOString().slice(0, 10);

async function connect() {
  for (let i = 0; i < 50; i++) {
    try {
      const c = new Client({ name: "selftest", version: "0" });
      await c.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${PORT}/mcp`)));
      return c;
    } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error("server did not start");
}
const call = async (c, name, args) => {
  const r = await c.callTool({ name, arguments: args });
  return r.isError ? { error: r.content?.[0]?.text } : JSON.parse(r.content[0].text);
};

let pass = 0, fail = 0;
function check(label, cond, got) {
  if (cond) { pass++; console.log(`PASS ${label}`); }
  else { fail++; console.log(`FAIL ${label} -> ${JSON.stringify(got)}`); }
}

try {
  const c = await connect();
  const { tools } = await c.listTools();
  check("lists 4 tools", tools.map((t) => t.name).sort().join() === "book_table,check_availability,get_business_info,get_menu", tools.map((t) => t.name));

  let r = await call(c, "check_availability", { date: tomorrow, time: "20:00", party_size: 4 });
  check("free slot tomorrow 20:00 is available", r.available === true && r.seats_left === 20, r);
  r = await call(c, "check_availability", { date: yesterday, time: "20:00", party_size: 2 });
  check("yesterday is rejected", r.available === false && /passed/.test(r.reason), r);
  r = await call(c, "check_availability", { date: tomorrow, time: "20:15", party_size: 2 });
  check("20:15 is rejected (half-hour slots only)", r.available === false && /half hour/.test(r.reason), r);
  r = await call(c, "check_availability", { date: tomorrow, time: "22:30", party_size: 2 });
  check("22:30 is after last booking", r.available === false && /22:00/.test(r.reason), r);
  r = await call(c, "check_availability", { date: tomorrow, time: "11:30", party_size: 2 });
  check("11:30 is before opening", r.available === false, r);
  r = await call(c, "check_availability", { date: tomorrow, time: "20:00", party_size: 13 });
  check("party of 13 is rejected", r.available === false && /12/.test(r.reason), r);
  r = await call(c, "check_availability", { date: "05-12-2026", time: "20:00", party_size: 2 });
  check("malformed date is refused by the schema", !!r.error, r);

  r = await call(c, "book_table", { date: tomorrow, time: "21:00", party_size: 12, name: "A" });
  check("first booking gets DW-0001", r.booked === true && r.confirmation === "DW-0001", r);
  r = await call(c, "book_table", { date: tomorrow, time: "21:00", party_size: 8, name: "B" });
  check("second booking fills the slot (20 guests)", r.booked === true, r);
  r = await call(c, "book_table", { date: tomorrow, time: "21:00", party_size: 1, name: "C" });
  check("21st guest is refused: fully booked", r.booked === false && /Fully booked/.test(r.reason), r);

  // 21:30 is filled to 20 guests; two parallel calls: one to the full slot, one elsewhere.
  await call(c, "book_table", { date: tomorrow, time: "21:30", party_size: 12, name: "D" });
  await call(c, "book_table", { date: tomorrow, time: "21:30", party_size: 8, name: "E" });
  const [x, y] = await Promise.all([
    call(c, "book_table", { date: tomorrow, time: "21:30", party_size: 4, name: "F" }),
    call(c, "book_table", { date: tomorrow, time: "22:00", party_size: 4, name: "G" }),
  ]);
  check("full slot stays full under parallel calls; other slot still books", x.booked === false && y.booked === true, [x, y]);
  const [p, q] = await Promise.all([
    call(c, "book_table", { date: tomorrow, time: "12:00", party_size: 12, name: "H" }),
    call(c, "book_table", { date: tomorrow, time: "12:00", party_size: 12, name: "I" }),
  ]);
  check("two parallel 12-person bookings for one 20-seat slot: exactly one wins", [p, q].filter((b) => b.booked).length === 1, [p, q]);
  const ids = [p, q, y].filter((b) => b.booked).map((b) => b.confirmation);
  check("confirmation numbers are unique", new Set(ids).size === ids.length, ids);

  r = await call(c, "check_availability", { date: today, time: "00:00", party_size: 2 });
  check("today 00:00 (before opening) is rejected", r.available === false, r);
  r = await call(c, "check_availability", { date: "2027-02-30", time: "20:00", party_size: 2 });
  check("impossible date 2027-02-30 is rejected", r.available === false && /exist/.test(r.reason), r);

  // Corrupt the data file: bookings must stop, not restart from empty.
  const { readFile: rf, writeFile: wf } = await import("node:fs/promises");
  const good = await rf(join(dataDir, "bookings.json"), "utf8");
  await wf(join(dataDir, "bookings.json"), good.slice(0, -5));
  r = await call(c, "book_table", { date: tomorrow, time: "21:00", party_size: 1, name: "Z" });
  check("corrupt bookings.json refuses to book (no overbooking, no reused IDs)", r.booked !== true, r);
  const after = await rf(join(dataDir, "bookings.json"), "utf8");
  check("corrupt file is left untouched for repair", after === good.slice(0, -5), after.length);
  await c.close();
} finally {
  server.kill();
  await rm(dataDir, { recursive: true, force: true });
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
