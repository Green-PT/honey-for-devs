"use strict";
// `honey setup <app>`: point an agent app at GreenPT with every model the key
// has. Apps never get a copy of the key: each one reads ~/.config/honey/greenpt.key
// (mode 600), so `honey login` with a new key updates them all. A config file is
// backed up once (<file>.honey-backup) before Honey first changes it.

const cp = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const WIN = process.platform === "win32";
const home = () => process.env.HOME || os.homedir();
const xdg = () => process.env.XDG_CONFIG_HOME || path.join(home(), ".config");
// Forward slashes: apps read these on Windows too, and `~\` is not expanded there.
const fwd = (p) => p.replace(/\\/g, "/");
const tilde = (p) => fwd(p.startsWith(home()) ? "~" + p.slice(home().length) : p);
const KEY_FILE = () => path.join(xdg(), "honey", "greenpt.key");
const MARK = ["# >>> honey greenpt >>>", "# <<< honey greenpt <<<"];

// The reasoning levels a model takes; GreenPT answers 400 to any other.
// shortcut: by name, from docs.greenpt.ai/reasoning; xhigh and max measured 2026-12. Read
// them from /models once it reports them.
const LEVELS = ["none", "low", "medium", "high", "xhigh", "max"];
function levels(id) {
  if (/deepseek-v4\.1|glm-5\.3/.test(id)) return LEVELS;
  if (/mistral-medium/.test(id)) return ["none", "high"];
  return LEVELS.slice(/green-r|gpt-oss|llama|qwen3-/.test(id) ? 1 : 0, 4);
}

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
    else out = (c === "}" || c === "]" ? out.replace(/,\s*$/, "") : out) + c;
  }
  return { json: JSON.parse(out), comments: true };
}

function readJson(file, fallback) {
  if (!fs.existsSync(file)) return { json: fallback, comments: false };
  try {
    return parseJsonc(fs.readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`${tilde(file)} is not valid JSON (${e.message}); fix it and run setup again`);
  }
}

// Returns a note when rewriting drops comments: those get their own backup every time.
function writeJson(file, json, comments) {
  let backup = file + ".honey-backup";
  if (comments && fs.existsSync(backup)) backup += "-" + Date.now();
  if (fs.existsSync(file) && !fs.existsSync(backup)) fs.copyFileSync(file, backup);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(json, null, 2) + "\n");
  return comments ? `comments in ${path.basename(file)} were dropped; original at ${tilde(backup)}` : undefined;
}

// Restores a replaced value; null means it was not there.
const put = (o, k, v) => (v === null || v === undefined ? delete o[k] : (o[k] = v));

function writeKeyFile(key) {
  fs.mkdirSync(path.dirname(KEY_FILE()), { recursive: true, mode: 0o700 });
  fs.writeFileSync(KEY_FILE(), key + "\n", { mode: 0o600 });
  fs.chmodSync(KEY_FILE(), 0o600);
}

// Each app: setup(ctx) → { file, note?, restart? }, remove(ctx) → the same plus
// { unchanged } when Honey never set it up, and active(state) → is it set up.
// ctx = { base, models, model, state } — `state` keeps the values setup replaced, so
// remove() puts them back. It lives in ~/.config/honey/greenpt.json (mode 600)
// because a replaced value can be the user's own key. First setup wins: re-running
// setup never overwrites what it saved.
// Pi's own names, off to xhigh; its highest is GreenPT's highest. null hides a level.
const piLevels = (id) => {
  const has = levels(id);
  const pick = (e) => (has.includes(e) ? e : null);
  return { off: pick("none"), minimal: null, low: pick("low"), medium: pick("medium"), high: "high", xhigh: pick("max") };
};

