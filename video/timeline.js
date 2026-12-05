// Doorway pitch video timeline. Everything on screen is a pure function of time t (seconds):
// window.__seek(t) draws the frame for t. The renderer (render.mjs) calls it once per frame;
// opened normally in a browser the page plays in real time (space = pause, ←/→ = seek 5 s).
(() => {
  const D = window.ARTIFACTS;
  const TEAM = (window.VIDEO_CONFIG && window.VIDEO_CONFIG.teamNames) || "[Team names]";
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };

  // ---------- maths ----------
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const lerp = (a, b, p) => a + (b - a) * p;
  const eo = (x) => 1 - Math.pow(1 - clamp(x), 3);
  const eio = (x) => { x = clamp(x); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
  const back = (x) => { x = clamp(x); const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };
  const P = (t, a, b) => clamp((t - a) / (b - a));
  // 0..1 visibility: fades in from a (over d), fades out ending at b.
  const vis = (t, a, b = 1e9, d = 0.5) => Math.min(eo(P(t, a, a + d)), 1 - eio(P(t, b - 0.4, b)));
  const put = (e, o, x = 0, y = 0, s = 1) => { e.style.opacity = o.toFixed(3); e.style.transform = `translate(${x.toFixed(2)}px,${y.toFixed(2)}px) scale(${s.toFixed(4)})`; };
  const rise = (e, t, a, b, dy = 28, d = 0.55) => { const v = vis(t, a, b, d); put(e, v, 0, (1 - eo(P(t, a, a + d))) * dy); return v; };
  const slide = (e, t, a, b, dx = 40, d = 0.55) => { const v = vis(t, a, b, d); put(e, v, (1 - eo(P(t, a, a + d))) * dx, 0); return v; };
  const pop = (e, t, a, b, d = 0.5) => { const v = vis(t, a, b, d); put(e, v, 0, 0, lerp(0.82, 1, back(P(t, a, a + d)))); return v; };
  const type = (e, text, t, a, cps = 24) => { const s = text.slice(0, Math.floor(clamp((t - a) * cps, 0, text.length))); if (e.textContent !== s) e.textContent = s; };
  const rnd = (seed) => () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  const mix = (c1, c2, p) => `rgb(${c1.map((v, i) => Math.round(lerp(v, c2[i], p))).join(",")})`;
  const cssRgb = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).split(",").map(Number); // theme colours as [r, g, b]
  const RED = cssRgb("--red-rgb"), AMBER = cssRgb("--amber-rgb"), GREEN = cssRgb("--green-rgb"), ACC = cssRgb("--acc"), LINE = cssRgb("--line-rgb"), MUTED = cssRgb("--muted-rgb");
  const scoreColor = (s) => (s < 50 ? mix(RED, AMBER, clamp((s - 14) / 36)) : mix(AMBER, GREEN, clamp((s - 50) / 35)));

  // ---------- JSON pretty lines with colour ----------
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  function colour(line, mark) {
    let out = "", last = 0;
    const re = /("(?:[^"\\]|\\.)*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?)/g;
    for (let m; (m = re.exec(line)); ) {
      out += `<span class="jp">${esc(line.slice(last, m.index))}</span>`;
      if (m[1] && m[2]) out += `<span class="jk">${esc(m[1])}</span><span class="jp">:</span>`;
      else if (m[1]) out += mark && m[1] === `"${mark}"` ? `<span class="js hlt">${esc(m[1])}</span>` : `<span class="js">${esc(m[1])}</span>`;
      else if (m[3]) out += `<span class="jb">${m[3]}</span>`;
      else out += `<span class="jn">${m[4]}</span>`;
      last = re.lastIndex;
    }
    return out + `<span class="jp">${esc(line.slice(last))}</span>`;
  }
  function code(id, lines, mark) {
    const box = $(id);
    box.innerHTML = lines.map((l) => (l === "" ? `<span class="ln gap"></span>` : `<span class="ln">${colour(l, mark)}</span>`)).join("");
    return [...box.querySelectorAll(".ln")];
  }
  const reveal = (lines, t, a, step = 0.09) => lines.forEach((l, i) => put(l, P(t, a + i * step, a + i * step + 0.25), (1 - eo(P(t, a + i * step, a + i * step + 0.25))) * -10));
  const J = (v) => JSON.stringify(v);

  // ---------- build dynamic DOM (once) ----------
  const bk = D.booking.request.params.arguments, rec = D.saved_booking, reply = JSON.parse(D.booking.response.result.content[0].text);
  const avail = JSON.parse(D.availability.response.result.content[0].text);
  const info = JSON.parse(D.business_info.response.result.content[0].text);
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const nice = (iso) => { const [y, m, d] = iso.slice(0, 10).split("-").map(Number); return [d, MON[m - 1], y]; };
  const capDay = new Date(new Date(D.captured_at).getTime() + 5 * 3600e3).toISOString(); // capture day in Karachi
  const dayWord = bk.date === capDay.slice(0, 10) ? "today" : "on " + nice(bk.date).slice(0, 2).join(" ");

  // problem: link rows + small-business dots
  for (let i = 0; i < 5; i++) { const r = el("div", "linkrow", `<div class="l1" style="width:${[62, 48, 70, 55, 66][i]}%"></div><div class="l2"></div><div class="l3" style="width:${[80, 92, 74, 88, 70][i]}%"></div>`); r.style.top = 92 + i * 92 + "px"; $("#pa-rows").append(r); }
  const linkRows = $$(".linkrow");
  const dotR = rnd(7), sdots = [];
  for (let r = 0; r < 9; r++) for (let c = 0; c < 20; c++) { const d = el("div", "sdot"); d.style.left = 760 + c * 50 + "px"; d.style.top = 350 + r * 50 + "px"; $("#pc-dots").append(d); sdots.push({ d, in: dotR(), out: dotR() }); }

  // scanner table: rows exactly as in scanner/README.md "Real-world scans"
  const SCANS = [
    ["example.com", 14, "0/50", "baseline static page"],
    ["foodpanda.pk", 23, "0/50", "robots.txt blocks GPTBot; AI user-agent gets HTTP 403"],
    ["opentable.com", 13, "0/50", "blocks automated fetches (HTTP 403), so this reflects bot protection, not their partner APIs"],
    ["dominos.com.pk", 30, "0/50", "ordering by phone (tel:) only, as far as an agent can see"],
    ["kfcpakistan.com", 41, "0/50", "good structured content, no agent actions"],
    ["cloudflare.com", 50, "5/50", "full marks on discovery and bot access; publishes an API catalog, no MCP tools"],
  ];
  const gRows = SCANS.map(([site, score, act, note], i) => {
    const r = el("div", "grow", `<div class="c1">${site}</div><div class="c2"><div class="bartrack"><div class="barfill"></div></div><div class="score">0</div></div><div class="c3"><span class="pill ${act === "0/50" ? "red" : "amber"}">${act}</span></div><div class="c4">${note}</div>`);
    r.style.top = 54 + i * 84 + "px"; $("#g-table").append(r);
    return { r, score, fill: r.querySelector(".barfill"), num: r.querySelector(".score"), pill: r.querySelector(".pill"), note: r.querySelector(".c4") };
  });

  // solution: the 4 tools, exactly as tools/list returned them
  const toolTop = [280, 392, 504, 616];
  const soTools = D.tools.map((tool, i) => { const b = el("div", "tool", `<div class="tn">${tool.name}</div><div class="ti">${tool.inputs.length ? "(" + tool.inputs.join(", ") + ")" : "(no inputs)"}</div>`); b.style.top = toolTop[i] + "px"; $("#so-tools").append(b); return b; });
  const agentBoxes = $$("#s-sol .agentbox"), agentY = [333, 441, 549, 657];
  const svgNS = "http://www.w3.org/2000/svg";
  const wire = (svg, d, cls) => { const p = document.createElementNS(svgNS, "path"); p.setAttribute("d", d); p.setAttribute("pathLength", "1"); p.setAttribute("stroke-dasharray", "1"); p.setAttribute("stroke-dashoffset", "1"); if (cls) p.setAttribute("style", cls); svg.append(p); return p; };
  const soW = { in: wire($("#so-wires"), "M600 530 C660 530 690 490 750 490"), tools: toolTop.map((y) => wire($("#so-wires"), `M990 490 C1060 490 1060 ${y + 46} 1130 ${y + 46}`)), agents: agentY.map((y, i) => wire($("#so-wires"), `M1560 ${toolTop[i] + 46} C1600 ${toolTop[i] + 46} 1600 ${y} 1640 ${y}`, "stroke:var(--blue);stroke-width:2.5")) };
  const soParts = Array.from({ length: 14 }, (_, i) => { const p = el("div", "particle" + (i < 6 ? " amber" : " blue")); $("#so-parts").append(p); return p; });
  const along = (path, p) => { const len = path.getTotalLength(); const pt = path.getPointAtLength(len * clamp(p)); return [pt.x, pt.y]; };

  // demo: argument and reply lines from the captured calls
  $("#d-r1").textContent = `← open ${info.hours.open}–${info.hours.close}, last booking ${info.hours.last_booking}`;
  $("#d-aitext").textContent = `Done. Table for ${bk.party_size} at ${info.name}, ${dayWord} at ${bk.time}, under the name ${bk.name}.`;
  $("#d-who").textContent = `${bk.name} · ${bk.party_size} guests`; $("#d-when").textContent = `${nice(bk.date).slice(0, 2).join(" ")} · ${bk.time}`;
  $("#d-toastsub").textContent = `${bk.party_size} guests · ${bk.time} · by AI assistant`;
  $("#d-conf").textContent = reply.confirmation;
  $("#d-a2").innerHTML = `&nbsp; date: "${bk.date}", time: "${bk.time}",<br>&nbsp; party_size: ${bk.party_size}`;
  $("#d-r2").textContent = `← available: ${avail.available}, seats_left: ${avail.seats_left}`;
  $("#d-a3").innerHTML = `&nbsp; date: "${bk.date}", time: "${bk.time}",<br>&nbsp; party_size: ${bk.party_size}, name: "${bk.name}"`;
  $("#d-r3").textContent = `← booked: ${reply.booked}, confirmation: "${reply.confirmation}"`;
  const dBlocks = ["#d-b0", "#d-b1", "#d-b2", "#d-b3"].map((s) => { const b = $(s); return { rq: [...b.children].filter((c) => !c.classList.contains("rs")), rs: b.querySelector(".rs") }; });

  // rules
  const RULES = ["Opening hours: 12:00–23:00", "30-minute slots, last booking 22:00", "20 seats per slot", "Max party size 12", "No past or impossible dates", "No double-booking, even when two agents book at once"];
  const rRules = RULES.map((txt, i) => { const r = el("div", "rule", `<span class="tick">✓</span><span>${txt}</span>`); r.style.top = 270 + i * 84 + "px"; $("#r-list").append(r); return r; });
  const rCells = Array.from({ length: 18 }, (_, i) => { const c = el("div", "tcell", "PASS"); c.style.left = 1190 + (i % 6) * 92 + "px"; c.style.top = 600 + Math.floor(i / 6) * 58 + "px"; $("#r-cells").append(c); return c; });

  // under the hood: real artefacts, laid out to fit
  const hTools = D.tools.map((tool) => { const c = el("div", "htool", tool.name); c.style.position = "static"; $("#u-strip").append(c); return c; });
  const uReq = code("#u-req-c", [
    `{ "method": ${J(D.booking.request.method)},`,
    `  "params": { "name": ${J(D.booking.request.params.name)},`,
    `    "arguments": { "date": ${J(bk.date)},`,
    `      "time": ${J(bk.time)}, "party_size": ${bk.party_size},`,
    `      "name": ${J(bk.name)} } } }`]);
  const kv = (o, keys) => keys.map((k, i) => `${i ? " " : "{"} ${J(k)}: ${J(o[k])}${i === keys.length - 1 ? " }" : ","}`);
  const uRes = code("#u-res-c", kv(reply, Object.keys(reply)), reply.confirmation);
  const uRec = code("#u-rec-c", kv(rec, Object.keys(rec)), rec.id);
  const logLines = D.call_log.flatMap((c, i) => [
    `{ "at": ${J(c.at)},`, `  "business": ${J(c.business)},`,
    ...(Object.keys(c.args).length ? [`  "tool": ${J(c.tool)},`, `  "args": { "date": ${J(c.args.date)}, "time": ${J(c.args.time)},`, `            "party_size": ${c.args.party_size} },`] : [`  "tool": ${J(c.tool)}, "args": {},`]),
    `  "ok": ${c.ok}, "agent": ${J(c.agent)} }`, ...(i === D.call_log.length - 1 ? [] : [""])]);
  const uLog = code("#u-log-c", logLines, D.agent);
  const marks = $$("#s-hood .hlt");
  $("#u-src").textContent = `Real server, calls replayed by a script · ${nice(capDay).join(" ")}`;

  // mesh: wires and request dots. Numbers from mesh/poc/RESULTS.md.
  const mT = [[1250, 325], [1250, 515], [1250, 695]], mSrc = [400, 460], mSch0 = [620, 460], mSch1 = [1000, 460];
  const mW = [wire($("#m-wires"), `M${mSrc} L${mSch0}`, "stroke:var(--line2)"), ...mT.map((p) => wire($("#m-wires"), `M${mSch1} C1125 460 1125 ${p[1]} ${p}`, "stroke:var(--line2)"))];
  mW[3].style.strokeDasharray = "";
  const T_OFF = 156.5; // the M5 is switched off after request 6 of the failover run
  const mDots = [];
  for (let i = 0; i < 12; i++) mDots.push({ L: 148.7 + i * 0.3, to: i % 2, ph: 1 });
  for (let i = 0; i < 16; i++) mDots.push({ L: 154.6 + i * 0.22, to: i < 6 ? i % 2 : 1, ph: 2 });
  mDots.forEach((d) => { d.e = el("div", "particle" + (d.to === 2 ? " blue" : "")); d.e.style.width = d.e.style.height = "20px"; d.e.style.margin = "-10px 0 0 -10px"; $("#m-dots").append(d.e); });

  const MEMBERS = (window.VIDEO_CONFIG && window.VIDEO_CONFIG.teamMembers) || "";
  $("#c-names").textContent = TEAM + (MEMBERS ? "" : "."); $("#c-members").textContent = MEMBERS;

  // ---------- timing (subs.js): scene times, subtitle cues, total length ----------
  const TIMING = window.resolveTiming(window.VIDEO_CONFIG, window.VOICE_TIMING);
  const SUBS = TIMING.subs;

  // ---------- scenes ----------
  const REQ = "Book me a table for four at 8 tonight.";
  const SCENES = [
    { id: "s-title", ch: "", draw(t) {
      pop($("#t-logo"), t, 0.2, 1e9, 0.9); rise($("#t-word"), t, 0.7, 1e9, 40, 0.8);
      rise($("#t-tag"), t, 1.4, 1e9, 30, 0.8); rise($("#t-event"), t, 2.2, 1e9, 20, 0.8);
    } },
    { id: "s-hook", ch: "The moment", draw(t) {
      slide($("#h-chat"), t, 7.2, 1e9, -50);
      put($("#h-user"), vis(t, 7.9, 1e9, 0.3)); type($("#h-user"), REQ, t, 8.0, 22);
      const st = t < 11.9 ? "Searching for cafés nearby…" : "Reading Café Lahore Brew's website…";
      put($("#h-status"), vis(t, 10.2, 14.4, 0.3)); $("#h-stext").textContent = st;
      slide($("#h-site"), t, 11.2, 1e9, 60);
      const sp = P(t, 12.0, 13.9); $("#h-scan").style.top = lerp(54, 610, sp) + "px"; $("#h-scan").style.opacity = Math.sin(sp * Math.PI).toFixed(3);
      put($("#h-ring"), vis(t, 13.6, 17.2, 0.35), 0, 0, lerp(1.12, 1, eo(P(t, 13.6, 14.0))) * (1 + 0.012 * Math.sin(t * 7)));
      rise($("#h-ai"), t, 14.4, 1e9, 20);
      put($("#h-lost"), vis(t, 17.0, 1e9, 0.6)); put($("#h-lost .x"), vis(t, 17.2, 1e9, 0.4), 0, 0, lerp(2, 1, eo(P(t, 17.2, 17.7))));
    } },
    { id: "s-prob", ch: "The problem", draw(t) {
      const a = vis(t, 21, 29.5, 0.4); const A = $("#p-a"); A.style.opacity = a; A.style.display = a ? "" : "none";
      if (a) {
        rise($("#p-a .head"), t, 21.2); slide($("#pa-links"), t, 21.5, 1e9, -40);
        linkRows.forEach((r, i) => put(r, vis(t, 22 + i * 0.22, 1e9, 0.35) * lerp(1, 0.5, eio(P(t, 24.6, 25.6))), (1 - eo(P(t, 22 + i * 0.22, 22.4 + i * 0.22))) * -30));
        put($("#pa-arrow"), vis(t, 23.6), lerp(-40, 0, eo(P(t, 23.6, 24.2))) + 6 * Math.sin(t * 3));
        pop($("#pa-agent .orb"), t, 24.3, 1e9, 0.7);
        ["#pa-act0", "#pa-act1", "#pa-act2", "#pa-act3"].forEach((s, i) => { const ang = t * 0.5 + i * Math.PI / 2, e = $(s);
          e.style.left = 320 + Math.cos(ang) * 235 - 60 + "px"; e.style.top = 280 + Math.sin(ang) * 190 - 26 + "px"; put(e, vis(t, 25 + i * 0.3, 1e9, 0.4), 0, 0, lerp(0.6, 1, back(P(t, 25 + i * 0.3, 25.5 + i * 0.3)))); });
      }
      const b = vis(t, 29.5, 38, 0.4); const B = $("#p-b"); B.style.opacity = b; B.style.display = b ? "" : "none";
      if (b) {
        rise($("#p-b .head"), t, 29.6);
        $$("#p-b .biz").forEach((c, i) => { rise(c, t, 30 + i * 0.3, 1e9, 60, 0.7);
          pop(c.querySelector(".badge.ok"), t, 34.5 + i * 0.15, 1e9, 0.4); pop(c.querySelector(".badge.no"), t, 36.0 + i * 0.15, 1e9, 0.4); });
      }
      const c = vis(t, 38, 1e9, 0.4); const C = $("#p-c"); C.style.opacity = c; C.style.display = c ? "" : "none";
      if (c) {
        rise($("#p-c .head"), t, 38.1); rise($("#pc-t1"), t, 38.4); rise($("#pc-t2"), t, 39.2);
        $$("#p-c .chain").forEach((ch, i) => slide(ch, t, 38.6 + i * 0.4, 1e9, -40));
        sdots.forEach((s) => { const inn = eo(P(t, 39.3 + s.in * 1.2, 39.7 + s.in * 1.2)), out = eio(P(t, 41.6 + s.out * 2.4, 42.3 + s.out * 2.4));
          put(s.d, inn * lerp(1, 0.1, out), 0, 0, lerp(0.3, 1, inn) * lerp(1, 0.7, out)); s.d.style.background = out > 0.5 ? "var(--dim)" : ""; });
        rise($("#pc-sub"), t, 43.2);
      }
    } },
    { id: "s-gap", ch: "The gap is real", draw(t) {
      rise($("#s-gap .head"), t, 45.2); pop($("#g-date"), t, 45.8);
      put($("#g-cmd"), vis(t, 45.6, 1e9, 0.3)); type($("#g-cmdt"), "node scanner/scan.mjs <url>", t, 45.8, 26);
      put($("#s-gap .hd"), vis(t, 47.0));
      gRows.forEach((g, i) => { const a = 47.4 + i * 1.15; slide(g.r, t, a, 1e9, -40, 0.5);
        const p = eo(P(t, a + 0.15, a + 1.0)), s = Math.round(g.score * p);
        g.fill.style.width = g.score * p + "%"; g.fill.style.background = scoreColor(g.score * p); g.num.textContent = s; g.num.style.color = scoreColor(s);
        put(g.pill, vis(t, a + 0.7, 1e9, 0.3), 0, 0, lerp(1.4, 1, eo(P(t, a + 0.7, a + 1.0))));
        const blocks = i === 1 || i === 2, glow = blocks ? vis(t, 56.2, 59.4, 0.4) : 0;
        g.note.style.color = glow ? mix(MUTED, AMBER, glow) : ""; });
      put($("#g-col"), vis(t, 59.6, 1e9, 0.5), 0, 0, 1 + 0.006 * Math.sin(t * 6));
      rise($("#g-call"), t, 60.0); put($("#g-note"), vis(t, 54.5) * 0.9);
    } },
    { id: "s-sol", ch: "The solution", draw(t) {
      rise($("#s-sol .head"), t, 64.3);
      pop($("#so-door"), t, 64.6, 1e9, 0.8); rise($("#so-dlab"), t, 65.2);
      const open = eio(P(t, 77.6, 79.0)); $("#so-leaf").style.transform = `perspective(900px) rotateY(${(-62 * open).toFixed(2)}deg)`;
      slide($("#so-site"), t, 69.3, 73.7, -50);
      slide($("#so-profile"), t, 73.8, 1e9, -50);
      $$("#so-profile .kv").forEach((k, i) => slide(k, t, 74.3 + i * 0.45, 1e9, -24, 0.4));
      put($("#so-profile .muted"), vis(t, 76.8));
      soW.in.style.strokeDashoffset = 1 - eio(P(t, 76.6, 77.5));
      soParts.slice(0, 6).forEach((p, i) => { const u = P(t, 77.0 + i * 0.25, 78.0 + i * 0.25); const [x, y] = along(soW.in, eio(u)); p.style.left = x + "px"; p.style.top = y + "px"; p.style.opacity = u > 0 && u < 1 ? 1 : 0; });
      soTools.forEach((b, i) => { const a = 79.0 + i * 0.7; soW.tools[i].style.strokeDashoffset = 1 - eio(P(t, a - 0.5, a + 0.2)); pop(b, t, a, 1e9, 0.55); });
      pop($("#so-wk"), t, 71.4, 1e9, 0.6);
      rise($("#so-mcp"), t, 83.5);
      agentBoxes.forEach((b, i) => { const a = 84.0 + i * 0.4; slide(b, t, a, 1e9, 40); soW.agents[i].style.strokeDashoffset = 1 - eio(P(t, a + 0.2, a + 0.9)); });
      put($("#so-any"), vis(t, 85.8));
      soParts.slice(6).forEach((p, i) => { const w = soW.agents[i % 4], cyc = ((t - 85.6 - i * 0.37) % 1.6) / 1.6, on = t > 85.6 + i * 0.37;
        const [x, y] = along(w, i < 4 ? 1 - cyc : cyc); p.style.left = x + "px"; p.style.top = y + "px"; p.style.opacity = on ? Math.sin(clamp(cyc) * Math.PI).toFixed(3) : 0; });
    } },
    { id: "s-demo", ch: "Live booking", draw(t) {
      rise($("#s-demo .head"), t, 88.2);
      rise($("#d-chat"), t, 88.4, 1e9, 40); rise($("#d-stream"), t, 88.6, 1e9, 40); rise($("#d-dash"), t, 88.8, 1e9, 40);
      put($("#d-user"), vis(t, 89.0, 1e9, 0.3)); type($("#d-user"), REQ, t, 89.1, 26);
      put($("#d-status"), vis(t, 90.9, 98.0, 0.3));
      $("#d-stext").textContent = t < 92.4 ? "Found Doorway on the café's site…" : t < 94.6 ? "Reading hours and rules…" : t < 96.2 ? "Checking availability…" : "Booking the table…";
      const times = [92.0, 93.3, 94.6, 96.2];
      dBlocks.forEach((b, i) => { b.rq.forEach((e) => slide(e, t, times[i], 1e9, -20, 0.35)); slide(b.rs, t, times[i] + 0.75, 1e9, -20, 0.35); });
      put($("#d-foot"), vis(t, 97.6));
      rise($("#d-ai"), t, 98.0, 1e9, 20);
      const glow = 0.5 + 0.5 * Math.sin((t - 98.6) * 5); $("#d-conf").style.textShadow = t > 98.6 ? `0 0 ${(14 + 14 * glow).toFixed(1)}px rgba(var(--acc),.8)` : "none";
      $("#d-live").style.opacity = (0.55 + 0.45 * Math.sin(t * 4)).toFixed(3);
      const visits = ["get_business_info", "check_availability", "book_table"].filter((_, i) => t > times[i + 1] + 0.75);
      $("#d-visits").innerHTML = visits.length ? visits.map((v) => `${v} <span style="color:#1a8f4c">✓</span>`).join("<br>") : `<span style="font-family:var(--sans);font-size:23px">No agent visits yet</span>`;
      const arrived = t >= 103.0;
      $("#d-empty").style.display = arrived ? "none" : ""; $("#d-brow").style.display = arrived ? "" : "none";
      $("#d-brow").style.background = mix([255, 226, 122], [255, 243, 196], eo(P(t, 103, 105)));
      const tp = vis(t, 103.0, 1e9, 0.5); put($("#d-toast"), tp, 0, lerp(40, 0, back(P(t, 103, 103.6))), 1 + 0.01 * Math.sin(t * 6));
    } },
    { id: "s-rules", ch: "Rules in code", draw(t) {
      rise($("#s-rules .head"), t, 108.2);
      rRules.forEach((r, i) => { const a = 108.7 + i * 0.5; slide(r, t, a, 1e9, -40, 0.45); put(r.querySelector(".tick"), vis(t, a + 0.25, 1e9, 0.3), 0, 0, lerp(0.3, 1, back(P(t, a + 0.25, a + 0.65)))); });
      const n = Math.floor(clamp((t - 112.3) / 0.13, 0, 18));
      put($("#r-count"), vis(t, 111.6)); $("#r-count").textContent = n + "/18"; put($("#r-lab"), vis(t, 111.8));
      rCells.forEach((c, i) => put(c, i < n ? 1 : 0.12, 0, 0, lerp(1.3, 1, eo(P(t, 112.3 + i * 0.13, 112.6 + i * 0.13)))));
      $("#r-cells").style.opacity = vis(t, 111.9);
    } },
    { id: "s-gauge", ch: "Agent-readiness", draw(t) {
      rise($("#s-gauge .head"), t, 116.2);
      const s = lerp(0, 14, eo(P(t, 116.5, 117.5))) + lerp(0, 83, eio(P(t, 118.5, 120.3)));
      $("#ga-arc").style.strokeDashoffset = 100 - s; $("#ga-arc").style.stroke = scoreColor(s);
      $("#ga-num").textContent = Math.round(s); $("#ga-num").style.color = scoreColor(s); put($("#ga-num"), vis(t, 116.4), 0, 0, 1 + 0.06 * Math.sin(Math.PI * P(t, 120.3, 120.9)));
      const g = $("#ga-grade"); const after = t >= 120.3;
      g.textContent = after ? "agent-ready (usable)" : "invisible to agents"; g.style.color = after ? "var(--green)" : "var(--red)"; put(g, after ? vis(t, 120.3, 1e9, 0.4) : vis(t, 117.2, 118.6, 0.4));
      const k = eio(P(t, 118.0, 118.5)); $("#ga-knob").style.transform = `translateX(${58 * k}px)`; $("#ga-switch").style.background = mix(LINE, ACC, k);
      $("#ga-on").textContent = k > 0.5 ? "on" : "off"; $("#ga-on").style.color = k > 0.5 ? "var(--teal)" : "var(--muted)"; put($("#ga-sw"), vis(t, 117.0));
      slide($("#ga-c1"), t, 117.0, 1e9, 50); slide($("#ga-c2"), t, 120.4, 1e9, 50);
    } },
    { id: "s-hood", ch: "Under the hood", draw(t) {
      rise($("#s-hood .head"), t, 125.2); put($("#u-strip"), vis(t, 125.6));
      hTools.forEach((c, i) => pop(c, t, 126.0 + i * 0.35, 1e9, 0.4));
      rise($("#u-req"), t, 127.6, 1e9, 30); reveal(uReq, t, 128.0);
      rise($("#u-res"), t, 129.4, 1e9, 30); reveal(uRes, t, 129.8);
      rise($("#u-rec"), t, 131.2, 1e9, 30); reveal(uRec, t, 131.6); put($("#u-src"), vis(t, 133.4));
      rise($("#u-log"), t, 134.0, 1e9, 30); reveal(uLog, t, 134.4, 0.08);
      marks.forEach((m, i) => { const a = [130.6, 132.9][i] || 137.0 + i * 0.2; m.classList.toggle("hl", t >= a); });
      rise($("#u-call"), t, 137.6);
      $("#u-log").style.borderColor = t > 137.2 ? mix(LINE, ACC, eo(P(t, 137.2, 138))) : "";
    } },
    { id: "s-mesh", ch: "Mesh", draw(s) {
      rise($("#s-mesh .head"), s, 145.2);
      slide($("#mi-1"), s, 145.5, 152.4, -50); slide($("#mi-2"), s, 149.3, 152.4, 50);
      $$("#mi-2 .chip").forEach((c, i) => pop(c, s, 149.9 + i * 0.5, 1e9, 0.4)); put($("#mi-2 .mf"), vis(s, 152.0 - 0.6, 1e9, 0.4));
      const t = s - 7; // the diagram below keeps its original timings, 7 s later
      pop($("#m-src"), t, 145.6); pop($("#m-sch"), t, 146.0);
      mW[0].style.strokeDashoffset = 1 - eio(P(t, 146.0, 146.6));
      [0, 1].forEach((i) => { slide($("#m-n" + i), t, 146.5 + i * 0.4, 1e9, 50); mW[i + 1].style.strokeDashoffset = 1 - eio(P(t, 146.9 + i * 0.4, 147.6 + i * 0.4)); });
      const gem = vis(t, 157.6); put($("#m-n2"), gem * (t > 160.9 ? 1 : 0.75), (1 - eo(P(t, 157.6, 158.2))) * 50); mW[3].style.opacity = gem; mW[3].style.strokeDashoffset = 0; mW[3].setAttribute("stroke-dasharray", "0.03 0.03");
      const ph = t < 154.2 ? 1 : 2; const cnt = [0, 0];
      mDots.forEach((d) => { const u = (t - d.L) / 0.5; let x, y, o = 1;
        if (u < 0 || u >= 2) o = 0; else if (u < 1) { x = lerp(mSrc[0], mSch1[0], u); y = 460; } else { [x, y] = along(mW[d.to + 1], eio(u - 1)); }
        if (o) { d.e.style.left = x + "px"; d.e.style.top = y + "px"; } d.e.style.opacity = o;
        if (d.ph === ph && d.to < 2 && u >= 2) cnt[d.to]++; });
      $("#m-c0").textContent = cnt[0]; $("#m-c1").textContent = cnt[1];
      const off = eio(P(t, T_OFF, T_OFF + 0.5));
      $("#m-n0").style.filter = off ? `brightness(${(1 - 0.4 * off).toFixed(3)})` : ""; $("#m-n0").style.borderColor = off ? mix(LINE, RED, off) : ""; $("#m-c0").style.color = off > 0.5 ? "var(--dim)" : "";
      $("#m-s0").textContent = off > 0.5 ? "● switched off" : "● online"; $("#m-s0").style.color = off > 0.5 ? "var(--red)" : "var(--green)";
      $("#m-s1").textContent = "● online"; $("#m-s1").style.color = "var(--green)";
      $("#m-s2").textContent = t > 160.9 ? "tested on its own: 3.2 s" : "standby"; $("#m-s2").style.color = t > 160.9 ? "var(--blue)" : "var(--dim)";
      $("#m-n2").style.borderColor = t > 160.9 ? "var(--blue)" : "";
      mW[1].style.opacity = lerp(1, 0.25, off);
      rise($("#m-r1"), t, 152.9); rise($("#m-r2"), t, 159.3); rise($("#m-r3"), t, 161.0);
    } },
    { id: "s-why", ch: "Why now · business · next", draw(t) {
      rise($("#s-why .head"), t, 163.2);
      [["#w-1", 163.5, [163.9, 166.0, 169.0]], ["#w-2", 172.3, [172.6, 174.2, 175.6]], ["#w-3", 177.3, [177.6, 180.0, 181.0]]].forEach(([s, a, items]) => {
        rise($(s), t, a, 1e9, 50, 0.6); $$(s + " .wi").forEach((w, i) => slide(w, t, items[i], 1e9, -24, 0.45)); });
      put($("#w-2 .wf"), vis(t, 176.2));
    } },
    { id: "s-close", ch: "", draw(t) {
      pop($("#c-logo"), t, 183.3, 1e9, 0.8); rise($("#c-word"), t, 183.6, 1e9, 40, 0.7); rise($("#c-team"), t, 184.3); rise($("#c-members"), t, 184.6); rise($("#c-line"), t, 184.9);
      $$("#c-stats .stat").forEach((s, i) => rise(s, t, 185.6 + i * 0.3, 1e9, 30)); put($("#c-foot"), vis(t, 187.2));
    } },
  ];
  const DURATION = TIMING.duration;

  // ---------- frame ----------
  const sceneEls = SCENES.map((s) => $("#" + s.id));
  function seek(t) {
    t = clamp(t, 0, DURATION);
    $("#bg1").style.transform = `translate(${(-500 + 260 * Math.sin(t * 0.09)).toFixed(1)}px,${(-600 + 160 * Math.cos(t * 0.07)).toFixed(1)}px)`;
    $("#bg2").style.transform = `translate(${(900 + 240 * Math.cos(t * 0.08)).toFixed(1)}px,${(150 + 180 * Math.sin(t * 0.06)).toFixed(1)}px)`;
    let chapter = "", chromeO = 0;
    SCENES.forEach((s, i) => {
      const sc = TIMING.scenes[i], last = i === SCENES.length - 1;
      const o = Math.min(P(t, sc.a, sc.a + 0.35), last ? 1 : 1 - P(t, sc.b - 0.35, sc.b));
      const e = sceneEls[i];
      if (o <= 0 || t < sc.a || (!last && t >= sc.b)) { e.style.display = "none"; return; }
      e.style.display = "block"; e.style.opacity = o.toFixed(3);
      s.draw(sc.story0 + (t - sc.a) / sc.k); // each scene runs on its own clock
      if (s.ch) { chapter = s.ch; chromeO = o; }
    });
    $("#chapter").textContent = chapter; $("#chapter").style.opacity = chromeO; $("#brand").style.opacity = chromeO;
    const cue = SUBS.find((c) => t >= c.start && t < c.end);
    const box = $("#subbox");
    if (cue) { if (box.textContent !== cue.text) box.textContent = cue.text; box.style.opacity = Math.min(P(t, cue.start, cue.start + 0.18), 1 - P(t, cue.end - 0.12, cue.end)).toFixed(3); box.style.visibility = "visible"; }
    else box.style.visibility = "hidden";
    $("#progress").style.width = (t / DURATION) * 1920 + "px";
    $$(".spin").forEach((s) => (s.style.transform = `rotate(${(t * 420) % 360}deg)`));
  }
  window.__seek = seek; window.__duration = DURATION;

  // ---------- preview in a normal browser (the renderer passes ?render) ----------
  const q = new URLSearchParams(location.search);
  if (q.has("render")) { seek(0); return; }
  const fit = () => { const s = Math.min(innerWidth / 1920, innerHeight / 1080); $("#stage").style.transform = `scale(${s})`; };
  addEventListener("resize", fit); fit();
  let t0 = performance.now() - (Number(q.get("t")) || 0) * 1000, paused = q.has("pause"), at = Number(q.get("t")) || 0;
  addEventListener("keydown", (e) => {
    if (e.key === " ") { paused = !paused; t0 = performance.now() - at * 1000; }
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") { at = clamp(at + (e.key === "ArrowRight" ? 5 : -5), 0, DURATION); t0 = performance.now() - at * 1000; seek(at); }
  });
  (function loop() { if (!paused) { at = ((performance.now() - t0) / 1000) % DURATION; seek(at); } requestAnimationFrame(loop); })();
  seek(at);
})();
