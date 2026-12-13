// Capture the Wool (v0.9.1): a real, playable Red vs Blue loop for the "Capture the Wool" mini-game pack.
// What this file does, with plain vanilla commands over RCON (no mods, no plugins, no datapacks):
//   - builds two team bases 30 blocks apart (a coloured pad, a gold pedestal with the team's wool on top, lanterns
//     and a sign), with an Undo snapshot first, so Undo puts the land back exactly as it was;
//   - sets each player's spawnpoint on their own base, turns keepInventory ON for the game (and puts your old
//     setting back when the game ends) and turns friendly fire OFF for both teams;
//   - about once a second it checks who is carrying the OTHER team's wool. A pickup is announced in chat and the
//     carrier glows. Bring it back within 3 blocks of your own pedestal to score: +1 point, a firework and a title.
//     Lose it on the way and it goes straight back onto its pedestal;
//   - a "Capture the Wool" sidebar shows Red vs Blue, and it is removed (with the glowing) when the game ends.
// v0.9.2: the game-loop timer is unref()'d (it never keeps the app running on its own) and the pack text is honest:
// snowballs only give a playful knockback, nobody is "tagged out".
// AI buddy avatars count as players too, so 1 person + 1 AI buddy can play a real 1 v 1.
// What it never does: no network calls, no telemetry, no npm packages, no real damage changes beyond friendly fire.
import { clean } from './config.mjs';
import { Builder, box } from './blocks.mjs';
import { originFor } from './pro-modes.mjs';
const asciiJson = (o) => JSON.stringify(o).replace(/[^\x00-\x7F]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

export const CTW_OBJECTIVE = 'sab_ctw';
/** Blocks from the middle to each team's pedestal (so the bases are 30 blocks apart). */
export const BASE_GAP = 15;
/** How close (in blocks) a carrier must be to their own pedestal to score. */
export const HOME_RADIUS = 3;
export const CTW_TEAMS = {
  red: { name: 'Red', wool: 'red_wool', pad: 'red_concrete', color: 'red', rgb: [16711680, 16753920] },
  blue: { name: 'Blue', wool: 'blue_wool', pad: 'blue_concrete', color: 'blue', rgb: [255, 65535] },
};
export const otherTeam = (t) => (t === 'red' ? 'blue' : 'red');
const NAME_RE = /^\.?[A-Za-z0-9_]{1,16}$/;
const say = (text, color = 'gold') => 'tellraw @a ' + asciiJson({ text: clean(text, 160), color });
const rocket = (colors) => '{LifeTime:25,FireworksItem:{id:"firework_rocket",count:1,components:{"minecraft:fireworks":{explosions:[{shape:"large_ball",colors:[I;' + colors.join(',') + '],has_twinkle:true}],flight_duration:1}}}}';

/** Where everything goes for a game centred on o (pure, for tests). The pedestal sits at y, the wool at y + 1. */
export function ctwLayout(o) {
  const base = (dx) => ({ x: o.x + dx, y: o.y, z: o.z, spawn: { x: o.x + dx, y: o.y, z: o.z - 2 }, wool: { x: o.x + dx, y: o.y + 1, z: o.z } });
  return { red: base(-BASE_GAP), blue: base(BASE_GAP), bounds: box(o.x - BASE_GAP - 3, o.y - 1, o.z - 3, o.x + BASE_GAP + 3, o.y + 3, o.z + 3) };
}
/** The command that asks "is this player carrying that wool?" ("Test passed" = yes). */
export const carryingCmd = (name, wool) => 'execute if entity @a[name=' + name + ',nbt={Inventory:[{id:"minecraft:' + wool + '"}]}]';
/** The command that asks "is this player within HOME_RADIUS of that pedestal?". */
export const atHomeCmd = (name, b) => 'execute if entity @a[name=' + name + ',x=' + b.x + ',y=' + b.y + ',z=' + b.z + ',distance=..' + HOME_RADIUS + ']';
const passed = (out) => /test passed/i.test(String(out));

export class CaptureTheWool {
  constructor({ conn, features, emit = () => {}, now = () => Date.now(), pollMs = 1000 }) {
    Object.assign(this, { conn, features, emit, now, pollMs }); this.state = null; this.timer = null; this.busy = false;
  }
  get active() { return !!this.state; }
  async #cmd(c) { try { return String(await this.conn.command(c)); } catch { return ''; } }
  teamOf(name) { const t = this.state?.teams || {}; return Object.keys(CTW_TEAMS).find((k) => (t[k] || []).includes(name)) || null; }

  /** Builds both bases and starts the game loop. teams = { red: [names], blue: [names] } (from the mini-game pack). */
  async start({ teams = {}, near, x, y, z } = {}) {
    if (this.state) await this.stop('replaced');
    const o = await originFor(this.features, this.conn, { near, x, y, z }, 0);
    const L = ctwLayout(o);
    const entry = await this.features.snapshotInto('Capture the Wool bases', 'arena', L.bounds);
    const b = new Builder(this.conn); b.filter = (t) => this.features.filterText(t);
    for (const k of Object.keys(CTW_TEAMS)) {
      const T = CTW_TEAMS[k], p = L[k];
      await b.fill(box(p.x - 2, p.y - 1, p.z - 2, p.x + 2, p.y - 1, p.z + 2), T.pad);
      await b.fill(box(p.x - 2, p.y, p.z - 2, p.x + 2, p.y + 3, p.z + 2), 'air');
      await b.set(p.x, p.y, p.z, 'gold_block'); await b.set(p.wool.x, p.wool.y, p.wool.z, T.wool);
      for (const [lx, lz] of [[p.x - 2, p.z - 2], [p.x + 2, p.z - 2], [p.x - 2, p.z + 2], [p.x + 2, p.z + 2]]) await b.set(lx, p.y, lz, 'lantern');
      await b.sign(p.x, p.y, p.z + 2, [T.name.toUpperCase() + ' BASE', 'Bring the ' + CTW_TEAMS[otherTeam(k)].name, 'wool here', 'to score!'], 0);
    }
    // keepInventory ON for the game; your own setting comes back when it ends.
    const kiOut = await this.#cmd('gamerule keepInventory');
    const prevKeepInventory = /\btrue\b/i.test(kiOut) ? true : /\bfalse\b/i.test(kiOut) ? false : null;
    await b.cmd('gamerule keepInventory true');
    const clean2 = {};
    for (const k of Object.keys(CTW_TEAMS)) {
      clean2[k] = (teams[k] || []).filter((n) => NAME_RE.test(n));
      await b.cmd('team modify sab_' + k + ' friendlyFire false');
      for (const n of clean2[k]) await b.cmd('spawnpoint ' + n + ' ' + L[k].spawn.x + ' ' + L[k].spawn.y + ' ' + L[k].spawn.z);
    }
    await b.cmd('scoreboard objectives add ' + CTW_OBJECTIVE + ' dummy ' + asciiJson({ text: 'Capture the Wool', color: 'gold', bold: true }));
    await b.cmd('scoreboard objectives setdisplay sidebar ' + CTW_OBJECTIVE);
    await b.cmd('scoreboard players set Red ' + CTW_OBJECTIVE + ' 0'); await b.cmd('scoreboard players set Blue ' + CTW_OBJECTIVE + ' 0');
    this.state = { origin: o, bases: { red: L.red, blue: L.blue }, teams: clean2, score: { red: 0, blue: 0 }, carriers: new Map(), captures: [], prevKeepInventory, startedAt: this.now(), undoId: entry.id };
    await this.#cmd(say('🐑 Capture the Wool! Grab the other team\'s wool from its gold pedestal and bring it home to score.', 'gold'));
    if (this.pollMs > 0) { this.timer = setInterval(() => { this.tick().catch(() => {}); }, this.pollMs); this.timer.unref(); }
    this.emit('addon', { msg: '🐑 Capture the Wool bases built (Red vs Blue)' });
    const st = b.stats();
    return { ok: st.errors.length === 0, arena: 'capture_the_wool', label: 'Capture the Wool bases', bases: this.state.bases, keepInventory: true, prevKeepInventory, friendlyFire: false, homeRadius: HOME_RADIUS,
      undoId: entry.id, undoLabel: this.features.undoLabel(), ...st, message: 'Built Red and Blue bases ' + (BASE_GAP * 2) + ' blocks apart with wool pedestals. Spawnpoints set, keepInventory on, friendly fire off.' };
  }

  /** One check of every player (called about once a second while a game runs). */
  async tick() {
    const s = this.state; if (!s || this.busy) return { ok: true, active: !!s };
    this.busy = true;
    try {
      for (const k of Object.keys(CTW_TEAMS)) for (const n of s.teams[k] || []) {
        if (this.state !== s) break;
        const enemy = otherTeam(k), wool = CTW_TEAMS[enemy].wool;
        const holding = passed(await this.#cmd(carryingCmd(n, wool)));
        if (s.carriers.has(n)) {
          if (!holding) await this.dropped(n);
          else if (passed(await this.#cmd(atHomeCmd(n, s.bases[k])))) await this.capture(n);
        } else if (holding) await this.pickup(n);
      }
    } finally { this.busy = false; }
    return { ok: true, active: !!this.state, score: { ...s.score }, carriers: Object.fromEntries(s.carriers) };
  }
  /** A player just picked up the other team's wool: tell everyone and make the carrier glow. */
  async pickup(name) {
    const s = this.state, team = this.teamOf(name); if (!s || !team || s.carriers.has(name)) return null;
    const enemy = otherTeam(team); s.carriers.set(name, enemy);
    await this.#cmd(say('⚑ ' + name + ' grabbed the ' + CTW_TEAMS[enemy].name + ' wool! Stop them!', CTW_TEAMS[enemy].color));
    await this.#cmd('effect give ' + name + ' minecraft:glowing 600 0 true');
    await this.#cmd('playsound minecraft:block.note_block.bell master @a');
    this.emit('addon', { msg: '⚑ ' + name + ' has the ' + CTW_TEAMS[enemy].name + ' wool' });
    return { carrier: name, wool: enemy };
  }
  /** The carrier lost the wool on the way: it goes back onto its pedestal. */
  async dropped(name) {
    const s = this.state, wool = s?.carriers.get(name); if (!wool) return null;
    s.carriers.delete(name);
    await this.#cmd('effect clear ' + name + ' minecraft:glowing');
    await this.#cmd('kill @e[type=item,nbt={Item:{id:"minecraft:' + CTW_TEAMS[wool].wool + '"}}]');
    await this.#resetWool(wool);
    await this.#cmd(say('↩ The ' + CTW_TEAMS[wool].name + ' wool went back to its pedestal.', CTW_TEAMS[wool].color));
    return { dropped: name, wool };
  }
  /** The carrier made it home: +1 point, fireworks, a title, and the wool goes back on its pedestal. */
  async capture(name) {
    const s = this.state, team = this.teamOf(name), wool = s?.carriers.get(name); if (!s || !team || !wool) return null;
    s.carriers.delete(name); s.score[team]++;
    s.captures.push({ by: name, team, at: this.now() });
    const T = CTW_TEAMS[team], home = s.bases[team];
    await this.#cmd('scoreboard players add ' + T.name + ' ' + CTW_OBJECTIVE + ' 1');
    await this.#cmd('clear ' + name + ' minecraft:' + CTW_TEAMS[wool].wool);
    await this.#cmd('effect clear ' + name + ' minecraft:glowing');
    await this.#resetWool(wool);
    for (const [dx, dz] of [[-2, -2], [2, 2], [0, 3]]) await this.#cmd('summon minecraft:firework_rocket ' + (home.x + dx) + ' ' + (home.y + 2) + ' ' + (home.z + dz) + ' ' + rocket(T.rgb));
    await this.#cmd('title @a subtitle ' + asciiJson({ text: name + ' captured the ' + CTW_TEAMS[wool].name + ' wool! Red ' + s.score.red + ' - Blue ' + s.score.blue, color: 'yellow' }));
    await this.#cmd('title @a title ' + asciiJson({ text: T.name + ' scores!', color: T.color }));
    await this.#cmd('playsound minecraft:ui.toast.challenge_complete master @a');
    this.emit('addon', { msg: '🏆 ' + name + ' scored for ' + T.name + ' (Red ' + s.score.red + ' - Blue ' + s.score.blue + ')' });
    return { scored: name, team, score: { ...s.score } };
  }
  async #resetWool(team) { const w = this.state?.bases[team]?.wool; if (w) await this.#cmd('setblock ' + w.x + ' ' + w.y + ' ' + w.z + ' minecraft:' + CTW_TEAMS[team].wool); }
  winner() { const s = this.state; if (!s) return null; return s.score.red === s.score.blue ? 'draw' : s.score.red > s.score.blue ? 'red' : 'blue'; }
  view() { const s = this.state; return s ? { active: true, score: { ...s.score }, carriers: Object.fromEntries(s.carriers), bases: s.bases, teams: s.teams, captures: s.captures.length } : { active: false }; }

  /** Ends the game: final score, glowing off, keepInventory back to how it was, sidebar removed. */
  async stop(reason = 'stopped') {
    clearInterval(this.timer); this.timer = null;
    const s = this.state; if (!s) return { ok: true, stopped: null };
    const winner = this.winner(); this.state = null;
    for (const n of s.carriers.keys()) await this.#cmd('effect clear ' + n + ' minecraft:glowing');
    if (s.prevKeepInventory !== null && s.prevKeepInventory !== true) await this.#cmd('gamerule keepInventory ' + s.prevKeepInventory);
    await this.#cmd('scoreboard objectives remove ' + CTW_OBJECTIVE);
    await this.#cmd(say('🏁 Capture the Wool: Red ' + s.score.red + ' - Blue ' + s.score.blue + (winner === 'draw' ? '. It\'s a draw!' : '. ' + CTW_TEAMS[winner].name + ' wins!'), 'gold'));
    return { ok: true, stopped: 'capture_the_wool', reason, score: s.score, winner, keepInventoryRestored: s.prevKeepInventory };
  }
}
