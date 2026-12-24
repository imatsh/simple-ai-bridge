// A moving Minecraft buddy that walks, waves, flies beside a player, and unsticks itself.
// What this file does: plans summon, follow, wave, fly, and unstick commands for a tagged armor stand.
// What it never does: no network calls, no telemetry, no npm packages, no player-name spoofing.

export const BUDDY_TAG = 'sab_buddy';
export const BUDDY_NAME = 'AI Buddy';

export function playerBuddyTag(player) {
  const name = String(player || '').replace(/[^A-Za-z0-9_]/g, '').slice(0, 16);
  return name ? BUDDY_TAG + '_' + name : BUDDY_TAG;
}

function selector(player) {
  return '@e[tag=' + playerBuddyTag(player) + ',type=armor_stand,limit=1]';
}

export function dismissBuddyCommands(player = '') {
  const tag = playerBuddyTag(player);
  return ['kill @e[tag=' + tag + ',type=armor_stand]'];
}

export function summonBuddyCommands(pos, player = '') {
  const x = Math.floor(Number(pos && pos.x) || 0) + 2;
  const y = Math.floor(Number(pos && pos.y) || 64);
  const z = Math.floor(Number(pos && pos.z) || 0);
  const tag = playerBuddyTag(player);
  const tags = player ? '["' + BUDDY_TAG + '","' + tag + '"]' : '["' + BUDDY_TAG + '"]';
  return [
    'kill @e[tag=' + tag + ',type=armor_stand]',
    'summon armor_stand ' + x + ' ' + y + ' ' + z + ' {CustomName:"' + BUDDY_NAME + '",CustomNameVisible:1b,NoGravity:0b,ShowArms:1b,Tags:' + tags + ',ArmorItems:[{},{},{id:"minecraft:leather_chestplate",count:1},{id:"minecraft:player_head",count:1}]}',
  ];
}

export function followCommands(player, buddyPos, playerPos) {
  if (!playerPos) return [];
  const dx = (buddyPos && buddyPos.x || 0) - playerPos.x;
  const dz = (buddyPos && buddyPos.z || 0) - playerPos.z;
  const dist = Math.hypot(dx, dz);
  if (dist < 2.5) return [];
  const tx = Math.round(playerPos.x + 2);
  const ty = Math.round(playerPos.y);
  const tz = Math.round(playerPos.z);
  return ['tp ' + selector(player) + ' ' + tx + ' ' + ty + ' ' + tz + ' facing entity ' + player];
}

export function waveCommands(player = '') {
  return [
    'data merge entity ' + selector(player) + ' {Pose:{RightArm:[-160f,20f,0f]}}',
    'playsound minecraft:entity.villager.yes master @a',
  ];
}

export function flyAlongCommands(playerPos, player = '') {
  if (!playerPos) return [];
  return [
    'tp ' + selector(player) + ' ' + Math.round(playerPos.x + 2) + ' ' + Math.round(playerPos.y + 2) + ' ' + Math.round(playerPos.z),
    'effect give @e[tag=' + playerBuddyTag(player) + '] slow_falling 3 0 true',
  ];
}

export function unstickCommands(playerPos, buddyPos, player = '') {
  if (!playerPos) return [];
  const stuck = !buddyPos || Math.abs((buddyPos.y || 0) - playerPos.y) > 6 || Math.hypot((buddyPos.x || 0) - playerPos.x, (buddyPos.z || 0) - playerPos.z) > 24;
  if (!stuck) return [];
  return ['tp ' + selector(player) + ' ' + Math.round(playerPos.x + 2) + ' ' + Math.round(playerPos.y) + ' ' + Math.round(playerPos.z)];
}

export function parseEntityPos(reply) {
  const m = String(reply || '').match(/\[(-?\d+(?:\.\d+)?)d?, (-?\d+(?:\.\d+)?)d?, (-?\d+(?:\.\d+)?)d?\]/);
  if (!m) return null;
  return { x: Number(m[1]), y: Number(m[2]), z: Number(m[3]) };
}
