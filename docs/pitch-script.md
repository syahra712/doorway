# Doorway: pitch script (about 3 minutes)

Every number below comes from our own test runs on 5 Dec 2026. Lines in *[brackets]* say what is on screen.

---

## 0:00 – 0:20 Hook
*[Title card: "Doorway: from being read by AI to being used by AI agents"]*

"Tonight, someone in Lahore will open an AI assistant and say: *book me a table for four at 8.*
The assistant will find a café, read its website and stop. There is no button it can press. Just a phone number.
That café just lost a customer, and it will never know."

## 0:20 – 0:50 Problem
*[Journey scene 1–2: the request is typed; the agent reads the plain café site and gives up: "please call them"]*

"Search is moving from ten blue links to agents that act for you. But the web was built for humans to read.
Small businesses (cafés, salons, clinics, tutors) run on phone calls and WhatsApp. An AI can read about them, but it cannot book them.
Big chains will build integrations with their own engineers. Millions of small businesses can't, and they will quietly disappear from the next generation of customers."

## 0:50 – 1:10 Proof the gap is real
*[Scanner slide: the real-site table]*

"We built a scanner that scores any website for whether AI agents can *use* it.
We scanned some of Pakistan's best-known food brands. AI can read them; some even block AI. Not one of the sites we scanned lets an AI agent book or order."

## 1:10 – 2:00 Solution and live demo
*[Journey scenes 3–5: Scanner 14 → switch on Doorway → 97; the same request again; tool calls stream; DW-0001; the owner dashboard pops "New booking"]*

"Doorway is an SDK and runtime that gives any small business a door for AI agents. It doesn't change their website; it adds a door, and a sign that tells agents where the door is.
The owner fills in a simple profile: hours, menu, seats, booking rules.
Doorway publishes it as tools any AI assistant can discover and use, over MCP, the open standard assistants use to call tools.

Same café, same request. The agent finds Doorway, checks availability, and books. Confirmation DW-0001, and it appears instantly on the owner's screen.
The rules live in our code, not in the AI: opening hours, seat limits, no double-booking even when two agents book at the same moment. Eighteen automated tests prove it.
Agent-readiness: from 14 to 97."

## 2:00 – 2:20 Under the hood
*[Journey "Under the hood" scene: the MCP tool list, the booking call and its JSON reply, the saved booking record, the agent call log]*

"This is the real exchange: the café's four tools, what the agent sent, what it got back, and the booking saved on the café's side with every agent visit logged. That log is the start of analytics no business has today: how AI agents see you."

## 2:20 – 2:40 Mesh: cheap to run
*[Journey Mesh scene: one laptop offline, the request still answered]*

"Bookings never depend on AI: Doorway's server is plain code, exact every time. But our own AI features (turning a menu photo into a profile, owner insights, WhatsApp replies) shouldn't need a cloud bill. Our Mesh runs open Gemma models on machines we already own, shares requests across them, and keeps answering when one drops, with Gemini's free tier as the backup. That is how we can price for Pakistani cafés.
In our test, two laptops split twelve requests evenly, and answered sixteen out of sixteen after one was switched off."

