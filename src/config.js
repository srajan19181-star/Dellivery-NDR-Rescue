// Every setting comes from environment variables, read in one place.
import { readFileSync } from 'node:fs';

const env = process.env;

export const config = {
  port: Number(env.PORT || 3000),
  publicUrl: env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || `http://localhost:${env.PORT || 3000}`,
  tmsBaseUrl: (env.TMS_BASE_URL || 'https://d2fx6o52qv8n2b.cloudfront.net').replace(/\/$/, ''),
  tmsApiKey: env.TMS_API_KEY || '',
  tmsRpm: Number(env.TMS_RPM || 30),
  opsPassword: env.OPS_PASSWORD || '',
  evalHooks: env.EVAL_HOOKS === '1',
  geminiKey: env.GEMINI_API_KEY || '',
  geminiModel: env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  poll: env.POLL === '1',
  pollSeconds: Number(env.POLL_SECONDS || 120),
  pollMaxNew: Number(env.POLL_MAX_NEW || 10),
  remindAfterMin: Number(env.REMIND_AFTER_MIN || 30),
  webhookSecret: env.WEBHOOK_SECRET || '',
  dataFile: env.DATA_FILE ?? 'data/state.json',
  // Cost model for "rupees per rescued shipment". All adjustable.
  inrPerUsd: Number(env.INR_PER_USD || 88),
  usdPerMInput: Number(env.USD_PER_M_INPUT || 0.3),
  usdPerMOutput: Number(env.USD_PER_M_OUTPUT || 2.5),
  inrPerChat: Number(env.INR_PER_CHAT || 0.15),
};

const brands = JSON.parse(readFileSync(new URL('../config/brands.json', import.meta.url), 'utf8'));

export function brandConfig(brand) {
  return { ...brands._default, ...(brands[brand] || {}) };
}
