// Pure buddy decisions for the in-world companion. No Minecraft connection, no network.
// Tests and the live squad both use these helpers so follow, radar, fight, dig, fly, and lessons stay honest.

const FAMILY_BLOCKS = new Set([
  'oak_planks', 'spruce_planks', 'birch_planks', 'jungle_planks', 'acacia_planks', 'dark_oak_planks',
  'oak_log', 'spruce_log', 'stone_bricks', 'cobblestone', 'glass', 'chest', 'red_bed', 'oak_door',
  'oak_stairs', 'oak_slab', 'torch', 'lantern', 'crafting_table', 'furnace', 'bookshelf',
]);

function dist(a, b) {
  if (!a || !b) return Infinity;
  return Math.hypot((a.x || 0) - (b.x || 0), (a.y || 0) - (b.y || 0), (a.z || 0) - (b.z || 0));
}

function buddyNameFor(player) {
  const clean = String(player || '').replace(/[^A-Za-z0-9_]/g, '').slice(0, 12);
  return ('Buddy_' + (clean || 'Player')).slice(0, 16);
}

function pickFollowTarget(bot, players, askedBy) {
  const want = String(askedBy || bot.followPlayer || bot.owner || '').trim();
  if (want && players[want]) return want;
  if (bot.owner && players[bot.owner]) return bot.owner;
  const names = Object.keys(players || {});
  return names[0] || '';
}

function shouldKeepFollowing(bot, now) {
  if (!bot) return false;
  if (bot.mode !== 'follow') return false;
  if (bot.goto && bot.goto.until && now < bot.goto.until && !bot.goto.arrived) return true;
  return true;
}

function gotoStillActive(task, now, pos) {
  if (!task) return false;
  if (task.arrived) return false;
  if (pos && dist(pos, task) <= (task.range || 1) + 0.6) return false;
  if (task.until && now > task.until && task.holdMs > 0) return false;
  return true;
}

function fightAllowed({ pgSafe = true, fightUnlocked = false } = {}) {
  return pgSafe !== true && fightUnlocked === true;
}

function digAllowed({ canDig = true, familyBuilt = false } = {}) {
  return canDig === true && familyBuilt !== true;
}

