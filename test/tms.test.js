import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { setup } from './helpers.js';

const mock = await setup();
const { Tms, TmsError, idempotencyKey } = await import('../src/tms.js');

test('a lost response does not double-book', async () => {
  const lossy = await setup({ loseRate: 1 }); // every first reply is dropped
  const ndr = lossy.addNdr();
  const tms = new Tms('k1', { baseUrl: process.env.TMS_BASE_URL, backoffMs: 5 });
  const body = { date: '2026-12-26', slot: 'evening' };
  const key = idempotencyKey(tms.keyId, ndr.ndr_id, 1, 'reattempt', body);
  await tms.write(ndr.awb, 'reattempt', body, key);
  assert.equal(lossy.writes.length, 1);
});

test('retries 500 and 429, gives up on 400', async () => {
  const codes = [500, 429, 200, 400];
  let hits = 0;
  const server = createServer((req, res) => {
    res.writeHead(codes[hits++], { 'Retry-After': '0.01' });
    res.end('{}');
  });
  await new Promise((r) => server.listen(0, r));
  const tms = new Tms('k2', { baseUrl: `http://127.0.0.1:${server.address().port}`, backoffMs: 5 });
  await tms.request('GET', '/x');
  assert.equal(hits, 3);
  await assert.rejects(tms.request('GET', '/x'), { status: 400 });
  assert.equal(hits, 4);
  server.close();
});

test('pagination walks every page', async () => {
  const before = mock.ndrs.size;
  for (let i = 0; i < 7; i++) mock.addNdr();
  const seen = [];
  const port = mock.server.address().port;
  for await (const n of new Tms('k3', { baseUrl: `http://127.0.0.1:${port}` }).listNdr({ perPage: 3 })) seen.push(n.awb);
  assert.equal(seen.length, before + 7);
});

test('a single NDR with product "items" is not mistaken for a list', async () => {
  const { unwrapList } = await import('../src/tms.js');
  assert.deepEqual(unwrapList({ awb: 'A1', items: [{ name: 'Kurta' }] }).map((n) => n.awb), ['A1']);
});

test('a TMS failure is named, so the server can report it as one', () => {
  assert.equal(new TmsError('TMS 500', 500).name, 'TmsError');
});
