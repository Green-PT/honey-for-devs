// Points the shared mode state at Lumo Code's folder; the other lumo-*.js files load it first.
"use strict";

const os = require("os");
const path = require("path");

process.env.CLAUDE_CONFIG_DIR = path.join(process.env.LUMO_HOME || path.join(os.homedir(), ".lumo"), "honey");
process.env.CLAUDE_PROJECT_DIR = process.env.LUMO_ROOT || process.cwd();

module.exports = require("./honey-state.js");
