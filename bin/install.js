#!/usr/bin/env node
// Unified Honey installer. Detects installed coding agents and runs each one's
// native install pathway: plugin-marketplace / extension commands for CLI agents,
// and generated rule-file copies for editor agents (with --with-init).
//
// Run in a terminal with no flags, it launches an interactive wizard that asks
// which agents to set up, whether to wire the CO₂ statusline badge, whether to
// drop per-repo rule files, and the default Honey mode. Non-TTY runs (CI / pipes)
// and any explicit flag fall back to the auto-detect install below.
//
// Flags (mirror the reference installers):
//   --all          full install: detected CLI agents + statusline (default)
//   --minimal      CLI/plugin installs only; skip the statusline wiring
//   --only <id>    restrict to one agent id (repeatable)
//   --with-init    also drop per-repo rule files into the current directory
//   --yes, -y      skip the wizard; run the non-interactive auto-detect install
//   --hooks        only (re)wire the output compressor of Codex / OpenCode
//   --dry-run      print every action without executing it
//   --list         show the agent matrix and detection status, then exit
//   --uninstall    remove Honey from detected agents
//   --help         this message
"use strict";

const cp = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const REPO = path.resolve(__dirname, "..");
const { NAMES: OPENCLAW_SKILLS } = require("../scripts/build-openclaw-skills");
const { NAMES: HERMES_SKILLS } = require("../scripts/build-hermes-skills");
const SLUG = "Green-PT/honey-for-devs";
const URL = "https://github.com/" + SLUG;
const HOME = os.homedir();
const CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR || path.join(HOME, ".claude");
const CODEX_DIR = process.env.CODEX_HOME || path.join(HOME, ".codex");
const ROVO_DIR = path.join(HOME, ".rovo");
const LUMO_PLUGIN = path.join(process.env.LUMO_HOME || path.join(HOME, ".lumo"), "honey");
const OPENCODE_DIR = path.join(process.env.XDG_CONFIG_HOME || path.join(HOME, ".config"), "opencode");
// How every rules file Honey ever generated starts: frontmatter and comments, then the heading.
const HONEY_START = /^\uFEFF?\s*(?:---\n(?:(?!---).*\n)*---\s*)?(?:<!--(?:(?!-->)[\s\S])*-->\s*)*(?:# )?Honey \(I Shrunk the AI\)/;
// What the Mac app puts there while Honey is off.
const HONEY_OFF = /^<!-- honey:mode=off -->\s*Honey \(I Shrunk the AI\) is off\.\s*$/;

// ---- argv -----------------------------------------------------------------
const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
// These are `let` so the wizard can rewrite them before delegating to install().
let onlyIds = argv.reduce((acc, a, i) => {
  if (a === "--only" && argv[i + 1]) acc.push(argv[i + 1].toLowerCase());
  return acc;
}, []);
const DRY = has("--dry-run");
const HOOKS_ONLY = has("--hooks");
let MINIMAL = has("--minimal");
let WITH_INIT = has("--with-init");
const YES = has("--yes") || has("-y");
const wanted = (id) => onlyIds.length === 0 || onlyIds.includes(id);

// ---- helpers --------------------------------------------------------------
function which(cmd) {
  try {
    cp.execSync((process.platform === "win32" ? "where " : "command -v ") + cmd, {
      stdio: "ignore",
    });
    return true;
  } catch {
    return false;
  }
}
const dirExists = (p) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};

