# Doorway: project state (5 Dec 2026)

## Goal
DevFest GDG Karachi 2026 Buildathon, YC-style judging. Team StellaNova. Doorway = SDK/runtime that makes small businesses usable by AI agents (MCP); Mesh = AI brain on team laptops (cost edge). Free tiers only; personal GitHub syahra712/doorway (public); never touch secrets (`.env` is the user's; Claude never reads it).

## Done and verified
- runtime (MCP server, 18/18 self-test), agent demo (Gemini booked DW-0003; local Gemma works), Scanner (café 14 → 97; 6 real sites 13–50, all ≈0 actions), dashboard (live, reviewed), café site (realistic, still phone-only), Mesh PoC (6/6 split, 16/16 failover, Gemini fallback 3.2 s), small-model tier doc (Gemma 3 1B, 32.5 tok/s CPU).
- journey/ live 12-scene demo + pitch (http://127.0.0.1:8100/?auto=1), reviewed; team names in.
- docs/pitch-script.md (with Q&A backup), docs/how-it-works.md.
- Pushed: d8fc16d … 552675e (+ 3f78585, the user's README video upload).
- Public site LIVE on GitHub Pages: https://syahra712.github.io/doorway/ (gh-pages branch = copy of site/ minus dev/, .nojekyll, 404 hrefs under /doorway/). Checked in Chrome on 5 Dec: hero, simulation and video OK (218.9 s), no console errors.
- README video: inline player via the user-attachments URL in "Try it"; site/media/doorway-pitch.mp4 (21 MB) in main. Full 72 MB and 9.3 MB copies only in video/out/ (ignored).

## In progress
- `video/` (separate session "Render the Doorway pitch as an animated video"): final render with scheme B + team names. Not committed; check it before committing.
- `site/` + `render.yaml` (agent): public static site with a replay simulation of a real run + video slot, for a free Render Static Site. Then: browser check, reviewer, copy final MP4 to `site/media/doorway-pitch.mp4`, commit, push, guide the user through Render setup.

## Decisions
- Public link = simulation (replay) + video, NOT live servers (user's choice: no exposed key, no cold start). Host: GitHub Pages (Render wanted a card).
- Mesh is not under the MCP server; the business never installs it.
- No Google ADK (own agent loop on Gemini function calling); Doorway is framework-neutral.
- No 4-laptop test; no Google Doc updates (user's call); keep the two existing Google Docs.

## Gotchas
- The guard hook blocks any command mentioning `.env`; Gemini runs must be started by the user (`node --env-file=.env ...`).
- Gemini `-latest` aliases 404 via the SDK (API v1); defaults are gemini-3.5-flash-lite etc., with auto-discovery.
- Subagents can't use WebFetch (use the researcher agent) or reach non-loopback hosts.
- `localhost` vs `127.0.0.1` both work; user-opened terminal tabs can't be typed into by Claude.

## Before stage / cleanup
- Delete runtime/data/bookings.json and reload the dashboard (journey resets itself).
- Firewall: Sara `sudo pfctl -a com.apple/llama -F all`; Windows `Remove-NetFirewallRule -DisplayName "llama-rpc-from-host"`.
- Revoke the GitHub fine-grained token after the event.
