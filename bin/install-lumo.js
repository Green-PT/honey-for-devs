#!/usr/bin/env node
// Install Honey for Lumo Code: add the plugin and set the default mode.
// Usage: node bin/install-lumo.js [lite|full|ultra]
"use strict";

const { spawnSync } = require("child_process");
const path = require("path");

const mode = (process.argv[2] || "full").toLowerCase();
const want = ["lite", "full", "ultra"].includes(mode) ? mode : "full";

function run(cmd, args) {
  console.log("  $ " + [cmd].concat(args).join(" "));
  const r = spawnSync(cmd, args, { stdio: "inherit" });
  if (r.status !== 0) process.exit(r.status || 1);
}

run("lumo", ["plugin", "add", "github:veroes21/honey"]);
run(process.execPath, [path.join(__dirname, "..", "hooks", "lumo-state.js"), "set", "default", want]);
console.log("Honey for Lumo Code installed (default mode: " + want + ").");
