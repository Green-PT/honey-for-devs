'use strict';
// Two keys, one per kind: both stay saved, one is in use, and switching reaches set-up
// apps and a session that is already running. Only the coding families are offered.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, execFile } = require('child_process');

const BIN = path.join(__dirname, '../bin/honey.js');
const MODELS = { hostile: ['glm-5.3-flash', 'glm-9$(>x)', 'glm-9 x', 'glm-9\nx', 'glm-9"'], plan: ['deepseek-v4.1-flash', 'glm-5.3-flash'], plan2: ['glm-5.3-flash'], api: ['gpt-oss-120b', 'kimi-k3', 'glm-5.3-flash', 'mistral-small', 'bge-m3', 'deepseek-ocr'], odd: ['gpt-oss-120b', 'bge-m3'],
  // what a pay-as-you-go key listed on 2026-12-19
  apiAll: ['deepseek-v4-flash-0731', 'deepseek-v4.1-flash', 'deepseek-v4.1-flash-1017', 'deepseek-v4.1-flash-1214', 'deepseek-v4.1-flash-1214-honey', 'glm-5.2', 'glm-5.2-caveman', 'glm-5.2-caveman-lite', 'glm-5.2-caveman-ultra', 'glm-5.2-honey', 'glm-5.2-honey-lite', 'glm-5.2-honey-ultra', 'glm-5.2-ponytail', 'glm-5.2-ponytail-lite', 'glm-5.2-ponytail-ultra', 'glm-5.3', 'glm-5.3-flash', 'glm-5.3-flash-honey', 'glm-5.3-honey', 'kimi-k2.6', 'kimi-k2.7-code', 'kimi-k3', 'kimi-k3.1-pro', 'kimi-k3.1-pro-honey'] };

async function setup(t) {
  const seen = [];
  const server = http.createServer(async (q, r) => {
    const key = q.headers.authorization.slice(7);
    if (!MODELS[key]) return r.writeHead(401).end();
    if (q.method === 'GET') return r.end(JSON.stringify({ data: MODELS[key].map((id) => ({ id })) }));
    let raw = '';
    for await (const c of q) raw += c;
    seen.push([key, JSON.parse(raw).model]);
    if (/api|odd/.test(key)) r.setHeader('x-credits-remaining', '5');
    r.end('data: {"choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'honey-keys-'));
  t.after(() => { server.closeAllConnections(); server.close(); fs.rmSync(h, { recursive: true, force: true }); });
  const env = { ...process.env, HOME: h, LOCALAPPDATA: h, XDG_CONFIG_HOME: path.join(h, '.config'), GREENPT_API_KEY: '', GREENPT_BASE_URL: `http://127.0.0.1:${server.address().port}/v1` };
  const honey = (args, stdin = '') => new Promise((done) => {
    const p = execFile(process.execPath, [BIN, ...args], { env }, (err, out, e) => done({ code: err ? err.code : 0, out: out + e }));
    p.stdin.end(stdin);
  });
  const file = path.join(h, '.config/honey/greenpt.json');
  const cfg = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  return { h, env, honey, seen, file, cfg, keyFile: () => fs.readFileSync(path.join(h, '.config/honey/greenpt.key'), 'utf8').trim() };
}

test('only GLM, DeepSeek and Kimi chat models are offered', async (t) => {
  const { honey } = await setup(t);
  const models = async (k) => JSON.parse((await honey(['check', '--json'], k)).out).models;
  assert.deepEqual(await models('api'), ['glm-5.3-flash', 'kimi-k3']);
  assert.deepEqual(await models('hostile'), ['glm-5.3-flash'], 'an id ends up in a shell file');
  const all = await models('apiAll');
  assert.equal(all.length, 24);
  assert.deepEqual(all.slice(0, 11), ['deepseek-v4.1-flash-1214', 'deepseek-v4.1-flash-1017', 'deepseek-v4.1-flash', 'deepseek-v4-flash-0731', 'glm-5.3-flash', 'glm-5.3', 'glm-5.2', 'kimi-k3.1-pro', 'kimi-k3', 'kimi-k2.7-code', 'kimi-k2.6'], 'every plain model fits in Claude, newest first');
  assert.match((await honey(['check', '--json'], 'odd')).out, /no GLM, DeepSeek or Kimi models/);
});

test('both keys stay, switching updates set-up apps, one can be removed', async (t) => {
  const { h, honey, cfg, keyFile } = await setup(t);
  await honey(['login'], 'plan');
  await honey(['setup', 'opencode']);
  const g = () => { const c = JSON.parse(fs.readFileSync(path.join(h, '.config/opencode/opencode.json'), 'utf8')); return [c.model, c.provider.greenpt.whitelist]; };
  await honey(['login'], 'api');
  assert.deepEqual([cfg().keys, cfg().key, keyFile()], [{ coding: 'plan', payg: 'api' }, 'api', 'api']);
  assert.deepEqual(g(), ['greenpt/glm-5.3-flash', ['glm-5.3-flash', 'kimi-k3']]);
  assert.match((await honey(['use', 'coding'])).out, /Using your coding plan key/);
  assert.deepEqual([cfg().key, keyFile(), g()[1]], ['plan', 'plan', MODELS.plan]);
  await honey(['login'], 'plan2');
  assert.deepEqual(cfg().keys, { coding: 'plan2', payg: 'api' }, 'a new plan key replaces the old one');
  await honey(['logout', 'coding']);
  assert.deepEqual([cfg().keys, cfg().key], [{ payg: 'api' }, 'api'], 'removing the one in use switches to the other');
  assert.equal((await honey(['use', 'coding'])).code, 1);
  await honey(['logout', 'payg']);
  assert.deepEqual([cfg().key, cfg().keys], [undefined, undefined]);
  assert.ok(!fs.existsSync(path.join(h, '.config/honey/greenpt.key')));
});

test('a key saved by an older version is kept under its kind; a dead one is dropped', async (t) => {
  const { honey, file, cfg } = await setup(t);
  for (const [old, keys] of [['plan', { coding: 'plan', payg: 'api' }], ['revoked', { payg: 'api' }]]) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ key: old }));
    await honey(['login'], 'api');
    assert.deepEqual(cfg().keys, keys);
  }
});

