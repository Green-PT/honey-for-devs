#!/usr/bin/env node
// honey-usage — actual token usage of local AI coding apps, with approximate USD
// (bench/pricing.json), CO2e and water (hooks/eco.js token-based estimate).
//
// Apps: claude (Claude Code), codex (Codex CLI), opencode (OpenCode).
// Only apps with data on this machine are scanned; missing roots are skipped.
//
//   honey-usage [--json] [--daily] [--client claude,codex,opencode]
//               [--since YYYY-MM-DD] [--until YYYY-MM-DD] [--today] [--help]
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const eco = require("../hooks/eco.js");

const pricing = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "bench", "pricing.json"), "utf8")
);

// mirrors bench/src/report.js (bench/ isn't shipped; only its pricing.json is)
function rateFor(model) {
  const hit = pricing.rates.find((r) => String(model).toLowerCase().includes(r.match));
  return hit || pricing._default;
}

// What a row's `long` adds on top of dollars() for one request with a long prompt: Haiku
// 5.5 bills 5x above 100K tokens, the GPT-6 line more above 272K. Per request only:
// it can't be worked out from summed tokens.
function longExtra(model, { input = 0, cache_write = 0, cache_read = 0, output = 0 }) {
  const { long } = rateFor(model);
  if (!long || input + cache_write + cache_read <= long.over) return 0;
  return dollars(model, { input, cache_write, cache_read }) * (long.in - 1) + dollars(model, { output }) * (long.out - 1);
}

// cache_write_1h: tokens written to Anthropic's one-hour cache, billed at 2x input where
// a five-minute write is 1.25x. Claude Code writes nearly all of its cache that way.
function dollars(model, { input = 0, cache_write = 0, cache_write_1h = 0, cache_read = 0, output = 0 }) {
  const r = rateFor(model);
  const cw = r.cache_write ?? pricing._default.cache_write;
  const cr = r.cache_read ?? pricing._default.cache_read;
  const fx = r.eur ? pricing._eur_usd : 1; // GreenPT lists euros
  return ((input * r.in + cache_write * r.in * cw + cache_write_1h * r.in * 2 + cache_read * r.in * cr + output * r.out) * fx) / 1e6;
}

// One request's cost, with its long-prompt rate and its one-hour cache writes.
// rec.cacheWrite is all cache writes, rec.cacheWrite1h the one-hour part of it.
function priced(rec) {
  const hour = rec.cacheWrite1h || 0;
  const t = { input: rec.input, cache_write: rec.cacheWrite - hour, cache_write_1h: hour, cache_read: rec.cacheRead, output: rec.output };
  return dollars(rec.model, t) + longExtra(rec.model, { ...t, cache_write: rec.cacheWrite, cache_write_1h: 0 });
}

function walk(dir, out = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith(".jsonl")) out.push(p);
  }
  return out;
}

// Claude Code assistant lines repeat across retries/continuations with identical
// usage — count each (message.id, requestId) once via the caller's `seen` set.
function parseAssistant(line, seen) {
  if (!line.includes('"type":"assistant"')) return null;
  let rec;
  try {
    rec = JSON.parse(line);
  } catch {
    return null;
  }
  const m = rec.message;
  const u = m && m.usage;
  if (rec.type !== "assistant" || !u || !m.model || m.model === "<synthetic>") return null;
  const key = m.id + ":" + (rec.requestId || "");
  if (seen.has(key)) return null;
  seen.add(key);
  return {
    model: m.model,
    ts: Date.parse(rec.timestamp) || null,
    input: u.input_tokens || 0,
    output: u.output_tokens || 0,
    cacheRead: u.cache_read_input_tokens || 0,
    cacheWrite: u.cache_creation_input_tokens || 0,
    cacheWrite1h: (u.cache_creation && u.cache_creation.ephemeral_1h_input_tokens) || 0,
  };
}

function scanClaude(root) {
  const recs = [];
  const seen = new Set();
  for (const file of walk(path.join(root, "projects"))) {
    let text;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    for (const line of text.split("\n")) {
      const r = parseAssistant(line, seen);
      if (r) recs.push({ app: "claude", cost: null, ...r });
    }
  }
  return recs;
}

