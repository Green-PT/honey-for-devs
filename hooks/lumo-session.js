#!/usr/bin/env node
// Lumo Code session_start hook: when Honey is active, inject the always-on
// directive and a short repo map as `additional_context`. Lumo reads
// {"additional_context": "..."} (or plain text) from session_start hooks.
"use strict";

const fs = require("fs");
const { activeMode } = require("./lumo-state.js");

const { repoMap } = require("./honey-session.js");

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
