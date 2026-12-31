// Where a whole session's tokens, cost and energy go. Replays every recorded session of
// Claude Code, Codex and OpenCode on this machine, request by request, and splits each
// request's billed input over the content that was in context: who put it there, whether
// it was new or re-read, whether it had been sent before. Local and read-only; prints
// totals, never content.
//   node bench/session/replay.mjs [claude,codex,opencode] [newest N files]
//
// Billed tokens are the provider's own figures. How they split over content is by
// character count, so a source's share is an estimate; the totals are not.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import readline from "node:readline";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
const require = createRequire(import.meta.url);
const { dollars } = require("../../bin/usage.js");
const eco = require("../../hooks/eco.js");
const { encode } = require("../../eso");

// Characters per token, per agent: turns recorded text into the tokens it was billed as.
// Measured by this script on requests that only added new content (printed with each
// report); Claude's tokenizer counts code and JSON far finer than OpenAI's.
const CHARS_PER_TOKEN = { claude: 2.2, codex: 3.2, opencode: 3.75 };
const OLD = 20; // requests after which tool output counts as old
const IMAGE = 1500; // tokens an image is counted as
const SYSP = "System prompt", DEFS = "Tool definitions", THINK = "Model's earlier thinking";
// What the billed prompt holds beyond the recorded content: images, and where the tokenizer
// differs from the measured average. In a session that doesn't record its
// request shape, the first gap is the system prompt and tool definitions.
const UNSEEN = "Not in the transcript (images, tokenizer)", SYS = "System prompt and tools, where the session does not record them";
const ADDED = "Tool lists, skills and instructions the app adds", NOTES = "Reminders and notices from the app", OUT = "Model output", DUP = " ⟲ whole result sent before", REP = " ⟲ lines sent before";
const RUN = " ⟲ blocks sent before"; // 8 or more consecutive lines, all sent before: what a fold could replace
const SPACING = " ⟲ JSON spacing", ESON = " ⟲ JSON keys ESON writes once";
// For a tool result that is JSON: the characters a minifier removes, and what ESON removes
// on top by writing an array's keys once. Both lossless.
function jsonSaving(text) {
  const t = text.trim();
  if (t.length < 300 || (t[0] !== "{" && t[0] !== "[")) return null;
  let v;
  try { v = JSON.parse(t); } catch { return null; }
  const min = JSON.stringify(v).length;
  let eson = min;
  try { eson = Math.min(min, encode(Array.isArray(v) ? { rows: v } : v).length); } catch {}
  return [Math.max(0, text.length - min), min - eson];
}
const home = os.homedir();
const want = (process.argv[2] || "claude,codex,opencode").split(",");
const newest = Number(process.argv[3] || 0);
const cfg = eco.loadConfig();

const fnv = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193); return h >>> 0; };
const sayText = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.map((b) => (typeof b === "string" ? b : b.text ?? b.content ?? "")).join("\n") : c == null ? "" : JSON.stringify(c));
const toolSource = (name = "") =>
  /^(bash|shell|exec|exec_command|shell_command|local_shell)$/i.test(name) ? "Command output"
  : /^(read|notebookread|view_image)$/i.test(name) ? "File reads"
  : /^(grep|glob|ls|list|toolsearch)$/i.test(name) ? "Search results"
  : /^(edit|write|multiedit|notebookedit|patch|apply_patch)$/i.test(name) ? "Edit confirmations"
  : /^(agent|task|spawn_agent|wait)$/i.test(name) ? "Subagent reports"
  : /^web/i.test(name) ? "Web pages"
  : name.startsWith("mcp__") || name === "js" ? "MCP and app tool results"
  : "Other tool results";

