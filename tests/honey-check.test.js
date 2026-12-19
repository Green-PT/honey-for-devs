'use strict';
// `honey check --json` feeds the Mac app: the plan, and what is left of its week.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const http = require('http');
const { execFile } = require('child_process');

const RESET = '2026-12-25T17:00:00.000Z';
const WEEK = { 'x-energy-budget-used-wh': '61.33', 'x-energy-budget-limit-wh': '2300', 'x-energy-budget-resets-at': RESET };

async function check(t, status, headers, body = {}) {
  const server = http.createServer((q, r) => {
    if (q.method === 'GET') return r.end('{"data":[{"id":"glm-1"}]}');
    r.writeHead(status, headers);
    r.end(JSON.stringify(body));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const env = { ...process.env, GREENPT_BASE_URL: `http://127.0.0.1:${server.address().port}/v1` };
  return new Promise((done) => {
    const p = execFile(process.execPath, [path.join(__dirname, '../bin/honey.js'), 'check', '--json'], { env }, (e, out, err) => done(e ? { err } : JSON.parse(out)));
    p.stdin.end('k');
  });
}

test('a coding plan reports its week', async (t) => {
  const i = await check(t, 200, WEEK);
  assert.deepEqual([i.plan, i.budget], ['coding', { usedWh: 61.33, limitWh: 2300, resetsAt: RESET }]);
});

test('a used-up week is still a valid plan, with or without the headers', async (t) => {
  const error = { type: 'energy_budget', usedWh: 2301, limitWh: 2300, resetsAt: RESET };
  assert.deepEqual((await check(t, 402, {}, { error })).budget, { usedWh: 2301, limitWh: 2300, resetsAt: RESET });
  assert.equal((await check(t, 402, { ...WEEK, 'x-energy-budget-used-wh': '2301' }, { error })).budget.usedWh, 2301);
});

test('no budget: pay as you go, a plan without a limit, and other errors', async (t) => {
  assert.deepEqual([(await check(t, 200, { 'x-credits-remaining': '5' }))].map((i) => [i.plan, i.credits, i.budget]), [['payg', 5, undefined]]);
  assert.equal((await check(t, 200, { 'x-energy-budget-used-wh': '3' })).budget, null);
  assert.match((await check(t, 500, {})).err, /returned 500/);
});
