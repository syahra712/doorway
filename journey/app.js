// Doorway live journey: scene player. Every result shown comes from journey/server.mjs running the
// real code (agent/demo.mjs, scanner/scan.mjs, the Mesh scheduler) against its own fresh stage.
const $ = (id) => document.getElementById(id);
function el(tag, cls, children) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  for (const c of [].concat(children ?? [])) if (c !== null && c !== undefined && c !== false) n.append(c instanceof Node ? c : String(c));
  return n;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Team names for the final card: edit this one line.
const TEAM = "StellaNova: Syed Ahnaf Raza, Memoona Iqbal, Hamza Mairaj, Sara Shahid, Umme-Ruman and Manal";
const QS = new URLSearchParams(location.search);
const PACE = Number(QS.get("pace")) || 1;      // ?pace=0.5 halves every timing (rehearsal)
const AUTO = QS.get("auto") === "1";           // ?auto=1 starts playing on load and hides the controls
const REDUCED = matchMedia("(prefers-reduced-motion: reduce)").matches;

let status = null;          // /api/status
let journeyRequest = null;  // the exact text typed and sent to the agent (both runs)
let results = {};           // results of this stage run, by scene id
let scene = 0, playing = false, token = 0, phase = "idle";
// Live runs are never cancelled by moving between scenes (a booking in flight must finish, once):
// inflight[sceneId] is the running scene's promise; re-entering waits for it and replays its result.
// Only Reset aborts them (and the server then kills the processes).
let resetController = new AbortController(), epoch = 0;
const inflight = {};

// ------------------------------------------------------------------ server calls
async function getStatus() {
  const r = await fetch("/api/status", { cache: "no-store" });
  status = await r.json();
  if (!journeyRequest) journeyRequest = status.request;
  renderLive();
  return status;
}

// POST that answers with Server-Sent Events. Resolves with the "done" summary, throws on "error".
async function stream(job, body, onEvent, signal) {
  const res = await fetch(`/api/run/${job}`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify(body || {}), signal });
  if (!res.ok) throw new Error(`Server answered HTTP ${res.status}`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "", done = null, err = null;
  for (;;) {
    const { value, done: end } = await reader.read();
    if (end) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const frame = buf.slice(0, i); buf = buf.slice(i + 2);
      let ev = "message", data = "";
      for (const l of frame.split("\n")) {
        if (l.startsWith("event: ")) ev = l.slice(7);
        else if (l.startsWith("data: ")) data += l.slice(6);
      }
      const obj = data ? JSON.parse(data) : {};
      if (ev === "done") done = obj; else if (ev === "error") err = obj;
      onEvent?.(ev, obj);
    }
  }
  if (err) throw Object.assign(new Error(err.message), { detail: err.detail });
  if (!done) throw new Error("The run ended without a result.");
  return done.summary;
}

// ------------------------------------------------------------------ shared pieces
const brainName = (b) => (b === "gemini" ? "Gemini" : b === "local" ? "local Gemma" : b || "?");
const fmtArgs = (args) => {
  if (args && typeof args === "object") {
    const parts = Object.entries(args).map(([k, v]) => `${k.replace(/_/g, " ")}: ${v}`);
    return parts.length ? parts.join("  ·  ") : "(no arguments)";
  }
  return String(args ?? "");
};
function frame(title, url, child) {
  return el("div", "frame", [
    el("div", "frame-bar", [el("span", "dots", "● ● ●"), el("span", "frame-url", String(url).replace(/\?.*$/, "")), el("span", "frame-title", title)]),
    child,
  ]);
}
function iframe(src, title) {
  const f = document.createElement("iframe");
  f.src = src; f.title = title; f.tabIndex = -1; f.setAttribute("loading", "eager");
  return f;
}
// Wraps an iframe so it lays out at `scale`-inverse size and is shrunk to fit (e.g. 0.7 → 143% wide).
function scaled(f, scale) {
  f.style.width = `${100 / scale}%`; f.style.height = `${100 / scale}%`; f.style.transform = `scale(${scale})`;
  return el("div", "frame-body", f);
}
const waitLoad = (f, ms) => new Promise((r) => { const t = setTimeout(r, ms); f.addEventListener("load", () => { clearTimeout(t); r(); }, { once: true }); });