// One agent's running totals.
function totals(agent) {
  return { tool: [0, 0, 0], cpt: CHARS_PER_TOKEN[agent], acc: new Map(), lever: new Map(), size: new Map(), calib: [0, 0], sessions: 0, requests: 0, prompt: 0, parsed: 0, reads: 0, rereads: 0, cmds: 0, recmds: 0, };
}
const cell = (map, key, model) => {
  const k = key + "\t" + model;
  return map.get(k) || map.set(k, { input: 0, cache_write: 0, cache_write_1h: 0, cache_read: 0, output: 0 }).get(k);
};

// One context: a session, or a subagent's own conversation.
function context(t, seenRequests) {
  const chars = new Map(), fresh = new Map(), added = [];
  const results = new Set(), lines = new Set(), read = new Map(), ran = new Set();
  let total = 0, freshTotal = 0, toolFresh = 0, oldTool = 0, k = 0, before = 0, shaped = false, shape = [0, 0];
  const add = (source, n) => {
    if (!(n > 0)) return;
    t.size.set(source, (t.size.get(source) || 0) + n / t.cpt);
    chars.set(source, (chars.get(source) || 0) + n); fresh.set(source, (fresh.get(source) || 0) + n);
    total += n; freshTotal += n;
  };
  const spread = (tokens, part, model, field, share = 1) => {
    // part: "fresh" or "cached"
    const size = part === "fresh" ? freshTotal : total - freshTotal;
    if (!(tokens > 0) || !(size > 0)) return false;
    for (const [source, c] of part === "fresh" ? fresh : chars) {
      const n = part === "fresh" ? c : c - (fresh.get(source) || 0);
      if (n > 0) cell(t.acc, source, model)[field] += (tokens * share * n) / size;
    }
    return true;
  };
  return {
    add,
    toolResult(source, text, images = 0) {
      add(source, images * IMAGE * t.cpt);
      toolFresh += text.length + images * IMAGE * t.cpt;
      t.tool[0] += text.length;
      if (text.length < 200) return add(source, text.length);
      const json = jsonSaving(text);
      if (json) {
        t.tool[1] += text.length; t.tool[2]++;
        add(source + SPACING, json[0]); add(source + ESON, json[1]);
        return add(source, text.length - json[0] - json[1]);
      }
      const h = crypto.createHash("md5").update(text).digest("base64");
      if (results.has(h)) return add(source + DUP, text.length);
      results.add(h);
      let rep = 0, run = 0, runLines = 0, runChars = 0;
      const close = () => { if (runLines >= 8) run += runChars; runLines = runChars = 0; };
      for (const line of text.split("\n")) {
        const lh = fnv(line), known = lines.has(lh);
        if (known) { runLines++; runChars += line.length + 1; } else close();
        if (line.length < 30) continue;
        if (known) rep += line.length + 1; else lines.add(lh);
      }
      close();
      run = Math.min(run, text.length); rep = Math.min(Math.max(rep, run), text.length);
      add(source + RUN, run); add(source + REP, rep - run); add(source, text.length - rep);
    },
    fileRead(file) { t.reads++; if (read.get(file) === true) t.rereads++; read.set(file, true); },
    fileEdit(file) { if (read.has(file)) read.set(file, false); },
    command(c) { t.cmds++; if (ran.has(c)) t.recmds++; else ran.add(c); },
    thinking(tokens) { add(THINK, tokens * t.cpt); },
    // The request's own shape, where the session records it: the exact system prompt and tool definitions.
    shape(system, tools) {
      shaped = true;
      for (const [label, now, was] of [[SYSP, system, shape[0]], [DEFS, tools, shape[1]]]) {
        if (now > was) add(label, now - was);
        else if (now < was) { chars.set(label, (chars.get(label) || 0) - (was - now)); total -= was - now; }
      }
      shape = [system, tools];
    },
    reset() { chars.clear(); fresh.clear(); added.length = 0; total = freshTotal = toolFresh = oldTool = k = before = 0; const [a, b] = shape; shape = [0, 0]; if (shaped) this.shape(a, b); },
    request(u, model, id) {
      if (!model || model.startsWith("<")) return;
      const prompt = u.fresh + u.write + u.read;
      if (k > 0 && before > 0 && u.read > 0.8 * before) { t.calib[0] += freshTotal; t.calib[1] += u.fresh + u.write; } // new content only: measures characters per token
      add(k === 0 && !shaped ? SYS : UNSEEN, prompt * t.cpt - total); // keep the content in step with what was billed
      const counted = !id || !seenRequests.has(id);
      if (id) seenRequests.add(id);
      if (counted) {
        t.requests++; t.prompt += prompt; t.parsed += Math.min(prompt, (total - (chars.get(SYS) || 0) - (chars.get(UNSEEN) || 0)) / t.cpt);
        // Content that was in the last prompt and is not read from the cache now was billed
        // as new again: the cache entry expired while the session sat idle.
        const written = u.fresh + u.write, cached = total - freshTotal, lost = Math.max(0, before - u.read);
        const rewrite = cached > 0 && lost > Math.max(2000, 0.2 * before) ? Math.min(written, lost) : 0;
        for (const [field, share] of [["input", u.fresh / (written || 1)], ["cache_write", (u.write - (u.hour || 0)) / (written || 1)], ["cache_write_1h", (u.hour || 0) / (written || 1)]]) {
          if (!spread(written - rewrite, "fresh", model, field, share)) spread(written - rewrite, "cached", model, field, share);
          spread(rewrite, "cached", model, field, share);
          cell(t.lever, "rewrite", model)[field] += rewrite * share;
        }
        if (!spread(u.read, "cached", model, "cache_read")) spread(u.read, "fresh", model, "cache_read");
        if (cached > 0) cell(t.lever, "old", model).cache_read += (u.read * oldTool) / cached;
        cell(t.acc, OUT, model).output += u.out;
      }
      before = prompt;
      added.push(toolFresh); toolFresh = 0;
      if (k >= OLD) oldTool += added[k - OLD];
      fresh.clear(); freshTotal = 0; k++;
    },
  };
}

