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
    fill(x - 24, y - 1, z - 24, x + 24, y - 1, z + 24, 'grass_block'),
    fill(x - 3, y - 1, z - 24, x + 3, y - 1, z + 24, 'dirt_path'),
    fill(x - 24, y - 1, z - 3, x + 24, y - 1, z + 3, 'dirt_path'),
    fill(x - 6, y, z - 6, x + 6, y, z + 6, 'cobblestone'),
    setb(x, y + 1, z, 'lantern'),
    fill(x + 8, y, z + 8, x + 20, y, z + 20, 'oak_planks'),
    fill(x + 8, y + 1, z + 8, x + 20, y + 5, z + 20, 'oak_planks hollow'),
    fill(x + 9, y + 1, z + 9, x + 19, y + 5, z + 19, 'air'),
    fill(x + 14, y + 1, z + 9, x + 14, y + 4, z + 19, 'oak_planks'),
    setb(x + 14, y + 1, z + 14, 'air'),
    setb(x + 14, y + 2, z + 14, 'air'),
    setb(x + 12, y + 1, z + 8, 'oak_door[half=lower,facing=south]'),
    setb(x + 12, y + 2, z + 8, 'oak_door[half=upper,facing=south]'),
    setb(x + 10, y + 2, z + 8, 'glass_pane'),
    setb(x + 10, y + 1, z + 18, 'red_bed[facing=east,part=foot]'),
    setb(x + 11, y + 1, z + 18, 'red_bed[facing=east,part=head]'),
    setb(x + 18, y + 1, z + 18, 'chest[facing=north]'),
    setb(x + 18, y + 1, z + 10, 'crafting_table'),
    setb(x + 16, y + 1, z + 10, 'furnace[facing=west]'),
    fill(x + 7, y + 6, z + 7, x + 21, y + 6, z + 21, 'spruce_slab'),
    fill(x - 20, y, z + 8, x - 8, y, z + 20, 'spruce_planks'),
    fill(x - 20, y + 1, z + 8, x - 8, y + 5, z + 20, 'spruce_log hollow'),
    fill(x - 19, y + 1, z + 9, x - 9, y + 5, z + 19, 'air'),
    fill(x - 14, y + 1, z + 9, x - 14, y + 4, z + 19, 'spruce_log'),
    setb(x - 14, y + 1, z + 14, 'air'),
    setb(x - 14, y + 2, z + 14, 'air'),
    setb(x - 12, y + 1, z + 8, 'spruce_door[half=lower,facing=south]'),
    setb(x - 12, y + 2, z + 8, 'spruce_door[half=upper,facing=south]'),
    setb(x - 18, y + 1, z + 18, 'red_bed[facing=east,part=foot]'),
    setb(x - 17, y + 1, z + 18, 'chest[facing=north]'),
    setb(x - 10, y + 1, z + 10, 'bookshelf'),
    fill(x - 21, y + 6, z + 7, x - 7, y + 6, z + 21, 'dark_oak_slab'),
    fill(x + 8, y, z - 20, x + 20, y, z - 8, 'oak_planks'),
    fill(x + 8, y + 1, z - 20, x + 20, y + 5, z - 8, 'oak_planks hollow'),
    fill(x + 9, y + 1, z - 19, x + 19, y + 5, z - 9, 'air'),
    setb(x + 14, y + 1, z - 8, 'oak_door[half=lower,facing=north]'),
    setb(x + 14, y + 2, z - 8, 'oak_door[half=upper,facing=north]'),
    setb(x + 10, y + 1, z - 18, 'red_bed[facing=south,part=foot]'),
    setb(x + 18, y + 1, z - 10, 'barrel'),
    fill(x + 7, y + 6, z - 21, x + 21, y + 6, z - 7, 'spruce_slab'),
    setb(x, y + 1, z + 6, 'oak_sign[rotation=0]'),
    setb(x + 5, y, z + 5, 'poppy'),
    setb(x - 5, y, z - 5, 'dandelion'),
    setb(x + 4, y, z - 5, 'oak_stairs[facing=south]'),
    setb(x - 4, y, z + 5, 'oak_stairs[facing=north]'),
  ];
  for (const friend of STARTER_FRIENDS) {
    const fx = x + friend.dx, fz = z + friend.dz;
    cmds.push(fill(fx, y + 1, fz, fx, y + 3, fz, 'air'));
    cmds.push(starterFriendSummon(friend, { x, y, z }));
  }
  return { cmds, origin: { x, y, z }, friends: STARTER_FRIENDS.map((f) => f.name) };
}

export function starterFriendHome(friend, origin = { x: 0, y: 64, z: 0 }) {
  return { x: origin.x + friend.dx, y: origin.y + 1, z: origin.z + friend.dz };
}

export function starterFriendSelector(friend) {
  return '@e[tag=sab_starter,name="' + friend.name + '",limit=1]';
}

export function starterFriendsPresentCommand() {
  return 'execute if entity @e[tag=sab_starter]';
}

export function starterFriendPresentCommand(friend) {
  return 'execute if entity @e[tag=sab_starter,name="' + friend.name + '"]';
}

