// Cross-Stream Sabotage client + local/LAN in-memory relay (runs the exact Cloudflare Worker code in-process).
// What this file does: creates / joins a 6-digit room, sends a free trigger to the other stream and polls for theirs.
// Safety: a typed relay address must be public https (checked by net-guard.mjs, DNS answers re-checked), redirects are
// never followed (a relay can't bounce us to your router), the room token travels in an Authorization header (never in
// the address), only one poll runs at a time, polling stops by itself if the room is gone, and "system" messages are
// only trusted from the relay itself. What it never does: no telemetry, no npm packages.
import worker, { Room } from '../relay/cloudflare-worker.mjs';
import { clean, ToolError } from './config.mjs';
import { resolveTrigger, TRIGGERS } from './triggers.mjs';
import { assertPublicHttps, defaultLookup } from './net-guard.mjs';

class MemStorage {
  constructor() { this.m = new Map(); }
  async get(k) { return this.m.has(k) ? structuredClone(this.m.get(k)) : undefined; }
  async put(k, v) { this.m.set(k, structuredClone(v)); }
  async deleteAll() { this.m.clear(); }
}

/** In-process relay with the same HTTP API as the Cloudflare Worker. */
export class LocalRelay {
  constructor({ maxMembers = 2 } = {}) {
    const rooms = new Map();
    this.rooms = rooms;
    this.env = { MAX_MEMBERS: String(maxMembers), ROOMS: { idFromName: (n) => n, get: (id) => { if (!rooms.has(id)) { if (rooms.size > 1000) rooms.delete(rooms.keys().next().value); rooms.set(id, new Room({ storage: new MemStorage() }, this.env)); } return rooms.get(id); } } };
  }
  handle(request) { return worker.fetch(request, this.env); }
}

const DEFAULT_ALLOWED = Object.keys(TRIGGERS).filter((t) => t !== 'skin_reset');