// ---- Claude Code: one .jsonl per session or subagent ---------------------------------
const INJECTED = new Set(["deferred_tools_delta", "mcp_instructions_delta", "skill_listing", "instructions", "agent_listing_delta", "hook_additional_context", "edited_text_file", "nested_memory", "session_context", "environment"]);
// The text an attachment puts in the prompt; its record also repeats names and ids.
const injected = (o, key) => (typeof o === "string" ? (/^(content|addedLines|addedBlocks|text|snippet|stdout)$/.test(key) ? o.length : 0)
  : Array.isArray(o) ? o.reduce((n, x) => n + injected(x, key), 0)
  : o && typeof o === "object" ? Object.entries(o).reduce((n, [k, v]) => n + injected(v, k), 0) : 0);
async function claude(t) {
  const root = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(home, ".claude"), "projects");
  const seen = new Set();
  for (const file of filesUnder(root)) {
    const c = context(t, seen), names = new Map(), shapes = new Map();
    let last = null;
    t.sessions++;
    for await (const line of readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity })) {
      if (!/"type":"(user|assistant|system|attachment|api-request-shape|api-request)"/.test(line)) continue;
      let o; try { o = JSON.parse(line); } catch { continue; }
      if (o.type === "api-request-shape") { shapes.set(o.shapeHash, [sayText(o.shape?.system).length, JSON.stringify(o.shape?.tools || []).length]); continue; }
      if (o.type === "api-request") { if (shapes.has(o.shapeHash)) c.shape(...shapes.get(o.shapeHash)); continue; }
      if (o.type === "attachment") { if (INJECTED.has(o.attachment?.type)) c.add(ADDED, injected(o.attachment)); continue; }
      if (o.type === "system") { if (o.subtype === "compact_boundary") c.reset(); continue; }
      const m = o.message || {};
      if (o.type === "assistant") {
        if (m.id !== last) {
          last = m.id;
          const u = m.usage || {};
          c.request({ fresh: u.input_tokens || 0, write: u.cache_creation_input_tokens || 0, hour: u.cache_creation?.ephemeral_1h_input_tokens || 0, read: u.cache_read_input_tokens || 0, out: u.output_tokens || 0 }, m.model, m.id + ":" + o.requestId);
          c.thinking(u.output_tokens_details?.thinking_tokens || 0); // kept in the prompt, not in the transcript
        }
        for (const b of Array.isArray(m.content) ? m.content : []) {
          if (b.type === "text") c.add("Model's earlier replies", b.text.length);
          else if (b.type === "thinking") continue; // sized from the usage figures above
          else if (b.type === "tool_use") {
            names.set(b.id, b.name);
            c.add("Tool calls the model wrote (commands, file edits)", JSON.stringify(b.input || {}).length);
            if (b.name === "Read") c.fileRead(b.input?.file_path);
            else if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(b.name)) c.fileEdit(b.input?.file_path);
            else if (b.name === "Bash") c.command(b.input?.command);
          }
        }
        continue;
      }
      if (o.isCompactSummary) { c.reset(); c.add("Summary after compaction", sayText(m.content).length); continue; }
      if (typeof m.content === "string") { c.add(o.isMeta || m.content.startsWith("<") ? NOTES : "Your messages", m.content.length); continue; }
      for (const b of Array.isArray(m.content) ? m.content : []) {
        if (b.type === "text") c.add(o.isMeta || b.text.startsWith("<") ? NOTES : "Your messages", b.text.length);
        else if (b.type === "image") c.add("Your messages", IMAGE * t.cpt);
        else if (b.type === "tool_result") {
          const parts = Array.isArray(b.content) ? b.content : [];
          c.toolResult(toolSource(names.get(b.tool_use_id)), typeof b.content === "string" ? b.content : parts.map((x) => x.text || "").join("\n"), parts.filter((x) => x.type === "image").length);
        }
      }
    }
  }
}

