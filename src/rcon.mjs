// Real Minecraft RCON client (Source RCON protocol) + rich Demo/Sandbox simulator.
// What this file does: talks to YOUR Minecraft server over RCON (TCP, usually port 25575), or runs commands in a
// tiny pretend world for Demo Mode and Dry-Run Preview.
// v0.9.0: NO end-marker packet any more. Paper 1.21.6 drops the RCON client thread the moment a client sends a
// TYPE.RESPONSE (0) packet, so after command #1 everything failed. Long replies split over several 4096-character
// packets are still joined: a short packet ends the reply, and a full one waits briefly for the rest. One in-flight
// reconnect at a time (a lock) and at most 1 silent retry when the link drops for a moment.
// Undo (v0.9.0): with no rcon.stagingOrigin set, snapshots park sky-high and far out (x 10000, y 240, z 10000), and every
// /clone into or out of the parking area is wrapped in /forceload add -> /clone -> /forceload remove, so Undo works
// even when nobody is near the parking chunks (chunks you force-loaded yourself are left exactly as they were).
// v0.8.1: commands longer than Minecraft accepts are refused up front; TCP keep-alive is on; and if the
// real server drops, commands return a clear "not connected" error instead of quietly running in the pretend world.
// Undo snapshots park in 5 chunk-aligned slots of 176 x 176 blocks (11 x 11 = 121 chunks each), so each slot can
// be force-loaded with ONE vanilla /forceload command (the vanilla cap is 256 chunks per command).
// v0.9.1: /forceload (add, query, remove) gets the same long 20-second wait as /fill and /clone. Loading fresh chunks
// on a busy Paper 1.21.6 server can take far longer than the normal 4-second wait, which used to time out Undo.
// What it never does: no telemetry, no npm packages, no other network calls.
import net from 'node:net';
import { EventEmitter } from 'node:events';
import { splitRegion, volume, FILL_LIMIT } from './blocks.mjs';
import { ToolError } from './config.mjs';
import { parseMcVersion, signFormatFor } from './signs.mjs';

const TYPE = { RESPONSE: 0, EXEC: 2, AUTH_RESPONSE: 2, AUTH: 3 };
/** Minecraft reads at most 1446 bytes of command text per RCON packet. */
export const MAX_COMMAND_BYTES = 1446;
/** Minecraft splits replies into 4096-character packets (up to 4 bytes per character in UTF-8). */
export const MAX_REPLY_CHUNK = 4096;
const MAX_BODY_BYTES = MAX_REPLY_CHUNK * 4;
/** Undo parking: 5 slots, each 176 x 176 blocks (11 x 11 chunks = 121 chunks), side by side along X. */
export const UNDO_SLOTS = 8, SLOT_SIZE = 256;
/** v0.9.0: where undo snapshots park when you haven't picked a spot: far from spawn and high in the empty sky. */
export const AUTO_STAGING = Object.freeze({ x: 10000, y: 240, z: 10000 });
/** How long to wait for the rest of a reply after a full 4096-character packet (there is no end marker any more). */
export const MORE_WAIT_MS = 150;
/** v0.9.1: commands that may load chunks or touch many blocks wait at least this long (fill, clone, forceload). */
export const SLOW_COMMAND_MS = 20000;
/** How long one command may wait for its reply: slow world edits and chunk loading get SLOW_COMMAND_MS. */
export const commandWaitMs = (command, timeoutMs = 4000) => (/^(fill|clone|forceload)\b/.test(String(command)) ? Math.max(timeoutMs, SLOW_COMMAND_MS) : timeoutMs);
const chunkFloor = (n) => Math.floor(Number(n) / 16) * 16;
/** Where slot N parks (chunk-aligned), for a stagingOrigin {x,y,z}. */
export function slotOrigin(so, slot) { return { x: chunkFloor(so.x) + slot * SLOT_SIZE, y: Math.floor(Number(so.y)), z: chunkFloor(so.z) }; }
/** The exact vanilla commands that keep every undo slot loaded: one per slot, 121 chunks each (under the 256 cap). */
export function forceloadCommands(so) {
  if (!so || !Number.isFinite(Number(so.x)) || !Number.isFinite(Number(so.z))) return [];
  return Array.from({ length: UNDO_SLOTS }, (_, s) => { const o = slotOrigin(so, s); return 'forceload add ' + o.x + ' ' + o.z + ' ' + (o.x + SLOT_SIZE - 1) + ' ' + (o.z + SLOT_SIZE - 1); });
}
/** L7 (Round 5): every chunk (block coords of its corner) inside a parking range, so each one can be checked. */
export function parkingChunks(x1, z1, x2, z2) {
  const out = [];
  for (let x = chunkFloor(Math.min(x1, x2)); x <= Math.max(x1, x2); x += 16) for (let z = chunkFloor(Math.min(z1, z2)); z <= Math.max(z1, z2); z += 16) out.push([x, z]);
  return out;
}
/** How many chunks one forceload command covers (for the docs and tests). */
export const forceloadChunks = (cmd) => { const [x1, z1, x2, z2] = cmd.split(' ').slice(2).map(Number); return (Math.floor(x2 / 16) - Math.floor(x1 / 16) + 1) * (Math.floor(z2 / 16) - Math.floor(z1 / 16) + 1); };

