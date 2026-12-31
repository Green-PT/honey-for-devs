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

// Starts a proxy in front of an upstream that answers with exactly these SSE payloads.
async function proxyFor(t, payloads, { end = 'data: [DONE]\n\n' } = {}) {
  const seen = {};
  const up = http.createServer(async (req, res) => {
    const raw = [];
    for await (const c of req) raw.push(c);
    if (req.method === 'GET') return res.writeHead(502, { 'content-type': 'text/html' }).end('<html>bad gateway</html>');
    seen.body = JSON.parse(Buffer.concat(raw).toString());
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const p of payloads) res.write(`data: ${JSON.stringify(p)}\n\n`);
    res.end(end);
  });
  const proxy = createProxy({ key: 'k', token: 'local', model: 'glm', models: ['glm'], base: (await listen(up)) + '/v1' });
  const url = await listen(proxy);
  t.after(() => (up.close(), proxy.close()));
  const post = async (path, body) => {
    const r = await fetch(url + path, { method: 'POST', headers: { 'x-api-key': 'local' }, body: JSON.stringify(body) });
    const text = await r.text();
    return body.stream ? text.split('\n').filter((l) => l.startsWith('data:')).map((l) => JSON.parse(l.slice(5))) : JSON.parse(text);
  };
  return { url, post, seen };
}
const delta = (d, finish) => ({ choices: [{ index: 0, delta: d, finish_reason: finish ?? null }] });
const call = (index, id, name, args) => ({ ...(index !== undefined && { index }), ...(id && { id }), function: { ...(name && { name }), ...(args && { arguments: args }) } });

test('a character split across request chunks reaches the model intact', async (t) => {
  const { url, seen } = await proxyFor(t, [delta({ content: 'ok' }, 'stop')]);
  const bytes = Buffer.from(JSON.stringify({ messages: [{ role: 'user', content: 'één — 🍯' }] }));
  const cut = bytes.indexOf(Buffer.from('—')) + 1;
  await new Promise((done, fail) => {
    const req = http.request(url + '/v1/messages', { method: 'POST', headers: { 'x-api-key': 'local' } }, (res) => res.resume().on('end', done));
    req.on('error', fail);
    req.write(bytes.subarray(0, cut));
    setTimeout(() => req.end(bytes.subarray(cut)), 30);
  });
  assert.equal(seen.body.messages[0].content, 'één — 🍯');
});

test('a tool call cut off by max_tokens ends as max_tokens, not as an error', async (t) => {
  const { post } = await proxyFor(t, [delta({ tool_calls: [call(0, 'c1', 'Write', '{"text":"abc')] }), delta({}, 'length')]);
  const a = await post('/v1/messages', { stream: true, messages: [] });
  assert.ok(!a.some((e) => e.type === 'error'));
  assert.equal(a.find((e) => e.type === 'message_delta').delta.stop_reason, 'max_tokens');
  const r = await post('/v1/responses', { stream: true, input: 'x', tools: [{ type: 'custom', name: 'Write' }] });
  assert.equal(r.at(-1).type, 'response.completed');
  assert.equal(r.at(-1).response.status, 'incomplete');
});

test('interleaved and index-less tool calls keep their own arguments', async (t) => {
  for (const chunks of [
    [[call(0, 'a', 'f'), call(1, 'b', 'g')], [call(0, 0, 0, '{"x":')], [call(1, 0, 0, '{"y":')], [call(0, 0, 0, '1}')], [call(1, 0, 0, '2}')]],
    [[call(undefined, 'a', 'f', '{"x":1}')], [call(undefined, 'b', 'g', '{"y":2}')]],
  ]) {
    const { post } = await proxyFor(t, [...chunks.map((c, i) => delta({ tool_calls: c, ...(i === 1 && { content: 'note' }) })), delta({}, 'tool_calls')]);
    const m = await post('/v1/messages', { messages: [] });
    assert.deepEqual(m.content.map((b) => [b.id, b.name, b.input, b.text]), [['a', 'f', { x: 1 }, undefined], ['b', 'g', { y: 2 }, undefined], [undefined, undefined, undefined, 'note']]);
  }
});

test('upstream errors and dropped streams are reported, never passed off as an answer', async (t) => {
  for (const [payloads, opts] of [
    [[delta({ content: 'half' }), { error: { message: 'overloaded' } }], {}],
    [[delta({ content: 'half' })], { end: '' }],
  ]) {
    const { post } = await proxyFor(t, payloads, opts);
    const a = await post('/v1/messages', { stream: true, messages: [] });
    assert.equal(a.at(-1).type, 'error');
    assert.ok(!a.some((e) => e.type === 'message_stop'));
    assert.equal((await post('/v1/responses', { stream: true, input: 'x' })).at(-1).type, 'response.failed');
  }
});

test('a last line without a newline still counts; a non-JSON /models is a 502', async (t) => {
  const { url, post } = await proxyFor(t, [], { end: 'data: ' + JSON.stringify(delta({ content: 'bye' }, 'length')) });
  const m = await post('/v1/messages', { messages: [] });
  assert.deepEqual([m.content[0].text, m.stop_reason], ['bye', 'max_tokens']);
  assert.equal((await fetch(url + '/v1/models', { headers: { 'x-api-key': 'local' } })).status, 502);
});