const note = (m) => console.log(m);
// Every command is best-effort so one missing agent can't abort the run — but the
// count is kept so install() can still exit non-zero (callers, incl. the Mac app,
// read only the exit code).
let failures = 0;
function run(cmd) {
  if (DRY) return note("  [dry-run] $ " + cmd);
  note("  $ " + cmd);
  try {
    cp.execSync(cmd, { stdio: "inherit" });
  } catch (e) {
    failures++;
    note("  ! command failed (continuing): " + cmd);
  }
}
// Delete something we installed.
function remove(p) {
  if (DRY) return note("  [dry-run] remove " + p);
  if (!fs.existsSync(p)) return;
  fs.rmSync(p, { recursive: true, force: true });
  note("  removed " + p);
}
function copy(srcRel, destAbs) {
  const src = path.join(REPO, srcRel);
  if (DRY) return note("  [dry-run] copy " + srcRel + " -> " + destAbs);
  fs.mkdirSync(path.dirname(destAbs), { recursive: true });
  fs.copyFileSync(src, destAbs);
  note("  copy " + srcRel + " -> " + destAbs);
}
// Rules files (AGENTS.md and the like) sit where users keep their own. Only an exact copy of
// Honey's is overwritten or deleted. Anything else is moved to <file>.honey-backup, and a file
// that was the user's own comes back on uninstall. Moved, not copied: it can be a link into
// someone's dotfiles.
// rulesKind: null (no file), "honey", "changed" (Honey's, edited or from another version) or "own".
function rulesKind(p, srcRel) {
  const text = (f) => fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");
  try {
    const body = text(p);
    if (HONEY_OFF.test(body) || body === text(path.join(REPO, srcRel))) return "honey";
    return HONEY_START.test(body) ? "changed" : "own";
  } catch (e) {
    return e.code === "ENOENT" ? null : "own";
  }
}
function setAside(p) {
  let backup = p + ".honey-backup";
  if (fs.existsSync(backup)) backup += "-" + Date.now();
  if (!DRY) fs.renameSync(p, backup);
  note((DRY ? "  [dry-run] " : "  ! ") + p + " is not this version's copy of Honey's rules: " + (DRY ? "would be " : "") + "saved as " + backup);
}
function copyRules(srcRel, dest) {
  fs.accessSync(path.join(REPO, srcRel)); // before the user's file is touched
  if (!["honey", null].includes(rulesKind(dest, srcRel))) setAside(dest);
  copy(srcRel, dest);
}
function removeRules(p, srcRel = "AGENTS.md") {
  const kind = rulesKind(p, srcRel);
  if (!kind) return;
  if (kind === "own") return note("  kept " + p + " (not Honey's copy)");
  if (kind === "changed") setAside(p);
  else remove(p);
  const base = path.basename(p) + ".honey-backup"; // the names sort by age
  const backup = fs.readdirSync(path.dirname(p)).filter((f) => f.startsWith(base)).sort().reverse()
    .map((f) => path.join(path.dirname(p), f)).find((f) => rulesKind(f, srcRel) === "own");
  if (!backup) return;
  if (!DRY) fs.renameSync(backup, p);
  note((DRY ? "  [dry-run] restore " : "  restored ") + p + " from " + backup);
}
// ---- output compressor (Codex, OpenCode) -----------------------------------
// Claude Code runs it from the plugin. These two get a copy in <config>/honey, because
// this package may be an npx temp dir that is gone tomorrow.
const RUNTIME = [
  ...["logcompress-hook", "logcompress-hook-impl", "logcompress", "shrink", "honey-state"].map((f) => "hooks/" + f + ".js"),
  "eso/ccr.js", "eso/index.js",
];
const copyRuntime = (dir) => RUNTIME.forEach((f) => copy(f, path.join(dir, "honey", f)));

const CODEX_HOOKS = path.join(CODEX_DIR, "hooks.json");
const CODEX_HOOK = path.join(CODEX_DIR, "honey", "hooks", "logcompress-hook.js");
const isOurs = (group) => JSON.stringify(group).includes("logcompress-hook.js");

