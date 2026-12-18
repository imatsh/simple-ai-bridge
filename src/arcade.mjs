// Mini-games that keep score in the open. Maths first. An AI is never required.
// What this file does: countdowns, short rounds, fair power-ups, tag, hide and seek, obby checkpoints, and racing.
// What it never does: no hidden advantage for an AI, no network calls, no telemetry, no npm packages.
export const STARTER_GAMES = [
  { id: 'tag', title: 'Tag', roundSec: 90 },
  { id: 'hide', title: 'Hide and Seek', roundSec: 120 },
  { id: 'obby', title: 'Obby', roundSec: 120 },
  { id: 'race', title: 'Starter car race', roundSec: 90 },
  { id: 'planes', title: 'Planes', roundSec: 90 },
  { id: 'survival', title: 'Survival helper', roundSec: 120 },
  { id: 'building', title: 'Building', roundSec: 120 },
  { id: 'carnival', title: 'Carnival rides', roundSec: 120 },
];

const BOOST = { easy: 2, fair: 1.4, pro: 1.1 };

export function createMatch(kind, { now = 0, roundSec = 90, difficulty = 'fair' } = {}) {
  const known = STARTER_GAMES.find((g) => g.id === kind);
  return {
    kind, title: known ? known.title : kind, phase: 'countdown', count: 3, tickAt: now,
    roundSec: Math.min(120, Math.max(60, roundSec)), difficulty,
    scores: {}, it: null, tagReadyAt: 0, checkpoints: {}, ping: null,
    powerups: [{ id: 'boost-pad', visible: true, boost: BOOST[difficulty] || BOOST.fair }],
    confetti: false, banter: [],
  };
}

export function tickMatch(match, now, event = {}) {
  const m = { ...match, scores: { ...match.scores }, checkpoints: { ...match.checkpoints }, powerups: match.powerups.slice(), banter: match.banter.slice() };
  if (m.phase === 'countdown') {
    m.count -= 1;
    m.tickAt = now;
    if (m.count <= 0) { m.phase = 'live'; m.startedAt = now; m.banter.push('Go'); }
    else m.banter.push(String(m.count));
    return m;
  }
  if (m.phase === 'live' && now - m.startedAt >= m.roundSec * 1000) {
    m.phase = 'done'; m.confetti = true; m.banter.push('Time');
    return m;
  }
  if (event.score) m.scores[event.who || 'buddy'] = (m.scores[event.who || 'buddy'] || 0) + event.score;
  if (event.tag && now >= m.tagReadyAt) { m.it = event.who || 'buddy'; m.tagReadyAt = now + 2000; m.banter.push('It'); }
  if (event.distance != null) m.ping = event.distance < 8 ? 'hot' : 'cold';
  if (event.checkpoint) m.checkpoints[event.who || 'buddy'] = event.checkpoint;
  if (event.pickup) m.banter.push('Boost');
  return m;
}

export function vehicleTune(difficulty = 'fair') {
  return { difficulty, boost: BOOST[difficulty] || BOOST.fair, seat: 'VehicleSeat', visiblePad: true };
}