export class Sabotage {
  constructor({ config = {}, selfUrl = () => '', fetchImpl = (...a) => fetch(...a), emit = () => {}, onIncoming = async () => ({}), now = () => Date.now(), lookup = defaultLookup, filterText = (t) => t } = {}) {
    this.filterText = filterText;
    const s = config.sabotage || {};
    Object.assign(this, { selfUrl, fetch: fetchImpl, emit, onIncoming, now });
    this.relayDefault = s.relayUrl || '';
    this.allowLocalRelay = s.allowLocalRelay === true; this.lookup = lookup;
    this.cooldownMs = s.cooldownMs ?? 15000; this.incomingCooldownMs = s.incomingCooldownMs ?? 10000; this.pollMs = s.pollMs ?? 1500;
    this.allowed = Array.isArray(s.allowedTriggers) ? s.allowedTriggers : DEFAULT_ALLOWED;
    this.name = clean(s.streamerName || 'Streamer', 24);
    this.room = null; this.lastSent = 0; this.lastIncoming = 0; this.timer = null; this.stats = { sent: 0, received: 0, dropped: 0 }; this.members = []; this.lastError = null;
  }
  /**
   * Which relay to talk to. Blank = this computer's own built-in relay (always allowed).
   * Anything else must be a public https:// address (SSRF lock-down) unless sabotage.allowLocalRelay is true (LAN pairing, tests).
   */
  async #url(relayUrl) {
    const raw = String(relayUrl || this.relayDefault || '').trim().replace(/\/+$/, '');
    const self = this.selfUrl();
    if (!raw) return self + '/relay';
    if (self && (raw === self + '/relay' || raw.startsWith(self + '/relay/'))) return raw;
    if (this.allowLocalRelay) { if (!/^https?:\/\/[^\s/@]+/i.test(raw)) throw new ToolError('Relay URL must start with http:// or https://'); return raw; }
    if (/^http:\/\//i.test(raw)) throw new ToolError('Relay addresses must start with https://. For a game between two PCs on your home network, set "sabotage": { "allowLocalRelay": true } in config.json.');
    try { return await assertPublicHttps(raw, { lookup: this.lookup, what: 'The relay address' }); }
    catch (e) { throw new ToolError(e.message + (/private|this PC/.test(e.message) ? ' For a game between two PCs on your home network, set "sabotage": { "allowLocalRelay": true } in config.json.' : '')); }
  }
  async #post(url, body, token) {
    const headers = { 'content-type': 'application/json' }; if (token) headers.authorization = 'Bearer ' + token;
    const r = await this.fetch(url, { method: 'POST', headers, body: JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(8000) });
    if (r.type === 'opaqueredirect' || (r.status >= 300 && r.status < 400)) { const e = new ToolError('The relay tried to redirect somewhere else, which is blocked for safety.', 400); e.status = r.status || 302; throw e; }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new ToolError(j.error || 'Relay error ' + r.status, r.status === 429 ? 429 : 400); e.status = r.status; throw e; }
    return j;
  }
  async create({ name, relayUrl } = {}) {
    if (name) this.name = clean(name, 24) || this.name;
    const url = await this.#url(relayUrl);
    const j = await this.#post(url + '/rooms', { name: this.name });
    this.room = { code: j.code, token: j.token, role: 'host', url };
    this.emit('sabotage', { msg: 'Sabotage room ' + j.code + ' is open. Give the code to the other streamer.', banner: false });
    this.#startPolling();
    return { ok: true, code: j.code, role: 'host', relay: this.selfUrl() && url.startsWith(this.selfUrl()) ? 'local' : url };
  }
  async join({ code, name, relayUrl } = {}) {
    if (!/^\d{6}$/.test(String(code || ''))) throw new ToolError('Room codes are 6 digits.');
    if (name) this.name = clean(name, 24) || this.name;
    const url = await this.#url(relayUrl);
    const j = await this.#post(url + '/rooms/' + code + '/join', { name: this.name });
    this.room = { code: String(code), token: j.token, role: 'guest', url }; this.members = j.members || [];
    this.emit('sabotage', { msg: 'Linked up with room ' + code + '! Let the chaos begin.' });
    this.#startPolling();
    return { ok: true, code: String(code), role: 'guest', members: this.members };
  }
  async send({ trigger, by = 'chat' } = {}) {
    if (!this.room) throw new ToolError('Create or join a room first.');
    const t = resolveTrigger(trigger);
    if (!t || !this.allowed.includes(t)) throw new ToolError('Sabotage can only send: ' + this.allowed.join(', '));
    const wait = this.cooldownMs - (this.now() - this.lastSent);
    if (this.lastSent && wait > 0) throw new ToolError('Sabotage cooling down: ' + Math.ceil(wait / 1000) + 's left', 429);
    const j = await this.#post(this.room.url + '/rooms/' + this.room.code + '/send', { payload: { kind: 'sabotage', trigger: t, by: clean(by, 24) || 'chat', from: this.name } }, this.room.token);
    this.lastSent = this.now(); this.stats.sent++;
    this.emit('sabotage', { msg: 'Sent ' + TRIGGERS[t].label + ' to the other stream!', direction: 'out', trigger: t });
    return { ok: true, trigger: t, delivered: j.delivered };
  }
  /** Fetch and handle incoming messages once (the poll loop calls this). */
  async pollOnce() {
    if (!this.room) return { ok: false, error: 'Not in a room' };
    if (this.inFlight) return { ok: true, skipped: true, handled: [], members: this.members }; // the last poll is still running
    this.inFlight = true;
    let j;
    try { j = await this.#post(this.room.url + '/rooms/' + this.room.code + '/poll', {}, this.room.token); this.lastError = null; }
    catch (e) {
      this.lastError = e.message;
      if (e.status === 404 || e.status === 401 || /Room not found|Not a member/i.test(e.message)) { // the room is gone: stop knocking
        clearInterval(this.timer); this.timer = null; this.room = null; this.members = [];
        this.emit('sabotage', { msg: 'The Sabotage room has closed. Create or join a new one any time.' });
      }
      this.inFlight = false;
      return { ok: false, error: e.message };
    }
    try { return await this.#handle(j); } finally { this.inFlight = false; }
  }
  async #handle(j) {
    this.members = j.members || this.members;
    const handled = [];
    for (const m of j.messages || []) {
      const p = m.payload || {};
      if (p.kind === 'system') { if (m.from !== 'relay') { this.stats.dropped++; handled.push({ status: 'rejected' }); continue; } this.emit('sabotage', { msg: clean(p.text, 60) }); handled.push({ kind: 'system' }); continue; }
      if (p.kind !== 'sabotage') continue;
      const t = resolveTrigger(p.trigger);
      if (!t || !this.allowed.includes(t)) { this.stats.dropped++; handled.push({ status: 'rejected' }); continue; }
      if (this.lastIncoming && this.now() - this.lastIncoming < this.incomingCooldownMs) { this.stats.dropped++; handled.push({ status: 'cooldown', trigger: t }); continue; }
      this.lastIncoming = this.now(); this.stats.received++;
      const from = this.filterText(clean(m.from, 24)) || 'Other stream', by = this.filterText(clean(p.by, 24)) || 'chat'; // PG-filtered before the banner shows
      this.emit('sabotage', { msg: 'SABOTAGE! ' + by + ' from ' + from + "'s stream sent " + TRIGGERS[t].label + '!', direction: 'in', banner: true, trigger: t, from });
      let r; try { r = await this.onIncoming({ trigger: t, by, from }); } catch (e) { r = { status: 'failed' }; this.lastError = e.message; } // one bad message must not drop the rest
      handled.push({ status: r?.status || 'done', trigger: t });
    }
    return { ok: true, handled, members: this.members };
  }
  #startPolling() {
    clearInterval(this.timer);
    if (this.pollMs > 0) { this.timer = setInterval(() => this.pollOnce().catch(() => {}), this.pollMs); this.timer.unref?.(); }
  }
  async leave() {
    clearInterval(this.timer); this.timer = null;
    if (this.room) { try { await this.#post(this.room.url + '/rooms/' + this.room.code + '/leave', {}, this.room.token); } catch { /* ignore */ } }
    this.room = null; this.members = [];
    return { ok: true };
  }
  stop() { clearInterval(this.timer); }
  view() { return { inRoom: !!this.room, code: this.room?.code || null, role: this.room?.role || null, members: this.members, name: this.name, cooldownMs: this.cooldownMs, stats: { ...this.stats }, lastError: this.lastError, allowed: this.allowed }; }
}
