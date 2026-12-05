// Renders the pitch video with tools already on a Mac: headless Chrome draws each frame
// (via the DevTools protocol, no npm packages), then encode.swift writes the H.264 MP4.
//   node video/render.mjs            full render -> video/out/doorway-pitch.mp4
//   node video/render.mjs --stills   one PNG per scene -> video/out/stills/ (quick check)
//   FROM=88 TO=108 node video/render.mjs   render only part of the timeline (seconds)
//   BITRATE=6000000 node video/render.mjs  larger file, sharper (default 3000000 bits per second)
import { spawn, execFileSync } from "node:child_process";
import { mkdir, rm, writeFile, readFile, mkdtemp, access, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const FPS = Number(process.env.FPS || 30);
const STILLS = process.argv.includes("--stills");
const OUT = here("./out/");
const FRAMES = join(OUT, "frames");
const MP4 = join(OUT, process.env.NAME || "doorway-pitch.mp4");
// One moment per scene, used by --stills.
const STILL_TIMES = [4, 15.5, 19.5, 28, 40, 47.5, 65, 75.5, 90.5, 103, 109.5, 121.5, 127.5, 144, 152.5, 166, 176.5, 203.5, 211];

// Narration first: it also sets the subtitle times the page will use (VOICE=0 for a silent video).
if (!STILLS) execFileSync(process.execPath, [here("./voice.mjs")], { stdio: "inherit" });
await access(CHROME).catch(() => { throw new Error(`Chrome not found at ${CHROME}. Set CHROME=/path/to/chrome`); });
const profile = await mkdtemp(join(tmpdir(), "doorway-video-chrome-"));
const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--window-size=1920,1080",
  "--hide-scrollbars", "--force-device-scale-factor=1", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--mute-audio", "about:blank"],
  { stdio: "ignore" });
const cleanup = async () => { // stop our Chrome, wait for it to exit, then remove its temp profile
  if (chrome.exitCode === null) { const gone = new Promise((r) => chrome.once("exit", r)); chrome.kill(); await gone; }
  await rm(profile, { recursive: true, force: true }).catch(() => {});
};
process.on("SIGINT", async () => { await cleanup(); process.exit(1); });

try {
  // Chrome writes the port it picked to DevToolsActivePort.
  let port;
  for (let i = 0; i < 100 && !port; i++) {
    try { port = (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0]; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  if (!port) throw new Error("Chrome did not start");
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const ws = new WebSocket(targets.find((x) => x.type === "page").webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const waiting = new Map(); const events = [];
  ws.onmessage = (m) => { const msg = JSON.parse(m.data); if (msg.id) { const w = waiting.get(msg.id); waiting.delete(msg.id); msg.error ? w.rej(new Error(msg.error.message)) : w.res(msg.result); } else events.push(msg); };
  ws.onclose = () => { for (const w of waiting.values()) w.rej(new Error("Chrome closed the connection")); waiting.clear(); };
  const cdp = (method, params = {}) => new Promise((res, rej) => { waiting.set(++id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
  const js = async (expression) => { const r = await cdp("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error("page error: " + (r.exceptionDetails.exception?.description || r.exceptionDetails.text)); return r.result.value; };

  await cdp("Page.enable"); await cdp("Runtime.enable");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await cdp("Page.navigate", { url: pathToFileURL(here("./index.html")).href + "?render" });
  for (let i = 0; i < 100; i++) { if (await js("document.readyState === 'complete' && typeof window.__seek === 'function'").catch(() => false)) break; await new Promise((r) => setTimeout(r, 100)); }
  const errors = events.filter((e) => e.method === "Runtime.exceptionThrown");
  if (errors.length) throw new Error("page error: " + (errors[0].params.exceptionDetails.exception?.description || errors[0].params.exceptionDetails.text));
  const duration = await js("window.__duration");
  if (!(duration > 0)) throw new Error("the page did not load its timeline (window.__duration is missing)");
  const shot = async (t, format, quality) => { await js(`window.__seek(${t})`); return Buffer.from((await cdp("Page.captureScreenshot", { format, quality, optimizeForSpeed: false })).data, "base64"); };

  if (STILLS) {
    const dir = join(OUT, "stills"); await rm(dir, { recursive: true, force: true }); await mkdir(dir, { recursive: true });
    const times = process.env.TIMES ? process.env.TIMES.split(",").map(Number) : STILL_TIMES;
    for (const t of times) { const f = join(dir, `t${String(t.toFixed(1)).padStart(5, "0")}.png`); await writeFile(f, await shot(t, "png")); console.log(f); }
  } else {
    const from = Number(process.env.FROM || 0), to = Number(process.env.TO || duration);
    await rm(FRAMES, { recursive: true, force: true }); await mkdir(FRAMES, { recursive: true });
    const total = Math.round((to - from) * FPS), started = Date.now();
    for (let f = 0; f < total; f++) {
      await writeFile(join(FRAMES, `f${String(f).padStart(6, "0")}.jpg`), await shot(from + f / FPS, "jpeg", 95));
      if (f % 300 === 0) console.log(`frame ${f}/${total} (${((Date.now() - started) / 1000).toFixed(0)} s)`);
    }
    console.log(`captured ${total} frames in ${((Date.now() - started) / 1000).toFixed(0)} s; encoding…`);
    const enc = join(OUT, "encode"); // compiled once, rebuilt when encode.swift is newer
    const built = await stat(enc).then((s) => s.mtimeMs, () => 0), src = (await stat(here("./encode.swift"))).mtimeMs;
    if (built < src) execFileSync("swiftc", ["-O", here("./encode.swift"), "-o", enc], { stdio: "inherit" });
    const narration = join(OUT, "narration.m4a"), hasVoice = await access(narration).then(() => true, () => false);
    const silent = hasVoice ? join(OUT, "video-only.mp4") : MP4;
    execFileSync(enc, ["encode", FRAMES, String(FPS), silent, String(process.env.BITRATE || 3000000)], { stdio: "inherit" });
    if (hasVoice) { execFileSync(enc, ["mux", silent, narration, MP4], { stdio: "inherit" }); await rm(silent, { force: true }); }
    execFileSync(enc, ["probe", MP4], { stdio: "inherit" });
    if (!process.env.KEEP_FRAMES) await rm(FRAMES, { recursive: true, force: true });
  }
  ws.close();
} finally { await cleanup(); }
