// The installer copies Honey to $LUMO_HOME/honey and adds it with `lumo plugin add`. These tests
// run that copy, so a file the installer forgets fails here.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, execSync, spawnSync } = require('node:child_process');
const { NAMES } = require('../scripts/build-openclaw-skills');

const INSTALL = path.join(__dirname, '..', 'bin', 'install.js');
const tmp = (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'honey-lumo-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};

// A temporary home with a stand-in `lumo` that logs its arguments.
function lumo(t) {
  const home = tmp(t);
  const bin = tmp(t);
  const log = path.join(bin, 'log');
  const fake = (code) => {
    fs.writeFileSync(path.join(bin, 'lumo'), `#!/bin/sh\necho "$*" >> "${log}"\nexit ${code}\n`, { mode: 0o755 });
    fs.writeFileSync(path.join(bin, 'lumo.cmd'), `@echo %*>> "${log}"\r\n@exit /b ${code}\r\n`);
  };
  fake(0);
  const env = { ...process.env, HOME: home, USERPROFILE: home, LUMO_HOME: path.join(home, '.lumo'), LUMO_SOCKET: '',
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'), CLAUDE_PROJECT_DIR: home, PATH: bin + path.delimiter + process.env.PATH };
  const plugin = path.join(env.LUMO_HOME, 'honey');
  const install = (...args) => spawnSync(process.execPath, [INSTALL, '--only', 'lumo', ...args], { env, encoding: 'utf8' });
  // Runs the command strings of the installed manifest, in a shell, as Lumo does.
  const project = () => {
    const root = tmp(t);
    const { hooks, ui } = JSON.parse(fs.readFileSync(path.join(plugin, 'plugin.json'), 'utf8'));
    const sh = ({ command }, LUMO_ARGS = '') => execSync(command,
      { cwd: root, env: { ...env, LUMO_ROOT: root, LUMO_ARGS }, input: '{}', encoding: 'utf8' });
    return { root, session: () => sh(hooks[0]), status: () => sh(ui.status), honey: (args) => sh(ui.commands[0], args) };
  };
  return { home, env, plugin, install, project, fake, sent: () => fs.readFileSync(log, 'utf8') };
}

test('install adds a complete plugin, uninstall removes it', (t) => {
  const { home, plugin, install, sent } = lumo(t);
  assert.match(install('--dry-run').stdout, /\[dry-run\] \$ lumo plugin add/);
  assert.deepEqual(fs.readdirSync(home), []);
  assert.equal(install().status, 0);
  assert.match(sent(), /^plugin add .*honey/);
  const manifest = JSON.parse(fs.readFileSync(path.join(plugin, 'plugin.json'), 'utf8'));
  const commands = [...manifest.hooks, manifest.ui.status, ...manifest.ui.commands].map((c) => c.command);
  assert.equal(commands.length, 3);
  // Forward slashes and no ${PLUGIN_DIR}: on Windows Lumo would fill in a path Git Bash breaks.
  for (const c of commands) assert.ok(!c.includes('\\') && fs.existsSync(c.match(/^node "([^"$]+)"$/)[1]), c);
  assert.ok(fs.existsSync(path.join(plugin, 'bin', 'check.js')));
  assert.deepEqual(fs.readdirSync(path.join(plugin, 'skills')).sort(), [...NAMES].sort());
  for (const name of NAMES) {
    // Lumo's frontmatter parser reads one line per field.
    const head = fs.readFileSync(path.join(plugin, 'skills', name, 'SKILL.md'), 'utf8').split('\n---')[0];
    assert.match(head, new RegExp(`^name: ${name}$`, 'm'));
    assert.match(head, /^description: "[^"]{20,}"$/m, name);
  }
  assert.equal(install('--uninstall').status, 0);
  assert.match(sent(), /plugin remove honey/);
  assert.ok(!fs.existsSync(plugin));
});

test('/honey sets this project, /honey default the rest', (t) => {
  const { env, install, project } = lumo(t);
  install();
  const a = project();
  const b = project();
  assert.equal(a.status(), '');
  assert.match(a.honey(''), /^🍯 Honey on \(full\)\./);
  assert.equal(a.honey('LITE'), '🍯 Honey on (lite). Applies from the next session.\n');
  assert.equal(a.status(), '🍯 honey:lite');
  assert.equal(b.status(), '');
  assert.match(a.honey('default ultra'), /^Honey default: ultra\./);
  assert.equal(a.status(), '🍯 honey:lite');
  assert.equal(b.status(), '🍯 honey:ultra');
  install(); // an update keeps the modes
  assert.equal(a.status(), '🍯 honey:lite');
  assert.match(b.honey('off'), /^Honey mode off\./);
  assert.equal(b.status(), '');
  assert.ok(!fs.existsSync(env.CLAUDE_CONFIG_DIR), "Claude Code's own state stays out of it");
});

test('the session hook adds the directive and the repo map, only while Honey is on', (t) => {
  const { install, project } = lumo(t);
  install();
  const { root, session, honey } = project();
  execFileSync('git', ['init', '-q'], { cwd: root });
  fs.mkdirSync(path.join(root, 'lib'));
  fs.writeFileSync(path.join(root, 'lib', 'a.js'), '');
  execFileSync('git', ['add', '-A'], { cwd: root });
  assert.equal(session(), '');
  honey('ultra');
  const { additional_context } = JSON.parse(session());
  assert.match(additional_context, /^Honey mode is ACTIVE \(intensity: ultra\)/);
  assert.match(additional_context, /\nRepo map .*lib\/a\.js/);
});

// Windows has no `lumo ui` yet.
test('/honey tells the running session, and says so when it could not', { skip: process.platform === 'win32' }, (t) => {
  const { env, install, project, fake, sent } = lumo(t);
  install();
  env.LUMO_SOCKET = '/tmp/x';
  const { honey } = project();
  assert.equal(honey('full'), '🍯 Honey on (full).\n');
  assert.match(sent(), /\nui send Honey mode is ACTIVE \(intensity: full\).* This replaces every other Honey mode note/);
  fake(1);
  assert.match(honey('off'), /Applies from the next session/);
});
