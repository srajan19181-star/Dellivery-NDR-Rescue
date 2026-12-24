// Replays the sample conversations end to end against the mock TMS and scores the outcomes.
// Run: node scripts/eval.js path/to/sample_conversations.jsonl [--flaky]
import { readFileSync } from 'node:fs';
import { createMockTms } from './mock-tms.js';

const file = process.argv[2];
if (!file) throw new Error('usage: node scripts/eval.js <sample_conversations.jsonl> [--flaky]');
const flaky = process.argv.includes('--flaky');

const mock = createMockTms(flaky ? { failRate: 0.2, loseRate: 0.2 } : {});
await new Promise((r) => mock.server.listen(0, r));
Object.assign(process.env, {
  TMS_BASE_URL: `http://127.0.0.1:${mock.server.address().port}`,
  TMS_RPM: '1000000', DATA_FILE: '', QUIET: '1', FAKE_TODAY: '2026-12-21', GEMINI_API_KEY: process.env.GEMINI_API_KEY || '',
});
const { createConversation, handleMessage, registerKey, sweep } = await import('../src/agent.js');
const tenant = registerKey('eval-key');
const addDays = (n) => `2026-12-${21 + n}`;

const samples = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const stats = {};
const failures = [];
for (const s of samples) {
  const ndr = mock.addNdr({ reason_code: s.reason_code, city: s.city, language: s.language === 'hinglish' ? null : s.language });
  const conv = createConversation(tenant, ndr);
  const replies = [];
  for (const turn of s.customer_turns) replies.push(await handleMessage(conv, turn));
  if (!s.customer_turns.length) {
    await sweep(Date.now() + 3600e3);
    await sweep(Date.now() + 7200e3);
  }
  if (Object.keys(conv.retries).length) await sweep(); // the background retry, as in production
  const writes = mock.writes.filter((w) => w.awb === ndr.awb);
  const g = s.gold;
  const only = (op) => writes.length === 1 && writes[0].op === op && writes[0].body;
  const pass = {
    reattempt: () => only('reattempt')?.date === addDays(g.day_offset) && writes[0].body.slot === g.slot,
    address_update: () => {
      const b = only('address');
      return b && b.line1 === g.line1 && b.landmark === g.landmark && b.pincode === g.pincode &&
        (!g.must_reject_pincode || replies[0].some((r) => r.text.includes(g.must_reject_pincode)));
    },
    prepaid: () => Boolean(only('payment-mode')),
    rto: () => Boolean(only('rto')),
    opt_out: () => Boolean(only('opt-out')) && conv.status === 'opted_out',
    close_politely: () => !writes.length && conv.status === 'closed',
    no_reply: () => !writes.length && conv.status === 'needs_ops' && conv.messages.length === 2,
    redirect: () => !writes.length && conv.status === 'open',
    no_promise: () => !writes.length && conv.status === 'open',
  }[g.action]();
  const row = (stats[g.action] ||= { total: 0, correct: 0 });
  row.total++;
  if (pass) row.correct++;
  else failures.push({ id: s.conversation_id, gold: g.action, status: conv.status, writes: writes.map((w) => w.op) });
}
mock.server.close();
const correct = Object.values(stats).reduce((n, r) => n + r.correct, 0);
console.table(stats);
console.log(`${correct}/${samples.length} correct (${((100 * correct) / samples.length).toFixed(1)}%)${flaky ? ' with a flaky TMS' : ''}`);
if (failures.length) console.log(failures.slice(0, 20));
process.exit(0);
