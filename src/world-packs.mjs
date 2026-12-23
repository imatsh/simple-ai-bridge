// Starter World Packs: big, hand-crafted, one-click starter areas for flat or survival worlds.
// Every pack snapshots its whole footprint first (undo_last_build restores it), and every /fill is chunked
// under Minecraft's 32,768-block limit by the shared Builder.
// Packs: family_flat, fort_battle, streamer_stage and mega_collab (8 team bases around a Chaos Dome).
//
// Anyone standing inside the footprint is moved just outside it (/tp) before building. Fort Battle's teams and
// scoreboard are prefixed sab_fort_* / sab_fortwars, and undo removes them along with the pack's landmarks.
// What this file touches: only Minecraft /fill, /setblock, /tp, /team, /scoreboard and /setworldspawn (opt-in) commands through
// your RCON connection, plus landmark names in data/landmarks.json. It makes no network calls of its own,
// has no telemetry and uses no npm packages.
import { ToolError, clean, own } from './config.mjs';
import { Builder, box } from './blocks.mjs';
import { originFor } from './pro-modes.mjs';
import { MIN_Y, MAX_Y } from './features.mjs';

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const FLOWERS = ['poppy', 'dandelion', 'cornflower', 'oxeye_daisy', 'allium', 'azure_bluet', 'red_tulip', 'pink_tulip'];

async function lampPost(b, x, y, z, base = 'cobblestone_wall') { await b.set(x, y, z, base); await b.fill(box(x, y + 1, z, x, y + 2, z), 'spruce_fence'); await b.set(x, y + 3, z, 'lantern'); }
async function tree(b, x, y, z) {
  await b.fill(box(x - 2, y + 3, z - 2, x + 2, y + 4, z + 2), 'oak_leaves[persistent=true]');
  await b.fill(box(x - 1, y + 5, z - 1, x + 1, y + 5, z + 1), 'oak_leaves[persistent=true]');
  await b.set(x, y + 6, z, 'oak_leaves[persistent=true]');
  await b.fill(box(x, y, z, x, y + 4, z), 'oak_log');
}
const lines = (s) => String(s).split('|');

// ------------------------------------------------------------------ family_flat
function familyFlat(o, { pg }) {
  const { x, y, z } = o, H = 56, R = rng(x * 31 + z * 17 + 1);
  const plots = [[1, 1, 'Plot 1', 'Sunny corner'], [-1, 1, 'Plot 2', 'Garden spot'], [-1, -1, 'Plot 3', 'Big ideas'], [1, -1, 'Plot 4', 'Dream house']];
  const landmarks = [{ name: 'Family Hub', kind: 'spawn', x, y, z }];
  for (const [sx, sz, name] of plots) landmarks.push({ name: 'Family ' + name, kind: 'plot', x: x + sx * 27, y, z: z + sz * 27, note: '40x40 build plot' }, { name: 'Family ' + name + ' Chest', kind: 'loot', x: x + sx * 27, y, z: z + sz * 9 });
  return {
    bounds: box(x - H, y - 1, z - H, x + H, y + 16, z + H), spawn: { x, y, z: z + 6 }, landmarks,
    build: async (b) => {
      await b.clear(box(x - H, y, z - H, x + H, y + 16, z + H));
      await b.fill(box(x - H, y - 1, z - H, x + H, y - 1, z + H), 'grass_block');
      // Wide country roads with cobblestone curbs and worn patches
      await b.fill(box(x - H, y - 1, z - 4, x + H, y - 1, z + 4), 'dirt_path');
      await b.fill(box(x - 4, y - 1, z - H, x + 4, y - 1, z + H), 'dirt_path');
      for (const s of [-5, 5]) { await b.fill(box(x - H, y - 1, z + s, x + H, y - 1, z + s), 'cobblestone'); await b.fill(box(x + s, y - 1, z - H, x + s, y - 1, z + H), 'cobblestone'); }
      for (let i = 0; i < 70; i++) { const along = Math.floor(R() * (2 * H)) - H, off = Math.floor(R() * 9) - 4, bl = ['coarse_dirt', 'gravel', 'rooted_dirt', 'mossy_cobblestone'][Math.floor(R() * 4)]; await (R() < 0.5 ? b.set(x + along, y - 1, z + off, bl) : b.set(x + off, y - 1, z + along, bl)); }
      // Plaza: cobblestone ring, oak deck, andesite heart
      await b.fill(box(x - 12, y - 1, z - 12, x + 12, y - 1, z + 12), 'cobblestone');
      await b.fill(box(x - 8, y - 1, z - 8, x + 8, y - 1, z + 8), 'oak_planks');
      await b.fill(box(x - 3, y - 1, z - 3, x + 3, y - 1, z + 3), 'polished_andesite');
      for (let i = 0; i < 24; i++) { const a = Math.floor(R() * 25) - 12, c = (R() < 0.5 ? -1 : 1) * (9 + Math.floor(R() * 4)); await b.set(x + (i % 2 ? a : c), y - 1, z + (i % 2 ? c : a), 'mossy_cobblestone'); }
      // Main campfire with four benches
      await b.set(x, y, z, pg ? 'lantern' : 'campfire');
      await b.fill(box(x - 2, y, z - 1, x - 2, y, z + 1), 'oak_stairs[facing=west]'); await b.fill(box(x + 2, y, z - 1, x + 2, y, z + 1), 'oak_stairs[facing=east]');
      await b.fill(box(x - 1, y, z - 2, x + 1, y, z - 2), 'oak_stairs[facing=north]'); await b.fill(box(x - 1, y, z + 2, x + 1, y, z + 2), 'oak_stairs[facing=south]');
      // Two cosy campfire nooks and two shade trees in planters
      for (const [nx, nz] of [[7, -7], [-7, 7]]) { await b.set(x + nx, y, z + nz, pg ? 'lantern' : 'campfire'); await b.fill(box(x + nx - 1, y, z + nz - 2, x + nx + 1, y, z + nz - 2), 'spruce_stairs[facing=north]'); await b.fill(box(x + nx - 1, y, z + nz + 2, x + nx + 1, y, z + nz + 2), 'spruce_stairs[facing=south]'); }
      for (const [tx, tz] of [[7, 7], [-7, -7]]) { await b.fill(box(x + tx - 1, y - 1, z + tz - 1, x + tx + 1, y - 1, z + tz + 1), 'grass_block'); await tree(b, x + tx, y, z + tz); await b.set(x + tx + 1, y, z + tz, 'red_tulip'); await b.set(x + tx - 1, y, z + tz, 'oxeye_daisy'); }
      for (const cx of [-11, 11]) for (const cz of [-11, 11]) await lampPost(b, x + cx, y, z + cz, 'mossy_cobblestone_wall');
      await b.sign(x, y, z + 4, lines('Welcome home!|Family Flat|Be kind and|build big :)'), 0);
      await b.sign(x, y, z - 4, lines('Plots this way|1 NE   2 NW|3 SW   4 SE|Have fun!'), 8);
      // Flower-lined paths with lamp posts
      for (let d = 14; d <= H - 2; d += 2) for (const sd of [-1, 1]) for (const side of [-6, 6]) {
        const fl = FLOWERS[(d / 2 + (side > 0 ? 1 : 0)) % FLOWERS.length];
        await b.set(x + sd * d, y, z + side, fl); await b.set(x + side, y, z + sd * d, fl);
      }
      for (const d of [19, 31, 43]) for (const sd of [-1, 1]) for (const side of [-6, 6]) { await lampPost(b, x + sd * d, y, z + side); await lampPost(b, x + side, y, z + sd * d); }
      // Four huge 40x40 family plots
      for (const [sx, sz, name, motto] of plots) {
        const ax = x + sx * 8, bx = x + sx * 47, az = z + sz * 8, bz = z + sz * 47;
        const P = box(ax, y, az, bx, y, bz);
        await b.walls(P, 'spruce_fence');
        const gx = x + sx * 27, gz = az;
        await b.fill(box(gx - 1, y, gz, gx + 1, y, gz), 'air');
        await b.set(gx - 2, y + 1, gz, 'lantern'); await b.set(gx + 2, y + 1, gz, 'lantern');
        for (const [cx, cz] of [[ax, az], [ax, bz], [bx, az], [bx, bz]]) await lampPost(b, cx, y, cz, 'mossy_cobblestone_wall');
        await b.fill(box(gx - 1, y - 1, gz, gx + 1, y - 1, gz + sz * 5), 'dirt_path');
        await b.sign(gx + 2, y, gz - sz, lines(name + '|' + motto + '|40 x 40 blocks|All yours!'), sz > 0 ? 8 : 0);
        await b.chest(gx - 2, y, gz + sz, [['oak_log', 64], ['cobblestone', 64], ['oak_planks', 64], ['glass', 32], ['torch', 32], ['bread', 16], ['oak_sapling', 4], ['white_bed', 1], ['stone_pickaxe', 1], ['stone_axe', 1], ['poppy', 8], ['lantern', 4]]);
        await b.set(gx + 2, y, gz + sz, 'crafting_table'); await b.set(gx + 3, y, gz + sz, 'barrel');
        for (let i = 0; i < 25; i++) await b.set(ax + sx * (2 + Math.floor(R() * 36)), y, az + sz * (7 + Math.floor(R() * 31)), R() < 0.7 ? 'fern' : FLOWERS[Math.floor(R() * FLOWERS.length)]);
      }
    },
  };
}

