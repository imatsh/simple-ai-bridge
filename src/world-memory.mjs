// Live 30-second event feed (tiny token footprint), persistent landmarks, sign/chest readers and hotbar peek.
// v0.9.1 (Paper 1.21.6): replies are cleaned before parsing. Colour codes (the section sign plus a letter) are removed,
// quoted keys ("messages": [...]) and \uXXXX escapes are understood, sign text from front_text.messages and
// back_text.messages is read side by side, and hotbar_peek always returns all 9 hotbar slots (0..8), empty ones too.
// What it never does: no network calls, no telemetry, no npm packages.
import { clean, JsonStore, ToolError, stripMcCodes } from './config.mjs';

export class EventFeed {
  constructor({ windowMs = 30000, max = 60, now = () => Date.now() } = {}) { Object.assign(this, { windowMs, max, now }); this.buf = []; }
  push(type, text) {
    if (!text) return;
    this.buf.push({ ts: this.now(), type: String(type).slice(0, 12), text: String(text).slice(0, 80) });
    if (this.buf.length > this.max) this.buf.shift();
  }
  recent() { const cut = this.now() - this.windowMs; return this.buf.filter((e) => e.ts >= cut); }
  /** Compact one-line context for the AI, e.g. "3s trigger: Sarah triggered Fireworks! | 12s chat: <Mike> lol". */
  compact(maxChars = 600) {
    const n = this.now();
    let s = this.recent().reverse().map((e) => Math.round((n - e.ts) / 1000) + 's ' + e.type + ': ' + e.text).join(' | ');
    if (s.length > maxChars) s = s.slice(0, maxChars - 3) + '...';
    return { text: s, events: this.recent().length, estTokens: Math.ceil(s.length / 4), windowSec: this.windowMs / 1000 };
  }
}

const KINDS = ['base', 'bunker', 'loot', 'farm', 'portal', 'waypoint', 'spawn', 'arena', 'plot', 'other'];

export class Landmarks {
  constructor({ file = null, now = () => Date.now() } = {}) { this.store = new JsonStore(file, { landmarks: [] }); this.now = now; }
  get list() { return this.store.data.landmarks; }
  save({ name, kind = 'waypoint', x, y, z, dimension = 'overworld', note = '', by = '' }) {
    const nm = clean(name, 32);
    if (!nm) throw new ToolError('Landmark needs a name.');
    const c = [x, y, z].map(Number);
    if (c.some((v) => !Number.isFinite(v) || Math.abs(v) > 3e7)) throw new ToolError('Landmark needs valid x, y, z.');
    const lm = { name: nm, kind: KINDS.includes(kind) ? kind : 'other', x: Math.floor(c[0]), y: Math.floor(c[1]), z: Math.floor(c[2]), dimension: clean(dimension, 20) || 'overworld', note: clean(note, 80), by: clean(by, 24), at: this.now() };
    const i = this.list.findIndex((l) => l.name.toLowerCase() === nm.toLowerCase());
    if (i >= 0) this.list[i] = lm; else this.list.push(lm);
    if (this.list.length > 500) this.list.shift();
    this.store.save();
    return lm;
  }
  all(kind) { return kind ? this.list.filter((l) => l.kind === kind) : [...this.list]; }
  get(name) { return this.list.find((l) => l.name.toLowerCase() === String(name).toLowerCase()) || null; }
  remove(name) { const i = this.list.findIndex((l) => l.name.toLowerCase() === String(name).toLowerCase()); if (i < 0) return false; this.list.splice(i, 1); this.store.save(); return true; }
  nearest(x, y, z) {
    let best = null, bd = Infinity;
    for (const l of this.list) { const d = Math.hypot(l.x - x, l.y - y, l.z - z); if (d < bd) { bd = d; best = l; } }
    return best ? { ...best, distance: Math.round(bd) } : null;
  }
}

const int = (v, k) => { const n = Math.floor(Number(v)); if (!Number.isFinite(n) || Math.abs(n) > 3e7) throw new ToolError('Invalid ' + k); return n; };

