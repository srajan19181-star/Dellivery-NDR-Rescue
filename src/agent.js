// The conversation agent: a small state machine.
// open -> (collect details) -> confirm -> write to TMS -> resolved
import { brandConfig, config } from './config.js';
import { Tms, idempotencyKey } from './tms.js';
import { understand, detectLanguage, parseSlot, parseAddress, findPincode } from './nlu.js';
import { classifyWithLlm } from './llm.js';
import { say, slotName, dateName } from './messages.js';
import { conversations, optOuts, phoneHash, save } from './store.js';
import { newId, maskPII, todayIST, addDays, weekday, log, sha } from './util.js';

const apiKeys = new Map(); // tenant id -> API key (memory only)
export function registerKey(key) {
  const tenant = sha(key).slice(0, 12);
  apiKeys.set(tenant, key);
  return tenant;
}
export const tmsFor = (conv) => {
  const key = apiKeys.get(conv.tenant);
  if (!key) throw new Error('TMS key not available for this conversation');
  return new Tms(key);
};

// One message at a time per conversation, so two quick replies cannot both write.
const locks = new Map();
export function withLock(id, fn) {
  const run = (locks.get(id) || Promise.resolve()).then(fn);
  const tail = run.catch(() => {});
  locks.set(id, tail);
  tail.then(() => locks.get(id) === tail && locks.delete(id));
  return run;
}

export function event(conv, type, detail = '') {
  const entry = { at: new Date().toISOString(), type, detail: maskPII(detail, conv.customer) };
  conv.timeline.push(entry);
  // Chat text can contain an address, so server logs never include message bodies.
  log(type, { conv: conv.id, awb: conv.awb, ...(type.startsWith('message_') ? {} : { detail: entry.detail }) });
  save();
}

export function send(conv, text, from = 'agent') {
  conv.messages.push({ from, text, at: new Date().toISOString() });
  conv.firstContactAt ||= new Date().toISOString();
  event(conv, `message_out_${from}`, text);
  return { text };
}

const reply = (conv, key, vars) => send(conv, say(conv.lang, key, vars));

export function createConversation(tenant, ndr) {
  const customer = { name: ndr.customer?.name || 'Customer', phone: ndr.customer?.phone || '', line1: ndr.address?.line1 };
  const allowed = brandConfig(ndr.brand).languages;
  const preferred = ndr.customer?.preferred_language;
  const conv = {
    id: newId(),
    tenant,
    awb: ndr.awb,
    ndrId: ndr.ndr_id || ndr.id || ndr.awb,
    attemptNo: ndr.attempt_no || 1,
    brand: ndr.brand,
    reason: ndr.reason_code,
    city: ndr.address?.city || '',
    amount: ndr.cod_amount,
    item: ndr.items?.[0]?.name || 'parcel',
    customer,
    address: ndr.address || {},
    lang: allowed.includes(preferred) ? preferred : 'en',
    status: 'open', // open | confirm | pending_write | resolved | needs_ops | closed | opted_out
    outcome: null,
    pending: null, // action waiting for the customer's "yes"
    draft: {}, // half-collected slot or address
    done: {}, // actions already written to the TMS
    retries: {}, // writes whose result is unknown, by action
    unclear: 0,
    takeover: false,
    reminded: false,
    call: null, // voice call: { status: ringing | answered | declined | missed | ended, at }
    llm: { input: 0, output: 0 },
    createdAt: new Date().toISOString(),
    resolvedAt: null,
    messages: [],
    timeline: [],
  };
  conversations.set(conv.id, conv);
  event(conv, 'ndr_received', `${conv.reason}, attempt ${conv.attemptNo}`);

  if (optOuts.has(phoneHash(tenant, customer.phone))) {
    conv.status = 'opted_out';
    event(conv, 'not_contacted', 'customer opted out earlier');
    return conv;
  }
  const vars = {
    name: customer.name.split(' ')[0],
    brand: conv.brand,
    item: conv.item,
    amount: conv.amount,
    formal: brandConfig(conv.brand).tone === 'formal',
  };
  const reason = ['CUSTOMER_NOT_REACHABLE', 'FUTURE_DELIVERY_REQUESTED', 'ADDRESS_ISSUE', 'CUSTOMER_REFUSED', 'COD_NOT_READY'].includes(conv.reason)
    ? conv.reason
    : 'CUSTOMER_NOT_REACHABLE';
  send(conv, `${say(conv.lang, 'greet', vars)} ${say(conv.lang, `open_${reason}`, vars)} ${say(conv.lang, 'stopHint')}`);
  return conv;
}

