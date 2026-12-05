# Doorway Agent Readiness scanner

Scores a website 0–100 on how ready it is for AI agents: can an agent **find** it,
**read** it, **get in**, and, weighted most, **use** it (book, order) over MCP.

```bash
node scanner/scan.mjs <url>          # human report: score, per-check pass/fail, top 3 fixes
node scanner/scan.mjs <url> --json   # machine-readable result
```

No dependencies beyond the repo's (`@modelcontextprotocol/sdk`). Every fetch has a 5 s
timeout; an unreachable or broken site gives failed checks, never a crash. The scanner
connects to an MCP endpoint only to **list** tools; it never calls them.

What it fetches: the page (normal, with `Accept: text/markdown`, and with an AI-agent
user-agent), `/robots.txt`, `/sitemap.xml` (or the `Sitemap:` from robots.txt), `/llms.txt`,
`/index.md`, `/.well-known/mcp.json`, `/.well-known/agent-card.json`, `/.well-known/api-catalog`.
If `mcp.json` names an endpoint (`endpoint`, `url`, or `servers[].url`), it connects with
the MCP SDK's `StreamableHTTPClientTransport` and runs `tools/list`.

## Scoring rubric (100 points)

Actions carry half the score: Doorway's pitch is "from being read by AI to being used by
agents". llms.txt is weighted low because agents barely read it, and Google says no special
markup is needed for AI search.

| Category | Check | Points |
| --- | --- | ---: |
| **Discoverability (15)** | Page returns HTTP 200 | 4 |
| | robots.txt present (real text, not an HTML fallback) | 4 |
| | Valid sitemap (`/sitemap.xml` or listed in robots.txt) | 4 |
| | `Link` headers or `<link>` pointing at agent resources (MCP, Markdown, sitemap) | 3 |
| **Content (20)** | schema.org JSON-LD present | 6 |
| | Business entity (LocalBusiness/Restaurant/…) with name + address or hours | 5 |
| | Markdown for agents (`/index.md` or `Accept: text/markdown`) | 6 |
| | llms.txt | 3 |
| **Bot access (15)** | AI crawlers (GPTBot, ClaudeBot, PerplexityBot, …) not blocked at `/` | 5 |
| | robots.txt names AI agents with an explicit policy | 5 |
| | Page served to an AI-agent user-agent (no 403/challenge) | 5 |
| **Actions (50)** | MCP discovery doc `/.well-known/mcp.json` with an endpoint | 10 |
| | MCP endpoint connects (initialize succeeds) | 10 |
| | MCP server lists tools | 8 |
| | A booking/order-type tool exists (`book`, `reserve`, `order`, `buy`, `schedule`, …) | 12 |
| | Agent card (`/.well-known/agent-card.json`) or API catalog | 5 |
| | JSON-LD `potentialAction` (ReserveAction/OrderAction/…) | 5 |

Grades: 85+ agent-ready (usable) · 60–84 partly usable · 30–59 readable by AI, not usable ·
under 30 invisible to agents. A page whose only booking route is `tel:`/WhatsApp scores 0 on
Actions, and the report says so.

## Before / after demo

`demo/serve-site.mjs` serves the plain café page. With `DOORWAY=1` it also serves what
Doorway generates for the café, all built from `runtime/businesses/cafe-lahore-brew.json`:
`/.well-known/mcp.json`, `/.well-known/agent-card.json`, `/index.md` (also on
`Accept: text/markdown`), `/robots.txt`, `/sitemap.xml`, schema.org `CafeOrCoffeeShop`
JSON-LD with menu and a `ReserveAction`, and `Link` headers. `DOORWAY_MCP_URL` sets the MCP
endpoint it advertises (default `http://127.0.0.1:8787/mcp`).

```bash
npm run runtime                                   # MCP server on 127.0.0.1:8787 (if not already running)

SITE_PORT=8091 node demo/serve-site.mjs &         # before: plain site
DOORWAY=1 SITE_PORT=8092 node demo/serve-site.mjs &   # after: Doorway layer on

node scanner/scan.mjs http://127.0.0.1:8091/      # ~14/100, Actions 0/50
node scanner/scan.mjs http://127.0.0.1:8092/      # ~97/100, Actions 50/50, 4 MCP tools found
```

Both servers bind 127.0.0.1 only.

## Real-world scans (5 Dec 2026, venue Wi-Fi)
| Site | Score | Actions | Notes |
|---|---|---|---|
| example.com | 14 | 0/50 | baseline static page |
| foodpanda.pk | 23 | 0/50 | robots.txt blocks GPTBot; AI user-agent gets HTTP 403 |
| opentable.com | 13 | 0/50 | blocks automated fetches (HTTP 403), so this reflects bot protection, not their partner APIs |
| dominos.com.pk | 30 | 0/50 | ordering by phone (tel:) only, as far as an agent can see |
| kfcpakistan.com | 41 | 0/50 | good structured content, no agent actions |
| cloudflare.com | 50 | 5/50 | full marks on discovery and bot access; publishes an API catalog, no MCP tools |
| Café Lahore Brew + Doorway | 97 | 50/50 | 4 MCP tools incl. book_table |

Every scan finished in 1-6 s with no crashes. None of the real sites exposes an action an agent can complete.
