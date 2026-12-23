// Stage 1 Fun & Safety modules: PG filter, players/bots/guests, builds with undo, Adopt-a-Pet, harmless pranks,
// world memory ("Previously On..."), the Portable World Notebook, the Boredom Detector, Secret Agenda, Hype Train
// and Real-World Weather Sync.
// Undo (v0.8.1): every snapshot gets its own parking slot (an active undo slot is never overwritten), an undo entry is
// only removed after the restore really worked, and a failed fill / clone is reported as ok: false.
// World memory lives in data/world-memory.json on this computer only (delete the data folder = clean wipe).
// What it never does: no telemetry, no npm packages. The only outside call is the optional weather lookup.
import { clean, snbtStr, JsonStore, ToolError, stripMcCodes, strictNumber } from './config.mjs';
import { signCommand } from './signs.mjs';
import { extraBlockAllowed } from './extra-blocks.mjs';
import { splitFillCommand, FILL_LIMIT } from './blocks.mjs';
/** v0.9.0: a player who vanishes for less than this (an RCON blip, a quick relog) is not welcomed again. */
export const WELCOME_GRACE_MS = 5 * 60 * 1000;

const say = (text, color = 'gold') => 'tellraw @a ' + JSON.stringify({ text: stripMcCodes(text), color });
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const MAX_HISTORY = 40;
export const MAX_NOTES = 50;
export const MIN_Y = -64, MAX_Y = 319;
// A Minecraft reply that means a world edit did NOT happen (fill / clone / setblock).
export const FAILED_EDIT = /Could not|cannot overlap|not loaded|Unknown|Incorrect|outside|out of the world|too big|Too many|Expected|Invalid|No entity|not connected/i;

// ---- PG / Sponsor-Safe word + block lists ----
const BAD_WORDS = ['kill', 'blood', 'gore', 'murder', 'suicide', 'die', 'dead', 'death', 'damn', 'hell', 'shit', 'fuck', 'bitch', 'sex', 'nazi', 'drug'];
const BAD_RE = new RegExp('\\b(' + BAD_WORDS.join('|') + ')(s|d|ed|er|ers|ing)?\\b', 'gi');
// v0.8.3: PG-Safe is now an ALLOWLIST (KIDS_SAFE_BLOCKS below): only ordinary building and decoration blocks can be
// placed while PG-Safe is on, so anything new or unusual (portals, spawners, traps, admin blocks...) is blocked by
// default. PG_BLOCKED_BLOCKS stays as a list of well-known examples that are ALWAYS refused, even if a pattern below
// would match them.
export const PG_BLOCKED_BLOCKS = new Set(['tnt', 'lava', 'fire', 'soul_fire', 'magma_block', 'wither_skeleton_skull', 'skeleton_skull', 'zombie_head', 'creeper_head', 'cobweb', 'bedrock',
  'command_block', 'repeating_command_block', 'chain_command_block', 'structure_block', 'structure_void', 'jigsaw', 'barrier', 'light',
  'player_head', 'dragon_head', 'piglin_head', 'player_wall_head', 'dragon_wall_head', 'zombie_wall_head', 'creeper_wall_head', 'piglin_wall_head', 'skeleton_wall_skull', 'wither_skeleton_wall_skull',
  'respawn_anchor', 'lava_cauldron',
  // v0.8.3 additions (all also outside the allowlist): portals / teleporting, spawners and infested blocks, operator
  // test blocks, traps and things that hurt, plus sculk alarms, vaults and moving pistons.
  'end_portal', 'end_portal_frame', 'end_gateway', 'nether_portal', 'dragon_egg', 'spawner', 'trial_spawner', 'vault', 'test_block', 'test_instance_block',
  'infested_stone', 'infested_cobblestone', 'infested_stone_bricks', 'infested_mossy_stone_bricks', 'infested_cracked_stone_bricks', 'infested_chiseled_stone_bricks', 'infested_deepslate',
  'powder_snow', 'wither_rose', 'campfire', 'soul_campfire', 'cactus', 'sweet_berry_bush', 'pointed_dripstone', 'bubble_column', 'sculk_shrieker', 'sculk_catalyst', 'sculk_sensor', 'calibrated_sculk_sensor',
  'moving_piston', 'piston_head', 'water', 'frosted_ice', 'end_crystal', 'reinforced_deepslate']);

// ---- v0.8.3 Kids-Safe building-block ALLOWLIST (PG-Safe on) ----
const WOODS = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak', 'mangrove', 'cherry', 'pale_oak', 'crimson', 'warped'];
const COLORS = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
const SHAPES = ['', '_slab', '_stairs', '_wall'];
// Stone-like families that come as a full block plus slab / stairs / wall (whichever exist in the game).
const STONES = ['stone', 'cobblestone', 'mossy_cobblestone', 'smooth_stone', 'stone_bricks', 'mossy_stone_bricks', 'cracked_stone_bricks', 'chiseled_stone_bricks',
  'granite', 'polished_granite', 'diorite', 'polished_diorite', 'andesite', 'polished_andesite', 'bricks', 'mud_bricks', 'packed_mud',
  'deepslate', 'cobbled_deepslate', 'polished_deepslate', 'deepslate_bricks', 'deepslate_tiles', 'chiseled_deepslate', 'cracked_deepslate_bricks', 'cracked_deepslate_tiles',
  'blackstone', 'polished_blackstone', 'polished_blackstone_bricks', 'chiseled_polished_blackstone', 'cracked_polished_blackstone_bricks', 'gilded_blackstone',
  'sandstone', 'smooth_sandstone', 'cut_sandstone', 'chiseled_sandstone', 'red_sandstone', 'smooth_red_sandstone', 'cut_red_sandstone', 'chiseled_red_sandstone',
  'quartz_block', 'smooth_quartz', 'quartz_bricks', 'quartz_pillar', 'chiseled_quartz_block',
  'prismarine', 'prismarine_bricks', 'dark_prismarine', 'purpur_block', 'purpur_pillar', 'end_stone', 'end_stone_bricks',
  'nether_bricks', 'red_nether_bricks', 'cracked_nether_bricks', 'chiseled_nether_bricks', 'basalt', 'polished_basalt', 'smooth_basalt',
  'tuff', 'polished_tuff', 'tuff_bricks', 'chiseled_tuff', 'chiseled_tuff_bricks', 'calcite', 'dripstone_block',
  'resin_bricks', 'chiseled_resin_bricks', 'bamboo_mosaic', 'bamboo_block', 'stripped_bamboo_block'];
