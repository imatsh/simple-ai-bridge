// Simple AI Bridge in-world buddy companion. Starts with the app. Loopback only.
// Real Mineflayer avatars join the private world. If Mineflayer cannot load, the HTTP API still answers in fallback mode.
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const brain = require('./buddy-brain.cjs');

const MC_HOST = process.env.MC_HOST || '127.0.0.1';
const MC_PORT = Number(process.env.MC_PORT || 25565);
const HTTP_PORT = Number(process.env.SQUAD_PORT || 3855);
const BRIDGE_URL = process.env.BRIDGE_URL || 'http://127.0.0.1:3850';
const SQUAD_TOKEN = (process.env.SQUAD_TOKEN || '').trim();
const LESSONS_FILE = process.env.LESSONS_FILE || path.join(__dirname, '..', 'data', 'lessons.json');
const MOCK = process.env.SAB_COMPANION_MOCK === '1';

let mineflayer = null;
let pathfinderPkg = null;
let goals = null;
let Movements = null;
if (!MOCK) {
  try {
    mineflayer = require('mineflayer');
    pathfinderPkg = require('mineflayer-pathfinder');
    goals = pathfinderPkg.goals;
    Movements = pathfinderPkg.Movements;
  } catch (err) {
    console.log('[squad] Real buddy packages are not ready yet: ' + err.message);
  }
}

const bots = new Map();
let roamMode = 'follow';
let bodyguardOn = false;
let canDig = true;
let pgSafe = true;
let fightUnlocked = false;
const dug = [];
const playersOnline = new Map();

function spawnNear() {
  const first = [...playersOnline.values()][0];
  if (first && first.pos) return first.pos;
  return { x: 0, y: 64, z: 0 };
}

function ownerWanted(playerName) {
  const name = brain.realPlayerName(playerName);
  return !!(name && playersOnline.has(name));
}

function dropAllBuddies() {
  for (const entry of [...bots.values()]) dropBuddy(entry);
}

function ensureBuddy(playerName) {
  const owner = brain.realPlayerName(playerName);
  if (!owner || !playersOnline.has(owner)) return null;
  const name = brain.buddyNameFor(owner);
  if (bots.has(name)) {
    const entry = bots.get(name);
    entry.owner = owner;
    entry.followPlayer = owner;
    entry.mode = 'follow';
    return entry;
  }
  const entry = {
    name,
    owner,
    followPlayer: owner,
    mode: 'follow',
    bot: null,
    connected: MOCK || !mineflayer,
    taskActive: false,
    holdUntil: 0,
    nextRoamAt: Date.now() + 800,
    home: spawnNear(),
    pos: { ...spawnNear(), x: spawnNear().x + 2 },
    flying: false,
    wantFly: false,
    keepAlive: true,
    held: '',
    goto: null,
    inventory: [],
  };
  bots.set(name, entry);
  if (!MOCK && mineflayer) connectBot(entry, bots.size);
  return entry;
}

function buddyForPlayer(playerName) {
  const owner = brain.realPlayerName(playerName);
  if (!owner) return [...bots.values()][0] || null;
  if (!playersOnline.has(owner)) return bots.get(brain.buddyNameFor(owner)) || null;
  return ensureBuddy(owner);
}

function dropBuddy(entry) {
  if (!entry) return;
  entry.keepAlive = false;
  entry.wantFly = false;
  entry.flying = false;
  if (entry.bot) {
    try { entry.bot.pathfinder?.setGoal(null); } catch {}
    try { entry.bot.quit(); } catch {}
  }
  bots.delete(entry.name);
}

function landBuddy(entry) {
  if (!entry) return;
  const stopFlying = !!(entry.wantFly || entry.flying);
  entry.wantFly = false;
  entry.flying = false;
  brain.landWithoutBreakingGravity(entry.bot, { stopFlying });
}

