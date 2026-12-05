# How Doorway works (for judges and teammates)

## The idea in one picture

```
 Customer: "Book a table for 4 tonight at 8pm"
        │
        ▼
 AI agent (agent/demo.mjs) ── brain: Gemini API, or local Gemma via the Mesh
        │
        ├─ without Doorway: reads the café website ─► only a phone number ─► "please call them"  ✗
        │
        └─ with Doorway: finds /.well-known/mcp.json ─► connects to the café's MCP server
                 │
                 ▼
 Doorway runtime (runtime/mcp-server.mjs) ── tools: get_business_info, get_menu,
                 │                             check_availability, book_table
                 │  rules enforced in code: hours, 30-min slots, 20 seats per slot,
                 │  max party 12, no past or impossible dates, no double-booking
                 ▼
 runtime/data/bookings.json      (every confirmed booking)
 runtime/data/agent-calls.jsonl  (every tool call, with which agent made it)
                 │
                 ▼
 Owner dashboard (dashboard/) ── updates live: "New booking DW-0001 by AI assistant · Gemini"  ✓
```

## The parts

| Part | Folder | What it does | Port |
|---|---|---|---|
| Doorway runtime (our MCP server) | `runtime/` | Turns one business profile into 4 actions any AI agent can call | 8787 (`/mcp`) |
| Business profile | `runtime/businesses/cafe-lahore-brew.json` | Hours, menu, seats, booking rules. The only thing an owner fills in | – |
| Café website | `demo/` | The café's normal site (phone/WhatsApp only). With `DOORWAY=1` it also publishes the agent layer Doorway generates | 8090 plain, 8092 with Doorway |
| AI agent | `agent/demo.mjs` | Plays the customer's AI assistant | – |
| Scanner | `scanner/` | Scores any website 0–100 for whether AI agents can use it | CLI |
| Owner dashboard | `dashboard/` | Live view of agent bookings and agent visits | 8095 |
| Mesh | `mesh/poc/` | Runs the AI brain on team laptops, with failover and a Gemini fallback | 8081 (local Gemma) |
| Live journey | `journey/` | Plays the whole story with the real system, for the video and stage demo | 8100 |

## What MCP is and what our server does
MCP (Model Context Protocol) is the open standard AI assistants use to discover and call outside tools. Our runtime is an MCP server, written with the official `@modelcontextprotocol/sdk`:
1. The agent asks `tools/list`: our server answers with the 4 tools and the exact inputs each one needs (date as YYYY-MM-DD, time as HH:MM, party size, name).
2. The agent calls `check_availability`, then `book_table`. Our server checks every rule itself; the AI cannot overbook or pick a closed slot, whatever it says.
3. A confirmed booking gets a number (`DW-0001`, `DW-0002`, …) and is saved; every call is logged with the agent's name.

How it is discovered: the café site (with Doorway) publishes `/.well-known/mcp.json` pointing at the MCP endpoint, plus schema.org data with a `ReserveAction`, a Markdown version of the page, AI-friendly `robots.txt`, a sitemap and an agent card. All are generated from the same business profile.

## How data is saved
- `runtime/data/bookings.json`: a list of bookings `{id, date, time, party_size, name, phone, status, agent, created_at}`. Written to a temp file and then renamed, so a crash can't leave half a file. Writes are queued one at a time, so two agents booking at the same moment can't overwrite each other. If the file is ever corrupt, bookings stop instead of starting again from empty.
- `runtime/data/agent-calls.jsonl`: one line per tool call `{at, tool, args, ok, agent}`. This is the seed of "how AI agents see your business" analytics.
- Both are local files for the hackathon. A hosted version would use a database; nothing else changes.

## How the agent works (and ADK)
`agent/demo.mjs` is a small agent loop: send the request plus the available tools to the model; if the model asks for a tool, run it and send back the result; repeat until it answers (max 8 steps).
- Brain: Gemini through the official `@google/genai` SDK with function calling, or local Gemma 4 through llama.cpp's OpenAI-compatible server.
- We do **not** use Google ADK. The loop is ours and about 50 lines. Doorway itself doesn't depend on any agent framework: any MCP-capable agent (an ADK agent, Claude, ChatGPT, Gemini) can use a Doorway business without changes.

## How to run it
Needs Node 20+. From the repo root:

```bash
npm install
```
```bash
npm run runtime
```
```bash
npm run site
```
```bash
DOORWAY=1 SITE_PORT=8092 node demo/serve-site.mjs
```
```bash
node dashboard/server.mjs
```
Each of the last four stays running; use one terminal tab each. Then:

- Agent demo (Gemini; the key goes in a git-ignored env file copied from `.env.example`): `node --env-file=.env agent/demo.mjs before` then `... after`
- Agent demo with local Gemma instead: start `llama-server` on port 8081 (see `mesh/poc/README.md`), then `AGENT_BRAIN=local node agent/demo.mjs after`
- Scanner: `node scanner/scan.mjs http://127.0.0.1:8090/` and `node scanner/scan.mjs http://127.0.0.1:8092/`
- Booking rules test: `node runtime/selftest.mjs` (18 checks)
- Whole story in one page: see `journey/README.md`

## What is proven (5 Dec 2026)
- Gemini booked a table end to end through Doorway (DW-0003); local Gemma did too.
- Scanner: plain café 14/100, with Doorway 97/100. Six real public sites scored 13–50, all 0/50 on actions.
- Booking rules: 18/18 tests, including parallel bookings.
- Mesh: two Macs split 12 requests 6/6; 16/16 answered after one was switched off; Gemini fallback answered in 3.2 s.
- Details: `mesh/poc/RESULTS.md`, `scanner/README.md`.

## Known limits
- One business, local files, local network only. Hosting, accounts and payments are next.
- `/.well-known/mcp.json` and agent cards are emerging conventions, not settled standards yet.
- Splitting one model across laptops over Wi-Fi was too slow (0.5 tokens/s), so the Mesh shares whole requests instead.
