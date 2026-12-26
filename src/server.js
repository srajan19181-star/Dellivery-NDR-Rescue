// HTTP server: test hooks, customer chat, ops console API, TMS webhook. No framework needed.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { config } from './config.js';
import { conversations, load } from './store.js';
import { createConversation, handleMessage, registerKey, sweep, send, event, withLock, writeToTms, allowedDates, tmsFor, placeCall, updateCall, addressInPlay } from './agent.js';
import { Tms, unwrapList } from './tms.js';
import { metrics, summary, detail } from './views.js';
import { sha, log, newId, todayIST, addDays } from './util.js';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const routes = [];
const route = (method, pattern, handler, opts = {}) => routes.push({ method, pattern, handler, ...opts });

const find = (id) => {
  const conv = conversations.get(id);
  if (!conv) throw new HttpError(404, 'conversation not found');
  return conv;
};
const requireText = (body) => {
  if (typeof body.text !== 'string' || !body.text.trim()) throw new HttpError(400, 'text is required');
  return body.text.trim().slice(0, 1000);
};

/** Start a conversation for an NDR, unless this failed attempt already has one. */
async function startOnce(tenant, ndr, tms, { background = false } = {}) {
  const id = ndr.ndr_id || ndr.id || ndr.awb;
  const existing = () => [...conversations.values()].find((c) => c.tenant === tenant && c.ndrId === id && c.attemptNo === (ndr.attempt_no || 1));
  if (existing()) return { conv: existing(), created: false };
  // Our memory is lost on a restart but the TMS remembers: never re-contact these.
  const shipment = await tms.shipment(ndr.awb, { background });
  if (shipment?.opted_out || shipment?.next_attempt?.date) return { conv: null, created: false };
  if (existing()) return { conv: existing(), created: false }; // the webhook and poller can race
  return { conv: createConversation(tenant, ndr), created: true };
}

// --- Test hooks used by the hackathon's automated tests (kept exactly as specified) ---
route('POST', /^\/api\/eval\/conversations$/, async ({ body }) => {
  const { awb, tms_api_key: key } = body;
  if (!awb || !key) throw new HttpError(400, 'awb and tms_api_key are required');
  const ndr = await new Tms(key).findNdr(awb);
  if (!ndr) throw new HttpError(404, 'no NDR for that awb');
  const conv = createConversation(registerKey(key), ndr);
  return { conversation_id: conv.id, messages: conv.messages.map((m) => ({ text: m.text })) };
}, { evalHook: true });

route('POST', /^\/api\/eval\/conversations\/([a-f0-9]+)\/messages$/, async ({ body, params }) => {
  const conv = find(params[0]);
  return { messages: await handleMessage(conv, requireText(body)) };
}, { evalHook: true });

// --- Customer chat (the conversation id is a long random secret) ---
route('GET', /^\/api\/chat\/([a-f0-9]+)$/, ({ params }) => {
  const c = find(params[0]);
  return { brand: c.brand, awb: c.awb, lang: c.lang, call: c.call?.status || null, private: addressInPlay(c), status: c.status, reason: c.reason,
    days: [1, 2].filter((n) => allowedDates().includes(addDays(todayIST(), n))), // for quick replies
    messages: c.messages.map((m) => ({ from: m.from, text: m.text, at: m.at })) };
});
route('POST', /^\/api\/chat\/([a-f0-9]+)$/, async ({ body, params }) => ({ messages: await handleMessage(find(params[0]), requireText(body)) }));

route('POST', /^\/api\/chat\/([a-f0-9]+)\/call$/, ({ body, params }) => {
  const conv = find(params[0]);
  if (!updateCall(conv, body.event)) throw new HttpError(409, 'no such call');
  return { call: conv.call.status };
});

// --- Ops console ---
route('GET', /^\/api\/ops\/conversations$/, ({ query }) => {
  const q = (query.get('q') || '').toLowerCase();
  const list = [...conversations.values()]
    .filter((c) => ['status', 'brand', 'reason', 'lang'].every((f) => !query.get(f) || c[f] === query.get(f)))
    .filter((c) => !q || c.awb.toLowerCase().includes(q))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { total: list.length, conversations: list.slice(0, 200).map(summary) };
}, { ops: true });
route('GET', /^\/api\/ops\/metrics$/, () => metrics([...conversations.values()]), { ops: true });
route('GET', /^\/api\/ops\/conversations\/([a-f0-9]+)$/, ({ params }) => ({ ...detail(find(params[0])), dates: allowedDates() }), { ops: true });

route('POST', /^\/api\/ops\/conversations\/([a-f0-9]+)\/takeover$/, ({ body, params }) => {
  const conv = find(params[0]);
  conv.takeover = Boolean(body.on);
  event(conv, conv.takeover ? 'human_takeover' : 'handed_back_to_agent');
  return detail(conv);
}, { ops: true });

route('POST', /^\/api\/ops\/conversations\/([a-f0-9]+)\/message$/, ({ body, params }) => {
  const conv = find(params[0]);
  if (conv.status === 'opted_out') throw new HttpError(409, 'customer opted out: no more messages');
  if (!conv.takeover) throw new HttpError(409, 'take over the conversation first');
  send(conv, requireText(body), 'ops');
  return detail(conv);
}, { ops: true });

