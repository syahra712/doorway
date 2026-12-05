# Pitch video: state (updated 5 Dec 2026, about 17:40 PKT)

## Goal
`video/out/doorway-pitch.mp4`: 1920x1080, about 3 min, animated pitch for the DevFest GDG Karachi 2026 Buildathon judges. Work only in `video/`. No commits (the main session commits).

## Done (5 Dec 2026, evening)
- Final render: scheme B "devfest" (Google colours on white), spoken narration (macOS voice "Zoe (Premium)", 195 wpm), subtitles timed to the speech, team name StellaNova with members on the closing card and spoken in the last line, gauge timing fix. 218.87 s, 71.8 MB.
- Pipeline with no installs: `voice.mjs` (`say` + `afconvert`), `render.mjs` (headless Chrome over DevTools), `encode.swift` (AVFoundation encode + mux). ffmpeg is not installed, there is no Homebrew.
- Fact-check review done on the first version; fixes applied (replayed calls labelled `doorway-replay-script`, sample phone number, narration re-synced to the updated script).
- User decisions: scheme B, "keep all the motion", add voice.
- Web copy and poster (for the GitHub README and public site, asked by the main session): `out/doorway-pitch-web.mp4` (same content, 1920x1080, 218.87 s, 20.3 MB, H.264 + AAC, moov atom before mdat) made with the new `encode web` subcommand; `out/doorway-pitch-poster.png` (1280x720) made from `poster.html`. The main session places and commits them.
- GitHub inline copy: `out/doorway-pitch-github.mp4` (1280x720, 218.87 s, 9,337,438 bytes, `encode web … 1280 720 260000`), for upload into the README (10 MB limit).

## Gotchas
- `docs/pitch-script.md` is edited by the main session; re-read it before a final render and update `SUBS` in `subs.js`.
- Timing lives in `subs.js`. Scene stretch factors were tuned so no spoken line crosses a scene change; `node video/voice.mjs` prints the margins.
- Don't run two renders at once (both use `out/frames/`).
- Not reviewed by the independent reviewer after the theme/voice changes; checked by stills and frames only.
