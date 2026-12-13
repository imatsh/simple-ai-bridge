// Mini-game backend referees (v0.9.2): small, plain checks that run the rules so an AI never has to.
// What this file does, with plain vanilla commands over RCON (no mods, no plugins, no datapacks):
//   - Parkour Sprint: about once a second it checks who is standing on the emerald Finish Pad. The first one in is the
//     winner (name + time in chat, a title and a fireworks volley); everyone else who finishes gets their place and time.
//   - Floor Is Lava: after a short grace period it checks each player inside the arena. Feet down on the glowing
//     orange floor (the pretend lava) = "<player> touched the lava!" and they are out. It keeps a survivors list and
//     cheers the last one standing.
//   - Team Build-Off: at the end it counts who is standing on the Red and Blue voting pads (your own team's pad does
//     not count) and announces the winner with fireworks.
//   - Zombie Wave Defense: a clear heads-up when PG-Safe is on (zombies come as tiny bouncy slimes) or the world is on
//     Peaceful, keepInventory on for the game (your own setting comes back), and on Stop or Victory it clears the
//     leftover game mobs, sets the time to day and fires victory fireworks when all waves are survived.
// Why: a small local AI (for example Ollama) can spend its few tokens on playing and chatting, not on polling rules.
// Every timer is unref()'d and stopped on Stop, so nothing keeps running after a game.
// What it never does: no network calls, no telemetry, no npm packages, no real lava, no damage changes.
import { clean } from './config.mjs';
import { volleyCommands } from './arenas.mjs';

