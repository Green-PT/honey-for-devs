#!/usr/bin/env node
// honey — run coding agents on the GreenPT models your API key (coding plan) includes.
//
//   honey login                      save your GreenPT API key (prompted, or piped on stdin)
//   honey use <coding|payg>          switch to your coding plan or pay-as-you-go key
//   honey logout [coding|payg]       forget one key, or all
//   honey check [--json]             coding plan or pay-as-you-go? (key on stdin, else the saved one)
//   honey models                     list models your key can use
//   honey launch claude [args…]      run Claude Code on GreenPT
//   honey launch codex  [args…]      run Codex on GreenPT
//   honey session <claude|codex>     GreenPT in that desktop app until stdin closes (the Mac app runs this)
//   honey restore                    undo a session that was killed before it could
//   honey serve [--port 11435]       run the proxy only, for other agents
//   honey setup <opencode|pi|terminal> [--remove]   point an app at GreenPT, all models
//   honey doctor [--days 30] [--json] what your Claude Code setup carries on every request, and what it costs
//
// Every model the key has is available; the first chat model is the default
// (--model <id> overrides it for one run). GREENPT_API_KEY overrides the saved
// key; GREENPT_BASE_URL overrides https://api.greenpt.ai/v1.
"use strict";

const cp = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const readline = require("readline");
const { createProxy, DEFAULT_BASE } = require("./greenpt-proxy");
const SETUP = require("./greenpt-setup");

const CONFIG = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "honey", "greenpt.json");
const BASE = DEFAULT_BASE;
const WIN = process.platform === "win32";

// Windows: a command is an .exe or an npm .cmd shim, which Node won't start without a
// shell. Returns the file the PATH lookup finds, so `run` can start it.
function findBin(name) {
  if (!WIN || path.isAbsolute(name)) return name;
  const exts = (process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean);
  for (const dir of (process.env.PATH || "").split(path.delimiter).filter(Boolean))
    for (const ext of exts) {
      const f = path.join(dir, name + ext);
      if (fs.statSync(f, { throwIfNoEntry: false })?.isFile()) return f;
    }
  return null;
}

// [file, args, options] that start `bin args` without a shell. An npm shim runs its
// script under this node; any other .cmd goes through cmd.exe, each argument escaped.
const cmdMeta = /([()\][%!^"`<>&|;, *?])/g;
const cmdArg = (a) => `"${String(a).replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, "$1$1")}"`.replace(cmdMeta, "^$1");
function run(bin, args) {
  if (!WIN || !/\.(cmd|bat)$/i.test(bin)) return [bin, args, {}];
  const script = (readText(bin).match(/"%(?:~dp0|dp0%)\\?([^"%]+\.[cm]?js)"/i) || [])[1];
  if (script) return [process.execPath, [path.join(path.dirname(bin), script), ...args], {}];
  const line = [bin.replace(cmdMeta, "^$1"), ...args.map(cmdArg)].join(" ");
  return [process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", `"${line}"`], { windowsVerbatimArguments: true }];
}

const fail = (msg) => {
  throw new Error(msg);
};
const die = (msg) => {
  console.error("honey: " + msg);
  process.exit(1);
};

function load() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG, "utf8"));
  } catch {
    return {};
  }
}

function save(cfg) {
  fs.mkdirSync(path.dirname(CONFIG), { recursive: true, mode: 0o700 });
  fs.writeFileSync(CONFIG, JSON.stringify(cfg, null, 2) + "\n", { mode: 0o600 });
  fs.chmodSync(CONFIG, 0o600);
  if (cfg.key) SETUP.writeKeyFile(cfg.key); // apps set up by `honey setup` read this file
}

// What agents get: the coding families, whatever else a key can use.
// shortcut: by name; revisit if GreenPT's /models starts reporting capabilities.
// Plain models before their compressed variants, newest first: the first is the default,
// and Claude has room for eleven.
const FAMILIES = ["deepseek", "glm", "kimi"];
const family = (id) => FAMILIES.findIndex((f) => id.toLowerCase().startsWith(f));
const variant = (id) => /-(honey|caveman|ponytail)\b/.test(id);
const chatModels = (ids) =>
  ids
    // An id ends up in config files, one of them a shell script: plain names only.
    .filter((id) => /^[\w.:/-]+$/.test(id) && family(id) >= 0 && !/embed|rerank|ocr/i.test(id))
    .sort((a, b) => variant(a) - variant(b) || family(a) - family(b) || b.localeCompare(a, "en", { numeric: true }));