// Codex: model comes from turn_context (can change mid-file); usage from
// token_count events' last_token_usage. Codex repeats an event without moving
// total_token_usage, so those count once. cached_input_tokens is a subset of
// input_tokens, so split it out to price cache reads at the cached rate.
function scanCodex(root) {
  const recs = [];
  for (const file of walk(path.join(root, "sessions"))) {
    let text;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    let model = null;
    let lastTotal;
    for (const line of text.split("\n")) {
      const isTurn = line.includes('"turn_context"');
      if (!isTurn && !line.includes('"token_count"')) continue;
      let rec;
      try {
        rec = JSON.parse(line);
      } catch {
        continue;
      }
      const p = rec.payload || {};
      if (isTurn) {
        if (p.model) model = p.model;
        continue;
      }
      const l = p.info && p.info.last_token_usage;
      if (!l) continue;
      const total = (p.info.total_token_usage || {}).total_tokens;
      if (total !== undefined && total === lastTotal) continue;
      lastTotal = total;
      const cached = l.cached_input_tokens || 0;
      recs.push({
        app: "codex",
        model: model || "gpt-5-codex",
        ts: Date.parse(rec.timestamp) || null,
        input: Math.max(0, (l.input_tokens || 0) - cached),
        output: l.output_tokens || 0,
        cacheRead: cached,
        cacheWrite: 0,
        cost: null,
      });
    }
  }
  return recs;
}

// OpenCode: sqlite db read via the system sqlite3 (ships with macOS). Messages
// embed their exact cost and tokens; `input` already excludes cache reads and
// `reasoning` is billed as output.
function scanOpencode(db) {
  if (!fs.existsSync(db)) return [];
  const q = (sql) =>
    execFileSync("sqlite3", ["-readonly", "-json", db, sql], {
      encoding: "utf8",
      maxBuffer: 1 << 28,
    });
  let out;
  try {
    // OpenCode v2 replaced `message` with `session_message`. The old table keeps its rows,
    // and late v1 releases already have the new one while still writing to the old, so
    // read both: a migrated message keeps its id and counts once.
    const tables = new Set(
      JSON.parse(q("select name from sqlite_master where type='table'") || "[]").map((r) => r.name),
    );
    const v2 = tables.has("session_message");
    // Only the fields used here: a v2 row also holds the reply and its tool output.
    const fields = ["role", "modelID", "model", "cost", "tokens", "time"].map((f) => `'${f}', json_extract(data, '$.${f}')`);
    const from = (rest) => `select json_object(${fields.join(", ")}) as data from ${rest}`;
    out = q([
      v2 && from("session_message where type='assistant' and json_valid(data)"),
      (tables.has("message") || !v2) && from("message where json_valid(data)" + (v2 ? " and id not in (select id from session_message)" : "")),
    ].filter(Boolean).join(" union all "));
  } catch (e) {
    const why = e.code === "ENOENT" ? "sqlite3 not found" : String(e.message).split("\n")[0];
    process.stderr.write(`honey-usage: skipping opencode (${why})\n`);
    return [];
  }
  if (!out.trim()) return [];
  const recs = [];
  for (const row of JSON.parse(out)) {
    let d;
    try {
      d = JSON.parse(row.data);
    } catch {
      continue;
    }
    // v2 keeps the role in the `type` column, so only v1 rows carry `role`.
    if ((d.role && d.role !== "assistant") || !d.tokens) continue;
    const t = d.tokens;
    recs.push({
      app: "opencode",
      model: d.modelID || (d.model && d.model.id) || "unknown",
      ts: (d.time && d.time.created) || null,
      input: t.input || 0,
      output: (t.output || 0) + (t.reasoning || 0),
      cacheRead: (t.cache && t.cache.read) || 0,
      cacheWrite: (t.cache && t.cache.write) || 0,
      cost: typeof d.cost === "number" && d.cost > 0 ? d.cost : null,
    });
  }
  return recs;
}

// Savings ledger: hooks/honey-session.js appends {ts, transcript_path, mode}
// per Honey session start. Savings is claimed ONLY for these sessions — the
// modeled counterfactual needs to know Honey was active and in which mode.
// Dedup by transcript path (resume re-fires SessionStart); last mode wins.
function ledgerSessions(dir) {
  let text;
  try {
    text = fs.readFileSync(path.join(dir, ".honey-usage-ledger.jsonl"), "utf8");
  } catch {
    return [];
  }
  const byTx = new Map();
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      if (e.transcript_path && e.mode) byTx.set(e.transcript_path, e);
    } catch {}
  }
  return [...byTx.values()];
}

