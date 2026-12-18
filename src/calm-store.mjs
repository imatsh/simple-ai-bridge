// Local choices for the calm shell: language, game, AI mode, safety, and the parent PIN hash.
// What this file does: reads and writes one JSON file on this computer.
// What it never does: no network calls, no telemetry, no npm packages. The PIN itself is never written.
import fs from 'node:fs';
import path from 'node:path';
import { hashPin, pinMatches, validPin, parseBlocklist, inQuietHours } from './calm-safety.mjs';

export const PROFILES = ['young', 'older', 'guest'];
/** One parent grant. Further presses do not stack this into hours. */
export const MAX_BONUS_MINUTES = 15;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export function defaultCalm() {
  return {
    setupDone: false, lang: 'en', game: '', ai: '', safety: 'family',
    pin: null, proMode: false,
    toggles: { pii: true, buddy: true, block: false },
    blockText: '',
    profiles: {
      young: { filter: 80, start: '19:00', end: '07:00', quietOn: false },
      older: { filter: 55, start: '21:00', end: '07:00', quietOn: false },
      guest: { filter: 70, start: '20:00', end: '07:00', quietOn: false },
    },
    bots: { buddy: { filter: 80 } },
    sessionMinutes: 45, bonusMinutes: 0, quietPauseUntil: 0, playedMs: 0, dayKey: '', bridgeStartedAt: null, running: false,
    autoWipe: false, log: [], lowSpec: false, publicGuard: true, streamer: false,
  };
}

/** Each profile keeps its own times. Quiet hours stay off until a parent sets quietOn true. */
export function mergeProfiles(saved) {
  const base = defaultCalm().profiles;
  const out = {};
  for (const id of PROFILES) {
    const extra = saved && saved[id] && typeof saved[id] === 'object' && !Array.isArray(saved[id]) ? saved[id] : {};
    out[id] = { ...base[id], ...extra, quietOn: extra.quietOn === true };
  }
  return out;
}

function cappedBonus(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(MAX_BONUS_MINUTES, Math.round(n)));
}

