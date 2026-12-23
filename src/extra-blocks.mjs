// Redstone, rails, and admin/building blocks a parent can allow per profile.
// PG-Safe stays on. This list is ordinary Minecraft ids only, with no brand or character names.

export const REDSTONE_BUILD_BLOCKS = [
  'redstone_wire', 'redstone_torch', 'redstone_wall_torch', 'repeater', 'comparator',
  'piston', 'sticky_piston', 'observer', 'hopper', 'dispenser', 'dropper', 'crafter',
  'lightning_rod', 'trapped_chest', 'rail', 'powered_rail', 'detector_rail', 'activator_rail',
  'redstone_block', 'target', 'lever', 'stone_button', 'oak_button', 'stone_pressure_plate',
  'oak_pressure_plate', 'light_weighted_pressure_plate', 'heavy_weighted_pressure_plate',
  'daylight_detector', 'tripwire_hook', 'note_block', 'redstone_lamp',
  'slime_block', 'honey_block',
];

export const ADMIN_BUILD_BLOCKS = [
  'command_block', 'repeating_command_block', 'chain_command_block',
  'structure_block', 'structure_void', 'jigsaw', 'barrier', 'bedrock', 'light',
  'spawner', 'trial_spawner',
];

const REDSTONE_SET = new Set(REDSTONE_BUILD_BLOCKS);
const ADMIN_SET = new Set(ADMIN_BUILD_BLOCKS);

export function isRedstoneBuildBlock(block) {
  const id = String(block || '').toLowerCase().replace(/^minecraft:/, '').replace(/[\[{].*$/, '');
  return REDSTONE_SET.has(id);
}

export function isAdminBuildBlock(block) {
  const id = String(block || '').toLowerCase().replace(/^minecraft:/, '').replace(/[\[{].*$/, '');
  return ADMIN_SET.has(id);
}

export function extraBlockAllowed(block) {
  return isRedstoneBuildBlock(block) || isAdminBuildBlock(block);
}