export function encodePacket(id, type, body) {
  const b = Buffer.from(body, 'utf8');
  if (b.length > MAX_BODY_BYTES) throw new RangeError('RCON packet body too long (' + b.length + ' bytes).');
  const buf = Buffer.alloc(14 + b.length); // 4 length + 4 id + 4 type + body + 2 NUL
  buf.writeInt32LE(10 + b.length, 0);
  buf.writeInt32LE(id, 4);
  buf.writeInt32LE(type, 8);
  b.copy(buf, 12);
  return buf;
}

/** Pulls complete packets out of a buffer; returns { packets, rest }. */
export function decodePackets(buf) {
  const packets = [];
  while (buf.length >= 4) {
    const size = buf.readInt32LE(0);
    if (size < 10 || size > MAX_BODY_BYTES + 10) throw new Error('Bad RCON packet size ' + size);
    if (buf.length < 4 + size) break;
    packets.push({ id: buf.readInt32LE(4), type: buf.readInt32LE(8), body: buf.toString('utf8', 12, 4 + size - 2) });
    buf = buf.subarray(4 + size);
  }
  return { packets, rest: buf };
}

export class RconClient extends EventEmitter {
  constructor({ host = '127.0.0.1', port = 25575, password = '', timeoutMs = 4000 } = {}) {
    super();
    Object.assign(this, { host, port, password, timeoutMs });
    this.socket = null; this.connected = false; this.nextId = 1; this.buf = Buffer.alloc(0); this.waiters = new Map();
  }

