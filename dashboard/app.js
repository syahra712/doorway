// Doorway owner dashboard client. Live via Server-Sent Events; polls /api/state every 3 s if SSE fails.
// All data comes from AI agents (untrusted): it is only ever written with textContent / attributes, never innerHTML.
"use strict";

// ?theme=light|dark overrides the OS setting (the journey page embeds the dashboard in light mode).
{ const t = new URLSearchParams(location.search).get("theme"); if (t === "light" || t === "dark") document.documentElement.dataset.theme = t; }

const POLL_MS = 3000;
const HIGHLIGHT_MS = 12000;
const TOAST_MS = 9000;
const TICK_MS = 15000; // refresh "2 min ago" labels

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined && text !== null) n.textContent = String(text);
  return n;
};
const SVG_NS = "http://www.w3.org/2000/svg";
// Small icon from constant path data (never from agent data).
function icon(paths, cls) {
  const s = document.createElementNS(SVG_NS, "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("aria-hidden", "true");
  if (cls) s.setAttribute("class", cls);
  for (const d of paths) {
    const p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("d", d);
    s.append(p);
  }
  return s;
}

let known = null;            // booking ids already seen (null until first state arrives)
const highlightUntil = new Map(); // booking id -> timestamp
let lastStats = null;
let state = null;
let tz = "Asia/Karachi";

// ---------- formatting ----------
const TOOL_LABEL = {
  get_business_info: "Read business info",
  get_menu: "Read the menu",
  check_availability: "Checked availability",
  book_table: "Booked a table",
};
const TOOL_ICON = {
  get_business_info: ["M12 8h.01", "M11 12h1v5h1", "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z"],
  get_menu: ["M6 3h10l3 3v15H6z", "M9 9h7M9 13h7M9 17h4"],
  check_availability: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M12 7v5l3 2"],
  book_table: ["M4 6h16v14H4z", "M4 10h16M8 3v4M16 3v4", "M9 15l2 2 4-4"],
};
const DEFAULT_ICON = ["M5 12h14", "M13 6l6 6-6 6"];

function timeOf(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "–";
  try { return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: tz }); }
  catch { return d.toLocaleTimeString("en-GB"); }
}
function fullTimeOf(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  try { return d.toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: tz }); }
  catch { return d.toLocaleString("en-GB"); }
}
// Friendly relative time: "just now", "2 min ago", "3 h ago", else a short date.
function relTime(iso, now = Date.now()) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "–";
  const s = Math.round((now - t) / 1000);
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  try { return new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: tz }); }
  catch { return new Date(t).toLocaleDateString("en-GB"); }
}
function relTimeEl(tag, cls, iso) {
  const n = el(tag, cls, relTime(iso));
  if (iso) {
    n.dataset.relTs = iso;
    n.title = fullTimeOf(iso);
    if (tag === "time") n.dateTime = iso;
  }
  return n;
}
function tickRelTimes() {
  const now = Date.now();
  for (const n of document.querySelectorAll("[data-rel-ts]")) n.textContent = relTime(n.dataset.relTs, now);
}

