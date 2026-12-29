'use strict';
// `honey launch` end to end against stand-in agents and a local GreenPT: the agent gets
// the key's models for that run only, and a model picked inside it does not outlive it.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const WIN = process.platform === 'win32';
// Where Claude Desktop keeps its gateway profile, under the test's home.
const claude3p = (h) => (WIN ? path.join(h, 'Claude-3p') : path.join(h, 'Library/Application Support/Claude-3p'));

const CATALOG = { models: [
  { slug: 'gpt-lite', tool_mode: 'code_mode_only', use_responses_lite: true, base_instructions: 'x' },
  { slug: 'gpt-x', display_name: 'X', context_window: 9, supported_reasoning_levels: ['xhigh', 'max', 'ultra'].map((effort) => ({ effort })), use_responses_lite: false, model_messages: {}, base_instructions: 'You are Codex, an agent based on GPT-5.5. Go.' },
] };

// Logs its arguments, picks a model the way /model does, then exits or waits to be stopped.
const FAKE = `#!${process.execPath}
const fs = require('fs'), a = process.argv.slice(2), E = process.env;
if (a[0] === '--version') process.exit(E.FAKE_BROKEN ? 1 : 0);
if (a[0] === 'debug') { console.log(E.FAKE_CATALOG); process.exit(0); }
const cat = (a.find((x) => x.startsWith('model_catalog_json=')) || '').split('=')[1];
fs.writeFileSync(E.FAKE_LOG, JSON.stringify({ a, base: E.ANTHROPIC_BASE_URL, cat: cat && JSON.parse(cat), models: cat && JSON.parse(fs.readFileSync(JSON.parse(cat), 'utf8')).models }));
if (E.FAKE_WRITE) fs.writeFileSync(E.FAKE_FILE, E.FAKE_WRITE);
if (E.FAKE_WAIT) { console.log('ready'); setInterval(() => {}, 1e3); }
`;

async function setup(t) {
  const server = http.createServer((q, r) => r.end(JSON.stringify({ data: (process.env.FAKE_MODELS || 'glm1,glm1-honey,bge-embed').split(',').map((id) => ({ id })) })));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'honey-launch-'));
  t.after(() => { server.close(); fs.rmSync(h, { recursive: true, force: true }); });
  // On Windows a stand-in is what npm installs: a .cmd shim that runs a script.
  for (const n of ['codex', 'claude']) {
    if (!WIN) fs.writeFileSync(path.join(h, n), FAKE, { mode: 0o755 });
    else fs.writeFileSync(path.join(h, n + '.js'), FAKE), fs.writeFileSync(path.join(h, n + '.cmd'), `@node "%~dp0\\${n}.js" %*\r\n`);
  }
  const env = {
    ...process.env, HOME: h, XDG_CONFIG_HOME: path.join(h, '.config'), CODEX_HOME: h, CLAUDE_CONFIG_DIR: h, LOCALAPPDATA: h, PATH: WIN ? h + path.delimiter + process.env.PATH : `${h}:/usr/bin:/bin`,
    GREENPT_BASE_URL: `http://127.0.0.1:${server.address().port}/v1`, GREENPT_API_KEY: 'k', FAKE_LOG: path.join(h, 'log'), FAKE_CATALOG: JSON.stringify(CATALOG),
  };
  const launch = (agent, extra = {}, signal) => new Promise((done) => {
    const p = spawn(process.execPath, [path.join(__dirname, '../bin/honey.js'), 'launch', agent, 'arg'], { env: { ...env, ...extra } });
    let out = '';
    p.stderr.on('data', (d) => (out += d));
    p.stdout.on('data', (d) => { out += d; if (signal && /ready/.test(out)) p.kill(signal); });
    p.on('close', (code) => done({ code, out }));
  });
  return { h, env, launch, log: () => JSON.parse(fs.readFileSync(env.FAKE_LOG, 'utf8')) };
}

