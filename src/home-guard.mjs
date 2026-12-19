// Home-only game servers, unless a parent turns the guard off.
// What this file does: treats public internet addresses as off limits while the guard is on.
// What it never does: no network calls, no telemetry, no npm packages.
import { isLoopbackIp, isPrivateLanIp } from './lan-remote.mjs';

export function publicServerBlocked(host, guardOn = true) {
  if (!guardOn) return false;
  const h = String(host || '').trim().replace(/^\[|\]$/g, '');
  if (!h || h === 'localhost' || isLoopbackIp(h) || isPrivateLanIp(h)) return false;
  return true;
}

export function contextLimit(lowSpec) { return lowSpec ? 8192 : 16384; }

/** Low-Spec Mode caps bots, build chunks, and AI context. Off means the normal limits. */
export function lowSpecLimits(on) {
  return on
    ? { maxBots: 2, fillLimit: 4096, context: 8192, memoryNotes: 20 }
    : { maxBots: 12, fillLimit: 32768, context: 16384, memoryNotes: 50 };
}