async function listModels(key) {
  const r = await fetch(BASE + "/models", { headers: { authorization: `Bearer ${key}` } }).catch((e) => fail(`cannot reach ${BASE}: ${e.message}`));
  if (r.status === 401 || r.status === 403) fail("GreenPT rejected the API key — run `honey login` again");
  if (!r.ok) fail(`GreenPT /models returned ${r.status}`);
  const models = chatModels((await r.json()).data.map((m) => m.id));
  if (!models.length) fail("this key has no GLM, DeepSeek or Kimi models");
  return models; // the first is the default
}

// Pay-as-you-go completions carry an `x-credits-remaining` header; coding-plan
// completions don't (verified on both key types, 2026-12). One 1-token request
// tells them apart; /v1/models answers identically for both.
async function keyInfo(key) {
  const models = await listModels(key);
  const r = await fetch(BASE + "/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ model: models[0], max_tokens: 1, messages: [{ role: "user", content: "hi" }] }),
  }).catch((e) => fail(`cannot reach ${BASE}: ${e.message}`));
  const credits = r.headers.get("x-credits-remaining");
  // A plan's weekly energy budget: headers on every answer, and in the 402 once it is used up.
  const refusal = (r.status === 402 && (await r.json().catch(() => ({}))).error) || {};
  const field = (name, key) => r.headers.get(`x-energy-budget-${name}`) ?? refusal[key] ?? null;
  const [used, limit] = [field("used-wh", "usedWh"), field("limit-wh", "limitWh")];
  const budget = used !== null && limit > 0 ? { usedWh: Number(used), limitWh: Number(limit), resetsAt: field("resets-at", "resetsAt") } : null;
  if (!r.ok && credits === null && !budget) fail(`GreenPT /chat/completions returned ${r.status}`);
  const base = { models, default: models[0] };
  return credits === null ? { plan: "coding", credits: null, budget, ...base } : { plan: "payg", credits: Number(credits), ...base };
}

const describe = (i) =>
  i.plan === "coding"
    ? `Coding plan · ${i.models.length} models` + (i.budget ? ` · ${Math.floor(Math.max(0, 1 - i.budget.usedWh / i.budget.limitWh) * 100)}% of this week's usage left` : "")
    : `Pay-as-you-go key · ${Math.floor(i.credits).toLocaleString("en-US")} credits left · ${i.models.length} models`;

function ask(question, hidden) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (hidden) rl._writeToOutput = (s) => rl.output.write(s.startsWith(question) ? s : "");
  return new Promise((resolve) => rl.question(question, (a) => (rl.close(), hidden && console.log(), resolve(a.trim()))));
}

async function readKey() {
  if (!process.stdin.isTTY) {
    let s = "";
    for await (const c of process.stdin) s += c;
    return s.trim();
  }
  return ask("GreenPT API key (from your coding plan): ", true);
}

function apiKey() {
  const key = process.env.GREENPT_API_KEY || load().key;
  if (!key) die("no API key — run `honey login` or set GREENPT_API_KEY");
  return key;
}

// Points one app at GreenPT with the key's models; `state` is cfg.restore.
const setupApp = (target, info, state) => ({
  models: info.models.length,
  ...target.setup({ base: BASE, models: info.models, model: info.default, state }),
});

async function pickModel(key, flag) {
  const models = await listModels(key);
  if (flag && !models.includes(flag)) fail(`model "${flag}" not available. Options: ${models.join(", ")}`);
  return { model: flag || models[0], models };
}

