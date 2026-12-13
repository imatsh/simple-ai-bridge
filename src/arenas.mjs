// Mini-game arenas & "3-second WOW" moments (v0.9.0).
// What this file does: builds real, undoable play areas right in front of the player and fires quick, visible
// payoffs, all with plain vanilla commands over RCON:
//   - Parkour Sprint: a floating, colourful jump course (never more than 4 blocks up) with a lit start and finish.
//   - Floor Is Lava: a glowing PRETEND-lava arena (orange glass over shroomlights, no real lava, fire or magma, ever)
//     with safe islands to hop between.
//   - Lucky Drop Chaos: a flock of 7 chickens and colourful fireworks a few blocks in front of the player
//     (execute at <player> positioned ^ ^ ^4).
//   - Treasure Hunt ($0): a real chest with goodies hidden nearby, a gold marker and a firework flare, plus
//     "warmer / colder" hints. With an AI switched on, the Treasure Master writes a custom riddle (else a built-in one).
//   - wow(kind): a title, a sound, sparkles and a firework for the Streamer Pro "Try It" demos.
// v0.9.1 Parkour: a walkway and a 1-block starter step lead onto Pad #1, so players and AI buddies can climb on from
// flat ground without Jump Boost, and the result lists every pad's exact x, y, z (pads[]) so any AI can plan its
// jumps (see docs/AI-PARKOUR-SKILL.md). The last course is kept for GET /api/arena/parkour.
// v0.9.2 (public-release pack audit): Floor Is Lava islands stand 1 block above the pretend-lava floor, so the backend
// referee (src/referees.mjs) can tell "on an island" from "touched the lava" by height alone. Team Build-Off gets a
// real arena (Red and Blue build pads, a divider wall, two voting pads, signs) and a rotating PG-safe theme list
// (BUILD_THEMES). Zombie Wave Defense gets a starter cobblestone + oak barricade ring with a gate, and its waves spawn
// just outside the ring. Treasure Hunt is one game: up to 3 hidden chests in a row, every player gets their own
// warmer / colder hint, and whoever reaches a chest first scores it.
// Everything that places blocks takes an Undo snapshot first. No network calls, no telemetry, no npm packages.
import { ToolError, clean } from './config.mjs';
import { Builder, box } from './blocks.mjs';
import { originFor, RIDDLES } from './pro-modes.mjs';

