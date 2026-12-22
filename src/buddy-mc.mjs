// A moving Minecraft buddy that walks, waves, flies beside a player, and unsticks itself.
// What this file does: plans summon, follow, wave, fly, and unstick commands for a tagged armor stand.
// What it never does: no network calls, no telemetry, no npm packages, no player-name spoofing.

export const BUDDY_TAG = 'sab_buddy';
export const BUDDY_NAME = 'AI Buddy';

export function summonBuddyCommands(pos) {
  const x = Math.floor(Number(pos && pos.x) || 0) + 2;
  const y = Math.floor(Number(pos && pos.y) || 64);
  const z = Math.floor(Number(pos && pos.z) || 0);
  return [
    'kill @e[tag=' + BUDDY_TAG + ',type=armor_stand]',
    'summon armor_stand ' + x + ' ' + y + ' ' + z + ' {CustomName:"' + BUDDY_NAME + '",CustomNameVisible:1b,NoGravity:0b,ShowArms:1b,Tags:["' + BUDDY_TAG + '"],ArmorItems:[{},{},{id:"minecraft:leather_chestplate",count:1},{id:"minecraft:player_head",count:1}]}',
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
  return ['tp @e[tag=' + BUDDY_TAG + ',limit=1] ' + tx + ' ' + ty + ' ' + tz + ' facing entity ' + player];
}

export function waveCommands() {
  return [
    'data merge entity @e[tag=' + BUDDY_TAG + ',limit=1] {Pose:{RightArm:[-160f,20f,0f]}}',
    'playsound minecraft:entity.villager.yes master @a',
  ];
}

export function flyAlongCommands(playerPos) {
  if (!playerPos) return [];
  return [
    'tp @e[tag=' + BUDDY_TAG + ',limit=1] ' + Math.round(playerPos.x + 2) + ' ' + Math.round(playerPos.y + 2) + ' ' + Math.round(playerPos.z),
    'effect give @e[tag=' + BUDDY_TAG + '] slow_falling 3 0 true',
  ];
}

export function unstickCommands(playerPos, buddyPos) {
  if (!playerPos) return [];
  const stuck = !buddyPos || Math.abs((buddyPos.y || 0) - playerPos.y) > 6 || Math.hypot((buddyPos.x || 0) - playerPos.x, (buddyPos.z || 0) - playerPos.z) > 24;
  if (!stuck) return [];
  return ['tp @e[tag=' + BUDDY_TAG + ',limit=1] ' + Math.round(playerPos.x + 2) + ' ' + Math.round(playerPos.y) + ' ' + Math.round(playerPos.z)];
}

export function parseEntityPos(reply) {
  const m = String(reply || '').match(/\[(-?\d+(?:\.\d+)?)d?, (-?\d+(?:\.\d+)?)d?, (-?\d+(?:\.\d+)?)d?\]/);
  if (!m) return null;
  return { x: Number(m[1]), y: Number(m[2]), z: Number(m[3]) };
}
