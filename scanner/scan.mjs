#!/usr/bin/env node
// Doorway Agent Readiness scanner.
//   node scanner/scan.mjs <url> [--json]
//
// Scores a site 0-100 on how usable it is by AI agents, in 4 categories:
// Discoverability (15), Content (20), Bot access (15), Actions (50).
// Actions weigh most: Doorway's pitch is "from being read by AI to being used by agents".
// Every fetch has a 5 s timeout; a failed fetch is a failed check, never a crash.
// The scanner only lists MCP tools; it never calls them.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const TIMEOUT_MS = 5000;
const MAX_BODY = 2_000_000;
const UA = "DoorwayScanner/0.1 (agent-readiness check)";
const AI_UA = "Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)";
// AI crawlers / agents whose robots.txt treatment we check.
const AI_BOTS = ["GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-User", "anthropic-ai",
  "Google-Extended", "PerplexityBot", "CCBot", "Applebot-Extended"];
const BOOKING_WORDS = /(book|reserv|order|buy|purchase|checkout|schedul|appointment|rsvp)/i;

// ---------- fetching ----------
async function get(url, headers = {}) {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, ...headers },
      redirect: "follow",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await readCapped(res);
    return { ok: res.ok, status: res.status, headers: res.headers, text, url: res.url };
  } catch (e) {
    return { ok: false, status: 0, headers: new Headers(), text: "", error: e.name === "TimeoutError" ? "timeout" : e.message };
  }
}
// Read at most MAX_BODY bytes, then stop: a hostile server can't make us buffer gigabytes.
async function readCapped(res) {
  if (!res.body) return "";
  const reader = res.body.getReader(); const chunks = []; let size = 0;
  while (size < MAX_BODY) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); size += value.length;
  }
  reader.cancel().catch(() => {});
  return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, MAX_BODY));
}
const safeUrl = (u, base) => { try { return new URL(u, base).href; } catch { return null; } };
const ctype = (r) => (r.headers.get("content-type") || "").toLowerCase();
// Many sites answer every path with their HTML homepage (SPA fallback). That is not a robots.txt.
const looksHtml = (r) => ctype(r).includes("text/html") || /^\s*<(!doctype|html)/i.test(r.text);
const why = (r) => (r.error ? r.error : `HTTP ${r.status}`);
function parseJson(text) { try { return JSON.parse(text); } catch { return null; } }

