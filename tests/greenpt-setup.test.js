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
  if (process.platform === 'win32') assert.match(p.apiKey, /^!node -e ".*readFileSync\('[^']*\/\.config\/honey\/greenpt\.key'/);
  else assert.equal(p.apiKey, '!cat ~/.config/honey/greenpt.key');
  assert.deepEqual(p.models.map((m) => m.id), ['glm-5.3-flash', 'deepseek-x']);
  assert.equal(read(path.join(dir, 'settings.json')).defaultProvider, 'greenpt');
  APPS.pi.remove({ state });
  assert.deepEqual(read(path.join(dir, 'models.json')), { providers: {} });
  assert.deepEqual(read(path.join(dir, 'settings.json')), { theme: 'light' });
});

test('terminal: one marked block in .zshrc, removed cleanly', { skip: process.platform === 'win32' && 'Windows uses environment variables' }, () => {
  const rc = path.join(home, '.zshrc');
  write(rc, 'export A=1\n');
  APPS.terminal.setup(ctx({}));
  APPS.terminal.setup(ctx({}));
  assert.equal(fs.readFileSync(rc, 'utf8').split('>>> honey greenpt >>>').length, 2, 'block added once');
  assert.doesNotMatch(fs.readFileSync(path.join(home, '.config/honey/greenpt.env'), 'utf8'), /sk-/);
  APPS.terminal.remove();
  assert.equal(fs.readFileSync(rc, 'utf8'), 'export A=1\n');
});

test('terminal on Windows: user environment variables, theirs put back on remove', { skip: process.platform !== 'win32' }, (t) => {
  // An in-memory stand-in for HKCU\Environment: the test never touches the real one.
  const store = { OPENAI_API_KEY: 'sk-own', OPENAI_MODEL: null, OPENAI_BASE_URL: null };
  const real = APPS.terminal.userEnv;
  APPS.terminal.userEnv = {
    get: (names) => Object.fromEntries(names.map((n) => [n, store[n]])),
    set: (values) => { for (const [n, v] of Object.entries(values)) store[n] = v && v.file ? fs.readFileSync(v.file, 'utf8').trim() : v; },
  };
  t.after(() => (APPS.terminal.userEnv = real));
  require('../bin/greenpt-setup').writeKeyFile('k-green');
  const state = {};
  APPS.terminal.setup(ctx(state));
  APPS.terminal.setup(ctx(state)); // a second setup keeps what was theirs
  assert.deepEqual(store, { OPENAI_API_KEY: 'k-green', OPENAI_MODEL: 'glm-5.3-flash', OPENAI_BASE_URL: 'https://api.greenpt.ai/v1' });
  assert.ok(APPS.terminal.active());
  assert.doesNotMatch(fs.readFileSync(APPS.terminal.env(), 'utf8'), /k-green/);
  APPS.terminal.remove({ state });
  assert.deepEqual(store, { OPENAI_API_KEY: 'sk-own', OPENAI_MODEL: null, OPENAI_BASE_URL: null });
  assert.ok(!APPS.terminal.active());
  assert.deepEqual(APPS.terminal.remove({ state }).unchanged, true);
});

test('opencode: commented files keep strings and get a fresh backup each rewrite', () => {
  const file = path.join(home, '.config/opencode/opencode.jsonc');
  const text = '{\n // mine\n "model": "other/m", "cmd": "rm {a,} [b, ]",\n}';
  write(file, text);
  const state = {};
  const { note } = APPS.opencode.setup(ctx(state));
  assert.equal(read(file).cmd, 'rm {a,} [b, ]');
  const backup = note.match(/original at (\S+)$/)[1].replace('~', home);
  assert.equal(fs.readFileSync(backup, 'utf8'), text);
  APPS.opencode.remove({ state });
  assert.deepEqual(read(file), { model: 'other/m', cmd: 'rm {a,} [b, ]' }, 'no empty greenpt block left');
});

test('remove keeps a default model the user picked after setup', () => {
  const file = path.join(home, '.config/opencode/opencode.jsonc');
  const pi = path.join(home, '.pi/agent/settings.json');
  write(file, '{"model":"old/m"}');
  write(pi, '{"defaultProvider":"old","defaultModel":"m"}');
  const state = {};
  for (const a of ['opencode', 'pi']) APPS[a].setup(ctx(state));
  write(file, JSON.stringify({ ...read(file), model: 'openai/new' }));
  write(pi, JSON.stringify({ defaultProvider: 'openai', defaultModel: 'new' }));
  for (const a of ['opencode', 'pi']) APPS[a].remove({ state });
  assert.equal(read(file).model, 'openai/new');
  assert.deepEqual(read(pi), { defaultProvider: 'openai', defaultModel: 'new' });
  assert.deepEqual(state, {});
});

