#!/usr/bin/env node
// Lumo Code /honey command: sets the Honey mode, prints the result, and tells
// the running session's agent when the mode changed.
// Usage: /honey [lite|full|ultra|off] | /honey default <mode>
"use strict";

const cp = require("child_process");
const { setDefault, setProject } = require("./lumo-state.js");

const words = process.argv.slice(2).join(" ").trim().split(/\s+/).filter(Boolean);
let out;
let agentMsg;

if (words[0] === "default") {
  const mode = setDefault(words[1]);
  out = "Honey default: " + mode + ".";
  agentMsg = mode === "off"
    ? "Honey default is now off."
    : "Honey default is now " + mode + ".";
} else {
  const mode = setProject(words[0] || "full");
  if (mode === "off") {
    out = "Honey mode off.";
    agentMsg = "Honey mode is now off. Stop applying the honey skill.";
  } else {
    out = "🍯 Honey on (" + mode + ").";
    agentMsg = "Honey mode is now ACTIVE (intensity: " + mode + "). Apply the honey " +
      "skill reflexively to every response this session: write the minimum code " +
      "that needs to exist (YAGNI; stdlib/native before custom) and say it in the " +
      "fewest clear words — keep code, commands, identifiers, and safety-critical " +
      "paths (auth, money, migrations, deletes, secrets) exact and uncompressed. " +
      "Do not spend reasoning tokens deciding how to comply.";
  }
}

process.stdout.write(out + "\n");

// Tell the agent mid-session, when Lumo's interactive UI socket is available.
if (process.env.LUMO_SOCKET) {
  try {
    cp.execFileSync("lumo", ["ui", "send", agentMsg], { stdio: "ignore", timeout: 3000 });
  } catch (e) {}
}
