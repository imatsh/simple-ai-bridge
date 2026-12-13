// Streamer Pro licence: a 30-day free trial, then A$5/month or A$80 lifetime. Home & Mates is free forever.
// What this file does: starts the 30-day Streamer Pro trial on first run, remembers a licence key you type in
// (saved only in data/license.json on this computer), and shows a friendly reminder once the trial ends.
// Keys are checked by their shape on this computer; the key itself is shown masked (last 4 characters only).
// A free "Starting Out" key is available for new streamers (no email or card needed).
// What it never does: no network calls, no licence server, no telemetry, no npm packages.
import crypto from 'node:crypto';
import { JsonStore } from './config.mjs';

const DAY = 86400000;
export const FREE_BOT_LIMIT = 2;
const KEY_RE = /^(STARTING-OUT|PRO|LIFETIME)-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/;
const rnd = (n) => { const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let s = ''; for (const b of crypto.randomBytes(n)) s += a[b % a.length]; return s; };
/** A key shown safely: only the last 4 characters. */
export const maskKey = (k) => (k ? '••••-••••-' + String(k).slice(-4) : null);

export class License {
  constructor(config, { file = null, now = () => Date.now() } = {}) {
    this.config = config; this.now = now;
    this.store = new JsonStore(file, { installId: crypto.randomUUID(), trialStartedAt: null, key: config.license?.key || '', keyType: null, activatedAt: null });
    if (this.s.key && !this.s.keyType) this.s.keyType = this.#typeOf(this.s.key);
    if (this.s.keyType === 'starting-out' || this.s.keyType === 'pro' || this.s.keyType === 'lifetime' || this.s.keyType === null) { /* known types */ } else this.s.keyType = this.#typeOf(this.s.key);
    this.startTrial(); // the 30-day Streamer Pro trial starts automatically on first run
  }
  get s() { return this.store.data; }
  get opts() { return { trialDays: 30, priceMonthlyAud: 5, priceLifetimeAud: 80, ...this.config.license }; }
  #typeOf(k) { const m = KEY_RE.exec(String(k).trim().toUpperCase()); return m ? (m[1] === 'STARTING-OUT' ? 'starting-out' : m[1] === 'LIFETIME' ? 'lifetime' : 'pro') : null; }

  startTrial() { if (!this.s.trialStartedAt) { this.s.trialStartedAt = this.now(); this.store.save(); } return this.status(); }
  _setTrialStart(daysAgo) { this.s.trialStartedAt = this.now() - daysAgo * DAY; this.store.save(); } // test/demo helper

  /** A free "Starting Out" key for new streamers: instant, no email, card or approval needed. */
  generateStartingOutKey() {
    this.s.key = 'STARTING-OUT-' + rnd(4) + '-' + rnd(4) + '-' + rnd(4);
    this.s.keyType = 'starting-out'; this.s.activatedAt = this.now(); this.store.save();
    return { ok: true, key: this.s.key, message: 'Free Starting Out key created and saved on this computer. Pay it forward when you can.', status: this.status() };
  }

  /** Save a Streamer Pro key typed into the app. The shape is checked here on this computer. */
  activateKey(key) {
    const k = String(key || '').trim().toUpperCase();
    const type = this.#typeOf(k);
    if (!type) return { ok: false, error: 'That key does not look right. Keys look like PRO-ABCD-EFGH-JKLM or STARTING-OUT-ABCD-EFGH-JKLM.' };
    Object.assign(this.s, { key: k, keyType: type, activatedAt: this.now() }); this.store.save();
    return { ok: true, status: this.status() };
  }

  /** Feature access check used by the app. */
  canUse() { return true; }

  status() {
    const o = this.opts, started = this.s.trialStartedAt || this.now();
    const elapsedDays = (this.now() - started) / DAY;
    const trialDaysLeft = Math.max(0, Math.ceil(o.trialDays - elapsedDays));
    const trialActive = elapsedDays < o.trialDays;
    const hasKey = !!this.s.keyType;
    let edition, banner = null;
    if (hasKey && this.s.keyType !== 'starting-out') edition = 'pro';
    else if (hasKey) edition = 'pro-starting-out';
    else if (trialActive) edition = 'pro-trial';
    else {
      edition = 'pro-trial-ended';
      banner = 'Your 30-day Streamer Pro trial has ended. If Simple AI Bridge is part of your streams, Streamer Pro is A$' + o.priceMonthlyAud + '/month or A$' + o.priceLifetimeAud + ' lifetime. Just starting out? A free Starting Out key is available too.';
    }
    return {
      edition, hasKey, keyType: this.s.keyType, key: maskKey(this.s.key),
      trialActive, trialDaysLeft, softReminder: !!banner, banner,
      freeEdition: { name: 'Home & Mates', price: 'Free forever', maxBots: FREE_BOT_LIMIT, byoKey: true },
      streamerPro: { trialDays: o.trialDays, priceMonthlyAud: o.priceMonthlyAud, priceLifetimeAud: o.priceLifetimeAud },
      botLimit: edition === 'pro-trial-ended' ? FREE_BOT_LIMIT : null,
    };
  }
}