function connectBot(entry, idx) {
  const connect = () => {
    if (!entry.keepAlive || bots.get(entry.name) !== entry) return;
    if (entry.connecting) return;
    if (!playersOnline.has(entry.owner)) {
      dropBuddy(entry);
      return;
    }
    entry.connecting = true;
    const bot = mineflayer.createBot({ host: MC_HOST, port: MC_PORT, username: entry.name, auth: 'offline' });
    entry.bot = bot;
    if (pathfinderPkg) bot.loadPlugin(pathfinderPkg.pathfinder);
    bot.once('spawn', () => {
      entry.connecting = false;
      entry.connected = true;
      if (!playersOnline.has(entry.owner)) {
        dropBuddy(entry);
        return;
      }
      setTimeout(() => {
        if (!entry.keepAlive || bots.get(entry.name) !== entry || !entry.bot) return;
        if (!playersOnline.has(entry.owner)) dropBuddy(entry);
      }, 2500);
      entry.home = bot.entity.position.clone();
      entry.pos = { x: bot.entity.position.x, y: bot.entity.position.y, z: bot.entity.position.z };
      brain.restoreWalkGravity(bot);
      try {
        const mcData = require('minecraft-data')(bot.version);
        const moves = new Movements(bot, mcData);
        moves.canDig = false;
        moves.allow1by1towers = false;
        moves.canOpenDoors = true;
        moves.allowParkour = true;
        moves.allowSprinting = true;
        bot.pathfinder.setMovements(moves);
      } catch {}
      const host = bot.players?.[entry.followPlayer]?.entity;
      if (host && goals) bot.pathfinder.setGoal(new goals.GoalFollow(host, 2), true);
      else if (goals) {
        const guess = playersOnline.get(entry.followPlayer)?.pos;
        if (guess) bot.pathfinder.setGoal(new goals.GoalNear(guess.x, guess.y, guess.z, 2));
      }
      console.log('[squad] ' + entry.name + ' spawned near ' + entry.followPlayer);
    });
    bot.on('chat', (username, message) => {
      if (username === entry.name) return;
      const order = brain.parseChatOrder(message, username);
      if (!order) return;
      if (order.action === 'follow') {
        entry.followPlayer = username;
        entry.owner = username;
        entry.mode = 'follow';
        landBuddy(entry);
        roamMode = 'follow';
      } else if (order.action === 'stay') {
        entry.mode = 'stay';
        landBuddy(entry);
      } else if (order.action === 'radar') {
        const radar = liveRadar(entry);
        try { bot.chat(radar.lines.join(' | ').slice(0, 180)); } catch {}
      } else if (order.action === 'fly') {
        flyBuddy(entry);
      } else if (order.action === 'dig') {
        digAhead(entry);
      }
    });
    bot.on('respawn', () => {
      entry.holdUntil = Date.now() + 800;
      const hostEnt = bot.players?.[entry.followPlayer]?.entity;
      if (hostEnt && goals) bot.pathfinder.setGoal(new goals.GoalNear(hostEnt.position.x, hostEnt.position.y, hostEnt.position.z, 3));
    });
    bot.on('kicked', (reason) => {
      const text = String(reason || '');
      if (/logged in from another location/i.test(text)) entry.holdUntil = Date.now() + 8000;
    });
    bot.on('end', () => {
      entry.connecting = false;
      entry.connected = false;
      if (!entry.keepAlive || bots.get(entry.name) !== entry) return;
      if (!playersOnline.has(entry.owner)) {
        dropBuddy(entry);
        return;
      }
      const wait = Math.max(5000, (entry.holdUntil || 0) - Date.now());
      setTimeout(connect, wait);
    });
    bot.on('error', (err) => console.log('[squad] ' + entry.name + ' error: ' + err.message));
  };
  setTimeout(connect, idx * 800);
}

function liveRadar(entry) {
  const b = entry.bot;
  const pos = b?.entity?.position || entry.pos;
  const players = [];
  const entities = [];
  const blocks = [];
  if (b) {
    for (const [name, p] of Object.entries(b.players || {})) {
      if (p?.entity) players.push({ name, pos: p.entity.position });
    }
    for (const ent of Object.values(b.entities || {})) {
      if (!ent || ent === b.entity) continue;
      if (ent.type === 'player') continue;
      entities.push({ name: ent.name || ent.displayName || ent.type, kind: ent.type, pos: ent.position });
    }
    try {
      const below = b.blockAt(pos.offset(0, -1, 0));
      const ahead = b.blockAt(pos.offset(1, 0, 0));
      if (below) blocks.push({ name: below.name, y: below.position.y });
      if (ahead) blocks.push({ name: ahead.name, y: ahead.position.y });
    } catch {}
  } else {
    for (const [name, p] of playersOnline) players.push({ name, pos: p.pos });
  }
  return brain.radarFromWorld(pos, { players, entities, blocks });
}