// hooks.json is the user's: keep every other hook, and leave a file we can't parse alone.
// `edit` gets the PostToolUse groups and returns the new list, or null for no change.
function editCodexHooks(edit) {
  let file = {};
  try {
    file = JSON.parse(fs.readFileSync(CODEX_HOOKS, "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT") {
      failures++;
      return note("  ! " + CODEX_HOOKS + " is not valid JSON — left alone, output compression not changed");
    }
  }
  const { PostToolUse = [], ...events } = file.hooks || {};
  const groups = edit(PostToolUse);
  if (!groups) return;
  if (DRY) return note("  [dry-run] update " + CODEX_HOOKS);
  if (groups.length) events.PostToolUse = groups;
  if (!Object.keys(events).length && Object.keys(file).every((k) => k === "hooks")) {
    fs.rmSync(CODEX_HOOKS, { force: true });
  } else {
    fs.mkdirSync(CODEX_DIR, { recursive: true });
    // Write-then-rename: a crash halfway must not cost the user their own hooks.
    fs.writeFileSync(CODEX_HOOKS + ".honey-tmp", JSON.stringify({ ...file, hooks: events }, null, 2) + "\n");
    fs.renameSync(CODEX_HOOKS + ".honey-tmp", CODEX_HOOKS);
  }
  note("  updated " + CODEX_HOOKS);
}
function installCodexHook() {
  copyRuntime(CODEX_DIR);
  // Codex ties its approval to the exact command, so an entry that is already there stays
  // as it is. The absolute node comes first because apps start without the shell's PATH;
  // `|| true` keeps a removed node from failing every command Codex runs.
  const hook = '"' + CODEX_HOOK + '" --codex';
  editCodexHooks((groups) => groups.some(isOurs) ? null : [...groups, {
    matcher: "Bash",
    hooks: [{
      type: "command",
      command: '"' + process.execPath + '" ' + hook + " 2>/dev/null || node " + hook + " 2>/dev/null || true",
      commandWindows: '"' + process.execPath + '" ' + hook,
      timeout: 10,
    }],
  }]);
  note("  approve the hook once in Codex (type /hooks) — Codex skips new hooks until you do");
}
function installOpencodePlugin() {
  // Before 1.3 OpenCode calls every plugin as a function, and stops on this one.
  let version = "";
  try {
    version = cp.execSync("opencode --version", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10000 }).trim();
  } catch {} // not on PATH: the desktop app
  if (/^v?(0|1\.[0-2])\./.test(version)) return note("  output compression skipped: OpenCode " + version + " is too old, update it and run this again");
  copyRuntime(OPENCODE_DIR);
  copy("hooks/opencode-plugin.mjs", path.join(OPENCODE_DIR, "plugins", "honey.js"));
}

// ---- statusline (Claude Code) ---------------------------------------------
const SL_DIR = path.join(CLAUDE_DIR, "honey");
const SL_PATH = path.join(SL_DIR, "statusline.js");
const settingsPath = path.join(CLAUDE_DIR, "settings.json");

// settings.json is the user's: missing or empty reads as {}, anything we can't parse as null.
function readSettings() {
  try {
    // trim() also drops a byte order mark, which PowerShell and Notepad can leave behind.
    return JSON.parse(fs.readFileSync(settingsPath, "utf8").trim() || "{}");
  } catch (e) {
    return e.code === "ENOENT" ? {} : null;
  }
}

function installStatusline() {
  if (MINIMAL) return;
  copy("hooks/statusline.js", SL_PATH);
  copy("hooks/honey-state.js", path.join(SL_DIR, "honey-state.js"));
  copy("hooks/eco.js", path.join(SL_DIR, "eco.js")); // statusline requires these
  copy("hooks/eco-config.json", path.join(SL_DIR, "eco-config.json"));
  const cmd = 'node "' + SL_PATH + '"';
  if (DRY) return note("  [dry-run] wire statusLine in " + settingsPath);
  const settings = readSettings();
  if (!settings || settings.statusLine) {
    if (!settings) failures++;
    note((settings ? "  statusLine already set" : "  ! " + settingsPath + " is not valid JSON, left alone") +
      " — add this manually if you want the badge:");
    note('    "statusLine": { "type": "command", "command": ' + JSON.stringify(cmd) + " }");
    return;
  }
  settings.statusLine = { type: "command", command: cmd };
  fs.mkdirSync(CLAUDE_DIR, { recursive: true });
  fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + "\n");
  note("  wired 🍯 statusLine into " + settingsPath);
}
function removeStatusline() {
  if (DRY) return note("  [dry-run] remove statusLine + " + SL_DIR);
  try {
    const settings = readSettings();
    if (!settings) {
      note("  ! " + settingsPath + " is not valid JSON, left alone — remove Honey's statusLine by hand if it is there");
    } else if (settings.statusLine && String(settings.statusLine.command || "").includes(SL_PATH)) {
      delete settings.statusLine;
      fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + "\n");
      note("  removed statusLine from settings.json");
    }
  } catch {}
  try {
    fs.rmSync(SL_DIR, { recursive: true, force: true });
  } catch {}
}

// ---- agent matrix ---------------------------------------------------------
// The portable core ships without Claude's hook commands. A Rovo skill may already be
// linked to another agent's copy: that one is left alone.
function rovoSkill(uninstall) {
  const src = path.join(".openclaw", "skills", "honey", "SKILL.md");
  const skills = path.join(ROVO_DIR, "skills");
  const dir = path.join(skills, "honey");
  const file = path.join(dir, "SKILL.md");
  for (const p of [ROVO_DIR, skills, dir, file]) {
    const stat = fs.lstatSync(p, { throwIfNoEntry: false });
    if (stat && !(p === file ? stat.isFile() : stat.isDirectory())) return note("  kept " + p + " (a link, or not Honey's)");
  }
  if (uninstall) removeRules(file, src);
  else copyRules(src, file);
}

