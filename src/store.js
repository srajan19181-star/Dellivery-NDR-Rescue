// In-memory state with a JSON snapshot on disk. API keys are never written to disk.
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { dirname } from 'node:path';
import { config } from './config.js';
import { sha } from './util.js';

export const conversations = new Map();
export const optOuts = new Set(); // hashes of tenant + phone, never raw numbers

export const phoneHash = (tenant, phone) => sha(`${tenant}|${String(phone).replace(/\D/g, '').slice(-10)}`);

let timer;
export function save() {
  if (!config.dataFile || timer) return;
  timer = setTimeout(() => {
    timer = undefined;
    mkdirSync(dirname(config.dataFile), { recursive: true });
    const tmp = `${config.dataFile}.tmp`;
    writeFileSync(tmp, JSON.stringify({ conversations: [...conversations.values()], optOuts: [...optOuts] }));
    renameSync(tmp, config.dataFile); // atomic: a crash cannot leave half a file
  }, 500);
}

export function load() {
  try {
    const data = JSON.parse(readFileSync(config.dataFile, 'utf8'));
    data.conversations.forEach((c) => conversations.set(c.id, c));
    data.optOuts.forEach((h) => optOuts.add(h));
  } catch {
    /* first run */
  }
}
