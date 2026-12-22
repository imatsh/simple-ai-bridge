// Free Add-On Packs: co-op mini-games and AI buddy personalities, shared as plain .json files.
// What this file does: loads the 12 built-in packs from the packs/ folder plus any .json pack you drop in there or
// import from the dashboard, checks every pack against a strict schema, and runs it. Mini-games auto-sort the real
// players on your home / LAN server into teams, announce timers and fun events, and tidy up afterwards (teams
// removed, effects cleared, summoned mobs removed, builds undoable). Personality packs give the AI buddy a new voice
// that works in Safe $0 Mode (canned lines), with a free local Ollama, or with any AI key.
// Why it is safe: a pack is DATA, never code. It is read with JSON.parse only: no eval, no import(), no Function(),
// nothing runnable. Only known fields are kept. Every command a pack can cause is built by this file from an
// allowlist of effects, items, mobs, blocks, sounds and team colours; raw commands are limited to say, effect,
// time, weather and playsound, and server-admin commands (op, deop, stop, ban, kick, whitelist, execute...) are
// always refused. The creator credit (a name and an optional https link) is kept when you export a pack.
// Imported packs are saved in your data folder (data/packs/), which is git-ignored. Built-in packs can't be deleted.
// v0.9.1: AI buddy avatars (names like "HelperBot") count as players, so 1 person + an AI buddy can start a 2-player
// game such as Capture the Wool (people are listed first). Every stop, finish or replace also tidies the mini-game
// scoreboards (sab_ctw, sab_lava, sab_parkour, and a leftover sab_fortwars when no Fort Battle pack is live), hides
// the sidebar and clears any title still on screen. Games with an arena get a short "get ready" title on start.
// v0.9.2: summonSpot (optional) lets a game choose where its mobs appear, e.g. Zombie Wave Defense spawns its waves
// just outside the starter fort instead of next to the player. onStop now also gets the stop reason, so a game's
// backend referee can tell a full-time finish (victory, vote count) from an early Stop.
// What it never does: no network calls, no telemetry, no npm packages.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { clean, ToolError } from './config.mjs';
import { TRIGGERS } from './triggers.mjs';

export const PACK_FORMAT = 'simple-ai-bridge-addon-pack';
export const MAX_PACK_BYTES = 32 * 1024;
export const BUILTIN_PACK_IDS = [
  'coop-team-build-off', 'coop-floor-is-lava', 'coop-capture-the-wool', 'coop-treasure-hunt', 'coop-zombie-wave-defense', 'coop-parkour-sprint', 'coop-lucky-drop-chaos',
  'persona-tactical-commander', 'persona-grumpy-dwarf', 'persona-game-show-host', 'persona-dramatic-narrator', 'persona-friendly-kids-builder',
];
export const TEAM_COLOURS = ['red', 'blue', 'green', 'yellow'];
export const SAFE_EFFECTS = ['speed', 'jump_boost', 'regeneration', 'glowing', 'slow_falling', 'night_vision', 'saturation', 'haste', 'water_breathing', 'fire_resistance', 'resistance', 'levitation', 'instant_health', 'absorption'];
export const SAFE_ITEMS = ['cooked_beef', 'bread', 'apple', 'golden_apple', 'golden_carrot', 'cookie', 'cake', 'pumpkin_pie', 'torch', 'oak_planks', 'cobblestone', 'stone', 'glass', 'sand', 'oak_log', 'ladder', 'scaffolding',
  'white_wool', 'red_wool', 'blue_wool', 'green_wool', 'yellow_wool', 'orange_wool', 'wooden_sword', 'stone_sword', 'iron_sword', 'wooden_pickaxe', 'stone_pickaxe', 'iron_pickaxe', 'wooden_axe', 'stone_shovel', 'shears', 'bow', 'arrow', 'crossbow', 'shield',
  'leather_helmet', 'leather_chestplate', 'leather_leggings', 'leather_boots', 'iron_helmet', 'iron_chestplate', 'snowball', 'egg', 'firework_rocket', 'emerald', 'diamond', 'gold_ingot', 'iron_ingot', 'compass', 'map', 'name_tag', 'lead', 'carrot_on_a_stick', 'elytra'];
