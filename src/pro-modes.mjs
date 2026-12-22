// Chat-Builds-It, AI Dungeon Master, Between-Episodes Mystery and Multi-Bot Squads.
import { clean, ToolError, own } from './config.mjs';
import { Builder, box, union } from './blocks.mjs';
const asciiJson = (o) => JSON.stringify(o).replace(/[^\x00-\x7F]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

const say = (text, color = 'gold') => 'tellraw @a ' + JSON.stringify({ text, color });
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const NAME_RE = /^[A-Za-z0-9_]{1,16}$/;

/** Find a spot next to a player (or use given x/y/z). */
export async function originFor(features, conn, a = {}, offset = 5) {
  if ([a.x, a.y, a.z].every((v) => v !== undefined && v !== null && v !== '')) {
    const o = { x: Math.floor(Number(a.x)), y: Math.floor(Number(a.y)), z: Math.floor(Number(a.z)) };
    if (Object.values(o).some((v) => !Number.isFinite(v) || Math.abs(v) > 29999000)) throw new ToolError('Invalid x/y/z');
    return o;
  }
  const p = (a.near && NAME_RE.test(String(a.near).replace(/^\./, '')) ? a.near : null) || features.lastPlayers.host || features.lastPlayers.real[0] || features.lastPlayers.all[0];
  const pos = p ? await conn.getPlayerPos(p) : null;
  if (!pos) throw new ToolError('Give x, y, z (or have a player online so I can build next to them).');
  return { x: pos.x + offset, y: pos.y, z: pos.z + offset };
}

// ---------------- Build presets (each returns bounds + a build function) ----------------
export const PRESETS = {
  giant_duck: { label: 'Giant Rubber Duck', plan: (o) => {
    const { x, y, z } = o;
    return { bounds: box(x, y, z, x + 12, y + 17, z + 22), build: async (b) => {
      await b.fill(box(x + 3, y, z + 5, x + 3, y + 2, z + 5), 'orange_wool'); await b.fill(box(x + 9, y, z + 5, x + 9, y + 2, z + 5), 'orange_wool');
      await b.fill(box(x + 1, y + 3, z, x + 11, y + 10, z + 14), 'yellow_wool');
      await b.fill(box(x, y + 5, z + 3, x, y + 8, z + 11), 'yellow_concrete'); await b.fill(box(x + 12, y + 5, z + 3, x + 12, y + 8, z + 11), 'yellow_concrete');
      await b.fill(box(x + 2, y + 11, z + 0, x + 10, y + 11, z + 3), 'yellow_wool');
      await b.fill(box(x + 3, y + 10, z + 11, x + 9, y + 16, z + 17), 'yellow_wool');
      await b.fill(box(x + 4, y + 12, z + 18, x + 8, y + 13, z + 21), 'orange_concrete');
      await b.set(x + 4, y + 14, z + 17, 'black_wool'); await b.set(x + 8, y + 14, z + 17, 'black_wool');
      await b.set(x + 4, y + 15, z + 17, 'white_wool'); await b.set(x + 8, y + 15, z + 17, 'white_wool');
    } };
  } },
  watchtower: { label: 'Stone Watchtower', plan: (o) => {
    const { x, y, z } = o;
    return { bounds: box(x - 2, y, z - 2, x + 10, y + 28, z + 10), build: async (b) => {
      await b.fill(box(x - 1, y, z - 1, x + 9, y, z + 9), 'cobblestone');
      await b.hollow(box(x, y + 1, z, x + 8, y + 22, z + 8), 'stone_bricks', { floor: false, roof: false });
      for (const cx of [x, x + 8]) for (const cz of [z, z + 8]) await b.fill(box(cx, y + 1, cz, cx, y + 22, cz), 'spruce_log');
      await b.fill(box(x + 4, y + 1, z, x + 4, y + 3, z), 'air');
      for (let h = 6; h <= 18; h += 6) { await b.set(x + 4, y + h, z, 'glass_pane'); await b.set(x + 4, y + h, z + 8, 'glass_pane'); }
      await b.fill(box(x + 4, y + 1, z + 7, x + 4, y + 22, z + 7), 'ladder[facing=north]');
      await b.fill(box(x - 2, y + 23, z - 2, x + 10, y + 23, z + 10), 'spruce_planks');
      await b.walls(box(x - 2, y + 24, z - 2, x + 10, y + 24, z + 10), 'spruce_fence');
      for (const cx of [x - 2, x + 10]) for (const cz of [z - 2, z + 10]) { await b.fill(box(cx, y + 25, cz, cx, y + 26, cz), 'spruce_fence'); await b.set(cx, y + 27, cz, 'lantern'); }
      await b.fill(box(x + 4, y + 23, z + 7, x + 4, y + 23, z + 7), 'air');
      await b.fill(box(x, y + 28, z, x + 8, y + 28, z + 8), 'dark_oak_slab');
    } };
  } },
  bridge: { label: 'Rope-Lantern Bridge', plan: (o, a = {}) => {
    const { x, y, z } = o; const L = Math.min(200, Math.max(8, Math.floor(Number(a.length) || 40)));
    return { bounds: box(x, y - 1, z - 1, x + L - 1, y + 3, z + 5), build: async (b) => {
      await b.fill(box(x, y - 1, z, x + L - 1, y - 1, z + 4), 'spruce_planks');
      await b.fill(box(x, y - 1, z + 2, x + L - 1, y - 1, z + 2), 'stripped_spruce_log[axis=x]');
      await b.fill(box(x, y, z - 1, x + L - 1, y, z - 1), 'spruce_fence'); await b.fill(box(x, y, z + 5, x + L - 1, y, z + 5), 'spruce_fence');
      for (let i = 0; i < L; i += 8) { await b.fill(box(x + i, y + 1, z - 1, x + i, y + 2, z - 1), 'spruce_fence'); await b.set(x + i, y + 3, z - 1, 'lantern'); await b.fill(box(x + i, y + 1, z + 5, x + i, y + 2, z + 5), 'spruce_fence'); await b.set(x + i, y + 3, z + 5, 'lantern'); }
    } };
  } },
  bunker: { label: 'Hidden Bunker', plan: (o) => {
    const { x, y, z } = o;
    return { bounds: box(x, y - 9, z, x + 14, y + 1, z + 14), build: async (b) => {
      await b.fill(box(x, y - 9, z, x + 14, y - 1, z + 14), 'deepslate_bricks');
      await b.fill(box(x + 1, y - 8, z + 1, x + 13, y - 2, z + 13), 'air');
      await b.fill(box(x + 1, y - 8, z + 1, x + 13, y - 8, z + 13), 'polished_deepslate');
      for (const [cx, cz] of [[x + 2, z + 2], [x + 12, z + 2], [x + 2, z + 12], [x + 12, z + 12]]) await b.set(cx, y - 2, cz, 'glowstone');
      await b.fill(box(x + 7, y - 7, z + 7, x + 7, y, z + 7), 'air');
      await b.fill(box(x + 7, y - 7, z + 8, x + 7, y - 1, z + 8), 'deepslate_bricks');
      await b.fill(box(x + 7, y - 7, z + 7, x + 7, y - 1, z + 7), 'ladder[facing=north]');
      await b.set(x + 7, y, z + 7, 'spruce_trapdoor');
      await b.chest(x + 2, y - 7, z + 7, [['bread', 16], ['torch', 32], ['iron_ingot', 8], ['map', 1]]);
      await b.set(x + 3, y - 7, z + 12, 'red_bed[facing=east,part=foot]'); await b.set(x + 4, y - 7, z + 12, 'red_bed[facing=east,part=head]');
    } };
  } },
};

export async function buildPlan(features, conn, { plan, label, kind = 'build' }) {
  const entry = await features.snapshotInto(label, kind, plan.bounds);
  const b = new Builder(conn);
  await plan.build(b);
  return { undoId: entry.id, bounds: plan.bounds, ...b.stats() };
}

// ---------------- Chat-Builds-It ----------------
const PROMPT_MAP = [[/duck/i, 'giant_duck'], [/tower|watch/i, 'watchtower'], [/bridge/i, 'bridge'], [/bunker|base|shelter/i, 'bunker']];
export class ChatBuildsIt {
  constructor({ features, conn, emit = () => {} }) { Object.assign(this, { features, conn, emit }); this.proposals = []; this.n = 0; this.built = 0; }
  propose({ by = 'viewer', preset, prompt = '', width, height, depth, block, length } = {}) {
    let p = preset || (PROMPT_MAP.find(([re]) => re.test(prompt)) || [])[1];
    if (!p && /^\s*\d+\s*x\s*\d+\s*x\s*\d+/i.test(prompt)) { const [w, h, d] = prompt.match(/\d+/g).map(Number); p = 'custom'; width = w; height = h; depth = d; }
    if (!p) throw new ToolError('Try: duck, watchtower, bridge, bunker, or WxHxD (e.g. 10x5x10).');
    if (p !== 'custom' && !own(PRESETS, p)) throw new ToolError('Presets: ' + Object.keys(PRESETS).join(', ') + ', custom');
    const who = clean(by, 24) || 'viewer';
    if (this.proposals.some((x) => x.by.toLowerCase() === who.toLowerCase())) throw new ToolError(who + ' already has an idea in the vote.');
    if (this.proposals.length >= 9) throw new ToolError('The ballot is full (9 ideas). Vote or build first!');
    const opts = p === 'custom' ? { width: Math.min(64, Math.max(1, Math.floor(width) || 8)), height: Math.min(64, Math.max(1, Math.floor(height) || 5)), depth: Math.min(64, Math.max(1, Math.floor(depth) || 8)), block: this.features.text(block || 'oak_planks', 30) } : { length };
    const pr = { id: ++this.n, preset: p, label: p === 'custom' ? 'Custom ' + opts.width + 'x' + opts.height + 'x' + opts.depth : PRESETS[p].label, by: who, votes: new Set([who.toLowerCase()]), opts };
    this.proposals.push(pr);
    this.emit('vote', { msg: who + ' suggested: ' + pr.label + ' (#' + pr.id + ')', proposal: pr.id });
    return { ok: true, proposal: this.#pub(pr) };
  }
  vote(id, by = 'viewer') {
    const pr = this.proposals.find((x) => x.id === Number(id));
    if (!pr) throw new ToolError('No idea #' + clean(id, 6) + ' on the ballot.');
    const who = (clean(by, 24) || 'viewer').toLowerCase();
    for (const x of this.proposals) x.votes.delete(who);
    pr.votes.add(who);
    this.emit('vote', { msg: clean(by, 24) + ' voted for ' + pr.label + ' (' + pr.votes.size + ' vote' + (pr.votes.size === 1 ? '' : 's') + ')', proposal: pr.id, votes: pr.votes.size });
    return { ok: true, proposal: this.#pub(pr) };
  }
  async buildWinner(a = {}) {
    if (!this.proposals.length) throw new ToolError('Nothing on the ballot yet. Chat can type !build duck');
    const win = [...this.proposals].sort((p, q) => q.votes.size - p.votes.size || p.id - q.id)[0];
    const o = await originFor(this.features, this.conn, a, 6);
    let res;
    if (win.preset === 'custom') res = await this.features.buildWithUndo({ ...o, ...win.opts, shape: 'hollow', label: win.label + ' by chat' });
    else res = await buildPlan(this.features, this.conn, { plan: PRESETS[win.preset].plan(o, win.opts), label: win.label + ' (chat vote)' });
    await this.conn.command(say('Chat voted and built: ' + win.label + '! Ideas by ' + win.by + '.', 'aqua'));
    this.features.logEvent('build', 'Chat built ' + win.label + ' (' + win.votes.size + ' votes)');
    this.proposals = []; this.built++;
    return { ok: true, winner: this.#pub(win), origin: o, ...res, undoAvailable: this.features.history.length };
  }
  #pub(p) { return { id: p.id, preset: p.preset, label: p.label, by: p.by, votes: p.votes.size }; }
  view() { return { proposals: this.proposals.map((p) => this.#pub(p)).sort((a, b) => b.votes - a.votes), built: this.built, presets: Object.keys(PRESETS) }; }
}

// ---------------- AI Dungeon Master ----------------
export const RIDDLES = [
  { q: 'I have keys but open no locks. What am I?', a: ['keyboard', 'piano'], reward: 'diamond' },
  { q: 'The more you take, the more you leave behind.', a: ['footsteps', 'steps', 'footprints'], reward: 'emerald' },
  { q: 'I am green, I hiss, and I hate hugs.', a: ['creeper'], reward: 'golden_apple' },
  { q: 'What has a face and two hands but no arms?', a: ['clock'], reward: 'gold_ingot' },
  { q: 'I go up but never come down.', a: ['age', 'your age'], reward: 'experience_bottle' },
  { q: 'What has to be broken before you can use it?', a: ['egg', 'an egg'], reward: 'cookie' },
  { q: 'I am tall when I am young, and short when I am old. What am I?', a: ['candle', 'a candle'], reward: 'torch' },
  { q: 'What gets wetter the more it dries?', a: ['towel', 'a towel'], reward: 'bread' },
  { q: 'What has a neck but no head?', a: ['bottle', 'a bottle'], reward: 'apple' },
  { q: 'The more you take away, the bigger I become. What am I?', a: ['hole', 'a hole'], reward: 'emerald' },
  { q: 'What can you catch but not throw?', a: ['cold', 'a cold'], reward: 'cookie' },
  { q: 'I have cities but no houses, forests but no trees, and water but no fish. What am I?', a: ['map', 'a map'], reward: 'compass' },
];
export class DungeonMaster {
  constructor({ features, conn, emit = () => {}, now = () => Date.now() }) { Object.assign(this, { features, conn, emit, now }); this.level = 0; this.riddle = null; this.lastBeat = now(); this.lastWave = 0; this.solved = 0; }
  async riddleChest(a = {}) {
    const o = await originFor(this.features, this.conn, a, 4);
    const r = RIDDLES[(this.solved + this.level + Math.floor(this.now() / 1000)) % RIDDLES.length];
    const plan = { bounds: box(o.x, o.y, o.z, o.x, o.y + 1, o.z), build: async (b) => { await b.chest(o.x, o.y, o.z, [[r.reward, 3], ['torch', 8]]); await b.sign(o.x, o.y + 1, o.z, ['A riddle!', ...r.q.match(/.{1,15}(\s|$)/g).slice(0, 3)]); } };
    const res = await buildPlan(this.features, this.conn, { plan, label: 'riddle chest', kind: 'dungeon' });
    this.riddle = { q: r.q, a: r.a, reward: r.reward, pos: o, at: this.now() };
    await this.conn.command(say('The Dungeon Master hid a riddle chest. Solve it in chat: !answer ...', 'dark_purple'));
    this.lastBeat = this.now(); this.features.logEvent('dungeon', 'A riddle chest appeared: ' + r.q);
    return { ok: true, riddle: r.q, at: o, undoId: res.undoId };
  }
  async answer(user, text) {
    if (!this.riddle) return { ok: true, correct: false, note: 'No riddle is active.' };
    const t = String(text || '').toLowerCase().replace(/[^a-z ]/g, '').trim();
    if (!this.riddle.a.some((x) => t === x || new RegExp('\\b' + String(x).replace(/[^a-z ]/g, '') + '\\b').test(t))) return { ok: true, correct: false };
    const who = clean(user, 16); const r = this.riddle; this.riddle = null; this.solved++;
    if (NAME_RE.test(who)) await this.conn.command('give ' + who + ' minecraft:' + r.reward + ' 2');
    await this.conn.command(say(who + ' solved the riddle! Bonus ' + r.reward.replace(/_/g, ' ') + '!', 'gold'));
    this.features.logEvent('dungeon', who + ' solved the riddle');
    return { ok: true, correct: true, by: who, reward: r.reward };
  }
  async spawnWave() {
    this.level++;
    const pg = this.features.pg, boss = this.level % 3 === 0, count = Math.min(8, 1 + this.level);
    const mob = pg ? 'slime' : 'zombie';
    const cmds = [];
    for (let i = 0; i < count; i++) cmds.push('execute at @r run summon ' + mob + ' ~' + (6 + i) + ' ~ ~' + (6 - i) + (pg ? ' {Size:0,Tags:["sab_dm"]}' : ' {CustomName:\'"Wave ' + this.level + '"\',Tags:["sab_dm"]}'));
    if (boss) cmds.push('execute at @r run summon ' + mob + ' ~8 ~ ~8 {CustomName:\'"' + (pg ? 'Wobbly King' : 'Mini-Boss Grumblebones') + '"\',CustomNameVisible:1b,Tags:["sab_dm"]' + (pg ? ',Size:0,Glowing:1b' : ',Health:40f,attributes:[{id:"minecraft:max_health",base:40}]') + '}');
    for (const c of cmds) await this.conn.command(c);
    await this.conn.command(say((boss ? 'BOSS WAVE ' : 'Wave ') + this.level + ' incoming!', boss ? 'red' : 'yellow'));
    this.lastWave = this.lastBeat = this.now();
    this.features.logEvent('dungeon', (boss ? 'Boss wave ' : 'Wave ') + this.level + (pg ? ' (PG: bouncy slimes)' : ''));
    return { ok: true, level: this.level, boss, mob, count: count + (boss ? 1 : 0), pgSafe: pg };
  }
  /** Drama pacing: suggests (and optionally runs) the next beat. */
  async pace({ execute = false } = {}) {
    const quiet = (this.now() - this.lastBeat) / 1000, sinceWave = (this.now() - (this.lastWave || 0)) / 1000;
    let beat = 'calm', reason = 'Let the players breathe (' + Math.round(quiet) + 's since the last beat).';
    if (quiet >= 45 && !this.riddle) { beat = 'riddle'; reason = 'Quiet for a while and no riddle out: hide one.'; }
    else if (quiet >= 90 || (sinceWave >= 180 && quiet >= 30)) { beat = 'wave'; reason = 'Energy dropping: send a wave.'; }
    let result = null;
    if (execute && beat === 'riddle') result = await this.riddleChest();
    if (execute && beat === 'wave') result = await this.spawnWave();
    return { ok: true, beat, reason, level: this.level, riddleActive: !!this.riddle, result };
  }
  view() { return { level: this.level, riddle: this.riddle ? this.riddle.q : null, solved: this.solved }; }
}

// ---------------- Between-Episodes Mystery ----------------
const CLUES = ['The old well remembers.', 'Dig where the torches end.', 'Three steps north of nowhere.', 'Someone was here before you.', 'Follow the mossy stones.'];
export class Mystery {
  constructor({ features, conn, landmarks, emit = () => {}, now = () => Date.now() }) { Object.assign(this, { features, conn, landmarks, emit, now }); if (!features.memory.data.mysteries) features.memory.data.mysteries = []; }
  get list() { return this.features.memory.data.mysteries; }
  async drop({ kind = 'ruin', near, x, y, z } = {}) {
    if (!['sign', 'ruin', 'clue_chest'].includes(kind)) throw new ToolError('kind: sign, ruin or clue_chest');
    let o;
    const lm = near && this.landmarks.get(near);
    if (lm) o = { x: lm.x, y: lm.y, z: lm.z }; else o = await originFor(this.features, this.conn, { x, y, z }, 0);
    const ang = Math.random() * Math.PI * 2, dist = x !== undefined ? 0 : 20 + Math.floor(Math.random() * 20);
    o = { x: o.x + Math.round(Math.cos(ang) * dist), y: o.y, z: o.z + Math.round(Math.sin(ang) * dist) };
    const clue = this.features.filterText(pick(CLUES));
    let plan;
    if (kind === 'sign') plan = { bounds: box(o.x, o.y, o.z, o.x, o.y, o.z), build: (b) => b.sign(o.x, o.y, o.z, clue.match(/.{1,15}(\s|$)/g)) };
    else if (kind === 'clue_chest') plan = { bounds: box(o.x, o.y, o.z, o.x, o.y + 1, o.z), build: async (b) => { await b.chest(o.x, o.y, o.z, [['paper', 1], ['map', 1], ['emerald', 2]]); await b.sign(o.x, o.y + 1, o.z, clue.match(/.{1,15}(\s|$)/g)); } };
    else plan = { bounds: box(o.x - 3, o.y, o.z - 3, o.x + 3, o.y + 4, o.z + 3), build: async (b) => {
      await b.fill(box(o.x - 3, o.y, o.z - 3, o.x + 3, o.y, o.z + 3), 'mossy_cobblestone');
      await b.walls(box(o.x - 3, o.y + 1, o.z - 3, o.x + 3, o.y + 3, o.z + 3), 'cracked_stone_bricks');
      await b.fill(box(o.x - 1, o.y + 1, o.z - 3, o.x + 1, o.y + 3, o.z - 3), 'air');
      await b.fill(box(o.x - 3, o.y + 3, o.z - 1, o.x - 3, o.y + 3, o.z + 3), 'air');
      await b.fill(box(o.x + 3, o.y + 2, o.z + 1, o.x + 3, o.y + 3, o.z + 3), 'mossy_stone_bricks');
      await b.set(o.x + 2, o.y + 4, o.z + 2, 'vine'); await b.set(o.x, o.y + 1, o.z, 'cobweb'.replace('cobweb', this.features.pg ? 'lantern' : 'cobweb'));
      await b.sign(o.x + 1, o.y + 1, o.z + 1, clue.match(/.{1,15}(\s|$)/g));
    } };
    const res = await buildPlan(this.features, this.conn, { plan, label: 'mystery ' + kind, kind: 'mystery' });
    const m = { n: this.list.length + 1, kind, clue, x: o.x, y: o.y, z: o.z, at: this.now(), found: false };
    this.list.push(m); if (this.list.length > 50) this.list.shift(); this.features.memory.save();
    this.landmarks.save({ name: 'Mystery #' + m.n, kind: 'other', x: o.x, y: o.y, z: o.z, note: clue, by: 'Dungeon Master' });
    this.features.logEvent('mystery', 'Something new appeared in the world while everyone was away...');
    return { ok: true, mystery: m, undoId: res.undoId };
  }
  hook() {
    const m = [...this.list].reverse().find((x) => !x.found);
    return m ? { ok: true, hook: 'While you were away, something appeared out there. Clue: "' + m.clue + '"', mystery: m } : { ok: true, hook: null };
  }
  found(n) { const m = this.list.find((x) => x.n === Number(n)); if (!m) throw new ToolError('No mystery #' + clean(n, 5)); m.found = true; this.features.memory.save(); return { ok: true, mystery: m }; }
}

// ---------------- Multi-Bot Squads ----------------
export const SQUAD_MODES = {
  '3v3_fort_wars': { teams: ['red', 'blue'], sizes: [3, 3], mission: 'Build a fort, then capture the other team\'s banner.' },
  '1v5_hunters': { teams: ['runner', 'hunters'], sizes: [1, 5], mission: 'Hunters catch the runner before the timer ends.' },
  '2v2_build_race': { teams: ['green', 'yellow'], sizes: [2, 2], mission: 'First team to finish a house wins.' },
};
export class Squads {
  constructor({ conn, license, emit = () => {}, config = {} }) { Object.assign(this, { conn, license, emit, config }); this.squad = null; }
  async create({ mode = '3v3_fort_wars', bots } = {}) {
    const def = own(SQUAD_MODES, mode); if (!def) throw new ToolError('Modes: ' + Object.keys(SQUAD_MODES).join(', '));
    const names = (bots && bots.length ? bots : (this.config.botNames || [])).map(String).filter((n) => NAME_RE.test(n)).slice(0, 12);
    if (!names.length) throw new ToolError('Give bot names (letters, numbers, _).');
    const st = this.license.status();
    const isFree = false;
    const softNotice = null;
    const teams = {}; def.teams.forEach((t) => (teams[t] = { members: [], score: 0, size: def.sizes[def.teams.indexOf(t)] }));
    names.forEach((n, i) => { const order = def.teams.filter((t) => teams[t].members.length < teams[t].size); const t = order.length ? order[i % order.length] : def.teams[i % def.teams.length]; teams[t].members.push(n); });
    if (this.squad) await this.#cleanup();
    await this.conn.command('scoreboard objectives add sab_squad dummy');
    await this.conn.command('scoreboard objectives setdisplay sidebar sab_squad');
    for (const t of def.teams) { await this.conn.command('team add sab_sq_' + t); for (const m of teams[t].members) await this.conn.command('team join sab_sq_' + t + ' ' + m); await this.conn.command('scoreboard players set ' + t + ' sab_squad 0'); }
    await this.conn.command(say('Squad mode: ' + mode.replace(/_/g, ' ') + '. Mission: ' + def.mission, 'aqua'));
    this.squad = { mode, mission: def.mission, teams, startedAt: Date.now() };
    this.emit('squad', { msg: 'Squad mode started: ' + mode + ' (' + names.length + ' bots)' });
    return { ok: true, ...this.squad, softNotice, edition: isFree ? 'free' : 'pro' };
  }
  async score(team, points = 1) {
    if (!this.squad) throw new ToolError('No squad running.');
    const t = this.squad.teams[team]; if (!t) throw new ToolError('Teams: ' + Object.keys(this.squad.teams).join(', '));
    const p = Math.max(-100, Math.min(100, Math.floor(Number(points)) || 1)); t.score += p;
    await this.conn.command('scoreboard players add ' + team + ' sab_squad ' + p);
    return { ok: true, team, score: t.score };
  }
  async end() {
    if (!this.squad) throw new ToolError('No squad running.');
    const [win] = Object.entries(this.squad.teams).sort((a, b) => b[1].score - a[1].score);
    await this.conn.command(say('Team ' + win[0] + ' wins the squad battle!', 'gold'));
    const res = { ok: true, winner: win[0], teams: this.squad.teams }; await this.#cleanup(); return res;
  }
  /** Tidy up: remove the sab_sq_* teams and the sab_squad scoreboard so nothing is left in the world. */
  async #cleanup() {
    const sq = this.squad; this.squad = null; if (!sq) return;
    for (const t of Object.keys(sq.teams)) { try { await this.conn.command('team remove sab_sq_' + t); } catch { /* best effort */ } }
    try { await this.conn.command('scoreboard objectives remove sab_squad'); } catch { /* best effort */ }
  }
  view() { return this.squad; }
}
