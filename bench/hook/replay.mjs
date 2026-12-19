// Replays the shipped compressor (hooks/shrink.js) over this machine's real Bash outputs
// from Claude Code, Codex and OpenCode. Local and read-only; prints totals, never content.
//   node bench/hook/replay.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { countTokens } from "gpt-tokenizer/encoding/o200k_base";

const { shrink } = createRequire(import.meta.url)("../../hooks/shrink.js");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "honey-replay-"));
const home = os.homedir();
const files = (root) => (fs.existsSync(root) ? fs.readdirSync(root, { recursive: true }) : [])
  .filter((f) => f.endsWith(".jsonl")).map((f) => path.join(root, f));
function* rows(root) {
  for (const f of files(root)) for (const line of fs.readFileSync(f, "utf8").split("\n")) {
    try { if (line) yield JSON.parse(line); } catch {}
  }
}

function* claude() {
  const commands = new Map();
  for (const o of rows(path.join(process.env.CLAUDE_CONFIG_DIR || path.join(home, ".claude"), "projects"))) {
    for (const b of Array.isArray(o.message?.content) ? o.message.content : []) {
      if (b.type === "tool_use" && b.name === "Bash") commands.set(b.id, b.input?.command);
      if (b.type === "tool_result" && commands.has(b.tool_use_id)) {
        const text = typeof b.content === "string" ? b.content : (b.content || []).map((x) => x.text || "").join("\n");
        yield [b.tool_use_id, commands.get(b.tool_use_id), text];
      }
    }
  }
}
function* codex() {
  const commands = new Map();
  for (const { payload: p } of rows(path.join(process.env.CODEX_HOME || path.join(home, ".codex"), "sessions"))) {
    if (p?.type === "function_call" && /^(exec_command|shell|shell_command)$/.test(p.name)) commands.set(p.call_id, p.arguments);
    if (p?.type === "function_call_output" && commands.has(p.call_id) && typeof p.output === "string")
      yield [p.call_id, commands.get(p.call_id), p.output.replace(/^[\s\S]*?\nOutput:\n/, "")]; // the hook sees it without Codex's header
  }
}
function* opencode() {
  const db = path.join(process.env.XDG_DATA_HOME || path.join(home, ".local/share"), "opencode/opencode.db");
  if (!fs.existsSync(db)) return;
  const sql = "select id, json_extract(data,'$.state.input.command') c, json_extract(data,'$.state.output') o from part where json_extract(data,'$.tool')='bash'";
  for (const r of JSON.parse(execFileSync("sqlite3", ["-readonly", "-json", db, sql], { maxBuffer: 1 << 30 }) || "[]")) yield [r.id, r.c, r.o || ""];
}

console.log("| Agent | Bash outputs | Tokens | Compressed | Their tokens | All Bash tokens saved |\n|---|---:|---:|---:|---:|---:|");
for (const [name, source] of Object.entries({ "Claude Code": claude, Codex: codex, OpenCode: opencode })) {
  const seen = new Set();
  const kinds = { "JSON sampled": 0, "repeats collapsed": 0, "files grouped": 0 };
  let n = 0, total = 0, hits = 0, before = 0, after = 0;
  for (const [id, command, text] of source()) {
    if (seen.has(id) || !text || text.includes("[honey: ")) continue; // resumed copies; already compressed
    seen.add(id);
    n++;
    const t = countTokens(text, { disallowedSpecial: new Set() });
    total += t;
    const view = shrink(text, command, dir);
    if (!view) continue;
    const v = countTokens(view, { disallowedSpecial: new Set() });
    hits++; before += t; after += v;
    kinds[/\n\[honey: \d+ of \d+ rows shown/.test(view) ? "JSON sampled" : view.includes(" repeated lines folded") ? "repeats collapsed" : "files grouped"] += t - v;
  }
  const pct = (a, b) => (b ? ((a / b) * 100).toFixed(1) + "%" : "n/a");
  console.log(`| ${name} | ${n} | ${total} | ${hits} (${pct(hits, n)}) | ${before} → ${after} (−${pct(before - after, before)}) | ${pct(before - after, total)} |`);
  console.error(name, "tokens saved by kind:", JSON.stringify(kinds));
}
fs.rmSync(dir, { recursive: true, force: true }); // copies of your own output