export const SAFE_ENTITIES = ['zombie', 'husk', 'skeleton', 'spider', 'slime', 'chicken', 'pig', 'cow', 'sheep', 'rabbit', 'firework_rocket', 'parrot', 'cat', 'wolf', 'fox', 'bee', 'axolotl'];
export const HOSTILE = new Set(['zombie', 'husk', 'skeleton', 'spider', 'slime']);
export const SAFE_BLOCKS = ['oak_planks', 'spruce_planks', 'birch_planks', 'cobblestone', 'stone', 'stone_bricks', 'glass', 'white_stained_glass', 'sandstone', 'quartz_block', 'glowstone', 'sea_lantern', 'hay_block', 'oak_log', 'bricks',
  'white_wool', 'red_wool', 'blue_wool', 'green_wool', 'yellow_wool', 'orange_wool', 'lime_wool', 'purple_wool', 'white_concrete', 'red_concrete', 'blue_concrete', 'green_concrete', 'yellow_concrete', 'orange_concrete', 'snow_block', 'slime_block', 'gold_block'];
export const SAFE_SOUNDS = ['entity.experience_orb.pickup', 'entity.player.levelup', 'ui.toast.challenge_complete', 'block.note_block.bell', 'block.note_block.pling', 'entity.firework_rocket.launch', 'entity.firework_rocket.twinkle', 'block.bell.use', 'entity.villager.celebrate', 'item.goat_horn.sound.0'];
/** Server-admin commands: refused in every pack, every time (the allowlist below refuses everything else too). */
export const ADMIN_COMMANDS = ['op', 'deop', 'stop', 'ban', 'ban-ip', 'banlist', 'pardon', 'pardon-ip', 'kick', 'whitelist', 'execute', 'function', 'reload', 'datapack', 'save-off', 'save-on', 'save-all', 'setidletimeout',
  'publish', 'debug', 'perf', 'jfr', 'forceload', 'transfer', 'gamerule', 'difficulty', 'defaultgamemode', 'gamemode', 'setworldspawn', 'worldborder', 'tick', 'data', 'attribute', 'item', 'loot', 'place', 'clone', 'fill', 'setblock',
  'kill', 'clear', 'tp', 'teleport', 'summon', 'give', 'scoreboard', 'team', 'tellraw', 'msg', 'tell', 'w', 'trigger', 'advancement', 'recipe', 'experience', 'xp', 'enchant', 'spectate', 'schedule', 'return', 'ride', 'damage', 'fwhitelist', 'lp', 'luckperms', 'plugins', 'pl', 'sudo', 'rcon'];
