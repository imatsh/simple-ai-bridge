// Node 20 vs Node 22 compatibility helpers. Node 22+ ships a global WebSocket; Node 20 has it behind the
// --experimental-websocket flag, which the v0.9.0 launchers add automatically on Node 20 only.
export const nodeMajor = () => Number(String(process.versions.node).split('.')[0]) || 0;

/** Plain-English message for when a live WebSocket feature (Twitch chat, OBS) is not available. Returns null when it is. */
export function webSocketProblem(WS = globalThis.WebSocket, what = 'Live Twitch chat and the OBS link') {
  if (typeof WS === 'function') return null;
  return what + ' need Node.js 22 or newer, and this computer is on Node ' + process.versions.node + '. Everything else works fine. To use them, start Simple AI Bridge with the launcher (on Node 20 it adds --experimental-websocket for you), or install the current Node from https://nodejs.org/ and restart.';
}
