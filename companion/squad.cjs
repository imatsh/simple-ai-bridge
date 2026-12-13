// Simple AI Bridge Optional Companion: In-World AI Squad (True Free Roam, Follow Me, Bodyguard, Auto-Regroup).
// What this file does: logs 1-3 local Mineflayer buddy avatars into your local Minecraft Java server so you can
// watch AIs roam, stumble, learn, guard you, and play mini-games alongside you.
// What it never does: listens on 127.0.0.1 only, rejects browser Origin headers and non-loopback Host headers,
// requires application/json on POSTs, blocks slash (/commands) in /say, sends zero telemetry, makes zero outside network calls.
const http = require('node:http');
const crypto = require('node:crypto');
const mineflayer = require('mineflayer');
const { pathfinder, Movements, goals } = require('mineflayer-pathfinder');

const MC_HOST    = process.env.MC_HOST    || '127.0.0.1';
const MC_PORT    = Number(process.env.MC_PORT    || 25565);
const HTTP_PORT  = Number(process.env.SQUAD_PORT || 3855);
const HOST_NAME  = process.env.HOST_NAME  || 'Player1';
const BOT_NAMES  = (process.env.SQUAD_BOTS || 'Buddy1,Buddy2,Buddy3').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 5);
const BRIDGE_URL = process.env.BRIDGE_URL || 'http://127.0.0.1:3850';
const SQUAD_TOKEN = (process.env.SQUAD_TOKEN || '').trim();

const bots = new Map();
let roamMode = 'free'; // 'free' (untethered wandering) | 'follow' (stick near host) | 'off'
let bodyguardOn = true;

function spawnBot(name, idx) {
  const entry = { name, bot: null, connected: false, taskActive: false, holdUntil: 0, nextRoamAt: Date.now() + 2500 + idx * 1200, home: null };
  bots.set(name, entry);

  const connect = () => {
    const bot = mineflayer.createBot({ host: MC_HOST, port: MC_PORT, username: name, auth: 'offline' });
    entry.bot = bot;
    bot.loadPlugin(pathfinder);

    bot.once('spawn', () => {
      entry.connected = true;
      entry.home = bot.entity.position.clone();
      const mcData = require('minecraft-data')(bot.version);
      const moves = new Movements(bot, mcData);
      moves.canDig = false;
      moves.allow1by1towers = false;
      bot.pathfinder.setMovements(moves);
      console.log(`[squad] ${name} spawned at ${Math.round(entry.home.x)}, ${Math.round(entry.home.y)}, ${Math.round(entry.home.z)}`);
    });

    bot.on('respawn', () => {
      entry.holdUntil = Date.now() + 1500;
      const hostEnt = bot.players[HOST_NAME]?.entity;
      if (hostEnt) bot.pathfinder.setGoal(new goals.GoalNear(hostEnt.position.x, hostEnt.position.y, hostEnt.position.z, 4));
    });

    bot.on('end', () => {
      entry.connected = false;
      setTimeout(connect, 5000);
    });

    bot.on('error', (err) => {
      console.log(`[squad] ${name} error: ${err.message}`);
    });
  };
  setTimeout(connect, idx * 1500);
}

BOT_NAMES.forEach((n, i) => spawnBot(n, i));

// True Free Roam vs Follow Me loop
setInterval(() => {
  if (roamMode === 'off') return;
  const now = Date.now();
  for (const [, e] of bots.entries()) {
    const b = e.bot;
    if (!b || !e.connected || !b.entity || e.taskActive) continue;
    if (now < e.holdUntil || now < e.nextRoamAt) continue;
    e.nextRoamAt = now + 4000 + Math.floor(Math.random() * 4000);
    try {
      const myPos = b.entity.position;
      const hostEnt = b.players[HOST_NAME]?.entity;
      if (roamMode === 'follow' && hostEnt) {
        const dist = myPos.distanceTo(hostEnt.position);
        if (dist > 10) {
          b.pathfinder.setGoal(new goals.GoalNear(hostEnt.position.x, hostEnt.position.y, hostEnt.position.z, 4));
          continue;
        }
        b.lookAt(hostEnt.position.offset(0, 1.5, 0), true).catch(() => {});
        const ang = Math.random() * Math.PI * 2, rad = 3 + Math.random() * 5;
        b.pathfinder.setGoal(new goals.GoalNear(Math.round(hostEnt.position.x + Math.cos(ang) * rad), Math.round(hostEnt.position.y), Math.round(hostEnt.position.z + Math.sin(ang) * rad), 1));
      } else {
        const anchor = e.home || myPos;
        const dx = anchor.x - myPos.x, dz = anchor.z - myPos.z;
        const dist = Math.hypot(dx, dz);
        const ang = dist > 35 ? Math.atan2(dz, dx) + (Math.random() - 0.5) * 0.8 : Math.random() * Math.PI * 2;
        const rad = 6 + Math.random() * 10;
        if (Math.random() < 0.25) b.swingArm('right');
        b.pathfinder.setGoal(new goals.GoalNear(Math.round(myPos.x + Math.cos(ang) * rad), Math.round(myPos.y), Math.round(myPos.z + Math.sin(ang) * rad), 1));
      }
    } catch {}
  }
}, 1000);