function isFamilyBlock(id) {
  return FAMILY_BLOCKS.has(String(id || '').replace(/^minecraft:/, '').replace(/\[.*$/, ''));
}

function radarLines({ players = [], mobs = [], blocks = [], heights = [] } = {}) {
  const lines = ['Radar'];
  lines.push('Players: ' + (players.length ? players.map((p) => p.name + ' ' + Math.round(p.dist) + 'm').join(', ') : 'none nearby'));
  lines.push('Mobs: ' + (mobs.length ? mobs.slice(0, 6).map((m) => m.name + ' ' + Math.round(m.dist) + 'm').join(', ') : 'none nearby'));
  lines.push('Blocks: ' + (blocks.length ? blocks.slice(0, 6).map((b) => b.name).join(', ') : 'open ground'));
  lines.push('Heights: ' + (heights.length ? heights.slice(0, 4).map((h) => h.label + ' y' + h.y).join(', ') : 'flat'));
  return lines;
}

function radarFromWorld(botPos, { players = [], entities = [], blocks = [] } = {}) {
  const nearPlayers = players
    .filter((p) => p && p.pos)
    .map((p) => ({ name: p.name, dist: dist(botPos, p.pos), y: Math.round(p.pos.y) }))
    .filter((p) => p.dist <= 48)
    .sort((a, b) => a.dist - b.dist);
  const nearMobs = entities
    .filter((e) => e && e.pos && e.kind !== 'player')
    .map((e) => ({ name: e.name || e.kind || 'mob', dist: dist(botPos, e.pos), y: Math.round(e.pos.y) }))
    .filter((e) => e.dist <= 32)
    .sort((a, b) => a.dist - b.dist);
  const nearBlocks = blocks.slice(0, 8).map((b) => ({ name: b.name || b.id, y: b.y }));
  const heights = nearPlayers.concat(nearMobs).slice(0, 4).map((row) => ({ label: row.name, y: row.y }));
  if (botPos) heights.unshift({ label: 'buddy', y: Math.round(botPos.y) });
  return { players: nearPlayers, mobs: nearMobs, blocks: nearBlocks, heights, lines: radarLines({ players: nearPlayers, mobs: nearMobs, blocks: nearBlocks, heights }) };
}

function flyStep(from, to) {
  if (!from || !to) return null;
  const dy = (to.y || 0) - (from.y || 0);
  return {
    x: to.x,
    y: Math.max(from.y, to.y) + (dy > 2 ? 1 : 0),
    z: to.z,
    flying: true,
    sky: (to.y || 0) > (from.y || 0) + 4,
  };
}

function climbNeeded(from, to) {
  if (!from || !to) return false;
  return (to.y || 0) - (from.y || 0) >= 1.2;
}

function followUsesFlight({ wantFly = false } = {}) {
  return wantFly === true;
}

function followNeedsMove(from, to, close = 3) {
  if (!from || !to) return false;
  const dist = Math.hypot((from.x || 0) - (to.x || 0), (from.y || 0) - (to.y || 0), (from.z || 0) - (to.z || 0));
  const dy = Math.abs((from.y || 0) - (to.y || 0));
  return dist > close || dy > 1.6;
}

function restoreWalkGravity(bot) {
  if (!bot || !bot.physics) return false;
  const g = bot.physics.gravity;
  if (g == null || !Number.isFinite(g) || g <= 0) {
    bot.physics.gravity = 0.08;
    return true;
  }
  return false;
}

function landWithoutBreakingGravity(bot, { stopFlying = false } = {}) {
  if (stopFlying) {
    try { bot?.creative?.stopFlying?.(); } catch { /* already walking */ }
  }
  restoreWalkGravity(bot);
}

function isWorldBuddyName(name) {
  return /^Buddy_/i.test(String(name || ''));
}

function realPlayerName(name) {
  const n = String(name || '').trim();
  return /^[A-Za-z0-9_]{1,16}$/.test(n) && !isWorldBuddyName(n) ? n : '';
}

function parkourNeeded(from, to, gap) {
  if (!from || !to) return false;
  const flat = Math.hypot((to.x || 0) - (from.x || 0), (to.z || 0) - (from.z || 0));
  return flat >= 2 && (gap == null || gap >= 2);
}

function parseChatOrder(text, speaker) {
  const raw = String(text || '').trim();
  const q = raw.toLowerCase();
  if (!q) return null;
  if (/\bfollow( me)?\b/.test(q) || q === 'come here' || q === 'come') return { action: 'follow', player: speaker };
  if (/\bstop follow/.test(q) || q === 'stay' || q === 'wait') return { action: 'stay', player: speaker };
  if (/\bgo there\b|\bgoto\b|\bgo to\b/.test(q)) return { action: 'goto', player: speaker, text: raw };
  if (/\bdig\b/.test(q)) return { action: 'dig', player: speaker };
  if (/\bfly\b/.test(q)) return { action: 'fly', player: speaker };
  if (/\bradar\b|\bwhat do you see\b/.test(q)) return { action: 'radar', player: speaker };
  if (/\bbuild\b/.test(q)) return { action: 'build', player: speaker, text: raw };
  if (/\bpick up\b|\bhold\b|\buse\b/.test(q)) return { action: 'item', player: speaker, text: raw };
  return { action: 'chat', player: speaker, text: raw };
}

function loadLessonsFile(fs, file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const list = Array.isArray(data) ? data : (data && Array.isArray(data.lessons) ? data.lessons : []);
    return list.filter((row) => row && typeof row.text === 'string').map((row) => ({
      topic: String(row.topic || 'general'),
      outcome: row.outcome === 'failed' ? 'failed' : 'worked',
      text: String(row.text),
      learnedBy: String(row.learnedBy || 'squad'),
    }));
  } catch {
    return [];
  }
}

function saveLesson(fs, file, lesson) {
  const lessons = loadLessonsFile(fs, file);
  const text = String(lesson && lesson.text || '').trim();
  if (!text) return { ok: false, lessons };
  if (/https?:\/\//i.test(text) || /\bwww\./i.test(text) || /[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(text) || /(?:\+?\d[\s-]?){8,}/.test(text)) {
    return { ok: false, error: 'Lessons stay as game tips only.', lessons };
  }
  const topic = String(lesson.topic || 'general').toLowerCase().replace(/[^a-z0-9_-]+/g, '').slice(0, 40) || 'general';
  const key = topic + '|' + text.toLowerCase();
  if (lessons.some((row) => (row.topic + '|' + row.text.toLowerCase()) === key)) return { ok: true, duplicate: true, lessons };
  lessons.unshift({ topic, outcome: lesson.outcome === 'failed' ? 'failed' : 'worked', text, learnedBy: String(lesson.learnedBy || 'buddy').slice(0, 32) });
  fs.mkdirSync(require('node:path').dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ format: 'simple-ai-bridge-lessons', lessons }, null, 2));
  return { ok: true, duplicate: false, lessons };
}

module.exports = {
  FAMILY_BLOCKS,
  dist,
  buddyNameFor,
  pickFollowTarget,
  shouldKeepFollowing,
  gotoStillActive,
  fightAllowed,
  digAllowed,
  isFamilyBlock,
  radarLines,
  radarFromWorld,
  flyStep,
  climbNeeded,
  followUsesFlight,
  followNeedsMove,
  restoreWalkGravity,
  landWithoutBreakingGravity,
  isWorldBuddyName,
  realPlayerName,
  parkourNeeded,
  parseChatOrder,
  loadLessonsFile,
  saveLesson,
};