/**
 * Split the list that starts at s[open] === '[' into its top-level items, respecting quotes and nested
 * braces/brackets. Returns { items, end } where end is the index of the matching ']'.
 */
export function splitNbtList(s, open) {
  const items = []; let depth = 0, q = null, start = open + 1, i = open;
  for (; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { q = c; continue; }
    if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') { depth--; if (depth === 0) { const t = s.slice(start, i).trim(); if (t) items.push(t); return { items, end: i }; } }
    else if (c === ',' && depth === 1) { items.push(s.slice(start, i).trim()); start = i + 1; }
  }
  return { items, end: i };
}
/** Remove everything nested inside an object's inner braces/brackets (so a component's id can't be mistaken for the item id). */
function topLevelOnly(obj) {
  let out = '', depth = 0, q = null;
  for (let i = 0; i < obj.length; i++) {
    const c = obj[i];
    if (q) { if (depth <= 1) out += c; if (c === '\\') { i++; if (depth <= 1) out += obj[i] ?? ''; } else if (c === q) q = null; continue; }
    if (c === '"' || c === "'") { q = c; if (depth <= 1) out += c; continue; }
    if (c === '{' || c === '[') { depth++; if (depth <= 1) out += c; continue; }
    if (c === '}' || c === ']') { if (depth <= 1) out += c; depth--; continue; }
    if (depth <= 1) out += c;
  }
  return out;
}
/** v0.9.1: a reply ready for parsing: colour codes removed (Paper can colour RCON replies). */
export const plainReply = (out) => stripMcCodes(String(out ?? ''));
/** Undo SNBT string escapes: \uXXXX, \" \' and \\. */
const unescape = (t) => t.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\(.)/g, '$1');
/** One sign line from SNBT/JSON: '{"text":"Hi"}', "Hi", {text:"Hi"} or '"Hi"'. */
function signLine(raw) {
  let t = String(raw).trim();
  if ((t[0] === "'" || t[0] === '"') && t.at(-1) === t[0] && t.length >= 2) t = unescape(t.slice(1, -1));
  try { const j = JSON.parse(t); if (typeof j === 'string') return j; if (Array.isArray(j)) return j.map((x) => (typeof x === 'string' ? x : x?.text || '')).join(''); if (j && typeof j === 'object') return String(j.text ?? '') + (Array.isArray(j.extra) ? j.extra.map((x) => (typeof x === 'string' ? x : x?.text || '')).join('') : ''); } catch { /* not JSON */ }
  const m = /(?:^|[{,]\s*)"?text"?\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(t); if (m) return m[1].replace(/\\(.)/g, '$1');
  return t.startsWith('{') ? '' : t;
}
/**
 * v0.9.1: the 4 lines of each sign side, exactly as Minecraft stores them ('' for a blank line).
 * Works with Paper 1.21.6 SNBT (messages:["Hi","","",""], {text:"Hi"} compounds, quoted keys, colour codes) and
 * with 1.20-1.21.4 JSON text (messages:['{"text":"Hi"}', ...]). A side that is missing comes back as [].
 */
export function parseSignSides(out) {
  const s = plainReply(out), sides = { front: [], back: [] };
  for (const [side, key] of [['front', 'front_text'], ['back', 'back_text']]) {
    const k = s.search(new RegExp('["\']?' + key + '["\']?\\s*:')); if (k < 0) continue;
    const m = /["']?messages["']?\s*:\s*\[/.exec(s.slice(k)); if (!m) continue;
    sides[side] = splitNbtList(s, k + m.index + m[0].length - 1).items.map(signLine);
  }
  return sides;
}
/** Parse sign text from "data get block" output (JSON text components on 1.20-1.21.4, plain strings on 1.21.5+). */
export function parseSign(out) {
  const s = plainReply(out); const sides = parseSignSides(s);
  const lines = [...sides.front, ...sides.back].filter((v) => v !== '');
  if (lines.length) return lines;
  const json = [...s.matchAll(/"text":\s*"([^"]*)"/g)].map((x) => x[1]);
  if (json.length) return json.filter((t) => t !== '');
  return [...s.matchAll(/'"([^"]*)"'/g)].map((x) => x[1]).filter(Boolean);
}
/** Parse items (Slot / id / count) from chest or inventory NBT output. Works with 1.20.5+ components and older Count:Nb. */
export function parseItems(out) {
  const s = plainReply(out); const items = [];
  const key = /\b(?:Items|Inventory):\s*\[/.exec(s);
  const open = key ? key.index + key[0].length - 1 : s.indexOf('[');
  if (open < 0) return items;
  for (const obj of splitNbtList(s, open).items) {
    if (!obj.startsWith('{')) continue;
    const body = topLevelOnly(obj);
    const id = /\bid:\s*"([^"]+)"/.exec(body); if (!id) continue;
    const slot = /\b"?Slot"?:\s*(-?\d+)[bB]?\b/.exec(body); const count = /\b"?[cC]ount"?:\s*(\d+)/.exec(body);
    items.push({ slot: slot ? Number(slot[1]) : null, id: id[1].replace('minecraft:', ''), count: count ? Number(count[1]) : 1 });
  }
  return items;
}
export const HOTBAR_SLOTS = [0, 1, 2, 3, 4, 5, 6, 7, 8];
/**
 * v0.9.1: the full hotbar from "data get entity <player> Inventory": always 9 entries, slot 0 to slot 8, in order.
 * Empty slots are { slot, id: null, count: 0, empty: true }. Inventory items in slots 9+ (and armour) are left out.
 */
export function hotbarSlots(items) {
  const bySlot = new Map();
  for (const i of items || []) if (Number.isInteger(i.slot) && i.slot >= 0 && i.slot <= 8 && !bySlot.has(i.slot)) bySlot.set(i.slot, i);
  return HOTBAR_SLOTS.map((n) => (bySlot.has(n) ? { slot: n, id: bySlot.get(n).id, count: bySlot.get(n).count, empty: false } : { slot: n, id: null, count: 0, empty: true }));
}

export class WorldReader {
  constructor(conn) { this.conn = conn; }
  async readSign(x, y, z) {
    const out = await this.conn.command('data get block ' + int(x, 'x') + ' ' + int(y, 'y') + ' ' + int(z, 'z'));
    if (/not a block entity|No block|not loaded/i.test(out)) return { ok: false, error: 'No sign there.' };
    const sides = parseSignSides(out);
    return { ok: true, lines: parseSign(out), front: sides.front, back: sides.back };
  }
  async readChest(x, y, z) {
    const out = await this.conn.command('data get block ' + int(x, 'x') + ' ' + int(y, 'y') + ' ' + int(z, 'z'));
    if (/not a block entity|No block|not loaded/i.test(out)) return { ok: false, error: 'No chest there.' };
    return { ok: true, items: parseItems(out) };
  }
  async hotbar(player) {
    const p = String(player || '');
    if (!/^\.?[A-Za-z0-9_]{1,16}$/.test(p)) throw new ToolError('Invalid player name.');
    const out = await this.conn.command('data get entity ' + p + ' Inventory');
    if (/No entity/i.test(out)) return { ok: false, error: 'Player not found.' };
    let items = parseItems(out);
    // v0.9.1: if the big reply could not be read slot by slot, ask for each hotbar slot on its own (small replies).
    if (/Slot/i.test(plainReply(out)) && !items.some((i) => Number.isInteger(i.slot))) {
      items = [];
      for (const n of HOTBAR_SLOTS) { const one = plainReply(await this.conn.command('data get entity ' + p + ' Inventory[{Slot:' + n + 'b}]')); const it = parseItems('[' + one.slice(one.indexOf('{')) + ']')[0]; if (it && one.includes('{')) items.push({ ...it, slot: n }); }
    }
    const slots = hotbarSlots(items);
    return { ok: true, player: p, hotbar: slots.filter((i) => !i.empty), slots, filledSlots: slots.filter((i) => !i.empty).length, totalStacks: items.length };
  }
}
