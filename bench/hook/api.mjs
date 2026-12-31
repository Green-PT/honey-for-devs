// Quality and cost of the output compressor on real models. One conversation per command
// output: the model runs the command, gets the raw or the compressed output, and answers
// four questions in four turns, so the output stays in context as it does in real work.
// It can page through or search any file an output names. No model-written code runs.
// Thinking and effort are each API's defaults; prompt caching is on, as in the agents.
//   node bench/hook/api.mjs <models,comma> <repeats> [max dollars] [arms] [log file] [outputs]
// arms: raw,hook (default), plus `old` for the note wording before 2026-12-19, and `proxy`:
// the raw output sent through a local compressing proxy (PROXY_URL), which shortens tool
// results itself. Its recovery tool is PROXY_RETRIEVE, a command taking <handle> [query].
// Needs ANTHROPIC_API_KEY / OPENAI_API_KEY / GREENPT_API_KEY for the models named.
// `node bench/hook/api.mjs` alone prints the summary of what the log holds.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { set, right } from "./fixtures.mjs";
const { shrink } = createRequire(import.meta.url)("../../hooks/shrink.js");

const models = (process.argv[2] || "").split(",").filter(Boolean);
const [repeats, budget] = [Number(process.argv[3] || 1), Number(process.argv[4] || 5)];
const arms = (process.argv[5] || "raw,hook").split(",");
const LOG = path.resolve(process.argv[6] || new URL("./api-runs.jsonl", import.meta.url).pathname);
const outputs = process.argv[7] ? process.argv[7].split(",") : Object.keys(set);
const { rates, _default, _eur_usd } = JSON.parse(fs.readFileSync(new URL("../pricing.json", import.meta.url), "utf8"));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "honey-ccr-bench-"));

const TOOLS = [
  { name: "run_command", description: "Run a saved command by its exact name and return its output. It takes no arguments, flags or pipes.", schema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] } },
  { name: "read_file", description: "Read lines of a text file.", schema: { type: "object", properties: { path: { type: "string" }, offset: { type: "integer", description: "first line, from 1" }, limit: { type: "integer" } }, required: ["path"] } },
  { name: "grep", description: "Return the lines of a file that contain a literal text, with line numbers.", schema: { type: "object", properties: { path: { type: "string" }, text: { type: "string" } }, required: ["path", "text"] } },
];
// Honey's own rules come first, as in a real session. Without a few thousand tokens of
// standing context a shortened output drops the prompt below the providers' minimum for
// prompt caching, and the comparison measures that instead (it made GPT-6.2 look 170% dearer).
// A proxy-side compressor gives the model its own tool to get dropped content back
// (Caveman 5.1.0: caveman_retrieve, with recovery_handle and an optional query).
const toolsFor = (arm) => (arm === "proxy" ? [TOOLS[0]] : TOOLS);
const SYSTEM = fs.readFileSync(new URL("../../AGENTS.md", import.meta.url), "utf8") +
  "\n\nYou are a coding agent. Answer each question with ONLY the exact value asked for: no explanation, no units. Use the tools when you need them.";

// The note as it was worded before, rebuilt from today's: same rows, same saved file.
function oldWording(view) {
  const [body, note = ""] = view.split("\n[honey: ");
  const file = note.match(/: (\S+) — grep it/)?.[1];
  const rows = note.match(/^(\d+) of (\d+) rows shown/);
  if (rows) return `${JSON.stringify([...JSON.parse(body), { _ccr: `<<ccr:${path.basename(file, ".json")} ${rows[2] - rows[1]}_rows_offloaded>>` }])}\n[honey: kept ${rows[1]} of ${rows[2]} rows. Full array: ${file}]`;
  const folded = note.match(/^(\d+) repeated lines folded/);
  return folded ? `${body}\n[honey: collapsed ${folded[1]} repeated line(s). Full output: ${file}]` : view;
}