// CLI agents install globally via their plugin/extension manager.
const CLI_AGENTS = [
  {
    id: "claude",
    name: "Claude Code",
    detect: () => which("claude") || dirExists(CLAUDE_DIR),
    install: () => {
      run("claude plugin marketplace add " + SLUG);
      run("claude plugin install honey@greenpt");
      installStatusline();
    },
    // `claude plugin uninstall` drops the plugin but leaves the marketplace
    // registration (settings.json extraKnownMarketplaces + plugins/marketplaces/greenpt)
    // and an orphan plugins/cache/greenpt — both read as "Honey is still here".
    uninstall: () => {
      run("claude plugin uninstall honey@greenpt");
      run("claude plugin marketplace remove greenpt");
      remove(path.join(CLAUDE_DIR, "plugins", "cache", "greenpt"));
      remove(path.join(CLAUDE_DIR, ".honey-active")); // default mode flag
      remove(path.join(CLAUDE_DIR, "honey-projects")); // per-project mode flags
      removeStatusline();
    },
  },
  {
    id: "codex",
    name: "Codex",
    detect: () => which("codex") || dirExists(CODEX_DIR),
    // `add`, not `install` — Codex's verb, matching its `remove`. Without it the
    // marketplace was registered and the plugin never installed, so the only
    // thing Honey actually delivered to Codex was the AGENTS.md copy below.
    install: () => {
      run("codex plugin marketplace add " + SLUG);
      run("codex plugin add honey@greenpt");
      copyRules("AGENTS.md", path.join(CODEX_DIR, "AGENTS.md"));
      installCodexHook();
    },
    hooks: installCodexHook,
    // Codex has no `plugin uninstall` — it is `plugin remove`. The install also
    // copies ~/.codex/AGENTS.md, which nothing else cleans up.
    uninstall: () => {
      run("codex plugin remove honey@greenpt");
      run("codex plugin marketplace remove greenpt");
      removeRules(path.join(CODEX_DIR, "AGENTS.md"));
      editCodexHooks((groups) => groups.some(isOurs) ? groups.filter((g) => !isOurs(g)) : null);
      remove(path.join(CODEX_DIR, "honey"));
    },
  },
  {
    id: "omp",
    name: "oh-my-pi (omp)",
    detect: () => which("omp") || dirExists(path.join(HOME, ".omp")),
    // omp reads Claude Code marketplace catalogs (.claude-plugin/marketplace.json)
    // as a fallback, so Honey's existing catalog installs as-is.
    install: () => {
      run("omp plugin marketplace add " + SLUG);
      run("omp plugin install honey@greenpt");
      copyRules("AGENTS.md", path.join(HOME, ".omp", "agent", "AGENTS.md"));
    },
    uninstall: () => {
      run("omp plugin uninstall honey@greenpt");
      run("omp plugin marketplace remove greenpt");
      removeRules(path.join(HOME, ".omp", "agent", "AGENTS.md"));
    },
  },
  {
    id: "copilot",
    name: "GitHub Copilot CLI",
    detect: () => which("copilot"),
    install: () => {
      run("copilot plugin marketplace add " + SLUG);
      run("copilot plugin install honey@greenpt");
    },
    uninstall: () => run("copilot plugin uninstall honey@greenpt"),
  },
  {
    id: "gemini",
    name: "Gemini CLI",
    detect: () => which("gemini"),
    install: () => run("gemini extensions install " + URL),
    uninstall: () => run("gemini extensions uninstall honey"),
  },
  {
    id: "lumo",
    name: "Lumo Code",
    // Other programs are called lumo too; Lumo Code makes this folder on its first start.
    detect: () => which("lumo") && dirExists(path.dirname(LUMO_PLUGIN)),
    // Not `lumo plugin add github:…`: that needs a plugin.json in the repo root, which Grok
    // Build and Copilot CLI would load instead of their own.
    install: () => {
      const manifest = path.join(LUMO_PLUGIN, "plugin.json");
      copy(".lumo-plugin/plugin.json", manifest);
      // Lumo fills in ${PLUGIN_DIR} itself, but on Windows as \\?\C:\…, which Git Bash breaks.
      const dir = JSON.stringify(path.resolve(LUMO_PLUGIN).split(path.sep).join("/")).slice(1, -1);
      if (!DRY) fs.writeFileSync(manifest, fs.readFileSync(manifest, "utf8").split("${PLUGIN_DIR}").join(dir));
      copy("bin/check.js", path.join(LUMO_PLUGIN, "bin", "check.js")); // honey-compress and honey-memory run it
      for (const f of ["lumo-state", "lumo-session", "lumo-status", "lumo-command", "honey-state", "honey-session"])
        copy("hooks/" + f + ".js", path.join(LUMO_PLUGIN, "hooks", f + ".js"));
      for (const s of OPENCLAW_SKILLS)
        copy(path.join(".openclaw", "skills", s, "SKILL.md"), path.join(LUMO_PLUGIN, "skills", s, "SKILL.md"));
      run('lumo plugin add "' + LUMO_PLUGIN + '"');
      note("  turn it on once with /honey");
    },
    uninstall: () => {
      run("lumo plugin remove honey");
      remove(LUMO_PLUGIN);
    },
  },
  {
    id: "openclaw",
    name: "OpenClaw",
    // A bare ~/.openclaw is not enough: without the CLI every clawhub command
    // below fails with "command not found" and the whole run reads as broken.
    detect: () => which("clawhub") || which("openclaw") || dirExists(path.join(HOME, ".openclaw", "skills")),
    // Native OpenClaw skills via ClawHub. The core skill plus each companion
    // (-review, -design, -gain, …) install separately, mirroring `honey@greenpt`.
    install: () => {
      for (const s of OPENCLAW_SKILLS) run("clawhub install " + s);
      note("  applied on coding tasks; also exposes /honey");
    },
    uninstall: () => OPENCLAW_SKILLS.forEach((s) => run("clawhub uninstall " + s)),
  },
  {
    id: "hermes",
    name: "Hermes Agent",
    detect: () => which("hermes") || dirExists(path.join(HOME, ".hermes")),
    // Native Hermes skills (portable SKILL.md standard) copied into
    // ~/.hermes/skills/. Not always-on: activate with /honey or by asking;
    // workspace AGENTS.md gives per-project always-on.
    install: () => {
      for (const s of HERMES_SKILLS)
        copy(path.join(".hermes", "skills", s, "SKILL.md"), path.join(HOME, ".hermes", "skills", s, "SKILL.md"));
      note("  activate with /honey (or ask); workspace AGENTS.md is always-on");
    },
    uninstall: () => {
      for (const s of HERMES_SKILLS) {
        const dir = path.join(HOME, ".hermes", "skills", s);
        if (DRY) { note("  [dry-run] remove " + dir); continue; }
        fs.rmSync(dir, { recursive: true, force: true });
        note("  removed " + dir);
      }
    },
  },
  {
    id: "rovo",
    name: "Rovo CLI",
    detect: () => which("rovo") || dirExists(ROVO_DIR),
    install: () => rovoSkill(false),
    uninstall: () => rovoSkill(true),
  },
  {
    id: "opencode",
    name: "OpenCode",
    detect: () => which("opencode") || dirExists(OPENCODE_DIR),
    // Global, not per-repo: OpenCode auto-loads ~/.config/opencode/AGENTS.md for
    // always-on rules and reads native SKILL.md packages from its skills/ dir.
    // Verify with `opencode debug skill` (the earlier per-repo .opencode/AGENTS.md
    // needed an opencode.json `instructions` entry and silently did nothing without one).
    install: () => {
      copyRules("AGENTS.md", path.join(OPENCODE_DIR, "AGENTS.md"));
      for (const s of OPENCLAW_SKILLS)
        copy(path.join("skills", s, "SKILL.md"), path.join(OPENCODE_DIR, "skills", s, "SKILL.md"));
      installOpencodePlugin();
      note("  always-on via AGENTS.md; check with: opencode debug skill");
    },
    hooks: installOpencodePlugin,
    uninstall: () => {
      removeRules(path.join(OPENCODE_DIR, "AGENTS.md"));
      for (const s of OPENCLAW_SKILLS) remove(path.join(OPENCODE_DIR, "skills", s));
      remove(path.join(OPENCODE_DIR, "plugins", "honey.js"));
      remove(path.join(OPENCODE_DIR, "honey"));
    },
  },
];