// Chat pane: the customer's AI assistant, fed by live agent events.
function chatPane(title) {
  const log = el("div", "chat-log");
  const working = el("div", "working", [el("span", "spinner", ""), el("span", null, "Assistant is working… (live)")]);
  working.hidden = true;
  const root = el("section", "chat", [el("header", "chat-head", [el("span", "chat-avatar", "AI"), title]), log, working]);
  const scroll = () => { log.scrollTop = log.scrollHeight; };
  let lastCall = null;
  return {
    root,
    working(on) { working.hidden = !on; },
    user(text) { log.append(el("div", "bubble user", text)); scroll(); },
    tools(names) {
      log.append(el("div", "found", [el("strong", null, `Doorway found ${names.length} agent tools`),
        el("div", "chips", names.map((n) => el("code", "chip", n)))]));
      scroll();
    },
    call(name, args) {
      lastCall = el("div", "call", [
        el("div", "call-head", [el("span", "call-icon", "🔧"), el("code", "call-name", name), el("span", "call-live", "running…")]),
        el("div", "call-args", fmtArgs(args)),
      ]);
      log.append(lastCall); scroll();
    },
    result(ok, text, confirmation) {
      if (!lastCall) return;
      lastCall.querySelector(".call-live").replaceWith(el("span", `call-status ${ok ? "ok" : "bad"}`, ok ? "✓ returned" : "✗ error"));
      lastCall.append(el("div", "call-result", ["↳ ", text]));
      if (confirmation) lastCall.classList.add("booked");
      scroll();
    },
    note(text) { log.append(el("div", "note", text)); scroll(); },
    answer(text) { log.append(el("div", "bubble bot", [el("span", "bubble-who", "Assistant"), text])); scroll(); },
    outcome(ok, title, sub) {
      log.append(el("div", `outcome ${ok ? "ok" : "bad"}`, [el("span", "outcome-mark", ok ? "✓" : "✗"),
        el("div", null, [el("strong", null, title), sub ? el("div", "outcome-sub", sub) : null])]));
      scroll();
    },
  };
}

function feedChat(chat) {
  return (ev, d) => {
    if (ev === "brain") setBrain(d.brain);
    if (ev === "user") chat.user(d.text);
    if (ev === "tools") chat.tools(d.names);
    if (ev === "call") chat.call(d.name, d.args);
    if (ev === "result") chat.result(d.ok, d.text, d.confirmation);
    if (ev === "note") chat.note(d.text);
    if (ev === "answer") { chat.working(false); chat.answer(d.text); }
  };
}
// Replays a cached agent summary into a fresh chat pane (re-entering a scene never re-runs a booking).
function replayChat(chat, s) {
  chat.user(s.request);
  if (s.tools?.length) chat.tools(s.tools);
  for (const c of s.calls) {
    chat.call(c.name, c.args);
    if (c.result !== null) chat.result(c.ok, c.result, c.name === "book_table" && c.result.includes(s.confirmation || "\u0000") ? s.confirmation : null);
  }
  if (s.answer) chat.answer(s.answer);
}

// Score card from a real scanner result.
function scoreCard(label) {
  const R = 88, C = 2 * Math.PI * R;
  const svg = `<svg viewBox="0 0 200 200" aria-hidden="true"><circle cx="100" cy="100" r="${R}" class="ring-bg"/>
    <circle cx="100" cy="100" r="${R}" class="ring-fg" stroke-dasharray="${C}" stroke-dashoffset="${C}" transform="rotate(-90 100 100)"/></svg>`;
  const ring = el("div", "ring"); ring.innerHTML = svg;
  const num = el("div", "score-num", [el("span", "score-val", "–"), el("span", "score-max", "/100")]);
  ring.append(num);
  const grade = el("div", "grade", "Scanning…");
  const bars = el("div", "bars");
  const extra = el("div", "score-extra");
  const root = el("section", "scorecard", [
    el("div", "score-left", [el("div", "score-label", label), ring, grade]),
    el("div", "score-right", [bars, extra]),
  ]);
  return {
    root, extra,
    async show(r, { instant = false, highlight = null } = {}) {
      const fg = ring.querySelector(".ring-fg");
      ring.classList.toggle("good", r.score >= 85); ring.classList.toggle("poor", r.score < 30);
      bars.replaceChildren(...r.categories.map((c) => {
        const fill = el("div", "bar-fill");
        const row = el("div", `bar-row${c.name === highlight ? " hl" : ""}`, [
          el("div", "bar-name", c.name), el("div", "bar-track", fill), el("div", "bar-val", `${c.score}/${c.max}`)]);
        row.dataset.pct = String(c.max ? (100 * c.score) / c.max : 0);
        return row;
      }));
      const dur = instant || REDUCED ? 0 : 1600;
      requestAnimationFrame(() => bars.querySelectorAll(".bar-row").forEach((row, i) => {
        const f = row.querySelector(".bar-fill");
        f.style.transitionDelay = `${dur ? 200 + i * 150 : 0}ms`; f.style.transitionDuration = `${dur ? 900 : 0}ms`;
        f.style.width = `${row.dataset.pct}%`;
      }));
      const val = root.querySelector(".score-val");
      const t0 = performance.now();
      await new Promise((done) => {
        const step = (t) => {
          const k = dur ? Math.min(1, (t - t0) / dur) : 1;
          const e = 1 - Math.pow(1 - k, 3);
          val.textContent = String(Math.round(r.score * e));
          fg.style.strokeDashoffset = String(C * (1 - (r.score / 100) * e));
          if (k < 1) requestAnimationFrame(step); else done();
        };
        requestAnimationFrame(step);
      });
      grade.textContent = r.grade;
    },
  };
}

// Exactly as recorded in scanner/README.md, "Real-world scans (5 Dec 2026, venue Wi-Fi)".
const REAL_SCANS = [
  { site: "example.com", score: 14, actions: "0/50", note: "baseline static page" },
  { site: "foodpanda.pk", score: 23, actions: "0/50", note: "robots.txt blocks GPTBot; AI user-agent gets HTTP 403" },
  { site: "opentable.com", score: 13, actions: "0/50", note: "blocks automated fetches (HTTP 403), so this reflects bot protection, not their partner APIs" },
  { site: "dominos.com.pk", score: 30, actions: "0/50", note: "ordering by phone (tel:) only, as far as an agent can see" },
  { site: "kfcpakistan.com", score: 41, actions: "0/50", note: "good structured content, no agent actions" },
  { site: "cloudflare.com", score: 50, actions: "5/50", note: "full marks on discovery and bot access; publishes an API catalog, no MCP tools" },
];