function startProxy(opts, port = 0) {
  const server = createProxy(opts);
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

const readText = (f) => {
  try {
    return fs.readFileSync(f, "utf8");
  } catch {
    return "";
  }
};

// Codex's top-level keys end at the first [table].
const tomlHead = (toml) => toml.slice(0, (toml + "\n[").search(/^\[/m));
const tomlLine = (toml, key) => (tomlHead(toml).match(new RegExp(`^${key}\\s*=.*$`, "m")) || [])[0];

// The ChatGPT app's picker shows "ultra" but leaves out "max"; the proxy sends both as max.
const LEVELS = [
  { effort: "none", description: "Answers right away, without thinking first" },
  { effort: "low", description: "Thinks briefly" },
  { effort: "medium", description: "Balances speed and thinking" },
  { effort: "high", description: "Thinks longer, for hard problems" },
  { effort: "xhigh", description: "Thinks much longer" },
  { effort: "max", description: "Thinks as long as it needs; slowest, and uses the most of your plan" },
];

// The /model list for Codex: an entry of the installed version's own catalog (its
// fields differ per version), without what only OpenAI's models do.
function codexCatalog(bin, models, file) {
  const top = file ? "ultra" : "max"; // a session writes its list to `file`, for the ChatGPT app
  const [exe, args, opts] = run(bin, ["debug", "models", "--bundled"]);
  const r = cp.spawnSync(exe, args, { ...opts, encoding: "utf8", maxBuffer: 64e6, timeout: 20000 });
  let all;
  try {
    all = JSON.parse(r.stdout).models;
  } catch {
    return null; // an older Codex: it still runs, with its built-in list
  }
  const base = all.find((m) => !m.tool_mode && !m.use_responses_lite) || all[0];
  if (!base) return null;
  // A level this Codex doesn't know would make it refuse the whole list.
  const known = new Set(["none", "low", "medium", "high", ...all.flatMap((m) => (m.supported_reasoning_levels || []).map((l) => l.effort))]);
  const off = {
    description: "GreenPT", visibility: "list", supported_in_api: true, upgrade: null, availability_nux: null,
    additional_speed_tiers: [], service_tiers: [], supported_reasoning_levels: [], default_reasoning_level: null,
    support_verbosity: false, default_verbosity: null, apply_patch_tool_type: null, supports_search_tool: false,
    use_responses_lite: false, experimental_supported_tools: [], model_messages: null,
    base_instructions: (base.base_instructions || "").replace(/ based on GPT-[\w.]*\w/g, ""),
  };
  const { tool_mode, multi_agent_version, multi_agent_reasoning_effort, comp_hash, ...rest } = base;
  for (const k of Object.keys(rest)) if (k in off) rest[k] = off[k];
  file ||= path.join(fs.mkdtempSync(path.join(os.tmpdir(), "honey-codex-")), "models.json");
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const thinking = (id) => {
    const has = SETUP.levels(id);
    const list = LEVELS.filter((l) => has.includes(l.effort)).map((l) => (l.effort === "max" ? { ...l, effort: top } : l)).filter((l) => known.has(l.effort));
    return { supported_reasoning_levels: list, default_reasoning_level: has.includes("medium") ? "medium" : "high" };
  };
  fs.writeFileSync(file, JSON.stringify({ models: models.map((id, i) => ({ ...rest, ...thinking(id), slug: id, display_name: id, priority: i + 1 })) }));
  return file;
}

// `run` gives one launch its GreenPT settings as env and arguments, so the user's own
// config is never edited. Both agents do save a model picked with /model as the default
// for every session: `model`, `keep` and `put` read that file so launch can undo it.
// One key per kind can be saved, in `keys`; `key` is the one in use.
const KINDS = { coding: "coding plan", payg: "pay-as-you-go" };

// Older versions saved one key without its kind.
async function savedKeys(cfg, adding) {
  if (cfg.keys || !cfg.key) return { ...cfg.keys };
  try {
    return { [(await keyInfo(cfg.key)).plan]: cfg.key };
  } catch (e) {
    return /rejected/.test(e.message) ? {} : { [adding === "coding" ? "payg" : "coding"]: cfg.key };
  }
}

// Makes `key` the one in use: set-up apps get its models, running sessions pick it up.
function activate(cfg, key, info) {
  cfg.key = key;
  SETUP.writeKeyFile(key); // before the apps: Terminal on Windows copies it while setting up
  const updated = [];
  for (const [app, target] of Object.entries(SETUP.APPS)) {
    if (!target.active(cfg.restore)) continue;
    try {
      setupApp(target, info, cfg.restore);
      updated.push(app);
    } catch (e) {
      console.error(`honey: ${app} keeps its old model list: ${e.message}`);
    }
  }
  save(cfg);
  if (updated.length) console.log(`Updated: ${updated.join(", ")}.`);
}

const AGENTS = {
  claude: {
    bins: ["claude"],
    install: WIN ? "irm https://claude.ai/install.ps1 | iex" : "curl -fsSL https://claude.ai/install.sh | bash",
    config: () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "settings.json"),
    model: (text) => (text ? JSON.parse(text).model : undefined),
    keep: (text) => ({ model: text ? JSON.parse(text).model : undefined }),
    put: (text, { model }) => JSON.stringify({ ...JSON.parse(text), model }, null, 2) + "\n",
    run: (url, token, model, models) => ({
      env: {
        ANTHROPIC_BASE_URL: url,
        ANTHROPIC_AUTH_TOKEN: token,
        ANTHROPIC_API_KEY: "",
        ANTHROPIC_MODEL: model,
        ANTHROPIC_DEFAULT_OPUS_MODEL: model,
        ANTHROPIC_DEFAULT_SONNET_MODEL: model,
        ANTHROPIC_DEFAULT_HAIKU_MODEL: model,
        CLAUDE_CODE_SUBAGENT_MODEL: model,
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
      },
      args: ["--settings", JSON.stringify({
        modelPicker: { replaceBuiltInOptions: true, options: models.map((id) => ({ model: id, label: id, description: "GreenPT" })) },
      })],
    }),
  },
  codex: {
    // The ChatGPT app ships a Codex too, for when the one on PATH is missing or broken.
    // On Windows it is the Store package's own, in a versioned folder nobody may list.
    bins: ["codex", WIN ? () => storeApp("OpenAI.Codex", "app/resources/codex.exe") : "/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex"],
    install: "npm install -g @openai/codex",
    config: () => path.join(process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), "config.toml"),
    model: (text) => ((tomlLine(text, "model") || "").match(/=\s*["'](.*?)["']/) || [])[1],
    keep: (text) => ({ model: tomlLine(text, "model"), model_reasoning_effort: tomlLine(text, "model_reasoning_effort") }),
    put: (text, kept) => {
      let head = tomlHead(text);
      const tables = text.slice(head.length);
      for (const key of ["model", "model_reasoning_effort"]) {
        head = head.replace(new RegExp(`^${key}\\s*=.*\\n?`, "m"), () => (kept[key] ? kept[key] + "\n" : ""));
        if (kept[key] && !tomlLine(head, key)) head = kept[key] + "\n" + head;
      }
      return head + tables;
    },
    run: (url, token, model, models, bin) => {
      const catalog = codexCatalog(bin, models);
      return {
        env: { HONEY_GREENPT_TOKEN: token },
        args: [
          "-c", 'model_provider="greenpt"',
          "-c", `model_providers.greenpt={ name = "GreenPT", base_url = "${url}/v1", env_key = "HONEY_GREENPT_TOKEN", wire_api = "responses" }`,
          ...(catalog ? ["-c", `model_catalog_json=${JSON.stringify(catalog)}`] : []),
          "-m", model,
        ],
        clean: () => catalog && fs.rmSync(path.dirname(catalog), { recursive: true, force: true }),
      };
    },
  },
};

// A file inside an installed Store (MSIX) package, found through the package's install
// location: WindowsApps can't be listed, but its files can be run by full path.
function storeApp(pkg, rel) {
  const r = cp.spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `(Get-AppxPackage -Name '${pkg}').InstallLocation`], { encoding: "utf8", timeout: 20000 });
  const dir = (r.stdout || "").trim().split(/\r?\n/)[0];
  return dir ? path.join(dir, rel) : null;
}

function agentBin(name) {
  const works = (b) => {
    const [file, args, opts] = run(b, ["--version"]);
    return cp.spawnSync(file, args, { ...opts, stdio: "ignore", timeout: 20000 }).status === 0;
  };
  // In order, and lazily: a later candidate may cost a process to find.
  for (const b of AGENTS[name].bins) {
    const bin = typeof b === "function" ? b() : findBin(b);
    if (bin && works(bin)) return bin;
  }
  return die(`${name} is not installed, or its install is broken. Install it again: ${AGENTS[name].install}`);
}

// Returns the undo for a model picked during this launch. What the user had is saved
// first, so the next launch can still undo it if this one is killed outright.
function keepModel(name, models) {
  const { config, model, keep, put } = AGENTS[name];
  const file = config();
  const picked = (text) => models.includes(model(text));
  try {
    const before = readText(file);
    if (!picked(before)) {
      const cfg = load();
      save({ ...cfg, launch: { ...cfg.launch, [name]: keep(before) } });
    }
  } catch (e) {
    console.error(`honey: could not read ${file}: ${e.message}`);
    return () => {};
  }
  return () => {
    try {
      const now = readText(file);
      if (picked(now)) fs.writeFileSync(file, put(now, (load().launch || {})[name] || {}));
    } catch (e) {
      console.error(`honey: could not restore your model in ${file}: ${e.message}`);
    }
  };
}

// The Codex app has no launch arguments: it reads ~/.codex/config.toml. A session points
// that file at GreenPT and puts back exactly what it replaced, keeping whatever else
// Codex wrote meanwhile. An active session is recognised by its provider.
const CODEX_KEYS = ["model", "model_reasoning_effort", "model_provider", "model_catalog_json"];
const CODEX_TABLE = /^\[model_providers\.greenpt\][^\n]*\n(?:(?!\[)[^\n]*\n?)*/m;
const codexActive = (text) => /["']greenpt["']/.test(tomlLine(text, "model_provider") || "") && /experimental_bearer_token/.test((text.match(CODEX_TABLE) || [""])[0]);

function codexSwap(text, lines, table) {
  let head = tomlHead(text);
  let rest = text.slice(head.length).replace(CODEX_TABLE, "");
  for (const key of CODEX_KEYS) head = head.replace(new RegExp(`^${key}\\s*=.*\\n?`, "m"), "");
  head = CODEX_KEYS.filter((k) => lines[k]).map((k) => lines[k] + "\n").join("") + head;
  if (table) rest = rest.replace(/\n*$/, rest ? "\n\n" : "") + table;
  return head + rest;
}

function codexBegin({ url, token, model, catalog }) {
  const file = AGENTS.codex.config();
  codexEnd(); // a session that was killed: start from the user's own setup
  const text = readText(file);
  const own = Object.fromEntries(CODEX_KEYS.map((k) => [k, tomlLine(text, k)]));
  const cfg = load();
  save({ ...cfg, session: { ...cfg.session, codex: { ...own, table: (text.match(CODEX_TABLE) || [])[0], pid: process.pid } } });
  if (text && !fs.existsSync(file + ".honey-backup")) fs.copyFileSync(file, file + ".honey-backup");
  const q = JSON.stringify;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file)) fs.chmodSync(file, 0o600); // it gets the session's token, and `mode` below is for a new file
  fs.writeFileSync(file, codexSwap(text, {
    model: `model = ${q(model)}`,
    model_provider: 'model_provider = "greenpt"',
    model_catalog_json: catalog && `model_catalog_json = ${q(catalog)}`,
  }, `[model_providers.greenpt]\nname = "GreenPT"\nbase_url = ${q(url + "/v1")}\nwire_api = "responses"\nexperimental_bearer_token = ${q(token)}\n`), { mode: 0o600 });
}

// With a token, only undoes the session that wrote it: a newer one may have taken over.
function codexEnd(token) {
  const file = AGENTS.codex.config();
  const text = readText(file);
  if (!codexActive(text) || (token && !text.includes(token))) return false;
  const own = forget("codex");
  fs.writeFileSync(file, codexSwap(text, own, own.table).replace(/\n{3,}/g, "\n\n"));
  return true;
}

// What a session replaced, taken out of our own record.
function forget(agent) {
  const { [agent]: own = {}, ...session } = load().session || {};
  save({ ...load(), session });
  return own;
}

// Claude Desktop reads its gateway mode from a profile folder of its own (documented at
// claude.com/docs/third-party/claude-desktop): a library of configurations, the applied
// one, and the mode to start in. The session adds one configuration and removes it again.
// The mode only has to be set while the app starts; the user's normal Claude stays normal.
const CLAUDE_ID = "9ee47a0c-5b1d-4c0e-9d5e-67726e707400";
const claudeDir = () =>
  WIN
    ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "Claude-3p")
    : path.join(os.homedir(), "Library", "Application Support", "Claude-3p");
