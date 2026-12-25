// Full-scale Minecraft mini-games that match the Roblox starter sizes.
// What this file does: plans obby, race, hide, tag, carnival, treasure, and finish pads.
// What it never does: no network calls, no telemetry, no npm packages, no real lava.

function fill(x1, y1, z1, x2, y2, z2, block) {
  return 'fill ' + x1 + ' ' + y1 + ' ' + z1 + ' ' + x2 + ' ' + y2 + ' ' + z2 + ' ' + block;
}
function setb(x, y, z, block) {
  return 'setblock ' + x + ' ' + y + ' ' + z + ' ' + block;
}

export const GAME_FINISH = {
  obby: { dx: 58, dy: 1, dz: 2, r: 3 },
  race: { dx: 156, dy: 1, dz: 14, r: 4 },
  hide: { dx: 50, dy: 1, dz: 50, r: 4 },
  tag: { dx: 24, dy: 1, dz: 24, r: 3 },
  carnival: { dx: 10, dy: 1, dz: 10, r: 4 },
  treasure: { dx: 0, dy: 0, dz: 0, r: 3 },
};

export function miniGameBox(game, origin) {
  const o = origin;
  if (game === 'obby') return { x1: o.x, y1: o.y, z1: o.z, x2: o.x + 62, y2: o.y + 8, z2: o.z + 8 };
  if (game === 'race') return { x1: o.x, y1: o.y, z1: o.z, x2: o.x + 159, y2: o.y + 6, z2: o.z + 27 };
  if (game === 'hide') return { x1: o.x, y1: o.y, z1: o.z, x2: o.x + 99, y2: o.y + 8, z2: o.z + 99 };
  if (game === 'tag') return { x1: o.x, y1: o.y, z1: o.z, x2: o.x + 47, y2: o.y + 6, z2: o.z + 47 };
  if (game === 'carnival') return { x1: o.x, y1: o.y, z1: o.z, x2: o.x + 89, y2: o.y + 16, z2: o.z + 89 };
  if (game === 'treasure') return { x1: o.x - 16, y1: o.y - 8, z1: o.z - 16, x2: o.x + 16, y2: o.y + 12, z2: o.z + 16 };
  return { x1: o.x, y1: o.y, z1: o.z, x2: o.x + 12, y2: o.y + 6, z2: o.z + 12 };
}

export function finishPad(game, origin) {
  const spec = GAME_FINISH[game] || GAME_FINISH.obby;
  return { x: origin.x + spec.dx, y: origin.y + spec.dy, z: origin.z + spec.dz, r: spec.r };
}

export function nearPad(pos, pad) {
  if (!pos || !pad) return false;
  const dx = Number(pos.x) - pad.x, dy = Number(pos.y) - pad.y, dz = Number(pos.z) - pad.z;
  return Math.hypot(dx, dz) <= (pad.r || 3) && Math.abs(dy) <= 3;
}

function obbyPlan(o) {
  const cmds = [];
  const pads = [
    [0, 0, 0], [6, 1, 1], [12, 2, 0], [18, 1, 2], [24, 3, 1],
    [30, 2, 0], [36, 4, 2], [42, 3, 1], [48, 2, 0], [54, 1, 1],
    [8, 2, 5], [20, 3, 5], [32, 4, 5], [44, 3, 5], [56, 1, 2],
  ];
  pads.forEach((p, i) => {
    const block = i === pads.length - 1 ? 'lime_wool' : (i % 3 === 0 ? 'gold_block' : 'oak_planks');
    cmds.push(fill(o.x + p[0], o.y + p[1], o.z + p[2], o.x + p[0] + 2, o.y + p[1], o.z + p[2] + 2, block));
  });
  cmds.push(setb(o.x + 57, o.y + 2, o.z + 3, 'gold_block'));
  cmds.push(fill(o.x + 10, o.y + 1, o.z + 3, o.x + 11, o.y + 1, o.z + 3, 'slime_block'));
  cmds.push('title @a times 10 40 10');
  return cmds;
}

