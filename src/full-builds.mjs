// Fuller Minecraft builds for Simple chat, cards, the dropdown, the typing box, and !load.
// What this file does: turns a named build into fill and setblock commands, with rooms, furniture, towers, and a keep.
// What it never does: no network calls, no telemetry, no npm packages, no lava, fire, or TNT.

// Named builds are not refused for being large. World height is still checked by the builder.
export const MAX_SPAN = { w: 4096, h: 384, d: 4096 };
export const GAME_SPAN = { w: 168, h: 24, d: 168 };
export const UNDO_SLOT = 256;
export const UNDO_CAP = 40;
export const CLONE_LIMIT = 32768;

export const STARTER_SHAPES = ['tower', 'house', 'arch', 'bridge', 'castle', 'ferris'];
export const BLUEPRINT_SHAPES = ['cottage', 'cabin', 'treehouse', 'fountain', 'garden', 'statue', 'secret_base', 'market_stall', 'village_square', 'manor', 'keep', 'huge_castle', 'huge_house'];
export const ALL_BUILD_SHAPES = [...STARTER_SHAPES, ...BLUEPRINT_SHAPES];

const SHAPE_ALIAS = {
  tower: 'tower', lookout: 'tower',
  house: 'house', hut: 'house',
  cottage: 'cottage',
  cabin: 'cabin',
  castle: 'castle', fort: 'castle', fortress: 'castle', keep: 'castle',
  bridge: 'bridge',
  arch: 'arch',
  ferris: 'ferris', wheel: 'ferris',
  treehouse: 'treehouse',
  fountain: 'fountain',
  garden: 'garden',
  statue: 'statue',
  secret_base: 'secret_base', base: 'secret_base',
  market_stall: 'market_stall', stall: 'market_stall', market: 'market_stall',
  village_square: 'village_square', square: 'village_square', village: 'village_square',
  manor: 'manor', mansion: 'manor',
  keep: 'keep',
  huge_castle: 'huge_castle', greathall: 'huge_castle',
  huge_house: 'huge_house', townhouse: 'huge_house',
};

