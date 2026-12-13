// Cross-Stream Sabotage relay: Cloudflare Worker + Durable Object (deploy with: npx wrangler deploy).
// The SAME file also runs in-memory inside the connector for local / LAN play (see src/sabotage.mjs).
// Routes (optionally under any prefix, e.g. /relay):
//   POST /rooms                      {name}         -> {code, token}       create a 6-digit room
//   POST /rooms/:code/join           {name}         -> {token, members}
//   POST /rooms/:code/send           {payload}      -> {delivered}       (rate limited)
//   POST /rooms/:code/poll                          -> {messages, members}
//   POST /rooms/:code/leave
// The room token goes in an "Authorization: Bearer <token>" header (a "token" field in the JSON body also works for
// older clients). Tokens in the address (?token=) are ignored so they never end up in logs. Members can never send
// "system" messages: those come only from the relay itself. No telemetry, no analytics, no npm packages.
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type, authorization', 'access-control-allow-methods': 'GET, POST, OPTIONS' };
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json', ...CORS } });
const hex = (n) => { const b = new Uint8Array(n); crypto.getRandomValues(b); return [...b].map((x) => x.toString(16).padStart(2, '0')).join(''); };
const code6 = () => { const b = new Uint32Array(1); crypto.getRandomValues(b); return String(100000 + (b[0] % 900000)); };
const cleanName = (s) => { const n = String(s || 'Streamer').replace(/[^A-Za-z0-9 _.\-]/g, '').trim().slice(0, 24) || 'Streamer'; return n.toLowerCase() === 'relay' ? 'Streamer' : n; }; // "relay" is reserved for system notes

export const LIMITS = { sendPerMinute: 30, pollPerMinute: 120, roomTtlMs: 12 * 3600 * 1000, maxQueue: 100, maxPayload: 2048, ipAttemptsPerMinute: 20 };

export class Room {
  constructor(state, env) { this.state = state; this.env = env || {}; this.room = undefined; }
  get maxMembers() { return Math.min(4, Math.max(2, Number(this.env.MAX_MEMBERS) || 2)); }
  async load() { if (this.room === undefined) this.room = (await this.state.storage.get('room')) || null; return this.room; }
  async save() { await this.state.storage.put('room', this.room); }
  names() { return Object.values(this.room.members).map((m) => m.name); }
  async fetch(request) {
    const url = new URL(request.url), action = url.pathname.split('/').pop(), now = Date.now();
    await this.load();
    if (this.room && now > this.room.expiresAt) { this.room = null; await this.state.storage.deleteAll(); }
    let body = {};
    if (request.method === 'POST') { const t = await request.text(); if (t.length > 8192) return json({ error: 'Too large' }, 413); try { body = t ? JSON.parse(t) : {}; } catch { return json({ error: 'Bad JSON' }, 400); } }
    if (action === 'create') {
      if (this.room) return json({ error: 'exists' }, 409);
      const token = hex(16);
      this.room = { code: body.code, createdAt: now, expiresAt: now + LIMITS.roomTtlMs, seq: 0, members: { [token]: { name: cleanName(body.name), joinedAt: now, queue: [], sends: [], polls: [] } } };
      await this.save();
      if (this.state.storage.setAlarm) await this.state.storage.setAlarm(now + LIMITS.roomTtlMs);
      return json({ ok: true, code: body.code, token, role: 'host', expiresAt: this.room.expiresAt });
    }
    if (!this.room) return json({ error: 'Room not found or expired' }, 404);
    if (action === 'join') {
      if (Object.keys(this.room.members).length >= this.maxMembers) return json({ error: 'Room is full' }, 403);
      const token = hex(16), name = cleanName(body.name);
      for (const m of Object.values(this.room.members)) m.queue.push({ seq: ++this.room.seq, from: 'relay', at: now, payload: { kind: 'system', text: name + ' joined the room' } });
      this.room.members[token] = { name, joinedAt: now, queue: [], sends: [], polls: [] };
      await this.save();
      return json({ ok: true, code: this.room.code, token, role: 'guest', members: this.names() });
    }
    const auth = request.headers.get('authorization') || '';
    const token = (auth.startsWith('Bearer ') ? auth.slice(7).trim() : '') || body.token;
    const me = typeof token === 'string' && Object.hasOwn(this.room.members, token) ? this.room.members[token] : null; // own keys only: '__proto__' is not a member
    if (!me) return json({ error: 'Not a member of this room' }, 401);
    if (action === 'send') {
      me.sends = me.sends.filter((t) => now - t < 60000);
      if (me.sends.length >= LIMITS.sendPerMinute) return json({ error: 'Slow down! Too many sabotages.', retryAfterSec: Math.ceil((60000 - (now - me.sends[0])) / 1000) }, 429);
      if (!body.payload || typeof body.payload !== 'object' || Array.isArray(body.payload) || body.payload.kind === 'system') return json({ error: 'Members can only send sabotage messages' }, 400);
      const p = JSON.stringify(body.payload);
      if (p.length > LIMITS.maxPayload) return json({ error: 'Payload too large' }, 413);
      me.sends.push(now);
      let delivered = 0;
      for (const [t, m] of Object.entries(this.room.members)) {
        if (t === token) continue;
        m.queue.push({ seq: ++this.room.seq, from: me.name, at: now, payload: JSON.parse(p) });
        if (m.queue.length > LIMITS.maxQueue) m.queue.shift();
        delivered++;
      }
      await this.save();
      return json({ ok: true, delivered });
    }
    if (action === 'poll') {
      me.polls = me.polls.filter((t) => now - t < 60000);
      if (me.polls.length >= LIMITS.pollPerMinute) return json({ error: 'Polling too fast' }, 429);
      me.polls.push(now);
      const messages = me.queue.splice(0);
      await this.save();
      return json({ ok: true, messages, members: this.names() });
    }
    if (action === 'leave') {
      delete this.room.members[token];
      for (const m of Object.values(this.room.members)) m.queue.push({ seq: ++this.room.seq, from: 'relay', at: now, payload: { kind: 'system', text: me.name + ' left the room' } });
      if (!Object.keys(this.room.members).length) { this.room = null; await this.state.storage.deleteAll(); } else await this.save();
      return json({ ok: true });
    }
    return json({ error: 'Unknown action' }, 404);
  }
  async alarm() { this.room = null; await this.state.storage.deleteAll(); }
}

