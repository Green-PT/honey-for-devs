#!/usr/bin/env node
// honey doctor — what a Claude Code setup puts in every request before you type (system
// prompt, tool definitions, tool lists, server instructions, skills, instruction files,
// hook output), what carrying it cost, and how often each tool server was called. Also
// what idle sessions cost when the prompt cache expired. Reads the sessions Claude Code
// records on this machine; local, read-only. Money is list price and an estimate: sizes
// are characters / 2.2, billed as the cache billed them.
//
//   honey doctor [--days 30] [--json]
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const readline = require("readline");
const { dollars, priced } = require("./usage.js");

const CPT = 2.2; // characters per token for Claude on this kind of text, measured by bench/session/replay.mjs
const text = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((b) => (typeof b === "string" ? b : b.text || "")).join("\n") : "");
// A plugin's server is `plugin:x:y` in its instructions and `plugin_x_y` in its tool names.
const server = (tool) => (tool.startsWith("mcp__") ? tool.split("__")[1].replace(/:/g, "_") : null);

async function scan(dir, sinceMs) {
  const root = path.join(dir, "projects");
  const files = fs.existsSync(root)
    ? fs.readdirSync(root, { recursive: true }).filter((f) => f.endsWith(".jsonl")).map((f) => path.join(root, f)).filter((f) => fs.statSync(f).mtimeMs >= sinceMs)
    : [];
  const items = new Map(); // key -> { kind, name, tokens, usd, sessions }
  const calls = new Map(); // server or built-in tool -> calls
  const names = new Map(); // connector id -> the name it gives itself
  const seen = new Set();
  const r = { sessions: files.length, requests: 0, usd: 0, idle: { times: 0, usd: 0 }, skills: 0 };
  const item = (key, kind, name) => items.get(key) || items.set(key, { kind, name, carried: 0, requests: 0, usd: 0, sessions: 0 }).get(key);

  for (const file of files) {
    const here = new Map(), shapes = new Map(); // key -> tokens now in this session's context
    let shape = [], last = null, before = 0;
    const put = (key, kind, name, chars, add) => {
      if (!here.has(key)) item(key, kind, name).sessions++;
      here.set(key, (add ? here.get(key) || 0 : 0) + chars / CPT);
    };
    for await (const line of readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity })) {
      if (!/"type":"(assistant|system|attachment|api-request-shape|api-request)"/.test(line)) continue;
      let o;
      try { o = JSON.parse(line); } catch { continue; }
      if (o.type === "api-request-shape") {
        const parts = [["system", "System prompt", "", text(o.shape && o.shape.system).length]];
        const by = new Map();
        for (const t of (o.shape && o.shape.tools) || []) by.set(server(t.name) || "", (by.get(server(t.name) || "") || 0) + JSON.stringify(t).length);
        for (const [s, chars] of by) parts.push(["defs:" + s, s ? "Server" : "Built-in tool definitions", s, chars]);
        shapes.set(o.shapeHash, parts);
      } else if (o.type === "api-request") {
        for (const [key] of shape) here.delete(key); // one shape at a time
        shape = shapes.get(o.shapeHash) || [];
        for (const [key, kind, name, chars] of shape) put(key, kind, name, chars);
      } else if (o.type === "system") {
        if (o.subtype === "compact_boundary") { here.clear(); before = 0; for (const [key, kind, name, chars] of shape) put(key, kind, name, chars); }
      } else if (o.type === "attachment") {
        const a = o.attachment || {};
        if (a.type === "deferred_tools_delta") for (const n of a.addedLines || []) put("list:" + (server(n) || ""), server(n) ? "Server" : "Tools loaded on demand", server(n) || "", n.length + 1, true);
        else if (a.type === "mcp_instructions_delta") (a.addedNames || []).forEach((n, i) => {
          const block = (a.addedBlocks || [])[i] || "", called = block.match(/This connector is named "([^"]+)"/);
          if (called) names.set(n.replace(/:/g, "_"), called[1]);
          put("instr:" + n.replace(/:/g, "_"), "Server", n.replace(/:/g, "_"), block.length);
        });
        else if (a.type === "skill_listing") { put("skills", "Skills list", "", (a.content || "").length); r.skills = Math.max(r.skills, (a.names || []).length); }
        else if (a.type === "instructions") for (const f of a.files || []) put("file:" + path.basename(f.path || ""), "Instruction file", path.basename(f.path || ""), (f.content || "").length);
        else if (a.type === "agent_listing_delta") put("agents", "Agent types list", "", (a.addedLines || []).join("\n").length, true);
        else if (a.type === "hook_additional_context") put("hook:" + a.hookName, "Hook output", a.hookName || "", text(a.content).length, true);
      } else {
        const m = o.message || {}, u = m.usage || {};
        for (const b of Array.isArray(m.content) ? m.content : []) if (b.type === "tool_use") calls.set(server(b.name) || b.name, (calls.get(server(b.name) || b.name) || 0) + 1);
        if (m.id === last || !m.model || m.model.startsWith("<")) continue;
        last = m.id;
        const read = u.cache_read_input_tokens || 0, write = u.cache_creation_input_tokens || 0, prompt = (u.input_tokens || 0) + read + write;
        // What was in the last prompt and is not read from the cache now is billed as new again.
        const lost = Math.max(0, before - read), again = before === 0 || lost > Math.max(2000, 0.2 * before);
        before = prompt;
        if (seen.has(m.id + ":" + o.requestId)) continue; // a resumed copy of an earlier request
        seen.add(m.id + ":" + o.requestId);
        const hour = (u.cache_creation && u.cache_creation.ephemeral_1h_input_tokens) || 0;
        const each = again ? dollars(m.model, hour ? { cache_write_1h: 1 } : { cache_write: 1 }) : dollars(m.model, { cache_read: 1 });
        for (const [key, tokens] of here) { const it = items.get(key); it.usd += tokens * each; it.carried += tokens; it.requests++; }
        r.requests++;
        r.usd += priced({ model: m.model, input: u.input_tokens || 0, output: u.output_tokens || 0, cacheRead: read, cacheWrite: write, cacheWrite1h: hour });
        if (again && lost > 0) { r.idle.times++; r.idle.usd += Math.min(lost, write) * (each - dollars(m.model, { cache_read: 1 })); }
      }
    }
  }

  // One row per server: its definitions, its place in the tool list and its instructions.
  const rows = new Map();
  for (const [key, it] of items) {
    const k = it.kind === "Server" ? "server:" + it.name : key;
    const row = rows.get(k) || rows.set(k, { what: it.kind === "Server" ? "Server: " + (names.get(it.name) || it.name) : it.kind + (it.name ? ": " + it.name : ""), server: it.kind === "Server", tokens: 0, usd: 0, sessions: 0, calls: null }).get(k);
    row.tokens += it.requests ? it.carried / it.requests : 0; row.usd += it.usd; row.sessions = Math.max(row.sessions, it.sessions);
    if (it.kind === "Server") row.calls = calls.get(it.name) || 0;
  }
  return { ...r, rows: [...rows.values()].sort((a, b) => b.usd - a.usd) };
}

