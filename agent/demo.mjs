// Doorway Phase 0 demo: "the customer's AI assistant" tries to book a table.
//
//   node agent/demo.mjs before   -> agent can only read the café's website (no Doorway)
//   node agent/demo.mjs after    -> agent also discovers the café's Doorway MCP tools
//
// Brain: Gemini (if GEMINI_API_KEY is set in your terminal) or local Gemma on the mesh
// (llama-server at LOCAL_LLM_URL, default http://127.0.0.1:8081). Force with AGENT_BRAIN=gemini|local.
// Optional: a different request as the second argument.
import { GoogleGenAI } from "@google/genai";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const MODE = process.argv[2] === "after" ? "after" : "before";
// After 19:30 in Lahore, "tonight at 8pm" has passed, so the default asks for tomorrow.
const karachiNow = new Date(Date.now() + 5 * 3600_000);
const whenWords = karachiNow.getUTCHours() * 60 + karachiNow.getUTCMinutes() < 19 * 60 + 30 ? "tonight" : "tomorrow";
const REQUEST = process.argv[3] ||
  `Book a table for 4 at Café Lahore Brew ${whenWords} at 8pm under the name Hamza.`;
const SITE_URL = process.env.SITE_URL || "http://127.0.0.1:8090/";
const DOORWAY_URL = process.env.DOORWAY_URL || "http://127.0.0.1:8787/mcp";
const BRAIN = process.env.AGENT_BRAIN || (process.env.GEMINI_API_KEY ? "gemini" : "local");
const GEMINI_MODELS = (process.env.GEMINI_MODELS || "gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-2.5-flash-lite").split(",");
const LOCAL_LLM_URL = process.env.LOCAL_LLM_URL || "http://127.0.0.1:8081";
const MAX_STEPS = 8;

const karachiToday = karachiNow.toISOString().slice(0, 10);
const SYSTEM = [
  "You are a personal AI assistant acting for your user. Always start by looking the business up",
  "with your tools, then use them to get things done; never invent results. If you cannot complete the task with your tools, say so plainly and",
  "tell the user what they would have to do instead.",
  `Today's date in Lahore is ${karachiToday}. "Tonight" or "today" means ${karachiToday};`,
  `"tomorrow" means ${new Date(karachiNow.getTime() + 86400_000).toISOString().slice(0, 10)}.`,
  `The café's website is ${SITE_URL}.`,
].join(" ");

const c = { dim: "\x1b[2m", cyan: "\x1b[36m", green: "\x1b[32m", red: "\x1b[31m", bold: "\x1b[1m", off: "\x1b[0m" };

// ---------- tools ----------
const fetchPageTool = {
  name: "fetch_page",
  description: "Fetch a web page and return its visible text.",
  parameters: { type: "object", properties: { url: { type: "string", description: "Page URL" } }, required: ["url"] },
  run: async ({ url }) => {
    const html = await (await fetch(url)).text();
    const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/g, " ")
      .replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
    return text.slice(0, 4000);
  },
};

async function doorwayTools() {
  const client = new Client({ name: "doorway-demo-agent", version: "0.1.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(DOORWAY_URL),
    { requestInit: { headers: { "User-Agent": `doorway-demo-agent (${BRAIN})` } } }));
  const { tools } = await client.listTools();
  const clean = (s) => { const { $schema, additionalProperties, ...rest } = s || {}; return { type: "object", properties: {}, ...rest }; };
  return {
    client,
    tools: tools.map((t) => ({
      name: t.name, description: t.description, parameters: clean(t.inputSchema),
      run: async (args) => {
        const r = await client.callTool({ name: t.name, arguments: args });
        return r.content?.map((p) => p.text).join("\n") ?? "";
      },
    })),
  };
}

