#!/usr/bin/env node
"use strict";
// PostToolUse hook for Claude Code and (with --codex) Codex — context GC at entry. Big
// Bash output is compressed BEFORE it lands in context (history is immutable once it's
// in — no hook can rewrite it later). What gets compressed, and where the original goes:
// shrink.js. Loaded via logcompress-hook.js (ES5 guard — keeps old node from parsing the
// `??` here). Fail-open everywhere: any uncertainty → no output → the original result
// reaches the model unchanged.
const fs = require("fs");
const { shrink } = require("./shrink");
const { activeMode, agentOn } = require("./honey-state.js");

// Claude Code: `updatedToolOutput` MUST be Bash's output object ({stdout, stderr,
// interrupted, …}); a bare string is silently dropped (anthropics/claude-code#68951,
// closed as working-as-designed). Replace only stdout, keep the tool's own fields.
function claudeReply(resp, stdout) {
  const base = resp && typeof resp === "object" ? resp : { stderr: "", interrupted: false };
  return { hookSpecificOutput: { hookEventName: "PostToolUse", updatedToolOutput: { ...base, stdout } } };
}
// Codex has no updatedToolOutput. `continue: false` + `reason` is its way to swap what
// the model sees: for PostToolUse it replaces the result and the turn carries on.
// `decision: "block"` swaps it too, but records the command as failed.
// In "code mode" (OpenAI's current models) commands run inside a script and Codex ignores
// a replaced result, so those calls — ids `exec-…` — are left alone. Compression reaches
// models that call the shell directly, like GreenPT's through `honey launch codex`.
function codexReply(text) {
  return { continue: false, stopReason: "Honey compressed this output", reason: text };
}

try {
  const codex = process.argv.includes("--codex");
  const input = JSON.parse(fs.readFileSync(0, "utf8"));
  const on = codex ? agentOn(require("path").join(__dirname, "..", "..", "AGENTS.md"), input.cwd) : activeMode(input.cwd);
  const ignored = codex && String(input.tool_use_id).startsWith("exec-");
  if (on && !ignored && (input.tool_name || input.toolName) === "Bash") {
    const resp = input.tool_response ?? input.toolResponse ?? input.tool_result;
    // Above its own limit the client hands hooks only the first part of the output and shows the
    // model its own preview plus the full file. Folding that part gives wrong counts and a "Full
    // output" file that is not full, so such a result is left alone.
    if (resp && resp.persistedOutputPath) process.exit(0);
    const text = typeof resp === "string" ? resp
      : resp && typeof resp === "object" ? (resp.stdout ?? resp.output ?? resp.content ?? "") : "";
    const who = { agent: codex ? "codex" : "claude", session: input.transcript_path, ...(input.model && { model: input.model }) };
    const view = shrink(text, (input.tool_input ?? input.toolInput)?.command, undefined, who);
    if (view) process.stdout.write(JSON.stringify(codex ? codexReply(view) : claudeReply(resp, view)));
  }
} catch {} // fail open — never corrupt a tool result