const APPS = {
  opencode: {
    // OpenCode merges opencode.json then opencode.jsonc; the .jsonc wins, so write there when it exists.
    file() {
      const dir = path.join(xdg(), "opencode");
      const jsonc = path.join(dir, "opencode.jsonc");
      return fs.existsSync(jsonc) ? jsonc : path.join(dir, "opencode.json");
    },
    active: (state) => !!state.opencode,
    setup({ base, models, model, state }) {
      const file = this.file();
      // A .jsonc added since the last setup now wins: undo the old file first.
      if (state.opencode?.file && state.opencode.file !== file) this.remove({ state });
      const { json: cfg, comments } = readJson(file, { $schema: "https://opencode.ai/config.json" });
      const created = !cfg.provider?.greenpt;
      const g = ((cfg.provider ||= {}).greenpt ||= {});
      state.opencode ||= {
        file, created, model: cfg.model ?? null, npm: g.npm ?? null, name: g.name ?? null, whitelist: g.whitelist ?? null,
        apiKey: g.options?.apiKey ?? null, baseURL: g.options?.baseURL ?? null, added: [],
      };
      g.npm ||= "@ai-sdk/openai-compatible";
      g.name ||= "GreenPT";
      g.options = { ...g.options, baseURL: base, apiKey: `{file:${tilde(KEY_FILE())}}` };
      g.models ||= {};
      for (const m of models) {
        const ours = state.opencode.added.includes(m); // an earlier setup's entry gets today's settings
        if (g.models[m] && !ours) continue;
        g.models[m] = { name: m, tool_call: true, reasoning: true, variants: Object.fromEntries(levels(m).map((e) => [e, { reasoningEffort: e }])) };
        if (!ours) state.opencode.added.push(m);
      }
      g.whitelist = models; // exactly the key's models, whatever else the catalog lists
      const active = cfg.model || "";
      if (!(active.startsWith("greenpt/") && models.includes(active.slice(8)))) cfg.model = `greenpt/${model}`;
      return { file, note: writeJson(file, cfg, comments), restart: "OpenCode" };
    },
    remove({ state }) {
      const prev = state.opencode;
      const file = prev?.file || this.file();
      delete state.opencode;
      if (!prev || !fs.existsSync(file)) return { file, unchanged: true };
      let read;
      try {
        read = readJson(file, {});
      } catch (e) {
        state.opencode = prev; // nothing was undone: keep what a retry needs
        throw e;
      }
      const { json: cfg, comments } = read;
      const g = cfg.provider?.greenpt;
      if (g && prev.created) {
        delete cfg.provider.greenpt;
        if (!Object.keys(cfg.provider).length) delete cfg.provider;
      } else if (g) {
        for (const k of ["npm", "name", "whitelist"]) put(g, k, prev[k]);
        for (const k of ["apiKey", "baseURL"]) put((g.options ||= {}), k, prev[k]);
        for (const m of prev.added || []) delete g.models?.[m];
        for (const k of ["options", "models"]) if (g[k] && !Object.keys(g[k]).length) delete g[k];
      }
      // Only take back the default Honey set: the user may have picked another since.
      if ((cfg.model || "").startsWith("greenpt/")) put(cfg, "model", prev.model);
      return { file, note: writeJson(file, cfg, comments), restart: "OpenCode" };
    },
  },

  pi: {
    dir: () => process.env.PI_CODING_AGENT_DIR || path.join(home(), ".pi", "agent"),
    active: (state) => "piProvider" in state,
    // Both files are read before either is written, so a broken one changes nothing.
    read() {
      const file = path.join(this.dir(), "models.json");
      const sfile = path.join(this.dir(), "settings.json");
      return { file, sfile, m: readJson(file, {}), s: readJson(sfile, {}) };
    },
    write({ file, sfile, m, s }) {
      const notes = [writeJson(file, m.json, m.comments), writeJson(sfile, s.json, s.comments)];
      return { file, note: notes.filter(Boolean).join("; ") || undefined }; // pi re-reads models.json on every /model: no restart
    },
    setup({ base, models, model, state }) {
      const f = this.read();
      const providers = (f.m.json.providers ||= {});
      const prev = providers.greenpt || {};
      if (!this.active(state)) {
        state.piProvider = providers.greenpt ?? null;
        state.piDefault = { provider: f.s.json.defaultProvider ?? null, model: f.s.json.defaultModel ?? null };
      }
      const byId = Object.fromEntries((prev.models || []).map((m) => [m.id, m]));
      providers.greenpt = {
        ...prev,
        baseUrl: base,
        api: "openai-completions",
        // Pi runs this in the system shell: no `cat` in cmd.exe, so node reads the file there.
        apiKey: WIN
          ? `!node -e "process.stdout.write(require('fs').readFileSync('${fwd(KEY_FILE())}','utf8').trim())"`
          : `!cat ${tilde(KEY_FILE())}`,
        compat: { supportsDeveloperRole: false, supportsReasoningEffort: true, ...prev.compat },
        models: models.map((id) => ({ id, reasoning: true, thinkingLevelMap: piLevels(id), ...byId[id] })),
      };
      const d = f.s.json;
      if (!(d.defaultProvider === "greenpt" && models.includes(d.defaultModel))) Object.assign(d, { defaultProvider: "greenpt", defaultModel: model });
      return this.write(f);
    },
    remove({ state }) {
      if (!this.active(state)) return { file: path.join(this.dir(), "models.json"), unchanged: true };
      const f = this.read();
      put((f.m.json.providers ||= {}), "greenpt", state.piProvider);
      if (f.s.json.defaultProvider === "greenpt") {
        put(f.s.json, "defaultProvider", state.piDefault?.provider);
        put(f.s.json, "defaultModel", state.piDefault?.model);
      }
      delete state.piProvider;
      delete state.piDefault;
      return this.write(f);
    },
  },

  // New zsh shells export OPENAI_BASE_URL / OPENAI_API_KEY for GreenPT. On Windows,
  // where PowerShell's default policy won't run a profile script, they are user
  // environment variables, which every new terminal gets.
  terminal: {
    rc: () => path.join(process.env.ZDOTDIR || home(), ".zshrc"),
    env: () => path.join(xdg(), "honey", "greenpt.env"),
    vars: ["OPENAI_BASE_URL", "OPENAI_API_KEY", "OPENAI_MODEL"],
    // HKCU\Environment through PowerShell, which also tells open apps it changed. The
    // key is read from the key file inside PowerShell, so it is never an argument.
    userEnv: {
      ps(script) {
        const r = cp.spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", windowsHide: true });
        if (r.status !== 0) throw new Error(`could not change your environment variables: ${(r.stderr || r.error?.message || "").trim()}`);
        return r.stdout;
      },
      get(names) {
        const q = names.map((n) => `'${n}'=[Environment]::GetEnvironmentVariable('${n}','User')`).join(";");
        return JSON.parse(this.ps(`@{${q}} | ConvertTo-Json -Compress`));
      },
      // value: a string, null to delete, or { file } for the trimmed contents of a file.
      set(values) {
        const v = (x) => (x === null ? "$null" : x.file ? `(Get-Content -Raw -LiteralPath '${x.file.replace(/'/g, "''")}').Trim()` : `'${x.replace(/'/g, "''")}'`);
        this.ps(Object.entries(values).map(([n, x]) => `[Environment]::SetEnvironmentVariable('${n}',${v(x)},'User')`).join(";"));
      },
    },
    active() {
      return fs.existsSync(this.env());
    },
    setup({ base, model, state }) {
      if (WIN) {
        if (!state.terminal) state.terminal = this.userEnv.get(this.vars); // theirs, put back on remove
        this.userEnv.set({ OPENAI_BASE_URL: base, OPENAI_API_KEY: { file: KEY_FILE() }, OPENAI_MODEL: model });
        fs.mkdirSync(path.dirname(this.env()), { recursive: true, mode: 0o700 });
        fs.writeFileSync(this.env(), `# Written by honey setup terminal: user environment variables ${this.vars.join(", ")}.\n# Remove with: honey setup terminal --remove\n`);
        return { file: "your user environment variables", note: "open a new terminal window to pick them up" };
      }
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
    remove({ state } = {}) {
      if (WIN) {
        const unchanged = !this.active();
        if (!unchanged) {
          const own = state?.terminal || {};
          this.userEnv.set(Object.fromEntries(this.vars.map((n) => [n, own[n] ?? null])));
        }
        if (state) delete state.terminal;
        fs.rmSync(this.env(), { force: true });
        return { file: "your user environment variables", ...(unchanged && { unchanged }) };
      }
      const rc = this.rc();
      const unchanged = !this.active() && !(fs.existsSync(rc) && fs.readFileSync(rc, "utf8").includes(MARK[0]));
      if (fs.existsSync(rc)) {
        const src = fs.readFileSync(rc, "utf8");
        const a = src.indexOf(MARK[0]);
        const b = src.indexOf(MARK[1]);
        if (a >= 0 && b > a) fs.writeFileSync(rc, src.slice(0, a).replace(/\n$/, "") + src.slice(b + MARK[1].length + 1));
      }
      fs.rmSync(this.env(), { force: true });
      return { file: rc, ...(unchanged && { unchanged }) };
    },
  },
};

module.exports = { APPS, parseJsonc, writeKeyFile, KEY_FILE, levels };