test('opencode: a .jsonc added after setup moves the setup, and remove clears both', () => {
  const dir = path.join(home, '.config/opencode');
  fs.rmSync(dir, { recursive: true });
  write(path.join(dir, 'opencode.json'), '{"model":"a/b"}');
  const state = {};
  APPS.opencode.setup(ctx(state));
  write(path.join(dir, 'opencode.jsonc'), '{"model":"c/d"}');
  APPS.opencode.setup(ctx(state));
  assert.deepEqual(read(path.join(dir, 'opencode.json')), { model: 'a/b' });
  APPS.opencode.remove({ state });
  assert.deepEqual(read(path.join(dir, 'opencode.jsonc')), { model: 'c/d' });
});

test('pi: a broken settings.json changes nothing', () => {
  const dir = path.join(home, '.pi/agent');
  write(path.join(dir, 'models.json'), '{"providers":{}}');
  write(path.join(dir, 'settings.json'), '{oops');
  const state = {};
  assert.throws(() => APPS.pi.setup(ctx(state)), /not valid JSON/);
  assert.equal(fs.readFileSync(path.join(dir, 'models.json'), 'utf8'), '{"providers":{}}');
  assert.deepEqual(state, {});
  fs.rmSync(dir, { recursive: true });
});

test('login refreshes set-up apps, logout undoes them before deleting the key', async (t) => {
  const http = require('http');
  const { execFile } = require('child_process');
  const server = http.createServer((req, res) => {
    const models = req.headers.authorization === 'Bearer k1' ? ['glm-1'] : ['glm-2', 'glm-3'];
    res.end(JSON.stringify(req.method === 'GET' ? { data: models.map((id) => ({ id })) } : {}));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'honey-cli-'));
  const env = { ...process.env, HOME: h, XDG_CONFIG_HOME: path.join(h, '.config'), GREENPT_BASE_URL: `http://127.0.0.1:${server.address().port}/v1`, GREENPT_API_KEY: '' };
  const honey = (args, stdin = '') => new Promise((done) => {
    const p = execFile(process.execPath, [path.join(__dirname, '../bin/honey.js'), ...args], { env }, (err, out, e) => done({ code: err ? err.code : 0, out: out + e }));
    p.stdin.end(stdin);
  });
  const file = path.join(h, '.config/opencode/opencode.json');
  const keyFile = path.join(h, '.config/honey/greenpt.key');
  write(file, '{"model":"a/b"}');
  await honey(['login'], 'k1');
  await honey(['setup', 'opencode']);
  assert.deepEqual(read(file).provider.greenpt.whitelist, ['glm-1']);
  assert.match((await honey(['login'], 'k2')).out, /Updated: opencode/);
  assert.deepEqual([read(file).provider.greenpt.whitelist, read(file).model], [['glm-3', 'glm-2'], 'greenpt/glm-3']);
  const good = fs.readFileSync(file);
  write(file, '{broken');
  assert.equal((await honey(['logout'])).code, 1);
  assert.ok(fs.existsSync(keyFile), 'key kept while an app still needs it');
  fs.writeFileSync(file, good);
  assert.equal((await honey(['logout'])).code, 0);
  assert.deepEqual(read(file), { model: 'a/b' });
  assert.ok(!fs.existsSync(keyFile));
});

test('opencode and pi offer each model the reasoning levels it takes', (t) => {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'honey-levels-'));
  const was = { HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };
  Object.assign(process.env, { HOME: h, XDG_CONFIG_HOME: path.join(h, '.config') });
  t.after(() => Object.assign(process.env, was));
  const opts = { ...ctx({}), models: ['glm-5.3-flash', 'gpt-oss-120b'] };
  const oc = path.join(h, '.config/opencode/opencode.json');
  APPS.opencode.setup(opts);
  const variants = () => Object.entries(read(oc).provider.greenpt.models).map(([, m]) => [m.reasoning, Object.values(m.variants).map((v) => v.reasoningEffort).join(' ')]);
  assert.deepEqual(variants(), [[true, 'none low medium high xhigh max'], [true, 'low medium high']]);
  // An entry an older Honey wrote is brought up to date; one the user wrote is not touched.
  const cfg = read(oc);
  cfg.provider.greenpt.models['glm-5.3-flash'] = { name: 'glm-5.3-flash', tool_call: true };
  write(oc, JSON.stringify(cfg));
  APPS.opencode.setup(opts);
  assert.equal(variants()[0][1], 'none low medium high xhigh max');

  APPS.pi.setup(opts);
  const { compat, models } = read(path.join(h, '.pi/agent/models.json')).providers.greenpt;
  assert.equal(compat.supportsDeveloperRole, false);
  assert.deepEqual(models.map((m) => m.thinkingLevelMap), [
    { off: 'none', minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'max' },
    { off: null, minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: null },
  ]);
});