function scanSavings(dir) {
  const recs = [];
  const seen = new Set();
  let since = null;
  for (const s of ledgerSessions(dir)) {
    if (s.ts && (!since || s.ts < since)) since = s.ts;
    let text;
    try {
      text = fs.readFileSync(s.transcript_path, "utf8");
    } catch {
      continue; // transcript deleted since — nothing to claim
    }
    for (const line of text.split("\n")) {
      const r = parseAssistant(line, seen);
      if (r) recs.push({ mode: s.mode, model: r.model, ts: r.ts, output: r.output, tx: s.transcript_path });
    }
  }
  return { recs, trackedSince: since };
}

// One row per mode+model with a committed bench stamp; models without one get
// no savings claim (they'd be an invented counterfactual) and are footnoted.
function aggregateSavings(recs) {
  const cfg = eco.loadConfig();
  const groups = new Map();
  for (const r of recs) {
    const k = r.mode + " " + r.model;
    let g = groups.get(k);
    if (!g) groups.set(k, (g = { mode: r.mode, model: r.model, output: 0, txs: new Set() }));
    g.output += r.output;
    g.txs.add(r.tx);
  }
  const rows = [];
  const labels = new Set();
  const skipped = { output: 0, models: new Set() };
  const totals = { sessions: 0, output: 0, savedTokens: 0, savedUsd: 0, savedGco2: 0 };
  for (const g of groups.values()) {
    const sv = eco.savingsInfo(cfg, g.mode, g.model);
    if (!sv || !(sv.k > 0)) {
      skipped.output += g.output;
      skipped.models.add(g.model);
      continue;
    }
    const savedTokens = g.output * sv.k;
    const row = {
      mode: g.mode,
      model: g.model,
      sessions: g.txs.size,
      output: g.output,
      savedTokens,
      savedUsd: dollars(g.model, { output: savedTokens }),
      savedGco2: eco.estimate(g.model, savedTokens, cfg).gco2,
    };
    labels.add(sv.label);
    rows.push(row);
    for (const f of Object.keys(totals)) totals[f] += row[f];
  }
  rows.sort((a, b) => (a.mode + a.model < b.mode + b.model ? -1 : 1));
  return { rows, totals, labels: [...labels], skipped };
}

// Output-compression ledger: hooks/shrink.js appends one line per Bash output it shortened
// ({before, after}) and per read of a saved original ({lookup}), in characters. Unlike the
// rows above this is measured. Tokens = chars / 3.7, the ratio over 141k real Bash outputs
// (bench/hook). Priced once at the session model's input rate: the cache re-reads it also
// avoids on later turns are left out, so the figure is a floor. Read-backs count against it.
const CHARS_PER_TOKEN = 3.7;
function compression(dir, recs, inRange) {
  const top = new Map(); // transcript -> the model that wrote most of it
  for (const r of recs) {
    const t = top.get(r.tx) || top.set(r.tx, {}).get(r.tx);
    t[r.model] = (t[r.model] || 0) + r.output;
  }
  const modelOf = (e) => e.model || Object.entries(top.get(e.session) || {}).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  let text = "";
  try {
    text = fs.readFileSync(path.join(dir, ".honey-compress-ledger.jsonl"), "utf8");
  } catch {}
  const cfg = eco.loadConfig();
  const sum = { outputs: 0, lookups: 0, savedTokens: 0, savedUsd: 0, savedGco2: 0, unpricedTokens: 0 };
  for (const line of text.split("\n")) {
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (!inRange(e)) continue;
    const tokens = (e.lookup ? -e.lookup : e.before - e.after) / CHARS_PER_TOKEN;
    const model = modelOf(e);
    sum[e.lookup ? "lookups" : "outputs"]++;
    sum.savedTokens += tokens;
    if (!model) sum.unpricedTokens += tokens;
    else {
      sum.savedUsd += dollars(model, { input: tokens });
      sum.savedGco2 += Math.sign(tokens) * eco.estimate(model, { input: Math.abs(tokens) }, cfg).gco2;
    }
  }
  return sum;
}