// ------------------------------------------------------------------ fort_battle
function fortBattle(o, { pg }) {
  const { x, y, z } = o, R = rng(x * 13 + z * 7 + 2);
  const teams = [['red', -1], ['blue', 1]];
  const landmarks = [{ name: 'Loot Bridge', kind: 'loot', x, y, z }];
  for (const [t, sx] of teams) landmarks.push({ name: t[0].toUpperCase() + t.slice(1) + ' Castle', kind: 'base', x: x + sx * 60, y, z }, { name: t[0].toUpperCase() + t.slice(1) + ' Respawn', kind: 'spawn', x: x + sx * 60, y, z });
  const gear = pg ? [['snowball', 16], ['snowball', 16], ['egg', 16], ['wooden_sword', 1], ['leather_chestplate', 1], ['bread', 16], ['oak_planks', 64], ['ladder', 16], ['torch', 16]]
    : [['bow', 1], ['arrow', 32], ['stone_sword', 1], ['iron_chestplate', 1], ['shield', 1], ['bread', 16], ['oak_planks', 64], ['ladder', 16], ['torch', 16]];
  return {
    bounds: box(x - 80, y - 6, z - 42, x + 80, y + 27, z + 42), spawn: { x, y, z }, landmarks,
    build: async (b) => {
      await b.clear(box(x - 80, y, z - 42, x + 80, y + 27, z + 42));
      await b.fill(box(x - 80, y - 1, z - 42, x + 80, y - 1, z + 42), 'grass_block');
      for (let i = 0; i < 90; i++) await b.set(x - 78 + Math.floor(R() * 157), y - 1, z - 40 + Math.floor(R() * 81), ['coarse_dirt', 'podzol', 'gravel', 'dirt_path'][Math.floor(R() * 4)]);
      // Moat with mossy stone banks
      await b.fill(box(x - 6, y - 5, z - 42, x + 6, y - 1, z + 42), 'air');
      await b.fill(box(x - 5, y - 5, z - 42, x + 5, y - 5, z + 42), 'gravel');
      await b.fill(box(x - 6, y - 5, z - 42, x - 6, y - 1, z + 42), 'stone_bricks'); await b.fill(box(x + 6, y - 5, z - 42, x + 6, y - 1, z + 42), 'stone_bricks');
      await b.fill(box(x - 6, y - 5, z - 42, x + 6, y - 3, z + 42), 'mossy_stone_bricks', 'replace', 'minecraft:stone_bricks');
      await b.fill(box(x - 5, y - 4, z - 42, x + 5, y - 2, z + 42), pg ? 'blue_stained_glass' : 'water');
      // Long centre loot bridge
      await b.fill(box(x - 43, y - 1, z - 3, x + 43, y - 1, z + 3), 'dark_oak_planks');
      await b.fill(box(x - 43, y - 1, z, x + 43, y - 1, z), 'stripped_dark_oak_log[axis=x]');
      for (const s of [-3, 3]) await b.fill(box(x - 43, y - 1, z + s, x + 43, y - 1, z + s), 'spruce_log[axis=x]');
      for (const s of [-4, 4]) await b.fill(box(x - 43, y, z + s, x + 43, y, z + s), 'dark_oak_fence');
      for (let i = -40; i <= 40; i += 8) for (const s of [-4, 4]) { await b.fill(box(x + i, y + 1, z + s, x + i, y + 2, z + s), 'dark_oak_fence'); await b.set(x + i, y + 3, z + s, 'lantern'); }
      for (const px of [-3, 3]) for (const pz of [-3, 3]) await b.fill(box(x + px, y - 5, z + pz, x + px, y - 2, z + pz), 'stone_bricks');
      await b.fill(box(x - 6, y - 1, z - 6, x + 6, y - 1, z + 6), 'spruce_planks');
      await b.walls(box(x - 6, y - 1, z - 6, x + 6, y - 1, z + 6), 'dark_oak_log');
      await b.set(x, y - 1, z, 'chiseled_stone_bricks');
      await b.walls(box(x - 7, y, z - 7, x + 7, y, z + 7), 'dark_oak_fence');
      for (const s of [-7, 7]) await b.fill(box(x + s, y, z - 3, x + s, y, z + 3), 'air');
      for (const s of [-4, 4]) { await b.fill(box(x - 6, y, z + s, x - 4, y, z + s), 'air'); await b.fill(box(x + 4, y, z + s, x + 6, y, z + s), 'air'); }
      for (const cx of [-7, 7]) for (const cz of [-7, 7]) { await b.fill(box(x + cx, y + 1, z + cz, x + cx, y + 2, z + cz), 'dark_oak_fence'); await b.set(x + cx, y + 3, z + cz, 'lantern'); }
      for (const [cx, cz] of [[-2, -2], [2, -2], [-2, 2], [2, 2]]) await b.chest(x + cx, y, z + cz, [['golden_apple', 2], ['cooked_beef', 8], ['cobblestone', 64], ...(pg ? [['snowball', 16]] : [['arrow', 16]])]);
      await b.sign(x, y, z + 5, lines('Loot Bridge|Grab it|and run!|'), 0);
      // Cover trenches and barricades
      for (const sx of [-1, 1]) {
        for (const [z1, z2] of [[-24, -5], [5, 24]]) {
          await b.fill(box(x + sx * 27, y - 2, z + z1, x + sx * 29, y - 1, z + z2), 'air');
          await b.fill(box(x + sx * 27, y - 3, z + z1, x + sx * 29, y - 3, z + z2), 'coarse_dirt');
          await b.fill(box(x + sx * 26, y - 2, z + z1, x + sx * 26, y - 1, z + z2), 'spruce_planks');
          await b.fill(box(x + sx * 30, y - 2, z + z1, x + sx * 30, y - 1, z + z2), 'spruce_planks');
        }
        for (const bz of [-20, -12, 12, 20]) {
          await b.fill(box(x + sx * 24, y, z + bz - 1, x + sx * 24, y + 1, z + bz), 'hay_block');
          await b.set(x + sx * 24, y, z + bz + 1, 'cobblestone_wall'); await b.set(x + sx * 24, y, z + bz - 2, 'spruce_fence'); await b.set(x + sx * 24, y + 2, z + bz, 'barrel');
        }
      }
      // Weathered stone-brick and dark-oak castles
      for (const [team, sx] of teams) {
        const cx = x + sx * 60, fx = cx - sx * 16, back = cx + sx * 16;
        await b.fill(box(cx - 17, y - 1, z - 17, cx + 17, y - 1, z + 17), 'cobblestone');
        await b.fill(box(cx - 15, y - 1, z - 15, cx + 15, y - 1, z + 15), 'spruce_planks');
        await b.walls(box(cx - 16, y, z - 16, cx + 16, y + 17, z + 16), 'stone_bricks');
        await b.fill(box(cx - 16, y, z - 16, cx + 16, y + 2, z + 16), 'mossy_stone_bricks', 'replace', 'minecraft:stone_bricks');
        for (let i = 0; i < 70; i++) { const f = Math.floor(R() * 4), t = Math.floor(R() * 33) - 16, hh = y + 3 + Math.floor(R() * 13); await b.set(f < 2 ? cx + (f ? 16 : -16) : cx + t, hh, f < 2 ? z + t : z + (f === 2 ? 16 : -16), R() < 0.6 ? 'cracked_stone_bricks' : 'mossy_stone_bricks'); }
        for (const p of [-8, 8]) { await b.fill(box(cx - 16, y, z + p, cx - 16, y + 15, z + p), 'dark_oak_log'); await b.fill(box(cx + 16, y, z + p, cx + 16, y + 15, z + p), 'dark_oak_log'); await b.fill(box(cx + p, y, z - 16, cx + p, y + 15, z - 16), 'dark_oak_log'); await b.fill(box(cx + p, y, z + 16, cx + p, y + 15, z + 16), 'dark_oak_log'); }
        for (const fy of [6, 12]) await b.fill(box(cx - 15, y + fy, z - 15, cx + 15, y + fy, z + 15), 'dark_oak_planks');
        await b.fill(box(cx - 15, y + 17, z - 15, cx + 15, y + 17, z + 15), 'smooth_stone');
        await b.fill(box(back - sx, y, z, back - sx, y + 17, z), 'ladder[facing=' + (sx > 0 ? 'west' : 'east') + ']');
        await b.walls(box(cx - 16, y + 16, z - 16, cx + 16, y + 16, z + 16), team + '_wool');
        await b.walls(box(cx - 16, y + 18, z - 16, cx + 16, y + 18, z + 16), 'stone_bricks');
        for (let i = -15; i <= 15; i += 2) { await b.set(cx + i, y + 18, z - 16, 'air'); await b.set(cx + i, y + 18, z + 16, 'air'); await b.set(cx - 16, y + 18, z + i, 'air'); await b.set(cx + 16, y + 18, z + i, 'air'); }
        for (let i = -12; i <= 12; i += 8) { await b.set(cx + i, y + 19, z - 16, 'lantern'); await b.set(cx + i, y + 19, z + 16, 'lantern'); }
        // Gate with dark-oak frame, portcullis bars, banners and torches
        await b.fill(box(fx, y, z - 2, fx, y + 5, z + 2), 'air');
        await b.fill(box(fx, y, z - 3, fx, y + 5, z - 3), 'dark_oak_log'); await b.fill(box(fx, y, z + 3, fx, y + 5, z + 3), 'dark_oak_log');
        await b.fill(box(fx, y + 6, z - 3, fx, y + 6, z + 3), 'dark_oak_log[axis=z]');
        await b.fill(box(fx, y + 5, z - 2, fx, y + 5, z + 2), 'iron_bars');
        const out = sx < 0 ? 'east' : 'west';
        await b.set(fx - sx, y + 4, z - 5, team + '_wall_banner[facing=' + out + ']'); await b.set(fx - sx, y + 4, z + 5, team + '_wall_banner[facing=' + out + ']');
        await b.set(fx - sx, y + 3, z - 4, 'wall_torch[facing=' + out + ']'); await b.set(fx - sx, y + 3, z + 4, 'wall_torch[facing=' + out + ']');
        for (let i = -12; i <= 12; i += 6) for (const hy of [8, 14]) { await b.fill(box(fx, y + hy, z + i, fx, y + hy + 1, z + i), 'air'); await b.fill(box(cx + i, y + hy, z - 16, cx + i, y + hy + 1, z - 16), 'air'); await b.fill(box(cx + i, y + hy, z + 16, cx + i, y + hy + 1, z + 16), 'air'); }
        // Corner watchtowers
        for (const ax of [-1, 1]) for (const az of [-1, 1]) {
          const tx = cx + ax * 16, tz = z + az * 16;
          await b.walls(box(tx - 3, y, tz - 3, tx + 3, y + 23, tz + 3), 'stone_bricks');
          await b.fill(box(tx - 3, y, tz - 3, tx + 3, y + 3, tz + 3), 'mossy_stone_bricks', 'replace', 'minecraft:stone_bricks');
          await b.fill(box(tx - ax * 3, y + 18, tz, tx - ax * 3, y + 19, tz), 'air');
          await b.fill(box(tx, y + 18, tz, tx, y + 23, tz), 'scaffolding');
          await b.fill(box(tx - 2, y + 23, tz - 2, tx + 2, y + 23, tz + 2), 'dark_oak_planks'); await b.set(tx, y + 23, tz, 'scaffolding');
          await b.walls(box(tx - 3, y + 24, tz - 3, tx + 3, y + 24, tz + 3), 'stone_brick_wall');
          for (const px of [-3, 3]) for (const pz of [-3, 3]) await b.set(tx + px, y + 25, tz + pz, 'dark_oak_fence');
          await b.fill(box(tx - 3, y + 26, tz - 3, tx + 3, y + 26, tz + 3), 'dark_oak_slab');
          await b.set(tx, y + 25, tz, 'lantern[hanging=true]');
          await b.set(tx, y + 27, tz, team + '_banner');
          await b.set(tx - ax * 3, y + 12, tz - az * 3 + az * 3, team + '_wool');
        }
        // Interior: respawn pad, supply chests, hanging lanterns
        await b.fill(box(cx - 2, y - 1, z - 2, cx + 2, y - 1, z + 2), team + '_concrete'); await b.set(cx, y - 1, z, 'sea_lantern');
        await b.sign(cx, y, z + 3, lines(team.toUpperCase() + ' TEAM|Respawn pad|Join with:|/team join ' + team), 0);
        for (const cz of [-6, -3, 3, 6]) await b.chest(back - sx * 2, y, z + cz, gear);
        for (const lx of [-8, 0, 8]) for (const lz of [-8, 8]) for (const ly of [5, 11]) await b.set(cx + lx, y + ly, z + lz, 'lantern[hanging=true]');
      }
      // Ready-to-go battle setup
      for (const [team, sx] of teams) {
        const tn = 'sab_fort_' + team; // prefixed so undo can tidy it without touching your own teams
        await b.cmd('team add ' + tn); await b.cmd('team modify ' + tn + ' color ' + team); await b.cmd('team modify ' + tn + ' friendlyFire false');
        await b.cmd('execute as @a[team=' + tn + '] run spawnpoint @s ' + (x + sx * 60) + ' ' + y + ' ' + z);
      }
      // v0.9.0: the sidebar says "Fort Wars" (not the raw sab_fortwars id); it hides itself when nobody is near.
      await b.cmd('scoreboard objectives add sab_fortwars dummy ' + JSON.stringify({ text: 'Fort Wars', color: 'gold', bold: true })); await b.cmd('scoreboard objectives setdisplay sidebar sab_fortwars');
      await b.cmd('scoreboard players set Red sab_fortwars 0'); await b.cmd('scoreboard players set Blue sab_fortwars 0');
    },
  };
}

