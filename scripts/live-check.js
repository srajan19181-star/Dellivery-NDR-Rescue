// Runs real conversations against the real TMS sandbox, then reads each shipment back.
// Run: node scripts/live-check.js     (uses a new throwaway tenant; sends nothing to real people)
Object.assign(process.env, { DATA_FILE: '', QUIET: '1' });
const { createConversation, handleMessage, registerKey, allowedDates } = await import('../src/agent.js');
const { Tms } = await import('../src/tms.js');
const { config } = await import('../src/config.js');
const { todayIST, addDays } = await import('../src/util.js');

const res = await fetch(`${config.tmsBaseUrl}/v1/sandbox/tenants`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'live-check' }),
});
const { api_key: key } = await res.json();
if (!key) throw new Error(`could not create a sandbox tenant (${res.status}); run it again`);
const tms = new Tms(key);
const tenant = registerKey(key);

// Pick a day the agent is allowed to book (never a Sunday).
const [phrase, offset] = [['tomorrow', 1], ['day after tomorrow', 2], ['today', 0]].find(([, n]) => allowedDates().includes(addDays(todayIST(), n)));
const date = addDays(todayIST(), offset);

const cases = [
  ['re-attempt', 'CUSTOMER_NOT_REACHABLE', () => [`${phrase} evening`, 'yes'], (s) => s.next_attempt?.date === date && s.next_attempt?.slot === 'evening'],
  ['address', 'ADDRESS_ISSUE', (n) => [`House 14, 2nd Cross, near Hanuman temple, pincode ${n.address.pincode}`, 'yes'], (s) => s.address?.line1 === 'House 14, 2nd Cross'],
  ['prepaid', 'COD_NOT_READY', () => ['can I pay online?', 'yes'], (s) => /prepaid/i.test(s.payment_mode)],
  ['return', 'CUSTOMER_REFUSED', () => ['I never ordered this', 'yes'], (s) => /rto|return/i.test(s.status)],
  ['opt-out', 'CUSTOMER_NOT_REACHABLE', () => ['STOP'], (s) => s.opted_out === true],
];

for (const [name, reason, turns, passed] of cases) {
  try {
    const made = await tms.createTestNdr({ reason_code: reason, language: 'en', customer_name: 'Live Check' });
    const ndr = await tms.findNdr(made.awb); // the same lookup the test hook uses
    if (!ndr) throw new Error('lookup by AWB found nothing');
    const conv = createConversation(tenant, ndr);
    const said = [];
    for (const text of turns(ndr)) said.push({ customer: text, agent: (await handleMessage(conv, text)).map((m) => m.text) });
    const shipment = await tms.shipment(ndr.awb);
    const ok = passed(shipment);
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  (conversation: ${conv.status})`);
    if (!ok) {
      console.log(JSON.stringify({ said, problems: conv.timeline.filter((t) => /reject|pending|error/.test(t.type)), status: shipment.status, payment_mode: shipment.payment_mode, next_attempt: shipment.next_attempt }, null, 1));
    }
  } catch (err) {
    console.log(`ERROR ${name}: ${err.message}`);
  }
}