export function resolveBuildShape(name) {
  const key = String(name || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  return SHAPE_ALIAS[key] || (ALL_BUILD_SHAPES.includes(key) ? key : '');
}

function fill(x1, y1, z1, x2, y2, z2, block, mode = '') {
  return 'fill ' + x1 + ' ' + y1 + ' ' + z1 + ' ' + x2 + ' ' + y2 + ' ' + z2 + ' ' + block + (mode ? ' ' + mode : '');
}
function setb(x, y, z, block) {
  return 'setblock ' + x + ' ' + y + ' ' + z + ' ' + block;
}

export function shapeBox(shape, origin) {
  const o = origin;
  const id = resolveBuildShape(shape) || shape;
  if (id === 'tower') return { x1: o.x, y1: o.y, z1: o.z, x2: o.x + 6, y2: o.y + 16, z2: o.z + 6 };
  if (id === 'house' || id === 'cottage') return { x1: o.x, y1: o.y, z1: o.z, x2: o.x + 18, y2: o.y + 9, z2: o.z + 16 };
  if (id === 'cabin') return { x1: o.x, y1: o.y, z1: o.z - 3, x2: o.x + 18, y2: o.y + 9, z2: o.z + 16 };
  if (id === 'arch') return { x1: o.x, y1: o.y, z1: o.z, x2: o.x + 10, y2: o.y + 8, z2: o.z + 4 };
  if (id === 'bridge') return { x1: o.x, y1: o.y, z1: o.z, x2: o.x + 20, y2: o.y + 5, z2: o.z + 4 };
  if (id === 'ferris') return { x1: o.x, y1: o.y, z1: o.z, x2: o.x + 12, y2: o.y + 14, z2: o.z + 6 };
  if (id === 'treehouse') return { x1: o.x, y1: o.y, z1: o.z, x2: o.x + 10, y2: o.y + 14, z2: o.z + 10 };
  if (id === 'fountain') return { x1: o.x, y1: o.y, z1: o.z, x2: o.x + 8, y2: o.y + 6, z2: o.z + 8 };
  if (id === 'garden') return { x1: o.x, y1: o.y, z1: o.z, x2: o.x + 12, y2: o.y + 4, z2: o.z + 10 };
  if (id === 'statue') return { x1: o.x, y1: o.y, z1: o.z, x2: o.x + 6, y2: o.y + 12, z2: o.z + 6 };
  if (id === 'secret_base') return { x1: o.x, y1: o.y, z1: o.z, x2: o.x + 10, y2: o.y + 7, z2: o.z + 10 };
  if (id === 'market_stall') return { x1: o.x, y1: o.y, z1: o.z, x2: o.x + 8, y2: o.y + 5, z2: o.z + 6 };
  if (id === 'village_square') return { x1: o.x, y1: o.y, z1: o.z, x2: o.x + 16, y2: o.y + 6, z2: o.z + 16 };
  if (id === 'manor' || id === 'huge_house') return { x1: o.x, y1: o.y, z1: o.z, x2: o.x + 28, y2: o.y + 14, z2: o.z + 22 };
  if (id === 'keep') return { x1: o.x, y1: o.y, z1: o.z, x2: o.x + 18, y2: o.y + 22, z2: o.z + 18 };
  if (id === 'huge_castle') return { x1: o.x, y1: o.y, z1: o.z, x2: o.x + 48, y2: o.y + 28, z2: o.z + 48 };
  return { x1: o.x, y1: o.y, z1: o.z, x2: o.x + 28, y2: o.y + 18, z2: o.z + 28 };
}

function spanOk(box) {
  const w = box.x2 - box.x1 + 1, h = box.y2 - box.y1 + 1, d = box.z2 - box.z1 + 1;
  return w >= 1 && h >= 1 && d >= 1 && w * h * d <= 16_777_216;
}

function houseFills(o, { cabin = false, cottage = false } = {}) {
  const x = o.x, y = o.y, z = o.z, x2 = x + 18, z2 = z + 16, cx = x + 9;
  const wall = cabin ? 'spruce_log' : (cottage ? 'oak_planks' : 'oak_planks');
  const floor = cabin ? 'oak_planks' : 'spruce_planks';
  const roof = cabin ? 'dark_oak_stairs' : 'spruce_stairs';
  const cmds = [
    fill(x, y, z, x2, y, z2, floor),
    fill(x, y + 1, z, x2, y + 6, z2, wall, 'hollow'),
    fill(x + 1, y + 1, z + 1, x2 - 1, y + 6, z2 - 1, 'air'),
    fill(cx, y + 1, z + 1, cx, y + 5, z2 - 1, wall),
    setb(cx, y + 1, z, 'oak_door[half=lower,facing=south]'),
    setb(cx, y + 2, z, 'oak_door[half=upper,facing=south]'),
    setb(cx, y + 1, z + 7, 'air'),
    setb(cx, y + 2, z + 7, 'air'),
    setb(x + 3, y + 2, z, 'glass_pane'),
    setb(x + 13, y + 2, z, 'glass_pane'),
    setb(x + 3, y + 2, z2, 'glass_pane'),
    setb(x + 13, y + 2, z2, 'glass_pane'),
    setb(x, y + 2, z + 4, 'glass_pane'),
    setb(x2, y + 2, z + 10, 'glass_pane'),
    fill(x - 1, y + 7, z - 1, x2 + 1, y + 7, z2 + 1, roof.replace('_stairs', '_slab')),
    fill(x, y + 8, z, x2, y + 8, z2, roof.replace('_stairs', '_slab')),
    setb(x + 2, y + 1, z + 2, 'red_bed[facing=east,part=foot]'),
    setb(x + 3, y + 1, z + 2, 'red_bed[facing=east,part=head]'),
    setb(x + 2, y + 1, z + 12, 'chest[facing=north]'),
    setb(x + 3, y + 1, z + 12, 'crafting_table'),
    setb(x + 14, y + 1, z + 2, 'furnace[facing=west]'),
    setb(x + 14, y + 1, z + 12, 'bookshelf'),
    setb(x + 14, y + 1, z + 8, 'barrel'),
    setb(x + 4, y + 1, z + 8, 'oak_stairs[facing=east]'),
    setb(cx, y + 5, z + 4, 'lantern[hanging=true]'),
    setb(cx, y + 5, z + 11, 'lantern[hanging=true]'),
    setb(x + 1, y + 1, z - 1, 'lantern'),
    setb(x2 - 1, y + 1, z - 1, 'lantern'),
  ];
  if (cottage) {
    cmds.push(setb(x + 5, y + 1, z + 12, 'flower_pot'));
    cmds.push(fill(x + 6, y, z - 1, x + 10, y, z - 1, 'dirt_path'));
  }
  if (cabin) {
    cmds.push(fill(x, y, z - 3, x2, y, z - 1, 'spruce_planks'));
    cmds.push(fill(x, y + 1, z - 3, x, y + 2, z - 1, 'spruce_fence'));
    cmds.push(fill(x2, y + 1, z - 3, x2, y + 2, z - 1, 'spruce_fence'));
    cmds.push(setb(x + 2, y + 1, z - 2, 'lantern'));
  }
  return cmds;
}

function castleFills(o) {
  const x = o.x, y = o.y, z = o.z, x2 = x + 28, z2 = z + 28, cx = x + 14, cz = z + 14;
  const stone = 'stone_bricks';
  const accent = 'mossy_stone_bricks';
  const cmds = [
    fill(x, y, z, x2, y, z2, 'cobblestone'),
    fill(x, y + 1, z, x2, y + 6, z2, stone, 'hollow'),
    fill(x + 1, y + 1, z + 1, x2 - 1, y + 6, z2 - 1, 'air'),
    fill(x + 1, y + 1, z + 1, x2 - 1, y + 1, z2 - 1, 'grass_block'),
  ];
  for (let i = x; i <= x2; i += 2) {
    cmds.push(setb(i, y + 7, z, stone));
    cmds.push(setb(i, y + 7, z2, stone));
  }
  for (let i = z; i <= z2; i += 2) {
    cmds.push(setb(x, y + 7, i, stone));
    cmds.push(setb(x2, y + 7, i, stone));
  }
  for (const [tx, tz] of [[x, z], [x2 - 4, z], [x, z2 - 4], [x2 - 4, z2 - 4]]) {
    cmds.push(fill(tx, y + 1, tz, tx + 4, y + 12, tz + 4, accent, 'hollow'));
    cmds.push(fill(tx + 1, y + 1, tz + 1, tx + 3, y + 11, tz + 3, 'air'));
    cmds.push(fill(tx, y + 13, tz, tx + 4, y + 13, tz + 4, 'stone_brick_slab'));
    cmds.push(setb(tx + 2, y + 14, tz + 2, 'lantern'));
    cmds.push(setb(tx + 2, y + 1, tz, 'air'));
    cmds.push(setb(tx + 2, y + 2, tz, 'air'));
  }
  cmds.push(fill(cx - 3, y + 1, cz - 3, cx + 3, y + 12, cz + 3, stone, 'hollow'));
  cmds.push(fill(cx - 2, y + 1, cz - 2, cx + 2, y + 11, cz + 2, 'air'));
  cmds.push(fill(cx - 2, y + 5, cz - 2, cx + 2, y + 5, cz + 2, 'oak_planks'));
  cmds.push(fill(cx - 2, y + 9, cz - 2, cx + 2, y + 9, cz + 2, 'oak_planks'));
  cmds.push(setb(cx, y + 1, cz - 3, 'oak_door[half=lower,facing=south]'));
  cmds.push(setb(cx, y + 2, cz - 3, 'oak_door[half=upper,facing=south]'));
  cmds.push(fill(cx + 2, y + 1, cz - 2, cx + 2, y + 9, cz - 2, 'ladder[facing=west]'));
  cmds.push(setb(cx, y + 4, cz, 'lantern[hanging=true]'));
  cmds.push(setb(cx, y + 8, cz, 'lantern[hanging=true]'));
  cmds.push(setb(cx - 2, y + 6, cz, 'chest[facing=east]'));
  cmds.push(setb(cx + 2, y + 6, cz, 'crafting_table'));
  cmds.push(fill(cx - 1, y + 1, z, cx + 1, y + 3, z, 'air'));
  cmds.push(setb(cx - 2, y + 4, z - 1, 'lantern'));
  cmds.push(setb(cx + 2, y + 4, z - 1, 'lantern'));
  cmds.push(fill(x + 2, y + 1, cz, x + 5, y + 4, cz + 4, 'oak_planks', 'hollow'));
  cmds.push(setb(x + 3, y + 1, cz + 2, 'red_bed[facing=south,part=foot]'));
  cmds.push(fill(x2 - 5, y + 1, cz, x2 - 2, y + 4, cz + 4, 'oak_planks', 'hollow'));
  cmds.push(setb(x2 - 3, y + 1, cz + 2, 'chest[facing=west]'));
  cmds.push(setb(cx, y + 1, cz + 6, 'oak_stairs[facing=north]'));
  cmds.push(setb(cx, y + 2, cz + 7, 'oak_stairs[facing=north]'));
  return cmds;
}

function towerFills(o) {
  const x = o.x, y = o.y, z = o.z, x2 = x + 6, z2 = z + 6, cx = x + 3;
  return [
    fill(x, y, z, x2, y, z2, 'cobblestone'),
    fill(x, y + 1, z, x2, y + 14, z2, 'stone_bricks', 'hollow'),
    fill(x + 1, y + 1, z + 1, x2 - 1, y + 13, z2 - 1, 'air'),
    setb(cx, y + 1, z, 'oak_door[half=lower,facing=south]'),
    setb(cx, y + 2, z, 'oak_door[half=upper,facing=south]'),
    fill(cx, y + 1, z2 - 1, cx, y + 14, z2 - 1, 'ladder[facing=north]'),
    setb(cx, y + 5, z, 'glass_pane'),
    setb(cx, y + 9, z, 'glass_pane'),
    setb(x, y + 7, z + 3, 'glass_pane'),
    setb(x2, y + 7, z + 3, 'glass_pane'),
    fill(x - 1, y + 15, z - 1, x2 + 1, y + 15, z2 + 1, 'oak_planks'),
    fill(x - 1, y + 16, z - 1, x2 + 1, y + 16, z - 1, 'oak_fence'),
    fill(x - 1, y + 16, z2 + 1, x2 + 1, y + 16, z2 + 1, 'oak_fence'),
    setb(cx, y + 16, z + 3, 'lantern'),
  ];
}

function bridgeFills(o) {
  const x = o.x, y = o.y, z = o.z, x2 = x + 20;
  const cmds = [
    fill(x, y + 2, z, x2, y + 2, z + 4, 'oak_planks'),
    fill(x, y + 3, z, x2, y + 3, z, 'oak_fence'),
    fill(x, y + 3, z + 4, x2, y + 3, z + 4, 'oak_fence'),
  ];
  for (let i = x + 4; i < x2 - 2; i += 6) {
    cmds.push(fill(i, y, z, i, y + 1, z, 'cobblestone'));
    cmds.push(fill(i, y, z + 4, i, y + 1, z + 4, 'cobblestone'));
  }
  for (let i = x; i <= x2; i += 5) {
    cmds.push(setb(i, y + 4, z, 'lantern'));
    cmds.push(setb(i, y + 4, z + 4, 'lantern'));
  }
  return cmds;
}

function archFills(o) {
  const x = o.x, y = o.y, z = o.z + 2;
  return [
    fill(o.x, y, z, o.x + 1, y + 6, z + 1, 'stone_bricks'),
    fill(o.x + 9, y, z, o.x + 10, y + 6, z + 1, 'stone_bricks'),
    fill(o.x, y + 7, z, o.x + 10, y + 8, z + 1, 'stone_bricks'),
    setb(o.x, y + 8, z, 'lantern'),
    setb(o.x + 10, y + 8, z, 'lantern'),
  ];
}

function ferrisFills(o) {
  const cx = o.x + 6, y = o.y, cz = o.z + 3;
  const cmds = [
    fill(cx - 1, y, cz, cx + 1, y, cz, 'oak_planks'),
    fill(cx, y + 1, cz, cx, y + 8, cz, 'oak_log'),
    setb(cx, y + 8, cz, 'sea_lantern'),
  ];
  const ring = [[0, 5], [3, 4], [5, 0], [3, -4], [0, -5], [-3, -4], [-5, 0], [-3, 4]];
  for (const [dx, dy] of ring) {
    cmds.push(setb(cx + dx, y + 8 + dy, cz, 'white_wool'));
    cmds.push(setb(cx + dx, y + 7 + dy, cz, 'oak_fence'));
  }
  cmds.push(fill(cx - 5, y, cz - 2, cx + 5, y, cz + 2, 'oak_planks'));
  cmds.push(setb(cx, y + 1, cz + 2, 'oak_stairs[facing=north]'));
  return cmds;
}

function simplePad(o, w, d, h, wall, floor) {
  const x = o.x, y = o.y, z = o.z;
  return [
    fill(x, y, z, x + w - 1, y, z + d - 1, floor),
    fill(x, y + 1, z, x + w - 1, y + h, z + d - 1, wall, 'hollow'),
    fill(x + 1, y + 1, z + 1, x + w - 2, y + h, z + d - 2, 'air'),
    setb(x + Math.floor(w / 2), y + 1, z, 'oak_door[half=lower,facing=south]'),
    setb(x + Math.floor(w / 2), y + 2, z, 'oak_door[half=upper,facing=south]'),
    setb(x + 1, y + 1, z + 1, 'lantern'),
  ];
}

function manorFills(o) {
  const x = o.x, y = o.y, z = o.z, x2 = x + 28, z2 = z + 22, cx = x + 14;
  return [
    fill(x, y, z, x2, y, z2, 'oak_planks'),
    fill(x, y + 1, z, x2, y + 8, z2, 'oak_planks', 'hollow'),
    fill(x + 1, y + 1, z + 1, x2 - 1, y + 8, z2 - 1, 'air'),
    fill(cx, y + 1, z + 1, cx, y + 7, z2 - 1, 'oak_planks'),
    fill(x + 1, y + 1, z + 11, x2 - 1, y + 7, z + 11, 'oak_planks'),
    setb(cx, y + 1, z, 'oak_door[half=lower,facing=south]'),
    setb(cx, y + 2, z, 'oak_door[half=upper,facing=south]'),
    setb(cx, y + 1, z + 11, 'oak_door[half=lower,facing=south]'),
    setb(cx, y + 2, z + 11, 'oak_door[half=upper,facing=south]'),
    setb(x + 4, y + 1, z + 4, 'red_bed[facing=east,part=foot]'),
    setb(x + 5, y + 1, z + 4, 'red_bed[facing=east,part=head]'),
    setb(x + 22, y + 1, z + 4, 'chest[facing=south]'),
    setb(x + 4, y + 1, z + 16, 'crafting_table'),
    setb(x + 22, y + 1, z + 16, 'furnace[facing=west]'),
    fill(x - 1, y + 9, z - 1, x2 + 1, y + 9, z2 + 1, 'spruce_slab'),
    setb(cx, y + 6, z + 6, 'lantern[hanging=true]'),
    setb(cx, y + 6, z + 16, 'lantern[hanging=true]'),
  ];
}

function keepFills(o) {
  const x = o.x, y = o.y, z = o.z, x2 = x + 18, z2 = z + 18, cx = x + 9, cz = z + 9;
  return [
    fill(x, y, z, x2, y, z2, 'cobblestone'),
    fill(x, y + 1, z, x2, y + 16, z2, 'stone_bricks', 'hollow'),
    fill(x + 1, y + 1, z + 1, x2 - 1, y + 15, z2 - 1, 'air'),
    fill(x + 1, y + 6, z + 1, x2 - 1, y + 6, z2 - 1, 'oak_planks'),
    fill(x + 1, y + 11, z + 1, x2 - 1, y + 11, z2 - 1, 'oak_planks'),
    setb(cx, y + 1, z, 'oak_door[half=lower,facing=south]'),
    setb(cx, y + 2, z, 'oak_door[half=upper,facing=south]'),
    fill(cx + 2, y + 1, cz, cx + 2, y + 15, cz, 'ladder[facing=west]'),
    setb(cx, y + 5, cz, 'lantern[hanging=true]'),
    setb(cx, y + 10, cz, 'lantern[hanging=true]'),
    setb(x + 3, y + 7, z + 3, 'red_bed[facing=south,part=foot]'),
    setb(x + 14, y + 12, z + 14, 'chest[facing=west]'),
  ];
}

function hugeCastleFills(o) {
  const x = o.x, y = o.y, z = o.z, x2 = x + 48, z2 = z + 48, cx = x + 24, cz = z + 24;
  const cmds = [
    fill(x, y, z, x2, y, z2, 'cobblestone'),
    fill(x, y + 1, z, x2, y + 8, z2, 'stone_bricks', 'hollow'),
    fill(x + 1, y + 1, z + 1, x2 - 1, y + 8, z2 - 1, 'air'),
    fill(x + 1, y + 1, z + 1, x2 - 1, y + 1, z2 - 1, 'grass_block'),
    fill(cx - 1, y + 1, z, cx + 1, y + 4, z, 'air'),
  ];
  for (const [tx, tz] of [[x, z], [x2 - 6, z], [x, z2 - 6], [x2 - 6, z2 - 6]]) {
    cmds.push(fill(tx, y + 1, tz, tx + 6, y + 18, tz + 6, 'mossy_stone_bricks', 'hollow'));
    cmds.push(fill(tx + 1, y + 1, tz + 1, tx + 5, y + 17, tz + 5, 'air'));
    cmds.push(setb(tx + 3, y + 1, tz, 'air'));
    cmds.push(setb(tx + 3, y + 2, tz, 'air'));
    cmds.push(fill(tx + 3, y + 1, tz + 5, tx + 3, y + 17, tz + 5, 'ladder[facing=north]'));
  }
  cmds.push(fill(cx - 6, y + 1, cz - 6, cx + 6, y + 20, cz + 6, 'stone_bricks', 'hollow'));
  cmds.push(fill(cx - 5, y + 1, cz - 5, cx + 5, y + 19, cz + 5, 'air'));
  cmds.push(fill(cx - 5, y + 7, cz - 5, cx + 5, y + 7, cz + 5, 'oak_planks'));
  cmds.push(fill(cx - 5, y + 13, cz - 5, cx + 5, y + 13, cz + 5, 'oak_planks'));
  cmds.push(setb(cx, y + 1, cz - 6, 'oak_door[half=lower,facing=south]'));
  cmds.push(setb(cx, y + 2, cz - 6, 'oak_door[half=upper,facing=south]'));
  cmds.push(fill(cx + 4, y + 1, cz, cx + 4, y + 19, cz, 'ladder[facing=west]'));
  cmds.push(fill(x + 4, y + 1, cz - 4, x + 12, y + 6, cz + 4, 'oak_planks', 'hollow'));
  cmds.push(setb(x + 8, y + 1, cz, 'oak_door[half=lower,facing=east]'));
  cmds.push(setb(x + 6, y + 1, cz, 'red_bed[facing=south,part=foot]'));
  cmds.push(fill(x2 - 12, y + 1, cz - 4, x2 - 4, y + 6, cz + 4, 'oak_planks', 'hollow'));
  cmds.push(setb(x2 - 8, y + 1, cz, 'oak_door[half=lower,facing=west]'));
  cmds.push(setb(x2 - 6, y + 1, cz, 'chest[facing=west]'));
  cmds.push(setb(cx, y + 6, cz, 'lantern[hanging=true]'));
  cmds.push(setb(cx, y + 12, cz, 'lantern[hanging=true]'));
  return cmds;
}

export function shapeFills(shape, origin, { kids = true } = {}) {
  const id = resolveBuildShape(shape) || shape;
  const box = shapeBox(id, origin);
  if (!spanOk(box)) return [];
  if (id === 'house') return houseFills(origin);
  if (id === 'cottage') return houseFills(origin, { cottage: true });
  if (id === 'cabin') return houseFills(origin, { cabin: true });
  if (id === 'castle') return castleFills(origin);
  if (id === 'tower') return towerFills(origin);
  if (id === 'bridge') return bridgeFills(origin);
  if (id === 'arch') return archFills(origin);
  if (id === 'ferris') return ferrisFills(origin);
  if (id === 'treehouse') {
    const x = origin.x + 5, y = origin.y, z = origin.z + 5;
    return [
      fill(x, y, z, x, y + 8, z, 'oak_log'),
      fill(x, y, z - 1, x, y + 7, z - 1, 'ladder[facing=north]'),
      fill(x - 4, y + 8, z - 4, x + 4, y + 8, z + 4, 'oak_planks'),
      fill(x - 4, y + 9, z - 4, x + 4, y + 9, z - 4, 'oak_fence'),
      fill(x - 4, y + 9, z + 4, x + 4, y + 9, z + 4, 'oak_fence'),
      fill(x - 2, y + 9, z + 1, x + 2, y + 12, z + 4, 'oak_planks', 'hollow'),
      fill(x - 1, y + 9, z + 2, x + 1, y + 11, z + 3, 'air'),
      setb(x, y + 9, z + 1, 'oak_door[half=lower,facing=south]'),
      setb(x, y + 10, z + 1, 'oak_door[half=upper,facing=south]'),
      setb(x - 1, y + 9, z + 3, 'red_bed[facing=east,part=foot]'),
      setb(x, y + 9, z + 3, 'chest[facing=south]'),
      setb(x, y + 11, z + 2, 'lantern[hanging=true]'),
      fill(x - 5, y + 13, z - 5, x + 5, y + 14, z + 5, 'oak_leaves[persistent=true]'),
    ];
  }
  if (id === 'fountain') {
    const cx = origin.x + 4, y = origin.y, cz = origin.z + 4;
    return [
      fill(cx - 4, y, cz - 4, cx + 4, y, cz + 4, 'stone_bricks'),
      fill(cx - 3, y + 1, cz - 3, cx + 3, y + 1, cz + 3, 'light_blue_stained_glass'),
      fill(cx, y + 1, cz, cx, y + 4, cz, 'stone_bricks'),
      setb(cx, y + 5, cz, 'sea_lantern'),
    ];
  }
  if (id === 'garden') {
    const x = origin.x, y = origin.y, z = origin.z;
    return [
      fill(x, y, z, x + 12, y, z + 10, 'grass_block'),
      fill(x + 5, y, z, x + 7, y, z + 10, 'dirt_path'),
      fill(x, y + 1, z, x + 12, y + 1, z, 'oak_leaves[persistent=true]'),
      fill(x, y + 1, z + 10, x + 12, y + 1, z + 10, 'oak_leaves[persistent=true]'),
      fill(x, y + 1, z, x, y + 1, z + 10, 'oak_leaves[persistent=true]'),
      fill(x + 12, y + 1, z, x + 12, y + 1, z + 10, 'oak_leaves[persistent=true]'),
      fill(x + 5, y + 1, z, x + 7, y + 1, z, 'air'),
      setb(x + 2, y + 1, z + 2, 'poppy'),
      setb(x + 3, y + 1, z + 4, 'cornflower'),
      setb(x + 10, y + 1, z + 8, 'dandelion'),
      setb(x + 9, y + 1, z + 3, 'oxeye_daisy'),
      setb(x + 4, y + 1, z + 8, 'oak_stairs[facing=south]'),
      setb(x + 8, y + 1, z + 8, 'oak_stairs[facing=south]'),
      setb(x + 1, y + 1, z + 1, 'lantern'),
      setb(x + 11, y + 1, z + 9, 'lantern'),
    ];
  }
  if (id === 'statue') {
    const x = origin.x, y = origin.y, z = origin.z, cx = x + 3, cz = z + 3;
    return [
      fill(x, y, z, x + 6, y, z + 6, 'cobblestone'),
      fill(x + 1, y + 1, z + 1, x + 5, y + 1, z + 5, 'stone_bricks'),
      fill(cx, y + 2, z + 3, cx, y + 5, z + 3, 'stone_bricks'),
      fill(cx - 1, y + 4, z + 3, cx + 1, y + 6, z + 3, 'stone_bricks'),
      setb(cx, y + 7, z + 3, 'stone_bricks'),
      setb(cx - 2, y + 5, z + 3, 'stone_bricks'),
      setb(cx + 2, y + 6, z + 3, 'stone_bricks'),
      setb(x, y + 1, z, 'lantern'),
      setb(x + 6, y + 1, z, 'lantern'),
      setb(x, y + 1, z + 6, 'lantern'),
      setb(x + 6, y + 1, z + 6, 'lantern'),
    ];
  }
  if (id === 'secret_base') {
    return [
      fill(origin.x, origin.y, origin.z, origin.x + 10, origin.y + 5, origin.z + 10, 'mossy_cobblestone', 'hollow'),
      fill(origin.x + 1, origin.y + 1, origin.z + 1, origin.x + 9, origin.y + 4, origin.z + 9, 'air'),
      fill(origin.x - 1, origin.y + 6, origin.z - 1, origin.x + 11, origin.y + 6, origin.z + 11, 'oak_leaves[persistent=true]'),
      setb(origin.x + 5, origin.y + 1, origin.z, 'air'),
      setb(origin.x + 2, origin.y + 1, origin.z + 8, 'chest[facing=north]'),
      setb(origin.x + 5, origin.y + 4, origin.z + 5, 'glowstone'),
    ];
  }
  if (id === 'market_stall') {
    return [
      fill(origin.x, origin.y, origin.z, origin.x + 8, origin.y, origin.z + 4, 'oak_planks'),
      fill(origin.x, origin.y + 1, origin.z, origin.x, origin.y + 3, origin.z, 'oak_fence'),
      fill(origin.x + 8, origin.y + 1, origin.z, origin.x + 8, origin.y + 3, origin.z, 'oak_fence'),
      fill(origin.x, origin.y + 4, origin.z, origin.x + 8, origin.y + 4, origin.z + 4, 'red_wool'),
      setb(origin.x + 4, origin.y + 1, origin.z + 2, 'barrel'),
    ];
  }
  if (id === 'manor' || id === 'huge_house') return manorFills(origin);
  if (id === 'keep') return keepFills(origin);
  if (id === 'huge_castle') return hugeCastleFills(origin);
  if (id === 'village_square') {
    const x = origin.x, y = origin.y, z = origin.z, cx = x + 8, cz = z + 8;
    return [
      fill(x, y, z, x + 16, y, z + 16, 'cobblestone'),
      fill(x + 2, y, z + 2, x + 14, y, z + 14, 'dirt_path'),
      fill(cx - 3, y, cz - 3, cx + 3, y, cz + 3, 'stone_bricks'),
      fill(cx - 1, y + 1, cz - 1, cx + 1, y + 1, cz + 1, 'stone_bricks hollow'),
      setb(cx, y + 1, cz, 'light_blue_stained_glass'),
      fill(cx - 1, y + 2, cz - 1, cx - 1, y + 3, cz - 1, 'oak_fence'),
      fill(cx + 1, y + 2, cz + 1, cx + 1, y + 3, cz + 1, 'oak_fence'),
      fill(cx - 1, y + 4, cz - 1, cx + 1, y + 4, cz + 1, 'oak_slab'),
      setb(cx, y + 3, cz, 'lantern[hanging=true]'),
      setb(cx - 5, y + 1, cz, 'oak_stairs[facing=east]'),
      setb(cx + 5, y + 1, cz, 'oak_stairs[facing=west]'),
      setb(x + 1, y + 1, z + 1, 'lantern'),
      setb(x + 15, y + 1, z + 1, 'lantern'),
      setb(x + 1, y + 1, z + 15, 'lantern'),
      setb(x + 15, y + 1, z + 15, 'lantern'),
      setb(cx, y + 1, z + 2, 'oak_sign[rotation=0]'),
      setb(cx - 4, y + 1, cz - 4, 'flower_pot'),
      setb(cx + 4, y + 1, cz + 4, 'flower_pot'),
    ];
  }
  return [];
}

export function cloneChunks(box, limit = CLONE_LIMIT) {
  const w = box.x2 - box.x1 + 1;
  const d = box.z2 - box.z1 + 1;
  const h = box.y2 - box.y1 + 1;
  if (w * h * d <= limit) return [{ ...box }];
  const tx = Math.min(w, Math.max(1, Math.floor(Math.sqrt(limit))));
  const tz = Math.min(d, Math.max(1, Math.floor(limit / tx)));
  const ty = Math.max(1, Math.min(h, Math.floor(limit / Math.max(1, tx * tz))));
  const chunks = [];
  for (let x = box.x1; x <= box.x2; x += tx) {
    for (let z = box.z1; z <= box.z2; z += tz) {
      for (let y = box.y1; y <= box.y2; y += ty) {
        chunks.push({ x1: x, y1: y, z1: z, x2: Math.min(box.x2, x + tx - 1), y2: Math.min(box.y2, y + ty - 1), z2: Math.min(box.z2, z + tz - 1) });
      }
    }
  }
  return chunks;
}

export function expandBox(box, margin = 0, down = 0, up = 0) {
  return {
    x1: box.x1 - margin,
    y1: box.y1 - down,
    z1: box.z1 - margin,
    x2: box.x2 + margin,
    y2: box.y2 + up,
    z2: box.z2 + margin,
  };
}