/** M4 (Round 5): how many chickens one Lucky Drop asks for (always within the shared NPC cap). */
export const LUCKY_CHICKENS = 7;
const asciiJson = (o) => JSON.stringify(o).replace(/[^\x00-\x7F]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
const say = (text, color = 'gold') => 'tellraw @a ' + asciiJson({ text, color });
const rocket = (colors, shape = 'large_ball', life = 25) => '{LifeTime:' + life + ',FireworksItem:{id:"firework_rocket",count:1,components:{"minecraft:fireworks":{explosions:[{shape:"' + shape + '",colors:[I;' + colors.join(',') + '],has_twinkle:true}],flight_duration:1}}}}';
/** The 6-rocket staggered multi-colour volley (used by the Fireworks trigger too). */
export const VOLLEY = [
  [[16711680, 16753920], 'large_ball', 18, -3, -3], [[65280, 16776960], 'star', 24, 3, -3], [[255, 65535], 'burst', 30, -3, 3],
  [[16711935, 16777215], 'large_ball', 36, 3, 3], [[16753920, 16776960], 'star', 42, 0, -4], [[65535, 16711935, 16776960], 'large_ball', 48, 0, 4],
];
export const volleyCommands = (sel = '@a') => VOLLEY.map(([c, shape, life, dx, dz]) => 'execute at ' + sel + ' run summon minecraft:firework_rocket ~' + dx + ' ~3 ~' + dz + ' ' + rocket(c, shape, life));

const WOW = {
  chat_builds: { title: 'Chat built it!', sub: 'Your viewers made this', sound: 'block.amethyst_block.chime', particle: 'happy_villager' },
  dungeon_master: { title: 'The Dungeon stirs...', sub: 'A riddle chest awaits', sound: 'block.bell.resonate', particle: 'enchant' },
  pranks: { title: 'Gotcha!', sub: 'A harmless prank appeared', sound: 'entity.villager.celebrate', particle: 'note' },
  judge: { title: 'The Judge has spoken', sub: 'Scores are in!', sound: 'ui.toast.challenge_complete', particle: 'totem_of_undying' },
  cameraman: { title: 'Lights, camera...', sub: 'Action!', sound: 'entity.player.levelup', particle: 'end_rod' },
};
export const WOW_KINDS = Object.keys(WOW);
/** v0.9.2: PG-safe Team Build-Off themes (one is picked at random unless you pick one). */
export const BUILD_THEMES = ['a cosy treehouse', 'a rocket launch pad', 'a pirate ship', 'a mini castle', 'an ice-cream shop', 'a dragon cave', 'a jungle temple', 'a lighthouse', 'a candy house', 'a space station'];
/** v0.9.2: picks a theme: a matching one from the list when asked (by number or words), else a random one. */
export function pickTheme(want, rnd = Math.random) {
  if (Number.isInteger(want) && want >= 1 && want <= BUILD_THEMES.length) return BUILD_THEMES[want - 1];
  const w = typeof want === 'string' ? want.trim().toLowerCase() : '';
  const hit = w && BUILD_THEMES.find((t) => t.includes(w));
  return hit || BUILD_THEMES[Math.floor(rnd() * BUILD_THEMES.length) % BUILD_THEMES.length];
}
/** v0.9.2: the Team Build-Off arena for corner o (pure, for tests): two 11 x 11 pads, a divider wall, two voting pads. */
export function buildOffLayout(o) {
  const { x, y, z } = o, S = 11;
  const red = { x1: x, z1: z, x2: x + S - 1, z2: z + S - 1, y: y - 1 }, wallX = x + S, blue = { x1: x + S + 1, z1: z, x2: x + 2 * S, z2: z + S - 1, y: y - 1 };
  const centre = (p) => ({ x: Math.floor((p.x1 + p.x2) / 2), y, z: Math.floor((p.z1 + p.z2) / 2) });
  const vote = (p) => { const c = centre(p); return { x1: c.x - 1, x2: c.x + 1, z1: z - 4, z2: z - 2, y: y - 1, standY: y }; };
  return { pads: { red, blue }, wall: { x: wallX, z1: z - 1, z2: z + S, y1: y, y2: y + 3 }, votePads: { red: vote(red), blue: vote(blue) }, padCentres: { red: centre(red), blue: centre(blue) },
    bounds: box(x - 1, y - 1, z - 6, x + 2 * S + 1, y + 5, z + S + 1) };
}
/** v0.9.2: the Zombie Wave Defense barricade ring around centre c (pure, for tests): radius R, 2 high, a gate on the south side. */
export const FORT_RADIUS = 6;
export function fortLayout(c, r = FORT_RADIUS) {
  const ring = [];
  for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) if (Math.max(Math.abs(dx), Math.abs(dz)) === r) ring.push({ x: c.x + dx, z: c.z + dz });
  const gate = { x: c.x, y: c.y, z: c.z + r };
  const far = r + 5, spawnSpots = [[far, 0], [-far, 0], [0, -far], [far, far], [-far, -far], [far, -far], [-far, far], [0, far + 2]].map(([dx, dz]) => ({ x: c.x + dx, y: c.y, z: c.z + dz }));
  return { centre: c, radius: r, ring, gate, spawnSpots, bounds: box(c.x - r, c.y - 1, c.z - r, c.x + r, c.y + 2, c.z + r) };
}
export const PARKOUR_COLOURS = ['red', 'orange', 'yellow', 'lime', 'light_blue', 'blue', 'purple', 'magenta', 'pink', 'cyan'];
/**
 * v0.9.1: the exact Parkour Sprint course for a start corner o (pure, for tests and for AIs).
 * start: the 3 x 3 gold start platform (stand at y). walkway + step: gold blocks leading to a 1-block starter step
 * right next to Pad #1. pads[]: n (1..10), x, y, z of the pad block, standY (where your feet are on it), block, gap
 * (horizontal distance from the previous pad's centre, block centres). finish: the 3 x 3 emerald pad.
 */
export function parkourCourse(o) {
  const { x, y, z } = o, pads = []; let px = x + 4, py = y, pz = z;
  for (let i = 0; i < 10; i++) {
    px += 2 + (i % 3 === 2 ? 1 : 0); py = y + Math.min(4, Math.floor((i + 1) / 2)); pz = z + [0, 1, 0, -1][i % 4];
    const prev = pads[i - 1];
    pads.push({ n: i + 1, x: px, y: py, z: pz, standY: py + 1, block: PARKOUR_COLOURS[i] + '_concrete', gap: prev ? Math.round(Math.hypot(px - prev.x, pz - prev.z) * 100) / 100 : null });
  }
  const p1 = pads[0], top = pads[pads.length - 1].y, finishX = pads[pads.length - 1].x + 3;
  return {
    start: { x1: x, z1: z - 1, x2: x + 2, z2: z + 1, y: y - 1, standY: y },
    walkway: { x1: x + 3, x2: p1.x - 2, y: y - 1, z },
    step: { x: p1.x - 1, y, z: p1.z, standY: y + 1, block: 'gold_block' },
    pads,
    finish: { x: finishX, y: top, z, x1: finishX - 1, x2: finishX + 1, z1: z - 1, z2: z + 1, standY: top + 1, block: 'emerald_block' },
    bounds: box(x - 1, y - 1, z - 3, finishX + 3, y + 8, z + 3),
  };
}

