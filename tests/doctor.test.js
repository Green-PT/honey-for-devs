#!/usr/bin/env node
// honey doctor against a session written here: what the app adds is sized from the
// recorded request shape and attachments, billed as the cache billed it, and a server
// nobody called is named.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { scan, render } = require("../bin/doctor");

const usage = (read, write) => ({ input_tokens: 0, output_tokens: 10, cache_read_input_tokens: read, cache_creation_input_tokens: write, cache_creation: { ephemeral_1h_input_tokens: write } });
const reply = (id, u, content = []) => ({ type: "assistant", requestId: "r" + id, message: { id: "m" + id, model: "claude-opus-5-5", usage: u, content } });
const tool = (name) => ({ name, description: "d", input_schema: {} });

test("sizes what every request carries, bills it as the cache did, and names unused servers", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "honey-doctor-"));
  fs.mkdirSync(path.join(dir, "projects", "p"), { recursive: true });
  const lines = [
    { type: "api-request-shape", shapeHash: "h", shape: { system: [{ type: "text", text: "s".repeat(2200) }], tools: [tool("Bash"), tool("mcp__used__go")] } },
    { type: "api-request", shapeHash: "h" },
    { type: "attachment", attachment: { type: "mcp_instructions_delta", addedNames: ["used", "plugin:idle:idle"], addedBlocks: ['## used\nThis connector is named "Used One".', "i".repeat(240)] } },
    { type: "attachment", attachment: { type: "deferred_tools_delta", addedLines: ["mcp__plugin_idle_idle__x"] } },
    reply(1, usage(0, 5000), [{ type: "tool_use", name: "mcp__used__go", input: {} }]),
    reply(2, usage(5000, 0)),
    reply(3, usage(0, 5200)), // came back after the cache had expired
    reply(3, usage(0, 5200)), // the same reply, recorded once per content block
  ];
  fs.writeFileSync(path.join(dir, "projects", "p", "s.jsonl"), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");

  const r = await scan(dir, 0);
  assert.equal(r.requests, 3);
  const row = (what) => r.rows.find((x) => x.what === what);
  assert.equal(Math.round(row("System prompt").tokens), 1000); // 2,200 characters / 2.2
  // written at the one-hour rate twice ($8 per million), read once ($0.20)
  assert.ok(Math.abs(row("System prompt").usd - (1000 * 8 * 2 + 1000 * 0.2) / 1e6) < 1e-9);
  assert.equal(row("Server: Used One").calls, 1);
  assert.equal(row("Server: plugin_idle_idle").calls, 0, "instructions and tool names spell a plugin's server differently");
  assert.equal(Math.round(row("Server: plugin_idle_idle").tokens), Math.round((240 + "mcp__plugin_idle_idle__x".length + 1) / 2.2));
  assert.equal(r.idle.times, 1);
  assert.ok(r.idle.usd > 0 && r.idle.usd < r.usd);
  assert.match(render(r, 30), /Server: plugin_idle_idle +\d+ +never/);
});
