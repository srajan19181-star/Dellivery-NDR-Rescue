// Client for the Dellivery TMS: rate limit, retries with backoff, pagination, idempotent writes.
import { config } from './config.js';
import { sha, sleep, log } from './util.js';

export class TmsError extends Error {
  constructor(message, status, body) {
    super(message);
    this.name = 'TmsError';
    this.status = status; // undefined = we never got a usable answer
    this.body = body;
  }
}

// One sliding one-minute window per API key, shared by every caller of that key.
const windows = new Map();

async function takeSlot(keyId, background) {
  if (!windows.has(keyId)) windows.set(keyId, []);
  const sent = windows.get(keyId);
  // Background work (polling) may only use two thirds, so live chats are never starved.
  const limit = background ? Math.floor((config.tmsRpm * 2) / 3) : config.tmsRpm;
  for (;;) {
    const now = Date.now();
    while (sent.length && now - sent[0] >= 60_000) sent.shift();
    if (sent.length < limit) return void sent.push(now);
    await sleep(60_000 - (now - sent[sent.length - limit]) + 50);
  }
}

/**
 * The same business action always produces the same key. A retry (even after a restart)
 * therefore cannot book a second re-attempt: the TMS recognises the key and dedupes.
 */
export const idempotencyKey = (keyId, ndrId, attemptNo, op, body) =>
  sha([keyId, ndrId, attemptNo, op, JSON.stringify(body)].join('|')).slice(0, 40);

export class Tms {
  constructor(apiKey, { baseUrl = config.tmsBaseUrl, maxAttempts = 6, backoffMs = 300, timeoutMs = 8000 } = {}) {
    Object.assign(this, { apiKey, baseUrl, maxAttempts, backoffMs, timeoutMs });
    this.keyId = sha(apiKey).slice(0, 12);
  }

  async request(method, path, { body, idemKey, background = false } = {}) {
    let lastError;
    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      await takeSlot(this.keyId, background);
      let wait = this.backoffMs * 2 ** (attempt - 1) * (0.8 + Math.random() * 0.4);
      try {
        const res = await fetch(this.baseUrl + path, {
          method,
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            ...(body ? { 'Content-Type': 'application/json' } : {}),
            ...(idemKey ? { 'Idempotency-Key': idemKey } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        const data = await res.json().catch(() => null);
        if (res.ok) return data;
        lastError = new TmsError(`TMS ${res.status}`, res.status, data);
        if (res.status === 429) wait = (Number(res.headers.get('retry-after')) || 5) * 1000;
        else if (res.status < 500) throw lastError; // our mistake: retrying will not help
      } catch (err) {
        if (err instanceof TmsError) throw err;
        lastError = new TmsError(`TMS unreachable: ${err.name}`); // timeout or dropped connection
      }
      log('tms_retry', { method, path: path.split('?')[0], attempt, error: lastError.message });
      if (attempt < this.maxAttempts) await sleep(wait);
    }
    // Retries exhausted: the outcome of a write is unknown, so report "no status".
    throw new TmsError(lastError.message);
  }

  /** Walk every page of the NDR list. */
  async *listNdr({ status = 'open', perPage = 50, background = true } = {}) {
    for (let page = 1; page; ) {
      const body = await this.request('GET', `/v1/ndr?status=${status}&page=${page}&per_page=${perPage}`, { background });
      const items = unwrapList(body);
      yield* items;
      page = body?.next_page !== undefined ? body.next_page : items.length === perPage ? page + 1 : null;
    }
  }

  async findNdr(awb) {
    for (const status of ['', '&status=closed']) {
      const body = await this.request('GET', `/v1/ndr?awb=${encodeURIComponent(awb)}${status}`);
      const hit = unwrapList(body).find((n) => n.awb === awb);
      if (hit) return hit;
    }
    return null;
  }

  /** @returns {{ok: boolean, city?: string}} */
  async checkPincode(pincode) {
    try {
      const body = await this.request('GET', `/v1/pincodes/${encodeURIComponent(pincode)}`);
      const d = body?.data || body || {};
      const no = d.serviceable === false || d.is_serviceable === false || d.valid === false;
      return { ok: !no, city: d.city };
    } catch (err) {
      if (err.status >= 400 && err.status < 500) return { ok: false };
      throw err;
    }
  }

  async shipment(awb, { background = false } = {}) {
    const body = await this.request('GET', `/v1/shipments/${encodeURIComponent(awb)}`, { background });
    return body?.data || body;
  }

  write(awb, op, body, idemKey) {
    return this.request('POST', `/v1/shipments/${encodeURIComponent(awb)}/${op}`, { body, idemKey });
  }

  createTestNdr(body) {
    return this.request('POST', '/v1/sandbox/ndr', { body });
  }
}

/** The docs do not show response shapes, so accept the common list wrappers. */
export function unwrapList(body) {
  if (Array.isArray(body)) return body;
  if (body?.awb) return [body]; // a single NDR (its own "items" are products, not a list of NDRs)
  for (const k of ['data', 'items', 'results', 'ndrs', 'events']) if (Array.isArray(body?.[k])) return body[k];
  return [];
}