const COPPER = ['copper_block', 'cut_copper', 'chiseled_copper', 'copper_grate', 'copper_bulb', 'copper_door', 'copper_trapdoor', 'cut_copper_slab', 'cut_copper_stairs'];
const PLAIN = ['air', 'dirt', 'coarse_dirt', 'rooted_dirt', 'grass_block', 'dirt_path', 'podzol', 'mycelium', 'mud', 'muddy_mangrove_roots', 'mangrove_roots', 'sand', 'red_sand', 'gravel', 'clay', 'snow', 'snow_block', 'ice', 'packed_ice', 'blue_ice',
  'moss_block', 'moss_carpet', 'pale_moss_block', 'pale_moss_carpet', 'glass', 'glass_pane', 'tinted_glass', 'terracotta', 'amethyst_block', 'budding_amethyst', 'amethyst_cluster',
  'torch', 'wall_torch', 'soul_torch', 'soul_wall_torch', 'lantern', 'soul_lantern', 'glowstone', 'sea_lantern', 'shroomlight', 'redstone_lamp', 'ochre_froglight', 'verdant_froglight', 'pearlescent_froglight', 'end_rod', 'candle',
  'bookshelf', 'chiseled_bookshelf', 'lectern', 'crafting_table', 'furnace', 'smoker', 'blast_furnace', 'chest', 'barrel', 'ender_chest', 'shulker_box', 'loom', 'cartography_table', 'fletching_table', 'smithing_table', 'stonecutter', 'grindstone',
  'composter', 'cauldron', 'water_cauldron', 'bell', 'jukebox', 'note_block', 'beehive', 'bee_nest', 'decorated_pot', 'flower_pot', 'scaffolding', 'ladder', 'chain', 'iron_bars', 'iron_door', 'iron_trapdoor', 'lever', 'stone_button', 'stone_pressure_plate',
  'iron_block', 'gold_block', 'diamond_block', 'emerald_block', 'lapis_block', 'redstone_block', 'coal_block', 'netherite_block', 'raw_iron_block', 'raw_gold_block', 'raw_copper_block', 'quartz_block',
  'hay_block', 'melon', 'pumpkin', 'carved_pumpkin', 'jack_o_lantern', 'dried_kelp_block', 'honeycomb_block', 'slime_block', 'honey_block', 'sponge', 'wet_sponge', 'target', 'lodestone', 'beacon', 'conduit',
  'netherrack', 'soul_sand', 'soul_soil', 'crimson_nylium', 'warped_nylium', 'nether_wart_block', 'warped_wart_block', 'bone_block', 'mushroom_stem', 'red_mushroom_block', 'brown_mushroom_block',
  'dandelion', 'poppy', 'blue_orchid', 'allium', 'azure_bluet', 'red_tulip', 'orange_tulip', 'white_tulip', 'pink_tulip', 'oxeye_daisy', 'cornflower', 'lily_of_the_valley', 'torchflower', 'sunflower', 'lilac', 'rose_bush', 'peony', 'pink_petals', 'wildflowers', 'spore_blossom',
  'short_grass', 'tall_grass', 'fern', 'large_fern', 'dead_bush', 'bush', 'firefly_bush', 'lily_pad', 'vine', 'glow_lichen', 'hanging_roots', 'big_dripleaf', 'small_dripleaf', 'azalea', 'flowering_azalea', 'kelp', 'seagrass', 'sea_pickle', 'bamboo', 'sugar_cane',
  'red_mushroom', 'brown_mushroom', 'crimson_fungus', 'warped_fungus', 'crimson_roots', 'warped_roots', 'twisting_vines', 'weeping_vines', 'cave_vines', 'potted_cactus'];