const claudeFiles = () => ({ entry: path.join(claudeDir(), "configLibrary", CLAUDE_ID + ".json"), meta: path.join(claudeDir(), "configLibrary", "_meta.json"), app: path.join(claudeDir(), "claude_desktop_config.json") });
const readObject = (f) => JSON.parse(readText(f) || "{}");
const writeObject = (f, o) => fs.writeFileSync(f, JSON.stringify(o, null, 2) + "\n", { mode: 0o600 });

// Claude accepts only its own model names, so each GreenPT model takes one as its id and
// shows its real name as the label. All of these offer reasoning levels; the oldest names
// come first, since one a user's Claude doesn't know makes it refuse the whole list.
// shortcut: eleven slots, the rest are left out; add names if a key has more models.
const CLAUDE_SLOTS = ["opus-5", "sonnet-5", "fable-5", "opus-4-8", "sonnet-4-6", "opus-4-7", "opus-4-6", "fable-5-1", "opus-5-5", "sonnet-5-5", "fable-5-2"].map((n) => ["claude-" + n, n.split("-")[0]]);
const claudeSlots = (models) => models.slice(0, CLAUDE_SLOTS.length).map((id, i) => ({ id, name: CLAUDE_SLOTS[i][0], tier: CLAUDE_SLOTS[i][1], first: CLAUDE_SLOTS.findIndex((s) => s[1] === CLAUDE_SLOTS[i][1]) === i }));