/** Handle one customer message and return the agent's replies. */
export function handleMessage(conv, text) {
  return withLock(conv.id, async () => {
    conv.messages.push({ from: 'customer', text, at: new Date().toISOString() });
    event(conv, 'message_in', text);
    conv.reminded = false;
    conv.lang = pickLanguage(conv, text);
    const before = conv.messages.length;
    try {
      await route(conv, text);
    } catch (err) {
      event(conv, 'error', err.message);
      conv.status = 'needs_ops';
      reply(conv, 'handoff');
    }
    save();
    return conv.messages.slice(before).map((m) => ({ text: m.text }));
  });
}

function pickLanguage(conv, text) {
  const detected = detectLanguage(text, conv.lang);
  return brandConfig(conv.brand).languages.includes(detected) ? detected : conv.lang;
}

async function route(conv, text) {
  if (conv.status === 'opted_out') return; // never message again
  let r = understand(text);
  if (r.intent === 'opt_out') return optOut(conv);
  if (conv.takeover) return; // a human is handling it
  if (conv.status === 'closed') return;

  if (r.intent === 'unknown' && !conv.draft.address) {
    const llm = await classifyWithLlm(text, conv.customer);
    if (llm) {
      conv.llm.input += llm.usage.input;
      conv.llm.output += llm.usage.output;
      event(conv, 'llm_classified', llm.intent);
      r = llm.intent === 'address_problem' ? { intent: 'address_problem' } : llm;
      if (r.intent === 'opt_out') return optOut(conv);
    }
  }
  event(conv, 'intent', r.intent);
  if (r.intent !== 'unknown') conv.unclear = 0;

  // Answering the landmark question: the reply is the landmark itself.
  if (conv.draft.askedLandmark && ['unknown', 'no', 'yes'].includes(r.intent)) {
    conv.draft.askedLandmark = false;
    conv.draft.address.landmark = r.intent === 'unknown' ? text.trim().replace(/^(near|landmark)\s+/i, '') : '';
    return collectAddress(conv, {});
  }

  switch (r.intent) {
    case 'abuse':
      conv.status = 'closed';
      conv.outcome = 'close_politely';
      conv.pending = null;
      return reply(conv, 'closing');
    case 'demand':
      return reply(conv, 'no_promise');
    case 'off_topic':
      return reply(conv, 'redirect');
    case 'slot':
      return collectSlot(conv, r.slot);
    case 'address':
      return collectAddress(conv, r.address);
    case 'pincode':
      return conv.draft.address ? collectAddress(conv, { pincode: r.pincode }) : reply(conv, 'ask_address');
    case 'address_problem':
      return reply(conv, 'ask_address');
    case 'rto':
      return propose(conv, 'rto', { reason: conv.reason === 'CUSTOMER_REFUSED' ? 'Customer refused' : 'Customer cancelled' });
    case 'prepaid':
      return propose(conv, 'prepaid', { mode: 'prepaid' });
    case 'yes':
      if (conv.pending) return execute(conv);
      return conv.status === 'resolved' ? reply(conv, 'ack') : unclear(conv);
    case 'no':
      if (!conv.pending) return unclear(conv);
      conv.pending = null;
      conv.draft = {};
      conv.status = 'open';
      return reply(conv, 'ask_again');
    default:
      // "thanks" after we are done needs no hand-off
      return conv.status === 'resolved' ? reply(conv, 'ack') : unclear(conv);
  }
}

function unclear(conv) {
  if (++conv.unclear >= 3) {
    conv.status = 'needs_ops';
    return reply(conv, 'handoff');
  }
  return reply(conv, 'unclear');
}

