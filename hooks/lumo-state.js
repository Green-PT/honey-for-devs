#!/usr/bin/env node
// Honey mode state for Lumo Code. The global default lives at
// $LUMO_HOME/honey-active; `/honey <mode>` writes a per-project override under
// $LUMO_HOME/honey-projects/, so one repo can't switch another repo's mode.
// Usage: lumo-state.js get | set <lite|full|ultra|off> | set default <mode> | off
"use strict";

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const MODES = ["lite", "full", "ultra"];

function configDir() {
  return process.env.LUMO_HOME || path.join(os.homedir(), ".lumo");
}
function globalFlag() {
  return path.join(configDir(), "honey-active");
}
function projectFlag(dir) {
  const id = crypto.createHash("sha1").update(path.resolve(dir)).digest("hex").slice(0, 16);
  return path.join(configDir(), "honey-projects", id);
}
function real(p) {
  try {
    return fs.realpathSync(p);
  } catch (e) {
    return path.resolve(p);
  }
}
function readFile(f) {
  try {
    return fs.readFileSync(f, "utf8").trim() || null;
  } catch (e) {
    return null;
  }
}
function projectRoot() {
  return process.env.LUMO_ROOT || process.cwd();
}

// Nearest project override walking up from the project dir, else the global default.
function readMode(start) {
  let d = real(start || projectRoot());
  for (;;) {
    const m = readFile(projectFlag(d));
    if (m) return m;
    const up = path.dirname(d);
    if (up === d) return readFile(globalFlag());
    d = up;
  }
}
function activeMode(start) {
  const m = readMode(start);
  return m && m !== "off" ? m : null;
}
function write(f, mode) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, mode + "\n");
}
function normalize(m) {
  m = (m || "full").toLowerCase();
  return m === "off" || MODES.indexOf(m) >= 0 ? m : "full";
}
function setDefault(mode) {
  mode = normalize(mode);
  if (mode === "off") {
    try { fs.unlinkSync(globalFlag()); } catch (e) {}
  } else write(globalFlag(), mode);
  return mode;
}
function setProject(mode) {
  mode = normalize(mode);
  write(projectFlag(real(projectRoot())), mode);
  return mode;
}

module.exports = {
  readMode, activeMode, projectFlag, globalFlag, projectRoot, normalize, setDefault, setProject,
};

if (require.main === module) {
  const args = process.argv.slice(2);
  const cmd = args[0];
  if (cmd === "get") {
    process.stdout.write(readMode() || "off");
  } else if (cmd === "off" || cmd === "set") {
    if (cmd === "set" && (args[1] || "").toLowerCase() === "default") {
      process.stdout.write("default " + setDefault(args[2]));
    } else {
      process.stdout.write(cmd === "off" ? setProject("off") : setProject(args[1]));
    }
  } else {
    process.stderr.write(
      "usage: lumo-state.js get | set <lite|full|ultra|off> | set default <mode> | off\n"
    );
    process.exit(1);
  }
}
