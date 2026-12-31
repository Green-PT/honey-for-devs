#!/usr/bin/env node
// Lumo adapter for the canonical Honey state module.
"use strict";

const os = require("os");
const path = require("path");

process.env.HONEY_CONFIG_DIR = process.env.LUMO_HOME || path.join(os.homedir(), ".lumo");
process.env.HONEY_PROJECT_DIR = process.env.LUMO_ROOT || process.cwd();
process.env.HONEY_GLOBAL_FLAG = "honey-active";

const state = require("./honey-state.js");

module.exports = state;

if (require.main === module) {
  const args = process.argv.slice(2);
  const cmd = args[0];
  if (cmd === "get") {
    process.stdout.write(state.readMode() || "off");
  } else if (cmd === "off") {
    process.stdout.write(state.setProject("off"));
  } else if (cmd === "set" && args[1] === "default") {
    process.stdout.write("default " + state.setDefault(args[2]));
  } else if (cmd === "set") {
    process.stdout.write(state.setProject(args[1]));
  } else {
    process.stderr.write(
      "usage: lumo-state.js get | set <lite|full|ultra|off> | set default <mode> | off\n"
    );
    process.exit(1);
  }
}

