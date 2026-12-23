// Free Offline Blueprint Library (v0.9.0): 12 mix-and-match blueprints that cost $0 and need no AI at all.
// What this file does: turns a blueprint name + style + size (+ optional main material) into a list of plain
// /fill and /setblock steps, checks EVERY block against the PG-Safe allowlist, clamps sizes, adds lighting inside and
// out (lanterns / glowstone, never lit campfires) and builds it through the ONE shared Builder with a full Undo
// snapshot first. A small offline AI (for example Ollama) can pick the blueprint by answering with a little JSON; if
// that JSON is broken, or asks for things like "tnt", we fall back cleanly to a safe blueprint and say so.
// 12 blueprints x 9 styles x 3 sizes = 324 free combinations (plus any safe main material you like).
// v0.9.1: a real "neon" style (glowing froglights, sea lanterns and bright concrete on black), and every build first
// clears the site (trees, leaves, tall grass inside the build area become air) and then adds a foundation skirt that
// fills any air gaps under the floor (up to 4 blocks down) so builds on uneven ground never float. Both are undone
// by Undo, because the snapshot covers the cleared area and the skirt too. Bridges skip the skirt (they span gaps).
// What it never does: no network calls, no telemetry, no npm packages, no lava, fire, TNT or lit campfires.
import { ToolError, clean, own } from './config.mjs';
import { Builder, box } from './blocks.mjs';
import { blockAllowed, MIN_Y, MAX_Y } from './features.mjs';
import { originFor } from './pro-modes.mjs';
const asciiJson = (o) => JSON.stringify(o).replace(/[^\x00-\x7F]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

/** Blocks that are refused in a blueprint even with PG-Safe OFF (they destroy, burn or are admin-only). */
export const NEVER_IN_BLUEPRINTS = new Set(['tnt', 'lava', 'fire', 'soul_fire', 'magma_block', 'campfire', 'soul_campfire', 'command_block', 'repeating_command_block', 'chain_command_block',
  'structure_block', 'structure_void', 'jigsaw', 'barrier', 'bedrock', 'spawner', 'trial_spawner', 'end_portal', 'end_portal_frame', 'nether_portal', 'respawn_anchor', 'lava_cauldron', 'wither_rose', 'tnt_minecart', 'end_crystal']);
export const LIGHT_BLOCKS = new Set(['lantern', 'glowstone', 'sea_lantern', 'shroomlight', 'soul_lantern', 'ochre_froglight', 'pearlescent_froglight', 'verdant_froglight', 'end_rod', 'redstone_lamp']);

export const STYLES = {
  oak: { name: 'Oak', wall: 'oak_planks', frame: 'oak_log', roof: 'spruce_stairs', slab: 'spruce_slab', floor: 'spruce_planks', fence: 'oak_fence', door: 'oak_door', accent: 'cobblestone', trim: 'stone_bricks', glass: 'glass_pane', awning: 'red_wool' },
  spruce: { name: 'Spruce', wall: 'spruce_planks', frame: 'spruce_log', roof: 'dark_oak_stairs', slab: 'dark_oak_slab', floor: 'oak_planks', fence: 'spruce_fence', door: 'spruce_door', accent: 'mossy_cobblestone', trim: 'cobblestone', glass: 'glass_pane', awning: 'green_wool' },
  birch: { name: 'Birch', wall: 'birch_planks', frame: 'birch_log', roof: 'oak_stairs', slab: 'oak_slab', floor: 'oak_planks', fence: 'birch_fence', door: 'birch_door', accent: 'smooth_stone', trim: 'polished_andesite', glass: 'glass_pane', awning: 'yellow_wool' },
  cherry: { name: 'Cherry Blossom', wall: 'cherry_planks', frame: 'cherry_log', roof: 'cherry_stairs', slab: 'cherry_slab', floor: 'birch_planks', fence: 'cherry_fence', door: 'cherry_door', accent: 'pink_terracotta', trim: 'white_terracotta', glass: 'pink_stained_glass_pane', awning: 'pink_wool' },
  stone: { name: 'Stone Keep', wall: 'stone_bricks', frame: 'polished_andesite', roof: 'stone_brick_stairs', slab: 'stone_brick_slab', floor: 'oak_planks', fence: 'cobblestone_wall', door: 'spruce_door', accent: 'mossy_stone_bricks', trim: 'cobblestone', glass: 'glass_pane', awning: 'blue_wool' },
  sandstone: { name: 'Desert Sandstone', wall: 'smooth_sandstone', frame: 'cut_sandstone', roof: 'sandstone_stairs', slab: 'sandstone_slab', floor: 'birch_planks', fence: 'sandstone_wall', door: 'birch_door', accent: 'chiseled_sandstone', trim: 'sandstone', glass: 'glass_pane', awning: 'orange_wool' },
  deepslate: { name: 'Dark Deepslate', wall: 'deepslate_bricks', frame: 'polished_deepslate', roof: 'deepslate_brick_stairs', slab: 'deepslate_brick_slab', floor: 'dark_oak_planks', fence: 'deepslate_brick_wall', door: 'dark_oak_door', accent: 'cracked_deepslate_bricks', trim: 'cobbled_deepslate', glass: 'gray_stained_glass_pane', awning: 'purple_wool' },
  neon: { name: 'Neon Glow', wall: 'black_concrete', frame: 'pearlescent_froglight', roof: 'polished_blackstone_brick_stairs', slab: 'polished_blackstone_brick_slab', floor: 'purple_concrete', fence: 'polished_blackstone_brick_wall', door: 'warped_door', accent: 'magenta_concrete', trim: 'cyan_concrete', glass: 'magenta_stained_glass_pane', awning: 'lime_wool' },
  quartz: { name: 'Shiny Quartz', wall: 'quartz_block', frame: 'quartz_pillar', roof: 'quartz_stairs', slab: 'quartz_slab', floor: 'birch_planks', fence: 'birch_fence', door: 'birch_door', accent: 'chiseled_quartz_block', trim: 'smooth_quartz', glass: 'light_blue_stained_glass_pane', awning: 'light_blue_wool' },
};
export const SIZES = { small: 0.75, medium: 1, large: 1.4 };
/** v0.9.1: how deep the foundation skirt reaches under a build's floor (it only ever fills air). */
export const SKIRT_DEPTH = 4;
/** Blueprints that are meant to span gaps, so they never get a foundation skirt. */
export const NO_SKIRT = new Set(['bridge']);
/** Style names people (and small AIs) often use, mapped to a real style. */
export const STYLE_ALIASES = { neon_glow: 'neon', glow: 'neon', cyber: 'neon', cyberpunk: 'neon', synthwave: 'neon', dark_oak: 'spruce', desert: 'sandstone', keep: 'stone', blossom: 'cherry', sakura: 'cherry' };
/** "Neon", " NEON-glow " -> "neon". Unknown styles return null (the caller decides the fallback). */
export function styleId(style) {
  const s = String(style ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (own(STYLES, s)) return s;
  return own(STYLE_ALIASES, s) ? STYLE_ALIASES[s] : null;
}

const base = (b) => String(b).replace(/^minecraft:/, '').split('[')[0].split('{')[0];
const sc = (n, f, lo = 3, hi = 31) => Math.max(lo, Math.min(hi, Math.round(n * f)));
const odd = (n) => (n % 2 ? n : n + 1);

/** A small recorder: blueprints draw into it, then the whole list is checked before anything is built. */
class Plan {
  constructor() { this.ops = []; }
  fill(x1, y1, z1, x2, y2, z2, b, mode = '') { this.ops.push({ t: 'fill', r: box(x1, y1, z1, x2, y2, z2), b, mode }); }
  set(x, y, z, b) { this.ops.push({ t: 'set', x, y, z, b }); }
  sign(x, y, z, lines, rot = 8) { this.ops.push({ t: 'sign', x, y, z, lines, rot }); }
  hollow(x1, y1, z1, x2, y2, z2, b) { this.fill(x1, y1, z1, x2, y2, z2, b, 'hollow'); }
  door(x, y, z, b, facing = 'south') { this.set(x, y, z, b + '[half=lower,facing=' + facing + ']'); this.set(x, y + 1, z, b + '[half=upper,facing=' + facing + ']'); }
  lamp(x, y, z, P) { this.set(x, y, z, P.fence); this.set(x, y + 1, z, P.fence); this.set(x, y + 2, z, 'lantern'); }
}

/** Pitched (gable) roof along X over x1..x2, z1..z2, starting at height y. */
function gableRoof(p, x1, z1, x2, z2, y, P) {
  const depth = z2 - z1 + 1, layers = Math.ceil(depth / 2);
  for (let i = 0; i < layers; i++) {
    const zs = z1 - 1 + i, zn = z2 + 1 - i;
    if (zs >= zn) { p.fill(x1 - 1, y + i, zs, x2 + 1, y + i, zs, P.slab); break; }
    p.fill(x1 - 1, y + i, zs, x2 + 1, y + i, zs, P.roof + '[facing=south]');
    p.fill(x1 - 1, y + i, zn, x2 + 1, y + i, zn, P.roof + '[facing=north]');
    if (i > 0) { p.fill(x1, y + i - 1, zs + 1, x1, y + i - 1, zn - 1, P.wall); p.fill(x2, y + i - 1, zs + 1, x2, y + i - 1, zn - 1, P.wall); } // gable ends
  }
}

export const BLUEPRINTS = {
  cottage: { name: 'Cosy Cottage', desc: 'Door, glass windows, a pitched roof and warm lanterns inside and out.', dims: [9, 6, 7],
    draw(p, o, P, f) {
      const w = odd(sc(9, f, 7, 17)), d = odd(sc(7, f, 5, 13)), h = sc(4, f, 3, 6), { x, y, z } = o, x2 = x + w - 1, z2 = z + d - 1, cx = x + (w >> 1);
      p.fill(x, y - 1, z, x2, y - 1, z2, P.floor);
      p.hollow(x, y, z, x2, y + h - 1, z2, P.wall);
      p.fill(x + 1, y, z + 1, x2 - 1, y + h - 1, z2 - 1, 'air');
      for (const [px, pz] of [[x, z], [x2, z], [x, z2], [x2, z2]]) p.fill(px, y, pz, px, y + h - 1, pz, P.frame);
      p.door(cx, y, z, P.door, 'north'); p.set(cx - 1, y + 2, z - 1, 'lantern'); p.set(cx + 1, y + 2, z - 1, 'lantern');
      for (const wx of [x + 2, x2 - 2]) { if (wx !== cx) { p.set(wx, y + 1, z, P.glass); } p.set(wx, y + 1, z2, P.glass); }
      p.set(x, y + 1, z + (d >> 1), P.glass); p.set(x2, y + 1, z + (d >> 1), P.glass);
      gableRoof(p, x, z, x2, z2, y + h, P);
      p.set(cx, y + h - 1, z + (d >> 1), 'lantern[hanging=true]'); p.set(x + 1, y, z2 - 1, 'crafting_table'); p.set(x2 - 1, y, z2 - 1, 'chest[facing=north]'); p.set(x + 1, y, z + 1, 'flower_pot');
      return box(x - 2, y - 1, z - 2, x2 + 2, y + h + Math.ceil(d / 2) + 1, z2 + 2);
    } },
  cabin: { name: 'Log Cabin', desc: 'Chunky log walls, a little porch with fence rails and hanging lanterns.', dims: [9, 6, 7],
    draw(p, o, P, f) {
      const w = odd(sc(9, f, 7, 15)), d = odd(sc(7, f, 5, 11)), h = sc(4, f, 3, 5), { x, y, z } = o, x2 = x + w - 1, z2 = z + d - 1, cx = x + (w >> 1);
      p.fill(x, y - 1, z - 3, x2, y - 1, z2, P.floor);
      p.hollow(x, y, z, x2, y + h - 1, z2, P.frame); p.fill(x + 1, y, z + 1, x2 - 1, y + h - 1, z2 - 1, 'air');
      p.door(cx, y, z, P.door, 'north');
      p.set(x + 2, y + 1, z, P.glass); p.set(x2 - 2, y + 1, z, P.glass); p.set(x + 2, y + 1, z2, P.glass); p.set(x2 - 2, y + 1, z2, P.glass);
      p.fill(x, y, z - 3, x, y, z - 1, P.fence); p.fill(x2, y, z - 3, x2, y, z - 1, P.fence); p.fill(x, y + 1, z - 3, x, y + h - 2, z - 3, P.fence); p.fill(x2, y + 1, z - 3, x2, y + h - 2, z - 3, P.fence);
      p.fill(x - 1, y + h, z - 4, x2 + 1, y + h, z2 + 1, P.slab);
      p.set(x + 1, y + h - 1, z - 3, 'lantern[hanging=true]'); p.set(x2 - 1, y + h - 1, z - 3, 'lantern[hanging=true]'); p.set(cx, y + h - 1, z + (d >> 1), 'lantern[hanging=true]');
      p.set(x + 1, y, z2 - 1, 'barrel'); p.set(x2 - 1, y, z2 - 1, 'crafting_table');
      return box(x - 2, y - 1, z - 5, x2 + 2, y + h + 1, z2 + 2);
    } },
  castle: { name: 'Mini Castle', desc: 'Four corner towers, battlements, a gate and lanterns along the walls.', dims: [17, 10, 17],
    draw(p, o, P, f) {
      const s = odd(sc(17, f, 13, 29)), h = sc(6, f, 5, 9), { x, y, z } = o, x2 = x + s - 1, z2 = z + s - 1, cx = x + (s >> 1), cz = z + (s >> 1);
      p.fill(x, y - 1, z, x2, y - 1, z2, P.trim);
      p.hollow(x, y, z, x2, y + h - 1, z2, P.wall); p.fill(x + 1, y, z + 1, x2 - 1, y + h - 1, z2 - 1, 'air');
      for (let i = x; i <= x2; i += 2) { p.set(i, y + h, z, P.wall); p.set(i, y + h, z2, P.wall); }
      for (let i = z; i <= z2; i += 2) { p.set(x, y + h, i, P.wall); p.set(x2, y + h, i, P.wall); }
      for (const [tx, tz] of [[x, z], [x2 - 2, z], [x, z2 - 2], [x2 - 2, z2 - 2]]) {
        p.hollow(tx, y, tz, tx + 2, y + h + 3, tz + 2, P.accent);
        p.fill(tx + 1, y, tz + 1, tx + 1, y + h + 2, tz + 1, 'air');
        p.fill(tx, y + h + 4, tz, tx + 2, y + h + 4, tz + 2, P.slab);
        p.set(tx + 1, y + h + 5, tz + 1, 'lantern');
        p.set(tx + 1, y, tz, 'air');
      }
      p.fill(cx - 2, y, cz - 2, cx + 2, y + h + 2, cz + 2, P.wall);
      p.fill(cx - 1, y, cz - 1, cx + 1, y + h + 1, cz + 1, 'air');
      p.fill(cx - 1, y + 3, cz - 1, cx + 1, y + 3, cz + 1, P.floor);
      p.door(cx, y, cz - 2, P.door, 'north');
      p.fill(cx - 1, y, z, cx + 1, y + 2, z, 'air');
      p.set(cx - 2, y + 3, z - 1, 'lantern'); p.set(cx + 2, y + 3, z - 1, 'lantern');
      for (let i = x + 4; i <= x2 - 4; i += 4) { p.set(i, y + 2, z + 1, 'lantern'); p.set(i, y + 2, z2 - 1, 'lantern'); }
      p.set(x + 2, y, z + 2, 'red_bed[facing=east,part=foot]'); p.set(x + 3, y, z + 2, 'red_bed[facing=east,part=head]');
      p.set(x2 - 2, y, z2 - 2, 'chest[facing=west]');
      p.set(cx, y, cx - x + z, 'glowstone');
      return box(x - 1, y - 1, z - 2, x2 + 1, y + h + 6, z2 + 1);
    } },
  tower: { name: 'Lookout Tower', desc: 'A tall tower with windows, a ladder inside and a lit lookout on top.', dims: [7, 18, 7],
    draw(p, o, P, f) {
      const s = sc(7, f, 5, 11), h = sc(14, f, 10, 24), { x, y, z } = o, x2 = x + s - 1, z2 = z + s - 1, cx = x + (s >> 1);
      p.fill(x, y - 1, z, x2, y - 1, z2, P.trim);
      p.hollow(x, y, z, x2, y + h - 1, z2, P.wall); p.fill(x + 1, y, z + 1, x2 - 1, y + h - 1, z2 - 1, 'air');
      p.door(cx, y, z, P.door, 'north');
      for (let ly = y + 3; ly < y + h - 1; ly += 4) { p.set(cx, ly, z2, P.glass); p.set(x, ly, z + (s >> 1), P.glass); p.set(x2, ly, z + (s >> 1), P.glass); p.set(x + 1, ly, z + 1, 'lantern'); }
      p.fill(cx, y, z2 - 1, cx, y + h - 1, z2 - 1, 'ladder[facing=north]');
      p.fill(x - 1, y + h, z - 1, x2 + 1, y + h, z2 + 1, P.floor); p.set(cx, y + h, z2 - 1, 'oak_trapdoor[half=top,facing=north]');
      for (let i = x - 1; i <= x2 + 1; i++) { p.set(i, y + h + 1, z - 1, P.fence); p.set(i, y + h + 1, z2 + 1, P.fence); }
      for (let i = z - 1; i <= z2 + 1; i++) { p.set(x - 1, y + h + 1, i, P.fence); p.set(x2 + 1, y + h + 1, i, P.fence); }
      for (const [lx, lz] of [[x - 1, z - 1], [x2 + 1, z - 1], [x - 1, z2 + 1], [x2 + 1, z2 + 1]]) p.set(lx, y + h + 2, lz, 'lantern');
      return box(x - 2, y - 1, z - 2, x2 + 2, y + h + 3, z2 + 2);
    } },
  treehouse: { name: 'Treehouse', desc: 'A chunky tree with a planked deck, railings, a ladder and a lantern-lit hut.', dims: [11, 14, 11],
    draw(p, o, P, f) {
      const r = sc(5, f, 4, 8), h = sc(7, f, 5, 10), { y } = o, cx = o.x + r, cz = o.z + r;
      p.fill(cx, y, cz, cx, y + h + 5, cz, /_log$/.test(P.frame) ? P.frame : 'oak_log');
      p.fill(cx, y, cz - 1, cx, y + h - 1, cz - 1, 'ladder[facing=north]');
      p.fill(cx - r, y + h, cz - r, cx + r, y + h, cz + r, P.floor); p.set(cx, y + h, cz - 1, 'oak_trapdoor[half=top,facing=north]');
      for (let i = -r; i <= r; i++) { p.set(cx + i, y + h + 1, cz - r, P.fence); p.set(cx + i, y + h + 1, cz + r, P.fence); p.set(cx - r, y + h + 1, cz + i, P.fence); p.set(cx + r, y + h + 1, cz + i, P.fence); }
      p.hollow(cx - 2, y + h + 1, cz + 1, cx + 2, y + h + 4, cz + r - 1, P.wall); p.fill(cx - 1, y + h + 1, cz + 2, cx + 1, y + h + 3, cz + r - 2, 'air');
      p.door(cx, y + h + 1, cz + 1, P.door, 'north'); p.set(cx, y + h + 3, cz + 2, 'lantern[hanging=true]');
      p.fill(cx - r, y + h + 6, cz - r, cx + r, y + h + 8, cz + r, 'oak_leaves[persistent=true]', 'keep');
      for (const [lx, lz] of [[cx - r, cz - r], [cx + r, cz - r], [cx - r, cz + r], [cx + r, cz + r]]) p.set(lx, y + h + 2, lz, 'lantern');
      p.set(cx + 1, y, cz - 2, 'lantern');
      return box(cx - r - 1, y - 1, cz - r - 1, cx + r + 1, y + h + 9, cz + r + 1);
    } },
  bridge: { name: 'Lantern Bridge', desc: 'A railed footbridge on arches with lantern posts every few blocks.', dims: [21, 6, 5],
    draw(p, o, P, f) {
      const L = sc(21, f, 11, 31), { x, y, z } = o, x2 = x + L - 1;
      p.fill(x, y + 2, z, x2, y + 2, z + 4, P.floor); p.fill(x, y + 2, z, x2, y + 2, z, P.trim); p.fill(x, y + 2, z + 4, x2, y + 2, z + 4, P.trim);
      p.fill(x, y + 3, z, x2, y + 3, z, P.fence); p.fill(x, y + 3, z + 4, x2, y + 3, z + 4, P.fence);
      for (let i = x + 4; i < x2 - 2; i += 6) { p.fill(i, y - 1, z, i, y + 1, z, P.accent); p.fill(i, y - 1, z + 4, i, y + 1, z + 4, P.accent); }
      for (let i = x; i <= x2; i += 5) { p.set(i, y + 4, z, 'lantern'); p.set(i, y + 4, z + 4, 'lantern'); }
      return box(x - 1, y - 1, z - 1, x2 + 1, y + 5, z + 5);
    } },
  fountain: { name: 'Town Fountain', desc: 'A stone basin with a glowing centre spout (pretend-water glass, so it never floods).', dims: [9, 6, 9],
    draw(p, o, P, f, pg) {
      // L2 (Round 5): real water is always refused, so PG-OFF fountains used to fall back to oak planks. Both modes now
      // use water-look blocks: light-blue glass for the pool, and (PG-Safe OFF) a prismarine spout top.
      const r = sc(4, f, 3, 6), { y } = o, cx = o.x + r, cz = o.z + r, water = 'light_blue_stained_glass';
      p.fill(cx - r, y - 1, cz - r, cx + r, y - 1, cz + r, P.trim);
      p.fill(cx - r, y, cz - r, cx + r, y, cz + r, P.accent); p.fill(cx - r + 1, y, cz - r + 1, cx + r - 1, y, cz + r - 1, water);
      p.fill(cx, y, cz, cx, y + 3, cz, P.trim); p.set(cx, y + 4, cz, 'sea_lantern');
      if (!pg) p.set(cx, y + 5, cz, 'prismarine');
      for (const [lx, lz] of [[cx - r - 1, cz - r - 1], [cx + r + 1, cz - r - 1], [cx - r - 1, cz + r + 1], [cx + r + 1, cz + r + 1]]) p.lamp(lx, y, lz, P);
      return box(cx - r - 2, y - 1, cz - r - 2, cx + r + 2, y + 6, cz + r + 2);
    } },
  garden: { name: 'Flower Garden', desc: 'Flower beds, leafy hedges, a gravel path, a bench and lamp posts.', dims: [13, 4, 11],
    draw(p, o, P, f) {
      const w = odd(sc(13, f, 9, 25)), d = odd(sc(11, f, 7, 21)), { x, y, z } = o, x2 = x + w - 1, z2 = z + d - 1, cx = x + (w >> 1);
      const flowers = ['poppy', 'dandelion', 'cornflower', 'allium', 'oxeye_daisy', 'azure_bluet', 'red_tulip', 'pink_tulip'];
      p.fill(x, y - 1, z, x2, y - 1, z2, 'grass_block'); p.fill(cx - 1, y - 1, z, cx + 1, y - 1, z2, 'gravel');
      for (let i = x; i <= x2; i++) { p.set(i, y, z, 'oak_leaves[persistent=true]'); p.set(i, y, z2, 'oak_leaves[persistent=true]'); }
      for (let i = z; i <= z2; i++) { p.set(x, y, i, 'oak_leaves[persistent=true]'); p.set(x2, y, i, 'oak_leaves[persistent=true]'); }
      p.fill(cx - 1, y, z, cx + 1, y, z, 'air');
      let k = 0; for (let bz = z + 2; bz <= z2 - 2; bz += 2) for (let bx = x + 2; bx <= x2 - 2; bx++) if (Math.abs(bx - cx) > 2) p.set(bx, y, bz, flowers[(k++) % flowers.length]);
      p.set(cx - 2, y, z2 - 2, P.roof + '[facing=south]'); p.set(cx + 2, y, z2 - 2, P.roof + '[facing=south]');
      for (const [lx, lz] of [[cx - 2, z + 1], [cx + 2, z + 1], [cx - 2, z2 - 1], [cx + 2, z2 - 1]]) p.lamp(lx, y, lz, P);
      return box(x - 1, y - 1, z - 1, x2 + 1, y + 4, z2 + 1);
    } },
  statue: { name: 'Hero Statue', desc: 'A blocky hero on a lit pedestal with a name plaque.', dims: [7, 13, 7],
    draw(p, o, P, f) {
      const k = f >= 1.3 ? 2 : 1, { x, y, z } = o, cx = x + 3, cz = z + 3;
      p.fill(x, y - 1, z, x + 6, y, z + 6, P.trim); p.fill(x + 1, y + 1, z + 1, x + 5, y + 1, z + 5, P.accent);
      const b = y + 2;
      p.fill(cx - k, b, cz, cx - k, b + 2 * k, cz, P.wall); p.fill(cx + k, b, cz, cx + k, b + 2 * k, cz, P.wall);
      p.fill(cx - k, b + 2 * k + 1, cz, cx + k, b + 5 * k, cz, P.wall);
      p.fill(cx - 2 * k, b + 3 * k, cz, cx - 2 * k, b + 5 * k, cz, P.frame); p.fill(cx + 2 * k, b + 4 * k, cz, cx + 2 * k, b + 6 * k + 1, cz, P.frame);
      p.fill(cx - k, b + 5 * k + 1, cz, cx + k, b + 6 * k + 1, cz, P.accent);
      p.sign(cx, y, z - 1, ['Our Hero', 'Built with', 'Simple AI', 'Bridge'], 8);
      for (const [lx, lz] of [[x, z], [x + 6, z], [x, z + 6], [x + 6, z + 6]]) p.set(lx, y + 1, lz, 'lantern');
      return box(x - 1, y - 1, z - 2, x + 7, b + 6 * k + 3, z + 7);
    } },
  secret_base: { name: 'Secret Base', desc: 'A leafy hill hiding a glowstone-lit room with chests and a hidden door.', dims: [11, 7, 11],
    draw(p, o, P, f) {
      const s = odd(sc(11, f, 9, 17)), h = sc(5, f, 4, 7), { x, y, z } = o, x2 = x + s - 1, z2 = z + s - 1, cx = x + (s >> 1);
      p.fill(x, y - 1, z, x2, y - 1, z2, P.trim);
      p.fill(x, y, z, x2, y + h, z2, P.accent); p.fill(x + 1, y, z + 1, x2 - 1, y + h - 1, z2 - 1, 'air');
      p.fill(x - 1, y + h + 1, z - 1, x2 + 1, y + h + 1, z2 + 1, 'oak_leaves[persistent=true]');
      for (const i of [x, x2]) p.fill(i, y + 1, z, i, y + h, z2, 'oak_leaves[persistent=true]', 'replace');
      p.fill(x, y + 1, z, x2, y + h, z, 'oak_leaves[persistent=true]'); p.fill(x + 1, y, z, x2 - 1, y, z, P.accent);
      p.set(cx, y, z, 'air'); p.set(cx, y + 1, z, 'oak_leaves[persistent=true]');
      p.set(cx, y + h - 1, z + (s >> 1), 'glowstone'); p.set(x + 1, y + h - 1, z + 1, 'glowstone'); p.set(x2 - 1, y + h - 1, z2 - 1, 'glowstone');
      p.set(x + 1, y, z2 - 1, 'chest[facing=north]'); p.set(x2 - 1, y, z2 - 1, 'chest[facing=north]'); p.set(x2 - 1, y, z + 1, 'crafting_table'); p.set(x + 1, y, z + 1, 'bookshelf');
      p.set(cx + 2, y, z - 1, 'lantern');
      p.sign(cx - 1, y, z - 1, ['Nothing to', 'see here...', '', '(push leaves)'], 8);
      return box(x - 2, y - 1, z - 2, x2 + 2, y + h + 2, z2 + 2);
    } },
  market_stall: { name: 'Market Stall', desc: 'A striped awning, a counter with barrels and a shop sign.', dims: [7, 5, 5],
    draw(p, o, P, f) {
      const w = odd(sc(7, f, 5, 11)), { x, y, z } = o, x2 = x + w - 1;
      p.fill(x, y - 1, z, x2, y - 1, z + 4, P.floor);
      for (const px of [x, x2]) for (const pz of [z, z + 4]) p.fill(px, y, pz, px, y + 2, pz, P.fence);
      for (let i = x; i <= x2; i++) p.fill(i, y + 3, z - 1, i, y + 3, z + 4, i % 2 ? P.awning : 'white_wool');
      p.fill(x + 1, y, z + 1, x2 - 1, y, z + 1, 'barrel'); p.fill(x + 1, y, z + 3, x2 - 1, y, z + 3, 'oak_planks');
      p.set(x + 1, y + 1, z + 3, 'flower_pot'); p.set(x2 - 1, y + 1, z + 3, 'lantern'); p.set(x + 1, y + 2, z, 'lantern[hanging=true]'); p.set(x2 - 1, y + 2, z, 'lantern[hanging=true]');
      p.sign(x + (w >> 1), y, z - 1, ['~ Market ~', 'Fresh stuff', 'Fair prices', 'Open today!'], 8);
      return box(x - 1, y - 1, z - 2, x2 + 1, y + 4, z + 5);
    } },
  village_square: { name: 'Village Square', desc: 'A paved plaza with a lit well, benches, flower pots, lamp posts and a notice board.', dims: [17, 6, 17],
    draw(p, o, P, f) {
      const s = odd(sc(17, f, 13, 29)), { x, y, z } = o, x2 = x + s - 1, z2 = z + s - 1, c = s >> 1, cx = x + c, cz = z + c;
      p.fill(x, y - 1, z, x2, y - 1, z2, P.trim); p.fill(x + 2, y - 1, z + 2, x2 - 2, y - 1, z2 - 2, 'dirt_path'); p.fill(cx - 3, y - 1, cz - 3, cx + 3, y - 1, cz + 3, P.accent);
      p.hollow(cx - 1, y, cz - 1, cx + 1, y, cz + 1, P.wall); p.set(cx, y, cz, 'light_blue_stained_glass');
      for (const [px, pz] of [[cx - 1, cz - 1], [cx + 1, cz - 1], [cx - 1, cz + 1], [cx + 1, cz + 1]]) p.fill(px, y + 1, pz, px, y + 2, pz, P.fence);
      p.fill(cx - 1, y + 3, cz - 1, cx + 1, y + 3, cz + 1, P.slab); p.set(cx, y + 2, cz, 'lantern[hanging=true]');
      for (const [lx, lz] of [[x + 1, z + 1], [x2 - 1, z + 1], [x + 1, z2 - 1], [x2 - 1, z2 - 1], [cx, z + 1], [cx, z2 - 1], [x + 1, cz], [x2 - 1, cz]]) p.lamp(lx, y, lz, P);
      for (const bx of [cx - 5, cx + 5]) { p.set(bx, y, cz - 5, P.roof + '[facing=south]'); p.set(bx, y, cz + 5, P.roof + '[facing=north]'); }
      for (const [fx, fz] of [[cx - 4, cz - 4], [cx + 4, cz - 4], [cx - 4, cz + 4], [cx + 4, cz + 4]]) p.set(fx, y, fz, 'flower_pot');
      p.sign(cx + 3, y, z + 2, ['Village Notice', 'Be kind,', 'build big,', 'have fun!'], 8);
      return box(x - 1, y - 1, z - 1, x2 + 1, y + 4, z2 + 1);
    } },
};
export const BLUEPRINT_IDS = Object.keys(BLUEPRINTS);

/** Is this block OK in a blueprint? PG-Safe ON = the Kids-Safe allowlist; OFF = anything except the never list. */
export function blueprintBlockOk(b, { pg = true, extraBlocks = false } = {}) {
  const id = base(b);
  if (!/^[a-z0-9_]{1,48}$/.test(id)) return false;
  if (id === 'air') return true;
  if (extraBlocks && blockAllowed(id, { pg, extraBlocks: true })) return true;
  if (pg && (NEVER_IN_BLUEPRINTS.has(id) || /campfire/.test(id))) return false;
  if (!pg && ['command_block', 'repeating_command_block', 'chain_command_block', 'structure_block', 'structure_void', 'jigsaw', 'barrier', 'bedrock'].includes(id)) return false;
  return blockAllowed(id, { pg, extraBlocks }) || (pg && blockAllowed(id.replace(/_wall_sign$/, '_sign'), { pg, extraBlocks }));
}

/**
 * Plan a blueprint. Returns { id, name, style, size, bounds, ops, rejected, lights }. Nothing is built here.
 * Every block is checked; a disallowed one (from a style or a "material" override) is swapped for a safe block.
 */
export function planBlueprint({ blueprint = 'cottage', style = 'oak', size = 'medium', material } = {}, origin, { pg = true, extraBlocks = false } = {}) {
  const id = own(BLUEPRINTS, String(blueprint).toLowerCase()) ? String(blueprint).toLowerCase() : null;
  if (!id) throw new ToolError('Blueprints: ' + BLUEPRINT_IDS.join(', '));
  const sId = styleId(style) || 'oak';
  const zId = own(SIZES, String(size).toLowerCase()) ? String(size).toLowerCase() : 'medium';
  const P = { ...STYLES[sId] }, rejected = [];
  if (material !== undefined && material !== null && material !== '') {
    const m = base(String(material).toLowerCase());
    if (blueprintBlockOk(m, { pg, extraBlocks }) && m !== 'air') P.wall = m; else rejected.push(m);
  }
  const p = new Plan();
  const bounds = BLUEPRINTS[id].draw(p, origin, P, SIZES[zId], pg);
  // Safety pass: swap anything not allowed for the style's plain wall block (and report it).
  for (const op of p.ops) if (op.b && !blueprintBlockOk(op.b, { pg, extraBlocks })) { rejected.push(base(op.b)); op.b = STYLES.oak.wall; }
  // Auto-lighting: every blueprint ends up with lights inside AND out, so dark corners don't spawn surprise mobs.
  let lights = p.ops.filter((op) => op.b && LIGHT_BLOCKS.has(base(op.b))).length;
  if (lights < 2) { for (const [lx, lz] of [[bounds.x1, bounds.z1], [bounds.x2, bounds.z2]]) p.set(lx, origin.y, lz, 'lantern'); lights += 2; }
  if (bounds.y1 < MIN_Y || bounds.y2 > MAX_Y) throw new ToolError('That spot is too high or too low for the ' + BLUEPRINTS[id].name + '. Pick a y nearer the ground.');
  return { id, name: BLUEPRINTS[id].name, style: sId, styleName: STYLES[sId].name, size: zId, styleFallback: !styleId(style), bounds, ops: p.ops, rejected: [...new Set(rejected)], lights, sitePrep: sitePrep(id, bounds, origin, P) };
}

/**
 * v0.9.1: the site preparation for a blueprint (pure, for tests too).
 *  - clear: the build area from ground level (origin y) up to the top of the build becomes air first, so trees, leaves
 *    and tall grass inside it never poke through walls or roofs.
 *  - skirt: a foundation of the style's trim block in the SKIRT_DEPTH layers under the floor, placed with
 *    "replace air" so it only fills gaps (solid ground is never touched).
 *  - snapshot: the area Undo must save (the build bounds plus the skirt).
 */
export function sitePrep(id, bounds, origin, P = STYLES.oak) {
  const clear = box(bounds.x1, origin.y, bounds.z1, bounds.x2, bounds.y2, bounds.z2);
  const skirt = NO_SKIRT.has(id) ? null : { region: box(bounds.x1 + 1, Math.max(MIN_Y, bounds.y1 - SKIRT_DEPTH), bounds.z1 + 1, bounds.x2 - 1, bounds.y1 - 1, bounds.z2 - 1), block: P.trim };
  const snapshot = box(bounds.x1, skirt ? skirt.region.y1 : bounds.y1, bounds.z1, bounds.x2, bounds.y2, bounds.z2);
  return { clear, skirt, snapshot };
}

/**
 * Reads what a small AI (or a person) asked for. Accepts an object, or text with JSON somewhere in it (code fences,
 * chatter, trailing commas). Broken JSON, an unknown blueprint or a banned block never crashes: we fall back to a safe
 * cottage / the style's own materials and report fallback: true with the reason.
 */
export function parseBlueprintRequest(raw, { pg = true, extraBlocks = false } = {}) {
  let obj = null, reason = null;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) obj = raw;
  else if (typeof raw === 'string') {
    const t = raw.slice(0, 4000), a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a >= 0 && b > a) { try { obj = JSON.parse(t.slice(a, b + 1).replace(/,\s*([}\]])/g, '$1')); } catch { reason = 'The AI answer was not valid JSON'; } }
    else reason = 'The AI answer had no JSON in it';
    if (!obj) { const w = (t.toLowerCase().match(/[a-z_]+/g) || []).find((x) => own(BLUEPRINTS, x)); if (w) obj = { blueprint: w }; }
  } else reason = 'Nothing was asked for';
  obj = obj && typeof obj === 'object' ? obj : {};
  const want = String(obj.blueprint ?? obj.build ?? obj.type ?? '').toLowerCase().replace(/[\s-]+/g, '_');
  const out = { blueprint: own(BLUEPRINTS, want) ? want : 'cottage', style: styleId(obj.style) || 'oak',
    size: own(SIZES, String(obj.size || '').toLowerCase()) ? String(obj.size).toLowerCase() : 'medium', material: undefined, fallback: false, rejected: [] };
  if (want && !own(BLUEPRINTS, want)) { out.fallback = true; reason = reason || ('"' + clean(want, 24) + '" is not in the blueprint library'); }
  if (!want && reason) out.fallback = true;
  const mats = [obj.material, ...(Array.isArray(obj.blocks) ? obj.blocks : []), ...(Array.isArray(obj.materials) ? obj.materials : [])].filter((m) => typeof m === 'string').slice(0, 12);
  for (const m of mats) { const id = base(m.toLowerCase()); if (blueprintBlockOk(id, { pg, extraBlocks }) && id !== 'air') { if (!out.material) out.material = id; } else out.rejected.push(clean(id, 30)); }
  if (out.rejected.length) out.fallback = true, reason = reason || ('Refused unsafe blocks: ' + out.rejected.join(', '));
  out.reason = reason;
  if (reason) out.fallback = true;
  return out;
}