function renderSavings(sv, trackedSince) {
  const heads = ["MODE", "MODEL", "SESSIONS", "OUTPUT", "SAVED-TOK", "SAVED-USD", "SAVED-CO2"];
  const line = (r) => [
    String(r.mode ?? "total"), String(r.model ?? ""), fmtN(r.sessions), fmtN(r.output),
    fmtN(Math.round(r.savedTokens)), "$" + r.savedUsd.toFixed(2), fmtG(r.savedGco2),
  ];
  const table = [heads, ...sv.rows.map(line), line(sv.totals)];
  const w = heads.map((_, i) => Math.max(...table.map((r) => r[i].length)));
  const out = table.map((r) =>
    r.map((c, i) => (i < 2 ? c.padEnd(w[i]) : c.padStart(w[i]))).join("  ").trimEnd()
  );
  out.splice(out.length - 1, 0, out[0].replace(/./g, "-"));
  if (trackedSince) out.push(`tracked since ${day(trackedSince)} (Honey sessions only)`);
  else out.push("no tracked Honey sessions yet — the ledger starts with the first Honey session after install");
  for (const l of sv.labels) out.push("est. " + l);
  const c = sv.compression;
  if (c.outputs || c.lookups)
    out.push(
      `measured: output compression kept ${fmtN(Math.round(c.savedTokens))} input tokens out of context ` +
        `($${c.savedUsd.toFixed(2)}, ${fmtG(c.savedGco2)}) — ${fmtN(c.outputs)} outputs shortened, ${fmtN(c.lookups)} read back`
    );
  if (sv.skipped.output)
    out.push(
      `${fmtN(sv.skipped.output)} output tokens (${[...sv.skipped.models].join(", ")}) ` +
        "have no committed bench stamp — no savings claimed"
    );
  return out.join("\n");
}

// Local calendar day — usage reports should follow the user's clock, not UTC.
function day(ts) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function aggregate(records, keys) {
  const groups = new Map();
  for (const rec of records) {
    if (keys.includes("day")) rec.day = rec.ts ? day(rec.ts) : "unknown";
    const k = keys.map((f) => rec[f]).join(" ");
    let g = groups.get(k);
    if (!g) {
      g = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, usd: 0 };
      for (const f of keys) g[f] = rec[f];
      groups.set(k, g);
    }
    g.input += rec.input;
    g.output += rec.output;
    g.cacheRead += rec.cacheRead;
    g.cacheWrite += rec.cacheWrite;
    g.usd += rec.cost != null
      ? rec.cost
      : priced(rec);
  }
  const cfg = eco.loadConfig();
  const rows = [...groups.values()];
  const totals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, usd: 0, gco2: 0, waterMl: 0 };
  for (const r of rows) {
    const e = eco.estimate(r.model, {
      input: r.input, output: r.output, cache_read: r.cacheRead, cache_write: r.cacheWrite,
    }, cfg);
    r.gco2 = e.gco2;
    r.waterMl = e.waterMl;
    for (const f of Object.keys(totals)) totals[f] += r[f];
  }
  rows.sort((a, b) => keys.map((f) => a[f]).join() < keys.map((f) => b[f]).join() ? -1 : 1);
  return { rows, totals };
}

const fmtN = (n) => n.toLocaleString("en-US");
const fmtG = (g) => (g >= 1000 ? (g / 1000).toFixed(2) + "kg" : g.toFixed(1) + "g");
const fmtL = (ml) => (ml >= 1000 ? (ml / 1000).toFixed(1) + "L" : Math.round(ml) + "mL");

function render(rows, totals, keys) {
  const heads = [...keys.map((k) => k.toUpperCase()), "INPUT", "OUTPUT", "CACHE-R", "CACHE-W", "USD", "CO2", "WATER"];
  const line = (r) => [
    ...keys.map((k, i) => String(r[k] ?? (i === 0 ? "total" : ""))),
    fmtN(r.input), fmtN(r.output), fmtN(r.cacheRead), fmtN(r.cacheWrite),
    "$" + r.usd.toFixed(2), fmtG(r.gco2), fmtL(r.waterMl),
  ];
  const table = [heads, ...rows.map(line), line(totals)];
  const w = heads.map((_, i) => Math.max(...table.map((r) => r[i].length)));
  const out = table.map((r) =>
    r.map((c, i) => (i < keys.length ? c.padEnd(w[i]) : c.padStart(w[i]))).join("  ").trimEnd()
  );
  out.splice(out.length - 1, 0, out[0].replace(/./g, "-"));
  return out.join("\n");
}