function flyBuddy(entry) {
  const targetName = entry.followPlayer || entry.owner;
  const host = entry.bot?.players?.[targetName]?.entity;
  const from = entry.bot?.entity?.position || entry.pos;
  const to = host ? host.position : { x: from.x, y: from.y + 12, z: from.z };
  const step = brain.flyStep(from, to);
  entry.wantFly = true;
  entry.flying = true;
  if (entry.bot && step) {
    try {
      if (entry.bot.creative && typeof entry.bot.creative.flyTo === 'function') {
        Promise.resolve(entry.bot.creative.flyTo(step)).catch(() => {});
      }
    } catch { /* stay in place if flight is refused */ }
  } else if (step) {
    entry.pos = { x: step.x, y: step.y, z: step.z };
  }
  return step;
}

function digAhead(entry) {
  if (!brain.digAllowed({ canDig, familyBuilt: false })) return { ok: false, error: 'Digging is off.' };
  const b = entry.bot;
  if (!b) {
    const pos = entry.pos;
    dug.push({ bot: entry.name, x: Math.floor(pos.x + 1), y: Math.floor(pos.y - 1), z: Math.floor(pos.z), block: 'dirt' });
    return { ok: true, mock: true };
  }
  const target = b.blockAt(b.entity.position.offset(1, -1, 0)) || b.blockAt(b.entity.position.offset(0, -1, 0));
  if (!target || target.name === 'air') return { ok: false, error: 'Nothing to dig.' };
  if (brain.isFamilyBlock(target.name)) return { ok: false, error: 'The buddy leaves kids builds alone.' };
  dug.push({ bot: entry.name, x: target.position.x, y: target.position.y, z: target.position.z, block: target.name });
  b.dig(target).catch(() => {});
  return { ok: true, block: target.name };
}

function undoDig() {
  const last = dug.pop();
  if (!last) return { ok: false, error: 'Nothing dug to undo.' };
  const entry = [...bots.values()].find((e) => e.name === last.bot) || [...bots.values()][0];
  if (entry?.bot) {
    try { entry.bot.chat('/setblock ' + last.x + ' ' + last.y + ' ' + last.z + ' ' + last.block); } catch {}
  }
  return { ok: true, restored: last };
}

function followTick(entry, now) {
  if (entry.mode === 'stay') return;
  if (entry.goto && brain.gotoStillActive(entry.goto, now, entry.bot?.entity?.position || entry.pos)) {
    const g = entry.goto;
    if (entry.bot && goals) entry.bot.pathfinder.setGoal(new goals.GoalNear(g.x, g.y, g.z, g.range || 1));
    else entry.pos = { x: g.x, y: g.y, z: g.z };
    const pos = entry.bot?.entity?.position || entry.pos;
    if (!brain.gotoStillActive(g, now, pos)) entry.goto.arrived = true;
    return;
  }
  if (entry.goto && entry.goto.arrived) entry.goto = null;
  if (entry.mode !== 'follow' && roamMode !== 'follow') return;
  if (!brain.followUsesFlight(entry)) landBuddy(entry);
  const targetName = brain.pickFollowTarget(entry, Object.fromEntries([...playersOnline].map(([n, p]) => [n, p])), entry.followPlayer);
  const hostEnt = entry.bot?.players?.[targetName]?.entity;
  const hostPos = hostEnt ? hostEnt.position : playersOnline.get(targetName)?.pos;
  if (!hostPos) return;
  const myPos = entry.bot?.entity?.position || entry.pos;
  if (brain.followUsesFlight(entry)) flyBuddy(entry);
  if (brain.followNeedsMove(myPos, hostPos)) {
    if (entry.bot && goals && hostEnt) entry.bot.pathfinder.setGoal(new goals.GoalFollow(hostEnt, 2), true);
    else if (entry.bot && goals) entry.bot.pathfinder.setGoal(new goals.GoalNear(hostPos.x, hostPos.y, hostPos.z, 2));
    else entry.pos = { x: hostPos.x + 2, y: hostPos.y, z: hostPos.z };
  }
}

