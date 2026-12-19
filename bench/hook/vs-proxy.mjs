// Offline comparison with a compressing proxy (run against Caveman 5.1.0, see RESULTS.md):
// sends real recorded Bash outputs through the proxy and compares what it would forward
// with what hooks/shrink.js leaves. The proxy's provider is this script (port 18790): it
// answers every request with the tool result it received, so nothing reaches a provider
// and nothing is spent. Each output goes with the user's latest message, as the ask.
//   1. point the proxy's Anthropic base URL at http://127.0.0.1:18790 and start it
//   2. node bench/hook/vs-proxy.mjs <1-in-N sample> [proxy url, default http://127.0.0.1:18787]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { countTokens } from "gpt-tokenizer/encoding/o200k_base";
const { shrink } = createRequire(import.meta.url)("../../hooks/shrink.js");
const every = Number(process.argv[2] || 15), proxy = process.argv[3] || "http://127.0.0.1:18787";
const tok = (s) => countTokens(s, { disallowedSpecial: new Set() });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "honey-vs-"));
const root = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "projects");
const files = fs.readdirSync(root, { recursive: true }).filter((f) => f.endsWith(".jsonl")).map((f) => path.join(root, f));
const said = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((b) => b.text ?? "").join("\n") : "");
const standIn = http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d)).on("end", () => {
    let got = "";
    try {
      for (const m of JSON.parse(body).messages || []) for (const b of Array.isArray(m.content) ? m.content : []) if (b.type === "tool_result") got = said(b.content);
    } catch {}
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ id: "msg_stand_in", type: "message", role: "assistant", model: "stand-in", content: [{ type: "text", text: JSON.stringify({ got }) }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }));
  });
}).listen(18790, "127.0.0.1");
const human = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.filter((b) => b.type === "text").map((b) => b.text).join("\n") : "");

function* outputs() {
  const seen = new Set();
  for (const f of files) {
    const commands = new Map();
    let ask = "";
    for (const line of fs.readFileSync(f, "utf8").split("\n")) {
      let o; try { o = JSON.parse(line); } catch { continue; }
      const c = o.message?.content;
      if (o.type === "user") { const t = human(c).trim(); if (t && !t.startsWith("<")) ask = t.slice(0, 4000); }
      for (const b of Array.isArray(c) ? c : []) {
        if (b.type === "tool_use" && b.name === "Bash") commands.set(b.id, [b.input?.command || "", ask]);
        if (b.type === "tool_result" && commands.has(b.tool_use_id) && !seen.has(b.tool_use_id)) {
          seen.add(b.tool_use_id);
          const text = typeof b.content === "string" ? b.content : (b.content || []).map((x) => x.text || "").join("\n");
          if (!text || text.includes("[honey: ") || parseInt(crypto.createHash("sha1").update(b.tool_use_id).digest("hex").slice(0, 8), 16) % every) continue;
          yield { id: b.tool_use_id, command: commands.get(b.tool_use_id)[0], ask: commands.get(b.tool_use_id)[1] || "Continue.", text };
        }
      }
    }
  }
}
async function viaProxy({ command, ask, text }) {
  const body = { model: "claude-sonnet-5-5", max_tokens: 256, system: "You are a coding agent.",
    tools: [{ name: "Bash", description: "Run a shell command.", input_schema: { type: "object", properties: { command: { type: "string" } }, required: ["command"] } }],
    messages: [{ role: "user", content: ask }, { role: "assistant", content: [{ type: "tool_use", id: "toolu_01", name: "Bash", input: { command } }] }, { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_01", content: text }] }] };
  const r = await fetch(proxy + "/v1/messages", { method: "POST", headers: { "content-type": "application/json", "x-api-key": "sk-ant-api03-not-a-real-key", "anthropic-version": "2023-06-01" }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  return JSON.parse((await r.json()).content[0].text).got;
}
const sum = { n: 0, raw: 0, proxy: 0, honey: 0, proxyCut: 0, proxyLossy: 0, honeyCut: 0, honeyLossy: 0, proxyBigger: 0, failed: 0 };
const size = {}; // by raw size bucket: tokens raw / proxy / honey
const queue = outputs();
const t0 = Date.now();
await Promise.all(Array.from({ length: 8 }, async () => {
  for (let item; !(item = queue.next()).done; ) {
    const o = item.value;
    let got;
    try { got = await viaProxy(o); } catch (e) { sum.failed++; console.error("no answer in 20 s for an output of", o.text.length, "chars:", String(e.message).slice(0, 60)); got = o.text; }
    const view = shrink(o.text, o.command, dir) ?? o.text;
    const [a, b, c] = [tok(o.text), tok(got), tok(view)];
    sum.n++; sum.raw += a; sum.proxy += b; sum.honey += c;
    if (b < a) sum.proxyCut++; if (b > a) sum.proxyBigger++; if (got.includes("<<ccr:")) sum.proxyLossy++;
    if (c < a) sum.honeyCut++; if (view.includes("[honey: ")) sum.honeyLossy++;
    const k = a < 500 ? "a <500" : a < 2000 ? "b 500-2k" : a < 8000 ? "c 2k-8k" : "d 8k+";
    const s = (size[k] ??= { n: 0, raw: 0, proxy: 0, honey: 0 });
    s.n++; s.raw += a; s.proxy += b; s.honey += c;
    if (sum.n % 1000 === 0) console.error(sum.n, "done", ((Date.now() - t0) / 1000).toFixed(0) + "s");
  }
}));
fs.rmSync(dir, { recursive: true, force: true });
standIn.close();
const pct = (a, b) => (b ? ((1 - a / b) * 100).toFixed(1) + "%" : "n/a");
console.log(JSON.stringify(sum));
console.log(`outputs ${sum.n} | raw ${sum.raw} tokens | proxy saves ${pct(sum.proxy, sum.raw)} (changed ${sum.proxyCut}, of which dropped lines ${sum.proxyLossy}, made bigger ${sum.proxyBigger}) | honey saves ${pct(sum.honey, sum.raw)} (changed ${sum.honeyCut}, of which dropped ${sum.honeyLossy}) | failed ${sum.failed}`);
for (const k of Object.keys(size).sort()) console.log(k.padEnd(9), "n", String(size[k].n).padStart(5), "raw", String(size[k].raw).padStart(9), "| proxy saves", pct(size[k].proxy, size[k].raw).padStart(6), "| honey saves", pct(size[k].honey, size[k].raw).padStart(6));
