// "Copy for Stream Deck" buttons: one secret link per control, for Elgato Stream Deck, Touch Portal, Loupedeck or a bookmark.
// What this file does: makes a random local token, checks it in constant time (crypto.timingSafeEqual) and only
// answers requests from this same computer (127.0.0.1 / ::1), even when the app listens on your LAN.
// Rotate the token any time and every old link stops working.
// What it never does: no network calls, no telemetry, no npm packages. The token lives in your git-ignored config.json.
import crypto from 'node:crypto';

export const STREAMDECK_ACTIONS = [
  { id: 'pause', label: 'Pause all chaos' },
  { id: 'resume', label: 'Resume' },
  { id: 'toggle-pause', label: 'Pause / resume toggle' },
  { id: 'undo', label: 'Undo last build' },
  { id: 'toggle-secrets', label: 'Hide / show secrets' },
  { id: 'test-alert', label: 'Fire test alert' },
  { id: 'trigger/<id>', label: 'Run a trigger, e.g. trigger/creeper' },
  { id: 'world/<id>', label: 'Spawn a starter world, e.g. world/mega_collab' },
];
export const newToken = () => crypto.randomBytes(24).toString('base64url');
export const validToken = (t) => typeof t === 'string' && /^[A-Za-z0-9_-]{24,128}$/.test(t);

/** Constant-time compare (hash both sides first, so different lengths don't leak timing). */
export function tokenMatches(given, expected) {
  if (typeof given !== 'string' || !given || !validToken(expected)) return false;
  const a = crypto.createHash('sha256').update(given).digest(), b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}
/** True only for this computer: 127.0.0.0/8, ::1 and IPv4-mapped loopback. */
export function isLoopback(addr) {
  const a = String(addr || '').toLowerCase();
  return a === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(a) || /^::ffff:127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(a);
}
/** Parse "/api/streamdeck/<action>" into { action, arg }, or null. */
export function parseAction(pathname) {
  const m = /^\/api\/streamdeck\/(pause|resume|toggle-pause|undo|toggle-secrets|test-alert|trigger|world)(?:\/([A-Za-z0-9_-]{1,40}))?\/?$/.exec(pathname);
  if (!m) return null;
  const needsArg = m[1] === 'trigger' || m[1] === 'world';
  if (needsArg !== !!m[2]) return null;
  return { action: m[1], arg: m[2] || null };
}
export function links(base, token, { triggers = [], worlds = [] } = {}) {
  const u = (a) => base + '/api/streamdeck/' + a + '?token=' + token;
  return {
    controls: ['pause', 'resume', 'toggle-pause', 'undo', 'toggle-secrets', 'test-alert'].map((a) => ({ action: a, url: u(a) })),
    triggers: triggers.map((t) => ({ action: 'trigger/' + t, url: u('trigger/' + t) })),
    worlds: worlds.map((w) => ({ action: 'world/' + w, url: u('world/' + w) })),
  };
}