test('codex gets the GreenPT models, and its own model back afterwards', async (t) => {
  const { h, launch, log } = await setup(t);
  const file = path.join(h, 'config.toml');
  const mine = 'model = "gpt-x"\nmodel_reasoning_effort = "high"\nnotify = ["a"]\n\n[profiles.p]\nmodel = "other"\n';
  const picked = 'model = "glm1-honey"\nnotify = ["a"]\n\n[profiles.p]\nmodel = "other"\n\n[projects."/x"]\ntrust_level = "trusted"\n';
  fs.writeFileSync(file, mine);
  const r = await launch('codex', { FAKE_WRITE: picked, FAKE_FILE: file });
  assert.equal(r.code, 0, r.out);
  const { a, models, cat } = log();
  assert.deepEqual(a.slice(-3), ['-m', 'glm1', 'arg']);
  assert.deepEqual(models.map((m) => m.slug), ['glm1', 'glm1-honey']);
  assert.deepEqual([models[0].context_window, models[0].supported_reasoning_levels.map((l) => l.effort), models[0].model_messages], [9, ['none', 'low', 'medium', 'high'], null]);
  assert.equal(models[0].base_instructions, 'You are Codex, an agent. Go.');
  assert.ok(!fs.existsSync(cat), 'the temporary model list is gone');
  const now = fs.readFileSync(file, 'utf8');
  assert.match(now, /^model = "gpt-x"$/m);
  assert.match(now, /^model_reasoning_effort = "high"$/m);
  assert.match(now, /\[profiles\.p\]\nmodel = "other"\n\n\[projects\."\/x"\]\ntrust_level = "trusted"/, 'everything else Codex wrote stays');
});

test('a model the user picks for themselves is left alone', async (t) => {
  const { h, launch } = await setup(t);
  const file = path.join(h, 'config.toml');
  fs.writeFileSync(file, 'model = "gpt-x"\n');
  await launch('codex', { FAKE_WRITE: 'model = "gpt-new"\n', FAKE_FILE: file });
  assert.equal(fs.readFileSync(file, 'utf8'), 'model = "gpt-new"\n');
});

// Windows has no signals to send: a kill ends the process outright (the next launch undoes it).
for (const signal of ['SIGHUP', 'SIGTERM']) {
  test(`claude: closing the window (${signal}) restores the model too`, { skip: WIN && 'no signals on Windows' }, async (t) => {
    const { h, launch, log } = await setup(t);
    const file = path.join(h, 'settings.json');
    fs.writeFileSync(file, '{"model":"opus","env":{"A":"1"}}');
    await launch('claude', { FAKE_WRITE: '{"model":"glm1-honey","env":{"A":"2"}}', FAKE_FILE: file, FAKE_WAIT: '1' }, signal);
    const { a, base } = log();
    assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
    const { modelPicker } = JSON.parse(a[a.indexOf('--settings') + 1]);
    assert.deepEqual([modelPicker.replaceBuiltInOptions, modelPicker.options.map((o) => o.model)], [true, ['glm1', 'glm1-honey']]);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { model: 'opus', env: { A: '2' } });
  });
}

test('a launch that was killed outright is undone by the next one', async (t) => {
  const { h, launch } = await setup(t);
  const file = path.join(h, 'settings.json');
  fs.writeFileSync(file, '{"model":"opus"}');
  await launch('claude');
  fs.writeFileSync(file, '{"model":"glm1"}'); // what a kill -9 leaves behind
  await launch('claude');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).model, 'opus');
});

test('no model of their own before: none afterwards', async (t) => {
  const { h, launch } = await setup(t);
  const file = path.join(h, 'settings.json');
  await launch('claude', { FAKE_WRITE: '{"model":"glm1","x":1}', FAKE_FILE: file });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { x: 1 });
});

test('a broken install says how to fix it', async (t) => {
  const { launch } = await setup(t);
  const r = await launch('claude', { FAKE_BROKEN: '1' });
  assert.equal(r.code, 1);
  assert.match(r.out, /claude is not installed, or its install is broken\. Install it again: (curl|irm)/);
});

const MINE = 'model = "gpt-x"\nmodel_reasoning_effort = "high"\nnotify = ["a"]\n\n[profiles.p]\nmodel = "other"\n\n[model_providers.greenpt]\nname = "mine"\nbase_url = "x"\n\n[tui]\na = 1\n';

