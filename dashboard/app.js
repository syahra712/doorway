// Doorway owner dashboard client. Live via Server-Sent Events; polls /api/state every 3 s if SSE fails.
"use strict";

const POLL_MS = 3000;
const HIGHLIGHT_MS = 12000;
const TOAST_MS = 8000;

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined && text !== null) n.textContent = String(text);
  return n;
};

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
function timeOf(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "–";
  try { return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: tz }); }
  catch { return d.toLocaleTimeString("en-GB"); }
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
function argsText(c) {
  const a = c.args || {};
  const parts = [];
  if (a.party_size !== undefined) parts.push(`${a.party_size} ${Number(a.party_size) === 1 ? "guest" : "guests"}`);
  if (a.date) parts.push(dateLabel(a.date).main);
  if (a.time) parts.push(a.time);
  if (parts.length) return parts.join(" · ");
  const rest = Object.entries(a).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`);
  return rest.length ? rest.join(", ") : "";
}
const agentName = (s) => (s && String(s).trim()) || "unknown agent";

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
    const idCell = el("td", "id", b.id || "–");
    if (isNew) idCell.append(el("span", "badge-new", "NEW"));
    if (b.status && b.status !== "confirmed") idCell.append(el("span", "sub", b.status));
    const d = dateLabel(b.date);
    const dateCell = el("td", null, d.main);
    if (d.sub) dateCell.append(el("span", "sub", d.sub));
    tr.append(
      idCell,
      dateCell,
      el("td", null, b.time || "–"),
      el("td", "num", b.party_size ?? "–"),
      el("td", null, b.name || "–"),
      el("td", "agent", agentName(b.agent)),
    );
    return tr;
  });
  body.replaceChildren(...rows);
  $("bookings-empty").hidden = bookings.length > 0;
}

let shownCalls = null; // keys of calls already on screen (null until first render)
const callKey = (c) => `${c.at}|${c.tool}|${c.agent}`;
function renderCalls(calls) {
  const list = $("activity");
  const items = calls.map((c) => {
    const li = el("li");
    if (shownCalls && !shownCalls.has(callKey(c))) li.className = "is-new";
    const t = el("time", null, timeOf(c.at));
    t.dateTime = c.at || "";
    const what = el("span", "what", TOOL_LABEL[c.tool] || c.tool);
    if (TOOL_LABEL[c.tool]) what.append(el("span", "tool", c.tool));
    const ok = c.ok === true;
    const status = el("span", `status ${ok ? "ok" : "fail"}`, ok ? "\u2713 OK" : "\u2715 Failed");
    li.append(t, what, status);
    const args = argsText(c);
    if (args) li.append(el("span", "args", args));
    li.append(el("span", "who", `by ${agentName(c.agent)}`));
    return li;
  });
  list.replaceChildren(...items);
  shownCalls = new Set(calls.map(callKey));
  $("activity-empty").hidden = calls.length > 0;
}

let toastTimer = null;
function showToast(booking) {
  const t = $("toast");
  const guests = booking.party_size ? `${booking.party_size} ${Number(booking.party_size) === 1 ? "guest" : "guests"}` : "";
  const when = [dateLabel(booking.date).main, booking.time].filter(Boolean).join(" at ");
  t.replaceChildren(
    document.createTextNode(`New booking ${booking.id} by ${agentName(booking.agent)}`),
    el("span", "toast-sub", [guests, when, booking.name ? `for ${booking.name}` : ""].filter(Boolean).join(" · ")),
  );
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, TOAST_MS);
}

function render(next) {
  state = next;
  if (next.business) {
    tz = next.business.timezone || tz;
    $("biz-name").textContent = next.business.name;
    $("biz-address").textContent = next.business.address || "";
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
connect();
