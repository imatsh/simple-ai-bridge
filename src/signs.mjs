// Sign text helper (v0.9.0): ONE place that turns words into the 4 lines of a Minecraft sign.
// What this file does: word-wraps text to 4 lines of 15 characters, removes control characters and colour codes,
// runs the PG-Safe word filter, escapes quotes and backslashes, and writes the lines in the format your server
// understands:
//   - Minecraft 1.21.5 and newer: plain SNBT strings, e.g.  messages:["Hello","World","",""]
//   - Minecraft 1.20 to 1.21.4:  JSON text inside quotes, e.g. messages:['{"text":"Hello"}', ...]
// The server version is read once over RCON ("version" command) when we connect; if it can't be read we use the
// modern 1.21.5+ format. What it never does: no network calls, no telemetry, no npm packages.
import { stripMcCodes, snbtStr } from './config.mjs';

export const SIGN_LINES = 4, SIGN_WIDTH = 15;

/** Removes colour codes and every control character (new lines, tabs, NUL...). */
export const signSafe = (t) => stripMcCodes(String(t ?? '')).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim();

/** Length in Unicode code points (an emoji counts as 1, never as 2 UTF-16 halves). */
const cpLen = (s) => Array.from(s).length;
/**
 * Word-wraps text into at most 4 lines of 15 characters (long words are split).
 * L1 (Round 5): counts and splits by Unicode code points (Array.from), so an emoji is never cut in half.
 */
export function wrapSign(text, width = SIGN_WIDTH, max = SIGN_LINES) {
  const out = []; let line = '';
  for (const word of signSafe(text).split(' ').filter(Boolean)) {
    let w = Array.from(word);
    while (w.length > width) { if (line) { out.push(line); line = ''; } out.push(w.slice(0, width).join('')); w = w.slice(width); }
    const ws = w.join('');
    if (!line) line = ws; else if (cpLen(line) + 1 + w.length <= width) line += ' ' + ws; else { out.push(line); line = ws; }
  }
  if (line) out.push(line);
  return out.slice(0, max);
}

/** A string inside double quotes for SNBT: backslashes and double quotes escaped. */
export const snbtQuoted = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';

/**
 * The 4 sign lines, ready to drop into  messages:[ ... ].
 * lines: a string (word-wrapped across the sign) or an array (one entry per line, each wrapped / cut to 15).
 * format: 'snbt' (1.21.5+, default) or 'json' (1.20 - 1.21.4). filter: e.g. the PG-Safe word filter.
 */
export function formatSignMessages(lines, { format = 'snbt', filter = (t) => t } = {}) {
  let rows;
  if (Array.isArray(lines)) rows = lines.slice(0, SIGN_LINES).map((l) => wrapSign(signSafe(filter(signSafe(l))))[0] || '');
  else rows = wrapSign(signSafe(filter(signSafe(lines))));
  while (rows.length < SIGN_LINES) rows.push('');
  return rows.slice(0, SIGN_LINES).map((r) => (format === 'json' ? snbtStr(JSON.stringify({ text: r })) : snbtQuoted(r)));
}

/** A full /setblock command for a sign. */
export function signCommand(x, y, z, lines, { rot = 8, format = 'snbt', filter, block = 'oak_sign' } = {}) {
  if (!/^[a-z0-9_]+_sign$/.test(String(block))) throw new Error('Invalid sign block id');
  return 'setblock ' + x + ' ' + y + ' ' + z + ' minecraft:' + block + '[rotation=' + (Math.abs(Math.floor(rot)) % 16) + ']{front_text:{messages:[' + formatSignMessages(lines, { format, filter }).join(',') + ']}}';
}

/** Reads "1.21.6" (or 1.20.4 ...) out of a /version reply. Returns null when there is no Minecraft version in it. */
export function parseMcVersion(text) {
  const cleanText = String(text || '').replace(/\u00a7./g, '');
  const m = /\(MC:\s*1\.(\d{1,2})(?:\.(\d{1,2}))?\)/.exec(cleanText) || /\b(?:MC:\s*)?1\.(\d{1,2})(?:\.(\d{1,2}))?\b/.exec(cleanText);
  if (!m) return null;
  return { major: 1, minor: Number(m[1]), patch: Number(m[2] || 0), text: '1.' + m[1] + (m[2] ? '.' + m[2] : '') };
}

/** 'json' for servers older than 1.21.5, 'snbt' for 1.21.5+ and for unknown versions. */
export function signFormatFor(v) {
  if (!v) return 'snbt';
  return v.minor < 21 || (v.minor === 21 && v.patch < 5) ? 'json' : 'snbt';
}