/** Floor Is Lava: seconds of grace before the floor counts. */
export const LAVA_GRACE_MS = 10000;
const asciiJson = (o) => JSON.stringify(o).replace(/[^\x00-\x7F]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
const say = (text, color = 'gold') => 'tellraw @a ' + asciiJson({ text: clean(text, 160), color });
const title = (t, color = 'gold') => 'title @a title ' + asciiJson({ text: clean(t, 60), color });
const subtitle = (t, color = 'yellow') => 'title @a subtitle ' + asciiJson({ text: clean(t, 80), color });
const NAME_RE = /^\.?[A-Za-z0-9_]{1,16}$/;
const PLACES = ['1st', '2nd', '3rd'];
const place = (n) => PLACES[n - 1] || n + 'th';

/** True when a position (whole blocks, feet) is standing on the 3 x 3 emerald finish pad. */
export function onFinishPad(pos, f) {
  return !!pos && pos.x >= f.x1 && pos.x <= f.x2 && pos.z >= f.z1 && pos.z <= f.z2 && pos.y >= f.standY && pos.y <= f.standY + 1;
}
/** True when a position is inside an x/z area (any height). */
export const insideXZ = (pos, a) => !!pos && pos.x >= a.x1 && pos.x <= a.x2 && pos.z >= a.z1 && pos.z <= a.z2;
/** Floor Is Lava: inside the arena with feet at (or below) the pretend-lava floor. */
export const touchedLava = (pos, arena) => insideXZ(pos, arena) && pos.y <= arena.lavaFeetY;
/** Team Build-Off: inside a voting pad (feet on it or one block above). */
export const onPad = (pos, p) => insideXZ(pos, p) && pos.y >= p.standY && pos.y <= p.standY + 1;
/** Seconds with one decimal, e.g. 42.3. */
export const secs = (ms) => Math.round(Math.max(0, ms) / 100) / 10;

export class Referees {
  constructor({ conn, features, emit = () => {}, now = () => Date.now(), players = () => [], pollMs = 1000 }) {
    Object.assign(this, { conn, features, emit, now, players, pollMs }); this.game = null; this.timer = null; this.busy = false;
  }
  async #cmd(c) { try { return String(await this.conn.command(c)); } catch { return ''; } }
  async #pos(n) { try { return await this.conn.getPlayerPos(n); } catch { return null; } }
  #names() { return (this.players() || []).filter((n) => NAME_RE.test(n)); }
  #loop() {
    clearInterval(this.timer); this.timer = null;
    if (this.pollMs > 0) { this.timer = setInterval(() => { this.tick().catch(() => {}); }, this.pollMs); this.timer.unref(); }
  }
  get active() { return this.game ? this.game.kind : null; }
  view() {
    const g = this.game; if (!g) return { active: false };
    const base = { active: true, kind: g.kind, startedAt: g.startedAt };
    if (g.kind === 'parkour') return { ...base, finishers: g.finishers.map((f) => ({ ...f })), winner: g.finishers[0]?.name || null };
    if (g.kind === 'lava') return { ...base, out: [...g.out], survivors: this.#names().filter((n) => !g.out.includes(n)), graceEndsAt: g.startedAt + g.graceMs, lavaFeetY: g.arena.lavaFeetY, islands: (g.arena.islands || []).map((i) => ({ ...i })) };
    if (g.kind === 'buildoff') return { ...base, theme: g.theme, votes: g.votes || null, pads: g.arena.pads || null, votePads: g.arena.votePads || null };
    if (g.kind === 'zombies') return { ...base, pgSlimes: g.pgSlimes, peaceful: g.peaceful, keepInventory: true };
    return base;
  }

  // ---------------------------------------------------------------- Parkour Sprint
  startParkour(course) {
    this.game = { kind: 'parkour', finish: course.finish, startedAt: this.now(), finishers: [] }; this.#loop();
    return { referee: 'parkour', finishPad: { x1: course.finish.x1, x2: course.finish.x2, z1: course.finish.z1, z2: course.finish.z2, standY: course.finish.standY }, pollMs: this.pollMs };
  }
  async #tickParkour(g) {
    for (const n of this.#names()) {
      if (this.game !== g || g.finishers.some((f) => f.name === n)) continue;
      if (!onFinishPad(await this.#pos(n), g.finish)) continue;
      const t = secs(this.now() - g.startedAt), rank = g.finishers.length + 1;
      g.finishers.push({ name: n, seconds: t, place: rank });
      if (rank === 1) {
        await this.#cmd(subtitle('Finished in ' + t + ' seconds')); await this.#cmd(title(n + ' wins Parkour Sprint!', 'green'));
        await this.#cmd(say('🏆 ' + n + ' reached the Emerald Finish Pad first in ' + t + ' seconds!', 'green'));
        for (const c of volleyCommands(n)) await this.#cmd(c);
        await this.#cmd('playsound minecraft:ui.toast.challenge_complete master @a');
      } else { await this.#cmd(say('🏁 ' + n + ' finished ' + place(rank) + ' in ' + t + ' seconds!', 'aqua')); await this.#cmd('playsound minecraft:entity.player.levelup master @a'); }
      this.emit('addon', { msg: '🏁 Parkour: ' + n + ' finished ' + place(rank) + ' (' + t + 's)' });
    }
  }

  // ---------------------------------------------------------------- Floor Is Lava
  startLava(arena, { graceMs = LAVA_GRACE_MS } = {}) {
    this.game = { kind: 'lava', arena, graceMs, startedAt: this.now(), out: [], lastAnnounced: false }; this.#loop();
    return { referee: 'floor_is_lava', graceSec: graceMs / 1000, lavaFeetY: arena.lavaFeetY, islands: (arena.islands || []).map((i) => ({ ...i })), pollMs: this.pollMs };
  }
  async #tickLava(g) {
    if (this.now() - g.startedAt < g.graceMs) return;
    const names = this.#names();
    for (const n of names) {
      if (this.game !== g || g.out.includes(n)) continue;
      if (!touchedLava(await this.#pos(n), g.arena)) continue;
      g.out.push(n);
      await this.#cmd(say('🔥 ' + n + ' touched the lava! (pretend lava: no harm done)', 'red'));
      await this.#cmd('title ' + n + ' actionbar ' + asciiJson({ text: 'You touched the lava! Cheer on the others.', color: 'red' }));
      await this.#cmd('playsound minecraft:block.fire.extinguish master @a');
      this.emit('addon', { msg: '🔥 ' + n + ' touched the lava' });
    }
    const left = names.filter((n) => !g.out.includes(n));
    if (names.length > 1 && left.length === 1 && !g.lastAnnounced) {
      g.lastAnnounced = true; await this.#cmd(title(left[0] + ' is the Lava Legend!', 'gold'));
      for (const c of volleyCommands(left[0]).slice(0, 3)) await this.#cmd(c);
    }
  }

  // ---------------------------------------------------------------- Team Build-Off
  startBuildOff(arena, { teams = {} } = {}) {
    this.game = { kind: 'buildoff', arena, theme: arena.theme, teams, startedAt: this.now(), votes: null };
    return { referee: 'team_build_off', theme: arena.theme, votePads: arena.votePads };
  }
  /** Counts who stands on each voting pad right now. Your own team's pad does not count. Announces the winner. */
  async countVotes() {
    const g = this.game; if (!g || g.kind !== 'buildoff') return { ok: false, error: 'No Team Build-Off is running.' };
    const votes = { red: 0, blue: 0 }, voters = { red: [], blue: [] }, ignored = [];
    for (const n of this.#names()) {
      const pos = await this.#pos(n);
      for (const side of ['red', 'blue']) {
        if (!onPad(pos, g.arena.votePads[side])) continue;
        if ((g.teams[side] || []).includes(n)) { ignored.push(n); continue; }
        votes[side]++; voters[side].push(n);
      }
    }
    const winner = votes.red === votes.blue ? 'tie' : votes.red > votes.blue ? 'red' : 'blue';
    g.votes = { ...votes, winner };
    const line = 'Votes: Red ' + votes.red + ' - Blue ' + votes.blue + '. ';
    if (winner === 'tie') { await this.#cmd(subtitle(line + 'Both builds win!')); await this.#cmd(title('It\'s a tie!', 'yellow')); }
    else { const T = winner === 'red' ? 'Red' : 'Blue'; await this.#cmd(subtitle(line + 'Theme: ' + g.theme)); await this.#cmd(title(T + ' team wins the Build-Off!', winner)); }
    await this.#cmd(say('🗳️ Team Build-Off ' + line + (winner === 'tie' ? 'It\'s a tie: both builds win!' : (winner === 'red' ? 'Red' : 'Blue') + ' wins!'), 'gold'));
    for (const side of winner === 'tie' ? ['red', 'blue'] : [winner]) {
      const p = g.arena.padCentres[side];
      for (const [dx, dz] of [[-3, -3], [3, 3], [0, 0]]) await this.#cmd('summon minecraft:firework_rocket ' + (p.x + dx) + ' ' + (p.y + 3) + ' ' + (p.z + dz) + ' {LifeTime:25,FireworksItem:{id:"firework_rocket",count:1,components:{"minecraft:fireworks":{explosions:[{shape:"large_ball",colors:[I;' + (side === 'red' ? '16711680,16753920' : '255,65535') + '],has_twinkle:true}],flight_duration:1}}}}');
    }
    await this.#cmd('playsound minecraft:ui.toast.challenge_complete master @a');
    this.emit('addon', { msg: '🗳️ Build-Off votes: Red ' + votes.red + ' - Blue ' + votes.blue });
    return { ok: true, votes, voters, ignoredOwnTeam: ignored, winner, theme: g.theme };
  }

  // ---------------------------------------------------------------- Zombie Wave Defense
  async startZombies(fort = {}) {
    const pgSlimes = !!this.features.pg;
    const d = await this.#cmd('difficulty'); const peaceful = /peaceful/i.test(d);
    const ki = await this.#cmd('gamerule keepInventory');
    const prevKeepInventory = /\btrue\b/i.test(ki) ? true : /\bfalse\b/i.test(ki) ? false : null;
    await this.#cmd('gamerule keepInventory true');
    this.game = { kind: 'zombies', fort, pgSlimes, peaceful, prevKeepInventory, startedAt: this.now() };
    const notices = [];
    if (pgSlimes) notices.push('PG-Safe is ON, so the zombies will spawn as tiny bouncy slimes (they do no damage).');
    if (peaceful) notices.push('Heads up: this world is on Peaceful, so Minecraft removes zombies straight away. Switch the world to Easy to play the waves.');
    for (const n of notices) await this.#cmd(say('⚠️ ' + n, 'yellow'));
    await this.#cmd(say('🛡️ Nobody loses their stuff this game (keepInventory is on). Stay inside the fort!', 'aqua'));
    return { referee: 'zombie_wave_defense', pgSlimes, peaceful, notices, keepInventory: true, prevKeepInventory };
  }

  async tick() {
    const g = this.game; if (!g || this.busy) return { ok: true, active: !!g };
    this.busy = true;
    try { if (g.kind === 'parkour') await this.#tickParkour(g); else if (g.kind === 'lava') await this.#tickLava(g); }
    finally { this.busy = false; }
    return { ok: true, ...this.view() };
  }

  /** Ends the current referee. reason "finished" = the game ran its full time (Build-Off counts votes, Zombies = victory). */
  async stop(reason = 'stopped') {
    clearInterval(this.timer); this.timer = null;
    const g = this.game; if (!g) return { ok: true, stopped: null };
    let result = { ok: true, stopped: g.kind, reason };
    if (g.kind === 'parkour') {
      const w = g.finishers[0];
      await this.#cmd(say(w ? '🏁 Parkour Sprint: ' + g.finishers.map((f) => f.place + '. ' + f.name + ' (' + f.seconds + 's)').join(', ') : '🏁 Parkour Sprint: nobody reached the Emerald Finish Pad this time. Try again!', 'gold'));
      result = { ...result, winner: w ? w.name : null, finishers: g.finishers };
    } else if (g.kind === 'lava') {
      const survivors = this.#names().filter((n) => !g.out.includes(n));
      await this.#cmd(say('🌋 Floor Is Lava: ' + (survivors.length ? 'Lava Legends: ' + survivors.join(', ') + '!' : 'everyone touched the lava. Rematch?'), 'gold'));
      result = { ...result, out: g.out, survivors };
    } else if (g.kind === 'buildoff') {
      const v = reason === 'finished' && !g.votes ? await this.countVotes() : null;
      result = { ...result, theme: g.theme, votes: g.votes, ...(v ? { voters: v.voters } : {}) };
    } else if (g.kind === 'zombies') {
      await this.#cmd('kill @e[tag=sab_addon,type=!player]');
      await this.#cmd('time set day');
      if (g.prevKeepInventory === false) await this.#cmd('gamerule keepInventory false');
      const victory = reason === 'finished';
      if (victory) {
        await this.#cmd(subtitle('The fort held until sunrise')); await this.#cmd(title('All waves survived!', 'green'));
        for (const c of volleyCommands()) await this.#cmd(c);
        await this.#cmd('playsound minecraft:ui.toast.challenge_complete master @a');
      }
      result = { ...result, victory, mobsCleared: true, timeSetDay: true, keepInventoryRestored: g.prevKeepInventory };
    }
    this.game = null;
    return result;
  }
}