function render(r, days) {
  const n = (x) => Math.round(x).toLocaleString("en-US"), usd = (x) => "$" + (x >= 100 ? n(x) : x.toFixed(2));
  if (!r.requests) return `No Claude Code sessions in the last ${days} day${days === 1 ? "" : "s"}.`;
  const carried = r.rows.reduce((a, x) => a + x.usd, 0);
  const top = r.rows.slice(0, 20), rest = r.rows.slice(20);
  const lines = top.map((x) => [x.what, n(x.tokens), x.calls === null ? "" : x.calls ? n(x.calls) : "never", usd(x.usd)]);
  if (rest.length) lines.push([`${rest.length} smaller items`, "", "", usd(rest.reduce((a, x) => a + x.usd, 0))]);
  const table = [["What every request carries", "Tokens", "Calls", "Cost"], ...lines];
  const w = table[0].map((_, i) => Math.max(...table.map((row) => row[i].length)));
  const out = [
    `Claude Code, last ${days} day${days === 1 ? "" : "s"}: ${n(r.sessions)} sessions, ${n(r.requests)} requests, ${usd(r.usd)} at list price.`,
    `${usd(carried)} of that (${((carried / r.usd) * 100).toFixed(0)}%) was carrying what the app adds before you type:`,
    "",
    ...table.map((row) => row.map((c, i) => (i ? c.padStart(w[i]) : c.padEnd(w[i]))).join("  ").trimEnd()),
    "",
    `Idle: ${n(r.idle.times)} times a session went on after its cache had expired, and its context was billed again: ${usd(r.idle.usd)} (${((r.idle.usd / r.usd) * 100).toFixed(0)}%).`,
  ];
  const unused = r.rows.filter((x) => x.server && !x.calls && x.usd >= 0.5);
  if (unused.length) out.push("", `Never called in this period, ${usd(unused.reduce((a, x) => a + x.usd, 0))} to carry: ${unused.map((x) => x.what.replace("Server: ", "")).join(", ")}.`);
  out.push("", "Tokens are the average size while it was in the prompt. Cost is an estimate at list price: a subscription pays a flat fee, but the same tokens count against its limits.");
  return out.join("\n");
}

async function main(argv) {
  const at = argv.indexOf("--days"), days = at < 0 ? 30 : Number(argv[at + 1]) || 30;
  const report = await scan(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), Date.now() - days * 864e5);
  console.log(argv.includes("--json") ? JSON.stringify(report) : render(report, days));
}

module.exports = { scan, render, main };
if (require.main === module) main(process.argv.slice(2));