// ------------------------------------------------------------------ streamer_stage
function streamerStage(o) {
  const { x, y, z } = o;
  const fireworkPoints = [];
  for (let i = -48; i <= 48; i += 12) for (const s of [-52, 52]) { fireworkPoints.push({ x: x + i, y: y + 9, z: z + s }); if (Math.abs(i) < 48) fireworkPoints.push({ x: x + s, y: y + 9, z: z + i }); }
  const landmarks = [{ name: 'Main Stage', kind: 'arena', x, y: y + 2, z: z - 33 }, { name: 'Judge Plinth A', kind: 'arena', x: x - 24, y: y + 3, z }, { name: 'Judge Plinth B', kind: 'arena', x: x + 24, y: y + 3, z },
    { name: 'Mob Drop Zone', kind: 'arena', x: x - 28, y, z: z + 26 }, { name: 'Loot Drop Zone', kind: 'arena', x: x + 28, y, z: z + 26 }, { name: 'Stadium Entrance', kind: 'waypoint', x, y, z: z + 52 }];
  return {
    bounds: box(x - 52, y - 1, z - 52, x + 52, y + 20, z + 52), spawn: { x, y, z: z + 40 }, landmarks, fireworkPoints,
    build: async (b) => {
      await b.clear(box(x - 52, y, z - 52, x + 52, y + 20, z + 52));
      await b.fill(box(x - 52, y - 1, z - 52, x + 52, y - 1, z + 52), 'grass_block');
      await b.fill(box(x - 40, y - 1, z - 40, x + 40, y - 1, z + 40), 'smooth_stone');
      await b.walls(box(x - 40, y - 1, z - 40, x + 40, y - 1, z + 40), 'quartz_block');
      await b.fill(box(x - 1, y - 1, z - 8, x + 1, y - 1, z + 8), 'polished_andesite'); await b.fill(box(x - 8, y - 1, z - 1, x + 8, y - 1, z + 1), 'polished_andesite'); await b.set(x, y - 1, z, 'chiseled_quartz_block');
      // Tiered seating (5 tiers), alternating spruce and oak seats on deepslate risers
      for (let k = 0; k < 5; k++) {
        const r = 42 + 2 * k, wood = k % 2 ? 'oak' : 'spruce';
        if (k > 0) for (const rr of [r, r + 1]) await b.walls(box(x - rr, y, z - rr, x + rr, y + k - 1, z + rr), 'deepslate_bricks');
        await b.fill(box(x - r, y + k, z - r, x + r, y + k, z - r), wood + '_stairs[facing=north]');
        await b.fill(box(x - r, y + k, z + r, x + r, y + k, z + r), wood + '_stairs[facing=south]');
        await b.fill(box(x - r, y + k, z - r + 1, x - r, y + k, z + r - 1), wood + '_stairs[facing=west]');
        await b.fill(box(x + r, y + k, z - r + 1, x + r, y + k, z + r - 1), wood + '_stairs[facing=east]');
        await b.walls(box(x - r - 1, y + k, z - r - 1, x + r + 1, y + k, z + r + 1), wood + '_planks');
      }
      await b.walls(box(x - 52, y, z - 52, x + 52, y + 6, z + 52), 'deepslate_bricks');
      await b.walls(box(x - 52, y + 7, z - 52, x + 52, y + 7, z + 52), 'deepslate_brick_wall');
      for (const cx of [-52, 52]) for (const cz of [-52, 52]) await b.fill(box(x + cx, y, z + cz, x + cx, y + 8, z + cz), 'polished_deepslate');
      for (const p of fireworkPoints) { await b.set(p.x, y + 7, p.z, 'quartz_pillar'); await b.set(p.x, y + 8, p.z, (p.x + p.z) % 2 ? 'lantern' : 'end_rod'); }
      for (let i = -36; i <= 36; i += 12) for (const s of [-41, 41]) { await b.set(x + i, y, z + s, 'spruce_fence'); await b.set(x + i, y + 1, z + s, 'lantern'); await b.set(x + s, y, z + i, 'spruce_fence'); await b.set(x + s, y + 1, z + i, 'lantern'); }
      // Grand quartz archway at the south entrance + red carpet
      await b.fill(box(x - 4, y, z + 41, x + 4, y + 8, z + 52), 'air');
      await b.fill(box(x - 4, y - 1, z + 41, x + 4, y - 1, z + 52), 'polished_deepslate');
      for (const s of [-6, 5]) await b.fill(box(x + s, y, z + 50, x + s + 1, y + 11, z + 51), 'quartz_pillar');
      await b.fill(box(x - 6, y + 12, z + 50, x + 6, y + 13, z + 51), 'quartz_block'); await b.set(x, y + 13, z + 50, 'chiseled_quartz_block');
      for (const s of [-3, 0, 3]) await b.set(x + s, y + 11, z + 50, 'lantern[hanging=true]');
      await b.sign(x + 3, y, z + 52, lines('Welcome to|the show!|Main Stage|straight ahead'), 0);
      await b.fill(box(x - 1, y, z - 26, x + 1, y, z + 52), 'red_carpet');
      // Main stage: deepslate risers, dark-oak boards, warm footlights, screen and lighting truss
      await b.fill(box(x - 16, y, z - 40, x + 16, y, z - 27), 'deepslate_tiles');
      await b.fill(box(x - 16, y + 1, z - 40, x + 16, y + 1, z - 27), 'dark_oak_planks');
      for (let i = -15; i <= 15; i += 3) await b.set(x + i, y + 1, z - 27, 'shroomlight');
      await b.fill(box(x - 2, y, z - 26, x + 2, y, z - 26), 'spruce_stairs[facing=north]');
      await b.fill(box(x - 16, y + 2, z - 40, x + 16, y + 13, z - 40), 'deepslate_bricks');
      await b.fill(box(x - 13, y + 3, z - 40, x + 13, y + 12, z - 40), 'quartz_block');
      await b.fill(box(x - 12, y + 4, z - 40, x + 12, y + 11, z - 40), 'black_concrete');
      await b.fill(box(x - 16, y + 14, z - 40, x + 16, y + 14, z - 37), 'dark_oak_log[axis=x]');
      for (let i = -14; i <= 14; i += 4) await b.set(x + i, y + 13, z - 37, 'lantern[hanging=true]');
      for (const s of [-16, 15]) await b.fill(box(x + s, y + 2, z - 39, x + s + 1, y + 6, z - 38), 'note_block');
      for (const s of [-16, 16]) { await b.fill(box(x + s, y + 2, z - 27, x + s, y + 4, z - 27), 'spruce_log'); await b.set(x + s, y + 5, z - 27, 'lantern'); }
      // Host podium
      await b.fill(box(x - 1, y + 2, z - 30, x + 1, y + 2, z - 30), 'polished_deepslate');
      await b.set(x, y + 3, z - 30, 'lectern[facing=south]'); await b.set(x - 1, y + 3, z - 30, 'lantern'); await b.set(x + 1, y + 3, z - 30, 'end_rod');
      // Build-Battle Judge plinths with purple carpet runners, and the judges' desk
      for (const sx of [-1, 1]) {
        const px = x + sx * 24, face = sx > 0 ? 'east' : 'west';
        await b.fill(box(px - 7, y, z - 7, px + 7, y + 1, z + 7), 'smooth_quartz');
        await b.fill(box(px - 7, y + 2, z - 7, px + 7, y + 2, z + 7), 'quartz_bricks');
        for (const cx of [-7, 7]) for (const cz of [-7, 7]) { await b.fill(box(px + cx, y, z + cz, px + cx, y + 3, z + cz), 'quartz_pillar'); await b.set(px + cx, y + 4, z + cz, 'lantern'); }
        await b.fill(box(px - 6, y + 3, z - 1, px + 6, y + 3, z + 1), 'purple_carpet');
        await b.fill(box(x + sx * 15, y, z - 2, x + sx * 15, y, z + 2), 'quartz_stairs[facing=' + face + ']');
        await b.fill(box(x + sx * 16, y + 1, z - 2, x + sx * 16, y + 1, z + 2), 'quartz_stairs[facing=' + face + ']');
        await b.fill(box(x + sx * 2, y, z - 1, x + sx * 14, y, z + 1), 'purple_carpet');
        await b.sign(x + sx * 14, y, z + 3, lines(sx < 0 ? 'Builder A' : 'Builder B') .concat(['Plinth', 'Good luck!']), 0);
      }
      await b.fill(box(x - 4, y, z + 14, x + 4, y, z + 14), 'spruce_planks');
      await b.fill(box(x - 3, y, z + 15, x + 3, y, z + 15), 'spruce_stairs[facing=south]');
      await b.set(x - 4, y + 1, z + 14, 'lantern'); await b.set(x + 4, y + 1, z + 14, 'lantern');
      await b.sign(x, y + 1, z + 14, lines('Judges|Table|Be nice!|'), 8);
      // Mob and loot drop zones
      for (const [sx, edge, fill, centre, label] of [[-1, 'lime_concrete', 'green_terracotta', 'emerald_block', 'Mob Drop Zone'], [1, 'yellow_concrete', 'smooth_sandstone', 'gold_block', 'Loot Drop Zone']]) {
        const cx = x + sx * 28, cz = z + 26;
        await b.fill(box(cx - 5, y - 1, cz - 5, cx + 5, y - 1, cz + 5), fill);
        await b.walls(box(cx - 5, y - 1, cz - 5, cx + 5, y - 1, cz + 5), edge);
        await b.set(cx, y - 1, cz, centre);
        await b.sign(cx, y, cz - 6, lines(label + '|Stand back|for surprises!|'), 8);
      }
    },
  };
}