// ---------- parsing helpers ----------
function parseRobots(text) {
  const groups = []; let cur = null; let lastWasAgent = false;
  const sitemaps = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase(), val = m[2].trim();
    if (key === "user-agent") {
      if (!cur || !lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(val.toLowerCase()); lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (key === "sitemap") sitemaps.push(val);
      else if (cur && (key === "allow" || key === "disallow")) cur.rules.push({ type: key, path: val });
    }
  }
  return { groups, sitemaps };
}
// Is the site root blocked for this bot? (simplified: specific group wins over "*")
function rootBlocked(robots, bot) {
  const b = bot.toLowerCase();
  const group = robots.groups.find((g) => g.agents.some((a) => a.length >= 3 && a !== "*" && b.includes(a)))
    || robots.groups.find((g) => g.agents.includes("*"));
  if (!group) return false;
  const disallowAll = group.rules.some((r) => r.type === "disallow" && r.path === "/");
  const allowRoot = group.rules.some((r) => r.type === "allow" && (r.path === "/" || r.path === "/$"));
  return disallowAll && !allowRoot;
}
function parseLinkHeader(h) {
  if (!h) return [];
  return h.split(/,(?=\s*<)/).map((part) => {
    const url = (part.match(/<([^>]*)>/) || [])[1];
    const rel = ((part.match(/rel="?([^";]+)"?/i) || [])[1] || "").toLowerCase();
    const type = ((part.match(/type="?([^";]+)"?/i) || [])[1] || "").toLowerCase();
    return { url, rel, type };
  }).filter((l) => l.url);
}
// Linear-time tag scan (no backtracking regex over the whole page) and an iterative,
// depth-limited walk, so hostile pages can't hang or stack-overflow the scanner.
function tagsNamed(html, name) {
  const out = []; const lower = html.toLowerCase(); let i = 0;
  while (out.length < 200 && (i = lower.indexOf(`<${name}`, i)) !== -1) {
    const end = lower.indexOf(">", i);
    if (end === -1) break;
    out.push({ tag: html.slice(i, end + 1), end: end + 1 }); i = end + 1;
  }
  return out;
}
function extractJsonLd(html) {
  const nodes = []; const lower = html.toLowerCase();
  for (const { tag, end } of tagsNamed(html, "script")) {
    if (!/application\/ld\+json/i.test(tag)) continue;
    const close = lower.indexOf("</script", end);
    const stack = [[parseJson(html.slice(end, close === -1 ? undefined : close).trim()), 0]];
    while (stack.length && nodes.length < 500) {
      const [n, depth] = stack.pop();
      if (depth > 20) continue;
      if (Array.isArray(n)) n.forEach((x) => stack.push([x, depth + 1]));
      else if (n && typeof n === "object") { nodes.push(n); if (n["@graph"]) stack.push([n["@graph"], depth + 1]); }
    }
  }
  return nodes;
}
const types = (n) => [].concat(n["@type"] || []).map(String);
const BUSINESS_TYPES = /(LocalBusiness|Restaurant|CafeOrCoffeeShop|FoodEstablishment|Store|Bakery|BarOrPub|Hotel|LodgingBusiness|HealthAndBeautyBusiness|MedicalBusiness|ProfessionalService|AutomotiveBusiness|Organization)/;
// Find an MCP endpoint URL in a discovery document; accept the shapes seen in the wild.
function mcpEndpointFrom(doc, base) {
  if (!doc || typeof doc !== "object") return null;
  const cands = [doc.endpoint, doc.url, doc.mcp_endpoint, doc.mcpEndpoint, doc.transport?.url,
    ...[].concat(doc.servers || [], doc.remotes || [], doc.endpoints || []).map((s) => (typeof s === "string" ? s : s?.url || s?.endpoint))];
  for (const c of cands) {
    const u = typeof c === "string" ? safeUrl(c, base) : null;
    if (u && /^https?:/.test(u)) return u;
  }
  return null;
}
async function listMcpTools(endpoint) {
  const timedFetch = (u, init = {}) => fetch(u, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const client = new Client({ name: "doorway-scanner", version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(new URL(endpoint), {
    fetch: timedFetch, requestInit: { headers: { "User-Agent": UA } },
  });
  const guard = (p) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), TIMEOUT_MS + 500).unref())]);
  try {
    await guard(client.connect(transport, { timeout: TIMEOUT_MS }));
    const { tools } = await guard(client.listTools(undefined, { timeout: TIMEOUT_MS }));
    return { connected: true, tools: tools || [], server: client.getServerVersion() };
  } catch (e) {
    return { connected: client.getServerVersion() != null, tools: [], error: e.message };
  } finally {
    client.close().catch(() => {});
  }
}

