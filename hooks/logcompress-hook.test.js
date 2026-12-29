"use strict";
// End-to-end tests for the entry-time GC hook: spawn it as Claude Code would,
// feed PostToolUse JSON on stdin, assert on stdout + the CCR cache.
const { test } = require("node:test");
const assert = require("node:assert");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const HOOK = path.join(__dirname, "logcompress-hook.js");
const ESO = path.join(__dirname, "..", "bin", "eso.js");

function runHook(toolOutput, { mode = "full", command = "cat log", response = {} } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "honey-gc-test-"));
  const ccrDir = path.join(tmp, "ccr");
  fs.writeFileSync(path.join(tmp, ".honey-active"), mode);
  const stdout = execFileSync("node", [HOOK], {
    input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, tool_response: { stdout: toolOutput, stderr: "warn", interrupted: false, ...response } }),
    env: { ...process.env, CLAUDE_CONFIG_DIR: tmp, HONEY_CCR_DIR: ccrDir },
    encoding: "utf8",
  });
  return { stdout, ccrDir };
}

const bigArray = Array.from({ length: 50 }, (_, i) => ({
  id: i, level: i === 37 ? "error" : "info", msg: `event ${i} on worker ${i % 4}: request handled by the worker, nothing else to report here`,
}));
const bigArrayJson = JSON.stringify(bigArray);