## 2:40 – 3:00 Why now, business and ask
*[Closing card with this run's numbers]*

"Why now: assistants just gained the ability to act, and the standards (MCP, agent cards) have only now appeared. Whoever becomes the default door for local businesses wins the long tail.
The Scanner is free and brings businesses in. Doorway is a small monthly fee per business, cheaper than one lost booking a week.
Next twelve months: a first cohort of cafés, salons and clinics in Karachi and Lahore, then WhatsApp hand-off and payments.
We're StellaNova: Syed Ahnaf Raza, Memoona Iqbal, Hamza Mairaj, Sara Shahid, Umme-Ruman and Manal. We're building the door through which AI agents reach every local business."

---

## Notes for speakers
- If asked "is it real?": yes. The demo runs the real system live; press R on the journey page and run it again for the judges.
- If asked about the brain: it works with Gemini (free tier) or local Gemma on our laptops; the business doesn't need either.
- If asked about the business model numbers: they are a plan, not tested pricing. Say so.
- If asked about Google ADK: we use the Gemini API's function calling directly with our own agent loop. Doorway itself is agent-framework-neutral: any MCP-capable agent (ADK agents included) can use a Doorway business.
- "Café Lahore Brew" is a fictional demo business. Say so if asked.

---

## Q&A backup: how it actually works

### How does the MCP server connect to a website?
The MCP server is **not inside the website's pages**. It is a separate service next to the website, and the website carries a "sign" telling AI agents where it is.
- Analogy: the website is the shop window (you can look, not order); the MCP server is the order counter (where agents check slots and book); the sign says "AI agents: the counter is over there".
- The agent's path: visits `cafelahorebrew.pk`, reads the sign at the standard address `cafelahorebrew.pk/.well-known/mcp.json`, which points to e.g. `mcp.doorway.app/cafe-lahore-brew`, connects over MCP, lists the 4 tools, calls `book_table`, gets `DW-0001`, and the booking appears on the owner's dashboard.
- Two more signs point to the same address, for agents that look elsewhere first: schema.org page data (a `ReserveAction`) and a `Link` header.
- In our demo: website `127.0.0.1:8092`, sign `127.0.0.1:8092/.well-known/mcp.json`, MCP server `127.0.0.1:8787/mcp`. The Scanner checks exactly this: plain site 0/50 on actions, Doorway site 50/50.
- Is the sign visible to customers? No. It is a file at a standard address plus data in the page code, read by machines only; the page looks the same. A business can optionally show a visible "Book with your AI assistant" badge as marketing.
- Honest: MCP itself is a widely used open standard. The sign (`/.well-known/mcp.json`, agent cards) is an emerging convention, not settled yet; that is why we publish several signs, and why being early matters. WebMCP (tools exposed inside the browser) can come later from the same profile.
- One line: "Doorway doesn't change your website. It gives it a door for AI agents, and a sign that tells them where the door is."

### How does a business get Doorway?
Most businesses never touch the SDK:
| Who | How | Effort |
|---|---|---|
| Owner with no tech person (most of the market) | Sign up, fill in the profile; Doorway hosts everything; the sign goes on via a plugin, or Doorway gives them a ready page if they only have Instagram/WhatsApp | ~10 minutes, no code |
| Business on WordPress/Shopify/Wix | Install the Doorway plugin, paste their Doorway ID | one click |
| Developer or agency building the site | The SDK: `npm install doorway` and a few lines that publish the sign, the page data and the MCP endpoint from the profile | an afternoon |

The owner's journey: free scan ("14/100, AI can't book you") → sign up and fill in hours, menu, seats, rules (later: upload a menu photo or link Instagram and we fill it in) → switch on (hosted, plugin or SDK) → re-scan (97/100) → bookings arrive on the dashboard, and later as a WhatsApp/Telegram message.

How we introduce it: lead with the scan, not the technology. Nobody buys "MCP"; they buy "you are losing customers you can't see".
- Opening line: "We scanned your café: AI assistants can read about you but can't book you. Here's your score."
- Channels: web agencies that build small-business sites (one agency brings dozens of businesses); booking and POS software (integrate once, every business on it becomes agent-bookable); direct, one neighbourhood at a time.
- Honest status: the engine works today (runtime/MCP server, sign and page data generated from a profile, Scanner, dashboard). The npm package, plugins, sign-up and hosting are next: packaging of what exists, not new science. Say: "The engine works; packaging is next."

### Where does Mesh fit? Does the MCP server run on it?
- The MCP server does **not** run on Mesh. It is plain code with no AI (checking a slot and saving a booking must be exact) and runs on any small server.
- The business never installs Mesh; nothing of it runs on their systems.
- In the demo, Mesh powers the customer's AI assistant (the agent doing the booking), to show it works without a cloud bill.
- In the product, Mesh is our cost advantage: the cheap compute behind Doorway's own AI features (menu photo → profile, owner insights such as "agents asked for 9pm 30 times this week; you were full", simple WhatsApp replies), with Gemini's free tier as backup. It keeps our cost per business near zero.
- One line: "Doorway is the product, the door for AI agents. Mesh is how we run our AI features without a cloud bill, so we can afford to serve small businesses."
- If asked "why two projects?": "One product. Mesh is our infrastructure edge, and we proved it: two laptops split requests evenly and kept answering when one went offline."