// ---------- scan ----------
export async function scan(input) {
  let base;
  try { base = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`); }
  catch { return { url: input, error: "Not a valid URL", score: 0, categories: [], fixes: [] }; }
  const at = (p) => new URL(p, base).href;

  const [page, robotsR, sitemapR, llmsR, mcpR, cardR, catalogR, mdR, acceptMdR, aiPage] = await Promise.all([
    get(base.href), get(at("/robots.txt")), get(at("/sitemap.xml")), get(at("/llms.txt")),
    get(at("/.well-known/mcp.json")), get(at("/.well-known/agent-card.json")), get(at("/.well-known/api-catalog")),
    get(at("/index.md")), get(base.href, { Accept: "text/markdown" }), get(base.href, { "User-Agent": AI_UA }),
  ]);
  const html = page.ok ? page.text : "";

  const robotsOk = robotsR.ok && !looksHtml(robotsR) && /user-agent|sitemap|disallow|allow/i.test(robotsR.text);
  const robots = robotsOk ? parseRobots(robotsR.text) : { groups: [], sitemaps: [] };

  let sitemapOk = sitemapR.ok && /<(urlset|sitemapindex)\b/i.test(sitemapR.text);
  let sitemapWhere = "/sitemap.xml";
  const robotsSitemap = robots.sitemaps.map((s) => safeUrl(s, base)).find(Boolean);
  if (!sitemapOk && robotsSitemap) {
    const s = await get(robotsSitemap);
    sitemapOk = s.ok && /<(urlset|sitemapindex)\b/i.test(s.text);
    sitemapWhere = robots.sitemaps[0];
  }

  const links = [...parseLinkHeader(page.headers.get("link"))];
  const agentLinks = links.filter((l) => /mcp|describedby|service-desc|api-catalog|sitemap|llms/.test(l.rel) || l.type.includes("markdown"));
  const htmlMdLink = tagsNamed(html, "link").some(({ tag }) => /type=["']?text\/markdown/i.test(tag));

  const ld = extractJsonLd(html);
  const biz = ld.find((n) => types(n).some((t) => BUSINESS_TYPES.test(t)));
  const bizRich = biz && biz.name && (biz.address || biz.openingHours || biz.openingHoursSpecification);
  const actionNode = ld.flatMap((n) => [].concat(n.potentialAction || [])).find((a) => a && types(a).some((t) => /Reserve|Order|Buy|Schedule|Book|Trade/.test(t)));

  const mdOk = (mdR.ok && !looksHtml(mdR) && /^\s*#|\n#/.test(mdR.text)) || (acceptMdR.ok && ctype(acceptMdR).includes("markdown"));
  const llmsOk = llmsR.ok && !looksHtml(llmsR) && llmsR.text.trim().length > 0;

  const blockedBots = robotsOk ? AI_BOTS.filter((b) => rootBlocked(robots, b)) : [];
  const namedBots = robots.groups.flatMap((g) => g.agents).filter((a) => AI_BOTS.some((b) => b.toLowerCase() === a));

  const mcpDoc = mcpR.ok ? parseJson(mcpR.text) : null;
  let endpoint = mcpEndpointFrom(mcpDoc, mcpR.url || at("/.well-known/mcp.json"));
  const mcpLink = links.find((l) => l.rel.includes("mcp"));
  if (!endpoint && mcpLink) endpoint = safeUrl(mcpLink.url, base); // Link header straight to an endpoint
  const mcp = endpoint ? await listMcpTools(endpoint) : null;
  const toolNames = mcp ? mcp.tools.map((t) => t.name) : [];
  const actionTool = mcp?.tools.find((t) => BOOKING_WORDS.test(t.name) || BOOKING_WORDS.test(t.title || ""));
  const card = cardR.ok ? parseJson(cardR.text) : null;
  const cardOk = !!(card && card.name && (card.url || card.skills));
  const catalogOk = catalogR.ok && !!parseJson(catalogR.text);

  const humanOnly = [];
  if (/href=["']tel:/i.test(html)) humanOnly.push("phone (tel:)");
  if (/wa\.me\/|api\.whatsapp\.com|whatsapp:\/\//i.test(html) || /whatsapp/i.test(html)) humanOnly.push("WhatsApp");
  if (/href=["']mailto:/i.test(html)) humanOnly.push("email (mailto:)");

  // check(category, label, points, pass, detail, fix)
  const C = (label, points, pass, detail, fix) => ({ label, points, pass: !!pass, earned: pass ? points : 0, detail, fix });
  const categories = [
    { name: "Discoverability", checks: [
      C("Page reachable", 4, page.ok, page.ok ? `HTTP ${page.status}` : why(page), "Make the homepage return HTTP 200."),
      C("robots.txt present", 4, robotsOk, robotsOk ? "found" : why(robotsR), "Publish a robots.txt (Doorway generates one)."),
      C("Sitemap", 4, sitemapOk, sitemapOk ? sitemapWhere : "no valid sitemap.xml", "Publish sitemap.xml and reference it from robots.txt."),
      C("Link headers / <link> to agent resources", 3, agentLinks.length || htmlMdLink,
        agentLinks.length ? agentLinks.map((l) => l.rel || l.type).join(", ") : htmlMdLink ? "<link> to Markdown" : "none",
        "Advertise agent resources with Link headers (MCP discovery, Markdown alternate, sitemap)."),
    ]},
    { name: "Content", checks: [
      C("schema.org JSON-LD", 6, ld.length, ld.length ? `${ld.length} node(s): ${[...new Set(ld.flatMap(types))].slice(0, 4).join(", ")}` : "none",
        "Add schema.org JSON-LD so machines read facts, not prose."),
      C("Business entity with name + address/hours", 5, bizRich, biz ? types(biz).join("/") : "no business type",
        "Describe the business as LocalBusiness/Restaurant with address and opening hours."),
      C("Markdown for agents", 6, mdOk, mdOk ? (mdR.ok ? "/index.md" : "Accept: text/markdown") : "no /index.md or markdown variant",
        "Serve a Markdown version (/index.md or Accept: text/markdown)."),
      C("llms.txt", 3, llmsOk, llmsOk ? "found" : why(llmsR), "Optional: add llms.txt (low weight; few agents read it)."),
    ]},
    { name: "Bot access", checks: [
      C("AI crawlers not blocked", 5, page.ok && blockedBots.length === 0,
        !page.ok ? "page unreachable" : blockedBots.length ? `blocked: ${blockedBots.join(", ")}` : robotsOk ? "none blocked" : "no robots.txt (allowed by default)",
        "Stop blocking AI agents in robots.txt."),
      C("Explicit rules for AI agents", 5, namedBots.length, namedBots.length ? [...new Set(namedBots)].join(", ") : "no AI user-agents named",
        "Name AI agents (GPTBot, ClaudeBot, PerplexityBot...) in robots.txt with an explicit policy."),
      C("AI user-agent gets the page", 5, aiPage.ok, aiPage.ok ? `HTTP ${aiPage.status}` : why(aiPage),
        "Don't 403/challenge AI agent user-agents at the CDN/WAF."),
    ]},
    { name: "Actions", checks: [
      C("MCP discovery (/.well-known/mcp.json)", 10, endpoint, endpoint ? endpoint : mcpR.ok ? "mcp.json has no endpoint" : why(mcpR),
        "Publish /.well-known/mcp.json pointing at an MCP endpoint (Doorway hosts one)."),
      C("MCP endpoint connects", 10, mcp?.connected, mcp ? (mcp.connected ? `${mcp.server?.name || "server"} ${mcp.server?.version || ""}`.trim() : mcp.error) : "no endpoint",
        "Run a reachable MCP server (Streamable HTTP)."),
      C("MCP lists tools", 8, toolNames.length, toolNames.length ? `${toolNames.length} tools: ${toolNames.join(", ")}` : mcp?.error || "no tools",
        "Expose the business's actions as MCP tools."),
      C("Booking/order tool exists", 12, actionTool, actionTool ? actionTool.name : "no transactional tool",
        "Give agents a tool that completes the job (book_table, place_order...), not just reads info."),
      C("Agent card or API catalog", 5, cardOk || catalogOk, cardOk ? "agent-card.json" : catalogOk ? "api-catalog" : "none",
        "Publish /.well-known/agent-card.json describing what agents can do."),
      C("JSON-LD action (ReserveAction/OrderAction)", 5, actionNode, actionNode ? types(actionNode).join("/") : "none",
        "Add a schema.org potentialAction (ReserveAction/OrderAction) with a machine target."),
    ]},
  ];
  for (const c of categories) {
    c.max = c.checks.reduce((n, k) => n + k.points, 0);
    c.score = c.checks.reduce((n, k) => n + k.earned, 0);
  }
  const score = categories.reduce((n, c) => n + c.score, 0);
  const fixes = categories.flatMap((c) => c.checks.filter((k) => !k.pass).map((k) => ({ category: c.name, points: k.points, fix: k.fix })))
    .sort((a, b) => b.points - a.points).slice(0, 3);
  const grade = score >= 85 ? "Agent-ready: agents can use this business"
    : score >= 60 ? "Partly usable by agents"
    : score >= 30 ? "Readable by AI, not usable by agents"
    : "Invisible to agents";
  return { url: base.href, scannedAt: new Date().toISOString(), score, grade, categories,
    mcp: endpoint ? { endpoint, connected: !!mcp?.connected, tools: toolNames, error: mcp?.error || null } : null,
    humanOnlyChannels: humanOnly, fixes };
}

// ---------- report ----------
function report(r) {
  if (r.error) return `Doorway scan: ${r.url}\n  ${r.error}`;
  const out = [];
  out.push(`Doorway Agent Readiness: ${r.url}`);
  out.push(`Score: ${r.score}/100  (${r.grade})`, "");
  for (const c of r.categories) {
    out.push(`${c.name.padEnd(16)} ${c.score}/${c.max}`);
    for (const k of c.checks) {
      out.push(`  [${k.pass ? "PASS" : "FAIL"}] ${k.label.padEnd(44)} ${String(k.earned).padStart(2)}/${String(k.points).padEnd(2)}  ${k.detail}`);
    }
    out.push("");
  }
  if (r.mcp?.tools.length) out.push(`MCP tools found (${r.mcp.tools.length}): ${r.mcp.tools.join(", ")}`);
  if (r.humanOnlyChannels.length && !r.mcp?.tools.length)
    out.push(`Note: booking only via ${r.humanOnlyChannels.join(", ")}. A human can use these; an AI agent cannot.`);
  if (r.fixes.length) {
    out.push("", "Top fixes:");
    r.fixes.forEach((f, i) => out.push(`  ${i + 1}. [+${f.points} ${f.category}] ${f.fix}`));
  }
  return out.join("\n");
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("scan.mjs")) {
  const args = process.argv.slice(2);
  const url = args.find((a) => !a.startsWith("--"));
  if (!url) { console.error("usage: node scanner/scan.mjs <url> [--json]"); process.exit(2); }
  try {
    const r = await scan(url);
    console.log(args.includes("--json") ? JSON.stringify(r, null, 2) : report(r));
    if (r.error) process.exitCode = 2;
  } catch (e) {
    console.error(`scan failed unexpectedly: ${e.message}`);
    process.exitCode = 1;
  }
}
