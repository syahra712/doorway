// Timing data shared by the page (timeline.js) and the narration builder (voice.mjs).
// SCENES: [id, start, end, clock offset, stretch]. start/end are the authoring times the
// subtitle cues below are written against. stretch > 1 plays a scene (and its cues) slower,
// which is how a scene gets more room for the spoken narration without retiming its insides.
(function (root) {
  const SCENES = [
    ["s-title", 0, 7, 0, 1], ["s-hook", 7, 21, 0, 1], ["s-prob", 21, 45, 0, 1.14], ["s-gap", 45, 64, 0, 1],
    ["s-sol", 64, 88, 0, 1], ["s-demo", 88, 108, 0, 1], ["s-rules", 108, 116, 0, 1.42], ["s-gauge", 116, 123, 0, 0.8],
    ["s-hood", 123, 141, 2, 1], ["s-mesh", 141, 168, 4, 1.19], ["s-why", 168, 188, -5, 1.31], ["s-close", 188, 197.5, -5, 1.55],
  ];
  // The narration, from docs/pitch-script.md: [start, end, text]. {team} and {members} come from config.js.
  const SUBS = [
    [0.8, 7, "Tonight, someone in Lahore will open an AI assistant and say: “Book me a table for four at 8.”"],
    [7.4, 13, "The assistant will find a café, read its website and stop."],
    [13, 17, "There is no button it can press. Just a phone number."],
    [17, 21, "That café just lost a customer, and it will never know."],
    [21.4, 26, "Search is moving from ten blue links to agents that act for you."],
    [26, 29.5, "But the web was built for humans to read."],
    [29.5, 34.5, "Small businesses (cafés, salons, clinics, tutors) run on phone calls and WhatsApp."],
    [34.5, 38, "An AI can read about them, but it cannot book them."],
    [38, 40.2, "Big chains will build integrations with their own engineers."],
    [40.2, 45, "Millions of small businesses can't, and they will quietly disappear from the next generation of customers."],
    [45.4, 51, "We built a scanner that scores any website for whether AI agents can use it."],
    [51, 56, "We scanned some of Pakistan's best-known food brands."],
    [56, 59.5, "AI can read them; some even block AI."],
    [59.5, 64, "Not one of the sites we scanned lets an AI agent book or order."],
    [64.4, 69, "Doorway is an SDK and runtime that gives any small business a door for AI agents."],
    [69, 74, "It doesn't change their website; it adds a door, and a sign that tells agents where the door is."],
    [74, 78.5, "The owner fills in a simple profile: hours, menu, seats, booking rules."],
    [78.5, 83.5, "Doorway publishes it as tools any AI assistant can discover and use,"],
    [83.5, 88, "over MCP, the open standard assistants use to call tools."],
    [88.4, 92, "Same café, same request."],
    [92, 98, "The agent finds Doorway, checks availability, and books."],
    [98, 103, "Confirmation DW-0001,"],
    [103, 108, "and it appears instantly on the owner's screen."],
    [108.4, 112.2, "The rules live in our code, not in the AI: opening hours, seat limits,"],
    [112.2, 116, "no double-booking even when two agents book at the same moment. Eighteen automated tests prove it."],
    [116.4, 123, "Agent-readiness: from 14 to 97."],
    [123.4, 129, "This is the real exchange: the café's four tools, what the agent sent, what it got back,"],
    [129, 135, "and the booking saved on the café's side, with every agent visit logged."],
    [135, 141, "That log is the start of analytics no business has today: how AI agents see you."],
    [141.4, 145.5, "Bookings never depend on AI: Doorway's server is plain code, exact every time."],
    [145.5, 151, "But our own AI features (turning a menu photo into a profile, owner insights, WhatsApp replies) shouldn't need a cloud bill."],
    [151, 156.5, "Our Mesh runs open Gemma models on machines we already own, shares requests across them,"],
    [156.5, 160.5, "and keeps answering when one drops, with Gemini's free tier as the backup."],
    [160.5, 162.4, "That is how we can price for Pakistani cafés."],
    [162.4, 168, "In our test, two laptops split twelve requests evenly, and answered sixteen out of sixteen after one was switched off."],
    [168.4, 174, "Why now: assistants just gained the ability to act, and the standards (MCP, agent cards) have only now appeared."],
    [174, 177.5, "Whoever becomes the default door for local businesses wins the long tail."],
    [177.5, 182.5, "The Scanner is free and brings businesses in. Doorway is a small monthly fee per business, cheaper than one lost booking a week."],
    [182.5, 188, "Next twelve months: a first cohort of cafés, salons and clinics in Karachi and Lahore, then WhatsApp hand-off and payments."],
    [188.4, 192.6, "We're {team}{members}."],
    [192.6, 197, "We're building the door through which AI agents reach every local business."],
  ];

  // Returns real scene times, subtitle cues and the total duration. `voice` (optional) is the
  // list of [start, end] per cue measured from the generated narration; it overrides cue times.
  function resolveTiming(cfg, voice) {
    let at = 0;
    const scenes = SCENES.map(([id, a, b, off, k]) => { const s = { id, a: at, b: at + (b - a) * k, story0: a + off, k, srcA: a, srcB: b }; at = s.b; return s; });
    const map = (c) => { const s = scenes.find((x) => c >= x.srcA && c < x.srcB) || scenes[scenes.length - 1]; return s.a + (c - s.srcA) * s.k; };
    const team = (cfg && cfg.teamNames) || "[Team names]";
    let subs = SUBS.map(([st, en, tx]) => { const sc = scenes.find((x) => st >= x.srcA && st < x.srcB) || scenes[scenes.length - 1]; return { start: map(st), end: map(en - 1e-6), text: tx.replace("{team}", team).replace("{members}", cfg && cfg.teamMembers ? ": " + cfg.teamMembers : ""), sceneEnd: sc.b, scene: sc.id }; });
    if (voice && voice.length === subs.length) subs = subs.map((c, i) => ({ ...c, start: voice[i][0], end: voice[i][1] }));
    return { scenes, subs, duration: at - 0.5 };
  }
  root.resolveTiming = resolveTiming;
})(typeof window !== "undefined" ? window : globalThis);
