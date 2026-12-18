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
