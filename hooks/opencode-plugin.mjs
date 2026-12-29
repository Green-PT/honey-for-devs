// OpenCode plugin: compresses big bash output before the model reads it (shrink.js).
// bin/install.js copies this to <opencode config>/plugins/honey.js, next to the
// <opencode config>/honey/ runtime it imports — it does not run from this directory.
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import shrinker from "../honey/hooks/shrink.js";
import state from "../honey/hooks/honey-state.js";

const rules = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "AGENTS.md");
// OpenCode lets agents read its own temp dir without asking, unlike the rest of tmp.
const dir = path.join(os.tmpdir(), "opencode", "honey-ccr");

export default async function honey({ directory }) {
  return {
    "tool.execute.after": async (input, output) => {
      try {
        if (input.tool !== "bash" || !state.agentOn(rules, directory)) return;
        if (output.metadata?.truncated) return; // OpenCode cut it and saved the full output itself
        const who = { agent: "opencode", session: input.sessionID };
        output.output = shrinker.shrink(output.output, input.args?.command, dir, who) ?? output.output;
      } catch {} // fail open — keep the original output
    },
  };
}
