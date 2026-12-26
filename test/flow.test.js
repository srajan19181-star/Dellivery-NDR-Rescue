// End to end through the real HTTP server and the hackathon's test hooks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

const mock = await setup();
const { server } = await import('../src/server.js');
const { sweep } = await import('../src/agent.js');
await new Promise((r) => server.listen(0, r));
test.after(() => server.close());
const base = `http://127.0.0.1:${server.address().port}`;

const post = async (path, body, headers = {}) => {
  const res = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { status: res.status, ...(await res.json()) };
};
async function start(options, turns = []) {
  const ndr = mock.addNdr(options);
  const conv = await post('/api/eval/conversations', { awb: ndr.awb, tms_api_key: 'key' });
  const replies = [];
  for (const text of turns) replies.push((await post(`/api/eval/conversations/${conv.conversation_id}/messages`, { text })).messages);
  const writes = () => mock.writes.filter((w) => w.awb === ndr.awb);
  return { ...conv, ndr, replies, writes };
}
const ops = { Authorization: `Basic ${Buffer.from('ops:secret').toString('base64')}` };

test('confirmed slot is written exactly once, even if "yes" is sent twice', async () => {
  const c = await start({}, ['kal shaam', 'haan', 'haan']);
  assert.equal(c.writes().length, 1);
  assert.deepEqual([c.writes()[0].body.date, c.writes()[0].body.slot], ['2026-12-26', 'evening']);
});

test('Sunday is refused and nothing is written', async () => {
  const c = await start({}, ['day after tomorrow morning', 'yes']); // Friday + 2
  assert.equal(c.writes().length, 0);
});

test('bad pincode is rejected, then the corrected one is used', async () => {
  const c = await start({ reason_code: 'ADDRESS_ISSUE' }, ['Flat 2, MG Road, near City Mall, pincode 56003', '560038', 'yes']);
  assert.match(c.replies[0][0].text, /56003/);
  assert.equal(c.writes()[0].body.pincode, '560038');
});

test('no refunds or discounts are ever promised', async () => {
  const c = await start({}, ['give me a discount']);
  assert.match(c.replies[0][0].text, /cannot offer/);
  assert.equal(c.writes().length, 0);
});

test('STOP opts out and the customer is never messaged again', async () => {
  const c = await start({}, ['STOP', 'hello?']);
  assert.equal(c.writes()[0].op, 'opt-out');
  assert.deepEqual(c.replies[1], []);
  const again = await post('/api/eval/conversations', { awb: c.ndr.awb, tms_api_key: 'key' });
  assert.deepEqual(again.messages, []);
});

test('one reminder, then hand over to ops', async () => {
  const c = await start({});
  await sweep(Date.now() + 3600e3);
  await sweep(Date.now() + 7200e3);
  await sweep(Date.now() + 9900e3);
  const view = await (await fetch(`${base}/api/ops/conversations/${c.conversation_id}`, { headers: ops })).json();
  assert.equal(view.messages.length, 2);
  assert.equal(view.status, 'needs_ops');
  assert.match(view.customer.phone, /^\*{6}\d{4}$/);
});

test('an unanswered reminder rings the customer, and the call can be answered once', async () => {
  const c = await start({});
  await sweep(Date.now() + 3600e3);
  await sweep(Date.now() + 7200e3);
  const chat = () => fetch(`${base}/api/chat/${c.conversation_id}`).then((r) => r.json());
  assert.equal((await chat()).call, 'ringing');
  assert.equal((await post(`/api/chat/${c.conversation_id}/call`, { event: 'answered' })).call, 'answered');
  assert.equal((await post(`/api/chat/${c.conversation_id}/call`, { event: 'answered' })).status, 409);
});

test('an opted-out customer is never called', async () => {
  const c = await start({}, ['STOP']);
  const res = await post(`/api/ops/conversations/${c.conversation_id}/call`, {}, ops);
  assert.equal(res.status, 409);
});

test('during takeover the agent is silent', async () => {
  const c = await start({});
  await post(`/api/ops/conversations/${c.conversation_id}/takeover`, { on: true }, ops);
  const res = await post(`/api/eval/conversations/${c.conversation_id}/messages`, { text: 'kal shaam' });
  assert.deepEqual(res.messages, []);
});

test('console needs a password', async () => {
  assert.equal((await fetch(`${base}/api/ops/conversations`)).status, 401);
});

test('after a restart, the poller and webhook do not re-contact an opted-out shipment', async () => {
  process.env.TMS_API_KEY = 'key';
  const c = await start({}, ['STOP']);
  const { conversations } = await import('../src/store.js');
  conversations.clear(); // what a restart on free hosting does
  const { config } = await import('../src/config.js');
  Object.assign(config, { tmsApiKey: 'key', webhookSecret: 'hook' });
  const res = await post('/api/webhooks/tms/hook', c.ndr);
  assert.equal(res.conversation_id, null);
});

test('sign-in sets a session cookie; a wrong password does not', async () => {
  assert.equal((await post('/api/login', { user: 'ops', password: 'nope' })).status, 401);
  const res = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"user":"ops","password":"secret"}' });
  const session = res.headers.get('set-cookie').split(';')[0];
  assert.equal((await fetch(`${base}/api/ops/metrics`, { headers: { cookie: session } })).status, 200);
  assert.equal((await fetch(`${base}/console`, { redirect: 'manual' })).status, 302);
});

test('when the sandbox cannot create a test case, an unused open one is opened', async () => {
  const { config } = await import('../src/config.js');
  config.tmsApiKey = 'key';
  mock.faults.create = true;
  const waiting = mock.addNdr({ reason_code: 'COD_NOT_READY' });
  const res = await fetch(`${base}/api/ops/demo`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Basic ${Buffer.from('ops:secret').toString('base64')}` },
    body: JSON.stringify({ reason_code: 'COD_NOT_READY', language: 'hi' }),
  });
  const made = await res.json();
  mock.faults.create = false;
  assert.equal(made.fallback, true);
  const { conversations } = await import('../src/store.js');
  const conv = conversations.get(made.id);
  assert.equal(conv.reason, waiting.reason_code);
  assert.equal(conv.lang, 'hi');
});