test('reasoning levels reach GreenPT in its own terms, and a refused level is dropped', async (t) => {
  const effort = (b) => fromAnthropic({ messages: [], ...b }).reasoning_effort;
  assert.deepEqual([effort({}), effort({ output_config: { effort: 'low' } }), effort({ output_config: { effort: 'max' } }), effort({ thinking: { type: 'disabled' }, output_config: { effort: 'high' } })], [undefined, 'low', 'max', 'none']);
  assert.deepEqual(['none', 'medium', 'xhigh', undefined].map((e) => fromResponses({ input: 'x', reasoning: { effort: e } }).chat.reasoning_effort), ['none', 'medium', 'xhigh', undefined]);

  const sent = [];
  const upstream = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const { reasoning_effort } = JSON.parse(raw);
    sent.push(reasoning_effort);
    if (['none', 'max'].includes(reasoning_effort)) return res.writeHead(400).end('m1 does not accept reasoning_effort "none"');
    res.end('data: {"choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  });
  const base = await listen(upstream);
  const proxy = createProxy({ key: 'k', token: 't', model: 'm1', base });
  const url = await listen(proxy);
  t.after(() => (upstream.close(), proxy.close()));
  const ask = (e) => fetch(url + '/v1/responses', { method: 'POST', headers: { authorization: 'Bearer t' }, body: JSON.stringify({ input: 'x', reasoning: { effort: e } }) }).then((r) => r.status);
  assert.deepEqual([await ask('low'), await ask('none'), await ask('max')], [200, 200, 200]);
  assert.deepEqual(sent, ['low', 'none', undefined, 'max', 'high']);
});

test('a Claude model name stands in for the GreenPT model it was given', async (t) => {
  const { server, seen } = fakeUpstream();
  const base = await listen(server);
  const proxy = createProxy({ key: 'k', token: 't', model: 'm1', models: ['m1', 'm2'], aliases: { 'claude-sonnet-5': 'm2' }, base });
  const url = await listen(proxy);
  t.after(() => (server.close(), proxy.close()));
  for (const [asked, used] of [['claude-sonnet-5', 'm2'], ['claude-haiku-4-5', 'm1'], ['m2', 'm2']]) {
    await (await fetch(url + '/v1/messages', { method: 'POST', headers: { authorization: 'Bearer t' }, body: JSON.stringify({ model: asked, messages: [{ role: 'user', content: 'x' }] }) })).text();
    assert.equal(seen.body.model, used);
  }
});

test('a request without tools carries no tool_choice, in either dialect', async (t) => {
  const { server, seen } = fakeUpstream();
  const base = await listen(server);
  const proxy = createProxy({ key: 'k', token: 't', model: 'm1', base });
  const url = await listen(proxy);
  t.after(() => (server.close(), proxy.close()));
  const post = async (path, body) => (await (await fetch(url + path, { method: 'POST', headers: { authorization: 'Bearer t' }, body: JSON.stringify(body) })).text(), seen.body);
  for (const body of [
    await post('/v1/responses', { input: 'summarise', tools: [], tool_choice: 'auto' }),
    await post('/v1/messages', { messages: [{ role: 'user', content: 'x' }], tool_choice: { type: 'auto' } }),
  ]) assert.deepEqual([body.tools, body.tool_choice], [undefined, undefined]);
  const kept = await post('/v1/responses', { input: 'x', tools: [{ type: 'function', name: 'f', parameters: {} }], tool_choice: 'auto' });
  assert.deepEqual([kept.tools.length, kept.tool_choice], [1, 'auto']);
});

test('without the token nothing happens: options that use the key are not asked for', async (t) => {
  let asked = 0;
  const proxy = createProxy(Object.assign(async () => { asked++; throw new Error('upstream detail'); }, { token: 't' }));
  const url = await listen(proxy);
  const open = createProxy(async () => ({ key: 'k' })); // no token given: closed, not open
  const openUrl = await listen(open);
  t.after(() => (proxy.close(), open.close()));
  const status = async (u, authorization) => (await fetch(u + '/v1/models', { headers: { authorization } })).status;
  assert.deepEqual([await status(url, ''), await status(url, 'Bearer x'), asked], [401, 401, 0]);
  assert.deepEqual([await status(url, 'Bearer t'), asked], [502, 1]);
  assert.deepEqual([await status(openUrl, ''), await status(openUrl, 'Bearer undefined')], [401, 401]);
});

test('valid JSON in an unknown shape is a 400, and the proxy keeps running', async (t) => {
  const proxy = createProxy({ key: 'k', token: 't', model: 'm1', base: 'http://127.0.0.1:9' });
  t.after(() => proxy.close());
  const url = await listen(proxy);
  for (const [path, body] of [['/v1/messages', 'null'], ['/v1/messages', '{"messages":[{"role":"user"}]}'], ['/v1/responses', '{"input":[null]}'], ['/v1/responses', '{"tools":5}']]) {
    const r = await fetch(url + path, { method: 'POST', headers: { 'x-api-key': 't' }, body });
    assert.equal(r.status, 400, body);
    assert.equal((await r.json()).error.type, 'invalid_request_error');
  }
  const deep = '['.repeat(20000) + ']'.repeat(20000);
  const r = await fetch(url + '/v1/messages/count_tokens', { method: 'POST', headers: { 'x-api-key': 't' }, body: deep });
  assert.ok([200, 400].includes(r.status));
});