export class Arenas {
  constructor({ conn, features, emit = () => {}, aiRiddle = null, now = () => Date.now(), npcs = null, players = null }) { Object.assign(this, { conn, features, emit, aiRiddle, now, npcs, players }); this.hunt = null; this.huntTimer = null; }
  #who(a = {}) { const p = (a.near && /^\.?[A-Za-z0-9_]{1,16}$/.test(a.near) ? a.near : null) || this.features.lastPlayers.host || this.features.lastPlayers.real[0]; if (!p) throw new ToolError('Nobody is online yet. Join the world first.'); return p; }

  async parkour(a = {}) {
    const o = await originFor(this.features, this.conn, a, 3), { x, y, z } = o;
    const C = parkourCourse(o), pads = C.pads, fx = C.finish.x, top = C.finish.y;
    const entry = await this.features.snapshotInto('Parkour Course', 'arena', C.bounds);
    const b = new Builder(this.conn); b.filter = (t) => this.features.filterText(t);
    await b.fill(box(x - 1, y, z - 3, fx + 3, y + 8, z + 3), 'air'); // a clear run: no trees or grass in the way
    await b.fill(box(x, y - 1, z - 1, x + 2, y - 1, z + 1), 'gold_block'); await b.set(x, y, z - 2, 'lantern'); await b.set(x + 2, y, z + 2, 'lantern');
    await b.sign(x + 1, y, z - 2, ['PARKOUR', 'SPRINT', 'Start here!', 'Go go go!'], 8);
    // v0.9.1: walkway + a 1-block starter step right next to Pad #1 (no Jump Boost needed to get on the course).
    await b.fill(box(C.walkway.x1, C.walkway.y, z, C.walkway.x2, C.walkway.y, z), 'gold_block');
    await b.set(C.step.x, C.step.y, C.step.z, C.step.block);
    for (const p of pads) { await b.set(p.x, p.y, p.z, p.block); await b.set(p.x, p.y - 1, p.z, 'glowstone'); }
    await b.fill(box(fx - 1, top, z - 1, fx + 1, top, z + 1), 'emerald_block');
    for (const [lx, lz] of [[fx - 1, z - 1], [fx + 1, z + 1]]) await b.set(lx, top + 1, lz, 'lantern');
    await b.cmd('execute positioned ' + fx + ' ' + (top + 2) + ' ' + z + ' run summon minecraft:firework_rocket ~ ~ ~ ' + rocket([65280, 16776960], 'star', 20));
    await b.cmd('playsound minecraft:block.note_block.pling master @a');
    await b.cmd('title @a title ' + asciiJson({ text: 'Parkour course ready!', color: 'green' }));
    this.lastParkour = { start: C.start, step: C.step, pads, finish: C.finish, builtAt: this.now(), undoId: entry.id };
    return { ok: b.stats().errors.length === 0, arena: 'parkour', label: 'Parkour Course', padCount: pads.length, pads, start: C.start, starterStep: C.step, finish: C.finish, skill: 'docs/AI-PARKOUR-SKILL.md',
      undoId: entry.id, undoLabel: this.features.undoLabel(), ...b.stats(), message: 'Built a floating 10-pad parkour course in front of you. Walk up the starter step onto Pad #1 (no Jump Boost needed). Undo removes it.' };
  }
  /** v0.9.1: the last Parkour course's exact pads (for AIs and the dashboard). */
  parkourInfo() {
    if (!this.lastParkour) return { ok: false, error: 'No parkour course yet. Start Parkour Sprint (or build the Parkour arena) first.' };
    return { ok: true, ...this.lastParkour, padCount: this.lastParkour.pads.length, skill: 'docs/AI-PARKOUR-SKILL.md' };
  }