function racePlan(o) {
  const cmds = [
    fill(o.x, o.y, o.z, o.x + 159, o.y, o.z + 27, 'oak_planks'),
    fill(o.x, o.y + 1, o.z, o.x, o.y + 1, o.z + 27, 'white_wool'),
    fill(o.x + 159, o.y + 1, o.z, o.x + 159, o.y + 1, o.z + 27, 'lime_wool'),
    fill(o.x, o.y + 1, o.z, o.x + 159, o.y + 1, o.z, 'oak_fence'),
    fill(o.x, o.y + 1, o.z + 27, o.x + 159, o.y + 1, o.z + 27, 'oak_fence'),
  ];
  for (let x = o.x + 20; x < o.x + 150; x += 20) {
    cmds.push(fill(x, o.y + 1, o.z + 12, x + 2, o.y + 1, o.z + 15, 'light_weighted_pressure_plate'));
    cmds.push(setb(x, o.y + 2, o.z + 1, 'lantern'));
  }
  cmds.push(setb(o.x, o.y + 2, o.z + 14, 'oak_fence'));
  cmds.push(setb(o.x + 159, o.y + 2, o.z + 14, 'oak_fence'));
  return cmds;
}

function hidePlan(o) {
  const cmds = [
    fill(o.x, o.y, o.z, o.x + 99, o.y, o.z + 99, 'oak_planks'),
    fill(o.x, o.y + 1, o.z, o.x + 99, o.y + 4, o.z, 'oak_planks'),
    fill(o.x, o.y + 1, o.z + 99, o.x + 99, o.y + 4, o.z + 99, 'oak_planks'),
    fill(o.x, o.y + 1, o.z, o.x, o.y + 4, o.z + 99, 'oak_planks'),
    fill(o.x + 99, o.y + 1, o.z, o.x + 99, o.y + 4, o.z + 99, 'oak_planks'),
  ];
  const spots = [[8, 8], [20, 30], [40, 12], [55, 60], [70, 25], [80, 80], [15, 75], [48, 48]];
  spots.forEach((s, i) => {
    const block = i % 3 === 0 ? 'hay_block' : i % 3 === 1 ? 'oak_leaves' : 'white_wool';
    cmds.push(fill(o.x + s[0], o.y + 1, o.z + s[1], o.x + s[0] + 2, o.y + 3, o.z + s[1] + 2, block));
  });
  cmds.push(setb(o.x + 50, o.y + 1, o.z + 50, 'gold_block'));
  return cmds;
}

function tagPlan(o) {
  return [
    fill(o.x, o.y, o.z, o.x + 47, o.y, o.z + 47, 'oak_planks'),
    fill(o.x, o.y + 1, o.z, o.x, o.y + 2, o.z + 47, 'white_wool'),
    fill(o.x + 47, o.y + 1, o.z, o.x + 47, o.y + 2, o.z + 47, 'lime_wool'),
    fill(o.x, o.y + 1, o.z, o.x + 47, o.y + 2, o.z, 'white_wool'),
    fill(o.x, o.y + 1, o.z + 47, o.x + 47, o.y + 2, o.z + 47, 'lime_wool'),
    setb(o.x + 24, o.y + 1, o.z + 24, 'gold_block'),
    'effect give @a glowing 2 0 true',
  ];
}

