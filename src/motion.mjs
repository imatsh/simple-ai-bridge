// How a buddy moves in Minecraft and Roblox. Plans only: the games carry them out.
// What this file does: walking, jumping, facing, waving, idle motion, flight, safe block placement, and arrival checks.
// What it never does: no network calls, no telemetry, no npm packages.
export const ANIMATIONS = ['walk', 'jump', 'face', 'wave', 'idle'];

export function animationFrame(kind, tick = 0) {
  if (!ANIMATIONS.includes(kind)) return { kind: 'idle', pose: 'shift', tick };
  if (kind === 'walk') return { kind, pose: tick % 2 === 0 ? 'step-left' : 'step-right', tick };
  if (kind === 'jump') return { kind, pose: 'up', tick };
  if (kind === 'face') return { kind, pose: 'look', tick };
  if (kind === 'wave') return { kind, pose: tick % 2 === 0 ? 'arm-up' : 'arm-down', tick };
  return { kind: 'idle', pose: tick % 4 === 0 ? 'shift' : 'still', tick };
}

function stepsBetween(from, to) {
  const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
  const dist = Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz));
  const n = Math.max(1, Math.ceil(dist / 1.5));
  const out = [];
  for (let i = 1; i <= n; i++) {
    out.push({
      x: Math.round((from.x + dx * (i / n)) * 10) / 10,
      y: Math.round((from.y + dy * (i / n)) * 10) / 10,
      z: Math.round((from.z + dz * (i / n)) * 10) / 10,
    });
  }
  return out;
}

/** Creative flight uses short hops under 2 blocks. Survival uses levitation, then elytra. */
export function flyTo({ from, to, creative = true, jetpack = true } = {}) {
  const path = stepsBetween(from, to);
  const hops = [];
  let prev = from;
  for (const step of path) {
    const rise = step.y - prev.y;
    if (rise > 2) hops.push({ ...prev, y: prev.y + 1.5 });
    hops.push(step);
    prev = step;
  }
  const tall = hops.some((s, i) => i > 0 && s.y - hops[i - 1].y > 2);
  return {
    ok: !tall,
    mode: creative ? 'creative' : 'survival',
    fallback: creative ? null : 'levitation-or-elytra',
    particles: jetpack ? 'jetpack' : null,
    path: hops,
  };
}

export function placeBlock({ at, occupied = false } = {}) {
  if (!at || occupied) return { ok: false, reason: occupied ? 'occupied' : 'missing' };
  return { ok: true, at: { x: at.x, y: at.y, z: at.z }, block: at.block || 'oak_planks' };
}

/** Watch a goto for 8 to 30 seconds, then require the real coordinates. */
export function watchGoto({ startedAt, now, target, actual, minMs = 8000, maxMs = 30000 } = {}) {
  const wait = Math.min(maxMs, Math.max(minMs, maxMs));
  const elapsed = now - startedAt;
  const arrived = !!actual && Math.abs(actual.x - target.x) < 1 && Math.abs(actual.y - target.y) < 1 && Math.abs(actual.z - target.z) < 1;
  if (arrived) return { state: 'arrived', elapsed };
  if (elapsed >= wait) return { state: 'timeout', elapsed };
  return { state: 'watching', elapsed };
}

export function waterFloat({ inWater, y } = {}) {
  return inWater ? { y: y + 1, floating: true } : { y, floating: false };
}

export function wipeOnDeath(control = {}) {
  return { flying: false, jetpack: false, path: null, seated: false, animation: 'idle', was: control.animation || 'idle' };
}

/** Unanchored NPC and car parts, including a VehicleSeat, need the server as owner at spawn and again one heartbeat after leaving the seat. */
export function networkOwnerPlan(events = []) {
  const need = ['spawn', 'after-unseat'];
  const got = new Set(events.map((e) => e.at));
  return { ok: need.every((n) => got.has(n)), owner: null, missing: need.filter((n) => !got.has(n)) };
}

export function legClear({ footY, groundY, leg = 2 } = {}) {
  return { ok: footY - groundY >= leg, gap: footY - groundY };
}

/** If the humanoid says seated before SeatPart exists, wait. Do not unseat in that gap. */
export function seatGuard({ seated = false, seatPart = null, wantExit = false } = {}) {
  if (seated && !seatPart) return { action: 'wait' };
  if (wantExit && seated && seatPart) return { action: 'unseat' };
  return { action: 'ok' };
}

/** Reuse a path unless it is older than the gap. */
export function reusePath({ lastAt, now, minGapMs = 500, path = null } = {}) {
  if (path && lastAt != null && now - lastAt < minGapMs) return { reused: true, path };
  return { reused: false, path: path || [] };
}
