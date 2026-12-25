// Handshake between this copy of Simple AI Bridge and the running Roblox starter.
// What this file does: makes a proof the starter place can compute, so a local caller cannot mark Roblox connected by reading /hello.
// What it never does: no network calls, no telemetry, no npm packages.

export const ROBLOX_STARTER_MARK = 'sab-starter-v1';
export const ROBLOX_STARTER_SECRET = 'sab-place-k7Q2mN9pL4';

export function robloxStarterProof(challenge, secret = ROBLOX_STARTER_SECRET) {
  const s = String(challenge || '') + ':' + String(secret || '');
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export function robloxHandshakeOk({ place, challenge, proof, issued } = {}) {
  if (String(place || '') !== 'starter') return false;
  const key = String(challenge || '');
  if (!key || !issued || !issued.has(key)) return false;
  const exp = issued.get(key);
  if (typeof exp !== 'number' || exp < Date.now()) return false;
  return String(proof || '') === robloxStarterProof(key);
}
