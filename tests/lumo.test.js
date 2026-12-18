#!/usr/bin/env node
// The Lumo Code package (.lumo/skills/ + plugin.json + hooks/lumo-*.js) is
// generated from skills/ by scripts/build-lumo-skills.js. These tests fail if
// the committed copies are stale, if a description breaks Lumo's line-based
// frontmatter parser, or if the hooks stop speaking Lumo's hook protocol.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('node:child_process');
const { NAMES, render, outPath, LUMO_DESCRIPTIONS } = require('../scripts/build-lumo-skills');
const { sourceBody } = require('../scripts/build-openclaw-skills');

const ROOT = path.join(__dirname, '..');
const HOOKS = path.join(ROOT, 'hooks');

function run(script, args, { env = {}, input = '' } = {}) {
  return execFileSync(process.execPath, [path.join(HOOKS, script)].concat(args || []), {
    input,
    env: { ...process.env, ...env },
    encoding: 'utf8',
  });
}

function tempDirs() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'honey-lumo-home-'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'honey-lumo-proj-'));
  return { home, root, env: { LUMO_HOME: home, LUMO_ROOT: root } };
}

for (const name of NAMES) {
  test(`${name}: committed Lumo skill matches the generator`, () => {
    const onDisk = fs.readFileSync(outPath(name), 'utf8').replace(/\r\n/g, '\n');
    assert.equal(onDisk, render(name), 'stale — run: node scripts/build-lumo-skills.js');
  });

  test(`${name}: body is the canonical skills/${name} body, verbatim`, () => {
    const onDisk = fs.readFileSync(outPath(name), 'utf8').replace(/\r\n/g, '\n');
    assert.ok(onDisk.endsWith(sourceBody(name)), 'body drifted from skills/' + name);
  });

  test(`${name}: description is one line, no double quotes`, () => {
    const d = LUMO_DESCRIPTIONS[name];
    assert.ok(d && !d.includes('\n') && !d.includes('"'));
  });
}

test('plugin.json is valid and wires the Lumo skills, hook, status and /honey command', () => {
  const p = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugin.json'), 'utf8'));
  assert.equal(p.name, 'honey');
  assert.equal(p.skills, '.lumo/skills');
  assert.ok(p.hooks.some((h) => h.event === 'session_start' && h.command.includes('lumo-session.js')));
  assert.ok(p.ui.status.command.includes('lumo-status.js'));
  const cmd = p.ui.commands.find((c) => c.name === 'honey');
  assert.ok(cmd && cmd.command.includes('lumo-command.js') && cmd.command.includes('$LUMO_ARGS'));
  for (const name of NAMES) assert.ok(fs.existsSync(outPath(name)), `missing .lumo/skills/${name}`);
});

test('lumo-state: default, per-project override and off', () => {
  const { env } = tempDirs();
  assert.equal(run('lumo-state.js', ['get'], { env }), 'off');
  assert.equal(run('lumo-state.js', ['set', 'default', 'full'], { env }), 'default full');
  assert.equal(run('lumo-state.js', ['get'], { env }), 'full');
  assert.equal(run('lumo-state.js', ['set', 'lite'], { env }), 'lite');
  assert.equal(run('lumo-state.js', ['get'], { env }), 'lite');
  assert.equal(run('lumo-state.js', ['off'], { env }), 'off');
  assert.equal(run('lumo-state.js', ['get'], { env }), 'off');
});

test('lumo-session: injects additional_context only while Honey is active', () => {
  const { env } = tempDirs();
  assert.equal(run('lumo-session.js', [], { env, input: '{}' }), '');
  run('lumo-state.js', ['set', 'default', 'ultra'], { env });
  const out = JSON.parse(run('lumo-session.js', [], { env, input: '{"event":"session_start"}' }));
  assert.match(out.additional_context, /Honey mode is ACTIVE \(intensity: ultra\)/);
});

test('lumo-status: shows the badge only while Honey is active', () => {
  const { env } = tempDirs();
  assert.equal(run('lumo-status.js', [], { env, input: '{}' }), '');
  run('lumo-state.js', ['set', 'default', 'full'], { env });
  assert.equal(run('lumo-status.js', [], { env, input: '{}' }), '🍯 honey:full');
});

test('lumo-command: /honey sets the mode and prints the result', () => {
  const { env } = tempDirs();
  assert.equal(run('lumo-command.js', ['lite'], { env }), '🍯 Honey on (lite).\n');
  assert.equal(run('lumo-state.js', ['get'], { env }), 'lite');
  assert.equal(run('lumo-command.js', ['off'], { env }), 'Honey mode off.\n');
  assert.equal(run('lumo-state.js', ['get'], { env }), 'off');
  assert.equal(run('lumo-command.js', ['default', 'ultra'], { env }), 'Honey default: ultra.\n');
  // The project's `off` override still wins over the global default...
  assert.equal(run('lumo-state.js', ['get'], { env }), 'off');
  // ...and a project without its own override gets the new default.
  const other = tempDirs();
  assert.equal(run('lumo-state.js', ['get'], { env: { LUMO_HOME: env.LUMO_HOME, LUMO_ROOT: other.root } }), 'ultra');
});

test('installer has a Lumo Code agent and no duplicate ids', () => {
  const { CLI_AGENTS, RULE_AGENTS } = require('../bin/install');
  const lumo = CLI_AGENTS.find((a) => a.id === 'lumo');
  assert.ok(lumo, 'lumo missing from CLI_AGENTS');
  assert.ok(!RULE_AGENTS.some((a) => a.id === 'lumo'));
  const ids = [...CLI_AGENTS, ...RULE_AGENTS].map((a) => a.id);
  assert.equal(new Set(ids).size, ids.length);
});
