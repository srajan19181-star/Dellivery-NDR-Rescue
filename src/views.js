// What the ops console sees. Phone numbers are masked even here.
import { config } from './config.js';

const RESCUED = ['reattempt', 'address_update', 'prepaid'];

export const summary = (c) => ({
  id: c.id, awb: c.awb, brand: c.brand, reason: c.reason, lang: c.lang, city: c.city,
  status: c.status, outcome: c.outcome, call: c.call?.status || null, takeover: c.takeover, createdAt: c.createdAt,
  lastMessage: c.messages.at(-1)?.text.slice(0, 80) || '',
});

export const detail = (c) => ({
  ...summary(c),
  customer: { name: c.customer.name, phone: c.customer.phone ? `******${c.customer.phone.slice(-4)}` : '' },
  address: c.address,
  amount: c.amount,
  messages: c.messages,
  timeline: c.timeline,
  chat: `/chat/${c.id}`,
});

export function metrics(all) {
  const contacted = all.filter((c) => c.messages.some((m) => m.from !== 'customer'));
  const replied = contacted.filter((c) => c.messages.some((m) => m.from === 'customer'));
  const resolved = contacted.filter((c) => c.status === 'resolved');
  const rescued = contacted.filter((c) => RESCUED.includes(c.outcome) && c.resolvedAt);
  const times = resolved.map((c) => (Date.parse(c.resolvedAt) - Date.parse(c.createdAt)) / 60e3).sort((a, b) => a - b);
  const tokens = all.reduce((t, c) => ({ input: t.input + c.llm.input, output: t.output + c.llm.output }), { input: 0, output: 0 });
  const llmInr = ((tokens.input * config.usdPerMInput + tokens.output * config.usdPerMOutput) / 1e6) * config.inrPerUsd;
  const costInr = llmInr + contacted.length * config.inrPerChat;
  const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : 0);
  return {
    total: all.length,
    callsPlaced: all.filter((c) => c.call).length,
    callsAnswered: all.filter((c) => c.call?.answeredAt).length,
    contacted: contacted.length,
    replied: replied.length,
    resolved: resolved.length,
    rescued: rescued.length,
    rescuedPct: pct(rescued.length, contacted.length),
    needsOps: all.filter((c) => c.status === 'needs_ops').length,
    optedOut: all.filter((c) => c.status === 'opted_out').length,
    medianMinutesToResolve: times.length ? Math.round(times[Math.floor(times.length / 2)] * 10) / 10 : null,
    costInr: Math.round(costInr * 100) / 100,
    costPerRescueInr: rescued.length ? Math.round((costInr / rescued.length) * 100) / 100 : null,
  };
}