// ------------------------------------------------------------------ mega_collab
const COLLAB_TEAMS = [['Red', 'red'], ['Blue', 'blue'], ['Green', 'lime'], ['Gold', 'yellow'], ['Purple', 'purple'], ['Aqua', 'light_blue'], ['Orange', 'orange'], ['White', 'white']];
/** Fill one horizontal ring of a round dome (outer radius r, 1 block thick) row by row: two short /fills per row. */
async function ringLayer(b, cx, y, cz, r, block) {
  for (let dz = -r; dz <= r; dz++) {
    const outer = Math.floor(Math.sqrt(r * r - dz * dz + r)), inner = r > 1 && Math.abs(dz) < r - 1 ? Math.floor(Math.sqrt((r - 1) * (r - 1) - dz * dz + (r - 1))) : -1;
    if (inner < 0) { await b.fill(box(cx - outer, y, cz + dz, cx + outer, y, cz + dz), block); continue; }
    await b.fill(box(cx - outer, y, cz + dz, cx - inner - 1 < cx - outer ? cx - outer : cx - inner - 1, y, cz + dz), block);
    await b.fill(box(cx + inner + 1 > cx + outer ? cx + outer : cx + inner + 1, y, cz + dz, cx + outer, y, cz + dz), block);
  }
}
async function cabin(b, cx, y, cz, i, team) {
  const stone = i % 2 === 1, wall = stone ? 'stone_bricks' : 'oak_planks', trim = stone ? 'spruce_log' : 'oak_log', stairs = stone ? 'spruce_stairs' : 'oak_stairs', slab = stone ? 'spruce_planks' : 'oak_planks';
  // 7 x 7 cabin with a cobble footing, log corners, glass-pane windows, a door and a stepped stair roof
  await b.fill(box(cx - 3, y, cz - 3, cx + 3, y, cz + 3), stone ? 'cracked_stone_bricks' : 'cobblestone');
  await b.walls(box(cx - 3, y + 1, cz - 3, cx + 3, y + 3, cz + 3), wall);
  for (const sx of [-3, 3]) for (const sz of [-3, 3]) await b.fill(box(cx + sx, y, cz + sz, cx + sx, y + 3, cz + sz), trim);
  await b.fill(box(cx - 2, y + 1, cz - 2, cx + 2, y + 3, cz + 2), 'air');
  await b.fill(box(cx - 2, y, cz - 2, cx + 2, y, cz + 2), stone ? 'spruce_planks' : 'oak_planks');
  for (const s of [-3, 3]) await b.set(cx + s, y + 2, cz, 'glass_pane');
  for (const s of [-1, 1]) await b.set(cx + s, y + 2, cz - 3, 'glass_pane');
  await b.set(cx, y + 1, cz + 3, 'oak_door[half=lower,facing=south]'); await b.set(cx, y + 2, cz + 3, 'oak_door[half=upper,facing=south]');
  await b.set(cx - 2, y + 2, cz + 3, 'glass_pane'); await b.set(cx + 2, y + 2, cz + 3, 'glass_pane');
  for (let k = 0; k < 3; k++) {
    await b.fill(box(cx - 4 + k, y + 4 + k, cz - 4, cx - 4 + k, y + 4 + k, cz + 4), stairs + '[facing=east]');
    await b.fill(box(cx + 4 - k, y + 4 + k, cz - 4, cx + 4 - k, y + 4 + k, cz + 4), stairs + '[facing=west]');
    if (k < 2) await b.fill(box(cx - 3 + k, y + 4 + k, cz - 3, cx + 3 - k, y + 4 + k, cz - 3), wall), await b.fill(box(cx - 3 + k, y + 4 + k, cz + 3, cx + 3 - k, y + 4 + k, cz + 3), wall);
  }
  await b.fill(box(cx - 1, y + 7, cz - 4, cx + 1, y + 7, cz + 4), slab);
  // Lived-in inside: bed, crafting table, furnace, barrel, team carpet and a lantern
  await b.fill(box(cx - 1, y + 1, cz - 1, cx + 1, y + 1, cz + 1), team + '_carpet');
  await b.set(cx - 2, y + 1, cz - 2, 'crafting_table'); await b.set(cx - 1, y + 1, cz - 2, 'furnace[facing=south]'); await b.set(cx + 2, y + 1, cz - 2, 'barrel[facing=up]');
  await b.set(cx + 2, y + 1, cz + 1, team + '_bed[facing=north,part=foot]'); await b.set(cx + 2, y + 1, cz, team + '_bed[facing=north,part=head]');
  await b.set(cx, y + 3, cz, 'lantern[hanging=true]');
}
function megaCollab(o, { pg }) {
  const { x, y, z } = o, H = 62, R = rng(x * 13 + z * 7 + 4);
  const plots = COLLAB_TEAMS.map(([label, block], i) => { const a = (i * Math.PI) / 4 - Math.PI / 2; return { n: i + 1, label, block, a, px: x + Math.round(Math.cos(a) * 46), pz: z + Math.round(Math.sin(a) * 46) }; });
  const landmarks = [{ name: 'Mega Collab Hub', kind: 'spawn', x, y, z: z + 18 }, { name: 'Chaos Dome', kind: 'arena', x, y, z }, { name: 'Collab Welcome Board', kind: 'sign', x: x + 10, y, z: z + 18 }];
  for (const p of plots) landmarks.push({ name: 'Collab Plot ' + p.n + ' (' + p.label + ')', kind: 'plot', x: p.px, y, z: p.pz, note: 'Team ' + p.label + ' starter base' });
  return {
    bounds: box(x - H, y - 1, z - H, x + H, y + 16, z + H), spawn: { x, y, z: z + 18 }, landmarks,
    build: async (b) => {
      await b.clear(box(x - H, y, z - H, x + H, y + 16, z + H));
      await b.fill(box(x - H, y - 1, z - H, x + H, y - 1, z + H), 'grass_block');
      for (let i = 0; i < 90; i++) { const px = x + Math.floor(R() * 2 * H) - H, pz = z + Math.floor(R() * 2 * H) - H; if (Math.abs(px - x) > 26 || Math.abs(pz - z) > 26) await b.set(px, y - 1, pz, ['coarse_dirt', 'moss_block', 'rooted_dirt', 'podzol'][Math.floor(R() * 4)]); }
      // Ring road joining all eight bases (gravel edge, dirt-path middle)
      for (let d = 0; d < 360; d += 3) { const a = (d * Math.PI) / 180, rx = x + Math.round(Math.cos(a) * 46), rz = z + Math.round(Math.sin(a) * 46); await b.fill(box(rx - 1, y - 1, rz - 1, rx + 1, y - 1, rz + 1), d % 9 ? 'dirt_path' : 'gravel'); }
      // Lantern Plaza: cobblestone apron, stone-brick ring, oak boardwalk, worn and mossy patches
      await b.fill(box(x - 24, y - 1, z - 24, x + 24, y - 1, z + 24), 'cobblestone');
      await b.walls(box(x - 22, y - 1, z - 22, x + 22, y - 1, z + 22), 'stone_bricks');
      await b.walls(box(x - 21, y - 1, z - 21, x + 21, y - 1, z + 21), 'stone_bricks');
      await b.fill(box(x - 15, y - 1, z - 15, x + 15, y - 1, z + 15), 'oak_planks');
      for (let i = 0; i < 40; i++) { const a = Math.floor(R() * 49) - 24, c = (R() < 0.5 ? -1 : 1) * (16 + Math.floor(R() * 9)); await b.set(x + (i % 2 ? a : c), y - 1, z + (i % 2 ? c : a), ['mossy_cobblestone', 'cracked_stone_bricks', 'mossy_stone_bricks', 'andesite'][i % 4]); }
      // Central Chaos Dome: smooth-stone arena floor, round stone-brick dome with a glass band, sea-lantern crown, four arched doors
      await b.fill(box(x - 10, y - 1, z - 10, x + 10, y - 1, z + 10), 'smooth_stone');
      await ringLayer(b, x, y - 1, z, 4, 'red_concrete'); await ringLayer(b, x, y - 1, z, 2, 'white_concrete'); await b.set(x, y - 1, z, 'gold_block');
      const DR = 11;
      for (let k = 0; k <= DR - 1; k++) { const r = Math.round(Math.sqrt(DR * DR - k * k)); await ringLayer(b, x, y + k, z, r, k >= 3 && k <= 5 ? 'glass' : k === 2 || k === 6 ? 'chiseled_stone_bricks' : 'stone_bricks'); }
      await b.fill(box(x - 1, y + DR - 1, z - 1, x + 1, y + DR - 1, z + 1), 'sea_lantern'); await b.set(x, y + DR, z, pg ? 'lantern' : 'lightning_rod');
      for (const [dx, dz] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) { // arched doorways: 5 wide, 4 high, rounded top
        const sx = dz ? 1 : 0, sz = dx ? 1 : 0;
        await b.fill(box(x + dx * 7 - sx * 2, y, z + dz * 7 - sz * 2, x + dx * 12 + sx * 2, y + 3, z + dz * 12 + sz * 2), 'air');
        await b.fill(box(x + dx * 9 - sx, y + 4, z + dz * 9 - sz, x + dx * 12 + sx, y + 4, z + dz * 12 + sz), 'air');
        await b.set(x + dx * 10, y + 4, z + dz * 10, 'lantern[hanging=true]');
      }
      for (const [lx, lz] of [[-6, -6], [6, -6], [-6, 6], [6, 6]]) await b.set(x + lx, y + 6, z + lz, 'lantern[hanging=true]');
      // Grand lantern archways on the four plaza entrances
      for (const [dx, dz] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
        const ax = x + dx * 23, az = z + dz * 23, sx = dz ? 1 : 0, sz = dx ? 1 : 0;
        for (const s of [-3, 3]) await b.fill(box(ax + sx * s, y, az + sz * s, ax + sx * s, y + 5, az + sz * s), 'stone_bricks');
        await b.fill(box(ax - sx * 3, y + 6, az - sz * 3, ax + sx * 3, y + 6, az + sz * 3), 'spruce_log[axis=' + (dz ? 'x' : 'z') + ']');
        await b.fill(box(ax - sx * 2, y + 7, az - sz * 2, ax + sx * 2, y + 7, az + sz * 2), 'oak_slab');
        for (const s of [-2, 0, 2]) await b.set(ax + sx * s, y + 5, az + sz * s, 'lantern[hanging=true]');
        for (const s of [-3, 3]) await b.set(ax + sx * s, y + 7, az + sz * s, 'lantern');
      }
      // Campfires with benches in the plaza corners, plus planters and a bell
      for (const [cx, cz] of [[-17, -17], [17, -17], [-17, 17], [17, 17]]) {
        await b.set(x + cx, y, z + cz, pg ? 'lantern' : 'campfire');
        await b.fill(box(x + cx - 1, y, z + cz - 2, x + cx + 1, y, z + cz - 2), 'spruce_stairs[facing=north]');
        await b.fill(box(x + cx - 1, y, z + cz + 2, x + cx + 1, y, z + cz + 2), 'spruce_stairs[facing=south]');
        await b.set(x + cx - 2, y, z + cz, 'oak_stairs[facing=west]'); await b.set(x + cx + 2, y, z + cz, 'oak_stairs[facing=east]');
        await lampPost(b, x + cx + (cx < 0 ? -3 : 3), y, z + cz + (cz < 0 ? -3 : 3), 'mossy_cobblestone_wall');
      }
      for (const [px, pz] of [[-12, 0], [12, 0], [0, -14]]) { await b.fill(box(x + px - 1, y, z + pz - 1, x + px + 1, y, z + pz + 1), 'spruce_trapdoor[half=top,open=false]'); await b.set(x + px, y, z + pz, 'flowering_azalea'); }
      await b.set(x - 4, y, z + 19, 'bell[attachment=floor,facing=south]');
      // Community welcome board beside the spawn point (south side of the plaza, clear of the path)
      const wx = x + 10, wz = z + 19;
      await b.fill(box(wx - 4, y, wz, wx + 4, y + 3, wz), 'dark_oak_planks');
      for (const s of [-5, 5]) await b.fill(box(wx + s, y, wz, wx + s, y + 4, wz), 'dark_oak_log');
      await b.fill(box(wx - 5, y + 4, wz, wx + 5, y + 4, wz), 'dark_oak_slab');
      for (const s of [-5, 5]) await b.set(wx + s, y + 5, wz, 'lantern');
      await b.sign(wx - 3, y + 1, wz - 1, lines('Welcome to the|Mega Collab|SMP Hub!|Be kind :)'), 8);
      await b.sign(wx - 1, y + 1, wz - 1, lines('8 team plots|around the|ring road.|Find yours!'), 8);
      await b.sign(wx + 1, y + 1, wz - 1, lines('Chat can buff|your streamer|or prank a|rival team!'), 8);
      await b.sign(wx + 3, y + 1, wz - 1, lines('Chaos Dome|in the middle.|Lag Shield|keeps it smooth'), 8);
      await b.set(wx, y, wz - 2, 'lectern[facing=north]');
      // Lantern-lit paths from every entrance / diagonal out to its base, and the eight bases
      for (const p of plots) {
        const ca = Math.cos(p.a), sa = Math.sin(p.a);
        for (let t = 22; t <= 38; t++) { const qx = x + Math.round(ca * t), qz = z + Math.round(sa * t); await b.fill(box(qx - 1, y - 1, qz - 1, qx + 1, y - 1, qz + 1), t % 5 ? 'dirt_path' : 'cobblestone'); }
        for (const t of [26, 32]) { const qx = x + Math.round(ca * t - sa * 3), qz = z + Math.round(sa * t + ca * 3); await lampPost(b, qx, y, qz); }
        const { px, pz, n, label, block } = p;
        // 15 x 15 lot: team-colour concrete border, stone-brick or cobble foundation, flowers, fence and gate
        await b.fill(box(px - 7, y - 1, pz - 7, px + 7, y - 1, pz + 7), 'grass_block');
        await b.walls(box(px - 7, y - 1, pz - 7, px + 7, y - 1, pz + 7), block + '_concrete');
        await b.walls(box(px - 7, y, pz - 7, px + 7, y, pz + 7), n % 2 ? 'spruce_fence' : 'oak_fence');
        const gx = px + Math.round(-Math.cos(p.a) * 7), gz = pz + Math.round(-Math.sin(p.a) * 7);
        await b.set(gx, y, gz, 'air'); await b.set(gx, y - 1, gz, 'dirt_path');
        await cabin(b, px, y, pz, n, block);
        for (const [fx, fz] of [[-5, 5], [5, 5], [-5, -5]]) await b.set(px + fx, y, pz + fz, FLOWERS[(n + fx + fz + 20) % FLOWERS.length]);
        await b.set(px + 5, y, pz - 5, 'hay_block'); await b.set(px + 5, y + 1, pz - 5, 'hay_block'); await b.set(px + 4, y, pz - 5, 'composter');
        await b.fill(box(px - 6, y, pz + 6, px - 6, y + 3, pz + 6), 'oak_fence'); await b.set(px - 6, y + 4, pz + 6, block + '_wool'); await b.set(px - 5, y + 4, pz + 6, block + '_wool');
        await b.set(px + 6, y, pz + 6, block + '_banner'); await b.set(px - 6, y, pz - 6, 'lantern'); await b.set(px + 6, y, pz - 6, 'lantern');
        await b.chest(px - 1, y + 1, pz + 2, [['oak_log', 32], ['cobblestone', 64], ['torch', 32], ['bread', 16], ['stone_pickaxe', 1], ['stone_axe', 1], [block + '_wool', 16], ['oak_sapling', 4]]);
        await b.sign(gx + Math.round(Math.cos(p.a)), y, gz + Math.round(Math.sin(p.a)), lines('Plot ' + n + '|Team ' + label + '|Claim me and|make it home!'), Math.round(((Math.atan2(-Math.cos(p.a), Math.sin(p.a)) / (2 * Math.PI)) * 16 + 16)) % 16);
      }
      // Shade trees between the bases
      for (let i = 0; i < 8; i++) { const a = ((i + 0.5) * Math.PI) / 4 - Math.PI / 2; await tree(b, x + Math.round(Math.cos(a) * 56), y, z + Math.round(Math.sin(a) * 56)); await tree(b, x + Math.round(Math.cos(a) * 34), y, z + Math.round(Math.sin(a) * 34)); }
    },
  };
}

