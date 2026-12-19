// Local choices for the calm shell: language, game, AI mode, safety, and the parent PIN hash.
// What this file does: reads and writes one JSON file on this computer.
// What it never does: no network calls, no telemetry, no npm packages. The PIN itself is never written.
import fs from 'node:fs';
import path from 'node:path';
import { hashPin, pinMatches, validPin, parseBlocklist, inQuietHours } from './calm-safety.mjs';

export const PROFILES = ['young', 'older', 'guest'];
/** Parent picks one of these. Each press adds that many minutes, with no 15-minute total cap. */
export const BONUS_CHOICES = [15, 30, 60, 120];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export function defaultCalm() {
  return {
    setupDone: false, lang: 'en', game: '', ai: '', safety: 'family',
    pin: null, proMode: false,
    toggles: { pii: true, buddy: true, block: false },
    blockText: '',
    profiles: {
      young: { filter: 80, start: '19:00', end: '07:00', quietOn: false, scary: 80, gore: 90, violence: 80, language: 90, scheduleOn: false, scheduleStart: '08:00', scheduleEnd: '19:00' },
      older: { filter: 55, start: '21:00', end: '07:00', quietOn: false, scary: 55, gore: 70, violence: 55, language: 70, scheduleOn: false, scheduleStart: '08:00', scheduleEnd: '21:00' },
      guest: { filter: 70, start: '20:00', end: '07:00', quietOn: false, scary: 70, gore: 80, violence: 70, language: 80, scheduleOn: false, scheduleStart: '09:00', scheduleEnd: '20:00' },
    },
    bots: { buddy: { filter: 80, scary: 80, gore: 90, violence: 80, language: 90, scheduleOn: false, scheduleStart: '08:00', scheduleEnd: '19:00' } },
    sessionMinutes: 45, bonusMinutes: 0, quietPauseUntil: 0, playedMs: 0, dayKey: '', bridgeStartedAt: null, running: false,
    autoWipe: false, log: [], lowSpec: false, publicGuard: true, streamer: false, voiceOn: false, patient: true,
    worldMode: 'creative',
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

function storedBonus(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n);
}

export class CalmStore {
  constructor(file, now = () => Date.now()) {
    this.file = file; this.now = now; this.data = defaultCalm();
    if (file && fs.existsSync(file)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) this.data = { ...defaultCalm(), ...parsed, toggles: { ...defaultCalm().toggles, ...(parsed.toggles || {}) }, profiles: mergeProfiles(parsed.profiles), bots: { ...defaultCalm().bots, ...(parsed.bots || {}) }, bonusMinutes: storedBonus(parsed.bonusMinutes), quietPauseUntil: Number(parsed.quietPauseUntil) || 0 };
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
      quiet: this.quietNow(), autoWipe: !!d.autoWipe, sessionMinutes: d.sessionMinutes, bonusMinutes: storedBonus(d.bonusMinutes),
      lowSpec: !!d.lowSpec, publicGuard: d.publicGuard !== false, streamer: !!d.streamer, voiceOn: !!d.voiceOn, patient: d.patient !== false,
      worldMode: d.worldMode === 'survival' ? 'survival' : 'creative',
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
  scheduleBlocks(profile = 'young') {
    const p = this.profile(profile);
    if (!p || p.scheduleOn !== true) return false;
    return !inQuietHours(this.now(), p.scheduleStart, p.scheduleEnd);
  }
  topicsFor(profile = 'young') {
    const p = this.profile(profile) || {};
    return { scary: p.scary, gore: p.gore, violence: p.violence, language: p.language };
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
  noLimit() { return Number(this.data.sessionMinutes) === 0; }
  minutesLeft() {
    if (this.noLimit()) return 0;
    const cap = (Number(this.data.sessionMinutes) || 0) + storedBonus(this.data.bonusMinutes);
    return Math.max(0, cap - Math.floor(this.elapsedMs() / 60000));
  }
  sessionOver() { return !this.noLimit() && this.elapsedMs() > 0 && this.minutesLeft() <= 0; }
  setSessionMinutes(value) {
    if (value === 0 || value === '0' || value === 'none') { this.data.sessionMinutes = 0; this.save(); return 0; }
    const n = Math.round(Number(value));
    if (!Number.isFinite(n) || n < 1 || n > 240) return null;
    this.data.sessionMinutes = n;
    this.save();
    return n;
  }
  clearPin() { this.data.pin = null; this.save(); }
  addBonus(mins) {
    this.rollDay();
    const choice = Math.round(Number(mins));
    const added = BONUS_CHOICES.includes(choice) ? choice : 0;
    const before = storedBonus(this.data.bonusMinutes);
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
  for (const key of ['scary', 'gore', 'violence', 'language']) {
    if (input[key] !== undefined) {
      const n = Number(input[key]);
      if (Number.isFinite(n)) out[key] = Math.max(0, Math.min(100, Math.round(n)));
    }
  }
  if (typeof input.scheduleOn === 'boolean') out.scheduleOn = input.scheduleOn;
  if (typeof input.scheduleStart === 'string' && TIME.test(input.scheduleStart)) out.scheduleStart = input.scheduleStart;
  if (typeof input.scheduleEnd === 'string' && TIME.test(input.scheduleEnd)) out.scheduleEnd = input.scheduleEnd;
  if (typeof input.start === 'string' && TIME.test(input.start)) out.start = input.start;
  if (typeof input.end === 'string' && TIME.test(input.end)) out.end = input.end;
  if (typeof input.quietOn === 'boolean') out.quietOn = input.quietOn;
  return out;
}
export function blocklistOf(data) {
  return data.toggles.block || data.safety !== 'adult' ? parseBlocklist(data.blockText) : [];
}