  async lavaArena(a = {}) {
    const o = await originFor(this.features, this.conn, a, 3), { x, y, z } = o, S = 21, x2 = x + S - 1, z2 = z + S - 1;
    const entry = await this.features.snapshotInto('Floor Is Lava Arena', 'arena', box(x - 1, y - 2, z - 1, x2 + 1, y + 4, z2 + 1));
    const b = new Builder(this.conn); b.filter = (t) => this.features.filterText(t);
    await b.fill(box(x, y - 2, z, x2, y - 2, z2), 'shroomlight'); // the glow
    await b.fill(box(x, y - 1, z, x2, y - 1, z2), 'orange_stained_glass'); // pretend lava you can stand on safely
    await b.fill(box(x, y, z, x2, y + 3, z2), 'air');
    for (let i = x; i <= x2; i += 2) { await b.set(i, y, z, 'white_concrete'); await b.set(i, y, z2, 'white_concrete'); }
    for (let i = z; i <= z2; i += 2) { await b.set(x, y, i, 'white_concrete'); await b.set(x2, y, i, 'white_concrete'); }
    const islands = [[3, 3], [9, 4], [15, 3], [5, 10], [12, 10], [17, 12], [4, 16], [10, 16], [16, 17]];
    // v0.9.2: islands are 2 blocks tall (feet 1 block above the lava floor), so the referee can see who touched the lava.
    for (const [ix, iz] of islands) { await b.fill(box(x + ix, y - 1, z + iz, x + ix + 1, y, z + iz + 1), 'grass_block'); }
    for (const [lx, lz] of [[x, z], [x2, z], [x, z2], [x2, z2]]) await b.set(lx, y + 1, lz, 'lantern');
    await b.sign(x + 10, y, z - 1, ['FLOOR IS', 'LAVA!', '(pretend!)', 'Stay on green'], 8);
    await b.cmd('playsound minecraft:block.fire.ambient master @a'); await b.cmd('title @a title ' + asciiJson({ text: 'The floor is LAVA!', color: 'gold' }));
    this.lastLava = { x1: x, z1: z, x2, z2, lavaFeetY: y, islands: islands.map(([ix, iz]) => ({ x: x + ix, z: z + iz, standY: y + 1 })) };
    return { ok: b.stats().errors.length === 0, arena: 'floor_is_lava', label: 'Floor Is Lava Arena', islands: islands.length, pretendLava: true, referee: { ...this.lastLava }, undoId: entry.id, undoLabel: this.features.undoLabel(), ...b.stats(),
      message: 'Built a glowing pretend-lava arena with ' + islands.length + ' safe islands (no real lava or fire). Feet on the orange floor = out. Undo removes it.' };
  }

  /** v0.9.2: Team Build-Off arena: Red and Blue build pads, a divider wall, two voting pads and signs (undoable). */
  async buildOffArena(a = {}) {
    const o = await originFor(this.features, this.conn, a, 3), { y } = o, L = buildOffLayout(o), theme = pickTheme(a.theme);
    const entry = await this.features.snapshotInto('Team Build-Off Arena', 'arena', L.bounds);
    const b = new Builder(this.conn); b.filter = (t) => this.features.filterText(t);
    await b.fill(box(L.bounds.x1, y, L.bounds.z1, L.bounds.x2, y + 5, L.bounds.z2), 'air');
    await b.fill(box(L.pads.red.x1, y - 1, L.pads.red.z1, L.pads.red.x2, y - 1, L.pads.red.z2), 'red_concrete');
    await b.fill(box(L.pads.blue.x1, y - 1, L.pads.blue.z1, L.pads.blue.x2, y - 1, L.pads.blue.z2), 'blue_concrete');
    await b.fill(box(L.wall.x, L.wall.y1, L.wall.z1, L.wall.x, L.wall.y2, L.wall.z2), 'white_stained_glass');
    await b.fill(box(L.wall.x, y - 1, L.wall.z1, L.wall.x, y - 1, L.wall.z2), 'white_concrete');
    for (const [side, wool] of [['red', 'red_wool'], ['blue', 'blue_wool']]) {
      const v = L.votePads[side]; await b.fill(box(v.x1, y - 1, v.z1, v.x2, y - 1, v.z2), wool);
      await b.set(v.x1 - 1, y, v.z1 - 1, 'lantern'); await b.set(v.x2 + 1, y, v.z1 - 1, 'lantern');
      await b.sign(Math.floor((v.x1 + v.x2) / 2), y, v.z1 - 1, ['VOTE', side.toUpperCase(), 'Stand here', 'at the end!'], 8);
    }
    await b.sign(L.wall.x, y, L.wall.z1 - 1, ['TEAM', 'BUILD-OFF', 'Theme:', clean(theme, 15)], 8);
    await b.cmd('title @a subtitle ' + asciiJson({ text: 'Theme: ' + clean(theme, 40), color: 'yellow' }));
    await b.cmd('title @a title ' + asciiJson({ text: 'Team Build-Off!', color: 'gold' }));
    await b.cmd(say('🏗️ Team Build-Off theme: ' + clean(theme, 40) + '! Red builds on the red pad, Blue on the blue pad. At the end, stand on the voting pad of your favourite build (your own team pad does not count).', 'gold'));
    this.lastBuildOff = { ...L, theme };
    return { ok: b.stats().errors.length === 0, arena: 'team_build_off', label: 'Team Build-Off Arena', theme, themes: BUILD_THEMES.length, pads: L.pads, votePads: L.votePads, padCentres: L.padCentres, wall: L.wall, safeBuildTip: 'Step 3 blocks outside your build pad before running /fill so nobody gets walled in.',
      undoId: entry.id, undoLabel: this.features.undoLabel(), ...b.stats(), message: 'Built Red and Blue build pads with a divider wall and two voting pads. Theme: ' + theme + '. Undo removes it.' };
  }

