#!/usr/bin/env node
// Lumo Code's /honey [lite|full|ultra|off] and /honey default <mode>. Lumo runs it without the
// model, so a new mode is also sent to the running session.
"use strict";

const { setDefault, setProject } = require("./lumo-state.js");
const { directive } = require("./honey-session.js");

// Read here, not in the manifest's command: PowerShell has no "$LUMO_ARGS".
const words = (process.env.LUMO_ARGS || process.argv.slice(2).join(" ")).trim().toLowerCase().split(/\s+/);
let out, sent = false;
if (words[0] === "default") {
  out = "Honey default: " + setDefault(words[1]) + ".";
} else {
  const mode = setProject(words[0]);
  out = mode === "off" ? "Honey mode off." : "🍯 Honey on (" + mode + ").";
  // No socket outside the interactive UI, and no `lumo ui` on Windows.
  if (process.env.LUMO_SOCKET) {
    try {
      // Lumo attaches the session hook's text, with the mode at launch, to the first message.
      const text = (mode === "off" ? "Honey mode is now off. Stop applying the honey skill." : directive(mode)) +
        " This replaces every other Honey mode note, including one attached to this message.";
      require("child_process").execFileSync("lumo", ["ui", "send", text], { stdio: "ignore", timeout: 3000 });
      sent = true;
    } catch (e) {}
  }
}
process.stdout.write(out + (sent ? "" : " Applies from the next session.") + "\n");