async function optOut(conv) {
  optOuts.add(phoneHash(conv.tenant, conv.customer.phone));
  reply(conv, 'opted_out');
  conv.status = 'opted_out';
  conv.outcome = 'opt_out';
  conv.pending = null;
  event(conv, 'opted_out');
  await writeToTms(conv, { action: 'opt_out', op: 'opt-out', body: {} });
}

export function allowedDates() {
  const today = todayIST();
  return [0, 1, 2, 3].map((n) => addDays(today, n)).filter((d) => weekday(d) !== 0);
}

function collectSlot(conv, { date, slot }) {
  const draft = (conv.draft.slot ||= {});
  if (date) draft.date = date;
  if (slot) draft.slot = slot;
  const options = () => allowedDates().map((d) => dateName(conv.lang, d)).join(', ');
  if (draft.date && !allowedDates().includes(draft.date)) {
    delete draft.date;
    conv.pending = null;
    conv.status = 'open';
    return reply(conv, 'bad_date', { options: options() });
  }
  if (!draft.date) return reply(conv, 'ask_day');
  if (!draft.slot) return reply(conv, 'ask_slot', { date: dateName(conv.lang, draft.date) });
  return propose(conv, 'reattempt', { date: draft.date, slot: draft.slot, note: 'Confirmed by customer on chat' });
}

async function collectAddress(conv, found) {
  const address = (conv.draft.address ||= {});
  for (const [k, v] of Object.entries(found)) if (v) address[k] = v;
  conv.pending = null;
  conv.status = 'open';
  if (!address.line1) return reply(conv, 'ask_address');
  if (!/\d/.test(address.line1)) return reply(conv, 'ask_house');
  if (!address.pincode) return reply(conv, 'ask_pincode');

  let check = { ok: /^[1-9]\d{5}$/.test(address.pincode) };
  if (check.ok) {
    try {
      check = await tmsFor(conv).checkPincode(address.pincode);
    } catch {
      event(conv, 'pincode_check_unavailable'); // the address write itself will still validate
    }
  }
  if (!check.ok) {
    const { pincode } = address;
    delete address.pincode;
    event(conv, 'pincode_rejected', pincode.length === 6 ? 'not serviceable' : 'wrong length');
    return reply(conv, 'bad_pincode', { pincode });
  }
  if (address.landmark === undefined) {
    conv.draft.askedLandmark = true;
    return reply(conv, 'ask_landmark');
  }
  return propose(conv, 'address_update', {
    line1: address.line1,
    landmark: address.landmark,
    city: check.city || conv.city,
    pincode: address.pincode,
  });
}

function propose(conv, action, body) {
  if (!brandConfig(conv.brand).allowedActions.includes(action)) {
    conv.status = 'needs_ops';
    return reply(conv, 'handoff');
  }
  // A write whose result is unknown may already have happened: do not send a different one.
  const unsaved = conv.retries[action];
  if (unsaved) {
    if (JSON.stringify(unsaved.body) === JSON.stringify(body)) return reply(conv, 'pending');
    conv.status = 'needs_ops';
    return reply(conv, 'handoff');
  }
  // Never book a second re-attempt for the same failed delivery: a human decides changes.
  if (conv.done[action]) {
    const same = JSON.stringify(conv.done[action]) === JSON.stringify(body);
    if (!same) conv.status = 'needs_ops';
    return reply(conv, same ? `done_${action}` : 'handoff', vars(conv, body));
  }
  conv.pending = { action, op: { reattempt: 'reattempt', address_update: 'address', prepaid: 'payment-mode', rto: 'rto' }[action], body };
  conv.status = 'confirm';
  return reply(conv, `confirm_${action}`, vars(conv, body));
}

function vars(conv, body) {
  return {
    amount: conv.amount,
    date: body.date && dateName(conv.lang, body.date),
    slot: body.slot && slotName(conv.lang, body.slot),
    address: [body.line1, body.landmark, body.pincode].filter(Boolean).join(', '),
  };
}

async function execute(conv) {
  const pending = conv.pending;
  // The date may have gone stale if the customer replied a day later.
  if (pending.action === 'reattempt' && !allowedDates().includes(pending.body.date)) {
    conv.draft.slot = { slot: pending.body.slot };
    conv.pending = null;
    conv.status = 'open';
    return reply(conv, 'ask_day');
  }
  conv.pending = null;
  return writeToTms(conv, pending);
}