test("big uniform JSON array is crushed, stashed, and retrievable", () => {
  const { stdout, ccrDir } = runHook(bigArrayJson);
  const out = JSON.parse(stdout).hookSpecificOutput;
  assert.strictEqual(out.hookEventName, "PostToolUse");
  // Bash drops a bare-string replacement (anthropics/claude-code#68951): must be its output object
  assert.strictEqual(typeof out.updatedToolOutput, "object");
  assert.strictEqual(out.updatedToolOutput.interrupted, false);
  assert.strictEqual(out.updatedToolOutput.stderr, "warn", "tool's own fields survive");

  const [viewJson, note] = out.updatedToolOutput.stdout.split("\n[honey: ");
  const view = JSON.parse(viewJson);
  assert.ok(view.length < bigArray.length, "view is smaller than the original");
  assert.ok(view.some((r) => r.id === 37), "anomaly row survives the crush");
  assert.ok(!view.some((r) => "_ccr" in r), "the note says it, no marker row");
  assert.match(note, /^15 of 50 rows shown.* By level: info 49, error 1\. /, "counts are done for the model");

  // The note names the saved file itself: `eson` is not on PATH for plugin or app installs.
  const file = note.match(/one per line: (\S+) /)[1];
  const saved = fs.readFileSync(file, "utf8");
  assert.deepStrictEqual(JSON.parse(saved), bigArray);
  assert.strictEqual(saved.split("\n").filter((l) => l.includes('"id":37,')).length, 1, "a grep for one row returns one line");
  const hash = path.basename(file, ".json");
  const [entry] = fs.readFileSync(path.join(ccrDir, "..", ".honey-compress-ledger.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.deepStrictEqual([entry.agent, entry.before, entry.after], ["claude", bigArrayJson.length, out.updatedToolOutput.stdout.length], "the saving is on record");
  const restored = execFileSync("node", [ESO, "retrieve", hash], {
    env: { ...process.env, HONEY_CCR_DIR: ccrDir },
    encoding: "utf8",
  });
  assert.deepStrictEqual(JSON.parse(restored), bigArray, "retrieve restores the original");
});

test("reading a saved original back is never compressed again", () => {
  for (const command of ["cat /tmp/honey-ccr/0123456789abcdef.json", "eson retrieve 0123456789abcdef"])
    assert.strictEqual(runHook(bigArrayJson, { command }).stdout, "", command);
});

test("a JSON array under 5,000 characters is left alone: a look-up would cost more than the sample saves", () => {
  const small = JSON.stringify(Array.from({ length: 50 }, (_, i) => ({ number: 400 + i, state: i % 9 ? "open" : "closed", author: `user${i % 11}` })));
  assert.ok(small.length > 2000 && small.length < 5000);
  assert.strictEqual(runHook(small).stdout, "");
});

test("the outlier in a number column is always in the sample", () => {
  const rows = Array.from({ length: 120 }, (_, i) => ({ id: `req-${i}`, path: ["/a", "/b", "/c"][i % 3], ms: i === 70 ? 8421 : 40 + (i % 50), host: "api.internal" }));
  const { stdout } = runHook(JSON.stringify(rows));
  const [view, note] = JSON.parse(stdout).hookSpecificOutput.updatedToolOutput.stdout.split("\n[honey: ");
  assert.ok(JSON.parse(view).some((r) => r.ms === 8421), "the slowest request is shown");
  assert.match(note, /^1[5-9] of 120 rows shown \(first, last, a sample, each number column's lowest and highest\)\. By path: /);
});

test("output the client already shortened itself is left alone", () => {
  const { stdout } = runHook(bigArrayJson, { response: { persistedOutputPath: "/x/full.txt", persistedOutputSize: 90000 } });
  assert.strictEqual(stdout, "");
});

test("saved originals are for the user only, and never go to someone else's folder", { skip: process.platform === "win32" }, () => {
  const { stash } = require("./shrink");
  const mode = (p) => fs.statSync(p).mode & 0o777;
  const { ccrDir } = runHook(bigArrayJson);
  assert.deepStrictEqual([mode(ccrDir), mode(path.join(ccrDir, fs.readdirSync(ccrDir)[0]))], [0o700, 0o600]);

  const dir = path.join(path.dirname(ccrDir), "old");
  fs.mkdirSync(dir, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, "a.json"), "x", { mode: 0o644 });
  const chosen = process.env.HONEY_CCR_DIR;
  const { getuid } = process;
  delete process.env.HONEY_CCR_DIR;
  try {
    stash("x", dir, "a");
    assert.deepStrictEqual([mode(dir), mode(path.join(dir, "a.json"))], [0o700, 0o600], "what an older version left is closed");
    process.getuid = () => getuid() + 1;
    assert.throws(() => stash("x", dir, "b"), /belongs to another user/);
  } finally {
    process.getuid = getuid;
    if (chosen !== undefined) process.env.HONEY_CCR_DIR = chosen;
  }
  assert.ok(!fs.existsSync(path.join(dir, "b.json")));
});

test("small output passes through untouched", () => {
  const { stdout } = runHook(JSON.stringify([{ a: 1 }, { a: 2 }]));
  assert.strictEqual(stdout, "");
});

test("honey off → passthrough even for big arrays", () => {
  const { stdout } = runHook(bigArrayJson, { mode: "off" });
  assert.strictEqual(stdout, "");
});

test("guard entry file stays parseable on old node (no ??/?./arrows/templates/bare catch)", () => {
  const src = fs.readFileSync(HOOK, "utf8").replace(/\/\/[^\n]*/g, ""); // strip comments
  for (const [re, what] of [
    [/\?\?/, "nullish coalescing"],
    [/\?\./, "optional chaining"],
    [/=>/, "arrow function"],
    [/`/, "template literal"],
    [/catch\s*\{/, "optional catch binding"],
    [/\b(const|let)\b/, "const/let"],
  ]) {
    assert.ok(!re.test(src), `guard must not use ${what} — old node fails at parse`);
  }
});

test("repetitive non-JSON text falls back to line collapse", () => {
  const lines = Array.from({ length: 40 }, () => "retrying connection to db-01...").join("\n");
  const { stdout } = runHook(lines);
  const out = JSON.parse(stdout).hookSpecificOutput.updatedToolOutput.stdout;
  assert.match(out, /⟨×40⟩/);
  assert.match(out, /Full output: \S+[0-9a-f]{16}\.json — grep it/);
});

test("grep output names each file once and loses nothing", () => {
  const { groupByFile } = require("./shrink");
  const long = "src/components/settings/panel.js";
  const block = [...Array(12)].map((_, i) => `${long}${i % 4 === 3 ? "-" : ":"}${i + 1}${i % 4 === 3 ? "-" : ":"}  const a${i} = "x:y";`);
  const raw = ["$ grep", ...block, "--", "other.js:3:single", "https://example.com/a:1", "09:30:01 tick"].join("\n");
  const view = groupByFile(raw);
  assert.ok(view.length < raw.length * 0.75);
  assert.deepStrictEqual(view.split("\n").slice(0, 3), ["$ grep", long + ":", ' 1:  const a0 = "x:y";']);
  assert.ok(view.endsWith(["--", "other.js:3:single", "https://example.com/a:1", "09:30:01 tick"].join("\n")), "anything else is untouched");
  const back = view.split("\n").flatMap((l) => l === long + ":" ? [] : l.startsWith(" ") ? [long + (/^ \d+-/.test(l) ? "-" : ":") + l.slice(1)] : [l]);
  assert.strictEqual(back.join("\n"), raw, "the original can be rebuilt");
  assert.strictEqual(groupByFile("a.js:1:x\na.js:2:y\na.js:3:z"), null, "small output keeps its layout");
});

test("one very long line does not hang the hook", () => {
  const { groupByFile } = require("./shrink");
  const start = Date.now();
  groupByFile(".".repeat(200000));
  assert.ok(Date.now() - start < 1000);
});

test("random grep output mixed with plain lines can always be rebuilt", () => {
  const { groupByFile } = require("./shrink");
  let seed = 1;
  const int = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const block = () => {
    const file = `src/components/m${int(4)}/panel.js`;
    const hits = Array.from({ length: 1 + int(9) }, (_, i) => `${file}${int(3) ? ":" : "-"}${i + 1}`)
      .map((l) => l + l.match(/([:-])\d+$/)[1] + ["const a = 1;", "", "  x: y", "// src/x.js:3"][int(4)]);
    return [...hits, ["--", "done", "", "  indented summary", " 12:indented like a hit"][int(5)]];
  };
  const rebuild = (view) => {
    let file = null;
    return view.split("\n").flatMap((l) => {
      if (/^[^\s:]+\/[^\s:]+:$/.test(l)) { file = l.slice(0, -1); return []; }
      if (file && l.startsWith(" ")) return [file + (/^ \d+-/.test(l) ? "-" : ":") + l.slice(1)];
      file = null;
      return [l];
    }).join("\n");
  };
  let grouped = 0;
  for (let i = 0; i < 2000; i++) {
    const raw = Array.from({ length: 4 + int(6) }, block).flat().join("\n");
    const view = groupByFile(raw);
    if (!view) continue;
    grouped++;
    assert.strictEqual(rebuild(view), raw);
  }
  assert.ok(grouped > 1000, `only ${grouped} of 2000 were grouped`);
});