// Editor agents are configured by dropping a generated rule file into a repo.
const RULE_AGENTS = [
  { id: "cursor", name: "Cursor", src: ".cursor/rules/honey.mdc", dest: ".cursor/rules/honey.mdc" },
  { id: "windsurf", name: "Windsurf", src: ".windsurf/rules/honey.md", dest: ".windsurf/rules/honey.md" },
  { id: "cline", name: "Cline", src: ".clinerules/honey.md", dest: ".clinerules/honey.md" },
  { id: "copilot-editor", name: "Copilot (editor)", src: ".github/copilot-instructions.md", dest: ".github/copilot-instructions.md" },
  { id: "kilo", name: "Kilo Code", src: ".kilo/rules/honey.md", dest: ".kilo/rules/honey.md" },
  { id: "kiro", name: "Kiro", src: ".kiro/steering/honey.md", dest: ".kiro/steering/honey.md" },
  { id: "qoder", name: "Qoder", src: ".qoder/rules/honey.md", dest: ".qoder/rules/honey.md" },
  { id: "antigravity", name: "Antigravity", src: ".agents/rules/honey.md", dest: ".agents/rules/honey.md" },
  { id: "agents", name: "AGENTS.md (Aider/Zed/universal)", src: "AGENTS.md", dest: "AGENTS.md" },
];

