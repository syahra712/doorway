<div align="center">

<img src="docs/assets/banner.svg" alt="Doorway: from being read by AI to being used by AI agents. Team StellaNova." width="100%"/>

<br/>

<img alt="MCP" src="https://img.shields.io/badge/MCP-Streamable%20HTTP-0f3d5e?style=for-the-badge"/>
<img alt="Node 20+" src="https://img.shields.io/badge/Node-20%2B-0e6b6b?style=for-the-badge&logo=nodedotjs&logoColor=white"/>
<img alt="Gemini" src="https://img.shields.io/badge/Gemini-free%20tier-f29e38?style=for-the-badge&logo=googlegemini&logoColor=white"/>
<img alt="Gemma" src="https://img.shields.io/badge/Gemma-local%20via%20llama.cpp-7a4a0e?style=for-the-badge"/>
<img alt="Tests" src="https://img.shields.io/badge/booking%20rules-18%2F18%20passing-2e7d32?style=for-the-badge"/>
<img alt="Agent readiness" src="https://img.shields.io/badge/agent%20readiness-14%20%E2%86%92%2097-0b57d0?style=for-the-badge"/>

# 🚪 Doorway

**Doorway gives any small business a door that AI agents can walk through:**
an agent can find the business, understand it, check availability and **book**, without anyone picking up a phone.

Built by **Team StellaNova** for the **Road to DevFest Karachi 2026 Buildathon**.

<a href="https://syahra712.github.io/doorway/"><img alt="Open the live demo" src="https://img.shields.io/badge/%E2%96%B6%20LIVE%20DEMO-syahra712.github.io%2Fdoorway-f29e38?style=for-the-badge"/></a>

🌐 **Live site: https://syahra712.github.io/doorway/**

