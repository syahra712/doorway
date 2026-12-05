# Doorway + Mesh — practical build guide
Updated 5 Dec 2026 after mentor input. This section supersedes the earlier recommendation further down; the earlier ideas are kept below for reference.
## 1. Why this direction (research summary)
- **"Get cited by ChatGPT/Gemini" (GEO/AEO) is crowded and well funded.** Profound reportedly raised $180M at a $1.8B valuation (Sep 2026). YC already backs The Prompting Company, Relixir, Bear, and AthenaHQ (W25, now acquired). They mostly monitor visibility for US SaaS brands.
- **Google says no special markup is needed for AI Overviews / AI Mode, and Search does not use llms.txt** (Google Search Central, AI optimization guide). Ahrefs: about 28% of 137k domains publish llms.txt, but 97% of those files got zero requests.
- **The "agents can act on your site" layer is almost empty.** In Cloudflare's scan of the top 200k domains, fewer than 15 sites have an MCP Server Card or API Catalog, and only about 3.9% serve Markdown to agents (Cloudflare blog, "Agent Readiness").
- **The standards now exist**: MCP, WebMCP, Microsoft NLWeb (open-source proof of concept), Google A2A + AP2 (agent payments), OpenAI/Stripe ACP (agent checkout), x402.
- **Inferred gap**: nobody visibly serves small businesses, non-English sites, or WhatsApp-first markets in this layer. We found no evidence either way, so validating this with real SMEs is step one.
## 2. YC one-pager
- **Name**: Doorway. "Stripe for the agentic web."
- **One-liner**: one line of code (or one WhatsApp message) makes any small business findable, bookable and buyable by AI agents.
- **User**: the owner of a café, clinic, salon or tuition centre in Lahore who gets customers through Instagram and WhatsApp.
- **Problem**: people are starting to ask Gemini or ChatGPT to "book a table for 4 tonight" or "find a dentist open Sunday and book me". Agents can only act where there is a machine interface. Small businesses have none, so agent-driven customers go to big chains with APIs.
- **Solution**: Doorway scans the business, auto-generates its agent interface (structured data, Markdown, an MCP server with real actions like check availability, book and order), connects those actions to the owner's calendar or WhatsApp, and shows which agents came and what they did.
- **Why now**: MCP, A2A/AP2 and ACP all shipped in the last 18 months; Gemini and ChatGPT now take actions; adoption is near zero, so the land grab is open.
- **Business model (hypothesis to test)**: free readiness scan; monthly subscription for the hosted agent interface; small fee per agent-completed booking or order; later, platform licensing (WordPress, Shopify, local POS and booking apps).
- **Wedge**: Lahore cafés, clinics and salons, onboarded by student volunteers from GDG chapters.
- **Path to huge**: every SME in WhatsApp-first markets, then the default agent layer for small businesses everywhere.
- **Market size**: to be sized from public SME counts (e.g. SMEDA data) times price; do not quote a number until it is sourced.
- **Competition**: GEO tools (Profound, Peec, Athena) only measure being read; Cloudflare checks readiness but doesn't build the interface; NLWeb is a developer proof of concept; Shopify/ACP serve merchants already on big platforms. Nobody builds the action layer for the long tail.
- **Unfair advantage**: agent engineering, local SME access, and Mesh, our own distributed-inference layer that keeps cost per business near zero.
- **Mesh's role**: runs the hosted "ask" answers and the synthetic shopper agents on pooled devices with open Gemma models, with Gemini free tier as fallback. Pitch line: "Every small business needs an agent interface, and we run it on compute that costs almost nothing."
## 3. Worksheet harvest lines (youth framing)
- **The challenge we identified is**: as discovery and buying move to AI agents, young entrepreneurs and small local businesses become invisible, because agents can only book and buy where a machine interface exists.
- **The key gap is**: tools today only measure how AI talks about big brands; nothing makes a small business usable by agents, in local languages, at near-zero cost.
- **One practical action is**: in 12 months, make 500 Pakistani small businesses agent-bookable, onboarded by university students through GDG chapters.
- **The people who need to be involved are**: small-business owners, student volunteers and GDG chapters, universities, local booking/POS providers, and agent platforms (Google, OpenAI) as distribution.
- **Our solution is**: Doorway, a one-line SDK and WhatsApp onboarding that generates an MCP-based agent interface, running on Mesh, our low-cost distributed compute layer.
## 4. How it works: system architecture
- **Component 1, Scanner (Agent Readiness Score)**: fetches a URL and checks the four areas Cloudflare uses: discoverability (robots.txt, sitemap), content (Markdown, schema.org JSON-LD), bot access rules, and capabilities (MCP server card, actions, forms an agent could use). Outputs a 0–100 score with fixes. Python + Playwright for JS-heavy sites.
- **Component 2, Generator agent (Google ADK + Gemini free tier)**: crawls the site or reads a WhatsApp menu/price list; extracts the business profile (name, location, hours, services, prices, menu); writes schema.org JSON-LD, an agent-friendly Markdown page, and tool definitions such as get_menu, check_availability, book_table and place_order.
- **Component 3, Doorway Runtime (per business)**: an MCP server (official MCP Python SDK, HTTP transport) exposing those tools; an NLWeb-style "ask" endpoint for natural-language questions; an A2A agent card so other agents can discover it; and a one-line script tag (WebMCP) for in-browser agents.
- **Component 4, Action connectors**: bookings go to Google Calendar and orders to a Google Sheet the owner already understands (both free). Owner notification by Telegram bot or email for the demo; the WhatsApp Business API needs Meta approval and per-message pricing, so it comes later.
- **Component 5, Agent analytics**: every tool call is logged (which agent, what was asked, success or failure) in Firestore, with a small dashboard on Firebase Hosting.
- **Component 6, Synthetic shoppers**: ADK agents with personas ("family of 4, vegetarian, Friday 8pm") try real tasks against each business daily and report what breaks.
- **Component 7, Mesh**: a scheduler that sends each model call to the pooled-device cluster (open Gemma sharded across laptops), then to a single local machine, then to the Gemini free tier, and re-routes live when a device drops.
- **Build Mesh on existing open-source**: do not write sharding from scratch. Evaluate llama.cpp's RPC backend (splits a model across machines) and exo (distributed inference across consumer devices) first; confirm their current state before committing.
- **Demo client**: a Gemini-powered ADK agent (or Gemini CLI, which can connect to MCP servers) acting as "the customer's AI assistant". Using Google's own agent as the customer earns the Google-stack bonus.
## 5. What we need (requirements checklist)
- **Accounts (all free, no billing account anywhere)**: Google AI Studio API key (Gemini free tier); Firebase project on the Spark plan (Firestore + Hosting); personal GitHub repo github.com/syahra712/doorway, kept separate from any office account.
- **Hosting rule: free tiers only, no Cloud Run or Cloud Functions** (both need a billing account attached). The MCP runtime, scanner, generator and Mesh all run on our own laptops. When an outside agent must reach the runtime, expose it with a Cloudflare quick tunnel (`cloudflared tunnel --url http://localhost:8000`; free, no account needed). The dashboard is static and goes on Firebase Hosting (Spark) or GitHub Pages. Firestore on Spark has daily read/write limits, so log analytics in batches.
- **Hardware for Mesh**: 3 laptops (16 GB RAM ideal) and 1 Android phone, on the venue Wi-Fi (working well so far). **Test early (Phase 0) that the laptops can reach each other**: many venue networks block device-to-device traffic (client isolation), which would break Mesh even when internet works. Fallback, no router needed: one phone's mobile hotspot becomes the private network for the Mesh laptops.
- **Real businesses**: 3–5 Lahore SMEs who agree to be the pilot (written consent to use their menu/name), plus one sample café site we fully control for the stage demo.
- **Libraries**: google-adk, MCP Python SDK, Playwright, FastAPI, Firebase SDK, llama.cpp / exo for Mesh, Gemma open weights.
- **Skills by role**: agent/generator engineer; MCP runtime + connectors engineer; Mesh engineer (the team's weight-distribution expert); frontend/dashboard + pitch owner.
- **Ethics and rules**: respect robots.txt; only generate interfaces for businesses that opted in; never take payments in the MVP (payments via AP2/ACP are roadmap only).
## 6. Build plan (phases with a gate at each)
- **Phase 0, Spike (prove the demo)**: sample café site + a Gemini agent that fails to book on the plain site, then succeeds through a hand-written MCP server. Gate: the before/after works end to end.
- **Phase 1, Scanner**: readiness score for any URL with a simple web page. Gate: scores 20 real sites sensibly.
- **Phase 2, Generator + Runtime**: generate the MCP server automatically from a site or a pasted menu. Gate: works on 3 real SME sites without hand edits.
- **Phase 3, Connectors + analytics**: Calendar/Sheets actions, owner notification, call logging dashboard. Gate: a real booking lands in a real calendar.
- **Phase 4, Mesh**: run Gemma across 3 laptops behind the scheduler, with Gemini fallback. Gate: usable speed and survives unplugging one laptop; if not, ship the backup (Doorway alone).
- **Phase 5, Synthetic shoppers**: persona agents that test each business and report failures. Gate: catches a deliberately broken tool.
- **Phase 6, Pitch**: deck, 3-minute demo script, recorded backup video, judge Q&A rehearsal.
## 7. Demo script (about 3 minutes)
- **0:00 Hook**: "Last week I asked my AI assistant to book a table at my favourite café. It couldn't. Not because the AI is dumb, but because the café is invisible to agents."
- **0:30 Before**: live, a Gemini agent tries to book at Café X's website and fails.
- **1:00 Install**: run the Doorway scan (score 12/100), click "Make agent-ready" (score jumps to 90+).
- **1:30 After**: the same agent books in seconds; the owner's phone pings; the booking appears in Google Calendar.
- **2:00 Mesh moment**: "All of this runs on these three laptops." Unplug one; the agent keeps answering.
- **2:30 YC close**: why now, the 500-SME plan, business model, ask. Offer judges a live scan of their own website.
## 8. Risks and how we handle them
- **Gemini free-tier rate limits during the demo**: cache responses, pre-warm, keep a recorded backup video.
- **Mesh too slow or flaky**: the backup is Doorway alone on Gemini free tier. Decide at the Phase 4 gate, not on stage.
- **Venue network**: we run on venue Wi-Fi. Check device-to-device reachability in Phase 0; if it is blocked or drops during the demo, switch the Mesh laptops to a phone hotspot. Keep model weights downloaded in advance so the demo never downloads anything.
- **"Isn't this just SEO?"**: no. GEO is about being read; Doorway is about being used (actions, bookings, orders).
- **"Why won't Google or Shopify just do this?"**: they serve businesses already on their platforms; our wedge is the long tail on WhatsApp and Instagram in local languages, onboarded by people on the ground.
- **SMEs may not care yet**: validate first (section 9). If owners don't feel it, lead with the free scan plus agent analytics as the hook.
## 9. YC "talk to users" this week
- Talk to 10 small-business owners (cafés, clinics, salons). Ask: how do bookings and orders arrive today? How many are lost? Have customers mentioned AI assistants? Would you try a free tool that makes AI assistants able to book you?
- Talk to 10 young people: do you use ChatGPT or Gemini to find or book places? What happened when you tried?
- Success signal: at least 3 owners agree to pilot, and quotes we can use in the pitch.
## 10. Judge Q&A prep
- How do you make money? How big is the market? (Have the sourced SME count ready.)
- What is the moat once Google ships something similar? (Distribution in the long tail, local language, Mesh cost advantage, data from agent analytics.)
- Why your team? (We built distributed inference ourselves; we live in the market.)
- What did users say? (Real quotes from section 9.)
