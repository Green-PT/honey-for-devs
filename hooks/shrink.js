"use strict";
// The output compressor every agent's hook shares: Claude Code and Codex through
// logcompress-hook-impl.js, OpenCode through opencode-plugin.mjs. Tried in order:
//   1. uniform JSON array (≥20 items, ≥5k chars) → a sample: first, last, the rows where a
//      category changes (eso/ccr.js). Pays when the agent skims the output; when it needs
//      a row that was left out, the look-up costs more than the sample saved.
//   2. repetitive text (≥25 lines) → consecutive same-template lines fold into one ⟨×N⟩
//   3. grep/compiler lines → name each file once, like `rg --heading`. Drops nothing, and
//      is 98% of what this saves on real work (bench/hook/RESULTS.md).
// For 1 and 2 the original is saved first, and a note says what is shown and where the rest
// is. Its wording was tested on 26 models (bench/hook/api.mjs): counts are done here, the
// file has one row per line, and it says to grep it, because reading it back whole costs
// more than the sample saved.
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { compress } = require("./logcompress");
const { crush, strip } = require("../eso/ccr");

// Forced (hook) crush is more conservative than the model-invoked `eson crush`:
// the model can't veto it, so only clearly-bulk arrays qualify.
// shortcut: a fixed size. A 3.8k-char array cost 20% more sampled than raw even when no
// dropped row was needed, 5.5k and up cost 13-35% less (26 models, bench/hook/RESULTS.md).
// The real break-even moves with the conversation's length, since a look-up re-reads all
// of it: revisit when the ledger's read-back rate (honey-usage --savings) says otherwise.
const CRUSH_MIN_ITEMS = 20;
const CRUSH_MIN_CHARS = 5000;

// Command output can hold secrets, so only the user may read what is saved. /tmp is shared on
// Linux: a folder someone else made there first is not used, and the caller keeps the original.
function stash(text, dir, hash) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const me = process.getuid?.(); // undefined on Windows, where the temp folder is per user
  if (me !== undefined && !process.env.HONEY_CCR_DIR) { // a folder the user chose is up to them
    if (fs.lstatSync(dir).uid !== me || fs.statSync(dir).uid !== me) throw new Error(`${dir} belongs to another user`);
    fs.chmodSync(dir, 0o700); // made readable by Honey 1.5.0 and older
  }
  const file = path.join(dir, `${hash}.json`);
  fs.writeFileSync(file, text, { mode: 0o600 });
  fs.chmodSync(file, 0o600); // the mode above only counts for a new file
  return file;
}

const GROUP_MIN_RUN = 3;
const GROUP_MIN_SAVED = 200; // chars; below this a changed layout isn't worth it
const PREFIX = /^([^\s:]+):/; // a file when it has a / or a dot, checked apart: one regex for both is quadratic

// `src/a.js:12:x` ×n → `src/a.js:` once, then ` 12:x` per line. grep -C context lines
// (`src/a.js-13-y`) stay in their file's group.
function groupByFile(text) {
  const lines = text.split("\n");
  const out = [];
  for (let i = 0; i < lines.length; ) {
    const prefix = lines[i].match(PREFIX)?.[1];
    const file = prefix && /[/.]/.test(prefix) ? prefix : null;
    let j = i + 1;
    if (file) while (j < lines.length && (lines[j].startsWith(file + ":") ||
      (lines[j].startsWith(file + "-") && /^\d+-/.test(lines[j].slice(file.length + 1))))) j++;
    // an indented line right after the group would read as part of it
    if (j - i >= GROUP_MIN_RUN && !lines[j]?.startsWith(" ")) {
      out.push(file + ":", ...lines.slice(i, j).map((l) => " " + l.slice(file.length + 1)));
    } else out.push(...lines.slice(i, j));
    i = j;
  }
  const view = out.join("\n");
  return text.length - view.length >= GROUP_MIN_SAVED ? view : null;
}

