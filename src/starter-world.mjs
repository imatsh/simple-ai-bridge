// First-start starter areas for the private Minecraft world.
// What this file does: plans a lived-in village with named friends, and a huge flat pad.
// What it never does: no world delete, no overwrite of a saved world, no network calls.

function fill(x1, y1, z1, x2, y2, z2, block) {
  return 'fill ' + x1 + ' ' + y1 + ' ' + z1 + ' ' + x2 + ' ' + y2 + ' ' + z2 + ' ' + block;
}
function setb(x, y, z, block) {
  return 'setblock ' + x + ' ' + y + ' ' + z + ' ' + block;
}

export const STARTER_FRIENDS = [
  { name: 'Farmer Fern', entity: 'villager', dx: 4, dz: 3 },
  { name: 'Builder Bo', entity: 'villager', dx: -4, dz: 3 },
  { name: 'Librarian Lumi', entity: 'villager', dx: 3, dz: -4 },
  { name: 'Whiskers', entity: 'cat', dx: -2, dz: -3 },
  { name: 'Biscuit', entity: 'wolf', dx: 2, dz: -3 },
];

export function starterVillagePlan(origin = { x: 0, y: 64, z: 0 }) {
  const x = origin.x, y = origin.y, z = origin.z;
  const cmds = [
    fill(x - 18, y - 1, z - 18, x + 18, y - 1, z + 18, 'grass_block'),
    fill(x - 3, y - 1, z - 18, x + 3, y - 1, z + 18, 'dirt_path'),
    fill(x - 18, y - 1, z - 3, x + 18, y - 1, z + 3, 'dirt_path'),
    fill(x - 6, y, z - 6, x + 6, y, z + 6, 'cobblestone'),
    setb(x, y + 1, z, 'lantern'),
    fill(x + 8, y, z + 8, x + 16, y, z + 16, 'oak_planks'),
    fill(x + 8, y + 1, z + 8, x + 16, y + 4, z + 16, 'oak_planks hollow'),
    setb(x + 12, y + 1, z + 8, 'oak_door[half=lower,facing=south]'),
    setb(x + 12, y + 2, z + 8, 'oak_door[half=upper,facing=south]'),
    setb(x + 10, y + 1, z + 14, 'red_bed[facing=east,part=foot]'),
    setb(x + 11, y + 1, z + 14, 'chest[facing=north]'),
    fill(x - 16, y, z + 8, x - 8, y, z + 16, 'spruce_planks'),
    fill(x - 16, y + 1, z + 8, x - 8, y + 4, z + 16, 'spruce_log hollow'),
    setb(x - 12, y + 1, z + 8, 'spruce_door[half=lower,facing=south]'),
    setb(x, y + 1, z + 6, 'oak_sign[rotation=0]'),
    setb(x + 5, y, z + 5, 'poppy'),
    setb(x - 5, y, z - 5, 'dandelion'),
  ];
  for (const friend of STARTER_FRIENDS) {
    cmds.push('summon ' + friend.entity + ' ' + (x + friend.dx) + ' ' + (y + 1) + ' ' + (z + friend.dz) + ' {CustomName:"' + friend.name + '",CustomNameVisible:1b,PersistenceRequired:1b,Tags:["sab_npc","sab_starter"]}');
  }
  return { cmds, origin: { x, y, z }, friends: STARTER_FRIENDS.map((f) => f.name) };
}

export function hugeFlatCommands({ x = 0, y = 64, z = 0, size = 256 } = {}) {
  const n = Math.max(32, Math.min(256, Math.round(Number(size) || 256)));
  const half = Math.floor(n / 2);
  const cmds = [];
  const step = 16;
  for (let ix = x - half; ix <= x + half; ix += step) {
    for (let iz = z - half; iz <= z + half; iz += step) {
      cmds.push(fill(ix, y - 1, iz, Math.min(ix + step - 1, x + half), y - 1, Math.min(iz + step - 1, z + half), 'grass_block'));
      cmds.push(fill(ix, y, iz, Math.min(ix + step - 1, x + half), y + 8, Math.min(iz + step - 1, z + half), 'air'));
    }
  }
  return cmds;
}

export function savedWorldPresent({ exists, worldDir, version, worldFolderName }) {
  const names = [];
  if (typeof worldFolderName === 'function') names.push(worldFolderName(version));
  names.push('world');
  if (version) names.push('world-' + String(version).replace(/[^0-9.]/g, ''));
  return names.some((name) => name && exists(worldDir + '/' + name) || exists(worldDir + '\\' + name));
}