function buildKidsSafe() {
  const s = new Set(PLAIN);
  for (const w of WOODS) {
    const log = w === 'crimson' || w === 'warped' ? ['_stem', '_hyphae'] : ['_log', '_wood'];
    for (const sfx of ['_planks', '_slab', '_stairs', '_fence', '_fence_gate', '_door', '_trapdoor', '_sign', '_wall_sign', '_hanging_sign', '_wall_hanging_sign', '_button', '_pressure_plate', ...log]) s.add(w + sfx);
    for (const l of log) s.add('stripped_' + w + l);
    if (w !== 'crimson' && w !== 'warped') { s.add(w + '_leaves'); s.add(w + '_sapling'); }
  }
  for (const x of ['bamboo_planks', 'bamboo_slab', 'bamboo_stairs', 'bamboo_fence', 'bamboo_fence_gate', 'bamboo_door', 'bamboo_trapdoor', 'bamboo_sign', 'bamboo_hanging_sign', 'bamboo_mosaic_slab', 'bamboo_mosaic_stairs', 'azalea_leaves', 'flowering_azalea_leaves', 'mangrove_propagule', 'cherry_leaves']) s.add(x);
  for (const st of STONES) for (const sh of SHAPES) s.add(st + sh);
  for (const stem of ['brick', 'stone_brick', 'mossy_stone_brick', 'mud_brick', 'deepslate_brick', 'deepslate_tile', 'polished_blackstone_brick', 'prismarine_brick', 'end_stone_brick', 'nether_brick', 'red_nether_brick', 'tuff_brick', 'resin_brick', 'quartz', 'purpur']) for (const sh of ['_slab', '_stairs', '_wall']) s.add(stem + sh);
  for (const c of COLORS) for (const sfx of ['_wool', '_carpet', '_concrete', '_concrete_powder', '_terracotta', '_glazed_terracotta', '_stained_glass', '_stained_glass_pane', '_bed', '_banner', '_wall_banner', '_candle', '_shulker_box']) s.add(c + sfx);
  for (const age of ['', 'exposed_', 'weathered_', 'oxidized_']) for (const wax of ['', 'waxed_']) for (const c of COPPER) s.add(wax + age + c);
  return s;
}
/** Every block that can be placed while PG-Safe is on. Anything not in here is refused. */
export const KIDS_SAFE_BLOCKS = buildKidsSafe();
for (const b of PG_BLOCKED_BLOCKS) KIDS_SAFE_BLOCKS.delete(b); // the always-refused list wins
/** v0.8.3: true when a block id (no "minecraft:" prefix, lower case) may be placed with PG-Safe on. */
export const isKidsSafeBlock = (block) => typeof block === 'string' && KIDS_SAFE_BLOCKS.has(block) && !PG_BLOCKED_BLOCKS.has(block);
/** Always refused, even for an adult profile with PG-Safe off. These can break or take over a server. */
export const ADMIN_BLOCKS = new Set(['command_block', 'repeating_command_block', 'chain_command_block', 'structure_block', 'structure_void', 'jigsaw', 'barrier', 'bedrock', 'light', 'test_block', 'test_instance_block', 'spawner', 'trial_spawner']);
export const isAdminBlock = (block) => ADMIN_BLOCKS.has(String(block || '').toLowerCase().replace(/^minecraft:/, '').replace(/[\[{].*$/, ''));
/** Kids stay on the allowlist. A parent can allow redstone and admin blocks per profile. */
export function blockAllowed(block, { pg = true, extraBlocks = false } = {}) {
  const id = String(block || '').toLowerCase().replace(/^minecraft:/, '').replace(/[\[{].*$/, '');
  if (!/^[a-z0-9_]{1,48}$/.test(id)) return false;
  if (id === 'air') return true;
  if (extraBlocks && extraBlockAllowed(id)) return true;
  if (isAdminBlock(id)) return false;
  return !pg || isKidsSafeBlock(id);
}
const PET_MOBS = { cat: 'Meow!', wolf: 'Woof!', parrot: 'Squawk!', axolotl: 'Blub blub!', fox: 'Yip yip!', rabbit: '*twitches nose*', pig: 'Oink!', chicken: 'Bawk bawk!', llama: 'Hmmmph.', bee: 'Bzzzz!', panda: '*munches bamboo*', horse: 'Neigh!' };
const PET_LINES = [
  '{n} the {m} sits proudly next to {o}. "{s}"', '{n} the {m} spotted something shiny and wants {o} to follow. "{s}"',
  '{n} the {m} has decided today is a very important day. "{s}"', '{n} the {m} is guarding {o}\'s builds from invisible threats. "{s}"',
  '{n} the {m} demands snacks, immediately. "{s}"', '{n} the {m} would like it known that they are the best pet in the world. "{s}"',
];
const PRANK_SIGNS = { mates: ['They know.', 'Look up.', 'The cake is not a lie...', 'Dig here. Or do not.'], pg: ['Psst, the treasure is closer than you think', 'You are doing great!', 'Free hugs here', 'Hello from the future!'] };
const AGENDAS = [
  'Quietly get every player to wear a pumpkin hat by the end.', 'Build a tiny secret statue of the funniest moment of the stream.',
  'Make sure someone discovers a hidden chest of golden apples.', 'Slowly relocate all the signs near spawn by a few blocks.',
  'Collect one flower of every colour and plant a rainbow garden.', 'Befriend every animal near the base and name them all.',
];
const WEATHER_MAP = [[/thunder|storm|lightning/i, 'thunder'], [/rain|drizzle|shower/i, 'rain'], [/snow|sleet|hail|blizzard/i, 'rain'], [/clear|sun|fine|fair|cloud|overcast|fog|mist|haze/i, 'clear']];
const WMO = (c) => (c >= 95 ? 'thunder' : (c >= 51 && c <= 82) || (c >= 71 && c <= 77) ? 'rain' : 'clear');

export class Features {
  constructor({ conn, config, settings, memoryFile = null, emit = () => {}, now = () => Date.now(), fetchImpl = null, extraBlocks = null }) {
    this.fetchImpl = fetchImpl; // v0.8: the server passes a counting fetch so the Safety Card can list every outside website
    Object.assign(this, { conn, config, settings, emit, now });
    this.extraBlocksFn = typeof extraBlocks === 'function' ? extraBlocks : null;
    // L8 (Round 5): every Builder on this connection asks here whether PG-Safe is on (one central check).
    if (conn && typeof conn === 'object') {
      conn.isPgSafe = () => this.pg;
      conn.extraBlocksOk = () => this.extraBlocks;
    }
    this.memory = new JsonStore(memoryFile, { host: null, worldName: 'this world', events: [], grudges: [], jokes: [], pets: [], notes: [], noteSeq: 0, sessions: 0 });
    if (!Array.isArray(this.memory.data.notes)) this.memory.data.notes = [];
    this.history = []; this.slot = 0; this.seen = new Set(); this.goneAt = new Map(); this.lastBuild = null; this.lastPlayers = { all: [], real: [], bots: [], guests: [], host: null };
    this.hype = { label: 'Chat goal', unit: 'likes', target: 50, current: 0, reward: 'fireworks', completed: 0 };
    this.challenge = null; this.agenda = { active: false, goal: null, revealed: false, startedAt: null };
    // Boredom Detector is OFF by default (v0.8.1). A vibe or the toggle switches it on, and that choice is saved.
    const sb = (settings && settings.data && settings.data.boredom) || {};
    this.boredom = { enabled: sb.enabled === true, quietMinutes: Number(sb.quietMinutes) > 0 ? Number(sb.quietMinutes) : (config.boredomMinutes ?? 3), lastActivity: now(), fired: 0, rotation: 0 };
    this.memory.data.sessions++; this.memory.save();
  }

  // ===== PG / Sponsor-Safe =====
  get pg() { return !!this.settings.data.pgSafe; }
  get extraBlocks() { return this.extraBlocksFn ? !!this.extraBlocksFn() : !!this._extraBlocks; }
  async setPg(on) {
    this.settings.data.pgSafe = on === undefined ? !this.pg : !!on; this.settings.save(); this.emit('pg', { msg: 'PG / Sponsor-Safe mode is now ' + (this.pg ? 'ON' : 'OFF') });
    try { await this.onPgChange?.(this.pg); } catch { /* v0.9.0: e.g. clearing chaos NPCs is best effort */ }
    return { ok: true, pgSafe: this.pg };
  }
  filterText(t) { const s = stripMcCodes(t); return this.pg ? s.replace(BAD_RE, '****') : s; } // v0.8.2: formatting codes are always removed
  text(t, max = 40) { return this.filterText(clean(t, max)); }

  // ===== Real players, bots, Collab Guest Pass =====
  isBot(name) {
    const n = String(name).replace(/^\./, '').toLowerCase();
    return (this.config.botNames || []).some((b) => String(b).toLowerCase() === n) || /(^bot_|_bot$|bot$|^ai_)/i.test(n);
  }
  display(name) { return (this.config.aliases || {})[name] || String(name).replace(/^\./, ''); }

  /** v0.9.0: who is the host? 1) the one you picked in the player picker, 2) config hostName, 3) the saved host if
   * they are online, 4) the first real player online (real[0]). No made-up default name. */
  pickHost(real) {
    const chosen = this.settings?.data?.hostName || this.config.hostName || '';
    if (chosen && (real.includes(chosen) || !real.length)) return chosen;
    const m = this.memory.data;
    if (m.host && real.includes(m.host)) return m.host;
    if (chosen && !real.length) return chosen;
    return real[0] || chosen || m.host || null;
  }
  setHost(name) {
    const n = String(name ?? '').trim();
    if (n && !/^\.?[A-Za-z0-9_]{1,16}$/.test(n)) throw new ToolError('That is not a Minecraft player name.');
    if (this.settings?.data) { this.settings.data.hostName = n; this.settings.save?.(); }
    if (n) { this.memory.data.host = n; this.memory.save(); }
    this.emit('players', { msg: n ? '👑 ' + this.display(n) + ' is now the host' : 'Host is picked automatically again' });
    return { ok: true, hostName: n || null };
  }
  async pollPlayers() {
    let all;
    // v0.9.0: a dropped RCON link must NOT wipe who we've already welcomed (that caused "Welcome, X!" every minute).
    try { all = await this.conn.listPlayers(); } catch { return this.lastPlayers; }
    if (this.conn.disconnected) return this.lastPlayers;
    const real = all.filter((n) => !this.isBot(n));
    const bots = all.filter((n) => this.isBot(n));
    const m = this.memory.data;
    const host = this.pickHost(real);
    if (host && real.includes(host) && m.host !== host) { m.host = host; this.memory.save(); }
    const guests = real.filter((n) => n !== host);
    const t = this.now();
    for (const n of real) {
      const gone = this.goneAt.get(n); this.goneAt.delete(n);
      if (!this.seen.has(n)) {
        this.seen.add(n);
        if (gone !== undefined && t - gone < WELCOME_GRACE_MS) continue; // back after a blip: no second welcome
        if (n !== host) {
          this.#event('guest', this.display(n) + ' joined as a guest');
          await this.conn.command(say('Welcome, ' + clean(this.display(n), 24) + '! You are a guest on ' + clean(this.display(host || 'the host'), 24) + "'s world. No setup needed, just play!", 'green'));
        }
      }
    }
    for (const n of [...this.seen]) if (!real.includes(n)) { this.seen.delete(n); this.goneAt.set(n, t); }
    for (const [n, at] of this.goneAt) if (t - at >= WELCOME_GRACE_MS) this.goneAt.delete(n);
    this.lastPlayers = {
      all, real, bots, guests, host, picker: real.length >= 2,
      detail: all.map((n) => ({ name: n, display: this.display(n), bot: this.isBot(n), guest: guests.includes(n), host: n === host, bedrock: n.startsWith('.') })),
    };
    return this.lastPlayers;
  }

  // ===== Builds with undo (keeps last 5 snapshots) =====
  #region(a) {
    // Strict numbers: true, [5], "0x10", NaN and Infinity are refused. There is no small size cap; world height
    // and a hang-protection volume still keep a bad request from freezing the app or the game.
    const n = (v, k) => { const x = Math.floor(strictNumber(v)); if (!Number.isFinite(x) || Math.abs(x) > 29999000) throw new ToolError('Invalid ' + k + ' (it must be a plain number).'); return x; };
    const size = (v, dflt, k) => { const x = n(v ?? dflt, k); if (x < 1) throw new ToolError(k + ' must be at least 1 block.'); return x; };
    const x = n(a.x, 'x'), y = n(a.y, 'y'), z = n(a.z, 'z');
    const w = size(a.width, 5, 'width'), h = size(a.height, 4, 'height'), d = size(a.depth, 5, 'depth');
    if (w * h * d > 16_777_216) throw new ToolError('That build is too large to place without freezing the game. Split it into smaller parts.');
    return { x1: x, y1: y, z1: z, x2: x + w - 1, y2: y + h - 1, z2: z + d - 1 };
  }
  /** A parking slot no active undo entry uses. If all 5 are busy, the oldest undo is dropped first (its slot is reused). */
  #freeSlot() {
    const used = new Set(this.history.map((h) => h.slot));
    for (let s = 0; s < MAX_HISTORY; s++) if (!used.has(s)) return s;
    return this.history.shift().slot;
  }
  async snapshotInto(label, kind, region) {
    if (region.y1 < MIN_Y || region.y2 > MAX_Y) throw new ToolError('That area goes outside the world height (y ' + MIN_Y + ' to ' + MAX_Y + ').');
    const slot = this.#freeSlot();
    const snap = await this.conn.snapshotRegion(region, slot);
    const entry = { id: this.now().toString(36) + '-' + (++this.slot), label, kind, region, snap, slot, at: this.now() };
    this.history.push(entry);
    this.lastBuild = { label, kind, region, at: entry.at }; // v0.9.0: for "Back to Last Build / Rescue Me"
    return entry;
  }
  async buildWithUndo(a = {}) {
    let { x, y, z } = a;
    if (x === undefined || y === undefined || z === undefined) {
      const p = this.lastPlayers.real[0] || this.lastPlayers.all[0];
      const pos = p ? await this.conn.getPlayerPos(p) : null;
      if (!pos) throw new ToolError('Give x, y, z (or have a player online so I can build next to them).');
      x = pos.x + 3; y = pos.y; z = pos.z + 3;
    }
    const block = String(a.block || 'oak_planks').toLowerCase().replace(/^minecraft:/, '');
    if (!/^[a-z0-9_]{1,40}$/.test(block)) throw new ToolError('Invalid block name.');
    if (!blockAllowed(block, { pg: this.pg, extraBlocks: !!this.extraBlocks })) throw new ToolError(this.pg ? 'PG-Safe mode blocks "' + block + '" (only ordinary building blocks are allowed). Turn PG off or pick another block.' : 'That block is not allowed.');
    const shape = ['box', 'hollow', 'floor'].includes(a.shape) ? a.shape : 'hollow';
    const region = this.#region({ ...a, x, y, z, ...(shape === 'floor' ? { height: 1 } : {}) });
    const label = this.text(a.label || 'a build', 40);
    const entry = await this.snapshotInto(label, 'build', region);
    const { x1, y1, z1, x2, y2, z2 } = region;
    const fillLimit = this.conn?.lowSpec ? 4096 : FILL_LIMIT;
    const fills = splitFillCommand('fill ' + [x1, y1, z1, x2, y2, z2].join(' ') + ' minecraft:' + block + (shape === 'hollow' ? ' hollow' : ''), fillLimit);
    let out = '';
    let placed = 0;
    for (const cmd of fills) {
      out = String(await this.conn.command(cmd));
      if (FAILED_EDIT.test(out)) {
        // Nothing was built: drop the snapshot we just took so Undo doesn't "undo" a build that never happened.
        // If some chunks already landed, keep the snapshot so Undo can put the world back.
        if (placed === 0) { const i = this.history.indexOf(entry); if (i >= 0) this.history.splice(i, 1); }
        return { ok: false, error: 'Minecraft refused the build: ' + out.slice(0, 120), region, block, undoAvailable: this.history.length };
      }
      placed++;
    }
    await this.conn.command(say('Built: ' + label, 'aqua'));
    this.#event('build', 'Built ' + label);
    return { ok: true, id: entry.id, label, region, block, shape, blocks: (x2 - x1 + 1) * (y2 - y1 + 1) * (z2 - z1 + 1), undoAvailable: this.history.length, result: String(out).slice(0, 100) };
  }
  async undoLastBuild() {
    const e = this.history[this.history.length - 1];
    if (!e) return { ok: false, error: 'Nothing to undo.', undoAvailable: 0 };
    // Only forget the undo entry AFTER the restore really worked, so a failed undo can be tried again.
    try { await this.conn.restoreRegion(e.snap); }
    catch (err) { return { ok: false, error: 'Undo did not work: ' + String(err?.message || err).slice(0, 160) + ' Your undo is kept, so you can try again.', undoAvailable: this.history.length }; }
    this.history.pop();
    if (e.onUndo) { try { await e.onUndo(); } catch { /* tidy-up is best effort */ } }
    await this.conn.command(say('Undid: ' + e.label, 'yellow')).catch(() => {});
    this.#event('undo', 'Undid ' + e.label);
    return { ok: true, undone: e.label, kind: e.kind, undoAvailable: this.history.length };
  }
  /** v0.9.0 Named Undo: "Undo: Cosy Cottage" instead of a mystery "Undo". */
  undoLabel() { const e = this.history[this.history.length - 1]; return e ? 'Undo: ' + String(e.label).replace(/^a /, '').replace(/^./, (c) => c.toUpperCase()) : null; }
  historyList() { return this.history.map((h) => ({ id: h.id, label: h.label, kind: h.kind, at: h.at })); }

  // ===== Adopt-a-Pet =====
  petLine(name, mob, owner) {
    return pick(PET_LINES).replace('{n}', name).replace('{m}', mob).replace('{o}', owner).replace('{s}', PET_MOBS[mob] || '...');
  }
  async adoptPet({ owner = '', pet_name, mob = 'cat' } = {}) {
    const m = String(mob).toLowerCase();
    if (!PET_MOBS[m]) throw new ToolError('Pick one of: ' + Object.keys(PET_MOBS).join(', '));
    const name = this.text(pet_name, 20);
    if (!name) throw new ToolError('Give your pet a name!');
    const who = clean(owner, 16);
    const sel = /^[A-Za-z0-9_]{1,16}$/.test(who) ? who : '@p';
    await this.conn.command('execute at ' + sel + ' run summon ' + m + ' ~1 ~ ~1 {CustomName:' + snbtStr(JSON.stringify(name)) + ',CustomNameVisible:1b,PersistenceRequired:1b}');
    const line = this.petLine(name, m, who || 'their human');
    await this.conn.command(say(line, 'light_purple'));
    this.memory.data.pets.push({ name, mob: m, owner: who, at: this.now() }); this.memory.data.pets = this.memory.data.pets.slice(-50);
    this.#event('pet', (who || 'Someone') + ' adopted ' + name + ' the ' + m);
    return { ok: true, name, mob: m, owner: who || null, line };
  }

  // ===== Subtle Prank Mode (harmless; every prank is undoable) =====
  async subtlePrank({ type = 'cryptic_sign', target } = {}) {
    const types = ['cryptic_sign', 'door_swap', 'chest_nudge'];
    if (!types.includes(type)) throw new ToolError('Prank types: ' + types.join(', '));
    const p = clean(target, 16) || this.lastPlayers.real[0];
    if (p && !/^\.?[A-Za-z0-9_]{1,16}$/.test(p)) throw new ToolError('That player name is not allowed.');
    const pos = p ? await this.conn.getPlayerPos(p) : null;
    if (!pos) throw new ToolError('Need a player to prank (none found).');
    const bx = pos.x + 2, by = pos.y, bz = pos.z + 2;
    let region, cmds, text;
    if (type === 'cryptic_sign') {
      text = pick(this.pg ? PRANK_SIGNS.pg : PRANK_SIGNS.mates);
      region = { x1: bx, y1: by, z1: bz, x2: bx, y2: by, z2: bz };
      cmds = [signCommand(bx, by, bz, text, { rot: 4, format: this.conn.signFormat || 'snbt', filter: (t) => this.filterText(t) })]; // v0.9.0 shared sign helper
    } else if (type === 'door_swap') {
      text = 'Oak trapdoors nearby quietly swapped to birch (each one stays facing the same way, open or shut).';
      region = { x1: pos.x - 6, y1: pos.y - 2, z1: pos.z - 6, x2: pos.x + 6, y2: pos.y + 3, z2: pos.z + 6 };
      // One fill per facing / half / open state, so every trapdoor keeps its exact position (a plain replace would
      // reset them all to "closed, facing north").
      const box = [region.x1, region.y1, region.z1, region.x2, region.y2, region.z2].join(' ');
      cmds = [];
      for (const facing of ['north', 'south', 'east', 'west']) for (const half of ['top', 'bottom']) for (const open of ['true', 'false']) {
        const st = '[facing=' + facing + ',half=' + half + ',open=' + open + ']';
        cmds.push('fill ' + box + ' minecraft:birch_trapdoor' + st + ' replace minecraft:oak_trapdoor' + st);
      }
    } else {
      text = 'A mysterious chest appeared two blocks away. It contains one apple.';
      region = { x1: bx, y1: by, z1: bz, x2: bx, y2: by, z2: bz };
      // "keep" = only if that spot is empty air, so a real chest or block is never replaced.
      cmds = ['setblock ' + bx + ' ' + by + ' ' + bz + ' minecraft:chest{Items:[{Slot:13b,id:"minecraft:apple",count:1}]} keep'];
    }
    if (type === 'cryptic_sign') cmds = cmds.map((c) => c + ' keep');
    const entry = await this.snapshotInto('prank: ' + type, 'prank', region);
    for (const c of cmds) await this.conn.command(c);
    this.#event('prank', 'Prank (' + type + ') on ' + this.display(p));
    return { ok: true, type, target: p, what: text, undoable: true, undoId: entry.id, tip: 'Use undo_last_build to reverse it.' };
  }

  // ===== World memory: grudges, jokes, "Previously On..." =====
  #event(type, text) {
    const e = this.memory.data.events; e.push({ type, text, at: this.now() }); if (e.length > 200) e.shift();
    this.memory.save(); this.touch(); this.emit(type, { msg: text });
  }
  logEvent(type, text) { this.#event(type, this.text(text, 120)); }
  addGrudge(player, text) {
    const g = { player: this.text(player, 24), text: this.text(text, 100), at: this.now() };
    if (!g.player || !g.text) throw new ToolError('Need a player and a note.');
    this.memory.data.grudges.push(g); this.memory.data.grudges = this.memory.data.grudges.slice(-30); this.memory.save();
    this.emit('memory', { msg: 'Grudge noted against ' + g.player }); return { ok: true, grudge: g };
  }
  addJoke(text) {
    const j = { text: this.text(text, 100), at: this.now() };
    if (!j.text) throw new ToolError('Need joke text.');
    this.memory.data.jokes.push(j); this.memory.data.jokes = this.memory.data.jokes.slice(-30); this.memory.save();
    this.emit('memory', { msg: 'Inside joke saved' }); return { ok: true, joke: j };
  }
  async previouslyOn({ announce = false } = {}) {
    const m = this.memory.data;
    const parts = [];
    const ev = m.events.filter((e) => ['build', 'pet', 'prank', 'trigger', 'agenda', 'guest', 'mystery', 'judge', 'dungeon', 'gear', 'pack'].includes(e.type)).slice(-4);
    for (const e of ev) parts.push(e.text);
    if (m.grudges.length) { const g = m.grudges[m.grudges.length - 1]; parts.push(g.player + ' is still in trouble: ' + g.text); }
    if (m.jokes.length) parts.push('Inside joke: ' + m.jokes[m.jokes.length - 1].text);
    let text = parts.length ? 'Previously on ' + m.worldName + ': ' + parts.join('. ') + '. And now, the next chapter...' : 'Previously on ' + m.worldName + ': nothing yet! A brand-new adventure begins now.';
    const words = text.split(/\s+/);
    if (words.length > 55) text = words.slice(0, 55).join(' ').replace(/[,.;:]?$/, '') + '...';
    const n = text.split(/\s+/).length;
    if (announce) await this.conn.command(say(text, 'gold'));
    return { ok: true, text, words: n, estSeconds: Math.round((n / 2.75) * 10) / 10, announced: !!announce };
  }

  // ===== Portable World Notebook (v0.8.1) =====
  // Up to 50 short facts ("Sam loves redstone", "the iron farm is north of spawn") saved in data/world-memory.json, so
  // ANY AI you connect (Gemini, Grok, Claude, Ollama...) can read them. Swap AIs and the world's memory stays put.
  notesList({ subject } = {}) {
    const s = typeof subject === 'string' ? clean(subject, 40).toLowerCase() : '';
    const all = this.memory.data.notes;
    return { ok: true, notes: (s ? all.filter((n) => n.subject.toLowerCase().includes(s)) : all).map((n) => ({ ...n })), count: all.length, max: MAX_NOTES };
  }
  rememberNote({ subject, text, by, id } = {}) {
    const subj = this.text(subject, 40), t = this.text(text, 200), who = this.text(by || 'AI', 24) || 'AI';
    if (!subj || !t) throw new ToolError('A note needs a subject (like a player or place) and a short fact.');
    const notes = this.memory.data.notes, at = this.now();
    let note = typeof id === 'string' && id ? notes.find((n) => n.id === id) : null;
    if (typeof id === 'string' && id && !note) throw new ToolError('No note with id ' + clean(id, 20), 404);
    if (!note) note = notes.find((n) => n.subject.toLowerCase() === subj.toLowerCase() && n.text.toLowerCase() === t.toLowerCase());
    let updated = false;
    if (note) { Object.assign(note, { subject: subj, text: t, by: who, at }); updated = true; const i = notes.indexOf(note); notes.splice(i, 1); notes.push(note); }
    else { note = { id: 'n' + (++this.memory.data.noteSeq).toString(36), subject: subj, text: t, by: who, at }; notes.push(note); }
    while (notes.length > MAX_NOTES) notes.shift(); // oldest first
    this.memory.save();
    this.emit('notes', { msg: '📓 Noted about ' + subj + ': ' + t });
    return { ok: true, updated, note: { ...note }, count: notes.length, max: MAX_NOTES };
  }
  forgetNote({ id, subject } = {}) {
    const notes = this.memory.data.notes, before = notes.length;
    if (typeof id === 'string' && id) this.memory.data.notes = notes.filter((n) => n.id !== id);
    else if (typeof subject === 'string' && clean(subject, 40)) { const s = clean(subject, 40).toLowerCase(); this.memory.data.notes = notes.filter((n) => n.subject.toLowerCase() !== s); }
    else throw new ToolError('Say which note to forget: an id, or a subject (forgets every note about it).');
    const removed = before - this.memory.data.notes.length;
    if (removed) { this.memory.save(); this.emit('notes', { msg: '📓 Forgot ' + removed + ' note' + (removed === 1 ? '' : 's') }); }
    return { ok: true, removed, count: this.memory.data.notes.length };
  }
  clearNotes() { const removed = this.memory.data.notes.length; this.memory.data.notes = []; this.memory.save(); this.emit('notes', { msg: '📓 World Notebook cleared' }); return { ok: true, removed, count: 0 }; }
  /** One compact, token-friendly summary of the world for any AI that just connected. */
  worldBrief({ landmarks = [] } = {}) {
    const m = this.memory.data, p = this.lastPlayers, cut = (s, n) => String(s).slice(0, n);
    const lines = ['World: ' + cut(m.worldName, 40) + ' | Host: ' + (p.host || m.host || 'unknown') + ' | PG filter: ' + (this.pg ? 'on' : 'off')];
    lines.push('Online: ' + (p.real.length ? p.real.map((n) => this.display(n)).join(', ') : 'nobody') + (p.bots.length ? ' | Bots: ' + p.bots.join(', ') : ''));
    if (landmarks.length) lines.push('Places: ' + landmarks.slice(-15).map((l) => l.name + (l.kind ? ' (' + l.kind + ')' : '') + ' ' + [l.x, l.y, l.z].map((v) => Math.round(Number(v))).join(',')).join('; '));
    if (m.pets.length) lines.push('Pets: ' + m.pets.slice(-8).map((x) => x.name + ' the ' + x.mob + (x.owner ? ' (' + x.owner + ')' : '')).join('; '));
    if (m.jokes.length) lines.push('Inside jokes: ' + m.jokes.slice(-5).map((j) => cut(j.text, 80)).join('; '));
    if (m.grudges.length) lines.push('Grudges: ' + m.grudges.slice(-3).map((g) => g.player + ': ' + cut(g.text, 60)).join('; '));
    if (m.notes.length) lines.push('Notes: ' + m.notes.map((n) => n.subject + ': ' + n.text).join('; '));
    const recent = m.events.slice(-3).map((e) => cut(e.text, 60));
    if (recent.length) lines.push('Lately: ' + recent.join('; '));
    const text = this.filterText(lines.join('\n'));
    return { ok: true, text, chars: text.length, estTokens: Math.ceil(text.length / 4), host: p.host || m.host || null, online: p.real.slice(), landmarks: landmarks.length, pets: m.pets.length, jokes: m.jokes.length, notes: m.notes.length,
      tip: 'Read this first after switching AIs. Use remember_note to save new facts and list_notes / forget_note to manage them.' };
  }

  // ===== Boredom Detector =====
  touch() { this.boredom.lastActivity = this.now(); }
  async checkBoredom({ force = false } = {}) {
    const b = this.boredom, nowMs = this.now();
    const quiet = (nowMs - b.lastActivity) / 60000;
    if (!force && (!b.enabled || quiet < b.quietMinutes)) return { fired: false, quietMinutes: Math.round(quiet * 10) / 10, threshold: b.quietMinutes };
    const kinds = ['surprise_snack', 'mini_challenge', 'weather_shift'];
    const kind = kinds[b.rotation++ % kinds.length];
    let what;
    if (kind === 'surprise_snack') {
      // 100% non-destructive: a firework + a cookie in everyone's inventory. No blocks are placed or replaced.
      await this.conn.command('execute at @a run summon minecraft:firework_rocket ~ ~2 ~ {LifeTime:20}');
      await this.conn.command('give @a minecraft:cookie 2');
      await this.conn.command(say('Surprise snack time! Everyone got a cookie.', 'light_purple')); what = 'Surprise snack: everyone got a cookie!';
    } else if (kind === 'mini_challenge') {
      const label = pick(['Punch a tree in 60 seconds', 'Build the tallest tower in 90 seconds', 'Find a flower in 2 minutes']);
      this.setChallenge({ label, seconds: 90 });
      await this.conn.command(say('Mini-challenge: ' + label, 'red')); what = 'Mini-challenge: ' + label;
    } else {
      const w = pick(['rain', 'clear', 'thunder']);
      await this.conn.command('weather ' + (w === 'thunder' && this.pg ? 'rain' : w) + ' 300'); what = 'Weather shifted to ' + (w === 'thunder' && this.pg ? 'rain' : w);
    }
    b.fired++; b.lastActivity = nowMs;
    this.#event('boredom', 'Boredom Detector: ' + what);
    return { fired: true, kind, what, quietMinutes: Math.round(quiet * 10) / 10 };
  }
  /** Switch the Boredom Detector on/off (saved in data/settings.json so it survives a restart). */
  setBoredom({ enabled, quietMinutes } = {}) {
    if (typeof enabled === 'boolean') this.boredom.enabled = enabled;
    if (Number(quietMinutes) > 0) this.boredom.quietMinutes = Math.min(120, Number(quietMinutes));
    if (this.settings) { this.settings.data.boredom = { enabled: this.boredom.enabled, quietMinutes: this.boredom.quietMinutes }; this.settings.save?.(); }
    return { ok: true, enabled: this.boredom.enabled, quietMinutes: this.boredom.quietMinutes };
  }
  setChallenge({ label, seconds }) { this.challenge = { label: this.text(label, 50), endsAt: this.now() + seconds * 1000, seconds }; this.emit('challenge', { msg: 'Challenge: ' + this.challenge.label }); return this.challenge; }
  activeChallenge() { if (this.challenge && this.challenge.endsAt <= this.now()) this.challenge = null; return this.challenge; }

  // ===== Secret Agenda Mode =====
  async agendaAction(action = 'status', { reveal = true } = {}) {
    const a = this.agenda;
    if (action === 'start') {
      if (a.active && !a.revealed) return { ok: true, active: true, note: 'An agenda is already running.', ...(reveal ? { goal: a.goal } : {}) };
      Object.assign(a, { active: true, goal: pick(AGENDAS), revealed: false, startedAt: this.now() });
      this.#event('agenda', 'The AI has picked a secret agenda for this stream...');
      return { ok: true, active: true, hidden: true, ...(reveal ? { goal: a.goal, note: 'AI-eyes-only: pursue this quietly.' } : { note: 'Locked in. Nobody knows. Not even you.' }) };
    }
    if (action === 'reveal') {
      if (!a.active) return { ok: false, error: 'No secret agenda is running. Start one first.' };
      a.revealed = true; a.active = false;
      await this.conn.command(say('SECRET AGENDA REVEALED: ' + a.goal, 'gold'));
      this.#event('agenda', 'Agenda revealed: ' + a.goal);
      return { ok: true, revealed: true, goal: a.goal };
    }
    return { ok: true, active: a.active, revealed: a.revealed, ...(reveal && a.active ? { goal: a.goal } : {}), ...(a.revealed ? { goal: a.goal } : {}) };
  }
  agendaPublic() { const a = this.agenda; return { active: a.active, revealed: a.revealed, goal: a.revealed ? a.goal : null }; }

  // ===== Hype Train =====
  async hypeUpdate({ action = 'add', amount = 1, unit, goal, label, target, reward } = {}) {
    const h = this.hype;
    if (label) h.label = this.text(label, 40);
    if (unit) h.unit = this.text(unit, 12);
    if (target !== undefined && Number(target) > 0) h.target = Math.min(1e6, Math.floor(Number(target)));
    if (goal !== undefined && Number(goal) > 0) h.target = Math.min(1e6, Math.floor(Number(goal)));
    if (reward) h.reward = String(reward);
    const amt = Number(amount) || 0;
    let completed = false;
    if (action === 'reset') h.current = 0;
    else if (action === 'set') h.current = Math.max(0, amt);
    else if (action === 'add') h.current = Math.max(0, h.current + amt);
    else if (action !== 'configure') throw new ToolError('action must be add, set, reset or configure');
    if (h.current >= h.target) { completed = true; h.completed++; h.current = 0; }
    this.touch(); this.emit('hype', { msg: completed ? 'HYPE GOAL REACHED: ' + h.label + '!' : h.label + ': ' + h.current + '/' + h.target + ' ' + h.unit, completed });
    return { ok: true, completed, reward: completed ? h.reward : null, ...this.hypePublic() };
  }
  hypePublic() { const h = this.hype; return { label: h.label, unit: h.unit, current: h.current, target: h.target, pct: Math.min(100, Math.round((h.current / h.target) * 100)), completedGoals: h.completed, reward: h.reward }; }

  // ===== Real-World Weather Sync =====
  static mapCondition(c) { for (const [re, w] of WEATHER_MAP) if (re.test(String(c))) return w; return null; }
  async syncWeather({ condition } = {}) {
    let weather = null, source = 'condition';
    if (condition) { weather = Features.mapCondition(condition); if (!weather) throw new ToolError('Unrecognised weather condition "' + clean(condition, 20) + '".'); }
    else {
      source = 'open-meteo';
      const { latitude, longitude } = this.config.weather || {};
      if (latitude === null || latitude === undefined || longitude === null || longitude === undefined || !Number.isFinite(Number(latitude)) || !Number.isFinite(Number(longitude))) throw new ToolError('Live weather needs your location: set "weather": { "latitude": ..., "longitude": ... } in config.json, or pass a condition like "rain".');
      try {
        const r = await (this.fetchImpl || fetch)('https://api.open-meteo.com/v1/forecast?latitude=' + Number(latitude) + '&longitude=' + Number(longitude) + '&current=weather_code', { signal: AbortSignal.timeout(5000) });
        const j = await r.json(); weather = WMO(j.current.weather_code);
      } catch (e) { throw new ToolError('Could not reach the weather service (' + e.message + '). Pass a "condition" like "rain" instead.', 502); }
    }
    if (this.pg && weather === 'thunder') weather = 'rain';
    await this.conn.command('weather ' + weather + ' 600');
    this.#event('weather', 'Weather synced to real world: ' + weather);
    return { ok: true, condition: condition || null, weather, source };
  }
}