// ---- Codex: the model's own items come before the usage event of the request that made them
async function codex(t) {
  const root = path.join(process.env.CODEX_HOME || path.join(home, ".codex"), "sessions");
  for (const file of filesUnder(root)) {
    const c = context(t, new Set()), names = new Map();
    let model = null, own = [], lastTotal = -1;
    t.sessions++;
    for await (const line of readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity })) {
      let o; try { o = JSON.parse(line); } catch { continue; }
      const p = o.payload || {};
      if (o.type === "turn_context") model = p.model || model;
      else if (o.type === "compacted") c.reset();
      else if (o.type === "event_msg" && p.type === "token_count" && p.info?.last_token_usage && p.info.total_token_usage?.total_tokens !== lastTotal) {
        lastTotal = p.info.total_token_usage?.total_tokens;
        const u = p.info.last_token_usage, read = u.cached_input_tokens || 0, write = u.cache_write_input_tokens || 0;
        c.request({ fresh: Math.max(0, (u.input_tokens || 0) - read - write), write, read, out: u.output_tokens || 0 }, model);
        for (const [source, n] of own) c.add(source, n);
        own = [];
      } else if (o.type === "response_item") {
        if (p.type === "message") {
          const n = sayText(p.content).length;
          if (p.role === "assistant") own.push(["Model's earlier replies", n]);
          else c.add(p.role === "user" ? "Your messages" : SYS, n);
        } else if (p.type === "function_call" || p.type === "custom_tool_call") {
          names.set(p.call_id, p.name);
          const args = p.arguments ?? p.input ?? "";
          own.push(["Tool calls the model wrote (commands, file edits)", String(args).length]);
          if (/exec|shell/.test(p.name || "")) c.command(String(args));
        } else if (p.type === "function_call_output" || p.type === "custom_tool_call_output") {
          c.toolResult(toolSource(names.get(p.call_id)), sayText(p.output?.content ?? p.output));
        }
      }
    }
  }
}