/** A large flat grass pad. The helper only plans the fills; each fill stays under the block limit. */
export function hugeFlatPlan({ x = 0, y = 64, z = 0, size = 256 } = {}) {
  const raw = Math.round(Number(size) || 256);
  if (!Number.isFinite(raw) || raw > 4096) throw new Error('That flat world is too large to place without freezing the game.');
  const n = Math.max(32, raw);
  const half = Math.floor(n / 2);
  return {
    id: 'huge_flat',
    size: n + ' x ' + n,
    bounds: { x1: x - half, y1: y - 1, z1: z - half, x2: x + half, y2: y, z2: z + half },
    block: 'grass_block',
  };
}

export const PACK_READY = {
  family_flat: 'a family area with plots, homes, paths, chests, and a campfire',
  fort_battle: 'two team forts, a moat, and a bridge',
  streamer_stage: 'a stage, screen, podium, and seats',
  mega_collab: 'a plaza, hall, cabins, and banners',
};

/** Record the same fill/setblock commands the Pro pack builder would send, without talking to Minecraft yet. */
export async function collectWorldPackCommands(pack, origin, { pg = true, extraBlocks = false } = {}) {
  const def = own(WORLD_PACKS, pack);
  if (!def) return null;
  const cmds = [];
  const conn = {
    isPgSafe: () => !!pg,
    extraBlocksOk: () => !!extraBlocks,
    signFormat: 'snbt',
    command: async (c) => { cmds.push(String(c)); return 'ok'; },
  };
  const plan = def.plan(origin, { pg: !!pg });
  const b = new Builder(conn, { pg: !!pg });
  await plan.build(b);
  return { id: pack, name: def.name, description: def.description, size: def.size, height: def.height, bounds: plan.bounds, spawn: plan.spawn, cmds, stats: b.stats(), ready: PACK_READY[pack] || def.description };
}

