// Guards the GreenPT proxy: Anthropic Messages and OpenAI Responses both translate
// to chat completions and back, against a fake upstream (no network).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { createProxy, fromAnthropic, fromResponses } = require('../bin/greenpt-proxy');

const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${s.address().port}`)));

// Streams text, then one tool call split across chunks; records the last request body.
function fakeUpstream() {
  const seen = {};
  const chunks = [
    { choices: [{ index: 0, delta: { content: 'Let me check.' } }] },
    { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: 'get_weather' } }] } }] },
    { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '{"city":' } }] } }] },
    { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '"Ams"}' } }] }, finish_reason: 'tool_calls' }] },
    { choices: [], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      impact: { version: '20250922', energy: { total: 8666, unit: 'Wms' }, emissions: { total: 176, unit: 'ugCO2e' } } },
  ];
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    seen.body = JSON.parse(raw);
    seen.auth = req.headers.authorization;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const c of chunks) res.write(`data: ${JSON.stringify(c)}\n\n`);
    res.end('data: [DONE]\n\n');
  });
  return { server, seen };
}

test('translators map tool calls and results to chat messages', () => {
  const a = fromAnthropic({
    system: [{ type: 'text', text: 'sys' }],
    messages: [
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'f', input: { x: 1 } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }, { type: 'text', text: 'next' }] },
    ],
    tools: [{ name: 'f', input_schema: { type: 'object' } }, { type: 'web_search_20250305', name: 'web_search' }],
    tool_choice: { type: 'any' },
  });
  assert.deepEqual(a.messages.map((m) => m.role), ['system', 'user', 'assistant', 'tool', 'user']);
  assert.equal(a.messages[2].tool_calls[0].function.arguments, '{"x":1}');
  assert.equal(a.tools.length, 1, 'server tools without input_schema are dropped');
  assert.equal(a.tool_choice, 'required');

  const r = fromResponses({
    instructions: 'sys',
    input: [
      { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'dev' }] },
      { type: 'function_call', call_id: 'c1', name: 'shell', arguments: '{}' },
      { type: 'function_call', call_id: 'c2', name: 'shell', arguments: '{}' },
      { type: 'function_call_output', call_id: 'c1', output: 'out' },
    ],
    tools: [{ type: 'custom', name: 'apply_patch' }, { type: 'web_search' }],
  });
  assert.deepEqual(r.chat.messages.map((m) => m.role), ['system', 'system', 'assistant', 'tool']);
  assert.equal(r.chat.messages[2].tool_calls.length, 2, 'parallel calls merge into one assistant turn');
  assert.ok(r.custom.has('apply_patch'));
  assert.equal(r.chat.tools.length, 1);
});

test('proxy streams Anthropic and Responses dialects from one chat stream', async (t) => {
  const { server: up, seen } = fakeUpstream();
  const base = (await listen(up)) + '/v1';
  const proxy = createProxy({ key: 'sk-real', token: 'local', model: 'glm', models: ['glm'], base });
  const url = await listen(proxy);
  t.after(() => (up.close(), proxy.close()));
  const post = (path, body, token = 'local') =>
    fetch(url + path, { method: 'POST', headers: { 'x-api-key': token, 'content-type': 'application/json' }, body: JSON.stringify(body) });

  assert.equal((await post('/v1/messages', {}, 'wrong')).status, 401);

  const msg = await (await post('/v1/messages', { model: 'claude-x', max_tokens: 9, messages: [{ role: 'user', content: 'hi' }] })).json();
  assert.equal(seen.auth, 'Bearer sk-real');
  assert.equal(seen.body.model, 'glm', 'unknown model falls back to the default');
  assert.deepEqual(msg.content, [{ type: 'text', text: 'Let me check.' }, { type: 'tool_use', id: 'call_1', name: 'get_weather', input: { city: 'Ams' } }]);
  assert.equal(msg.stop_reason, 'tool_use');
  assert.equal(msg.usage.input_tokens, 10);

  const sse = await (await post('/v1/messages', { model: 'glm', stream: true, messages: [] })).text();
  assert.match(sse, /event: message_start[\s\S]*input_json_delta[\s\S]*event: message_stop/);

  const resp = await (await post('/v1/responses', { model: 'glm', stream: true, input: 'hi', tools: [{ type: 'custom', name: 'get_weather' }] })).text();
  const done = resp.split('\n').filter((l) => l.startsWith('data:')).map((l) => JSON.parse(l.slice(5))).find((e) => e.type === 'response.completed');
  assert.equal(done.response.output[0].content[0].text, 'Let me check.');
  assert.deepEqual(done.response.output[1], { type: 'custom_tool_call', id: done.response.output[1].id, status: 'completed', call_id: 'call_1', name: 'get_weather', input: '' });
  assert.equal(done.response.usage.total_tokens, 15);
});

test("GreenPT's measured impact is summed per Claude Code session and drives the estimate", async (t) => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const eco = require('../hooks/eco.js');
  const prev = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'honey-impact-'));
  const { server: up } = fakeUpstream();
  const base = (await listen(up)) + '/v1';
  const proxy = createProxy({ key: 'k', token: 'local', model: 'glm', models: ['glm'], base });
  const url = await listen(proxy);
  t.after(() => (up.close(), proxy.close(), (process.env.XDG_CONFIG_HOME = prev)));
  const post = (sid) => fetch(url + '/v1/messages', { method: 'POST', body: JSON.stringify({ model: 'glm', messages: [] }),
    headers: { 'x-api-key': 'local', 'content-type': 'application/json', 'x-claude-code-session-id': sid } }).then((r) => r.json());

  await post('s-1');
  await post('s-1');
  await post('../escape'); // not a session id: ignored, nothing written outside impact/
  const m = eco.readImpact('/x/s-1.jsonl').glm;
  assert.deepEqual(m, { energy_wms: 17332, emissions_ug: 352, replies: 2, input: 20, output: 10, cache_read: 0 });
  assert.deepEqual(fs.readdirSync(path.join(process.env.XDG_CONFIG_HOME, 'honey', 'impact')), ['s-1.json']);

  // Fully covered by the measurement: GreenPT's figures only.
  const e = eco.estimate('glm', { input: 20, output: 10, impact: m });
  assert.equal(e.class, 'measured');
  assert.equal(e.gco2, 352e-6);
  assert.equal(e.energyKwh, 17332 / 3.6e9);
  assert.ok(Math.abs(e.waterMl - (17332 / 3.6e9 / 1.25) * 0.25 * 1000) < 1e-12);
  // Tokens beyond the measured replies (older, unrecorded ones) add the SAEF estimate.
  const extra = { input: 1000, output: 500 };
  const mixed = eco.estimate('glm', { input: 1020, output: 510, impact: m });
  assert.ok(Math.abs(mixed.gco2 - (352e-6 + eco.estimate('glm', extra).gco2)) < 1e-12);
  assert.ok(Math.abs(mixed.waterMl - (e.waterMl + eco.estimate('glm', extra).waterMl)) < 1e-12);
  assert.equal(eco.estimate('glm', { output: 10 }).class, 'C', 'no measurement: SAEF class estimate');
});