function claudeBegin({ url, token, slots }) {
  const f = claudeFiles();
  claudeEnd();
  fs.mkdirSync(path.dirname(f.entry), { recursive: true });
  const meta = readObject(f.meta);
  const app = readObject(f.app);
  save({ ...load(), session: { ...load().session, claude: { appliedId: meta.appliedId, mode: app.deploymentMode, pid: process.pid } } });
  writeObject(f.entry, {
    inferenceProvider: "gateway",
    inferenceGatewayBaseUrl: url,
    inferenceGatewayApiKey: token,
    inferenceGatewayAuthScheme: "bearer",
    modelDiscoveryEnabled: false,
    inferenceModels: slots.map((s) => ({ name: s.name, labelOverride: s.id, anthropicFamilyTier: s.tier, isFamilyDefault: s.first })),
  });
  writeObject(f.meta, { ...meta, entries: [...(meta.entries || []), { id: CLAUDE_ID, name: "GreenPT Code" }], appliedId: CLAUDE_ID });
  writeObject(f.app, { ...app, deploymentMode: "3p" });
}

// Once the GreenPT window is up, the next Claude the user opens is their normal one again.
// The running app writes its mode back now and then, so this keeps being checked.
function claudeOpened() {
  const f = claudeFiles();
  const own = (load().session || {}).claude || {};
  const mode = own.mode || "1p";
  const back = () => {
    try {
      const [meta, app] = [readObject(f.meta), readObject(f.app)];
      if (meta.appliedId !== own.appliedId) writeObject(f.meta, { ...meta, appliedId: own.appliedId });
      if (app.deploymentMode !== mode) writeObject(f.app, { ...app, deploymentMode: mode });
    } catch {} // caught mid-write: the next check sees the whole file
  };
  back();
  setInterval(back, 2000).unref();
}

