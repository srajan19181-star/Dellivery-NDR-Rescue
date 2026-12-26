// A local imitation of the TMS, built from its docs, with random 500s and lost responses.
// Its response shapes are assumptions: run scripts/probe.js to compare with the real sandbox.
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';

const PINCODE_PREFIXES = ['110', '226', '302', '400', '411', '500', '560', '600', '641', '800'];

export function createMockTms({ failRate = 0, loseRate = 0 } = {}) {
  const ndrs = new Map();
  const writes = []; // every write that was actually applied
  const seenKeys = new Map();

  const faults = { create: false }; // tests switch this on

  function addNdr({ reason_code = 'CUSTOMER_NOT_REACHABLE', language = null, customer_name = 'Test User', city = 'Bengaluru' } = {}) {
    const id = randomBytes(5).toString('hex').toUpperCase();
    const ndr = {
      ndr_id: `NDR${id}`, awb: `DLV${id}`, brand: 'Plum', reason_code, attempt_no: 1,
      attempted_at: new Date().toISOString(), payment_mode: 'COD', cod_amount: 749,
      customer: { name: customer_name, phone: `9${String(parseInt(id.slice(0, 7), 16)).padStart(9, '0').slice(-9)}`, preferred_language: language },
      address: { line1: '12, Gandhi Nagar', city, pincode: '560001' },
      items: [{ name: 'Kurta', qty: 1 }],
    };
    ndrs.set(ndr.awb, ndr);
    return ndr;
  }

  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : {};
    const url = new URL(req.url, 'http://x');
    const json = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    if (Math.random() < failRate) return json(500, { error: 'flaky' });

    if (req.method === 'POST' && url.pathname === '/v1/sandbox/tenants') return json(201, { api_key: 'mock-key' });
    if (req.method === 'POST' && url.pathname === '/v1/sandbox/ndr') return faults.create ? json(500, { error: 'down' }) : json(201, addNdr(body));
    if (req.method === 'GET' && url.pathname === '/v1/ndr') {
      const awb = url.searchParams.get('awb');
      const all = [...ndrs.values()].filter((n) => !awb || n.awb === awb);
      const page = Number(url.searchParams.get('page') || 1);
      const per = Number(url.searchParams.get('per_page') || 50);
      return json(200, { data: all.slice((page - 1) * per, page * per), next_page: page * per < all.length ? page + 1 : null });
    }
    const pin = url.pathname.match(/^\/v1\/pincodes\/(\d+)$/);
    if (pin) return json(200, { pincode: pin[1], serviceable: pin[1].length === 6 && PINCODE_PREFIXES.includes(pin[1].slice(0, 3)) });

    const one = url.pathname.match(/^\/v1\/shipments\/([^/]+)$/);
    if (req.method === 'GET' && one) {
      const done = writes.filter((w) => w.awb === one[1]);
      return json(200, { awb: one[1], opted_out: done.some((w) => w.op === 'opt-out'), next_attempt: done.find((w) => w.op === 'reattempt')?.body || null });
    }

    const write = url.pathname.match(/^\/v1\/shipments\/([^/]+)\/(reattempt|address|payment-mode|rto|opt-out)$/);
    if (req.method === 'POST' && write) {
      const [, awb, op] = write;
      if (!ndrs.has(awb)) return json(404, { error: 'unknown awb' });
      const key = req.headers['idempotency-key'];
      if (key && seenKeys.has(key)) return json(200, seenKeys.get(key));
      writes.push({ awb, op, body, key });
      const result = { ok: true, awb, op };
      if (key) seenKeys.set(key, result);
      if (Math.random() < loseRate) return req.socket.destroy(); // saved, but the reply is lost
      return json(200, result);
    }
    return json(404, { error: 'not found' });
  });

  return { server, ndrs, writes, addNdr, faults };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mock = createMockTms({ failRate: 0.15, loseRate: 0.1 });
  for (let i = 0; i < 5; i++) console.log('seeded', mock.addNdr().awb);
  mock.server.listen(4000, () => console.log('mock TMS on http://localhost:4000 (any API key works)'));
}
