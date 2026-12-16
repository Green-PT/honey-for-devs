"use strict";
// `honey setup <app>`: point an agent app at GreenPT with every model the key
// has. Apps never get a copy of the key: each one reads ~/.config/honey/greenpt.key
// (mode 600), so `honey login` with a new key updates them all. A config file is
// backed up once (<file>.honey-backup) before Honey first changes it.

const fs = require("fs");
const os = require("os");
const path = require("path");

const home = () => process.env.HOME || os.homedir();
const xdg = () => process.env.XDG_CONFIG_HOME || path.join(home(), ".config");
const tilde = (p) => (p.startsWith(home()) ? "~" + p.slice(home().length) : p);
const KEY_FILE = () => path.join(xdg(), "honey", "greenpt.key");
const MARK = ["# >>> honey greenpt >>>", "# <<< honey greenpt <<<"];

// JSONC → JSON: drops // and /* */ comments outside strings, and trailing commas.
function parseJsonc(src) {
  try {
    return { json: JSON.parse(src), comments: false };
  } catch {}
  let out = "";
  for (let i = 0, str = false; i < src.length; i++) {
    const c = src[i];
    if (str) {
      out += c;
      if (c === "\\") out += src[++i];
      else if (c === '"') str = false;
    } else if (c === '"') (str = true), (out += c);
    else if (c === "/" && src[i + 1] === "/") while (i < src.length && src[i] !== "\n") i++;
    else if (c === "/" && src[i + 1] === "*") (i = src.indexOf("*/", i + 2) + 1) || (i = src.length);
    else out += c;
  }
  return { json: JSON.parse(out.replace(/,(\s*[}\]])/g, "$1")), comments: true };
}

function readJson(file, fallback) {
  if (!fs.existsSync(file)) return { json: fallback, comments: false };
  try {
    return parseJsonc(fs.readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`${tilde(file)} is not valid JSON (${e.message}); fix it and run setup again`);
  }
}

function writeJson(file, json) {
  if (fs.existsSync(file) && !fs.existsSync(file + ".honey-backup")) fs.copyFileSync(file, file + ".honey-backup");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(json, null, 2) + "\n");
}

function writeKeyFile(key) {
  fs.mkdirSync(path.dirname(KEY_FILE()), { recursive: true, mode: 0o700 });
  fs.writeFileSync(KEY_FILE(), key + "\n", { mode: 0o600 });
  fs.chmodSync(KEY_FILE(), 0o600);
}