function useTool(arm, name, a, only) {
  if (name === "run_command") {
    // Said plainly, or a model that wants `… | grep -c x` keeps trying variations.
    if (a.name !== only) return `unknown command. Only "${only}" exists here, and it takes no arguments or pipes.`;
    const view = (arm === "hook" || arm === "old") && shrink(set[a.name][0], a.name, dir);
    return !view ? set[a.name][0] : arm === "old" ? oldWording(view) : view;
  }
  if (name === "caveman_retrieve") {
    const handle = String(a.handle || a.recovery_handle || "").match(/ccr_[0-9a-f]+/)?.[0];
    if (!handle) return "unknown handle";
    try {
      return execFileSync(process.env.PROXY_RETRIEVE, ["retrieve", handle, ...(a.query ? [String(a.query)] : [])], { encoding: "utf8", maxBuffer: 1 << 26 });
    } catch (e) {
      return "retrieve failed: " + scrub(e.stderr || e.message);
    }
  }
  const file = path.resolve(String(a.path)); // only files the compressor saved
  if (!file.startsWith(dir + path.sep) || !fs.existsSync(file)) return "no such file";
  const lines = fs.readFileSync(file, "utf8").split("\n");
  if (name === "grep") return lines.flatMap((l, i) => (l.includes(String(a.text)) ? [`${i + 1}:${l}`] : [])).join("\n") || "no matches";
  const from = Math.max(0, (a.offset || 1) - 1);
  return lines.slice(from, from + (a.limit || 2000)).join("\n");
}

const scrub = (s) => String(s).replace(/(sk|gpt|grn)[-_][\w*-]{12,}/g, "***").slice(0, 300);
let greenptSlot = Promise.resolve(); // GreenPT allows 600 requests per 5 minutes per key
async function post(url, headers, body) {
  if (url.includes("greenpt")) await (greenptSlot = greenptSlot.then(() => new Promise((done) => setTimeout(done, 550))));
  for (let i = 0; ; i++) {
    let why;
    try {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(300000) });
      if (r.ok) return r.json();
      why = `${r.status} ${scrub(await r.text())}`;
      if (![408, 409, 429, 500, 502, 503, 504, 529].includes(r.status) || /insufficient_quota|credit/i.test(why)) i = 99;
    } catch (e) { why = e.message; }
    if (i >= 6) throw new Error(why);
    await new Promise((done) => setTimeout(done, 1000 * 2 ** i + Math.random() * 500));
  }
}