// ------------------------------------------------------------------ scenes
const SCENES = [
  { id: "title", short: "Intro", time: 5, subs: ["Doorway. Everything you are about to see runs live, on the real system."],
    render(stage) {
      stage.append(el("div", "title-card", [
        el("div", "eyebrow", "Live demo · Café Lahore Brew, Lahore"),
        el("h1", null, ["Doorway: from being ", el("em", null, "read"), " by AI", el("br"), "to being ", el("em", "used", "used"), " by AI agents"]),
        el("p", "lede", "An SDK and runtime that gives any small business real actions an AI agent can take: check a table, book it, and tell the owner."),
        el("div", "title-meta", [el("span", null, `Brain: ${brainName(status?.brain)}`), el("span", null, "Real system, no mock-ups")]),
      ]));
    } },

  { id: "hook", short: "Hook", time: 15,
    subs: ["Tonight, someone in Lahore will open an AI assistant and say: book me a table for four at 8.",
      "The assistant will find a café, read its website and stop. There is no button it can press. Just a phone number.",
      "That café just lost a customer, and it will never know."],
    render(stage) {
      const step = (icon, head, sub, cls = "") => el("div", `hook-step ${cls}`, [el("div", "hook-icon", icon), el("div", "hook-head", head), el("div", "hook-sub", sub)]);
      const steps = [
        step("💬", "“Book me a table for four at 8.”", "A customer asks their AI assistant"),
        step("🔎", "Finds a café, reads its website", "The assistant does the research"),
        step("✗", "No button it can press", "Just a phone number", "bad"),
      ];
      const loss = el("div", "hook-loss", "That café just lost a customer, and it will never know.");
      steps.forEach((x) => x.classList.add("pending")); loss.classList.add("pending");
      stage.append(el("div", "hook", [el("div", "hook-steps", [steps[0], el("div", "hook-arrow", "→"), steps[1], el("div", "hook-arrow", "→"), steps[2]]), loss]));
      return { steps, loss };
    },
    onSub(i, ctx) {
      if (i >= 0) ctx.steps[0].classList.remove("pending");
      if (i >= 1) { ctx.steps[1].classList.remove("pending"); ctx.steps[2].classList.remove("pending"); }
      if (i >= 2) ctx.loss.classList.remove("pending");
    } },

  { id: "request", short: "Request", time: 10, subs: ["Search is moving from ten blue links to agents that act for you.", "But the web was built for humans to read."],
    render(stage) {
      const input = el("div", "compose-text", "");
      const caret = el("span", "caret", "");
      const log = el("div", "chat-log big");
      stage.append(el("div", "solo", el("section", "chat assistant-only", [
        el("header", "chat-head", [el("span", "chat-avatar", "AI"), "Customer's AI assistant"]),
        log,
        el("div", "compose", [input, caret, el("span", "send", "Send ↵")]),
      ])));
      return { input, log };
    },
    async run(ctx, { signal, say }) {
      const text = journeyRequest;
      for (let i = 1; i <= text.length; i++) {
        if (signal.aborted) return;
        ctx.input.textContent = text.slice(0, i);
        await sleep(REDUCED ? 0 : 38 + (text[i - 1] === " " ? 30 : 0));
      }
      await sleep(500);
      ctx.input.textContent = "";
      ctx.log.append(el("div", "bubble user", text));
    } },

  { id: "before", short: "Without Doorway", time: 20, subs: ["Small businesses (cafés, salons, clinics, tutors) run on phone calls and WhatsApp.",
      "An AI can read about them, but it cannot book them.",
      "Big chains will build integrations with their own engineers. Millions of small businesses can't, and they will quietly disappear from the next generation of customers."],
    render(stage) {
      const chat = chatPane("Customer's AI assistant · without Doorway");
      stage.append(el("div", "split", [
        frame("What the agent can read", status.urls.site, iframe(status.urls.site, "Café Lahore Brew website (plain)")),
        chat.root,
      ]));
      return { chat };
    },
    async run(ctx, { signal, cached, say }) {
      const s = cached || await (async () => { ctx.chat.working(true); return stream("agent-before", { request: journeyRequest }, feedChat(ctx.chat), signal); })();
      if (cached) replayChat(ctx.chat, s);
      ctx.chat.working(false);
      const booked = !!s.confirmation;
      const tools = s.calls.map((c) => c.name).join(", ") || "none";
      ctx.chat.outcome(booked, booked ? `Booked ${s.confirmation}` : "Not booked",
        booked ? "" : `The page offers only a phone number and WhatsApp. Tools it could use: ${tools}.`);
      say(booked ? `The assistant booked ${s.confirmation}.`
        : "✗ No booking. The site offers only phone and WhatsApp, so the assistant hands the job back to the customer.");
      return s;
    } },

  // Recorded results (scanner/README.md, "Real-world scans"): live public-site scans are slow and flaky on venue Wi-Fi.
  { id: "gap", short: "The gap is real", time: 20,
    subs: ["We built a scanner that scores any website for whether AI agents can use it.",
      "We scanned some of Pakistan's best-known food brands. AI can read them; some even block AI.",
      "Not one of the sites we scanned lets an AI agent book or order."],
    render(stage) {
      const rows = REAL_SCANS.map((r, i) => {
        const fill = el("div", "bar-fill"); fill.style.transitionDelay = `${300 + i * 250}ms`;
        const row = el("tr", null, [el("td", "gap-site", el("code", null, r.site)),
          el("td", "gap-score", [el("div", "bar-track", fill), el("b", null, String(r.score))]),
          el("td", `gap-actions ${r.actions.startsWith("0/") ? "zero" : ""}`, r.actions), el("td", "gap-note", r.note)]);
        row.style.animationDelay = `${i * 250}ms`;
        requestAnimationFrame(() => requestAnimationFrame(() => { fill.style.width = `${r.score}%`; }));
        return row;
      });
      stage.append(el("div", "solo wide", [
        el("div", "gap-head", [el("h2", null, "The gap is real"), el("span", "gap-badge", "Scanned 5 Dec 2026 · recorded results, not a live scan")]),
        el("table", "gap-table", [el("thead", null, el("tr", null, ["Site", "Agent Readiness (/100)", "Actions", "Notes"].map((h) => el("th", null, h)))),
          el("tbody", null, rows)]),
        el("div", "callout bad", [el("strong", null, "✗ None of these sites exposes an action an AI agent can complete. "), "Scores from scanner/scan.mjs on venue Wi-Fi."]),
      ]));
    } },

  { id: "scanPlain", short: "Scan", time: 12, subs: ["Doorway is an SDK and runtime that gives any small business a door for AI agents, without changing their website.",
      "First, our demo café as it is today, through the same scanner."],
    render(stage) {
      const card = scoreCard("Agent Readiness · café website today");
      stage.append(el("div", "solo wide", [el("div", "scan-target", ["Scanning ", el("code", null, status.urls.site)]), card.root]));
      return { card };
    },
    async run(ctx, { signal, cached, say }) {
      const r = cached || await stream("scan-plain", {}, null, signal);
      await ctx.card.show(r, { instant: !!cached });
      const actions = r.categories.find((c) => c.name === "Actions");
      if (r.humanOnlyChannels?.length && !r.mcp?.tools?.length)
        ctx.card.extra.append(el("div", "callout bad", [el("strong", null, "✗ Booking only via "), r.humanOnlyChannels.join(", "),
          ". A human can use these; an AI agent cannot."]));
      if (r.fixes?.length) ctx.card.extra.append(el("div", "fixes", [el("div", "fixes-head", "Top fixes"),
        el("ol", null, r.fixes.map((f) => el("li", null, [el("b", null, `+${f.points} `), f.fix])))]));
      say(`Score ${r.score}/100: "${r.grade}". Actions ${actions?.score ?? "?"}/${actions?.max ?? "?"}: agents can read it, but cannot do anything.`);
      return r;
    } },

  { id: "scanDoorway", short: "Doorway on", time: 14, subs: ["The owner fills in a simple profile: hours, menu, seats, booking rules.",
      "Doorway publishes it as tools any AI assistant can discover and use, over MCP, the open standard assistants use to call tools.",
      { afterRun: true, text: () => results.scanDoorway ? `Agent-readiness: ${results.scanPlain ? `from ${results.scanPlain.score} ` : ""}to ${results.scanDoorway.score}.` : "Agent-readiness, rescanned live." }],
    render(stage) {
      const toggle = el("div", "toggle", [el("span", "toggle-label", "Doorway"), el("span", "switch", el("span", "knob", "")), el("span", "toggle-state", "OFF")]);
      const card = scoreCard("Agent Readiness · with Doorway");
      const before = results.scanPlain ? el("div", "delta", [`Before: ${results.scanPlain.score}/100`]) : null;
      stage.append(el("div", "solo wide", [el("div", "scan-top", [toggle, el("div", "scan-target", ["Scanning ", el("code", null, status.urls.doorwaySite)]), before]), card.root]));
      return { card, toggle };
    },
    async run(ctx, { signal, cached, say }) {
      if (!cached) await sleep(REDUCED ? 0 : 900);
      ctx.toggle.classList.add("on"); ctx.toggle.querySelector(".toggle-state").textContent = "ON";
      const r = cached || await stream("scan-doorway", {}, null, signal);
      await ctx.card.show(r, { instant: !!cached, highlight: "Actions" });
      const tools = r.mcp?.tools || [];
      if (tools.length) ctx.card.extra.append(el("div", "callout ok", [el("strong", null, `✓ ${tools.length} MCP tools an agent can call`),
        el("div", "chips", tools.map((t) => el("code", "chip", t)))]));
      const a = r.categories.find((c) => c.name === "Actions");
      if (results.scanPlain && ctx.root) ctx.root.querySelector(".delta")?.replaceChildren(`${results.scanPlain.score} → ${r.score}`);
      say(`Score ${results.scanPlain ? `${results.scanPlain.score} → ` : ""}${r.score}/100. Actions ${a?.score ?? "?"}/${a?.max ?? "?"}: agents can now check tables and book.`);
      return r;
    } },

  { id: "after", short: "With Doorway", time: 24, subs: ["Same café, same request. The agent finds Doorway, checks availability, and books.",
      { afterRun: true, text: () => results.after?.confirmation ? `Confirmation ${results.after.confirmation}, and it appears instantly on the owner's screen.` : "No confirmation on this run." },
      { afterRun: true, text: "The rules live in our code, not in the AI: opening hours, seat limits, no double-booking even when two agents book at the same moment. Eighteen automated tests prove it." }],
    render(stage) {
      const chat = chatPane("Customer's AI assistant · with Doorway");
      const dash = iframe(status.urls.dashboard, "Café owner's live dashboard");
      stage.append(el("div", "split dash", [chat.root, frame("Owner's dashboard · live", status.urls.dashboard, scaled(dash, 0.7))]));
      return { chat, dash };
    },
    async run(ctx, { signal, cached, say }) {
      let s = cached;
      if (!s) {
        await waitLoad(ctx.dash, 5000); await sleep(1200); // let the dashboard connect before the booking lands
        if (signal.aborted) return;
        ctx.chat.working(true);
        s = await stream("agent-after", { request: journeyRequest }, feedChat(ctx.chat), signal);
      } else replayChat(ctx.chat, s);
      ctx.chat.working(false);
      if (!s.confirmation) {
        ctx.chat.outcome(false, "No booking this run", "The agent finished without a confirmation. Shown as-is; press Retry.");
        throw Object.assign(new Error("The agent did not complete the booking on this run."), { detail: s.answer || "" });
      }
      const b = s.calls.find((c) => c.name === "book_table" && c.ok)?.args || {};
      const onDash = s.dashboard?.has_confirmation;
      ctx.chat.outcome(true, `Booked · ${s.confirmation}`,
        `${b.party_size ?? "?"} guests · ${b.date ?? ""} ${b.time ?? ""} · ${b.name ?? ""}${onDash ? " · on the owner's dashboard ✓" : ""}`);
      say(`✓ Booked ${s.confirmation} in ${s.elapsed ?? "?"} s with ${s.calls.length} tool calls${onDash ? ", and it is already on the owner's dashboard" : ""}.`);
      return s;
    } },

  { id: "hood", short: "Under the hood", time: 20, subs: ["This is the real exchange: the café's four tools, what the agent sent, and what it got back.",
      "The booking is saved on the café's side, with every agent visit logged.",
      "That log is the start of analytics no business has today: how AI agents see you."],
    render(stage) {
      const panel = (title, body) => el("section", "hood-panel", [el("h3", "hood-title", title), body]);
      const tools = el("div", "hood-body", el("span", "muted", "Listing tools…"));
      const exchange = el("div", "hood-body", el("span", "muted", "…"));
      const saved = el("div", "hood-body", el("span", "muted", "Reading the café's files…"));
      stage.append(el("div", "hood", [
        panel("The café's tools, published over MCP (Model Context Protocol)", tools),
        panel("What the agent sent and got back", exchange),
        panel("Saved on the café's side, with every agent call logged", saved),
      ]));
      return { tools, exchange, saved };
    },
    async run(ctx, { signal, cached, say }) {
      const h = cached || await stream("hood", {}, null, signal);
      const code = (text, cls = "") => el("pre", `code ${cls}`, text);
      const pretty = (t) => { try { return JSON.stringify(JSON.parse(t), null, 2); } catch { return t; } };
      const sig = (t) => `${t.name}(${t.fields.map((f) => `${f.name}${f.required ? "" : "?"}: ${f.type}`).join(", ")})`;
      ctx.tools.replaceChildren(
        el("div", "hood-sub", ["tools/list → ", el("code", null, h.mcpUrl)]),
        code(h.tools.map(sig).join("\n\n"), "sig"),
        el("div", "hood-sub", `${h.tools.length} tools, each with a typed input schema the agent reads.`));
      const a = results.after;
      const bc = a?.calls.find((c) => c.name === "book_table" && c.ok);
      ctx.exchange.replaceChildren(...(bc ? [
        el("div", "hood-sub", "tools/call → book_table, arguments"),
        code(JSON.stringify(bc.args, null, 2)),
        el("div", "hood-sub", "result"),
        code(pretty(bc.result), "ok"),
        el("div", "hood-sub", `Full sequence: ${a.calls.map((c) => c.name).join(" → ")}`),
      ] : [el("div", "callout bad", "✗ No book_table call in this run yet. Run the “With Doorway” scene first.")]));
      const b = h.bookings.at(-1);
      ctx.saved.replaceChildren(
        el("div", "hood-sub", ["bookings.json · ", `${h.bookings.length} booking(s), latest:`]),
        b ? code(JSON.stringify(b, null, 2), "ok") : el("div", "muted", "No bookings saved yet."),
        el("div", "hood-sub", `agent-calls.jsonl · last ${h.callLog.last.length} of ${h.callLog.total} lines`),
        code(h.callLog.last.join("\n") || "(empty)", "log"));
      say(bc
        ? `The agent read the café's tool list, sent typed JSON, got ${a.confirmation} back, and the café saved it and logged every call.`
        : "Live artefacts from this run; no booking has been made yet.");
      return h;
    } },

  { id: "mesh", short: "Mesh", time: 20, subs: ["Bookings never depend on AI. But our own AI features shouldn't need a cloud bill: Mesh runs open Gemma models on machines we already own.",
      "It shares requests across them and keeps answering when one drops, with Gemini's free tier as the backup.",
      "In our earlier test, two laptops split twelve requests evenly, and answered sixteen out of sixteen after one was switched off."],
    render(stage) {
      const names = status.mesh.backends;
      const cards = new Map(names.map((n, i) => [n, el("div", "laptop", [el("div", "laptop-icon", "💻"),
        el("div", "laptop-name", `Laptop ${i + 1}`), el("code", "laptop-id", n), el("div", "laptop-state", "waiting…")])]));
      const gem = el("div", "laptop cloud", [el("div", "laptop-icon", "☁"), el("div", "laptop-name", "Gemini fallback"), el("code", "laptop-id", "free tier"), el("div", "laptop-state", "…")]);
      const timeline = el("div", "timeline");
      stage.append(el("div", "solo wide mesh", [el("div", "laptops", [...cards.values(), gem]), timeline]));
      return { cards, gem, timeline, names };
    },
    async run(ctx, { signal, cached, say }) {
      const rows = new Map();
      const label = (n) => (n === "gemini" ? "Gemini" : `Laptop ${ctx.names.indexOf(n) + 1}`);
      const onEv = (ev, d) => {
        if (ev !== "mesh") return;
        if (d.type === "laptops") ctx.gem.querySelector(".laptop-state").textContent = d.gemini_fallback ? "on (used only if every laptop fails)" : "off (no key set)";
        if (d.type === "request") {
          const row = el("div", "req", [el("div", "req-n", `Request ${d.request}`), el("div", "req-steps", el("span", "muted", `round robin → ${label(d.first_choice)} first`))]);
          rows.set(d.request, row); ctx.timeline.append(row);
        }
        if (d.type === "attempt") {
          const steps = rows.get(d.request)?.querySelector(".req-steps");
          steps?.append(el("span", `hop ${d.ok ? "ok" : "bad"}`, d.ok ? `✓ ${label(d.backend)} answered · ${d.seconds} s` : `✗ ${label(d.backend)}: ${/refused/i.test(d.error) ? "switched off (connection refused)" : d.error}`));
          const card = ctx.cards.get(d.backend);
          if (card) {
            card.classList.add(d.ok ? "up" : "down");
            if (!d.ok && !card.classList.contains("served")) card.querySelector(".laptop-state").textContent = "✗ Switched off";
            if (d.ok) { card.classList.add("served"); card.classList.remove("down"); card.querySelector(".laptop-state").textContent = "✓ Online · answering"; }
          }
        }
        if (d.type === "result" && d.ok) rows.get(d.request)?.append(el("div", "req-answer", `“${d.text}”`));
        if (d.type === "result" && !d.ok) rows.get(d.request)?.append(el("div", "req-answer bad", `✗ Not answered: ${(d.errors || []).join("; ")}`));
      };
      let s = cached;
      if (s) for (const e of s.events) onEv("mesh", e);
      else s = await stream("mesh", {}, onEv, signal);
      for (const [n, card] of ctx.cards) if (!card.classList.contains("up") && !card.classList.contains("down")) card.querySelector(".laptop-state").textContent = "not needed";
      const off = ctx.names.filter((n) => ctx.cards.get(n).classList.contains("down") && !ctx.cards.get(n).classList.contains("served"));
      const served = Object.keys(s.by || {}).map(label);
      say(off.length
        ? `${off.map(label).join(", ")} switched off: the scheduler tried it, it failed instantly, and ${served.join(" and ")} answered. ${s.answered}/${s.total} requests answered.`
        : `${s.answered}/${s.total} requests answered, spread across ${served.join(" and ")}.`);
      return s;
    } },

  { id: "whynow", short: "Why now", time: 14,
    subs: ["Why now: assistants just gained the ability to act, and the standards (MCP, agent cards) have only now appeared.",
      "The plan: the Scanner is free and brings businesses in; Doorway would be a small monthly fee per business.",
      "Next twelve months: a first cohort of cafés, salons and clinics in Karachi and Lahore, then WhatsApp hand-off and payments."],
    render(stage) {
      const col = (head, body, foot) => el("section", "why-col", [el("h3", null, head), el("p", null, body), foot ? el("p", "why-foot", foot) : null]);
      stage.append(el("div", "why", [
        col("Why now", "Assistants just gained the ability to act, and the standards (MCP, agent cards) have only now appeared. Whoever becomes the default door for local businesses wins the long tail."),
        col("Business (our plan)", "The Scanner is free and brings businesses in. Doorway: a small monthly fee per business, cheaper than one lost booking a week.", "A plan, not tested pricing."),
        col("Next 12 months", "A first cohort of cafés, salons and clinics in Karachi and Lahore, then WhatsApp hand-off and payments."),
      ]));
    } },

  { id: "closing", short: "Results", time: 7, end: true, subs: [`We're ${TEAM}. We're building the door through which AI agents reach every local business.`],
    render(stage) {
      const p = results.scanPlain, d = results.scanDoorway, b = results.before, a = results.after, m = results.mesh;
      const na = "not run";
      const stat = (head, big, sub, ok) => el("div", `stat ${ok === true ? "ok" : ok === false ? "bad" : ""}`, [
        el("div", "stat-head", head), el("div", "stat-big", big), el("div", "stat-sub", sub)]);
      const offline = m ? m.events.filter((e) => e.type === "attempt" && !e.ok).map((e) => e.backend) : [];
      stage.append(el("div", "closing", [
        el("h2", null, "Doorway: from being read by AI to being used by AI agents"),
        el("div", "stats", [
          stat("Agent Readiness", p && d ? `${p.score} → ${d.score}` : na, p && d ? `out of 100 · Actions ${p.categories.find((c) => c.name === "Actions")?.score} → ${d.categories.find((c) => c.name === "Actions")?.score}/50` : "", p && d ? true : null),
          stat("Without Doorway", b ? (b.confirmation ? `✓ ${b.confirmation}` : "✗ No booking") : na, b ? `${b.calls.length} tool call(s): ${b.calls.map((c) => c.name).join(", ") || "none"} · ${b.elapsed ?? "?"} s` : "", b ? !!b.confirmation : null),
          stat("With Doorway", a?.confirmation ? `✓ ${a.confirmation}` : a ? "✗ No booking" : na, a ? `${a.calls.map((c) => c.name).join(" → ")} · ${a.elapsed ?? "?"} s${a.dashboard?.has_confirmation ? " · on owner dashboard" : ""}` : "", a ? !!a.confirmation : null),
          stat("Mesh failover", m ? `${m.answered}/${m.total} answered` : na, m ? (offline.length ? `with ${[...new Set(offline)].map((n) => `Laptop ${(status?.mesh?.backends || []).indexOf(n) + 1} (${n})`).join(", ")} switched off` : "all laptops online") : "", m ? m.answered === m.total : null),
        ]),
        el("p", "closing-team", `We're ${TEAM}. We're building the door through which AI agents reach every local business.`),
        el("p", "closing-foot", [el("strong", null, "Real system, no mock-ups. "),
          `Brain: ${brainName(a?.brain || b?.brain || status?.brain)} · stage run #${status?.runId} · ${new Date().toLocaleString()}`]),
      ]));
    } },
];

