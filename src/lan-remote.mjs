// Phone / Tablet Remote (Home Wi-Fi): an opt-in, PIN-protected remote at /remote.
// What this file does: decides who may use the remote and checks the 6-digit PIN.
//   - OFF by default (lanRemote.enabled = false in config.json). While it is off, Simple AI Bridge only listens on
//     127.0.0.1, so nothing else on your network can even see it.
//   - When you switch it on, only this computer and private home-network addresses (10.x.x.x, 172.16-31.x.x,
//     192.168.x.x, and IPv6 home addresses fc00::/7 and fe80::/10) may connect. Public internet addresses are
//     always refused, and a phone can only ever reach /remote and /api/remote/*.
//   - The PIN is random, stored in your data folder (data/lan-remote.json, git-ignored), compared in constant time,
//     and rate-limited: 5 wrong tries from one device locks it out for 10 minutes (30 tries from anywhere, including
//     tries from a device that is already locked out, locks everyone out for 10 minutes). Rotating the PIN signs
//     every phone out.
//   - A correct PIN gives the phone a random session cookie (HttpOnly; SameSite=Strict), valid for 12 hours and
//     only for the network address that signed in (a copied cookie does not work from another device).
// The remote can only press a short list of buttons (pause, undo, mini-games, free triggers, starter worlds, and the
// OBS test alert in Streamer Pro). It never sees API keys, RCON passwords, Discord tokens or Stream Deck tokens, and it
// can never shut Simple AI Bridge down.
// What it never does: no network calls, no telemetry, no npm packages (Node's os and crypto modules only).
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const v4 = (ip) => { const m = /^(?:::ffff:)?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/i.exec(String(ip || '').trim()); if (!m) return null; const p = m.slice(1).map(Number); return p.some((x) => x > 255) ? null : p; };
/** 127.0.0.0/8, ::1 and their IPv4-mapped forms. */
export function isLoopbackIp(ip) { const s = String(ip || '').trim().toLowerCase(); if (s === 'localhost' || s === '::1' || s === '[::1]' || s === '0:0:0:0:0:0:0:1') return true; const p = v4(s); return !!p && p[0] === 127; }
/** First 16-bit group of a plain IPv6 address (zone like %eth0 removed), or null if it is not IPv6. */
const v6first = (ip) => { const s = String(ip || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, ''); if (!s.includes(':') || !/^[0-9a-f:.]+$/.test(s) || s.startsWith('::')) return null; const g = s.split(':')[0]; return /^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : null; };
/** Private home-network addresses only: IPv4 10/8, 172.16/12, 192.168/16 (plus IPv4-mapped forms), and IPv6
 *  unique-local fc00::/7 and link-local fe80::/10. */
export function isPrivateLanIp(ip) {
  const p = v4(ip);
  if (p) return p[0] === 10 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168);
  const f = v6first(ip); if (f === null) return false;
  return (f & 0xfe00) === 0xfc00 || (f & 0xffc0) === 0xfe80;
}
/** May this address use the remote at all? (loopback, or private LAN while the remote is switched on) */
export const remoteAllowed = (ip, enabled) => isLoopbackIp(ip) || (!!enabled && isPrivateLanIp(ip));
/** This computer's home-network addresses (for the "open this on your phone" link). */
export function lanAddresses(ifaces = os.networkInterfaces()) {
  const out = [];
  for (const list of Object.values(ifaces || {})) for (const a of list || []) if ((a.family === 'IPv4' || a.family === 4) && !a.internal && isPrivateLanIp(a.address)) out.push(a.address);
  // IPv6 unique-local home addresses too (link-local fe80:: needs a zone id, so it is accepted but not offered as a link)
  for (const list of Object.values(ifaces || {})) for (const a of list || []) if ((a.family === 'IPv6' || a.family === 6) && !a.internal && isPrivateLanIp(a.address) && !/^fe[89ab]/i.test(a.address)) out.push('[' + a.address + ']');
  return [...new Set(out)];
}
export const newPin = () => String(crypto.randomInt(0, 1000000)).padStart(6, '0');
const digest = (s) => crypto.createHash('sha256').update(String(s)).digest();
/** Constant-time PIN check (both sides hashed first, so length never leaks). */
export const pinMatches = (given, pin) => typeof given === 'string' && /^\d{6}$/.test(given) && crypto.timingSafeEqual(digest(given), digest(pin));
export const COOKIE = 'sab_remote';