// ---- commands -------------------------------------------------------------
function list() {
  note("Honey agent matrix (cwd: " + process.cwd() + ")\n");
  note("CLI agents (global install):");
  for (const a of CLI_AGENTS) note("  [" + (a.detect() ? "x" : " ") + "] " + a.id.padEnd(16) + a.name);
  note("\nEditor rule files (use --with-init to drop into the current repo):");
  for (const a of RULE_AGENTS) note("      " + a.id.padEnd(16) + a.name + "  (" + a.dest + ")");
}

function install() {
  let any = false;
  note("Installing Honey…\n");
  for (const a of CLI_AGENTS) {
    if (!wanted(a.id)) continue;
    if (!a.detect() && onlyIds.length === 0) continue; // skip undetected on broad install
    any = true;
    note(a.name + ":");
    a.install();
  }
  if (WITH_INIT || onlyIds.length) {
    const targets = RULE_AGENTS.filter((a) => wanted(a.id));
    if (targets.length) {
      note("\nPer-repo rule files:");
      for (const a of targets) {
        any = true;
        copyRules(a.src, path.join(process.cwd(), a.dest));
        if (a.post) a.post(process.cwd(), a.dest);
      }
    }
  } else {
    note("\n(tip: re-run with --with-init to drop editor rule files into this repo)");
  }
  if (!any) note("\nNo matching agents detected. See --list, or use --only <id>.");
  note("\nDone." + (DRY ? " (dry-run — nothing was written)" : ""));
  if (failures) {
    note(failures + " command(s) failed — Honey may be only partly installed.");
    process.exitCode = 1;
  }
}

function installHooks() {
  for (const a of CLI_AGENTS) if (a.hooks && wanted(a.id) && (onlyIds.length || a.detect())) a.hooks();
  if (failures) process.exitCode = 1;
}

function uninstall() {
  note("Uninstalling Honey…\n");
  for (const a of CLI_AGENTS) {
    if (!wanted(a.id)) continue;
    if (!a.detect() && onlyIds.length === 0) continue;
    note(a.name + ":");
    a.uninstall();
  }
  note("\nPer-repo rule files are left in place — delete them manually if you added any.");
  // Deliberately still exit 0: on uninstall a failing command usually just means
  // that piece was already gone.
  if (failures) note(failures + " command(s) reported nothing to remove.");
  note("Done." + (DRY ? " (dry-run)" : ""));
}

function help() {
  note(fs.readFileSync(__filename, "utf8").split("\n").filter((l) => l.startsWith("//")).map((l) => l.slice(3)).join("\n"));
}

// ---- interactive wizard ---------------------------------------------------
const readline = require("readline");

// A readable stream we can prompt on: the real TTY even when stdin is a pipe
// (curl|bash feeds the script through stdin, so /dev/tty is the user's keyboard).
function openTty() {
  if (process.stdin.isTTY) return { stream: process.stdin, close: () => {} };
  if (process.platform !== "win32") {
    try {
      const fd = fs.openSync("/dev/tty", "r");
      const stream = fs.createReadStream(null, { fd });
      return { stream, close: () => { try { fs.closeSync(fd); } catch {} } };
    } catch {}
  }
  return null;
}
function ttyAvailable() {
  if (process.stdin.isTTY) return true;
  if (process.platform === "win32") return false;
  try { fs.closeSync(fs.openSync("/dev/tty", "r")); return true; } catch { return false; }
}