// ------------------------------------------------------------------ player
function setFact(text) { const f = $("fact"); f.textContent = text || ""; f.hidden = !text; }
function setSub(text) { $("caption").textContent = text || ""; }
function setBrain(b) { if (status) { status.brain = b; renderLive(); } }
function renderLive() {
  const live = $("live");
  if (!status) return;
  const ok = status.ready && !status.error;
  live.classList.toggle("bad", !ok);
  $("live-text").textContent = ok ? `LIVE · brain: ${status.brain}` : status.error ? "Stage error · press R" : "Starting stage…";
}
function renderSteps() {
  $("steps").replaceChildren(...SCENES.map((s, i) => {
    const li = el("li", i < scene ? "done" : i === scene ? "current" : "", [el("span", "step-n", i < scene ? "✓" : String(i + 1)), s.short]);
    if (i === scene) li.setAttribute("aria-current", "step");
    return li;
  }));
}
let sceneFrac = 0;
function renderProgress() {
  const fill = $("progress");
  fill.classList.toggle("working", phase === "working");
  const per = 100 / SCENES.length;
  fill.style.width = `${Math.min(100, per * scene + per * (phase === "end" ? 1 : sceneFrac))}%`;
  $("btn-play").textContent = playing ? "❚❚ Pause" : "▶ Play";
  $("play-state").textContent = phase === "working" ? "● waiting for live result" : phase === "error" ? "✗ step failed" : phase === "end" ? "end" : playing ? "playing" : "paused";
}

