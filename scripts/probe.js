// Prints the real shape of each sandbox response, with values hidden, so the client can be checked.
// Run: node scripts/probe.js      (creates a throwaway sandbox tenant)
const base = (process.env.TMS_BASE_URL || 'https://d2fx6o52qv8n2b.cloudfront.net').replace(/\/$/, '');
let key = process.env.TMS_API_KEY;

const shape = (v) =>
  Array.isArray(v) ? [v.length ? shape(v[0]) : 'empty'] :
  v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)])) :
  v === null ? null : typeof v === 'boolean' ? v : typeof v;

async function call(method, path, body, headers = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}), ...headers },
    body: body && JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  console.log(`\n${method} ${path} -> ${res.status}\n${JSON.stringify(shape(data))}`);
  return data;
}

if (!key) {
  const t = await call('POST', '/v1/sandbox/tenants', { name: 'probe' });
  key = t?.api_key || t?.key || t?.token || t?.data?.api_key;
  if (!key) throw new Error('Could not find the key in the response above');
}
const list = await call('GET', '/v1/ndr?status=open&page=1&per_page=2');
console.log('next_page =', list?.next_page);
const made = await call('POST', '/v1/sandbox/ndr', { reason_code: 'ADDRESS_ISSUE', language: 'en', customer_name: 'Probe' });
const awb = made?.awb || made?.data?.awb || made?.ndr?.awb || (list?.data || list?.items || [])[0]?.awb;
await call('GET', `/v1/ndr?awb=${awb}`);
await call('GET', '/v1/pincodes/560001');
await call('GET', '/v1/pincodes/999999');
const d = new Date(Date.now() + 29.5 * 3600e3);
if (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
const booking = { date: d.toISOString().slice(0, 10), slot: 'evening', note: 'probe' };
await call('POST', `/v1/shipments/${awb}/reattempt`, booking, { 'Idempotency-Key': `probe-${awb}` });
await call('POST', `/v1/shipments/${awb}/reattempt`, booking, { 'Idempotency-Key': `probe-${awb}` });
await call('GET', `/v1/shipments/${awb}`);