// Each returns { user, results, next }; next() → { text, calls: [{id,name,args}], usage }.
// A refusal or a cut-off reply throws: a failed cell, never a wrong answer or a cheap one.
const via = (arm, direct) => (arm === "proxy" ? process.env.PROXY_URL : direct);
function claude(model, session, arm) {
  const messages = [];
  // The rules are cached on their own, so every conversation reads them like a running session does.
  const system = [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }, { type: "text", text: session }];
  return {
    user: (text) => messages.push({ role: "user", content: text }),
    results: (rs) => messages.push({ role: "user", content: rs.map((r) => ({ type: "tool_result", tool_use_id: r.id, content: r.output })) }),
    async next() {
      const d = await post(via(arm, "https://api.anthropic.com") + "/v1/messages", { "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
        { model, max_tokens: 16000, system, messages, cache_control: { type: "ephemeral" }, tools: toolsFor(arm).map((t) => ({ name: t.name, description: t.description, input_schema: t.schema })) });
      if (d.stop_reason === "refusal" || d.stop_reason === "max_tokens") throw new Error("stopped: " + d.stop_reason);
      messages.push({ role: "assistant", content: d.content }); // thinking blocks go back unchanged
      const u = d.usage;
      return { text: d.content.filter((b) => b.type === "text").map((b) => b.text).join(""), calls: d.content.filter((b) => b.type === "tool_use").map((b) => ({ id: b.id, name: b.name, args: b.input })),
        // A 1-hour cache write is billed at 2x input, a 5-minute one at 1.25x.
        usage: { fresh: u.input_tokens, read: u.cache_read_input_tokens || 0, write: (u.cache_creation_input_tokens || 0) - (u.cache_creation?.ephemeral_1h_input_tokens || 0), write1h: u.cache_creation?.ephemeral_1h_input_tokens || 0, out: u.output_tokens } };
    },
  };
}
// The rules go in as the first message. GPT-6.2 Sol and GPT-6.3 Astra never cache the
// `instructions` field (measured: 0 of 3,300 tokens on every request), which made them
// pay the rules in full each time. Runs made that way have no `v` and are kept apart.
function openai(model, session, arm) {
  const input = [{ role: "developer", content: `${SYSTEM}\n${session}` }];
  return {
    user: (text) => input.push({ role: "user", content: text }),
    results: (rs) => input.push(...rs.map((r) => ({ type: "function_call_output", call_id: r.id, output: r.output }))),
    async next() {
      const d = await post(via(arm, "https://api.openai.com") + "/v1/responses", { authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
        { model, input, store: false, prompt_cache_key: "honey-bench", include: ["reasoning.encrypted_content"], max_output_tokens: 16000, tools: toolsFor(arm).map((t) => ({ type: "function", name: t.name, description: t.description, parameters: t.schema, strict: false })) });
      if (d.status !== "completed") throw new Error("stopped: " + (d.incomplete_details?.reason || d.status));
      input.push(...d.output);
      const read = d.usage.input_tokens_details?.cached_tokens || 0;
      return { text: d.output.flatMap((o) => o.content || []).filter((c) => c.type === "output_text").map((c) => c.text).join(""), calls: d.output.filter((o) => o.type === "function_call").map((o) => ({ id: o.call_id, name: o.name, args: JSON.parse(o.arguments || "{}") })),
        usage: { fresh: d.usage.input_tokens - read, read, write: 0, out: d.usage.output_tokens } };
    },
  };
}
// GreenPT speaks Chat Completions and reports the energy each reply took.
function greenpt(model, session) {
  const messages = [{ role: "system", content: `${SYSTEM}\n${session}` }];
  return {
    user: (text) => messages.push({ role: "user", content: text }),
    results: (rs) => messages.push(...rs.map((r) => ({ role: "tool", tool_call_id: r.id, content: r.output }))),
    async next() {
      const d = await post((process.env.GREENPT_BASE_URL || "https://api.greenpt.ai/v1") + "/chat/completions", { authorization: `Bearer ${process.env.GREENPT_API_KEY}` },
        { model, messages, max_tokens: 8000, tools: TOOLS.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.schema } })) });
      const { message: m, finish_reason } = d.choices[0];
      if (finish_reason === "length" || finish_reason === "content_filter") throw new Error("stopped: " + finish_reason);
      messages.push({ role: "assistant", content: m.content || "", ...(m.tool_calls?.length && { tool_calls: m.tool_calls }) });
      const read = d.usage.prompt_tokens_details?.cached_tokens || 0;
      return { text: m.content || "", calls: (m.tool_calls || []).map((c) => ({ id: c.id, name: c.function.name, args: JSON.parse(c.function.arguments || "{}") })),
        usage: { fresh: d.usage.prompt_tokens - read, read, write: 0, out: d.usage.completion_tokens, wms: d.impact?.energy?.total || 0 } };
    },
  };
}
const provider = (model) => (model.startsWith("claude") ? claude : /^(gpt-\d|o\d)/.test(model) ? openai : greenpt);

const price = (model) => rates.find((p) => model.includes(p.match));
function dollars(model, u, p = price(model) || _default) {
  return ((u.fresh * p.in + u.read * p.in * (p.cache_read ?? _default.cache_read) + u.write * p.in * (p.cache_write ?? _default.cache_write) + (u.write1h || 0) * p.in * 2 + u.out * p.out) * (p.eur ? _eur_usd : 1)) / 1e6;
}

async function converse(model, arm, name, rep) {
  // A random id keeps one conversation from reading another one's prompt cache. It must
  // not read as an instruction: "Run <id>." sent GPT-6.2 Sol looking for a command by that name.
  const chat = provider(model)(model, `(session ${crypto.randomUUID()})`, arm);
  const q = [];
  for (const [i, [cls, question, want]] of set[name][1].entries()) {
    const u = { fresh: 0, read: 0, write: 0, write1h: 0, out: 0, wms: 0 };
    const calls = []; // what it looked up, to see why when a model needs many tries
    let r, steps = 0, lookups = 0, whole = 0, reruns = 0;
    chat.user(i ? question : `Run the command "${name}". Then answer: ${question}`);
    do {
      r = await chat.next();
      for (const k in r.usage) u[k] += r.usage[k];
      if (r.calls.length) chat.results(r.calls.map((c) => {
        if (c.name !== "run_command") lookups++, calls.push(c.name === "grep" ? `grep ${c.args.text}` : c.name === "caveman_retrieve" ? `retrieve ${c.args.query || "(all)"}` : `read ${c.args.offset || 1}+${c.args.limit || "all"}`);
        else if (i || steps) reruns++, calls.push(`run ${c.args.name}`); // ran it again instead of reading what it had
        if ((c.name === "read_file" && !c.args.limit) || (c.name === "caveman_retrieve" && !c.args.query)) whole++;
        return { id: c.id, output: useTool(arm, c.name, c.args, name) };
      }));
      if (r.calls.length && ++steps === 12) throw new Error("no answer after 12 rounds of tool calls");
    } while (r.calls.length);
    const ok = right(r.text, want);
    q.push({ cls, right: ok, ...(!ok && { want, got: r.text.slice(-120) }), lookups, whole, reruns, ...(calls.length && { calls }), ...u });
  }
  return { model, arm, name, rep, ...(version(model) && { v: version(model) }), q };
}
// How a provider is called now; a run made another way is not compared with these.
function version(model) { return provider(model) === openai ? 1 : 0; }