function showError(stage, e, retry) {
  stage.querySelector(".error-panel")?.remove();
  const btn = el("button", "primary", "↻ Retry this step");
  btn.type = "button"; btn.onclick = () => { btn.blur(); retry(); };
  const panel = el("div", "error-panel", [el("div", "error-title", ["✗ Live step failed: ", e.message]),
    e.detail ? el("pre", "error-detail", e.detail) : null,
    el("div", "error-actions", [btn, el("span", "muted", "Nothing on this page is faked, so a failure is shown as it happened.")])]);
  stage.append(panel);
  btn.focus();
  setFact(`✗ Live step failed: ${e.message}`);
}

// Subtitles: each scene's narration, each line on screen for a share of the scene's script time
// (by word count). A line marked afterRun waits for the scene's live call to finish.
const subText = (x) => { const t = typeof x === "object" && x !== null ? x.text : x; try { return typeof t === "function" ? t() : t; } catch { return ""; } };
const MIN_AFTER_RUN_MS = 3000;  // the live result stays readable at least this long

async function go(index, { rerun = false } = {}) {
  const my = ++token;
  const isCurrent = () => my === token;
  scene = Math.max(0, Math.min(SCENES.length - 1, index));
  const s = SCENES[scene];
  if (rerun && !inflight[s.id]) delete results[s.id];
  const stage = $("stage");
  stage.replaceChildren();
  stage.dataset.scene = s.id;
  setFact("");
  sceneFrac = 0; phase = s.run ? "working" : "hold";
  renderSteps(); renderProgress();
  const subs = s.subs || [];
  const words = subs.map((x) => Math.max(4, String(subText(x) || "").split(/\s+/).length));
  const total = words.reduce((a, b) => a + b, 0) || 1;
  const durs = words.map((w) => (s.time * 1000 * PACE * w) / total);
  let subIdx = 0, subElapsed = 0, doneSubs = 0;
  setSub(subText(subs[0]));

  if (!status?.ready && !["title", "hook"].includes(s.id)) {
    phase = "error"; playing = false; renderProgress();
    return showError(stage, new Error(status?.error || "The stage is not ready yet."), () => { playing = playing || AUTO; go(scene, { rerun: true }); });
  }
  const ctx = s.render(stage) || {};
  ctx.root = stage;
  s.onSub?.(0, ctx);

  let runDone = !s.run, failed = false, afterRun = 0;
  if (s.run) {
    const say = (t) => { if (isCurrent()) setFact(t); };
    const myEpoch = epoch, signal = resetController.signal;
    (async () => {
      if (inflight[s.id] && s.id !== "request") {            // started on an earlier visit: let it finish, then replay it here
        say("Finishing the live run started earlier…");
        await inflight[s.id].catch(() => {});
        if (!isCurrent()) return undefined;
        say("");
      }
      const cached = s.id in results ? results[s.id] : null;
      const p = s.run(ctx, { signal, cached, say });
      if (!cached && s.id !== "request") {
        inflight[s.id] = p;
        p.then((out) => { if (epoch === myEpoch && out !== undefined && !["request", "hood"].includes(s.id)) results[s.id] = out; }, () => {})
          .finally(() => { if (inflight[s.id] === p) delete inflight[s.id]; });
      }
      return p;
    })().then(() => {
      if (!isCurrent()) return;
      runDone = true; phase = "hold"; renderProgress();
    }).catch((e) => {
      if (!isCurrent() || e.name === "AbortError") return;
      failed = true; playing = false; phase = "error"; renderProgress();
      showError(stage, e, () => { playing = playing || AUTO; go(scene, { rerun: true }); });
    });
  }
  let last = performance.now();
  for (;;) {
    await sleep(100);
    if (!isCurrent() || failed) return;
    const now = performance.now();
    const dt = playing ? now - last : 0;
    last = now;
    if (runDone) afterRun += dt;
    subElapsed += dt;
    if (subElapsed >= durs[subIdx]) {
      if (subIdx < subs.length - 1) {
        const next = subs[subIdx + 1];
        if (!next?.afterRun || runDone) { subIdx++; subElapsed = 0; setSub(subText(subs[subIdx])); s.onSub?.(subIdx, ctx); }
      } else doneSubs = 1;
    }
    if (!subs.length) doneSubs = 1;
    const done = durs.slice(0, subIdx).reduce((a, b) => a + b, 0) + Math.min(subElapsed, durs[subIdx] || 0);
    sceneFrac = Math.min(1, done / (s.time * 1000 * PACE || 1));
    renderProgress();
    if (doneSubs && runDone && (s.run ? afterRun >= MIN_AFTER_RUN_MS * PACE : true)) {
      if (s.end) { playing = false; phase = "end"; renderProgress(); return; }
      if (playing) return go(scene + 1);
    }
  }
}

