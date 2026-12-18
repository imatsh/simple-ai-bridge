// Carnival rides: a square-grid build for Minecraft and a spinning wheel for Roblox.
// What this file does: describes a lit Ferris wheel, a minecart loop, and the Roblox motor that spins the wheel.
// What it never does: no network calls, no telemetry, no npm packages. Minecraft stays on a block grid.
export const CARNIVAL_NOTE = 'Vanilla blocks stay on a square grid. Smooth spinning is in Roblox.';

export const ROBLOX_WHEEL = {
  motor: 'HingeConstraint',
  angularVelocity: 0.35,
  cabins: 8,
  seat: 'Seat',
  networkOwner: null,
};

const POSTS = [[2, 0], [2, 2], [0, 2], [-2, 2], [-2, 0], [-2, -2], [0, -2], [2, -2]];

export function minecraftCarnivalSkill() {
  const steps = POSTS.map(([x, z]) => ({ action: 'place', x, y: 4, z, block: 'oak_fence' }));
  steps.push({ action: 'place', x: 0, y: 6, z: 0, block: 'sea_lantern' });
  for (let x = 0; x < 6; x++) steps.push({ action: 'place', x, y: 1, z: 0, block: 'powered_rail' });
  steps.push({ action: 'place', x: 6, y: 1, z: 0, block: 'rail' });
  steps.push({ action: 'place', x: 6, y: 1, z: 1, block: 'rail' });
  steps.push({ action: 'place', x: 0, y: 0, z: 0, block: 'redstone_block' });
  steps.push({ action: 'place', x: 1, y: 2, z: 0, block: 'minecart' });
  return {
    format: 'simple-ai-bridge-skill',
    id: 'carnival-rides',
    title: 'Carnival rides',
    kind: 'build',
    games: ['minecraft', 'roblox'],
    note: CARNIVAL_NOTE,
    steps,
  };
}

export function carnivalPack() {
  return {
    id: 'carnival',
    title: 'Carnival rides',
    games: ['minecraft', 'roblox'],
    minecraft: minecraftCarnivalSkill(),
    roblox: ROBLOX_WHEEL,
    note: CARNIVAL_NOTE,
  };
}
