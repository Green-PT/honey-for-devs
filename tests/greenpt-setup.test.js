// Guards `honey setup`: each app gets exactly the key's models and a reference to
// the key file (never the key), and --remove restores the config it found.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'honey-setup-'));
process.env.HOME = home;
process.env.XDG_CONFIG_HOME = path.join(home, '.config');
delete process.env.PI_CODING_AGENT_DIR;
delete process.env.ZDOTDIR;
const { APPS, parseJsonc } = require('../bin/greenpt-setup');

const ctx = (state) => ({ base: 'https://api.greenpt.ai/v1', models: ['glm-5.3-flash', 'deepseek-x'], model: 'glm-5.3-flash', state });
const read = (f) => parseJsonc(fs.readFileSync(f, 'utf8')).json;
const write = (f, s) => (fs.mkdirSync(path.dirname(f), { recursive: true }), fs.writeFileSync(f, s));

test('jsonc: comments and trailing commas, strings untouched', () => {
  const { json, comments } = parseJsonc('{\n // c\n "u": "http://x//y", /* b */ "a": [1,],\n}');
  assert.deepEqual(json, { u: 'http://x//y', a: [1] });
  assert.ok(comments);
});

test('opencode: writes the winning .jsonc, whitelists models, round-trips', () => {
  const jsonc = path.join(home, '.config/opencode/opencode.jsonc');
  const original = { model: 'other/m', provider: { greenpt: { options: { apiKey: 'sk-own' }, models: { 'glm-5.3-flash': { name: 'GLM' } } } } };
  write(jsonc, JSON.stringify(original));
  write(path.join(home, '.config/opencode/opencode.json'), '{}');
  const state = {};
  APPS.opencode.setup(ctx(state));
  APPS.opencode.setup(ctx(state)); // re-run must not lose the originals
  const cfg = read(jsonc);
  const g = cfg.provider.greenpt;
  assert.equal(cfg.model, 'greenpt/glm-5.3-flash');
  assert.deepEqual(g.whitelist, ['glm-5.3-flash', 'deepseek-x']);
  assert.match(g.options.apiKey, /^\{file:.*honey\/greenpt\.key\}$/);
  assert.equal(g.models['glm-5.3-flash'].name, 'GLM', 'existing metadata kept');
  assert.ok(fs.existsSync(jsonc + '.honey-backup'));
  APPS.opencode.remove({ state });
  assert.deepEqual(read(jsonc), original);
});

test('pi: provider + default model, restored on remove', () => {
  const dir = path.join(home, '.pi/agent');
  write(path.join(dir, 'settings.json'), '{"theme":"light"}');
  const state = {};
  APPS.pi.setup(ctx(state));
  const p = read(path.join(dir, 'models.json')).providers.greenpt;
  assert.equal(p.apiKey, '!cat ~/.config/honey/greenpt.key');
  assert.deepEqual(p.models.map((m) => m.id), ['glm-5.3-flash', 'deepseek-x']);
  assert.equal(read(path.join(dir, 'settings.json')).defaultProvider, 'greenpt');
  APPS.pi.remove({ state });
  assert.deepEqual(read(path.join(dir, 'models.json')), { providers: {} });
  assert.deepEqual(read(path.join(dir, 'settings.json')), { theme: 'light' });
});

test('terminal: one marked block in .zshrc, removed cleanly', () => {
  const rc = path.join(home, '.zshrc');
  write(rc, 'export A=1\n');
  APPS.terminal.setup(ctx({}));
  APPS.terminal.setup(ctx({}));
  assert.equal(fs.readFileSync(rc, 'utf8').split('>>> honey greenpt >>>').length, 2, 'block added once');
  assert.doesNotMatch(fs.readFileSync(path.join(home, '.config/honey/greenpt.env'), 'utf8'), /sk-/);
  APPS.terminal.remove();
  assert.equal(fs.readFileSync(rc, 'utf8'), 'export A=1\n');
});
