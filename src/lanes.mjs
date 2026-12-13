// Two lanes: Home & Mates (Free) and Streamer Pro.
// What this file does: describes the two lanes (which dashboard tabs, starter worlds and Discord features each one
// shows), the safety features that are ALWAYS on in both lanes, and the "Normal-Person Words" the Home lane uses
// instead of IT jargon (RCON, JSON, localhost). It is plain data plus three tiny helpers.
// Safety is never gated: Secrets Hidden, the basic Anti-Lag Shield, PG-Safe, the Spend Cap / Safe $0 Mode, Undo,
// Check My Server and the Peace-of-Mind Safety Card work in both lanes.
// What it never does: no network calls, no telemetry, no npm packages, no file access.

export const LANES = {
  home: {
    id: 'home', name: 'Home & Mates (Free)', emoji: '🏡',
    blurb: 'Playing at home with family and friends. No streaming accounts, no keys, nothing to set up. Free forever.',
    uiModes: ['family', 'budget'], defaultMode: 'family',
    worlds: ['family_flat', 'fort_battle'],
    discord: ['Webhook recaps (free)'],
  },
  streamer: {
    id: 'streamer', name: 'Streamer Pro', emoji: '🎥',
    blurb: 'Going live on Twitch, YouTube, TikTok or Kick: chat triggers, OBS overlays, Stream Deck and Mega Collab.',
    uiModes: ['family', 'budget', 'stream'], defaultMode: 'stream',
    worlds: ['streamer_stage', 'mega_collab'],
    discord: ['Webhook recaps (free)', 'Members-only Discord bot + Paid Member Role ID', 'VIP Auto-Whitelist'],
  },
};
export const LANE_IDS = Object.keys(LANES);

/** Safety that works in BOTH lanes. Nothing on this list is ever hidden or paywalled. */
export const SAFETY_ALWAYS_ON = [
  { id: 'secrets', name: 'Secrets Hidden' },
  { id: 'lag', name: 'Anti-Lag Shield (basic)' },
  { id: 'pg', name: 'PG-Safe filter' },
  { id: 'spend', name: 'Spend Cap and Safe $0 Mode' },
  { id: 'undo', name: 'Undo snapshots' },
  { id: 'doctor', name: 'Check My Server' },
  { id: 'safety-card', name: 'Peace-of-Mind Safety Card' },
];

/** Broadcast features the Home lane hides completely. */
export const STREAMER_ONLY = [
  'Twitch / YouTube / TikTok / Kick chat and donation hooks', 'OBS overlays and Fire Test Alert', 'Stream Deck buttons',
  'Discord members-only bot, Paid Member Role ID and VIP Auto-Whitelist', 'Mega Collab SMP guest passes', 'Cross-Stream Sabotage',
];

/** Normal-Person Words: what the Home lane says instead of the techy word (longest phrases first). */
export const HOME_WORDS = [
  ['Secrets Hidden (Safe for OBS)', 'Hide passwords & codes'],
  ['Panic Pause', 'Pause everything'],
  ['RCON password', 'Game Link password'],
  ['RCON port', 'Game Link port'],
  ['Live RCON', 'Minecraft Game Link on'],
  ['RCON', 'Minecraft Game Link'],
  ['Undo last build', 'Undo Last Change'],
  ['Export JSON', 'Save a copy'],
  ['JSON', 'settings file'],
  ['localhost', 'this computer'],
];

export const isLane = (x) => typeof x === 'string' && Object.hasOwn(LANES, x);
/** Picking the Streamer Live tab moves you to the Streamer Pro lane; other tabs keep your lane. */
export const laneForMode = (uiMode, current) => (uiMode === 'stream' ? 'streamer' : current);
/** The tab to show for a lane: keep the current one if the lane has it, otherwise the lane's default. */
export const modeForLane = (lane, uiMode) => (LANES[lane].uiModes.includes(uiMode) ? uiMode : LANES[lane].defaultMode);
/** Swap jargon for Normal-Person Words (used by the Home lane and its tests). */
export function homeWords(text) { let t = String(text ?? ''); for (const [a, b] of HOME_WORDS) t = t.split(a).join(b); return t; }

export function laneView(lane, { chosen = true } = {}) {
  const l = LANES[isLane(lane) ? lane : 'home'];
  return {
    ok: true, lane: l.id, chosen, name: l.name, emoji: l.emoji, blurb: l.blurb, uiModes: l.uiModes, worlds: l.worlds, discord: l.discord,
    hides: l.id === 'home' ? STREAMER_ONLY : [], safetyAlwaysOn: SAFETY_ALWAYS_ON, words: l.id === 'home' ? Object.fromEntries(HOME_WORDS) : {},
    lanes: LANE_IDS.map((id) => ({ id, name: LANES[id].name, emoji: LANES[id].emoji, blurb: LANES[id].blurb, worlds: LANES[id].worlds })),
  };
}
