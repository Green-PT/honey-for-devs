#!/usr/bin/env node
// Lumo Code plugin status segment: shows the active Honey mode, or nothing.
"use strict";

const fs = require("fs");
const { activeMode } = require("./lumo-state.js");

let input = {};
try {
  input = JSON.parse(fs.readFileSync(0, "utf8"));
} catch (e) {}
const root = input.root || process.env.LUMO_ROOT || process.cwd();
const mode = activeMode(root);
if (mode) process.stdout.write("🍯 honey:" + mode);
