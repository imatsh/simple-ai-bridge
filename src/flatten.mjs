// Level the ground under a Minecraft build before it is placed.
// What this file does: reads a sampled footprint, skips family builds, caps dig and fill, and writes safe commands.
// What it never does: no network calls, no telemetry, no npm packages, no spreading lava, no draining whole lakes.

export const FLATTEN_MARGIN = 2;
export const FLATTEN_CAP = 6;

const AIR = new Set(['air', 'cave_air', 'void_air']);
const WATER = new Set(['water', 'bubble_column', 'kelp', 'kelp_plant', 'seagrass', 'tall_seagrass']);
const LAVA = new Set(['lava']);
const TREE = new Set(['oak_log', 'birch_log', 'spruce_log', 'jungle_log', 'acacia_log', 'dark_oak_log', 'mangrove_log', 'cherry_log', 'oak_leaves', 'birch_leaves', 'spruce_leaves', 'jungle_leaves', 'acacia_leaves', 'dark_oak_leaves', 'mangrove_leaves', 'cherry_leaves', 'azalea_leaves']);
const NATURAL = new Set([
  'grass_block', 'dirt', 'coarse_dirt', 'rooted_dirt', 'podzol', 'mycelium', 'sand', 'red_sand', 'gravel', 'clay',
  'stone', 'andesite', 'diorite', 'granite', 'deepslate', 'tuff', 'calcite', 'snow', 'snow_block', 'ice', 'packed_ice',
  'moss_block', 'mud', 'dirt_path', 'short_grass', 'tall_grass', 'fern', 'dead_bush', 'dandelion', 'poppy',
  ...AIR, ...WATER, ...LAVA, ...TREE,
]);

export function blockId(raw) {
  return String(raw || 'air').replace(/^minecraft:/, '').split('[')[0].split('{')[0].trim().toLowerCase() || 'air';
}

export function isAir(id) { return AIR.has(blockId(id)); }
export function isWater(id) { return WATER.has(blockId(id)); }
export function isLava(id) { return LAVA.has(blockId(id)); }
export function isTree(id) { return TREE.has(blockId(id)); }
export function isNatural(id) {
  const b = blockId(id);
  return NATURAL.has(b) || isAir(b);
}
export function isFamilyBuilt(id) {
  const b = blockId(id);
  if (!b || isNatural(b)) return false;
  return true;
}

export function flattenBox(buildBox, margin = FLATTEN_MARGIN, cap = FLATTEN_CAP) {
  return {
    x1: buildBox.x1 - margin,
    y1: buildBox.y1 - cap,
    z1: buildBox.z1 - margin,
    x2: buildBox.x2 + margin,
    y2: buildBox.y2 + cap,
    z2: buildBox.z2 + margin,
  };
}

/**
 * samples: [{ x, z, groundY, topId, column: [{ y, id }] }]
 * Returns a plan that never touches columns with family-built blocks.
 */
export function planFlatten({ samples = [], floorY = 64, cap = FLATTEN_CAP } = {}) {
  const floor = Math.floor(Number(floorY) || 64);
  const limit = Math.max(1, Math.min(12, Math.floor(Number(cap) || FLATTEN_CAP)));
  const columns = [];
  let skippedFamily = 0;
  for (const sample of samples) {
    const x = Math.floor(Number(sample.x));
    const z = Math.floor(Number(sample.z));
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    const column = Array.isArray(sample.column) ? sample.column : [];
    const family = column.some((cell) => isFamilyBuilt(cell && cell.id));
    if (family) {
      skippedFamily += 1;
      columns.push({ x, z, skip: true, reason: 'family-build' });
      continue;
    }
    const groundY = Number.isFinite(Number(sample.groundY)) ? Math.floor(Number(sample.groundY)) : floor;
    const delta = groundY - floor;
    if (Math.abs(delta) > limit) {
      columns.push({ x, z, skip: true, reason: 'too-steep', groundY });
      continue;
    }
    const lava = column.some((cell) => isLava(cell && cell.id));
    const water = column.some((cell) => isWater(cell && cell.id));
    columns.push({
      x, z, skip: false, groundY, floor,
      clearAbove: groundY > floor,
      fillBelow: groundY < floor,
      lava, water,
      trees: column.some((cell) => isTree(cell && cell.id)),
    });
  }
  return { floor, cap: limit, columns, skippedFamily, ok: columns.some((c) => !c.skip) || columns.length === 0 };
}

export function flattenCommands(plan) {
  const cmds = [];
  if (!plan || !Array.isArray(plan.columns)) return cmds;
  for (const col of plan.columns) {
    if (col.skip) continue;
    const { x, z, groundY, floor } = col;
    if (col.lava) {
      cmds.push('fill ' + x + ' ' + (floor - 1) + ' ' + z + ' ' + x + ' ' + (floor - 1) + ' ' + z + ' stone replace lava');
    }
    if (col.water) {
      cmds.push('fill ' + x + ' ' + Math.min(groundY, floor) + ' ' + z + ' ' + x + ' ' + floor + ' ' + z + ' dirt replace water');
    }
    if (col.trees || col.clearAbove) {
      const top = Math.min(groundY + plan.cap, floor + plan.cap + 8);
      cmds.push('fill ' + x + ' ' + (floor + 1) + ' ' + z + ' ' + x + ' ' + top + ' ' + z + ' air');
    }
    if (col.fillBelow) {
      cmds.push('fill ' + x + ' ' + (groundY + 1) + ' ' + z + ' ' + x + ' ' + (floor - 1) + ' ' + z + ' dirt');
    }
    cmds.push('setblock ' + x + ' ' + floor + ' ' + z + ' grass_block');
  }
  return cmds;
}

export function parseExecuteHit(reply) {
  return /Test passed|passed/i.test(String(reply || '')) && !/failed/i.test(String(reply || ''));
}
