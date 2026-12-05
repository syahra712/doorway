# Doorway owner dashboard

A live, owner's-eye view of what AI agents did for **Café Lahore Brew**. It reads the files the Doorway MCP runtime (`runtime/mcp-server.mjs`) writes and updates the page within a fraction of a second when an agent calls a tool or books a table.

No dependencies: Node built-ins, plain HTML/CSS/JS, system fonts, no CDNs. It works offline.

## Run

```sh
node dashboard/server.mjs
# Doorway dashboard on http://127.0.0.1:8095  (data: .../runtime/data)
```

Open http://127.0.0.1:8095. It listens on 127.0.0.1 only and answers only requests addressed to `127.0.0.1` or `localhost`.

| Env var | Default | Meaning |
|---|---|---|
| `DASHBOARD_PORT` | `8095` | Port to serve on |
| `DOORWAY_DATA_DIR` | `runtime/data` | Folder holding `bookings.json` and `agent-calls.jsonl` (same variable as the runtime) |

To try it without touching real data:

```sh
DOORWAY_DATA_DIR=/tmp/dw-test DASHBOARD_PORT=8096 node dashboard/server.mjs
```

## What the page shows

- **Stat row:** agent visits (every tool call an agent made), bookings today (confirmed bookings *received* today, Asia/Karachi, with the all-time total underneath), guests (sum of party sizes across confirmed bookings), success rate (share of agent calls that returned OK).
- **Bookings by AI agents:** a table, newest first: confirmation id, date (shown as Today/Tomorrow where it applies), time, guests, name, and which agent booked it. Phone numbers are never sent to the page.
- **Agent activity:** the last 50 tool calls, newest first: time (Karachi), what the agent did plus the raw tool name, the key arguments (guests, date, time), a text OK/Failed badge, and the agent's name.
- **New booking moment:** when a booking appears, a large toast reads "New booking DW-000X by &lt;agent&gt;" for 8 seconds, the row is highlighted with a **NEW** badge for 12 seconds, and the changed stats pulse. The toast is an ARIA live region.
- **Status pill** (top right): `Live` (SSE connected), `Live (polling)` (fallback), or `Offline · retrying`.
- **Data problem banner:** shown when a file can't be read; the page keeps the last good copy of the bookings on screen.

Light theme by default; follows the OS dark mode (`prefers-color-scheme`). Respects reduced-motion.

## How the live update works

1. `server.mjs` watches the data directory with `fs.watch` (watching the folder, not the file, survives the runtime's write-temp-then-rename of `bookings.json`). It also re-reads both files every 2 s in case a watch event is missed, and re-arms the watcher if the folder appears later.
2. After any change it rebuilds the state and, only if the JSON differs from the last one sent, pushes it to every open page as an SSE `state` event on `/api/events`. A keep-alive comment goes out every 15 s.
3. The page (`app.js`) renders each `state` event. If the event stream errors it polls `/api/state` every 3 s until the stream comes back.

## API

- `GET /api/state` returns:
  ```json
  {
    "business": { "id": "...", "name": "...", "address": "...", "timezone": "Asia/Karachi", "hours": {...} },
    "today": "2026-12-05",
    "bookings": [ { "id": "DW-0001", "date": "...", "time": "...", "party_size": 4, "name": "...", "status": "confirmed", "agent": "...", "created_at": "..." } ],
    "calls": [ { "at": "...", "tool": "book_table", "args": {...}, "ok": true, "agent": "..." } ],
    "stats": { "agent_visits": 10, "bookings_today": 3, "bookings_total": 3, "guests_total": 12, "success_rate": 90,
               "by_tool": { "book_table": { "calls": 4, "ok": 3, "failed": 1 } } },
    "error": null
  }
  ```
  `calls` is the last 50, newest first. `success_rate` is a whole percent, or `null` before any call. `error` is a string when a file is corrupt or unreadable (missing files just mean "nothing yet" and are not errors).
- `GET /api/events`: Server-Sent Events; one `state` event (same JSON) on connect and after each change.