  /** v0.9.2: Zombie Wave Defense starter fort: a cobblestone + oak plank barricade ring with an oak gate (undoable). */
  async zombieFort(a = {}) {
    const p = this.#who(a), pos = await this.conn.getPlayerPos(p);
    if (!pos) throw new ToolError('Could not find where ' + p + ' is standing.');
    const F = fortLayout(pos);
    const entry = await this.features.snapshotInto('Zombie Fort', 'arena', F.bounds);
    const b = new Builder(this.conn); b.filter = (t) => this.features.filterText(t);
    const r = F.radius, { x, y, z } = pos;
    for (const [x1, z1, x2, z2] of [[x - r, z - r, x + r, z - r], [x - r, z + r, x + r, z + r], [x - r, z - r, x - r, z + r], [x + r, z - r, x + r, z + r]]) {
      await b.fill(box(x1, y, z1, x2, y, z2), 'cobblestone'); await b.fill(box(x1, y + 1, z1, x2, y + 1, z2), 'oak_planks');
    }
    await b.set(F.gate.x, y, F.gate.z, 'oak_fence_gate'); await b.set(F.gate.x, y + 1, F.gate.z, 'air');
    for (const [lx, lz] of [[x - r, z - r], [x + r, z - r], [x - r, z + r], [x + r, z + r]]) await b.set(lx, y + 2, lz, 'lantern');
    await b.cmd('title @a actionbar ' + asciiJson({ text: '🛡️ Starter fort built: make it stronger before nightfall!', color: 'aqua' }));
    this.lastFort = F;
    return { ok: b.stats().errors.length === 0, arena: 'zombie_fort', label: 'Zombie Fort', centre: F.centre, radius: r, gate: F.gate, spawnSpots: F.spawnSpots,
      undoId: entry.id, undoLabel: this.features.undoLabel(), ...b.stats(), message: 'Built a 2-high cobblestone and oak barricade ring around ' + p + ' with a gate. Waves spawn outside it. Undo removes it.' };
  }

  async luckyDrop(a = {}) {
    const p = this.#who(a), at = 'execute at ' + p + ' positioned ^ ^ ^4 run ';
    // M4 (Round 5): the chickens are sab_npc mobs, so they go through the SAME world cap + reservation as every other
    // NPC button. Pressing Lucky Drop again and again can never push the world past the NPC cap.
    const res = this.npcs ? await this.npcs.reserve(LUCKY_CHICKENS) : { n: LUCKY_CHICKENS, used() {}, release() {} };
    let chickens = 0;
    try {
      for (let i = 0; i < res.n; i++) {
        const out = String(await this.conn.command(at + 'summon minecraft:chicken ~' + ((i % 3) - 1) + ' ~1 ~' + (Math.floor(i / 3) - 1) + ' {Tags:["sab_npc","sab_lucky"],PersistenceRequired:1b}'));
        if (/Unknown|Incorrect|Invalid|Unable|Expected|Could not/i.test(out)) break;
        res.used(); chickens++;
      }
    } finally { res.release(); }
    const cmds = [at + 'summon minecraft:firework_rocket ~ ~3 ~ ' + rocket([16711680, 65280, 255], 'burst', 20), at + 'summon minecraft:firework_rocket ~2 ~4 ~ ' + rocket([16776960, 16711935], 'star', 28)];
    cmds.push(at + 'particle minecraft:happy_villager ~ ~1 ~ 1.5 1 1.5 0.1 60', 'playsound minecraft:entity.chicken.egg master @a', 'title @a actionbar ' + asciiJson({ text: chickens ? '🍀 Lucky Drop: chicken party!' : '🍀 Lucky Drop: fireworks!', color: 'yellow' }));
    for (const c of cmds) await this.conn.command(c);
    const capped = chickens < LUCKY_CHICKENS;
    return { ok: true, label: 'Lucky Drop Chaos', chickens, fireworks: 2, capped, target: p,
      message: chickens ? 'Dropped a flock of ' + chickens + ' chickens and fireworks right in front of ' + p + '.' + (capped ? ' (NPC limit reached, so fewer chickens.)' : '') : 'NPC limit reached, so Lucky Drop fired fireworks only. Press "Clear SAB NPCs" to make room.' };
  }

