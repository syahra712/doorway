// Doorway runtime: an MCP server that gives AI agents real actions for one business.
// Phase 0: one business (Café Lahore Brew), bookings saved to runtime/data/bookings.json,
// every tool call logged to runtime/data/agent-calls.jsonl (seed of agent analytics).
//
// Listens on http://127.0.0.1:8787/mcp (this Mac only). Stateless Streamable HTTP.
import { createServer } from "node:http";
import { readFile, writeFile, appendFile, mkdir, rename } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

const PORT = Number(process.env.DOORWAY_PORT || 8787);
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const BUSINESS = JSON.parse(await readFile(here("./businesses/cafe-lahore-brew.json"), "utf8"));
const DATA_DIR = process.env.DOORWAY_DATA_DIR || here("./data/");
const BOOKINGS = `${DATA_DIR}/bookings.json`;
const CALL_LOG = `${DATA_DIR}/agent-calls.jsonl`;
await mkdir(DATA_DIR, { recursive: true });

// Asia/Karachi is UTC+5 all year (no daylight saving).
const KARACHI_OFFSET_MIN = 5 * 60;
const toMinutes = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
function nowInKarachi() {
  const d = new Date(Date.now() + KARACHI_OFFSET_MIN * 60_000);
  return { date: d.toISOString().slice(0, 10), minutes: d.getUTCHours() * 60 + d.getUTCMinutes() };
}

// Only a missing file means "no bookings yet". A corrupt file must stop bookings,
// never be silently treated as empty (that would overbook and reuse IDs).
async function loadBookings() {
  let raw;
  try { raw = await readFile(BOOKINGS, "utf8"); }
  catch (e) { if (e.code === "ENOENT") return []; throw e; }
  const list = JSON.parse(raw);
  if (!Array.isArray(list)) throw new Error("bookings.json is not a list");
  return list;
}
// Write to a temp file, then rename: a crash mid-write can't leave half a file.
async function saveBookings(list) {
  const tmp = `${BOOKINGS}.tmp`;
  await writeFile(tmp, JSON.stringify(list, null, 2));
  await rename(tmp, BOOKINGS);
}
// Serialize writes so two agents booking at once can't overwrite each other.
let writeChain = Promise.resolve();
const withWriteLock = (fn) => (writeChain = writeChain.then(fn, fn));

function validateSlot(date, time, partySize) {
  const { hours, booking } = BUSINESS;
  if (partySize < 1 || partySize > booking.max_party_size)
    return `Party size must be between 1 and ${booking.max_party_size}.`;
  const t = toMinutes(time);
  if (t % booking.slot_minutes !== 0) return `Bookings are on the hour or half hour (e.g. 20:00, 20:30).`;
  if (t < toMinutes(hours.open) || t > toMinutes(hours.last_booking))
    return `We take bookings from ${hours.open} to ${hours.last_booking}.`;
  const d = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== date) return "That date doesn't exist.";
  const now = nowInKarachi();
  if (date < now.date || (date === now.date && t <= now.minutes)) return "That time has already passed.";
  return null;
}

function seatsLeft(bookings, date, time) {
  const taken = bookings.filter((b) => b.date === date && b.time === time && b.status === "confirmed")
    .reduce((n, b) => n + b.party_size, 0);
  return BUSINESS.booking.max_guests_per_slot - taken;
}

async function logCall(tool, args, ok, agent) {
  const entry = { at: new Date().toISOString(), business: BUSINESS.id, tool, args, ok, agent };
  await appendFile(CALL_LOG, JSON.stringify(entry) + "\n").catch(() => {});
}
const reply = (obj) => ({ content: [{ type: "text", text: JSON.stringify(obj) }] });

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("Date in YYYY-MM-DD (Asia/Karachi)");
const TIME = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).describe("24-hour time HH:MM, e.g. 20:00");

function buildServer(agent) {
  const server = new McpServer({ name: `doorway-${BUSINESS.id}`, version: "0.1.0" });

  server.registerTool("get_business_info", {
    description: `Name, address, opening hours and booking rules for ${BUSINESS.name}.`,
    inputSchema: {},
  }, async () => {
    await logCall("get_business_info", {}, true, agent);
    const { name, description, address, timezone, hours, booking } = BUSINESS;
    return reply({ name, description, address, timezone, hours, booking_rules: booking, today: nowInKarachi().date });
  });

  server.registerTool("get_menu", {
    description: `Menu items and prices (PKR) at ${BUSINESS.name}.`,
    inputSchema: {},
  }, async () => {
    await logCall("get_menu", {}, true, agent);
    return reply({ currency: BUSINESS.currency, menu: BUSINESS.menu });
  });

  server.registerTool("check_availability", {
    description: `Check whether ${BUSINESS.name} has a table for a party at a date and time.`,
    inputSchema: { date: DATE, time: TIME, party_size: z.number().int().describe("Number of guests") },
  }, async ({ date, time, party_size }) => {
    const problem = validateSlot(date, time, party_size);
    const left = problem ? 0 : seatsLeft(await loadBookings(), date, time);
    const available = !problem && left >= party_size;
    await logCall("check_availability", { date, time, party_size }, true, agent);
    return reply({ available, reason: problem || (available ? null : "Fully booked at that time."), seats_left: left });
  });

  server.registerTool("book_table", {
    description: `Book a table at ${BUSINESS.name}. Check availability first.`,
    inputSchema: {
      date: DATE, time: TIME,
      party_size: z.number().int().describe("Number of guests"),
      name: z.string().min(1).max(80).describe("Name for the booking"),
      phone: z.string().max(30).optional().describe("Contact number, if the guest gave one"),
    },
  }, async ({ date, time, party_size, name, phone }) =>
    withWriteLock(async () => {
      const problem = validateSlot(date, time, party_size);
      const bookings = await loadBookings();
      if (problem || seatsLeft(bookings, date, time) < party_size) {
        await logCall("book_table", { date, time, party_size }, false, agent);
        return reply({ booked: false, reason: problem || "Fully booked at that time." });
      }
      const id = `DW-${String(bookings.length + 1).padStart(4, "0")}`;
      const booking = { id, business: BUSINESS.id, date, time, party_size, name, phone: phone || null,
        status: "confirmed", source: "ai-agent", agent, created_at: new Date().toISOString() };
      bookings.push(booking);
      await saveBookings(bookings);
      await logCall("book_table", { date, time, party_size }, true, agent);
      console.log(`📅 booking ${id}: ${party_size} guests, ${date} ${time}, name "${name}"`);
      return reply({ booked: true, confirmation: id, date, time, party_size, name });
    }));

  return server;
}

createServer(async (req, res) => {
  if (req.url !== "/mcp") return res.writeHead(404).end("not found");
  if (req.method !== "POST") return res.writeHead(405).end("POST only (stateless MCP)");
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", async () => {
    let body;
    try { body = JSON.parse(raw); } catch { return res.writeHead(400).end("bad JSON"); }
    const agent = String(req.headers["user-agent"] || "unknown").slice(0, 80);
    const server = buildServer(agent);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  });
}).listen(PORT, "127.0.0.1", () =>
  console.log(`Doorway MCP server for ${BUSINESS.name} on http://127.0.0.1:${PORT}/mcp`));
