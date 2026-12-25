// Free for homes and small businesses. No trial timer, no price, no bot cap, no licence check.
// What this file does: reports that every feature is available. A saved key, if one exists, is shown masked.
// What it never does: no network calls, no licence server, no telemetry, no npm packages, no nag screen.
import crypto from 'node:crypto';
import { JsonStore } from './config.mjs';

const DAY = 86400000;
export const FREE_BOT_LIMIT = null;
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
    // No trial starts. Every feature stays available.
  }
  get s() { return this.store.data; }
  get opts() { return { trialDays: 0, priceMonthlyAud: 0, priceLifetimeAud: 0, ...this.config.license }; }
  #typeOf(k) { const m = KEY_RE.exec(String(k).trim().toUpperCase()); return m ? (m[1] === 'STARTING-OUT' ? 'starting-out' : m[1] === 'LIFETIME' ? 'lifetime' : 'pro') : null; }

  startTrial() { if (!this.s.trialStartedAt) { this.s.trialStartedAt = this.now(); this.store.save(); } return this.status(); }
  _setTrialStart(daysAgo) { this.s.trialStartedAt = this.now() - daysAgo * DAY; this.store.save(); } // test/demo helper

  /** Kept so old buttons do not crash. The app is free; no key is created. */
  generateStartingOutKey() {
    return { ok: true, key: '', message: 'Simple AI Bridge is free for families and small businesses. No key is needed.', status: this.status() };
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
    return {
      edition: 'free', hasKey: !!this.s.keyType, keyType: this.s.keyType, key: maskKey(this.s.key),
      trialActive: false, trialDaysLeft: 0, softReminder: false, banner: null,
      freeEdition: { name: 'Home & Mates', price: 'Free forever', maxBots: null, byoKey: true },
      streamerPro: { trialDays: 0, priceMonthlyAud: 0, priceLifetimeAud: 0 },
      botLimit: null, freeForEveryone: true,
    };
  }
}