setInterval(() => {
  const now = Date.now();
  for (const entry of bots.values()) {
    if (!entry.connected && !MOCK) continue;
    try { followTick(entry, now); } catch {}
  }
}, 700);

setInterval(() => {
  if (!brain.fightAllowed({ pgSafe, fightUnlocked })) return;
  if (!bodyguardOn) return;
  for (const entry of bots.values()) {
    const b = entry.bot;
    if (!b || !entry.connected || !b.entity) continue;
    try {
      const mob = b.nearestEntity((ent) => ent.type === 'hostile' && ent.position.distanceTo(b.entity.position) < 12);
      if (!mob) continue;
      b.lookAt(mob.position.offset(0, 1, 0), true).catch(() => {});
      if (mob.position.distanceTo(b.entity.position) < 3.4) b.attack(mob);
      else if (goals) b.pathfinder.setGoal(new goals.GoalNear(mob.position.x, mob.position.y, mob.position.z, 2));
    } catch {}
  }
}, 700);

function readJson(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 2_000_000) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(raw || '{}')); } catch { resolve({}); } });
  });
}
function isLoopbackHost(hostHeader) {
  if (!hostHeader || typeof hostHeader !== 'string') return false;
  return /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(hostHeader.trim());
}
function safeEqual(a, b) {
  const ba = Buffer.from(String(a || ''), 'utf8'), bb = Buffer.from(String(b || ''), 'utf8');
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function statusBody() {
  const list = [...bots.values()].map((e) => ({
    name: e.name,
    owner: e.owner,
    followPlayer: e.followPlayer,
    connected: !!e.connected,
    mode: e.goto && !e.goto.arrived ? 'goto' : e.mode,
    flying: !!(e.flying && e.wantFly),
    held: e.held || '',
    pos: e.bot?.entity ? { x: Math.round(e.bot.entity.position.x), y: Math.round(e.bot.entity.position.y), z: Math.round(e.bot.entity.position.z) } : e.pos,
  }));
  return {
    ok: true,
    real: !!(mineflayer && !MOCK),
    fallback: !mineflayer || MOCK,
    bridgeUrl: BRIDGE_URL,
    roamMode,
    bodyguardOn: bodyguardOn && brain.fightAllowed({ pgSafe, fightUnlocked }),
    canDig,
    pgSafe,
    fightUnlocked,
    lessons: brain.loadLessonsFile(fs, LESSONS_FILE),
    bots: list,
  };
}

http.createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  const remote = req.socket?.remoteAddress || '';
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remote)) {
    res.statusCode = 403;
    return res.end(JSON.stringify({ ok: false, error: 'Loopback only' }));
  }
  if (req.headers.origin) {
    res.statusCode = 403;
    return res.end(JSON.stringify({ ok: false, error: 'Browser cross-origin requests are blocked' }));
  }
  if (!isLoopbackHost(req.headers.host)) {
    res.statusCode = 403;
    return res.end(JSON.stringify({ ok: false, error: 'Invalid Host header' }));
  }
  if (SQUAD_TOKEN) {
    const auth = req.headers.authorization || '';
    const hdr = req.headers['x-squad-token'] || '';
    if (!safeEqual(auth, 'Bearer ' + SQUAD_TOKEN) && !safeEqual(hdr, SQUAD_TOKEN)) {
      res.statusCode = 401;
      return res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
    }
  }
  if (req.method === 'POST') {
    const ct = String(req.headers['content-type'] || '').toLowerCase();
    if (!ct.includes('application/json')) {
      res.statusCode = 415;
      return res.end(JSON.stringify({ ok: false, error: 'Content-Type must be application/json' }));
    }
  }
  let url;
  try { url = new URL(req.url, 'http://127.0.0.1'); }
  catch { res.statusCode = 400; return res.end(JSON.stringify({ ok: false, error: 'Malformed URL' })); }

  if (req.method === 'GET' && url.pathname === '/status') return res.end(JSON.stringify(statusBody()));
  if (req.method === 'GET' && url.pathname === '/radar') {
    const first = [...bots.values()][0];
    return res.end(JSON.stringify({ ok: true, radar: first ? liveRadar(first) : brain.radarFromWorld({ x: 0, y: 64, z: 0 }, {}) }));
  }
  if (req.method === 'GET' && url.pathname === '/lessons') {
    return res.end(JSON.stringify({ ok: true, lessons: brain.loadLessonsFile(fs, LESSONS_FILE) }));
  }

  const body = req.method === 'POST' ? await readJson(req) : {};

  if (req.method === 'POST' && url.pathname === '/players') {
    const list = Array.isArray(body.players) ? body.players : [];
    const wanted = new Set();
    playersOnline.clear();
    for (const row of list) {
      const name = brain.realPlayerName(row && row.name ? row.name : row);
      if (!name) continue;
      wanted.add(name);
      playersOnline.set(name, { name, pos: row.pos || spawnNear() });
      ensureBuddy(name);
    }
    for (const entry of [...bots.values()]) {
      if (!wanted.has(entry.owner)) dropBuddy(entry);
    }
    return res.end(JSON.stringify({ ok: true, bots: [...bots.keys()] }));
  }
  if (req.method === 'POST' && url.pathname === '/safety') {
    if (typeof body.pgSafe === 'boolean') pgSafe = body.pgSafe;
    if (typeof body.fightUnlocked === 'boolean') fightUnlocked = body.fightUnlocked;
    if (typeof body.canDig === 'boolean') canDig = body.canDig;
    bodyguardOn = brain.fightAllowed({ pgSafe, fightUnlocked });
    for (const entry of bots.values()) {
      try {
        if (entry.bot?.pathfinder?.movements) entry.bot.pathfinder.movements.canDig = false;
      } catch {}
    }
    return res.end(JSON.stringify({ ok: true, pgSafe, fightUnlocked, bodyguardOn, canDig }));
  }
  if (req.method === 'POST' && url.pathname === '/roam') {
    roamMode = ['free', 'follow', 'off'].includes(body.mode) ? body.mode : (body.enabled === false ? 'off' : 'follow');
    return res.end(JSON.stringify({ ok: true, roamMode }));
  }
  if (req.method === 'POST' && url.pathname === '/follow') {
    const player = String(body.player || '').trim();
    const entry = player ? buddyForPlayer(player) : [...bots.values()][0];
    if (entry) {
      entry.mode = 'follow';
      entry.followPlayer = player || entry.followPlayer;
      landBuddy(entry);
      roamMode = 'follow';
    }
    return res.end(JSON.stringify({ ok: true, followPlayer: entry && entry.followPlayer }));
  }
  if (req.method === 'POST' && url.pathname === '/goto') {
    const player = String(body.player || body.bot || '').trim();
    const entry = player && bots.get(brain.buddyNameFor(player)) || bots.get(body.bot) || (player ? buddyForPlayer(player) : [...bots.values()][0]);
    const targets = body.bot === 'all' ? [...bots.values()] : [entry].filter(Boolean);
    for (const e of targets) {
      const gx = Number(body.x), gy = Number(body.y), gz = Number(body.z);
      const gr = body.range === undefined ? 1 : Number(body.range);
      if (!Number.isFinite(gx) || !Number.isFinite(gy) || !Number.isFinite(gz) || !Number.isFinite(gr)) {
        res.statusCode = 400;
        return res.end(JSON.stringify({ ok: false, error: 'Coordinates must be finite numbers' }));
      }
      e.mode = 'goto';
      e.goto = { x: gx, y: gy, z: gz, range: Math.min(Math.max(0, gr), 64), until: Date.now() + 120000, arrived: false, holdMs: 0 };
      e.taskActive = true;
      if (e.bot && goals) e.bot.pathfinder.setGoal(new goals.GoalNear(gx, gy, gz, e.goto.range));
      else e.pos = { x: gx, y: gy, z: gz };
    }
    return res.end(JSON.stringify({ ok: true, moved: targets.length }));
  }
  if (req.method === 'POST' && url.pathname === '/fly') {
    const player = String(body.player || '').trim();
    const entry = player ? buddyForPlayer(player) : [...bots.values()][0];
    const step = entry ? flyBuddy(entry) : null;
    return res.end(JSON.stringify({ ok: true, fly: step }));
  }
  if (req.method === 'POST' && url.pathname === '/dig') {
    const player = String(body.player || '').trim();
    const entry = player ? buddyForPlayer(player) : [...bots.values()][0];
    return res.end(JSON.stringify(entry ? digAhead(entry) : { ok: false, error: 'No buddy yet.' }));
  }
  if (req.method === 'POST' && url.pathname === '/undo-dig') {
    return res.end(JSON.stringify(undoDig()));
  }
  if (req.method === 'POST' && url.pathname === '/place') {
    const entry = [...bots.values()][0];
    const block = String(body.block || 'oak_planks').replace(/[^a-z0-9_]/g, '');
    if (brain.isFamilyBlock(block) === false && body.nearKidsBuild) {
      return res.end(JSON.stringify({ ok: false, error: 'The buddy leaves kids builds alone.' }));
    }
    if (entry?.bot) {
      try { entry.bot.chat('/setblock ' + Math.floor(body.x || 0) + ' ' + Math.floor(body.y || 64) + ' ' + Math.floor(body.z || 0) + ' ' + block); } catch {}
    }
    return res.end(JSON.stringify({ ok: true, block }));
  }
  if (req.method === 'POST' && url.pathname === '/item') {
    const entry = [...bots.values()][0];
    const item = String(body.item || 'stick').slice(0, 40);
    if (entry) {
      entry.held = item;
      entry.inventory.push(item);
      if (entry.bot) {
        try {
          if (body.action === 'use') entry.bot.activateItem();
          else if (body.action === 'hold') entry.bot.setQuickBarSlot(0);
        } catch {}
      }
    }
    return res.end(JSON.stringify({ ok: true, held: item, action: body.action || 'pickup' }));
  }
  if (req.method === 'POST' && url.pathname === '/say') {
    const msg = String(body.message || '').replace(/\u00a7[0-9a-fk-orx]?/gi, '').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim().slice(0, 180);
    if (!msg) { res.statusCode = 400; return res.end(JSON.stringify({ ok: false, error: 'Message is required' })); }
    if (msg.startsWith('/')) { res.statusCode = 400; return res.end(JSON.stringify({ ok: false, error: 'Slash commands are blocked on /say' })); }
    const e = bots.get(body.bot) || [...bots.values()][0];
    if (e?.bot) e.bot.chat(msg);
    return res.end(JSON.stringify({ ok: true }));
  }
  if (req.method === 'POST' && url.pathname === '/chat') {
    const speaker = String(body.player || '').trim();
    const order = brain.parseChatOrder(body.text, speaker);
    if (order && order.action === 'follow') {
      const entry = buddyForPlayer(speaker);
      entry.mode = 'follow';
      entry.followPlayer = speaker;
      landBuddy(entry);
    }
    return res.end(JSON.stringify({ ok: true, order }));
  }
  if (req.method === 'POST' && url.pathname === '/lesson') {
    return res.end(JSON.stringify(brain.saveLesson(fs, LESSONS_FILE, body)));
  }
  if (req.method === 'POST' && url.pathname === '/stop') {
    for (const e of bots.values()) {
      if (e.bot) { try { e.bot.pathfinder.setGoal(null); } catch {} }
      e.taskActive = false;
      e.goto = null;
    }
    return res.end(JSON.stringify({ ok: true }));
  }
  res.statusCode = 404;
  res.end(JSON.stringify({ ok: false, error: 'Not found' }));
}).listen(HTTP_PORT, '127.0.0.1', () => {
  console.log('[squad] Buddy companion listening on http://127.0.0.1:' + HTTP_PORT);
});

function shutdownBuddies() {
  dropAllBuddies();
}
process.on('exit', shutdownBuddies);
process.on('SIGINT', () => { shutdownBuddies(); process.exit(0); });
process.on('SIGTERM', () => { shutdownBuddies(); process.exit(0); });