function carnivalPlan(o) {
  const cmds = [
    fill(o.x, o.y, o.z, o.x + 89, o.y, o.z + 89, 'oak_planks'),
    fill(o.x + 8, o.y + 1, o.z + 8, o.x + 18, o.y + 3, o.z + 8, 'red_wool'),
    fill(o.x + 8, o.y + 1, o.z + 20, o.x + 18, o.y + 3, o.z + 20, 'yellow_wool'),
    setb(o.x + 13, o.y + 4, o.z + 8, 'sea_lantern'),
    setb(o.x + 13, o.y + 4, o.z + 20, 'sea_lantern'),
  ];
  const cx = o.x + 45, cz = o.z + 45, y = o.y;
  cmds.push(fill(cx, y + 1, cz, cx, y + 10, cz, 'oak_log'));
  cmds.push(setb(cx, y + 11, cz, 'sea_lantern'));
  for (const [dx, dy] of [[0, 6], [4, 4], [6, 0], [4, -4], [0, -6], [-4, -4], [-6, 0], [-4, 4]]) {
    cmds.push(setb(cx + dx, y + 11 + dy, cz, 'white_wool'));
  }
  for (let x = o.x + 4; x < o.x + 30; x++) cmds.push(setb(x, y + 1, o.z + 70, 'powered_rail'));
  cmds.push('summon minecart ' + (o.x + 6) + ' ' + (y + 2) + ' ' + (o.z + 70));
  cmds.push(setb(o.x + 4, y + 1, o.z + 70, 'redstone_block'));
  return cmds;
}

export function treasureHidePlan(origin, { buried = false, mountain = false, seed = 1 } = {}) {
  const ang = ((Number(seed) || 1) % 360) * Math.PI / 180;
  const dist = 10 + (Math.abs(Number(seed) || 1) % 8);
  const x = origin.x + Math.round(Math.cos(ang) * dist);
  const z = origin.z + Math.round(Math.sin(ang) * dist);
  const y = mountain ? origin.y + 6 : (buried ? origin.y - 2 : origin.y);
  const cmds = [];
  if (mountain) {
    cmds.push(fill(x - 3, origin.y, z - 3, x + 3, origin.y + 5, z + 3, 'stone'));
    cmds.push(fill(x - 2, origin.y + 6, z - 2, x + 2, origin.y + 7, z + 2, 'grass_block'));
  }
  if (buried) {
    cmds.push(setb(x, y, z, 'chest[facing=north]'));
    cmds.push(setb(x, y + 1, z, 'dirt'));
    cmds.push(setb(x, y + 2, z, 'grass_block'));
  } else {
    cmds.push(setb(x, y, z, 'gold_block'));
    cmds.push(setb(x, y + 1, z, 'chest[facing=north]'));
  }
  return { x, y: buried ? y : y + 1, z, dist, cmds, buried: !!buried, mountain: !!mountain };
}

export function hotColdHint(distance, previous) {
  const d = Math.max(0, Math.round(Number(distance) || 0));
  if (d <= 3) return 'FOUND IT!';
  if (d <= 5) return 'Hot! (' + d + ' blocks)';
  if (previous == null) return 'Look around. About ' + d + ' blocks away.';
  if (d < previous) return 'Warmer! (' + d + ' blocks)';
  if (d > previous) return 'Colder... (' + d + ' blocks)';
  return 'Same (' + d + ' blocks)';
}

export function miniGamePlan(game, origin) {
  const box = miniGameBox(game, origin);
  let cmds = [];
  if (game === 'obby') cmds = obbyPlan(origin);
  else if (game === 'race') cmds = racePlan(origin);
  else if (game === 'hide') cmds = hidePlan(origin);
  else if (game === 'tag') cmds = tagPlan(origin);
  else if (game === 'carnival') cmds = carnivalPlan(origin);
  else if (game === 'treasure') cmds = treasureHidePlan(origin, { buried: true, seed: origin.x + origin.z }).cmds;
  return { box, cmds, finish: finishPad(game, origin) };
}

export function arcadeStartCommands(game) {
  return [
    'scoreboard objectives add sab_score dummy',
    'scoreboard objectives setdisplay sidebar sab_score',
    'title @a title {"text":"' + String(game || 'game') + '","color":"gold"}',
    'title @a subtitle {"text":"3, 2, 1, go!","color":"yellow"}',
    'playsound minecraft:block.note_block.pling master @a',
  ];
}

export function confettiCommands() {
  return [
    'execute at @a run particle minecraft:happy_villager ~ ~1 ~ 1 1 1 0.1 40',
    'playsound minecraft:ui.toast.challenge_complete master @a',
    'title @a title {"text":"Done!","color":"green"}',
  ];
}