const ipHits = new Map(); // best-effort per-isolate limiter against room-code guessing
function ipLimited(ip, now = Date.now()) {
  const arr = (ipHits.get(ip) || []).filter((t) => now - t < 60000);
  if (arr.length >= LIMITS.ipAttemptsPerMinute) { ipHits.set(ip, arr); return true; }
  arr.push(now); ipHits.set(ip, arr);
  if (ipHits.size > 10000) ipHits.clear();
  return false;
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const url = new URL(request.url);
    const parts = url.pathname.split('/').filter(Boolean);
    const i = parts.indexOf('rooms');
    if (i < 0) return request.method === 'GET' ? json({ ok: true, service: 'simple-ai-bridge-relay', version: 2 }) : json({ error: 'Not found' }, 404);
    if (request.method !== 'POST') return json({ error: 'Use POST' }, 405);
    const rest = parts.slice(i + 1);
    const ip = request.headers.get('cf-connecting-ip') || 'unknown';
    const bodyText = await request.text();
    if (rest.length === 0) {
      if (ipLimited(ip)) return json({ error: 'Too many attempts, wait a minute' }, 429);
      let body = {}; try { body = bodyText ? JSON.parse(bodyText) : {}; } catch { return json({ error: 'Bad JSON' }, 400); }
      for (let tries = 0; tries < 8; tries++) {
        const code = code6();
        const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
        const r = await stub.fetch(new Request('https://room/create', { method: 'POST', body: JSON.stringify({ name: body.name, code }) }));
        if (r.status !== 409) return r;
      }
      return json({ error: 'Could not allocate a room code, try again' }, 503);
    }
    const [code, action] = rest;
    if (!/^\d{6}$/.test(code)) return json({ error: 'Room codes are 6 digits' }, 400);
    if (!['join', 'send', 'poll', 'leave'].includes(action)) return json({ error: 'Not found' }, 404);
    if (action === 'join' && ipLimited(ip)) return json({ error: 'Too many attempts, wait a minute' }, 429);
    const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
    const headers = {}; const a = request.headers.get('authorization'); if (a) headers.authorization = a;
    return stub.fetch(new Request('https://room/' + action, { method: 'POST', headers, body: bodyText }));
  },
};

export const _test = { ipHits };