async function session(t, h, env, agent = 'codex') {
  const p = spawn(process.execPath, [path.join(__dirname, '../bin/honey.js'), 'session', agent], { env });
  t.after(() => p.kill('SIGKILL'));
  const ready = await new Promise((ok, no) => {
    p.stdout.once('data', (d) => ok(JSON.parse(d)));
    p.stderr.once('data', (d) => no(new Error(String(d))));
  });
  return { p, ready, ended: new Promise((r) => p.on('exit', r)) };
}

test('session: the Codex app is on GreenPT until stdin closes, then exactly as before', async (t) => {
  const { h, env } = await setup(t);
  const file = path.join(h, 'config.toml');
  fs.writeFileSync(file, MINE, { mode: 0o600 });
  const { p, ready, ended } = await session(t, h, env);
  assert.deepEqual([ready.ready, ready.model], ['codex', 'glm1']);
  const on = fs.readFileSync(file, 'utf8');
  assert.match(on, /^model = "glm1"\nmodel_provider = "greenpt"\nmodel_catalog_json = "/);
  assert.equal(on.match(/\[model_providers\.greenpt\]/g).length, 1);
  assert.doesNotMatch(on, /gpt-x|"mine"/);
  // What the app writes meanwhile: another GreenPT model, and something of its own.
  fs.writeFileSync(file, on.replace('model = "glm1"', 'model = "glm1-honey"\nmodel_reasoning_effort = "none"').replace('a = 1', 'a = 1\nseen = true'));
  p.stdin.end();
  await ended;
  const off = fs.readFileSync(file, 'utf8');
  for (const part of ['model = "gpt-x"\nmodel_reasoning_effort = "high"\n', 'notify = ["a"]', '[profiles.p]\nmodel = "other"', '[model_providers.greenpt]\nname = "mine"\nbase_url = "x"', 'a = 1\nseen = true']) assert.ok(off.includes(part), part + '\n---\n' + off);
  assert.doesNotMatch(off, /glm1|model_catalog_json|bearer/);
  if (!WIN) assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test('session: killed outright, `honey restore` undoes it, and only once', async (t) => {
  const { h, env } = await setup(t);
  const file = path.join(h, 'config.toml');
  fs.writeFileSync(file, 'model = "gpt-x"\n');
  const { p, ended } = await session(t, h, env);
  p.kill('SIGKILL');
  await ended;
  const left = fs.readFileSync(file, 'utf8');
  assert.match(left, /greenpt/);
  if (!WIN) assert.equal(fs.statSync(file).mode & 0o777, 0o600, 'it holds the token');
  // Another program on the port the session had is not the session.
  const other = require('http').createServer((q, r) => r.end('hi'));
  await new Promise((r) => other.listen(Number(left.match(/127\.0\.0\.1:(\d+)/)[1]), '127.0.0.1', r));
  t.after(() => (other.closeAllConnections(), other.close()));
  const restore = () => new Promise((r) => spawn(process.execPath, [path.join(__dirname, '../bin/honey.js'), 'restore'], { env }).on('exit', r));
  await restore();
  assert.equal(fs.readFileSync(file, 'utf8'), 'model = "gpt-x"\n');
  fs.writeFileSync(file, 'model = "gpt-new"\n');
  await restore();
  assert.equal(fs.readFileSync(file, 'utf8'), 'model = "gpt-new"\n');
});

test('session: restore leaves a running one alone, and a replaced one does not undo its successor', async (t) => {
  const { h, env } = await setup(t);
  const file = path.join(h, 'config.toml');
  fs.writeFileSync(file, 'model = "gpt-x"\n');
  const first = await session(t, h, env);
  const on = fs.readFileSync(file, 'utf8');
  await new Promise((r) => spawn(process.execPath, [path.join(__dirname, '../bin/honey.js'), 'restore'], { env }).on('exit', r));
  assert.equal(fs.readFileSync(file, 'utf8'), on);
  const second = await session(t, h, env);
  const newer = fs.readFileSync(file, 'utf8');
  first.p.stdin.end();
  await first.ended;
  assert.equal(fs.readFileSync(file, 'utf8'), newer);
  second.p.stdin.end();
  await second.ended;
  assert.equal(fs.readFileSync(file, 'utf8'), 'model = "gpt-x"\n');
});

test('session: no Codex config before, an empty one after', { skip: WIN && 'no signals on Windows' }, async (t) => {
  const { h, env } = await setup(t);
  const { p, ended } = await session(t, h, env);
  p.kill('SIGTERM');
  await ended;
  assert.equal(fs.readFileSync(path.join(h, 'config.toml'), 'utf8').trim(), '');
});

// Claude Desktop's gateway profile: theirs before, GreenPT while on, theirs after.
for (const [name, mine] of [['with a gateway of their own', { mode: '3p', meta: { appliedId: 'a', entries: [{ id: 'a', name: 'Mine' }] } }], ['never used', null]]) {
  test(`session: Claude's gateway profile, ${name}`, async (t) => {
    const { h, env } = await setup(t);
    const dir = claude3p(h);
    const read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    if (mine) {
      fs.mkdirSync(path.join(dir, 'configLibrary'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'configLibrary/_meta.json'), JSON.stringify(mine.meta));
      fs.writeFileSync(path.join(dir, 'claude_desktop_config.json'), JSON.stringify({ deploymentMode: mine.mode, preferences: { x: 1 } }));
    }
    const { p, ended } = await session(t, h, env, 'claude');
    const { appliedId } = read('configLibrary/_meta.json');
    const entry = read(`configLibrary/${appliedId}.json`);
    assert.equal(read('claude_desktop_config.json').deploymentMode, '3p');
    assert.deepEqual(entry.inferenceModels.map((m) => [m.name, m.labelOverride, m.isFamilyDefault]), [['claude-opus-5', 'glm1', true], ['claude-sonnet-5', 'glm1-honey', true]]);

    // The app saves the key back encrypted.
    fs.writeFileSync(path.join(dir, `configLibrary/${appliedId}.json`), JSON.stringify({ ...entry, inferenceGatewayApiKey: 'djEwencrypted' }));
    p.stdin.write('opened\n');
    const normal = () => read('claude_desktop_config.json').deploymentMode === (mine ? '3p' : '1p') && read('configLibrary/_meta.json').appliedId === (mine ? 'a' : undefined);
    for (let i = 0; i < 100 && !normal(); i++) await new Promise((r) => setTimeout(r, 20));
    assert.ok(normal(), 'the next Claude opens on their own setup');

    fs.writeFileSync(path.join(dir, 'claude_desktop_config.json'), JSON.stringify({ ...read('claude_desktop_config.json'), deploymentMode: '3p', seen: 1 })); // as the running app does
    for (let i = 0; i < 200 && !normal(); i++) await new Promise((r) => setTimeout(r, 20));
    assert.ok(normal(), 'also after the running app wrote its own mode back');
    p.stdin.end();
    await ended;
    const after = read('claude_desktop_config.json');
    assert.deepEqual([after.deploymentMode, after.seen], [mine ? '3p' : undefined, 1]);
    assert.deepEqual(read('configLibrary/_meta.json'), mine ? mine.meta : { entries: [] });
    assert.ok(!fs.existsSync(path.join(dir, `configLibrary/${appliedId}.json`)));
  });
}

test('each model offers the reasoning levels it takes; the ChatGPT app gets max under the name it shows', async (t) => {
  process.env.FAKE_MODELS = 'deepseek-v4.1-flash-1214,kimi-k3';
  t.after(() => delete process.env.FAKE_MODELS);
  const { h, env, launch, log } = await setup(t);
  const levels = (models) => models.map((m) => m.supported_reasoning_levels.map((l) => l.effort).join(' '));
  await launch('codex');
  assert.deepEqual(levels(log().models), ['none low medium high xhigh max', 'none low medium high']);
  const { p, ended } = await session(t, h, env);
  assert.deepEqual(levels(JSON.parse(fs.readFileSync(path.join(h, '.config/honey/codex-models.json'), 'utf8')).models), ['none low medium high xhigh ultra', 'none low medium high']);
  p.stdin.end();
  await ended;
});
