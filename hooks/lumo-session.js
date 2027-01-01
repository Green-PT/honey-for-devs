#!/usr/bin/env node
// Lumo Code session_start hook: while Honey is active, adds the directive and the repo map
// to the first prompt. Lumo reads {"additional_context": "..."} instead of Claude Code's
// hookSpecificOutput.
"use strict";

const mode = require("./lumo-state.js").activeMode();
if (mode) {
  const { directive, repoMap } = require("./honey-session.js");
  const map = repoMap(process.env.CLAUDE_PROJECT_DIR);
  process.stdout.write(JSON.stringify({ additional_context: directive(mode) + (map && "\n" + map) }));
}
