// Doorway simulation: replays data/run.json, a recording of one complete run of the live journey
// (journey/server.mjs). Nothing here talks to a server other than this site; every value on screen is read
// from the recording. Agent steps replay at the recorded speed; the fast steps (scans, Mesh) are slowed
// down so they can be followed, and say so.
(() => {
  "use strict";
  const REDUCED = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const ABORT = Symbol("abort");
  const $ = (id) => document.getElementById(id);

  // ------------------------------------------------------------ DOM helpers (no innerHTML with data)
  function h(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    if (attrs) for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === "class") n.className = v;
      else if (k === "text") n.textContent = v;
      else if (k === "style") n.style.cssText = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? "" : v);
    }
    for (const c of kids.flat(Infinity)) if (c !== null && c !== undefined && c !== false) n.append(c instanceof Node ? c : String(c));
    return n;
  }
  const SVGNS = "http://www.w3.org/2000/svg";
  function svg(markup, cls) {
    // Static icon markup authored in this file only (never data).
    const t = document.createElementNS(SVGNS, "svg");
    t.setAttribute("viewBox", "0 0 24 24"); t.setAttribute("aria-hidden", "true");
    if (cls) t.setAttribute("class", cls);
    t.innerHTML = markup;
    return t;
  }
  const ICON = {
    wrench: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.1L4 16.7 7.3 20l5.3-5.3a4 4 0 0 0 5.1-5.4l-2.5 2.5-2.4-.6-.6-2.4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
    check: '<circle cx="12" cy="12" r="11" fill="currentColor" opacity=".25"/><path d="M7 12.5l3.2 3.2L17.5 8.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>',
    send: '<path d="M4 12l16-8-6 16-2.5-6.5z" fill="currentColor"/>',
    laptop: '<rect x="4" y="4" width="16" height="11" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M2 18h20l-1.5 2h-17z" fill="currentColor"/>',
    cal: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3.5 10h17M8 3v4M16 3v4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  };

  // Tiny Markdown subset the agent's answers use: paragraphs, "*   " bullets, **bold**.
  function inlineMd(text) {
    const out = []; const re = /\*\*(.+?)\*\*/g; let last = 0, m;
    while ((m = re.exec(text))) { if (m.index > last) out.push(text.slice(last, m.index)); out.push(h("strong", { text: m[1] })); last = re.lastIndex; }
    if (last < text.length) out.push(text.slice(last));
    return out;
  }
  function md(text) {
    const frag = document.createDocumentFragment();
    for (const block of String(text).split(/\n\s*\n/)) {
      const lines = block.split("\n").filter((l) => l.trim());
      let p = null, ul = null;
      for (const l of lines) {
        if (/^\s*[*-]\s+/.test(l)) {
          p = null;
          if (!ul) { ul = h("ul"); frag.append(ul); }
          ul.append(h("li", null, inlineMd(l.replace(/^\s*[*-]\s+/, ""))));
        } else {
          ul = null;
          if (p) p.append(h("br")); else { p = h("p"); frag.append(p); }
          p.append(...inlineMd(l));
        }
      }
    }
    return frag;
  }
  // JSON with syntax colours, built from text nodes.
  function jsonCode(value, label) {
    const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
    const pre = h("pre", { class: "code", tabindex: "0", "aria-label": label || "JSON" });
    const re = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|([{}[\],])/g;
    let last = 0, m;
    while ((m = re.exec(text))) {
      if (m.index > last) pre.append(text.slice(last, m.index));
      if (m[1]) { pre.append(h("span", { class: m[2] ? "k" : "s", text: m[1] })); if (m[2]) pre.append(m[2]); }
      else if (m[3]) pre.append(h("span", { class: "b", text: m[3] }));
      else if (m[4]) pre.append(h("span", { class: "n", text: m[4] }));
      else pre.append(h("span", { class: "p", text: m[5] }));
      last = re.lastIndex;
    }
    if (last < text.length) pre.append(text.slice(last));
    return pre;
  }
  const tryJson = (s) => { try { return JSON.parse(s); } catch { return null; } };
  const fmtS = (ms) => `${(ms / 1000).toFixed(1)} s`;
  const plainUrl = (u) => String(u || "").replace(/^https?:\/\//, "").replace(/\?.*$/, "");

  // ------------------------------------------------------------ player state
  const state = {
    run: null, steps: [], index: 0, playing: false, speed: 1, token: 0,
    phase: "idle", // animating | dwell | instant | ended
    stepStart: 0, stepEstimate: 1, started: false, autoPaused: false, done: new Set(),
  };
  const clock = { t: 0, last: performance.now() };
  function now() {
    const p = performance.now();
    if (state.playing) clock.t += (p - clock.last) * state.speed;
    clock.last = p;
    return clock.t;
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function waitClock(ms, token) {
    const target = now() + ms;
    while (now() < target) {
      await sleep(30);
      if (token !== state.token) throw ABORT;
    }
    if (token !== state.token) throw ABORT;
  }

  // ------------------------------------------------------------ elements
  const sim = $("sim"), stage = $("sim-stage"), rail = $("sim-rail"), caption = $("sim-caption");
  const btnPlay = $("sim-play"), btnPrev = $("sim-prev"), btnNext = $("sim-next"), btnSpeed = $("sim-speed"), btnRestart = $("sim-restart");
  const playLabel = $("sim-play-label"), bar = $("sim-progress-bar"), clockEl = $("sim-clock");
  if (!sim) return;

  // ------------------------------------------------------------ shared pieces
  function panel(barKids, bodyKids, cls) {
    const body = h("div", { class: "panel-body" }, bodyKids);
    return { root: h("section", { class: `panel ${cls || ""}` }, h("div", { class: "panel-bar" }, barKids), body), body };
  }
  const dots = () => h("span", { class: "dots", "aria-hidden": "true" }, h("i"), h("i"), h("i"));
  function brainText(run) {
    const b = run.status.brain;
    if (b === "local") return `local Gemma${run.brainModel?.id ? ` · ${run.brainModel.id.replace(/\.gguf$/, "")}` : ""}`;
    if (b === "gemini") return "Gemini";
    return b || "unknown";
  }

  function chatPanel(title, run) {
    const p = panel([h("span", { class: "chat-head-ico", "aria-hidden": "true" }, "AI"), h("span", { class: "chat-head-title", text: title }),
      h("span", { class: "brain-chip", title: `${brainText(run)}${run.brainModel?.runtime ? `, ${run.brainModel.runtime}` : ""}` }, `brain: ${run.status.brain === "local" ? "local Gemma" : brainText(run)}`)], [], "chat");
    p.body.setAttribute("aria-label", `${title}, replayed conversation`);
    const scroll = () => { p.body.scrollTop = p.body.scrollHeight; };
    let thinking = null, lastCall = null;
    return {
      root: p.root,
      think(on, label) {
        if (thinking) { thinking.remove(); thinking = null; }
        if (on) { thinking = h("div", { class: "thinking" }, h("span", { class: "dots3", "aria-hidden": "true" }, h("i"), h("i"), h("i")), label || "Assistant is thinking…"); p.body.append(thinking); scroll(); }
      },
      add(node) { if (thinking) p.body.insertBefore(node, thinking); else p.body.append(node); scroll(); return node; },
      user(text) { return this.add(h("div", { class: "msg msg-user" }, text)); },
      bot(text) { return this.add(h("div", { class: "msg msg-bot" }, h("span", { class: "msg-who", text: "Assistant" }), md(text))); },
      tools(names) { return this.add(h("div", { class: "found" }, h("strong", { text: `Doorway found ${names.length} agent tools` }), h("div", { class: "chips" }, names.map((n) => h("code", { text: n }))))); },
      call(name, args, t) {
        const status = h("span", { class: "tool-status run", text: "running…" });
        lastCall = h("div", { class: "tool-call" },
          h("div", { class: "tool-call-head" }, svg(ICON.wrench, "tool-ico"), h("code", { text: name }), status, h("span", { class: "t", title: "time since the agent run started, as recorded", text: `t+${fmtS(t)}` })),
          h("div", { class: "tool-args", text: typeof args === "object" ? JSON.stringify(args) : String(args) }));
        lastCall._status = status;
        return this.add(lastCall);
      },
      result(ok, text, booked) {
        if (!lastCall) return;
        lastCall._status.className = `tool-status ${ok ? "ok" : "bad"}`;
        lastCall._status.textContent = ok ? "✓ returned" : "✗ error";
        lastCall.append(h("div", { class: "tool-result", text }));
        if (booked) lastCall.classList.add("booked");
        scroll();
      },
      outcome(ok, title, sub) {
        return this.add(h("div", { class: `outcome ${ok ? "ok" : "bad"}` }, h("span", { class: "outcome-mark", "aria-hidden": "true" }, ok ? "✓" : "✗"),
          h("div", null, h("strong", { text: title }), sub ? h("span", { class: "sub", text: sub }) : null)));
      },
    };
  }

  // Replays one recorded agent run into a chat panel at the recorded timing.
  async function replayAgent(ctx, chat, step, hooks = {}) {
    const events = step.events.filter((e) => !["line", "start", "done", "note"].includes(e.event));
    let t = 0, elapsed = null;
    for (const e of events) {
      await ctx.wait(Math.max(0, e.t - t)); t = e.t;
      const d = e.data;
      if (e.event === "user") { chat.user(d.text); chat.think(true); }
      else if (e.event === "tools") { chat.tools(d.names); }
      else if (e.event === "call") { chat.think(false); chat.call(d.name, d.args, e.t); hooks.call?.(d); }
      else if (e.event === "result") { chat.result(d.ok, d.text, !!d.confirmation); hooks.result?.(d); chat.think(true); }
      else if (e.event === "answer") { chat.think(false); chat.bot(d.text); }
      else if (e.event === "elapsed") { elapsed = d.seconds; }
      else if (e.event === "error") { chat.think(false); chat.outcome(false, "The recorded run reported an error", d.message); }
    }
    chat.think(false);
    return elapsed;
  }

  function gauge(score) {
    const r = 52, c = 2 * Math.PI * r;
    const s = document.createElementNS(SVGNS, "svg"); s.setAttribute("viewBox", "0 0 120 120"); s.setAttribute("aria-hidden", "true");
    const mk = (cls, w) => { const n = document.createElementNS(SVGNS, "circle"); n.setAttribute("cx", "60"); n.setAttribute("cy", "60"); n.setAttribute("r", String(r)); n.setAttribute("fill", "none"); n.setAttribute("stroke-width", String(w)); n.setAttribute("class", cls); return n; };
    const track = mk("track", 11), val = mk("val", 11);
    val.setAttribute("stroke-linecap", "round"); val.setAttribute("stroke-dasharray", String(c)); val.setAttribute("stroke-dashoffset", String(c));
    s.append(track, val);
    const num = h("b", { text: "0" });
    const root = h("div", { class: "gauge", role: "img", "aria-label": `Agent Readiness score ${score} out of 100` }, s, h("div", { class: "gauge-num", "aria-hidden": "true" }, num, h("span", { text: "/ 100" })));
    return {
      root,
      async set(ctx, from = 0) {
        const color = score >= 85 ? "#15803d" : score >= 30 ? "#a65f00" : "#b42318";
        val.setAttribute("stroke", color);
        if (ctx.instant) { val.setAttribute("stroke-dashoffset", String(c * (1 - score / 100))); num.textContent = String(score); return; }
        void val.getBoundingClientRect();
        val.setAttribute("stroke-dashoffset", String(c * (1 - score / 100)));
        const steps = 28;
        for (let i = 1; i <= steps; i++) { await ctx.wait(1400 / steps); num.textContent = String(Math.round(from + (score - from) * (i / steps))); }
      },
    };
  }

  function scannerView(sum, label, opts = {}) {
    const g = gauge(sum.score);
    const ok = sum.score >= 85;
    const gaugeWrap = h("div", { class: "gauge-wrap" }, g.root,
      h("div", null, h("div", { class: `grade ${ok ? "ok" : "bad"}`, text: sum.grade }), h("p", { class: "scan-url", text: `${label} · ${plainUrl(sum.url)}` })));
    const cats = sum.categories.map((c) => {
      const pct = c.max ? (c.score / c.max) * 100 : 0;
      const fill = h("i");
      const isActions = c.name === "Actions";
      const node = h("div", { class: `cat ${c.score === 0 ? "zero" : ""} ${c.score === c.max ? "full" : ""} ${isActions ? "cat-actions" : ""}` },
        h("div", { class: "cat-head" }, h("strong", { text: c.name }), h("span", { text: `${c.score}/${c.max}` })),
        h("div", { class: "cat-bar", role: "img", "aria-label": `${c.name}: ${c.score} of ${c.max}` }, fill),
        isActions || opts.allChecks ? h("ul", { class: "cat-checks" }, c.checks.map((k) => h("li", { title: k.detail || "" },
          h("span", { class: `mk ${k.pass ? "ok" : "no"}`, "aria-hidden": "true" }, k.pass ? "✓" : "✗"),
          h("span", null, h("span", { class: "visually-hidden", text: k.pass ? "Pass: " : "Fail: " }), k.label, k.detail ? h("span", { class: "muted", text: ` · ${k.detail}` }) : null),
          h("span", { class: "pts", text: `${k.earned}/${k.points}` })))) : null);
      node._fill = fill; node._pct = pct;
      return node;
    });
    return {
      gaugeWrap, cats,
      async animate(ctx, from) {
        const run = g.set(ctx, from);
        if (ctx.instant) { cats.forEach((n) => { n._fill.style.width = `${n._pct}%`; }); return run; }
        for (const n of cats) { await ctx.wait(160); n._fill.style.width = `${n._pct}%`; }
        await run;
      },
    };
  }

  // Owner dashboard, rendered from the dashboard's /api/state captured right after the booking.
  const TOOL_LABEL = { get_business_info: "Read business info", get_menu: "Read the menu", check_availability: "Checked availability", book_table: "Booked a table" };
  function agentName(raw) {
    const m = /^doorway-demo-agent\s*\(([^)]{1,40})\)/i.exec(String(raw || ""));
    if (m) return `AI assistant · ${({ gemini: "Gemini", local: "Local model" })[m[1].toLowerCase()] || m[1]}`;
    return raw || "Unknown agent";
  }
  const pkTime = (iso) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Karachi" });
  const dayLabel = (ymd, today) => {
    const pretty = new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
    return ymd === today ? { main: "Today", sub: pretty } : { main: pretty, sub: ymd };
  };
  function dashboard(ds) {
    const b = ds.business;
    const statVals = h("div", { class: "stats4" });
    const toastSlot = h("div");
    const content = h("div", { style: "display:flex;flex-direction:column;gap:12px" });
    const p = panel([dots(), h("span", { class: "url", text: "Owner dashboard" }), h("span", { class: "tag", text: "Café owner's view" })], [
      h("div", { class: "dash-head" }, h("div", null, h("h4", { text: b.name }), h("span", { class: "addr", text: `${b.address} · Open daily ${b.hours.open}–${b.hours.close}` })),
        h("span", { class: "live" }, h("i", { "aria-hidden": "true" }), "Live")),
      toastSlot, statVals, content,
    ], "dash");
    p.root.id = "sim-dash";
    const stat = (v, label, bump) => h("div", { class: `stat4 ${bump ? "bump" : ""}` }, h("b", { text: String(v) }), h("span", { text: label }));
    function renderEmpty() {
      // A fresh stage has no data yet: this is the dashboard's own empty state.
      statVals.replaceChildren(stat(0, "Agent visits"), stat(0, "Bookings today"), stat(0, "Guests"), stat("–", "Success rate"));
      content.replaceChildren(h("div", { class: "dash-empty" }, h("strong", { text: "No AI bookings yet" }), "When an AI agent books a table, it appears here instantly."));
    }
    function renderFull(withToast) {
      const s = ds.stats;
      statVals.replaceChildren(stat(s.agent_visits, "Agent visits", withToast), stat(s.bookings_today, "Bookings today", withToast),
        stat(s.guests_total, "Guests", withToast), stat(`${s.success_rate}%`, "Success rate", withToast));
      const bk = ds.bookings[0];
      if (withToast && bk) {
        const when = dayLabel(bk.date, ds.today);
        toastSlot.replaceChildren(h("div", { class: "dash-toast", role: "status" }, svg(ICON.check),
          h("div", null, "New booking ", h("strong", { text: bk.id }), h("span", { text: `${bk.party_size} guests · ${when.main} at ${bk.time} · for ${bk.name} · booked by ${agentName(bk.agent)}, no phone call needed` }))));
      }
      content.replaceChildren(
        h("p", { class: "subhead", text: "Bookings by AI agents" }),
        h("table", { class: "dash-table" },
          h("caption", { class: "visually-hidden", text: "Bookings made by AI agents" }),
          h("thead", null, h("tr", null, ["Confirmation", "When", "Guests", "Name", "Booked by"].map((t) => h("th", { scope: "col", text: t })))),
          h("tbody", null, ds.bookings.map((x) => {
            const d = dayLabel(x.date, ds.today);
            return h("tr", null, h("td", { class: "id" }, x.id, withToast ? h("span", { class: "new", text: "NEW" }) : null),
              h("td", null, `${d.main} · ${x.time}`, h("span", { class: "sub", text: d.sub })),
              h("td", { text: String(x.party_size) }), h("td", { text: x.name }),
              h("td", null, agentName(x.agent), h("span", { class: "sub", text: `at ${pkTime(x.created_at)} PKT` })));
          }))),
        h("p", { class: "subhead", text: "Agent activity · latest first" }),
        h("ol", { class: "feed" }, ds.calls.map((c) => h("li", { class: c.tool === "book_table" && c.ok ? "booking" : "" },
          h("div", null, h("span", { class: "what", text: TOOL_LABEL[c.tool] || c.tool }), h("span", { class: "tool", text: c.tool }),
            h("span", { class: "args", text: [c.args?.party_size ? `${c.args.party_size} guests` : "", c.args?.date ? dayLabel(c.args.date, ds.today).main : "", c.args?.time || ""].filter(Boolean).join(" · ") })),
          h("div", { class: "side" }, h("span", { class: c.ok ? "ok" : "", text: c.ok ? "✓ OK" : "✕ Failed" }), `${pkTime(c.at)} PKT`)))),
      );
    }
    return { root: p.root, renderEmpty, renderFull };
  }

  // ------------------------------------------------------------ the steps
  function buildSteps(run) {
    const S = run.steps;
    const summary = (k) => S[k].events.find((e) => e.event === "done")?.data.summary;
    const scanPlain = summary("scanPlain"), scanDoorway = summary("scanDoorway");
    const before = summary("agentBefore"), after = summary("agentAfter"), hood = summary("hood"), mesh = summary("mesh");
    const request = run.status.request;
    const lastT = (k) => Math.max(...S[k].events.map((e) => e.t));

    return [
      {
        id: "request", label: "Request", dwell: 3000, estimate: () => request.length * 38 + 1400,
        caption: "Someone in Lahore opens an AI assistant and asks it to book a table. The exact same words go to the agent in both runs.",
        async run(ctx, root) {
          const typed = h("span", { class: "typed" });
          const caret = h("span", { class: "caret", "aria-hidden": "true" });
          const sendBtn = h("span", { class: "send-btn", "aria-hidden": "true" }, svg(ICON.send));
          const screen = h("div", { class: "phone-screen" },
            h("div", { class: "phone-top" }, h("span", { class: "chat-head-ico", "aria-hidden": "true" }, "AI"), "AI assistant"),
            h("p", { class: "phone-greet", text: "How can I help tonight?" }),
            h("div", { class: "typing-box" }, h("span", { class: "visually-hidden", text: "Typed request: " }), typed, caret, sendBtn));
          root.append(sceneTitle("The request", "Typed into the customer's AI assistant"),
            h("div", { class: "request-scene" }, h("div", { class: "phone" }, screen),
              h("dl", { class: "request-meta" },
                metaRow("What the customer typed", `“${request}”`),
                metaRow("Who acts on it", `An AI agent (agent/demo.mjs), brain: ${brainText(run)}${run.brainModel?.runtime ? `, ${run.brainModel.runtime.replace(/ \(.*\)$/, "")}` : ""}`),
                metaRow("The café", "Café Lahore Brew, a fictional demo café that takes bookings by phone and WhatsApp"),
                metaRow("Recorded", recordedText(run)))));
          if (ctx.instant) { typed.textContent = request; }
          else for (let i = 1; i <= request.length; i++) { typed.textContent = request.slice(0, i); await ctx.wait(32); }
          await ctx.wait(500);
          caret.remove(); sendBtn.classList.add("sent");
          const greet = screen.querySelector(".phone-greet");
          greet.replaceWith(h("div", { class: "msg msg-user", style: "margin:16px 0 auto auto" }, request));
          typed.textContent = "";
        },
      },
      {
        id: "before", label: "Without Doorway", dwell: 6000, estimate: () => lastT("agentBefore") + 800,
        caption: "Without Doorway, the agent reads the café's website, finds only a phone number and WhatsApp, and gives up: it tells the customer to call.",
        async run(ctx, root) {
          const site = siteFrame(run.status.urls.site, "Café website (plain)");
          const chat = chatPanel("Customer's AI assistant", run);
          root.append(sceneTitle("Without Doorway", `Recorded agent run: ${before.elapsed} s, replayed at the recorded speed`), h("div", { class: "scene-grid" }, site.root, chat.root));
          site.start();
          const elapsed = await replayAgent(ctx, chat, S.agentBefore, {
            call: () => { site.scan(ctx); },
            result: () => { site.scrollTo("book", ctx); },
          });
          await ctx.wait(400);
          const booked = !!before.confirmation;
          chat.outcome(booked, booked ? "Booked" : "No booking", `The agent could only point to the phone and WhatsApp. Agent run: ${elapsed ?? before.elapsed} s.`);
        },
      },
      {
        id: "scan", label: `Scan: ${scanPlain.score}/100`, dwell: 6500, estimate: () => 2600,
        caption: `Our Scanner scores the plain café site ${scanPlain.score}/100: Actions ${catOf(scanPlain, "Actions")}. An agent can read it, but there is nothing it can use.`,
        async run(ctx, root) {
          const v = scannerView(scanPlain, "Café site (plain)");
          const left = h("div", null, v.gaugeWrap,
            scanPlain.humanOnlyChannels?.length ? h("div", { class: "fixes" }, h("h4", { text: "Only human channels found" }), h("div", { class: "chips" }, scanPlain.humanOnlyChannels.map((c) => h("span", { class: "pill pill-bad", text: c })))) : null);
          root.append(sceneTitle("Agent Readiness scan: plain site", `node scanner/scan.mjs ${plainUrl(scanPlain.url)} --json (recorded in ${fmtS(S.scanPlain.durationMs)})`),
            h("div", { class: "scanner" }, left, h("div", null, h("div", { class: "cats" }, v.cats),
              h("div", { class: "fixes" }, h("h4", { text: "Top fixes the Scanner suggests" }), h("ol", null, scanPlain.fixes.map((f) => h("li", null, f.fix, h("span", { class: "muted", text: ` (+${f.points})` }))))))));
          await v.animate(ctx, 0);
        },
      },
      {
        id: "doorway", label: `Doorway on: ${scanDoorway.score}`, dwell: 7500, estimate: () => 4200,
        caption: `Switch on Doorway. The café's page looks the same, but now carries a sign at /.well-known/mcp.json pointing to its MCP server. Rescan: ${scanDoorway.score}/100, Actions ${catOf(scanDoorway, "Actions")}, ${scanDoorway.mcp.tools.length} tools found.`,
        async run(ctx, root) {
          const sw = h("span", { class: "switch", role: "img", "aria-label": "Doorway switched on" });
          const v = scannerView(scanDoorway, "Café site (Doorway on)");
          const sign = run.sign?.body ? h("div", { class: "code-panel", style: "margin-top:14px" },
            h("div", { class: "code-label" }, "The sign", h("span", { class: "src", text: `GET ${run.sign.url} · ${run.sign.status} ${run.sign.contentType}` })),
            jsonCode(run.sign.body, "The sign: contents of /.well-known/mcp.json")) : null;
          const mcp = scanDoorway.mcp;
          const tools = h("div", { class: "fixes" }, h("h4", { text: `MCP endpoint ${mcp.connected ? "connected" : "not connected"} · ${mcp.tools.length} tools listed` }),
            h("div", { class: "chips" }, mcp.tools.map((t) => h("code", { text: t }))));
          root.append(sceneTitle("Switch on Doorway, rescan", `node scanner/scan.mjs ${plainUrl(scanDoorway.url)} --json (recorded in ${fmtS(S.scanDoorway.durationMs)})`),
            h("div", { class: "switch-row" }, sw, h("div", null, h("div", { class: "switch-label", text: "Doorway on" }), h("div", { class: "switch-sub", text: "Same website for customers. Added: the sign, schema.org page data with a ReserveAction, and a Link header, all generated from the café's profile." }))),
            h("div", { class: "scanner" }, h("div", null, v.gaugeWrap, sign), h("div", null, h("div", { class: "cats" }, v.cats), tools,
              scanDoorway.fixes?.length ? h("div", { class: "fixes" }, h("h4", { text: "Left to fix" }), h("ol", null, scanDoorway.fixes.map((f) => h("li", null, f.fix)))) : null)));
          if (!ctx.instant) await ctx.wait(500);
          sw.classList.add("on");
          if (!ctx.instant) await ctx.wait(600);
          await v.animate(ctx, 0);
        },
      },
      {
        id: "book", label: "Agent books", dwell: 7500, estimate: () => lastT("agentAfter") + 1000,
        caption: `Same café, same request. The agent finds Doorway's ${after.tools.length} tools, checks availability and books: confirmation ${after.confirmation}. It appears on the owner's dashboard at once.`,
        async run(ctx, root) {
          const chat = chatPanel("Customer's AI assistant", run);
          const dash = dashboard(run.dashboardState);
          dash.renderEmpty();
          root.append(sceneTitle("With Doorway", `Recorded agent run: ${after.elapsed} s, replayed at the recorded speed · dashboard: empty at the start, then its state captured right after the booking`),
            h("div", { class: "scene-grid even" }, chat.root, dash.root));
          const elapsed = await replayAgent(ctx, chat, S.agentAfter, {
            result: (d) => {
              if (!d.confirmation) return;
              dash.renderFull(true);
              // Small screens stack the dashboard below the chat: say what just happened there.
              if (matchMedia("(max-width: 900px)").matches) {
                chat.add(h("a", { class: "dash-jump", href: "#sim-dash" }, svg(ICON.check),
                  h("span", null, "Owner's dashboard: ", h("strong", { text: `New booking ${d.confirmation}` }), h("span", { class: "sub", text: "See it below ↓" }))));
              }
            },
          });
          await ctx.wait(400);
          const ok = !!after.confirmation;
          chat.outcome(ok, ok ? `Booked · ${after.confirmation}` : "No booking",
            `${ok && after.dashboard?.has_confirmation ? "Checked: the owner's dashboard shows it. " : ""}Agent run: ${elapsed ?? after.elapsed} s.`);
        },
      },
      {
        id: "hood", label: "Under the hood", dwell: 9000, estimate: () => 3200,
        caption: "Under the hood: the café's four MCP tools, what the agent sent and got back, the booking saved on the café's side, and every agent call logged.",
        async run(ctx, root) {
          const bookCall = after.calls.find((c) => c.name === "book_table");
          const reply = tryJson(bookCall?.result) ?? bookCall?.result;
          const parts = [
            h("div", { class: "code-panel" }, h("div", { class: "code-label" }, "MCP tools/list", h("span", { class: "src", text: plainUrl(hood.mcpUrl) })),
              h("div", { class: "tools-list" }, hood.tools.map((t) => h("div", { class: "tool-def" }, h("code", { text: t.name }), h("p", { text: t.description }),
                t.fields.length ? h("div", { class: "fields" }, t.fields.map((f) => h("span", { class: `field ${f.required ? "" : "opt"}`, title: f.description, text: `${f.name}: ${f.type}${f.required ? "" : "?"}` }))) : h("div", { class: "fields" }, h("span", { class: "field opt", text: "no inputs" })))))),
            h("div", { class: "code-panel" }, h("div", { class: "code-label" }, "book_table: request and reply", h("span", { class: "src", text: "captured from the agent run" })),
              jsonCode({ request: { tool: "book_table", arguments: bookCall?.args }, reply }, "book_table request and reply")),
            h("div", { class: "code-panel" }, h("div", { class: "code-label" }, "Saved booking", h("span", { class: "src", text: "bookings.json (phone field stripped)" })),
              jsonCode(hood.bookings, "Saved booking record")),
            h("div", { class: "code-panel" }, h("div", { class: "code-label" }, `Agent call log · ${hood.callLog.total} calls`, h("span", { class: "src", text: "agent-calls.jsonl" })),
              jsonCode(hood.callLog.last.join("\n"), "Agent call log lines")),
          ];
          const grid = h("div", { class: "hood-grid" });
          root.append(sceneTitle("Under the hood", "Real artefacts of this run, read from the café's MCP server and its data files"), grid);
          for (const p of parts) { grid.append(p); p.classList.add("scene"); await ctx.wait(650); }
        },
      },
      {
        id: "mesh", label: "Mesh failover", dwell: 7000, estimate: () => lastT("mesh") * 3 + 1200,
        caption: `Mesh: Laptop 2 is switched off. The scheduler sends request 2 there first, gets “connection refused”, and fails over to Laptop 1. ${mesh.answered} of ${mesh.total} answered.`,
        async run(ctx, root) {
          const evs = S.mesh.events.filter((e) => e.event === "mesh");
          const names = evs.find((e) => e.data.type === "laptops")?.data.names || [];
          const fallback = evs.find((e) => e.data.type === "laptops")?.data.gemini_fallback;
          const nice = (n) => { const i = names.indexOf(n); return i >= 0 ? `Laptop ${i + 1}` : n; };
          const counts = {};
          const cards = names.map((n, i) => {
            const off = /offline|off$/i.test(n);
            const count = h("span", { class: "count", hidden: true });
            const c = h("div", { class: `laptop ${off ? "off" : ""}` }, count, svg(ICON.laptop), h("strong", { text: `Laptop ${i + 1}` }),
              h("span", { class: "ls", text: off ? "switched off" : "running Gemma" }), h("span", { class: "ls", style: "display:block;font-family:var(--mono);font-size:.7rem", text: n }));
            c._count = count; return [n, c];
          });
          const cardOf = Object.fromEntries(cards);
          const log = h("div", { class: "mesh-log", "aria-label": "Mesh scheduler events" });
          root.append(sceneTitle("Mesh: shared requests, automatic failover", `python3 journey/mesh_trace.py · recorded in ${fmtS(S.mesh.durationMs)}, replayed at one-third speed`),
            h("div", { class: "mesh-scene" },
              h("div", null, h("div", { class: "laptops" }, cards.map(([, c]) => c)),
                h("p", { class: "small muted", style: "margin:12px 0 0", text: `Each laptop runs its own full copy of the model; the scheduler round-robins requests and skips a laptop that fails. Gemini fallback ${fallback ? "on" : "not configured"} in this run.` })),
              log));
          const flash = (n, cls) => { const c = cardOf[n]; if (!c) return; c.classList.remove("hit", "miss"); void c.offsetWidth; c.classList.add(cls); };
          let t = 0;
          for (const e of evs) {
            await ctx.wait(Math.max(0, e.t - t) * 3); t = e.t;
            const d = e.data;
            const row = (cls, mk, main, sub) => log.append(h("div", { class: `mesh-ev ${cls}` }, h("span", { class: "mk", "aria-hidden": "true" }, mk), h("div", null, main, sub ? h("em", null, sub) : null), h("span", { class: "t", text: `t+${fmtS(e.t)}` })));
            if (d.type === "request") row("info", "→", `Request ${d.request}: first choice ${nice(d.first_choice)}`);
            else if (d.type === "attempt" && d.ok) { flash(d.backend, "hit"); counts[d.backend] = (counts[d.backend] || 0) + 1; const cc = cardOf[d.backend]?._count; if (cc) { cc.hidden = false; cc.textContent = `${counts[d.backend]} answered`; } row("ok", "✓", `${nice(d.backend)} answered · ${d.seconds} s`); }
            else if (d.type === "attempt") { flash(d.backend, "miss"); row("bad", "✗", `${nice(d.backend)}: switched off (connection refused)`, "the scheduler moves on to the next laptop"); }
            else if (d.type === "result") row("ok", "“", `Answer to request ${d.request} (${d.tokens_per_s} tokens/s)`, d.text);
            else if (d.type === "summary") row("ok", "✓", h("strong", { text: `${d.answered}/${d.total} answered in ${d.seconds} s` }), Object.entries(d.by).map(([k, v]) => `${nice(k)}: ${v}`).join(" · "));
          }
        },
      },
      {
        id: "recap", label: "Recap", dwell: 0, estimate: () => 1200,
        caption: `From being read to being used: no booking without Doorway; ${after.confirmation} with it, on the owner's screen. Agent-readiness ${scanPlain.score} → ${scanDoorway.score}.`,
        async run(ctx, root) {
          root.append(sceneTitle("This run's numbers", "All read from the recording"),
            h("div", { class: "recap" },
              h("div", { class: "recap-card bad" }, h("span", { class: "k", text: "Without Doorway" }), h("b", { text: before.confirmation ? before.confirmation : "No booking" }), h("p", { text: `The agent told the customer to call. ${before.elapsed} s.` })),
              h("div", { class: "recap-card" }, h("span", { class: "k", text: "Agent-readiness" }), h("b", { text: `${scanPlain.score} → ${scanDoorway.score}` }), h("p", { text: `Actions ${catOf(scanPlain, "Actions")} → ${catOf(scanDoorway, "Actions")}` })),
              h("div", { class: "recap-card ok" }, h("span", { class: "k", text: "With Doorway" }), h("b", { text: after.confirmation || "No booking" }), h("p", { text: `${after.calls.map((c) => c.name).join(" → ")}. ${after.elapsed} s.` })),
              h("div", { class: "recap-card" }, h("span", { class: "k", text: "Mesh" }), h("b", { text: `${mesh.answered}/${mesh.total}` }), h("p", { text: "answered with Laptop 2 switched off" }))),
            h("div", { class: "recap-foot" }, h("dl", null,
              h("dt", { text: "Recorded" }), h("dd", { text: recordedText(run) }),
              h("dt", { text: "Brain" }), h("dd", { text: `${brainText(run)}${run.brainModel?.runtime ? ` (${run.brainModel.runtime})` : ""}` }),
              h("dt", { text: "Request" }), h("dd", { text: `“${request}”` }),
              h("dt", { text: "Source" }), h("dd", null, "journey/server.mjs, every streamed event kept verbatim in ", h("a", { href: "data/run.json", text: "data/run.json" })))),
            h("div", { class: "cta-row", style: "margin:16px 0 0" }, h("button", { class: "btn btn-primary", type: "button", onclick: () => { setPlaying(true); go(0); } }, "Replay from the start"),
              h("a", { class: "btn btn-ghost", href: "#video" }, "Watch the pitch video")));
          await ctx.wait(10);
        },
      },
    ];
  }
  function catOf(sum, name) { const c = sum.categories.find((x) => x.name === name); return c ? `${c.score}/${c.max}` : "?"; }
  function sceneTitle(title, sub) { return h("div", { class: "scene-title" }, h("h3", { text: title }), sub ? h("span", { class: "scene-sub", text: sub }) : null); }
  function metaRow(k, v) { return h("div", { class: "meta-row" }, h("dt", { text: k }), h("dd", { text: v })); }
  function recordedText(run) {
    const d = new Date(run.recordedAt);
    const day = d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Karachi" });
    const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Karachi" });
    return `${day}, ${time} PKT`;
  }

  // Static copy of the café's normal website, shown the way the agent fetched it.
  function siteFrame(url, label) {
    const frame = h("iframe", { src: "data/cafe-site.html", title: "Café Lahore Brew website (static copy)", tabindex: "-1", loading: "lazy", sandbox: "allow-same-origin" });
    const beam = h("div", { class: "scan-beam", "aria-hidden": "true" });
    const box = h("div", { class: "site-frame" }, frame, beam);
    const p = panel([dots(), h("span", { class: "url", text: plainUrl(url) }), h("span", { class: "tag", text: label })], [], "");
    p.body.replaceWith(box);
    let ro = null;
    const fit = () => {
      const w = box.clientWidth, hgt = box.clientHeight;
      if (!w) return;
      const scale = w / 1200;
      frame.style.transform = `scale(${scale})`;
      frame.style.height = `${Math.ceil(hgt / scale)}px`;
    };
    return {
      root: p.root,
      start() { fit(); if ("ResizeObserver" in window) { ro = new ResizeObserver(fit); ro.observe(box); } },
      scan(ctx) { if (ctx.instant) return; box.classList.remove("scanning"); void box.offsetWidth; box.classList.add("scanning"); },
      scrollTo(id, ctx) {
        const go = () => {
          try {
            const doc = frame.contentDocument, target = doc && doc.getElementById(id);
            if (target) frame.contentWindow.scrollTo({ top: Math.max(0, target.offsetTop - 40), behavior: ctx.instant || REDUCED ? "auto" : "smooth" });
          } catch { /* not loaded yet */ }
        };
        if (frame.contentDocument?.readyState === "complete" && frame.contentDocument.getElementById(id)) go();
        else frame.addEventListener("load", go, { once: true });
      },
    };
  }

  // ------------------------------------------------------------ player
  // Built once and then updated in place, so keyboard focus on a step button survives step changes.
  function renderRail() {
    if (rail.children.length !== state.steps.length) {
      rail.style.setProperty("--n", state.steps.length);
      rail.replaceChildren(...state.steps.map((s, i) => h("button", { type: "button", class: "rail-step", "aria-label": `Step ${i + 1} of ${state.steps.length}: ${s.label}`, onclick: () => { state.autoStarted = true; go(i); } },
        h("span", { class: "rail-num", text: String(i + 1).padStart(2, "0") }), h("span", { class: "rail-label", text: s.label }), h("span", { class: "rail-fill", "aria-hidden": "true" }))));
    }
    [...rail.children].forEach((b, i) => {
      b.classList.toggle("done", state.done.has(i));
      if (i === state.index) b.setAttribute("aria-current", "step"); else b.removeAttribute("aria-current");
      if (i !== state.index) b.querySelector(".rail-fill").style.width = "0";
    });
  }
  function setPlaying(on) {
    now(); // settle the clock before switching
    state.playing = on;
    sim.classList.toggle("playing", on);
    playLabel.textContent = on ? "Pause" : "Play";
    btnPlay.setAttribute("aria-label", on ? "Pause" : "Play");
  }
  async function go(i, animatedOverride) {
    i = Math.max(0, Math.min(state.steps.length - 1, i));
    const token = ++state.token;
    const animated = animatedOverride ?? (state.playing && !REDUCED);
    state.index = i; state.started = true;
    const step = state.steps[i];
    renderRail();
    btnPrev.disabled = i === 0; btnNext.disabled = i === state.steps.length - 1;
    caption.replaceChildren(h("span", { class: "cap-num", text: `${i + 1}/${state.steps.length}` }), step.caption);
    const root = h("div", { class: "scene" });
    stage.classList.toggle("instant", !animated);
    stage.replaceChildren(root);
    state.phase = animated ? "animating" : "instant";
    state.stepStart = now();
    state.stepEstimate = (animated ? step.estimate() : 0) + (state.playing ? step.dwell : 0) || 1;
    const ctx = { instant: !animated, wait: (ms) => (animated ? waitClock(ms, token) : (token !== state.token ? Promise.reject(ABORT) : Promise.resolve())) };
    try {
      await step.run(ctx, root);
      if (token !== state.token) return;
      state.done.add(i); renderRail();
      if (i === state.steps.length - 1) { state.phase = "ended"; if (state.playing) setPlaying(false); return; }
      state.phase = state.playing ? "dwell" : (animated ? "dwell" : "instant");
      if (!state.playing && !animated) return;
      await waitClock(step.dwell, token);
      if (token !== state.token) return;
      if (state.playing) go(i + 1);
    } catch (e) {
      if (e !== ABORT) { console.error(e); stage.replaceChildren(h("p", { class: "sim-error", text: "This step could not be shown." })); }
    }
  }
  function togglePlay() {
    if (!state.run) return;
    if (state.playing) { setPlaying(false); return; }
    setPlaying(true);
    if (state.phase === "ended") go(0);
    else if (state.phase === "instant" || !state.started) go(state.index);
    // animating / dwell: the clock simply resumes.
  }
  function tickUi() {
    if (!state.run) return;
    const n = state.steps.length;
    let frac = state.phase === "instant" || state.phase === "ended" ? 1 : Math.min(1, (now() - state.stepStart) / state.stepEstimate);
    if (state.phase === "instant" && state.playing) frac = Math.min(1, (now() - state.stepStart) / state.stepEstimate);
    bar.style.width = `${((state.index + frac) / n) * 100}%`;
    const fill = rail.children[state.index]?.querySelector(".rail-fill");
    if (fill) fill.style.width = `${frac * 100}%`;
    const total = state.steps.reduce((a, s) => a + s.estimate() + s.dwell, 0);
    const done = state.steps.slice(0, state.index).reduce((a, s) => a + s.estimate() + s.dwell, 0) + frac * (state.steps[state.index].estimate() + state.steps[state.index].dwell);
    const mmss = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;
    clockEl.textContent = `${mmss(done / 1)} / ${mmss(total)}`;
  }

  // ------------------------------------------------------------ wiring
  btnPlay.addEventListener("click", () => { state.autoStarted = true; togglePlay(); });
  btnPrev.addEventListener("click", () => { state.autoStarted = true; go(state.index - 1); });
  btnNext.addEventListener("click", () => { state.autoStarted = true; go(state.index + 1); });
  btnRestart.addEventListener("click", () => { state.autoStarted = true; setPlaying(!REDUCED || state.playing); go(0); });
  btnSpeed.addEventListener("click", () => {
    now(); state.speed = state.speed === 1 ? 2 : 1;
    btnSpeed.textContent = `${state.speed}×`;
    btnSpeed.setAttribute("aria-label", `Playback speed ${state.speed}x, press for ${state.speed === 1 ? 2 : 1}x`);
  });
  sim.addEventListener("keydown", (e) => {
    if (e.target.closest("a, input, textarea, select, pre")) return;
    if (["ArrowRight", "ArrowLeft", " ", "k"].includes(e.key)) state.autoStarted = true;
    if (e.key === "ArrowRight") { e.preventDefault(); go(state.index + 1); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); go(state.index - 1); }
    else if ((e.key === " " || e.key === "k") && !e.target.closest("button")) { e.preventDefault(); togglePlay(); }
  });
  document.addEventListener("doorway:play-sim", () => {
    const start = () => { setPlaying(true); go(0); };
    if (state.run) start(); else state.pendingPlay = true;
    state.autoStarted = true;
  });

  async function load() {
    try {
      const r = await fetch("data/run.json", { cache: "no-cache" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const run = await r.json();
      state.run = run;
      state.steps = buildSteps(run);
      $("sim-honest-text").replaceChildren(
        h("strong", { text: "Replay of a real run recorded on " + recordedText(run) + "." }),
        ` Every value shown came from our running system (journey/server.mjs). Brain: ${brainText(run)}${run.status.brain === "local" ? " on llama.cpp" : ""}.`);
      sim.dataset.state = "ready";
      if (state.pendingPlay) { setPlaying(true); go(0); }
      else go(0, false);
      setInterval(tickUi, 120);
      observe();
    } catch (e) {
      sim.dataset.state = "error";
      stage.replaceChildren(h("p", { class: "sim-error" }, `The recording could not be loaded (${e.message}). If you opened this file directly, serve the folder over HTTP instead; see site/README.md.`));
    }
  }

  // Auto-play the first time the simulation comes into view; pause while it is scrolled away.
  function observe() {
    if (!("IntersectionObserver" in window)) return;
    new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) {
          if (!state.autoStarted && !REDUCED) { state.autoStarted = true; setPlaying(true); go(0); }
          else if (state.autoPaused) { state.autoPaused = false; setPlaying(true); }
        } else if (state.playing) { state.autoPaused = true; setPlaying(false); }
      }
    }, { rootMargin: "-30% 0px -30% 0px", threshold: 0 }).observe(sim); // "in view" = crosses the middle of the screen, however tall it is
  }

  load();
})();
