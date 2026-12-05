# Doorway public website

The public product site for Doorway (team StellaNova, Road to DevFest Karachi 2026 Buildathon), with an interactive **simulation**: a replay of one real recorded run of the live demo. Plain static files: no build step, no backend, no API keys, nothing loaded from other sites (system fonts, inline SVG, no trackers or analytics).

| Path | What it is |
|---|---|
| `index.html`, `css/style.css`, `js/main.js` | The page |
| `js/sim.js` | The simulation player; reads `data/run.json` and nothing else |
| `data/run.json` | The recording: every event the live journey streamed during one complete run, verbatim, with time offsets |
| `data/cafe-site.html` | Static copy of `demo/cafe-site/index.html` (the café's normal website), shown inside the simulation |
| `media/og.png`, `media/poster.png` | Social preview (1200×630) and video poster (1280×720), rendered from `dev/card.html` |
| `media/doorway-pitch.mp4` | The pitch video. **Not here yet**: copy the final MP4 in with exactly this name. Until then the video section shows the poster and "Video coming soon" |
| `404.html` | Not-found page |
| `dev/serve.mjs` | Local preview server that sends the same headers as `render.yaml` |
| `dev/record.mjs` | Re-records `data/run.json` from the live journey |
| `dev/card.html` | Source of the two PNGs |

## Preview locally

From the repo root, either:

```sh
node site/dev/serve.mjs                 # http://127.0.0.1:8200, same headers as Render, real 404 page
```
```sh
python3 -m http.server -d site 8200     # also fine; no custom headers or 404 page
```

Open http://127.0.0.1:8200. Opening `index.html` straight from disk won't work for the simulation: browsers block `fetch()` of `data/run.json` from `file://`.

## Deploy on Render (free Static Site)

The repo root has a `render.yaml` Blueprint (static site named `doorway`, publish directory `./site`, no-op build, security and cache headers). Two ways:

**A. Dashboard (simplest)**
1. Push this folder to GitHub (`syahra712/doorway`, branch `main`).
2. In Render: **New → Static Site**.
3. Connect GitHub and pick **syahra712/doorway**.
4. Branch `main`. Build command: `echo ok` (Render needs one). **Publish directory: `site`**.
5. **Create Static Site**. It deploys on every push to `main`.
6. Headers: the dashboard route doesn't read `render.yaml`. Add them under the site's **Headers** settings (copy from `render.yaml`), or use B.

**B. Blueprint**: Render → **New → Blueprint** → pick the repo. It reads `render.yaml` and creates the static site with its headers.

After the first deploy, note the real URL. If it is not `https://syahra712.github.io/doorway/`, replace that URL in `index.html` (the `canonical`, `og:url`, `og:image` and `twitter:image` tags) so link previews show the image.

The MP4: GitHub rejects files over 100 MB and warns above 50 MB, and Render serves what is in the repo. Keep the final video small (for example 1080p H.264 at a moderate bitrate, `+faststart` so it starts playing before it is fully downloaded).

## Re-record the simulation

The simulation must only ever show a real run. To record a new one:

1. Start the live journey (see `journey/README.md`), e.g. `node journey/server.mjs` (brain: local Gemma via llama-server on 127.0.0.1:8081) or `node --env-file=.env journey/server.mjs` (Gemini).
2. From the repo root: `node site/dev/record.mjs`

It calls the journey's own endpoints exactly as `journey/app.js` does: `POST /api/reset` (a fresh temp stage, so the booking is `DW-0001`), then the streamed jobs in scene order (`agent-before`, `scan-plain`, `scan-doorway`, `agent-after`, `hood`, `mesh`). It also saves the sign (`/.well-known/mcp.json`) and the owner dashboard's `/api/state` right after the booking. It only talks to 127.0.0.1. If any step failed, or anything secret-looking or a local path is in the output, it refuses to save; fix the stage and record again. Never edit `run.json` by hand.

The page reads every number in the simulation (scores, timings, tool calls, confirmation, dashboard, Mesh) and the "recorded on" date from `run.json`, so nothing else needs changing.

To regenerate the PNGs after editing `dev/card.html` (Chrome installed):

```sh
CH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
"$CH" --headless=new --hide-scrollbars --force-device-scale-factor=1 --window-size=1200,630 --screenshot="$PWD/site/media/og.png" "file://$PWD/site/dev/card.html"
"$CH" --headless=new --hide-scrollbars --force-device-scale-factor=1 --window-size=1280,720 --screenshot="$PWD/site/media/poster.png" "file://$PWD/site/dev/card.html"
```

## Where the numbers come from

- "The gap is real" table: `scanner/README.md`, "Real-world scans (5 Dec 2026, venue Wi-Fi)", copied exactly.
- Mesh section: `mesh/poc/RESULTS.md` (measured 5 Dec 2026).
- 14 → 97 and 18/18 booking-rule tests: `docs/how-it-works.md`, "What is proven".
- Business model: a plan, not tested pricing (`docs/pitch-script.md`), and labelled so on the page.
- Café Lahore Brew is a fictional demo business.