// With a url, only undoes the session that wrote it. Not by token: Claude saves the key
// back encrypted.
function claudeEnd(url) {
  const f = claudeFiles();
  const entry = readText(f.entry);
  if (!entry || (url && !entry.includes(url))) return false;
  const own = forget("claude");
  const meta = readObject(f.meta);
  writeObject(f.meta, { ...meta, entries: (meta.entries || []).filter((e) => e.id !== CLAUDE_ID), appliedId: meta.appliedId === CLAUDE_ID ? own.appliedId : meta.appliedId });
  writeObject(f.app, { ...readObject(f.app), deploymentMode: own.mode });
  fs.rmSync(f.entry);
  return true;
}

async function main() {
  const argv = process.argv.slice(2);
  const flag = (name) => {
    const i = argv.indexOf(name);
    return i < 0 ? undefined : argv.splice(i, 2)[1];
  };
  const cmd = argv.shift();

  if (cmd === "login") {
    const key = await readKey();
    if (!key) die("no key given");
    const info = await keyInfo(key);
    const cfg = { restore: {}, ...load() };
    cfg.keys = { ...(await savedKeys(cfg, info.plan)), [info.plan]: key };
    console.log(`${describe(info)}. Saved to ${CONFIG}.\nModels: ${info.models.join(", ")}`);
    activate(cfg, key, info);
  } else if (cmd === "use") {
    const kind = argv.shift();
    if (!KINDS[kind]) die("usage: honey use <coding|payg>");
    const cfg = { restore: {}, ...load() };
    cfg.keys = await savedKeys(cfg);
    const key = cfg.keys[kind];
    if (!key) die(`no ${KINDS[kind]} key saved — run \`honey login\``);
    const info = await keyInfo(key);
    activate(cfg, key, info);
    console.log(`Using your ${KINDS[kind]} key. ${describe(info)}.`);
  } else if (cmd === "check") {
    const info = await keyInfo(process.stdin.isTTY ? apiKey() : await readKey());
    console.log(argv.includes("--json") ? JSON.stringify(info) : describe(info));
  } else if (cmd === "logout") {
    const kind = argv.shift();
    if (kind) {
      if (!KINDS[kind]) die("usage: honey logout [coding|payg]");
      const cfg = { restore: {}, ...load() };
      cfg.keys = await savedKeys(cfg);
      const gone = cfg.keys[kind];
      if (!gone) die(`no ${KINDS[kind]} key saved`);
      delete cfg.keys[kind];
      const [left] = Object.values(cfg.keys);
      if (left) {
        if (cfg.key === gone) activate(cfg, left, await keyInfo(left));
        else save(cfg);
        return console.log(`Removed your ${KINDS[kind]} key.`);
      }
    }
    // Set-up apps read the key file, so undo their setup before deleting it.
    const { key, keys, ...rest } = load();
    const state = (rest.restore ||= {});
    const removed = [];
    for (const [app, target] of Object.entries(SETUP.APPS)) {
      try {
        if (!target.remove({ state }).unchanged) removed.push(app);
      } catch (e) {
        save({ ...rest, ...(key && { key }), ...(keys && { keys }) });
        die(`could not undo the ${app} setup, so the key was kept: ${e.message}`);
      }
    }
    save(rest);
    fs.rmSync(SETUP.KEY_FILE(), { force: true });
    console.log(key ? "Key removed." : "No key was saved.");
    if (removed.length) console.log(`GreenPT removed from: ${removed.join(", ")}.`);
  } else if (cmd === "doctor") {
    await require("./doctor").main(argv);
  } else if (cmd === "models") {
    const models = await listModels(apiKey());
    for (const m of models) console.log((m === models[0] ? "* " : "  ") + m);
  } else if (cmd === "launch") {
    const agent = argv.shift();
    if (!AGENTS[agent]) die(`usage: honey launch <${Object.keys(AGENTS).join("|")}> [--model id] [args…]`);
    const key = apiKey();
    const { model, models } = await pickModel(key, flag("--model"));
    const bin = agentBin(agent);
    const token = crypto.randomBytes(24).toString("hex");
    const server = await startProxy({ key, token, model, models, base: BASE });
    const url = `http://127.0.0.1:${server.address().port}`;
    const { env, args, clean } = AGENTS[agent].run(url, token, model, models, bin);
    const restore = keepModel(agent, models);
    process.on("exit", () => {
      restore();
      if (clean) clean();
    });
    console.error(`honey: ${agent} → GreenPT ${model}`);
    const [file, all, opts] = run(bin, [...args, ...argv]);
    const child = cp.spawn(file, all, { ...opts, stdio: "inherit", env: { ...process.env, ...env } });
    process.on("SIGINT", () => {}); // the agent owns Ctrl-C
    for (const sig of ["SIGHUP", "SIGTERM"]) process.on(sig, () => child.kill(sig)); // a closed window restores too
    child.on("error", (e) => die(e.message));
    child.on("exit", (code, sig) => {
      server.close();
      console.error(`honey: ${agent} stopped. Started on its own, it uses your normal setup.`);
      process.exit(sig ? 1 : code);
    });
  } else if (cmd === "session") {
    const agent = argv.shift();
    if (!AGENTS[agent]) die("usage: honey session <claude|codex>");
    const key = apiKey();
    const { model, models } = await pickModel(key, flag("--model"));
    const chat = [model, ...models.filter((m) => m !== model)]; // the first is the default
    const slots = claudeSlots(chat);
    const token = crypto.randomBytes(24).toString("hex");
    const aliases = agent === "claude" ? Object.fromEntries(slots.map((s) => [s.name, s.id])) : {};
    // Follows `honey use`: the next request is on the key in use, and on its default
    // model when it doesn't have the one the agent asks for.
    const now = { key, token, model, models, aliases, base: BASE };
    const current = async () => {
      const saved = !process.env.GREENPT_API_KEY && load().key;
      if (saved && saved !== now.key) Object.assign(now, await pickModel(saved), { key: saved });
      return now;
    };
    const server = await startProxy(Object.assign(current, { token }));
    const url = `http://127.0.0.1:${server.address().port}`;
    process.on("exit", () => (agent === "claude" ? claudeEnd(url) : codexEnd(token)));
    for (const sig of ["SIGHUP", "SIGTERM", "SIGINT"]) process.on(sig, () => process.exit(0));
    // Whoever started this holds stdin open; when they quit or crash it closes.
    process.stdin.on("end", () => process.exit(0)).on("error", () => process.exit(0)).resume();
    if (agent === "claude") {
      claudeBegin({ url, token, slots });
      process.stdin.once("data", claudeOpened);
    } else {
      const catalog = codexCatalog(agentBin(agent), chat, path.join(path.dirname(CONFIG), "codex-models.json"));
      codexBegin({ url, token, model, catalog });
    }
    console.log(JSON.stringify({ ready: agent, model, models }));
  } else if (cmd === "restore") {
    // Its session still runs when the process is there and answers. Not on an answer alone:
    // after a crash another program can have the port. 1.5.0 and older saved no pid.
    const running = (pid) => {
      try {
        return process.kill(pid, 0);
      } catch {
        return false; // gone, or another user's
      }
    };
    const alive = (agent, url) => {
      const { pid } = (load().session || {})[agent] || {};
      return url && (!pid || running(pid)) && fetch(url, { signal: AbortSignal.timeout(2000) }).then(() => true, () => false);
    };
    const codex = (readText(AGENTS.codex.config()).match(CODEX_TABLE) || [""])[0].match(/base_url = "(.*?)"/);
    if (!(await alive("codex", codex && codex[1])) && codexEnd()) console.log("codex is back on your own setup.");
    if (!(await alive("claude", readObject(claudeFiles().entry).inferenceGatewayBaseUrl)) && claudeEnd()) console.log("claude is back on your own setup.");
  } else if (cmd === "setup") {
    const app = argv.shift();
    const target = SETUP.APPS[app];
    if (!target) die(`usage: honey setup <${Object.keys(SETUP.APPS).join("|")}> [--remove] [--json]`);
    const remove = argv.includes("--remove");
    const cfg = load();
    const state = (cfg.restore ||= {});
    const key = remove ? null : apiKey();
    const info = remove ? null : await keyInfo(key);
    let res;
    try {
      if (key) SETUP.writeKeyFile(key);
      res = remove ? { models: 0, ...target.remove({ state }) } : setupApp(target, info, state);
    } catch (e) {
      die(e.message);
    }
    save(cfg);
    if (key) SETUP.writeKeyFile(key); // after save(): GREENPT_API_KEY wins over the saved key
    if (argv.includes("--json")) console.log(JSON.stringify({ app, removed: remove, ...res }));
    else {
      if (res.unchanged) return console.log(`${app}: Honey had not set it up; nothing changed.`);
      console.log(remove ? `${app}: GreenPT removed from ${res.file}.` : `${app}: GreenPT set up with ${res.models} models in ${res.file}.`);
      if (res.note) console.log(`Note: ${res.note}.`);
      if (res.restart) console.log(`Restart ${res.restart} to apply.`);
    }
  } else if (cmd === "serve") {
    const port = Number(flag("--port") || 11435);
    const key = apiKey();
    const { model, models } = await pickModel(key, flag("--model"));
    const token = process.env.HONEY_PROXY_TOKEN || crypto.randomBytes(24).toString("hex");
    await startProxy({ key, token, model, models, base: BASE }, port).catch((e) => die(e.message));
    const url = `http://127.0.0.1:${port}`;
    console.log(`GreenPT proxy on ${url} (default model ${model}). Point an agent at it:\n`);
    console.log(`  Anthropic API:  ANTHROPIC_BASE_URL=${url}  ANTHROPIC_AUTH_TOKEN=${token}`);
    console.log(`  Responses API:  base_url=${url}/v1  api key=${token}`);
  } else {
    console.log(fs.readFileSync(__filename, "utf8").split("\n").slice(1, 19).map((l) => l.replace(/^\/\/ ?/, "")).join("\n"));
    process.exit(cmd && cmd !== "help" && cmd !== "--help" ? 1 : 0);
  }
}

main().catch((e) => die(e.message));