route('POST', /^\/api\/ops\/conversations\/([a-f0-9]+)\/call$/, ({ params }) => {
  const conv = find(params[0]);
  if (!placeCall(conv)) throw new HttpError(409, 'this customer should not be called (opted out, closed or resolved)');
  return detail(conv);
}, { ops: true });

// A human can record the outcome after talking to the customer.
route('POST', /^\/api\/ops\/conversations\/([a-f0-9]+)\/action$/, ({ body, params }) => {
  const conv = find(params[0]);
  return withLock(conv.id, async () => {
    if (!conv.takeover) throw new HttpError(409, 'take over the conversation first');
    let action;
    if (body.action === 'reattempt') {
      if (!allowedDates().includes(body.date) || !['morning', 'afternoon', 'evening'].includes(body.slot)) {
        throw new HttpError(400, 'choose an allowed date and slot');
      }
      if (conv.done.reattempt) throw new HttpError(409, 'a re-attempt is already booked for this NDR');
      action = { action: 'reattempt', op: 'reattempt', body: { date: body.date, slot: body.slot, note: 'Booked by ops desk' } };
    } else if (body.action === 'rto') {
      action = { action: 'rto', op: 'rto', body: { reason: 'Confirmed by ops desk' } };
    } else throw new HttpError(400, 'unknown action');
    await writeToTms(conv, action, { announce: false });
    return detail(conv);
  });
}, { ops: true });

/** Open NDRs with no conversation yet, matching reason first. Reads three pages at most (rate limit). */
async function unusedNdrs(tms, reason) {
  const seen = new Set([...conversations.values()].map((c) => c.awb));
  const found = [];
  let read = 0;
  for await (const item of tms.listNdr({ status: 'open', perPage: 50, background: false })) {
    if (!seen.has(item.awb)) found.push(item);
    if (++read >= 150 || found.filter((n) => n.reason_code === reason).length >= 5) break;
  }
  return found.sort((a, b) => (b.reason_code === reason) - (a.reason_code === reason));
}

// Creates a fresh NDR in the sandbox and starts chatting: handy for demos.
// If the sandbox cannot create one, an existing open NDR is used and the console says so.
route('POST', /^\/api\/ops\/demo$/, async ({ body }) => {
  if (!config.tmsApiKey) throw new HttpError(400, 'set TMS_API_KEY to use the demo button');
  const tms = new Tms(config.tmsApiKey);
  const tenant = registerKey(config.tmsApiKey);
  const reason = body.reason_code || 'CUSTOMER_NOT_REACHABLE';
  const language = body.language || 'en';
  let candidates;
  let fallback = false;
  try {
    // Few attempts here, so the person is not left waiting when this endpoint is down.
    const made = await new Tms(config.tmsApiKey, { maxAttempts: 3 }).createTestNdr({
      reason_code: reason, language, customer_name: body.customer_name || 'Demo Customer',
    });
    let ndr = made?.data || made?.ndr || unwrapList(made)[0] || made;
    if (!ndr?.reason_code && ndr?.awb) ndr = await tms.findNdr(ndr.awb);
    if (!ndr) throw new HttpError(502, 'sandbox did not return an NDR');
    candidates = [ndr];
  } catch (err) {
    if (err.name !== 'TmsError') throw err;
    log('demo_fallback', { error: err.message });
    fallback = true;
    candidates = (await unusedNdrs(tms, reason))
      .map((n) => ({ ...n, customer: { ...n.customer, preferred_language: language } }));
    if (!candidates.length) throw new HttpError(502, 'The sandbox cannot create a test case and has no unused open one.');
  }
  for (const ndr of candidates.slice(0, 5)) {
    const { conv } = await startOnce(tenant, ndr, tms);
    if (conv) return { id: conv.id, chat: `/chat/${conv.id}`, fallback };
  }
  throw new HttpError(409, 'this shipment is opted out or already booked');
}, { ops: true });

// --- TMS webhook (events can be dropped, so the poller below is the safety net) ---
route('POST', /^\/api\/webhooks\/tms\/([\w-]+)$/, async ({ body, params }) => {
  if (!config.webhookSecret || !safeEqual(params[0], config.webhookSecret)) throw new HttpError(404, 'not found');
  if (!config.tmsApiKey) throw new HttpError(503, 'TMS_API_KEY not set');
  const tms = new Tms(config.tmsApiKey);
  let ndr = body.data || body.ndr || body;
  log('webhook_received', { fields: Object.keys(body) }); // field names only, no customer data
  if (!ndr.awb) throw new HttpError(400, 'not an NDR event');
  // An event may carry only the AWB: fetch the full NDR then.
  if (!ndr.reason_code) ndr = await tms.findNdr(ndr.awb);
  if (!ndr) throw new HttpError(404, 'no NDR for that awb');
  const { conv, created } = await startOnce(registerKey(config.tmsApiKey), ndr, tms);
  return { received: true, created, conversation_id: conv?.id || null };
});