function togglePlay() {
  if (phase === "end" && !playing) return;
  playing = !playing;
  if (playing && phase === "error") return go(scene, { rerun: true });
  renderProgress();
}

async function reset() {
  resetController.abort(); resetController = new AbortController(); epoch++; token++; playing = false;
  for (const k of Object.keys(inflight)) delete inflight[k];
  $("overlay").hidden = false;
  $("overlay-text").textContent = "Resetting stage: new servers, fresh data (next booking is DW-0001)…";
  try {
    await fetch("/api/reset", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  } catch { /* status below shows the problem */ }
  results = {}; journeyRequest = null;
  await getStatus().catch(() => {});
  $("overlay").hidden = true;
  playing = AUTO;
  go(0);
}

// ------------------------------------------------------------------ input
document.addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === " ") { e.preventDefault(); togglePlay(); }
  else if (e.key === "ArrowRight") { e.preventDefault(); go(scene + 1); }
  else if (e.key === "ArrowLeft") { e.preventDefault(); go(scene - 1); }
  else if (e.key === "r" || e.key === "R") reset();
  else if (e.key === "h" || e.key === "H") document.body.classList.toggle("hide-controls");
});
const click = (id, fn) => $(id).addEventListener("click", (e) => { e.currentTarget.blur(); fn(); });
click("btn-play", togglePlay);
click("btn-prev", () => go(scene - 1));
click("btn-next", () => go(scene + 1));
click("btn-reset", reset);

// ------------------------------------------------------------------ boot
(async function boot() {
  for (;;) {
    try { await getStatus(); if (status.ready || status.error) break; } catch { $("live-text").textContent = "Journey server not reachable"; }
    await sleep(500);
  }
  if (AUTO) { playing = true; document.body.classList.add("hide-controls"); }
  go(0);
  setInterval(() => getStatus().catch(() => { status = { ...(status || {}), ready: false, error: "Journey server not reachable" }; renderLive(); }), 3000);
})();
