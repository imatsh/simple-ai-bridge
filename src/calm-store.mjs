// Local choices for the calm shell: language, game, AI mode, safety, and the parent PIN hash.
// What this file does: reads and writes one JSON file on this computer.
// What it never does: no network calls, no telemetry, no npm packages. The PIN itself is never written.
import fs from 'node:fs';
import path from 'node:path';
import { hashPin, pinMatches, validPin, parseBlocklist, inQuietHours } from './calm-safety.mjs';

export const PROFILES = ['young', 'older', 'guest', 'adult'];
export const KID_PROFILES = ['young', 'older', 'guest'];
export const BOTS = ['buddy'];
/** Parent picks one of these. Each press adds that many minutes, with no 15-minute total cap. */
export const BONUS_CHOICES = [15, 30, 60, 120];
export const SCHOOL_NIGHTS = [0, 1, 2, 3, 4];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

function daysOf(value, fallback = ALL_DAYS) {
  if (!Array.isArray(value)) return fallback.slice();
  const days = [...new Set(value.map((n) => Math.round(Number(n))).filter((n) => n >= 0 && n <= 6))];
  return days.length ? days.sort((a, b) => a - b) : fallback.slice();
}

export function defaultCalm() {
  return {
    setupDone: false, lang: 'en', game: '', ai: '', safety: 'family',
    pin: null, proMode: false, activeProfile: 'young', activeBot: 'buddy',
    toggles: { pii: true, buddy: true, block: false },
    blockText: '',
    profiles: {
      young: { filter: 80, start: '19:00', end: '07:00', quietOn: false, scary: 80, gore: 90, violence: 80, language: 90, scheduleOn: false, scheduleStart: '08:00', scheduleEnd: '19:00', scheduleDays: ALL_DAYS.slice(), schoolNights: false, extraBlocks: false, fightOk: false },
      older: { filter: 55, start: '21:00', end: '07:00', quietOn: false, scary: 55, gore: 70, violence: 55, language: 70, scheduleOn: false, scheduleStart: '08:00', scheduleEnd: '21:00', scheduleDays: ALL_DAYS.slice(), schoolNights: false, extraBlocks: false, fightOk: false },
      guest: { filter: 70, start: '20:00', end: '07:00', quietOn: false, scary: 70, gore: 80, violence: 70, language: 80, scheduleOn: false, scheduleStart: '09:00', scheduleEnd: '20:00', scheduleDays: ALL_DAYS.slice(), schoolNights: false, extraBlocks: false, fightOk: false },
      adult: { filter: 0, start: '23:00', end: '07:00', quietOn: false, scary: 0, gore: 0, violence: 0, language: 0, scheduleOn: false, scheduleStart: '00:00', scheduleEnd: '23:59', scheduleDays: ALL_DAYS.slice(), schoolNights: false, extraBlocks: false, fightOk: false },
    },
    bots: { buddy: { filter: 80, scary: 80, gore: 90, violence: 80, language: 90, scheduleOn: false, scheduleStart: '08:00', scheduleEnd: '19:00', scheduleDays: ALL_DAYS.slice(), schoolNights: false } },
    sessionMinutes: 45, bonusMinutes: 0, quietPauseUntil: 0, playedMs: 0, dayKey: '', bridgeStartedAt: null, running: false,
    autoWipe: false, log: [], lowSpec: false, publicGuard: true, streamer: false, voiceOn: false, patient: true,
    worldMode: 'creative', worldType: 'default', clockHigh: 0, controllerOn: false,
    learnOn: null, lessonsFolder: '', learnAsked: false,
  };
}

/** Each profile keeps its own times. Quiet hours stay off until a parent sets quietOn true. */
export function mergeProfiles(saved) {
  const base = defaultCalm().profiles;
  const out = {};
  for (const id of PROFILES) {
    const extra = saved && saved[id] && typeof saved[id] === 'object' && !Array.isArray(saved[id]) ? saved[id] : {};
    out[id] = { ...base[id], ...extra, quietOn: extra.quietOn === true, scheduleDays: daysOf(extra.scheduleDays, base[id].scheduleDays), schoolNights: extra.schoolNights === true, extraBlocks: extra.extraBlocks === true, fightOk: extra.fightOk === true };
  }
  return out;
}

function storedBonus(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.round(n);
}

