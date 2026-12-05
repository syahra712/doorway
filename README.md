# Doorway

Make any small business findable, bookable and buyable by AI agents.

Doorway scans a business's website (or a menu sent over WhatsApp), generates its agent interface (an MCP server with real actions such as `check_availability`, `book_table` and `place_order`), connects those actions to the owner's Google Calendar and Sheets, and shows which agents came and what they did. **Mesh** runs the model work on open Gemma models split across our own laptops, with the Gemini free tier as a fallback.

Built for the DevFest GDG competition. Full plan: [docs/build-guide.md](docs/build-guide.md).

## Ground rules
- **Free tiers only.** No Cloud Run, no Cloud Functions, no billing account. Everything runs on our laptops; Gemini through a Google AI Studio key; Firebase on the Spark plan; Cloudflare quick tunnel when an outside agent needs to reach us.
- **This repo belongs to the personal account `syahra712` only.** Never push it with an office account.
- **Never commit secrets.** Put keys in `.env` (ignored by git); `.env.example` lists the names.

## Layout (planned)
| Folder | What goes in it |
|---|---|
| `scanner/` | Agent Readiness Score for any URL |
| `generator/` | ADK + Gemini agent that builds a business's agent interface |
| `runtime/` | MCP server per business, `ask` endpoint, A2A agent card |
| `connectors/` | Google Calendar, Google Sheets, Telegram/email notifications |
| `mesh/` | Distributed Gemma inference + scheduler with Gemini fallback |
| `shoppers/` | Synthetic shopper agents that test each business |
| `dashboard/` | Static agent-analytics dashboard (Firebase Hosting / GitHub Pages) |
| `demo/` | Sample café site used on stage |