function addDays(ymd, n) {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function dateLabel(ymd) {
  const d = new Date(`${ymd}T00:00:00Z`);
  if (!ymd || Number.isNaN(d.getTime())) return { main: ymd || "–", sub: "" };
  const pretty = d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const today = state && state.today;
  if (today && ymd === today) return { main: "Today", sub: pretty };
  if (today && ymd === addDays(today, 1)) return { main: "Tomorrow", sub: pretty };
  return { main: pretty, sub: ymd };
}
const guestsText = (n) => `${n} ${Number(n) === 1 ? "guest" : "guests"}`;
function argsText(c) {
  const a = c.args || {};
  const parts = [];
  if (a.party_size !== undefined) parts.push(guestsText(a.party_size));
  if (a.date) parts.push(dateLabel(a.date).main);
  if (a.time) parts.push(a.time);
  if (parts.length) return parts.join(" · ");
  const rest = Object.entries(a).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`);
  return rest.length ? rest.join(", ") : "";
}

// Human-readable agent name from the User-Agent the runtime recorded.
// "doorway-demo-agent (gemini)" -> "AI assistant · Gemini". The raw string stays available as a tooltip.
const BRAINS = { gemini: "Gemini", local: "Local model", claude: "Claude", openai: "ChatGPT", gpt: "ChatGPT", ollama: "Ollama", llama: "Llama" };
const KNOWN_AGENTS = [
  [/claude/i, "Claude"], [/chatgpt|gptbot|openai|oai-/i, "ChatGPT"], [/gemini|google/i, "Gemini"],
  [/perplexity/i, "Perplexity"], [/applebot/i, "Apple"], [/copilot|bing/i, "Copilot"],
];
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
function agentName(raw) {
  const s = (typeof raw === "string" ? raw.trim() : "");
  if (!s || /^unknown$/i.test(s)) return "Unknown agent";
  const demo = /^doorway-demo-agent\s*\(([^)]{1,40})\)/i.exec(s);
  if (demo) {
    const b = demo[1].trim();
    return `AI assistant · ${Object.hasOwn(BRAINS, b.toLowerCase()) ? BRAINS[b.toLowerCase()] : cap(b)}`;
  }
  if (/^doorway-demo-agent\b/i.test(s)) return "AI assistant";
  for (const [re, name] of KNOWN_AGENTS) if (re.test(s)) return `AI assistant · ${name}`;
  if (/^(node|undici|curl|python|axios|go-http)/i.test(s)) return "Automated script";
  return s.length > 40 ? `${s.slice(0, 39)}…` : s;
}
function agentEl(tag, cls, raw) {
  const n = el(tag, cls, agentName(raw));
  if (raw) n.title = String(raw);
  return n;
}

// ---------- rendering ----------
function setStat(id, value, changed) {
  const node = $(id);
  node.textContent = value;
  if (changed) {
    const card = node.closest(".stat");
    card.classList.remove("bump");
    void card.offsetWidth; // restart the animation
    card.classList.add("bump");
  }
}

function renderStats(s) {
  if (!s) return;
  const prev = lastStats || s;
  const first = !lastStats;
  setStat("stat-visits", s.agent_visits, !first && s.agent_visits !== prev.agent_visits);
  setStat("stat-today", s.bookings_today, !first && s.bookings_today !== prev.bookings_today);
  setStat("stat-guests", s.guests_total, !first && s.guests_total !== prev.guests_total);
  setStat("stat-success", s.success_rate === null || s.success_rate === undefined ? "–" : `${s.success_rate}%`,
    !first && s.success_rate !== prev.success_rate);
  $("stat-today-note").textContent = `received today · ${s.bookings_total} in total`;
  lastStats = s;
}

function renderBookings(bookings) {
  const body = $("bookings-body");
  const now = Date.now();
  const rows = bookings.map((b) => {
    const tr = el("tr");
    const isNew = (highlightUntil.get(b.id) || 0) > now;
    if (isNew) tr.className = "is-new";
    const idCell = el("td", "id");
    idCell.append(el("span", "id-text", b.id || "–"));
    if (isNew) idCell.append(el("span", "badge-new", "NEW"));
    if (b.status && b.status !== "confirmed") idCell.append(el("span", "sub status-text", b.status));
    const d = dateLabel(b.date);
    const whenCell = el("td", "when");
    whenCell.append(el("span", "when-main", [d.main, b.time].filter(Boolean).join(" · ") || "–"));
    if (d.sub) whenCell.append(el("span", "sub", d.sub));
    const byCell = el("td", "agent");
    byCell.append(agentEl("span", "agent-name", b.agent));
    if (b.created_at) byCell.append(relTimeEl("time", "sub", b.created_at));
    tr.append(
      idCell,
      whenCell,
      el("td", "num guests", b.party_size ?? "–"),
      el("td", "name", b.name || "–"),
      byCell,
    );
    return tr;
  });
  body.replaceChildren(...rows);
  const has = bookings.length > 0;
  $("bookings-empty").hidden = has;
  $("bookings-table").hidden = !has;
  $("bookings-count").textContent = has ? `${bookings.length} ${bookings.length === 1 ? "booking" : "bookings"}` : "";
}

let shownCalls = null; // keys of calls already on screen (null until first render)
const callKey = (c) => `${c.at}|${c.tool}|${c.agent}`;
function renderCalls(calls) {
  const list = $("activity");
  const items = calls.map((c) => {
    const li = el("li", c.tool === "book_table" && c.ok === true ? "is-booking" : null);
    if (shownCalls && !shownCalls.has(callKey(c))) li.classList.add("is-new");
    li.append(icon(TOOL_ICON[c.tool] || DEFAULT_ICON, "tool-icon"));
    const main = el("div", "main");
    const what = el("span", "what", TOOL_LABEL[c.tool] || c.tool);
    if (TOOL_LABEL[c.tool]) what.append(el("span", "tool", c.tool));
    main.append(what);
    const args = argsText(c);
    if (args) main.append(el("span", "args", args));
    main.append(agentEl("span", "who", c.agent));
    const side = el("div", "side");
    const ok = c.ok === true;
    side.append(el("span", `status ${ok ? "ok" : "fail"}`, ok ? "✓ OK" : "✕ Failed"));
    const t = relTimeEl("time", "ago", c.at);
    t.dateTime = c.at || "";
    if (c.at) t.title = `${fullTimeOf(c.at)} (${timeOf(c.at)} Karachi time)`;
    side.append(t);
    li.append(main, side);
    return li;
  });
  list.replaceChildren(...items);
  shownCalls = new Set(calls.map(callKey));
  $("activity-empty").hidden = calls.length > 0;
  list.hidden = calls.length === 0;
}

let toastTimer = null;
function showToast(booking) {
  const slot = $("toast-slot");
  const when = [dateLabel(booking.date).main, booking.time].filter(Boolean).join(" at ");
  const details = [
    booking.party_size ? guestsText(booking.party_size) : "",
    when,
    booking.name ? `for ${booking.name}` : "",
  ].filter(Boolean).join(" · ");
  const title = el("span", "toast-title");
  title.append(document.createTextNode("New booking "), el("span", "toast-id", booking.id || ""));
  $("toast-text").replaceChildren(
    title,
    el("span", "toast-sub", details),
    el("span", "toast-by", `Booked by ${agentName(booking.agent)}, no phone call needed`),
  );
  slot.dataset.open = "true";
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    slot.dataset.open = "false";
    // Clear after the collapse so screen readers don't re-read stale text.
    setTimeout(() => { if (slot.dataset.open === "false") $("toast-text").replaceChildren(); }, 600);
  }, TOAST_MS);
}

function render(next) {
  state = next;
  if (next.business) {
    tz = next.business.timezone || tz;
    $("biz-name").textContent = next.business.name;
    $("biz-address").textContent = next.business.address || "";
    const h = next.business.hours;
    $("biz-hours").textContent = h && h.open && h.close ? `Open daily ${h.open}–${h.close}` : "";
    document.title = `${next.business.name} · Doorway`;
  }
  const err = $("error");
  err.hidden = !next.error;
  err.textContent = next.error ? `Data problem: ${next.error}` : "";

  const bookings = Array.isArray(next.bookings) ? next.bookings : [];
  const fresh = [];
  if (known === null) {
    known = new Set(bookings.map((b) => b.id));
  } else {
    for (const b of bookings) {
      if (!known.has(b.id)) { known.add(b.id); fresh.push(b); highlightUntil.set(b.id, Date.now() + HIGHLIGHT_MS); }
    }
  }
  renderStats(next.stats);
  renderBookings(bookings);
  renderCalls(Array.isArray(next.calls) ? next.calls : []);
  if (fresh.length) {
    // Bookings are newest first; announce the newest one.
    showToast(fresh[0]);
    setTimeout(() => state && renderBookings(state.bookings || []), HIGHLIGHT_MS + 50);
  }
}

// ---------- connection: SSE first, poll as fallback ----------
function setLive(mode, text) {
  const live = $("live");
  live.dataset.mode = mode;
  $("live-text").textContent = text;
}

let pollTimer = null;
async function pollOnce() {
  try {
    const r = await fetch("/api/state", { cache: "no-store" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    render(await r.json());
    setLive("polling", "Live (polling)");
  } catch {
    setLive("offline", "Offline · retrying");
  }
}
function startPolling() {
  if (pollTimer) return;
  pollOnce();
  pollTimer = setInterval(pollOnce, POLL_MS);
}
function stopPolling() { clearInterval(pollTimer); pollTimer = null; }

function connect() {
  if (!("EventSource" in window)) return startPolling();
  const es = new EventSource("/api/events");
  es.addEventListener("state", (e) => {
    stopPolling();
    setLive("live", "Live");
    try { render(JSON.parse(e.data)); } catch { /* ignore a bad frame; next one replaces it */ }
  });
  // EventSource keeps retrying on its own; poll meanwhile so the screen never goes stale.
  es.onerror = () => startPolling();
}
setInterval(tickRelTimes, TICK_MS);
connect();