// ---- OpenCode: one database; a step's usage arrives with its step-finish part --------
async function opencode(t) {
  const db = path.join(process.env.XDG_DATA_HOME || path.join(home, ".local/share"), "opencode/opencode.db");
  if (!fs.existsSync(db)) return;
  const sql = "select p.session_id s, json_extract(m.data,'$.role') role, json_extract(m.data,'$.modelID') model, p.data d from part p join message m on m.id = p.message_id order by p.session_id, m.time_created, p.time_created, p.id";
  let c, session, own = [];
  for (const r of JSON.parse(execFileSync("sqlite3", ["-readonly", "-json", db, sql], { maxBuffer: 1 << 30 }) || "[]")) {
    if (r.s !== session) { session = r.s; c = context(t, new Set()); own = []; t.sessions++; }
    const d = JSON.parse(r.d);
    if (d.type === "compaction") c.reset();
    else if (r.role === "user") { if (d.type === "text") c.add("Your messages", (d.text || "").length); }
    else if (d.type === "text") own.push(() => c.add("Model's earlier replies", (d.text || "").length));
    else if (d.type === "tool") {
      own.push(() => {
        c.add("Tool calls the model wrote (commands, file edits)", JSON.stringify(d.state?.input || {}).length);
        c.toolResult(toolSource(d.tool), sayText(d.state?.output));
        if (d.tool === "bash") c.command(d.state?.input?.command);
        if (d.tool === "read") c.fileRead(d.state?.input?.filePath);
        if (/^(edit|write|patch)$/.test(d.tool)) c.fileEdit(d.state?.input?.filePath);
      });
    } else if (d.type === "step-finish" && d.tokens) {
      c.request({ fresh: d.tokens.input || 0, write: d.tokens.cache?.write || 0, read: d.tokens.cache?.read || 0, out: (d.tokens.output || 0) + (d.tokens.reasoning || 0) }, r.model);
      for (const f of own) f();
      own = [];
    }
  }
}

function filesUnder(root) {
  if (!fs.existsSync(root)) return [];
  const all = fs.readdirSync(root, { recursive: true }).filter((f) => f.endsWith(".jsonl")).map((f) => path.join(root, f));
  if (!newest) return all;
  return all.map((f) => [fs.statSync(f).mtimeMs, f]).sort((a, b) => b[0] - a[0]).slice(0, newest).map((x) => x[1]);
}