/** The only place that writes to the TMS. Used by the agent, the retry queue and the ops console. */
export async function writeToTms(conv, { action, op, body }, { announce = true } = {}) {
  const tms = tmsFor(conv);
  const key = idempotencyKey(conv.tenant, conv.ndrId, conv.attemptNo, op, body);
  try {
    await tms.write(conv.awb, op, body, key);
  } catch (err) {
    if (err.status === undefined) {
      // Unknown result. Keep the same key and try again later: the TMS will dedupe.
      conv.retries[action] = { action, op, body };
      conv.status = action === 'opt_out' ? conv.status : 'pending_write';
      event(conv, 'tms_write_pending', `${op}: ${err.message}`);
      if (announce && action !== 'opt_out') reply(conv, 'pending');
      return false;
    }
    event(conv, 'tms_write_rejected', `${op}: ${err.status}`);
    if (action === 'opt_out') return false;
    if (action === 'address_update' && [400, 422].includes(err.status)) {
      delete conv.draft.address?.pincode;
      conv.status = 'open';
      reply(conv, 'bad_pincode', { pincode: body.pincode });
    } else {
      conv.status = 'needs_ops';
      reply(conv, 'handoff');
    }
    return false;
  }
  delete conv.retries[action];
  event(conv, 'tms_write_ok', `${op} (key ${key.slice(0, 8)})`);
  if (action !== 'opt_out') {
    conv.done[action] = body;
    conv.draft = {};
    conv.status = 'resolved';
    conv.outcome = action;
    conv.resolvedAt = new Date().toISOString();
    if (announce) reply(conv, `done_${action}`, vars(conv, body));
  }
  save();
  return true;
}

/** Ring the customer's chat page. Returns false if they must not be contacted. */
export function placeCall(conv) {
  if (['opted_out', 'closed', 'resolved'].includes(conv.status)) return false;
  conv.call = { status: 'ringing', at: new Date().toISOString() };
  event(conv, 'voice_call_placed');
  return true;
}

export function updateCall(conv, status) {
  const allowed = { ringing: ['answered', 'declined'], answered: ['ended'] };
  if (!allowed[conv.call?.status]?.includes(status)) return false;
  conv.call.status = status;
  if (status === 'answered') conv.call.answeredAt = new Date().toISOString();
  event(conv, `voice_call_${status}`);
  return true;
}

/** While an address is being collected, speech services must not hear or read it. */
export const addressInPlay = (conv) =>
  Boolean(conv.draft.address) || conv.pending?.action === 'address_update' || (conv.reason === 'ADDRESS_ISSUE' && !conv.done.address_update);

/** Runs every minute: retry unsaved writes, send the single reminder, then hand to ops and ring the customer. */
export async function sweep(now = Date.now()) {
  for (const conv of conversations.values()) {
    if (!apiKeys.has(conv.tenant)) continue;
    await withLock(conv.id, async () => {
      if (conv.call?.status === 'ringing' && now - Date.parse(conv.call.at) >= config.remindAfterMin * 60e3) {
        conv.call.status = 'missed';
        event(conv, 'voice_call_missed');
      }
      const unsaved = Object.values(conv.retries);
      if (unsaved.length) {
        for (const write of unsaved) {
          const customerWaiting = conv.status === 'pending_write';
          const saved = await writeToTms(conv, write, { announce: false });
          if (saved && customerWaiting && conv.status === 'resolved') reply(conv, `done_${write.action}`, vars(conv, write.body));
        }
        return;
      }
      if (!['open', 'confirm'].includes(conv.status) || conv.takeover || !conv.messages.length) return;
      const last = conv.messages.at(-1);
      if (last.from === 'customer' || now - Date.parse(last.at) < config.remindAfterMin * 60e3) return;
      if (!conv.reminded) {
        conv.reminded = true;
        reply(conv, 'reminder');
      } else {
        conv.status = 'needs_ops';
        conv.outcome ||= 'no_reply';
        event(conv, 'handed_to_ops', 'no reply after one reminder');
        if (!conv.call) placeCall(conv);
      }
    }).catch((err) => event(conv, 'sweep_error', err.message));
  }
}