  connect() {
    return new Promise((resolve, reject) => {
      const sock = net.createConnection({ host: this.host, port: this.port });
      this.socket = sock;
      let settled = false;
      const fail = (err) => { if (!settled) { settled = true; clearTimeout(timer); sock.destroy(); reject(err); } };
      const timer = setTimeout(() => fail(new Error('RCON connect/auth timed out after ' + this.timeoutMs + 'ms')), this.timeoutMs);
      sock.on('error', (e) => { this.#teardown(e); fail(e); });
      sock.on('close', () => this.#teardown(new Error('RCON connection closed')));
      sock.on('data', (d) => this.#onData(d));
      sock.once('connect', () => {
        try { sock.setKeepAlive(true, 30000); sock.setNoDelay(true); } catch { /* not fatal */ }
        const id = (this.nextId = (this.nextId % 0x7ffffff0) + 1);
        this.waiters.set(id, {
          type: TYPE.AUTH_RESPONSE,
          resolve: () => { if (!settled) { settled = true; clearTimeout(timer); this.connected = true; resolve(this); } },
          reject: fail,
        });
        sock.write(encodePacket(id, TYPE.AUTH, this.password));
      });
    });
  }

  #onData(d) {
    try {
      this.buf = Buffer.concat([this.buf, d]);
      const { packets, rest } = decodePackets(this.buf);
      this.buf = rest;
      for (const p of packets) {
        if (p.id === -1) { for (const w of this.waiters.values()) w.reject(new Error('RCON authentication failed (wrong password?)')); this.waiters.clear(); continue; }
        const w = this.waiters.get(p.id);
        if (!w) continue;
        if (w.type === TYPE.AUTH_RESPONSE && p.type !== TYPE.AUTH_RESPONSE) continue; // some servers send an empty RESPONSE first
        if (w.parts) { w.parts.push(p.body); if (Buffer.byteLength(p.body, 'utf8') < MAX_REPLY_CHUNK) w.finish(); else w.more(); continue; } // a full 4096 chunk means "more may be coming"
        this.waiters.delete(p.id);
        w.resolve(p.body);
      }
    } catch (e) { this.#teardown(e); this.socket?.destroy(); }
  }

  #teardown(err) {
    this.connected = false;
    for (const w of this.waiters.values()) w.reject(err);
    this.waiters.clear();
  }

  send(command) {
    return new Promise((resolve, reject) => {
      if (!this.connected || !this.socket) return reject(new Error('RCON not connected'));
      const cmdStr = String(command);
      if (/[\r\n\u0000]/.test(cmdStr)) return reject(new Error('RCON command cannot contain newlines or NUL bytes.'));
      const bytes = Buffer.byteLength(cmdStr, 'utf8');
      if (bytes > MAX_COMMAND_BYTES) return reject(new Error('RCON command too long (' + bytes + ' bytes; Minecraft accepts up to ' + MAX_COMMAND_BYTES + ').'));
      const id = (this.nextId = (this.nextId % 0x7ffffff0) + 1);
      const wait = commandWaitMs(command, this.timeoutMs); // big world edits and chunk loading can take a while on a busy server
      const parts = [];
      let done = false, moreTimer = null;
      const finish = () => { if (done) return; done = true; clearTimeout(timer); clearTimeout(moreTimer); this.waiters.delete(id); resolve(parts.join('')); };
      // A full 4096-character packet: give the server a moment to send the rest, then hand back what we have.
      const more = () => { clearTimeout(moreTimer); moreTimer = setTimeout(finish, MORE_WAIT_MS); moreTimer.unref?.(); };
      // On a timeout, a reply we already have is still returned; none = error.
      const timer = setTimeout(() => { if (parts.length) return finish(); done = true; this.waiters.delete(id); reject(new Error('RCON command timed out: ' + command.slice(0, 40))); }, wait);
      this.waiters.set(id, { type: TYPE.RESPONSE, parts, finish, more, resolve: () => finish(), reject: (e) => { if (done) return; done = true; clearTimeout(timer); clearTimeout(moreTimer); reject(e); } });
      // v0.9.0: ONLY the EXEC packet. Never a client TYPE.RESPONSE (0) end marker: Paper 1.21.6 drops the link on it.
      this.socket.write(encodePacket(id, TYPE.EXEC, command));
    });
  }

  close() { this.connected = false; this.socket?.destroy(); }
}

// ---------------------------------------------------------------------------------------------
// Demo / Sandbox world: a tiny fake Minecraft server that understands the commands we send.
// ---------------------------------------------------------------------------------------------
const DAY_WORDS = { day: 1000, noon: 6000, night: 13000, midnight: 18000, sunrise: 23000, sunset: 12000 };
/** Demo blocks are sharded so a huge fill is not refused by one Map's size limit. */
class ShardedMap {
  constructor() { this.shards = Array.from({ length: 64 }, () => new Map()); }
  #shard(k) { let h = 2166136261; const s = String(k); for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return this.shards[(h >>> 0) % 64]; }
  get size() { let n = 0; for (const m of this.shards) n += m.size; return n; }
  get(k) { return this.#shard(k).get(k); }
  set(k, v) { this.#shard(k).set(k, v); return this; }
  has(k) { return this.#shard(k).has(k); }
  delete(k) { return this.#shard(k).delete(k); }
  clear() { for (const m of this.shards) m.clear(); }
  *entries() { for (const m of this.shards) yield* m.entries(); }
  *keys() { for (const m of this.shards) yield* m.keys(); }
  *values() { for (const m of this.shards) yield* m.values(); }
  [Symbol.iterator]() { return this.entries(); }
  forEach(fn, thisArg) { for (const [k, v] of this) fn.call(thisArg, v, k, this); }
}
const CHAT_LINES = ['this base is epic!', 'who put a sign there??', 'can we get a pet?', 'ooh fireworks!', 'anyone seen my diamonds?', 'building a castle next', 'lol that was close', 'AI buddy, can you help build?'];

export class DemoWorld {
  constructor() {
    this.players = new Map(); this.blocks = new ShardedMap(); this.entities = []; this.chat = []; this.log = [];
    this.weather = 'clear'; this.time = 1000; this.blockData = new ShardedMap(); this.tpLog = []; this.inventories = new Map();
    ['Sarah', 'Mike', 'BuddyBot', 'HelperBot'].forEach((n) => this.join(n));
  }
  join(name) {
    if (this.players.has(name)) return false;
    const i = this.players.size;
    this.players.set(name, { x: 100 + i * 8, y: 64, z: -40 + i * 5 });
    this.inventories.set(name, [[0, 'diamond_sword', 1], [1, 'oak_planks', 64], [2, 'torch', 32], [3, 'cooked_beef', 12], [8, 'compass', 1], [9, 'cobblestone', 64]]);
    this.chat.push({ from: 'Server', text: name + ' joined the game', at: Date.now() });
    return true;
  }
  leave(name) { return this.players.delete(name); }
  simulateChat() {
    const real = [...this.players.keys()].filter((n) => !/bot|rex/i.test(n));
    const from = real[Math.floor(Math.random() * real.length)] || 'Sarah';
    const text = CHAT_LINES[Math.floor(Math.random() * CHAT_LINES.length)];
    this.chat.push({ from, text, at: Date.now() });
    return { from, text };
  }
  #targets(sel) {
    const names = [...this.players.keys()];
    if (sel === '@a') return names;
    if (sel === '@r' || sel === '@p' || sel === '@s') return names.length ? [sel === '@r' ? names[Math.floor(Math.random() * names.length)] : names[0]] : [];
    return this.players.has(sel) ? [sel] : [];
  }
  static #coord(tok, base) {
    if (tok === undefined) return base;
    if (tok.startsWith('~')) return base + (tok.length > 1 ? Number(tok.slice(1)) : 0);
    return Number(tok);
  }
  #region(a) {
    const [x1, y1, z1, x2, y2, z2] = a.map(Number);
    return { x1: Math.min(x1, x2), y1: Math.min(y1, y2), z1: Math.min(z1, z2), x2: Math.max(x1, x2), y2: Math.max(y1, y2), z2: Math.max(z1, z2) };
  }
  snapshot(r) {
    const saved = new Map(), data = new Map();
    for (let x = r.x1; x <= r.x2; x++) for (let y = r.y1; y <= r.y2; y++) for (let z = r.z1; z <= r.z2; z++) {
      const k = x + ',' + y + ',' + z; if (this.blocks.has(k)) { saved.set(k, this.blocks.get(k)); if (this.blockData.has(k)) data.set(k, this.blockData.get(k)); }
    }
    return { kind: 'mem', region: r, saved, data };
  }
  async snapshotAsync(r) {
    const saved = new Map(), data = new Map();
    let n = 0;
    for (let x = r.x1; x <= r.x2; x++) for (let y = r.y1; y <= r.y2; y++) for (let z = r.z1; z <= r.z2; z++) {
      const k = x + ',' + y + ',' + z; if (this.blocks.has(k)) { saved.set(k, this.blocks.get(k)); if (this.blockData.has(k)) data.set(k, this.blockData.get(k)); }
      if ((++n & 65535) === 0) await new Promise((ok) => setImmediate(ok));
    }
    return { kind: 'mem', region: r, saved, data };
  }
  restore(snap) {
    const r = snap.region;
    for (let x = r.x1; x <= r.x2; x++) for (let y = r.y1; y <= r.y2; y++) for (let z = r.z1; z <= r.z2; z++) { const k = x + ',' + y + ',' + z; this.blocks.delete(k); this.blockData.delete(k); }
    for (const [k, v] of snap.saved) this.blocks.set(k, v);
    for (const [k, v] of snap.data || []) this.blockData.set(k, v);
  }
  async restoreAsync(snap) {
    const r = snap.region;
    let n = 0;
    for (let x = r.x1; x <= r.x2; x++) for (let y = r.y1; y <= r.y2; y++) for (let z = r.z1; z <= r.z2; z++) {
      const k = x + ',' + y + ',' + z; this.blocks.delete(k); this.blockData.delete(k);
      if ((++n & 65535) === 0) await new Promise((ok) => setImmediate(ok));
    }
    for (const [k, v] of snap.saved) this.blocks.set(k, v);
    for (const [k, v] of snap.data || []) this.blockData.set(k, v);
  }
  blockAt(x, y, z) { return this.blocks.get(x + ',' + y + ',' + z) || 'air'; }

  execute(raw) {
    let c = String(raw).trim().replace(/^\//, '');
    this.log.push(c); if (this.log.length > 500) this.log.shift();
    if (c.startsWith('execute')) {
      const run = c.lastIndexOf(' run ');
      if (run < 0) return 'Incomplete command';
      const at = c.match(/^execute\s+(?:at|as)\s+(\S+)/);
      const inner = c.slice(run + 5).trim();
      const targets = at ? this.#targets(at[1]) : [];
      if (!targets.length) return 'No entity was found';
      return targets.map((t) => this.#run(inner, this.players.get(t), t)).join('\n');
    }
    return this.#run(c, null, null);
  }

  #run(c, base, who) {
    const [verb, ...rest] = c.split(/\s+/);
    const b = base || { x: 0, y: 64, z: 0 };
    const co = (i) => [DemoWorld.#coord(rest[i], b.x), DemoWorld.#coord(rest[i + 1], b.y), DemoWorld.#coord(rest[i + 2], b.z)];
    switch (verb) {
      case 'list': {
        const names = [...this.players.keys()];
        return 'There are ' + names.length + ' of a max of 20 players online: ' + names.join(', ');
      }
      case 'say': this.chat.push({ from: 'Server', text: rest.join(' '), at: Date.now() }); return '';
      case 'tellraw': {
        const m = c.match(/^tellraw\s+\S+\s+([\s\S]*)$/);
        try { const j = JSON.parse(m[1]); this.chat.push({ from: 'AI', text: typeof j === 'string' ? j : j.text || '', at: Date.now() }); } catch { /* ignore */ }
        return '';
      }
      case 'weather': this.weather = rest[0] || 'clear'; return 'Set the weather to ' + this.weather;
      case 'time': {
        if (rest[0] === 'set') this.time = DAY_WORDS[rest[1]] ?? (Number(rest[1]) || 0);
        return 'Set the time to ' + this.time;
      }
      case 'summon': {
        const [x, y, z] = co(1);
        const nm = c.match(/CustomName:'"([^"]*)"'/);
        this.entities.push({ type: String(rest[0]).replace('minecraft:', ''), name: nm ? nm[1] : null, x, y, z, owner: who });
        if (this.entities.length > 300) this.entities.shift();
        return 'Summoned new ' + rest[0];
      }
      case 'fill': {
        const r = this.#region(rest.slice(0, 6).map((t, i) => DemoWorld.#coord(t, [b.x, b.y, b.z][i % 3])));
        if (r.y1 < -64 || r.y2 > 319) return 'Cannot place blocks outside of the world';
        const block = String(rest[6] || 'air').replace('minecraft:', '').replace(/\[.*$/, '');
        if (volume(r) > FILL_LIMIT) return 'Too many blocks in the specified area (maximum ' + FILL_LIMIT + ', specified ' + volume(r) + ')';
        const mode = rest[7] || 'replace';
        const filterBlock = rest[8] ? String(rest[8]).replace('minecraft:', '').replace(/\[.*$/, '') : null;
        let n = 0;
        for (let x = r.x1; x <= r.x2; x++) for (let y = r.y1; y <= r.y2; y++) for (let z = r.z1; z <= r.z2; z++) {
          const edge = x === r.x1 || x === r.x2 || y === r.y1 || y === r.y2 || z === r.z1 || z === r.z2;
          const k = x + ',' + y + ',' + z;
          if (mode === 'hollow' && !edge) { this.blocks.delete(k); n++; continue; }
          if (mode === 'replace' && filterBlock && this.blockAt(x, y, z) !== filterBlock) continue;
          this.blockData.delete(k);
          if (block === 'air') this.blocks.delete(k); else this.blocks.set(k, block);
          n++;
        }
        return 'Successfully filled ' + n + ' block(s)';
      }
      case 'setblock': {
        const [x, y, z] = co(0);
        const m = c.match(/^setblock\s+\S+\s+\S+\s+\S+\s+([^\s\[{]+)(\[[^\]]*\])?(\{[\s\S]*\})?/);
        const blk = String(m ? m[1] : rest[3]).replace('minecraft:', '');
        const k = x + ',' + y + ',' + z;
        if (/\skeep$/.test(c) && this.blocks.has(k)) return 'Could not set the block';
        this.blockData.delete(k);
        if (blk === 'air') this.blocks.delete(k); else { this.blocks.set(k, blk); if (m && m[3]) this.blockData.set(k, m[3]); }
        return 'Changed the block at ' + x + ', ' + y + ', ' + z;
      }
      case 'data': {
        const bm = c.match(/^data get block (-?\d+) (-?\d+) (-?\d+)/);
        if (bm) {
          const k = bm[1] + ',' + bm[2] + ',' + bm[3];
          if (this.blockData.has(k)) return bm[1] + ', ' + bm[2] + ', ' + bm[3] + ' has the following block data: ' + this.blockData.get(k);
          return 'The target block is not a block entity';
        }
        const im = c.match(/^data get entity (\S+) Inventory/);
        if (im) {
          const inv = this.inventories.get(im[1]);
          if (!inv) return 'No entity was found';
          return im[1] + ' has the following entity data: [' + inv.map(([s, id, n]) => '{Slot: ' + s + 'b, id: "minecraft:' + id + '", count: ' + n + '}').join(', ') + ']';
        }
        const m = c.match(/^data get entity (\S+) Pos/);
        const p = m && this.players.get(m[1]);
        return p ? m[1] + ' has the following entity data: [' + p.x + '.0d, ' + p.y + '.0d, ' + p.z + '.0d]' : 'No entity was found';
      }
      case 'tp': case 'teleport': {
        this.tpLog.push(rest.join(' ')); if (this.tpLog.length > 1000) this.tpLog.shift();
        return 'Teleported ' + rest[0];
      }
      case 'give': case 'effect': case 'title': case 'particle': case 'playsound': case 'kill': case 'item':
      case 'attribute': case 'team': case 'scoreboard': case 'xp': case 'gamemode': case 'forceload': case 'clone':
        return '[demo] ' + verb + ' simulated';
      case 'whitelist': case 'fwhitelist': {
        this.whitelist = this.whitelist || new Set();
        const key = (verb === 'fwhitelist' ? 'bedrock:' : '') + String(rest[1] || '');
        if (rest[0] === 'add') { if (!/^[.A-Za-z0-9_]{1,16}$/.test(rest[1] || '') || rest.length !== 2) return 'Incorrect argument for command'; if (this.whitelist.has(key)) return 'Player is already whitelisted'; this.whitelist.add(key); return 'Added ' + rest[1] + ' to the whitelist'; }
        if (rest[0] === 'remove') { if (!this.whitelist.delete(key)) return 'Player is not whitelisted'; return 'Removed ' + rest[1] + ' from the whitelist'; }
        if (rest[0] === 'list') return 'There are ' + this.whitelist.size + ' whitelisted players: ' + [...this.whitelist].join(', ');
        return '[demo] whitelist ' + (rest[0] || '') + ' simulated';
      }
      default: return '[demo] accepted: ' + c.slice(0, 80);
    }
  }
}

const CLONE_FAILED = /cannot overlap|not loaded|Could not|Unknown|Incorrect|outside|out of the world|too big|Too many|Expected|Invalid|error/i;
// ---------------------------------------------------------------------------------------------
// Connection facade: real RCON, or Demo Mode / Dry-Run Preview (both clearly labelled).
// ---------------------------------------------------------------------------------------------
export class Connection {
  constructor(config) {
    this.config = config;
    this.demo = new DemoWorld();
    this.mode = config.demoMode ? 'demo' : 'rcon'; // 'demo' | 'rcon' | 'disconnected' (set up for a real server, but it is not answering)
    this.client = null; this.lastError = null; this.lastRetry = 0;
    // Dry-Run Preview: every command goes to the pretend world instead of your server, and onDryRun reports it to the activity feed.
    this.dryRun = false; this.onDryRun = null; this.dryRunCount = 0;
  }
  /** v0.9.0: the sign text format for this server ('snbt' for 1.21.5+ and unknown, 'json' for older). */
  get signFormat() { return this.isDemo ? 'snbt' : signFormatFor(this.serverVersion); }
  /** v0.9.0 Auto Server-Version Check: asks the server for its version once per connection (best effort). */
  async detectVersion() {
    if (this.isDemo || !this.client?.connected) return this.serverVersion || null;
    try { const v = parseMcVersion(await this.client.send('version')); if (v) this.serverVersion = v; } catch { /* old servers have no /version over RCON */ }
    return this.serverVersion || null;
  }
  /** True only for Demo Mode or Dry-Run Preview. A dropped real server is NOT demo: its commands fail clearly. */
  get isDemo() { return this.dryRun || this.mode === 'demo'; }
  get disconnected() { return !this.dryRun && this.mode === 'disconnected'; }
  #notConnected() { return new ToolError('Not connected to your Minecraft server' + (this.lastError ? ' (' + String(this.lastError).slice(0, 80) + ')' : '') + ', so nothing was changed. Check the server is running, or use Demo Mode / Dry-Run Preview to practise.', 503); }

  async init() { if (this.mode === 'rcon') await this.#ensure(); return this.status(); }

  /** One reconnect at a time: everyone waiting shares the same attempt (no reconnect storms). */
  #ensure() {
    if (this.client?.connected) return Promise.resolve(true);
    if (!this.connecting) this.connecting = this.#doEnsure().finally(() => { this.connecting = null; });
    return this.connecting;
  }
  async #doEnsure() {
    const c = new RconClient(this.config.rcon);
    try {
      this.client = c;
      await c.connect();
      this.lastError = null; this.mode = 'rcon';
      try { this.onConnect?.(this.config.rcon.host, this.config.rcon.port); } catch { /* logging only */ }
      this.detectVersion().catch(() => {}); // v0.9.0: picks the sign format (1.20 JSON vs 1.21.5+ SNBT)
      return true;
    } catch (e) {
      this.lastError = e.message; if (this.client === c) this.client = null; this.mode = 'disconnected'; this.lastRetry = Date.now();
      if (this.config.fallbackToDemo === false) throw e; // strict: refuse to start at all
      return false;
    }
  }

  /** H1 (Round 5): close a dead socket, but only clear this.client if it is still THAT socket (never a fresh reconnect). */
  #drop(c) { try { c?.close(); } catch { /* already gone */ } if (this.client === c) this.client = null; }

  async command(cmd) {
    if (this.dryRun) { this.dryRunCount++; const out = this.demo.execute(cmd); try { this.onDryRun?.(String(cmd)); } catch { /* never break a command */ } return out; }
    if (this.mode === 'demo') return this.demo.execute(cmd);
    if (this.mode === 'disconnected' && Date.now() - this.lastRetry > 10000) { this.lastRetry = Date.now(); await this.#ensure().catch(() => false); }
    if (this.mode === 'rcon' && this.connecting) await this.connecting.catch(() => false); // a reconnect is already under way: share it
    if (this.mode === 'rcon') {
      // H2 (Round 5): the socket dropped quietly while idle (between commands). Reconnect ONCE (shared by every
      // caller, see #ensure) and send, instead of failing straight away and then refusing everything for 10 seconds.
      if (!this.client?.connected) {
        this.retries = (this.retries || 0) + 1;
        await this.#ensure().catch(() => false);
      }
      let c = this.client; // H1 (Round 5): remember WHICH socket this call used
      if (c?.connected) {
        try { return await c.send(cmd); }
        catch (e) {
          if (/too long/.test(e.message)) throw new ToolError(e.message); // our command was refused, the link is fine
          this.lastError = e.message; this.#drop(c); // only clears this.client if nobody has reconnected in the meantime
          // A moment's drop (Paper restarting its RCON thread, Wi-Fi blip, idle reset) gets ONE quiet reconnect + resend.
          if (!/timed out|authentication/i.test(e.message)) {
            this.retries = (this.retries || 0) + 1;
            await this.#ensure().catch(() => false);
            c = this.client;
            if (c?.connected) {
              try { return await c.send(cmd); }
              catch (e2) { if (/too long/.test(e2.message)) throw new ToolError(e2.message); this.lastError = e2.message; this.#drop(c); }
            }
          }
        }
      }
      // Only mark the link down if no other caller has a working (or reconnecting) socket right now.
      if (!this.client?.connected && !this.connecting) { this.mode = 'disconnected'; this.lastRetry = Date.now(); }
    }
    // v0.8.1: NEVER quietly run a real-server command in the pretend world and call it a success.
    throw this.#notConnected();
  }

  async listPlayers() {
    if (this.disconnected) { try { await this.command('list'); } catch { return []; } } // nobody we can see while disconnected
    const out = await this.command('list');
    const idx = out.indexOf(':');
    if (idx < 0) return [];
    return out.slice(idx + 1).split(',').map((s) => s.trim()).filter(Boolean);
  }

  async getPlayerPos(name) {
    if (!/^\.?[A-Za-z0-9_]{1,16}$/.test(String(name || ''))) return null;
    const out = await this.command('data get entity ' + name + ' Pos');
    const nums = [...out.matchAll(/(-?\d+(?:\.\d+)?)d/g)].map((m) => Math.floor(Number(m[1])));
    return nums.length >= 3 ? { x: nums[0], y: nums[1], z: nums[2] } : null;
  }

  /**
   * Snapshot a region so it can be undone. Demo: in-memory. Real: clone into undo slot N of the parking area
   * (rcon.stagingOrigin). Each reply is checked: overlap, "not loaded", too big or any error = a clear failure.
   * ("No blocks were cloned" just means the parking slot already matched, which is fine.)
   */
  async snapshotRegion(region, slot = 0) {
    if (this.isDemo) return this.demo.snapshotAsync(region);
    if (this.disconnected) throw this.#notConnected();
    const so = this.config.rcon.stagingOrigin || AUTO_STAGING; // v0.9.0: no setup needed, it parks in the empty sky far away
    const spanX = region.x2 - region.x1 + 1, spanZ = region.z2 - region.z1 + 1;
    const stride = Math.max(SLOT_SIZE, Math.ceil((spanX + 16) / 16) * 16);
    const slotN = Math.max(0, Math.floor(slot));
    const st = { x: chunkFloor(so.x) + slotN * stride, y: Math.floor(Number(so.y)), z: chunkFloor(so.z) };
    if (st.y + (region.y2 - region.y1) > 319) st.y = 319 - (region.y2 - region.y1); // a tall build: park it a bit lower
    if (st.y < -64) throw new ToolError('The undo parking area is too high or low for this build (keep rcon.stagingOrigin.y between -64 and about 250).');
    await this.withForceload(st, region, async () => {
      for (const c of splitRegion(region)) {
        const out = await this.#cloneRetry('clone ' + [c.x1, c.y1, c.z1, c.x2, c.y2, c.z2, st.x + c.x1 - region.x1, st.y + c.y1 - region.y1, st.z + c.z1 - region.z1].join(' '));
        if (CLONE_FAILED.test(out)) throw new ToolError('Undo snapshot failed, so nothing was built: ' + out.slice(0, 120) + (/not loaded/i.test(out) ? ' (Force-load the parking area: see the Go-Live Check.)' : ''));
      }
    });
    return { kind: 'clone', region, staging: st, slot };
  }

  async restoreRegion(snap) {
    if (snap.kind === 'mem') { await this.demo.restoreAsync(snap); return 'restored'; }
    if (this.isDemo) throw new ToolError('That undo belongs to your real server; switch Dry-Run Preview off to use it.', 409);
    if (this.disconnected) throw this.#notConnected();
    const r = snap.region, s = snap.staging;
    let last = '';
    await this.withForceload(s, r, async () => {
      for (const c of splitRegion(r)) {
        const sx = s.x + c.x1 - r.x1, sy = s.y + c.y1 - r.y1, sz = s.z + c.z1 - r.z1;
        last = await this.#cloneRetry('clone ' + [sx, sy, sz, sx + c.x2 - c.x1, sy + c.y2 - c.y1, sz + c.z2 - c.z1, c.x1, c.y1, c.z1].join(' '));
        if (CLONE_FAILED.test(last)) throw new ToolError('Minecraft refused the undo: ' + last.slice(0, 120));
      }
    });
    return last;
  }

  /**
   * v0.9.0: /forceload add -> work -> /forceload remove around the parking area. If the parking chunks are already
   * force-loaded (for example by the Go-Live Check "Fix" button), they are left alone and never removed.
   */
  async withForceload(st, region, fn) {
    const x1 = st.x, z1 = st.z, x2 = st.x + (region.x2 - region.x1), z2 = st.z + (region.z2 - region.z1);
    // L7 (Round 5): check EVERY chunk in the parking range, not just the first one, and only ever remove the chunks
    // this app added itself. Chunks you force-loaded yourself stay exactly as they were.
    const chunks = parkingChunks(x1, z1, x2, z2);
    let ours = [];
    try {
      const fresh = [];
      for (const [cx, cz] of chunks) {
        const q = String(await this.command('forceload query ' + cx + ' ' + cz));
        if (!/is marked for force loading|is force loaded/i.test(q) || /not marked/i.test(q)) fresh.push([cx, cz]);
      }
      if (fresh.length === chunks.length) {
        const step = 256;
        for (let x = x1; x <= x2; x += step) for (let z = z1; z <= z2; z += step) {
          const xa = x, za = z, xb = Math.min(x2, x + step - 1), zb = Math.min(z2, z + step - 1);
          await this.command('forceload add ' + xa + ' ' + za + ' ' + xb + ' ' + zb);
          ours.push([xa, za, xb, zb]);
        }
      }
      else for (const [cx, cz] of fresh) { await this.command('forceload add ' + cx + ' ' + cz); ours.push([cx, cz]); }
    } catch (e) { if (e && e.code === 503) throw e; /* forceload not allowed: try the clone anyway */ }
    try { return await fn(); }
    finally { for (const r of ours) { try { await this.command('forceload remove ' + r.join(' ')); } catch { /* best effort */ } } }
  }
  /** A /clone that says "not loaded" right after /forceload add is tried again a couple of times (Paper loads chunks a tick later). */
  async #cloneRetry(cmd) {
    let out = '';
    for (let i = 0; i < 3; i++) {
      out = String(await this.command(cmd));
      if (!/not loaded/i.test(out)) return out;
      await new Promise((r) => { const t = setTimeout(r, 150); t.unref?.(); });
    }
    return out;
  }
  status() {
    return { mode: this.mode, serverVersion: this.serverVersion?.text || null, signFormat: this.signFormat, demo: this.isDemo, dryRun: this.dryRun, host: this.config.rcon.host, port: this.config.rcon.port, lastError: this.lastError };
  }
  close() { this.client?.close(); }
}
