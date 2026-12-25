// Lived-In & Chaos NPCs (v0.9.0): named townsfolk, pets and (only with PG-Safe OFF) rival battle squads.
// What this file does: summons named Minecraft mobs with plain vanilla /summon over RCON (no mods, no plugins).
//   - Every NPC we make carries the tag "sab_npc" (battle mobs also get "sab_chaos"), so "Clear SAB NPCs" only ever
//     removes OUR NPCs:  kill @e[tag=sab_npc,type=!player]  never touches your own pets, villagers or players.
//   - Hard caps: at most 12 per group (one build / one button press) and 30 SAB NPCs in the world at once.
//   - Block-destroying mobs (Creepers, Ghasts, the Wither, Ravagers, Endermen...) are NEVER on any list.
//   - PG-Safe ON (default): friendly Town Crew only. Battle squads become harmless tiny slimes (Size 0 = no damage).
//   - PG-Safe OFF: Chaos & Rival squads unlock (Parent PIN needed when one is set). Flip PG-Safe back ON and every
//     sab_chaos mob is cleared straight away.
//   - Optional "Living World" moments: every few minutes a townsperson chats, a bell rings or the Loot Goblin drops a cookie.
// v0.9.1 Safe Ground: before each NPC is summoned, a few quick "execute ... if block" tests look for a spot with solid
// ground underneath and 2 free blocks for the body (feet + head), a little up or down from the planned spot, so
// nobody is ever summoned inside a hillside. If no spot passes, it lands on top of the ground at that x/z
// (positioned over motion_blocking_no_leaves). Servers that can't answer the test just use the planned spot.
// Minecraft does the walking and fighting with its own mob AI; an AI brain (Ollama / Gemini) can direct them through
// the same buttons. What it never does: no network calls, no telemetry, no npm packages.
import crypto from 'node:crypto';
import { ToolError, clean } from './config.mjs';
import { snbtQuoted } from './signs.mjs';
const asciiJson = (o) => JSON.stringify(o).replace(/[^\x00-\x7F]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

export const NPC_CAP_PER_GROUP = 12, NPC_CAP_TOTAL = 30;
// H3 (Round 5): the Parent PIN is stored as PBKDF2-SHA256 (120,000 rounds, random 16-byte salt) and checked in constant
// time. 5 wrong tries in a row lock PIN checks for 60 seconds (HTTP 429), so a 4-digit PIN can't be guessed by a script.
export const PIN_ITERATIONS = 120000, PIN_MAX_TRIES = 5, PIN_LOCK_MS = 60000;
/** "pbkdf2$120000$<salt hex>$<hash hex>" for a PIN (salt = 16 random bytes unless given, for tests). */
export function hashPin(pin, salt = crypto.randomBytes(16).toString('hex')) {
  return 'pbkdf2$' + PIN_ITERATIONS + '$' + salt + '$' + crypto.pbkdf2Sync(String(pin ?? ''), salt, PIN_ITERATIONS, 32, 'sha256').toString('hex');
}
/** Does this PIN match a stored hash? Understands the new PBKDF2 format and the older v0.9.0 "salt:sha256" one. */
export function pinHashMatches(stored, pin) {
  const s = String(stored || ''), p = String(pin ?? '');
  if (s.startsWith('pbkdf2$')) {
    const [, it, salt, want] = s.split('$'); const iters = Number(it);
    if (!Number.isInteger(iters) || iters < 1000 || iters > 5000000 || !salt || !/^[0-9a-f]{64}$/.test(want || '')) return false;
    return crypto.timingSafeEqual(crypto.pbkdf2Sync(p, salt, iters, 32, 'sha256'), Buffer.from(want, 'hex'));
  }
  const [salt, want] = s.split(':'); // legacy (upgraded to PBKDF2 the first time it matches)
  if (!salt || !/^[0-9a-f]{64}$/.test(want || '')) return false;
  return crypto.timingSafeEqual(crypto.createHash('sha256').update(salt + ':' + p).digest(), Buffer.from(want, 'hex'));
}
export const NPC_TAG = 'sab_npc', CHAOS_TAG = 'sab_chaos';
export const CLEAR_ALL_CMD = 'kill @e[tag=' + NPC_TAG + ',type=!player]';
export const CLEAR_CHAOS_CMD = 'kill @e[tag=' + CHAOS_TAG + ',type=!player]';
/** Mobs that break blocks (or are bosses). Refused everywhere, PG-Safe on or off. */
export const BLOCK_DESTROYERS = new Set(['creeper', 'ghast', 'wither', 'ender_dragon', 'ravager', 'enderman', 'silverfish', 'evoker', 'vex', 'warden', 'tnt', 'tnt_minecart', 'end_crystal', 'wither_skull', 'fireball', 'small_fireball', 'blaze', 'breeze']);
export const HOSTILE_NPCS = new Set(['skeleton', 'stray', 'pillager', 'vindicator', 'witch', 'phantom', 'slime', 'zombie_villager', 'spider', 'bogged']);
export const FRIENDLY_NPCS = new Set(['villager', 'wandering_trader', 'iron_golem', 'cat', 'wolf', 'chicken', 'allay', 'parrot', 'rabbit', 'fox', 'sheep', 'pig', 'cow', 'goat', 'llama', 'snow_golem', 'frog', 'bee', 'axolotl', 'armadillo']);
export const isAllowedNpc = (e) => !BLOCK_DESTROYERS.has(e) && (FRIENDLY_NPCS.has(e) || HOSTILE_NPCS.has(e) || e === 'chicken_jockey');

const VD = (p) => 'VillagerData:{profession:"minecraft:' + p + '",level:2,type:"minecraft:plains"}';
export const TOWN_CREW = [
  { name: 'Farmer Fern', entity: 'villager', extra: VD('farmer'), line: 'The carrots are extra crunchy this week!' },
  { name: 'Blacksmith Bram', entity: 'villager', extra: VD('armorer'), line: 'Need a shiny new helmet? I am on it.' },
  { name: 'Librarian Lumi', entity: 'villager', extra: VD('librarian'), line: 'Shh... the books are napping.' },
  { name: 'Trader Wally', entity: 'wandering_trader', extra: 'DespawnDelay:2147483647', line: 'Rare goods! Strange goods! Mostly llama goods!' },
  { name: 'Gus the Golem', entity: 'iron_golem', extra: 'PlayerCreated:1b', line: '*gives you a poppy*' },
  { name: 'Whiskers', entity: 'cat', extra: '', line: 'Mrrrow.' },
  { name: 'Biscuit', entity: 'wolf', extra: '', line: 'Woof! Woof!' },
  { name: 'Nugget', entity: 'chicken', extra: '', line: 'Bawk!' },
  { name: 'Clucky', entity: 'chicken', extra: '', line: 'Bawk bawk!' },
  { name: 'Pip the Allay', entity: 'allay', extra: '', line: '*dances to the music*' },
  { name: 'Kiwi', entity: 'parrot', extra: 'Variant:2', line: 'Pretty bird! Pretty bird!' },
  { name: 'Loot Goblin', entity: 'rabbit', extra: 'RabbitType:3', goblin: true, line: 'Hehehe, treats for everyone!' },
];
/** PG-Safe OFF only. No block-destroyers, ever. */
export const CHAOS_SQUADS = {
  skeleton_archers: { name: 'Skeleton Archers', members: [['Captain Bonesy', 'skeleton'], ['Archer Rattles', 'skeleton'], ['Archer Clatter', 'skeleton']], weapon: 'bow' },
  pillager_patrol: { name: 'Pillager Patrol', members: [['Sergeant Grumble', 'pillager'], ['Pillager Pete', 'pillager'], ['Pillager Pam', 'pillager']], weapon: 'crossbow' },
  chicken_jockeys: { name: 'Chicken Jockeys', members: [['Jockey Jim', 'chicken_jockey'], ['Jockey Jen', 'chicken_jockey']] },
  witch_coven: { name: 'Witch Coven', members: [['Hazel the Witch', 'witch'], ['Bramble the Witch', 'witch']] },
  phantom_swarm: { name: 'Phantom Swarm', members: [['Swoopy', 'phantom'], ['Flappy', 'phantom'], ['Screechy', 'phantom']] },
};

const hasPeaceful = (s) => /peaceful/i.test(String(s));
const CREW_PLAYER = /^\.?[A-Za-z0-9_]{1,16}$/;
function pathLike(value) {
  const s = String(value ?? '');
  return s.includes('..') || s.includes('/') || s.includes('\\') || s.includes('\0');
}
/** Junk or path-like town crew fields are refused, the same way a junk buddy action is refused. */
export function assertTownCrewInput(a = {}) {
  if (!a || typeof a !== 'object' || Array.isArray(a)) throw new ToolError('Town crew needs a plain request.');
  for (const [key, value] of Object.entries(a)) {
    if (typeof value === 'string' && pathLike(value)) throw new ToolError('Town crew input is not allowed.');
    if (typeof value === 'number' && !Number.isFinite(value)) throw new ToolError('Town crew input is not allowed.');
  }
  if (a.near !== undefined && a.near !== null && a.near !== '') {
    if (typeof a.near !== 'string' || !CREW_PLAYER.test(a.near)) throw new ToolError('Town crew needs a real player name.');
  }
  if (a.at !== undefined && a.at !== null) {
    if (typeof a.at !== 'object' || Array.isArray(a.at)) throw new ToolError('Town crew needs real coordinates.');
    for (const k of ['x', 'y', 'z']) {
      if (a.at[k] !== undefined && !Number.isFinite(Number(a.at[k]))) throw new ToolError('Town crew needs real coordinates.');
    }
  }
}
/** v0.9.1: heights to test (relative to the planned spot), nearest first. */
export const SURFACE_TRIES = [0, 1, -1, 2, -2, 3, -3, 4, 5, 6];
/** Free space for a body: air, grass, flowers, snow layers... (vanilla #minecraft:replaceable), but never lava. */
const FREE = '#minecraft:replaceable';
/**
 * v0.9.1: the vanilla test for "safe to stand here": the block below is solid ground (not air, water or lava) and the
 * feet and head blocks are free. at = '' (absolute x y z) or 'at <player> ' (x y z are ~ offsets). Pure, for tests.
 */
export function surfaceProbeCmd(at, x, y, z) {
  return 'execute ' + at + 'positioned ' + x + ' ' + y + ' ' + z + ' if block ~ ~ ~ ' + FREE + ' if block ~ ~1 ~ ' + FREE + ' unless block ~ ~ ~ minecraft:lava unless block ~ ~1 ~ minecraft:lava unless block ~ ~-1 ~ ' + FREE;
}
/** "Test passed" = true, "Test failed" = false, anything else (old server, demo, error) = null (unknown). */
export const probeResult = (out) => (/test passed/i.test(String(out)) ? true : /test failed/i.test(String(out)) ? false : null);
const off = (i, n, r = 3) => { const a = (i / Math.max(1, n)) * Math.PI * 2; return [Math.round(Math.cos(a) * r), Math.round(Math.sin(a) * r)]; };

export class NpcDirector {
  constructor({ conn, features, settings, emit = () => {}, now = () => Date.now(), calmPin = null }) {
    this.calmPin = calmPin;
    Object.assign(this, { conn, features, settings, emit, now });
    this.count = 0; this.chaos = 0; this.pending = 0; this.pinFails = 0; this.pinLockedUntil = 0; this.living = { enabled: settings?.data?.livingWorld === true, everyMs: 180000, fired: 0, last: null };
    this.timer = null; if (this.living.enabled) this.#startLiving();
    // Flip PG-Safe back ON = every chaos mob goes straight away.
    const prev = features.onPgChange;
    features.onPgChange = async (on) => { try { await prev?.(on); } catch { /* ignore */ } if (on) await this.clear({ chaosOnly: true, reason: 'PG-Safe switched back on' }).catch(() => {}); };
  }
  /** Name in the format this server understands (1.21.5+ SNBT string, or older JSON text). */
  #name(n) { const t = clean(n, 32); return this.conn.signFormat === 'json' ? "'" + asciiJson({ text: t }).replace(/'/g, "\\'") + "'" : snbtQuoted(t); }
  #gear(weapon, red) {
    if (!weapon && !red) return '';
    if (this.conn.signFormat === 'json') return ',HandItems:[' + (weapon ? '{id:"minecraft:' + weapon + '",count:1}' : '{}') + ',{}],ArmorItems:[{},{},{},' + (red ? '{id:"minecraft:leather_helmet",count:1,components:{"minecraft:dyed_color":{rgb:16711680}}}' : '{}') + ']';
    return ',equipment:{' + [weapon ? 'mainhand:{id:"minecraft:' + weapon + '",count:1}' : '', red ? 'head:{id:"minecraft:leather_helmet",count:1,components:{"minecraft:dyed_color":16711680}}' : ''].filter(Boolean).join(',') + '}';
  }
  /** One /summon command (pure, for tests too). where = a relative position (tilde style) or absolute "x y z". */
  summonCmd({ name, entity, extra = '', tags = [], weapon = null, red = false }, where) {
    if (!isAllowedNpc(entity)) throw new ToolError('"' + clean(entity, 20) + '" is not allowed as an NPC (no block-destroying mobs, ever).');
    const t = [NPC_TAG, ...tags].map((x) => '"' + x + '"').join(',');
    const common = 'CustomName:' + this.#name(name) + ',CustomNameVisible:1b,PersistenceRequired:1b,Tags:[' + t + ']';
    if (entity === 'chicken_jockey') return 'summon minecraft:chicken ' + where + ' {' + common + ',Passengers:[{id:"minecraft:zombie",IsBaby:1b,CanBreakDoors:0b,PersistenceRequired:1b,Tags:[' + t + ']}]}';
    return 'summon minecraft:' + entity + ' ' + where + ' {' + common + (extra ? ',' + extra : '') + this.#gear(weapon, red) + '}';
  }
  async #countLive() {
    if (this.conn.isDemo) return this.count;
    try { const out = String(await this.conn.command('execute if entity @e[tag=' + NPC_TAG + ']')); const m = /count:\s*(\d+)/i.exec(out); if (m) this.count = Number(m[1]); else if (/failed/i.test(out)) this.count = 0; } catch { /* keep our own count */ }
    return this.count;
  }
  /** How many more we may add right now (per-group cap and world cap). */
  async room(want) { const live = await this.#countLive(); return Math.max(0, Math.min(want, NPC_CAP_PER_GROUP, NPC_CAP_TOTAL - live - this.pending)); }
  /**
   * M3/M4 (Round 5): reserve room for up to "want" NPCs. The reservation is taken synchronously right after the one
   * await (the live count), so parallel button presses can never all see the same free space: live + pending + new
   * always stays within NPC_CAP_TOTAL. Call used() after each NPC really spawns and release() in a finally.
   */
  async reserve(want) {
    const live = await this.#countLive();
    const n = Math.max(0, Math.min(Math.floor(Number(want) || 0), NPC_CAP_PER_GROUP, NPC_CAP_TOTAL - live - this.pending));
    this.pending += n; let left = n;
    return { n, used: () => { if (left > 0) { left--; this.pending--; this.count++; } }, release: () => { this.pending -= left; left = 0; } };
  }
  #anchor(a = {}) {
    if (a.at && Number.isFinite(a.at.x)) return { exec: '', at: '', pos: (dx, dz, dy = 0) => (a.at.x + dx) + ' ' + (a.at.y + dy) + ' ' + (a.at.z + dz) };
    const p = (a.near && /^\.?[A-Za-z0-9_]{1,16}$/.test(a.near) ? a.near : null) || this.features.lastPlayers.host || this.features.lastPlayers.real[0];
    if (!p) throw new ToolError('Nobody is online to bring NPCs to. Join the world first (or give x, y, z).');
    return { exec: 'execute at ' + p + ' run ', at: 'at ' + p + ' ', pos: (dx, dz, dy = 0) => '~' + dx + ' ~' + (dy || '') + ' ~' + dz };
  }
  /**
   * v0.9.1 Safe Ground: where to summon one NPC. Returns the /summon command (with its execute prefix). Tests a few
   * heights for solid ground + 2 free blocks; if every test fails it lands on the surface at that x/z; if the server
   * can't answer the test (demo, older versions) it keeps the planned spot.
   */
  async #safeSpot(an, dx, dz, summon) {
    if (this.conn.isDemo) return an.exec + summon(an.pos(dx, dz));
    for (const dy of SURFACE_TRIES) {
      const [x, y, z] = an.pos(dx, dz, dy).split(' ');
      let ok = null; try { ok = probeResult(await this.conn.command(surfaceProbeCmd(an.at, x, y, z))); } catch { ok = null; }
      if (ok === null) return an.exec + summon(an.pos(dx, dz)); // this server can't run the test: keep the planned spot
      if (ok) { this.surfaceSnaps = (this.surfaceSnaps || 0) + (dy ? 1 : 0); return an.exec + summon(an.pos(dx, dz, dy)); }
    }
    this.surfaceSnaps = (this.surfaceSnaps || 0) + 1;
    return 'execute ' + an.at + 'positioned ' + an.pos(dx, dz) + ' positioned over motion_blocking_no_leaves run ' + summon('~ ~ ~');
  }
  async #spawn(list, a, tags = []) {
    const res = await this.reserve(list.length), n = res.n;
    try { return await this.#spawnReserved(list, a, tags, res, n); } finally { res.release(); }
  }
  async #spawnReserved(list, a, tags, res, n) {
    if (n <= 0) return { ok: false, spawned: 0, capped: true, error: 'NPC limit reached (' + NPC_CAP_TOTAL + ' in the world). Press "Clear SAB NPCs" first so nobody lags.' };
    const an = this.#anchor(a), names = [];
    for (let i = 0; i < n; i++) {
      const m = list[i], [dx, dz] = off(i, n, a.radius || 3);
      const cmd = await this.#safeSpot(an, dx, dz, (where) => this.summonCmd({ ...m, tags: [...tags, ...(m.tags || []), ...(m.goblin ? ['sab_goblin'] : [])] }, where));
      const out = String(await this.conn.command(cmd));
      if (/Unknown|Incorrect|Invalid|Unable|Expected|Could not/i.test(out)) return { ok: false, spawned: names.length, error: 'Minecraft refused an NPC: ' + out.slice(0, 120), names };
      names.push(m.name); res.used(); if (tags.includes(CHAOS_TAG)) this.chaos++;
    }
    return { ok: true, spawned: names.length, capped: n < list.length, names, total: this.count };
  }
  async #peacefulHint(hostile) {
    if (!hostile || this.conn.isDemo) return null;
    try { const d = String(await this.conn.command('difficulty')); if (hasPeaceful(d)) return 'Heads up: your world is on Peaceful, so Minecraft hides fighting mobs. Press "Switch to Easy" to battle.'; } catch { /* ignore */ }
    return null;
  }
  /** The friendly Town Crew. a.count (default 8), a.at {x,y,z} for builds, or a.near player. */
  async townCrew(a = {}) {
    assertTownCrewInput(a);
    if (a.count !== undefined && a.count !== null && a.count !== '') {
      const n = Number(a.count);
      if (!Number.isInteger(n) || n < 1) throw new ToolError('Town crew count must be 1 or more.');
    }
    const want = Math.max(1, Math.min(NPC_CAP_PER_GROUP, Math.floor(Number(a.count) || 8)));
    const crew = TOWN_CREW.filter((m) => !m.goblin).slice(0, want - 1).concat(TOWN_CREW.filter((m) => m.goblin));
    const r = await this.#spawn(crew.slice(0, want), a, ['sab_town']);
    if (r.ok && r.spawned) { await this.conn.command('tellraw @a ' + asciiJson({ text: '🏘️ ' + r.spawned + ' friendly townsfolk moved in! (Clear SAB NPCs removes only them.)', color: 'green' })).catch(() => {}); this.emit('npc', { msg: '🏘️ Town Crew moved in: ' + r.names.join(', ') }); }
    return { ...r, message: r.ok ? r.spawned + ' townsfolk moved in' + (r.capped ? ' (capped so nothing lags)' : '') + '.' : r.error };
  }
  bringToLife(a = {}) { return this.townCrew({ count: 8, ...a }); }
  get hasPin() { return !!(this.calmPin && this.calmPin.pinSet && this.calmPin.pinSet()) || !!this.settings?.data?.parentPinHash; }
  /**
   * H3 (Round 5): the ONE Parent PIN check for every guarded action (Chaos NPCs, battle mobs, PG-Safe OFF, budget
   * reset, raising the spend cap). No PIN set = allowed. Wrong PIN = 403. 5 wrong tries = locked for 60 s (429).
   */
  verifyPin(pin, what = 'That') {
    if (this.calmPin && this.calmPin.pinSet && this.calmPin.pinSet()) {
      if (this.calmPin.tokenOk && this.calmPin.tokenOk()) return true;
      const t = this.now();
      if (t < this.pinLockedUntil) throw new ToolError('Too many wrong Parent PIN tries. Please wait ' + Math.ceil((this.pinLockedUntil - t) / 1000) + ' seconds and try again.', 429);
      if (pin !== undefined && pin !== null && pin !== '' && this.calmPin.checkPin && this.calmPin.checkPin(String(pin))) {
        this.pinFails = 0;
        return true;
      }
      if (pin === undefined || pin === null || pin === '') throw new ToolError(what + ' needs the Parent PIN.', 403);
      if (++this.pinFails >= PIN_MAX_TRIES) { this.pinFails = 0; this.pinLockedUntil = t + PIN_LOCK_MS; throw new ToolError('Too many wrong Parent PIN tries. Please wait ' + Math.ceil(PIN_LOCK_MS / 1000) + ' seconds and try again.', 429); }
      throw new ToolError('Wrong Parent PIN for ' + what.toLowerCase() + '.', 403);
    }
    if (!this.hasPin) return true;
    const t = this.now();
    if (t < this.pinLockedUntil) throw new ToolError('Too many wrong Parent PIN tries. Please wait ' + Math.ceil((this.pinLockedUntil - t) / 1000) + ' seconds and try again.', 429);
    const stored = this.settings.data.parentPinHash;
    if (pin !== undefined && pin !== null && pin !== '' && pinHashMatches(stored, pin)) {
      this.pinFails = 0;
      if (!String(stored).startsWith('pbkdf2$')) { this.settings.data.parentPinHash = hashPin(pin); this.settings.save(); } // upgrade an old hash
      return true;
    }
    if (pin === undefined || pin === null || pin === '') throw new ToolError(what + ' needs the Parent PIN.', 403); // asking is not a wrong try
    if (++this.pinFails >= PIN_MAX_TRIES) { this.pinFails = 0; this.pinLockedUntil = t + PIN_LOCK_MS; throw new ToolError('Too many wrong Parent PIN tries. Please wait ' + Math.ceil(PIN_LOCK_MS / 1000) + ' seconds and try again.', 429); }
    throw new ToolError('Wrong Parent PIN for ' + what.toLowerCase() + '.', 403);
  }
  /** true/false version of verifyPin (wrong tries still count toward the lockout). */
  checkPin(pin) { try { return this.verifyPin(pin); } catch { return false; } }
  setPin({ pin, oldPin } = {}) {
    if (this.hasPin) this.verifyPin(oldPin, 'Changing the Parent PIN');
    const p = String(pin ?? '');
    if (p === '') { delete this.settings.data.parentPinHash; this.settings.save(); if (this.calmPin && this.calmPin.clearPin) this.calmPin.clearPin(); return { ok: true, parentPin: false }; }
    if (!/^\d{4,8}$/.test(p)) throw new ToolError('A Parent PIN is 4 to 8 digits.');
    this.settings.data.parentPinHash = hashPin(p); this.settings.save();
    if (/^\d{4}$/.test(p) && this.calmPin && this.calmPin.setPin) this.calmPin.setPin(p);
    return { ok: true, parentPin: true };
  }
  /** Chaos & Rival squads: PG-Safe must be OFF, and the Parent PIN must match when one is set. */
  async chaosSquad(a = {}) {
    if (this.features.pg) throw new ToolError('Chaos & Rival NPCs only unlock with PG-Safe OFF.', 403);
    // L3 (Round 5): only real squad names (never "__proto__", "constructor" and friends) - a clean 400, not a crash.
    if (a.squad !== undefined && a.squad !== null && a.squad !== '' && !(typeof a.squad === 'string' && Object.hasOwn(CHAOS_SQUADS, a.squad))) throw new ToolError('Pick a squad: ' + Object.keys(CHAOS_SQUADS).join(', ') + '.');
    this.verifyPin(a.pin, 'Chaos NPCs');
    const sq = a.squad ? CHAOS_SQUADS[a.squad] : CHAOS_SQUADS.skeleton_archers;
    const list = sq.members.map(([name, entity]) => ({ name, entity, weapon: sq.weapon || null }));
    const r = await this.#spawn(list, { ...a, radius: 6 }, [CHAOS_TAG]);
    const hint = await this.#peacefulHint(true);
    if (r.ok) this.emit('npc', { msg: '⚔️ ' + sq.name + ' joined the fight!' });
    return { ...r, squad: sq.name, peaceful: !!hint, hint, message: r.ok ? sq.name + ' spawned (' + r.spawned + ').' + (hint ? ' ' + hint : '') : r.error };
  }
  /** Solo Fort Wars: a Red-Team Guard Squad defends the red fort. PG-Safe ON = harmless tiny slimes. */
  async redTeamGuards({ at, pin } = {}) {
    const pg = this.features.pg;
    if (!pg) this.verifyPin(pin, 'Battle mobs');
    const list = pg ? [1, 2, 3, 4].map((i) => ({ name: 'Red Guard Gloop ' + i, entity: 'slime', extra: 'Size:0' }))
      : [['Red Archer 1', 'skeleton', 'bow'], ['Red Archer 2', 'skeleton', 'bow'], ['Red Raider 1', 'pillager', 'crossbow'], ['Red Raider 2', 'pillager', 'crossbow']].map(([name, entity, weapon]) => ({ name, entity, weapon, red: true }));
    const r = await this.#spawn(list, { at, radius: 4 }, pg ? ['sab_redteam'] : ['sab_redteam', CHAOS_TAG]);
    if (r.ok) await this.conn.command('team join sab_fort_red @e[tag=sab_redteam]').catch(() => {});
    return { ...r, pg, hint: await this.#peacefulHint(true) };
  }
  async chestGuardian({ at, pin } = {}) {
    const pg = this.features.pg;
    if (!pg) this.verifyPin(pin, 'Battle mobs');
    const m = pg ? { name: 'Chest Guardian Gloop', entity: 'slime', extra: 'Size:0' } : { name: 'Chest Guardian Bonesy', entity: 'skeleton', weapon: 'bow' };
    return this.#spawn([m], { at, radius: 2 }, pg ? ['sab_guardian'] : ['sab_guardian', CHAOS_TAG]);
  }
  async clear({ chaosOnly = false, reason = '', pin } = {}) {
    if (!chaosOnly) this.verifyPin(pin, 'Clearing NPCs');
    const out = String(await this.conn.command(chaosOnly ? CLEAR_CHAOS_CMD : CLEAR_ALL_CMD));
    if (chaosOnly) { this.count = Math.max(0, this.count - this.chaos); this.chaos = 0; } else { this.count = 0; this.chaos = 0; }
    this.emit('npc', { msg: chaosOnly ? '🧹 Chaos NPCs cleared' + (reason ? ' (' + reason + ')' : '') : '🧹 All SAB NPCs cleared (your own pets and villagers are untouched)' });
    return { ok: true, cleared: chaosOnly ? 'chaos' : 'all', command: chaosOnly ? CLEAR_CHAOS_CMD : CLEAR_ALL_CMD, result: out.slice(0, 100) };
  }
  async setDifficulty(level = 'easy', pin) {
    this.verifyPin(pin, 'Changing difficulty');
    if (!['easy', 'normal', 'peaceful', 'hard'].includes(level)) throw new ToolError('Difficulty: easy, normal, hard or peaceful.');
    await this.conn.command('difficulty ' + level); return { ok: true, difficulty: level, message: 'World difficulty is now ' + level + '.' };
  }
  setLiving(on, pin) {
    this.verifyPin(pin, 'Living World');
    this.living.enabled = !!on; if (this.settings?.data) { this.settings.data.livingWorld = !!on; this.settings.save(); }
    if (on) this.#startLiving(); else { clearInterval(this.timer); this.timer = null; }
    return { ok: true, livingWorld: this.living.enabled };
  }
  #startLiving() { clearInterval(this.timer); this.timer = setInterval(() => this.ambient().catch(() => {}), this.living.everyMs); this.timer.unref?.(); }
  /** One gentle "Living World" moment (only if some SAB NPCs are around). */
  async ambient() {
    if (!this.count && this.conn.isDemo) return { ok: true, fired: false };
    const k = this.living.fired++ % 4, crew = TOWN_CREW[(this.living.fired * 5) % TOWN_CREW.length];
    const cmds = [
      ['tellraw @a ' + asciiJson({ text: '<' + crew.name + '> ' + crew.line, color: 'yellow' })],
      ['execute at @e[tag=sab_town,limit=1,sort=random] run playsound minecraft:block.bell.use master @a ~ ~ ~ 1 1'],
      ['execute at @e[tag=sab_goblin,limit=1] run summon minecraft:item ~ ~1 ~ {Item:{id:"minecraft:cookie",count:1}}', 'tellraw @a ' + asciiJson({ text: '<Loot Goblin> Hehehe, a cookie for you!', color: 'gold' })],
      ['execute at @e[tag=sab_town,limit=1,sort=random] run summon minecraft:firework_rocket ~ ~3 ~ {LifeTime:20}'],
    ][k];
    for (const c of cmds) await this.conn.command(c).catch(() => {});
    this.living.last = this.now();
    return { ok: true, fired: true, moment: ['chat', 'bell', 'loot_goblin', 'firework'][k] };
  }
  view() { return { count: this.count, chaos: this.chaos, capPerGroup: NPC_CAP_PER_GROUP, capTotal: NPC_CAP_TOTAL, livingWorld: this.living.enabled, parentPin: this.hasPin }; }
  stop() { clearInterval(this.timer); this.timer = null; }
}
