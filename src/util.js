// Small helpers: IST dates, PII masking, hashing, safe logging.
import { createHash, randomBytes } from 'node:crypto';

export const sha = (s) => createHash('sha256').update(String(s)).digest('hex');
export const newId = () => randomBytes(12).toString('hex');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Today's date in India as YYYY-MM-DD. FAKE_TODAY lets tests pin the date. */
export function todayIST() {
  return process.env.FAKE_TODAY || new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
}
export function addDays(ymd, n) {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export const weekday = (ymd) => new Date(`${ymd}T00:00:00Z`).getUTCDay(); // 0 = Sunday

/** Remove phone numbers, emails, pincodes and known customer details from text. */
export function maskPII(text, customer = {}) {
  let out = String(text ?? '')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[EMAIL]')
    .replace(/(\+?91[\s-]?)?(?<!\d)[6-9]\d{4}[\s-]?\d{5}(?!\d)/g, '[PHONE]')
    .replace(/(?<![\dA-Za-z])\d{5,}(?!\d)/g, '[NUMBER]');
  const known = [customer.name, ...(customer.name || '').split(' '), customer.line1];
  for (const value of known) {
    if (value && value.length > 2) out = out.split(value).join('[REDACTED]');
  }
  return out;
}

export function log(event, data = {}) {
  if (process.env.QUIET) return;
  console.log(maskPII(JSON.stringify({ at: new Date().toISOString(), event, ...data })));
}