/** Builds blueprints with Undo through the shared Builder. */
export class BlueprintLibrary {
  constructor({ conn, features, emit = () => {}, onBuilt = null }) { Object.assign(this, { conn, features, emit, onBuilt }); }
  list() {
    return { blueprints: BLUEPRINT_IDS.map((id) => ({ id, name: BLUEPRINTS[id].name, description: BLUEPRINTS[id].desc })), styles: Object.entries(STYLES).map(([id, s]) => ({ id, name: s.name })),
      sizes: Object.keys(SIZES), combinations: BLUEPRINT_IDS.length * Object.keys(STYLES).length * Object.keys(SIZES).length };
  }
  async build(a = {}) {
    const extraBlocks = !!this.features.extraBlocks;
    const req = a.request !== undefined ? parseBlueprintRequest(a.request, { pg: this.features.pg, extraBlocks }) : { blueprint: a.blueprint || 'cottage', style: a.style, size: a.size, material: a.material, fallback: false, rejected: [] };
    const o = await originFor(this.features, this.conn, { x: a.x, y: a.y, z: a.z, near: a.near }, 4);
    const plan = planBlueprint(req, o, { pg: this.features.pg, extraBlocks });
    const label = plan.styleName === 'Oak' ? plan.name : plan.styleName + ' ' + plan.name;
    // v0.9.1: the snapshot covers the cleared site and the foundation skirt, so Undo puts trees and ground back too.
    const prep = plan.sitePrep, clearSite = a.clearSite !== false, foundation = a.foundation !== false && !!prep.skirt;
    const entry = await this.features.snapshotInto(label, 'blueprint', clearSite || foundation ? prep.snapshot : plan.bounds);
    const b = new Builder(this.conn); b.filter = (t) => this.features.filterText(t);
    if (clearSite) await b.fill(prep.clear, 'air'); // trees, leaves and grass inside the build area go first
    if (foundation) await b.fill(prep.skirt.region, prep.skirt.block, 'replace', 'air'); // only fills gaps under the floor
    for (const op of plan.ops) {
      if (op.t === 'fill') await b.fill(op.r, op.b, op.mode);
      else if (op.t === 'set') await b.set(op.x, op.y, op.z, op.b);
      else if (op.t === 'sign') await b.sign(op.x, op.y, op.z, op.lines, op.rot);
    }
    const st = b.stats();
    this.features.logEvent('build', 'Built ' + label);
    await this.conn.command('tellraw @a ' + asciiJson({ text: '🏡 Built: ' + label + ' (Undo is one click away)', color: 'aqua' })).catch(() => {});
    const res = { ok: st.errors.length === 0, id: entry.id, blueprint: plan.id, label, style: plan.style, size: plan.size, bounds: plan.bounds, lights: plan.lights, siteCleared: clearSite, foundationSkirt: foundation, rejected: [...new Set([...(req.rejected || []), ...plan.rejected])],
      fallback: !!req.fallback, fallbackReason: req.reason || null, ...st, undoAvailable: this.features.history.length, undoLabel: this.features.undoLabel(),
      message: 'Built a ' + label + '.' + (req.fallback ? ' (' + (req.reason || 'used a safe fallback') + ', so I built a safe blueprint instead.)' : '') };
    if (a.moveNpcsIn && this.onBuilt) { try { res.npcs = await this.onBuilt(plan, entry); } catch (e) { res.npcs = { ok: false, error: e.message }; } }
    return res;
  }
}