const ask = (rl, q) => new Promise((res) => rl.question(q, (a) => res(a.trim())));
async function askYesNo(rl, q, def) {
  const a = (await ask(rl, q + (def ? " [Y/n] " : " [y/N] "))).toLowerCase();
  if (!a) return def;
  return a[0] === "y";
}

async function wizard() {
  const tty = openTty();
  const rl = readline.createInterface({ input: tty.stream, output: process.stdout });
  rl.on("SIGINT", () => { rl.close(); tty.close(); note("\nAborted."); process.exit(130); });

  note("🍯 Honey installer\n");
  const agents = [...CLI_AGENTS.map((a) => ({ ...a, kind: "cli" })),
                  ...RULE_AGENTS.map((a) => ({ ...a, kind: "rule" }))];
  const detected = new Set(CLI_AGENTS.filter((a) => a.detect()).map((a) => a.id));
  note("Which coding agents do you use? (detected ones are pre-selected)\n");
  agents.forEach((a, i) => {
    const mark = detected.has(a.id) ? "x" : " ";
    const tag = a.kind === "cli" ? "" : "  (per-repo rule file)";
    note("  " + String(i + 1).padStart(2) + ") [" + mark + "] " + a.name + tag);
  });
  note("\nEnter numbers (e.g. 1,3,5), or `all` / `detected` / blank = detected.");

  let chosen = [];
  for (let tries = 0; tries < 2; tries++) {
    const raw = (await ask(rl, "> ")).toLowerCase();
    if (raw === "all") chosen = agents.map((a) => a.id);
    else if (raw === "" || raw === "detected") chosen = [...detected];
    else {
      chosen = raw.split(",").map((s) => parseInt(s.trim(), 10) - 1)
        .filter((n) => n >= 0 && n < agents.length).map((n) => agents[n].id);
    }
    if (chosen.length) break;
    note("No agents selected — pick at least one.");
  }
  if (!chosen.length) { rl.close(); tty.close(); note("Nothing selected. Exiting."); return; }

  const chosenSet = new Set(chosen);
  const claude = chosenSet.has("claude");
  const editorPicked = RULE_AGENTS.some((a) => chosenSet.has(a.id));

  let statusline = false;
  if (claude) statusline = await askYesNo(rl, "\nWire the 🍯 CO₂ statusline badge into Claude Code?", true);

  let withInit = false;
  if (editorPicked)
    withInit = await askYesNo(rl, "\nDrop editor rule files into this repo (" + process.cwd() + ")?", true);

  let mode = (await ask(rl, "\nDefault Honey mode — lite / full / ultra [full]: ")).toLowerCase();
  if (!["lite", "full", "ultra"].includes(mode)) mode = "full";

  rl.close();
  tty.close();

  // Feed the answers into the existing install() path. Editor agents only ever
  // produce rule files, so they belong in onlyIds *only* when the user opted into
  // dropping them — otherwise install() would copy them off the bare selection.
  const cliIds = new Set(CLI_AGENTS.map((a) => a.id));
  const cliChosen = chosen.filter((id) => cliIds.has(id));
  WITH_INIT = withInit && editorPicked;
  onlyIds = WITH_INIT ? chosen : cliChosen;
  MINIMAL = !statusline;
  if (!onlyIds.length && !WITH_INIT) { note("\nNothing to install."); return; }
  note("");
  install();
  note("\nDefault mode: " + mode);
  if (onlyIds.includes("lumo")) run('node "' + path.join(LUMO_PLUGIN, "hooks", "lumo-command.js") + '" default ' + mode);
  if (onlyIds.some((id) => id !== "lumo")) run('node "' + path.join(REPO, "hooks", "honey-state.js") + '" set default ' + mode);
}

// ---- dispatch -------------------------------------------------------------
module.exports = { CLI_AGENTS, RULE_AGENTS };
if (require.main === module) {
  const explicit = onlyIds.length || has("--all") || MINIMAL || WITH_INIT || YES;
  if (has("--help")) help();
  else if (has("--list")) list();
  else if (has("--uninstall")) uninstall();
  else if (HOOKS_ONLY) installHooks();
  else if (!explicit && ttyAvailable()) wizard();
  else install();
}