export async function poll() {
  const tenant = registerKey(config.tmsApiKey);
  let started = 0;
  const tms = new Tms(config.tmsApiKey);
  for await (const ndr of tms.listNdr({ status: 'open' })) {
    if ((await startOnce(tenant, ndr, tms, { background: true })).created && ++started >= config.pollMaxNew) break;
  }
  if (started) log('poll', { started });
}

const safeEqual = (a, b) => timingSafeEqual(Buffer.from(sha(a)), Buffer.from(sha(b)));

const sessions = new Set(); // signed-in browsers (memory only: a restart signs everyone out)
let failures = [];

const sessionOf = (req) => /(?:^|;\s*)ops=([a-f0-9]+)/.exec(req.headers.cookie || '')?.[1];
const cookie = (value, maxAge) =>
  `ops=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${config.publicUrl.startsWith('https') ? '; Secure' : ''}`;

function login(body) {
  failures = failures.filter((t) => Date.now() - t < 60_000);
  if (failures.length >= 10) throw new HttpError(429, 'too many tries'); // slows password guessing
  if (!config.opsPassword || !safeEqual(`${body.user}:${body.password}`, `ops:${config.opsPassword}`)) {
    failures.push(Date.now());
    throw new HttpError(401, 'wrong username or password');
  }
  const id = newId();
  sessions.add(id);
  return id;
}

/** The console accepts a signed-in cookie; scripts may still use basic auth. */
function isOps(req) {
  if (!config.opsPassword) return false;
  if (sessions.has(sessionOf(req))) return true;
  const [, encoded = ''] = (req.headers.authorization || '').split(' ');
  return safeEqual(Buffer.from(encoded, 'base64').toString(), `ops:${config.opsPassword}`);
}

async function readJson(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 20_000) throw new HttpError(413, 'body too large');
  }
  if (!raw) return {};
  // Requiring JSON also blocks cross-site form posts against the console.
  if (!req.headers['content-type']?.includes('application/json')) throw new HttpError(415, 'send JSON');
  try {
    return JSON.parse(raw) || {};
  } catch {
    throw new HttpError(400, 'invalid JSON');
  }
}

const page = (name) => readFile(new URL(`../public/${name}`, import.meta.url));

export const server = createServer(async (req, res) => {
  const reply = (status, data, type = 'application/json', headers = {}) => {
    res.writeHead(status, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store', ...headers });
    res.end(type === 'application/json' ? JSON.stringify(data) : data);
  };
  try {
    const url = new URL(req.url, 'http://x');
    if (req.method === 'GET') {
      if (url.pathname === '/health') return reply(200, { ok: true });
      if (url.pathname === '/') return reply(200, await page('index.html'), 'text/html');
      if (/^\/chat\/[a-f0-9]+$/.test(url.pathname)) return reply(200, await page('chat.html'), 'text/html');
      if (url.pathname === '/console') {
        if (!isOps(req)) return reply(302, '', 'text/plain', { Location: '/' });
        return reply(200, await page('console.html'), 'text/html');
      }
    }
    if (req.method === 'POST' && url.pathname === '/api/login') {
      const id = login(await readJson(req));
      return reply(200, { ok: true }, 'application/json', { 'Set-Cookie': cookie(id, 86400) });
    }
    if (req.method === 'POST' && url.pathname === '/api/logout') {
      sessions.delete(sessionOf(req));
      return reply(200, { ok: true }, 'application/json', { 'Set-Cookie': cookie('', 0) });
    }
    for (const r of routes) {
      const match = r.method === req.method && url.pathname.match(r.pattern);
      if (!match || (r.evalHook && !config.evalHooks)) continue;
      if (r.ops && !isOps(req)) throw new HttpError(401, 'ops login required');
      const body = req.method === 'POST' ? await readJson(req) : {};
      return reply(200, await r.handler({ body, params: match.slice(1), query: url.searchParams }));
    }
    throw new HttpError(404, 'not found');
  } catch (err) {
    const status = err instanceof HttpError ? err.status : err.name === 'TmsError' ? 502 : 500;
    if (status >= 500) log('request_failed', { path: req.url.split('?')[0].replace(/webhooks\/.*/, 'webhooks'), error: err.message });
    const message = err.name === 'TmsError' ? `The delivery system (TMS) is not responding (${err.message}). Please try again in a few minutes.`
      : status === 500 ? 'internal error' : err.message;
    reply(status, { error: message });
  }
});

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  load();
  if (config.tmsApiKey) registerKey(config.tmsApiKey);
  server.listen(config.port, () => log('listening', { port: config.port, evalHooks: config.evalHooks, llm: Boolean(config.geminiKey) }));
  setInterval(() => sweep().catch((e) => log('sweep_failed', { error: e.message })), 30_000);
  if (config.poll && config.tmsApiKey) {
    let running = false;
    const tick = async () => {
      if (running) return;
      running = true;
      await poll().catch((e) => log('poll_failed', { error: e.message }));
      running = false;
    };
    tick();
    setInterval(tick, config.pollSeconds * 1000);
  }
}