export class CalmStore {
  constructor(file, now = () => Date.now()) {
    this.file = file; this.now = now; this.data = defaultCalm();
    if (file && fs.existsSync(file)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) this.data = { ...defaultCalm(), ...parsed, toggles: { ...defaultCalm().toggles, ...(parsed.toggles || {}) }, profiles: mergeProfiles(parsed.profiles), bots: { ...defaultCalm().bots, ...(parsed.bots || {}) }, bonusMinutes: cappedBonus(parsed.bonusMinutes), quietPauseUntil: Number(parsed.quietPauseUntil) || 0 };
      } catch { /* a broken file starts fresh; the old bytes stay on disk */ }
    }
  }
  save() {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
  pinSet() { return !!(this.data.pin && this.data.pin.hash); }
  checkPin(pin) { return this.pinSet() && validPin(pin) && pinMatches(pin, this.data.pin); }
  setPin(pin) {
    if (!validPin(pin)) return false;
    this.data.pin = hashPin(pin); this.save(); return true;
  }
  view() {
    const d = this.data;
    return {
      ok: true, setupDone: !!d.setupDone, lang: d.lang, game: d.game, ai: d.ai, safety: d.safety,
      pinSet: this.pinSet(), proMode: !!d.proMode, toggles: { ...d.toggles }, blockText: d.blockText,
      profiles: d.profiles, bots: d.bots, running: !!d.running, minutesLeft: this.minutesLeft(),
      quiet: this.quietNow(), autoWipe: !!d.autoWipe, sessionMinutes: d.sessionMinutes, bonusMinutes: cappedBonus(d.bonusMinutes),
      lowSpec: !!d.lowSpec, publicGuard: d.publicGuard !== false, streamer: !!d.streamer,
    };
  }
  profile(profile = 'young') { return this.data.profiles[profile] || this.data.profiles.young; }
  quietPaused() { return Number(this.data.quietPauseUntil) > this.now(); }
  /** True when this profile's quiet hours are on and the clock is inside them, ignoring a parent pause. */
  quietWouldBlock(profile = 'young') {
    const p = this.profile(profile);
    if (!p || p.quietOn !== true) return false;
    return inQuietHours(this.now(), p.start, p.end);
  }
  quietNow(profile = 'young') {
    if (this.quietPaused()) return false;
    return this.quietWouldBlock(profile);
  }
  dayStamp() {
    const d = new Date(this.now());
    return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
  }
  rollDay() {
    const key = this.dayStamp();
    if (this.data.dayKey === key) return;
    this.data.dayKey = key;
    this.data.playedMs = 0;
    this.data.bonusMinutes = 0;
    this.data.quietPauseUntil = 0;
    this.data.bridgeStartedAt = null;
    this.data.running = false;
    this.save();
  }
  elapsedMs() {
    this.rollDay();
    let ms = Number(this.data.playedMs) || 0;
    if (this.data.running && this.data.bridgeStartedAt) ms += Math.max(0, this.now() - this.data.bridgeStartedAt);
    return ms;
  }
  minutesLeft() {
    const cap = (Number(this.data.sessionMinutes) || 0) + cappedBonus(this.data.bonusMinutes);
    return Math.max(0, cap - Math.floor(this.elapsedMs() / 60000));
  }
  sessionOver() { return this.elapsedMs() > 0 && this.minutesLeft() <= 0; }
  addBonus(mins = 15) {
    this.rollDay();
    const before = cappedBonus(this.data.bonusMinutes);
    const grant = Math.min(MAX_BONUS_MINUTES, Math.max(0, Math.round(Number(mins) || 0)));
    const added = Math.min(grant, MAX_BONUS_MINUTES - before);
    this.data.bonusMinutes = before + added;
    let quietPaused = false;
    if (this.quietWouldBlock() && this.minutesLeft() > 0) {
      const current = Number(this.data.quietPauseUntil) || 0;
      if (!(current > this.now())) this.data.quietPauseUntil = this.now() + this.minutesLeft() * 60000;
      quietPaused = this.quietPaused();
    }
    this.save();
    return { minutesLeft: this.minutesLeft(), added, already: added === 0, quietPaused };
  }
  resetTimer() {
    this.rollDay();
    this.data.playedMs = 0;
    this.data.bonusMinutes = 0;
    this.data.quietPauseUntil = 0;
    this.data.bridgeStartedAt = this.data.running ? this.now() : null;
    this.save();
    return this.minutesLeft();
  }
  setRunning(on) {
    this.rollDay();
    if (on) {
      if (!this.data.running) { this.data.running = true; this.data.bridgeStartedAt = this.now(); }
    } else if (this.data.running) {
      if (this.data.bridgeStartedAt) this.data.playedMs = (Number(this.data.playedMs) || 0) + Math.max(0, this.now() - this.data.bridgeStartedAt);
      this.data.running = false;
      this.data.bridgeStartedAt = null;
      if (this.data.autoWipe) this.data.log = [];
    }
    this.save();
  }
  addLog(entry) {
    const row = { at: this.now(), rule: String(entry.rule || 'note').slice(0, 40), summary: String(entry.summary || '').slice(0, 180) };
    this.data.log.push(row);
    if (this.data.log.length > 50) this.data.log.splice(0, this.data.log.length - 50);
    this.save();
    return row;
  }
  logView() { return this.data.log.map((r) => ({ ...r })); }
  wipeLog() { this.data.log = []; this.data.autoWipe = true; this.save(); }
}

export function cleanProfile(input, prev) {
  const out = { ...prev };
  if (!input || typeof input !== 'object') return out;
  if (input.filter !== undefined) {
    const n = Number(input.filter);
    if (Number.isFinite(n)) out.filter = Math.max(0, Math.min(100, Math.round(n)));
  }
  if (typeof input.start === 'string' && TIME.test(input.start)) out.start = input.start;
  if (typeof input.end === 'string' && TIME.test(input.end)) out.end = input.end;
  if (typeof input.quietOn === 'boolean') out.quietOn = input.quietOn;
  return out;
}
export function blocklistOf(data) {
  return data.toggles.block || data.safety !== 'adult' ? parseBlocklist(data.blockText) : [];
}