export class LanRemote {
  constructor({ file = null, now = () => Date.now(), perIpMax = 5, globalMax = 30, lockMs = 10 * 60 * 1000, sessionMs = 12 * 3600 * 1000 } = {}) {
    Object.assign(this, { file, now, perIpMax, globalMax, lockMs, sessionMs });
    this.fails = new Map(); this.globalFails = []; this.sessions = new Map(); this.logins = 0;
    let saved = null; try { if (file && fs.existsSync(file)) saved = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* corrupt: make a new PIN */ }
    this.pin = saved && /^\d{6}$/.test(saved.pin) ? saved.pin : null;
    if (!this.pin) this.rotate({ quiet: true });
  }
  save() {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify({ pin: this.pin, rotatedAt: this.now() }, null, 2), { mode: 0o600 }); fs.renameSync(tmp, this.file);
  }
  /** New random PIN; every phone is signed out. */
  rotate() { this.pin = newPin(); this.sessions.clear(); this.fails.clear(); this.globalFails = []; this.save(); return this.pin; }
  lockedFor(ip) {
    const t = this.now(); this.globalFails = this.globalFails.filter((x) => t - x < this.lockMs);
    if (this.globalFails.length >= this.globalMax) return Math.ceil((this.globalFails[0] + this.lockMs - t) / 1000);
    const f = this.fails.get(ip); if (!f) return 0;
    f.times = f.times.filter((x) => t - x < this.lockMs);
    if (f.times.length >= this.perIpMax) return Math.ceil((f.times[0] + this.lockMs - t) / 1000);
    return 0;
  }
  /** Check a PIN from a device. Returns { ok, token } or { ok:false, error, retryAfterSec }. */
  #countGlobal() { this.globalFails.push(this.now()); if (this.globalFails.length > this.globalMax * 4) this.globalFails.splice(0, this.globalFails.length - this.globalMax * 4); }
  login(ip, pin) {
    const wait = this.lockedFor(ip);
    // A try from a device that is already locked out still counts towards the everyone-lock (no free guesses).
    if (wait > 0) this.#countGlobal();
    if (wait > 0) return { ok: false, locked: true, retryAfterSec: wait, error: 'Too many wrong PINs. Wait ' + Math.ceil(wait / 60) + ' minute(s) and try again.' };
    if (!pinMatches(typeof pin === 'string' ? pin.trim() : String(pin ?? ''), this.pin)) {
      const f = this.fails.get(ip) || { times: [] }; f.times.push(this.now()); this.fails.delete(ip); this.fails.set(ip, f); this.#countGlobal();
      if (this.fails.size > 1000) this.fails.delete(this.fails.keys().next().value); // oldest device; the everyone-lock still applies
      const left = Math.max(0, this.perIpMax - f.times.length);
      return { ok: false, error: left ? 'That PIN is not right. ' + left + ' tr' + (left === 1 ? 'y' : 'ies') + ' left.' : 'Too many wrong PINs. Wait 10 minutes and try again.', locked: !left, retryAfterSec: left ? 0 : Math.ceil(this.lockMs / 1000) };
    }
    this.fails.delete(ip);
    const token = crypto.randomBytes(32).toString('hex');
    this.sessions.set(token, { ip, exp: this.now() + this.sessionMs }); this.logins++;
    if (this.sessions.size > 50) this.sessions.delete(this.sessions.keys().next().value);
    return { ok: true, token };
  }
  /** The session for a request's Cookie header (and, when given, the device address it must come from), or null. */
  session(cookieHeader, ip) {
    const m = new RegExp('(?:^|;\\s*)' + COOKIE + '=([a-f0-9]{64})(?:;|$)').exec(String(cookieHeader || ''));
    if (!m) return null;
    const s = this.sessions.get(m[1]); if (!s) return null;
    if (s.exp < this.now()) { this.sessions.delete(m[1]); return null; }
    if (ip !== undefined && String(s.ip) !== String(ip)) return null; // cookie is bound to the device that typed the PIN
    return { token: m[1], ...s };
  }
  logout(cookieHeader) { const s = this.session(cookieHeader); if (s) this.sessions.delete(s.token); }
  cookie(token) { return COOKIE + '=' + token + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=' + Math.floor(this.sessionMs / 1000); }
  clearCookie() { return COOKIE + '=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'; }
}