// ---------- brains ----------
async function runGemini(tools) {
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  const config = { systemInstruction: SYSTEM, tools: [{ functionDeclarations:
    tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.parameters })) }] };
  const contents = [{ role: "user", parts: [{ text: REQUEST }] }];
  let models = GEMINI_MODELS.map((m) => m.trim());
  let model = models[0], discovered = false;
  for (let step = 0; step < MAX_STEPS; step++) {
    let res;
    while (!res) {
      for (const m of [model, ...models.filter((x) => x !== model)]) {
        try { res = await ai.models.generateContent({ model: m, contents, config }); model = m; break; }
        catch (e) { console.log(`${c.dim}  (${m} failed: ${geminiError(e)}; trying next)${c.off}`); }
      }
      if (res) break;
      // Google renames model aliases; ask which Flash models this key can use, once.
      if (discovered) throw new Error("All Gemini models failed");
      discovered = true;
      models = await flashModels(ai);
      if (!models.length) throw new Error("No Gemini Flash model is available for this key");
      model = models[0];
      console.log(`${c.dim}  (using models available to this key: ${models.slice(0, 3).join(", ")})${c.off}`);
    }
    const calls = res.functionCalls || [];
    if (!calls.length) return res.text;
    contents.push(res.candidates[0].content);
    const parts = [];
    for (const call of calls) parts.push({ functionResponse: { name: call.name, id: call.id, response: { result: await runTool(tools, call.name, call.args || {}) } } });
    contents.push({ role: "user", parts });
  }
  return "(stopped: too many steps)";
}

// Short, readable reason from a Gemini SDK error (the raw message is a JSON blob).
function geminiError(e) {
  const msg = String(e?.message || e);
  try { const j = JSON.parse(msg.slice(msg.indexOf("{"))); return `${j.error.code} ${j.error.message}`.slice(0, 140); }
  catch { return msg.slice(0, 140); }
}

// Text-capable Flash models this key can call, lite first (fast, generous free tier).
async function flashModels(ai) {
  const names = [];
  for await (const m of await ai.models.list()) {
    const name = String(m.name || "").replace(/^models\//, "");
    const actions = m.supportedActions || [];
    if (/flash/.test(name) && !/image|tts|audio|live|embed|thinking|exp/.test(name) &&
        (!actions.length || actions.includes("generateContent"))) names.push(name);
  }
  const rank = (n) => (/preview/.test(n) ? 2 : 0) + (/lite/.test(n) ? 0 : 1);
  return names.sort((a, b) => rank(a) - rank(b) || b.localeCompare(a));
}

async function runLocal(tools) {
  const messages = [{ role: "system", content: SYSTEM }, { role: "user", content: REQUEST }];
  const oaTools = tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } }));
  for (let step = 0; step < MAX_STEPS; step++) {
    const r = await fetch(`${LOCAL_LLM_URL}/v1/chat/completions`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages, tools: oaTools, max_tokens: 512, temperature: 0.2,
        chat_template_kwargs: { enable_thinking: false } }),
    });
    if (!r.ok) throw new Error(`local LLM HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const msg = (await r.json()).choices[0].message;
    if (!msg.tool_calls?.length) return msg.content;
    messages.push({ role: "assistant", content: msg.content || "", tool_calls: msg.tool_calls });
    for (const tc of msg.tool_calls) {
      let args = {};
      try { args = JSON.parse(tc.function.arguments || "{}"); } catch { /* model sent bad JSON */ }
      messages.push({ role: "tool", tool_call_id: tc.id, content: await runTool(tools, tc.function.name, args) });
    }
  }
  return "(stopped: too many steps)";
}

async function runTool(tools, name, args) {
  const tool = tools.find((t) => t.name === name);
  console.log(`${c.cyan}🔧 ${name}${c.off} ${c.dim}${JSON.stringify(args)}${c.off}`);
  if (!tool) return `Unknown tool ${name}`;
  try {
    const out = await tool.run(args);
    console.log(`${c.dim}   ↳ ${out.replace(/\s+/g, " ").slice(0, 160)}${out.length > 160 ? "…" : ""}${c.off}`);
    return out;
  } catch (e) {
    console.log(`${c.red}   ↳ error: ${e.message}${c.off}`);
    return `Error: ${e.message}`;
  }
}

// ---------- main ----------
console.log(`${c.bold}Doorway demo — ${MODE.toUpperCase()}${c.off}  ${c.dim}(brain: ${BRAIN})${c.off}`);
console.log(`${c.bold}User:${c.off} ${REQUEST}\n`);
let tools = [fetchPageTool], client;
if (MODE === "after") {
  const d = await doorwayTools();
  client = d.client;
  tools = [fetchPageTool, ...d.tools];
  console.log(`${c.green}Doorway found ${tools.length - 1} agent tools: ${tools.slice(1).map((t) => t.name).join(", ")}${c.off}\n`);
}
const t0 = Date.now();
try {
  const answer = BRAIN === "gemini" ? await runGemini(tools) : await runLocal(tools);
  console.log(`\n${c.bold}Assistant:${c.off} ${answer}`);
  console.log(`${c.dim}(${((Date.now() - t0) / 1000).toFixed(1)}s)${c.off}`);
} finally {
  await client?.close();
}