// Each app: setup(ctx) → { file, note?, restart? } and remove(ctx) → { file }.
// ctx = { base, models, model, state } — `state` keeps the values setup replaced, so
// remove() puts them back. It lives in ~/.config/honey/greenpt.json (mode 600)
// because a replaced value can be the user's own key. First setup wins: re-running
// setup never overwrites what it saved.
const APPS = {
  opencode: {
    // OpenCode merges opencode.json then opencode.jsonc; the .jsonc wins, so write there when it exists.
    file() {
      const dir = path.join(xdg(), "opencode");
      const jsonc = path.join(dir, "opencode.jsonc");
      return fs.existsSync(jsonc) ? jsonc : path.join(dir, "opencode.json");
    },
    setup({ base, models, model, state }) {
      const file = this.file();
      const { json: cfg, comments } = readJson(file, { $schema: "https://opencode.ai/config.json" });
      const g = ((cfg.provider ||= {}).greenpt ||= {});
      if (!("opencode" in state))
        state.opencode = {
          model: cfg.model ?? null, npm: g.npm ?? null, name: g.name ?? null, whitelist: g.whitelist ?? null,
          apiKey: g.options?.apiKey ?? null, baseURL: g.options?.baseURL ?? null, added: [],
        };
      g.npm ||= "@ai-sdk/openai-compatible";
      g.name ||= "GreenPT";
      g.options = { ...g.options, baseURL: base, apiKey: `{file:${tilde(KEY_FILE())}}` };
      g.models ||= {};
      for (const m of models) {
        if (g.models[m]) continue;
        g.models[m] = { name: m, tool_call: true };
        state.opencode.added.push(m);
      }
      g.whitelist = models; // exactly the key's models, whatever else the catalog lists
      const active = cfg.model || "";
      if (!(active.startsWith("greenpt/") && models.includes(active.slice(8)))) cfg.model = `greenpt/${model}`;
      writeJson(file, cfg);
      return { file, note: comments ? `comments in ${path.basename(file)} were dropped; original at ${tilde(file)}.honey-backup` : undefined, restart: "OpenCode" };
    },
    remove({ state }) {
      const file = this.file();
      if (!state.opencode) return { file, unchanged: true }; // Honey never set it up: leave the file alone
      const { json: cfg } = readJson(file, {});
      const g = cfg.provider && cfg.provider.greenpt;
      const prev = state.opencode;
      if (g && prev) {
        const put = (o, k, v) => (v === null ? delete o[k] : (o[k] = v));
        for (const k of ["npm", "name", "whitelist"]) put(g, k, prev[k]);
        for (const k of ["apiKey", "baseURL"]) put((g.options ||= {}), k, prev[k]);
        put(cfg, "model", prev.model);
        for (const m of prev.added || []) delete g.models?.[m];
      }
      delete state.opencode;
      writeJson(file, cfg);
      return { file, restart: "OpenCode" };
    },
  },

  pi: {
    dir: () => process.env.PI_CODING_AGENT_DIR || path.join(home(), ".pi", "agent"),
    setup({ base, models, model, state }) {
      const file = path.join(this.dir(), "models.json");
      const { json: cfg } = readJson(file, {});
      const prev = (cfg.providers ||= {}).greenpt || {};
      if (!("piProvider" in state)) state.piProvider = cfg.providers.greenpt ?? null;
      const byId = Object.fromEntries((prev.models || []).map((m) => [m.id, m]));
      cfg.providers.greenpt = {
        ...prev,
        baseUrl: base,
        api: "openai-completions",
        apiKey: `!cat ${tilde(KEY_FILE())}`,
        models: models.map((id) => byId[id] || { id }),
      };
      writeJson(file, cfg);
      const sfile = path.join(this.dir(), "settings.json");
      const { json: s } = readJson(sfile, {});
      state.piDefault ||= { provider: s.defaultProvider ?? null, model: s.defaultModel ?? null };
      Object.assign(s, { defaultProvider: "greenpt", defaultModel: model });
      writeJson(sfile, s);
      return { file }; // pi re-reads models.json on every /model: no restart
    },
    remove({ state }) {
      const file = path.join(this.dir(), "models.json");
      if (!("piProvider" in state) && !state.piDefault) return { file, unchanged: true };
      const { json: cfg } = readJson(file, {});
      if (cfg.providers && "piProvider" in state) {
        state.piProvider === null ? delete cfg.providers.greenpt : (cfg.providers.greenpt = state.piProvider);
        delete state.piProvider;
      }
      writeJson(file, cfg);
      const sfile = path.join(this.dir(), "settings.json");
      if (state.piDefault && fs.existsSync(sfile)) {
        const { json: s } = readJson(sfile, {});
        for (const [k, v] of [["defaultProvider", state.piDefault.provider], ["defaultModel", state.piDefault.model]])
          v === null ? delete s[k] : (s[k] = v);
        writeJson(sfile, s);
        delete state.piDefault;
      }
      return { file };
    },
  },

  // New zsh shells export OPENAI_BASE_URL / OPENAI_API_KEY for GreenPT.
  terminal: {
    rc: () => path.join(process.env.ZDOTDIR || home(), ".zshrc"),
    env: () => path.join(xdg(), "honey", "greenpt.env"),
    setup({ base, model }) {
      fs.mkdirSync(path.dirname(this.env()), { recursive: true, mode: 0o700 });
      fs.writeFileSync(
        this.env(),
        `# Written by honey setup terminal. Remove with: honey setup terminal --remove\n` +
          `export OPENAI_BASE_URL=${base}\nexport OPENAI_API_KEY="$(cat ${tilde(KEY_FILE())})"\nexport OPENAI_MODEL=${model}\n`,
      );
      const rc = this.rc();
      const src = fs.existsSync(rc) ? fs.readFileSync(rc, "utf8") : "";
      if (!src.includes(MARK[0])) {
        if (src && !fs.existsSync(rc + ".honey-backup")) fs.copyFileSync(rc, rc + ".honey-backup");
        fs.appendFileSync(rc, `\n${MARK[0]}\n[ -f ${tilde(this.env())} ] && source ${tilde(this.env())}\n${MARK[1]}\n`);
      }
      return { file: rc, note: "open a new terminal tab to pick it up" };
    },
    remove() {
      const rc = this.rc();
      if (fs.existsSync(rc)) {
        const src = fs.readFileSync(rc, "utf8");
        const a = src.indexOf(MARK[0]);
        const b = src.indexOf(MARK[1]);
        if (a >= 0 && b > a) fs.writeFileSync(rc, src.slice(0, a).replace(/\n$/, "") + src.slice(b + MARK[1].length + 1));
      }
      fs.rmSync(this.env(), { force: true });
      return { file: rc };
    },
  },
};

module.exports = { APPS, parseJsonc, writeKeyFile, KEY_FILE };
