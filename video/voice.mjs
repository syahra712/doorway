// Builds the spoken narration with macOS's built-in `say` (free, local, no install):
// one clip per subtitle cue, laid on a single track at the cue's time, then AAC-encoded.
// Writes out/narration.m4a and data/voice-timing.js (subtitle times that follow the speech).
//   node video/voice.mjs          build   |   VOICE=0 node video/voice.mjs   switch narration off
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const box = { window: {} }; vm.createContext(box);
for (const f of ["./config.js", "./subs.js"]) vm.runInContext(await readFile(here(f), "utf8"), box);
const cfg = box.window.VIDEO_CONFIG, timing = box.window.resolveTiming(cfg);
const TIMING_JS = here("./data/voice-timing.js");

if (process.env.VOICE === "0" || cfg.voice === false) {
  await writeFile(TIMING_JS, "window.VOICE_TIMING = null; // narration off\n");
  await rm(here("./out/narration.m4a"), { force: true });
  console.log("narration off"); process.exit(0);
}
const VOICE = cfg.voice || "Zoe (Premium)", RATE = cfg.voiceRate || 185, SR = 24000;
// Spell out what a speech engine reads badly.
const speakable = (t) => t.replace(/DW-(\d)(\d)(\d)(\d)/g, "D W, $1 $2 $3 $4").replace(/\bMCP\b/g, "M C P").replace(/\bSDK\b/g, "S D K")
  .replace(/[“”*]/g, "").replace(/\s*\(([^)]*)\)/g, ", $1,").replace(/;/g, ",");

const tmp = here("./out/voice/"); await rm(tmp, { recursive: true, force: true }); await mkdir(tmp, { recursive: true });
const clips = [];
for (const [i, cue] of timing.subs.entries()) {
  const f = `${tmp}c${String(i).padStart(2, "0")}.wav`;
  execFileSync("say", ["-v", VOICE, "-r", String(RATE), `--data-format=LEI16@${SR}`, "-o", f, speakable(cue.text)]);
  const buf = await readFile(f); let p = 12, pcm = null; // find the WAV "data" chunk
  while (p + 8 <= buf.length) { const id = buf.toString("ascii", p, p + 4), len = buf.readUInt32LE(p + 4); if (id === "data") { pcm = buf.subarray(p + 8, Math.min(buf.length, p + 8 + len)); break; } p += 8 + len + (len % 2); }
  if (!pcm) throw new Error("no audio in " + f);
  clips.push({ pcm, dur: pcm.length / 2 / SR });
}
// Each clip starts at its cue time, or right after the previous clip if that one is still speaking.
const out = Buffer.alloc(Math.ceil(timing.duration * SR) * 2); let prevEnd = 0; const times = []; const late = {};
clips.forEach((c, i) => {
  const cue = timing.subs[i], start = Math.max(cue.start, prevEnd + 0.18);
  c.pcm.copy(out, Math.round(start * SR) * 2, 0, Math.max(0, Math.min(c.pcm.length, out.length - Math.round(start * SR) * 2)));
  prevEnd = start + c.dur; times.push([start, prevEnd]);
  const drift = start - cue.start, over = prevEnd - cue.sceneEnd;
  late[cue.scene] = { drift: Math.max(late[cue.scene]?.drift || 0, drift), over };
});
// A cue stays on screen until the next one starts (or a little after its speech ends).
const cueTimes = times.map(([s, e], i) => [+s.toFixed(3), +Math.min(i + 1 < times.length ? times[i + 1][0] : 1e9, e + 0.9, Math.max(timing.subs[i].sceneEnd - 0.05, e)).toFixed(3)]);
const hdr = Buffer.alloc(44); hdr.write("RIFF", 0); hdr.writeUInt32LE(36 + out.length, 4); hdr.write("WAVEfmt ", 8); hdr.writeUInt32LE(16, 16); hdr.writeUInt16LE(1, 20); hdr.writeUInt16LE(1, 22);
hdr.writeUInt32LE(SR, 24); hdr.writeUInt32LE(SR * 2, 28); hdr.writeUInt16LE(2, 32); hdr.writeUInt16LE(16, 34); hdr.write("data", 36); hdr.writeUInt32LE(out.length, 40);
await writeFile(tmp + "narration.wav", Buffer.concat([hdr, out]));
execFileSync("afconvert", ["-f", "m4af", "-d", "aac@48000", "-b", "96000", tmp + "narration.wav", here("./out/narration.m4a")]);
await writeFile(TIMING_JS, `// Written by voice.mjs: [start, end] of each subtitle cue, following the narration (${VOICE}, ${RATE} wpm).\nwindow.VOICE_TIMING = ${JSON.stringify(cueTimes)};\n`);
await rm(tmp, { recursive: true, force: true });
console.log(`voice ${VOICE} @ ${RATE} wpm | speech ${clips.reduce((a, c) => a + c.dur, 0).toFixed(1)} s of ${timing.duration} s`);
for (const [id, v] of Object.entries(late)) console.log(`${id.padEnd(8)} max start delay ${v.drift.toFixed(1)} s | speech ends ${v.over > 0 ? "+" + v.over.toFixed(1) + " s AFTER" : (-v.over).toFixed(1) + " s before"} scene end`);