  /** v0.9.3: finds the true top solid surface at (x, z) via vanilla /spreadplayers so chests never bury inside hills. */
  async #findSurfaceSpot(x, z, fallbackY) {
    try {
      await this.conn.command('summon minecraft:armor_stand ' + x + ' ' + fallbackY + ' ' + z + ' {Invisible:1b,Marker:1b,NoGravity:1b,Silent:1b,Tags:["sab_surf"]}');
      await this.conn.command('spreadplayers ' + x + ' ' + z + ' 0 1 false @e[tag=sab_surf,limit=1]');
      const out = String(await this.conn.command('data get entity @e[tag=sab_surf,limit=1] Pos') || '');
      const m = out.match(/\[\s*(-?\d+(?:\.\d+)?)d?\s*,\s*(-?\d+(?:\.\d+)?)d?\s*,\s*(-?\d+(?:\.\d+)?)d?\s*\]/);
      if (m) return { x: Math.floor(Number(m[1])), y: Math.floor(Number(m[2])), z: Math.floor(Number(m[3])) };
    } catch { /* fall back to player Y */ } finally {
      await this.conn.command('kill @e[tag=sab_surf]').catch(() => {});
    }
    return { x, y: fallbackY, z };
  }
  /** Hides one treasure chest 8-14 blocks from pos on open surface ground (gold marker + flare + clear air above). */
  async #hideChest(pos) {
    const ang = Math.random() * Math.PI * 2, rawDist = 8 + Math.floor(Math.random() * 7);
    const tx = pos.x + Math.round(Math.cos(ang) * rawDist), tz = pos.z + Math.round(Math.sin(ang) * rawDist);
    const c = await this.#findSurfaceSpot(tx, tz, pos.y);
    const dist = Math.max(1, Math.round(Math.hypot(c.x - pos.x, c.z - pos.z)));
    const entry = await this.features.snapshotInto('Treasure Chest', 'treasure', box(c.x, c.y - 1, c.z, c.x, c.y + 2, c.z));
    await this.conn.command('setblock ' + c.x + ' ' + (c.y - 1) + ' ' + c.z + ' minecraft:gold_block');
    await this.conn.command('setblock ' + c.x + ' ' + c.y + ' ' + c.z + ' minecraft:chest{Items:[{Slot:11b,id:"minecraft:golden_apple",count:1},{Slot:13b,id:"minecraft:emerald",count:3},{Slot:15b,id:"minecraft:cookie",count:6}]}');
    await this.conn.command('setblock ' + c.x + ' ' + (c.y + 1) + ' ' + c.z + ' minecraft:air');
    await this.conn.command('setblock ' + c.x + ' ' + (c.y + 2) + ' ' + c.z + ' minecraft:air');
    await this.conn.command('summon minecraft:firework_rocket ' + c.x + ' ' + (c.y + 2) + ' ' + c.z + ' ' + rocket([16766720, 16777215], 'star', 30));
    const dir = (Math.abs(c.x - pos.x) > Math.abs(c.z - pos.z) ? (c.x > pos.x ? 'east' : 'west') : (c.z > pos.z ? 'south' : 'north'));
    return { c, dist, dir, entry };
  }
  /** v0.9.2: everyone hunting (people and AI buddies), or just the starter if no list is wired in. */
  #hunters(h) { const all = (this.players ? this.players() : []).filter((n) => /^.?[A-Za-z0-9_]{1,16}$/.test(n)); return all.length ? all : [h.player]; }

  /**
   * Treasure Hunt ($0). v0.9.2: rounds (1-5) chests in a row; each chest is scored by whoever reaches it first, and
   * the next one is hidden near them. timeoutMs ends the hunt (default 5 minutes).
   */
  async treasureHunt(a = {}) {
    const p = this.#who(a), pos = await this.conn.getPlayerPos(p);
    if (!pos) throw new ToolError('Could not find where ' + p + ' is standing.');
    const rounds = Math.max(1, Math.min(5, Math.floor(Number(a.rounds) || 1))), timeoutMs = Math.max(30000, Math.min(30 * 60000, Math.floor(Number(a.timeoutMs) || 5 * 60 * 1000)));
    this.stopHunt();
    const { c, dist, dir, entry } = await this.#hideChest(pos);
    let riddle = null, aiRiddle = false;
    if (a.ai !== false && this.aiRiddle) { try { const t = await this.aiRiddle('Write a two-line kid-friendly riddle hinting that treasure is about ' + dist + ' blocks to the ' + dir + '. No names.'); if (t) { riddle = clean(this.features.filterText(t), 160); aiRiddle = true; } } catch { /* use a built-in riddle */ } }
    if (!riddle) { riddle = 'Look ' + dir + ', about ' + dist + ' blocks away, on the surface where gold shines bright!'; }
    this.hunt = { player: p, chest: c, last: dist, lastBy: new Map(), startedAt: this.now(), found: false, round: 1, rounds, timeoutMs, scores: {}, finds: [] };
    await this.conn.command(say('🗺️ Treasure Master' + (rounds > 1 ? ' (chest 1 of ' + rounds + ')' : '') + ': ' + riddle, 'gold'));
    await this.conn.command('title @a actionbar ' + asciiJson({ text: 'Follow the flare! Warmer / colder hints are on.', color: 'yellow' }));
    clearInterval(this.huntTimer); this.huntTimer = setInterval(() => this.hint().catch(() => {}), 1500); this.huntTimer.unref?.();
    return { ok: true, label: 'Treasure Hunt', mode: aiRiddle ? 'ai_treasure_master' : 'free', riddle, distance: dist, direction: dir, rounds, timeoutSec: timeoutMs / 1000, undoId: entry.id, undoLabel: this.features.undoLabel(), message: 'A treasure chest is hidden ' + dist + ' blocks ' + dir + ' of ' + p + '. Hints say warmer or colder.' };
  }
  /** Warmer / colder: compares how far the hunter is now with last time. Finishes with fireworks when found. */
  async hint() {
    const h = this.hunt; if (!h || h.found) return { ok: true, active: false };
    if (this.hintBusy) return { ok: true, active: true, busy: true };
    this.hintBusy = true;
    try {
      if (this.now() - h.startedAt > h.timeoutMs) { const end = await this.endHunt('timeout'); return { ...end, ok: true, active: false, timedOut: true }; }
      // v0.9.3: gentle sparkle beacon over the chest + snappy 1.5s warmer/colder hints + 3-block chest-reach win radius.
      await this.conn.command('particle minecraft:end_rod ' + (h.chest.x + 0.5) + ' ' + (h.chest.y + 1.8) + ' ' + (h.chest.z + 0.5) + ' 0.25 1.2 0.25 0.02 10 force @a').catch(() => {});
      let best = null;
      for (const n of this.#hunters(h)) {
        let pos = null; try { pos = await this.conn.getPlayerPos(n); } catch { pos = null; } if (!pos) continue;
        const d = Math.round(Math.hypot(pos.x - h.chest.x, pos.z - h.chest.z)), dy = Math.abs(pos.y - h.chest.y);
        const reached = d <= 3 && dy <= 3;
        const prev = h.lastBy.has(n) ? h.lastBy.get(n) : (n === h.player ? h.last : d);
        const word = reached ? 'FOUND IT!' : d <= 5 ? 'RED HOT! (' + d + 'm)' : d < prev ? 'Warmer! (' + d + 'm)' : d > prev ? 'Colder... (' + d + 'm)' : 'Same (' + d + 'm)';
        const color = reached ? 'green' : d <= 5 ? 'red' : d < prev ? 'gold' : 'aqua';
        h.lastBy.set(n, d); if (n === h.player) h.last = d;
        await this.conn.command('title ' + n + ' actionbar ' + asciiJson({ text: '🧭 ' + word, color }));
        if (!best || (reached && !best.reached) || (reached === best.reached && d < best.d)) best = { n, d, dy, reached, word, pos };
      }
      if (!best) return { ok: true, active: true };
      const found = best.reached ? await this.#found(best.n, best.pos) : false;
      return { ok: true, active: !h.found, distance: best.d, hint: best.word, closest: best.n, round: h.round, rounds: h.rounds, scores: { ...h.scores }, ...(found ? { foundBy: best.n } : {}) };
    } finally { this.hintBusy = false; }
  }
  /** A hunter reached the chest: +1 for them, fireworks, then the next chest (or the end of the hunt). */
  async #found(n, pos) {
    const h = this.hunt; h.scores[n] = (h.scores[n] || 0) + 1; h.finds.push({ name: n, round: h.round, at: this.now() });
    for (const c of volleyCommands(n).slice(0, 3)) await this.conn.command(c);
    await this.conn.command('playsound minecraft:ui.toast.challenge_complete master @a');
    await this.conn.command(say('💰 ' + n + ' found treasure chest ' + h.round + (h.rounds > 1 ? ' of ' + h.rounds : '') + '!', 'gold'));
    this.emit('addon', { msg: '💰 ' + n + ' found treasure chest ' + h.round });
    if (h.round >= h.rounds) { await this.endHunt('found'); return true; }
    h.round++;
    const next = await this.#hideChest(pos); h.chest = next.c; h.last = next.dist; h.lastBy = new Map([[n, next.dist]]);
    await this.conn.command(say('🗺️ Treasure ' + h.round + ' of ' + h.rounds + ' is hidden about ' + next.dist + ' blocks ' + next.dir + ' of ' + n + '. Follow the flare!', 'yellow'));
    return true;
  }
  /** v0.9.2: ends the hunt and announces who found the most chests. */
  async endHunt(reason = 'stopped') {
    const h = this.hunt; this.stopHunt(); if (!h) return { ok: true, stopped: null };
    const already = h.done; h.done = true; h.found = true;
    const ranked = Object.entries(h.scores).sort((a, b) => b[1] - a[1]), top = ranked[0], tie = ranked.length > 1 && ranked[1][1] === top[1];
    const winner = top && !tie ? top[0] : null;
    if (!already) { try { await this.conn.command(say('🏁 Treasure Hunt: ' + (ranked.length ? ranked.map(([n, s]) => n + ' ' + s).join(', ') + (winner ? '. ' + winner + ' is the Treasure Champion!' : '. A tie: great hunting!') : 'no chests found this time. Try again!'), 'gold')); } catch { /* best effort */ } }
    return { ok: true, stopped: 'treasure_hunt', reason, rounds: h.rounds, found: h.finds.length, scores: { ...h.scores }, winner };
  }
  stopHunt() { clearInterval(this.huntTimer); this.huntTimer = null; }

  async wow(kind = 'chat_builds') {
    const w = WOW[kind]; if (!w) throw new ToolError('wow kinds: ' + WOW_KINDS.join(', '));
    const cmds = ['title @a subtitle ' + asciiJson({ text: w.sub, color: 'yellow' }), 'title @a title ' + asciiJson({ text: w.title, color: 'gold' }), 'playsound minecraft:' + w.sound + ' master @a',
      'execute at @a run particle minecraft:' + w.particle + ' ~ ~1.5 ~ 1 1 1 0.1 50', volleyCommands()[kind.length % VOLLEY.length]];
    for (const c of cmds) await this.conn.command(c);
    return { ok: true, kind, message: w.title + ' (title, sound, sparkles and a firework in-game)' };
  }
  /** Back to Last Build / Rescue Me: teleports the player safely on top of the last build. */
  async rescue(a = {}) {
    const p = this.#who(a), lb = this.features.lastBuild;
    if (!lb) { await this.conn.command('execute as ' + p + ' at @s run spreadplayers ~ ~ 0 3 false @s'); await this.conn.command('effect give ' + p + ' minecraft:slow_falling 10 0 true'); return { ok: true, to: 'safe ground nearby', message: 'No build yet, so ' + p + ' was popped onto safe ground nearby.' }; }
    const r = lb.region, tx = Math.floor((r.x1 + r.x2) / 2), tz = r.z1 - 2;
    await this.conn.command('effect give ' + p + ' minecraft:slow_falling 10 0 true');
    await this.conn.command('tp ' + p + ' ' + tx + ' ' + (r.y1 + 1) + ' ' + tz);
    await this.conn.command('playsound minecraft:entity.enderman.teleport master ' + p);
    return { ok: true, to: lb.label, message: p + ' is back at ' + lb.label + '.' };
  }
  async sunnyDay() { for (const c of ['time set day', 'weather clear', say('☀️ Sunny day!', 'yellow')]) await this.conn.command(c); return { ok: true, message: 'Sunny day: morning light and clear skies.' }; }
  stop() { this.stopHunt(); }
}