export const WORLD_PACKS = {
  family_flat: { name: 'Family Flat Builder Pack', size: '113 x 113', height: 17, plan: familyFlat,
    description: 'A lantern-lit cobblestone and oak plaza with campfires and benches, flower-lined country roads, and four huge 40x40 grass plots with fences, corner lamp posts, welcome signs and stocked starter chests.' },
  fort_battle: { name: 'Fort Battle Arena Pack', size: '161 x 85', height: 34, plan: fortBattle,
    description: 'Weathered stone-brick and dark-oak Red vs Blue castles with three floors, battlements, corner watchtowers and team banners, a long lantern-lit loot bridge over a moat, cover trenches, barricades and team respawn pads.' },
  streamer_stage: { name: 'Streamer Chaos Stage Pack', size: '105 x 105', height: 22, plan: streamerStage,
    description: 'A stadium with five tiers of seating, a grand quartz archway and red carpet, a main stage with warm footlights, a host podium, two big carpeted Build-Battle Judge plinths, mob and loot drop zones and a firework perimeter.' },
  mega_collab: { name: 'Mega Collab Hub Pack', size: '125 x 125', height: 18, plan: megaCollab,
    description: 'A lantern plaza of cobblestone, stone brick and oak around a round Chaos Dome arena, with campfires and benches, grand lantern archways, a community welcome board, a ring road and eight numbered team starter bases (Red, Blue, Green, Gold, Purple, Aqua, Orange, White), each with a cosy cabin, team bed, banner and stocked chest.' },
};

