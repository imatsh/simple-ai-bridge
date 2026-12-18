// Drop-in language files. Any extra name.json placed in locales/ is picked up with the three that ship.
// What this file does: lists safe file names and checks that community files share the English keys.
// What it never does: no network calls, no telemetry, no npm packages.
import fs from 'node:fs';
import path from 'node:path';

const NAME = /^[A-Za-z0-9_-]{1,40}\.json$/;

export function listLocaleFiles(dir) {
  if (!dir || !fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => NAME.test(f)).sort();
}

export function flatKeys(obj, prefix = '', out = []) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? prefix + '.' + k : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flatKeys(v, key, out);
    else out.push(key);
  }
  return out;
}

/** Compare one community file with English. Missing or extra keys are reported, never thrown past the caller. */
export function localeParity(enText, otherText) {
  let en, other;
  try { en = JSON.parse(enText); other = JSON.parse(otherText); } catch { return { ok: false, error: 'One of the language files is not valid JSON.' }; }
  const a = flatKeys(en).sort();
  const b = flatKeys(other).sort();
  const missing = a.filter((k) => !b.includes(k));
  const extra = b.filter((k) => !a.includes(k));
  return { ok: missing.length === 0 && extra.length === 0, missing, extra };
}

export function safeLocalePath(dir, code) {
  if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(code)) return null;
  const file = path.resolve(dir, code + '.json');
  const root = path.resolve(dir);
  if (file !== root && !file.startsWith(root + path.sep)) return null;
  return file;
}