const USAGE = `Usage: honey-usage [--json] [--daily] [--client claude,codex,opencode]
                   [--since YYYY-MM-DD] [--until YYYY-MM-DD] [--today]
                   [--savings] [--help]

Reads actual token usage from local app data:
  claude    $CLAUDE_CONFIG_DIR or ~/.claude  (projects/**/*.jsonl)
  codex     $CODEX_HOME or ~/.codex          (sessions/**/*.jsonl)
  opencode  ($XDG_DATA_HOME or ~/.local/share)/opencode/opencode.db  (needs sqlite3)

Costs are approximate (bench/pricing.json; unknown models use its _default rate;
OpenCode rows use the app's own recorded cost). CO2e and water use the token-based
method of Llopis-Garcia (2026) with SAEF v3.2.0 factors (hooks/eco.js): input,
cache and output tokens all count, global-average grid and water.

--savings reports modeled Honey savings, only for Claude Code sessions the
SessionStart hook recorded in $CLAUDE_CONFIG_DIR/.honey-usage-ledger.jsonl
(so only since Honey was installed), and only for models with a committed
bench stamp. It also reports what output compression measurably kept out of
context, net of read-backs, from .honey-compress-ledger.jsonl.
Combines with --json/--since/--until/--today, not --client/--daily.`;

const APPS = ["claude", "codex", "opencode"];

function main() {
  const argv = process.argv.slice(2);
  const opts = { clients: [], since: null, until: null, json: false, daily: false };
  const fail = (msg) => {
    process.stderr.write((msg ? msg + "\n" : "") + USAGE + "\n");
    process.exit(1);
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") {
      console.log(USAGE);
      return;
    } else if (a === "--json") opts.json = true;
    else if (a === "--savings") opts.savings = true;
    else if (a === "--daily") opts.daily = true;
    else if (a === "--today") opts.since = day(Date.now());
    else if (a === "--client") opts.clients.push(...String(argv[++i] || "").split(","));
    else if (a === "--since" || a === "--until") {
      const v = argv[++i];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v || "")) fail(`honey-usage: bad date for ${a}: ${v}`);
      opts[a.slice(2)] = v;
    } else fail(`honey-usage: unknown argument: ${a}`);
  }
  for (const c of opts.clients) if (!APPS.includes(c)) fail(`honey-usage: unknown client: ${c}`);
  const want = (c) => opts.clients.length === 0 || opts.clients.includes(c);

  const home = os.homedir();
  const inRange = (r) => {
    if (!opts.since && !opts.until) return true;
    if (!r.ts) return false;
    const d = day(r.ts);
    return (!opts.since || d >= opts.since) && (!opts.until || d <= opts.until);
  };

  if (opts.savings) {
    if (opts.clients.length || opts.daily)
      fail("honey-usage: --savings does not combine with --client/--daily");
    const dir = process.env.CLAUDE_CONFIG_DIR || path.join(home, ".claude");
    const { recs, trackedSince } = scanSavings(dir);
    const sv = { ...aggregateSavings(recs.filter(inRange)), compression: compression(dir, recs, inRange) };
    if (opts.json) console.log(JSON.stringify({ ...sv, skipped: { output: sv.skipped.output, models: [...sv.skipped.models] }, trackedSince }, null, 2));
    else console.log(renderSavings(sv, trackedSince));
    return;
  }
  // concat, not push(...): a long history is more records than a call takes arguments.
  let records = [];
  if (want("claude"))
    records = records.concat(scanClaude(process.env.CLAUDE_CONFIG_DIR || path.join(home, ".claude")));
  if (want("codex"))
    records = records.concat(scanCodex(process.env.CODEX_HOME || path.join(home, ".codex")));
  if (want("opencode"))
    records = records.concat(scanOpencode(path.join(
      process.env.XDG_DATA_HOME || path.join(home, ".local", "share"),
      "opencode", "opencode.db"
    )));

  records = records.filter(inRange);

  const keys = opts.daily ? ["day", "app", "model"] : ["app", "model"];
  const { rows, totals } = aggregate(records, keys);
  if (opts.json) console.log(JSON.stringify({ rows, totals }, null, 2));
  else console.log(render(rows, totals, keys));
}

module.exports = { scanClaude, scanCodex, scanOpencode, aggregate, dollars, priced, longExtra, compression, day, render };
if (require.main === module) main();
