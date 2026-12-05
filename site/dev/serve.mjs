// Local preview of the Doorway website, with the same response headers render.yaml sets on Render.
//   node site/dev/serve.mjs            # http://127.0.0.1:8200
//   PORT=8300 node site/dev/serve.mjs
// Node built-ins only. Binds 127.0.0.1 only. Unknown paths get site/404.html with status 404.
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

const SITE = fileURLToPath(new URL("../", import.meta.url));
const BLUEPRINT = fileURLToPath(new URL("../../render.yaml", import.meta.url));
const PORT = Number(process.env.PORT || 8200);
const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".mp4": "video/mp4", ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8", ".md": "text/markdown; charset=utf-8", ".xml": "application/xml",
};

// Minimal reader for the `headers:` list in render.yaml (path / name / value entries).
async function blueprintHeaders() {
  let text = "";
  try { text = await readFile(BLUEPRINT, "utf8"); } catch { return []; }
  const out = []; let cur = null, inHeaders = false;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\s+#.*$/, "");
    if (/^\s*headers:\s*$/.test(line)) { inHeaders = true; continue; }
    if (!inHeaders) continue;
    const m = line.match(/^\s*(-\s*)?(path|name|value):\s*(.*)$/);
    if (!m) { if (line.trim() && !/^\s/.test(line)) inHeaders = false; continue; }
    if (m[1]) { cur = {}; out.push(cur); }
    cur[m[2]] = m[3].trim().replace(/^"(.*)"$/, "$1");
  }
  return out.filter((h) => h.path && h.name && h.value !== undefined);
}
const matches = (pattern, path) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`).test(path);

const HEADERS = await blueprintHeaders();
function headersFor(path, type) {
  const h = { "content-type": type };
  for (const r of HEADERS) if (matches(r.path, path)) h[r.name.toLowerCase()] = r.value;
  return h;
}

async function resolveFile(urlPath) {
  let p;
  try { p = decodeURIComponent(urlPath); } catch { return null; }
  if (p.endsWith("/")) p += "index.html";
  const full = normalize(join(SITE, p));
  if (!full.startsWith(SITE.endsWith(sep) ? SITE : SITE + sep)) return null;
  try { const s = await stat(full); if (s.isDirectory()) return resolveFile(p + "/"); return full; } catch { return null; }
}

createServer(async (req, res) => {
  const path = new URL(req.url, "http://x").pathname;
  const file = await resolveFile(path);
  if (!file) {
    const body = await readFile(join(SITE, "404.html")).catch(() => "Not found");
    res.writeHead(404, headersFor(path, TYPES[".html"]));
    return res.end(req.method === "HEAD" ? undefined : body);
  }
  const body = await readFile(file);
  res.writeHead(200, { ...headersFor(path, TYPES[extname(file).toLowerCase()] || "application/octet-stream"), "content-length": body.length });
  res.end(req.method === "HEAD" ? undefined : body);
}).listen(PORT, "127.0.0.1", () => console.log(`Doorway site on http://127.0.0.1:${PORT}  (${HEADERS.length} headers from render.yaml)`));
