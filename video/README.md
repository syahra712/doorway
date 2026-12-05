# Doorway pitch video

A pre-rendered, shareable version of the pitch: `out/doorway-pitch.mp4` (1920x1080, 30 fps, H.264, about 3 min 39 s) with a spoken narration track. Large burned-in subtitles carry the same narration from `docs/pitch-script.md`, so it also works with the sound off. `out/` is git-ignored.

It is an HTML/CSS/JS animation (`index.html`, `style.css`, `timeline.js`) where every element's position is a function of time. `voice.mjs` speaks the narration with a built-in macOS voice, `render.mjs` asks headless Chrome for one frame at a time, then `encode.swift` writes the MP4 and adds the narration with macOS's own AVFoundation.

## What you need
- macOS with Google Chrome, Node 22+ and the Xcode command line tools (`swiftc`).
- Nothing is installed: no ffmpeg, no npm packages, no cloud service.

## Re-render
From the repo root:

```bash
node video/render.mjs
```

It builds the narration first (about 20 s), then takes about 7 minutes, prints progress every 300 frames, and ends with one line giving duration, size and codec. Frames go to `video/out/frames/` while it runs and are deleted afterwards.

Quick checks before a full render:

```bash
node video/render.mjs --stills
```
writes one PNG per scene to `video/out/stills/`.

```bash
FROM=88 TO=108 NAME=part.mp4 node video/render.mjs
```
renders only seconds 88–108 to `video/out/part.mp4`.

```bash
BITRATE=6000000 node video/render.mjs
```
makes a sharper, larger file (the default is 3,000,000 bits per second).

```bash
swiftc -O video/frame.swift -o video/out/frame && video/out/frame video/out/doorway-pitch.mp4 100 video/out/check.png
```
pulls the frame at 100 s out of the finished MP4, to check the encoded result.

To preview in a browser, open `video/index.html`. It plays in real time; space pauses, ← and → jump 5 s, and `index.html?t=120` starts at 2:00.

## Web copy and poster
For a README or a web page, make a smaller copy that starts playing before it has fully downloaded:

```bash
video/out/encode web video/out/doorway-pitch.mp4 video/out/doorway-pitch-web.mp4 1920 1080 700000
```
The last three numbers are width, height and picture bits per second. At 700,000 the 1080p copy is about 20 MB; the sound is copied unchanged. (`video/out/encode` is built by `render.mjs`; to build it alone: `swiftc -O video/encode.swift -o video/out/encode`.)

```bash
video/out/encode web video/out/doorway-pitch.mp4 video/out/doorway-pitch-github.mp4 1280 720 260000
```
makes the copy for an inline player in a GitHub README: 1280x720, about 9.3 MB, under GitHub's 10 MB limit for uploaded videos on free accounts. The narration takes about 2 MB of that, so do not raise 260,000 by much.

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --hide-scrollbars --force-device-scale-factor=1 --window-size=1280,720 --screenshot="$PWD/video/out/doorway-pitch-poster.png" "file://$PWD/video/poster.html"
```
writes the 1280x720 poster: the title card with a play button in the centre, from `poster.html`. If the video's length changes, edit the "3 min 39 s" line in `poster.html`.

## Voice and colours
Both are set in `video/config.js`:

- `voice`: any name from `say -v "?"` (installed here: "Zoe (Premium)", "Jamie (Premium)", "Serena (Premium)"); `false` gives a silent video. `voiceRate` is words per minute.
- `theme`: `"devfest"` (Google colours on white, the default) or `"teal"` (dark). The colours are the variables at the top of `style.css`; `palettes.html` shows six options.

```bash
node video/voice.mjs
```
rebuilds only the narration and prints, per scene, how much room the speech has. Subtitles follow the speech: each one appears when its line starts. If a line runs past a scene change, raise that scene's stretch (last number) in `subs.js`.

To use a recorded human voice instead, replace `video/out/narration.m4a` after running `voice.mjs` and add it with `video/out/encode mux <silent.mp4> <narration.m4a> <out.mp4>`.

## Change the team names
Edit `video/config.js`:

```js
teamNames: "StellaNova",
teamMembers: "Syed Ahnaf Raza, Memoona Iqbal, …",
```

`teamNames` appears on the closing card and in the last subtitle ("We're …"). `teamMembers` is the smaller line under it on the closing card; set it to `""` to hide it. Then re-render.

## Change anything else
- Narration text and timings: the `SUBS` list in `subs.js` (`[start, end, text]`, in seconds).
- Scene lengths: the `SCENES` table in `subs.js` (`[id, start, end, clock offset, stretch]`). Stretch above 1 slows a scene down, which lengthens it without retiming its insides.
- Motion: each scene's `draw(t)` function in `timeline.js`.
- Wording on screen: `index.html`. Colours and sizes: `style.css`.

## Where the numbers come from
- Scan table: `scanner/README.md`, "Real-world scans (5 Dec 2026)". Shown as "Scanned 5 Dec 2026".
- 14 → 97, 18/18 tests, DW-0003: `docs/how-it-works.md`.
- Mesh (12/12 in 1.7 s split 6 / 6, 16/16 after one laptop was switched off, Gemini fallback 3.2 s): `mesh/poc/RESULTS.md`.
- "Under the hood" and the live-booking scene: a real exchange with the Doorway server, saved in `video/data/artifacts.json`. To capture it again:

```bash
node video/capture-artifacts.mjs
```

This starts its own copy of `runtime/mcp-server.mjs` on port 8789 with a throwaway data folder, sends `tools/list`, `get_business_info`, `check_availability` and `book_table`, saves the request, the reply, the booking record and the call log, then stops the server. It does not touch the demo servers or `runtime/data/`.

## Honest notes
- The voice is a synthetic macOS system voice, not a person. Apple licenses its system voices for personal, non-commercial use; for anything commercial, record a human voice instead.
- The video is longer than 3 minutes because the script takes about 2 min 39 s to speak at a clear pace and the scenes need pauses between lines.
- The video never says "0/50 on every site": the scan table shows cloudflare.com at 5/50 (it publishes an API catalog). The subtitle says "Not one of the sites we scanned lets an AI agent book or order", which the table supports. (`docs/how-it-works.md` still says "all 0/50".)
- The exchange shown is real server output, but the calls were replayed by `capture-artifacts.mjs`, not made by a model. The record and log say so: `"agent": "doorway-replay-script"`, and the scene is captioned "calls replayed by a script". The real Gemini booking (DW-0003) is only named on the closing card.
- The live-booking scene uses the same captured values; the assistant's chat wording is written for the video.
- The Gemini fallback is shown as "tested on its own: 3.2 s". The combined test (both laptops down, then Gemini) has not been run, and the video does not show it.
- Pricing is shown as a plan ("A plan, not tested pricing"). "Café Lahore Brew" is labelled as a fictional demo business.