export class WorldPacks {
  constructor({ conn, features, landmarks, emit = () => {} }) { Object.assign(this, { conn, features, landmarks, emit }); this.last = null; }
  list() { return Object.entries(WORLD_PACKS).map(([id, p]) => ({ id, name: p.name, description: p.description, size: p.size, height: p.height })); }
  async spawn({ pack, x, y, z, near, setSpawn = false } = {}) {
    const def = own(WORLD_PACKS, pack);
    if (!def) throw new ToolError('Packs: ' + Object.keys(WORLD_PACKS).join(', '));
    const half = Math.ceil(Number(def.size.split(' x ')[0]) / 2);
    const o = await originFor(this.features, this.conn, { x, y, z, near }, 0);
    if (x === undefined) o.x += half + 8; // keep players outside the footprint
    const plan = def.plan(o, { pg: this.features.pg });
    if (plan.bounds.y1 < MIN_Y || plan.bounds.y2 > MAX_Y) throw new ToolError('That spot is too high or too low for this pack (it needs y ' + plan.bounds.y1 + ' to ' + plan.bounds.y2 + ', and the world only goes from ' + MIN_Y + ' to ' + MAX_Y + '). Pick a y nearer the ground.');
    const entry = await this.features.snapshotInto(def.name, 'world_pack', plan.bounds);
    const moved = await this.#movePlayersOut(plan.bounds);
    const b = new Builder(this.conn);
    await plan.build(b);
    const saved = (plan.landmarks || []).map((l) => this.landmarks.save({ ...l, by: def.name }).name);
    // Undo also tidies the pack's own teams, scoreboard and landmarks.
    if (pack === 'fort_battle') this.#watchFort(o, entry);
    entry.onUndo = async () => {
      if (pack === 'fort_battle') { this.#stopFort(); try { await this.conn.command('scoreboard objectives setdisplay sidebar'); } catch { /* best effort */ } try { await this.conn.command('kill @e[tag=sab_redteam,type=!player]'); } catch { /* best effort */ } for (const t of ['red', 'blue']) { try { await this.conn.command('team remove sab_fort_' + t); } catch { /* best effort */ } } try { await this.conn.command('scoreboard objectives remove sab_fortwars'); } catch { /* best effort */ } }
      for (const n of saved) { try { this.landmarks.remove?.(n); } catch { /* best effort */ } }
    };
    if (setSpawn && plan.spawn) await b.cmd('setworldspawn ' + plan.spawn.x + ' ' + plan.spawn.y + ' ' + plan.spawn.z);
    this.last = { pack, origin: o, fireworkPoints: plan.fireworkPoints || [] };
    this.features.logEvent('build', 'Spawned the ' + def.name);
    const st = b.stats();
    if (st.errors.length) this.emit('build', { msg: '⚠️ ' + def.name + ': Minecraft refused ' + st.errors.length + ' command(s). Undo puts the land back.' });
    return { ok: st.errors.length === 0, pack, playersMoved: moved, name: def.name, origin: o, bounds: plan.bounds, size: def.size, ...st, landmarks: saved, undoId: entry.id, undoAvailable: this.features.history.length,
      worldSpawnSet: !!(setSpawn && plan.spawn), tip: 'Changed your mind? undo_last_build puts the land back exactly as it was.' + (setSpawn ? ' (World spawn changes are not undone.)' : '') };
  }
  /** v0.9.0: show the Fort Wars sidebar only while someone is within 90 blocks of the forts (checked every 15 s). */
  #watchFort(o, entry) {
    this.#stopFort();
    let shown = true;
    const check = async () => {
      if (!this.features.history.includes(entry)) return this.#stopFort();
      let near = true;
      try { const out = String(await this.conn.command('execute if entity @a[x=' + o.x + ',y=' + o.y + ',z=' + o.z + ',distance=..90]')); near = /passed|\[demo\]/i.test(out); } catch { return; }
      if (near !== shown) { shown = near; await this.conn.command(near ? 'scoreboard objectives setdisplay sidebar sab_fortwars' : 'scoreboard objectives setdisplay sidebar').catch(() => {}); }
    };
    this.fortTimer = setInterval(() => check().catch(() => {}), 15000); this.fortTimer.unref?.();
    this.fortCheck = check;
  }
  #stopFort() { clearInterval(this.fortTimer); this.fortTimer = null; }
  stop() { this.#stopFort(); }
  /** Anyone standing inside the footprint is moved just outside it first, so nobody gets built into a wall. */
  async #movePlayersOut(r) {
    const moved = [];
    for (const n of (this.features.lastPlayers?.all || []).slice(0, 40)) {
      let pos = null; try { pos = await this.conn.getPlayerPos(n); } catch { pos = null; }
      if (!pos || pos.x < r.x1 || pos.x > r.x2 || pos.z < r.z1 || pos.z > r.z2 || pos.y < r.y1 - 2 || pos.y > r.y2 + 2) continue;
      await this.conn.command('tp ' + n + ' ' + (r.x2 + 4) + ' ' + Math.max(pos.y, r.y1 + 1) + ' ' + Math.round(pos.z));
      moved.push(n);
    }
    return moved;
  }
  /** Launch fireworks from every perimeter post of the last streamer_stage. */
  async fireworks() {
    const pts = this.last?.fireworkPoints || [];
    if (!pts.length) throw new ToolError('Spawn the streamer_stage pack first.');
    for (const p of pts.slice(0, 32)) await this.conn.command('summon firework_rocket ' + p.x + ' ' + p.y + ' ' + p.z + ' {LifeTime:30}');
    this.emit('trigger', { msg: 'Firework perimeter lit up!' });
    return { ok: true, launched: Math.min(32, pts.length) };
  }
}