// ---- report --------------------------------------------------------------------------
const pct = (a, b) => (b ? ((a / b) * 100).toFixed(1) + "%" : "n/a");
const big = (n) => (n >= 1e9 ? (n / 1e9).toFixed(2) + "B" : n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : Math.round(n / 1e3) + "k");
function report(name, t) {
  if (!t.requests) return console.log(`\n## ${name}\n\nNo recorded requests.`);
  const by = new Map(); // label -> { usd, kwh, written, read }
  const sum = (map, pick = () => true) => {
    const r = { usd: 0, kwh: 0, written: 0, read: 0, out: 0 };
    for (const [key, v] of map) {
      const [label, model] = key.split("\t");
      if (!pick(label)) continue;
      r.usd += dollars(model, v); r.kwh += eco.estimate(model, { ...v, cache_write: v.cache_write + v.cache_write_1h }, cfg).energyKwh;
      r.written += v.input + v.cache_write + v.cache_write_1h; r.read += v.cache_read; r.out += v.output;
    }
    return r;
  };
  const all = sum(t.acc), input = sum(t.acc, (l) => l !== OUT), output = sum(t.acc, (l) => l === OUT);
  const base = (l) => l.replace(DUP, "").replace(REP, "").replace(RUN, "").replace(SPACING, "").replace(ESON, "");
  for (const label of new Set([...t.acc.keys()].map((k) => base(k.split("\t")[0])))) if (label !== OUT) by.set(label, sum(t.acc, (l) => base(l) === label));
  console.log(`\n## ${name}\n\n${t.sessions.toLocaleString("en-US")} sessions, ${t.requests.toLocaleString("en-US")} requests, ${big(t.prompt)} prompt tokens billed. List price $${all.usd.toFixed(0)}: ${pct(input.usd, all.usd)} for what the model read, ${pct(output.usd, all.usd)} for what it wrote. Recorded content accounts for ${pct(t.parsed, t.prompt)} of the prompt tokens.\n`);
  const size = (label) => [...t.size].reduce((n, [l, v]) => n + (base(l) === label ? v : 0), 0);
  console.log("| What the model read | Cost of reading | Energy of reading | Size | Billed as new | Read from cache |\n|---|---:|---:|---:|---:|---:|");
  for (const [label, r] of [...by].sort((a, b) => b[1].usd - a[1].usd)) console.log(`| ${label} | ${pct(r.usd, input.usd)} | ${pct(r.kwh, input.kwh)} | ${big(size(label))} | ${big(r.written)} | ${big(r.read)} |`);
  const TOOLS = new Set(["Command output", "File reads", "Search results", "Edit confirmations", "Subagent reports", "Web pages", "MCP and app tool results", "Other tool results"]);
  const tool = (l) => TOOLS.has(base(l));
  const lever = (label, r) => console.log(`| ${label} | ${pct(r.usd, input.usd)} | ${pct(r.kwh, input.kwh)} |`);
  console.log("\n| What a compressor could act on | Share of reading cost | Share of reading energy |\n|---|---:|---:|");
  lever("Everything tools returned", sum(t.acc, tool));
  lever("Command output, all a hook on Bash sees", sum(t.acc, (l) => base(l) === "Command output"));
  lever(`Tool results older than ${OLD} requests, re-read`, sum(t.lever, (l) => l === "old"));
  lever("Lines already sent in an earlier tool result", sum(t.acc, (l) => l.endsWith(REP) || l.endsWith(RUN)));
  lever("of which in blocks of 8 lines or more", sum(t.acc, (l) => l.endsWith(RUN)));
  lever("Whole tool results sent before", sum(t.acc, (l) => l.endsWith(DUP)));
  lever("JSON tool results: spacing a minifier removes", sum(t.acc, (l) => l.endsWith(SPACING)));
  lever("JSON tool results: keys ESON writes once", sum(t.acc, (l) => l.endsWith(ESON)));
  lever("Context billed again in full (cache expired, or none)", sum(t.lever, (l) => l === "rewrite"));
  lever("Everything the app adds before you type", sum(t.acc, (l) => l === SYSP || l === DEFS || l === SYS || l === ADDED || l === NOTES));
  console.log(`\nGoing back: ${t.reads ? `${pct(t.rereads, t.reads)} of ${t.reads.toLocaleString("en-US")} file reads were of a file already read and not changed since; ` : ""}${pct(t.recmds, t.cmds)} of ${t.cmds.toLocaleString("en-US")} commands had been run before in the same session.`);
  const from = [...by.keys()].map((label) => [label, sum(t.acc, (l) => base(l) === label && (l.endsWith(SPACING) || l.endsWith(ESON))).usd]).filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1]);
  console.log(`JSON: ${t.tool[2].toLocaleString("en-US")} tool results, ${pct(t.tool[1], t.tool[0])} of all tool-result text${from.length ? `; the saving would come from ${from.slice(0, 3).map(([label, usd]) => `${label} (${pct(usd, from.reduce((a, x) => a + x[1], 0))})`).join(", ")}` : ""}.`);
  if (t.calib[1]) console.log(`Measured on requests that only added new content: ${(t.calib[0] / t.calib[1]).toFixed(2)} characters per token (sizes above assume ${t.cpt}).`);
}

const agents = { claude: ["Claude Code", claude], codex: ["Codex", codex], opencode: ["OpenCode", opencode] };
for (const id of want) {
  const t = totals(id);
  await agents[id][1](t);
  report(agents[id][0], t);
}
