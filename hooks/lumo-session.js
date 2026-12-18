#!/usr/bin/env node
// Lumo Code session_start hook: when Honey is active, inject the always-on
// directive and a short repo map as `additional_context`. Lumo reads
// {"additional_context": "..."} (or plain text) from session_start hooks.
"use strict";

const fs = require("fs");
const { activeMode } = require("./lumo-state.js");

const SAFE_PATH = /^[A-Za-z0-9._@+\/-]{1,120}$/;
const SHARED_DIR = /(^|\/)(utils?|helpers?|lib|common|shared|core)\//i;

function repoMap(cwd) {
  if (!cwd || process.env.HONEY_MAP === "0") return "";
  let out;
  try {
    out = require("child_process").execFileSync("git", ["-C", cwd, "ls-files", "-s"], {
      encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 1000, maxBuffer: 64 << 20,
    });
  } catch (e) {
    return "";
  }
  const dirs = {};
  const shared = [];
  out.split("\n").forEach((line) => {
    const tab = line.indexOf("\t");
    if (tab < 0 || line.slice(0, 6) === "120000") return; // symlink
    const p = line.slice(tab + 1);
    if (!SAFE_PATH.test(p)) return;
    const slash = p.indexOf("/");
    const top = slash < 0 ? "." : p.slice(0, slash + 1);
    dirs[top] = (dirs[top] || 0) + 1;
    if (SHARED_DIR.test(p) && !/(test|spec)/i.test(p)) shared.push(p);
  });
  const tops = Object.keys(dirs).sort((a, b) => dirs[b] - dirs[a]).slice(0, 12);
  if (!tops.length) return "";
  let map = "Repo map (reuse before writing): " +
    tops.map((d) => d + " " + dirs[d]).join(", ") + ".";
  if (shared.length) {
    map += " Shared code: " + shared.slice(0, 15).join(", ") +
      (shared.length > 15 ? " (+" + (shared.length - 15) + " more)" : "") + ".";
  }
  return map;
}

function directive(mode) {
  return `Honey mode is ACTIVE (intensity: ${mode}). Apply the "honey" skill ` +
    "reflexively to every response this session: write the minimum code that " +
    "needs to exist (YAGNI; stdlib/native before custom) and say it in the fewest " +
    "clear words — but keep code, commands, identifiers, and safety-critical paths " +
    "(auth, money, migrations, deletes, secrets) exact and uncompressed. If a " +
    "committed memory file (PROJECT.md, or a CLAUDE.md memory section) records a " +
    "fact a change invalidates, update it in the same change. Do not " +
    "spend reasoning tokens deciding how to comply.";
}

function main() {
  let input = {};
  try {
    input = JSON.parse(fs.readFileSync(0, "utf8"));
  } catch (e) {}
  const root = process.env.LUMO_ROOT || input.root || input.cwd || process.cwd();
  const mode = activeMode(root);
  if (!mode) process.exit(0);
  let ctx = directive(mode);
  const map = repoMap(root);
  if (map) ctx += "\n" + map;
  process.stdout.write(JSON.stringify({ additional_context: ctx }));
}

if (require.main === module) main();
module.exports = { repoMap, directive };
