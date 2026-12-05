# Doorway live journey

One page that plays the whole ~3-minute pitch with the **real system**: press Play (or open with `?auto=1`) and screen-record it. The same page is the live stage demo. Subtitles carry the narration from `docs/pitch-script.md`, so the video works with the sound off; the team can also speak over it.

Every live result on the page comes from running our code just now. The only recorded numbers are the "The gap is real" table (see below) and the Mesh numbers quoted in the subtitle about our earlier test.

## Start

```sh
node journey/server.mjs                     # brain: local Gemma (llama-server on 127.0.0.1:8081 must be up)
node --env-file=.env journey/server.mjs     # brain: Gemini, if .env sets GEMINI_API_KEY
```

Open http://127.0.0.1:8100 (rehearsal: `?pace=0.5` halves every timing; recording: `?auto=1` starts playing on load and hides the controls).

On start, and on every Reset, the server spawns its own fresh copies, all on 127.0.0.1, with a **new temp data dir** each time, so every run books `DW-0001` and `runtime/data` is never touched:

| Service | Port | How it is started |
|---|---|---|
| Doorway MCP runtime | 8788 | `DOORWAY_PORT=8788 DOORWAY_DATA_DIR=<temp> node runtime/mcp-server.mjs` |
| Café site, plain | 8093 | `SITE_PORT=8093 node demo/serve-site.mjs` |
| Café site, Doorway on | 8094 | `DOORWAY=1 SITE_PORT=8094 DOORWAY_MCP_URL=http://127.0.0.1:8788/mcp node demo/serve-site.mjs` |
| Owner dashboard | 8098 | `DASHBOARD_PORT=8098 DOORWAY_DATA_DIR=<temp> node dashboard/server.mjs` |
| Journey page | 8100 | this server (`JOURNEY_PORT`) |

It refuses to use 8081, 8090, 8092, 8095 or 8787 (the main demo and local Gemma) and never stops them. Ctrl+C (or SIGTERM) stops every child and deletes the temp dir. If the journey server is ever killed with `kill -9`, free the ports with `lsof -nP -iTCP:8788 -iTCP:8093 -iTCP:8094 -iTCP:8098 -sTCP:LISTEN`.

Optional env: `JOURNEY_MESH_BACKENDS` (default `m5=http://127.0.0.1:8081,m4-offline=http://127.0.0.1:8099`; nothing listens on 8099, so "Laptop 2" is a switched-off laptop), `JOURNEY_PORT`, `JOURNEY_MCP_PORT`, `JOURNEY_SITE_PORT`, `JOURNEY_DOORWAY_SITE_PORT`, `JOURNEY_DASHBOARD_PORT`, `AGENT_BRAIN=gemini|local`.

## Controls

**Play** auto-advances: each scene shows its subtitles for about the script's time, waits for its live call to finish if that takes longer, keeps the result on screen for at least 3 s, then moves on. **Space** pause/resume · **← / →** previous/next scene · **R** reset (fresh stage, next booking is DW-0001) · **H** hide/show the control strip.
If a live call fails, the page shows the error as it happened and a **Retry** button; it never fakes a result. Re-entering a scene replays its cached result for this run (it never books twice); Retry or Reset runs it again.
The **LIVE · brain: …** badge shows which brain the agent used (Gemini or local).

## Scenes (about 3:00 at script pace, plus any wait for live calls)

| # | Scene | Time | What is real |
|---|---|---|---|
| 1 | Title: "Doorway: from being read by AI to being used by AI agents" | 0:05 | – |
| 2 | Hook | 0:15 | narrative graphic |
| 3 | Request: the customer types into the assistant | 0:10 | the exact text sent to the agent in scenes 4 and 8 |
| 4 | Without Doorway: café site (iframe of 8093) + agent chat | 0:20 | `node agent/demo.mjs before "<request>"`, each tool call and its result streamed, the agent's own answer; ✗ when no booking |
| 5 | The gap is real | 0:20 | **recorded** table, see below |
| 6 | Scanner on the plain site | 0:12 | `node scanner/scan.mjs http://127.0.0.1:8093/ --json` (score, 4 category bars, human-only channels, top fixes) |
| 7 | Switch on Doorway, rescan | 0:14 | `node scanner/scan.mjs http://127.0.0.1:8094/ --json` (score, Actions bar, MCP tools listed) |
| 8 | With Doorway: same request + owner dashboard (iframe of 8098) | 0:24 | `node agent/demo.mjs after "<request>"`; the confirmation is parsed from `book_table`'s result, then checked against the dashboard's `/api/state`; the dashboard's own "New booking" toast pops |
| 9 | Under the hood | 0:20 | MCP `tools/list` on 8788 with the SDK client (list only, never a tool call); the `book_table` arguments and result captured in scene 8; `bookings.json` (phone stripped) and the last lines of `agent-calls.jsonl` read from this run's temp dir |
| 10 | Mesh | 0:20 | `python3 journey/mesh_trace.py` (see below) |
| 11 | Why now · Business (our plan) · Next 12 months | 0:14 | script wording; business numbers are a plan, labelled so |
| 12 | Results card: this run's numbers, "[Team names]", "Real system, no mock-ups" | 0:07, stays | built from scenes 4, 6–8, 10 of this run; "not run" if a scene was skipped |

Team names: edit the one line `const TEAM = "[Team names]";` at the top of `journey/app.js`.

**The gap is real (scene 5) uses recorded numbers**, copied exactly from the "Real-world scans (5 Dec 2026, venue Wi-Fi)" table in `scanner/README.md` and labelled "Scanned 5 Dec 2026 · recorded results, not a live scan". Scanning public sites live on stage is slow and flaky on venue Wi-Fi. The café + Doorway row is left out there because scene 7 shows it live.

**Mesh (scene 10).** `mesh/poc/scheduler.py once` prints only the winning backend, and its round robin starts with the first laptop, so in `once` mode a switched-off second laptop is never even tried. `journey/mesh_trace.py` imports `scheduler.py` unchanged, wraps each backend's call to record every attempt, and sends one request per laptop through the scheduler's own `ask()`, so the round robin routes a request to each laptop first. The page shows each attempt as it happened (e.g. "✗ Laptop 2: switched off (connection refused)", "✓ Laptop 1 answered · 0.8 s") and the model's answer. Backend URLs and env values are never printed.

## Recording tips

1. Start the server, open http://127.0.0.1:8100/?auto=1 in Chrome, and make the window full screen (View → Enter Full Screen, or Ctrl+Cmd+F). The page is laid out for 1920×1080 and scales to any 16:9 window.
2. Set the Mac to light mode (the embedded dashboard follows the OS theme).
3. Press R once before recording so the run starts at DW-0001, then reload with `?auto=1`.
4. Cmd+Shift+5 → "Record Entire Screen" (or a selected 1920×1080 area) → Record. Stop from the menu bar when the Results card appears.
5. Do a rehearsal with `?pace=0.5` first to warm up the model.