// Bodyguard loop: defend nearby players from hostile mobs
setInterval(() => {
  if (!bodyguardOn) return;
  for (const [, e] of bots.entries()) {
    const b = e.bot;
    if (!b || !e.connected || !b.entity || e.taskActive) continue;
    try {
      const mob = b.nearestEntity((ent) => ent.type === 'hostile' && ent.position.distanceTo(b.entity.position) < 9);
      if (mob) {
        b.lookAt(mob.position.offset(0, 1, 0), true).catch(() => {});
        if (mob.position.distanceTo(b.entity.position) < 3.4) b.attack(mob);
        else b.pathfinder.setGoal(new goals.GoalNear(mob.position.x, mob.position.y, mob.position.z, 2));
      }
    } catch {}
  }
}, 700);

// Loopback-only HTTP control API
function readJson(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 65536) req.destroy(); });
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

http.createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  // Security guard: block browser cross-origin calls, DNS rebinding, and non-loopback clients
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
  if (req.method === 'GET' && url.pathname === '/status') {
    const list = [...bots.values()].map((e) => ({
      name: e.name, connected: e.connected,
      mode: e.taskActive ? 'task' : roamMode === 'free' ? 'free_roam' : roamMode === 'follow' ? 'follow' : 'idle',
      pos: e.bot?.entity ? { x: Math.round(e.bot.entity.position.x), y: Math.round(e.bot.entity.position.y), z: Math.round(e.bot.entity.position.z) } : null,
    }));
    return res.end(JSON.stringify({ ok: true, bridgeUrl: BRIDGE_URL, roamMode, bodyguardOn, bots: list }));
  }
  const body = await readJson(req);
  if (req.method === 'POST' && url.pathname === '/roam') {
    roamMode = ['free', 'follow', 'off'].includes(body.mode) ? body.mode : (body.enabled === false ? 'off' : 'free');
    return res.end(JSON.stringify({ ok: true, roamMode }));
  }
  if (req.method === 'POST' && url.pathname === '/goto') {
    const targets = body.bot === 'all' ? [...bots.values()] : [bots.get(body.bot)].filter(Boolean);
    for (const e of targets) {
      if (!e.connected || !e.bot) continue;
      const gx = Number(body.x), gy = Number(body.y), gz = Number(body.z);
      const gr = body.range === undefined ? 1 : Number(body.range);
      const holdMs = Math.min(Math.max(0, Number.isFinite(Number(body.holdMs)) ? Number(body.holdMs) : 0), 300000);
      if (!Number.isFinite(gx) || !Number.isFinite(gy) || !Number.isFinite(gz) || !Number.isFinite(gr)) {
        res.statusCode = 400;
        return res.end(JSON.stringify({ ok: false, error: 'Coordinates must be finite numbers' }));
      }
      e.taskActive = true;
      e.bot.pathfinder.setGoal(new goals.GoalNear(gx, gy, gz, Math.min(Math.max(0, gr), 64)));
      if (holdMs > 0) e.holdUntil = Date.now() + holdMs;
      setTimeout(() => { e.taskActive = false; }, Math.max(1500, holdMs));
    }
    return res.end(JSON.stringify({ ok: true, moved: targets.length }));
  }
  if (req.method === 'POST' && url.pathname === '/say') {
    const msg = String(body.message || '').replace(/\u00a7[0-9a-fk-orx]?/gi, '').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim().slice(0, 180);
    if (!msg) {
      res.statusCode = 400;
      return res.end(JSON.stringify({ ok: false, error: 'Message is required' }));
    }
    if (msg.startsWith('/')) {
      res.statusCode = 400;
      return res.end(JSON.stringify({ ok: false, error: 'Slash commands are blocked on /say' }));
    }
    const e = bots.get(body.bot);
    if (e?.connected && e.bot) e.bot.chat(msg);
    return res.end(JSON.stringify({ ok: true }));
  }
  if (req.method === 'POST' && url.pathname === '/stop') {
    for (const e of bots.values()) if (e.connected && e.bot) { e.bot.pathfinder.setGoal(null); e.taskActive = false; }
    return res.end(JSON.stringify({ ok: true }));
  }
  res.statusCode = 404;
  res.end(JSON.stringify({ ok: false, error: 'Not found' }));
}).listen(HTTP_PORT, '127.0.0.1', () => {
  console.log(`[squad] Optional AI Squad Companion listening on http://127.0.0.1:${HTTP_PORT} (${BOT_NAMES.join(', ')})`);
});