export class CalmStore {
  constructor(file, now = () => Date.now(), mono = () => Number(process.hrtime.bigint() / 1000000n)) {
    this.file = file; this.now = now; this.mono = mono; this.data = defaultCalm();
    this._lastWall = null; this._lastMono = null; this._trusted = null; this._clockSavedAt = 0; this._rolledBack = false;
    if (file && fs.existsSync(file)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) this.data = { ...defaultCalm(), ...parsed, toggles: { ...defaultCalm().toggles, ...(parsed.toggles || {}) }, profiles: mergeProfiles(parsed.profiles), bots: { ...defaultCalm().bots, buddy: { ...defaultCalm().bots.buddy, ...((parsed.bots && parsed.bots.buddy) || {}) } }, bonusMinutes: storedBonus(parsed.bonusMinutes), quietPauseUntil: Number(parsed.quietPauseUntil) || 0, activeProfile: PROFILES.includes(parsed.activeProfile) ? parsed.activeProfile : 'young', activeBot: BOTS.includes(parsed.activeBot) ? parsed.activeBot : 'buddy' };
      } catch { /* a broken file starts fresh; the old bytes stay on disk */ }
    }
    this.syncSafety();
  }
  /** Wall clock, unless it jumped backwards. Then elapsed monotonic time keeps quiet hours and play caps honest. */
  trustedNow() {
    const wall = this.now();
    const mono = this.mono();
    const high = Number(this.data.clockHigh) || 0;
    if (this._lastWall == null) {
      if (high && wall + 1500 < high) {
        this._rolledBack = true;
        this._lastWall = high; this._lastMono = mono; this._trusted = high;
        return high;
      }
      this._lastWall = wall; this._lastMono = mono; this._trusted = wall;
      this.rememberClock(wall);
      return wall;
    }
    const elapsed = Math.max(0, mono - this._lastMono);
    if (wall + 1500 < this._lastWall) {
      this._rolledBack = true;
      this._trusted += elapsed;
      this._lastMono = mono;
      return this._trusted;
    }
    this._rolledBack = false;
    this._lastWall = wall; this._lastMono = mono; this._trusted = wall;
    this.rememberClock(wall);
    return wall;
  }
  rememberClock(wall) {
    const high = Math.max(Number(this.data.clockHigh) || 0, Number(wall) || 0);
    if (high <= (Number(this.data.clockHigh) || 0)) return;
    this.data.clockHigh = high;
    if (!this.file) return;
    const stamp = this.now();
    if (this._clockSavedAt && stamp - this._clockSavedAt < 15000) return;
    this._clockSavedAt = stamp;
    this.save();
  }
  activeProfile() { return PROFILES.includes(this.data.activeProfile) ? this.data.activeProfile : 'young'; }
  activeBot() { return BOTS.includes(this.data.activeBot) ? this.data.activeBot : 'buddy'; }
  adultActive() { return this.activeProfile() === 'adult'; }
  syncSafety() { this.data.safety = this.adultActive() ? 'adult' : 'family'; }
  setActiveProfile(id) {
    if (!PROFILES.includes(id)) return false;
    this.data.activeProfile = id;
    this.syncSafety();
    this.save();
    return true;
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
      ok: true, setupDone: !!d.setupDone, lang: d.lang, game: d.game, ai: d.ai === 'ollama' ? 'local' : d.ai, safety: d.safety,
      agentUrls: d.ai === 'agent' ? { mcp: 'http://127.0.0.1:' + (this.listenPort || 3850) + '/mcp', help: 'http://127.0.0.1:' + (this.listenPort || 3850) + '/api/help' } : null,
      port: this.listenPort || 3850,
      pinSet: this.pinSet(), proMode: !!d.proMode, toggles: { ...d.toggles }, blockText: d.blockText,
      profiles: d.profiles, bots: d.bots, running: !!d.running, minutesLeft: this.minutesLeft(),
      activeProfile: this.activeProfile(), activeBot: this.activeBot(),
      quiet: this.quietNow(this.activeProfile()), autoWipe: !!d.autoWipe, sessionMinutes: d.sessionMinutes, bonusMinutes: storedBonus(d.bonusMinutes),
      lowSpec: !!d.lowSpec, publicGuard: d.publicGuard !== false, streamer: !!d.streamer, voiceOn: !!d.voiceOn, patient: d.patient !== false,
      worldMode: d.worldMode === 'survival' ? 'survival' : 'creative',
      worldType: d.worldType === 'huge_flat' ? 'huge_flat' : d.worldType === 'flat' ? 'flat' : 'default',
      controllerOn: !!d.controllerOn,
      learnOn: d.learnOn === true, learnAsked: d.learnAsked === true, lessonsFolder: d.lessonsFolder || '',
    };
  }
  profile(profile) {
    const id = PROFILES.includes(profile) ? profile : this.activeProfile();
    return this.data.profiles[id] || this.data.profiles.young;
  }
  quietPaused() { return Number(this.data.quietPauseUntil) > this.trustedNow(); }
  dayAllowed(profile) {
    const p = this.profile(profile);
    const day = new Date(this.trustedNow()).getDay();
    if (p.schoolNights === true) return SCHOOL_NIGHTS.includes(day);
    return daysOf(p.scheduleDays).includes(day);
  }
  /** True when this profile's quiet hours are on and the clock is inside them, ignoring a parent pause. */
  quietWouldBlock(profile) {
    const id = profile || this.activeProfile();
    const p = this.profile(id);
    if (!p || p.quietOn !== true) return false;
    if (!this.dayAllowed(id) && p.schoolNights === true) return false;
    return inQuietHours(this.trustedNow(), p.start, p.end);
  }
  quietNow(profile) {
    if (this.adultActive() && (!profile || profile === 'adult')) return false;
    if (this.quietPaused()) return false;
    return this.quietWouldBlock(profile || this.activeProfile());
  }
  scheduleBlocks(profile) {
    const id = profile || this.activeProfile();
    if (this.adultActive() && id === 'adult') return false;
    const p = this.profile(id);
    if (!p || p.scheduleOn !== true) return false;
    if (!this.dayAllowed(id)) return true;
    return !inQuietHours(this.trustedNow(), p.scheduleStart, p.scheduleEnd);
  }
  filterFor(profile) {
    const p = this.profile(profile);
    return Number.isFinite(Number(p && p.filter)) ? Math.max(0, Math.min(100, Number(p.filter))) : 80;
  }
  topicsFor(profile, bot) {
    const id = profile || this.activeProfile();
    const p = this.profile(id) || {};
    if (id === 'adult') return { scary: Number(p.scary) || 0, gore: Number(p.gore) || 0, violence: Number(p.violence) || 0, language: Number(p.language) || 0 };
    const b = (bot && this.data.bots[bot]) || this.data.bots[this.activeBot()] || {};
    const pick = (key, fallback) => Math.max(Number.isFinite(Number(p[key])) ? Number(p[key]) : fallback, Number.isFinite(Number(b[key])) ? Number(b[key]) : 0);
    return { scary: pick('scary', 80), gore: pick('gore', 90), violence: pick('violence', 80), language: pick('language', 90) };
  }
  dayStamp() {
    const d = new Date(this.trustedNow());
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
    if (this.data.running && this.data.bridgeStartedAt) ms += Math.max(0, this.trustedNow() - this.data.bridgeStartedAt);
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
    if (typeof value === 'string' && value.trim() !== '' && !/^\d+$/.test(value.trim())) return null;
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n > 240) return null;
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
      if (!(current > this.trustedNow())) this.data.quietPauseUntil = this.trustedNow() + this.minutesLeft() * 60000;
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
    this.data.bridgeStartedAt = this.data.running ? this.trustedNow() : null;
    this.save();
    return this.minutesLeft();
  }
  setRunning(on) {
    this.rollDay();
    if (on) {
      if (!this.data.running) { this.data.running = true; this.data.bridgeStartedAt = this.trustedNow(); }
    } else if (this.data.running) {
      if (this.data.bridgeStartedAt) this.data.playedMs = (Number(this.data.playedMs) || 0) + Math.max(0, this.trustedNow() - this.data.bridgeStartedAt);
      this.data.running = false;
      this.data.bridgeStartedAt = null;
      if (this.data.autoWipe) this.data.log = [];
    }
    this.save();
  }
  addLog(entry) {
    const row = { at: this.trustedNow(), rule: String(entry.rule || 'note').slice(0, 40), summary: String(entry.summary || '').slice(0, 180) };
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
  if (typeof input.schoolNights === 'boolean') out.schoolNights = input.schoolNights;
  if (typeof input.extraBlocks === 'boolean') out.extraBlocks = input.extraBlocks;
  if (typeof input.fightOk === 'boolean') out.fightOk = input.fightOk;
  if (Array.isArray(input.scheduleDays)) out.scheduleDays = daysOf(input.scheduleDays, out.scheduleDays || ALL_DAYS);
  return out;
}
export function blocklistOf(data) {
  return data.toggles.block || data.activeProfile !== 'adult' ? parseBlocklist(data.blockText) : parseBlocklist(data.blockText);
}
