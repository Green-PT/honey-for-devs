#!/usr/bin/env node
// honey — run coding agents on the GreenPT models your API key (coding plan) includes.
//
//   honey login                      save your GreenPT API key (prompted, or piped on stdin)
//   honey logout                     forget the saved key
//   honey check [--json]             coding plan or pay-as-you-go? (key on stdin, else the saved one)
//   honey models                     list models your key can use
//   honey launch claude [args…]      run Claude Code on GreenPT
//   honey launch codex  [args…]      run Codex on GreenPT
//   honey serve [--port 11435]       run the proxy only, for other agents
//
// Options: --model <id> picks the model (remembered). GREENPT_API_KEY overrides
// the saved key; GREENPT_BASE_URL overrides https://api.greenpt.ai/v1.
"use strict";

const cp = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const readline = require("readline");
const { createProxy, DEFAULT_BASE } = require("./greenpt-proxy");

const CONFIG = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "honey", "greenpt.json");
const BASE = DEFAULT_BASE;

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
}

async function listModels(key) {
  const r = await fetch(BASE + "/models", { headers: { authorization: `Bearer ${key}` } }).catch((e) => die(`cannot reach ${BASE}: ${e.message}`));
  if (r.status === 401 || r.status === 403) die("GreenPT rejected the API key — run `honey login` again");
  if (!r.ok) die(`GreenPT /models returned ${r.status}`);
  return (await r.json()).data.map((m) => m.id);
}

// shortcut: name-based; embedding/rerank/speech models can't drive an agent.
// Revisit if GreenPT's /models starts reporting capabilities.
const NOT_CHAT = /bge|embed|rerank|whisper|tts|guard/i;
const defaultModel = (models) => models.find((m) => !NOT_CHAT.test(m)) || models[0];

// Pay-as-you-go completions carry an `x-credits-remaining` header; coding-plan
// completions don't (verified on both key types, 2026-12). One 1-token request
// tells them apart; /v1/models answers identically for both.
async function keyInfo(key) {
  const models = await listModels(key);
  if (!models.length) die("your key has no models available");
  const r = await fetch(BASE + "/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ model: defaultModel(models), max_tokens: 1, messages: [{ role: "user", content: "hi" }] }),
  }).catch((e) => die(`cannot reach ${BASE}: ${e.message}`));
  const credits = r.headers.get("x-credits-remaining");
  if (!r.ok && credits === null) die(`GreenPT /chat/completions returned ${r.status}`);
  const base = { models, default: defaultModel(models) };
  return credits === null ? { plan: "coding", credits: null, ...base } : { plan: "payg", credits: Number(credits), ...base };
}

const describe = (i) =>
  i.plan === "coding"
    ? `Coding plan · ${i.models.length} models`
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

async function pickModel(key, flag) {
  const cfg = load();
  const models = await listModels(key);
  if (!models.length) die("your key has no models available");
  let model = flag || cfg.model;
  if (model && !models.includes(model)) {
    if (flag) die(`model "${flag}" not available. Options: ${models.join(", ")}`);
    model = null;
  }
  if (!model && process.stdin.isTTY && models.length > 1) {
    models.forEach((m, i) => console.log(`  ${i + 1}. ${m}`));
    const n = Number(await ask(`Model [1-${models.length}, default 1]: `)) || 1;
    model = models[Math.min(Math.max(n, 1), models.length) - 1];
  }
  model = model || defaultModel(models);
  if (model !== cfg.model && !process.env.GREENPT_API_KEY) save({ ...load(), model });
  return { model, models };
}

function startProxy(opts, port = 0) {
  const server = createProxy(opts);
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

const AGENTS = {
  claude: (url, token, model) => ({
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
    args: [],
  }),
  codex: (url, token, model) => ({
    env: { HONEY_GREENPT_TOKEN: token },
    args: [
      "-c", 'model_provider="greenpt"',
      "-c", `model_providers.greenpt={ name = "GreenPT", base_url = "${url}/v1", env_key = "HONEY_GREENPT_TOKEN", wire_api = "responses" }`,
      "-m", model,
    ],
  }),
};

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
    save({ ...load(), key });
    console.log(`${describe(info)}. Saved to ${CONFIG}.\nModels: ${info.models.join(", ")}`);
  } else if (cmd === "check") {
    const info = await keyInfo(process.stdin.isTTY ? apiKey() : await readKey());
    console.log(argv.includes("--json") ? JSON.stringify(info) : describe(info));
  } else if (cmd === "logout") {
    const { key, ...rest } = load();
    save(rest);
    console.log(key ? "Key removed." : "No key was saved.");
  } else if (cmd === "models") {
    const cfg = load();
    for (const m of await listModels(apiKey())) console.log((m === cfg.model ? "* " : "  ") + m);
  } else if (cmd === "launch") {
    const agent = argv.shift();
    if (!AGENTS[agent]) die(`usage: honey launch <${Object.keys(AGENTS).join("|")}> [--model id] [args…]`);
    const key = apiKey();
    const { model, models } = await pickModel(key, flag("--model"));
    const token = crypto.randomBytes(24).toString("hex");
    const server = await startProxy({ key, token, model, models, base: BASE });
    const url = `http://127.0.0.1:${server.address().port}`;
    const { env, args } = AGENTS[agent](url, token, model);
    console.error(`honey: ${agent} → GreenPT ${model}`);
    const child = cp.spawn(agent, [...args, ...argv], { stdio: "inherit", env: { ...process.env, ...env } });
    process.on("SIGINT", () => {}); // the agent owns Ctrl-C
    child.on("error", (e) => die(e.code === "ENOENT" ? `${agent} is not installed or not on PATH` : e.message));
    child.on("exit", (code, sig) => {
      server.close();
      process.exit(sig ? 1 : code);
    });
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
    console.log(fs.readFileSync(__filename, "utf8").split("\n").slice(1, 13).map((l) => l.replace(/^\/\/ ?/, "")).join("\n"));
    process.exit(cmd && cmd !== "help" && cmd !== "--help" ? 1 : 0);
  }
}

main().catch((e) => die(e.message));