export const RAW_ALLOWED = ['say', 'effect', 'time', 'weather', 'playsound'];
const SEL = '@a|@p|@r|@a\\[team=sab_(?:' + TEAM_COLOURS.join('|') + ')\\]';
const RAW_RULES = {
  say: new RegExp('^say [^\\u0000-\\u001f{}\\[\\]\\\\]{1,150}$'),
  effect: new RegExp('^effect (?:give (?:' + SEL + ') (?:minecraft:)?(?:' + SAFE_EFFECTS.join('|') + ') (?:[1-9]|[1-9]\\d|1[01]\\d|120)(?: [0-3](?: (?:true|false))?)?|clear (?:' + SEL + '))$'),
  time: /^time set (?:day|noon|night|midnight)$/,
  weather: /^weather (?:clear|rain)(?: (?:[1-9]\d{0,3}))?$/,
  playsound: new RegExp('^playsound (?:minecraft:)?(?:' + SAFE_SOUNDS.map((s) => s.replace(/\./g, '\\.')).join('|') + ') master (?:' + SEL + ')$'),
};
/** Checks one raw command from a pack. Returns the command or throws a plain-English error. */
export function checkRawCommand(cmd) {
  const c = String(cmd ?? '').trim().replace(/^\//, '');
  const word = (c.split(/\s+/)[0] || '').toLowerCase().replace(/^minecraft:/, '');
  if (ADMIN_COMMANDS.includes(word)) throw new ToolError('"' + clean(word, 20) + '" is a server-admin command and is never allowed in Add-On Packs.');
  if (!RAW_ALLOWED.includes(word)) throw new ToolError('"' + clean(word, 20) + '" isn\'t allowed in Add-On Packs (only ' + RAW_ALLOWED.join(', ') + ').');
  if (/[\r\n\u0000]/.test(c) || !RAW_RULES[word].test(c)) throw new ToolError('That "' + word + '" command has options Add-On Packs don\'t allow. Keep it simple, like "effect give @a speed 10 1".');
  return c;
}

const ID_RE = /^[a-z0-9][a-z0-9-]{2,47}$/;
const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const TOP_KEYS = new Set(['format', 'id', 'name', 'kind', 'version', 'description', 'creator', 'lane', 'tags', 'game', 'persona', 'howToPlay']);
const STEP_ACTIONS = ['say', 'title', 'actionbar', 'effect', 'give', 'summon', 'time', 'weather', 'sound', 'trigger', 'build', 'cmd'];
const fail = (m) => { throw new ToolError('Pack problem: ' + m); };
function keysOnly(o, allowed, where) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) fail(where + ' must be an object.');
  for (const k of Object.keys(o)) { if (BAD_KEYS.has(k)) fail('"' + k + '" is not allowed as a name.'); if (!allowed.has(k)) fail('unknown field "' + clean(k, 30) + '" in ' + where + '.'); }
  return o;
}
function text(v, max, where, { optional = false } = {}) {
  if (v === undefined && optional) return '';
  if (typeof v !== 'string') fail(where + ' must be text.');
  const t = v.replace(/\s+/g, ' ').trim();
  if (!t && !optional) fail(where + ' is empty.');
  if (t.length > max) fail(where + ' is longer than ' + max + ' characters.');
  if (/[\u0000-\u001f\u007f]/.test(v.replace(/[\n\t]/g, ' ')) || /<\s*\/?\s*script|javascript:|data:text\/html|\$\{/i.test(t)) fail(where + ' contains characters or code that packs can\'t use.');
  return t;
}
function int(v, min, max, where, def) {
  if (v === undefined && def !== undefined) return def;
  if (!Number.isInteger(v) || v < min || v > max) fail(where + ' must be a whole number from ' + min + ' to ' + max + '.');
  return v;
}
const pick = (v, list, where) => { if (typeof v !== 'string' || !list.includes(v.replace(/^minecraft:/, ''))) fail(where + ' "' + clean(String(v), 30) + '" isn\'t on the safe list.'); return v.replace(/^minecraft:/, ''); };
const team = (v, where) => (v === undefined || v === 'all' ? 'all' : pick(v, TEAM_COLOURS, where + '.team'));
function creditOf(c) {
  if (c === undefined) return { name: 'Unknown creator' };
  keysOnly(c, new Set(['name', 'url']), 'creator');
  const out = { name: text(c.name, 40, 'creator.name') };
  if (c.url !== undefined && c.url !== '') {
    const u = text(c.url, 200, 'creator.url'); let p; try { p = new URL(u); } catch { fail('creator.url is not a web address.'); }
    if (p.protocol !== 'https:' || p.username || p.password) fail('creator.url must be a plain https:// link.');
    out.url = p.href;
  }
  return out;
}
function step(s, i, where) {
  keysOnly(s, new Set(['at', ...STEP_ACTIONS, 'subtitle', 'note']), where);
  const acts = STEP_ACTIONS.filter((k) => s[k] !== undefined);
  if (acts.length !== 1) fail(where + ' needs exactly one action (' + STEP_ACTIONS.join(', ') + ').');
  const a = acts[0], v = s[a], out = { at: int(s.at, 0, 3600, where + '.at', 0) };
  if (s.note !== undefined) text(s.note, 120, where + '.note');
  switch (a) {
    case 'say': case 'actionbar': out[a] = text(v, 150, where + '.' + a); break;
    case 'title': out.title = text(v, 60, where + '.title'); if (s.subtitle !== undefined) out.subtitle = text(s.subtitle, 80, where + '.subtitle'); break;
    case 'effect': keysOnly(v, new Set(['name', 'seconds', 'level', 'team']), where + '.effect'); out.effect = { name: pick(v.name, SAFE_EFFECTS, where + '.effect.name'), seconds: int(v.seconds, 1, 120, where + '.effect.seconds', 10), level: int(v.level, 0, 3, where + '.effect.level', 0), team: team(v.team, where + '.effect') }; break;
    case 'give': keysOnly(v, new Set(['item', 'count', 'team']), where + '.give'); out.give = { item: pick(v.item, SAFE_ITEMS, where + '.give.item'), count: int(v.count, 1, 16, where + '.give.count', 1), team: team(v.team, where + '.give') }; break;
    case 'summon': keysOnly(v, new Set(['entity', 'count']), where + '.summon'); out.summon = { entity: pick(v.entity, SAFE_ENTITIES, where + '.summon.entity'), count: int(v.count, 1, 8, where + '.summon.count', 1) }; break;
    case 'time': out.time = pick(v, ['day', 'noon', 'night', 'midnight'], where + '.time'); break;
    case 'weather': out.weather = pick(v, ['clear', 'rain'], where + '.weather'); break;
    case 'sound': out.sound = pick(v, SAFE_SOUNDS, where + '.sound'); break;
    case 'trigger': if (typeof v !== 'string' || !Object.hasOwn(TRIGGERS, v)) fail(where + '.trigger "' + clean(String(v), 30) + '" is not a Zero-Credit trigger.'); out.trigger = v; break;
    case 'build': keysOnly(v, new Set(['width', 'height', 'depth', 'block', 'shape', 'label']), where + '.build');
      out.build = { width: int(v.width, 1, 15, where + '.build.width', 5), height: int(v.height, 1, 10, where + '.build.height', 1), depth: int(v.depth, 1, 15, where + '.build.depth', 5), block: pick(v.block ?? 'oak_planks', SAFE_BLOCKS, where + '.build.block'), shape: pick(v.shape ?? 'floor', ['floor', 'hollow', 'box'], where + '.build.shape'), label: text(v.label ?? 'a pack build', 40, where + '.build.label') }; break;
    case 'cmd': out.cmd = checkRawCommand(text(v, 200, where + '.cmd')); break;
  }
  return out;
}
function lineList(v, where, max = 8) {
  if (!Array.isArray(v) || !v.length || v.length > max) fail(where + ' must be a list of 1 to ' + max + ' lines.');
  return v.map((x, i) => text(x, 160, where + '[' + i + ']'));
}

/** Strictly validates a pack (object or JSON text) and returns a fresh, clean copy with only known fields. */
export function validateAddonPack(input) {
  let p = input;
  if (typeof input === 'string') {
    if (Buffer.byteLength(input) > MAX_PACK_BYTES) fail('the file is bigger than 32 KB.');
    try { p = JSON.parse(input); } catch { fail('that is not valid JSON. Packs are plain .json files.'); }
  } else if (Buffer.byteLength(JSON.stringify(input ?? null)) > MAX_PACK_BYTES) fail('the pack is bigger than 32 KB.');
  keysOnly(p, TOP_KEYS, 'the pack');
  if (p.format !== PACK_FORMAT) fail('"format" must be "' + PACK_FORMAT + '".');
  if (typeof p.id !== 'string' || !ID_RE.test(p.id)) fail('"id" must be 3-48 lowercase letters, numbers or dashes.');
  const kind = pick(p.kind, ['minigame', 'persona'], '"kind"');
  const out = {
    format: PACK_FORMAT, id: p.id, name: text(p.name, 50, 'name'), kind, version: text(p.version ?? '1.0.0', 20, 'version'),
    description: text(p.description, 300, 'description'), creator: creditOf(p.creator), lane: pick(p.lane ?? 'both', ['home', 'both'], '"lane"'),
    tags: p.tags === undefined ? [] : (Array.isArray(p.tags) && p.tags.length <= 8 ? p.tags.map((t, i) => text(t, 24, 'tags[' + i + ']')) : fail('tags must be a short list.')),
  };
  if (p.howToPlay !== undefined) out.howToPlay = lineList(p.howToPlay, 'howToPlay', 6);
  if (kind === 'minigame') {
    if (p.persona !== undefined) fail('a mini-game pack can\'t also have a "persona".');
    const g = keysOnly(p.game, new Set(['teams', 'minPlayers', 'durationSec', 'steps', 'winLine']), 'game');
    out.game = { teams: g.teams === undefined ? 0 : (g.teams === 0 ? 0 : int(g.teams, 2, 4, 'game.teams')), minPlayers: int(g.minPlayers, 1, 40, 'game.minPlayers', 1), durationSec: int(g.durationSec, 30, 1800, 'game.durationSec') };
    if (!Array.isArray(g.steps) || !g.steps.length || g.steps.length > 60) fail('game.steps must be a list of 1 to 60 steps.');
    out.game.steps = g.steps.map((s, i) => step(s, i, 'game.steps[' + i + ']')).sort((a, b) => a.at - b.at);
    if (out.game.steps.some((s) => s.at > out.game.durationSec)) fail('a step happens after the game ends (durationSec).');
    if (out.game.steps.filter((s) => s.summon).reduce((n, s) => n + s.summon.count, 0) > 40) fail('too many mobs in one game (40 max).');
    out.game.winLine = g.winLine === undefined ? 'Time\'s up! Great game, everyone!' : text(g.winLine, 150, 'game.winLine');
  } else {
    if (p.game !== undefined) fail('a personality pack can\'t also have a "game".');
    const q = keysOnly(p.persona, new Set(['style', 'voice', 'lines', 'banter']), 'persona');
    const v = q.voice === undefined ? { rate: 1, pitch: 1 } : keysOnly(q.voice, new Set(['rate', 'pitch']), 'persona.voice');
    const num = (x, where) => { if (typeof x !== 'number' || !Number.isFinite(x) || x < 0.5 || x > 2) fail(where + ' must be a number from 0.5 to 2.'); return Math.round(x * 100) / 100; };
    const L = keysOnly(q.lines, new Set(['greet', 'trigger', 'tip', 'idle', 'win']), 'persona.lines');
    out.persona = {
      style: text(q.style, 400, 'persona.style'), voice: { rate: num(v.rate ?? 1, 'persona.voice.rate'), pitch: num(v.pitch ?? 1, 'persona.voice.pitch') },
      lines: Object.fromEntries(['greet', 'trigger', 'tip', 'idle', 'win'].map((k) => [k, lineList(L[k], 'persona.lines.' + k)])),
      banter: lineList(q.banter, 'persona.banter', 20),
    };
  }
  return out;
}

const NAME_RE = /^[.A-Za-z0-9_]{1,16}$/;
/** v0.9.1: scoreboards mini-games may leave behind. Removed on every stop / finish / replace (best effort). */
export const MINIGAME_OBJECTIVES = ['sab_ctw', 'sab_lava', 'sab_parkour'];
/** The Fort Battle world pack's sidebar: removed too, but only when no Fort Battle pack is live. */
export const FORT_OBJECTIVE = 'sab_fortwars';
const say = (t) => 'say ' + clean(t, 150).replace(/[{}]/g, '');
const titleJson = (t) => JSON.stringify({ text: clean(t, 80) });

export class AddonPacks {
  constructor({ conn, features, triggers, personas = null, emit = () => {}, now = () => Date.now(), packsDir, userDir = null, build = null, isSafeZero = () => true, aiBuddiesPlay = true, isFortLive = () => false, liveCommand = null, livePlayers = null }) {
    Object.assign(this, { conn, features, triggers, personas, emit, now, packsDir, userDir, build, isSafeZero, aiBuddiesPlay, isFortLive, liveCommand, livePlayers });
    this.onStop = null; // v0.9.1: (packId, reason) => cleanup result, e.g. the Capture the Wool loop
    this.summonSpot = null; // v0.9.2: (i) => { x, y, z } or null: where mob number i appears
    this.packs = new Map(); this.problems = []; this.active = null; this.activePersona = null; this.runs = 0; this.commandsSent = 0;
    this.load();
  }
  /** (Re)reads packs/ and data/packs/. Bad files are skipped and listed in "problems", never run. */
  load() {
    this.packs.clear(); this.problems = [];
    const dirs = [[this.packsDir, 'packs'], [this.userDir, 'imported']];
    for (const [dir, where] of dirs) {
      if (!dir || !fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
        const file = path.join(dir, f);
        try {
          if (!fs.statSync(file).isFile()) continue;
          const p = validateAddonPack(fs.readFileSync(file, 'utf8'));
          const builtin = where === 'packs' && BUILTIN_PACK_IDS.includes(p.id);
          if (!builtin && BUILTIN_PACK_IDS.includes(p.id)) { this.problems.push({ file: where + '/' + f, error: 'uses the id of a built-in pack' }); continue; }
          if (this.packs.has(p.id)) { this.problems.push({ file: where + '/' + f, error: 'duplicate id ' + p.id }); continue; }
          this.packs.set(p.id, { ...p, builtin, source: where, file });
        } catch (e) { this.problems.push({ file: where + '/' + f, error: e.message }); }
      }
    }
    return this.list();
  }
  summary(p) {
    return { id: p.id, name: p.name, kind: p.kind, description: p.description, creator: p.creator, builtin: p.builtin, source: p.source, lane: p.lane, tags: p.tags, howToPlay: p.howToPlay || [],
      ...(p.game ? { teams: p.game.teams, minPlayers: p.game.minPlayers, durationSec: p.game.durationSec, steps: p.game.steps.length } : {}) };
  }
  list() { return [...this.packs.values()].map((p) => this.summary(p)); }
  get(id) { const p = typeof id === 'string' ? this.packs.get(id) : null; if (!p) throw new ToolError('No Add-On Pack called "' + clean(String(id), 40) + '".', 404); return p; }
  view() {
    return { packs: this.list(), problems: this.problems, builtinCount: this.list().filter((p) => p.builtin).length,
      active: this.active ? { id: this.active.pack.id, name: this.active.pack.name, teams: this.active.teams, startedAt: this.active.startedAt, endsAt: this.active.startedAt + this.active.pack.game.durationSec * 1000, pending: this.active.pending.length } : null,
      activePersona: this.activePersona };
  }
  async cmd(c) {
    this.commandsSent++;
    if (typeof this.liveCommand === 'function') {
      try {
        const live = await this.liveCommand(c);
        if (live !== undefined && live !== null) return live;
      } catch { /* fall through to the dashboard connection */ }
    }
    return this.conn.command(c);
  }
  /**
   * v0.9.1: everyone who can play: people first, then AI buddy avatars (names ending in "Bot" and friends), so
   * 1 person + 1 AI buddy is enough for a 2-player game. Set aiBuddiesPlay: false to count people only.
   */
  realPlayers() {
    if (typeof this.livePlayers === 'function') {
      const live = this.livePlayers();
      if (Array.isArray(live)) return live.filter((n) => NAME_RE.test(n));
    }
    const lp = this.features.lastPlayers || {};
    const people = (lp.real || []).filter((n) => NAME_RE.test(n));
    const buddies = this.aiBuddiesPlay ? (lp.bots || []).filter((n) => NAME_RE.test(n) && !people.includes(n)) : [];
    return [...people, ...buddies];
  }
  /** v0.9.1: how many of the players are people and how many are AI buddies. */
  playerMix() { const lp = this.features.lastPlayers || {}; const all = this.realPlayers(), people = all.filter((n) => (lp.real || []).includes(n)); return { people: people.length, aiBuddies: all.length - people.length }; }
  /** v0.9.1: removes leftover mini-game scoreboards, hides the sidebar and clears titles. Returns what it removed. */
  async cleanupScoreboards() {
    const removed = [];
    const list = [...MINIGAME_OBJECTIVES, ...(this.isFortLive() ? [] : [FORT_OBJECTIVE])];
    for (const o of list) { let out = ''; try { out = String(await this.cmd('scoreboard objectives remove ' + o)); } catch { continue; } if (!/Unknown|does not exist|doesn't exist|No objective|Incorrect/i.test(out)) removed.push(o); }
    if (!this.isFortLive()) { try { await this.cmd('scoreboard objectives setdisplay sidebar'); } catch { /* best effort */ } }
    try { await this.cmd('title @a clear'); } catch { /* best effort */ }
    return removed;
  }
  sel(teamName) { return teamName === 'all' ? '@a' : '@a[team=sab_' + teamName + ']'; }

  async run(id, { action = 'start' } = {}) {
    const p = this.get(id);
    if (p.kind === 'persona') {
      if (action === 'banter') return this.banter(p);
      if (action === 'stop') { this.activePersona = null; if (this.personas) this.personas.set('builder_buddy'); this.emit('addon', { msg: '🎭 Buddy personality back to normal' }); return { ok: true, stopped: p.id }; }
      return this.activate(p);
    }
    if (action === 'stop') return this.stop('stopped');
    if (action !== 'start') throw new ToolError('Mini-game actions: start, stop.');
    return this.start(p);
  }

  async activate(p) {
    if (this.personas) { this.personas.register(p.id, { name: p.name, style: p.persona.style, voice: p.persona.voice, lines: p.persona.lines }); this.personas.set(p.id); }
    this.activePersona = p.id; this.runs++;
    const greet = p.persona.lines.greet[crypto.randomInt(p.persona.lines.greet.length)];
    const spoken = this.personas ? this.personas.speak(greet, { persona: p.id }) : { text: greet };
    this.emit('addon', { msg: '🎭 ' + p.name + ' is your AI buddy now' + (this.isSafeZero() ? ' (Safe $0: canned lines, costs nothing)' : '') });
    return { ok: true, persona: p.id, name: p.name, line: spoken.text, safeZero: this.isSafeZero(), how: this.isSafeZero() ? 'Safe $0 Mode: ready-made lines, no AI calls.' : 'Uses this personality\'s style with your local Ollama or AI key, within your spend cap.' };
  }
  banter(p) {
    const line = p.persona.banter[crypto.randomInt(p.persona.banter.length)];
    const r = this.personas ? this.personas.speak(line, { persona: this.personas.has?.(p.id) ? p.id : undefined }) : { text: line };
    return { ok: true, persona: p.id, line: r.text, aiCalls: 0 };
  }

  async start(p) {
    if (this.active) await this.stop('replaced');
    const players = this.realPlayers(), mix = this.playerMix();
    if (players.length < p.game.minPlayers) throw new ToolError(p.name + ' needs at least ' + p.game.minPlayers + ' player' + (p.game.minPlayers === 1 ? '' : 's') + ' online (found ' + players.length + '). AI buddy avatars count too.');
    if (players.length && !mix.people) throw new ToolError(p.name + ' needs at least one person playing (only AI buddies are online).');
    const leftovers = await this.cleanupScoreboards(); // v0.9.1: a fresh sidebar, no leftover game boards
    const teams = {};
    const colours = p.game.teams ? TEAM_COLOURS.slice(0, p.game.teams) : [];
    if (colours.length) {
      const shuffled = players.slice(); for (let i = shuffled.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]; }
      for (const c of colours) teams[c] = [];
      shuffled.forEach((n, i) => teams[colours[i % colours.length]].push(n));
      for (const c of colours) {
        await this.cmd('team add sab_' + c); await this.cmd('team modify sab_' + c + ' color ' + c);
        for (const n of teams[c]) await this.cmd('team join sab_' + c + ' ' + n);
      }
    }
    this.active = { pack: p, teams, startedAt: this.now(), timers: new Set(), pending: [], summoned: 0 };
    this.runs++;
    await this.cmd(say('🎮 ' + p.name + ' starts now! ' + (colours.length ? colours.map((c) => c[0].toUpperCase() + c.slice(1) + ': ' + teams[c].join(', ')).join(' | ') : 'Everyone plays together.')));
    this.emit('addon', { msg: '🎮 ' + p.name + ' started' + (colours.length ? ' with ' + colours.length + ' teams' : '') });
    const run = this.active;
    for (const s of p.game.steps) {
      if (s.at === 0) { await this.doStep(s); continue; }
      run.pending.push(s);
      const t = setTimeout(() => { run.timers.delete(t); const i = run.pending.indexOf(s); if (i < 0 || this.active !== run) return; run.pending.splice(i, 1); this.doStep(s).catch((e) => this.emit('addon', { msg: '⚠️ ' + p.name + ': ' + e.message })); }, s.at * 1000);
      t.unref?.(); run.timers.add(t);
    }
    const end = setTimeout(() => { run.timers.delete(end); if (this.active === run) this.stop('finished').catch(() => {}); }, p.game.durationSec * 1000);
    end.unref?.(); run.timers.add(end);
    // v0.9.0: mini-games with a play area build it for real (Parkour course, pretend-lava arena, chicken party, treasure chest).
    let arena = null;
    if (this.arena) { try { arena = await this.arena(p.id, { teams, players }); } catch (e) { arena = { ok: false, error: e.message }; this.emit('addon', { msg: '⚠️ ' + p.name + ' arena: ' + e.message }); } }
    if (arena && arena.ok !== false) { try { await this.cmd('title @a actionbar ' + titleJson('Get ready: ' + p.name + ' is set up next to you!')); } catch { /* best effort */ } }
    return { ok: true, started: p.id, name: p.name, teams, players: players.length, people: mix.people, aiBuddies: mix.aiBuddies, durationSec: p.game.durationSec, steps: p.game.steps.length, ...(leftovers.length ? { cleanedLeftovers: leftovers } : {}), ...(arena ? { arena } : {}) };
  }
  /** Runs every waiting step right now, then ends the game (used by tests and the "skip to the end" button). */
  async finishNow() {
    const run = this.active; if (!run) return { ok: true, finished: null };
    for (const t of run.timers) clearTimeout(t); run.timers.clear();
    while (run.pending.length && this.active === run) await this.doStep(run.pending.shift());
    return this.stop('finished');
  }
  async doStep(s) {
    if (s.say) return this.cmd(say(s.say));
    if (s.actionbar) return this.cmd('title @a actionbar ' + titleJson(s.actionbar));
    if (s.title) { if (s.subtitle) await this.cmd('title @a subtitle ' + titleJson(s.subtitle)); return this.cmd('title @a title ' + titleJson(s.title)); }
    if (s.effect) {
      if (this.active) (this.active.effects ||= new Set()).add(s.effect.name);
      // Levitation always comes with Slow Falling that lasts longer, so nobody takes fall damage when it ends.
      if (s.effect.name === 'levitation') { if (this.active) this.active.effects.add('slow_falling'); await this.cmd('effect give ' + this.sel(s.effect.team) + ' minecraft:slow_falling ' + (s.effect.seconds + 10) + ' 0 true'); }
      return this.cmd('effect give ' + this.sel(s.effect.team) + ' minecraft:' + s.effect.name + ' ' + s.effect.seconds + ' ' + s.effect.level + ' true');
    }
    if (s.give) return this.cmd('give ' + this.sel(s.give.team) + ' minecraft:' + s.give.item + ' ' + s.give.count);
    if (s.time) return this.cmd('time set ' + s.time);
    if (s.weather) return this.cmd('weather ' + s.weather + ' 600');
    if (s.sound) return this.cmd('playsound minecraft:' + s.sound + ' master @a');
    if (s.cmd) return this.cmd(checkRawCommand(s.cmd));
    if (s.trigger) return this.triggers.run(s.trigger, { by: this.active ? this.active.pack.name : 'Add-On Pack' });
    if (s.build) return this.build ? this.build({ ...s.build }) : null;
    if (s.summon) {
      const swap = this.features.pg && HOSTILE.has(s.summon.entity);
      if (swap && this.active) this.active.pgSwapped = true;
      // PG-Safe: hostile mobs become tiny slimes (Size:0 slimes do no damage).
      const entity = swap ? 'slime' : s.summon.entity, nbt = swap ? '{Size:0,Tags:["sab_addon"]}' : '{Tags:["sab_addon"]}';
      const players = this.realPlayers(); const at = players[0];
      for (let i = 0; i < s.summon.count; i++) {
        const off = (n) => '~' + (3 + ((i * 2 + n) % 5));
        const spot = this.summonSpot ? this.summonSpot(i) : null;
        if (spot && [spot.x, spot.y, spot.z].every(Number.isFinite)) await this.cmd('summon minecraft:' + entity + ' ' + Math.floor(spot.x) + ' ' + Math.floor(spot.y) + ' ' + Math.floor(spot.z) + ' ' + nbt);
        else await this.cmd((at ? 'execute at ' + at + ' run ' : '') + 'summon minecraft:' + entity + ' ' + off(0) + ' ~ ' + off(1) + ' ' + nbt);
        if (this.active) this.active.summoned++;
      }
    }
    return null;
  }
  async stop(reason = 'stopped') {
    const run = this.active; if (!run) return { ok: true, stopped: null };
    for (const t of run.timers) clearTimeout(t); run.timers.clear(); this.active = null;
    const p = run.pack;
    let game = null;
    if (this.onStop) { try { game = await this.onStop(p.id, reason); } catch (e) { game = { ok: false, error: e.message }; } }
    if (reason === 'finished') await this.cmd(say('🏁 ' + p.game.winLine));
    if (run.summoned) await this.cmd('kill @e[tag=sab_addon,type=!player]'); // L9 (Round 5): never a player
    for (const c of Object.keys(run.teams)) await this.cmd('team remove sab_' + c);
    // Only clear the effects this mini-game handed out, so players keep their own potions.
    for (const e of run.effects || []) await this.cmd('effect clear @a minecraft:' + e);
    const scoreboards = await this.cleanupScoreboards();
    await this.cmd(say('🧹 ' + p.name + ' is all tidied up.'));
    this.emit('addon', { msg: '🏁 ' + p.name + ' ' + (reason === 'finished' ? 'finished' : 'stopped') + ' and tidied up' });
    return { ok: true, stopped: p.id, name: p.name, reason, pgSwapped: !!run.pgSwapped, ...(game && game.stopped ? { result: game } : {}), cleaned: { teams: Object.keys(run.teams).length, mobs: run.summoned, effects: [...(run.effects || [])], scoreboards } };
  }

  preview(input) {
    const p = validateAddonPack(typeof input === 'string' ? input : input);
    const steps = (p.game && Array.isArray(p.game.steps) ? p.game.steps : []).slice(0, 12).map((s) => s.say || s.title || s.actionbar || s.cmd || Object.keys(s).filter((k) => k !== 'at').join(', '));
    return { ok: true, preview: true, id: p.id, title: p.name, name: p.name, description: p.description, target: p.kind === 'persona' ? 'AI buddy' : 'Minecraft', game: p.kind, actions: steps, blocks: steps };
  }
  import(input) {
    const p = validateAddonPack(typeof input === 'string' ? input : input);
    if (BUILTIN_PACK_IDS.includes(p.id)) throw new ToolError('"' + p.id + '" is a built-in pack name. Give your pack a different id.', 409);
    const existing = this.packs.get(p.id);
    if (existing && existing.builtin) throw new ToolError('"' + p.id + '" is a built-in pack name.', 409);
    if (!this.userDir) throw new ToolError('Importing needs a data folder.', 500);
    fs.mkdirSync(this.userDir, { recursive: true });
    const file = path.join(this.userDir, p.id + '.json'), tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(p, null, 2) + '\n', { mode: 0o600 }); fs.renameSync(tmp, file);
    this.load();
    this.emit('addon', { msg: '📦 Imported "' + p.name + '" by ' + p.creator.name });
    return { ok: true, imported: p.id, name: p.name, kind: p.kind, creator: p.creator, replaced: !!existing };
  }
  export(id) {
    const p = this.get(id);
    const { builtin, source, file, ...rest } = p;
    return { filename: p.id + '.json', json: JSON.stringify({ ...rest, creator: p.creator }, null, 2) + '\n' };
  }
  remove(id) {
    const p = this.get(id);
    if (p.builtin) throw new ToolError('Built-in packs can\'t be deleted (they ship with Simple AI Bridge).', 403);
    if (this.active && this.active.pack.id === p.id) throw new ToolError('Stop the game before deleting its pack.', 409);
    fs.rmSync(p.file, { force: true }); this.load();
    if (this.activePersona === p.id) this.activePersona = null;
    this.emit('addon', { msg: '🗑️ Removed pack "' + p.name + '"' });
    return { ok: true, removed: p.id };
  }
  /** Shutting down: stop a running mini-game and tidy its sab_* teams and mobs (best effort). */
  async close() { if (this.active) { try { await this.stop('closed'); } catch { for (const t of this.active?.timers || []) clearTimeout(t); this.active = null; } } }
}