test('a running session follows the switch, on a model the new key has', async (t) => {
  const { h, env, honey, seen } = await setup(t);
  await honey(['login'], 'api');
  await honey(['login'], 'plan');
  const p = spawn(process.execPath, [BIN, 'session', 'claude'], { env });
  t.after(() => p.kill('SIGKILL'));
  await new Promise((r) => p.stdout.once('data', r));
  const dir = path.join(h, process.platform === 'win32' ? 'Claude-3p' : 'Library/Application Support/Claude-3p', 'configLibrary');
  const entry = JSON.parse(fs.readFileSync(path.join(dir, JSON.parse(fs.readFileSync(path.join(dir, '_meta.json'), 'utf8')).appliedId + '.json'), 'utf8'));
  const slot = Object.fromEntries(entry.inferenceModels.map((m) => [m.labelOverride, m.name]));
  const ask = async (name) => {
    const r = await fetch(entry.inferenceGatewayBaseUrl + '/v1/messages', { method: 'POST', headers: { authorization: 'Bearer ' + entry.inferenceGatewayApiKey }, body: JSON.stringify({ model: name, messages: [{ role: 'user', content: 'x' }] }) });
    await r.text();
    return seen.at(-1);
  };
  assert.deepEqual(await ask(slot['deepseek-v4.1-flash']), ['plan', 'deepseek-v4.1-flash']);
  await honey(['use', 'payg']);
  assert.deepEqual(await ask(slot['glm-5.3-flash']), ['api', 'glm-5.3-flash']);
  assert.deepEqual(await ask(slot['deepseek-v4.1-flash']), ['api', 'glm-5.3-flash'], 'not on this key: its default');
  const ended = new Promise((r) => p.on('exit', r));
  p.stdin.end();
  await ended;
});
