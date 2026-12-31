// OpenCode plugin: compresses big shell output before the model reads it (shrink.js).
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

// The shorter text, or null to keep the original. `metadata.truncated`: OpenCode cut it and
// saved the full output itself.
const shorter = (text, metadata, command, session, directory) =>
  metadata?.truncated || !state.agentOn(rules, directory) ? null : shrinker.shrink(text, command, dir, { agent: "opencode", session });

export default {
  id: "honey",
  // OpenCode 1, from 1.18.29
  async server({ directory }) {
    return {
      "tool.execute.after": async (input, output) => {
        try {
          if (input.tool === "bash") output.output = shorter(output.output, output.metadata, input.args?.command, input.sessionID, directory) ?? output.output;
        } catch {} // fail open — keep the original output
      },
    };
  },
  // OpenCode 2
  async setup(ctx) {
    await ctx.tool.hook("execute.after", (event) => {
      try {
        // In code mode a script reads the output, not the model.
        if (event.tool !== "shell" || event.status !== "completed" || event.codemode) return;
        const { content, metadata } = event.result;
        const [first, ...notices] = content; // the output, then what OpenCode says about it
        const text = first.type === "text" && shorter(first.text, metadata, event.input?.command, event.sessionID, ctx.location.directory);
        if (text) event.result = { ...event.result, content: [{ ...first, text }, ...notices] };
      } catch {} // fail open — keep the original output
    });
  },
};
