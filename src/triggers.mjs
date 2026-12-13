// Zero-Credit Instant Triggers: a local command table. These NEVER call an AI model (aiCalls is always 0).
// Commands target Java Edition 1.21+ syntax. Edit the table below for older versions.
import { clean } from './config.mjs';
import { volleyCommands } from './arenas.mjs';
const asciiJson = (o) => JSON.stringify(o).replace(/[^\x00-\x7F]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

const say = (text, color = 'gold') => 'tellraw @a ' + JSON.stringify({ text, color });
const FIREWORK = 'summon firework_rocket ~ ~1 ~ {LifeTime:20,FireworksItem:{id:"firework_rocket",count:1,components:{"minecraft:fireworks":{explosions:[{shape:"large_ball",colors:[I;16711680,16776960,65280],fade_colors:[I;255]}],flight_duration:1}}}}';

export const TRIGGERS = {
  creeper: {
    label: 'Surprise Creeper', emoji: '💥', unsafe: true, pgSwap: 'pg_confetti', aliases: ['boom'],
    commands: () => ['execute at @r run summon creeper ~3 ~ ~3 {Fuse:30,ExplosionRadius:1b}', say('Psssst... did you hear that?', 'green')],
  },
  loot_drop: {
    label: 'Loot Drop', emoji: '💎', aliases: ['loot', 'drop'],
    commands: () => ['execute at @a run summon item ~ ~2 ~ {Item:{id:"minecraft:diamond",count:2}}', 'execute at @a run summon item ~1 ~2 ~ {Item:{id:"minecraft:golden_apple",count:1}}', say('Loot has dropped from the sky!')],
  },
  fireworks: {
    label: 'Fireworks', emoji: '🎆', aliases: ['firework'],
    // v0.9.0: a staggered 6-rocket multi-colour volley (was 1 rocket).
    commands: () => [...volleyCommands('@a'), 'playsound minecraft:entity.firework_rocket.launch master @a', say('Fireworks!', 'light_purple')],
  },
  rain: { label: 'Make it Rain', emoji: '🌧️', commands: () => ['weather rain 600', say('It is raining.', 'aqua')] },
  clear_weather: { label: 'Clear Weather', emoji: '🌤️', aliases: ['clear', 'sun'], commands: () => ['weather clear', say('The skies clear up.', 'yellow')] },
  night: {
    label: 'Nightfall', emoji: '🌙', unsafe: true, aliases: ['dark'],
    commands: () => ['time set night', say('Night falls...', 'dark_blue')],
    pgCommands: () => ['time set 12000', say('A pretty sunset...', 'gold')],
  },
  day: { label: 'Sunrise', emoji: '☀️', aliases: ['sunrise'], commands: () => ['time set day', say('Good morning, builders!', 'yellow')] },
  speed_boost: { label: 'Speed Boost', emoji: '⚡', aliases: ['speed'], commands: () => ['effect give @a minecraft:speed 30 1 true', say('Zoom! Speed boost for 30 seconds.', 'aqua')] },
  // v0.8.1: the "disguise" is a sparkly glow + confetti. It NEVER touches anyone's helmet or inventory, so an
  // enchanted helmet can't be lost.
  skin_swap: {
    label: 'Costume Sparkle (Disguise)', emoji: '🎃', aliases: ['disguise'],
    commands: () => ['effect give @a minecraft:glowing 30 0 true', 'execute at @a run particle minecraft:happy_villager ~ ~2 ~ 0.5 0.5 0.5 0.1 30', say('Surprise costume sparkle! Everyone is glowing for 30 seconds.', 'gold')],
  },
  skin_reset: { label: 'Costume Sparkle Off', emoji: '🧢', commands: () => ['effect clear @a minecraft:glowing', say('Sparkles off.', 'gray')] },
  fort_timer: {
    label: 'Fort Timer (5 min)', emoji: '🏰', aliases: ['fort'],
    commands: () => ['title @a title ' + asciiJson({ text: 'Build a fort!', color: 'red' }), say('You have 5 minutes to build a fort. Go go go!', 'red')],
    challenge: { label: 'Build a fort!', seconds: 300 },
  },
  heal_all: { label: 'Heal Everyone', emoji: '❤️', aliases: ['heal'], commands: () => ['effect give @a minecraft:instant_health 1 2 true', 'effect give @a minecraft:saturation 5 5 true', say('Everyone is healed and fed.', 'red')] },
  pg_confetti: {
    label: 'Confetti Party', emoji: '🎉', aliases: ['confetti'],
    commands: () => ['execute at @a run particle minecraft:happy_villager ~ ~1 ~ 1 1 1 0.1 40', 'playsound minecraft:entity.player.levelup master @a', say('Confetti party!', 'light_purple')],
  },
};

const ALIASES = new Map();
for (const [id, t] of Object.entries(TRIGGERS)) { ALIASES.set(id, id); for (const a of t.aliases || []) ALIASES.set(a, id); }

export function resolveTrigger(name) {
  return ALIASES.get(String(name || '').trim().toLowerCase().replace(/[\s-]+/g, '_')) || null;
}

export class Triggers {
  constructor({ conn, isPg = () => true, onRun = () => {}, filterText = (t) => t }) { Object.assign(this, { conn, isPg, onRun, filterText }); }

  list() {
    return Object.entries(TRIGGERS).map(([id, t]) => ({ id, label: t.label, emoji: t.emoji, pgSwapsTo: this.isPg() && t.unsafe ? (t.pgSwap || id + ' (softer version)') : null, unsafe: !!t.unsafe }));
  }

  /** Runs a trigger locally via RCON. Zero AI calls. Returns timing in ms. */
  async run(name, { by = 'Someone' } = {}) {
    const requested = resolveTrigger(name);
    if (!requested) return { ok: false, error: 'Unknown trigger "' + clean(name, 30) + '". Try: ' + Object.keys(TRIGGERS).join(', '), aiCalls: 0 };
    const pg = !!this.isPg();
    let id = requested, def = TRIGGERS[id], swapped = false, cmds;
    if (pg && def.unsafe) {
      swapped = true;
      if (def.pgSwap) { id = def.pgSwap; def = TRIGGERS[id]; cmds = def.commands(); } else cmds = def.pgCommands();
    } else cmds = def.commands();
    const t0 = performance.now();
    const results = [];
    for (const c of cmds) results.push(await this.conn.command(c));
    const ms = Math.round((performance.now() - t0) * 100) / 100;
    const who = this.filterText(clean(by, 24)) || 'Someone'; // PG filter on viewer names too
    const res = {
      ok: true, requested, ran: id, label: def.label, emoji: def.emoji, swapped, pgSafe: pg, by: who, commands: cmds.length, ms, aiCalls: 0,
      message: who + ' triggered ' + def.label + '!' + (swapped ? ' (PG-Safe swapped in a friendlier version of ' + TRIGGERS[requested].label + ')' : ''),
      challenge: def.challenge || null,
      results: results.map((r) => String(r).slice(0, 120)),
    };
    this.onRun(res);
    return res;
  }
}