[**Live site**](https://syahra712.github.io/doorway/) · [**Pitch video**](#-try-it) · [**How it works**](#-how-it-works) · [**Run it in 5 minutes**](#-run-it-yourself) · [**Proof**](#-what-we-proved)

</div>

---

## 📌 Contents
- [The problem](#-the-problem)
- [The solution](#-the-solution)
- [Try it](#-try-it)
- [How it works](#-how-it-works)
- [What we proved](#-what-we-proved)
- [Run it yourself](#-run-it-yourself)
- [The parts, one by one](#-the-parts-one-by-one)
- [Mesh: AI without a cloud bill](#-mesh-ai-without-a-cloud-bill)
- [Project structure](#-project-structure)
- [FAQ](#-faq)
- [Roadmap](#-roadmap)
- [Team](#-team)

---

## 🔥 The problem

People are starting to say *"book me a table for four at 8"* to an AI assistant instead of searching.
The assistant finds a café, reads its website and stops: there's **no button it can press**, just a phone number or a WhatsApp link.

- The web was built for humans to **read**. AI agents need to **act**.
- Most local businesses in Pakistan (cafés, salons, clinics, tutors) take bookings only by **phone or WhatsApp**, which AI agents can't use.
- Big chains will build agent integrations with their own engineers. **Small businesses can't**, so they quietly disappear from the next generation of customers.

We checked. Our Scanner gave six well-known websites a score out of 100. Some block AI outright, and **none of them lets an AI agent book or order**:

| Site | Agent-readiness | Can an agent *act*? |
|---|---|---|
| example.com | 14 / 100 | 0 / 50 |
| opentable.com | 13 / 100 | 0 / 50 (blocks automated visitors) |
| foodpanda.pk | 23 / 100 | 0 / 50 (blocks AI crawlers) |
| dominos.com.pk | 30 / 100 | 0 / 50 (phone ordering only, as far as an agent can see) |
| kfcpakistan.com | 41 / 100 | 0 / 50 |
| cloudflare.com | 50 / 100 | 5 / 50 |
| **Café Lahore Brew + Doorway** | **97 / 100** | **50 / 50** |

<sub>Scanned 5 Dec 2026 with `scanner/scan.mjs`. Café Lahore Brew is a fictional demo business.</sub>

## 💡 The solution

**Doorway** is an SDK and runtime. The owner fills in one simple profile (hours, menu, seats, booking rules) and Doorway:

1. **Publishes real actions** any AI agent can use, over **MCP** (Model Context Protocol, the open standard AI assistants use to call tools): `get_business_info`, `get_menu`, `check_availability`, `book_table`.
2. **Enforces the rules in code, not in the AI:** opening hours, 30-minute slots, seats per slot, party size, no past dates, and **no double-booking even when two agents book at the same moment**.
3. **Puts up the signs agents look for**, invisible to customers: `/.well-known/mcp.json`, schema.org data with a `ReserveAction`, a Markdown version of the page, AI-friendly `robots.txt`, a sitemap and an agent card.
4. **Shows the owner** every AI booking and agent visit on a live dashboard.
5. **Scores any website** 0 to 100 for whether AI agents can use it, with a list of fixes.

> **Doorway doesn't change your website. It gives it a door for AI agents, and a sign that tells them where the door is.**

---

## 🎬 Try it

<div align="center">

<sub>▶ <b>The 3-minute pitch</b>, narrated with subtitles. Press play below.</sub>

</div>

https://github.com/user-attachments/assets/72c80cb5-72de-42e0-af54-4dd25552bc4b

<div align="center"><sub>Player not loading? <a href="https://syahra712.github.io/doorway/#video">Watch it on the live site</a> or <a href="https://syahra712.github.io/doorway/media/doorway-pitch.mp4">open the MP4</a>.</sub></div>


| | |
|---|---|
| 🌐 **Live site** | **[syahra712.github.io/doorway](https://syahra712.github.io/doorway/)**: the landing page and an interactive **simulation**: a replay of a real recorded run of our system. |
| 🎥 **Pitch video** | [Watch it](https://syahra712.github.io/doorway/#video) (3 min 39 s, narrated). Also on the live site; rendered by [`video/`](video). |
| 🖥️ **Live demo (on our laptop)** | `node journey/server.mjs`, then open http://127.0.0.1:8100/?auto=1. The real system plays the whole story in one click. |

---

## 🧭 How it works

### The customer's journey

```mermaid
sequenceDiagram
    autonumber
    actor C as Customer
    participant A as AI assistant (agent)
    participant W as Café website
    participant D as Doorway MCP server
    participant O as Owner dashboard

    C->>A: "Book a table for 4 tonight at 8pm"
    A->>W: Read the website
    Note over A,W: Without Doorway: only a phone number, so the agent gives up ✗
    A->>W: GET /.well-known/mcp.json (the sign)
    W-->>A: MCP endpoint address
    A->>D: tools/list
    D-->>A: get_business_info, get_menu, check_availability, book_table
    A->>D: check_availability(date, 20:00, 4)
    D-->>A: available, seats left
    A->>D: book_table(date, 20:00, 4, "Hamza")
    D-->>A: booked ✓ DW-0001
    D->>O: Booking saved and agent call logged
    O-->>O: "New booking DW-0001 by AI assistant · Gemini"
    A-->>C: "Booked! Confirmation DW-0001"
```

### Shop window, order counter, sign

| | What it is | In our code |
|---|---|---|
| 🪟 **Shop window** | The café's normal website. Anyone (or any AI) can look, but nobody can order through the glass. | `demo/cafe-site/` |
| 🛎️ **Order counter** | The Doorway MCP server, where agents actually *do* things | `runtime/mcp-server.mjs` |
| 🪧 **Sign** | A file at a standard address telling agents where the counter is. Customers never see it | `/.well-known/mcp.json` + schema.org + `Link` header |

### The architecture

```mermaid
flowchart LR
    subgraph Customer side
        A[AI assistant<br/>brain: Gemini or<br/>local Gemma on Mesh]
    end
    subgraph Business side - Doorway
        P[(Business profile<br/>hours, menu, seats, rules)]
        S[Café website<br/>+ generated signs]
        M[MCP server<br/>4 tools, rules in code]
        B[(bookings.json)]
        L[(agent-calls.jsonl)]
        DB[Owner dashboard<br/>live]
    end
    SC[Scanner<br/>0-100 score]

    P --> S
    P --> M
    A -- reads --> S
    A -- MCP calls --> M
    M --> B
    M --> L
    B --> DB
    L --> DB
    SC -. checks .-> S
    SC -. lists tools .-> M
```

**Key design choice:** the MCP server is **plain code with no AI in it**. Bookings must be exact; the AI only decides *what to ask for*, and Doorway decides *what's allowed*.

---

## ✅ What we proved

Every number here comes from a real run on **5 Dec 2026**. Details in [`mesh/poc/RESULTS.md`](mesh/poc/RESULTS.md) and [`scanner/README.md`](scanner/README.md).

| Claim | Evidence |
|---|---|
| An AI agent can't book a phone-only website | Gemini and local Gemma both read the café site and told the user to call |
| With Doorway, an AI agent books end to end | **Gemini booked DW-0003**: `get_business_info` → `check_availability` → `book_table`, in 15.2 s |
| The booking reaches the owner instantly | The dashboard showed DW-0003 live (Server-Sent Events) |
| Booking rules can't be broken by the AI | `runtime/selftest.mjs`: **18 / 18** checks, including parallel bookings and a corrupt data file |
| Doorway makes a site agent-ready | Scanner: plain café **14 / 100**, with Doorway **97 / 100** |
| Mesh shares the load | 2 laptops answered 12 requests in 1.7 s, split **6 / 6** |
| Mesh survives a laptop dropping | One laptop killed mid-run: **16 / 16** answered |
| Gemini backs up the Mesh | With no laptop available, Gemini answered in **3.2 s** |

---

## 🚀 Run it yourself

**You need:** Node.js 20+ (`node -v`). Optional: a free [Google AI Studio](https://aistudio.google.com/apikey) key for the Gemini brain.

```bash
git clone https://github.com/syahra712/doorway.git
cd doorway
npm install
```

### Option 1: the whole story in one click (recommended)
```bash
node journey/server.mjs
```
Open **http://127.0.0.1:8100/?auto=1**. It starts its own fresh copy of every part, so each run begins at `DW-0001`.
Keys: <kbd>Space</kbd> pause · <kbd>←</kbd> <kbd>→</kbd> scenes · <kbd>R</kbd> reset · <kbd>H</kbd> hide controls.

**Brain:**
- Gemini: put your key in a `.env` file (copy `.env.example`) and start with `node --env-file=.env journey/server.mjs`.
- Without a key it uses local Gemma through llama.cpp on port 8081 (see [`mesh/poc/README.md`](mesh/poc/README.md)).

### Option 2: run each part yourself
Use one terminal per line; each keeps running.

```bash
npm run runtime                                   # Doorway MCP server  → http://127.0.0.1:8787/mcp
```
```bash
npm run site                                      # café website, plain  → http://127.0.0.1:8090
```
```bash
DOORWAY=1 SITE_PORT=8092 node demo/serve-site.mjs # café website + Doorway signs → http://127.0.0.1:8092
```
```bash
node dashboard/server.mjs                         # owner dashboard      → http://127.0.0.1:8095
```

Then try it:
```bash
node --env-file=.env agent/demo.mjs before   # agent without Doorway: gives up
node --env-file=.env agent/demo.mjs after    # agent with Doorway: books a table
node scanner/scan.mjs http://127.0.0.1:8090/ # 14 / 100
node scanner/scan.mjs http://127.0.0.1:8092/ # 97 / 100
node runtime/selftest.mjs                    # 18 booking-rule checks
```
No Gemini key? Use `AGENT_BRAIN=local node agent/demo.mjs after` with local Gemma running.

### Connect your own MCP client
Any MCP client that speaks Streamable HTTP can use the café: point it at `http://127.0.0.1:8787/mcp`, list the tools, and book.

---

## 🧩 The parts, one by one

| Part | Folder | What it does | Default port |
|---|---|---|---|
| **Doorway runtime** | [`runtime/`](runtime) | MCP server: turns a business profile into 4 agent actions, enforces booking rules, saves bookings, logs every agent call | 8787 |
| **Business profile** | [`runtime/businesses/`](runtime/businesses) | The only thing an owner fills in | – |
| **Café website** | [`demo/`](demo) | The "before" picture; with `DOORWAY=1` it also serves the generated signs | 8090 / 8092 |
| **AI agent** | [`agent/`](agent) | The customer's assistant: Gemini (function calling) or local Gemma | – |
| **Scanner** | [`scanner/`](scanner) | Agent-readiness score 0 to 100 across discoverability, content, bot access and **actions** | CLI |
| **Owner dashboard** | [`dashboard/`](dashboard) | Live AI bookings and agent visits | 8095 |
| **Mesh** | [`mesh/poc/`](mesh/poc) | Request-level inference across laptops, with failover and a Gemini fallback | 8081 |
| **Live journey** | [`journey/`](journey) | One-click live demo of the whole story | 8100 |
| **Public site** | [`site/`](site) | Landing page and replay simulation, live at [syahra712.github.io/doorway](https://syahra712.github.io/doorway/) | – |
| **Pitch video** | [`video/`](video) | Renders the animated pitch MP4 | – |

### The 4 MCP tools

| Tool | Input | What it returns |
|---|---|---|
| `get_business_info` | none | Name, address, hours, booking rules, today's date |
| `get_menu` | none | Menu items and prices (PKR) |
| `check_availability` | `date` (YYYY-MM-DD), `time` (HH:MM), `party_size` | `available`, `seats_left`, or a plain-English reason |
| `book_table` | `date`, `time`, `party_size`, `name`, `phone?` | `booked: true` with a confirmation such as `DW-0001`, or a reason |

### How data is saved
- `runtime/data/bookings.json`: every confirmed booking. Written to a temp file and then renamed (crash-safe), with writes queued one at a time (no lost bookings when agents book at once). A corrupt file **stops** bookings instead of silently starting again from empty.
- `runtime/data/agent-calls.jsonl`: one line per tool call, with which agent made it. This is the seed of "how AI agents see your business" analytics.

Deeper dive: [`docs/how-it-works.md`](docs/how-it-works.md).

---

## ⚡ Mesh: AI without a cloud bill

Bookings never depend on AI. But Doorway's own AI features (turning a menu photo into a profile, owner insights, simple WhatsApp replies) shouldn't need paid GPUs either.

```mermaid
flowchart LR
    R[Request] --> SCH{Scheduler}
    SCH -->|round robin| L1[Laptop 1<br/>Gemma 4]
    SCH -->|round robin| L2[Laptop 2<br/>Gemma 4]
    SCH -.->|laptop down: skip| L2
    SCH -->|all laptops down| G[Gemini free tier]
```

- Every laptop runs its own full copy of an open Gemma model (`llama-server`); the scheduler spreads requests and skips a laptop that stops answering.
- We tried splitting one model's layers across laptops over Wi-Fi: **0.5 tokens/s**, far too slow. Sharing whole requests is what works on venue Wi-Fi, and it's what we kept.
- Laptops with less memory join with a smaller model ([`mesh/poc/small-tier.md`](mesh/poc/small-tier.md)): Gemma 3 1B ran at 32.5 tokens/s on CPU only.

---

## 🗂️ Project structure

```
doorway/
├── runtime/            Doorway MCP server, business profile, self-test
├── agent/              the customer's AI assistant (before/after demo)
├── demo/               café website (+ generated agent signs with DOORWAY=1)
├── scanner/            agent-readiness scanner
├── dashboard/          owner's live dashboard
├── journey/            one-click live demo of the whole story
├── site/               public landing page + replay simulation (GitHub Pages)
├── video/              animated pitch video renderer
├── mesh/poc/           Mesh scheduler, test gates, results, small-model tier
├── docs/               pitch script, how-it-works guide, build guide
├── render.yaml         Render static-site config
└── .env.example        names of optional keys (the real .env is never committed)
```

---

## ❓ FAQ

<details>
<summary><b>Is the MCP server inside the website?</b></summary>

No. It's a separate service next to the website. The website carries an invisible "sign" (`/.well-known/mcp.json`, plus schema.org data and a `Link` header) that tells agents where it is. Customers see the same website as before.
</details>

<details>
<summary><b>How does a business get Doorway?</b></summary>

Most never touch code:
- **Hosted:** sign up, fill in the profile, and Doorway hosts the server. About 10 minutes.
- **Plugin:** WordPress, Shopify or Wix. One click.
- **SDK:** for developers and agencies building the site.

Businesses with only Instagram or WhatsApp get a ready Doorway page. Today the engine works; sign-up, hosting, plugins and the npm package are the next step.
</details>

<details>
<summary><b>Does the MCP server run on Mesh?</b></summary>

No. The MCP server is plain code with no AI and runs on any small server. Mesh is our cost edge for Doorway's own AI features. The business never installs it.
</details>

<details>
<summary><b>Do you use Google ADK?</b></summary>

No. Our demo agent is a short loop on Gemini's function calling (`@google/genai`) or local Gemma. Doorway is agent-framework-neutral: an ADK agent, or any other MCP-capable assistant, can use a Doorway business unchanged.
</details>

<details>
<summary><b>Is the demo real?</b></summary>

Yes. The live journey runs the real system: every tool call, score and booking on screen comes from our code. The public site's simulation is a replay of one such real run, and it's labelled as a replay.
</details>

<details>
<summary><b>What's still early?</b></summary>

MCP is a widely used open standard. The discovery "sign" (`/.well-known/mcp.json`, agent cards) is an emerging convention, not settled yet, so Doorway publishes several signs at once. The demo covers one business, local files and a local network; hosting, accounts and payments are next.
</details>

---

## 🛣️ Roadmap

- [x] MCP runtime with server-side booking rules and an 18-check self-test
- [x] Generated agent signs: mcp.json, schema.org `ReserveAction`, Markdown, robots, sitemap, agent card
- [x] Agent-readiness Scanner (tested on 6 real sites)
- [x] Live owner dashboard
- [x] Mesh: request sharing, failover, Gemini fallback
- [x] One-click live journey, public replay site, pitch video
- [ ] Self-serve sign-up and hosted MCP per business
- [ ] WordPress / Shopify / Wix plugins and `npm install doorway`
- [ ] Owner notifications (WhatsApp / Telegram) and payments
- [ ] Profile from a menu photo or an Instagram page (on Mesh)
- [ ] First cohort: cafés, salons and clinics in Karachi and Lahore

*The business model (a free Scanner and a small monthly fee per business) is a plan, not tested pricing.*

---

## 👥 Team

**StellaNova**: Syed Ahnaf Raza · Memoona Iqbal · Hamza Mairaj · Sara Shahid · Umme-Ruman · Manal

<div align="center">

*We're building the door through which AI agents reach every local business.*

</div>