const runs = () => (fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const done = new Set(runs().filter((r) => (r.v || 0) === version(r.model)).map((r) => [r.model, r.arm, r.name, r.rep].join()));
const jobs = [];
for (let rep = 1; rep <= repeats; rep++) for (const name of outputs) for (const model of models) for (const arm of arms)
  if (!done.has([model, arm, name, rep].join())) jobs.push([model, arm, name, rep]);
let spent = 0, failed = 0;
// GreenPT's reasoning models take minutes per reply; its request rate is capped in post().
const workers = models.every((m) => provider(m) === greenpt) ? 150 : 10;
await Promise.all(Array.from({ length: workers }, async () => {
  for (let job; spent < budget && (job = jobs.shift()); ) {
    try {
      const r = await converse(...job);
      spent += r.q.reduce((a, x) => a + dollars(r.model, x), 0);
      fs.appendFileSync(LOG, JSON.stringify(r) + "\n");
    } catch (e) { failed++; console.error(job.join(" "), "failed:", scrub(e.message)); }
  }
}));
// An output the compressor now leaves alone (its size threshold moved after these runs)
// stays in the log and out of the comparison.
const live = Object.keys(set).filter((n) => shrink(set[n][0], "", dir));
fs.rmSync(dir, { recursive: true, force: true });
if (models.length) console.log(`${jobs.length ? `stopped at the budget, ${jobs.length} conversations not run; ` : ""}about $${spent.toFixed(2)} spent this time, ${failed} failed\n`);

// ---- summary: only cells where every arm of the comparison ran count -------------------
const all = runs(), cell = (r, arm) => [r.model, arm, r.name, r.rep, r.v || 0].join();
const have = new Set(all.map((r) => cell(r, r.arm)));
const sum = (xs, f) => xs.reduce((a, x) => a + f(x), 0);
const change = (a, b) => (a ? `${b > a ? "+" : "−"}${Math.abs((b / a - 1) * 100).toFixed(0)}%` : "n/a");
const GROUPS = ["Claude", "OpenAI", "GreenPT", "GreenPT -honey"];
const group = (m) => (m.startsWith("claude") ? GROUPS[0] : /^(gpt-\d|o\d)/.test(m) ? GROUPS[1] : m.includes("-honey") ? GROUPS[3] : GROUPS[2]);
for (const arm of [...new Set(all.map((r) => r.arm))].filter((a) => a !== "raw")) {
  const pair = all.filter((r) => (arm !== "hook" || (live.includes(r.name) && (r.v || 0) === version(r.model))) && (r.arm === arm || r.arm === "raw") && have.has(cell(r, arm)) && have.has(cell(r, "raw")));
  console.log(`## ${{ old: "Old wording", proxy: "Proxy" }[arm] || "Compressed"} against raw\n\n| Model | Cells | Raw right | Compressed right | of which detail | Cost, skimmed | Cost, detail needed | Lookups (whole file) |\n|---|---:|---:|---:|---:|---:|---:|---:|`);
  const line = (label, rs) => {
    const side = (a) => rs.filter((r) => r.arm === a).flatMap((r) => r.q.map((x) => ({ ...x, right: x.right || right(x.got, x.want), usd: dollars(r.model, x) })));
    const [a, b] = [side("raw"), side(arm)];
    const score = (xs) => `${xs.filter((x) => x.right).length}/${xs.length}`;
    const cost = (xs, cls) => sum(xs.filter((x) => !cls || x.cls === cls), (x) => x.usd);
    return `| ${label} | ${rs.length / 2} | ${score(a)} | ${score(b)} | ${score(b.filter((x) => x.cls === "D"))} | ${change(cost(a, "V"), cost(b, "V"))} | ${change(cost(a), cost(b))} | ${sum(b, (x) => x.lookups)} (${sum(b, (x) => x.whole)}) |`;
  };
  for (const m of [...new Set(pair.map((r) => r.model))].sort((x, y) => GROUPS.indexOf(group(x)) - GROUPS.indexOf(group(y)) || x.localeCompare(y))) console.log(line(m + (price(m) ? "" : " *"), pair.filter((r) => r.model === m)));
  for (const g of GROUPS) if (pair.some((r) => group(r.model) === g)) console.log(line(`**${g}**`, pair.filter((r) => group(r.model) === g)));
  console.log(line("**All**", pair) + "\n\n| Output | Cells | Raw right | Compressed right | of which detail | Cost, skimmed | Cost, detail needed | Lookups (whole file) |\n|---|---:|---:|---:|---:|---:|---:|---:|");
  for (const n of Object.keys(set)) if (pair.some((r) => r.name === n)) console.log(line(n, pair.filter((r) => r.name === n)));
  const wrong = pair.flatMap((r) => r.q.flatMap((x, i) => (x.right || right(x.got, x.want) ? [] : [`${r.model} ${r.arm} ${r.name}${i + 1} (${x.cls}): wanted ${x.want}, got ${JSON.stringify(x.got)}`])));
  // The same comparison in tokens: everything the model read over the conversation (new,
  // cached and written to cache alike), and everything it wrote, thinking included.
  const read = (x) => x.fresh + x.read + x.write + (x.write1h || 0);
  const both = (rs, f) => ["V", 0].map((cls) => change(...["raw", arm].map((a) => sum(rs.filter((r) => r.arm === a).flatMap((r) => r.q), (x) => (!cls || x.cls === cls ? f(x, rs) : 0))))).join(" / ");
  const tokens = (label, rs) => `| ${label} | ${both(rs, read)} | ${both(rs, (x) => x.out)} | ${both(rs, (x) => x.usd)} | ${rs.some((r) => r.q.some((x) => x.wms)) ? both(rs, (x) => x.wms || 0) : ""} |`;
  const priced = pair.map((r) => ({ ...r, q: r.q.map((x) => ({ ...x, usd: dollars(r.model, x) })) }));
  console.log(`\nSkimmed / detail needed, against raw:\n\n| Model | Tokens read | Tokens written | Cost | Energy |\n|---|---:|---:|---:|---:|`);
  for (const m of [...new Set(pair.map((r) => r.model))].sort((x, y) => GROUPS.indexOf(group(x)) - GROUPS.indexOf(group(y)) || x.localeCompare(y))) console.log(tokens(m, priced.filter((r) => r.model === m)));
  for (const g of GROUPS) if (pair.some((r) => group(r.model) === g)) console.log(tokens(`**${g}**`, priced.filter((r) => group(r.model) === g)));
  console.log(tokens("**All**", priced));
  // GreenPT returns the energy each reply took; the other providers do not.
  const wh = (a, cls, names) => sum(pair.filter((r) => r.arm === a && (!names || names.includes(r.name))).flatMap((r) => r.q), (x) => (!cls || x.cls === cls ? x.wms || 0 : 0));
  const energy = (cls, names) => change(wh("raw", cls, names), wh(arm, cls, names));
  if (wh("raw")) console.log(`\nEnergy GreenPT measured: skimmed ${energy("V")}, all questions ${energy()}; by output, all questions: ${Object.keys(set).filter((n) => wh("raw", 0, [n])).map((n) => `${n} ${energy(0, [n])}`).join(", ")}`);
  if (arm === "hook" && live.length < Object.keys(set).length) console.log(`Left alone by the compressor now, runs not counted above: ${Object.keys(set).filter((n) => !live.includes(n)).join(", ")}`);
  console.log(`\nMisses (${wrong.length}):\n${[...new Set(wrong)].map((w) => `${w}${wrong.filter((x) => x === w).length > 1 ? ` ×${wrong.filter((x) => x === w).length}` : ""}`).join("\n")}\n`);
}