/** Count from "Test passed, count: N". Failed = 0. Anything else is unknown, so a keep pass must not summon. */
export function parseEntityCount(reply) {
  const text = String(reply || '');
  if (/failed/i.test(text)) return 0;
  const counted = /count:\s*(\d+)/i.exec(text);
  if (counted) return Number(counted[1]);
  if (/passed/i.test(text)) return 1;
  return null;
}

export function starterFriendCullCommands(friend) {
  const all = '@e[tag=sab_starter,name="' + friend.name + '"]';
  const sel = starterFriendSelector(friend);
  return [
    'tag ' + all + ' remove sab_keep_friend',
    'execute as ' + sel + ' run tag @s add sab_keep_friend',
    'kill @e[tag=sab_starter,name="' + friend.name + '",tag=!sab_keep_friend]',
    'tag @e[tag=sab_keep_friend] remove sab_keep_friend',
  ];
}

export function starterFriendUnstickCommands(friend, origin = { x: 0, y: 64, z: 0 }) {
  const home = starterFriendHome(friend, origin);
  const sel = starterFriendSelector(friend);
  return [
    'execute as ' + sel + ' at @s unless block ~ ~ ~ #minecraft:replaceable run tp @s ' + home.x + ' ' + home.y + ' ' + home.z,
    'execute as ' + sel + ' at @s unless block ~ ~1 ~ #minecraft:replaceable run tp @s ' + home.x + ' ' + (home.y + 8) + ' ' + home.z,
    'execute as ' + sel + ' at @s if block ~ ~ ~ water run tp @s ' + home.x + ' ' + home.y + ' ' + home.z,
  ];
}

export function starterFriendSummon(friend, origin = { x: 0, y: 64, z: 0 }) {
  const home = starterFriendHome(friend, origin);
  return 'summon ' + friend.entity + ' ' + home.x + ' ' + home.y + ' ' + home.z + ' {CustomName:"' + friend.name + '",CustomNameVisible:1b,PersistenceRequired:1b,Invulnerable:1b,Tags:["sab_npc","sab_starter"]}';
}

export function starterForceloadCommands() {
  return ['forceload add -48 -48 48 48'];
}

export function starterVillagePresentCommand(origin = { x: 0, y: 64, z: 0 }) {
  return 'execute if block ' + origin.x + ' ' + (origin.y + 1) + ' ' + origin.z + ' lantern';
}

export function starterDryPadCommands(origin = { x: 0, y: 64, z: 0 }) {
  const x = origin.x, y = origin.y, z = origin.z;
  return [
    fill(x - 24, y - 1, z - 24, x + 24, y - 1, z + 24, 'grass_block'),
    fill(x - 24, y, z - 24, x + 24, y + 4, z + 24, 'air'),
  ];
}

export function starterKeepFriendCommands(origin = { x: 0, y: 64, z: 0 }) {
  const cmds = [...starterForceloadCommands(), starterFriendsPresentCommand()];
  for (const friend of STARTER_FRIENDS) {
    cmds.push(starterFriendPresentCommand(friend));
    cmds.push(...starterFriendUnstickCommands(friend, origin));
  }
  return cmds;
}

export function starterSurfaceProbeCommands() {
  return [
    'kill @e[tag=sab_spawn_probe]',
    'summon marker 0 320 0 {Tags:["sab_spawn_probe"]}',
    'execute as @e[type=marker,tag=sab_spawn_probe,limit=1] at @s positioned over motion_blocking_no_leaves run tp @s ~ ~ ~',
    'data get entity @e[type=marker,tag=sab_spawn_probe,limit=1] Pos',
    'kill @e[tag=sab_spawn_probe]',
  ];
}

export function originFromSurfacePos(pos, fallback = { x: 0, y: 64, z: 0 }) {
  if (!pos || !Number.isFinite(pos.y) || pos.y < -60 || pos.y > 319) return { ...fallback };
  return { x: 0, y: Math.round(pos.y) - 1, z: 0 };
}

export function* hugeFlatCommandIter({ x = 0, y = 64, z = 0, size = 256 } = {}) {
  const raw = Math.round(Number(size) || 256);
  if (!Number.isFinite(raw) || raw < 1) return;
  const n = Math.max(32, raw);
  const half = Math.floor(n / 2);
  const step = 16;
  for (let ix = x - half; ix <= x + half; ix += step) {
    for (let iz = z - half; iz <= z + half; iz += step) {
      yield fill(ix, y - 1, iz, Math.min(ix + step - 1, x + half), y - 1, Math.min(iz + step - 1, z + half), 'grass_block');
      yield fill(ix, y, iz, Math.min(ix + step - 1, x + half), y + 8, Math.min(iz + step - 1, z + half), 'air');
    }
  }
}

export function hugeFlatCommands(opts = {}) {
  return [...hugeFlatCommandIter(opts)];
}

export function savedWorldPresent({ exists, worldDir, version, worldFolderName }) {
  const names = [];
  if (typeof worldFolderName === 'function') names.push(worldFolderName(version));
  names.push('world');
  if (version) names.push('world-' + String(version).replace(/[^0-9.]/g, ''));
  return names.some((name) => name && exists(worldDir + '/' + name) || exists(worldDir + '\\' + name));
}