// "By severity: warning 86, error 4." Every category column is counted here, because a
// model can't count rows it wasn't shown (and miscounts the ones it was).
function tally(array) {
  const rows = array.filter((row) => row && typeof row === "object");
  const columns = Object.keys(rows[0] || {}).filter((key) => typeof rows[0][key] === "string");
  let out = "", used = 0;
  for (const key of columns) {
    const counts = new Map();
    for (const row of rows) counts.set(row[key], (counts.get(row[key]) || 0) + 1);
    if (used === 3 || counts.size < 2 || counts.size > 6 || [...counts.keys()].some((v) => String(v).length > 40)) continue;
    used++;
    out += ` By ${key}: ${[...counts].sort((a, b) => b[1] - a[1]).map(([value, n]) => `${value} ${n}`).join(", ")}.`;
  }
  return out;
}

// One line per shortened output ({before, after}) and per read of a saved original
// ({lookup}), in characters, so `honey-usage --savings` reports what happened, not a model
// of it. `who` = { agent, session, model? }; without it nothing is written.
function record(who, event) {
  if (!who) return;
  try {
    const dir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");
    fs.appendFileSync(path.join(dir, ".honey-compress-ledger.jsonl"), JSON.stringify({ ts: Date.now(), ...who, ...event }) + "\n");
  } catch {} // the ledger must never break a tool result
}

// A sample picked by category misses the outlier in a number column, and a model asked
// "which request was slowest?" then answers from the sample (4 of 26 models did, bench/hook).
// So the lowest and highest row of each number column are always shown.
function extremes(array) {
  const rows = array.filter((row) => row && typeof row === "object");
  const out = new Set();
  for (const key of Object.keys(rows[0] || {}).filter((k) => typeof rows[0][k] === "number").slice(0, 3)) {
    const sorted = rows.filter((row) => typeof row[key] === "number").sort((a, b) => a[key] - b[key]);
    out.add(sorted[0]).add(sorted.at(-1));
  }
  return [...out];
}

// shrink(text, command, dir, who) -> the shorter text, or null to keep the original.
// `command` is what produced the text: reading a saved original back must never be
// compressed again, or the agent could not get at the dropped rows at all.
function shrink(text, command, dir = process.env.HONEY_CCR_DIR || path.join(os.tmpdir(), "honey-ccr"), who) {
  if (typeof text !== "string" || !text) return null;
  const view = shorter(text, String(command || ""), dir, who);
  if (view) record(who, { before: text.length, after: view.length });
  return view;
}

function shorter(text, cmd, dir, who) {
  if (cmd.includes(dir) || /honey-ccr|\bretrieve\s+[0-9a-f]{16}\b/.test(cmd)) {
    record(who, { lookup: text.length });
    return null;
  }

  if (text.length >= CRUSH_MIN_CHARS && text.trimStart().startsWith("[")) {
    let array;
    try { array = JSON.parse(text); } catch {}
    if (Array.isArray(array) && array.length >= CRUSH_MIN_ITEMS) {
      const { view, dropped, hash } = crush(array);
      const sample = strip(view);
      const extra = extremes(array).filter((row) => !sample.includes(row));
      const rows = extra.length ? array.filter((row) => sample.includes(row) || extra.includes(row)) : sample;
      if (dropped > 0 && rows.length < array.length) {
        // One row per line, so a grep for an id returns that row and not the whole file.
        const file = stash("[\n" + array.map((row) => JSON.stringify(row)).join(",\n") + "\n]\n", dir, hash);
        return `${JSON.stringify(rows)}\n[honey: ${rows.length} of ${array.length} rows shown (first, last, a sample, each number column's lowest and highest).${tally(array)} Rows not shown may differ. All rows, one per line: ${file} — grep it, don't read it whole]`;
      }
    }
  }

  const { view, dropped } = compress(text);
  if (dropped < 1) return groupByFile(text);
  const file = stash(text, dir, crypto.createHash("sha256").update(text).digest("hex").slice(0, 16));
  return `${view}\n[honey: ${dropped} repeated lines folded into ⟨×N⟩ marks; only their timestamps and ids differed. Full output: ${file} — grep it, don't read it whole]`;
}

module.exports = { shrink, groupByFile, stash };
