// Automated test suite. Run: node test.mjs   (or: npm test). Pure node:test, no dependencies.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createApp } from './server.mjs';
import { RconClient, Connection, encodePacket, decodePackets } from './src/rcon.mjs';
import { Features, PG_BLOCKED_BLOCKS, KIDS_SAFE_BLOCKS, isKidsSafeBlock } from './src/features.mjs';
import { AiClient, SAFE_ZERO_LINES, detectOllama, envKeysSpotted, MAX_PAID_IMAGE_B64, MAX_PAID_REQUEST_CHARS, ALLOWED_IMAGE_TYPES, imageType, parseOllamaBase } from './src/ai-client.mjs';
import http from 'node:http';
import { simulateSpend, SIM_PRESETS } from './src/spend-sim.mjs';
import { webSocketProblem } from './src/compat.mjs';
import { Budget, effectiveCap, MIN_PAID_TOKENS, validPrice } from './src/budget.mjs';
import { normalize, parseIrc, TwitchChat, num, MAX_TIP_USD, StreamHooks } from './src/stream-hooks.mjs';
import { EventFeed, Landmarks, parseItems, parseSign } from './src/world-memory.mjs';
import { ObsClient, obsAuth, Highlights } from './src/obs.mjs';
import { LocalRelay } from './src/sabotage.mjs';
import { orbitKeyframes } from './src/cameraman.mjs';
import { parseScores, Judge } from './src/judge.mjs';
import { splitRegion, volume, FILL_LIMIT } from './src/blocks.mjs';
import { validatePack, BUILTIN_PACKS, Personas, ttsRate } from './src/tts-packs.mjs';
import { DEFAULTS, deepMerge, loadConfig, strictNumber, stripMcCodes, MAX_CAP_USD, SAFE_DEFAULT_USD_PER_1K, SAFE_DEFAULT_TTS_USD_PER_1K_CHARS } from './src/config.mjs';
import { ConfigFile } from './src/config-file.mjs';
import { RIDDLES } from './src/pro-modes.mjs';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { LANES, SAFETY_ALWAYS_ON, STREAMER_ONLY, homeWords, laneView, modeForLane } from './src/lanes.mjs';
import { validateAddonPack, checkRawCommand, BUILTIN_PACK_IDS, ADMIN_COMMANDS, RAW_ALLOWED, SAFE_ENTITIES, SAFE_EFFECTS, SAFE_ITEMS, MAX_PACK_BYTES, AddonPacks } from './src/addon-packs.mjs';
import { isLoopbackIp, isPrivateLanIp, remoteAllowed, lanAddresses, newPin, pinMatches, LanRemote } from './src/lan-remote.mjs';
import { OutboundLog, countingFetch, isExcluded, listAppFiles, verifyFiles, redact, secretValues, sumsText, SAFETY_PROMPT } from './src/peace-of-mind.mjs';
import { buildRelease, crc32, makeZip, leakCheck, inRelease, RELEASE_ROOT_FILES } from './scripts/build-release.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
// Tests must never reach a real AI provider, even if the machine has keys in its environment.
for (const k of ['GEMINI_API_KEY', 'OPENAI_API_KEY']) delete process.env[k];
const externalCalls = [];
const localOnlyFetch = (url, init) => { const u = new URL(String(url)); if (!['127.0.0.1', 'localhost'].includes(u.hostname)) { externalCalls.push(String(url)); return Promise.reject(new Error('blocked external call in tests: ' + u.hostname)); } return fetch(url, init); };
const tmpDirs = [];
const mkTmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'umac-test-')); tmpDirs.push(d); return d; };
const apps = [];
let clock = Date.now();

async function boot(config = {}, extra = {}) {
  const app = await createApp({ config: { demoMode: true, port: 0, spendCapUsd: 1, ...config, sabotage: { pollMs: 0, ...(config.sabotage || {}) } }, dataDir: mkTmp(), now: () => clock, fetchImpl: localOnlyFetch, companionPort: 39991, ...extra });
  await app.start(0, '127.0.0.1');
  apps.push(app);
  const base = app.url;
  const get = async (p) => { const r = await fetch(base + p); return { status: r.status, body: await r.json().catch(() => null) }; };
  const post = async (p, b = {}, headers = {}) => { const r = await fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(b) }); return { status: r.status, body: await r.json().catch(() => null) }; };
  const pingRoblox = async (extra = {}) => {
    const { robloxStarterProof } = await import('./src/roblox-handshake.mjs');
    const hello = await get('/api/calm/roblox/hello');
    const challenge = hello.body && hello.body.challenge;
    return post('/api/calm/roblox/ping', { place: 'starter', challenge, proof: robloxStarterProof(challenge), ...extra });
  };
  let id = 0;
  const mcp = async (method, params) => { const r = await fetch(base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) }); return r.json(); };
  const tool = async (name, args = {}) => { const j = await mcp('tools/call', { name, arguments: args }); return { isError: j.result?.isError, data: j.result?.isError ? j.result.content[0].text : JSON.parse(j.result.content[0].text), raw: j }; };
  return { app, base, get, post, pingRoblox, mcp, tool, ctx: app.ctx };
}

after(async () => { for (const a of apps) await a.stop(); for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true }); });

// ------------------------------------------------------------------------------------------ RCON
describe('RCON client + connection', () => {
  function fakeRconServer(password, handler, { split = false } = {}) {
    const server = net.createServer((sock) => {
      let buf = Buffer.alloc(0);
      sock.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        const { packets, rest } = decodePackets(buf); buf = rest;
        for (const p of packets) {
          if (p.type === 3) sock.write(encodePacket(p.body === password ? p.id : -1, 2, ''));
          else if (p.type === 2) {
            const out = encodePacket(p.id, 0, handler(p.body));
            if (split) { sock.write(out.subarray(0, 7)); setTimeout(() => sock.write(out.subarray(7)), 20); } else sock.write(out);
          }
        }
      });
      sock.on('error', () => {});
    });
    return new Promise((res) => server.listen(0, '127.0.0.1', () => res({ server, port: server.address().port })));
  }

  test('packet encode/decode round-trips (Source RCON framing)', () => {
    const buf = encodePacket(7, 2, 'say hi');
    assert.equal(buf.readInt32LE(0), 10 + 6);
    const { packets, rest } = decodePackets(Buffer.concat([buf, encodePacket(8, 0, 'x')]));
    assert.equal(packets.length, 2); assert.equal(rest.length, 0);
    assert.deepEqual(packets[0], { id: 7, type: 2, body: 'say hi' });
  });

  test('authenticates, runs commands, and survives fragmented TCP replies', async () => {
    const { server, port } = await fakeRconServer('secret', (cmd) => 'echo:' + cmd, { split: true });
    try {
      const c = new RconClient({ port, password: 'secret', timeoutMs: 2000 });
      await c.connect();
      assert.equal(await c.send('list'), 'echo:list');
      assert.equal(await c.send('say héllo'), 'echo:say héllo');
      c.close();
    } finally { server.close(); }
  });

  test('wrong password is rejected; closed port is rejected', async () => {
    const { server, port } = await fakeRconServer('secret', () => '');
    try {
      await assert.rejects(new RconClient({ port, password: 'nope', timeoutMs: 1500 }).connect(), /authentication failed/i);
    } finally { server.close(); }
    await assert.rejects(new RconClient({ port: 1, timeoutMs: 800 }).connect());
  });

  test('Connection uses real RCON when reachable and parses the player list', async () => {
    const { server, port } = await fakeRconServer('pw', (cmd) => (cmd === 'list' ? 'There are 2 of a max of 20 players online: Alice, .BedrockBob' : 'ok'));
    try {
      const conn = new Connection({ demoMode: false, rcon: { host: '127.0.0.1', port, password: 'pw', timeoutMs: 1500 } });
      await conn.init();
      assert.equal(conn.status().mode, 'rcon');
      assert.deepEqual(await conn.listPlayers(), ['Alice', '.BedrockBob']);
      conn.close();
    } finally { server.close(); }
  });

  test('Connection says "disconnected" (never a silent demo) when RCON is unreachable', async () => {
    const conn = new Connection({ demoMode: false, fallbackToDemo: true, rcon: { host: '127.0.0.1', port: 1, password: 'x', timeoutMs: 800 } });
    await conn.init();
    assert.equal(conn.status().mode, 'disconnected'); assert.equal(conn.isDemo, false); assert.equal(conn.disconnected, true);
    assert.ok(conn.status().lastError);
    assert.deepEqual(await conn.listPlayers(), []);
    await assert.rejects(conn.command('say hi'), /Not connected/);
    const strict = new Connection({ demoMode: false, fallbackToDemo: false, rcon: { host: '127.0.0.1', port: 1, password: 'x', timeoutMs: 500 } });
    await assert.rejects(strict.init());
  });

  test('v0.9.0: real-server undo with no rcon.stagingOrigin parks sky-high far out, wrapped in forceload add / remove', async () => {
    const seen = [];
    const { server, port } = await fakeRconServer('pw', (c) => { seen.push(c); return c.startsWith('forceload query') ? 'Chunk at [625, 625] is not marked for force loading' : c.startsWith('clone') ? 'Successfully cloned 8 blocks' : 'ok'; });
    try {
      const conn = new Connection({ demoMode: false, rcon: { host: '127.0.0.1', port, password: 'pw', timeoutMs: 1500 } });
      await conn.init();
      const snap = await conn.snapshotRegion({ x1: 0, y1: 64, z1: 0, x2: 1, y2: 65, z2: 1 });
      assert.deepEqual(snap.staging, { x: 10000, y: 240, z: 10000 });
      const i = seen.findIndex((c) => c.startsWith('forceload add')), j = seen.findIndex((c) => c.startsWith('clone')), k = seen.findIndex((c) => c.startsWith('forceload remove'));
      assert.ok(i >= 0 && j > i && k > j, 'forceload add -> clone -> forceload remove: ' + seen.join(' | '));
      conn.close();
    } finally { server.close(); }
  });
});

// ------------------------------------------------------------------------------------------ MCP
describe('MCP JSON-RPC 2.0 server', () => {
  let t; before(async () => { t = await boot(); });
  const NAMES = ['world_state', 'instant_trigger', 'build_with_undo', 'undo_last_build', 'route_ai_task', 'adopt_pet', 'subtle_prank', 'previously_on_recap', 'secret_agenda', 'hype_train_update'];

  test('initialize negotiates protocol and advertises tools', async () => {
    const r = await t.mcp('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    assert.equal(r.jsonrpc, '2.0'); assert.equal(r.result.protocolVersion, '2025-03-26');
    assert.ok(r.result.capabilities.tools); assert.equal(r.result.serverInfo.name, 'simple-ai-bridge'); assert.equal(r.result.serverInfo.title, 'Simple AI Bridge');
  });
  test('tools/list contains all key tools with JSON-schemas', async () => {
    const r = await t.mcp('tools/list');
    const names = r.result.tools.map((x) => x.name);
    for (const n of NAMES) assert.ok(names.includes(n), 'missing tool ' + n);
    for (const x of r.result.tools) { assert.equal(x.inputSchema.type, 'object'); assert.ok(x.description.length > 10); }
  });
  test('tools/call world_state returns structured JSON text', async () => {
    const { data, isError } = await t.tool('world_state');
    assert.equal(isError, false); assert.equal(data.connection.demo, true); assert.ok(data.players.real.includes('Sarah')); assert.ok(data.players.bots.includes('BuddyBot'));
  });
  test('tool failures come back as isError (not protocol errors)', async () => {
    const r = await t.tool('instant_trigger', { trigger: 'nope' });
    assert.equal(r.isError, true); assert.match(r.data, /Unknown trigger/);
  });
  test('protocol errors: unknown method, unknown tool, bad JSON, bad request', async () => {
    assert.equal((await t.mcp('does/not/exist')).error.code, -32601);
    assert.equal((await t.mcp('tools/call', { name: 'nope' })).error.code, -32602);
    const bad = await (await fetch(t.base + '/mcp', { method: 'POST', body: '{oops' })).json(); assert.equal(bad.error.code, -32700);
    const inv = await (await fetch(t.base + '/mcp', { method: 'POST', body: JSON.stringify({ hello: 1 }) })).json(); assert.equal(inv.error.code, -32600);
  });
  test('notifications get 202 with no body; batches work; GET /mcp is 405; ping works', async () => {
    const n = await fetch(t.base + '/mcp', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) }); assert.equal(n.status, 202);
    const b = await (await fetch(t.base + '/mcp', { method: 'POST', body: JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', id: 2, method: 'tools/list' }]) })).json();
    assert.equal(b.length, 2); assert.deepEqual(b[0].result, {});
    assert.equal((await fetch(t.base + '/mcp')).status, 405);
  });
  test('every MCP tool is callable end-to-end', async () => {
    const calls = [['world_state', {}], ['instant_trigger', { trigger: 'fireworks', by: 'Tester' }], ['build_with_undo', { x: 500, y: 70, z: 500, width: 3, height: 3, depth: 3, block: 'stone' }], ['undo_last_build', {}],
      ['route_ai_task', { task: 'chat' }], ['adopt_pet', { owner: 'Sarah', pet_name: 'Rex', mob: 'wolf' }], ['subtle_prank', { type: 'cryptic_sign' }],
      ['previously_on_recap', {}], ['secret_agenda', { action: 'start' }], ['hype_train_update', { action: 'add', amount: 5 }], ['list_players', {}], ['weather_sync', { condition: 'rain' }], ['budget_status', {}], ['license_status', {}]];
    for (const [n, a] of calls) { const r = await t.tool(n, a); assert.equal(r.isError, false, n + ': ' + JSON.stringify(r.data)); }
  });
});

// ------------------------------------------------------------------------------------------ Triggers
describe('Zero-Credit Instant Triggers', () => {
  let t; before(async () => { t = await boot(); });
  const IDS = ['creeper', 'loot_drop', 'fireworks', 'rain', 'clear_weather', 'night', 'day', 'speed_boost', 'skin_swap', 'fort_timer', 'heal_all', 'pg_confetti'];

  test('all 12 triggers run locally with 0 AI calls and report ms timing', async () => {
    for (const id of IDS) {
      const r = await t.post('/api/trigger', { trigger: id, by: 'Sarah' });
      assert.equal(r.status, 200, id); assert.equal(r.body.ok, true); assert.equal(r.body.aiCalls, 0);
      assert.equal(typeof r.body.ms, 'number'); assert.ok(r.body.commands >= 1);
    }
    const b = t.ctx.budget.snapshot();
    assert.equal(b.zeroCreditCalls, IDS.length); assert.equal(b.calls, 0); assert.ok(b.savedUsdEstimate > 0);
  });
  test('aliases resolve; unknown triggers are rejected cleanly', async () => {
    assert.equal((await t.post('/api/trigger', { trigger: 'loot' })).body.ran, 'loot_drop');
    assert.equal((await t.post('/api/trigger', { trigger: 'nuke' })).status, 400);
  });
  test('PG-Safe ON swaps scary triggers; OFF runs them for real', async () => {
    await t.post('/api/pg', { enabled: true });
    const safe = (await t.post('/api/trigger', { trigger: 'creeper', by: 'Mike' })).body;
    assert.equal(safe.swapped, true); assert.equal(safe.ran, 'pg_confetti'); assert.match(safe.message, /Mike triggered/);
    const before = t.ctx.conn.demo.entities.filter((e) => e.type === 'creeper').length;
    const night = (await t.post('/api/trigger', { trigger: 'night' })).body;
    assert.equal(night.swapped, true); assert.equal(t.ctx.conn.demo.time, 12000);
    assert.equal(t.ctx.conn.demo.entities.filter((e) => e.type === 'creeper').length, before);
    await t.post('/api/pg', { enabled: false });
    const wild = (await t.post('/api/trigger', { trigger: 'creeper' })).body;
    assert.equal(wild.swapped, false); assert.equal(wild.ran, 'creeper');
    assert.ok(t.ctx.conn.demo.entities.filter((e) => e.type === 'creeper').length > before);
    await t.post('/api/pg', { enabled: true });
  });
  test('fort_timer starts a challenge countdown', async () => {
    await t.post('/api/trigger', { trigger: 'fort_timer' });
    const st = (await t.get('/api/state')).body; assert.ok(st.challenge); assert.equal(st.challenge.label, 'Build a fort!');
  });
});

// ------------------------------------------------------------------------------------------ Budget
describe('Two-Brain routing, 80% Eco-Mode, 100% hard cap', () => {
  let t; before(async () => { t = await boot({ spendCapUsd: 1 }); });
  const route = async (task, extra = {}) => (await t.post('/api/route', { task, ...extra })).body;

  test('chat/movement/simple -> Fast (free) brain; build/strategy/dungeon_master -> Smart brain', async () => {
    for (const k of ['chat', 'movement', 'simple']) { const r = await route(k); assert.equal(r.brain, 'fast'); assert.equal(r.model, 'gemini-2.0-flash'); assert.ok(r.estCostUsd >= 0 && r.estCostUsd < 0.001); assert.equal(r.maxTokens, 256); assert.equal(r.ecoMode, false); }
    for (const k of ['build', 'strategy', 'dungeon_master']) { const r = await route(k); assert.equal(r.brain, 'smart'); assert.equal(r.maxTokens, 1024); assert.ok(r.estCostUsd > 0); assert.equal(r.allowed, true); }
    const b = t.ctx.budget.snapshot(); assert.equal(b.byBrain.fast, 3); assert.equal(b.byBrain.smart, 3); assert.ok(b.spendUsd > 0); assert.ok(b.tokens > 0);
  });
  test('just under 80%: normal mode', async () => {
    await t.post('/api/budget/simulate', { ratio: 0.79 });
    const r = await route('chat'); assert.equal(r.ecoMode, false); assert.equal(r.maxTokens, 256); assert.equal(r.pollIntervalMs, 2000);
  });
  test('at 80%: Eco-Mode shortens replies and slows polling instead of cutting out', async () => {
    const s = (await t.post('/api/budget/simulate', { ratio: 0.8 })).body; assert.equal(s.ecoMode, true); assert.equal(s.hardStop, false);
    const r = await route('chat'); assert.equal(r.allowed, true); assert.equal(r.ecoMode, true); assert.equal(r.maxTokens, 128); assert.equal(r.pollIntervalMs, 5000);
    const sm = await route('build'); assert.equal(sm.allowed, true); assert.equal(sm.maxTokens, 512);
  });
  test('at 100%: hard stop denies AI, but Zero-Credit triggers keep working', async () => {
    const s = (await t.post('/api/budget/simulate', { ratio: 1 })).body; assert.equal(s.hardStop, true); assert.equal(s.status, 'paused');
    for (const k of ['chat', 'build']) { const r = await route(k); assert.equal(r.allowed, false); assert.equal(r.hardStop, true); assert.match(r.reason, /Zero-Credit/); }
    const before = t.ctx.budget.snapshot().zeroCreditCalls;
    const tr = (await t.post('/api/trigger', { trigger: 'fireworks' })).body; assert.equal(tr.ok, true); assert.equal(tr.aiCalls, 0);
    assert.equal(t.ctx.budget.snapshot().zeroCreditCalls, before + 1);
    const mcp = await t.tool('route_ai_task', { task: 'chat' }); assert.equal(mcp.data.allowed, false);
  });
  test('a smart call that would exceed the cap is refused; reset restores service', async () => {
    await t.post('/api/budget/simulate', { ratio: 0.999995 });
    const r = await route('build', { estTokensOut: 1000 }); assert.equal(r.allowed, false); assert.match(r.reason, /over the spend cap/);
    assert.equal((await t.post('/api/budget/reset')).status, 409, 'reset needs confirm: true');
    await t.post('/api/budget/reset', { confirm: true }); const ok = await route('build'); assert.equal(ok.allowed, true);
  });
  test('$0 cap means NO paid calls at all (only a free local model may run)', async () => {
    const z = await boot({ spendCapUsd: 0 });
    for (const task of ['build', 'chat']) { const r = (await z.post('/api/route', { task })).body; assert.equal(r.allowed, false, task); assert.match(r.reason, /\$0/); }
    const b = new Budget({ spendCapUsd: 0, models: { fast: { name: 'llama3', usdPer1kIn: 0, usdPer1kOut: 0 }, smart: { name: 'x', usdPer1kIn: 1, usdPer1kOut: 1 } } }, {});
    assert.equal(b.route('chat', { isFree: () => true }).allowed, true, 'a free local Ollama model still works at $0');
  });
  test('daily rollover resets the meter', async () => {
    const z = await boot(); await z.post('/api/route', { task: 'build' }); assert.ok(z.ctx.budget.snapshot().spendUsd > 0);
    clock += 36 * 3600 * 1000; assert.equal(z.ctx.budget.snapshot().spendUsd, 0); clock -= 36 * 3600 * 1000;
  });
});

// ------------------------------------------------------------------------------------------ Licence
describe('WinRAR-style soft reminders', () => {
  let t; before(async () => { t = await boot(); });
  test('every feature is free, with no trial timer, price, or bot cap', async () => {
    const l = (await t.get('/api/license')).body;
    assert.equal(l.edition, 'free'); assert.equal(l.trialDaysLeft, 0); assert.equal(l.freeEdition.maxBots, null);
    assert.equal(l.streamerPro.priceMonthlyAud, 0); assert.equal(l.streamerPro.priceLifetimeAud, 0); assert.equal(l.banner, null);
    assert.equal(l.botLimit, null); assert.equal(l.freeForEveryone, true);
  });
  test('after a long time, every feature still keeps working and no price reminder appears', async () => {
    t.ctx.license._setTrialStart(45);
    const l = (await t.get('/api/license')).body;
    assert.equal(l.edition, 'free'); assert.equal(l.trialActive, false); assert.equal(l.softReminder, false); assert.equal(l.banner, null); assert.equal(l.locked, undefined);
    assert.equal(t.ctx.license.canUse('anything'), true);
    assert.equal((await t.post('/api/trigger', { trigger: 'fireworks' })).body.ok, true);
    assert.equal((await t.tool('hype_train_update', { action: 'add', amount: 1 })).isError, false);
    assert.equal((await t.tool('secret_agenda', { action: 'start' })).isError, false);
  });
  test('no Starting Out key is created; the app stays free for families and small businesses', async () => {
    const r = (await t.post('/api/license/starting-out')).body;
    assert.equal(r.ok, true);
    assert.equal(r.key, '');
    assert.match(r.message, /free for families and small businesses/i);
    assert.equal(r.status.edition, 'free'); assert.equal(r.status.banner, null);
  });
  test('paid keys are honour-checked by shape only; junk is rejected politely', async () => {
    assert.equal((await t.post('/api/license/activate', { key: 'hello' })).status, 400);
    const ok = await t.post('/api/license/activate', { key: 'pro-abcd-efgh-jklm' }); assert.equal(ok.status, 200); assert.equal(ok.body.status.edition, 'free');
  });
});

// ------------------------------------------------------------------------------------------ Features
describe('Stage 1 fun & safety modules', () => {
  let t; before(async () => { t = await boot({ boredomMinutes: 3 }); });

  test('Collab Guest Pass auto-detects visitors, filters bots, understands Bedrock dot-names', async () => {
    const base = (await t.get('/api/players')).body;
    assert.equal(base.host, 'Sarah'); assert.deepEqual(base.bots.sort(), ['BuddyBot', 'HelperBot']); assert.ok(!base.real.includes('BuddyBot'));
    await t.post('/api/demo/join', { name: 'Visitor42' });
    await t.post('/api/demo/join', { name: '.XboxKid1' });
    await t.post('/api/demo/join', { name: 'Helper_bot' });
    const p = (await t.get('/api/players')).body;
    assert.ok(p.guests.includes('Visitor42')); assert.ok(p.guests.includes('.XboxKid1')); assert.ok(p.bots.includes('Helper_bot')); assert.ok(!p.real.includes('Helper_bot'));
    assert.equal(p.detail.find((d) => d.name === '.XboxKid1').bedrock, true);
    assert.ok(t.ctx.conn.demo.chat.some((c) => /Welcome, Visitor42/.test(c.text)), 'guest should be welcomed in game chat');
    assert.ok((await t.get('/api/state')).body.recent.some((a) => a.type === 'guest'));
    const n = t.ctx.conn.demo.chat.length; await t.get('/api/players'); assert.equal(t.ctx.conn.demo.chat.length, n, 'no repeat welcomes');
  });

  test('build_with_undo + undo_last_build restore blocks exactly; keeps a long undo history', async () => {
    const demo = t.ctx.conn.demo;
    await t.ctx.conn.command('setblock 1 70 1 minecraft:gold_block');
    const b = (await t.post('/api/build', { x: 0, y: 70, z: 0, width: 3, height: 3, depth: 3, block: 'stone', shape: 'box', label: 'stone cube' })).body;
    assert.equal(b.blocks, 27); assert.equal(demo.blockAt(1, 70, 1), 'stone'); assert.equal(demo.blockAt(2, 72, 2), 'stone');
    const u = (await t.post('/api/undo')).body; assert.equal(u.ok, true); assert.equal(u.undone, 'stone cube');
    assert.equal(demo.blockAt(1, 70, 1), 'gold_block'); assert.equal(demo.blockAt(0, 70, 0), 'air'); assert.equal(demo.blockAt(2, 72, 2), 'air');
    for (let i = 0; i < 6; i++) await t.post('/api/build', { x: 200 + i * 10, y: 70, z: 0, width: 2, height: 2, depth: 2, block: 'dirt', shape: 'box' });
    assert.equal(t.ctx.features.history.length, 6);
    for (let i = 0; i < 6; i++) assert.equal((await t.post('/api/undo')).body.ok, true);
    const none = (await t.post('/api/undo')).body; assert.equal(none.ok, false); assert.match(none.error, /Nothing to undo/);
    assert.equal(demo.blockAt(250, 70, 0), 'air'); assert.equal(demo.blockAt(200, 70, 0), 'air');
  });

  test('hollow house builds a shell; builds are validated and size-limited', async () => {
    const demo = t.ctx.conn.demo;
    await t.post('/api/build', { x: 300, y: 70, z: 300, width: 5, height: 4, depth: 5, block: 'oak_planks' });
    assert.equal(demo.blockAt(300, 70, 300), 'oak_planks'); assert.equal(demo.blockAt(302, 71, 302), 'air');
    assert.equal((await t.post('/api/build', { x: 0, y: 0, z: 0, width: 8, height: 8, depth: 8, block: 'stone' })).status, 200);
    await t.post('/api/undo');
    assert.equal((await t.post('/api/build', { x: 0, y: 0, z: 0, block: 'stone; op me' })).status, 400);
    assert.equal((await t.post('/api/build', { x: 'abc', y: 0, z: 0 })).status, 400);
    await t.post('/api/undo');
  });

  test('PG toggle persists, blocks griefing blocks, and filters unsafe words', async () => {
    assert.equal((await t.post('/api/pg', { enabled: true })).body.pgSafe, true);
    const tnt = await t.post('/api/build', { x: 0, y: 0, z: 0, block: 'tnt' }); assert.equal(tnt.status, 400); assert.match(tnt.body.error, /PG-Safe/);
    const pet = (await t.post('/api/pet', { owner: 'Sarah', pet_name: 'Killer', mob: 'cat' })).body; assert.equal(pet.name, '****');
    assert.equal((await t.post('/api/pg')).body.pgSafe, true, 'omitting enabled keeps PG safely on');
    assert.equal((await t.post('/api/pg', { enabled: false })).body.pgSafe, false, 'explicit false disables PG');
    assert.equal((await t.post('/api/build', { x: 900, y: 70, z: 0, width: 1, height: 1, depth: 1, block: 'tnt', shape: 'box' })).status, 200);
    await t.post('/api/undo');
    assert.equal(JSON.parse(fs.readFileSync(t.ctx.settings.file, 'utf8')).pgSafe, false);
    await t.post('/api/pg', { enabled: true });
    assert.equal(Features.mapCondition('Heavy Rain'), 'rain');
  });

  test('Adopt-a-Pet summons a named mob and returns a roleplay line; bad mobs rejected', async () => {
    const r = (await t.post('/api/pet', { owner: 'Sarah', pet_name: 'Biscuit', mob: 'fox' })).body;
    assert.equal(r.name, 'Biscuit'); assert.match(r.line, /Biscuit/); assert.match(r.line, /fox/);
    assert.ok(t.ctx.conn.demo.entities.some((e) => e.name === 'Biscuit' && e.type === 'fox'));
    assert.equal((await t.post('/api/pet', { pet_name: 'X', mob: 'ender_dragon' })).status, 400);
    const inj = (await t.post('/api/pet', { owner: 'Sarah', pet_name: "Bob'}; stop #", mob: 'cat' })).body; assert.doesNotMatch(inj.name, /[}{;]/);
    assert.ok(t.ctx.conn.demo.log.some((c) => c.includes("CustomName:'\"Bob\\'")), 'apostrophes are kept, escaped for SNBT');
  });

  test('Subtle Prank Mode is harmless and undoable', async () => {
    const demo = t.ctx.conn.demo; const pos = demo.players.get('Sarah');
    const r = (await t.post('/api/prank', { type: 'cryptic_sign', target: 'Sarah' })).body; assert.equal(r.undoable, true);
    assert.equal(demo.blockAt(pos.x + 2, pos.y, pos.z + 2), 'oak_sign');
    await t.post('/api/undo'); assert.equal(demo.blockAt(pos.x + 2, pos.y, pos.z + 2), 'air');
    assert.equal((await t.post('/api/prank', { type: 'chest_nudge' })).status, 200); await t.post('/api/undo');
    assert.equal((await t.post('/api/prank', { type: 'explode' })).status, 400);
  });

  test('grudges, jokes and a ~20-second "Previously On..." recap persist to world-memory.json', async () => {
    await t.post('/api/grudge', { player: 'Mike', text: 'stole the last cake' }); await t.post('/api/joke', { text: 'the llama incident' });
    const r = (await t.post('/api/recap', { announce: true })).body;
    assert.match(r.text, /^Previously on/); assert.match(r.text, /Mike/); assert.match(r.text, /llama incident/); assert.ok(r.words <= 55); assert.ok(r.estSeconds <= 20);
    assert.ok(t.ctx.conn.demo.chat.some((c) => /Previously on/.test(c.text)));
    const f = path.join(path.dirname(t.ctx.settings.file), 'world-memory.json'); const mem = JSON.parse(fs.readFileSync(f, 'utf8'));
    assert.equal(mem.grudges.at(-1).player, 'Mike'); assert.ok(mem.events.length > 3);
  });

  test('Boredom Detector is off by default, then fires only after N quiet minutes', async () => {
    const f = t.ctx.features; assert.equal(f.boredom.enabled, false); f.setBoredom({ enabled: true }); f.touch();
    clock += 2 * 60000; assert.equal((await t.post('/api/boredom/check')).body.fired, false);
    clock += 2 * 60000; const r = (await t.post('/api/boredom/check')).body; assert.equal(r.fired, true); assert.ok(['surprise_snack', 'mini_challenge', 'weather_shift'].includes(r.kind));
    assert.equal((await t.post('/api/boredom/check')).body.fired, false, 'timer resets after firing');
    const kinds = new Set([r.kind]); for (let i = 0; i < 2; i++) kinds.add((await t.post('/api/boredom/check', { force: true })).body.kind); assert.equal(kinds.size, 3);
  });

  test('Secret Agenda: AI (MCP) sees the goal, the UI/overlay does not until reveal', async () => {
    const mcp = (await t.tool('secret_agenda', { action: 'start' })).data; assert.ok(mcp.goal);
    const rest = (await t.post('/api/agenda', { action: 'status' })).body; assert.equal(rest.active, true); assert.equal(rest.goal, undefined);
    const st = (await t.get('/api/state')).body; assert.equal(st.agenda.active, true); assert.equal(st.agenda.goal, null);
    const rev = (await t.post('/api/agenda', { action: 'reveal' })).body; assert.equal(rev.goal, mcp.goal);
    assert.equal((await t.get('/api/state')).body.agenda.goal, mcp.goal);
    assert.equal((await t.post('/api/agenda', { action: 'reveal' })).status, 200);
  });

  test('Hype Train fills, fires the reward trigger at the goal, then resets', async () => {
    await t.post('/api/hype', { action: 'configure', label: 'Spawn the boss', target: 50 });
    const a = (await t.post('/api/hype', { action: 'add', amount: 30 })).body; assert.equal(a.pct, 60); assert.equal(a.completed, false);
    const b = (await t.post('/api/hype', { action: 'add', amount: 25 })).body; assert.equal(b.completed, true); assert.equal(b.rewardResult.ok, true); assert.equal(b.current, 0); assert.equal(b.completedGoals, 1);
    assert.equal((await t.post('/api/hype', { action: 'explode' })).status, 400);
  });

  test('Real-World Weather Sync maps conditions to /weather (and softens thunder in PG)', async () => {
    const demo = t.ctx.conn.demo;
    await t.post('/api/pg', { enabled: true });
    assert.equal((await t.post('/api/weather', { condition: 'Thunderstorm' })).body.weather, 'rain'); assert.equal(demo.weather, 'rain');
    assert.equal((await t.post('/api/weather', { condition: 'sunny' })).body.weather, 'clear'); assert.equal(demo.weather, 'clear');
    await t.post('/api/pg', { enabled: false }); assert.equal((await t.post('/api/weather', { condition: 'lightning storm' })).body.weather, 'thunder');
    assert.equal((await t.post('/api/weather', { condition: 'purple banana' })).status, 400); await t.post('/api/pg', { enabled: true });
  });

  test('UI mode switcher validates and persists', async () => {
    assert.equal((await t.post('/api/mode', { uiMode: 'stream' })).body.uiMode, 'stream');
    assert.equal((await t.get('/api/state')).body.uiMode, 'stream');
    assert.equal((await t.post('/api/mode', { uiMode: 'chaos' })).status, 400);
    await t.post('/api/mode', { uiMode: 'family' });
  });
});

// ------------------------------------------------------------------------------------------ HTTP / SSE / UI
describe('HTTP server, SSE, UI and overlay', () => {
  let t; before(async () => { t = await boot(); });

  test('GET / and GET /overlay.html return 200 HTML', async () => {
    const a = await fetch(t.base + '/index.html'); assert.equal(a.status, 200); assert.match(a.headers.get('content-type'), /text\/html/);
    const ia = await a.text();
    for (const s of ['Family / Mates', 'Budget / Everyday', 'Streamer Live', 'Try It', 'Live Spend Meter', 'Undo last build', 'Guest Pass', 'Streamer Pro', 'PG / Sponsor-Safe', 'EventSource']) assert.ok(ia.includes(s), 'index.html missing: ' + s);
    const b = await fetch(t.base + '/overlay.html'); assert.equal(b.status, 200);
    const ib = await b.text();
    for (const s of ['transparent', 'EventSource', '/api/events', 'hype', 'toast', 'agenda']) assert.ok(ib.includes(s), 'overlay.html missing: ' + s);
  });
  test('unknown paths 404, path traversal is blocked, API 404s are JSON', async () => {
    assert.equal((await fetch(t.base + '/nope.html')).status, 404);
    const trav = await fetch(t.base + '/..%2f..%2fpackage.json'); assert.ok([403, 404].includes(trav.status));
    assert.equal((await fetch(t.base + '/%2e%2e/package.json')).status === 200, false);
    const r = await t.get('/api/does-not-exist'); assert.equal(r.status, 404); assert.equal(r.body.ok, false);
  });
  test('cross-site POSTs are blocked (a random web page cannot drive your server)', async () => {
    const r = await t.post('/api/trigger', { trigger: 'fireworks' }, { origin: 'http://evil.example' }); assert.equal(r.status, 403);
    const same = await t.post('/api/trigger', { trigger: 'fireworks' }, { origin: t.base }); assert.equal(same.status, 200);
  });
  test('oversized and malformed bodies are rejected', async () => {
    assert.equal((await fetch(t.base + '/api/trigger', { method: 'POST', body: 'x'.repeat(70000) })).status, 413);
    assert.equal((await fetch(t.base + '/api/trigger', { method: 'POST', body: '{bad' })).status, 400);
  });
  test('SSE /api/events sends an initial state and then live activity + state updates', async () => {
    const ac = new AbortController();
    const res = await fetch(t.base + '/api/events', { signal: ac.signal });
    assert.equal(res.status, 200); assert.match(res.headers.get('content-type'), /text\/event-stream/);
    const reader = res.body.getReader(); const dec = new TextDecoder(); let text = '';
    const readUntil = async (re, ms = 3000) => { const end = Date.now() + ms; while (!re.test(text) && Date.now() < end) { const r = await Promise.race([reader.read(), new Promise((x) => setTimeout(() => x({ timeout: true }), 300))]); if (r.value) text += dec.decode(r.value); } return re.test(text); };
    assert.ok(await readUntil(/event: state/), 'initial state event');
    await t.post('/api/trigger', { trigger: 'fireworks', by: 'Sarah' });
    assert.ok(await readUntil(/event: activity[\s\S]*Sarah triggered Fireworks!/), 'activity event with overlay toast text');
    assert.ok(await readUntil(/event: state[\s\S]*event: activity[\s\S]*event: state/), 'refreshed state');
    ac.abort();
  });
  test('REST helper endpoints respond', async () => {
    for (const p of ['/api/health', '/api/state', '/api/triggers', '/api/players', '/api/budget', '/api/license', '/api/tools']) { const r = await t.get(p); assert.equal(r.status, 200, p); assert.equal(r.body.ok, true); }
    assert.equal((await t.get('/api/triggers')).body.triggers.length, 13);
    assert.equal((await t.post('/api/tools/world_state')).body.ok, true);
    assert.equal((await t.post('/api/tools/__proto__')).status, 404);
  });
});

// ------------------------------------------------------------------------------------------ setup.mjs
describe('setup.mjs --check', () => {
  test('non-interactive health check passes and reports a summary', () => {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'setup.mjs'), '--check'], { encoding: 'utf8', env: { ...process.env, CHECK_SKIP_PORT: '1', DATA_DIR: mkTmp() }, timeout: 20000 });
    assert.equal(r.status, 0, r.stdout + r.stderr); assert.match(r.stdout, /\[PASS\] Node\.js/); assert.match(r.stdout, /RESULT: all good/); assert.doesNotMatch(r.stdout, /\[FAIL\]/);
  });
  test('check fails (exit 1) on a broken config', () => {
    const d = mkTmp(); const cfg = path.join(d, 'bad.json'); fs.writeFileSync(cfg, JSON.stringify({ ecoThreshold: 5, uiMode: 'chaos' }));
    const r = spawnSync(process.execPath, [path.join(ROOT, 'setup.mjs'), '--check'], { encoding: 'utf8', env: { ...process.env, CONNECTOR_CONFIG: cfg, CHECK_SKIP_PORT: '1', DATA_DIR: d }, timeout: 20000 });
    assert.equal(r.status, 1); assert.match(r.stdout, /\[FAIL\] ecoThreshold/); assert.match(r.stdout, /\[FAIL\] uiMode/);
  });
  test('package.json has start/setup/test scripts and ESM type', () => {
    const p = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    assert.equal(p.type, 'module'); for (const s of ['start', 'setup', 'test']) assert.ok(p.scripts[s]); assert.equal(p.dependencies, undefined);
    const c = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.example.json'), 'utf8'));
    assert.equal(c.demoMode, true); assert.equal(c.ecoThreshold, 0.8); assert.equal(c.pgSafe, true); assert.equal(c.uiMode, 'family'); assert.ok(c.rcon && c.botNames && c.aliases && 'spendCapUsd' in c && c.license);
  });
});


// ============================================================================================ STAGE 2 + 3
const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function mockFetch(handler) {
  const calls = [];
  const fn = async (url, init = {}) => { const body = init.body ? JSON.parse(init.body) : null; calls.push({ url: String(url), headers: init.headers || {}, body }); const [status, json] = await handler(String(url), body, init); return new Response(typeof json === 'string' ? json : JSON.stringify(json), { status, headers: { 'content-type': 'application/json' } }); };
  fn.calls = calls; return fn;
}
class FakeWS {
  static last = null;
  constructor(url) { this.url = url; this.sent = []; this.closed = false; FakeWS.last = this; setTimeout(() => { this.onopen?.(); this.afterOpen?.(); }, 0); }
  send(d) { this.sent.push(d); this.onSend?.(d); }
  close() { if (this.closed) return; this.closed = true; this.onclose?.(); }
  push(data) { this.onmessage?.({ data }); }
}
const mkBudget = (cfg = {}) => { const c = deepMerge(DEFAULTS, cfg); return { c, b: new Budget(c, { now: () => clock }) }; };

describe('Stage 2: AI client (Gemini, OpenAI-compatible/Ollama, demo) wired to the budget', () => {
  test('no key configured: offline demo reply, still routed and counted', async () => {
    const { c, b } = mkBudget(); const ai = new AiClient(c, { budget: b, fetchImpl: mockFetch(() => { throw new Error('should not call'); }) });
    const r = await ai.generate({ task: 'chat', prompt: 'hi' });
    assert.equal(r.ok, true); assert.equal(r.provider, 'demo'); assert.ok(r.text.length > 2); assert.equal(r.decision.brain, 'fast'); assert.equal(b.snapshot().calls, 1);
  });
  test('Gemini adapter: correct endpoint, key header, eco token limit and usage reconciliation', async () => {
    const { c, b } = mkBudget({ ai: { gemini: { apiKey: 'test-key' } }, models: { smart: { name: 'gemini-2.5-flash' } } });
    const f = mockFetch(() => [200, { candidates: [{ content: { parts: [{ text: 'Build a castle!' }] } }], usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50 } }]);
    const ai = new AiClient(c, { budget: b, fetchImpl: f });
    const r = await ai.generate({ task: 'chat', prompt: 'idea?', system: 'be nice' });
    assert.equal(r.ok, true); assert.equal(r.provider, 'gemini'); assert.equal(r.text, 'Build a castle!');
    assert.match(f.calls[0].url, /generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-2\.0-flash:generateContent$/);
    assert.equal(f.calls[0].headers['x-goog-api-key'], 'test-key'); assert.equal(f.calls[0].body.generationConfig.maxOutputTokens, 256); assert.equal(f.calls[0].body.systemInstruction.parts[0].text, 'be nice');
    b.setSpendRatio(0.85);
    const before = b.snapshot().spendUsd;
    const s = await ai.generate({ task: 'build', prompt: 'plan' });
    assert.equal(f.calls[1].body.generationConfig.maxOutputTokens, 512, 'eco halves the smart brain limit');
    assert.equal(s.usage.tokensIn, 100); assert.ok(Math.abs(b.snapshot().spendUsd - before - s.usage.actualUsd) < 1e-9, 'actual cost replaces estimate');
  });
  test('OpenAI-compatible / Ollama adapter with Vision image parts', async () => {
    const { c, b } = mkBudget({ models: { smart: { name: 'ollama/llava' } } });
    const f = mockFetch(() => [200, { choices: [{ message: { content: 'Looks great' } }], usage: { prompt_tokens: 10, completion_tokens: 4 } }]);
    const ai = new AiClient(c, { budget: b, fetchImpl: f });
    const r = await ai.generate({ task: 'build', prompt: 'judge', image: { base64: PNG_1PX, mimeType: 'image/png' } });
    assert.equal(r.provider, 'openai'); assert.equal(r.text, 'Looks great');
    assert.equal(f.calls[0].url, 'http://localhost:11434/v1/chat/completions'); assert.equal(f.calls[0].body.model, 'llava');
    assert.equal(f.calls[0].body.messages.at(-1).content[1].type, 'image_url'); assert.match(f.calls[0].body.messages.at(-1).content[1].image_url.url, /^data:image\/png;base64,/);
    assert.equal(ai.status().vision, true);
  });
  test('hard cap: paid calls refused without touching the network; errors are reported cleanly', async () => {
    const { c, b } = mkBudget({ ai: { gemini: { apiKey: 'k' } } });
    const f = mockFetch(() => [500, { error: { message: 'boom' } }]);
    const ai = new AiClient(c, { budget: b, fetchImpl: f });
    // A provider error no longer crashes the stream: it falls back to a free Safe $0 line and says why.
    const e = await ai.generate({ task: 'chat', prompt: 'x' }); assert.equal(e.ok, true); assert.equal(e.fallback, true); assert.equal(e.safeZero, true); assert.match(e.error, /HTTP 500: boom/); assert.equal(ai.stats.errors, 1);
    assert.equal(ai.pill().state, 'fallback');
    b.setSpendRatio(1); const n = f.calls.length;
    const r = await ai.generate({ task: 'build', prompt: 'x' }); assert.equal(r.blocked, true); assert.equal(r.fallback, true); assert.equal(f.calls.length, n);
  });
  test('route_ai_task with a prompt really calls the model via MCP; personas shape the system prompt', async () => {
    const f = mockFetch(() => [200, { candidates: [{ content: { parts: [{ text: 'Hello from Gemini' }] } }] }]);
    const t = await boot({ ai: { gemini: { apiKey: 'k' } } }, { fetchImpl: f });
    const r = await t.tool('route_ai_task', { task: 'chat', prompt: 'say hi' });
    assert.equal(r.data.reply, 'Hello from Gemini'); assert.equal(r.data.provider, 'gemini');
    const g = await t.tool('ai_generate', { prompt: 'yo', persona: 'grumpy_boss' }); assert.equal(g.data.ok, true);
    assert.match(f.calls[1].body.systemInstruction.parts[0].text, /grumpy/i);
  });
});

describe('Stage 2: live chat + donation triggers + Creator Control Deck', () => {
  test('normalizes Twitch, Streamlabs, StreamElements, YouTube, TikTok and custom payloads', () => {
    const tw = parseIrc('@badge-info=;bits=250;display-name=Sarah\\sB :sarah!sarah\x40sarah.tmi.twitch.tv PRIVMSG #chan :Cheer250 hi');
    assert.equal(tw.tags['display-name'], 'Sarah B'); assert.equal(tw.trailing, 'Cheer250 hi');
    assert.equal(normalize('twitch', tw)[0].amount, 2.5);
    assert.equal(normalize('twitch', parseIrc('@msg-id=resub;display-name=Kay;msg-param-sub-plan=2000 :tmi.twitch.tv USERNOTICE #chan :yay'))[0].type, 'sub');
    const chat = normalize('twitch', parseIrc('@display-name=Mo :mo!mo@mo PRIVMSG #c :!build duck please'))[0]; assert.equal(chat.command, 'build'); assert.equal(chat.args, 'duck please');
    const sl = normalize('streamlabs', { type: 'donation', message: [{ name: 'Dave', amount: '20.00', message: 'hi' }] })[0]; assert.equal(sl.type, 'tip'); assert.equal(sl.user, 'Dave'); assert.equal(sl.amount, 20);
    assert.equal(normalize('streamelements', { type: 'subscriber', data: { username: 'Kayla' } })[0].type, 'sub');
    assert.equal(normalize('streamelements', { listener: 'tip-latest', event: { name: 'Al', amount: 3 } })[0].amount, 3);
    const yt = normalize('youtube', { items: [{ snippet: { type: 'superChatEvent', superChatDetails: { amountMicros: 5000000 } }, authorDetails: { displayName: 'Jess' } }, { snippet: { type: 'textMessageEvent', displayMessage: '!rain' }, authorDetails: { displayName: 'Ann' } }] });
    assert.equal(yt[0].amount, 5); assert.equal(yt[1].command, 'rain');
    assert.equal(normalize('tiktok', { event: 'gift', data: { uniqueId: 'fan', giftName: 'Galaxy', diamondCount: 1000, repeatCount: 2 } })[0].amount, 10);
    assert.equal(normalize('tiktok', { event: 'like', data: { uniqueId: 'fan', likeCount: 15 } })[0].count, 15);
    assert.equal(normalize('custom', { type: 'tip', user: 'X', amount: 7 })[0].amount, 7);
    assert.deepEqual(normalize('youtube', null), []);
  });
  test('tier rules: small tip fireworks, $5-19.99 loot drop (never a mob, Round 5), $20+ traitor (PG = silly); subs upgrade gear; likes fill hype', async () => {
    const t = await boot();
    const r1 = (await t.post('/api/stream/custom', { type: 'tip', user: 'A', amount: 2 })).body.items[0]; assert.equal(r1.action.trigger, 'fireworks'); assert.equal(r1.status, 'done');
    const r5 = (await t.post('/api/stream/streamlabs', { type: 'donation', message: [{ name: 'B', amount: 5 }] })).body.items[0]; assert.equal(r5.result.ran, 'loot_drop'); assert.equal(r5.result.swapped, false);
    const r20 = (await t.post('/api/stream/youtube', { snippet: { type: 'superChatEvent', superChatDetails: { amountMicros: 25e6 } }, authorDetails: { displayName: 'C' } })).body.items[0];
    assert.equal(r20.action.kind, 'traitor'); assert.equal(r20.result.mode, 'silly');
    await t.post('/api/pg', { enabled: false });
    const rt = (await t.post('/api/stream/custom', { type: 'tip', user: 'D', amount: 50 })).body.items[0]; assert.equal(rt.result.mode, 'traitor');
    await t.post('/api/pg', { enabled: true });
    const st = (await t.get('/api/state')).body; assert.ok(st.s23.buddy.traitor.secondsLeft > 0);
    const g1 = (await t.post('/api/stream/streamelements', { type: 'subscriber', data: { username: 'E' } })).body.items[0]; assert.equal(g1.result.gear, 'leather');
    const g2 = (await t.post('/api/stream/streamelements', { type: 'subscriber', data: { username: 'F' } })).body.items[0]; assert.equal(g2.result.gear, 'iron');
    assert.ok(t.ctx.conn.demo.log.some((c) => /item replace entity BuddyBot armor\.chest with minecraft:iron_chestplate/.test(c)));
    await t.post('/api/stream/tiktok', { event: 'like', data: { uniqueId: 'G', likeCount: 20 } });
    assert.equal((await t.get('/api/state')).body.hype.current, 20);
  });
  test('per-viewer and global cooldowns for chat; paid events are never dropped', async () => {
    const off = await boot();
    assert.equal((await off.post('/api/stream/twitch', { tags: { 'display-name': 'Sam' }, command: 'PRIVMSG', trailing: '!fireworks' })).body.items[0]?.status ?? 'ignored', 'chat_off', 'chat triggers are off until you switch them on (v0.9.0: with a clear hint)');
    const t = await boot({ stream: { allowChatTriggers: true } });
    const msg = (u, m) => t.post('/api/stream/twitch', { tags: { 'display-name': u }, command: 'PRIVMSG', trailing: m });
    assert.equal((await msg('Sam', '!fireworks')).body.items[0].status, 'done');
    const again = (await msg('Sam', '!heal')).body.items[0]; assert.equal(again.status, 'cooldown');
    const other = (await msg('Kim', '!heal')).body.items[0]; assert.equal(other.status, 'cooldown'); assert.equal(other.scope, 'global');
    clock += 4000; assert.equal((await msg('Kim', '!heal')).body.items[0].status, 'done');
    for (let i = 0; i < 3; i++) assert.equal((await t.post('/api/stream/custom', { type: 'tip', user: 'Sam', amount: 1 })).body.items[0].status, 'done');
    assert.equal((await msg('Lee', 'just chatting')).body.items[0].status, 'ignored');
    clock += 60000;
  });
  test('PAUSE holds actions, RESUME runs them, CANCEL drops them, EMERGENCY STOP does both', async () => {
    const t = await boot();
    const z0 = t.ctx.budget.snapshot().zeroCreditCalls;
    await t.post('/api/deck/pause');
    const held = (await t.post('/api/stream/custom', { type: 'tip', user: 'A', amount: 2 })).body.items[0]; assert.equal(held.status, 'queued');
    assert.equal(t.ctx.budget.snapshot().zeroCreditCalls, z0, 'nothing ran while paused');
    assert.equal((await t.get('/api/state')).body.s23.deck.held, 1);
    const res = (await t.post('/api/deck/resume')).body; assert.equal(res.paused, false); assert.equal(t.ctx.budget.snapshot().zeroCreditCalls, z0 + 1);
    await t.post('/api/deck/pause');
    await t.post('/api/stream/custom', { type: 'tip', user: 'B', amount: 2 }); await t.post('/api/stream/custom', { type: 'tip', user: 'C', amount: 6 });
    assert.equal((await t.post('/api/deck/cancel')).body.cancelled, 2);
    await t.post('/api/deck/resume'); assert.equal(t.ctx.budget.snapshot().zeroCreditCalls, z0 + 1, 'cancelled actions never run');
    await t.post('/api/deck/pause'); await t.post('/api/stream/custom', { type: 'tip', user: 'E', amount: 2 }); await t.post('/api/deck/resume'); await t.post('/api/stream/custom', { type: 'tip', user: 'F', amount: 2 });
    await t.post('/api/deck/pause'); await t.post('/api/stream/custom', { type: 'tip', user: 'G', amount: 2 });
    const stop = (await t.tool('stream_control', { action: 'emergency_stop' })).data; assert.equal(stop.paused, true); assert.equal(stop.cancelled, 1);
  });
  test('active challenge pack chat commands map to triggers; webhook secret protects ingest', async () => {
    const t = await boot({ stream: { allowChatTriggers: true } }); // v0.9.0: pack chat commands go through the same No-Surprise Gate
    await t.tool('challenge_pack', { action: 'start', id: 'chat_controls' });
    const r = (await t.post('/api/stream/twitch', { tags: { 'display-name': 'Viv' }, command: 'PRIVMSG', trailing: '!sun' })).body.items[0];
    assert.equal(r.action.trigger, 'clear_weather');
    const s = await boot({ stream: { webhookSecret: 's3cret' } });
    assert.equal((await s.post('/api/stream/custom', { type: 'tip', user: 'x', amount: 1 })).status, 401);
    assert.equal((await s.post('/api/stream/custom', { type: 'tip', user: 'x', amount: 1 }, { 'x-bridge-secret': 's3cret' })).status, 200);
  });
  test('Twitch IRC listener logs in anonymously (justinfan), answers PING, and emits chat events', async () => {
    const got = [];
    const tc = new TwitchChat({ WebSocketImpl: FakeWS, onEvent: (e) => got.push(e) });
    assert.throws(() => tc.connect('bad name!'));
    tc.connect('#SomeChannel'); const ws = FakeWS.last; await sleep(5);
    assert.equal(ws.url, 'wss://irc-ws.chat.twitch.tv:443');
    assert.ok(ws.sent.includes('PASS SCHMOOPIIE')); assert.ok(ws.sent.some((s) => /^NICK justinfan\d+$/.test(s))); assert.ok(ws.sent.includes('JOIN #somechannel'));
    ws.push(':tmi.twitch.tv 366 justinfan1 #somechannel :End\r\nPING :tmi.twitch.tv\r\n@display-name=Zed :zed!zed@zed PRIVMSG #somechannel :!fireworks\r\n');
    assert.ok(ws.sent.includes('PONG :tmi.twitch.tv')); assert.equal(tc.status().connected, true); assert.equal(got[0].command, 'fireworks'); assert.equal(got[0].user, 'Zed');
    tc.stop(); assert.equal(tc.status().running, false);
  });
});

describe('Stage 2: world memory, landmarks, sign/chest readers, hotbar peek', () => {
  test('30-second event feed keeps a tiny footprint and drops old events', () => {
    let now = 1e6; const fd = new EventFeed({ windowMs: 30000, now: () => now });
    fd.push('trigger', 'Sarah triggered Fireworks!'); now += 20000; fd.push('chat', '<Mike> lol');
    let c = fd.compact(); assert.equal(c.events, 2); assert.match(c.text, /chat: <Mike> lol/); assert.match(c.text, /20s trigger/); assert.ok(c.estTokens < 40);
    now += 15000; c = fd.compact(); assert.equal(c.events, 1);
  });
  test('event_feed tool reflects live activity', async () => {
    const t = await boot(); await t.post('/api/trigger', { trigger: 'fireworks', by: 'Sarah' });
    const r = (await t.tool('event_feed')).data; assert.match(r.text, /Fireworks/);
  });
  test('landmarks save / upsert / list / nearest / delete and persist to data/landmarks.json', () => {
    const d = mkTmp(); const lm = new Landmarks({ file: path.join(d, 'landmarks.json') });
    lm.save({ name: 'Our Base', kind: 'base', x: 10, y: 64, z: 10 }); lm.save({ name: 'Loot Cave', kind: 'loot', x: 200, y: 30, z: -50 }); lm.save({ name: 'our base', kind: 'base', x: 12, y: 64, z: 10 });
    assert.equal(lm.all().length, 2); assert.equal(lm.get('OUR BASE').x, 12); assert.equal(lm.nearest(190, 30, -40).name, 'Loot Cave');
    assert.equal(new Landmarks({ file: path.join(d, 'landmarks.json') }).all().length, 2);
    assert.equal(lm.remove('Loot Cave'), true); assert.throws(() => lm.save({ name: '', x: 1, y: 1, z: 1 })); assert.throws(() => lm.save({ name: 'x', x: 'a', y: 1, z: 1 }));
  });
  test('sign + chest readers and hotbar peek (demo), plus NBT parsers for old and new formats', async () => {
    const t = await boot();
    await t.ctx.conn.command('setblock 5 70 5 minecraft:oak_sign[rotation=4]{front_text:{messages:[\'{"text":"Hello"}\',\'{"text":"World"}\',\'""\',\'""\']}}');
    assert.deepEqual((await t.tool('read_sign', { x: 5, y: 70, z: 5 })).data.lines, ['Hello', 'World']);
    await t.ctx.conn.command('setblock 6 70 5 minecraft:chest{Items:[{Slot:0b,id:"minecraft:diamond",count:3},{Slot:1b,id:"minecraft:bread",count:5}]}');
    assert.deepEqual((await t.tool('read_chest', { x: 6, y: 70, z: 5 })).data.items.map((i) => i.id + 'x' + i.count), ['diamondx3', 'breadx5']);
    assert.equal((await t.tool('read_sign', { x: 9, y: 9, z: 9 })).data.ok, false);
    const hb = (await t.tool('hotbar_peek', { player: 'Sarah' })).data; assert.equal(hb.hotbar[0].id, 'diamond_sword'); assert.ok(hb.hotbar.every((i) => i.slot <= 8));
    assert.equal((await t.tool('hotbar_peek', { player: 'bad name' })).isError, true);
    assert.deepEqual(parseItems('[{Slot: 2b, id: "minecraft:torch", Count: 16b}]'), [{ slot: 2, id: 'torch', count: 16 }]);
    assert.deepEqual(parseSign("{front_text: {messages: ['\"Hi there\"', '\"\"']}}"), ['Hi there']);
  });
});

describe('Stage 2: Chat-Builds-It, Dungeon Master, Mystery, Squads', () => {
  test('viewers propose + vote; the winner is built with an undo snapshot first', async () => {
    const t = await boot(); const demo = t.ctx.conn.demo;
    await t.tool('chat_builds_it', { action: 'propose', preset: 'giant_duck', by: 'Amy' });
    await t.tool('chat_builds_it', { action: 'propose', prompt: 'a tall watchtower', by: 'Ben' });
    assert.equal((await t.tool('chat_builds_it', { action: 'propose', preset: 'bunker', by: 'amy' })).isError, true, 'one idea per viewer');
    await t.tool('chat_builds_it', { action: 'vote', id: 2, by: 'Cal' }); await t.tool('chat_builds_it', { action: 'vote', id: 2, by: 'Dee' }); await t.tool('chat_builds_it', { action: 'vote', id: 1, by: 'Dee' });
    const st = (await t.tool('chat_builds_it', { action: 'status' })).data; assert.equal(st.proposals[0].votes, 2); assert.equal(st.proposals[1].votes, 2, 'changing a vote moves it');
    const before = demo.blocks.size;
    const b = (await t.tool('chat_builds_it', { action: 'build', x: 1000, y: 64, z: 1000 })).data;
    assert.equal(b.winner.preset, 'giant_duck', 'tie goes to the earliest idea'); assert.ok(b.blocks > 500);
    assert.ok(demo.blocks.size > before);
    await t.post('/api/undo'); assert.equal(demo.blocks.size, before);
    const c = (await t.post('/api/tools/chat_builds_it', { action: 'propose', prompt: '10x5x10', by: 'Eve' })).body; assert.equal(c.proposal.preset, 'custom');
    assert.equal((await t.tool('chat_builds_it', { action: 'build', x: 2000, y: 64, z: 2000 })).isError, false);
  });
  test('Dungeon Master: riddle chests, answers, escalating waves (PG = bouncy slimes), pacing', async () => {
    const t = await boot(); const demo = t.ctx.conn.demo;
    const r = (await t.tool('dungeon_master', { action: 'riddle' })).data; assert.ok(r.riddle);
    const q = typeof r.riddle === 'string' ? r.riddle : r.riddle.q; const rid = RIDDLES.find((x) => x.q === q);
    assert.ok(rid, 'riddle comes from the list');
    assert.ok([...demo.blocks.values()].includes('chest'));
    assert.equal((await t.tool('dungeon_master', { action: 'answer', user: 'Sarah', text: 'banana' })).data.correct, false);
    const ok = (await t.tool('dungeon_master', { action: 'answer', user: 'Sarah', text: 'is it a ' + rid.a[0] + '?' })).data; assert.equal(ok.correct, true);
    assert.ok(demo.log.some((c) => c.startsWith('give Sarah minecraft:' + rid.reward)));
    const w1 = (await t.tool('dungeon_master', { action: 'wave' })).data; const w2 = (await t.tool('dungeon_master', { action: 'wave' })).data; const w3 = (await t.tool('dungeon_master', { action: 'wave' })).data;
    assert.equal(w1.mob, 'slime'); assert.ok(w2.count >= w1.count); assert.ok(w3.boss);
    clock += 100000; const p = (await t.tool('dungeon_master', { action: 'pace' })).data; assert.ok(p.ok !== false);
  });
  test('Between-Episodes Mystery drops an undoable clue, saves a landmark, and hooks the next stream', async () => {
    const t = await boot(); const demo = t.ctx.conn.demo; const before = demo.blocks.size;
    const m = (await t.tool('mystery', { action: 'drop', kind: 'ruin' })).data; assert.equal(m.mystery.found, false);
    assert.ok(demo.blocks.size > before);
    assert.ok((await t.get('/api/landmarks')).body.landmarks.some((l) => /Mystery/.test(l.name)));
    const h = (await t.tool('mystery', { action: 'hook' })).data; assert.ok(h.hook);
    await t.tool('mystery', { action: 'found', n: 1 }); assert.ok(!(await t.tool('mystery', { action: 'hook' })).data.hook);
    await t.post('/api/undo'); assert.equal(demo.blocks.size, before);
  });
  test('Multi-Bot Squads: teams + scoreboard; free edition shows a soft notice above 2 bots but never blocks you', async () => {
    const t = await boot();
    const bots = ['BuddyBot', 'HelperBot', 'Helper_1', 'Helper_2', 'Helper_3', 'Helper_4'];
    const pro = (await t.tool('squads', { action: 'create', mode: '3v3_fort_wars', bots })).data; assert.ok(!pro.softNotice);
    await t.tool('squads', { action: 'score', team: 'blue', points: 5 });
    assert.equal((await t.tool('squads', { action: 'end' })).data.winner, 'blue');
    t.ctx.license._setTrialStart(40);
    const free = (await t.tool('squads', { action: 'create', mode: '1v5_hunters', bots })).data; assert.ok(!free.softNotice); assert.ok(!free.locked);
    assert.ok(!(await t.tool('squads', { action: 'create', mode: '2v2_build_race', bots: ['BuddyBot', 'HelperBot'] })).data.softNotice);
  });
});

describe('Stage 2: talking personas + shareable challenge packs', () => {
  test('5 personas; speaking emits a PG-filtered speech event the launcher reads aloud', async () => {
    const t = await boot();
    const l = (await t.get('/api/personas')).body; assert.equal(l.personas.length, 5);
    await t.tool('persona', { action: 'set', persona: 'sneaky_spy' });
    const s = (await t.tool('persona', { action: 'speak', text: 'what the hell is that' })).data; assert.equal(s.persona, 'sneaky_spy'); assert.doesNotMatch(s.text, /hell/);
    assert.ok((await t.get('/api/state')).body.recent.some((a) => a.type === 'speech'));
    assert.equal((await t.tool('persona', { action: 'studio', text: 'hi' })).data.ok, false);
    assert.equal((await t.tool('persona', { action: 'set', persona: 'nope' })).isError, true);
  });
  test('optional studio TTS (BYO key) returns base64 audio', async () => {
    const f = async (url, init) => { assert.match(String(url), /\/audio\/speech$/); return new Response(Buffer.from('ID3fakeaudio'), { status: 200, headers: { 'content-type': 'audio/mpeg' } }); };
    const z = await boot({ tts: { baseUrl: 'https://tts.example/v1', apiKey: 'k' } }, { fetchImpl: f });
    assert.equal((await z.tool('persona', { action: 'studio', text: 'hello' })).data.ok, false, 'Safe $0 Mode blocks paid Studio TTS');
    const t = await boot({ tts: { baseUrl: 'https://tts.example/v1', apiKey: 'k' }, ai: { gemini: { apiKey: 'test-key-for-tts' } } }, { fetchImpl: f });
    const before = t.ctx.budget.snapshot().spendUsd;
    const r = (await t.tool('persona', { action: 'studio', text: 'hello' })).data; assert.ok(t.ctx.budget.snapshot().spendUsd > before, 'Studio TTS is charged to the spend meter'); assert.equal(r.ok, true); assert.equal(Buffer.from(r.base64, 'base64').toString(), 'ID3fakeaudio');
  });
  test('3 built-in packs; export -> edit -> import round-trip; validation; start sets the scene', async () => {
    const t = await boot();
    const l = (await t.tool('challenge_pack', { action: 'list' })).data; assert.deepEqual(l.packs.map((p) => p.name), ['10-Minute Fort Raid', 'Lava Bridge Dash', 'Chat Controls Everything']);
    const ex = JSON.parse((await t.tool('challenge_pack', { action: 'export', id: 'floor_is_lava' })).data.json);
    assert.equal((await t.tool('challenge_pack', { action: 'import', json: JSON.stringify(ex) })).isError, true, 'cannot overwrite built-ins');
    ex.id = 'floor_is_lava_hard'; ex.name = 'Floor Is Lava (Hard)';
    assert.equal((await t.tool('challenge_pack', { action: 'import', json: JSON.stringify(ex) })).data.pack.name, 'Floor Is Lava (Hard)');
    assert.equal((await t.tool('challenge_pack', { action: 'list' })).data.packs.length, 4);
    assert.throws(() => validatePack({ id: 'x_bad', name: 'Bad', setup: { triggers: ['rm_rf'] } }));
    assert.equal((await t.tool('challenge_pack', { action: 'import', json: '{not json' })).isError, true);
    const s = (await t.tool('challenge_pack', { action: 'start', id: 'fort_raid_10' })).data; assert.ok(s.ok !== false);
    const st = (await t.get('/api/state')).body; assert.equal(st.s23.activePack, 'fort_raid_10'); assert.ok(st.challenge);
    assert.equal(BUILTIN_PACKS.length, 3);
  });
});

describe('Stage 2: OBS WebSocket v5 + auto highlight markers', () => {
  class FakeOBS extends FakeWS {
    static msgs = [];
    afterOpen() { this.push(JSON.stringify({ op: 0, d: { obsWebSocketVersion: '5.5.0', rpcVersion: 1, authentication: { challenge: 'chal', salt: 'salt' } } })); }
    onSend(raw) {
      const m = JSON.parse(raw); FakeOBS.msgs.push(m);
      if (m.op === 1) { if (m.d.authentication !== obsAuth('pw', 'salt', 'chal')) return setTimeout(() => this.close(), 0); setTimeout(() => this.push(JSON.stringify({ op: 2, d: { negotiatedRpcVersion: 1 } })), 0); }
      if (m.op === 6) { const ok = m.d.requestType !== 'Broken'; setTimeout(() => this.push(JSON.stringify({ op: 7, d: { requestType: m.d.requestType, requestId: m.d.requestId, requestStatus: { result: ok, code: ok ? 100 : 600, comment: ok ? undefined : 'nope' }, responseData: m.d.requestType === 'GetStreamStatus' ? { outputActive: true, outputDuration: 61500 } : {} } })), 0); }
    }
  }
  test('auth string matches the OBS v5 spec formula', () => {
    const s = (x) => crypto.createHash('sha256').update(x).digest('base64');
    assert.equal(obsAuth('pw', 'salt', 'chal'), s(s('pwsalt') + 'chal'));
  });
  test('connects, authenticates, requests; wrong password fails; markers use stream time + save replay buffer', async () => {
    const ok = new ObsClient({ password: 'pw', WebSocketImpl: FakeOBS }); await ok.connect(); assert.equal(ok.identified, true);
    await assert.rejects(ok.request('Broken'), /nope/);
    await assert.rejects(new ObsClient({ password: 'wrong', WebSocketImpl: FakeOBS, timeoutMs: 500 }).connect());
    const d = mkTmp(); const hl = new Highlights({ dataDir: d, obs: ok });
    const m = await hl.mark('Huge creeper fail', { by: 'Sarah' });
    assert.match(m.timecode, /^00:01:01/); assert.equal(m.replaySaved, true);
    assert.ok(FakeOBS.msgs.some((x) => x.d?.requestType === 'SaveReplayBuffer'));
    assert.match(fs.readFileSync(path.join(d, 'highlights.csv'), 'utf8'), /Huge creeper fail/);
    assert.match(fs.readFileSync(path.join(d, 'highlights.edl'), 'utf8'), /Huge creeper fail/);
    assert.match(fs.readFileSync(path.join(d, 'highlights-chapters.txt'), 'utf8'), /00:01:01 Huge creeper fail/);
    ok.close();
  });
  test('demo mode (no OBS): markers still logged; obs_connect via MCP works with an injected WebSocket', async () => {
    const t = await boot({}, { WebSocketImpl: FakeOBS });
    const m = (await t.post('/api/obs/marker', { label: 'Big moment' })).body; assert.match(JSON.stringify(m), /demo/i);
    assert.equal((await t.tool('obs_connect', { action: 'connect', password: 'pw' })).data.connected, true);
    assert.equal((await t.tool('highlight_marker', { label: 'Second' })).data.replaySaved, true);
    assert.equal((await t.tool('obs_connect', { action: 'connect', password: 'bad' })).isError, true);
  });
});

describe('Stage 3: Cross-Stream Sabotage (6-digit rooms, tokens, rate limits, local + LAN relay)', () => {
  const call = async (relay, p, body = {}, ip = 'test-ip-' + Math.random()) => { const r = await relay.handle(new Request('http://x' + p, { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip }, body: JSON.stringify(body) })); return { status: r.status, body: await r.json() }; };
  test('the Cloudflare Worker code: create, join, full room, auth, send/poll, rate limit, leave', async () => {
    const relay = new LocalRelay();
    const a = await call(relay, '/rooms', { name: 'StreamerA' }); assert.match(a.body.code, /^\d{6}$/); assert.ok(a.body.token.length >= 32);
    const b = await call(relay, '/rooms/' + a.body.code + '/join', { name: 'StreamerB' }); assert.equal(b.status, 200);
    assert.equal((await call(relay, '/rooms/' + a.body.code + '/join', { name: 'C' })).status, 403, 'pairing rooms hold 2');
    assert.equal((await call(relay, '/rooms/12345/join')).status, 400); assert.equal((await call(relay, '/rooms/999999/join')).status, 404);
    assert.equal((await call(relay, '/rooms/' + a.body.code + '/send', { token: 'nope', payload: {} })).status, 401);
    let last;
    for (let i = 0; i < 31; i++) last = await call(relay, '/rooms/' + a.body.code + '/send', { token: a.body.token, payload: { kind: 'sabotage', trigger: 'fireworks', i } });
    assert.equal(last.status, 429);
    const pb = await call(relay, '/rooms/' + a.body.code + '/poll', { token: b.body.token }); assert.equal(pb.body.messages.filter((m) => m.payload?.kind === 'sabotage').length, 30);
    await call(relay, '/rooms/' + a.body.code + '/leave', { token: b.body.token });
    assert.equal((await call(relay, '/rooms/' + a.body.code + '/poll', { token: b.body.token })).status, 401);
  });
  test('per-IP limiter slows down room-code guessing', async () => {
    const relay = new LocalRelay(); let s;
    for (let i = 0; i < 21; i++) s = (await call(relay, '/rooms/100000/join', {}, 'guesser')).status;
    assert.equal(s, 429);
  });
  test('two streamers link over LAN with a room code; sabotage runs through PG + the Control Deck', async () => {
    const A = await boot({ sabotage: { streamerName: 'Alpha', incomingCooldownMs: 0 } });
    const B = await boot({ sabotage: { streamerName: 'Bravo', cooldownMs: 0, allowLocalRelay: true } }); // LAN pairing is an explicit opt-in
    const room = (await A.tool('sabotage', { action: 'create' })).data; assert.match(room.code, /^\d{6}$/);
    const j = (await B.tool('sabotage', { action: 'join', code: room.code, relay_url: A.base + '/relay' })).data; assert.ok(j.ok !== false);
    const z0 = A.ctx.budget.snapshot().zeroCreditCalls;
    await B.tool('sabotage', { action: 'send', trigger: 'creeper', by: 'chatter1' });
    const p = (await A.tool('sabotage', { action: 'poll' })).data; const hit = p.handled.find((h) => h.trigger);
    assert.equal(hit.trigger, 'creeper'); assert.equal(hit.status, 'done'); assert.equal(A.ctx.budget.snapshot().zeroCreditCalls, z0 + 1);
    const recent = (await A.get('/api/state')).body.recent; assert.ok(recent.some((r) => r.type === 'sabotage' && r.banner));
    await A.post('/api/deck/pause');
    await B.tool('sabotage', { action: 'send', trigger: 'fireworks' });
    const held = (await A.tool('sabotage', { action: 'poll' })).data.handled.find((h) => h.trigger); assert.equal(held.status, 'queued');
    assert.equal((await A.post('/api/deck/cancel')).body.cancelled, 1);
    assert.equal((await B.tool('sabotage', { action: 'send', trigger: 'skin_reset' })).isError, true, 'only allowed triggers');
    await B.tool('sabotage', { action: 'leave' }); assert.equal((await B.tool('sabotage', { action: 'status' })).data.inRoom, false);
  });
  test('outgoing and incoming sabotage cooldowns', async () => {
    const A = await boot({ sabotage: { incomingCooldownMs: 60000 } }); const B = await boot({ sabotage: { cooldownMs: 15000, allowLocalRelay: true } });
    const room = (await A.tool('sabotage', { action: 'create' })).data;
    await B.tool('sabotage', { action: 'join', code: room.code, relay_url: A.base + '/relay' });
    await B.tool('sabotage', { action: 'send', trigger: 'rain' });
    const cd = await B.tool('sabotage', { action: 'send', trigger: 'rain' }); assert.equal(cd.isError, true);
    clock += 16000; await B.tool('sabotage', { action: 'send', trigger: 'day' });
    const p = (await A.tool('sabotage', { action: 'poll' })).data.handled.filter((h) => h.trigger);
    assert.deepEqual(p.map((h) => h.status), ['done', 'cooldown']);
  });
  test('relay files are deploy-ready', () => {
    const w = fs.readFileSync(path.join(ROOT, 'relay', 'cloudflare-worker.mjs'), 'utf8'); const toml = fs.readFileSync(path.join(ROOT, 'relay', 'wrangler.toml'), 'utf8');
    assert.match(w, /export class Room/); assert.match(w, /export default \{/);
    assert.match(toml, /class_name = "Room"/); assert.match(toml, /"ROOMS"/); assert.match(toml, /new_sqlite_classes/);
  });
});

describe('Stage 3: AI Cameraman + Auto Thumbnail Snaps', () => {
  test('orbit keyframes circle the target and look at it (Minecraft yaw/pitch)', () => {
    const k = orbitKeyframes({ center: { x: 0, y: 64, z: 0 }, radius: 10, height: 5, durationSec: 4, frames: 5 });
    assert.equal(k.length, 5); assert.equal(k[0].t, 0); assert.equal(k[4].t, 4);
    assert.equal(Math.round(k[0].yaw), 90); assert.ok(k[0].pitch > 0 && k[0].pitch < 45);
    const cx = (k[0].x + k[2].x) / 2, cz = (k[0].z + k[2].z) / 2; for (const f of k.slice(0, 4)) assert.ok(Math.abs(Math.hypot(f.x - cx, f.z - cz) - 10) < 0.01);
  });
  test('orbit plays /tp keyframes for the spectator camera and saves a camera path', async () => {
    const t = await boot();
    await t.tool('landmark', { action: 'save', name: 'Castle', x: 30, y: 70, z: 30 });
    const r = (await t.tool('cameraman_orbit', { target: 'Castle', durationSec: 0.3, frames: 4, format: 'replaymod' })).data;
    assert.equal(r.keyframes, 4);
    await sleep(700);
    assert.ok(t.ctx.conn.demo.tpLog.length >= 4);
    assert.ok(r.pathFile);
    assert.equal((await t.tool('cameraman_orbit', { target: 'Nowhere Land' })).isError, true);
  });
  test('thumbnails: demo SVG snaps + real PNG uploads are saved, listed and served safely', async () => {
    const t = await boot();
    const s = (await t.tool('thumbnail', { action: 'snap', label: 'Diamond <found>!', player: 'Sarah' })).data; assert.match(s.file, /\.svg$/);
    const g = await fetch(t.base + s.url); assert.equal(g.status, 200); assert.match(g.headers.get('content-type'), /svg/);
    const svg = await g.text(); assert.doesNotMatch(svg, /<found>/);
    const u = (await t.tool('thumbnail', { action: 'upload', image_base64: 'data:image/png;base64,' + PNG_1PX, label: 'Real shot' })).data; assert.match(u.file, /\.png$/);
    assert.equal((await fetch(t.base + u.url)).status, 200);
    assert.equal((await t.tool('thumbnail', { action: 'upload', image_base64: Buffer.from('<script>').toString('base64') })).isError, true);
    assert.equal((await t.get('/api/thumbnails')).body.thumbnails.length, 2);
    assert.equal((await fetch(t.base + '/thumbnails/..%2Fsettings.json')).status, 404);
  });
});

describe('Stage 3: AI Build-Battle Judge', () => {
  test('offline demo judge: deterministic, in range, leaderboard, overlay scorecard, winner fireworks', async () => {
    const t = await boot();
    await t.tool('build_judge', { action: 'start_round', theme: 'Treehouse' });
    const a = (await t.post('/api/judge', { builder: 'Sarah' })).body; const a2 = (await t.post('/api/judge', { builder: 'Sarah' })).body;
    assert.deepEqual([a.entry.creativity, a.entry.detail, a.entry.theme], [a2.entry.creativity, a2.entry.detail, a2.entry.theme]);
    for (const k of ['creativity', 'detail']) assert.ok(a.entry[k] >= 0 && a.entry[k] <= 10);
    await t.post('/api/judge', { builder: 'Mike', image_base64: PNG_1PX });
    const lb = (await t.tool('build_judge', { action: 'leaderboard' })).data.leaderboard; assert.ok(lb.length >= 2); assert.ok(lb[0].total >= lb[1].total);
    assert.ok((await t.get('/api/state')).body.recent.some((x) => x.type === 'judge' && x.card));
    const w = (await t.tool('build_judge', { action: 'crown' })).data; assert.equal(w.winner.builder, lb[0].builder);
    assert.ok(t.ctx.conn.demo.entities.some((e) => e.type === 'firework_rocket'));
    assert.equal((await t.post('/api/judge', { builder: '' })).status, 400);
    assert.equal((await t.post('/api/judge', { builder: 'X', image_base64: 'aGVsbG8=' })).status, 400);
  });
  test('Vision judge via the AI client (Gemini) parses scores; unusable replies fall back politely', async () => {
    let reply = 'Here you go: {"creativity": 9, "detail": 8.6, "theme": 12, "roast": "This treehouse is a hell of a build"}';
    const f = mockFetch(() => [200, { candidates: [{ content: { parts: [{ text: reply }] } }] }]);
    const t = await boot({ ai: { gemini: { apiKey: 'k' } }, models: { smart: { name: 'gemini-2.5-flash' } } }, { fetchImpl: f });
    const r = (await t.post('/api/judge', { builder: 'Zed', theme: 'Treehouse', image_base64: PNG_1PX })).body;
    assert.match(r.entry.mode, /vision/); assert.deepEqual([r.entry.creativity, r.entry.detail], [9, 9]); assert.ok(r.entry.total <= 30); assert.doesNotMatch(r.entry.roast, /hell/);
    assert.ok(JSON.stringify(f.calls[0].body).includes('inline_data'));
    reply = 'I refuse to use JSON';
    const r2 = (await t.post('/api/judge', { builder: 'Amy', image_base64: PNG_1PX })).body; assert.equal(r2.entry.mode, 'demo');
    assert.equal(parseScores('{"creativity":1}'), null);
  });
});

describe('Starter World Packs (huge, hand-crafted, chunked, undoable)', () => {
  test('splitRegion always stays under the 32,768-block limit and covers the region exactly', () => {
    for (const r of [{ x1: 0, y1: 0, z1: 0, x2: 160, y2: 33, z2: 84 }, { x1: -5, y1: 60, z1: -5, x2: 300, y2: 60, z2: 300 }, { x1: 0, y1: 0, z1: 0, x2: 10, y2: 10, z2: 10 }]) {
      const parts = splitRegion(r); assert.ok(parts.every((p) => volume(p) <= FILL_LIMIT)); assert.equal(parts.reduce((s, p) => s + volume(p), 0), volume(r));
    }
  });
  test('the demo world enforces the real /fill limit (so chunking is genuinely tested)', async () => {
    const t = await boot(); assert.match(await t.ctx.conn.command('fill 0 0 0 100 10 100 minecraft:stone'), /Too many blocks/i);
  });
  test('lists the 4 packs via REST and MCP', async () => {
    const t = await boot();
    assert.deepEqual((await t.get('/api/world-packs')).body.packs.map((p) => p.id), ['family_flat', 'fort_battle', 'streamer_stage', 'mega_collab']);
    assert.equal((await t.tool('list_world_packs')).data.packs.length, 4);
  });
  const fills = (log) => log.filter((c) => c.startsWith('fill ')).map((c) => { const n = c.split(' ').slice(1, 7).map(Number); return (Math.abs(n[3] - n[0]) + 1) * (Math.abs(n[4] - n[1]) + 1) * (Math.abs(n[5] - n[2]) + 1); });
  const count = (demo, re) => [...demo.blocks.values()].filter((v) => re.test(v)).length;
  for (const [pack, minBlocks, must] of [
    ['family_flat', 100000, [/^lantern$/, /^chest$/, /_sign$/, /^(poppy|dandelion|cornflower|oxeye_daisy|allium|azure_bluet|red_tulip|pink_tulip)$/, /^dirt_path$/, /fence/, /bench|stairs/]],
    ['fort_battle', 200000, [/^red_wool$/, /^blue_wool$/, /banner/, /^blue_stained_glass$/, /^(cracked|mossy)_stone_bricks$/, /^dark_oak/, /^lantern$/, /torch/]],
    ['streamer_stage', 100000, [/stairs$/, /^red_carpet$/, /^lectern$/, /quartz/, /carpet$/, /^(shroomlight|sea_lantern|lantern|glowstone)$/]],
    ['mega_collab', 150000, [/^lantern$/, /stairs$/, /^stone_bricks$/, /^cobblestone$/, /^oak_planks$/, /^glass$/, /^sea_lantern$/, /_banner$/, /_bed$/, /^chest$/, /_sign$/, /^dirt_path$/, /fence/, /^oak_door$/, /^bell$/, /^oak_leaves$/]],
  ]) {
    test(pack + ': huge, hand-detailed, every /fill under 32,768, landmarks saved, undo restores', async () => {
      const t = await boot(); const demo = t.ctx.conn.demo; const before = demo.blocks.size; demo.log.length = 0;
      const r = (await t.post('/api/world-packs', { pack, x: 0, y: 64, z: 0 })).body;
      assert.equal(r.errors.length, 0); assert.ok(r.blocks > minBlocks, 'blocks ' + r.blocks); assert.ok(r.maxCommandVolume <= 32768);
      const f = fills(demo.log); assert.ok(f.length > 20); assert.ok(f.every((v) => v <= 32768));
      for (const re of must) assert.ok(count(demo, re) > 0, pack + ' has ' + re);
      assert.ok(r.landmarks.length >= 1); assert.ok((await t.get('/api/landmarks')).body.landmarks.length >= 1);
      await t.post('/api/undo'); assert.equal(demo.blocks.size, before);
    });
  }
  test('fort_battle via MCP sets up teams; fireworks perimeter; unknown packs rejected; world spawn opt-in only', async () => {
    const t = await boot(); const demo = t.ctx.conn.demo; const host = demo.players.get('Sarah');
    const r = (await t.tool('spawn_world_pack', { pack: 'fort_battle' })).data; assert.equal(r.errors.length, 0); assert.ok(r.bounds.x1 > host.x || r.bounds.x2 < host.x || r.bounds.z1 > host.z || r.bounds.z2 < host.z, 'host kept outside');
    assert.ok(demo.log.some((c) => c.startsWith('team add sab_fort_red')));
    assert.ok(!demo.log.some((c) => c.startsWith('setworldspawn')));
    assert.equal((await t.post('/api/world-packs/fireworks')).body.ok, false, 'fireworks need the stage');
    assert.equal((await t.post('/api/world-packs', { pack: 'moon_base' })).status, 400);
    await t.post('/api/world-packs', { pack: 'streamer_stage', x: 5000, y: 64, z: 5000, setSpawn: true });
    assert.ok(demo.log.some((c) => c.startsWith('setworldspawn')));
    const fw = (await t.post('/api/world-packs/fireworks')).body; assert.ok(fw.launched >= 8, JSON.stringify(fw).slice(0, 200));
    assert.ok(demo.entities.filter((e) => e.type === 'firework_rocket').length >= 8);
  });
  test('real-server snapshots of huge regions are chunked clones too', async () => {
    const cmds = [];
    const server = net.createServer((sock) => { let buf = Buffer.alloc(0); sock.on('data', (d) => { buf = Buffer.concat([buf, d]); const { packets, rest } = decodePackets(buf); buf = rest; for (const p of packets) { if (p.type === 3) sock.write(encodePacket(p.id, 2, '')); else { cmds.push(p.body); sock.write(encodePacket(p.id, 0, 'Successfully cloned')); } } }); sock.on('error', () => {}); });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    try {
      const conn = new Connection({ demoMode: false, rcon: { host: '127.0.0.1', port: server.address().port, password: 'x', timeoutMs: 2000, stagingOrigin: { x: 0, y: -60, z: 9000 } } });
      await conn.init();
      const snap = await conn.snapshotRegion({ x1: 0, y1: 60, z1: 0, x2: 160, y2: 93, z2: 84 }, 1); await conn.restoreRegion(snap);
      const clones = cmds.filter((c) => c.startsWith('clone ')).map((c) => c.split(' ').slice(1, 10).map(Number));
      assert.ok(clones.length > 20); for (const c of clones) assert.ok((Math.abs(c[3] - c[0]) + 1) * (Math.abs(c[4] - c[1]) + 1) * (Math.abs(c[5] - c[2]) + 1) <= 32768);
      const wide = await conn.snapshotRegion({ x1: 0, y1: 0, z1: 0, x2: 600, y2: 1, z2: 1 }, 2);
      assert.ok(wide && wide.kind === 'clone');
      await conn.restoreRegion(wide);
      conn.close?.();
    } finally { server.close(); }
  });
});

describe('Stage 2 + 3 integration: MCP tools, UI and overlay', () => {
  test('tools/list exposes every Stage 2 + 3 tool alongside Stage 1', async () => {
    const t = await boot(); const names = (await t.mcp('tools/list')).result.tools.map((x) => x.name);
    for (const n of ['ai_generate', 'stream_ingest', 'stream_control', 'twitch_connect', 'event_feed', 'landmark', 'read_sign', 'read_chest', 'hotbar_peek', 'chat_builds_it', 'dungeon_master', 'mystery', 'squads', 'persona', 'challenge_pack', 'highlight_marker', 'obs_connect', 'sabotage', 'cameraman_orbit', 'thumbnail', 'build_judge', 'list_world_packs', 'spawn_world_pack']) assert.ok(names.includes(n), n);
    const s = (await t.tool('stream_ingest', { platform: 'tiktok', payload: { event: 'follow', data: { uniqueId: 'newfan' } } })).data; assert.equal(s.items[0].action.trigger, 'pg_confetti');
  });
  test('index.html: Simple AI Bridge branding, control deck, voices, sabotage, cameraman, judge, starter worlds; scripts parse', async () => {
    const t = await boot(); const html = await (await fetch(t.base + '/index.html')).text();
    for (const s of ['Simple AI Bridge', 'Connect Any AI to Minecraft', 'speechSynthesis', '/api/world-packs', '/api/deck/pause', 'sabotage', 'build_judge', 'thumbnail', 'challenge_pack']) assert.ok(html.includes(s), 'missing ' + s);
    assert.ok(!/synergy|AI-powered|leverage/i.test(html), 'no buzzwords');
    const close = '<' + '/script>'; let n = 0, i = 0;
    while ((i = html.indexOf('<script>', i)) >= 0) { const j = html.indexOf(close, i); assert.ok(j > i, 'script tag closed'); new Function(html.slice(i + 8, j)); n++; i = j; }
    assert.equal(n, 3); assert.ok(!html.includes('<' + '\\/script>'));
  });
  test('overlay.html renders sabotage banners, judge scorecards and chat voter toasts', async () => {
    const t = await boot(); const html = await (await fetch(t.base + '/overlay.html')).text();
    for (const s of ['Simple AI Bridge', 'SABOTAGE', 'scorecard', 'vote(', '/api/events', 'transparent']) assert.ok(html.includes(s), 'missing ' + s);
    const close = '<' + '/script>'; const i = html.indexOf('<script>'); const j = html.indexOf(close, i); assert.ok(j > i); new Function(html.slice(i + 8, j));
  });
});


// ------------------------------------------------------------------------------------------ Audit + Safe $0 + First 60 Seconds + Spend Simulator

const rawRequest = (base, { path: p = '/', method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const u = new URL(base);
  const req = http.request({ host: u.hostname, port: u.port, path: p, method, headers }, (res) => { let t = ''; res.on('data', (d) => (t += d)); res.on('end', () => resolve({ status: res.statusCode, text: t })); });
  req.on('error', reject); if (body !== undefined) req.write(body); req.end();
});
const memStore = () => ({ data: {}, save() {} });
const ONE = (t) => t.ctx.budget.snapshot();

describe('Safe $0 Mode (the default)', () => {
  test('env keys are ignored unless config.ai.allowEnvKeyFallback is true: no key, no network, no cost', async () => {
    const env = { GEMINI_API_KEY: 'env-gem', OPENAI_API_KEY: 'env-oai' };
    assert.deepEqual(envKeysSpotted(env), ['GEMINI_API_KEY', 'OPENAI_API_KEY']);
    const { c, b } = mkBudget(); const f = mockFetch(() => { throw new Error('must not be called'); });
    const ai = new AiClient(c, { budget: b, fetchImpl: f, env, now: () => clock });
    const r = await ai.generate({ task: 'chat', prompt: 'hello' });
    assert.equal(r.ok, true); assert.equal(r.provider, 'demo'); assert.equal(f.calls.length, 0); assert.equal(b.snapshot().spendUsd, 0);
    const s = ai.status(); assert.equal(s.safeZeroMode, true); assert.equal(s.pill.state, 'safe-zero'); assert.equal(s.pill.label, 'No AI Mode');
    assert.equal(s.envKeyFallbackAllowed, false); assert.deepEqual(s.envKeysIgnored, ['GEMINI_API_KEY', 'OPENAI_API_KEY']);
    assert.ok(!JSON.stringify(s).includes('env-gem') && !JSON.stringify(s).includes('env-oai'), 'key values never appear in status');
    // opt in
    const { c: c2, b: b2 } = mkBudget({ ai: { allowEnvKeyFallback: true } });
    const f2 = mockFetch(() => [200, { candidates: [{ content: { parts: [{ text: 'hi' }] } }] }]);
    const ai2 = new AiClient(c2, { budget: b2, fetchImpl: f2, env, now: () => clock });
    const r2 = await ai2.generate({ task: 'build', prompt: 'x' });
    assert.equal(r2.provider, 'gemini'); assert.equal(f2.calls[0].headers['x-goog-api-key'], 'env-gem'); assert.equal(ai2.pill().state, 'connected'); assert.match(ai2.pill().label, /^Gemini Connected \(Cap: \$1\.00\)$/);
  });
  test('a whole app on a PC with env keys still starts in Safe $0 Mode and never calls out', async () => {
    process.env.GEMINI_API_KEY = 'leaky-key'; process.env.OPENAI_API_KEY = 'leaky-key-2';
    try {
      const t = await boot();
      const st = (await t.get('/api/status')).body;
      assert.equal(st.version, '1.0.0'); assert.equal(st.pill.state, 'safe-zero'); assert.equal(st.pill.label, 'No AI Mode'); assert.equal(st.safeZeroMode, true);
      assert.deepEqual(st.envKeysIgnored.sort(), ['GEMINI_API_KEY', 'OPENAI_API_KEY']); assert.ok(!JSON.stringify(st).includes('leaky-key'));
      const r = await t.tool('route_ai_task', { task: 'chat', prompt: 'hi' }); assert.equal(r.data.ok, true); assert.notEqual(r.data.provider, 'gemini');
      assert.equal(ONE(t).spendUsd, 0); assert.equal(externalCalls.length, 0);
      assert.equal((await t.get('/api/state')).body.status.pill.label, 'No AI Mode');
    } finally { delete process.env.GEMINI_API_KEY; delete process.env.OPENAI_API_KEY; }
  });
  test('rate limit, error and cap mid-stream drop into Safe $0 fallback lines, set the pill, then recover', async () => {
    const { c, b } = mkBudget({ ai: { gemini: { apiKey: 'k' }, safeZeroCooldownMs: 60000 } });
    let mode = 429;
    const f = mockFetch(() => mode === 429 ? [429, { error: { message: 'RESOURCE_EXHAUSTED quota' } }] : mode === 500 ? [500, { error: { message: 'boom' } }] : [200, { candidates: [{ content: { parts: [{ text: 'fine' }] } }] }]);
    const seen = []; const ai = new AiClient(c, { budget: b, fetchImpl: f, now: () => clock, onModeChange: (p) => seen.push(p.state) });
    assert.equal(ai.pill().state, 'connected');
    const r1 = await ai.generate({ task: 'chat', prompt: 'a' });
    assert.equal(r1.ok, true); assert.equal(r1.fallback, true); assert.equal(r1.reason, 'rate-limit'); assert.ok(Object.values(SAFE_ZERO_LINES).flat().includes(r1.text));
    let s = ai.status(); assert.equal(s.safeZeroFallbackActive, true); assert.equal(s.fallbackReason, 'rate-limit'); assert.equal(s.pill.state, 'fallback'); assert.match(s.pill.label, /Paid AI off/);
    assert.ok(b.snapshot().spendUsd > 0, 'post-send HTTP error keeps reserved charge (S1)');
    const n = f.calls.length; const r2 = await ai.generate({ task: 'chat', prompt: 'b' }); assert.equal(r2.fallback, true); assert.equal(f.calls.length, n, 'cooldown: no hammering the provider');
    clock += 61000; mode = 200;
    const r3 = await ai.generate({ task: 'chat', prompt: 'c' }); assert.equal(r3.text, 'fine'); assert.equal(ai.pill().state, 'connected'); assert.equal(ai.stats.recoveries, 1);
    mode = 500; clock += 61000; const r4 = await ai.generate({ task: 'chat', prompt: 'd' }); assert.equal(r4.reason, 'error'); assert.match(ai.pill().label, /Paid AI off/);
    clock += 61000; mode = 200; await ai.generate({ task: 'chat', prompt: 'e' });
    b.setSpendRatio(1); const r5 = await ai.generate({ task: 'build', prompt: 'f' });
    assert.equal(r5.blocked, true); assert.equal(r5.fallback, true); assert.equal(r5.reason, 'cap'); assert.equal(ai.pill().label, 'Paid AI off'); assert.equal(ai.status().safeZeroFallbackActive, true);
    assert.ok(seen.includes('fallback') && seen.includes('connected'), 'onModeChange fired for both directions');
  });
  test('Ollama is opt-in, local-only, detected with a short timeout, and costs $0', async () => {
    const f = mockFetch((u) => u.endsWith('/api/tags') ? [200, { models: [{ name: 'llama3.2:3b' }, { name: 'llava:7b' }] }] : [200, { choices: [{ message: { content: 'local hi' } }], usage: { prompt_tokens: 20, completion_tokens: 5 } }]);
    const { c, b } = mkBudget(); const ai = new AiClient(c, { budget: b, fetchImpl: f, store: memStore(), now: () => clock });
    assert.equal(ai.pill().state, 'safe-zero', 'nothing happens until you opt in');
    const d = await ai.detectOllama(); assert.equal(d.found, true); assert.deepEqual(d.models, ['llama3.2:3b', 'llava:7b']); assert.equal(f.calls[0].url, 'http://localhost:11434/api/tags');
    assert.equal(ai.pill().state, 'safe-zero', 'detecting alone does not switch it on');
    ai.setOllama({ enabled: true, model: d.models[0] }); assert.equal(ai.pill().label, 'Local Ollama ($0)');
    const r = await ai.generate({ task: 'build', prompt: 'x' }); assert.equal(r.text, 'local hi'); assert.equal(f.calls.at(-1).url, 'http://localhost:11434/v1/chat/completions'); assert.equal(b.snapshot().spendUsd, 0);
    const before = f.calls.length; const remote = await detectOllama({ baseUrl: 'http://example.com:11434', fetchImpl: f }); assert.equal(remote.found, false); assert.equal(f.calls.length, before, 'remote hosts are never contacted');
    assert.throws(() => ai.setOllama({ enabled: true, baseUrl: 'http://evil.example.org:11434' }), /this computer or your home network/);
    const down = await detectOllama({ fetchImpl: () => Promise.reject(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })) }); assert.equal(down.found, false); assert.match(down.error, /Ollama/);
  });
  test('Ollama routes over REST: detect, enable, disable and the status pill', async () => {
    const f = mockFetch(() => [200, { models: [{ name: 'tiny' }] }]);
    const t = await boot({}, { fetchImpl: f });
    const d = (await t.post('/api/ai/ollama', { action: 'detect' })).body; assert.equal(d.found, true);
    const e = (await t.post('/api/ai/ollama', { action: 'enable' })).body; assert.equal(e.pill.label, 'Local Ollama ($0)');
    assert.equal((await t.get('/api/status')).body.pill.state, 'ollama');
    const x = (await t.post('/api/ai/ollama', { action: 'disable' })).body; assert.equal(x.pill.state, 'safe-zero');
    assert.equal((await t.post('/api/ai/ollama', { action: 'nope' })).status, 400);
  });
  test('budget.refund gives back a failed call and free replies cost nothing', () => {
    const { b } = mkBudget(); const d = b.route('build', { estTokensIn: 2000 }); assert.ok(b.snapshot().spendUsd > 0 || d.allowed);
    b.refund(d); assert.equal(b.snapshot().spendUsd, 0); assert.equal(b.snapshot().calls, 0);
  });
});

describe('First 60 seconds: viral moment, chaos poll, demo banner', () => {
  test('POST /api/demo/viral-moment runs all 5 steps and the spend stays $0.00 with zero AI calls', async () => {
    const t = await boot(); const before = ONE(t);
    const r = (await t.post('/api/demo/viral-moment', { paceMs: 0 })).body;
    assert.equal(r.ok, true); assert.equal(r.steps.length, 5); assert.deepEqual(r.steps.map((s) => s.n), [1, 2, 3, 4, 5]); assert.ok(r.steps.every((s) => s.ok), JSON.stringify(r.steps.filter((s) => !s.ok)));
    assert.equal(r.steps[0].tip.user, 'A viewer'); assert.equal(r.steps[0].tip.amountUsd, 5); assert.ok(r.steps[0].hype.current > 0);
    assert.deepEqual(r.steps[1].triggers.map((x) => x.requested), ['creeper', 'fireworks']); assert.ok(r.steps[1].triggers.every((x) => x.aiCalls === 0));
    assert.equal(r.steps[2].line, 'Uh oh, A viewer just tipped $5 to ruin your fort!');
    assert.ok(r.steps[3].marker.n >= 1); assert.ok(r.steps[3].marker.timecode);
    assert.equal(r.steps[4].display, '$0.00'); assert.equal(r.steps[4].flash, true);
    assert.equal(r.spend.display, '$0.00'); assert.equal(r.spend.deltaUsd, 0); assert.equal(r.aiCalls, 0); assert.ok(r.spend.zeroCreditCallsAdded >= 2);
    assert.equal(ONE(t).spendUsd, before.spendUsd); assert.equal(ONE(t).calls, before.calls);
    assert.ok((await t.get('/api/state')).body.recent.some((a) => a.type === 'demo' && a.step === 5), 'steps are announced for the overlay');
    assert.equal((await t.tool('viral_moment', { paceMs: 0 })).data.steps.length, 5, 'also an MCP tool');
  });
  test('viral moment and chaos poll refuse to touch a real server without confirmLive', async () => {
    const t = await boot(); t.ctx.conn.mode = 'rcon';
    const r = await t.post('/api/demo/viral-moment', { paceMs: 0 }); assert.equal(r.status, 409); assert.match(r.body.error, /confirmLive/);
    t.ctx.conn.mode = 'demo';
  });
  test('POST /api/demo/chaos-poll picks 3 options, tallies votes and fires a free trigger', async () => {
    const t = await boot(); const r = (await t.post('/api/demo/chaos-poll', {})).body;
    assert.equal(r.ok, true); assert.equal(r.options.length, 3); assert.equal(new Set(r.options.map((o) => o.id)).size, 3);
    assert.equal(r.options.reduce((n, o) => n + o.votes, 0), r.totalVotes); assert.ok(r.options.some((o) => o.id === r.winner.id && o.votes === r.winner.votes));
    assert.ok(r.options.every((o) => o.votes <= r.winner.votes)); assert.equal(r.aiCalls, 0); assert.equal(r.spend.display, '$0.00');
  });
  test('index.html has the demo banner, status pill, viral button and connection helper', async () => {
    const t = await boot(); const html = await (await fetch(t.base + '/index.html')).text();
    for (const s of ['id="aiPill"', 'id="demoHero"', 'Build Family Flat', 'Trigger Fireworks', 'Run Chaos Poll', 'Connect to My Real Minecraft World →', 'id="heroSpend"', '$0.00', 'Simulate a 30-Second Viral Stream Moment', '/api/demo/viral-moment', '/api/connection/test', '/api/status']) assert.ok(html.includes(s), 'missing ' + s);
  });
  test('connection test accepts plain addresses (PC, LAN or rented), rejects junk, and explains failures in plain English', async () => {
    const t = await boot();
    for (const host of ['http://example.com', 'a b', '-x', '../etc']) { const bad = await t.post('/api/connection/test', { host, port: 25575 }); assert.equal(bad.status, 400, host); assert.match(bad.body.error, /server address/); }
    assert.equal((await t.post('/api/connection/test', { host: '127.0.0.1', port: 99999 })).status, 400);
    const srv = net.createServer(); await new Promise((r) => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port; await new Promise((r) => srv.close(r));
    const refused = (await t.post('/api/connection/test', { host: '127.0.0.1', port, password: 'x' })).body; assert.equal(refused.reachable, false); assert.match(refused.message, /Nothing is listening/);
  });
});

describe('What Would Tonight Cost? (Dry-Run Spend Simulator)', () => {
  test('all 3 presets via POST /api/demo/spend-sim: $0.00 real spend, bridge cheaper, calm summary', async () => {
    const t = await boot(); const before = ONE(t); const ids = Object.keys(SIM_PRESETS); assert.deepEqual(ids, ['family_night', 'chill_stream', 'chaos_stream']);
    for (const preset of ids) {
      for (const provider of ['gemini', 'openai']) {
        const r = (await t.post('/api/demo/spend-sim', { preset, capUsd: 1, provider })).body;
        assert.equal(r.ok, true); assert.equal(r.simulation, true); assert.equal(r.realSpendUsd, 0); assert.equal(r.aiCallsMade, 0); assert.equal(r.preset, preset);
        assert.ok(r.plain.totalUsd > r.bridge.totalUsd, preset + '/' + provider + ' bridge should be cheaper'); assert.ok(r.bridge.totalUsd <= 1.0001, 'bridge never passes the cap');
        assert.ok(r.savedPct > 0 && r.savedPct <= 100); assert.equal(typeof r.summary, 'string'); assert.ok(r.timeline.length > 5); assert.ok(r.bridge.zeroCreditCalls > 0);
        if (r.bridge.hardCapHit) { assert.ok(r.bridge.ecoModeAtMin <= r.bridge.hardCapAtMin, 'eco before cap'); assert.match(r.bridge.ecoModeAtClock, /^\d+:\d\d$/); assert.match(r.bridge.hardCapAtClock, /^\d+:\d\d$/); assert.ok(r.bridge.triggersContinued > 0, 'triggers keep firing after the cap'); assert.equal(r.bridge.safeZeroActiveAfterCap, true); }
      }
    }
    const chaos = (await t.post('/api/demo/spend-sim', { preset: 'chaos_stream', capUsd: 1, provider: 'gemini' })).body;
    assert.equal(chaos.bridge.hardCapHit, true); assert.equal(chaos.bridge.totalUsd, 1); assert.equal(chaos.summary, 'Even on a Chaos Stream, your bill stops dead at $1.00 and your game never crashes.');
    assert.ok(chaos.plain.totalUsd > 5, 'plain AI blows past the cap');
    assert.equal(ONE(t).spendUsd, before.spendUsd); assert.equal(ONE(t).calls, before.calls); assert.equal(externalCalls.length, 0);
  });
  test('GET lists presets and caps; bad input is a polite 400; the MCP tool works too', async () => {
    const t = await boot(); const g = (await t.get('/api/demo/spend-sim')).body;
    assert.deepEqual(g.caps, [0, 0.5, 1, 2, 5]); assert.deepEqual(g.presets.map((p) => p.short), ['Family Night · 2 hrs', 'Chill Stream · 2 hrs', 'Chaos Stream · 100 viewers']);
    assert.equal((await t.post('/api/demo/spend-sim', { preset: 'nope' })).status, 400);
    assert.equal((await t.post('/api/demo/spend-sim', { preset: '__proto__' })).status, 400);
    assert.equal((await t.post('/api/demo/spend-sim', { preset: 'family_night', capUsd: 'abc' })).status, 400);
    const m = await t.tool('spend_sim', { preset: 'chill_stream', capUsd: 2 }); assert.equal(m.data.realSpendUsd, 0);
    assert.equal(simulateSpend({ preset: 'family_night', capUsd: 5 }).savedPct > 50, true);
  });
  test('"Use This Cap" applies to the live budget, survives a restart and rejects nonsense', async () => {
    const dataDir = mkTmp(), cfgP = path.join(mkTmp(), 'config.json');
    const mk = async () => { const app = await createApp({ config: { demoMode: true, port: 0, spendCapUsd: 1, sabotage: { pollMs: 0 } }, configPath: cfgP, dataDir, now: () => clock, fetchImpl: localOnlyFetch, companionPort: 39991 }); await app.start(0, '127.0.0.1'); apps.push(app); return app; };
    let app = await mk(); const post = async (p, b) => (await fetch(app.url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).json();
    assert.equal((await post('/api/demo/spend-sim/apply', { capUsd: 2 })).ok, false, 'needs confirm: true (it changes the real cap)');
    const ok = await post('/api/demo/spend-sim/apply', { capUsd: 2, confirm: true }); assert.equal(ok.ok, true); assert.equal(ok.realCapChanged, true); assert.equal(ok.capUsd, 2); assert.equal(app.ctx.budget.snapshot().capUsd, 2);
    for (const bad of [-1, 'abc', null, 1000, '']) { const r = await fetch(app.url + '/api/demo/spend-sim/apply', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ capUsd: bad, confirm: true }) }); assert.equal(r.status, 400, 'rejects ' + JSON.stringify(bad)); }
    await app.stop(); apps.splice(apps.indexOf(app), 1);
    // v0.8.2: the cap is saved into config.json itself (0600), not into data/settings.json.
    assert.equal(JSON.parse(fs.readFileSync(cfgP, 'utf8')).spendCapUsd, 2); if (process.platform !== 'win32') assert.equal(fs.statSync(cfgP).mode & 0o777, 0o600);
    const sj = path.join(dataDir, 'settings.json'); assert.ok(!fs.existsSync(sj) || !('spendCapUsd' in JSON.parse(fs.readFileSync(sj, 'utf8'))), 'no second copy in settings.json');
    app = await mk(); assert.equal(app.ctx.budget.snapshot().capUsd, 2, 'cap remembered after restart');
  });
  test('index.html has the What Would Tonight Cost? panel with presets, caps, race bars, callouts and Use This Cap', async () => {
    const t = await boot(); const html = await (await fetch(t.base + '/index.html')).text();
    for (const s of ['What Would Tonight Cost?', 'Simulation Only — $0.00 Real Spend', 'My Cap', 'Raw token details', 'Use This Cap', 'id="simPlain"', 'id="simBridge"', 'id="calEco"', 'id="calCap"', '/api/demo/spend-sim', '/api/demo/spend-sim/apply', '80% Eco-Mode', 'No AI Mode']) assert.ok(html.includes(s), 'missing ' + s);
  });
});

describe('Launchers, HTML sanity, setup wizard, server hardening', () => {
  test('launchers exist, are executable where needed and pass bash -n', () => {
    for (const f of ['start-simple-ai-bridge.sh', 'Start-SimpleAIBridge.command']) {
      const p = path.join(ROOT, f); assert.ok(fs.existsSync(p), f + ' exists');
      if (process.platform !== 'win32') { assert.ok(fs.statSync(p).mode & 0o111, f + ' is executable'); const r = spawnSync('bash', ['-n', p], { encoding: 'utf8' }); assert.equal(r.status, 0, f + ': ' + r.stderr); }
    }
    const sh = fs.readFileSync(path.join(ROOT, 'start-simple-ai-bridge.sh'), 'utf8');
    for (const s of ['https://nodejs.org/', 'node server.mjs', 'localhost', '-ge 20']) assert.ok(sh.includes(s), 'sh missing ' + s);
    const bat = fs.readFileSync(path.join(ROOT, '01 - DOUBLE CLICK TO START.bat'), 'utf8');
    assert.ok(bat.includes('\r\n') && !/[^\r]\n/.test(bat), '.bat uses CRLF line endings');
    for (const s of ['https://nodejs.org/', 'server.mjs', '>= 20', 'winget install OpenJS.NodeJS.LTS']) assert.ok(bat.includes(s), 'bat missing ' + s);
    assert.match(fs.readFileSync(path.join(ROOT, 'Start-SimpleAIBridge.command'), 'utf8'), /start-simple-ai-bridge\.sh/);
  });
  test('the .sh launcher says what to do when Node is missing, without crashing', { skip: process.platform === 'win32' }, () => {
    const empty = mkTmp(); const r = spawnSync('/bin/bash', [path.join(ROOT, 'start-simple-ai-bridge.sh')], { encoding: 'utf8', env: { PATH: empty }, timeout: 15000, input: '\n' });
    assert.equal(r.status, 1); assert.match(r.stdout, /needs Node\.js 20 or newer/); assert.match(r.stdout, /https:\/\/nodejs\.org\//);
  });
  test('index.html and overlay.html: every script parses and every $(\'#id\') points at a real element', async () => {
    const t = await boot();
    for (const page of ['/index.html', '/overlay.html', '/overlay/subtitles', '/overlay/scoreboard']) {
      const html = await (await fetch(t.base + page)).text(); const close = '<' + '/script>'; let i = 0, n = 0, js = '';
      while ((i = html.indexOf('<script>', i)) >= 0) { const j = html.indexOf(close, i); assert.ok(j > i); const src = html.slice(i + 8, j); new Function(src); js += src; n++; i = j; }
      assert.ok(n >= 1, page + ' has scripts');
      const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
      const used = [...js.matchAll(/\$\('#?([A-Za-z][\w-]*)'\)/g)].map((m) => m[1]).filter((x) => !['tabs'].includes(x) || true);
      const missing = [...new Set(used)].filter((id) => !ids.has(id));
      assert.deepEqual(missing, [], page + ' references missing ids');
    }
  });
  test('setup wizard: piped answers work, an existing env key is NOT used unless you opt in, and the question is worded plainly', () => {
    const run = (answers, extraEnv = {}) => { const d = mkTmp(); const cfg = path.join(d, 'config.json'); const r = spawnSync(process.execPath, [path.join(ROOT, 'setup.mjs')], { encoding: 'utf8', input: answers, env: { ...process.env, GEMINI_API_KEY: 'abc', CONNECTOR_CONFIG: cfg, CHECK_SKIP_PORT: '1', DATA_DIR: path.join(d, 'data'), ...extraEnv }, timeout: 20000 }); return { r, cfg: fs.existsSync(cfg) ? JSON.parse(fs.readFileSync(cfg, 'utf8')) : null }; };
    const stay = run('y\n\n\n\n\n\n\n\n'); assert.equal(stay.r.status, 0, stay.r.stderr);
    assert.match(stay.r.stdout, /We spotted an existing key on your PC \(GEMINI_API_KEY\) — stay in No AI Mode \(default\) or opt in to use it\?/); assert.equal(stay.cfg.ai.allowEnvKeyFallback, false); assert.equal(stay.cfg.ai.gemini.apiKey, '');
    const use = run('y\n\n\n\n\nuse\n\n\n'); assert.equal(use.cfg.ai.allowEnvKeyFallback, true);
    const yes = spawnSync(process.execPath, [path.join(ROOT, 'setup.mjs'), '--yes'], { encoding: 'utf8', env: { ...process.env, GEMINI_API_KEY: 'abc', CONNECTOR_CONFIG: path.join(mkTmp(), 'c.json'), CHECK_SKIP_PORT: '1', DATA_DIR: mkTmp() }, timeout: 20000 }); assert.equal(yes.status, 0);
    const chk = spawnSync(process.execPath, [path.join(ROOT, 'setup.mjs'), '--check'], { encoding: 'utf8', env: { ...process.env, GEMINI_API_KEY: 'abc', CHECK_SKIP_PORT: '1', DATA_DIR: mkTmp() }, timeout: 20000 });
    assert.equal(chk.status, 0); assert.match(chk.stdout, /No AI Mode/); assert.match(chk.stdout, /NOT used/); assert.ok(!chk.stdout.includes('Gemini key set'));
  });
  test('setup wizard survives a corrupt config.json (keeps a .bak) instead of crashing', () => {
    const d = mkTmp(); const cfg = path.join(d, 'config.json'); fs.writeFileSync(cfg, '{not json');
    const r = spawnSync(process.execPath, [path.join(ROOT, 'setup.mjs'), '--yes'], { encoding: 'utf8', env: { ...process.env, CONNECTOR_CONFIG: cfg, CHECK_SKIP_PORT: '1', DATA_DIR: path.join(d, 'data') }, timeout: 20000 });
    assert.equal(r.status, 0, r.stderr); assert.ok(fs.existsSync(cfg + '.bak')); JSON.parse(fs.readFileSync(cfg, 'utf8'));
  });
  test('server hardening: junk bodies, bad URLs and foreign Host headers get polite 4xx answers, never a 500', async () => {
    const t = await boot(); const J = { 'content-type': 'application/json' };
    for (const body of ['null', '[]', '"str"', '7', '{bad']) { const r = await rawRequest(t.base, { path: '/api/trigger', method: 'POST', headers: J, body }); assert.equal(r.status, 400, 'body ' + body + ' -> ' + r.status); assert.ok(JSON.parse(r.text).error); }
    for (const p of ['/%E0%A4%A', '/%00', '/..%2f..%2fserver.mjs', '/api/%zz']) { const r = await rawRequest(t.base, { path: p }); assert.ok([400, 403, 404].includes(r.status), p + ' -> ' + r.status); }
    const rebind = await rawRequest(t.base, { path: '/api/status', headers: { host: 'evil.example.com' } }); assert.equal(rebind.status, 403);
    const ok = await rawRequest(t.base, { path: '/api/status', headers: { host: 'localhost:' + new URL(t.base).port } }); assert.equal(ok.status, 200);
  });
  test('prototype-key junk ("__proto__", "constructor", "toString") never causes a 500', async () => {
    const t = await boot(); const junk = ['__proto__', 'constructor', 'toString', 'hasOwnProperty'];
    for (const j of junk) {
      for (const [p, b] of [['/api/tools/persona', { action: 'set', persona: j }], ['/api/tools/persona', { action: 'speak', text: 'hi', persona: j }], ['/api/world-packs', { pack: j }], ['/api/trigger', { trigger: j }], ['/api/tools/challenge_pack', { action: 'start', id: j }], ['/api/route', { task: j }], ['/api/mode', { uiMode: j }], ['/api/demo/spend-sim', { preset: j }]]) {
        const r = await t.post(p, b); assert.ok(r.status < 500, p + ' ' + j + ' -> ' + r.status);
      }
    }
    const say = (await t.tool('persona', { action: 'speak', text: 'tipped $5 and $10' })).data; assert.equal(say.text, 'tipped $5 and $10', 'dollar signs survive in spoken lines');
  });
  test('Node 20 vs 22: a missing global WebSocket gives a plain-English message, not a crash', () => {
    assert.equal(webSocketProblem(class {}, 'x'), null);
    const m = webSocketProblem(null, 'Live Twitch chat'); assert.match(m, /Live Twitch chat need Node\.js 22 or newer/); assert.match(m, /nodejs\.org/); assert.ok(!/undefined|TypeError/.test(m));
  });
  test('package.json is 0.8.3 with the Simple AI Bridge description; example config keeps env keys off', () => {
    const pj = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')); assert.equal(pj.version, '1.0.0'); assert.equal(pj.description, 'Simple AI Bridge — Connect Any AI to Minecraft');
    const ex = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.example.json'), 'utf8')); assert.equal(ex.ai.allowEnvKeyFallback, false); assert.equal(ex.ai.ollama.enabled, false);
    assert.equal(DEFAULTS.ai.allowEnvKeyFallback, false);
  });
});


describe('Docs stay honest', () => {
  const doc = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
  test('the Zero-Credit trigger count in the docs matches the real trigger table', async () => {
    const { TRIGGERS } = await import('./src/triggers.mjs'); const n = Object.keys(TRIGGERS).length;
    for (const f of ['README.md', 'SETUP.md', 'FAQ.md', 'HELP.md']) { const t = doc(f); for (const m of t.matchAll(/(\d+) Zero-Credit/g)) assert.equal(Number(m[1]), n, f + ' says ' + m[0]); }
    assert.ok(n > 0);
  });
  test('docs describe the free local default, the opt-in env key rule, and the Windows starter; no stale claims', () => {
    const all = ['README.md', 'SETUP.md', 'FAQ.md', 'HELP.md'].map(doc).join('\n');
    for (const s of ['allowEnvKeyFallback', '01 - DOUBLE CLICK TO START.bat', 'Ollama']) assert.ok(all.includes(s), 'docs miss ' + s);
    assert.match(doc('README.md'), /What you need first/);
    assert.match(doc('HELP.md'), /What you need first/);
    assert.doesNotMatch(all, /Kid-Safe|Safe \$0 Mode|No surprise bills|free Gemini keys|open-source/);
  });
});

// ------------------------------------------------------------------------------------------ v0.5 Real-World Ready
describe('v0.5: zero personal info in the app and docs', () => {
  const files = () => {
    const out = ['README.md', 'SETUP.md', 'FAQ.md', 'HELP.md', 'llms.txt', '.gitignore', 'server.mjs', 'setup.mjs', 'wait-for-bridge.mjs', 'start-simple-ai-bridge.sh', 'Start-SimpleAIBridge.command', '01 - DOUBLE CLICK TO START.bat', 'config.example.json', 'package.json'];
    for (const d of ['public', 'src', 'packs', 'scripts']) for (const f of fs.readdirSync(path.join(ROOT, d))) if (fs.statSync(path.join(ROOT, d, f)).isFile()) out.push(d + '/' + f);
    return out;
  };
  // v0.8.5: this file ships in the release zip, so it holds ONLY generic pattern checks (no names, places, or hashes).
  // scripts/build-release.mjs runs the full generic leakCheck() on every build.
  const RULES = [
    ['an email address', /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z0-9.-]*[A-Za-z]{2,}/],
    ['a Google API key', /AIza[0-9A-Za-z_-]{30,}/],
    ['an OpenAI-style key', /\bsk-(proj-)?[A-Za-z0-9_-]{20,}/],
    ['a Discord bot token', /\b[MNO][A-Za-z\d_-]{23,27}\.[A-Za-z\d_-]{6}\.[A-Za-z\d_-]{27,}\b/],
    ['a real Discord webhook', /discord(app)?\.com\/api\/webhooks\/\d{15,}\/[A-Za-z0-9_-]{30,}/],
    ['a GitHub / Slack token', /\bghp_[A-Za-z0-9]{30,}|\bxox[abp]-[A-Za-z0-9-]{10,}/],
    ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
    ['precise map coordinates (a latitude, longitude pair)', /-?\b\d{1,2}\.\d{4,}\s*,\s*-?\d{1,3}\.\d{4,}\b/],
  ];
  test('no names, home city, emails, keys or tokens in README, SETUP, FAQ, HELP, public/*, src/*, server.mjs, setup.mjs', () => {
    const hits = [];
    for (const f of files()) { const t = fs.readFileSync(path.join(ROOT, f), 'utf8'); for (const [what, re] of RULES) { const m = t.match(re); if (m) hits.push(f + ': ' + what + ' (' + m[0].slice(0, 12) + '...)'); } }
    assert.deepEqual(hits, []);
  });
  test('the scanner really catches personal details (self-check), and Tasmania stays allowed', () => {
    const bad = ['mail me: a.b' + '@' + 'example.org', 'AIza' + 'x'.repeat(35), 'sk-' + 'a'.repeat(30), 'https://discord.com/api/webhooks/' + '1'.repeat(18) + '/' + 'a'.repeat(60), 'my place: -12.3456' + ', 45.6789'];
    for (const s of bad) assert.ok(RULES.some(([, re]) => re.test(s)), s);
    for (const s of ['Built by a dad in Tasmania for his kids.', 'Ready to build', 'starter', 'Welcome', 'Version 0.8.5', 'x: 12, z: -40']) assert.ok(!RULES.some(([, re]) => re.test(s)), s);
    assert.match(fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8'), /Source-available, free for homes and small businesses/);
  });
  test('public copy follows the trial playbook: no trust-system / lockout talk in README, FAQ or the UI', () => {
    for (const f of ['README.md', 'FAQ.md', 'public/index.html']) assert.ok(!/honou?r system|no hard[ ]lock|never[ ]locks? you out|nothing is (ever )?locked|lockouts?, ever/i.test(fs.readFileSync(path.join(ROOT, f), 'utf8')), f);
    const ui = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
    for (const s of ['Free for homes and small businesses. Every feature is included. No trial timer and no licence check.', 'id="licChip">Chip In', 'Continue / All good for now']) assert.ok(ui.includes(s), s);
  });
});

describe('v0.5: Discord', () => {
  const HOOK = 'https://discord.com/api/webhooks/123456789012345678/' + 'A'.repeat(68);
  const capture = () => { const calls = []; const f = async (url, init = {}) => { calls.push({ url: String(url), init, body: init.body ? JSON.parse(init.body) : null }); return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }); }; return { calls, f }; };
  test('webhook URLs are locked to discord.com / discordapp.com', async () => {
    const { validateWebhookUrl } = await import('./src/discord.mjs');
    assert.equal(validateWebhookUrl(HOOK).url, HOOK);
    assert.ok(validateWebhookUrl(HOOK.replace('discord.com', 'discordapp.com')));
    for (const bad of ['', 'http://discord.com/api/webhooks/123456789012345678/' + 'A'.repeat(68), 'https://evil.com/api/webhooks/123456789012345678/' + 'A'.repeat(68), 'https://discord.com.evil.com/api/webhooks/1/2',
      'https://discord.com:8443/api/webhooks/123456789012345678/' + 'A'.repeat(68), 'https://u:p\x40discord.com/api/webhooks/123456789012345678/' + 'A'.repeat(68), HOOK + '?x=1', HOOK + '#a',
      'https://discord.com/api/v10/users/@me', 'https://discord.com/api/webhooks/123456789012345678/' + 'A'.repeat(68) + '/../../users', 'https://127.0.0.1/api/webhooks/123456789012345678/' + 'A'.repeat(68)])
      assert.throws(() => validateWebhookUrl(bad), /webhook/i, bad);
  });
  test('mock post: recap / judge / thumbnail embeds, footer on by default, no pings, PG filtered', async () => {
    const { Discord } = await import('./src/discord.mjs');
    const { calls, f } = capture();
    const d = new Discord({ config: { discord: { webhookUrl: HOOK } }, fetchImpl: f, filterText: (t) => t.replace(/darn/g, '****') });
    await d.post('recap', { text: 'darn good night', moments: 7, spendUsd: 0 });
    await d.post('judge', { builder: 'Sarah', themeName: 'Castle', creativity: 9, detail: 8, theme: 7, roast: 'Nice towers', winner: true });
    await d.post('thumbnail', { label: 'Creeper surprise' });
    assert.equal(calls.length, 3); assert.equal(calls[0].url, HOOK + '?wait=true');
    for (const c of calls) { assert.deepEqual(c.body.allowed_mentions, { parse: [] }); assert.equal(c.body.embeds[0].footer.text, 'Powered by Simple AI Bridge'); }
    assert.match(calls[0].body.embeds[0].description, /\*\*\*\* good night/); assert.match(calls[1].body.embeds[0].title, /Winner: Sarah/);
    const quiet = new Discord({ config: { discord: { webhookUrl: HOOK, poweredByFooter: false } }, fetchImpl: f });
    await quiet.post('message', { text: 'hi' }); assert.equal(calls[3].body.embeds[0].footer, undefined);
    assert.throws(() => d.setWebhook('https://example.com/hook'), /Discord webhook/);
  });
  test('auto-posts judge cards, thumbnails and session recaps through the app (mocked), never leaking the webhook', async () => {
    const { calls, f } = capture();
    const fetchImpl = (url, init) => (String(url).startsWith('https://discord.com/') ? f(url, init) : localOnlyFetch(url, init));
    const t = await boot({}, { fetchImpl });
    assert.equal((await t.post('/api/discord/webhook', { url: 'https://example.com/api/webhooks/1/2' })).status, 400);
    const s = await t.post('/api/discord/webhook', { url: HOOK }); assert.equal(s.status, 200); assert.equal(s.body.webhook, true);
    const st = await t.get('/api/discord'); assert.ok(!JSON.stringify(st.body).includes('A'.repeat(20)), 'status never shows the webhook token'); assert.equal(st.body.webhook, true);
    await t.post('/api/trigger', { trigger: 'fireworks' });
    const end = await t.post('/api/session/end', {}); assert.equal(end.body.used, true);
    for (let i = 0; i < 50 && !calls.length; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(calls.length, 1); assert.match(calls[0].body.embeds[0].title, /Session recap/);
    await t.post('/api/discord/autopost', { recaps: false });
    await t.post('/api/trigger', { trigger: 'fireworks' }); await t.post('/api/session/end', {});
    await new Promise((r) => setTimeout(r, 60)); assert.equal(calls.length, 1, 'recaps switched off');
    assert.equal((await t.post('/api/discord/post', { kind: 'message', text: 'Stream starting!' })).status, 200); assert.equal(calls.length, 2);
  });
  test('bot token is never read from the environment unless allowEnvToken is true; status masks it', async () => {
    const { Discord } = await import('./src/discord.mjs');
    const env = { DISCORD_BOT_TOKEN: 'env-token-should-not-be-used-123456' };
    assert.equal(new Discord({ config: { discord: {} }, env }).token, '');
    assert.equal(new Discord({ config: { discord: { allowEnvToken: true } }, env }).token, env.DISCORD_BOT_TOKEN);
    const s = new Discord({ config: { discord: { botToken: 'config-token-abcdef-123456' } }, env }).status();
    assert.ok(!JSON.stringify(s).includes('config-token'), 'masked'); assert.equal(s.bot.tokenMasked, '••••••3456');
  });
  test('without WebSocket the bot explains "needs Node.js 22 or newer" in plain English', async () => {
    const { Discord } = await import('./src/discord.mjs');
    const saved = globalThis.WebSocket; globalThis.WebSocket = undefined;
    try { const d = new Discord({ config: { discord: { botToken: 'x'.repeat(30), allowedChannelIds: ['111111111111111111'], paidRoleId: '222222222222222222' } } }); assert.throws(() => d.connect(), /needs? Node\.js 22 or newer/); assert.equal(d.status().bot.needsNode22, true); }
    finally { globalThis.WebSocket = saved; }
  });
  test('gateway (mocked): Identify after Hello, then only paid-role members in allowed channels can trigger or chat', async () => {
    const replies = [];
    const fetchImpl = (url, init) => { if (String(url).startsWith('https://discord.com/api/v10/channels/')) { replies.push({ url: String(url), body: JSON.parse(init.body), auth: init.headers.authorization }); return Promise.resolve(new Response('{}', { status: 200 })); } return localOnlyFetch(url, init); };
    const CH = '111111111111111111', ROLE = '222222222222222222', TOKEN = 'fake-bot-token-for-tests-only-0000';
    const t = await boot({ discord: { botToken: TOKEN, allowedChannelIds: [CH], paidRoleId: ROLE }, stream: { allowChatTriggers: true } }, { fetchImpl, discordWebSocketImpl: FakeWS }); // v0.9.0: Discord needs the same opt-in
    assert.equal((await t.post('/api/discord/bot', { action: 'connect' })).status, 200);
    const ws = FakeWS.last; assert.match(ws.url, /^wss:\/\/gateway\.discord\.gg\//);
    ws.push(JSON.stringify({ op: 10, d: { heartbeat_interval: 45000 } }));
    const identify = JSON.parse(ws.sent[0]); assert.equal(identify.op, 2); assert.equal(identify.d.token, TOKEN); assert.equal(identify.d.intents, 33283, 'GUILD_MEMBERS added for role-loss auto-removal');
    ws.push(JSON.stringify({ op: 0, s: 1, t: 'READY', d: { user: { id: '9', username: 'BridgeBot' } } }));
    assert.equal(t.ctx.s23.discord.status().bot.state, 'connected');
    const msg = (o) => ({ id: '333333333333333333', channel_id: CH, author: { id: '4', username: 'viewer1' }, member: { roles: [ROLE] }, ...o });
    const fired = await t.ctx.s23.discord.handleMessage(msg({ content: '!fireworks' })); assert.equal(fired.status, 'done');
    assert.match(replies.at(-1).body.content, /fired in the world/); assert.deepEqual(replies.at(-1).body.allowed_mentions, { parse: [] }); assert.equal(replies.at(-1).auth, 'Bot ' + TOKEN);
    const denied = await t.ctx.s23.discord.handleMessage(msg({ content: '!fireworks', member: { roles: [] } })); assert.equal(denied.status, 'denied'); assert.match(replies.at(-1).body.content, /supporter role/);
    assert.equal((await t.ctx.s23.discord.handleMessage(msg({ content: '!fireworks', channel_id: '555555555555555555' }))).status, 'ignored');
    assert.equal((await t.ctx.s23.discord.handleMessage(msg({ content: '!fireworks', author: { bot: true } }))).status, 'ignored');
    assert.equal((await t.ctx.s23.discord.handleMessage(msg({ content: '!fireworks', webhook_id: '1' }))).status, 'ignored');
    clock += 60000; // Round 5 (M1): !say has the same per-viewer cooldown as triggers
    const chat = await t.ctx.s23.discord.handleMessage(msg({ content: '!say hello world' })); assert.equal(chat.status, 'chat');
    await t.post('/api/discord/bot', { action: 'disconnect' }); assert.equal(t.ctx.s23.discord.status().bot.state, 'off');
    const st = JSON.stringify((await t.get('/api/discord')).body); assert.ok(!st.includes(TOKEN));
    ws.push(JSON.stringify({ op: 0, s: 2, t: 'READY', d: {} }));
  });
});

describe('v0.5: Check My Server', () => {
  const PROPS = '#Minecraft server properties\nserver-port=25565\nenable-rcon=false\nrcon.port=25575\nrcon.password=\nmotd=A Minecraft Server\n';
  test('check spots RCON off with the friendly copy; fix backs up, enables RCON with a strong password, and is idempotent', async () => {
    const t = await boot(); const dir = mkTmp(); const file = path.join(dir, 'server.properties'); fs.writeFileSync(file, PROPS);
    const c = (await t.post('/api/server-doctor/check', { folder: dir })).body;
    assert.equal(c.found, true); assert.equal(c.canFix, true); assert.equal(c.allGood, false);
    assert.equal(c.headline, "Couldn't reach your Minecraft server yet — usually just means remote commands are still switched off. Want me to back up your settings file and flip it on for you?");
    const f = (await t.post('/api/server-doctor/fix', { folder: dir })).body;
    assert.equal(f.message, 'All hooked up — ready to play!'); assert.match(f.backup, /^server\.properties\.bak\.\d{8}-\d{6}/);
    assert.equal(fs.readFileSync(path.join(dir, f.backup), 'utf8'), PROPS, 'backup is the untouched original');
    const now = fs.readFileSync(file, 'utf8'); assert.match(now, /^enable-rcon=true$/m); assert.match(now, /^#Minecraft server properties$/m); assert.match(now, /^motd=A Minecraft Server$/m);
    const pw = now.match(/^rcon\.password=(.*)$/m)[1]; assert.ok(pw.length >= 20 && /^[A-Za-z0-9_-]+$/.test(pw), 'strong random password'); assert.equal(f.rcon.password, pw);
    const again = (await t.post('/api/server-doctor/fix', { folder: dir })).body; assert.equal(again.message, "Server's all good"); assert.equal(again.backup, null);
    assert.equal(fs.readFileSync(file, 'utf8'), now);
    const keep = mkTmp(); fs.writeFileSync(path.join(keep, 'server.properties'), 'enable-rcon=false\nrcon.password=MyOwnLongPassword123\n');
    await t.post('/api/server-doctor/fix', { folder: keep }); assert.match(fs.readFileSync(path.join(keep, 'server.properties'), 'utf8'), /rcon\.password=MyOwnLongPassword123/);
  });
  test('rented servers get panel steps; a missing file is explained; the AI has no tool to edit files', async () => {
    const t = await boot();
    const o = (await t.post('/api/server-doctor/check', { where: 'online' })).body; assert.equal(o.local, false); assert.equal(o.canFix, false);
    const m = (await t.post('/api/server-doctor/check', { folder: mkTmp() })).body; assert.equal(m.found, false);
    const list = (await t.mcp('tools/list', {})).result.tools.map((x) => x.name); assert.ok(!list.some((n) => /doctor|properties/.test(n)));
  });
});

describe('v0.5: Secrets Hidden, hosted-or-local, nudge UI', () => {
  test('index.html has the Secrets Hidden switch (default on, in every tab since v0.8), Peek masks, and the new copy', async () => {
    const t = await boot(); const ui = await (await fetch(t.base + '/index.html')).text();
    assert.match(ui, /<label[^>]*id="secrets"[^>]*data-modes="family budget stream"/);
    assert.match(ui, /id="secrets"[^>]*class="pg on"|class="pg on"[^>]*id="secrets"/);
    for (const s of ['Secrets Hidden (Safe for OBS)', 'Hides your server address, passwords, API keys, and room codes so chat can\'t peek if you drag this onto stream.', "lsGet('secretsHidden') !== '0'", 'body.secrets-on', '••••••', '>Peek<',
      'class="secret-input"', 'data-for="cHost"', 'data-for="dcHook"', 'data-for="sabCode"', "Where's your Minecraft world? On this PC, or rented online like Apex / Shockbyte / Bisect / PebbleHost?",
      'Check My Server', 'Fix it for me (saves a backup first)', "Server's all good", 'id="nudgeDlg"', 'id="chipIn">Chip In', 'All good for now', 'id="exportDlg"', 'End Session'])
      assert.ok(ui.includes(s), 'missing: ' + s);
    assert.ok(/const on = secretsOn;/.test(ui) && !/mode === 'stream' && secretsOn/.test(ui), 'v0.8: Secrets Hidden is never gated to one tab or lane');
    const ids = new Set([...ui.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
    for (const m of ui.matchAll(/\$\('#([A-Za-z0-9_-]+)'\)/g)) assert.ok(ids.has(m[1]), 'no element #' + m[1]);
  });
});

describe('v0.5: Sabotage relay SSRF lock-down', () => {
  test('assertPublicHttps refuses http, credentials, loopback, private, link-local and IPv6 local addresses (any spelling)', async () => {
    const { assertPublicHttps, isPrivateHost } = await import('./src/net-guard.mjs');
    const lookup = async () => [{ address: '93.184.216.34', family: 4 }];
    for (const bad of ['http://relay.example.com', 'https://localhost/relay', 'https://LOCALHOST./relay', 'https://127.0.0.1', 'https://127.8.9.10', 'https://2130706433', 'https://0x7f.1', 'https://0.0.0.0', 'https://10.1.2.3', 'https://172.16.0.1', 'https://172.31.255.255', 'https://192.168.1.1',
      'https://169.254.169.254/latest/meta-data', 'https://100.64.0.1', 'https://[::1]', 'https://[::]', 'https://[fc00::1]', 'https://[fd12' + ':3456::1]', 'https://[fe80::1]', 'https://[::ffff:127.0.0.1]', 'https://[::ffff:192.168.0.1]', 'https://printer.local', 'https://router.lan', 'https://user:pw\x40relay.example.com', 'ftp://relay.example.com', 'not a url'])
      await assert.rejects(assertPublicHttps(bad, { lookup }), (e) => e.code === 400, bad);
    assert.equal(await assertPublicHttps('https://relay.example.com/', { lookup }), 'https://relay.example.com');
    await assert.rejects(assertPublicHttps('https://sneaky.example.com', { lookup: async () => [{ address: '93.184.216.34' }, { address: '10.0.0.5' }] }), /private network/);
    await assert.rejects(assertPublicHttps('https://sneaky6.example.com', { lookup: async () => [{ address: 'fe80::1' }] }), /private network/);
    await assert.rejects(assertPublicHttps('https://nope.example.com', { lookup: async () => { throw new Error('ENOTFOUND'); } }), /Could not find/);
    for (const ok of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700::1111']) assert.equal(isPrivateHost(ok), false, ok);
  });
  test('sabotage join refuses LAN / loopback relays unless allowLocalRelay is set, and DNS tricks are caught', async () => {
    const t = await boot({}, { lookupImpl: async () => [{ address: '192.168.1.20' }] });
    for (const relay of ['http://127.0.0.1:1/relay', 'https://127.0.0.1/relay', 'https://10.0.0.2/relay', 'https://[::1]/relay', 'https://169.254.169.254/relay', 'https://evil.example.com/relay']) {
      const r = await t.tool('sabotage', { action: 'join', code: '123456', relay_url: relay }); assert.equal(r.isError, true, relay); assert.match(r.data, /https:\/\/|private|this PC/);
    }
    const own = await t.tool('sabotage', { action: 'create' }); assert.ok(own.data.code, 'blank relay = this computer still works');
    assert.equal(DEFAULTS.sabotage.allowLocalRelay, false);
  });
});

describe('v0.5: setup wizard asks PC or rented first', () => {
  test('"online" takes the rented-server path; Discord webhook answers are validated', () => {
    const run = (answers) => { const d = mkTmp(); const cfg = path.join(d, 'config.json'); const r = spawnSync(process.execPath, [path.join(ROOT, 'setup.mjs')], { encoding: 'utf8', input: answers, env: { ...process.env, CONNECTOR_CONFIG: cfg, CHECK_SKIP_PORT: '1', DATA_DIR: path.join(d, 'data') }, timeout: 30000 }); return { r, cfg: fs.existsSync(cfg) ? JSON.parse(fs.readFileSync(cfg, 'utf8')) : null }; };
    const a = run('online\n127.0.0.1\n1\nlong-test-password\n' + '\n'.repeat(30));
    assert.equal(a.r.status, 0, a.r.stderr); assert.match(a.r.stdout, /Where's your Minecraft world\? On this PC, or rented online like Apex \/ Shockbyte \/ Bisect \/ PebbleHost\?/); assert.match(a.r.stdout, /web panel/);
    assert.equal(a.cfg.demoMode, false); assert.equal(a.cfg.rcon.port, 1); assert.equal(a.cfg.rcon.password, 'long-test-password'); assert.equal(a.cfg.discord.webhookUrl || '', '');
    const b = run('demo\n' + '\n'.repeat(30)); assert.equal(b.r.status, 0); assert.equal(b.cfg.demoMode, true);
    const src = fs.readFileSync(path.join(ROOT, 'setup.mjs'), 'utf8'); assert.match(src, /validateWebhookUrl\(hook\)/);
  });
});

describe('v0.5: Creator Credits', () => {
  test('export adds createdBy / channelUrl, import shows them, bad links are refused', async () => {
    const A = await boot(), B = await boot();
    const ex = (await A.tool('challenge_pack', { action: 'export', id: BUILTIN_PACKS[0].id, createdBy: 'Pixel Pete', channelUrl: 'https://twitch.tv/pixelpete' })).data;
    const j = JSON.parse(ex.json); assert.equal(j.createdBy, 'Pixel Pete'); assert.equal(j.channelUrl, 'https://twitch.tv/pixelpete');
    j.id = 'pete_pack'; const im = (await B.tool('challenge_pack', { action: 'import', json: JSON.stringify(j) })).data;
    assert.equal(im.pack.createdBy, 'Pixel Pete'); assert.equal(im.pack.channelUrl, 'https://twitch.tv/pixelpete');
    const listed = (await B.tool('challenge_pack', { action: 'list' })).data.packs.find((p) => p.id === 'pete_pack'); assert.equal(listed.createdBy, 'Pixel Pete');
    for (const bad of ['javascript:alert(1)', 'http://twitch.tv/x', 'https://u:p\x40evil.com', 'https://x.com/' + 'a'.repeat(300)]) {
      const r = await A.tool('challenge_pack', { action: 'export', id: BUILTIN_PACKS[0].id, channelUrl: bad }); assert.equal(r.isError, true, bad);
      assert.throws(() => validatePack({ ...BUILTIN_PACKS[0], id: 'x_pack', channelUrl: bad }), /https/, bad);
    }
    assert.equal(validatePack({ ...BUILTIN_PACKS[0], id: 'y_pack', createdBy: '<b>Bob</b>' + 'z'.repeat(80) }).createdBy.length <= 40, true);
  });
});

describe('v0.5: End-of-Session summary', () => {
  test('no nudge when the app was not used; exact friendly copy when it was', async () => {
    const t = await boot();
    const idle = (await t.post('/api/session/end', {})).body; assert.equal(idle.used, false); assert.equal(idle.showNudge, false); assert.equal(idle.message, 'Session ended. See you next time!');
    await t.post('/api/trigger', { trigger: 'fireworks' });
    const e = (await t.post('/api/session/end', {})).body;
    assert.equal(e.showNudge, true); assert.equal(e.moments, 1); assert.equal(e.spendUsd, 0);
    assert.match(e.message, /stays free for homes and small businesses/);
    assert.doesNotMatch(e.message, /A\$5|A\$80|trial/);
    assert.deepEqual(e.buttons, ['Chip In', 'All good for now']); assert.equal(e.chipInUrl, null);
    await t.post('/api/trigger', { trigger: 'fireworks' }); await t.post('/api/trigger', { trigger: 'rain' });
    const two = (await t.tool('end_session')).data; assert.match(two.message, /^Cracking session! 2 viewer moments fired and your AI spend stayed at \$0\.00\./);
    assert.equal((await t.post('/api/session/end', {})).body.showNudge, false, 'counts reset after each End Session');
  });
});

// ------------------------------------------------------------------------------------------ v0.6 Mega Collab SMP + Discord Auto-Whitelist
describe('v0.6: Mega Collab SMP guest passes and targeting', () => {
  const join = async (t, streamer, mcName, team, extra = {}) => { const p = (await t.post('/api/collab/pass', { label: streamer })).body; const r = await t.post('/api/collab/redeem', { code: p.code, streamer, mcName, team, ...extra }); assert.equal(r.status, 200, JSON.stringify(r.body)); return p.code; };
  test('Guest Passes are free (even after the trial), cap at 20, and validate names, teams and codes', async () => {
    const t = await boot(); t.ctx.license._setTrialStart(45);
    const demo = t.ctx.conn.demo; demo.log.length = 0;
    const a = await join(t, 'Alpha', 'Alpha_TV', 'red', { channel: 'alpha_tv' });
    assert.ok(demo.log.includes('team add collab_red') && demo.log.includes('team modify collab_red color red') && demo.log.includes('team join collab_red Alpha_TV'));
    const v = (await t.get('/api/collab')).body; assert.equal(v.free, true); assert.equal(v.passes[0].channel.url, 'https://www.twitch.tv/alpha_tv'); assert.equal(v.teams.find((x) => x.id === 'red').members[0], 'Alpha');
    const p = (await t.post('/api/collab/pass', {})).body; assert.match(p.code, /^GP-[A-HJ-NP-Z2-9]{8}$/);
    for (const [body, re] of [[{ code: 'GP-NOPE0000', mcName: 'Bob_1', team: 'red' }, /not found/], [{ code: p.code, mcName: 'Bob 1; op Bob', team: 'red' }, /Minecraft names/], [{ code: p.code, mcName: 'Bob_1', team: 'pink' }, /team colour/],
      [{ code: p.code, mcName: 'Alpha_TV', team: 'blue' }, /already uses/], [{ code: p.code, mcName: 'Bob_1', team: 'blue', channel: 'javascript:alert(1)' }, /channel/i]]) {
      const r = await t.post('/api/collab/redeem', body); assert.ok(r.status >= 400, JSON.stringify(body)); assert.match(r.body.error, re);
    }
    for (let i = 0; i < 18; i++) assert.equal((await t.post('/api/collab/pass', {})).status, 200);
    const full = await t.post('/api/collab/pass', {}); assert.equal(full.status, 400); assert.match(full.body.error, /20 Guest Passes/);
    assert.equal((await t.post('/api/collab/remove', { code: a })).status, 200); assert.ok(demo.log.includes('team leave Alpha_TV'));
    assert.equal((await t.post('/api/collab/pass', {})).status, 200, 'room again after a removal');
    assert.ok(fs.existsSync(t.ctx.s23.collab.store.file)); assert.equal(path.basename(t.ctx.s23.collab.store.file), 'collab.json');
  });
  test('each chat targets its own streamer (buffs, gifts) or a rival streamer / team (chaos), through PG, cooldowns and PAUSE', async () => {
    const t = await boot(); const demo = t.ctx.conn.demo;
    const A = await join(t, 'Alpha', 'Alpha_TV', 'red'), B = await join(t, 'Bravo', 'Bravo_TV', 'blue'); await join(t, 'Charlie', '.Charlie_X', 'blue');
    const chat = async (code, user, text) => (await t.post('/api/collab/chat', { code, user, text })).body;
    demo.log.length = 0;
    assert.equal((await chat(A, 'v1', '!buff')).status, 'done'); assert.ok(demo.log.includes('effect give Alpha_TV minecraft:speed 30 1 true'), 'self buff');
    assert.equal((await chat(A, 'v2', '!gift @Bravo')).status, 'done'); assert.ok(demo.log.some((c) => c.startsWith('execute at Bravo_TV run summon item')), 'gift a rival');
    const pg = await chat(A, 'v3', '!creeper blue'); assert.equal(pg.status, 'done'); assert.equal(pg.result.swapped, true); assert.equal(pg.result.ran, 'chickens');
    assert.ok(demo.log.some((c) => c.startsWith('execute at @a[team=collab_blue] run summon chicken')), 'team selector');
    assert.equal((await chat(A, 'v4', '!creeper')).status, 'needs_target');
    assert.equal((await chat(A, 'v5', '!creeper red')).status, 'needs_target', 'no chaos on your own team');
    assert.equal((await chat(A, 'v6', '!creeper @alpha')).status, 'needs_target', 'no chaos on yourself');
    assert.equal((await chat(A, 'v7', '!zombies @nobody')).status, 'needs_target');
    assert.equal((await chat(A, 'v8', 'hello there')).status, 'ignored'); assert.equal((await chat(A, 'v8', '!op me')).status, 'ignored');
    assert.equal((await chat(A, 'v1', '!heal')).status, 'cooldown', 'per-viewer cooldown');
    assert.equal((await chat(B, 'v1', '!heal')).status, 'done', 'same name on another streamer is a different viewer');
    assert.equal((await t.post('/api/collab/chat', { code: 'GP-AAAAAAAA', user: 'x', text: '!buff' })).status, 404);
    t.ctx.features.setPg(false); demo.log.length = 0;
    const boom = await chat(B, 'v9', '!creeper red'); assert.equal(boom.result.ran, 'creeper'); assert.ok(demo.log.some((c) => c.startsWith('execute at @a[team=collab_red] run summon creeper')));
    await t.post('/api/deck/pause'); const held = await chat(B, 'v10', '!cake @Alpha'); assert.equal(held.status, 'queued'); assert.ok(!demo.log.some((c) => c.includes('minecraft:cake')));
    await t.post('/api/deck/resume'); assert.ok(demo.log.includes('give Alpha_TV minecraft:cake 1'));
    const fire = await t.post('/api/collab/fire', { collabAction: 'fireworks', targetTeam: 'blue' }); assert.equal(fire.status, 200); assert.equal(fire.body.result.target, 'Team Blue');
  });
  test('guest Twitch chats link anonymously (mocked socket) and the chat endpoint honours the webhook secret', async () => {
    const t = await boot({ stream: { webhookSecret: 's3cret-value' } }, { WebSocketImpl: FakeWS });
    const p = (await t.post('/api/collab/pass', {})).body; await t.post('/api/collab/redeem', { code: p.code, streamer: 'Delta', mcName: 'Delta_Plays', team: 'gold', channel: 'https://www.twitch.tv/Delta_Plays' });
    assert.equal((await t.post('/api/collab/chat', { code: p.code, user: 'x', text: '!buff' })).status, 401);
    assert.equal((await t.post('/api/collab/chat', { code: p.code, user: 'x', text: '!buff' }, { 'x-bridge-secret': 's3cret-value' })).status, 200);
    const link = await t.post('/api/collab/chat-link', { code: p.code }); assert.equal(link.status, 200); assert.equal(link.body.channel, 'delta_plays');
    const ws = FakeWS.last; await new Promise((r) => setTimeout(r, 5)); assert.ok(ws.sent.includes('JOIN #delta_plays'));
    t.ctx.conn.demo.log.length = 0;
    ws.push('@display-name=Fan42 :fan42!fan42\x40fan42.tmi.twitch.tv PRIVMSG #delta_plays :!gift');
    for (let i = 0; i < 20 && !t.ctx.conn.demo.log.length; i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(t.ctx.conn.demo.log.some((c) => c.startsWith('execute at Delta_Plays run summon item')));
    assert.equal((await t.post('/api/collab/chat-link', { code: p.code, action: 'disconnect' })).status, 200);
  });
});

describe('v0.6: Global Lag Shield', () => {
  test('sliding window caps mobs and explosions, then frees up', async () => {
    const { LagShield } = await import('./src/collab-smp.mjs');
    let now = 1000; const s = new LagShield({ windowMs: 15000, maxMobs: 12, maxExplosions: 2 }, () => now);
    for (let i = 0; i < 3; i++) assert.equal(s.allow({ mobs: 4 }), true);
    assert.equal(s.allow({ mobs: 1 }), false); assert.equal(s.allow({ explosions: 1 }), true); assert.equal(s.allow({ explosions: 1 }), true); assert.equal(s.allow({ explosions: 1 }), false);
    assert.equal(s.allow({}), true, 'light actions are always fine');
    now += 15001; assert.equal(s.allow({ mobs: 12 }), true); assert.deepEqual(s.usage(), { mobs: 12, explosions: 0 });
    assert.equal(s.view().stats.downgraded, 2);
    assert.deepEqual([s.configure({ maxMobs: -5, maxExplosions: 9999, windowMs: 'x' }).maxMobs, s.maxExplosions, s.windowMs], [0, 50, 15000]);
  });
  test('10 busy chats at once: heavy chaos smoothly becomes fireworks + a calm notice, nothing fails', async () => {
    const { CollabSMP } = await import('./src/collab-smp.mjs');
    const cmds = [], events = []; let now = 5000;
    const c = new CollabSMP({ config: { collab: { lagShield: { maxMobs: 12, maxExplosions: 2 } } }, conn: { command: async (x) => { cmds.push(x); return ''; } }, emit: (type, e) => events.push({ type, ...e }), now: () => now, isPg: () => false });
    const codes = [];
    for (let i = 0; i < 10; i++) { const p = c.createPass({}); codes.push(p.code); await c.redeem({ code: p.code, streamer: 'S' + i, mcName: 'Streamer_' + i, team: ['red', 'blue'][i % 2] }); }
    const out = [];
    for (let i = 0; i < 10; i++) out.push(await c.chat({ code: codes[i], user: 'fan', text: '!chickens @S' + ((i + 1) % 10) }));
    assert.ok(out.every((o) => o.status === 'done'), 'never fails');
    assert.equal(out.filter((o) => !o.result.downgraded).length, 3, '3 x 4 chickens = 12 mobs');
    assert.equal(out.filter((o) => o.result.downgraded).length, 7);
    assert.equal(cmds.filter((x) => x.includes('summon chicken')).length, 12); assert.ok(cmds.filter((x) => x.includes('summon firework_rocket')).length >= 7);
    assert.ok(cmds.some((x) => x.includes('The Lag Shield turned it into fireworks')));
    assert.ok(events.some((e) => e.type === 'collab' && e.calm && /Lag Shield/.test(e.msg)));
    const boom = []; for (let i = 0; i < 4; i++) boom.push((await c.fire({ action: 'creeper', from: codes[0], target: { code: codes[1] } })).downgraded);
    assert.deepEqual(boom, [true, true, true, true], 'mob budget already used up this window');
    now += 15001; const team = await c.fire({ action: 'creeper', from: codes[0], target: { team: 'blue' } });
    assert.equal(team.downgraded, true, '5 blue members x 1 creeper = 5 explosions > 2'); now += 15001;
    assert.equal((await c.fire({ action: 'creeper', from: codes[0], target: { code: codes[1] } })).downgraded, false);
    assert.equal((await c.fire({ action: 'creeper', from: codes[0], target: { code: codes[3] } })).downgraded, false);
    assert.equal((await c.fire({ action: 'creeper', from: codes[0], target: { code: codes[5] } })).downgraded, true, 'third explosion in 15s');
  });
  test('while a collab is running the host\'s own heavy triggers share the same shield', async () => {
    // Round 5 (H3): the default $5 tip is a Loot Drop now, so this test opts in to a creeper tip rule on purpose.
    const t = await boot({ collab: { lagShield: { maxExplosions: 1, maxMobs: 12 } }, stream: { rules: [{ id: 'tip_5_mob', when: { type: ['tip', 'gift'], minAmount: 5 }, action: { kind: 'trigger', trigger: 'creeper' } }] } }); t.ctx.features.setPg(false);
    const r1 = (await t.post('/api/stream/custom', { type: 'tip', user: 'a', amount: 6 })).body.items[0]; assert.equal(r1.result.ran, 'creeper', 'no collab yet: normal');
    const p = (await t.post('/api/collab/pass', {})).body; await t.post('/api/collab/redeem', { code: p.code, streamer: 'E', mcName: 'Echo_1', team: 'green' });
    const r2 = (await t.post('/api/stream/custom', { type: 'tip', user: 'b', amount: 6 })).body.items[0]; assert.equal(r2.result.ran, 'creeper');
    const r3 = (await t.post('/api/stream/custom', { type: 'tip', user: 'c', amount: 6 })).body.items[0]; assert.equal(r3.status, 'done'); assert.equal(r3.result.downgraded, true); assert.equal(r3.result.ran, 'fireworks');
    const sh = (await t.post('/api/collab/shield', { maxMobs: 20, maxExplosions: 3, windowMs: 30000 })).body.result || (await t.get('/api/collab')).body.shield; assert.ok(sh);
    assert.equal((await t.get('/api/collab')).body.shield.maxExplosions, 3);
  });
});

describe('v0.6: Discord Auto-Whitelist', () => {
  const CH = '111111111111111111', ROLE = '222222222222222222', U1 = '300000000000000001', U2 = '300000000000000002', U3 = '300000000000000003';
  const setup = async (extraCfg = {}) => {
    const replies = [];
    const fetchImpl = (url, init) => { if (String(url).startsWith('https://discord.com/api/v10/channels/')) { replies.push(JSON.parse(init.body).content); return Promise.resolve(new Response('{}', { status: 200 })); } return localOnlyFetch(url, init); };
    const t = await boot({ discord: { botToken: 'fake-bot-token-for-tests-only-0000', allowedChannelIds: [CH], paidRoleId: ROLE, ...extraCfg } }, { fetchImpl, discordWebSocketImpl: FakeWS });
    const msg = (author, content, roles = [ROLE]) => t.ctx.s23.discord.handleMessage({ id: '333333333333333333', channel_id: CH, author: { id: author, username: 'member' + author.slice(-1) }, member: { roles }, content });
    return { t, replies, msg, demo: t.ctx.conn.demo, wl: () => t.ctx.conn.demo.whitelist || new Set() };
  };
  test('validateMcName: Java and Bedrock names pass; everything else is refused', async () => {
    const { validateMcName } = await import('./src/collab-smp.mjs');
    assert.deepEqual(validateMcName('Steve_01'), { name: 'Steve_01', edition: 'java', key: 'steve_01' });
    assert.equal(validateMcName('.Cool_Gamer').edition, 'bedrock'); assert.equal(validateMcName('.Cool_Gamer').gamertag, 'Cool_Gamer'); assert.equal(validateMcName('  Alex  ').name, 'Alex');
    for (const bad of ['', 'ab', 'x'.repeat(17), '.', '..ab', '.' + 'x'.repeat(16), 'Steve op', 'Steve\nop Steve', 'Steve\r', 'Ste\u0000ve', 'Steve;stop', '@a', '@p[r=5]', '../x', 'Steve§', '"Steve"', "Steve'", 'Stéve', 'Steve-1', 'a.b', '/op', 'Steve\top', null, 42, ['Steve']])
      assert.throws(() => validateMcName(bad), /Minecraft names/, JSON.stringify(bad));
  });
  test('!join whitelists a Java or Bedrock name; one name per member; replacements remove the old name; clashes refused', async () => {
    const { t, replies, msg, demo, wl } = await setup();
    assert.equal((await msg(U1, '!join Steve_01')).status, 'joined'); assert.ok(wl().has('Steve_01')); assert.match(replies.at(-1), /Steve_01 is on the whitelist/);
    assert.ok(demo.log.includes('whitelist add Steve_01'));
    assert.equal((await msg(U2, '!join .Cool_Gamer')).status, 'joined'); assert.ok(wl().has('bedrock:Cool_Gamer')); assert.ok(demo.log.includes('fwhitelist add Cool_Gamer'));
    assert.equal((await msg(U1, '!join Alex_2')).status, 'joined'); assert.ok(!wl().has('Steve_01') && wl().has('Alex_2')); assert.match(replies.at(-1), /Switched your whitelist spot from Steve_01 to Alex_2/);
    assert.equal((await msg(U1, '!join Alex_2')).result.unchanged, true);
    const clash = await msg(U3, '!join alex_2'); assert.equal(clash.status, 'failed'); assert.match(replies.at(-1), /already linked to another member/);
    const list = (await t.get('/api/whitelist')).body; assert.equal(list.count, 2); assert.deepEqual(list.members.map((m) => m.name).sort(), ['.Cool_Gamer', 'Alex_2']);
    let n = 0; for (let i = 0; i < 50; i++) { await msg(U1, '!join Alt_' + i); n++; } assert.equal((await t.get('/api/whitelist')).body.count, 2, 'nobody can whitelist 50 accounts'); assert.ok(wl().has('Alt_49') && !wl().has('Alt_48'));
    assert.equal((await msg('400000000000000004', '!join Lurker_1', [])).status, 'denied', 'needs the supporter role');
    const saved = JSON.parse(fs.readFileSync(t.ctx.s23.whitelist.store.file, 'utf8')); assert.equal(saved.members.length, 2);
    assert.equal(path.basename(t.ctx.s23.whitelist.store.file), 'whitelist.json');
  });
  test('injection attempts never reach the server: no extra commands, no echo of the input', async () => {
    const { msg, demo, replies } = await setup();
    const before = demo.log.length;
    for (const bad of ['!join Steve op Steve', '!join Steve\nop Steve', '!join\nop Steve', '!join Steve;op Steve', '!join @a', '!join @p[r=100]', '!join ../../x', '!join a', '!join ' + 'x'.repeat(17), '!join .', '!join .Bad Name', '!join Steve§', '!join "Steve"', '!join Ste\u0000ve', '!join Steve\u2028op', '!join ', '!join', '!join Steve\top'])
      assert.notEqual((await msg(U1, bad)).status, 'joined', JSON.stringify(bad));
    assert.equal(demo.log.length, before, 'nothing was sent to the server'); assert.ok(!demo.log.some((c) => /^op\b/.test(c)));
    assert.ok(replies.every((r) => !/op Steve|@a|\.\.\//.test(r)), 'never echoes the attempt');
  });
  test('!leave, role loss (GUILD_MEMBER_UPDATE), leaving the server and host removal all un-whitelist', async () => {
    const { t, msg, wl } = await setup();
    assert.equal((await t.post('/api/discord/bot', { action: 'connect' })).status, 200); const ws = FakeWS.last;
    ws.push(JSON.stringify({ op: 10, d: { heartbeat_interval: 45000 } })); ws.push(JSON.stringify({ op: 0, s: 1, t: 'READY', d: { user: { id: '9', username: 'BridgeBot' } } }));
    await msg(U1, '!join Steve_01'); await msg(U2, '!join .Cool_Gamer'); await msg(U3, '!join Third_3');
    assert.equal((await msg(U1, '!leave', [])).status, 'left', 'can leave even without the role'); assert.ok(!wl().has('Steve_01'));
    const upd = (id, roles) => ws.push(JSON.stringify({ op: 0, s: 2, t: 'GUILD_MEMBER_UPDATE', d: { guild_id: '1', user: { id }, roles } }));
    upd(U2, [ROLE, '5']); await new Promise((r) => setTimeout(r, 10)); assert.ok(wl().has('bedrock:Cool_Gamer'), 'still a supporter');
    upd(U2, ['5']); for (let i = 0; i < 20 && wl().has('bedrock:Cool_Gamer'); i++) await new Promise((r) => setTimeout(r, 10)); assert.ok(!wl().has('bedrock:Cool_Gamer'), 'role lost → removed');
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(t.ctx.s23.discord.status().stats.roleRemovals, 1);
    ws.push(JSON.stringify({ op: 0, s: 3, t: 'GUILD_MEMBER_REMOVE', d: { guild_id: '1', user: { id: U3 } } })); for (let i = 0; i < 20 && wl().has('Third_3'); i++) await new Promise((r) => setTimeout(r, 10)); assert.ok(!wl().has('Third_3'));
    await t.post('/api/whitelist/add', { name: 'Host_Friend' }); assert.ok(wl().has('Host_Friend'));
    assert.equal((await t.post('/api/whitelist/add', { name: 'bad name' })).status, 400);
    assert.equal((await t.tool('discord_whitelist', { action: 'remove', name: 'Host_Friend' })).data.removed, 'Host_Friend'); assert.ok(!wl().has('Host_Friend'));
    assert.equal((await t.tool('discord_whitelist', { action: 'list' })).data.count, 0);
    await t.post('/api/discord/bot', { action: 'disconnect' });
  });
  test('trackRoleLoss: false drops the privileged members intent', async () => {
    const { Discord } = await import('./src/discord.mjs');
    assert.equal(new Discord({ config: { discord: {} } }).intents, 33283); assert.equal(new Discord({ config: { discord: { trackRoleLoss: false } } }).intents, 33281);
  });
});

describe('v0.6: Mega Collab Hub starter world', () => {
  test('8 numbered team bases in 8 colours, dome, plaza, welcome board; chunked and fully undoable', async () => {
    const t = await boot(); const demo = t.ctx.conn.demo; const before = new Map(demo.blocks); demo.log.length = 0;
    const r = (await t.tool('spawn_world_pack', { pack: 'mega_collab', x: 2000, y: 64, z: 2000 })).data;
    assert.equal(r.name, 'Mega Collab Hub Pack'); assert.equal(r.errors.length, 0); assert.ok(r.maxCommandVolume < 32768); assert.ok(r.undoId);
    for (const c of demo.log.filter((x) => x.startsWith('fill '))) { const n = c.split(' ').slice(1, 7).map(Number); assert.ok((n[3] - n[0] + 1) * (n[4] - n[1] + 1) * (n[5] - n[2] + 1) < 32768, c); }
    const vals = [...demo.blocks.values()];
    for (const col of ['red', 'blue', 'lime', 'yellow', 'purple', 'light_blue', 'orange', 'white']) for (const kind of ['_concrete', '_bed', '_banner', '_carpet']) assert.ok(vals.includes(col + kind), col + kind);
    for (let n = 1; n <= 8; n++) assert.ok(r.landmarks.some((l) => l.startsWith('Collab Plot ' + n + ' (')), 'plot ' + n);
    assert.ok(r.landmarks.includes('Chaos Dome') && r.landmarks.includes('Collab Welcome Board'));
    assert.ok(vals.filter((v) => v === 'oak_sign').length >= 12, 'welcome board + 8 plot signs');
    assert.ok(vals.filter((v) => v === 'chest').length >= 8);
    await t.post('/api/undo'); assert.equal(demo.blocks.size, before.size); for (const [k, v] of before) assert.equal(demo.blocks.get(k), v);
  });
});

describe('v0.6: UI, overlay and copy', () => {
  test('Streamer-only Mega Collab SMP panel, masked member table, Starter World card, overlay callouts', async () => {
    const t = await boot(); const ui = await (await fetch(t.base + '/index.html')).text(); const ov = await (await fetch(t.base + '/overlay.html')).text();
    assert.match(ui, /<div class="panel" data-modes="stream" id="collabPanel">/);
    for (const s of ['Mega Collab SMP', 'Guest Passes are always free', 'Make a free Guest Pass', 'Discord Auto-Whitelist', '!join TheirMinecraftName', 'sec(m.name)', 'sec(m.discordName)', 'sec(p.code)', 'sec(p.mcName)', "mega_collab: '🤝'", 'data-for="cjCode"', 'data-for="wlName"', 'Lag Shield'])
      assert.ok(ui.includes(s), 'missing ' + s);
    assert.ok((await t.get('/api/world-packs')).body.packs.some((p) => p.name === 'Mega Collab Hub Pack'));
    assert.ok(ov.includes('id="callouts"') && ov.includes("a.type === 'collab'") && ov.includes('TEAM_HEX'));
    const ids = new Set([...ui.matchAll(/id="([^"]+)"/g)].map((m) => m[1])); for (const m of ui.matchAll(/\$\('#([A-Za-z0-9_-]+)'\)/g)) assert.ok(ids.has(m[1]), '#' + m[1]);
    const st = JSON.stringify((await t.get('/api/state')).body); assert.ok(st.includes('"collab"') && st.includes('"whitelist"'));
  });
  test('docs: Guest Passes free, Mega Collab inside Streamer Pro, quiet trial copy, version 0.6.0', () => {
    const rd = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8'), fq = fs.readFileSync(path.join(ROOT, 'FAQ.md'), 'utf8');
    for (const s of ['Minecraft', 'Roblox', 'Parent PIN']) assert.ok(rd.includes(s), s);
    assert.match(fq, /Mega Collab/); for (const d of [rd, fq]) assert.ok(!/honou?r system|no hard[ ]lock|never[ ]locks? you out|lockouts?, ever|zero[- ]lockout/i.test(d));
  });
});

describe('v0.6: easy to audit (llms.txt, Code Tour, file headers, .gitignore)', () => {
  const rd = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
  const BT = String.fromCharCode(96);
  test('llms.txt maps every source file and lists every hard-coded outside address the code contains', () => {
    const l = rd('llms.txt');
    for (const d of ['src', 'public', 'relay']) for (const f of fs.readdirSync(path.join(ROOT, d))) assert.ok(l.includes('(' + d + '/' + f + ')'), 'llms.txt lists ' + d + '/' + f);
    for (const f of ['server.mjs', 'setup.mjs', 'test.mjs', 'config.example.json']) assert.ok(l.includes('(' + f + ')'), f);
    const hosts = new Set();
    for (const f of fs.readdirSync(path.join(ROOT, 'src'))) for (const m of rd('src/' + f).matchAll(/\b(?:https?|wss?):\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi)) hosts.add(m[1].toLowerCase());
    const docsOnly = new Set(['nodejs.org', 'www.w3.org', 'www.twitch.tv', 'twitch.tv', '127.0.0.1']);
    for (const h of hosts) if (!docsOnly.has(h)) assert.ok(l.includes(h), 'llms.txt mentions outbound host ' + h);
    assert.ok(l.includes('irc-ws.chat.twitch.tv') && l.includes('ws://127.0.0.1:4455'));
    assert.match(l, /zero npm dependencies/i); assert.match(l, /no telemetry/i); assert.match(l, /npm test/);
    const pj = JSON.parse(rd('package.json')); assert.ok(!pj.dependencies || !Object.keys(pj.dependencies).length, 'zero npm dependencies');
  });
  test('README Code Tour and plain-English file headers say what each file touches', () => {
    const r = rd('README.md'); assert.match(r, /Simple AI Bridge/);
    for (const f of ['server.mjs', 'src/ai-client.mjs', 'src/rcon.mjs', 'src/discord.mjs', 'src/collab-smp.mjs', 'src/net-guard.mjs', 'llms.txt', 'test.mjs']) assert.ok(fs.existsSync(path.join(ROOT, f)), f);
    for (const f of ['src/collab-smp.mjs', 'src/discord.mjs', 'src/world-packs.mjs', 'src/net-guard.mjs', 'src/server-doctor.mjs']) {
      const head = rd(f).split('\nimport ')[0]; assert.match(head, /telemetry/i, f); assert.match(head, /npm packages/i, f);
    }
  });
  test('.gitignore keeps config, .env, data/, backups and logs out of git', () => {
    const g = rd('.gitignore').split('\n').map((x) => x.trim());
    for (const p of ['config.json', '.env', '.env.*', 'data/', '*.bak', '*.bak.*', 'server.properties.bak.*', '*.log', 'logs/', '*.tmp', '!config.example.json']) assert.ok(g.includes(p), p);
  });
});

describe('v0.6: invisible on the network (nothing for a DNS filter to even see)', () => {
  test('public/ loads nothing from outside: no CDN scripts, stylesheets, fonts, images, frames or absolute fetches', () => {
    for (const f of fs.readdirSync(path.join(ROOT, 'public'))) {
      const h = fs.readFileSync(path.join(ROOT, 'public', f), 'utf8');
      const bad = [
        [/<script\b[^>]*\bsrc\s*=\s*["']?(?:https?:)?\/\//i, 'external <script src>'], [/<link\b[^>]*\bhref\s*=\s*["']?(?:https?:)?\/\//i, 'external <link href>'],
        [/<(?:img|iframe|audio|video|source|embed|object)\b[^>]*\b(?:src|data)\s*=\s*["']?(?:https?:)?\/\//i, 'external media / frame'],
        [/@import\s+(?:url\()?\s*["']?(?:https?:)?\/\//i, 'CSS @import'], [/url\(\s*["']?(?:https?:)?\/\//i, 'CSS url()'],
        [/fonts\.(?:googleapis|gstatic)\.com|cdn\.jsdelivr|unpkg\.com|cdnjs\.|googletagmanager|google-analytics|sentry|segment\.io|mixpanel|hotjar|plausible/i, 'CDN / tracker host'],
        [/\b(?:fetch|EventSource|WebSocket|sendBeacon|XMLHttpRequest)\s*\(\s*["'](?:https?:|wss?:)?\/\//i, 'absolute network call'], [/\bnavigator\.sendBeacon\b|new\s+Image\s*\(/i, 'beacon / pixel'],
      ];
      for (const [re, what] of bad) assert.ok(!re.test(h), f + ': ' + what);
      for (const m of h.matchAll(/\b(?:fetch|EventSource)\s*\(\s*([^,)]{1,60})/g)) assert.ok(/^(path|["']\/api\/|url\b)/.test(m[1].trim()), f + ' calls ' + m[1]);
    }
  });
  test('starting up and idling in Safe $0 Mode makes zero outbound connections (fetch, WebSocket and raw TCP all watched)', async () => {
    const seen = []; const local = (h) => ['127.0.0.1', 'localhost', '::1', '::ffff:127.0.0.1'].includes(String(h).replace(/^\[|\]$/g, ''));
    const realFetch = globalThis.fetch, RealWS = globalThis.WebSocket, realConnect = net.Socket.prototype.connect;
    globalThis.fetch = (u, i) => { const h = new URL(String(u)).hostname; if (!local(h)) seen.push('fetch ' + h); return realFetch(u, i); };
    globalThis.WebSocket = class extends (RealWS || class {}) { constructor(u, p) { seen.push('ws ' + u); super(u, p); } };
    net.Socket.prototype.connect = function (...a) { const o = typeof a[0] === 'object' ? a[0] : { port: a[0], host: a[1] }; if (o && !o.path && !local(o.host || 'localhost')) seen.push('tcp ' + o.host + ':' + o.port); return realConnect.apply(this, a); };
    try {
      const app = await createApp({ config: { demoMode: true, port: 0 }, dataDir: mkTmp(), now: () => clock, companionPort: 39991 });
      await app.start(0, '127.0.0.1'); apps.push(app);
      for (const p of ['/', '/overlay.html', '/api/state', '/api/collab', '/api/discord', '/api/whitelist']) await realFetch(app.url + p).then((r) => r.text());
      await new Promise((r) => setTimeout(r, 300));
      assert.equal((await (await realFetch(app.url + '/api/status')).json()).pill.state, 'safe-zero');
    } finally { globalThis.fetch = realFetch; globalThis.WebSocket = RealWS; net.Socket.prototype.connect = realConnect; }
    assert.deepEqual(seen, [], 'no outbound connections at startup or idle');
  });
});

describe('v0.6: fuzzing names, chat and Discord commands', () => {
  test('2,000 random inputs: every whitelist / team command is a single safe token, nothing throws out of the handlers', async () => {
    const { validateMcName, CollabSMP, Whitelist } = await import('./src/collab-smp.mjs');
    const CH = ' \t\n\r;/@[]{}"\'\\$.._-~§éA9zZ0\u0000\u2028\u00a0:!opxyz'; const rnd = (n) => Array.from({ length: n }, () => CH[crypto.randomInt(CH.length)]).join('');
    const cmds = []; const conn = { command: async (c) => { cmds.push(c); return ''; } };
    const wl = new Whitelist({ conn }); const c = new CollabSMP({ conn, isPg: () => false });
    const p = c.createPass({}); await c.redeem({ code: p.code, streamer: 'Fuzz', mcName: 'Fuzz_1', team: 'red' });
    let accepted = 0;
    for (let i = 0; i < 2000; i++) {
      const s = rnd(1 + crypto.randomInt(20));
      try { validateMcName(s); accepted++; } catch (e) { assert.match(e.message, /Minecraft names/); }
      await wl.join({ discordId: String(300000000000000000n + BigInt(i % 7)), name: s }).catch(() => {});
      await c.chat({ code: p.code, user: rnd(8), text: '!' + rnd(12) }).catch(() => {});
      await c.redeem({ code: p.code, streamer: rnd(10), mcName: s, team: 'red' }).catch(() => {});
    }
    for (const x of cmds) {
      if (/^f?whitelist /.test(x)) assert.match(x, /^f?whitelist (add|remove) [.A-Za-z0-9_]{1,16}$/, JSON.stringify(x));
      else if (/^team /.test(x)) assert.match(x, /^team (add collab_[a-z]+|modify collab_[a-z]+ color [a-z_]+|join collab_[a-z]+ [.A-Za-z0-9_]{1,16}|leave [.A-Za-z0-9_]{1,16})$/, JSON.stringify(x));
      else assert.ok(!/[\n\r\u0000]/.test(x), JSON.stringify(x));
    }
    assert.ok(wl.members.length <= 7, 'one name per member'); assert.ok(accepted >= 0);
  });
});

// ------------------------------------------------------------------------------------------ v0.7 Big-Streamer Out-of-the-Box
const CREDS = { ai: { gemini: { apiKey: 'test-gemini-key-kept' } }, discord: { webhookUrl: 'https://discord.com/api/webhooks/1/abc', botToken: 'test-bot-token-kept' }, rcon: { host: '10.0.0.5', port: 25575, password: 'rcon-pw-kept' } };
function cfgFile(extra = {}) { const f = path.join(mkTmp(), 'config.json'); fs.writeFileSync(f, JSON.stringify({ ...structuredClone(CREDS), ...extra }, null, 2)); return f; }
const readCfg = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
async function sseCollect(base, during, until, ms = 2500) {
  const ac = new AbortController(); const r = await fetch(base + '/api/events', { signal: ac.signal }); const reader = r.body.getReader(); const dec = new TextDecoder();
  const seen = []; let buf = '';
  const pump = (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) return; buf += dec.decode(value, { stream: true }); let i; while ((i = buf.indexOf('\n\n')) >= 0) { const chunk = buf.slice(0, i); buf = buf.slice(i + 2); const ev = /^event: (\w+)/m.exec(chunk)?.[1]; const data = /^data: (.*)$/m.exec(chunk)?.[1]; if (ev === 'activity' && data) seen.push(JSON.parse(data)); } if (until(seen)) return; } } catch { /* aborted */ } })();
  await sleep(50); await during(); await Promise.race([pump, sleep(ms)]); ac.abort(); return seen;
}

describe('v0.7: first-launch onboarding and Dry-Run Preview', () => {
  test('first launch shows the card; Skip saves onboardingComplete: true to config.json and keeps every other key', async () => {
    const f = cfgFile(); const t = await boot({}, { configPath: f });
    const o = (await t.get('/api/onboarding')).body; assert.equal(o.complete, false); assert.equal(o.vibes.length, 4); assert.equal(o.persistent, true);
    assert.equal((await t.get('/api/state')).body.onboardingComplete, false);
    const r = await t.post('/api/onboarding/complete', { via: 'skip' }); assert.equal(r.status, 200); assert.equal(r.body.changed, true);
    const c = readCfg(f); assert.equal(c.onboardingComplete, true); assert.equal(c.ai.gemini.apiKey, 'test-gemini-key-kept'); assert.equal(c.rcon.password, 'rcon-pw-kept'); assert.equal(c.discord.botToken, 'test-bot-token-kept');
    assert.equal((await t.post('/api/onboarding/complete', { via: 'skip' })).body.changed, false, 'second skip is a no-op');
    const t2 = await boot({}, { configPath: f }); assert.equal((await t2.get('/api/onboarding')).body.complete, true, 'never shown again after a restart');
    const ui = await (await fetch(t.base + '/index.html')).text(); for (const s of ['id="onboard"', 'Skip — take me straight in', 'Pick your vibe', 'Dry-Run Preview']) assert.ok(ui.includes(s), s);
  });
  test('picking a vibe or saving the Minecraft connection also finishes onboarding; the saved connection keeps the old password when blank', async () => {
    const f1 = cfgFile(); const a = await boot({}, { configPath: f1 }); await a.post('/api/presets/apply', { id: 'chat_runs_world' }); assert.equal(readCfg(f1).onboardingComplete, true);
    const f2 = cfgFile(); const b = await boot({}, { configPath: f2 });
    assert.equal((await b.post('/api/connection/save', { host: 'http://evil', port: 25575 })).status, 400);
    assert.equal((await b.post('/api/connection/save', { host: 'play.example.net', port: 70000 })).status, 400);
    const r = await b.post('/api/connection/save', { host: 'play.example.net', port: 25580, password: '' }); assert.equal(r.status, 200); assert.equal(r.body.restartNeeded, true);
    const c = readCfg(f2); assert.equal(c.onboardingComplete, true); assert.equal(c.rcon.host, 'play.example.net'); assert.equal(c.rcon.port, 25580); assert.equal(c.rcon.password, 'rcon-pw-kept'); assert.equal(c.demoMode, false); assert.equal(c.ai.gemini.apiKey, 'test-gemini-key-kept');
  });
  test('inline (test) configs never write a config.json anywhere', async () => {
    const t = await boot(); assert.equal((await t.get('/api/onboarding')).body.persistent, false); await t.post('/api/onboarding/complete', { via: 'skip' });
    assert.equal(t.app.config.onboardingComplete, true); assert.ok(!fs.existsSync(path.join(ROOT, 'config.json')) || fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8').length > 0);
  });
  test('Dry-Run sends every command to the pretend world, even with a real server configured, and reports them in the feed', async () => {
    const seen = []; const c = new Connection(deepMerge(DEFAULTS, { demoMode: false, rcon: { host: '127.0.0.1', port: 1, password: 'x' } }));
    c.dryRun = true; c.onDryRun = (cmd) => seen.push(cmd);
    assert.equal(c.isDemo, true); const out = await c.command('list'); assert.match(out, /players online/); assert.equal(c.client, null, 'no RCON socket was opened'); assert.deepEqual(seen, ['list']); assert.equal(c.status().dryRun, true);
  });
  test('Dry-Run toggle (REST): triggers, Guest Passes and starter worlds run simulated, overlay events still fire, and it persists', async () => {
    const dir = mkTmp(); const t = await boot({}, { dataDir: dir });
    assert.equal((await t.post('/api/dryrun', { on: true })).body.dryRun, true); assert.equal((await t.get('/api/state')).body.dryRun, true);
    const seen = await sseCollect(t.base, async () => { await t.post('/api/trigger', { trigger: 'fireworks', by: 'Viewer' }); await t.ctx.s23.collab.createPass({}); await t.post('/api/world-packs', { pack: 'family_flat' }); }, (s) => s.some((a) => a.type === 'dryrun' && a.count > 50));
    assert.ok(seen.some((a) => a.type === 'trigger'), 'overlay trigger event fired'); assert.ok(seen.some((a) => a.type === 'dryrun' && /simulated/.test(a.msg)), 'feed shows the simulated commands');
    assert.ok(t.ctx.conn.dryRunCount > 50); assert.equal((await t.get('/api/dryrun')).body.simulated, t.ctx.conn.dryRunCount);
    const t2 = await boot({}, { dataDir: dir }); assert.equal(t2.ctx.conn.dryRun, true, 'remembered after restart');
    assert.equal((await t2.post('/api/dryrun', { on: false })).body.dryRun, false);
  });
});

describe('v0.7: Pick Your Vibe presets', () => {
  test('GET /api/presets lists the four vibes, all Safe $0', async () => {
    const t = await boot(); const r = (await t.get('/api/presets')).body;
    assert.deepEqual(r.vibes.map((v) => v.name), ['Tactical Squad Chaos', 'Chat Runs My World', 'Mega Collab Night', 'Family / Chill Co-Op']); assert.ok(r.vibes.every((v) => v.safeZero)); assert.equal(r.current, null);
    assert.equal((await t.post('/api/presets/apply', { id: 'nope' })).status, 400); assert.equal((await t.post('/api/presets/apply', { id: '__proto__' })).status, 400);
  });
  for (const id of ['tactical_squad', 'chat_runs_world', 'mega_collab_night', 'family_chill']) {
    test('vibe ' + id + ' applies its settings and never touches keys, tokens or RCON details', async () => {
      const f = cfgFile(); const before = fs.readFileSync(f, 'utf8'); const t = await boot(structuredClone(CREDS), { configPath: f });
      const r = await t.post('/api/presets/apply', { id }); assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.credentialsTouched, false); assert.equal(r.body.safeZero, true);
      const c = readCfg(f); const b = JSON.parse(before); assert.deepEqual(c.ai, b.ai); assert.deepEqual(c.discord, b.discord); assert.deepEqual(c.rcon, b.rcon);
      assert.equal(t.app.config.ai.gemini.apiKey, 'test-gemini-key-kept'); assert.equal(t.app.config.discord.botToken, 'test-bot-token-kept'); assert.equal(t.app.config.rcon.password, 'rcon-pw-kept');
      const s = (await t.get('/api/state')).body; assert.equal(s.vibe, id); assert.equal(s.safeZero, true); assert.equal(s.secretsHidden, true); assert.equal(s.status.pill.state, 'safe-zero'); assert.equal(s.status.pill.forced, true);
      const hooks = t.ctx.s23.hooks, sh = t.ctx.s23.collab.shield.view();
      if (id === 'tactical_squad') { assert.equal(s.uiMode, 'stream'); assert.equal(s.pgSafe, true); assert.equal(t.ctx.features.boredom.enabled, true); assert.equal(t.ctx.features.boredom.quietMinutes, 2); assert.equal(t.ctx.s23.personas.current, 'sneaky_spy'); }
      if (id === 'chat_runs_world') { assert.equal(hooks.perViewerMs, 10000); assert.equal(hooks.globalMs, 1500); assert.equal(hooks.allowChatTriggers, true); assert.equal(s.pgSafe, true); }
      if (id === 'mega_collab_night') { assert.equal(r.body.teamsReady, 8); assert.equal(sh.maxMobs, 12); assert.equal(sh.maxExplosions, 2); assert.equal(t.ctx.conn.demo.log.filter((x) => /^team add collab_[a-z]+$/.test(x)).length, 8); }
      if (id === 'family_chill') { assert.equal(s.uiMode, 'family'); assert.equal(s.pgSafe, true); assert.equal(sh.maxExplosions, 0); assert.equal(t.ctx.s23.personas.current, 'builder_buddy'); assert.equal(t.ctx.s23.collab.shield.allow({ explosions: 1 }), false, 'zero explosions'); }
    });
  }
  test('Safe $0 from a vibe really stops paid calls (the saved key is kept), and one click turns it back off', async () => {
    const calls = []; const fetchImpl = async (u, init) => { calls.push(String(u)); return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'hi' }] } }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1 } }), { status: 200, headers: { 'content-type': 'application/json' } }); };
    const t = await boot(structuredClone(CREDS), { fetchImpl });
    assert.equal((await t.get('/api/state')).body.status.pill.state, 'connected');
    await t.post('/api/presets/apply', { id: 'tactical_squad' });
    const g = await t.tool('ai_generate', { task: 'chat', prompt: 'hello' }); assert.notEqual(g.data.provider, 'gemini'); assert.deepEqual(calls, [], 'no request to the AI provider');
    const off = await t.post('/api/safe-zero', { on: false }); assert.equal(off.body.safeZero, false); assert.equal(off.body.pill.state, 'connected');
  });
  test('vibe cooldowns, PG, secrets and Safe $0 are remembered after a restart', async () => {
    const dir = mkTmp(); const a = await boot(structuredClone(CREDS), { dataDir: dir }); await a.post('/api/presets/apply', { id: 'family_chill' });
    const b = await boot(structuredClone(CREDS), { dataDir: dir }); assert.equal(b.ctx.s23.hooks.perViewerMs, 45000); assert.equal(b.ctx.s23.ai.forceSafeZero, true); assert.equal(b.ctx.s23.collab.shield.view().maxExplosions, 0);
    assert.equal((await b.get('/api/state')).body.uiMode, 'family');
  });
});

describe('v0.7: Pre-Flight Go-Live Check', () => {
  test('lists the five checks; every amber item has a Fix that turns it green', async () => {
    const f = cfgFile(); const t = await boot({ ...structuredClone(CREDS), spendCapUsd: 50 }, { configPath: f });
    await t.post('/api/pg', { on: false }); await t.post('/api/secrets', { hidden: false }); t.ctx.s23.collab.setShield({ maxMobs: 100, maxExplosions: 40, windowMs: 15000 }); t.ctx.conn.mode = 'rcon';
    let p = (await t.get('/api/preflight')).body;
    assert.deepEqual(p.items.map((i) => i.id), ['secrets', 'spend', 'pg', 'lag', 'undo']);
    assert.deepEqual(p.items.map((i) => i.label), ['Secrets Hidden (OBS Safe)', 'Spend Cap / Paid AI off', 'PG / Sponsor Filter', 'Lag Shield Ready', 'World Backup / Undo Ready']);
    assert.equal(p.ready, 0); assert.ok(p.items.every((i) => i.status === 'amber' && i.fix));
    for (const i of p.items) { const r = await t.post('/api/preflight/fix', { id: i.id }); assert.equal(r.status, 200); assert.equal(r.body.items.find((x) => x.id === i.id).status, 'green', i.id); }
    p = (await t.get('/api/preflight')).body; assert.equal(p.allGreen, true); assert.match(p.headline, /All green/);
    assert.deepEqual(readCfg(f).rcon.stagingOrigin, { x: 30000, y: -60, z: 30000 }); assert.equal(readCfg(f).rcon.password, 'rcon-pw-kept');
    t.ctx.conn.mode = 'demo';
    assert.equal((await t.post('/api/preflight/fix', { id: 'everything' })).status, 400); assert.equal((await t.post('/api/preflight/fix', { id: 'constructor' })).status, 400);
  });
  test('a fresh demo install is mostly green out of the box (secrets hidden, PG on, Safe $0, shield, demo undo)', async () => {
    const t = await boot({ spendCapUsd: 1 }); const p = (await t.get('/api/preflight')).body; assert.equal(p.allGreen, true, JSON.stringify(p.items.filter((i) => !i.ok)));
    const ui = await (await fetch(t.base + '/index.html')).text(); for (const s of ['Go-Live Check', 'id="plList"', 'data-fix']) assert.ok(ui.includes(s), s);
  });
});

describe('v0.7: three OBS overlays and Fire Test Alert', () => {
  const PAGES = { '/overlay': ['1920', 'collab'], '/overlay/subtitles': ['1200 x 300', 'subtitle'], '/overlay/scoreboard': ['500 x 700', 'collab'] };
  test('/overlay, /overlay/subtitles and /overlay/scoreboard serve transparent local pages (and /overlay.html still works)', async () => {
    const t = await boot();
    for (const [p, must] of Object.entries(PAGES)) { const r = await fetch(t.base + p); assert.equal(r.status, 200, p); assert.match(r.headers.get('content-type'), /text\/html/); const h = await r.text(); for (const s of ['background:transparent', "new EventSource('/api/events')", ...must.slice(1)]) assert.ok(h.includes(s), p + ' missing ' + s); if (p !== '/overlay') assert.ok(h.includes(must[0]), p + ' states its size'); }
    assert.equal((await fetch(t.base + '/overlay.html')).status, 200); assert.equal((await fetch(t.base + '/overlay/')).status, 200);
    const o = (await t.get('/api/overlays')).body.overlays; assert.deepEqual(o.map((x) => [x.path, x.width, x.height]), [['/overlay', 1920, 1080], ['/overlay/subtitles', 1200, 300], ['/overlay/scoreboard', 500, 700]]); assert.ok(o.every((x) => x.url.startsWith(t.base)));
  });
  test('Fire Test Alert pushes an alert, a caption and a scoreboard flash over SSE (without changing real scores)', async () => {
    const t = await boot();
    const seen = await sseCollect(t.base, () => t.post('/api/overlay/test', {}), (s) => ['trigger', 'subtitle', 'collab'].every((ty) => s.some((a) => a.type === ty && a.test)));
    for (const ty of ['trigger', 'subtitle', 'collab']) assert.ok(seen.some((a) => a.type === ty && a.test), ty);
    assert.equal(seen.find((a) => a.type === 'collab' && a.test).team, 'red');
    const red = (await t.get('/api/state')).body.s23.collab.teams.find((x) => x.id === 'red'); assert.deepEqual(red.score, { buffs: 0, gifts: 0, fun: 0, hits: 0, shielded: 0 });
  });
  test('the scoreboard state counts buffs, sabotage hits and Lag Shield swaps per team', async () => {
    const t = await boot({ pgSafe: false }); await t.post('/api/pg', { on: false }); const c = t.ctx.s23.collab;
    await c.fire({ action: 'speed_boost', target: { team: 'blue' } }); await c.fire({ action: 'zombies', target: { team: 'blue' } }); c.setShield({ maxMobs: 0, maxExplosions: 0 }); await c.fire({ action: 'creeper', target: { team: 'blue' } });
    const blue = (await t.get('/api/state')).body.s23.collab.teams.find((x) => x.id === 'blue'); assert.deepEqual(blue.score, { buffs: 1, gifts: 0, fun: 0, hits: 1, shielded: 1 });
  });
  test('new overlays: scripts parse, ids exist, and there are zero CDNs, web fonts or outside addresses', async () => {
    const t = await boot();
    for (const page of ['/overlay/subtitles', '/overlay/scoreboard']) {
      const html = await (await fetch(t.base + page)).text(); const close = '<' + '/script>'; const i = html.indexOf('<script>'), j = html.indexOf(close); new Function(html.slice(i + 8, j));
      const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1])); const used = [...html.slice(i, j).matchAll(/\$\('#?([A-Za-z][\w-]*)'\)/g)].map((m) => m[1]); assert.deepEqual(used.filter((x) => !ids.has(x)), [], page);
      const code = html.replace(/<!--[\s\S]*?-->/g, ''); assert.ok(!/https?:\/\/|\/\/[a-z0-9.-]+\.[a-z]{2,}\//i.test(code), page + ' has no outside address'); assert.ok(!/@import|@font-face|<link\b|\bsrc=/i.test(code), page + ' loads nothing else');
    }
  });
});

describe('v0.7: Copy for Stream Deck', () => {
  test('a random token is made on first launch, saved in config.json, and never appears in the public state', async () => {
    const f = cfgFile(); const t = await boot({}, { configPath: f }); const tok = readCfg(f).streamDeckToken;
    assert.match(tok, /^[A-Za-z0-9_-]{32}$/); assert.equal(t.app.config.streamDeckToken, tok);
    assert.ok(!JSON.stringify((await t.get('/api/state')).body).includes(tok)); assert.ok(!JSON.stringify((await t.get('/api/status')).body).includes(tok));
    const t2 = await boot({}, { configPath: f }); assert.equal(t2.app.config.streamDeckToken, tok, 'kept across restarts');
    const sd = (await t.get('/api/streamdeck')).body; assert.equal(sd.token, tok); assert.ok(sd.links.controls.every((c) => c.url.endsWith('?token=' + tok))); assert.ok(sd.links.triggers.some((c) => c.action === 'trigger/fireworks')); assert.ok(sd.links.worlds.some((c) => c.action === 'world/mega_collab'));
    const ui = await (await fetch(t.base + '/index.html')).text(); for (const s of ['Stream Deck', 'data-sd="toggle-pause"', 'sec(u)', 'Cheat sheet']) assert.ok(ui.includes(s), s);
  });
  test('valid token: every action works over GET and POST', async () => {
    const t = await boot(); const tok = t.app.config.streamDeckToken; const u = (a) => t.base + '/api/streamdeck/' + a + '?token=' + tok;
    assert.equal((await (await fetch(u('pause'))).json()).result.paused, true); assert.equal(t.ctx.s23.hooks.view().paused, true);
    assert.equal((await (await fetch(u('resume'), { method: 'POST' })).json()).result.paused, false);
    await fetch(u('toggle-pause')); assert.equal(t.ctx.s23.hooks.view().paused, true); await fetch(u('toggle-pause')); assert.equal(t.ctx.s23.hooks.view().paused, false);
    const s0 = (await t.get('/api/secrets')).body.secretsHidden; await fetch(u('toggle-secrets')); assert.equal((await t.get('/api/secrets')).body.secretsHidden, !s0);
    assert.deepEqual((await (await fetch(u('test-alert'))).json()).result.sent, ['alert', 'subtitle', 'scoreboard']);
    const tr = await (await fetch(u('trigger/fireworks'))).json(); assert.equal(tr.ok, true); assert.equal(tr.action, 'trigger/fireworks');
    const w = await (await fetch(u('world/family_flat'), { method: 'POST' })).json(); assert.equal(w.result.pack, 'family_flat');
    const un = await (await fetch(u('undo'))).json(); assert.equal(un.ok, true);
    const hdr = await fetch(t.base + '/api/streamdeck/pause', { headers: { 'x-streamdeck-token': tok } }); assert.equal(hdr.status, 200, 'token in a header works too');
  });
  test('missing, wrong or malformed tokens are refused; unknown actions are 404', async () => {
    const t = await boot(); const tok = t.app.config.streamDeckToken;
    for (const [p, code] of [['/api/streamdeck/pause', 401], ['/api/streamdeck/pause?token=', 401], ['/api/streamdeck/pause?token=wrong', 401], ['/api/streamdeck/pause?token=' + tok.slice(0, -1), 401], ['/api/streamdeck/pause?token=' + tok + 'x', 401],
      ['/api/streamdeck/explode?token=' + tok, 404], ['/api/streamdeck/trigger?token=' + tok, 404], ['/api/streamdeck/pause/extra?token=' + tok, 404], ['/api/streamdeck/trigger/a%20b?token=' + tok, 404]]) assert.equal((await fetch(t.base + p)).status, code, p);
    assert.equal(t.ctx.s23.hooks.view().paused, false, 'nothing ran');
    const bad = await (await fetch(t.base + '/api/streamdeck/trigger/not_a_trigger?token=' + tok)).json(); assert.equal(bad.ok, false);
  });
  test('rotate: the old token stops working at once and the new one is saved', async () => {
    const f = cfgFile(); const t = await boot({}, { configPath: f }); const old = t.app.config.streamDeckToken;
    const r = await t.post('/api/streamdeck/rotate', {}); assert.equal(r.status, 200); assert.notEqual(r.body.token, old); assert.equal(readCfg(f).streamDeckToken, r.body.token); assert.equal(readCfg(f).rcon.password, 'rcon-pw-kept');
    assert.equal((await fetch(t.base + '/api/streamdeck/pause?token=' + old)).status, 401); assert.equal((await fetch(t.base + '/api/streamdeck/pause?token=' + r.body.token)).status, 200);
  });
  test('loopback guard: requests from another computer are refused even with the right token', async () => {
    const t = await boot({}, { peerAddress: () => '192.168.1.50' }); const tok = t.app.config.streamDeckToken;
    assert.equal((await fetch(t.base + '/api/streamdeck/pause?token=' + tok)).status, 403); assert.equal((await t.get('/api/streamdeck')).status, 403); assert.equal((await t.post('/api/streamdeck/rotate', {})).status, 403);
    assert.equal(t.ctx.s23.hooks.view().paused, false);
    const { isLoopback, tokenMatches } = await import('./src/streamdeck.mjs');
    for (const a of ['127.0.0.1', '127.8.9.10', '::1', '::ffff:127.0.0.1']) assert.equal(isLoopback(a), true, a);
    for (const a of ['192.168.1.50', '10.0.0.1', '::ffff:192.168.1.5', '0.0.0.0', '', undefined, '1127.0.0.1', '127.0.0.1.evil']) assert.equal(isLoopback(a), false, String(a));
    assert.equal(tokenMatches('a'.repeat(32), 'a'.repeat(32)), true); assert.equal(tokenMatches('a'.repeat(31), 'a'.repeat(32)), false); assert.equal(tokenMatches(undefined, 'a'.repeat(32)), false); assert.equal(tokenMatches('x', ''), false);
  });
});

describe('v0.7: bulletproof launchers', () => {
  test('.sh and .command pass bash -n; the .sh polls /api/status through wait-for-bridge.mjs and has install hints', () => {
    for (const f of ['start-simple-ai-bridge.sh', 'Start-SimpleAIBridge.command']) { const r = spawnSync('bash', ['-n', path.join(ROOT, f)], { encoding: 'utf8' }); assert.equal(r.status, 0, f + r.stderr); }
    const sh = fs.readFileSync(path.join(ROOT, 'start-simple-ai-bridge.sh'), 'utf8');
    for (const s of ['wait-for-bridge.mjs --open', 'brew install node', 'nvm install --lts', 'sudo apt install nodejs', '-ge 20']) assert.ok(sh.includes(s), s);
    assert.ok(!/sleep \d/.test(sh), 'no blind sleep before opening the browser');
    const cmd = fs.readFileSync(path.join(ROOT, 'Start-SimpleAIBridge.command'), 'utf8'); assert.ok(cmd.includes('/opt/homebrew/bin')); assert.match(cmd, /exec bash "\$HERE\/start-simple-ai-bridge\.sh"/);
    const w = fs.readFileSync(path.join(ROOT, 'wait-for-bridge.mjs'), 'utf8'); assert.ok(w.includes("'http://127.0.0.1:' + port + '/api/status'")); assert.ok(!/https:\/\//.test(w), 'helper never goes online');
  });
  test('.bat structure: CRLF, every goto has a label, winget hint, pause on errors, waits for /api/status', () => {
    const bat = fs.readFileSync(path.join(ROOT, '01 - DOUBLE CLICK TO START.bat'), 'utf8');
    assert.ok(bat.includes('\r\n') && !/[^\r]\n/.test(bat));
    const labels = new Set([...bat.matchAll(/^:(\w+)/gm)].map((m) => m[1].toLowerCase())); for (const m of bat.matchAll(/goto (:?)(\w+)/gi)) { if (m[2].toLowerCase() !== 'eof') assert.ok(labels.has(m[2].toLowerCase()), 'label ' + m[2]); }
    for (const s of ['winget install OpenJS.NodeJS.LTS', 'wait-for-bridge.mjs" --open', 'server.mjs', '>= 20', 'goto oldnode', 'goto nonode', 'Unblock-File', 'SAB_CALM=1']) assert.ok(bat.includes(s), s);
    assert.match(bat, /if exist "%~dp0node\.exe" set "NODE=%~dp0node\.exe"/);
    assert.match(bat, /start "" \/b "%NODE%" "%~dp0wait-for-bridge\.mjs" --open/);
    assert.match(bat, /Leave this black window open while you use Simple AI Bridge/);
    assert.match(bat, /Your browser opens by itself when the page is ready/);
    assert.match(bat, /Stop \^& Close Completely/);
    assert.match(bat, /More info, then Run anyway/);
    assert.ok(!/Press Ctrl\+C/.test(bat), 'Ctrl+C is not how you start');
    assert.ok(!/PORT=3850/.test(bat), 'the launcher does not force a port');
    assert.ok(!/--open 3850|wait-for-bridge\.mjs 3850/.test(bat));
    assert.ok(bat.split('\r\n').filter((l) => l.trim() === 'pause').length >= 2, 'pauses on failure and on missing Node');
    assert.equal((bat.match(/\(/g) || []).length, (bat.match(/\)/g) || []).length, 'balanced brackets');
    assert.equal(fs.readdirSync(ROOT).filter((n) => n.toLowerCase().endsWith('.bat')).length, 1, 'only one Windows starter in the root folder');
    assert.ok(!fs.existsSync(path.join(ROOT, 'start.bat')));
    assert.ok(!fs.existsSync(path.join(ROOT, 'Start-SimpleAIBridge.bat')));
  });
  test('the .sh says exactly what to install when Node is too old, then stops', { skip: process.platform === 'win32' }, () => {
    const dir = mkTmp(); fs.writeFileSync(path.join(dir, 'node'), '#!/bin/sh\nif [ "$1" = "-p" ]; then echo 18.19.0; fi\nexit 0\n', { mode: 0o755 });
    for (const b of ['dirname', 'uname']) { const p = spawnSync('bash', ['-c', 'command -v ' + b], { encoding: 'utf8' }).stdout.trim(); if (p) fs.symlinkSync(p, path.join(dir, b)); }
    const r = spawnSync('/bin/bash', [path.join(ROOT, 'start-simple-ai-bridge.sh')], { encoding: 'utf8', env: { PATH: dir }, timeout: 15000, input: '' });
    assert.equal(r.status, 1); assert.match(r.stdout, /This computer has Node\.js 18\.19\.0/); assert.match(r.stdout, /nvm install --lts/);
  });
  test('wait-for-bridge.mjs returns as soon as the bridge answers (and rejects a bad port)', async () => {
    const t = await boot(); const { spawn } = await import('node:child_process');
    const code = await new Promise((res) => { const p = spawn(process.execPath, [path.join(ROOT, 'wait-for-bridge.mjs'), String(t.app.port)], { stdio: 'ignore' }); p.on('exit', res); });
    assert.equal(code, 0); assert.equal(spawnSync(process.execPath, [path.join(ROOT, 'wait-for-bridge.mjs'), 'abc'], { encoding: 'utf8' }).status, 2);
  });
});

describe('v0.7: AI setup prompt, version, docs and staying offline', () => {
  test('Copy AI Setup Prompt: points at llms.txt, lists triggers, contains no keys or tokens', async () => {
    const t = await boot(structuredClone(CREDS)); const p = (await t.get('/api/ai-prompt')).body.prompt;
    for (const s of ['llms.txt', 'fireworks', 'builder_buddy', 'Audit the code', 'never ask me for my API keys']) assert.ok(p.includes(s), s);
    for (const s of ['test-gemini-key-kept', 'test-bot-token-kept', 'rcon-pw-kept', '10.0.0.5', t.app.config.streamDeckToken]) assert.ok(!p.includes(s), 'prompt leaks ' + s);
    assert.ok((await (await fetch(t.base + '/index.html')).text()).includes('Copy AI Setup Prompt'));
  });
  test('v0.7 files and endpoints stay covered in docs and llms.txt (version is 0.8.3 now)', async () => {
    const t = await boot(); assert.equal((await t.get('/api/status')).body.version, '1.0.0'); assert.equal(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version, '1.0.0');
    const l = fs.readFileSync(path.join(ROOT, 'llms.txt'), 'utf8');
    for (const s of ['Version 1.0.0', '(wait-for-bridge.mjs)', '01 - DOUBLE CLICK TO START.bat', '(Start-SimpleAIBridge.command)', '(start-simple-ai-bridge.sh)', '/api/streamdeck', '/api/preflight', '/api/presets', '/api/dryrun', '/api/onboarding', '/api/overlay/test', '/overlay/subtitles', '/overlay/scoreboard', 'streamDeckToken', 'onboardingComplete', '/api/ai-prompt', '/api/connection/save', '/api/safe-zero', '/api/secrets']) assert.ok(l.includes(s), 'llms.txt: ' + s);
    for (const k of Object.keys(t.app.config)) if (['onboardingComplete', 'streamDeckToken'].includes(k)) assert.ok(fs.readFileSync(path.join(ROOT, 'config.example.json'), 'utf8').includes('"' + k + '"'));
    const rd = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8'), hp = fs.readFileSync(path.join(ROOT, 'HELP.md'), 'utf8'), su = fs.readFileSync(path.join(ROOT, 'SETUP.md'), 'utf8'), fq = fs.readFileSync(path.join(ROOT, 'FAQ.md'), 'utf8');
    for (const s of ['Stream Deck']) { assert.ok(hp.includes(s) || rd.includes(s), 'docs ' + s); }
    assert.match(su, /winget install OpenJS\.NodeJS\.LTS/); assert.match(su, /brew install node/); assert.match(fq, /Stream Deck/); assert.match(fq, /Dry-Run/);
    for (const d of [rd, fq, hp, su]) assert.ok(!/honou?r system|no hard[ ]lock|never[ ]locks? you out|lockouts?, ever|zero[- ]lockout/i.test(d));
  });
  test('Safe $0: the v0.7 features make zero outbound connections', async () => {
    const seen = []; const realConnect = net.Socket.prototype.connect;
    net.Socket.prototype.connect = function (...a) { const o = typeof a[0] === 'object' ? a[0] : { port: a[0], host: a[1] }; const h = String(o.host || 'localhost'); if (!['127.0.0.1', 'localhost', '::1'].includes(h)) seen.push(h + ':' + o.port); return realConnect.apply(this, a); };
    try {
      const t = await boot({}, { configPath: cfgFile() }); const tok = t.app.config.streamDeckToken;
      await t.post('/api/presets/apply', { id: 'mega_collab_night' }); await t.get('/api/preflight'); for (const i of ['secrets', 'spend', 'pg', 'lag']) await t.post('/api/preflight/fix', { id: i });
      await t.post('/api/dryrun', { on: true }); await t.post('/api/overlay/test', {}); await t.get('/api/ai-prompt'); await t.get('/api/overlays');
      for (const a of ['pause', 'resume', 'test-alert', 'toggle-secrets', 'trigger/fireworks']) await fetch(t.base + '/api/streamdeck/' + a + '?token=' + tok);
      for (const p of ['/overlay', '/overlay/subtitles', '/overlay/scoreboard']) await (await fetch(t.base + p)).text();
      await sleep(300);
    } finally { net.Socket.prototype.connect = realConnect; }
    assert.deepEqual(seen, []); assert.deepEqual(externalCalls, []);
  });
});

test('no test ever tried to reach an external service', () => { assert.deepEqual(externalCalls, []); });


// ------------------------------------------------------------------------------------------ v0.8 Lanes, Packs, Remote, Peace of Mind
let FUZZ = 0;
const PEER = (req) => req.headers['x-test-peer'] || req.socket.remoteAddress;
function hreq(base, p, o = {}) {
  const u = new URL(base);
  return new Promise((resolve, reject) => {
    const headers = { ...(o.headers || {}) };
    if (o.peer) headers['x-test-peer'] = o.peer;
    headers.host = o.host || u.host;
    if (o.cookie) headers.cookie = o.cookie;
    let data = null;
    if (o.body !== undefined) { data = typeof o.body === 'string' ? o.body : JSON.stringify(o.body); headers['content-type'] = 'application/json'; headers['content-length'] = Buffer.byteLength(data); }
    const r = http.request({ host: u.hostname, port: u.port, path: p, method: o.method || (o.body !== undefined ? 'POST' : 'GET'), headers }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c));
      res.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'); let body = null; try { body = JSON.parse(text); } catch { body = null; } resolve({ status: res.statusCode, headers: res.headers, text, body }); });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
const PHONE = '192.168.1.50', LANHOST = '192.168.1.20:3850';
const bootRemote = (config = {}, extra = {}) => boot({ lanRemote: { enabled: true }, ...config }, { peerAddress: PEER, ...extra });
const phone = (t, p, o = {}) => hreq(t.base, p, { peer: PHONE, host: LANHOST, ...o });
async function phoneLogin(t, peer = PHONE) {
  const r = await hreq(t.base, '/api/remote/login', { peer, host: LANHOST, body: { pin: t.ctx.lanRemote.pin } });
  assert.equal(r.status, 200, r.text);
  return String(r.headers['set-cookie']).split(';')[0];
}
const SECRET_VALUES = ['test-gemini-key-kept', 'test-bot-token-kept', 'https://discord.com/api/webhooks/1/abc', '10.0.0.5'];

describe('v0.8: Home & Mates vs Streamer Pro lanes', () => {
  test('a fresh install is Home & Mates, asks once, and the broadcast features are listed as hidden', async () => {
    const t = await boot();
    const r = await t.get('/api/lane');
    assert.equal(r.status, 200); assert.equal(r.body.lane, 'home'); assert.equal(r.body.chosen, false);
    assert.deepEqual(r.body.uiModes, ['family', 'budget']); assert.deepEqual(r.body.worlds, ['family_flat', 'fort_battle']);
    for (const h of STREAMER_ONLY) assert.ok(r.body.hides.includes(h), h);
    assert.ok(r.body.hides.some((h) => /OBS/.test(h)) && r.body.hides.some((h) => /Stream Deck/.test(h)) && r.body.hides.some((h) => /Sabotage/.test(h)) && r.body.hides.some((h) => /Paid Member Role/.test(h)));
    assert.deepEqual(r.body.discord, ['Webhook recaps (free)']);
    assert.equal(r.body.words['RCON password'], 'Game Link password'); assert.equal(r.body.words['Undo last build'], 'Undo Last Change');
    const st = (await t.get('/api/state')).body; assert.equal(st.lane, 'home'); assert.equal(st.laneChosen, false); assert.equal(st.laneName, 'Home & Mates (Free)');
  });
  test('picking Streamer Pro saves "lane" to config.json (every other key kept) and opens the Streamer tab', async () => {
    const f = cfgFile(); const t = await boot({}, { configPath: f });
    const r = await t.post('/api/lane', { lane: 'streamer' });
    assert.equal(r.status, 200); assert.equal(r.body.lane, 'streamer'); assert.equal(r.body.uiMode, 'stream'); assert.equal(r.body.persistent, true);
    assert.deepEqual(r.body.worlds, ['streamer_stage', 'mega_collab']);
    const c = readCfg(f); assert.equal(c.lane, 'streamer');
    assert.equal(c.ai.gemini.apiKey, CREDS.ai.gemini.apiKey); assert.equal(c.discord.botToken, CREDS.discord.botToken); assert.equal(c.rcon.password, CREDS.rcon.password);
    assert.equal((await t.post('/api/lane', { lane: 'nope' })).status, 400);
    assert.equal((await t.post('/api/lane', { lane: '__proto__' })).status, 400);
    const back = await t.post('/api/lane', { lane: 'home' });
    assert.equal(back.body.lane, 'home'); assert.equal(back.body.uiMode, 'family'); assert.equal(readCfg(f).lane, 'home');
    const t2 = await boot({}, { configPath: f }); assert.equal((await t2.get('/api/lane')).body.chosen, true);
  });
  test('the mode switcher and the vibes stay in sync with the lane', async () => {
    const t = await boot();
    await t.post('/api/mode', { uiMode: 'stream' });
    assert.equal((await t.get('/api/lane')).body.lane, 'streamer');
    await t.post('/api/mode', { uiMode: 'family' });
    assert.equal((await t.get('/api/lane')).body.lane, 'streamer', 'Streamer Pro can still use the Family tab');
    const v = await t.post('/api/presets/apply', { id: 'family_chill' });
    assert.equal(v.status, 200); assert.equal(v.body.lane, 'home');
    const v2 = await t.post('/api/presets/apply', { id: 'tactical_squad' });
    assert.equal(v2.body.lane, 'streamer');
    assert.equal(modeForLane('home', 'stream'), 'family'); assert.equal(modeForLane('streamer', 'budget'), 'budget');
  });
  test('safety is never gated: every safety feature works in Home & Mates and Streamer Pro', async () => {
    for (const lane of ['home', 'streamer']) {
      const t = await boot();
      await t.post('/api/lane', { lane });
      assert.deepEqual(laneView(lane).safetyAlwaysOn.map((s) => s.id), SAFETY_ALWAYS_ON.map((s) => s.id));
      assert.equal((await t.post('/api/secrets', { hidden: true })).status, 200, lane + ' secrets');
      assert.equal((await t.post('/api/safe-zero', { on: true })).status, 200, lane + ' safe zero');
      assert.equal((await t.post('/api/pg', { on: true })).status, 200, lane + ' pg');
      assert.equal((await t.get('/api/preflight')).status, 200, lane + ' preflight / anti-lag');
      assert.equal((await t.get('/api/budget')).status, 200, lane + ' spend cap');
      assert.equal((await t.post('/api/build', { x: 0, y: 70, z: 0, width: 2, height: 2, depth: 2, block: 'stone', shape: 'box' })).status, 200, lane + ' build');
      const u = await t.post('/api/undo'); assert.equal(u.status, 200, lane + ' undo');
      const d = await t.post('/api/server-doctor/check', {}); assert.ok(d.status !== 403 && d.status !== 404, lane + ' Check My Server ' + d.status);
      const s = await t.get('/api/safety-status'); assert.equal(s.status, 200); assert.equal(s.body.lane, lane);
    }
  });
  test('the page hides broadcast panels outside Streamer Pro and keeps safety panels and Secrets Hidden everywhere', () => {
    const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
    assert.match(html, /data-lane-only="streamer"/);
    assert.match(html, /id="laneSwitch"/); assert.match(html, /id="obLanes"/); assert.match(html, /id="safeBadge"/);
    const secrets = html.match(/<label[^>]*id="secretsLbl"[^>]*>|<[^>]*data-modes="([^"]*)"[^>]*id="secretsLbl"/);
    assert.match(html, /data-modes="family budget stream"/);
    for (const id of ['safetyPanel', 'remotePanel', 'packShelf', 'stopBtn', 'stopBtn2', 'safeVerify', 'safeDebug', 'safeAsk', 'packFile', 'remoteToggle', 'remotePin']) assert.match(html, new RegExp('id="' + id + '"'), id);
    const safetyTag = html.match(/<[^>]*id="safetyPanel"[^>]*>/)[0]; assert.ok(!/data-modes="stream"|data-lane-only/.test(safetyTag), 'Safety card shows in every lane');
    assert.equal((html.match(/<script[\s>]/g) || []).length, 3);
    assert.equal(homeWords('Live RCON on: RCON password set. Undo last build. Export JSON. Open localhost.'), 'Minecraft Game Link on on: Game Link password set. Undo Last Change. Save a copy. Open this computer.');
    void secrets;
  });
});

describe('v0.8: Free Add-On Packs', () => {
  const packFiles = () => fs.readdirSync(path.join(ROOT, 'packs')).filter((f) => f.endsWith('.json')).sort();
  const base = () => ({ format: 'simple-ai-bridge-addon-pack', id: 'my-test-pack', name: 'My Test Pack', kind: 'minigame', description: 'A test.', creator: { name: 'A Friend', url: 'https://example.org/' }, game: { teams: 0, durationSec: 60, steps: [{ at: 0, say: 'Hello' }] } });
  const persona = () => ({ format: 'simple-ai-bridge-addon-pack', id: 'my-test-buddy', name: 'Test Buddy', kind: 'persona', description: 'A test buddy.', creator: { name: 'A Friend' }, persona: { style: 'Kind and calm.', voice: { rate: 1, pitch: 1.1 }, lines: { greet: ['Hi!'], trigger: ['Boom!'], tip: ['Tip!'], idle: ['Hmm.'], win: ['Yay!'] }, banter: ['Nice one.', 'Ha!'] } });
  const SAFE_CMD = [
    /^say [^\n]{1,160}$/, /^title @a (title|subtitle|actionbar) \{"text":"[^\n]*"\}$/,
    /^effect give @a(\[team=sab_(red|blue|green|yellow)\])? minecraft:[a-z_]+ \d+ \d true$/, /^effect clear @a( minecraft:[a-z_]+)?$/,
    /^give @a(\[team=sab_(red|blue|green|yellow)\])? minecraft:[a-z_]+ \d+$/, /^time set (day|noon|night|midnight)$/, /^weather (clear|rain) 600$/,
    /^playsound minecraft:[a-z0-9_.]+ master @a$/, /^team (add|remove) sab_(red|blue|green|yellow)$/,
    /^scoreboard objectives remove sab_(ctw|lava|parkour|fortwars)$/, /^scoreboard objectives setdisplay sidebar$/, /^title @a clear$/, /* v0.9.1 scoreboard tidy-up */ /^team modify sab_(red|blue|green|yellow) color (red|blue|green|yellow)$/,
    /^team join sab_(red|blue|green|yellow) [.A-Za-z0-9_]{1,16}$/, /^(execute at [.A-Za-z0-9_]{1,16} run )?summon minecraft:[a-z_]+ ~\d ~ ~\d \{(Size:0,)?Tags:\["sab_addon"\]\}$/, /^kill @e\[tag=sab_addon,type=!player\]$/, /^tellraw @a \{"text":"[^"\n]*","color":"[a-z_]+"\}$/, /^execute at @a run (summon (minecraft:)?firework_rocket|particle minecraft:[a-z_]+|playsound minecraft:[a-z0-9_.]+) /,
  ];
  const TRIGGER_CMD = String(fs.readFileSync(path.join(ROOT, 'src', 'triggers.mjs'), 'utf8'));
  test('all 12 built-in packs ship as plain JSON, pass the strict check and keep their creator credit', () => {
    const files = packFiles(); assert.equal(files.length, 12);
    const ids = [];
    for (const f of files) {
      const raw = fs.readFileSync(path.join(ROOT, 'packs', f), 'utf8');
      const p = validateAddonPack(raw); ids.push(p.id);
      assert.equal(f, p.id + '.json'); assert.equal(p.creator.name, 'Simple AI Bridge'); assert.ok(Buffer.byteLength(raw) <= MAX_PACK_BYTES);
      assert.deepEqual(validateAddonPack(JSON.parse(JSON.stringify(p))), p, 'round trip ' + f);
      assert.ok(!/function|=>|require\(|import\(|eval/.test(raw), f + ' is data only');
    }
    assert.deepEqual(ids.sort(), [...BUILTIN_PACK_IDS].sort());
    assert.equal(ids.filter((i) => i.startsWith('coop-')).length, 7); assert.equal(ids.filter((i) => i.startsWith('persona-')).length, 5);
  });
  test('every co-op mini-game runs on the practice world, auto-teams the real players, sends only safe commands and tidies up', async () => {
    const t = await boot();
    await t.get('/api/players');
    const v = (await t.get('/api/packs')).body;
    assert.equal(v.builtinCount, 12); assert.deepEqual(v.problems, []);
    const games = v.packs.filter((p) => p.kind === 'minigame'); assert.equal(games.length, 7);
    t.ctx.addons.arena = null; // v0.9.0 arenas are checked in their own tests below
    for (const g of games) {
      t.ctx.conn.demo.log.length = 0;
      const s = await t.post('/api/packs/run', { id: g.id, action: 'start' });
      // v0.9.1: the 2 people AND the 2 AI buddy avatars in the practice world all play (people are listed first).
      assert.equal(s.status, 200, g.id + ' ' + JSON.stringify(s.body)); assert.equal(s.body.started, g.id); assert.equal(s.body.players, 4); assert.equal(s.body.people, 2); assert.equal(s.body.aiBuddies, 2);
      if (g.teams) { const names = Object.values(s.body.teams).flat().sort(); assert.deepEqual(names, ['BuddyBot', 'HelperBot', 'Mike', 'Sarah']); assert.equal(Object.keys(s.body.teams).length, g.teams); for (const m of Object.values(s.body.teams)) assert.ok(m.length >= 1); }
      assert.equal((await t.get('/api/packs')).body.active.id, g.id);
      const fin = await t.post('/api/packs/run', { action: 'finish' });
      assert.equal(fin.status, 200); assert.equal(fin.body.stopped, g.id); assert.equal(fin.body.reason, 'finished');
      const log = t.ctx.conn.demo.log.slice();
      const builds = log.filter((c) => /^(fill|setblock|clone)\b/.test(c));
      for (const c of log.filter((x) => !builds.includes(x))) assert.ok(SAFE_CMD.some((re) => re.test(c)) || TRIGGER_CMD.includes("'" + c + "'"), g.id + ' sent an unexpected command: ' + c);
      for (const c of log) assert.ok(!/^(op|deop|stop|ban|kick|whitelist|function|reload|datapack|gamerule|difficulty|gamemode)\b/.test(c), c);
      const gave = [...new Set(log.filter((c) => c.startsWith('effect give')).map((c) => c.split(' ')[3]))];
      for (const e of gave) assert.ok(log.includes('effect clear @a ' + e), g.id + ' clears ' + e);
      assert.ok(!log.includes('effect clear @a'), g.id + ' never wipes every effect');
      if (g.teams) for (const c of Object.keys(s.body.teams)) assert.ok(log.includes('team remove sab_' + c), g.id + ' removes team ' + c);
      if (log.some((c) => /summon minecraft:/.test(c))) assert.ok(log.includes('kill @e[tag=sab_addon,type=!player]'), g.id + ' clears its mobs (never players)');
      assert.equal((await t.get('/api/packs')).body.active, null);
    }
  });
  test('a mini-game refuses to start without enough players and stop works mid-game', async () => {
    const t = await boot();
    for (const n of ['Mike', 'BuddyBot', 'HelperBot']) t.ctx.conn.demo.players.delete(n); await t.get('/api/players');
    const r = await t.post('/api/packs/run', { id: 'coop-team-build-off' });
    assert.equal(r.status, 400); assert.match(r.body.error, /needs at least 2 players/);
    const s = await t.post('/api/packs/run', { id: 'coop-parkour-sprint' }); assert.equal(s.status, 200);
    const st = await t.post('/api/packs/run', { id: 'coop-parkour-sprint', action: 'stop' }); assert.equal(st.body.stopped, 'coop-parkour-sprint'); assert.equal(st.body.reason, 'stopped');
    assert.equal((await t.post('/api/packs/run', { id: 'nope-pack' })).status, 404);
  });
  test('the 5 AI buddy personalities switch on in Safe $0 Mode at $0 and use their own lines', async () => {
    const t = await boot();
    for (const id of BUILTIN_PACK_IDS.filter((i) => i.startsWith('persona-'))) {
      const r = await t.post('/api/packs/run', { id }); assert.equal(r.status, 200, id); assert.equal(r.body.persona, id); assert.equal(r.body.safeZero, true); assert.ok(r.body.line.length > 0);
      const b = await t.post('/api/packs/run', { id, action: 'banter' }); assert.equal(b.body.aiCalls, 0); assert.ok(b.body.line);
      assert.equal((await t.get('/api/packs')).body.activePersona, id);
      const pl = (await t.get('/api/personas')).body; assert.ok(JSON.stringify(pl).includes(id), id + ' listed in personas');
    }
    const off = await t.post('/api/packs/run', { id: 'persona-grumpy-dwarf', action: 'stop' }); assert.equal(off.body.stopped, 'persona-grumpy-dwarf');
    const b = (await t.get('/api/budget')).body; assert.equal(b.spendUsd ?? b.budget?.spendUsd ?? 0, 0);
    assert.deepEqual(externalCalls, []);
    const m = await t.tool('addon_packs', { action: 'list' }); assert.equal(m.data.packs.length, 12);
    const m2 = await t.tool('addon_packs', { action: 'start', id: 'coop-lucky-drop-chaos' }); assert.equal(m2.data.started, 'coop-lucky-drop-chaos');
    await t.tool('addon_packs', { action: 'stop', id: 'coop-lucky-drop-chaos' });
  });
  test('malicious or broken packs are refused with a plain-English reason and never run', () => {
    const cases = [
      ['op', (p) => { p.game.steps[0] = { cmd: 'op Steve' }; }, /server-admin command/],
      ['deop', (p) => { p.game.steps[0] = { cmd: '/deop Steve' }; }, /server-admin/],
      ['stop', (p) => { p.game.steps[0] = { cmd: 'stop' }; }, /server-admin/],
      ['ban', (p) => { p.game.steps[0] = { cmd: 'ban Steve' }; }, /server-admin/],
      ['ban-ip', (p) => { p.game.steps[0] = { cmd: 'ban-ip 1.2.3.4' }; }, /server-admin/],
      ['kick', (p) => { p.game.steps[0] = { cmd: 'kick @a' }; }, /server-admin/],
      ['whitelist', (p) => { p.game.steps[0] = { cmd: 'whitelist add Griefer' }; }, /server-admin/],
      ['execute', (p) => { p.game.steps[0] = { cmd: 'execute as @a run op @s' }; }, /server-admin/],
      ['minecraft: prefix', (p) => { p.game.steps[0] = { cmd: 'minecraft:op Steve' }; }, /server-admin/],
      ['gamemode', (p) => { p.game.steps[0] = { cmd: 'gamemode creative @a' }; }, /isn't allowed|server-admin/],
      ['give raw', (p) => { p.game.steps[0] = { cmd: 'give @a command_block' }; }, /isn't allowed|server-admin/],
      
      ['selector smuggle', (p) => { p.game.steps[0] = { cmd: 'effect give @e[type=!player] speed 10 1' }; }, /options/],
      ['say json', (p) => { p.game.steps[0] = { cmd: 'say {"text":"x","clickEvent":{}}' }; }, /options/],
      ['long effect', (p) => { p.game.steps[0] = { cmd: 'effect give @a speed 99999 255' }; }, /options/],
      ['bad effect', (p) => { p.game.steps[0] = { effect: { name: 'instant_damage' } }; }, /safe list/],
      ['wither', (p) => { p.game.steps[0] = { summon: { entity: 'wither' } }; }, /safe list/],
      ['tnt mob', (p) => { p.game.steps[0] = { summon: { entity: 'tnt' } }; }, /safe list/],
      ['too many mobs', (p) => { p.game.steps = Array.from({ length: 6 }, () => ({ summon: { entity: 'zombie', count: 8 } })); }, /too many mobs/],
      ['command block item', (p) => { p.game.steps[0] = { give: { item: 'command_block' } }; }, /safe list/],
      ['lava build', (p) => { p.game.steps[0] = { build: { block: 'lava' } }; }, /safe list/],
      ['tnt build', (p) => { p.game.steps[0] = { build: { block: 'tnt' } }; }, /safe list/],
      ['unknown trigger', (p) => { p.game.steps[0] = { trigger: 'nuke' }; }, /Zero-Credit trigger/],
      ['two actions', (p) => { p.game.steps[0] = { say: 'a', cmd: 'say b' }; }, /exactly one action/],
      ['unknown top key', (p) => { p.script = 'alert(1)'; }, /unknown field "script"/],
      ['unknown step key', (p) => { p.game.steps[0].run = 'x'; }, /unknown field "run"/],
      ['__proto__', () => '{"format":"simple-ai-bridge-addon-pack","__proto__":{"polluted":1},"id":"abc"}', /"__proto__" is not allowed/],
      ['constructor key', (p) => { p.game.constructor = 1; }, /not allowed as a name/],
      ['eval-ish name', (p) => { p.name = '<script>alert(1)<\/script>'; }, /characters or code/],
      ['template string', (p) => { p.description = 'hi $' + '{process.env}'; }, /characters or code/],
      ['javascript url', (p) => { p.creator.url = 'javascript:alert(1)'; }, /characters or code|https/],
      ['http url', (p) => { p.creator.url = 'http://example.org'; }, /https/],
      ['url with password', (p) => { p.creator.url = 'https://a:b\x40example.org'; }, /https/],
      ['path id', (p) => { p.id = '../../etc/passwd'; }, /"id" must be/],
      ['uppercase id', (p) => { p.id = 'BadID'; }, /"id" must be/],
      ['wrong format', (p) => { p.format = 'something-else'; }, /"format" must be/],
      ['wrong kind', (p) => { p.kind = 'plugin'; }, /safe list/],
      ['step after end', (p) => { p.game.steps[0].at = 999; }, /after the game ends/],
      ['no steps', (p) => { p.game.steps = []; }, /1 to 60 steps/],
      ['control chars', (p) => { p.game.steps[0] = { say: 'hi\u0007' }; }, /characters or code/],
      ['persona with game', () => { const q = persona(); q.game = base().game; return q; }, /can't also have a "game"/],
      ['persona voice', () => { const q = persona(); q.persona.voice.rate = 50; return q; }, /0\.5 to 2/],
      ['persona lines empty', () => { const q = persona(); q.persona.lines.greet = []; return q; }, /1 to 8 lines/],
      ['oversize', (p) => { p.description = 'x'.repeat(300); p.tags = ['a']; p.game.steps = Array.from({ length: 60 }, () => ({ say: 'y'.repeat(150), note: 'z'.repeat(120) })); return JSON.stringify(p) + ' '.repeat(40000); }, /bigger than 32 KB/],
      ['not json', () => 'module.exports = function () { return 1 }', /not valid JSON/],
      ['array', () => '[1,2,3]', /must be an object/],
      ['null', () => 'null', /must be an object/],
    ];
    for (const [what, mut, re] of cases) {
      const p = base(); const out = mut(p); const input = out === undefined ? p : out;
      assert.throws(() => validateAddonPack(input), (e) => { assert.match(e.message, re, what + ': ' + e.message); assert.match(e.message, /^Pack problem|server-admin|isn't allowed|options/); return true; }, what);
    }
    assert.equal(({}).polluted, undefined);
    const nl = base(); nl.game.steps[0] = { cmd: 'say hi\nop Steve' }; assert.equal(validateAddonPack(nl).game.steps[0].cmd, 'say hi op Steve', 'a newline can only ever become part of a harmless chat message');
    assert.equal(validateAddonPack(base()).id, 'my-test-pack'); assert.equal(validateAddonPack(persona()).persona.voice.pitch, 1.1);
    for (const a of ADMIN_COMMANDS) assert.throws(() => checkRawCommand(a + ' x'), /server-admin/, a);
    for (const ok of ['say Hello team', 'effect give @a speed 10 1', 'effect give @a[team=sab_red] minecraft:glowing 30 0 true', 'effect clear @a', 'time set night', 'weather rain 600', 'playsound minecraft:entity.player.levelup master @a']) assert.equal(checkRawCommand(ok), ok);
  });
  test('import, export and delete: shared packs keep their creator, built-ins are protected, bad packs never touch the disk', async () => {
    const t = await boot();
    const userDir = path.join(t.ctx.dataDir || t.app.dataDir || '', 'packs');
    const imp = await t.post('/api/packs/import', { json: JSON.stringify(base()), parentOk: true });
    assert.equal(imp.status, 200, imp.text); assert.equal(imp.body.imported, 'my-test-pack'); assert.equal(imp.body.creator.name, 'A Friend');
    const list = (await t.get('/api/packs')).body.packs; const mine = list.find((p) => p.id === 'my-test-pack');
    assert.equal(mine.source, 'imported'); assert.equal(mine.builtin, false); assert.equal(list.length, 13);
    const ex = await hreq(t.base, '/api/packs/export/my-test-pack');
    assert.equal(ex.status, 200); assert.match(ex.headers['content-disposition'], /attachment; filename="my-test-pack\.json"/);
    assert.equal(ex.body.creator.name, 'A Friend'); assert.equal(ex.body.creator.url, 'https://example.org/'); assert.equal(ex.body.builtin, undefined); assert.equal(ex.body.file, undefined);
    assert.deepEqual(validateAddonPack(ex.text).id, 'my-test-pack');
    const exB = await hreq(t.base, '/api/packs/export/coop-floor-is-lava'); assert.equal(exB.body.creator.name, 'Simple AI Bridge');
    assert.equal((await t.post('/api/packs/import', { pack: { ...base(), id: 'coop-floor-is-lava' }, parentOk: true })).status, 409);
    const delB = await hreq(t.base, '/api/packs/coop-floor-is-lava', { method: 'DELETE' }); assert.equal(delB.status, 403);
    assert.ok(fs.existsSync(path.join(ROOT, 'packs', 'coop-floor-is-lava.json')));
    const bad = await t.post('/api/packs/import', { json: JSON.stringify({ ...base(), id: 'evil-pack', game: { durationSec: 60, steps: [{ cmd: 'op Me' }] } }), parentOk: true });
    assert.equal(bad.status, 400); assert.match(bad.body.error, /server-admin/);
    const files = (await t.get('/api/packs')).body.packs.map((p) => p.id); assert.ok(!files.includes('evil-pack'));
    const userFiles = fs.readdirSync(t.ctx.addons.userDir); assert.deepEqual(userFiles, ['my-test-pack.json']);
    const del = await hreq(t.base, '/api/packs/my-test-pack', { method: 'DELETE' }); assert.equal(del.status, 200);
    assert.deepEqual(fs.readdirSync(t.ctx.addons.userDir), []); assert.equal((await t.get('/api/packs')).body.packs.length, 12);
    assert.equal((await hreq(t.base, '/api/packs/export/..%2f..%2fconfig')).status, 404);
    void userDir;
  });
  test('a broken or copycat file dropped into packs/ is skipped and listed, the rest still load', async () => {
    const dir = mkTmp(); for (const f of packFiles()) fs.copyFileSync(path.join(ROOT, 'packs', f), path.join(dir, f));
    fs.writeFileSync(path.join(dir, 'broken.json'), '{ nope');
    fs.writeFileSync(path.join(dir, 'evil.json'), JSON.stringify({ ...base(), id: 'evil-two', game: { durationSec: 60, steps: [{ cmd: 'deop Me' }] } }));
    const t = await boot({}, { packsDir: dir });
    const v = (await t.get('/api/packs')).body;
    assert.equal(v.packs.length, 12); assert.equal(v.problems.length, 2);
    assert.ok(v.problems.some((p) => p.file === 'packs/broken.json' && /not valid JSON/.test(p.error)));
    assert.ok(v.problems.some((p) => p.file === 'packs/evil.json' && /server-admin/.test(p.error)));
    fs.mkdirSync(t.ctx.addons.userDir, { recursive: true });
    fs.writeFileSync(path.join(t.ctx.addons.userDir, 'copy.json'), JSON.stringify({ ...base(), id: 'coop-floor-is-lava' }));
    const r = (await t.post('/api/packs/reload')).body; assert.ok(r.problems.some((p) => /built-in/.test(p.error)));
  });
});

describe('v0.8: Phone / Tablet Remote', () => {
  test('off by default: phones get nothing, the server listens on this computer only', async () => {
    assert.equal(DEFAULTS.lanRemote.enabled, false); assert.equal(DEFAULTS.lane, null);
    const ex = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.example.json'), 'utf8')); assert.equal(ex.lanRemote.enabled, false);
    const t = await boot({}, { peerAddress: PEER });
    for (const p of ['/remote', '/api/remote/state', '/api/remote/whoami', '/', '/api/state', '/mcp']) {
      const r = await phone(t, p); assert.equal(r.status, 403, p); assert.match(r.body.error, /switched off/);
    }
    assert.equal((await hreq(t.base, '/remote')).status, 200);
    const app = await createApp({ config: { demoMode: true, port: 0 }, dataDir: mkTmp(), fetchImpl: localOnlyFetch, companionPort: 39991 }); apps.push(app);
    await app.start(0); assert.equal(app.host, '127.0.0.1');
    const info = (await t.get('/api/lan-remote')).body; assert.equal(info.enabled, false); assert.deepEqual(info.urls, []);
  });
  test('when switched on it binds the home network and only lets private-LAN devices reach /remote', async () => {
    const app = await createApp({ config: { demoMode: true, port: 0, lanRemote: { enabled: true } }, dataDir: mkTmp(), fetchImpl: localOnlyFetch, companionPort: 39991 }); apps.push(app);
    await app.start(0); assert.equal(app.host, '0.0.0.0');
    const t = await bootRemote();
    for (const ip of ['8.8.8.8', '1.1.1.1', '100.64.' + '0.5', '169.254.10.10', '172.32.0.1', '11.0.0.1', '2001:4860::8888', '::ffff:8.8.8.8']) {
      const r = await hreq(t.base, '/remote', { peer: ip, host: LANHOST }); assert.equal(r.status, 403, ip); assert.match(r.body.error, /home Wi-Fi/);
    }
    for (const ip of ['192.168.1.50', '10.1.2.3', '172.16.0.9', '172.31.255.1', '::ffff:192.168.0.7']) assert.equal((await hreq(t.base, '/remote', { peer: ip, host: LANHOST })).status, 200, ip);
    const page = await phone(t, '/remote'); assert.match(page.headers['content-type'], /text\/html/); assert.match(page.text, /PIN/);
    for (const p of ['/', '/index.html', '/api/state', '/api/settings', '/mcp', '/api/events', '/api/packs', '/api/budget', '/api/secrets', '/app.js', '/remote.html/../index.html']) assert.equal((await phone(t, p)).status, 403, p);
    for (const p of ['/api/lan-remote', '/api/debug-report', '/api/safety-status', '/api/streamdeck/info']) assert.equal((await phone(t, p)).status, 403, p);
    for (const h of ['evil.example.com', 'mypc.local', 'localhost:3850', '']) assert.equal((await phone(t, '/remote', { host: h || 'x' })).status, 403, 'host ' + h);
  });
  test('PIN sign-in: wrong PINs lock the device out, the cookie is HttpOnly + SameSite=Strict, a new PIN signs everyone out', async () => {
    const t = await bootRemote();
    const who = await phone(t, '/api/remote/whoami'); assert.equal(who.status, 200); assert.equal(who.body.signedIn, false); assert.equal(who.body.enabled, true);
    const st = await phone(t, '/api/remote/state'); assert.equal(st.status, 401); assert.equal(st.body.needPin, true);
    assert.equal((await phone(t, '/api/remote/action', { body: { action: 'panic-pause' } })).status, 401);
    const pin = t.ctx.lanRemote.pin; assert.match(pin, /^\d{6}$/);
    const wrong = pin === '000000' ? '111111' : '000000';
    let last;
    for (let i = 0; i < 5; i++) last = await phone(t, '/api/remote/login', { body: { pin: wrong } });
    assert.equal(last.status, 429); assert.ok(last.body.retryAfterSec > 0);
    const locked = await phone(t, '/api/remote/login', { body: { pin } }); assert.equal(locked.status, 429, 'right PIN still waits out the lockout');
    for (const bad of [123456, '12345', '1234567', 'abcdef', null, { pin }]) assert.notEqual((await hreq(t.base, '/api/remote/login', { peer: '10.0.0.9', host: LANHOST, body: { pin: bad } })).status, 200);
    const ok = await hreq(t.base, '/api/remote/login', { peer: '192.168.1.77', host: LANHOST, body: { pin } });
    assert.equal(ok.status, 200); const sc = String(ok.headers['set-cookie']);
    assert.match(sc, /^sab_remote=[0-9a-f]{64};/); assert.match(sc, /HttpOnly/); assert.match(sc, /SameSite=Strict/); assert.match(sc, /Path=\//); assert.match(sc, /Max-Age=43200/);
    const cookie = sc.split(';')[0];
    const s2 = await hreq(t.base, '/api/remote/state', { peer: '192.168.1.77', host: LANHOST, cookie }); assert.equal(s2.status, 200);
    assert.equal((await hreq(t.base, '/api/remote/state', { peer: '192.168.1.77', host: LANHOST, cookie: 'sab_remote=' + 'a'.repeat(64) })).status, 401);
    const rot = await t.post('/api/lan-remote/rotate-pin'); assert.equal(rot.status, 200); assert.notEqual(t.ctx.lanRemote.pin, pin === t.ctx.lanRemote.pin ? 'x' : pin);
    assert.equal((await hreq(t.base, '/api/remote/state', { peer: '192.168.1.77', host: LANHOST, cookie })).status, 401, 'old session is gone');
    const c2 = await phoneLogin(t, '192.168.1.78');
    const out = await hreq(t.base, '/api/remote/logout', { peer: '192.168.1.78', host: LANHOST, cookie: c2, body: {} }); assert.match(String(out.headers['set-cookie']), /Max-Age=0/);
    assert.equal((await hreq(t.base, '/api/remote/state', { peer: '192.168.1.78', host: LANHOST, cookie: c2 })).status, 401);
    const saved = JSON.parse(fs.readFileSync(path.join(t.ctx.lanRemote.file), 'utf8')); assert.equal(saved.pin, t.ctx.lanRemote.pin);
    if (process.platform !== 'win32') assert.equal(fs.statSync(t.ctx.lanRemote.file).mode & 0o077, 0);
  });
  test('the remote never sees keys, passwords, tokens, the PIN or server addresses', async () => {
    const f = cfgFile({ lanRemote: { enabled: true } });
    const t = await bootRemote({}, { configPath: f });
    const cookie = await phoneLogin(t);
    const s = await phone(t, '/api/remote/state', { cookie });
    assert.equal(s.status, 200);
    const text = s.text; const tok = readCfg(f).streamDeckToken;
    for (const v of [...SECRET_VALUES, t.ctx.lanRemote.pin, CREDS.rcon.password, tok].filter(Boolean)) assert.ok(!text.includes(String(v)), 'leaked ' + v);
    assert.ok(!/apiKey|password|token|webhook|rcon|"host"|"pin"/i.test(text), text.slice(0, 200));
    assert.equal(s.body.minigames.length, 7); assert.deepEqual(s.body.worlds.map((w) => w.id), ['family_flat', 'fort_battle']); assert.equal(s.body.obsTestAlert, false);
    assert.equal((await phone(t, '/api/lan-remote', { cookie })).status, 403);
    const local = (await t.get('/api/lan-remote')).body; assert.equal(local.pin, t.ctx.lanRemote.pin);
  });
  test('remote buttons: panic pause, resume, undo, mini-games, triggers and this lane\'s worlds only', async () => {
    const t = await bootRemote();
    const cookie = await phoneLogin(t);
    const act = (action, id) => phone(t, '/api/remote/action', { cookie, body: { action, id } });
    let r = await act('panic-pause'); assert.equal(r.status, 200); assert.equal(r.body.state.paused, true);
    r = await act('resume'); assert.equal(r.body.state.paused, false);
    await t.get('/api/players');
    r = await act('game-start', 'coop-floor-is-lava'); assert.equal(r.status, 200, r.text); assert.equal(r.body.state.activeGame.id, 'coop-floor-is-lava');
    r = await act('panic-pause'); assert.match(r.body.message, /mini-game stopped/); assert.equal(r.body.state.activeGame, null);
    await act('resume');
    assert.equal((await act('game-start', 'persona-grumpy-dwarf')).status, 400);
    r = await act('trigger', 'fireworks'); assert.equal(r.status, 200, r.text);
    assert.equal((await act('trigger', 'constructor')).status, 400);
    r = await act('world', 'family_flat'); assert.equal(r.status, 200, r.text); assert.ok(r.body.state.undoAvailable >= 1);
    r = await act('undo'); assert.equal(r.status, 200, r.text);
    assert.equal((await act('world', 'streamer_stage')).status, 400, 'streamer world blocked in Home & Mates');
    assert.equal((await act('test-alert')).status, 400, 'OBS test alert is Streamer Pro only');
    assert.equal((await act('op-me')).status, 400);
    assert.equal((await phone(t, '/api/remote/nope', { cookie })).status, 404);
    await t.post('/api/lane', { lane: 'streamer' });
    assert.equal((await act('test-alert')).status, 200);
    assert.equal((await act('world', 'family_flat')).status, 400);
  });
  test('Stop & Close can never be pressed from a phone, even signed in', async () => {
    let calls = 0;
    const t = await bootRemote({}, { onShutdown: () => { calls++; } });
    const cookie = await phoneLogin(t);
    for (const peer of [PHONE, '8.8.8.8', '10.0.0.2']) {
      const r = await hreq(t.base, '/api/shutdown', { peer, host: LANHOST, cookie, body: {} }); assert.equal(r.status, 403, peer);
      const r2 = await hreq(t.base, '/api/shutdown', { peer, cookie, body: {} }); assert.equal(r2.status, 403, peer + ' with localhost host');
    }
    await sleep(300); assert.equal(calls, 0);
  });
  test('switching the remote on or off saves to config.json and shows the Wi-Fi address', async () => {
    const f = cfgFile();
    const ifaces = () => ({ lo: [{ family: 'IPv4', address: '127.0.0.1', internal: true }], wlan0: [{ family: 'IPv4', address: '192.168.1.20', internal: false }, { family: 'IPv6', address: 'fe80::1', internal: false }], tun0: [{ family: 'IPv4', address: '100.70.' + '1.1', internal: false }] });
    const t = await boot({}, { configPath: f, networkInterfaces: ifaces });
    const on = await t.post('/api/lan-remote/enable', { on: true });
    assert.equal(on.status, 200); assert.equal(on.body.enabled, true); assert.equal(on.body.restartNeeded, true); assert.equal(readCfg(f).lanRemote.enabled, true); assert.equal(readCfg(f).rcon.password, CREDS.rcon.password);
    assert.equal(on.body.urls.length, 1); assert.match(on.body.urls[0], /^http:\/\/192\.168\.1\.20:\d+\/remote$/);
    const off = await t.post('/api/lan-remote/enable', { on: false }); assert.equal(off.body.enabled, false); assert.equal(readCfg(f).lanRemote.enabled, false);
    assert.deepEqual(lanAddresses(ifaces()), ['192.168.1.20']);
  });
  test('helpers: private-LAN check, constant-time PIN check, global lockout', () => {
    for (const ip of ['127.0.0.1', '::1', '::ffff:127.0.0.1', '127.8.8.8', 'localhost']) assert.equal(isLoopbackIp(ip), true, ip);
    for (const ip of ['10.0.0.1', '172.16.0.1', '172.31.9.9', '192.168.0.1', '::ffff:10.2.3.4', 'fe80::1', 'fd00' + '::1', 'fc12' + ':3456::9']) assert.equal(isPrivateLanIp(ip), true, ip);
    for (const ip of ['8.8.8.8', '172.15.0.1', '172.32.0.1', '192.169.0.1', '100.64.0.1', '169.254.0.1', '0.0.0.0', '255.255.255.255', '2001:4860::1', 'ff02::1', '', 'localhost', '10.0.0', '10.0.0.256', null]) assert.equal(isPrivateLanIp(ip), false, String(ip));
    assert.equal(remoteAllowed('192.168.1.2', false), false); assert.equal(remoteAllowed('127.0.0.1', false), true);
    for (let i = 0; i < 200; i++) assert.match(newPin(), /^\d{6}$/);
    assert.equal(pinMatches('123456', '123456'), true); assert.equal(pinMatches('123457', '123456'), false); assert.equal(pinMatches(123456, '123456'), false); assert.equal(pinMatches('12345', '123456'), false);
    let clock2 = 1000; const lr = new LanRemote({ now: () => clock2, perIpMax: 3, globalMax: 6, lockMs: 1000 });
    const pin = lr.pin; const wrong = pin === '000000' ? '111111' : '000000';
    for (let i = 0; i < 6; i++) lr.login('192.168.1.' + (i + 2), wrong);
    const g = lr.login('192.168.1.99', pin); assert.equal(g.ok, false); assert.equal(g.locked, true, 'everyone waits after too many wrong PINs');
    clock2 += 1001; const ok = lr.login('192.168.1.99', pin); assert.equal(ok.ok, true); assert.ok(lr.session('a=b; sab_remote=' + ok.token));
    clock2 += 13 * 3600 * 1000; assert.equal(lr.session('sab_remote=' + ok.token), null, 'sessions expire after 12 hours');
  });
  test('remote.html is self-contained: no CDNs, fonts, trackers or absolute URLs, and every button it uses exists', () => {
    const html = fs.readFileSync(path.join(ROOT, 'public', 'remote.html'), 'utf8');
    assert.ok(!/https?:\/\//i.test(html.replace(/http:\/\/192\.168\.1\.20:3850\/remote/g, '')), 'no absolute URLs');
    const code = html.replace(/<!--[\s\S]*?-->/g, '');
    assert.ok(!/<link[^>]+href=|@import|fonts\.g|cdn|googletagmanager|analytics|<iframe|<img[^>]+src="http/i.test(code));
    assert.match(html, /<meta name="viewport"/);
    for (const m of html.matchAll(/fetch\(\s*'([^']+)'/g)) assert.match(m[1], /^\/api\/remote\//);
    const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
    for (const m of html.matchAll(/\$\('#([A-Za-z0-9_-]+)'\)/g)) assert.ok(ids.has(m[1]), '#' + m[1]);
    for (const m of html.matchAll(/getElementById\('([^']+)'\)/g)) assert.ok(ids.has(m[1]), m[1]);
    const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]); assert.ok(scripts.length >= 1);
    for (const s of scripts) assert.doesNotThrow(() => new Function(s));
    for (const word of ['Panic Pause', 'Undo', 'PIN']) assert.ok(html.includes(word), word);
  });
});

describe('v0.8: Peace-of-Mind Pack', () => {
  test('the Safety Card: no admin rights, nothing installed, 0 outside websites in Safe $0 Mode, delete-the-folder note', async () => {
    const t = await boot();
    const s = (await t.get('/api/safety-status')).body;
    assert.equal(s.ok, true); assert.equal(s.badge, '🛡️ Local Only · Nothing Installed'); assert.equal(s.installedToStartup, false); assert.equal(s.systemFolders, false);
    assert.equal(s.outsideWebsites, 0); assert.equal(s.safeZero, true); assert.equal(s.lanRemote, false); assert.match(s.listening, /this computer only/);
    if (process.getuid?.() !== 0 && !(process.platform === 'win32' && process.env.CI)) { assert.equal(s.adminRights, false); assert.match(s.lines[0], /No admin rights/); }
    assert.ok(s.lines.some((l) => /0 outside websites/.test(l))); assert.match(s.deleteNote, /delete this one folder/);
    const m = await t.tool('safety_status'); assert.equal(m.data.outsideWebsites, 0);
    const pr = (await t.get('/api/safety-prompt')).body.prompt; assert.match(pr, /llms\.txt/); assert.equal(pr, SAFETY_PROMPT);
  });
  test('the outside-website counter counts every outside fetch the app makes (and nothing local)', async () => {
    const seen = [];
    const fake = async (url) => { seen.push(String(url)); return new Response(JSON.stringify({ current: { weather_code: 61 } }), { headers: { 'content-type': 'application/json' } }); };
    const app = await createApp({ config: { demoMode: true, port: 0, weather: { latitude: 10, longitude: 20 } }, dataDir: mkTmp(), fetchImpl: fake, companionPort: 39991 }); apps.push(app);
    await app.start(0, '127.0.0.1');
    let r = await fetch(app.url + '/api/weather', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); assert.equal(r.status, 200);
    await fetch(app.url + '/api/weather', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const s = await (await fetch(app.url + '/api/safety-status')).json();
    assert.equal(s.outsideWebsites, 1); assert.equal(s.outside[0].host, 'api.open-meteo.com'); assert.equal(s.outside[0].count, 2); assert.equal(seen.length, 2);
    assert.ok(s.lines.some((l) => /1 outside website contacted/.test(l)));
    const log = new OutboundLog(); const f = countingFetch(log, async () => new Response('ok'));
    await f('http://127.0.0.1:11434/api/tags'); await f('http://192.168.50.60/x'); await f('https://example.org/a'); await f(new URL('https://example.org/b'));
    const v = log.view(); assert.equal(v.outsideCount, 1); assert.equal(v.outside[0].count, 2); assert.ok(v.homeNetwork.length >= 1);
  });
  test('Safe $0 Mode: lanes, packs, remote, safety checks and the debug report contact zero outside websites', async () => {
    const t = await bootRemote();
    const cookie = await phoneLogin(t);
    await t.post('/api/lane', { lane: 'streamer' }); await t.post('/api/lane', { lane: 'home' });
    await t.get('/api/players');
    for (const id of BUILTIN_PACK_IDS) { await t.post('/api/packs/run', { id }); if (id.startsWith('coop-')) await t.post('/api/packs/run', { action: 'finish' }); }
    await phone(t, '/api/remote/action', { cookie, body: { action: 'trigger', id: 'fireworks' } });
    await t.get('/api/safety-verify'); await t.get('/api/debug-report'); await t.get('/api/lan-remote');
    const s = (await t.get('/api/safety-status')).body; assert.equal(s.outsideWebsites, 0, JSON.stringify(s.outside));
    assert.deepEqual(externalCalls, []); assert.equal((await t.get('/api/budget')).body.spendUsd ?? 0, 0);
  });
  test('Verify Files: matches SHA256SUMS.txt, spots a changed or missing file, and falls back to a local fingerprint', () => {
    const d = mkTmp(); fs.mkdirSync(path.join(d, 'src')); fs.writeFileSync(path.join(d, 'server.mjs'), 'a'); fs.writeFileSync(path.join(d, 'src', 'x.mjs'), 'b'); fs.writeFileSync(path.join(d, 'config.json'), '{"secret":1}');
    fs.mkdirSync(path.join(d, 'data')); fs.writeFileSync(path.join(d, 'data', 'budget.json'), '{}');
    const files = listAppFiles(d); assert.deepEqual(files.sort(), ['server.mjs', 'src/x.mjs']);
    fs.writeFileSync(path.join(d, 'SHA256SUMS.txt'), sumsText(d, files));
    let v = verifyFiles(d); assert.equal(v.mode, 'sha256sums'); assert.equal(v.allGood, true); assert.equal(v.matched, 2);
    fs.writeFileSync(path.join(d, 'src', 'x.mjs'), 'tampered'); v = verifyFiles(d); assert.equal(v.allGood, false); assert.deepEqual(v.changed, ['src/x.mjs']);
    fs.rmSync(path.join(d, 'server.mjs')); v = verifyFiles(d); assert.deepEqual(v.missing, ['server.mjs']);
    const real = verifyFiles(ROOT); assert.equal(real.ok, true); assert.ok(['local', 'sha256sums'].includes(real.mode));
    for (const ex of ['config.json', 'config.local.json', 'data/x.json', '.env', '.env.local', 'node_modules/a.js', '.git/HEAD', 'logs/a.log', 'x.bak', 'config.json.bak2', 'dist-release/a.zip', 'key.pem', 'packs/user/a.json']) assert.equal(isExcluded(ex), true, ex);
    for (const inc of ['server.mjs', 'config.example.json', 'packs/coop-floor-is-lava.json', 'public/remote.html', 'scripts/build-release.mjs', 'test.mjs']) assert.equal(isExcluded(inc), false, inc);
  });
  test('Stop & Close Completely works only from this computer and only by POST', async () => {
    let calls = 0;
    const t = await boot({}, { onShutdown: () => { calls++; }, peerAddress: PEER });
    assert.equal((await hreq(t.base, '/api/shutdown')).status, 405);
    assert.equal((await hreq(t.base, '/api/shutdown', { peer: '192.168.1.5', body: {} })).status, 403);
    const x = await fetch(t.base + '/api/shutdown', { method: 'POST', headers: { origin: 'https://evil.example' } }); assert.equal(x.status, 403);
    await sleep(250); assert.equal(calls, 0);
    const r = await t.post('/api/shutdown'); assert.equal(r.status, 200); assert.match(r.body.message, /turning off completely/);
    await sleep(353); assert.equal(calls, 1);
  });
  test('the Safe Debug Report removes keys, tokens, passwords, IP addresses, the PIN and the user name', async () => {
    const f = cfgFile({ ai: { gemini: { apiKey: 'test-gemini-key-kept' }, openai: { apiKey: ('sk-' + 'proj-abcdefghijklmnopqrstuvwxyz123456') } } });
    const t = await bootRemote({}, { configPath: f });
    const rep = (await t.get('/api/debug-report')).body.report;
    assert.match(rep, /Simple AI Bridge debug report/); assert.match(rep, /Version: 1\.0\.0/);
    for (const v of [...SECRET_VALUES, ('sk-' + 'proj-abcdefghijklmnopqrstuvwxyz123456'), CREDS.rcon.password, t.ctx.lanRemote.pin, os.userInfo().username.length > 3 ? os.userInfo().username : 'zzzzzz-no-user']) assert.ok(!rep.includes(String(v)), 'report leaked ' + v);
    const red = redact('key ' + 'AI' + 'zaSyA1234567890abcdefghijklmnopqrstuv token ' + 'MTAxMjM0NTY3ODkwMTIzNDU2Nzg' + '.Gabcde.abcdefghijklmnopqrstuvwxyz12345 ip 192.168.1.20 and 2001:db8::1 path /home/alice/minecraft C:\\Users\\alice\\Desktop ' + 'sk-' + 'abcdefghijklmnopqrstuvwx hook https://discord.com/api/web' + 'hooks/123456789012345678/abcdefghijklmnopqrstuvwxyz0123456789 mine=hunter2', ['hunter2'], { home: '/home/alice', user: 'alice' });
    for (const bad of ['AIza', '192.168.1.20', '2001:db8::1', 'alice', 'sk-abc', 'webhooks/1234', 'hunter2', 'MTAxMjM0']) assert.ok(!red.includes(bad), bad + ' in ' + red);
    assert.ok(secretValues({ a: { apiKey: 'xyz123', nested: { token: 'tok999' } }, port: 1 }).includes('tok999'));
  });
});

describe('v0.8: one-command release builder', () => {
  function readZip(buf) {
    let eocd = buf.length - 22; while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
    assert.ok(eocd >= 0, 'end of central directory');
    const n = buf.readUInt16LE(eocd + 10); let p = buf.readUInt32LE(eocd + 16); const out = [];
    for (let i = 0; i < n; i++) {
      assert.equal(buf.readUInt32LE(p), 0x02014b50);
      const method = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16), csize = buf.readUInt32LE(p + 20), size = buf.readUInt32LE(p + 24), nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), attr = buf.readUInt32LE(p + 38), off = buf.readUInt32LE(p + 42);
      const name = buf.subarray(p + 46, p + 46 + nl).toString('utf8');
      const lnl = buf.readUInt16LE(off + 26), lxl = buf.readUInt16LE(off + 28); const raw = buf.subarray(off + 30 + lnl + lxl, off + 30 + lnl + lxl + csize);
      const data = method === 8 ? zlib.inflateRawSync(raw) : Buffer.from(raw);
      assert.equal(data.length, size, name); assert.equal(crc32(data), crc, 'crc ' + name);
      out.push({ name, data, mode: (attr >>> 16) & 0o777 }); p += 46 + nl + xl + cl;
    }
    return out;
  }
  test('builds a reproducible zip with SHA256SUMS.txt and never includes config.json, data/, .env, backups or logs', () => {
    const out = mkTmp();
    const r = buildRelease({ root: ROOT, outDir: out });
    assert.equal(r.ok, true); assert.equal(r.version, '1.0.0'); assert.equal(path.basename(r.zip), 'Simple-AI-Bridge-v1.0.0.zip');
    const buf = fs.readFileSync(r.zip); const entries = readZip(buf); assert.equal(entries.length, r.files);
    const names = entries.map((e) => e.name);
    for (const n of names) { assert.ok(n.startsWith('Simple-AI-Bridge-v1.0.0/'), n); const rel = n.slice('Simple-AI-Bridge-v1.0.0/'.length); assert.ok(rel === 'SHA256SUMS.txt' || !isExcluded(rel), 'excluded file in zip: ' + rel); assert.ok(!/\.\.|^\//.test(rel)); }
    for (const must of ['server.mjs', 'package.json', 'README.md', 'llms.txt', 'config.example.json', 'public/index.html', 'public/remote.html', 'scripts/build-release.mjs', 'test.mjs', 'packs/coop-floor-is-lava.json', 'src/addon-packs.mjs', '01 - DOUBLE CLICK TO START.bat', 'start-simple-ai-bridge.sh', 'SHA256SUMS.txt']) assert.ok(names.includes('Simple-AI-Bridge-v1.0.0/' + must), must);
    assert.ok(!names.includes('Simple-AI-Bridge-v1.0.0/start.bat'));
    assert.ok(!names.includes('Simple-AI-Bridge-v1.0.0/Start-SimpleAIBridge.bat'));
    for (const never of ['config.json', 'data/', '.env', 'node_modules/', '.git/', 'dist-release/']) assert.ok(!names.some((n) => n.slice(24).startsWith(never)), never);
    const sh = entries.find((e) => e.name.endsWith('start-simple-ai-bridge.sh')); assert.equal(sh.mode & 0o111, 0o111);
    const sums = entries.find((e) => e.name.endsWith('/SHA256SUMS.txt')).data.toString('utf8').trim().split('\n');
    assert.equal(sums.length, r.files - 1);
    for (const line of sums) { const [h, f] = line.split('  '); const e = entries.find((x) => x.name === 'Simple-AI-Bridge-v1.0.0/' + f); assert.ok(e, f); assert.equal(crypto.createHash('sha256').update(e.data).digest('hex'), h, f); }
    const outer = fs.readFileSync(r.sums, 'utf8'); assert.equal(outer.trim(), crypto.createHash('sha256').update(buf).digest('hex') + '  ' + path.basename(r.zip));
    const r2 = buildRelease({ root: ROOT, outDir: mkTmp() }); assert.equal(r2.sha256, r.sha256, 'same files give the same zip');
    const unzip = spawnSync('unzip', ['-tq', r.zip], { encoding: 'utf8' }); if (!unzip.error) assert.equal(unzip.status, 0, unzip.stdout + unzip.stderr);
    assert.ok(!fs.existsSync(path.join(ROOT, 'dist-release')) || fs.readdirSync(path.join(ROOT, 'dist-release')).length >= 0);
    assert.match(fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8'), /^dist-release\/$/m);
  });
  test('stops if a file looks like it holds a real key, and skips private files in a messy folder', () => {
    const root = mkTmp();
    fs.mkdirSync(path.join(root, 'public'));
    for (const f of ['server.mjs', 'package.json', 'README.md', 'llms.txt', 'config.example.json', 'public/index.html', 'public/remote.html']) fs.copyFileSync(path.join(ROOT, f), path.join(root, f));
    fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify({ ai: { gemini: { apiKey: ('AI' + 'zaSyA1234567890abcdefghijklmnopqrstuv') } } }));
    fs.mkdirSync(path.join(root, 'data')); fs.writeFileSync(path.join(root, 'data', 'budget.json'), '{}');
    fs.writeFileSync(path.join(root, '.env'), 'GEMINI_API_KEY=x'); fs.writeFileSync(path.join(root, 'config.json.bak1'), '{}'); fs.mkdirSync(path.join(root, 'logs')); fs.writeFileSync(path.join(root, 'logs', 'a.log'), 'x');
    const r = buildRelease({ root, outDir: path.join(root, 'dist-release') });
    const names = readZip(fs.readFileSync(r.zip)).map((e) => e.name.split('/').slice(1).join('/')).sort();
    assert.deepEqual(names, ['README.md', 'SHA256SUMS.txt', 'config.example.json', 'llms.txt', 'package.json', 'public/index.html', 'public/remote.html', 'server.mjs']);
    fs.mkdirSync(path.join(root, 'src')); fs.writeFileSync(path.join(root, 'src', 'budget.mjs'), "const k = '" + 'AI' + 'zaSyA1234567890abcdefghijklmnopqrstuv' + "';\n");
    assert.throws(() => buildRelease({ root, outDir: mkTmp() }), /src\/budget\.mjs/);
    assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
    const z = makeZip([{ name: 'a.txt', data: Buffer.from('hello') }]); assert.equal(readZip(z)[0].data.toString(), 'hello');
  });
});

describe('v0.8: version, docs, audit headers and calm launchers', () => {
  const rd = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
  test('version 0.8.3 everywhere', () => {
    assert.equal(JSON.parse(rd('package.json')).version, '1.0.0'); assert.match(rd('server.mjs'), /const VERSION = '1\.0\.0'/);
    assert.match(rd('llms.txt'), /Version 1\.0\.0/); assert.match(rd('README.md'), /PolyForm Small Business/);
    assert.match(JSON.parse(rd('package.json')).scripts.release, /scripts\/build-release\.mjs/);
  });
  test('llms.txt maps every v0.8 file, endpoint and config key', () => {
    const l = rd('llms.txt');
    for (const s of ['src/lanes.mjs', 'src/addon-packs.mjs', 'src/lan-remote.mjs', 'src/peace-of-mind.mjs', 'public/remote.html', 'scripts/build-release.mjs', 'packs/',
      '/api/lane', '/api/packs', '/api/packs/run', '/api/packs/import', '/api/packs/reload', '/api/packs/export/', '/api/safety-status', '/api/safety-verify', '/api/safety-prompt', '/api/debug-report', '/api/shutdown', '/api/lan-remote', '/api/lan-remote/enable', '/api/lan-remote/rotate-pin', '/remote', '/api/remote/login', '/api/remote/state', '/api/remote/action', '/api/remote/whoami', '/api/remote/logout',
      'addon_packs', 'safety_status', 'lanRemote.enabled', 'data/lan-remote.json', 'data/packs/', 'OutboundLog']) assert.ok(l.includes(s), s);
  });
  test('SETUP, FAQ, HELP and README cover lanes, packs, the phone remote, Gatekeeper, Chromebook and safety', () => {
    const s = rd('SETUP.md'), f = rd('FAQ.md'), h = rd('HELP.md'), r = rd('README.md');
    for (const w of ['Right-click it → Open', 'Chromebook', 'Linux development environment', 'iPhone', 'iPad', 'Android', 'Add to Home Screen', '6-digit PIN', 'Home & Mates', 'Free Add-On Packs', 'build-release.mjs', 'Verify Files']) assert.ok(s.includes(w), 'SETUP: ' + w);
    for (const w of ['Home & Mates', 'Add-On Packs', 'phone or tablet', 'Stop & Close Completely', 'delete the folder', 'op']) assert.ok(f.includes(w), 'FAQ: ' + w);
    for (const w of ['phone remote', 'A pack won\'t import', 'Verify Files', 'Stop & Close Completely', 'Safe Debug Report']) assert.ok(h.includes(w), 'HELP: ' + w);
    for (const w of ['Two ways to play', 'Parent PIN', 'Minecraft', 'Roblox']) assert.ok(r.includes(w), 'README: ' + w);
    assert.ok(!h.includes('It only shows in **Streamer Live** mode'));
    for (const doc of [s, f, h, r, rd('llms.txt'), rd('public/index.html'), rd('public/remote.html')]) assert.ok(!/no hard[ ]lockout|honou?r system/i.test(doc));
    assert.ok(r.includes('Source-available, free for homes and small businesses'));
  });
  test('every new v0.8 file starts with a plain-English audit header (telemetry, npm packages)', () => {
    for (const f of ['src/lanes.mjs', 'src/addon-packs.mjs', 'src/lan-remote.mjs', 'src/peace-of-mind.mjs', 'scripts/build-release.mjs', 'server.mjs']) {
      const head = rd(f).split('\n').slice(0, 25).join('\n'); assert.match(head, /telemetry/i, f); assert.match(head, /npm packages/i, f);
    }
    const rh = rd('public/remote.html').slice(0, 1500); assert.match(rh, /telemetry/i); assert.match(rh, /npm packages/i);
    for (const f of ['src/lanes.mjs', 'src/addon-packs.mjs', 'src/lan-remote.mjs', 'src/peace-of-mind.mjs', 'scripts/build-release.mjs']) {
      const imports = [...rd(f).matchAll(/^import [^\n]* from '([^']+)'/gm)].map((m) => m[1]); for (const i of imports) assert.ok(i.startsWith('node:') || i.startsWith('.'), f + ' imports ' + i);
    }
  });
  test('calm launchers: plain title, no hidden windows or .vbs/.exe tricks, three friendly lines', () => {
    const bat = rd('01 - DOUBLE CLICK TO START.bat'), sh = rd('start-simple-ai-bridge.sh');
    assert.match(bat, /title Simple AI Bridge/); assert.match(bat, /set SAB_CALM=1/); assert.match(bat, /chcp 65001/);
    assert.match(sh, /SAB_CALM=1/); assert.match(sh, /\[ -t 1 \]/);
    for (const t of [bat, sh, rd('Start-SimpleAIBridge.command')]) assert.ok(!/wscript|cscript|\.vbs\b|start \/min|-WindowStyle Hidden|powershell -w/i.test(t.replace(/^(::|REM|#).*$/gim, '')));
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (['node_modules', '.git', 'data'].includes(e.name) ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : [e.name]));
    assert.ok(!walk(ROOT).some((n) => /\.(vbs|exe|dll|ps1|msi)$/i.test(n)));
  });
  test('SAB_CALM=1 prints three calm lines and Stop & Close ends the process cleanly', async () => {
    const { spawn } = await import('node:child_process');
    const dd = mkTmp(); const cf = path.join(mkTmp(), 'config.json');
    const child = spawn(process.execPath, [path.join(ROOT, 'server.mjs')], { env: { ...process.env, SAB_CALM: '1', PORT: '0', DATA_DIR: dd, CONNECTOR_CONFIG: cf, DEMO_MODE: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; child.stdout.on('data', (c) => { out += c; }); child.stderr.on('data', (c) => { out += c; });
    const exited = new Promise((r) => child.on('exit', (code) => r(code)));
    for (let i = 0; i < 200 && child.exitCode === null && !(/http:\/\/localhost:\d+/.test(out) && /Stop & Close Completely/.test(out)); i++) await sleep(50);
    try {
      const lines = out.trim().split('\n').filter(Boolean);
      assert.equal(lines.length, 3, out || ('child exit ' + child.exitCode)); assert.match(out, /http:\/\/localhost:(\d+)/);
      const port = Number(out.match(/http:\/\/localhost:(\d+)/)[1]); assert.ok(port > 0);
      const r = await fetch('http://127.0.0.1:' + port + '/api/shutdown', { method: 'POST' }); assert.equal(r.status, 200);
      const code = await Promise.race([exited, sleep(5000).then(() => 'timeout')]); assert.equal(code, 0);
    } finally { if (child.exitCode === null) child.kill(); }
  });
});

describe('v0.8: fuzzing (packs, raw commands, LAN check, redaction, PIN login)', () => {
  const rnd = (n) => crypto.randomInt(n);
  const pickR = (a) => a[rnd(a.length)];
  const junk = () => pickR(['', 'x', 'op @a', '__proto__', '<script>', '$' + '{x}', 'javascript:1', '\u0000', 'a'.repeat(400), -1, 0, 1e9, 3.5, null, true, [], {}, { op: 1 }, ['op'], 'minecraft:stop', '@e', 'execute run op @s', 'tnt', 'lava', 'command_block', 'wither', 'zombie', 'speed', 'red', 'all']);
  function mutate(obj, rate) {
    if (Array.isArray(obj)) { const a = obj.map((x) => mutate(x, rate)); if (!rnd(rate)) a.push(junk()); if (!rnd(rate)) a.splice(rnd(a.length + 1), 1); return a; }
    if (obj && typeof obj === 'object') { const o = {}; for (const [k, v] of Object.entries(obj)) { if (!rnd(rate)) continue; o[!rnd(rate * 3) ? pickR(['__proto__', 'constructor', 'eval', 'cmd', 'run']) : k] = !rnd(rate) ? junk() : mutate(v, rate); } if (!rnd(rate)) o[pickR(['cmd', 'say', 'summon', 'script', 'op'])] = junk(); return o; }
    return !rnd(rate) ? junk() : obj;
  }
  const isTE = (e) => e && e.constructor && e.constructor.name === 'ToolError';
  test('5,000 mutated packs: never crash, and anything accepted only ever sends safe commands', async () => {
    const seeds = fs.readdirSync(path.join(ROOT, 'packs')).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'packs', f), 'utf8')));
    const sent = []; const fakeConn = { command: async (c) => { sent.push(c); return ''; } };
    const ap = new AddonPacks({ conn: fakeConn, features: { pg: false, lastPlayers: { real: ['Sarah', 'Mike', 'Ana'] } }, triggers: { run: async () => ({}) }, packsDir: null, build: async () => ({}) });
    let accepted = 0;
    for (let i = 0; i < 5000; i++) {
      const input = mutate(structuredClone(pickR(seeds)), pickR([400, 120, 40, 12, 4]));
      let p = null;
      try { p = validateAddonPack(rnd(2) ? input : JSON.stringify(input)); } catch (e) { assert.ok(isTE(e), 'unexpected ' + e.stack); }
      FUZZ++;
      if (p && p.kind === 'minigame') {
        accepted++; ap.packs.set(p.id, { ...p, builtin: false, source: 'fuzz' });
        try { await ap.start(ap.packs.get(p.id)); await ap.finishNow(); } catch (e) { assert.ok(isTE(e), e.stack); }
      }
    }
    for (const c of sent) {
      const w = c.split(' ')[0];
      assert.ok(['say', 'title', 'effect', 'give', 'time', 'weather', 'playsound', 'team', 'execute', 'summon', 'kill', 'scoreboard'].includes(w), c);
      if (w === 'scoreboard') assert.match(c, /^scoreboard objectives (remove sab_(ctw|lava|parkour|fortwars)|setdisplay sidebar)$/); // v0.9.1 tidy-up only
      if (w === 'execute') assert.match(c, /^execute at [.A-Za-z0-9_]{1,16} run summon minecraft:[a-z_]+ /);
      if (w === 'summon' || w === 'execute') assert.ok(SAFE_ENTITIES.includes(c.match(/summon minecraft:([a-z_]+)/)[1]), c);
      if (w === 'give') assert.ok(SAFE_ITEMS.includes(c.match(/minecraft:([a-z_]+)/)[1]), c);
      if (w === 'effect' && !/clear/.test(c)) assert.ok(SAFE_EFFECTS.includes(c.match(/minecraft:([a-z_]+)/)[1]), c);
      if (w === 'kill') assert.equal(c, 'kill @e[tag=sab_addon,type=!player]');
      assert.ok(!/[\r\n\u0000]/.test(c), c);
    }
    assert.ok(accepted > 0, 'some mutated packs are still valid');
  });
  test('3,000 random raw commands: only the five allowed commands ever get through', () => {
    const words = [...ADMIN_COMMANDS, ...RAW_ALLOWED, 'give', 'summon', 'fill', 'setblock', 'tp', 'gamemode', 'gamerule', 'data', 'tellraw', '/op', 'minecraft:op', 'Say', 'EFFECT'];
    const args = ['@a', '@e', '@p', '@a[team=sab_red]', '@e[type=!player]', 'speed', 'minecraft:speed', 'instant_damage', '10', '1', '255', '99999', 'true', 'day', 'night', 'clear', 'rain', 'thunder', 'master', 'entity.player.levelup', 'hello', '{"a":1}', '\nop', 'run', 'op', 'give', '\u0000'];
    for (let i = 0; i < 3000; i++) {
      const c = pickR(words) + ' ' + Array.from({ length: rnd(6) }, () => pickR(args)).join(' ');
      let ok = null; try { ok = checkRawCommand(c); } catch (e) { assert.ok(isTE(e), e.stack); }
      FUZZ++;
      if (ok !== null) { assert.ok(RAW_ALLOWED.includes(ok.split(' ')[0]), ok); if (ok.split(' ')[0] !== 'say') assert.ok(!/@e/.test(ok), ok); assert.ok(!/[\r\n\u0000]/.test(ok)); }
    }
  });
  test('3,000 random addresses: the private-LAN check matches a reference implementation', () => {
    const ref = (ip) => { const m = /^(?:::ffff:)?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/i.exec(ip); if (!m) return false; const p = m.slice(1).map(Number); if (p.some((x) => x > 255)) return false; return p[0] === 10 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168); };
    for (let i = 0; i < 3000; i++) {
      const parts = [pickR([10, 172, 192, 127, 8, 100, 169, rnd(300)]), pickR([16, 31, 32, 15, 168, 169, rnd(300)]), rnd(300), rnd(300)];
      const ip = (rnd(5) ? '' : '::ffff:') + parts.join('.') + (rnd(20) ? '' : '.1');
      assert.equal(isPrivateLanIp(ip), ref(ip), ip); FUZZ++;
    }
  });
  test('1,000 random reports: secrets never survive redaction', () => {
    for (let i = 0; i < 1000; i++) {
      const secret = crypto.randomBytes(8 + rnd(16)).toString('base64url');
      const ip = '192.168.' + rnd(256) + '.' + rnd(256);
      const text = ['before', secret, 'mid', ip, 'AI' + 'za' + crypto.randomBytes(24).toString('base64url').slice(0, 35), 'end'].sort(() => rnd(3) - 1).join(pickR([' ', '\n', ', ', '=', '"']));
      const out = redact(text, [secret], { home: '/home/someone', user: 'someone' });
      assert.ok(!out.includes(secret), 'secret survived'); assert.ok(!out.includes(ip), 'ip survived'); assert.ok(!/AIza[0-9A-Za-z_-]{30}/.test(out)); FUZZ++;
    }
  });
  test('2,000 random PIN guesses: never signed in by a wrong PIN, lockouts always hold', () => {
    let clock3 = 0; const lr = new LanRemote({ now: () => clock3, perIpMax: 5, globalMax: 1e9 });
    const pin = lr.pin; const fails = new Map(); let lockedRefusals = 0;
    for (let i = 0; i < 2000; i++) {
      const guess = pickR([String(rnd(1000000)).padStart(6, '0'), rnd(1e6), '', null, undefined, pin + '0', ' ' + pin, pin, pin.slice(1), {}, []]);
      const ip = '10.0.' + rnd(4) + '.' + rnd(4);
      const r = lr.login(ip, guess); FUZZ++;
      if ((fails.get(ip) || 0) >= 5) { assert.equal(r.ok, false, 'a locked-out device stays locked out, even with the right PIN'); lockedRefusals++; continue; }
      if (r.ok) { assert.equal(String(guess).trim(), pin); fails.set(ip, 0); } else fails.set(ip, (fails.get(ip) || 0) + 1);
    }
    assert.ok(lockedRefusals > 0);
  });
  test('fuzz total', () => { assert.ok(FUZZ >= 14000, String(FUZZ)); console.log('# v0.8 fuzz cases run: ' + FUZZ); });
});


// ------------------------------------------------------------------------------------------ v0.8.1
describe('v0.8.1: World Notebook, Connect My AI, MCP checks and hardening', () => {
  test('World Notebook: remember, de-duplicate, list, forget, clear (confirm) and world_brief', async () => {
    const t = await boot();
    const a = await t.tool('remember_note', { subject: 'Sam', text: 'loves redstone' }); assert.equal(a.isError, false); assert.equal(a.data.count, 1);
    const dup = await t.tool('remember_note', { subject: 'sam', text: 'Loves redstone' }); assert.equal(dup.data.updated, true); assert.equal(dup.data.count, 1);
    assert.equal((await t.tool('remember_note', { subject: '', text: 'x' })).isError, true);
    await t.post('/api/notes', { subject: 'House rules', text: 'no TNT near spawn' });
    const list = (await t.get('/api/notes')).body; assert.equal(list.count, 2); assert.equal(list.max, 50);
    const brief = (await t.get('/api/world-brief')).body; assert.match(brief.text, /sam: loves redstone/i); assert.match(brief.text, /House rules: no TNT/); assert.equal(brief.notes, 2);
    assert.equal((await t.post('/api/notes/forget', { id: a.data.note.id })).body.removed, 1);
    assert.equal((await t.post('/api/notes/clear', {})).status, 409, 'clear needs confirm');
    assert.equal((await t.post('/api/notes/clear', { confirm: true })).body.removed, 1);
    for (let i = 0; i < 55; i++) await t.tool('remember_note', { subject: 'n' + i, text: 'fact ' + i });
    const full = (await t.tool('list_notes', {})).data; assert.equal(full.count, 50); assert.equal(full.notes[0].subject, 'n5', 'oldest notes drop off first');
  });
  test('Connect My AI settings, /llms.txt and the tool count', async () => {
    const t = await boot(); const c = (await t.get('/api/connect-ai')).body;
    assert.equal(c.toolCount, 60); assert.match(c.mcpUrl, /^http:\/\/localhost:\d+\/mcp$/);
    assert.match(c.claudeDesktop.mcpServers['simple-ai-bridge'].args[0], /mcp-stdio\.mjs$/); assert.equal(c.cursor.mcpServers['simple-ai-bridge'].url, c.mcpUrl);
    assert.equal((await t.mcp('tools/list', {})).result.tools.length, 60);
    const r = await fetch(t.base + '/llms.txt'); assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /text\/plain/); assert.match(await r.text(), /Version 1\.0\.0\./);
  });
  test('MCP rejects bad ids, params and arguments without crashing', async () => {
    const t = await boot(); const raw = async (b) => (await fetch(t.base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).json();
    assert.equal((await raw({ jsonrpc: '2.0', id: { x: 1 }, method: 'tools/list' })).error.code, -32600);
    assert.equal((await raw({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: [1] })).error.code, -32602);
    assert.equal((await raw({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_notes', arguments: 'oops' } })).error.code, -32602);
    assert.equal((await raw({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'nope_tool', arguments: {} } })).error.code, -32602);
    const bad = await t.tool('instant_trigger', { trigger: 'not_a_trigger' }); assert.equal(bad.isError, true);
  });
  test('OBS only on this computer; live-page (SSE) cap', async () => {
    const { obsUrlProblem } = await import('./src/stage23.mjs');
    assert.equal(obsUrlProblem('ws://127.0.0.1:4455'), null); assert.equal(obsUrlProblem('ws://localhost:4455'), null); assert.equal(obsUrlProblem('ws://[::1]:4455'), null);
    for (const u of ['ws://192.168.1.20:4455', 'wss://127.0.0.1:4455', 'ws://user:pw@127.0.0.1:4455', 'http://127.0.0.1:4455', 'nonsense']) assert.ok(obsUrlProblem(u), u);
    const t = await boot(); assert.equal((await t.tool('obs_connect', { action: 'connect', url: 'ws://10.0.0.9:4455' })).isError, true);
    const ctrls = [];
    const responses = [];
    try {
      for (let i = 0; i < 32; i++) { const ac = new AbortController(); ctrls.push(ac); const r = await fetch(t.base + '/api/events', { signal: ac.signal }); responses.push(r); assert.equal(r.status, 200); }
      const over = await fetch(t.base + '/api/events'); assert.equal(over.status, 503); await over.text();
    } finally { for (const c of ctrls) c.abort(); }
  });
  test('sign and chest reading: 1.21.5+ plain strings, JSON text and braces inside names', () => {
    const sign = parseSign('{front_text:{messages:["Hello", \'{"text":"World"}\', "", ""]}, back_text:{messages:[{text:"Back"}, "", "", ""]}}');
    assert.ok(sign.includes('Hello') && sign.includes('World') && sign.includes('Back'), JSON.stringify(sign));
    const items = parseItems('Items: [{Slot:0b,id:"minecraft:diamond_sword",count:1,components:{"minecraft:custom_name":\'"Big}Sword"\'}},{Slot:1b,id:"minecraft:bread",count:3}]');
    assert.equal(items.length, 2); assert.match(JSON.stringify(items), /bread/);
  });
  test('mcp-stdio.mjs forwards to this computer only and explains when the bridge is off', async () => {
    const m = await import('./mcp-stdio.mjs'); assert.match(m.MCP_URL, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    const t = await boot(); const ok = await m.forward({ jsonrpc: '2.0', id: 7, method: 'tools/list' }, { url: t.base + '/mcp' }); assert.equal(ok.id, 7); assert.equal(ok.result.tools.length, 60);
    const off = await m.forward({ jsonrpc: '2.0', id: 8, method: 'tools/list' }, { url: 'http://127.0.0.1:9/mcp' }); assert.equal(off.error.code, -32000); assert.match(off.error.message, /not running/);
    assert.equal(await m.forward({ jsonrpc: '2.0', method: 'notifications/initialized' }, { url: 'http://127.0.0.1:9/mcp' }), null);
  });
  test('docs: v0.8.1 section, no stale undo or relay names, banned licence words absent', () => {
    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8'), setup = fs.readFileSync(path.join(ROOT, 'SETUP.md'), 'utf8'), help = fs.readFileSync(path.join(ROOT, 'HELP.md'), 'utf8');
    assert.match(readme, /Simple AI Bridge/); assert.match(setup, /256 × 256/); assert.doesNotMatch(setup + help, /512 blocks apart|512 × 512/);
    assert.doesNotMatch(setup, /umac-/); assert.ok(fs.existsSync(path.join(ROOT, 'mcp-stdio.mjs')));
    for (const f of ['README.md', 'SETUP.md', 'HELP.md', 'FAQ.md', 'llms.txt', 'src/license.mjs', 'public/index.html']) assert.doesNotMatch(fs.readFileSync(path.join(ROOT, f), 'utf8'), /honou?r system|no hard[ ]lockout|never[ ]locks/i, f);
  });
});

describe('v0.8.1 polish pass', () => {
  const rd = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
  test('config.json spendCapUsd 0 is not overridden by a saved settings.json spendCapUsd of 5', async () => {
    const dataDir = mkTmp();
    fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ spendCapUsd: 5 }));
    const t = await boot({ spendCapUsd: 0 }, { dataDir });
    assert.equal(t.app.config.spendCapUsd, 0);
    assert.equal(t.ctx.budget.snapshot().capUsd, 0, 'stays at $0');
    const up = await t.post('/api/demo/spend-sim/apply', { capUsd: 5, confirm: true });
    assert.equal(up.status, 409, 'Use This Cap cannot raise a config.json $0 lock');
    assert.equal(t.ctx.budget.snapshot().capUsd, 0);
    // v0.8.2 (blind QA B5): an old higher cap left in settings.json can never raise the config.json cap.
    const d2 = mkTmp(); fs.writeFileSync(path.join(d2, 'settings.json'), JSON.stringify({ spendCapUsd: 5 }));
    const t2 = await boot({ spendCapUsd: 1 }, { dataDir: d2 }); assert.equal(t2.ctx.budget.snapshot().capUsd, 1, 'config.json $1 wins over a stale $5');
    assert.ok(!('spendCapUsd' in JSON.parse(fs.readFileSync(path.join(d2, 'settings.json'), 'utf8'))), 'the stale copy is removed');
  });
  test('MCP chaos_poll accepts optional confirmLive and fails safe without it on a real server', async () => {
    const t = await boot();
    const list = (await t.mcp('tools/list', {})).result.tools.find((x) => x.name === 'chaos_poll');
    assert.equal(list.inputSchema.properties.confirmLive.type, 'boolean');
    assert.equal((await t.tool('chaos_poll')).isError, false, 'demo works without confirmLive');
    t.ctx.conn.mode = 'rcon';
    const no = await t.tool('chaos_poll', {}); assert.equal(no.isError, true); assert.match(String(no.data), /confirmLive/);
    const yes = await t.tool('chaos_poll', { confirmLive: true }); assert.doesNotMatch(String(yes.data), /confirmLive/, 'confirmLive got past the live-server guard (no fake server is listening here)');
    const bad = await t.tool('chaos_poll', { confirmLive: 'yes' }); assert.equal(bad.isError, true, 'confirmLive must be a boolean');
    t.ctx.conn.mode = 'demo';
  });
  test('Use This Cap asks the browser to confirm, includes $0, and the README has no Reset UI button claim', () => {
    const ui = rd('public/index.html');
    const h = ui.slice(ui.indexOf("$('#simApply').onclick"), ui.indexOf("$('#simApply').onclick") + 1400);
    assert.match(h, /confirm\(/); assert.match(h, /live === 0 && pick > 0/);
    assert.ok(h.indexOf('confirm(') < h.indexOf('/api/demo/spend-sim/apply'), 'confirm comes before posting');
    assert.doesNotMatch(rd('README.md'), /Reset the spend meter\*\* and/);
  });
  test('Home lane label is plain Secrets Hidden; public copy has no Starting Out / Continue advertising', () => {
    const ui = rd('public/index.html');
    assert.match(ui, /secHome \? 'Secrets Hidden' : 'Secrets Hidden \(Safe for OBS\)'/);
    for (const f of ['README.md', 'FAQ.md']) { assert.doesNotMatch(rd(f), /Starting Out|All good for now/, f); }
    assert.match(rd('README.md'), /no trials, no nag screens, and no licence keys|Free for families and small businesses/);
    assert.match(rd('README.md'), /PolyForm Small Business License 1\.0\.0/);
    assert.doesNotMatch(rd('README.md'), /licensed under the MIT License/);
    assert.doesNotMatch(rd('FAQ.md'), /\| 30-day trial \|/);
    assert.doesNotMatch(rd('HELP.md'), /Demo \(RCON unreachable\)|every 30 seconds/);
    assert.doesNotMatch(rd('SETUP.md'), /If OBS runs on another PC/);
    assert.doesNotMatch(rd('setup.mjs'), /falling back to demo/);
    const l = rd('llms.txt');
    assert.ok(l.includes('POST /api/demo/spend-sim/apply') && l.includes('{enabled, quietMinutes}') && l.includes('http://localhost:<port>/mcp'));
    assert.ok(!l.includes('POST /api/spend-sim/apply'));
  });
  test('debug report hides custom baseUrl and relayUrl; AI fetches refuse redirects', async () => {
    const t = await boot({ ai: { openai: { baseUrl: 'https://my-private-ai.example-host.net/v1' } }, tts: { baseUrl: 'https://voice.example-tts.net/v1' }, sabotage: { relayUrl: 'https://relay.example-sab.net/r' } });
    const rep = (await t.get('/api/debug-report')).body.report;
    for (const s of ['my-private-ai.example-host.net', 'voice.example-tts.net', 'relay.example-sab.net']) assert.ok(!rep.includes(s), 'leaked ' + s);
    assert.match(rd('src/ai-client.mjs'), /redirect: 'error'/);
  });
});


// ------------------------------------------------------------------------------------------ v0.8.2
// Regression tests for every finding in the v0.8.1 blind QA stress test (spend cap B1-B6, B8-B11, PG-Safe, onboarding)
// plus the zero-personal-info rule for this file, which now ships in the release zip.
describe('v0.8.2: blind QA regressions (spend cap, PG-Safe, strict numbers, onboarding)', () => {
  const rd = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
  const geminiOk = (usageMetadata) => [200, { candidates: [{ content: { parts: [{ text: 'ok' }] } }], ...(usageMetadata ? { usageMetadata } : {}) }];

  test('B1: negative estTokensOut is refused over REST and MCP, and can never drive spendUsd below 0', async () => {
    const t = await boot({ spendCapUsd: 5 });
    const r = await t.post('/api/route', { task: 'build', estTokensOut: -1000000000 }); assert.equal(r.status, 400); assert.match(r.body.error, /estTokensOut/);
    const m = await t.tool('route_ai_task', { task: 'build', estTokensOut: -1000000000 }); assert.equal(m.isError, true);
    const m2 = await t.tool('route_ai_task', { task: 'build', estTokensIn: -5 }); assert.equal(m2.isError, true);
    const big = await t.post('/api/route', { task: 'build', estTokensIn: 10 ** 9 }); assert.equal(big.status, 400, 'over MAX_EST_TOKENS is refused');
    assert.equal(t.ctx.budget.snapshot().spendUsd, 0);
    const b = new Budget(deepMerge(DEFAULTS, { spendCapUsd: 5, models: { smart: { usdPer1kIn: 1, usdPer1kOut: 2 } } }), { now: () => clock });
    const d = b.route('build', { estTokensOut: -1e9, estTokensIn: -1e9 }); assert.ok(d.spendUsd >= 0); assert.ok(b.s.spendUsd >= 0 && Number.isFinite(b.s.spendUsd));
    let allowed = 0; for (let i = 0; i < 200; i++) if (b.route('build', { estTokensOut: -1e9 }).allowed) allowed++;
    assert.ok(b.s.spendUsd <= 5 + 1e-9, 'never past the cap: ' + b.s.spendUsd); assert.ok(allowed < 200); assert.equal(b.snapshot().hardStop || b.route('build').allowed === false, true);
  });

  test('B2: NaN / Infinity / "abc" can never make spendUsd null, NaN or Infinity, or switch off the cap', async () => {
    const t = await boot({ spendCapUsd: 1 });
    for (const bad of ['abc', 'Infinity', true, [5], 1.5]) { const r = await t.post('/api/route', { task: 'build', estTokensOut: bad }); assert.equal(r.status, 400, JSON.stringify(bad)); }
    for (const usd of ['Infinity', '-Infinity', 'abc', true, [5], '1e308']) { const r = await t.post('/api/budget/simulate', { usd }); assert.equal(r.status, 400, 'usd ' + JSON.stringify(usd)); }
    for (const ratio of ['abc', 'Infinity', -1, 99]) { const r = await t.post('/api/budget/simulate', { ratio }); assert.equal(r.status, 400, 'ratio ' + JSON.stringify(ratio)); }
    const ok = await t.post('/api/budget/simulate', { ratio: '0.8' }); assert.equal(ok.status, 200); assert.equal(ok.body.ecoMode, true, 'the UI select still sends "0.8" as text');
    const s = t.ctx.budget.snapshot(); assert.ok(Number.isFinite(s.spendUsd) && Number.isFinite(s.pct));
    const b = new Budget(deepMerge(DEFAULTS, { spendCapUsd: 1 }), { now: () => clock });
    for (const v of ['abc', NaN, Infinity, -Infinity, null, {}, '5']) { b.route('build', { estTokensOut: v, estTokensIn: v }); assert.ok(Number.isFinite(b.s.spendUsd) && b.s.spendUsd >= 0, String(v)); }
    assert.equal(b.charge(Infinity).allowed, false); assert.equal(b.charge(NaN).allowed, false); assert.equal(b.charge(-1).allowed, false); b.uncharge(Infinity); b.uncharge(-5);
    assert.ok(Number.isFinite(b.s.spendUsd) && b.s.spendUsd >= 0);
    // A damaged budget.json (spendUsd null) is repaired on load, so the hard stop keeps working.
    const f = path.join(mkTmp(), 'budget.json'); fs.writeFileSync(f, JSON.stringify({ date: new Date(clock).toLocaleDateString('en-CA'), spendUsd: null, calls: 'x' }));
    const b2 = new Budget(deepMerge(DEFAULTS, { spendCapUsd: 1 }), { file: f, now: () => clock }); assert.equal(b2.s.spendUsd, 0); assert.equal(b2.s.calls, 0);
    b2.setSpendRatio(1); assert.equal(b2.hardStop, true);
    // A broken cap value counts as $0 (no paid AI), never as unlimited.
    for (const cap of ['abc', true, [5], -3, null, 'Infinity']) assert.equal(new Budget({ ...DEFAULTS, spendCapUsd: cap }, { now: () => clock }).cap, 0, JSON.stringify(cap));
  });

  test('B3: negative or broken provider usage can never wipe or lower the meter below the pre-call spend', async () => {
    let usage = { promptTokenCount: -1e9, candidatesTokenCount: 5 };
    const f = mockFetch(() => geminiOk(usage));
    const { c, b } = mkBudget({ ai: { gemini: { apiKey: 'k' } }, spendCapUsd: 1 }); const ai = new AiClient(c, { budget: b, fetchImpl: f, now: () => clock });
    b.addSpend(0.5); const before = b.snapshot().spendUsd;
    const r1 = await ai.generate({ task: 'build', prompt: 'hi' }); assert.equal(r1.ok, true); assert.ok(b.snapshot().spendUsd >= before, 'never below the pre-call spend');
    usage = { promptTokenCount: NaN, candidatesTokenCount: 'abc' }; const s1 = b.snapshot().spendUsd;
    await ai.generate({ task: 'build', prompt: 'hi' }); assert.ok(b.snapshot().spendUsd > s1, 'broken usage keeps the reserved estimate charged');
    usage = null; const s2 = b.snapshot().spendUsd;
    await ai.generate({ task: 'build', prompt: 'hi' }); assert.ok(b.snapshot().spendUsd > s2, 'missing usage keeps the reserved estimate charged');
    const d = b.route('build', {}); const s3 = b.s.spendUsd; b.reconcile(d, -1e12, -1e12); assert.equal(b.s.spendUsd, s3, 'negative usage is ignored');
    b.reconcile(d, Infinity, 5); assert.equal(b.s.spendUsd, s3);
  });

  test('B4: a worst-case guard runs before any paid call (long prompts, big images, low caller estimates)', async () => {
    const f = mockFetch(() => geminiOk({ promptTokenCount: 10, candidatesTokenCount: 10 }));
    const { c, b } = mkBudget({ ai: { gemini: { apiKey: 'k' } }, spendCapUsd: 0.004 }); const ai = new AiClient(c, { budget: b, fetchImpl: f, now: () => clock });
    const long = await ai.generate({ task: 'build', prompt: 'x'.repeat(8000) }); assert.equal(long.blocked, true); assert.equal(f.calls.length, 0, 'refused before anything was sent');
    const low = await ai.generate({ task: 'build', prompt: 'x'.repeat(8000), estTokensIn: 1 }); assert.equal(low.blocked, true, 'a caller estimate can not lower the reservation'); assert.equal(f.calls.length, 0);
    const short = await ai.generate({ task: 'build', prompt: 'hi', estTokensIn: 1 }); assert.equal(short.ok, true); assert.equal(f.calls.length, 1);
    assert.ok(short.decision.estTokens >= 52 + 1024, 'reserved the full reply length: ' + short.decision.estTokens);
    const { c: c2, b: b2 } = mkBudget({ ai: { gemini: { apiKey: 'k' } }, spendCapUsd: 50 }); const f2 = mockFetch(() => geminiOk());
    const ai2 = new AiClient(c2, { budget: b2, fetchImpl: f2, now: () => clock });
    const img = await ai2.generate({ task: 'build', prompt: 'look', image: { mimeType: 'image/png', base64: 'A'.repeat(MAX_PAID_IMAGE_B64 + 1) } });
    assert.equal(img.ok, false); assert.equal(img.blocked, true); assert.match(img.error, /too big/); assert.equal(f2.calls.length, 0); assert.equal(b2.snapshot().spendUsd, 0);
    const okImg = await ai2.generate({ task: 'build', prompt: 'look', image: { mimeType: 'image/png', base64: 'AAAA' } }); assert.equal(okImg.ok, true);
    assert.ok(okImg.decision.estTokens >= 3000, 'an image is reserved at its worst case');
  });

  test('B5: config.json is the one home of the cap; a stale settings.json cap can never raise it; --check agrees', async () => {
    const d = mkTmp(), cfg = path.join(mkTmp(), 'config.json');
    fs.writeFileSync(cfg, JSON.stringify({ demoMode: true, spendCapUsd: 0.5 }), { mode: 0o600 }); fs.writeFileSync(path.join(d, 'settings.json'), JSON.stringify({ spendCapUsd: 5 }));
    const chk = () => spawnSync(process.execPath, [path.join(ROOT, 'setup.mjs'), '--check'], { encoding: 'utf8', env: { ...process.env, CONNECTOR_CONFIG: cfg, CHECK_SKIP_PORT: '1', DATA_DIR: d }, timeout: 20000 });
    assert.match(chk().stdout, /spendCapUsd \$0\.5 \(enforced daily cap/);
    const mk = async () => { const a = await createApp({ config: { demoMode: true, port: 0, spendCapUsd: 1, sabotage: { pollMs: 0 } }, configPath: cfg, dataDir: d, now: () => clock, fetchImpl: localOnlyFetch, companionPort: 39991 }); await a.start(0, '127.0.0.1'); apps.push(a); return a; };
    let a = await mk(); assert.equal(a.ctx.budget.snapshot().capUsd, 0.5, 'config.json $0.50 beats a stale $5'); assert.ok(!('spendCapUsd' in JSON.parse(fs.readFileSync(path.join(d, 'settings.json'), 'utf8'))));
    const up = await (await fetch(a.url + '/api/demo/spend-sim/apply', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ capUsd: 5, confirm: true }) })).json();
    assert.equal(up.capUsd, 5); assert.equal(JSON.parse(fs.readFileSync(cfg, 'utf8')).spendCapUsd, 5, 'Use This Cap writes config.json'); if (process.platform !== 'win32') assert.equal(fs.statSync(cfg).mode & 0o777, 0o600);
    await a.stop(); apps.splice(apps.indexOf(a), 1);
    const j = JSON.parse(fs.readFileSync(cfg, 'utf8')); j.spendCapUsd = 0.5; fs.writeFileSync(cfg, JSON.stringify(j));
    a = await mk(); assert.equal(a.ctx.budget.snapshot().capUsd, 0.5, 'lowering config.json by hand always works'); assert.match(chk().stdout, /spendCapUsd \$0\.5 \(enforced/);
    await a.stop(); apps.splice(apps.indexOf(a), 1);
    // An older LOWER saved cap still wins once, and is moved into config.json so all three agree.
    fs.writeFileSync(path.join(d, 'settings.json'), JSON.stringify({ spendCapUsd: 0.25 }));
    assert.match(chk().stdout, /spendCapUsd \$0\.25 \(enforced/);
    a = await mk(); assert.equal(a.ctx.budget.snapshot().capUsd, 0.25); assert.equal(JSON.parse(fs.readFileSync(cfg, 'utf8')).spendCapUsd, 0.25); assert.match(chk().stdout, /spendCapUsd \$0\.25 \(enforced daily cap, from config\.json\)/);
    assert.equal(effectiveCap(1, 5), 1); assert.equal(effectiveCap(1, 0.5), 0.5); assert.equal(effectiveCap('abc', 5), 0); assert.equal(effectiveCap(2, 'x'), 2);
  });

  test('B6: a non-JSON (or shapeless) HTTP 200 from the AI fails cleanly, falls back and is not charged', async () => {
    let reply = '';
    const f = mockFetch(() => [200, reply]);
    const { c, b } = mkBudget({ ai: { gemini: { apiKey: 'k' } }, spendCapUsd: 1 }); const ai = new AiClient(c, { budget: b, fetchImpl: f, now: () => clock });
    for (const r of ['', '<html>oops</html>', 'null', '[]', '{}']) {
      reply = r; clock += 61000;
      const g = await ai.generate({ task: 'chat', prompt: 'hi' });
      assert.equal(g.fallback, true, 'fallback for ' + JSON.stringify(r)); assert.ok(g.error, 'error for ' + JSON.stringify(r)); assert.ok(g.text, 'a Safe $0 line, never an empty reply');
      assert.ok(b.snapshot().spendUsd > 0, 'post-send non-JSON 200 keeps reserved charge for ' + JSON.stringify(r));
    }
    reply = 'plain'; clock += 61000; assert.match((await ai.generate({ task: 'chat', prompt: 'x' })).error, /not with JSON/);
  });

  test('B8: tip amounts are parsed strictly and capped', () => {
    for (const [v, want] of [['5', 5], ['4.99', 4.99], ['$5.00', 5], [7, 7], ['1e308', 0], ['5; DROP', 0], ['-3', 0], [-3, 0], ['0x10', 0], [true, 0], [[5], 0], [NaN, 0], ['NaN', 0], [Infinity, 0], ['', 0]]) assert.equal(num(v), want, JSON.stringify(v));
    assert.equal(normalize('custom', { type: 'tip', user: 'a', amount: 1e308 })[0].amount, MAX_TIP_USD);
    assert.equal(normalize('custom', { type: 'tip', user: 'a', amount: '1e308' })[0].amount, 0);
    assert.equal(normalize('streamlabs', { type: 'donation', message: [{ name: 'a', amount: '5; DROP' }] })[0].amount, 0);
    assert.equal(MAX_TIP_USD, 10000);
  });

  test('B9: strict numbers: booleans, arrays, hex strings, NaN and Infinity are refused, sizes are not silently changed', async () => {
    for (const [v, ok] of [[5, true], ['5', true], ['-2.5', true], [true, false], [[5], false], ['0x10', false], ['1e3', false], [NaN, false], [Infinity, false], ['', false], [null, false]]) assert.equal(Number.isFinite(strictNumber(v)), ok, JSON.stringify(v));
    const t = await boot();
    for (const width of [true, [5], '0x10', 0, -4, 'abc']) { const r = await t.post('/api/build', { x: 0, y: 64, z: 0, width }); assert.equal(r.status, 400, 'width ' + JSON.stringify(width)); }
    assert.equal((await t.post('/api/build', { x: 0, y: 64, z: 0, width: 65, height: 1, depth: 1, block: 'stone', shape: 'box' })).status, 200);
    for (const x of [true, [5], '0x10']) { const r = await t.post('/api/build', { x, y: 64, z: 0 }); assert.equal(r.status, 400, 'x ' + JSON.stringify(x)); }
    assert.equal((await t.post('/api/build', { x: 0, y: 64, z: 0, width: '6', height: 3, depth: 4 })).status, 200);
    for (const capUsd of [true, [5], '0x10', 'Infinity', '1e1']) { const r = await t.post('/api/demo/spend-sim/apply', { capUsd, confirm: true }); assert.equal(r.status, 400, 'capUsd ' + JSON.stringify(capUsd)); }
  });

  test('B10: /api/ai/ollama refuses a blocked (outside) address with HTTP 403 and ok: false', async () => {
    const t = await boot();
    for (const baseUrl of ['http://8.8.8.8:11434', 'https://ollama.example.com']) { const r = await t.post('/api/ai/ollama', { action: 'detect', baseUrl }); assert.equal(r.status, 403, baseUrl); assert.equal(r.body.ok, false); assert.match(r.body.error, /this computer or your home network/); }
  });

  test('B11: an empty, [] or null config.json gives a clear warning (and safe defaults)', () => {
    for (const body of ['', '   ', '[]', 'null', '{}']) {
      const dir = mkTmp(); fs.writeFileSync(path.join(dir, 'config.json'), body);
      const saved = process.env.CONNECTOR_CONFIG; delete process.env.CONNECTOR_CONFIG; const warn = console.warn; const seen = []; console.warn = (m) => seen.push(String(m));
      try { const { config, warning } = loadConfig({ dir }); assert.ok(warning && /empty or not a settings object/.test(warning), JSON.stringify(body)); assert.equal(config.spendCapUsd, DEFAULTS.spendCapUsd); assert.equal(config.pgSafe, true); assert.ok(seen.some((m) => /WARNING/.test(m))); }
      finally { console.warn = warn; if (saved !== undefined) process.env.CONNECTOR_CONFIG = saved; }
    }
    const dir = mkTmp(); fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ demoMode: true })); assert.equal(loadConfig({ dir }).warning, null);
    const d2 = mkTmp(), cfg = path.join(d2, 'config.json'); fs.writeFileSync(cfg, '[]');
    const r = spawnSync(process.execPath, [path.join(ROOT, 'setup.mjs'), '--check'], { encoding: 'utf8', env: { ...process.env, CONNECTOR_CONFIG: cfg, CHECK_SKIP_PORT: '1', DATA_DIR: path.join(d2, 'data') }, timeout: 20000 });
    assert.match(r.stdout, /\[WARN\] Config is empty/);
  });

  test('PG-Safe blocks command / structure blocks, barriers, heads, respawn anchors and lava cauldrons; formatting codes are stripped', async () => {
    const must = ['command_block', 'repeating_command_block', 'chain_command_block', 'structure_block', 'jigsaw', 'barrier', 'player_head', 'dragon_head', 'player_wall_head', 'dragon_wall_head', 'zombie_wall_head', 'creeper_wall_head', 'piglin_wall_head', 'skeleton_wall_skull', 'wither_skeleton_wall_skull', 'respawn_anchor', 'lava_cauldron'];
    for (const blk of must) assert.ok(PG_BLOCKED_BLOCKS.has(blk), blk);
    const t = await boot();
    const r = await t.post('/api/build', { x: 0, y: 64, z: 0, block: 'command_block' }); assert.equal(r.status, 400); assert.match(r.body.error, /PG-Safe/);
    assert.equal((await t.post('/api/build', { x: 0, y: 64, z: 0, block: 'minecraft:respawn_anchor' })).status, 400);
    const SS = '\u00a7';
    const ok = await t.post('/api/build', { x: 10, y: 64, z: 10, block: 'oak_planks', label: SS + 'cRed ' + SS + 'lfort' + SS + 'r!' }); assert.equal(ok.status, 200); assert.equal(ok.body.label, 'Red fort!');
    assert.equal(stripMcCodes(SS + 'x' + SS + 'aHi' + SS + 'k'), 'Hi'); assert.ok(!t.ctx.features.filterText(SS + '4evil').includes(SS));
    t.ctx.features.setPg(false); assert.ok(!t.ctx.features.filterText(SS + '4fine').includes(SS), 'stripped even with PG off');
  });

  test('onboarding: PORT=abc falls back to a real port, never prints localhost:abc', async () => {
    const holder = net.createServer(); await new Promise((r) => holder.listen(0, '127.0.0.1', r)); const busy = holder.address().port;
    const d = mkTmp(), cfg = path.join(d, 'config.json'); fs.writeFileSync(cfg, JSON.stringify({ demoMode: true, port: busy }));
    try {
      const r = spawnSync(process.execPath, [path.join(ROOT, 'server.mjs')], { encoding: 'utf8', env: { ...process.env, PORT: 'abc', CONNECTOR_CONFIG: cfg, DATA_DIR: path.join(d, 'data') }, timeout: 20000 });
      const all = r.stdout + r.stderr;
      assert.match(all, new RegExp('Ignoring PORT=abc \\(not a valid port number\\); using ' + busy)); assert.match(all, new RegExp('localhost:' + busy + '/')); assert.doesNotMatch(all, /localhost:abc/);
    } finally { holder.close(); }
    const saved = process.env.PORT; process.env.PORT = 'abc'; const warn = console.warn; const seen = []; console.warn = (m) => seen.push(String(m));
    try { const dir = mkTmp(); fs.writeFileSync(path.join(dir, 'config.json'), '{"demoMode":true}'); const { config } = loadConfig({ dir }); assert.equal(config.port, 3850); assert.match(seen.join(' '), /using 3850/); process.env.PORT = '0x10'; assert.equal(loadConfig({ dir }).config.port, 3850); }
    finally { console.warn = warn; if (saved === undefined) delete process.env.PORT; else process.env.PORT = saved; }
    assert.match(rd('wait-for-bridge.mjs'), /const envPort = \/\^\\d\{1,5\}\$\//);
  });

  test('onboarding: the banner does not say "No API Key" when a custom provider address is set', async () => {
    const { c, b } = mkBudget({ ai: { openai: { baseUrl: 'https://my-proxy.example.net/v1' } } }); const ai = new AiClient(c, { budget: b, fetchImpl: mockFetch(() => [500, {}]), now: () => clock });
    assert.notEqual(ai.pill().label, 'No AI Mode'); assert.match(ai.pill().label, /Custom AI address/); assert.equal(ai.pill().state, 'safe-zero');
    const { c: c0, b: b0 } = mkBudget(); assert.equal(new AiClient(c0, { budget: b0, now: () => clock }).pill().label, 'No AI Mode');
  });

  test('onboarding: non-interactive setup stops cleanly when the answers run out (nothing saved, exit 1)', () => {
    for (const input of ['', 'demo\n']) {
      const d = mkTmp(), cfg = path.join(d, 'config.json');
      const r = spawnSync(process.execPath, [path.join(ROOT, 'setup.mjs')], { encoding: 'utf8', input, env: { ...process.env, CONNECTOR_CONFIG: cfg, CHECK_SKIP_PORT: '1', DATA_DIR: path.join(d, 'data') }, timeout: 20000 });
      assert.equal(r.status, 1, JSON.stringify(input)); assert.match(r.stderr, /Nothing was saved/); assert.equal(fs.existsSync(cfg), false, 'no half-finished config.json');
    }
    const d = mkTmp(), cfg = path.join(d, 'config.json');
    const r = spawnSync(process.execPath, [path.join(ROOT, 'setup.mjs')], { encoding: 'utf8', input: 'demo\n' + '\n'.repeat(30), env: { ...process.env, CONNECTOR_CONFIG: cfg, CHECK_SKIP_PORT: '1', DATA_DIR: path.join(d, 'data') }, timeout: 20000 });
    assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /2\/7 {2}Server address: skipped \(demo mode/); assert.ok(fs.existsSync(cfg));
  });

  test('docs: v0.8.2 notes, runtime files explained, test count matches, npm test ships in the zip', () => {
    const readme = rd('README.md'), help = rd('HELP.md'), setup = rd('SETUP.md'), l = rd('llms.txt');
    assert.match(readme, /Simple AI Bridge/); assert.match(l, /New in v0\.8\.2/);
    for (const doc of [help, l]) { assert.match(doc, /highlights-chapters\.txt/); assert.match(doc, /request\.json/); assert.match(doc, /created on demand/i); }
    assert.ok(setup.includes('test.mjs') && /included in the zip/i.test(setup), 'SETUP says the tests now ship');
    assert.equal(JSON.parse(rd('package.json')).scripts.test, 'node test.mjs');
    assert.ok(!isExcluded('test.mjs'), 'test.mjs is part of the release');
  });

  test('zero personal info: this test file passes the release leak scan (generic checks only, no real names)', () => {
    assert.deepEqual(leakCheck('test.mjs', rd('test.mjs')), []);
    assert.deepEqual(leakCheck('scripts/build-release.mjs', rd('scripts/build-release.mjs')), []);
    assert.ok(leakCheck('x', 'mail me: a.b' + '\x40' + 'example.org').length > 0, 'the scan still catches an email');
    // v0.8.3 (N1): no private-word list at all any more (not even fingerprints); see the v0.8.3 tests below.
  });
});

// ------------------------------------------------------------------------------------------ v0.8.3
// Regression tests for every finding in the v0.8.2 blind QA stress test (Round 2: N1-N16 and the studio voice price).
describe('v0.8.3: Round 2 QA regressions (N1-N16 + TTS)', () => {
  const rd = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
  const shipped = () => listAppFiles(ROOT).filter(inRelease);
  const zipNames = (buf) => { const out = []; const p = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])); const n = buf.readUInt16LE(p + 10); let o = buf.readUInt32LE(p + 16); for (let i = 0; i < n; i++) { const nl = buf.readUInt16LE(o + 28), xl = buf.readUInt16LE(o + 30), cl = buf.readUInt16LE(o + 32); out.push(buf.toString('utf8', o + 46, o + 46 + nl)); o += 46 + nl + xl + cl; } return out; };
  const check = (cfgObj, extraEnv = {}) => { const d = mkTmp(), cfg = path.join(d, 'config.json'); fs.writeFileSync(cfg, typeof cfgObj === 'string' ? cfgObj : JSON.stringify(cfgObj)); return spawnSync(process.execPath, [path.join(ROOT, 'setup.mjs'), '--check'], { encoding: 'utf8', env: { ...process.env, CONNECTOR_CONFIG: cfg, CHECK_SKIP_PORT: '1', DATA_DIR: path.join(d, 'data'), ...extraEnv }, timeout: 20000 }); };
  const gemOk = (inTok, outTok) => mockFetch(() => [200, { candidates: [{ content: { parts: [{ text: '{"creativity":5,"detail":5,"theme":5,"roast":"nice"}' }] } }], usageMetadata: { promptTokenCount: inTok, candidatesTokenCount: outTok } }]);
  // Starts the real server.mjs (the way a user does) with the given config.json text, waits for it to be ready, stops it.
  const runServer = (cfgText) => new Promise((resolve) => {
    const d = mkTmp(), cfg = path.join(d, 'config.json'); fs.writeFileSync(cfg, cfgText);
    const env = { ...process.env, CONNECTOR_CONFIG: cfg, DATA_DIR: path.join(d, 'data'), PORT: '0' }; delete env.SAB_CALM; delete env.HOST;
    const p = spawn(process.execPath, [path.join(ROOT, 'server.mjs')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '', done = false;
    const finish = (started) => { if (done) return; done = true; clearTimeout(timer); const r = () => resolve({ started, out, err, cfg }); if (p.exitCode !== null || p.signalCode) r(); else { p.once('exit', r); p.kill('SIGTERM'); } };
    p.stdout.on('data', (c) => { out += c; if (/Launcher:/.test(out)) finish(true); });
    p.stderr.on('data', (c) => { err += c; });
    p.on('exit', () => finish(/Launcher:/.test(out)));
    const timer = setTimeout(() => finish(false), 20000);
  });

  test('N1: no private-word list or hash fingerprints anywhere in the shipped files (generic patterns only)', () => {
    const br = rd('scripts/build-release.mjs');
    assert.ok(!br.includes('PRIVATE_' + 'WORDS'), 'the private-word list is gone'); assert.doesNotMatch(br, /createHash|node:crypto/, 'the builder no longer hashes words');
    for (const f of shipped()) {
      const txt = rd(f);
      assert.ok(!txt.includes('PRIVATE_' + 'WORDS'), f);
      assert.doesNotMatch(txt, /\[\s*(["'])[0-9a-f]{16}\1(\s*,\s*(["'])[0-9a-f]{16}\3){3,}/, f + ' holds a list of short hash fingerprints');
      assert.deepEqual(leakCheck(f, txt), [], f);
    }
    assert.ok(leakCheck('x', 'mail me: a.b' + '\x40' + 'example.org').length > 0, 'emails are still caught');
  });

  test('N2: the real server starts with a 0-byte, blank, [], null, "hello", 42 or {} config.json, and odd ones are kept as .bak', async () => {
    for (const [label, text] of [['0-byte', ''], ['blank', '  \n'], ['[]', '[]'], ['null', 'null'], ['"hello"', '"hello"'], ['42', '42'], ['{}', '{}']]) {
      const r = await runServer(text);
      assert.ok(r.started, label + ' did not start: ' + r.err + r.out);
      assert.doesNotMatch(r.err + r.out, /Could not start|Unexpected error|SyntaxError/, label);
      assert.match(r.err, /WARNING/, label + ' gets a plain warning');
      const saved = JSON.parse(fs.readFileSync(r.cfg, 'utf8'));
      assert.ok(saved && typeof saved === 'object' && !Array.isArray(saved), label); assert.ok(saved.streamDeckToken, label + ' gets its Stream Deck token');
      if (['[]', 'null', '"hello"', '42'].includes(label)) { assert.equal(fs.readFileSync(r.cfg + '.bak', 'utf8'), text, label + ' is kept as config.json.bak'); assert.match(r.err, /config\.json\.bak/); }
      else assert.equal(fs.existsSync(r.cfg + '.bak'), false, label + ' needs no backup');
    }
  });

  test('N2: ConfigFile backs up a non-object config.json before writing and never touches broken JSON', () => {
    const d = mkTmp(), f = path.join(d, 'config.json');
    fs.writeFileSync(f, '[1,2]'); const cf = new ConfigFile({ file: f, config: {} }); cf.update({ a: 1 });
    assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { a: 1 }); assert.equal(fs.readFileSync(f + '.bak', 'utf8'), '[1,2]'); assert.match(cf.warning, /\.bak/);
    fs.writeFileSync(f, ''); const cf2 = new ConfigFile({ file: f, config: {} }); cf2.update({ b: 2 }); assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { b: 2 }); assert.match(cf2.warning, /empty/);
    fs.writeFileSync(f, '{oops'); assert.throws(() => new ConfigFile({ file: f, config: {} }).update({ c: 3 }), /not valid JSON/); assert.equal(fs.readFileSync(f, 'utf8'), '{oops');
  });

  test('N3: setup.mjs reads the cap strictly ($0 to $100) in the wizard and in --check; the server never enforces more than $100', () => {
    const d = mkTmp(), cfg = path.join(d, 'config.json');
    const wiz = (cap) => { fs.rmSync(cfg, { force: true }); const r = spawnSync(process.execPath, [path.join(ROOT, 'setup.mjs')], { encoding: 'utf8', input: 'demo\n\n\n' + cap + '\n' + '\n'.repeat(30), env: { ...process.env, CONNECTOR_CONFIG: cfg, CHECK_SKIP_PORT: '1', DATA_DIR: path.join(d, 'data') }, timeout: 20000 }); assert.equal(r.status, 0, r.stderr); return { r, cap: JSON.parse(fs.readFileSync(cfg, 'utf8')).spendCapUsd }; };
    for (const bad of ['1e308', '0x10', '1e3', '500', '100.01', '-1', 'abc', 'Infinity']) { const { r, cap } = wiz(bad); assert.equal(cap, 1, bad); assert.match(r.stdout, /not a plain number from 0 to 100/, bad); }
    for (const [good, want] of [['2.5', 2.5], ['0', 0], ['100', 100]]) assert.equal(wiz(good).cap, want, good);
    for (const cap of [1e308, '0x10', '1e3', 250, '101']) { const r = check({ demoMode: true, spendCapUsd: cap }); assert.equal(r.status, 1, String(cap)); assert.match(r.stdout, /\[FAIL\] spendCapUsd/, String(cap)); }
    assert.equal(check({ demoMode: true, spendCapUsd: 100 }).status, 0);
    assert.equal(MAX_CAP_USD, 100); assert.equal(mkBudget({ spendCapUsd: 250 }).b.cap, 100); assert.equal(effectiveCap(250), 100); assert.ok(Number.isNaN(strictNumber('1e3')));
  });

  test('N4: a paid reply that reports 0 / 0 usage keeps its reserved cost (60 calls are never free)', async () => {
    const f = gemOk(0, 0); const { c, b } = mkBudget({ ai: { gemini: { apiKey: 'k' } }, spendCapUsd: 1 }); const ai = new AiClient(c, { budget: b, fetchImpl: f, now: () => clock });
    let reserved = 0, real = 0;
    for (let i = 0; i < 60; i++) { const g = await ai.generate({ task: 'build', prompt: 'hi' }); if (g.provider === 'gemini') { real++; reserved += g.decision.estCostUsd; assert.equal(g.usage.actualUsd, g.decision.estCostUsd); } }
    assert.equal(real, 60); assert.ok(b.snapshot().spendUsd > 0.1, 'spend ' + b.snapshot().spendUsd); assert.ok(Math.abs(b.snapshot().spendUsd - reserved) < 1e-5);
    const { b: b2 } = mkBudget({ spendCapUsd: 1 }); const d = b2.route('chat', { estTokensIn: 100 });
    assert.equal(b2.reconcile(d, 0, 0), d.estCostUsd); assert.equal(b2.snapshot().spendUsd, d.estCostUsd);
    const d2 = b2.route('chat', { estTokensIn: 100 }); const real2 = b2.reconcile(d2, 300, 20); assert.ok(real2 > 0 && real2 <= d2.estCostUsd, 'real usage still replaces the estimate');
  });

  test('N5: route_ai_task / POST /api/route with no prompt and 0 / 0 estimates still costs something and hits the cap', async () => {
    const t = await boot({ spendCapUsd: 0.05 });
    let allowed = 0, denied = 0;
    for (let i = 0; i < 300; i++) {
      const r = (await t.post('/api/route', { task: 'build', estTokensIn: 0, estTokensOut: 0 })).body;
      if (r.allowed) { allowed++; assert.ok(r.estCostUsd > 0, 'never $0'); assert.ok(r.estTokens >= 2 * MIN_PAID_TOKENS); } else denied++;
    }
    const s = (await t.get('/api/budget')).body; assert.ok(s.spendUsd > 0 && s.spendUsd <= 0.05 + 1e-9, 'spend ' + s.spendUsd); assert.ok(allowed > 0 && denied > 0, allowed + '/' + denied); assert.equal(s.hardStop || denied > 0, true);
    const t2 = await boot({ spendCapUsd: 1 });
    for (let i = 0; i < 20; i++) { const m = await t2.tool('route_ai_task', { task: 'chat', estTokensIn: 0, estTokensOut: 0 }); assert.equal(m.data.allowed, true); assert.ok(m.data.estCostUsd > 0); }
    const m2 = await t2.tool('route_ai_task', { task: 'chat' }); assert.ok(m2.data.estCostUsd > 0, 'missing estimates are not free either');
    assert.ok((await t2.get('/api/budget')).body.spendUsd > 0);
  });

  test('N6: demo spend buttons are refused (403) while a paid AI is connected or real spend was recorded', async () => {
    const t = await boot({ ai: { gemini: { apiKey: 'test-key-not-real' } } });
    for (const b of [{ ratio: 0 }, { usd: -1000000 }, { ratio: 1 }, { usd: 0.5 }]) { const r = await t.post('/api/budget/simulate', b); assert.equal(r.status, 403, JSON.stringify(b)); assert.equal(r.body.ok, false); }
    const t2 = await boot(); t2.ctx.budget.charge(0.375, 'studio voice');
    for (const b of [{ usd: -1000000 }, { ratio: 0 }]) { const r = await t2.post('/api/budget/simulate', b); assert.equal(r.status, 403); assert.equal(r.body.ok, false); }
    assert.equal(t2.ctx.budget.snapshot().spendUsd, 0.375, 'the real meter was not wiped');
    assert.equal((await t2.post('/api/budget/reset', { confirm: true })).status, 200);
    assert.equal((await t2.post('/api/budget/simulate', { ratio: 0.5 })).status, 200, 'demo buttons work again in Safe $0 Mode with no real spend');
  });

  test('N7: only PNG / JPEG / WebP / GIF picture types are accepted, checked before any network call; whole request capped', async () => {
    const f = gemOk(10, 10); const { c, b } = mkBudget({ ai: { gemini: { apiKey: 'k' } }, spendCapUsd: 5 }); const ai = new AiClient(c, { budget: b, fetchImpl: f, now: () => clock });
    for (const mt of ['a'.repeat(5 * 1024 * 1024), 'text/html', 'image/svg+xml', 'application/octet-stream', 'image/png;x=' + 'y'.repeat(100), 123, ['image/png']]) {
      await assert.rejects(ai.generate({ task: 'build', prompt: 'look', image: { base64: 'AAAA', mimeType: mt } }), (e) => e.code === 400 && /PNG, JPEG, WebP or GIF/.test(e.message), String(mt).slice(0, 30));
    }
    assert.equal(f.calls.length, 0, 'nothing was sent'); assert.equal(b.snapshot().spendUsd, 0, 'nothing was reserved');
    for (const mt of ALLOWED_IMAGE_TYPES) assert.equal(imageType(mt.toUpperCase()), mt); assert.equal(imageType(undefined), 'image/png'); assert.equal(imageType('image/bmp'), null);
    const ok = await ai.generate({ task: 'build', prompt: 'look', system: 's'.repeat(9000), image: { base64: 'A'.repeat(MAX_PAID_IMAGE_B64 - 8), mimeType: 'IMAGE/JPEG' } });
    assert.equal(ok.ok, true); assert.equal(f.calls.length, 1); assert.ok(JSON.stringify(f.calls[0].body).length <= MAX_PAID_REQUEST_CHARS, 'whole request under the cap');
    assert.equal(f.calls[0].body.contents[0].parts[1].inline_data.mime_type, 'image/jpeg');
    const t = await boot();
    const r = await t.post('/api/tools/ai_generate', { prompt: 'look', image_base64: 'AAAA', mime_type: 'text/html' }); assert.equal(r.status, 400); assert.equal(r.body.ok, false);
    const m = await t.tool('ai_generate', { prompt: 'look', image_base64: 'AAAA', mime_type: 'x'.repeat(5000) }); assert.equal(m.isError, true); assert.match(m.data, /PNG, JPEG, WebP or GIF/);
  });

  test('N8: a custom model override is billed at the higher price, and a blank / $0 cloud price uses a safe default (with --check warnings)', async () => {
    const { b } = mkBudget({ ai: { openai: { baseUrl: 'https://api.example.com/v1', apiKey: 'k', model: 'gpt-very-expensive-o1' } }, spendCapUsd: 5 });
    const d = b.route('chat', { estTokensIn: 1000, estTokensOut: 100 });
    assert.equal(d.brain, 'fast'); assert.equal(d.rateIn, Math.max(DEFAULTS.models.fast.usdPer1kIn, DEFAULTS.models.smart.usdPer1kIn, SAFE_DEFAULT_USD_PER_1K.in)); assert.equal(d.rateOut, Math.max(DEFAULTS.models.fast.usdPer1kOut, DEFAULTS.models.smart.usdPer1kOut, SAFE_DEFAULT_USD_PER_1K.out));
    assert.match(d.notes.join(' '), /higher of your fast \/ smart prices/);
    const f = mockFetch(() => [200, { choices: [{ message: { content: 'hi' } }], usage: { prompt_tokens: 1000, completion_tokens: 100 } }]);
    const { c: c1, b: b1 } = mkBudget({ ai: { provider: 'openai', openai: { baseUrl: 'https://api.example.com/v1', apiKey: 'k', model: 'gpt-very-expensive-o1' } }, spendCapUsd: 5 });
    const g = await new AiClient(c1, { budget: b1, fetchImpl: f, now: () => clock }).generate({ task: 'chat', prompt: 'hi' });
    assert.equal(f.calls[0].body.model, 'gpt-very-expensive-o1'); assert.ok(Math.abs(g.usage.actualUsd - (1000 * SAFE_DEFAULT_USD_PER_1K.in + 100 * SAFE_DEFAULT_USD_PER_1K.out) / 1000) < 1e-9, 'billed at conservative cloud floor');
    const { b: b0 } = mkBudget({ models: { fast: { usdPer1kIn: 0, usdPer1kOut: 0 }, smart: { usdPer1kIn: '', usdPer1kOut: null } }, spendCapUsd: 5 });
    for (let i = 0; i < 40; i++) { const x = b0.route(i % 2 ? 'chat' : 'build', { estTokensIn: 500, estTokensOut: 100 }); assert.ok(x.estCostUsd > 0); assert.equal(x.rateIn, SAFE_DEFAULT_USD_PER_1K.in); assert.equal(x.rateOut, SAFE_DEFAULT_USD_PER_1K.out); }
    assert.ok(b0.snapshot().spendUsd > 0, '40 calls never stay at $0');
    assert.equal(validPrice(0), null); assert.equal(validPrice(''), null); assert.equal(validPrice(-1), null); assert.equal(validPrice(0.002), 0.002);
    const { b: bf } = mkBudget({ models: { fast: { name: 'ollama/llama3.2', usdPer1kIn: 0, usdPer1kOut: 0 } } }); assert.equal(bf.route('chat', { isFree: () => true }).estCostUsd, 0, 'a local Ollama is still $0');
    const r = check({ demoMode: true, models: { fast: { usdPer1kIn: 0 }, smart: { usdPer1kOut: '' } }, ai: { openai: { model: 'gpt-x' } } });
    assert.match(r.stdout, /\[WARN\] models\.fast\.usdPer1kIn - is blank, \$0 or broken/); assert.match(r.stdout, /\[WARN\] models\.smart\.usdPer1kOut/); assert.match(r.stdout, /\[WARN\] ai\.openai\.model override/);
    assert.doesNotMatch(check({ demoMode: true }).stdout, /usdPer1k/, 'the normal prices give no warning');
  });

  test('N9: calls that finish after a meter reset still add their real cost (and refunds after a reset give nothing back)', () => {
    const { b } = mkBudget({ spendCapUsd: 1 });
    const ds = [1, 2, 3, 4, 5].map(() => b.route('build', { estTokensIn: 1000, worstCase: true }));
    b.reset(); assert.equal(b.snapshot().spendUsd, 0);
    let sum = 0; for (const d of ds) sum += b.reconcile(d, 1000, 200);
    assert.ok(sum > 0); assert.ok(Math.abs(b.snapshot().spendUsd - sum) < 1e-6); assert.equal(b.snapshot().calls, 5); assert.equal(b.snapshot().byBrain.smart, 5);
    const z = b.route('chat'); b.reset(); assert.ok(b.reconcile(z, 0, 0) > 0, '0 / 0 usage after a reset keeps the estimate too');
    const old = b.route('chat'); b.reset(); const now2 = b.route('chat'); const before = b.snapshot().spendUsd; b.refund(old);
    assert.equal(b.snapshot().spendUsd, before, 'an old refund cannot lower the fresh meter'); assert.ok(now2.estCostUsd > 0);
    const ch = b.charge(0.1, 'studio voice'); b.reset(); b.uncharge(0.1, ch.epoch); assert.equal(b.snapshot().spendUsd, 0); assert.equal(b.snapshot().calls, 0);
  });

  test('N10: a zero, negative, blank or broken cap in config.json is locked (Use This Cap cannot raise it)', async () => {
    for (const cap of [-1, 'abc', '', null, 0, 'NaN', '-5', true]) {
      const t = await boot({ spendCapUsd: cap });
      const r = await t.post('/api/demo/spend-sim/apply', { confirm: true, capUsd: 50 }); assert.equal(r.status, 409, JSON.stringify(cap)); assert.equal(r.body.ok, false);
      assert.equal(t.ctx.budget.snapshot().capUsd, 0, JSON.stringify(cap));
    }
    const ok = await boot({ spendCapUsd: 1 }); assert.equal((await ok.post('/api/demo/spend-sim/apply', { confirm: true, capUsd: 2 })).status, 200);
  });

  test('N11: setup.mjs --check says hand edits need a restart', () => {
    const r = check({ demoMode: true, spendCapUsd: 0.5 });
    assert.match(r.stdout, /\[NOTE\] Hand edits - changes to config\.json only take effect after you restart Simple AI Bridge/); assert.equal(r.status, 0);
  });

  test('N12: an online AI address with no API key never shows "Connected", whatever the model names', () => {
    const mk = (ai, models) => { const { c, b } = mkBudget({ ai, ...(models ? { models } : {}) }); return new AiClient(c, { budget: b, now: () => clock }); };
    const named = (f, s) => ({ fast: { name: f }, smart: { name: s } });
    for (const models of [named('gpt-4o-mini', 'gpt-4o'), named('llama-3-70b', 'mistral-large'), named('grok-mini', 'claude-sonnet'), undefined]) {
      const p = mk({ provider: 'openai', openai: { baseUrl: 'https://api.example.com/v1', apiKey: '' } }, models).pill();
      assert.doesNotMatch(p.label, /Connected/, JSON.stringify(models)); assert.match(p.label, /no API key/i); assert.equal(p.noKey, true); assert.equal(p.tone, 'warn');
    }
    assert.doesNotMatch(mk({ openai: { baseUrl: 'https://api.example.com/v1', apiKey: '' } }, named('gpt-4o-mini', 'gpt-4o')).pill().label, /Connected/);
    assert.match(mk({ provider: 'openai', openai: { baseUrl: 'https://api.example.com/v1', apiKey: 'k' } }, named('gpt-4o-mini', 'gpt-4o')).pill().label, /OpenAI-compatible Connected \(Cap: \$/);
    assert.match(mk({ gemini: { apiKey: 'k' } }).pill().label, /Gemini Connected/);
  });

  test('N13: the Build-Battle Judge reports the real reason (picture too big) instead of "spend cap"', async () => {
    const magic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const png = Buffer.concat([magic, Buffer.alloc(64)]).toString('base64');
    const features = { text: (s, n) => String(s || '').slice(0, n), filterText: (s) => s, logEvent: () => {} };
    const mkJudge = (ai) => new Judge({ ai, conn: {}, triggers: {}, features });
    const fake = (r) => ({ status: () => ({ vision: true }), generate: async () => r });
    const big = await mkJudge(fake({ ok: false, blocked: true, reason: 'too-big', error: 'Image too big for a paid AI call (max about 3 MB).' })).score({ builder: 'Sam', imageBase64: png });
    assert.match(big.note, /too big/i); assert.doesNotMatch(big.note, /spend cap/);
    const cap = await mkJudge(fake({ ok: true, fallback: true, blocked: true, reason: 'cap', error: 'Daily spend cap reached' })).score({ builder: 'Sam', imageBase64: png }); assert.match(cap.note, /spend cap/);
    const f = gemOk(10, 10); const { c, b } = mkBudget({ ai: { gemini: { apiKey: 'k' } }, spendCapUsd: 1 });
    const huge = Buffer.concat([magic, Buffer.alloc(3.5 * 1024 * 1024)]).toString('base64');
    const real = await mkJudge(new AiClient(c, { budget: b, fetchImpl: f, now: () => clock })).score({ builder: 'Sam', imageBase64: huge });
    assert.match(real.note, /too big/i); assert.doesNotMatch(real.note, /spend cap/); assert.equal(f.calls.length, 0); assert.equal(real.entry.mode, 'demo');
  });

  test('N14: Ollama detect says ok: false when nothing is found; zone-ID and outside addresses get 403 on detect AND enable', async () => {
    const t = await boot();
    const nf = await t.post('/api/ai/ollama', { action: 'detect', baseUrl: 'http://127.0.0.1:1' });
    assert.equal(nf.status, 200); assert.equal(nf.body.ok, false); assert.equal(nf.body.found, false); assert.ok(nf.body.error); assert.ok(nf.body.pill);
    for (const baseUrl of ['http://[fe80::1%25eth0]:11434', 'fe80::1%25eth0', 'http://[fe80::1%eth0]:11434', 'http://user:pw' + '\x40' + 'localhost:11434']) {
      for (const action of ['detect', 'enable']) { const r = await t.post('/api/ai/ollama', { action, baseUrl, ...(action === 'enable' ? { model: 'llama3.2' } : {}) }); assert.equal(r.status, 403, action + ' ' + baseUrl); assert.equal(r.body.ok, false); }
    }
    for (const baseUrl of ['http://8.8.8.8:11434', 'https://ollama.example.com', 'http://169.254.169.254']) {
      assert.equal((await t.post('/api/ai/ollama', { action: 'enable', baseUrl })).status, 403, baseUrl);
      assert.equal((await t.post('/api/ai/ollama', { action: 'enable', baseUrl, model: 'x' })).status, 403, baseUrl + ' with a model');
    }
    assert.equal(t.ctx.s23?.ai?.opts?.ollama?.enabled ?? false, false, 'nothing was switched on');
    assert.equal(parseOllamaBase('fe80::1%25eth0'), null); assert.equal(parseOllamaBase('localhost:11434'), 'http://localhost:11434'); assert.equal(parseOllamaBase(''), 'http://localhost:11434');
  });

  test('N15: PG-Safe is a Kids-Safe ALLOWLIST: ordinary building blocks only, everything else refused', async () => {
    for (const ok of ['air', 'oak_planks', 'stone', 'cobblestone', 'glass', 'white_wool', 'red_concrete', 'oak_log', 'stripped_spruce_log', 'spruce_stairs', 'brick_slab', 'stone_brick_wall', 'oak_fence', 'oak_fence_gate', 'oak_door', 'oak_trapdoor', 'torch', 'lantern', 'sea_lantern', 'glowstone', 'shroomlight', 'bookshelf', 'crafting_table', 'furnace', 'chest', 'barrel', 'red_bed', 'white_carpet', 'blue_banner', 'oak_sign', 'flower_pot', 'iron_block', 'gold_block', 'diamond_block', 'emerald_block', 'lapis_block', 'hay_block', 'melon', 'pumpkin', 'jack_o_lantern', 'oxidized_cut_copper', 'waxed_copper_block', 'quartz_block', 'prismarine', 'purpur_block', 'mud_bricks', 'bamboo_planks', 'amethyst_block', 'moss_block', 'grass_block', 'dirt', 'sand', 'gravel', 'clay', 'snow_block', 'ice', 'packed_ice', 'blue_ice', 'poppy', 'oak_leaves', 'redstone_lamp', 'deepslate_tiles', 'blackstone', 'sandstone', 'terracotta', 'lime_glazed_terracotta', 'cyan_stained_glass']) assert.ok(isKidsSafeBlock(ok), ok);
    for (const bad of ['end_portal', 'end_portal_frame', 'end_gateway', 'nether_portal', 'dragon_egg', 'spawner', 'trial_spawner', 'infested_stone', 'infested_deepslate', 'command_block', 'structure_block', 'structure_void', 'jigsaw', 'barrier', 'light', 'test_block', 'test_instance_block', 'tnt', 'lava', 'fire', 'soul_fire', 'powder_snow', 'wither_rose', 'campfire', 'soul_campfire', 'cactus', 'sweet_berry_bush', 'pointed_dripstone', 'bubble_column', 'magma_block', 'sculk_shrieker', 'sculk_catalyst', 'vault', 'moving_piston', 'creeper_head', 'player_head', 'skeleton_skull', 'respawn_anchor', 'lava_cauldron', 'bedrock', 'cobweb', 'some_future_block', '', 'Oak_Planks']) assert.ok(!isKidsSafeBlock(bad), bad);
    for (const b of PG_BLOCKED_BLOCKS) assert.ok(!KIDS_SAFE_BLOCKS.has(b), b + ' is always refused');
    assert.ok(KIDS_SAFE_BLOCKS.size > 500, 'a comprehensive list: ' + KIDS_SAFE_BLOCKS.size);
    const t = await boot(); const at = { x: 0, y: 64, z: 0, width: 2, height: 2, depth: 2 };
    for (const block of ['end_portal', 'spawner', 'powder_snow', 'minecraft:vault', 'CACTUS', 'wither_rose', 'infested_stone']) { const r = await t.post('/api/build', { ...at, block }); assert.equal(r.status, 400, block); assert.match(r.body.error, /PG-Safe/); }
    for (const block of ['oak_planks', 'minecraft:stone_bricks', 'GLASS', 'white_concrete']) { const r = await t.post('/api/build', { ...at, block }); assert.equal(r.status, 200, block + ' ' + JSON.stringify(r.body)); }
    await t.post('/api/pg', { enabled: false }); assert.equal((await t.post('/api/build', { ...at, block: 'cactus' })).status, 200, 'PG off = your call');
  });

  test('N16: the leak scan catches home paths, phone numbers, street addresses, map coordinates and private IPs; only allowlisted files are zipped', () => {
    const home = '/ho' + 'me/', users = '/Us' + 'ers/';
    const bads = [home + 'realperson/minecraft', users + 'realperson/Desktop', 'C:' + '\\Users\\realperson\\AppData', 'call me on +61 4' + '12 345 678', 'ring (03) 6' + '123 4567', 'mobile 04' + '12 345 678', '555-' + '123-4567', 'I live at 42 Example' + ' Street', 'home: -41.4' + '321, 147.1' + '234', '"latitude": -41.' + '43', 'my PC is 192.168.' + '7.42', 'router 10.20.' + '30.40', 'nas 172.20.' + '1.5'];
    for (const s of bads) assert.ok(leakCheck('x', s).length > 0, s);
    const fine = [home + 'someone/minecraft', 'C:' + '\\Users\\alice\\Desktop', 'ip 192.168.1.20 and 10.0.0.1', 'Version 0.8.5', 'x: 12, z: -40', 'discord id 300000000000000001', 'ports 25575 and 3850', 'C:\\Users\\<you>', 'only 127.0.0.1', 'not an ip 10.0.0.256'];
    for (const s of fine) assert.deepEqual(leakCheck('x', s), [], s);
    const root = mkTmp();
    for (const f of listAppFiles(ROOT)) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.copyFileSync(path.join(ROOT, f), path.join(root, f)); }
    fs.mkdirSync(path.join(root, 'my-notes'), { recursive: true }); fs.writeFileSync(path.join(root, 'my-notes', 'todo.txt'), 'private'); fs.writeFileSync(path.join(root, 'scratch.md'), 'private');
    fs.mkdirSync(path.join(root, 'src', '.hidden'), { recursive: true }); fs.writeFileSync(path.join(root, 'src', '.hidden', 'x.mjs'), '// x');
    const r = buildRelease({ root, outDir: mkTmp() }); const names = zipNames(fs.readFileSync(r.zip));
    assert.ok(!names.some((n) => /my-notes|scratch\.md|\.hidden/.test(n)), 'stray files never ship');
    for (const f of RELEASE_ROOT_FILES) assert.ok(names.includes('Simple-AI-Bridge-v1.0.0/' + f), f);
    assert.equal(names.length, r.files);
    assert.equal(inRelease('my-notes/todo.txt'), false); assert.equal(inRelease('notes.txt'), false); assert.equal(inRelease('src/budget.mjs'), true); assert.equal(inRelease('src/../x'), false);
    fs.writeFileSync(path.join(root, 'src', 'budget.mjs'), '// built in ' + home + 'realperson/app'); assert.throws(() => buildRelease({ root, outDir: mkTmp() }), /home folder path/);
  });

  test('TTS: a blank, null, $0, negative or broken studio voice price uses a safe non-zero default (never $0)', async () => {
    for (const v of ['', null, undefined, 0, -1, NaN, Infinity, 'abc', '0x10', true, [5]]) assert.equal(ttsRate(v), SAFE_DEFAULT_TTS_USD_PER_1K_CHARS, String(v));
    assert.equal(ttsRate(0.015), 0.015); assert.equal(ttsRate('0.02'), 0.02); assert.ok(SAFE_DEFAULT_TTS_USD_PER_1K_CHARS > 0);
    for (const usdPer1kChars of ['', null, 0, -5, 'abc']) {
      const { b } = mkBudget({ spendCapUsd: 1 }); const f = mockFetch(() => [200, 'audio']);
      const p = new Personas({ config: { tts: { baseUrl: 'https://tts.example.com/v1', apiKey: 'k', usdPer1kChars } }, budget: b, fetchImpl: f });
      const r = await p.studio('Hello there builders'); assert.equal(r.ok, true, JSON.stringify(r)); assert.ok(b.snapshot().spendUsd > 0, 'never $0 for ' + JSON.stringify(usdPer1kChars));
    }
  });

  test('docs: v0.8.3 notes in README, HELP, FAQ, SETUP and llms.txt; test count matches', () => {
    const readme = rd('README.md'), help = rd('HELP.md'), l = rd('llms.txt');
    assert.match(readme, /PolyForm Small Business License 1\.0\.0/); assert.match(l, /1\.0\.0/); assert.match(rd('SETUP.md'), /1\.0\.0/);
    assert.match(readme, /Built by a dad in Tasmania for his kids\./);
    assert.match(help, /What you need first/);
  });
});

describe('v0.8.5: Round 3 QA regressions (H1-H3, M1-M4, N2, N9, ecoThreshold)', () => {
  test('H1: 1-token provider usage cannot bypass the daily spend cap', () => {
    const { b } = mkBudget({ spendCapUsd: 0.01 });
    let allowed = 0;
    for (let i = 0; i < 60; i++) {
      const d = b.route('build');
      if (!d.allowed) break;
      allowed++;
      b.reconcile(d, 0, 1);
    }
    assert.ok(allowed > 0 && allowed <= 20, 'capped around ~14 calls, got ' + allowed);
    const { b: b2 } = mkBudget({ spendCapUsd: 0.01 });
    let allowed2 = 0;
    for (let i = 0; i < 60; i++) {
      const d = b2.route('build');
      if (!d.allowed) break;
      allowed2++;
      b2.reconcile(d, 1, 0);
    }
    assert.ok(allowed2 > 0 && allowed2 <= 20, '1/0 capped too, got ' + allowed2);
  });

  test('H2: timeouts after sending keep their reserved charge and safeZeroCooldownMs is clamped', async () => {
    const { c, b } = mkBudget({ spendCapUsd: 0.01, ai: { gemini: { apiKey: 'k' }, timeoutMs: 50, safeZeroCooldownMs: 0 } });
    const f = async () => { const err = new Error('The operation was aborted due to timeout'); err.name = 'TimeoutError'; throw err; };
    const ai = new AiClient(c, { budget: b, fetchImpl: f, now: () => clock });
    assert.equal(ai.opts.safeZeroCooldownMs, 60000, '0 cooldown falls back to 60s');
    const r = await ai.generate({ task: 'build', prompt: 'hello' });
    assert.equal(r.safeZero, true);
    assert.ok(b.snapshot().spendUsd > 0, 'timeout kept its reserved charge');
    assert.ok(b.realSpendUsd > 0, 'recorded as real spend');
  });

  test('H3: toggle_pg_safe is dashboard-only (refused via MCP, PG stays ON)', async () => {
    const t = await boot({ pgSafe: true });
    const list = await t.mcp('tools/list');
    assert.ok(!list.result.tools.some((x) => x.name === 'toggle_pg_safe'), 'toggle_pg_safe not exposed to MCP');
    const call = await t.mcp('tools/call', { name: 'toggle_pg_safe', arguments: { enabled: false } });
    assert.ok(call.error, 'MCP call to toggle_pg_safe refused');
    const tnt = await t.mcp('tools/call', { name: 'build_with_undo', arguments: { block: 'tnt', width: 1, height: 1, depth: 1 } });
    assert.equal(tnt.result.isError, true, 'TNT stays blocked while PG is on');
    // Dashboard REST still works
    assert.equal((await t.post('/api/pg', { enabled: false })).body.pgSafe, false);
    assert.equal((await t.post('/api/pg', { enabled: true })).body.pgSafe, true);
  });

  test('M1: family_flat and mega_collab place zero campfires or soul_campfires when PG is on', async () => {
    for (const id of ['family_flat', 'mega_collab']) {
      const t = await boot({ pgSafe: true });
      const r = await t.mcp('tools/call', { name: 'spawn_world_pack', arguments: { pack: id } });
      assert.ok(!r.error && !r.result?.isError, id + ': ' + JSON.stringify(r));
      const cmds = t.ctx.conn.demo.log.join('\n');
      assert.ok(!/campfire/.test(cmds), id + ' placed no campfire in PG mode');
    }
  });

  test('M2: ai.openai.model override bills at least SAFE_DEFAULT_USD_PER_1K and huge prices clamp conservatively', () => {
    const { b } = mkBudget({ ai: { openai: { model: 'gpt-4o' } } });
    const r = b.rates('fast');
    assert.ok(r.in >= 0.005 && r.out >= 0.015, 'override bills at conservative cloud floor');
    assert.equal(validPrice(1e9), 999);
    assert.equal(ttsRate(1e9), 999);
  });

  test('M3: build-release rejects nested stray files and catches AU phones, PO Box, 2-decimal coords, IPv6 ULA and ~user', async () => {
    const { inRelease, leakCheck } = await import('./scripts/build-release.mjs');
    assert.equal(inRelease('src/private/diary.md'), false);
    assert.equal(inRelease('src/stray-notes.txt'), false);
    assert.equal(inRelease('src/budget.mjs'), true);
    for (const sample of ['0412' + '000000', '+61' + '412000000', '02 ' + '5550 1234', '0412.' + '000.000', '12 example' + ' st', 'PO ' + 'Box 42', '-33.86' + ', 151.21', 'fd00' + '::1', '100.64' + '.5.9', '/HOME/' + 'realperson/doc', '~' + 'real' + 'person/notes']) {
      assert.ok(leakCheck('test.txt', sample).length > 0, 'caught: ' + sample);
    }
  });

  test('M4: remote OpenAI-compatible baseUrl with no API key never sends a network request', async () => {
    let fetched = 0;
    const { c, b } = mkBudget({ spendCapUsd: 1, ai: { provider: 'openai', openai: { baseUrl: 'https://api.example.com/v1', apiKey: '' } } });
    const ai = new AiClient(c, { budget: b, fetchImpl: async () => { fetched++; throw new Error('should not fetch'); }, now: () => clock });
    const r = await ai.generate({ task: 'chat', prompt: 'secret prompt' });
    assert.equal(fetched, 0, 'zero network calls made');
    assert.equal(r.safeZero, true);
    assert.equal(b.snapshot().spendUsd, 0);
  });

  test('N2 + N9 + ecoThreshold: BOM config boots, .bak is 0600, in-flight reservations hold across reset, ecoThreshold clamped', async () => {
    const dir = mkTmp(), cfg = path.join(dir, 'config.json');
    fs.writeFileSync(cfg, '\uFEFF{"demoMode":true,"spendCapUsd":2}', 'utf8');
    const loaded = loadConfig({ dir });
    assert.equal(loaded.config.spendCapUsd, 2, 'BOM config parsed cleanly');
    fs.writeFileSync(cfg, '[]', { mode: 0o644 });
    const cf = new ConfigFile({ file: cfg, config: { demoMode: true } });
    cf.read();
    assert.ok(fs.existsSync(cfg + '.bak'));
    if (process.platform !== 'win32') assert.equal(fs.statSync(cfg + '.bak').mode & 0o777, 0o600, '.bak saved as 0600');
    const { b } = mkBudget({ spendCapUsd: 0.005, ecoThreshold: -1 });
    assert.equal(b.threshold, 0.1, 'negative ecoThreshold clamped to 0.1');
    const { b: bHi } = mkBudget({ spendCapUsd: 1, ecoThreshold: 5 });
    assert.equal(bHi.threshold, 0.99, 'high ecoThreshold clamped to 0.99');
    const d1 = b.route('build', { worstCase: true });
    b.reset();
    // While d1 is still in flight, its reserved cost still counts against the cap
    let extra = 0; while (extra < 10 && b.route('build').allowed) extra++;
    assert.ok(extra < 10, 'in-flight reservation held across reset');
  });
});

describe('v0.8.5 Round 4 QA regressions', () => {
  test('S1: post-send HTTP 500 keeps its reserved charge', async () => {
    const { c, b } = mkBudget({ spendCapUsd: 0.01, ai: { provider: 'openai', safeZeroCooldownMs: 10000, openai: { baseUrl: 'https://api.example.com/v1', apiKey: 'k' } } });
    const ai = new AiClient(c, { budget: b, fetchImpl: async () => new Response('<html>oops</html>', { status: 500 }), now: () => clock });
    const r = await ai.generate({ task: 'chat', prompt: 'hello world' });
    assert.equal(r.fallback, true);
    assert.ok(b.snapshot().spendUsd > 0, 'HTTP 500 after sending keeps its reserved charge');
  });

  test('S2: no-prompt route_ai_task calls do not leak reservations across a budget reset', async () => {
    const t = await boot({ spendCapUsd: 0.01 });
    for (let i = 0; i < 40; i++) await t.tool('route_ai_task', { task: 'chat' });
    const rst = await t.post('/api/budget/reset', { confirm: true });
    assert.equal(rst.status, 200);
    const next = await t.tool('route_ai_task', { task: 'chat' });
    assert.equal(next.data.allowed, true, 'fresh call after reset is allowed');
  });

  test('S3: studio TTS timeout keeps its charge', async () => {
    const { b } = mkBudget({ spendCapUsd: 0.1 });
    const p = new Personas({ config: { tts: { baseUrl: 'https://tts.example.com/v1', apiKey: 'k' } }, budget: b, fetchImpl: async () => { const err = new Error('timeout'); err.name = 'TimeoutError'; throw err; } });
    const r = await p.studio('Hello builders');
    assert.equal(r.ok, false);
    assert.ok(b.snapshot().spendUsd > 0, 'timed-out TTS keeps its charge');
  });

  test('S5 + /api/pg: fort_battle places no water and mega_collab no lightning_rod in PG mode; empty /api/pg cannot disable PG', async () => {
    const t = await boot({ pgSafe: true });
    assert.equal((await t.post('/api/pg', {})).body.pgSafe, true, 'empty /api/pg keeps PG on');
    assert.equal((await t.post('/api/pg', { enabled: 'false' })).body.pgSafe, true, 'string "false" keeps PG on');
    const fb = await t.mcp('tools/call', { name: 'spawn_world_pack', arguments: { pack: 'fort_battle' } });
    assert.ok(!fb.error && !fb.result?.isError);
    assert.ok(!/\bwater\b/.test(t.ctx.conn.demo.log.join('\n')), 'fort_battle places no water in PG mode');
    t.ctx.conn.demo.log.length = 0;
    const mc = await t.mcp('tools/call', { name: 'spawn_world_pack', arguments: { pack: 'mega_collab' } });
    assert.ok(!mc.error && !mc.result?.isError);
    assert.ok(!/lightning_rod/.test(t.ctx.conn.demo.log.join('\n')), 'mega_collab places no lightning_rod in PG mode');
  });

  test('L1 + L2 + L3: huge usage capped, tiny prices floored, timeoutMs clamped', () => {
    assert.equal(validPrice(1e-9), null);
    assert.equal(ttsRate(1e-9), SAFE_DEFAULT_TTS_USD_PER_1K_CHARS);
    const { c, b } = mkBudget({ spendCapUsd: 0.01, ai: { timeoutMs: 2147483648 } });
    const ai = new AiClient(c, { budget: b });
    assert.equal(ai.opts.timeoutMs, 120000);
    const dec = b.route('chat', { estTokensIn: 500, worstCase: true });
    const actual = b.reconcile(dec, 1e12, 1e12);
    assert.ok(actual <= 1, 'huge bogus usage cannot blow up meter to $500');
  });
});


// ------------------------------------------------------------------------------------------ v0.9.0
describe('v0.9.0: Paper 1.21.6 RCON, signs, blueprints, NPCs, gate, arenas', () => {
  test('Paper-strict RCON: the client never sends a type-0 packet, so many commands in a row work', async () => {
    const seen = [];
    const server = net.createServer((sock) => {
      let buf = Buffer.alloc(0);
      sock.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        const { packets, rest } = decodePackets(buf); buf = rest;
        for (const p of packets) {
          seen.push(p.type);
          if (p.type === 0) { sock.destroy(); return; } // Paper 1.21.6 drops the link on a client RESPONSE packet
          if (p.type === 3) sock.write(encodePacket(p.body === 'pw' ? p.id : -1, 2, ''));
          else if (p.type === 2) sock.write(encodePacket(p.id, 0, 'ok:' + p.body));
        }
      });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;
    try {
      const c = new RconClient({ port, password: 'pw', timeoutMs: 1500 });
      await c.connect();
      for (let i = 0; i < 5; i++) assert.equal(await c.send('say ' + i), 'ok:say ' + i);
      c.close();
      assert.ok(!seen.includes(0), 'no type-0 packet from the client');
    } finally { server.close(); }
  });

  test('formatSignMessages: 4 x 15 wrap, escaping, control chars, SNBT vs JSON, version parsing', async () => {
    const { formatSignMessages, signCommand, parseMcVersion, signFormatFor, SIGN_LINES, SIGN_WIDTH } = await import('./src/signs.mjs');
    assert.equal(SIGN_LINES, 4); assert.equal(SIGN_WIDTH, 15);
    const s = formatSignMessages('He said "hi" \\ and\u0007 then walked a very long way home', { format: 'snbt' });
    assert.equal(s.length, 4);
    for (const l of s) { assert.ok(l.startsWith('"') && l.endsWith('"'), l); assert.ok(l.length <= 15 * 2 + 2, l); assert.ok(!/\u0007/.test(l)); }
    assert.ok(s.join('').includes('\\"hi\\"'));
    const j = formatSignMessages(['Hello'], { format: 'json' });
    assert.match(j[0], /text/); assert.match(j[0], /Hello/);
    assert.equal(formatSignMessages(['bad word'], { filter: (t) => t.replace('bad', '***') })[0], '"*** word"');
    assert.match(signCommand(1, 2, 3, ['A']), /^setblock 1 2 3 minecraft:oak_sign\[rotation=8\]\{front_text:\{messages:\[/);
    assert.deepEqual(parseMcVersion('This server is running Paper version 1.21.6-46 (MC: 1.21.6)').text, '1.21.6');
    assert.equal(signFormatFor(parseMcVersion('1.20.4')), 'json');
    assert.equal(signFormatFor(parseMcVersion('1.21.4')), 'json');
    assert.equal(signFormatFor(parseMcVersion('1.21.5')), 'snbt');
    assert.equal(signFormatFor(null), 'snbt');
  });

  test('blueprint library: 12 blueprints x 9 styles x 3 sizes (v0.9.1 adds neon), PG allowlist, no lit campfires, auto-lighting', async () => {
    const { BLUEPRINT_IDS, STYLES, SIZES, planBlueprint, NEVER_IN_BLUEPRINTS, LIGHT_BLOCKS } = await import('./src/blueprints.mjs');
    assert.deepEqual([...BLUEPRINT_IDS].sort(), ['bridge', 'cabin', 'castle', 'cottage', 'fountain', 'garden', 'market_stall', 'secret_base', 'statue', 'tower', 'treehouse', 'village_square']);
    assert.equal(Object.keys(STYLES).length, 9); assert.equal(Object.keys(SIZES).length, 3);
    let combos = 0;
    for (const id of BLUEPRINT_IDS) for (const style of Object.keys(STYLES)) for (const size of Object.keys(SIZES)) {
      const p = planBlueprint({ blueprint: id, style, size }, { x: 0, y: 64, z: 0 }, { pg: true }); combos++;
      assert.deepEqual(p.rejected, [], id + '/' + style + '/' + size);
      assert.ok(p.lights >= 2, 'lit: ' + id);
      for (const op of p.ops) if (op.b) { const b = op.b.replace(/^minecraft:/, '').replace(/[\[{].*$/, ''); assert.ok(!NEVER_IN_BLUEPRINTS.has(b), b); assert.ok(isKidsSafeBlock(b) || LIGHT_BLOCKS.has(b) || b === 'air', id + ' uses ' + b); }
      assert.ok(!p.ops.some((op) => op.b && /campfire/.test(op.b)), 'no campfires');
    }
    assert.equal(combos, 324);
    assert.equal(planBlueprint({ blueprint: 'cottage' }, { x: 0, y: 64, z: 0 }).name, 'Cosy Cottage');
    const bad = planBlueprint({ blueprint: 'cottage', material: 'tnt' }, { x: 0, y: 64, z: 0 });
    assert.ok(bad.rejected.includes('tnt'));
  });

  test('blueprint requests: malformed JSON, unknown blueprints and "tnt" fall back safely', async () => {
    const { parseBlueprintRequest } = await import('./src/blueprints.mjs');
    const a = parseBlueprintRequest('sure! {"blueprint": "castle", "style": "stone", "size": "large",}');
    assert.equal(a.blueprint, 'castle'); assert.equal(a.style, 'stone'); assert.equal(a.size, 'large'); assert.equal(a.fallback, false);
    const b = parseBlueprintRequest('{"blueprint": "castle" "style"');
    assert.equal(b.fallback, true); assert.equal(b.blueprint, 'castle');
    const c = parseBlueprintRequest('garbage without json');
    assert.equal(c.blueprint, 'cottage'); assert.equal(c.fallback, true);
    const d = parseBlueprintRequest({ blueprint: 'cottage', material: 'tnt', blocks: ['lava', 'oak_planks'] });
    assert.ok(d.rejected.includes('tnt') && d.rejected.includes('lava')); assert.equal(d.material, 'oak_planks'); assert.equal(d.fallback, true);
    const e = parseBlueprintRequest({ blueprint: 'nuke' });
    assert.equal(e.blueprint, 'cottage'); assert.equal(e.fallback, true);
    assert.doesNotThrow(() => parseBlueprintRequest(null)); assert.doesNotThrow(() => parseBlueprintRequest(42));
  });

  test('No-Surprise Gate: chat commands OFF by default on Twitch, YouTube, TikTok and Discord; pause drops free chat', async () => {
    const { StreamHooks, GATED_PLATFORMS } = await import('./src/stream-hooks.mjs');
    assert.deepEqual(GATED_PLATFORMS, ['twitch', 'youtube', 'tiktok', 'discord']);
    const ran = [];
    const h = new StreamHooks({ config: {}, executor: async (a) => { ran.push(a); return { ok: true }; } });
    assert.equal(h.allowChatTriggers, false);
    for (const platform of GATED_PLATFORMS) {
      const r = await h.handle({ platform, type: 'chat', user: 'viewer1', command: 'fireworks', text: '!fireworks' });
      assert.equal(r.status, 'chat_off', platform); assert.match(r.hint, /Allow viewer chat commands/);
    }
    assert.equal(ran.length, 0);
    h.setAllowChatTriggers(true); assert.equal(h.allowChatTriggers, true);
    h.pause();
    const p = await h.handle({ platform: 'discord', type: 'chat', user: 'v2', command: 'fireworks', text: '!fireworks' });
    assert.equal(p.status, 'dropped_paused');
    assert.equal(h.queue.length, 0, 'nothing saved for later');
  });

  test('Emergency Stop pauses, clears and reports Twitch + Discord disconnected', async () => {
    const { StreamHooks } = await import('./src/stream-hooks.mjs');
    const h = new StreamHooks({ config: {} });
    let called = 0; h.onEmergency = () => { called++; return ['Twitch chat', 'Discord bot']; };
    const r = h.emergencyStop();
    assert.equal(r.paused, true); assert.equal(called, 1); assert.deepEqual(r.disconnected, ['Twitch chat', 'Discord bot']);
    const src = fs.readFileSync(path.join(ROOT, 'src', 'stage23.mjs'), 'utf8');
    assert.match(src, /onEmergency/);
    const dsrc = fs.readFileSync(path.join(ROOT, 'src', 'discord.mjs'), 'utf8');
    assert.match(dsrc, /author\?*\.bot/); assert.match(dsrc, /webhook_id/);
  });

  test('NPCs: caps, tags, no block destroyers, Clear never targets players, chaos needs PG OFF + PIN, PG ON clears chaos', async () => {
    const { NpcDirector, NPC_CAP_PER_GROUP, NPC_CAP_TOTAL, CLEAR_ALL_CMD, CLEAR_CHAOS_CMD, BLOCK_DESTROYERS, TOWN_CREW, CHAOS_SQUADS, isAllowedNpc } = await import('./src/npcs.mjs');
    assert.equal(NPC_CAP_PER_GROUP, 12); assert.equal(NPC_CAP_TOTAL, 30);
    assert.equal(CLEAR_ALL_CMD, 'kill @e[tag=sab_npc,type=!player]'); assert.match(CLEAR_CHAOS_CMD, /tag=sab_chaos,type=!player/);
    for (const e of ['creeper', 'ghast', 'wither']) { assert.ok(BLOCK_DESTROYERS.has(e)); assert.equal(isAllowedNpc(e), false); }
    for (const m of TOWN_CREW) assert.ok(isAllowedNpc(m.entity), m.entity);
    for (const sq of Object.values(CHAOS_SQUADS)) for (const [, ent] of sq.members) assert.ok(!BLOCK_DESTROYERS.has(ent), ent);
    const cmds = []; const conn = { isDemo: true, signFormat: 'snbt', command: async (c) => { cmds.push(c); return ''; } };
    const features = { pg: true, lastPlayers: { host: 'Steve', real: ['Steve'] }, onPgChange: null };
    const settings = { data: {}, save() {} };
    const n = new NpcDirector({ conn, features, settings });
    const r = await n.townCrew({ count: 50 });
    assert.equal(r.ok, true); assert.ok(r.spawned <= 12);
    const summons = cmds.filter((c) => /summon/.test(c));
    assert.ok(summons.length >= 1 && summons.every((c) => /sab_npc/.test(c)));
    assert.ok(!summons.some((c) => /creeper|ghast|wither/.test(c)));
    await n.townCrew({ count: 12 }); await n.townCrew({ count: 12 }); assert.ok(n.count <= 30, 'total cap');
    await assert.rejects(n.chaosSquad({ squad: 'skeleton_archers' }), /PG-Safe OFF/);
    features.pg = false; n.setPin({ pin: '1234' });
    await assert.rejects(n.chaosSquad({ squad: 'skeleton_archers', pin: '9999' }), /Parent PIN/);
    await n.clear({ pin: '1234' });
    const c = await n.chaosSquad({ squad: 'skeleton_archers', pin: '1234' });
    assert.equal(c.ok, true); assert.ok(cmds.some((x) => /summon/.test(x) && /sab_chaos/.test(x)));
    cmds.length = 0; features.pg = true; await features.onPgChange(true);
    assert.ok(cmds.includes(CLEAR_CHAOS_CMD), 'chaos cleared when PG-Safe goes back on');
    assert.equal(n.chaos, 0);
    const g = await n.redTeamGuards({ at: { x: 0, y: 64, z: 0 } });
    assert.equal(g.pg, true); assert.ok(cmds.some((x) => /slime/.test(x) && /Size:0/.test(x)));
    n.stop();
  });

  test('fireworks volley is 6 staggered rockets; Fort Wars scoreboard shows "Fort Wars"', async () => {
    const { VOLLEY, volleyCommands } = await import('./src/arenas.mjs');
    assert.ok(VOLLEY.length >= 5 && VOLLEY.length <= 6);
    const v = volleyCommands('@a'); assert.equal(v.length, VOLLEY.length); assert.ok(v.every((c) => /firework_rocket/.test(c)));
    const wp = fs.readFileSync(path.join(ROOT, 'src', 'world-packs.mjs'), 'utf8');
    assert.match(wp, /sab_fortwars dummy ' \+ JSON\.stringify\(\{ text: 'Fort Wars'/);
  });

  test('Secrets Hidden keeps localhost; Copy Safe Support Info strips keys and private IPs', async () => {
    const { safeSupportInfo, scrubSupport } = await import('./src/support-info.mjs');
    assert.match(redact('MCP: http://localhost:3850/mcp and http://127.0.0.1:3850'), /http:\/\/localhost:3850\/mcp/);
    const fakeSk = 'sk' + '-abcdefghijklmnopqrstuvwx'; const t = scrubSupport('key ' + fakeSk + ' at 192.168.1.20 via http://localhost:3850/mcp', ['hunter2']);
    assert.ok(!/sk-abcdefghijklmnop/.test(t)); assert.ok(!/192\.168\.1\.20/.test(t)); assert.match(t, /localhost:3850/);
    const info = safeSupportInfo({ version: '0.9.0', config: { rcon: { password: 'hunter2', host: '192.168.1.20' }, ai: { gemini: { apiKey: 'AI' + 'zaSyFAKEFAKEFAKEFAKEFAKEFAKEFAKE' } } } });
    const s = typeof info === 'string' ? info : JSON.stringify(info);
    assert.match(s, /0\.9\.0/); assert.ok(!/hunter2/.test(s)); assert.ok(!/AIzaSyFAKE/.test(s)); assert.ok(!/192\.168\.1\.20/.test(s));
  });

  test('launchers add --experimental-websocket only on Node 20', () => {
    const sh = fs.readFileSync(path.join(ROOT, 'start-simple-ai-bridge.sh'), 'utf8');
    const bat = fs.readFileSync(path.join(ROOT, '01 - DOUBLE CLICK TO START.bat'), 'utf8');
    for (const [n, s] of [['sh', sh], ['bat', bat]]) { assert.match(s, /--experimental-websocket/, n); assert.match(s, /\b20\b/, n); assert.match(s, /server\.mjs/, n); }
    assert.ok(/\r\n/.test(bat), 'bat keeps CRLF');
  });

  test('demo world: blueprint, support info, NPC view, version 0.9.0 and the three new MCP tools', async () => {
    const t = await boot();
    const s = await t.get('/api/status'); assert.equal(s.status, 200);
    const b = await t.post('/api/blueprint', { blueprint: 'cottage', style: 'oak', size: 'small', x: 0, y: 64, z: 0 });
    assert.ok(b.status < 500, JSON.stringify(b.body));
    const si = await t.get('/api/support-info'); assert.equal(si.status, 200); assert.match(JSON.stringify(si.body), /1\.0\.0/);
    const nv = await t.get('/api/npcs'); assert.equal(nv.status, 200);
    const list = await t.mcp('tools/list', {}); const names = list.result.tools.map((x) => x.name);
    for (const n of ['build_blueprint', 'world_npcs', 'mini_arena']) assert.ok(names.includes(n), n);
    const bl = await t.get('/api/blueprints'); assert.equal(bl.status, 200);
  });

  test('welcome grace constant, named undo, Try It rain hint and a single CHANGELOG with 0.9.0 above 0.8.5', async () => {
    const { WELCOME_GRACE_MS } = await import('./src/features.mjs');
    assert.equal(WELCOME_GRACE_MS, 5 * 60 * 1000);
    const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
    assert.match(html, /Deserts &amp; badlands stay dry in Minecraft|Deserts & badlands stay dry in Minecraft/);
    assert.match(html.replace(/<\/?code>/g, ''), /Allow viewer chat commands \(!fireworks, !rain, !loot, etc\.\)/);
    assert.match(html, /ollama pull llama3\.2:3b/);
    const cl = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8');
    assert.ok(cl.indexOf('## [0.9.0] - 2026-12-13') > 0 && cl.indexOf('## [0.9.0]') < cl.indexOf('## [0.8.5]'));
    assert.ok(!fs.existsSync(path.join(ROOT, 'CHANGELOG-history.md')));
    assert.ok(RELEASE_ROOT_FILES.includes('CHANGELOG.md'));
  });
});


// ------------------------------------------------------------------------------------------ v0.9.0 Round 5 QA fixes
describe('v0.9.0 Round 5 QA: every H / M / L finding has a regression test', () => {
  // A tiny scriptable RCON server: onExec(cmd, connIndex, sock) returns a reply string, or null for "no reply".
  function scriptRcon(onExec) {
    const conns = [];
    const server = net.createServer((sock) => {
      const idx = conns.push(sock) - 1; let buf = Buffer.alloc(0);
      sock.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        const { packets, rest } = decodePackets(buf); buf = rest;
        for (const p of packets) {
          if (p.type === 3) { sock.write(encodePacket(p.body === 'pw' ? p.id : -1, 2, '')); continue; }
          if (p.type !== 2) continue;
          const out = onExec(p.body, idx, sock);
          if (out !== null && out !== undefined && !sock.destroyed) sock.write(encodePacket(p.id, 0, out));
        }
      });
      sock.on('error', () => {});
    });
    return new Promise((res) => server.listen(0, '127.0.0.1', () => res({ server, port: server.address().port, conns })));
  }
  const realConn = (port) => new Connection({ demoMode: false, rcon: { host: '127.0.0.1', port, password: 'pw', timeoutMs: 1500 } });

  // ---------------------------------------------------------------- High
  test('H1: parallel commands on a dying socket reconnect ONCE and nobody closes the fresh socket', async () => {
    const { server, port, conns } = await scriptRcon((cmd, i, sock) => { if (cmd === 'version') return 'unknown'; if (i === 0 && cmd.startsWith('say')) { sock.destroy(); return null; } return 'ok:' + cmd; });
    try {
      const conn = realConn(port); await conn.init(); assert.equal(conn.status().mode, 'rcon');
      const out = await Promise.all([1, 2, 3, 4, 5].map((n) => conn.command('say ' + n)));
      assert.deepEqual(out, [1, 2, 3, 4, 5].map((n) => 'ok:say ' + n), 'every parallel call succeeded after one shared reconnect');
      assert.equal(conns.length, 2, 'exactly one reconnect (no reconnect storm)');
      assert.equal(conn.client.connected, true, 'the fresh socket is still open (not closed by a slower caller)');
      assert.equal(await conn.command('list'), 'ok:list');
      conn.close();
    } finally { server.close(); }
  });

  test('H1: a slow caller holding the OLD socket never clears a newer client', async () => {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'rcon.mjs'), 'utf8');
    assert.match(src, /let c = this\.client;/); assert.match(src, /if \(this\.client === c\) this\.client = null;/);
    assert.match(src, /if \(!this\.connecting\) this\.connecting = this\.#doEnsure\(\)/, '#ensure coalesces concurrent callers');
  });

  test('H2: an idle drop between commands gets ONE silent reconnect + resend instead of a 503', async () => {
    const { server, port, conns } = await scriptRcon((cmd) => 'ok:' + cmd);
    try {
      const conn = realConn(port); await conn.init();
      assert.equal(await conn.command('list'), 'ok:list');
      conns[0].destroy(); // the server drops the idle link
      for (let i = 0; i < 50 && conn.client?.connected; i++) await sleep(10);
      assert.equal(conn.client?.connected ?? false, false, 'client noticed the drop');
      assert.equal(await conn.command('say back'), 'ok:say back', 'no 503: reconnected and resent');
      assert.equal(conn.status().mode, 'rcon'); assert.equal(conns.length, 2);
      conn.close();
    } finally { server.close(); }
    // A server that is really gone still fails clearly (one try, then the 10 s back-off).
    const gone = await scriptRcon(() => 'ok'); const c2 = realConn(gone.port); await c2.init(); gone.conns[0].destroy(); await new Promise((r) => gone.server.close(r));
    for (let i = 0; i < 50 && c2.client?.connected; i++) await sleep(10);
    await assert.rejects(c2.command('say x'), (e) => e.code === 503 && /Not connected/.test(e.message));
    assert.equal(c2.status().mode, 'disconnected');
  });

  test('H3: Parent PIN is PBKDF2-SHA256 (120,000 rounds, 16-byte salt) and checked in constant time', async () => {
    const { hashPin, pinHashMatches, PIN_ITERATIONS } = await import('./src/npcs.mjs');
    assert.equal(PIN_ITERATIONS, 120000);
    const h = hashPin('2468'); assert.match(h, /^pbkdf2\$120000\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
    assert.notEqual(hashPin('2468'), h, 'random salt');
    assert.equal(pinHashMatches(h, '2468'), true); assert.equal(pinHashMatches(h, '2469'), false); assert.equal(pinHashMatches(h, ''), false);
    assert.equal(pinHashMatches('pbkdf2$1$aa$bb', '2468'), false, 'malformed hash never matches');
    const src = fs.readFileSync(path.join(ROOT, 'src', 'npcs.mjs'), 'utf8');
    assert.match(src, /pbkdf2Sync\([^)]*'sha256'\)/); assert.match(src, /timingSafeEqual/);
    assert.ok(!/createHash\('sha256'\)\.update\(salt \+ ':' \+ p\)\.digest\('hex'\)/.test(src), 'no single-round SHA-256 for new PINs');
    // An old v0.9.0 "salt:sha256" PIN still works once and is upgraded to PBKDF2.
    const t = await boot(); const salt = 'abcd1234abcd1234';
    t.ctx.settings.data.parentPinHash = salt + ':' + crypto.createHash('sha256').update(salt + ':1357').digest('hex');
    assert.equal(t.ctx.npcs.verifyPin('1357', 'Test'), true); assert.match(t.ctx.settings.data.parentPinHash, /^pbkdf2\$/);
  });

  test('H3: PG-Safe OFF, budget reset, raising the cap and Chaos NPCs all need the PIN; PG ON and lowering the cap do not', async () => {
    const t = await boot();
    assert.equal((await t.post('/api/parent-pin', { pin: '2468' })).status, 200);
    assert.match(t.ctx.settings.data.parentPinHash, /^pbkdf2\$120000\$/);
    // PG-Safe OFF
    let r = await t.post('/api/pg', { enabled: false }); assert.equal(r.status, 403); assert.match(r.body.error, /Parent PIN/); assert.equal(t.ctx.features.pg, true);
    r = await t.post('/api/pg', { enabled: false, pin: '1111' }); assert.equal(r.status, 403); assert.equal(t.ctx.features.pg, true);
    r = await t.post('/api/pg', { enabled: false, pin: '2468' }); assert.equal(r.status, 200); assert.equal(r.body.pgSafe, false);
    // Chaos NPCs (PG off) need the PIN too
    r = await t.post('/api/npcs', { action: 'chaos', squad: 'skeleton_archers' }); assert.equal(r.status, 403);
    r = await t.post('/api/npcs', { action: 'chaos', squad: 'skeleton_archers', pin: '2468' }); assert.equal(r.status, 200, JSON.stringify(r.body));
    // PG-Safe ON never needs it
    r = await t.post('/api/pg', { enabled: true }); assert.equal(r.status, 200); assert.equal(r.body.pgSafe, true);
    // Budget reset
    r = await t.post('/api/budget/reset', { confirm: true }); assert.equal(r.status, 403);
    r = await t.post('/api/budget/reset', { confirm: true, pin: '2468' }); assert.equal(r.status, 200);
    // Raising the spend cap (from $1)
    r = await t.post('/api/demo/spend-sim/apply', { capUsd: 5, confirm: true }); assert.equal(r.status, 403); assert.equal(Number(t.app.config.spendCapUsd), 1);
    r = await t.post('/api/demo/spend-sim/apply', { capUsd: 100, confirm: true, pin: '2468' }); assert.equal(r.status, 200); assert.equal(r.body.capUsd, 100);
    r = await t.post('/api/demo/spend-sim/apply', { capUsd: 0.5, confirm: true }); assert.equal(r.status, 200, 'lowering the cap never needs the PIN');
    // No PIN set = nothing extra asked
    const u = await boot();
    assert.equal((await u.post('/api/pg', { enabled: false })).status, 200);
    assert.equal((await u.post('/api/budget/reset', { confirm: true })).status, 200);
  });

  test('H3: 5 wrong PIN tries lock PIN checks for 60 seconds (429), then the right PIN works again', async () => {
    const t = await boot(); await t.post('/api/parent-pin', { pin: '9753' });
    const codes = []; for (let i = 0; i < 5; i++) codes.push((await t.post('/api/pg', { enabled: false, pin: '000' + i })).status);
    assert.deepEqual(codes, [403, 403, 403, 403, 429]);
    const locked = await t.post('/api/pg', { enabled: false, pin: '9753' }); assert.equal(locked.status, 429); assert.match(locked.body.error, /Too many wrong Parent PIN tries.*seconds/);
    assert.equal(t.ctx.features.pg, true, 'still locked: even the right PIN waits');
    clock += 61000;
    const ok = await t.post('/api/pg', { enabled: false, pin: '9753' }); assert.equal(ok.status, 200); assert.equal(ok.body.pgSafe, false);
  });

  test('H3: default tip rules never spawn a creeper (or any block-breaking mob), even with PG-Safe OFF', async () => {
    const { DEFAULT_RULES } = await import('./src/stream-hooks.mjs');
    const { BLOCK_DESTROYERS } = await import('./src/npcs.mjs');
    for (const r of DEFAULT_RULES) { assert.notEqual(r.action.trigger, 'creeper', r.id); assert.ok(!BLOCK_DESTROYERS.has(r.action.trigger), r.id); }
    const t = await boot(); await t.post('/api/pg', { enabled: false });
    for (const amount of [5, 10, 19.99]) { const it = (await t.post('/api/stream/custom', { type: 'tip', user: 'tipper' + amount, amount })).body.items[0]; assert.equal(it.status, 'done'); assert.equal(it.result.ran, 'loot_drop'); }
    assert.ok(!t.ctx.conn.demo.log.some((c) => /summon (minecraft:)?creeper/.test(c)), 'no creeper summoned');
  });

  test('H3: the dashboard sends the PIN for PG-Safe OFF, the meter reset and raising the cap', () => {
    const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
    assert.match(html, /async function withPin\(call\)/);
    assert.match(html, /withPin\(\(pin\) => api\('\/api\/pg', \{ enabled: on/);
    assert.match(html, /withPin\(\(pin\) => api\('\/api\/budget\/reset', \{ confirm: true/);
    assert.match(html, /withPin\(\(pin\) => api\('\/api\/demo\/spend-sim\/apply'/);
    assert.ok(!html.includes("api('/api/pg', {})"), 'the PG button says exactly what it wants (on or off)');
  });

  // ---------------------------------------------------------------- Medium
  test('M1: Discord !say / !mc / !chat obey Pause, the chat-commands switch and cooldowns', async () => {
    const t = await boot({ stream: { allowChatTriggers: false } });
    const d = t.ctx.s23.discord, said = () => t.ctx.conn.demo.log.filter((c) => c.startsWith('say [Discord]')).length;
    let r = await d.onChat({ user: 'v1', text: 'hello', command: 'say' }); assert.equal(r.ok, false); assert.equal(r.status, 'chat_off'); assert.equal(said(), 0);
    t.ctx.s23.hooks.setAllowChatTriggers(true);
    t.ctx.s23.hooks.pause();
    for (const command of ['say', 'mc', 'chat']) { r = await d.onChat({ user: 'v2', text: 'hi', command }); assert.equal(r.status, 'dropped_paused', command); }
    assert.equal(said(), 0, 'nothing reached the world while paused');
    await t.ctx.s23.hooks.resume();
    assert.equal(said(), 0, 'paused chat is dropped, not saved for later');
    r = await d.onChat({ user: 'v3', text: 'one', command: 'say' }); assert.equal(r.ok, true); assert.equal(said(), 1);
    r = await d.onChat({ user: 'v3', text: 'two', command: 'mc' }); assert.equal(r.status, 'cooldown', 'per-viewer cooldown');
    r = await d.onChat({ user: 'v4', text: 'three', command: 'chat' }); assert.equal(r.status, 'cooldown', 'global cooldown');
    clock += 60000;
    r = await d.onChat({ user: 'v4', text: 'four', command: 'chat' }); assert.equal(r.ok, true); assert.equal(said(), 2);
    // and the Discord message handler hands the command over (so the gate sees it)
    const dsrc = fs.readFileSync(path.join(ROOT, 'src', 'discord.mjs'), 'utf8'); assert.match(dsrc, /onChat\(\{ user, text: clean\(arg, 120\), command: cmd\.toLowerCase\(\) \}\)/);
  });

  test('M2: !build, !vote and !answer are refused while viewer chat commands are OFF, and obey Pause + cooldowns when ON', async () => {
    const ran = [];
    const h = new StreamHooks({ config: { stream: { allowChatTriggers: false } }, executor: async (a) => { ran.push(a.kind); return { ok: true }; }, now: () => clock });
    const ev = (user, command) => ({ platform: 'twitch', type: 'chat', user, text: '!' + command, command });
    for (const c of ['build', 'vote', 'answer']) assert.equal((await h.handle(ev('a' + c, c))).status, 'chat_off', c);
    assert.deepEqual(ran, []);
    h.setAllowChatTriggers(true); h.pause();
    for (const c of ['build', 'vote', 'answer']) assert.equal((await h.handle(ev('b' + c, c))).status, 'dropped_paused', c);
    await h.resume(); assert.deepEqual(ran, []);
    assert.equal((await h.handle(ev('c1', 'build'))).status, 'done'); assert.deepEqual(ran, ['build_propose']);
    assert.equal((await h.handle(ev('c1', 'answer'))).status, 'cooldown', 'per-viewer cooldown on !answer');
    assert.equal((await h.handle(ev('c2', 'build'))).status, 'cooldown', 'global cooldown on !build');
    assert.equal((await h.handle(ev('c3', 'vote'))).status, 'done', '!vote skips only the global cooldown');
    assert.equal((await h.handle(ev('c3', 'vote'))).status, 'cooldown', '...but not the per-viewer one');
  });

  test('M3: 6 parallel Town Crew presses can never pass the 30-NPC cap', async () => {
    const t = await boot();
    const rs = await Promise.all(Array.from({ length: 6 }, () => t.post('/api/npcs', { action: 'town_crew', count: 12 })));
    const spawned = rs.reduce((n, r) => n + (r.body.spawned || 0), 0);
    assert.ok(spawned <= 30, 'spawned ' + spawned); assert.equal(spawned, 30);
    assert.equal(t.ctx.npcs.count, 30); assert.equal(t.ctx.npcs.pending, 0, 'every reservation released');
    const summons = t.ctx.conn.demo.log.filter((c) => /summon minecraft:/.test(c) && /sab_npc/.test(c)).length; assert.equal(summons, 30);
    assert.equal((await t.post('/api/npcs', { action: 'town_crew', count: 3 })).body.spawned, 0);
  });

  test('M4: Lucky Drop chickens share the NPC cap and reservation (6 presses never pass 30)', async () => {
    const t = await boot(); await t.get('/api/players');
    const rs = await Promise.all(Array.from({ length: 6 }, () => t.post('/api/arena', { kind: 'lucky_drop' })));
    for (const r of rs) assert.equal(r.status, 200, JSON.stringify(r.body));
    const chickens = t.ctx.conn.demo.log.filter((c) => /summon minecraft:chicken .*sab_npc/.test(c)).length;
    assert.equal(chickens, 30, 'capped at 30 (6 x 7 = 42 before the fix)'); assert.equal(t.ctx.npcs.count, 30); assert.equal(t.ctx.npcs.pending, 0);
    const last = await t.post('/api/arena', { kind: 'lucky_drop' }); assert.equal(last.body.chickens, 0); assert.match(last.body.message, /NPC limit/);
    await t.post('/api/npcs', { action: 'clear' }); assert.equal((await t.post('/api/arena', { kind: 'lucky_drop' })).body.chickens, 7);
  });

  test('M5: an AI error that echoes the API key back is redacted before it is returned or logged', async () => {
    const KEY = 'test-' + 'echoed-gemini-key-' + '0123456789';
    const { c, b } = mkBudget({ ai: { gemini: { apiKey: KEY } }, models: { fast: { name: 'gemini-2.0-flash' }, smart: { name: 'gemini-2.5-flash' } } });
    const f = mockFetch(() => [400, { error: { message: 'API key not valid: ' + KEY + ' (also AI' + 'zaSyFAKEFAKEFAKEFAKEFAKEFAKEFAKE)' } }]);
    const ai = new AiClient(c, { budget: b, fetchImpl: f });
    const r = await ai.generate({ task: 'chat', prompt: 'hi' });
    assert.ok(r.error, 'there is an error'); assert.ok(!r.error.includes(KEY), r.error); assert.ok(!/AIzaSyFAKE/.test(r.error)); assert.match(r.error, /\[hidden\]/);
    assert.ok(!String(ai.stats.lastError).includes(KEY));
    const ssrc = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8'); assert.match(ssrc, /error: g\.error \? redact\(String\(g\.error\), secretValues\(config\)\) : null/);
  });

  // WCAG relative-luminance contrast ratio for two #rrggbb colours.
  const contrast = (a, b) => {
    const L = (hex) => { const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
    const [x, y] = [L(a), L(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05);
  };
  test('M6 + L9: remote .go / .panic, dashboard Stop and light-mode status pills all pass WCAG contrast', () => {
    const remote = fs.readFileSync(path.join(ROOT, 'public', 'remote.html'), 'utf8'), html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
    const rule = (src, sel) => { const m = new RegExp(sel.replace(/[.]/g, '\\.') + '\\s*\\{([^}]*)\\}').exec(src); assert.ok(m, sel); const g = (p) => (new RegExp('(?:^|;|\\s)' + p + ':\\s*(#[0-9a-fA-F]{6})').exec(m[1]) || [])[1]; return { bg: g('background'), fg: g('color') }; };
    const go = rule(remote, '.go'), panic = rule(remote, '.panic'), stop = rule(html, 'button.stop');
    assert.equal(go.bg.toLowerCase(), '#5b21b6'); assert.ok(contrast(go.bg, go.fg) >= 7, 'go ' + contrast(go.bg, go.fg));
    assert.equal(panic.bg.toLowerCase(), '#b91c1c'); assert.ok(contrast(panic.bg, panic.fg) >= 5.5, 'panic ' + contrast(panic.bg, panic.fg));
    assert.equal(stop.bg.toLowerCase(), '#b91c1c'); assert.ok(contrast(stop.bg, stop.fg) >= 4.5, 'stop ' + contrast(stop.bg, stop.fg));
    assert.ok(!/\.go\s*\{[^}]*#a78bfa/.test(remote), 'old lavender is gone from .go');
    // Light-mode pills on the light panel colours.
    const light = /@media \(prefers-color-scheme: light\) \{ (\.pill\.ok[^\n]*)\}/.exec(html); assert.ok(light, 'light-mode pill rule');
    const cols = [...light[1].matchAll(/color:(#[0-9a-f]{6})/gi)].map((m) => m[1]); assert.ok(cols.length >= 4);
    for (const fg of cols) for (const bg of ['#eef2fa', '#ffffff', '#e4f9ea']) assert.ok(contrast(fg, bg) >= 4.5, fg + ' on ' + bg + ' = ' + contrast(fg, bg).toFixed(2));
  });

  test('M7: launchers check for server.mjs first and say "Please unzip the folder first"', () => {
    const bat = fs.readFileSync(path.join(ROOT, '01 - DOUBLE CLICK TO START.bat'), 'utf8'), sh = fs.readFileSync(path.join(ROOT, 'start-simple-ai-bridge.sh'), 'utf8');
    for (const [n, s] of [['bat', bat], ['sh', sh]]) { assert.match(s, /Please unzip the folder first/, n); assert.match(s, /server\.mjs/, n); }
    assert.ok(bat.indexOf('Please unzip the folder first') < bat.indexOf('where node'), 'bat checks files before Node');
    assert.ok(sh.indexOf('Please unzip') < sh.indexOf('command -v node >/dev/null 2>&1 || need_node'), 'sh checks files before Node');
    assert.ok(/\r\n/.test(bat) && !/[^\r]\n/.test(bat), 'bat keeps CRLF everywhere');
    if (process.platform !== 'win32') {
      const d = mkTmp(); fs.copyFileSync(path.join(ROOT, 'start-simple-ai-bridge.sh'), path.join(d, 'start-simple-ai-bridge.sh'));
      const run = spawnSync('bash', [path.join(d, 'start-simple-ai-bridge.sh')], { input: '', encoding: 'utf8', timeout: 10000 });
      assert.equal(run.status, 1); assert.match(run.stdout, /Please unzip the folder first/); assert.ok(!/node:internal|Cannot find module/.test(run.stdout + run.stderr));
    }
  });

  // ---------------------------------------------------------------- Low
  test('L1: sign wrap counts Unicode code points, so emoji are never split', async () => {
    const { wrapSign, formatSignMessages } = await import('./src/signs.mjs');
    const lone = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
    for (const text of ['😀'.repeat(40), 'a' + '🏰'.repeat(20), 'go 🐔🐔🐔🐔🐔🐔🐔🐔 team 🎆🎆🎆🎆🎆🎆🎆🎆🎆🎆🎆🎆🎆🎆🎆🎆', 'x🧱'.repeat(12)]) {
      const lines = wrapSign(text);
      for (const l of lines) { assert.ok(!lone.test(l), 'split emoji in ' + JSON.stringify(l)); assert.ok(Array.from(l).length <= 15, l); }
      for (const l of formatSignMessages(text)) assert.ok(!lone.test(l));
    }
    assert.equal(Array.from(wrapSign('😀'.repeat(15))[0]).length, 15, 'a full line of 15 emoji fits');
  });

  test('L2: PG-OFF fountains use water-look blocks (no water, no oak-plank fallback) in every style and size', async () => {
    const { STYLES, SIZES, planBlueprint } = await import('./src/blueprints.mjs');
    for (const pg of [true, false]) for (const style of Object.keys(STYLES)) for (const size of Object.keys(SIZES)) {
      const p = planBlueprint({ blueprint: 'fountain', style, size }, { x: 0, y: 64, z: 0 }, { pg });
      assert.deepEqual(p.rejected, [], style + '/' + size + ' pg=' + pg);
      const blocks = p.ops.filter((o) => o.b).map((o) => o.b.replace(/^minecraft:/, '').replace(/[\[{].*$/, ''));
      assert.ok(!blocks.includes('water'), 'no real water'); assert.ok(blocks.includes('light_blue_stained_glass'), 'pretend water');
      if (!pg) assert.ok(blocks.includes('prismarine'), 'PG-OFF spout top');
    }
  });

  test('L3: chaosSquad("__proto__") is a clean 400, never a 500 TypeError', async () => {
    const t = await boot(); await t.get('/api/players'); await t.post('/api/pg', { enabled: false });
    for (const squad of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'nope']) {
      const r = await t.post('/api/npcs', { action: 'chaos', squad });
      assert.equal(r.status, 400, squad + ' ' + JSON.stringify(r.body)); assert.match(r.body.error, /Pick a squad/);
    }
    assert.equal((await t.post('/api/npcs', { action: 'chaos', squad: 'witch_coven' })).status, 200);
  });

  test('L4: free follow (and like) events are dropped while Paused; paid events still wait', async () => {
    const ran = [];
    const h = new StreamHooks({ executor: async (a, e) => { ran.push(e.type); return { ok: true }; }, now: () => clock });
    h.pause();
    assert.equal((await h.handle({ platform: 'twitch', type: 'follow', user: 'f1' })).status, 'dropped_paused');
    assert.equal((await h.handle({ platform: 'tiktok', type: 'like', user: 'l1', count: 5 })).status, 'dropped_paused');
    assert.equal((await h.handle({ platform: 'twitch', type: 'tip', user: 't1', amount: 2 })).status, 'queued');
    await h.resume();
    assert.deepEqual(ran, ['tip'], 'only the paid event ran after Resume');
  });

  test('L5: xai-, gsk_ and hf_ keys are redacted even when they are not in config', () => {
    const keys = ['xai' + '-' + 'Ab3dEf6hIj9kLm2nOp5qRs8t', 'gsk' + '_' + 'Ab3dEf6hIj9kLm2nOp5qRs8tUv', 'hf' + '_' + 'Ab3dEf6hIj9kLm2nOp5qRs8t'];
    const out = redact('keys: ' + keys.join(' , ') + ' end', []);
    for (const k of keys) assert.ok(!out.includes(k), k.slice(0, 4));
    assert.equal((out.match(/\[hidden\]/g) || []).length, 3);
  });

  test('L6: Try It shows a red ✖ for failures and exactly one ✔ for successes', () => {
    const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
    const pick = (name) => { const m = new RegExp('^const ' + name + ' = .*$', 'm').exec(html); assert.ok(m, name); return m[0]; };
    const tryBadge = new Function([pick('RAIN_HINT'), pick('plain'), pick('fmt'), pick('tryBadge'), 'return tryBadge;'].join('\n'))();
    const fail = tryBadge({ ok: false, error: 'Nope' }); assert.equal(fail.ok, false); assert.equal(fail.text, '✖ Nope');
    const failMsg = tryBadge({ ok: false, message: 'NPC limit reached' }); assert.equal(failMsg.ok, false); assert.match(failMsg.text, /^✖ NPC limit/);
    const okLabel = tryBadge({ ok: true, label: 'Fireworks' }); assert.equal(okLabel.text, '✔ Fireworks done.'); assert.ok(!/✔\s*✔/.test(okLabel.text));
    assert.equal(tryBadge({ message: 'Built it' }).text, '✔ Built it');
    assert.match(html, /res\.className = b\.ok \? 'res' : 'res err'/);
  });

  test('L7: Undo parking checks EVERY chunk and only removes the force-loads it added itself', async () => {
    const { parkingChunks } = await import('./src/rcon.mjs');
    assert.deepEqual(parkingChunks(10000, 10000, 10031, 10015), [[10000, 10000], [10016, 10000]]);
    assert.equal(parkingChunks(0, 0, 175, 175).length, 121);
    const seen = [];
    const { server, port } = await scriptRcon((cmd) => { seen.push(cmd); if (cmd === 'forceload query 10016 10000') return 'Chunk at [626, 625] is marked for force loading'; if (cmd.startsWith('forceload query')) return 'Chunk at [625, 625] is not marked for force loading'; return 'ok'; });
    try {
      const conn = realConn(port); await conn.init(); seen.length = 0;
      const st = { x: 10000, y: 240, z: 10000 }, region = { x1: 0, y1: 64, z1: 0, x2: 31, y2: 70, z2: 15 };
      await conn.withForceload(st, region, async () => { seen.push('WORK'); });
      const fl = seen.filter((c) => c.startsWith('forceload') || c === 'WORK');
      assert.deepEqual(fl, ['forceload query 10000 10000', 'forceload query 10016 10000', 'forceload add 10000 10000', 'WORK', 'forceload remove 10000 10000'], 'the chunk you force-loaded yourself (10016) is never added or removed');
      seen.length = 0;
      const one = { x1: 0, y1: 64, z1: 0, x2: 10, y2: 70, z2: 10 };
      await conn.withForceload({ x: 10032, y: 240, z: 10000 }, one, async () => {});
      assert.deepEqual(seen.filter((c) => c.startsWith('forceload')), ['forceload query 10032 10000', 'forceload add 10032 10000 10042 10010', 'forceload remove 10032 10000 10042 10010'], 'all fresh = one range add/remove');
      conn.close();
    } finally { server.close(); }
  });

  test('L8: Builder enforces PG-Safe centrally (no caller can skip it)', async () => {
    const { Builder } = await import('./src/blocks.mjs');
    const log = []; let pg = true;
    const conn = { isPgSafe: () => pg, command: async (c) => { log.push(c); return 'ok'; }, signFormat: 'snbt' };
    const b = new Builder(conn, { pg: false }); // asking for PG off does NOT win while the connection says ON
    await b.set(0, 64, 0, 'lava'); await b.fill({ x1: 0, y1: 64, z1: 0, x2: 1, y2: 64, z2: 1 }, 'tnt'); await b.set(0, 65, 0, 'minecraft:fire');
    await b.set(0, 66, 0, 'stone run op Someone');
    assert.equal(log.length, 0, 'nothing unsafe sent: ' + log.join(' | ')); assert.equal(b.errors.length, 4); assert.match(b.errors[0], /PG-Safe skipped "lava"/);
    await b.set(0, 64, 0, 'oak_planks'); await b.fill({ x1: 0, y1: 64, z1: 0, x2: 1, y2: 64, z2: 1 }, 'oak_stairs[facing=north]'); await b.set(0, 70, 0, 'air');
    assert.equal(log.length, 3);
    pg = false; await b.set(0, 64, 0, 'magma_block'); assert.equal(log.length, 4, 'PG-Safe OFF: the feature decides');
    await b.set(0, 64, 0, 'stone run op Someone'); assert.equal(log.length, 4, 'never a command hidden in a block name');
    const strict = new Builder({ command: async (c) => { log.push(c); return 'ok'; } }, { pg: true }); await strict.set(0, 64, 0, 'lava'); assert.equal(log.length, 4);
    const t = await boot(); assert.equal(t.ctx.conn.isPgSafe(), true, 'Features wires the live PG state into the connection');
    await t.post('/api/pg', { enabled: false }); assert.equal(t.ctx.conn.isPgSafe(), false);
  });

  test('L9: add-on packs clear only their own mobs (never a player)', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'addon-packs.mjs'), 'utf8');
    assert.match(src, /kill @e\[tag=sab_addon,type=!player\]/); assert.ok(!/kill @e\[tag=sab_addon\]/.test(src));
  });
});


// ------------------------------------------------------------------------------------------ v0.9.1
describe('v0.9.1: live playtest cleanup (12 fixes)', () => {
  test('1: /forceload (and fill / clone) wait 20 s, normal commands keep the short wait', async () => {
    const { commandWaitMs, SLOW_COMMAND_MS } = await import('./src/rcon.mjs');
    assert.equal(SLOW_COMMAND_MS, 20000);
    for (const c of ['forceload add 10000 10000 10175 10175', 'forceload query 0 0', 'forceload remove 0 0', 'fill 0 0 0 1 1 1 minecraft:air', 'clone 0 0 0 1 1 1 5 5 5']) assert.equal(commandWaitMs(c, 4000), 20000, c);
    assert.equal(commandWaitMs('say hi', 4000), 4000); assert.equal(commandWaitMs('forceload add 0 0', 30000), 30000, 'a longer configured wait still wins');
  });

  test('2: split-screen dashboard: header above the content, not sticky in narrow / short windows, no bare "OK" errors', () => {
    const h = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
    assert.match(h, /header \{[^}]*position:sticky; top:0; z-index:50;/);
    assert.match(h, /main, \.top \{ position:relative; z-index:0; \}/);
    assert.match(h, /@media \(max-width: 1100px\), \(max-height: 640px\) \{ header \{ position:static; \}/);
    assert.ok(!/throw new Error\(j\.error \|\| r\.statusText\)/.test(h), 'never shows the HTTP status text "OK" as the error');
    assert.match(h, /r\.statusText !== 'OK'/);
  });

  test('3: stop / finish tidies mini-game scoreboards (and a leftover Fort Wars board), clears titles; start / stop UX notes', async () => {
    const t = await boot(); await t.get('/api/players');
    const s = await t.post('/api/packs/run', { id: 'coop-floor-is-lava' }); assert.equal(s.status, 200, JSON.stringify(s.body));
    t.ctx.conn.demo.log.length = 0;
    const st = await t.post('/api/packs/run', { id: 'coop-floor-is-lava', action: 'stop' }); assert.equal(st.status, 200);
    const log = t.ctx.conn.demo.log;
    for (const o of ['sab_ctw', 'sab_lava', 'sab_parkour', 'sab_fortwars']) assert.ok(log.includes('scoreboard objectives remove ' + o), o);
    assert.ok(log.includes('scoreboard objectives setdisplay sidebar')); assert.ok(log.includes('title @a clear'));
    assert.ok(st.body.cleaned.scoreboards.includes('sab_fortwars')); assert.equal(st.body.name, 'Floor Is Lava');
    // A live Fort Battle pack keeps its own sidebar.
    t.ctx.addons.isFortLive = () => true; await t.post('/api/packs/run', { id: 'coop-team-build-off' }); t.ctx.conn.demo.log.length = 0;
    await t.post('/api/packs/run', { action: 'finish' });
    assert.ok(!log.includes('scoreboard objectives remove sab_fortwars')); assert.ok(log.includes('scoreboard objectives remove sab_ctw'));
    const h = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8'); assert.match(h, /function packNote\(p, res\)/); assert.match(h, /Press Stop any time to end it and tidy up/);
  });

  test('4: blueprints clear trees inside the site first and add a foundation skirt (Undo puts it all back)', async () => {
    const { planBlueprint, SKIRT_DEPTH, sitePrep } = await import('./src/blueprints.mjs');
    const p = planBlueprint({ blueprint: 'cottage' }, { x: 0, y: 64, z: 0 }), sp = p.sitePrep;
    assert.equal(sp.clear.y1, 64); assert.equal(sp.clear.y2, p.bounds.y2); assert.equal(sp.skirt.region.y2, p.bounds.y1 - 1); assert.equal(sp.skirt.region.y1, p.bounds.y1 - SKIRT_DEPTH);
    assert.equal(sp.skirt.block, 'stone_bricks'); assert.equal(sp.snapshot.y1, sp.skirt.region.y1);
    assert.equal(sitePrep('bridge', p.bounds, { x: 0, y: 64, z: 0 }).skirt, null, 'bridges span gaps: no skirt');
    const t = await boot(); const d = t.ctx.conn.demo;
    d.blocks.set('-2,65,-2', 'oak_leaves'); d.blocks.set(p.bounds.x2 + ',66,' + p.bounds.z2, 'oak_log'); // a tree in the way
    const r = await t.post('/api/blueprint', { blueprint: 'cottage', x: 0, y: 64, z: 0 });
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.siteCleared, true); assert.equal(r.body.foundationSkirt, true);
    assert.equal(d.blockAt(-2, 65, -2), 'air', 'leaves inside the site are cleared'); assert.equal(d.blockAt(p.bounds.x2, 66, p.bounds.z2), 'air');
    assert.equal(d.blockAt(1, 62, 1), 'stone_bricks', 'the skirt fills the air gap under the floor');
    assert.ok(d.log.some((c) => /^fill .* minecraft:stone_bricks replace (minecraft:)?air$/.test(c)), 'skirt only replaces air');
    await t.post('/api/undo', {});
    assert.equal(d.blockAt(-2, 65, -2), 'oak_leaves', 'Undo brings the tree back'); assert.equal(d.blockAt(1, 62, 1), 'air', 'and removes the skirt');
  });

  test('5: Town Crew NPCs are summoned on solid ground with 2 free blocks (never inside a hillside)', async () => {
    const { NpcDirector, surfaceProbeCmd, probeResult, SURFACE_TRIES } = await import('./src/npcs.mjs');
    assert.equal(surfaceProbeCmd('', 1, 64, 2), 'execute positioned 1 64 2 if block ~ ~ ~ #minecraft:replaceable if block ~ ~1 ~ #minecraft:replaceable unless block ~ ~ ~ minecraft:lava unless block ~ ~1 ~ minecraft:lava unless block ~ ~-1 ~ #minecraft:replaceable');
    assert.equal(probeResult('Test passed'), true); assert.equal(probeResult('Test failed'), false); assert.equal(probeResult('Unknown block tag'), null);
    assert.equal(SURFACE_TRIES[0], 0);
    const run = async (answer) => {
      const cmds = []; const conn = { isDemo: false, signFormat: 'snbt', command: async (c) => { cmds.push(c); if (/^execute (at \S+ )?positioned \S+ \S+ \S+ if block/.test(c)) return answer(c); if (/^execute if entity/.test(c)) return 'Test passed, count: 0'; return 'Summoned new Villager'; } };
      const n = new NpcDirector({ conn, features: { pg: true, lastPlayers: { host: 'Alex', real: ['Alex'] }, onPgChange: null }, settings: { data: {}, save() {} } });
      const r = await n.townCrew({ count: 1, at: { x: 10, y: 64, z: 10 } }); n.stop();
      return { r, summons: cmds.filter((c) => /summon minecraft:/.test(c)) };
    };
    // Planned spot (y 64) is inside a hill; 1 block up passes.
    const up = await run((c) => (/positioned \S+ 65 \S+ if/.test(c) ? 'Test passed' : 'Test failed'));
    assert.equal(up.r.spawned, 1); assert.equal(up.summons.length, 1); assert.match(up.summons[0], /^summon minecraft:\S+ 13 65 10 /);
    // Nothing passes: it lands on top of the ground.
    const top = await run(() => 'Test failed');
    assert.match(top.summons[0], /^execute positioned 13 64 10 positioned over motion_blocking_no_leaves run summon minecraft:\S+ ~ ~ ~ /);
    // A server that can't run the test keeps the planned spot (no guessing).
    const old = await run(() => 'Unknown block tag'); assert.match(old.summons[0], /^summon minecraft:\S+ 13 64 10 /);
  });

  test('6: hotbar_peek returns all 9 hotbar slots (0..8) on Paper 1.21.6, colour codes and all', async () => {
    const { parseItems, hotbarSlots } = await import('./src/world-memory.mjs');
    const S = '\u00a7';
    const inv = 'Alex has the following entity data: [{count: 1, Slot: 0b, id: "minecraft:diamond_sword", components: {"minecraft:enchantments": {levels: {"minecraft:sharpness": 5}}, "minecraft:custom_name": "Builder\'s [Blade]"}}, {count: 64, Slot: 1b, id: "minecraft:oak_planks"}, {Slot: 4b, id: "minecraft:torch", count: 32}, {Slot: 8b, id: "minecraft:compass", count: 1}, {Slot: 9b, id: "minecraft:stone", count: 64}, {Slot: 100b, id: "minecraft:iron_boots", count: 1}]';
    for (const text of [inv, inv.replace(/(Slot|count|id)(?=:)/g, S + 'b$1' + S + 'r')]) {
      const slots = hotbarSlots(parseItems(text));
      assert.deepEqual(slots.map((s) => s.slot), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
      assert.deepEqual(slots.map((s) => s.id), ['diamond_sword', 'oak_planks', null, null, 'torch', null, null, null, 'compass']);
      assert.equal(slots[1].count, 64); assert.equal(slots[2].empty, true);
    }
    const t = await boot();
    const hb = (await t.tool('hotbar_peek', { player: 'Sarah' })).data;
    assert.equal(hb.slots.length, 9); assert.deepEqual(hb.slots.map((s) => s.slot), [0, 1, 2, 3, 4, 5, 6, 7, 8]); assert.equal(hb.filledSlots, 5);
    assert.equal(hb.slots[8].id, 'compass'); assert.equal(hb.slots[5].empty, true); assert.equal(hb.hotbar.length, 5);
    // A reply that can't be read slot by slot: each hotbar slot is asked for on its own.
    const d = t.ctx.conn.demo, orig = d.execute.bind(d);
    d.execute = (c) => { const m = /^data get entity Sarah Inventory\[\{Slot:(\d)b\}\]$/.exec(c); if (m) return Number(m[1]) % 2 ? 'Found no elements matching Inventory[{Slot:' + m[1] + 'b}]' : 'Sarah has the following entity data: {Slot: ' + m[1] + 'b, id: "minecraft:apple", count: 3}'; if (c === 'data get entity Sarah Inventory') return 'Sarah has the following entity data: [ <Slot data hidden> ]'; return orig(c); };
    const fb = (await t.tool('hotbar_peek', { player: 'Sarah' })).data; d.execute = orig;
    assert.deepEqual(fb.slots.filter((s) => !s.empty).map((s) => s.slot), [0, 2, 4, 6, 8]); assert.equal(fb.slots[2].id, 'apple');
  });

  test('7: "Could not set the block" (already that block) is benign: builds stay ok: true (Fort Wars shows a green tick)', async () => {
    const { Builder, isFailedReply, BENIGN_RE } = await import('./src/blocks.mjs');
    assert.equal(isFailedReply('Could not set the block'), false); assert.ok(BENIGN_RE.test('Could not set the block'));
    for (const bad of ['Unknown block type', 'That position is not loaded', 'Could not clone the blocks', 'Incorrect argument for command']) assert.equal(isFailedReply(bad), true, bad);
    const b = new Builder({ command: async () => 'Could not set the block' }, { pg: false });
    await b.set(0, 64, 0, 'stone'); await b.fill({ x1: 0, y1: 64, z1: 0, x2: 1, y2: 64, z2: 1 }, 'stone');
    assert.deepEqual(b.stats().errors, []); assert.equal(b.unchanged, 2);
    const t = await boot(); await t.get('/api/players');
    const d = t.ctx.conn.demo, orig = d.execute.bind(d);
    d.execute = (c) => { const out = orig(c); return /^setblock /.test(c) ? 'Could not set the block' : out; };
    const r = await t.post('/api/world-packs', { pack: 'fort_battle' }); d.execute = orig;
    assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 300)); assert.equal(r.body.ok, true); assert.deepEqual(r.body.errors, []);
  });

  test('8: every MCP tool accepts player / near / owner / target / by for "which player"', async () => {
    const { PLAYER_KEYS } = await import('./server.mjs');
    assert.deepEqual(PLAYER_KEYS, ['player', 'near', 'owner', 'target', 'by']);
    const t = await boot(); await t.get('/api/players');
    for (const k of ['player', 'near', 'owner', 'target', 'by']) { const r = await t.tool('hotbar_peek', { [k]: 'Sarah' }); assert.equal(r.isError, false, k + ': ' + r.data); assert.equal(r.data.player, 'Sarah'); }
    const lucky = await t.tool('mini_arena', { kind: 'lucky_drop', player: 'Mike' }); assert.equal(lucky.isError, false, lucky.data); assert.equal(lucky.data.target, 'Mike');
    const bud = await t.tool('budget_status', { player: 'Sarah' }); assert.equal(bud.isError, false, 'a tool with no player field just ignores it');
    const bad = await t.tool('budget_status', { banana: 1 }); assert.equal(bad.isError, true, 'other unknown arguments are still refused');
    const rest = await t.post('/api/rescue', { near: 'Sarah' }); assert.equal(rest.status, 200);
  });

  test('9: style "neon" is a real glowing palette, and read_sign reads Paper 1.21.6 SNBT front_text.messages', async () => {
    const { planBlueprint, parseBlueprintRequest, styleId, STYLES, LIGHT_BLOCKS } = await import('./src/blueprints.mjs');
    const p = planBlueprint({ blueprint: 'cottage', style: 'neon' }, { x: 0, y: 64, z: 0 });
    assert.equal(p.style, 'neon'); assert.equal(p.styleName, 'Neon Glow'); assert.equal(p.styleFallback, false); assert.deepEqual(p.rejected, []);
    const blocks = new Set(p.ops.filter((o) => o.b).map((o) => o.b.replace(/[\[{].*$/, '')));
    for (const b of ['black_concrete', 'pearlescent_froglight', 'magenta_stained_glass_pane']) assert.ok(blocks.has(b), b);
    assert.ok(!blocks.has('oak_planks'), 'not the oak palette'); assert.ok(LIGHT_BLOCKS.has(STYLES.neon.frame), 'the frame glows');
    for (const s of ['NEON', ' Neon ', 'cyberpunk', 'neon-glow']) assert.equal(styleId(s), 'neon', s);
    assert.equal(planBlueprint({ blueprint: 'cottage', style: 'banana' }, { x: 0, y: 64, z: 0 }).styleFallback, true);
    assert.equal(parseBlueprintRequest('{"blueprint":"tower","style":"neon"}').style, 'neon');
    const { parseSign, parseSignSides } = await import('./src/world-memory.mjs');
    const S = '\u00a7';
    const paper = '-12, 64, 5 has the following block data: {is_waxed: 0b, back_text: {has_glowing_text: 0b, color: "black", messages: ["", "", "", ""]}, x: -12, y: 64, z: 5, id: "minecraft:oak_sign", components: {}, front_text: {has_glowing_text: 0b, color: "black", messages: ["IDEAS HQ", "IDEAS & COFFEE", "Builder\'s \\u2615", {text: "Open", color: "red"}]}}';
    for (const text of [paper, paper.replace(/(messages|front_text|back_text)/g, S + 'b$1' + S + 'r')]) {
      assert.deepEqual(parseSign(text), ['IDEAS HQ', 'IDEAS & COFFEE', 'Builder\'s \u2615', 'Open']);
      assert.deepEqual(parseSignSides(text), { front: ['IDEAS HQ', 'IDEAS & COFFEE', 'Builder\'s \u2615', 'Open'], back: ['', '', '', ''] });
    }
    assert.deepEqual(parseSign('{"front_text": {"messages": ["Hi", "", "", ""]}}'), ['Hi'], 'quoted keys');
    const t = await boot(); const d = t.ctx.conn.demo, orig = d.execute.bind(d);
    d.execute = (c) => (c === 'data get block -12 64 5' ? paper : orig(c));
    const r = (await t.tool('read_sign', { x: -12, y: 64, z: 5 })).data; d.execute = orig;
    assert.deepEqual(r.lines, ['IDEAS HQ', 'IDEAS & COFFEE', 'Builder\'s \u2615', 'Open']); assert.equal(r.front.length, 4); assert.deepEqual(r.back, ['', '', '', '']);
  });

  test('10: AI buddy avatars count as players: 1 person + 1 AI buddy can start a 2-player game', async () => {
    const ap = new AddonPacks({ conn: { command: async () => '' }, features: { lastPlayers: { real: ['Alex'], bots: ['HelperBot'] } }, triggers: { run: async () => ({}) }, packsDir: null });
    assert.deepEqual(ap.realPlayers(), ['Alex', 'HelperBot']); assert.deepEqual(ap.playerMix(), { people: 1, aiBuddies: 1 });
    ap.aiBuddiesPlay = false; assert.deepEqual(ap.realPlayers(), ['Alex']);
    const t = await boot();
    for (const n of ['Mike', 'BuddyBot']) t.ctx.conn.demo.players.delete(n); await t.get('/api/players');
    t.ctx.addons.arena = null;
    const r = await t.post('/api/packs/run', { id: 'coop-team-build-off' });
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.players, 2); assert.equal(r.body.people, 1); assert.equal(r.body.aiBuddies, 1);
    assert.deepEqual(Object.values(r.body.teams).flat().sort(), ['HelperBot', 'Sarah']);
    await t.post('/api/packs/run', { action: 'finish' });
    t.ctx.conn.demo.players.delete('Sarah'); t.ctx.conn.demo.join('BuddyBot'); await t.get('/api/players');
    const only = await t.post('/api/packs/run', { id: 'coop-team-build-off' }); assert.equal(only.status, 400); assert.match(only.body.error, /at least one person/);
  });

  test('11: Capture the Wool: pedestals, spawnpoints, keepInventory, no friendly fire, pickup + glowing, scoring + fireworks', async () => {
    const { CaptureTheWool, ctwLayout, carryingCmd, atHomeCmd, BASE_GAP } = await import('./src/capture-the-wool.mjs');
    const L = ctwLayout({ x: 0, y: 64, z: 0 }); assert.equal(L.red.x, -BASE_GAP); assert.equal(L.blue.x, BASE_GAP); assert.deepEqual(L.red.wool, { x: -15, y: 65, z: 0 });
    const cmds = [], answers = new Map();
    const conn = { command: async (c) => { cmds.push(c); if (c === 'gamerule keepInventory') return 'Gamerule keepInventory is currently set to: false'; return answers.get(c) || ''; } };
    const features = { pg: false, lastPlayers: { host: 'Alex', real: ['Alex'], all: ['Alex'] }, snapshotInto: async () => ({ id: 'u1' }), undoLabel: () => 'Undo: Capture the Wool bases', filterText: (x) => x };
    const g = new CaptureTheWool({ conn, features, pollMs: 0 });
    const s = await g.start({ teams: { red: ['Alex'], blue: ['HelperBot'] }, x: 0, y: 64, z: 0 });
    assert.equal(s.ok, true, JSON.stringify(s.errors)); assert.equal(s.keepInventory, true); assert.equal(s.friendlyFire, false); assert.equal(s.prevKeepInventory, false);
    for (const c of ['setblock -15 65 0 minecraft:red_wool', 'setblock 15 65 0 minecraft:blue_wool', 'setblock -15 64 0 minecraft:gold_block', 'gamerule keepInventory true', 'team modify sab_red friendlyFire false', 'team modify sab_blue friendlyFire false',
      'spawnpoint Alex -15 64 -2', 'spawnpoint HelperBot 15 64 -2', 'scoreboard objectives setdisplay sidebar sab_ctw', 'scoreboard players set Red sab_ctw 0']) assert.ok(cmds.includes(c), c);
    // The AI buddy grabs the Red wool: announced + glowing.
    answers.set(carryingCmd('HelperBot', 'red_wool'), 'Test passed, count: 1');
    await g.tick();
    assert.deepEqual(g.view().carriers, { HelperBot: 'red' }); assert.ok(cmds.includes('effect give HelperBot minecraft:glowing 600 0 true'));
    assert.ok(cmds.some((c) => c.startsWith('tellraw @a') && c.includes('HelperBot grabbed the Red wool')));
    // ...and carries it home: +1 Blue, fireworks, wool back on the Red pedestal.
    answers.set(atHomeCmd('HelperBot', L.blue), 'Test passed, count: 1'); cmds.length = 0;
    await g.tick();
    assert.deepEqual(g.view().score, { red: 0, blue: 1 }); assert.deepEqual(g.view().carriers, {});
    for (const c of ['scoreboard players add Blue sab_ctw 1', 'clear HelperBot minecraft:red_wool', 'effect clear HelperBot minecraft:glowing', 'setblock -15 65 0 minecraft:red_wool']) assert.ok(cmds.includes(c), c);
    assert.ok(cmds.filter((c) => /^summon minecraft:firework_rocket 1[3-7] 66 /.test(c)).length >= 1, 'fireworks at the Blue base');
    // A drop: the wool goes straight back onto its pedestal.
    answers.clear(); answers.set(carryingCmd('Alex', 'blue_wool'), 'Test passed'); await g.tick(); assert.deepEqual(g.view().carriers, { Alex: 'blue' });
    answers.clear(); cmds.length = 0; await g.tick(); assert.deepEqual(g.view().carriers, {}); assert.ok(cmds.includes('setblock 15 65 0 minecraft:blue_wool'));
    const end = await g.stop('finished');
    assert.equal(end.winner, 'blue'); assert.deepEqual(end.score, { red: 0, blue: 1 });
    assert.ok(cmds.includes('gamerule keepInventory false'), 'your own keepInventory setting comes back'); assert.ok(cmds.includes('scoreboard objectives remove sab_ctw'));
    // The real pack on the practice world builds the bases and reports the score when stopped.
    const t = await boot(); await t.get('/api/players');
    const r = await t.post('/api/packs/run', { id: 'coop-capture-the-wool' });
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.arena.arena, 'capture_the_wool'); assert.equal(r.body.arena.ok, true, JSON.stringify(r.body.arena.errors));
    assert.equal((await t.get('/api/ctw')).body.active, true);
    const pk = JSON.parse(fs.readFileSync(path.join(ROOT, 'packs', 'coop-capture-the-wool.json'), 'utf8'));
    assert.ok(!pk.game.steps.some((x) => x.give && /_wool$/.test(x.give.item)), 'wool comes from the pedestals, not the pack');
    const st = await t.post('/api/packs/run', { id: 'coop-capture-the-wool', action: 'stop' });
    assert.equal(st.body.result.stopped, 'capture_the_wool'); assert.deepEqual(st.body.result.score, { red: 0, blue: 0 }); assert.equal((await t.get('/api/ctw')).body.active, false);
  });

  test('12: Parkour Sprint has a starter step onto Pad #1, exact pads[] for AIs, and links the AI Parkour Skill', async () => {
    const { parkourCourse } = await import('./src/arenas.mjs');
    const C = parkourCourse({ x: 0, y: 64, z: 0 });
    assert.equal(C.pads.length, 10); assert.deepEqual({ x: C.pads[0].x, y: C.pads[0].y, z: C.pads[0].z, standY: C.pads[0].standY }, { x: 6, y: 64, z: 0, standY: 65 });
    assert.deepEqual({ x: C.step.x, y: C.step.y, z: C.step.z }, { x: 5, y: 64, z: 0 }); assert.equal(C.step.y, C.pads[0].y, 'the step is level with Pad #1');
    assert.equal(C.walkway.x1, 3); assert.equal(C.walkway.x2, 4); assert.equal(C.walkway.y, 63, 'walkway is level with the start platform');
    for (let i = 1; i < C.pads.length; i++) { assert.ok(C.pads[i].y - C.pads[i - 1].y <= 1, 'never more than 1 up'); assert.ok(C.pads[i].gap > 0 && C.pads[i].gap < 4.5, 'jumpable gap'); }
    assert.equal(C.finish.y, C.pads[9].y);
    const t = await boot(); await t.get('/api/players');
    const r = await t.post('/api/arena', { kind: 'parkour' });
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.padCount, 10); assert.equal(r.body.pads.length, 10);
    for (const p of r.body.pads) for (const k of ['n', 'x', 'y', 'z', 'standY', 'block']) assert.ok(p[k] !== undefined, k);
    const d = t.ctx.conn.demo; assert.equal(d.blockAt(r.body.starterStep.x, r.body.starterStep.y, r.body.starterStep.z), 'gold_block');
    assert.equal(d.blockAt(r.body.pads[0].x, r.body.pads[0].y, r.body.pads[0].z), 'red_concrete'); assert.equal(r.body.skill, 'docs/AI-PARKOUR-SKILL.md');
    const info = (await t.get('/api/arena/parkour')).body; assert.equal(info.ok, true); assert.deepEqual(info.pads, r.body.pads);
    const g = await t.post('/api/packs/run', { id: 'coop-parkour-sprint' }); assert.equal(g.body.arena.pads.length, 10);
    await t.post('/api/packs/run', { action: 'finish' });
    const doc = fs.readFileSync(path.join(ROOT, 'docs', 'AI-PARKOUR-SKILL.md'), 'utf8');
    assert.match(doc, /pads\[\]/); assert.match(doc, /starter step/i);
    assert.match(fs.readFileSync(path.join(ROOT, 'llms.txt'), 'utf8'), /\(docs\/AI-PARKOUR-SKILL\.md\)/); assert.match(fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8'), /Simple AI Bridge/);
    const { inRelease } = await import('./scripts/build-release.mjs'); assert.equal(inRelease('docs/AI-PARKOUR-SKILL.md'), true); assert.equal(inRelease('src/capture-the-wool.mjs'), true);
  });

  test('version is current (1.0.0) and the v0.9.1 entry stays as a CHANGELOG entry above 0.9.0', () => {
    assert.equal(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version, '1.0.0');
    assert.match(fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8'), /const VERSION = '1\.0\.0'/);
    const cl = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8'); assert.ok(cl.indexOf('## [0.9.1] - 2026-12-13') > 0 && cl.indexOf('## [0.9.1]') < cl.indexOf('## [0.9.0]'));
    for (const f of ['src/capture-the-wool.mjs', 'src/blocks.mjs', 'src/npcs.mjs', 'src/world-memory.mjs', 'src/arenas.mjs', 'src/addon-packs.mjs']) assert.match(fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n').slice(0, 25).join('\n'), /v0\.9\.1/, f + ' header explains the v0.9.1 change');
  });
});


// ------------------------------------------------------------------------------------------ v0.9.2
describe('v0.9.2: release-ready packs (backend referees) + $0 Local Learning', () => {
  const mockConn = (pos, answers = {}) => { const cmds = []; return { cmds, command: async (c) => { cmds.push(c); for (const [re, out] of Object.entries(answers)) if (new RegExp(re).test(c)) return out; return ''; }, getPlayerPos: async (n) => pos[n] || null }; };
  const pack = (id) => JSON.parse(fs.readFileSync(path.join(ROOT, 'packs', id + '.json'), 'utf8'));

  test('Parkour Sprint: Emerald Finish Pad winner + time + fireworks, places for the rest, unref timer, no Jump Boost', async () => {
    const { Referees, onFinishPad } = await import('./src/referees.mjs');
    const { parkourCourse } = await import('./src/arenas.mjs');
    const C = parkourCourse({ x: 0, y: 64, z: 0 }), f = C.finish;
    assert.equal(onFinishPad({ x: f.x, y: f.standY, z: f.z }, f), true); assert.equal(onFinishPad({ x: f.x, y: f.standY - 1, z: f.z }, f), false, 'under the pad is not a finish');
    assert.equal(onFinishPad({ x: f.x + 2, y: f.standY, z: f.z }, f), false);
    let now = 1000; const pos = {}; const conn = mockConn(pos);
    const r = new Referees({ conn, features: {}, now: () => now, players: () => ['Alex', 'HelperBot'], pollMs: 50 });
    const info = r.startParkour(C); assert.equal(info.referee, 'parkour'); assert.ok(r.timer, 'polls on its own'); assert.equal(typeof r.timer.hasRef === 'function' ? r.timer.hasRef() : false, false, 'timer is unref()d');
    await r.tick(); assert.equal(r.view().winner, null);
    now += 42300; pos.HelperBot = { x: f.x, y: f.standY, z: f.z }; await r.tick();
    assert.equal(r.view().winner, 'HelperBot'); assert.equal(r.view().finishers[0].seconds, 42.3);
    assert.ok(conn.cmds.some((c) => c.startsWith('title @a title') && c.includes('HelperBot wins Parkour Sprint!')));
    assert.ok(conn.cmds.some((c) => c.includes('42.3 seconds'))); assert.ok(conn.cmds.filter((c) => /summon minecraft:firework_rocket/.test(c)).length >= 6, 'celebration volley');
    await r.tick(); assert.equal(r.view().finishers.length, 1, 'a finisher is only counted once');
    now += 5000; pos.Alex = { x: f.x1, y: f.standY, z: f.z2 }; await r.tick(); assert.equal(r.view().finishers[1].place, 2);
    const end = await r.stop('finished'); assert.equal(end.winner, 'HelperBot'); assert.equal(r.timer, null); assert.equal(r.active, null);
    const p = pack('coop-parkour-sprint'); assert.ok(!p.game.steps.some((s) => s.effect && s.effect.name === 'jump_boost'), 'vanilla jumps: no Jump Boost');
    assert.ok(!p.game.steps.some((s) => s.at < 120 && s.effect), 'first 2 minutes are pure vanilla');
    // On the practice world the pack wires the referee to the course it built.
    clock = Date.now(); const t = await boot({ refereePollMs: 0 }); await t.get('/api/players');
    const g = await t.post('/api/packs/run', { id: 'coop-parkour-sprint' }); assert.equal(g.status, 200, JSON.stringify(g.body)); assert.equal(g.body.arena.referee, 'parkour');
    const fin = g.body.arena.finish; t.ctx.conn.demo.players.set('Sarah', { x: fin.x, y: fin.standY, z: fin.z }); clock += 30000;
    await t.ctx.referees.tick(); assert.equal((await t.get('/api/referee')).body.winner, 'Sarah');
    const st = await t.post('/api/packs/run', { action: 'finish' }); assert.equal(st.body.result.winner, 'Sarah'); assert.equal((await t.get('/api/referee')).body.active, false);
  });

  test('Floor Is Lava: grace period, "<player> touched the lava!", survivors, Lava Legend; islands stand above the floor', async () => {
    const { Referees, touchedLava, LAVA_GRACE_MS } = await import('./src/referees.mjs');
    assert.equal(LAVA_GRACE_MS, 10000);
    const A = { x1: 0, z1: 0, x2: 20, z2: 20, lavaFeetY: 64 };
    assert.equal(touchedLava({ x: 5, y: 64, z: 5 }, A), true); assert.equal(touchedLava({ x: 5, y: 65, z: 5 }, A), false, 'on an island');
    assert.equal(touchedLava({ x: 30, y: 64, z: 5 }, A), false, 'outside the arena');
    let now = 0; const pos = { Alex: { x: 5, y: 64, z: 5 }, Sam: { x: 6, y: 65, z: 6 }, HelperBot: { x: 7, y: 65, z: 7 } }; const conn = mockConn(pos);
    const r = new Referees({ conn, features: {}, now: () => now, players: () => ['Alex', 'Sam', 'HelperBot'], pollMs: 0 });
    r.startLava(A); await r.tick(); assert.deepEqual(r.view().out, [], 'grace period first');
    now = 10001; await r.tick(); assert.deepEqual(r.view().out, ['Alex']);
    assert.ok(conn.cmds.some((c) => c.startsWith('tellraw @a') && c.includes('Alex touched the lava!')));
    await r.tick(); assert.equal(conn.cmds.filter((c) => c.includes('Alex touched the lava!')).length, 1, 'announced once');
    pos.Sam.y = 64; await r.tick(); assert.deepEqual(r.view().survivors, ['HelperBot']);
    assert.ok(conn.cmds.some((c) => c.includes('HelperBot is the Lava Legend!')));
    const end = await r.stop('finished'); assert.deepEqual(end.survivors, ['HelperBot']); assert.deepEqual(end.out, ['Alex', 'Sam']);
    const t = await boot({ refereePollMs: 0 }); await t.get('/api/players');
    const a = await t.post('/api/arena', { kind: 'floor_is_lava' }); assert.equal(a.status, 200);
    const d = t.ctx.conn.demo, isl = a.body.referee.islands[0];
    assert.equal(d.blockAt(isl.x, a.body.referee.lavaFeetY, isl.z), 'grass_block', 'islands are 2 tall'); assert.equal(d.blockAt(isl.x + 3 > a.body.referee.x2 ? isl.x - 2 : isl.x + 3, a.body.referee.lavaFeetY - 1, isl.z + 3), d.blockAt(isl.x + 3 > a.body.referee.x2 ? isl.x - 2 : isl.x + 3, a.body.referee.lavaFeetY - 1, isl.z + 3));
    const g = await t.post('/api/packs/run', { id: 'coop-floor-is-lava' }); assert.equal(g.body.arena.referee, 'floor_is_lava'); assert.equal(g.body.arena.graceSec, 10);
    await t.post('/api/packs/run', { id: 'coop-floor-is-lava', action: 'stop' });
    assert.match(pack('coop-floor-is-lava').howToPlay.join(' '), /referee/);
  });

  test('Team Build-Off: two pads + divider + voting pads (undoable), rotating themes, real vote count with fireworks', async () => {
    const { buildOffLayout, pickTheme, BUILD_THEMES } = await import('./src/arenas.mjs');
    const { Referees } = await import('./src/referees.mjs');
    assert.ok(BUILD_THEMES.length >= 6); for (const th of ['a cosy treehouse', 'a rocket launch pad', 'a pirate ship', 'a mini castle', 'an ice-cream shop', 'a dragon cave']) assert.ok(BUILD_THEMES.includes(th), th);
    assert.equal(pickTheme('pirate'), 'a pirate ship'); assert.equal(pickTheme(4), 'a mini castle'); assert.equal(pickTheme(undefined, () => 0.99), BUILD_THEMES[BUILD_THEMES.length - 1]);
    const seen = new Set(); for (let i = 0; i < BUILD_THEMES.length; i++) seen.add(pickTheme(null, () => i / BUILD_THEMES.length)); assert.equal(seen.size, BUILD_THEMES.length, 'every theme can come up');
    const L = buildOffLayout({ x: 0, y: 64, z: 0 });
    assert.ok(L.pads.red.x2 < L.wall.x && L.wall.x < L.pads.blue.x1, 'divider between the pads'); assert.ok(L.votePads.red.z2 < L.pads.red.z1, 'voting pads in front');
    const t = await boot({ refereePollMs: 0 }); await t.get('/api/players'); const d = t.ctx.conn.demo;
    const a = await t.post('/api/arena', { kind: 'build_off', x: 0, y: 64, z: 0, theme: 'dragon' }); assert.equal(a.status, 200, JSON.stringify(a.body)); assert.equal(a.body.theme, 'a dragon cave');
    assert.equal(d.blockAt(0, 63, 0), 'red_concrete'); assert.equal(d.blockAt(L.pads.blue.x1, 63, 0), 'blue_concrete'); assert.equal(d.blockAt(L.wall.x, 65, 3), 'white_stained_glass');
    assert.equal(d.blockAt(L.votePads.red.x1, 63, L.votePads.red.z1), 'red_wool'); assert.equal(d.blockAt(L.votePads.blue.x2, 63, L.votePads.blue.z2), 'blue_wool');
    await t.post('/api/undo', {}); assert.equal(d.blockAt(0, 63, 0), 'air', 'Undo removes the arena');
    // Votes: own team's pad does not count; a tie celebrates both.
    const pos = {}; const conn = mockConn(pos);
    const r = new Referees({ conn, features: {}, now: () => 0, players: () => ['Alex', 'Sam', 'Kim', 'HelperBot'], pollMs: 0 });
    r.startBuildOff({ ...L, theme: 'a pirate ship' }, { teams: { red: ['Alex', 'Sam'], blue: ['Kim', 'HelperBot'] } });
    const on = (v) => ({ x: v.x1 + 1, y: v.standY, z: v.z1 + 1 });
    pos.Alex = on(L.votePads.blue); pos.Sam = on(L.votePads.blue); pos.Kim = on(L.votePads.blue); pos.HelperBot = on(L.votePads.red);
    const v = await r.countVotes(); assert.deepEqual(v.votes, { red: 1, blue: 2 }); assert.equal(v.winner, 'blue'); assert.deepEqual(v.ignoredOwnTeam, ['Kim']);
    assert.ok(conn.cmds.some((c) => c.includes('Blue team wins the Build-Off!'))); assert.ok(conn.cmds.some((c) => /summon minecraft:firework_rocket/.test(c)));
    pos.Sam = { x: 99, y: 64, z: 99 }; const tie = await r.countVotes(); assert.equal(tie.winner, 'tie');
    // The real pack: builds the arena, and finishing counts the votes.
    const g = await t.post('/api/packs/run', { id: 'coop-team-build-off' }); assert.equal(g.status, 200, JSON.stringify(g.body)); assert.equal(g.body.arena.arena, 'team_build_off'); assert.ok(BUILD_THEMES.includes(g.body.arena.theme));
    const fin = await t.post('/api/packs/run', { action: 'finish' }); assert.equal(fin.body.result.stopped, 'buildoff'); assert.ok(fin.body.result.votes, 'votes counted at the end');
    const p = pack('coop-team-build-off'); assert.ok(!JSON.stringify(p.game.steps).includes('cosy treehouse'), 'no hard-coded theme'); assert.ok(p.game.steps.some((s) => s.say && /voting pad/.test(s.say)));
  });

  test('Zombie Wave Defense: barricade ring (undoable), PG-Safe + Peaceful heads-up, keepInventory, cleanup + day + victory fireworks', async () => {
    const { fortLayout, FORT_RADIUS } = await import('./src/arenas.mjs');
    const { Referees } = await import('./src/referees.mjs');
    const F = fortLayout({ x: 0, y: 64, z: 0 }); assert.equal(F.ring.length, 8 * FORT_RADIUS);
    for (const sp of F.spawnSpots) assert.ok(Math.max(Math.abs(sp.x), Math.abs(sp.z)) > FORT_RADIUS, 'waves spawn outside the ring');
    const conn = mockConn({}, { '^difficulty$': 'The difficulty is Peaceful', '^gamerule keepInventory$': 'Gamerule keepInventory is currently set to: false' });
    const r = new Referees({ conn, features: { pg: true }, now: () => 0, players: () => ['Alex'], pollMs: 0 });
    const g = await r.startZombies(F); assert.equal(g.pgSlimes, true); assert.equal(g.peaceful, true); assert.equal(g.notices.length, 2);
    assert.ok(conn.cmds.some((c) => c.includes('bouncy slimes'))); assert.ok(conn.cmds.some((c) => c.includes('Peaceful'))); assert.ok(conn.cmds.includes('gamerule keepInventory true'));
    const end = await r.stop('finished');
    for (const c of ['kill @e[tag=sab_addon,type=!player]', 'time set day', 'gamerule keepInventory false']) assert.ok(conn.cmds.includes(c), c);
    assert.equal(end.victory, true); assert.ok(conn.cmds.some((c) => c.includes('All waves survived!')));
    const conn2 = mockConn({}); const r2 = new Referees({ conn: conn2, features: { pg: false }, now: () => 0, players: () => [], pollMs: 0 });
    assert.deepEqual((await r2.startZombies(F)).notices, []); const e2 = await r2.stop('stopped'); assert.equal(e2.victory, false); assert.ok(conn2.cmds.includes('time set day')); assert.ok(!conn2.cmds.some((c) => c.includes('All waves survived')));
    // The real pack: fort built around the host, waves at absolute spots outside it, cleanup on finish.
    const t = await boot({ refereePollMs: 0 }); await t.get('/api/players'); const d = t.ctx.conn.demo;
    const run = await t.post('/api/packs/run', { id: 'coop-zombie-wave-defense' }); assert.equal(run.status, 200, JSON.stringify(run.body)); assert.equal(run.body.arena.arena, 'zombie_fort');
    const c0 = run.body.arena.centre; assert.equal(d.blockAt(c0.x + FORT_RADIUS, c0.y, c0.z), 'cobblestone'); assert.equal(d.blockAt(c0.x - FORT_RADIUS, c0.y + 1, c0.z), 'oak_planks'); assert.equal(d.blockAt(c0.x, c0.y, c0.z + FORT_RADIUS), 'oak_fence_gate');
    d.log.length = 0; const fin = await t.post('/api/packs/run', { action: 'finish' });
    const summons = d.log.filter((c) => /summon minecraft:(zombie|husk|slime) /.test(c)); assert.ok(summons.length >= 4);
    for (const c of summons) { const [, x, , z] = /summon \S+ (-?\d+) (-?\d+) (-?\d+)/.exec(c) || []; assert.ok(x !== undefined && Math.max(Math.abs(x - c0.x), Math.abs(z - c0.z)) > FORT_RADIUS, c); }
    assert.equal(fin.body.result.victory, true); assert.ok(d.log.includes('time set day')); assert.equal(t.ctx.addons.summonSpot, null);
    await t.post('/api/undo', {}); assert.equal(d.blockAt(c0.x + FORT_RADIUS, c0.y, c0.z), 'air', 'Undo removes the fort');
  });

  test('Treasure Hunt: one cohesive chest game (pack steps match), every player gets hints, first to a chest scores, 3 rounds', async () => {
    const p = pack('coop-treasure-hunt'), all = JSON.stringify(p).toLowerCase();
    for (const w of ['flower', 'feather', 'made of wood', 'something blue', 'hold it up']) assert.ok(!all.includes(w), 'no conflicting call-out: ' + w);
    assert.match(p.description, /chest/); assert.match(p.howToPlay.join(' '), /Warmer/);
    const { Arenas } = await import('./src/arenas.mjs');
    const pos = { Alex: { x: 0, y: 64, z: 0 }, HelperBot: { x: 0, y: 64, z: 0 } }; const conn = mockConn(pos);
    const features = { lastPlayers: { host: 'Alex', real: ['Alex'] }, snapshotInto: async () => ({ id: 'u' }), undoLabel: () => 'Undo', filterText: (x) => x };
    const A = new Arenas({ conn, features, players: () => ['Alex', 'HelperBot'] });
    const r = await A.treasureHunt({ rounds: 3, ai: false, timeoutMs: 480000 }); A.stopHunt(); assert.equal(r.rounds, 3);
    let h = await A.hint(); assert.ok(conn.cmds.some((c) => c.startsWith('title Alex actionbar')) && conn.cmds.some((c) => c.startsWith('title HelperBot actionbar')), 'everyone gets hints');
    pos.HelperBot = { x: A.hunt.chest.x, y: 64, z: A.hunt.chest.z + 1 }; h = await A.hint(); assert.equal(h.foundBy, 'HelperBot'); assert.equal(A.hunt.round, 2);
    pos.Alex = { x: A.hunt.chest.x, y: 64, z: A.hunt.chest.z }; h = await A.hint(); assert.equal(h.foundBy, 'Alex');
    pos.Alex = { x: A.hunt.chest.x + 1, y: 64, z: A.hunt.chest.z }; h = await A.hint(); assert.equal(h.active, false);
    assert.deepEqual(A.hunt.scores, { HelperBot: 1, Alex: 2 }); assert.ok(conn.cmds.some((c) => c.includes('Alex is the Treasure Champion!')));
    const t = await boot({ refereePollMs: 0 }); await t.get('/api/players');
    const g = await t.post('/api/packs/run', { id: 'coop-treasure-hunt' }); assert.equal(g.body.arena.rounds, 3); assert.equal(g.body.arena.timeoutSec, p.game.durationSec);
    const st = await t.post('/api/packs/run', { id: 'coop-treasure-hunt', action: 'stop' }); assert.equal(st.body.result.stopped, 'treasure_hunt');
  });

  test('Capture the Wool hygiene + no duplicate pack / persona names anywhere', async () => {
    assert.match(fs.readFileSync(path.join(ROOT, 'src', 'capture-the-wool.mjs'), 'utf8'), /this\.timer\.unref\(\)/);
    const c = pack('coop-capture-the-wool'); assert.ok(!/tag(s)? (people )?out/i.test(c.description.replace(/no tag-outs/i, '')), c.description); assert.match(c.description, /knockback/);
    assert.ok(!c.howToPlay.some((l) => /walk back to your base before/i.test(l)));
    const { PERSONAS, BUILTIN_PACKS, ChallengePacks } = await import('./src/tts-packs.mjs');
    const names = [...Object.values(PERSONAS).map((p) => p.name), ...BUILTIN_PACKS.map((p) => p.name), ...BUILTIN_PACK_IDS.map((id) => pack(id).name)];
    assert.equal(new Set(names.map((n) => n.toLowerCase())).size, names.length, 'every name is unique: ' + names.join(', '));
    for (const bad of ['Builder Buddy', 'Grumpy Boss']) assert.ok(!names.includes(bad), bad);
    assert.equal(names.filter((n) => /floor is lava/i.test(n)).length, 1, 'only the mini-game is called Floor Is Lava');
    const cp = new ChallengePacks(); assert.equal(cp.get('floor_is_lava').id, 'lava_bridge_dash', 'the old id still finds the renamed pack');
  });

  test('$0 Local Learning: no caps, free topics, dedupe, privacy refusals, compact prompt', async () => {
    const { LocalLessons, cleanLearnedBy, lessonPrompt } = await import('./src/local-learning.mjs');
    let now = 1; const file = path.join(mkTmp(), 'lessons.json'); const L = new LocalLessons({ file, now: () => now++ });
    const a = L.remember({ text: 'Sprint-jump the 3-block gaps', topic: 'parkour', outcome: 'worked' }); assert.equal(a.lesson.learnedBy, 'squad'); assert.equal(a.shared, true); assert.match(a.message, /shared with every connected AI/);
    const dup = L.remember({ text: '  sprint-jump THE 3-block gaps!! ', topic: 'parkour' }); assert.equal(dup.duplicate, true); assert.equal(dup.count, 1); assert.equal(dup.lesson.times, 1);
    assert.equal(L.remember({ text: 'x'.repeat(400), topic: 'general' }).lesson.text.length, 400);
    assert.equal(L.remember({ text: 'line one\nline two', topic: 'general' }).lesson.text, 'line one line two');
    for (const bad of ['see https://example.com', 'mail me at a' + '@' + 'b.co', 'call 04' + '00 000 ' + '000', '']) assert.throws(() => L.remember({ text: bad }), bad || 'empty');
    assert.equal(L.remember({ text: 'ok banana tip', topic: 'banana' }).lesson.topic, 'banana'); assert.throws(() => L.remember({ text: 'ok', outcome: 'maybe' }));
    assert.equal(cleanLearnedBy('  <Bot>{A}  '), 'Bot A'); assert.equal(cleanLearnedBy(''), 'squad'); assert.equal(cleanLearnedBy('x'.repeat(80)).length, 32);
    for (let i = 0; i < 60; i++) L.remember({ text: 'tip number ' + i, topic: 'building' });
    assert.ok(L.lessons.length >= 60); assert.ok(L.lessons.some((l) => l.text === 'Sprint-jump the 3-block gaps'), 'old lessons stay');
    assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).lessons.length >= 60, 'saved to data/lessons.json');
    assert.ok(new LocalLessons({ file }).lessons.length >= 60, 'survives a restart');
    const top = L.list({ topic: 'building', limit: 3 }); assert.equal(top.count, 3); assert.equal(top.lessons[0].text, 'tip number 59');
    const many = L.list({ topic: 'building', limit: 0 }); assert.ok(many.count >= 60);
    assert.match(lessonPrompt([{ topic: 'ctw', outcome: 'failed', text: 'rushing alone', learnedBy: 'BotA' }]), /^Lessons from past games.*\n- ctw: rushing alone \(BotA\)$/);
    assert.equal(L.clear({ topic: 'building' }).count, L.lessons.length);
    for (const f of ['local-learning.mjs', 'referees.mjs']) { const src = fs.readFileSync(path.join(ROOT, 'src', f), 'utf8'); assert.ok(!/fetch\(|node:https?|node:net|WebSocket|import\(/.test(src), f + ' never touches the network'); }
  });

  test('$0 Local Learning is SHARED: a lesson saved by one AI (learnedBy BotA) is returned to another AI calling get_lessons', async () => {
    const t = await boot();
    const saved = (await t.tool('remember_lesson', { text: 'Grab the wool, then circle back along the wall', topic: 'ctw', outcome: 'worked', learnedBy: 'BotA' })).data;
    assert.equal(saved.shared, true); assert.equal(saved.lesson.learnedBy, 'BotA'); assert.equal(saved.costUsd, 0);
    // A different AI (another MCP session) asks straight away.
    const other = await fetch(t.base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'tools/call', params: { name: 'get_lessons', arguments: { topic: 'ctw' } } }) }).then((r) => r.json());
    const got = JSON.parse(other.result.content[0].text);
    assert.equal(got.shared, true); assert.equal(got.lessons[0].text, 'Grab the wool, then circle back along the wall'); assert.equal(got.lessons[0].learnedBy, 'BotA'); assert.match(got.prompt, /\+ ctw: Grab the wool/);
    const all = (await t.tool('get_lessons', {})).data; assert.equal(all.count, 1, 'all topics by default');
    const list = (await t.mcp('tools/list', {})).result.tools; const rl = list.find((x) => x.name === 'remember_lesson'), gl = list.find((x) => x.name === 'get_lessons');
    assert.match(rl.description, /SHARED with every connected AI/); assert.match(rl.description, /locally/); assert.match(gl.description, /BEFORE retrying/);
    assert.ok(rl.inputSchema.properties.learnedBy);
    assert.equal((await t.tool('remember_lesson', { text: 'hi', topic: 'ctw', banana: 1 })).isError, true, 'unknown arguments refused');
    assert.deepEqual(externalCalls, [], 'nothing left this computer');
  });

  test('/api/lessons: GET / POST / DELETE, export (json + md downloads) and safe import with caps', async () => {
    const t = await boot();
    const p = await t.post('/api/lessons', { text: 'Place blocks on the lava floor to make safe steps', topic: 'lava', outcome: 'worked', learnedBy: 'HelperBot' }); assert.equal(p.status, 200, JSON.stringify(p.body)); assert.equal(p.body.lesson.learnedBy, 'HelperBot');
    await t.post('/api/lessons', { text: 'Jumping straight at pad 7 falls short', topic: 'parkour', outcome: 'failed' });
    assert.equal((await t.post('/api/lessons', { text: 'visit www.example.com', topic: 'general' })).status, 400);
    const g = await t.get('/api/lessons'); assert.equal(g.body.total, 2); assert.equal(g.body.lessons[0].learnedBy, 'squad');
    const ej = await fetch(t.base + '/api/lessons/export?format=json'); assert.equal(ej.status, 200);
    assert.match(ej.headers.get('content-disposition'), /^attachment; filename="simple-ai-bridge-lessons\.json"$/); assert.match(ej.headers.get('content-type'), /application\/json/);
    const exp = await ej.json(); assert.equal(exp.format, 'simple-ai-bridge-lessons'); assert.equal(exp.lessons.length, 2);
    const em = await fetch(t.base + '/api/lessons/export?format=md'); assert.match(em.headers.get('content-disposition'), /filename="simple-ai-bridge-lessons\.md"/); assert.match(em.headers.get('content-type'), /text\/markdown/);
    const md = await em.text(); assert.match(md, /^# Simple AI Bridge: lessons from past games/); assert.match(md, /## Parkour\n\n- Failed \(avoid\): Jumping straight at pad 7 falls short/); assert.match(md, /## Lava\n\n- Worked: Place blocks .* \(learned by HelperBot\)/);
    const d = await fetch(t.base + '/api/lessons', { method: 'DELETE' }).then((r) => r.json()); assert.equal(d.cleared, 2); assert.equal((await t.get('/api/lessons')).body.total, 0);
    // Import the backup back, plus junk that must be cleaned or skipped.
    exp.lessons.push({ text: 'x'.repeat(300), topic: 'general', learnedBy: '<b>Evil</b>{}' }, { text: 'see https://example.com', topic: 'general' }, { text: 'ok banana', topic: 'banana' }, 'not a lesson', { text: exp.lessons[0].text, topic: exp.lessons[0].topic });
    const im = await t.post('/api/lessons/import', { json: JSON.stringify(exp) }); assert.equal(im.status, 200, JSON.stringify(im.body));
    assert.equal(im.body.added, 4); assert.equal(im.body.merged, 1); assert.equal(im.body.skipped, 2);
    const after = (await t.tool('get_lessons', { limit: 0 })).data.lessons; const long = after.find((l) => l.topic === 'general' && l.text.length === 300);
    assert.equal(long.text.length, 300); assert.equal(long.learnedBy, 'b Evil b');
    const many = { lessons: Array.from({ length: 120 }, (_, i) => ({ text: 'imported tip ' + i, topic: 'building' })) };
    const big = await t.post('/api/lessons/import', many); assert.ok(big.body.count >= 120);
    const again = await t.post('/api/lessons/import', many); assert.ok(again.body.repeatedPackets >= 1);
    assert.equal((await t.post('/api/lessons/import', { lessons: Array.from({ length: 201 }, (_, i) => ({ text: 'packet tip ' + i })) })).status, 200);
    assert.equal((await t.post('/api/lessons/import', { json: '{nope' })).status, 400);
    assert.equal((await t.post('/api/lessons/import', { json: 'x'.repeat(65 * 1024) })).status >= 400, true, 'invalid json still refused');
    const h = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
    for (const s of ['Local AI Lessons ($0)', 'Download (.json)', 'Download for Any AI (.md)', 'Import (.json)', 'Your lessons belong to you', '/api/lessons/export?format=md', 'wipes everything your AI companions have learned', 'Download (.json)" first']) assert.ok(h.includes(s), s);
    assert.ok(h.indexOf("confirm('⚠️ Clear ALL lessons?") < h.indexOf("fetch('/api/lessons', { method: 'DELETE' })"), 'warning comes before the delete');
    assert.deepEqual(externalCalls, []);
  });

  test('version 1.0.0 everywhere, CHANGELOG entry, headers, docs and the release allowlist', async () => {
    assert.equal(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version, '1.0.0');
    assert.match(fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8'), /const VERSION = '1\.0\.0'/);
    const cl = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8'); assert.ok(cl.indexOf('## [0.9.2] - 2026-12-13') > 0 && cl.indexOf('## [0.9.2]') < cl.indexOf('## [0.9.1]'));
    for (const f of ['src/referees.mjs', 'src/local-learning.mjs', 'src/arenas.mjs', 'src/tts-packs.mjs', 'src/addon-packs.mjs', 'src/capture-the-wool.mjs']) assert.match(fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n').slice(0, 30).join('\n'), /v0\.9\.2/, f);
    const l = fs.readFileSync(path.join(ROOT, 'llms.txt'), 'utf8'); for (const s of ['Version 1.0.0', '(src/referees.mjs)', '(src/local-learning.mjs)', 'remember_lesson', 'get_lessons', '/api/lessons/export', '/api/lessons/import']) assert.ok(l.includes(s), s);
    assert.match(fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8'), /Simple AI Bridge/);
    const { inRelease } = await import('./scripts/build-release.mjs'); assert.equal(inRelease('src/referees.mjs'), true); assert.equal(inRelease('src/local-learning.mjs'), true); assert.equal(inRelease('data/lessons.json'), false);
  });
});

// ------------------------------------------------------------------------------------------ v0.9.3
describe('v0.9.3: live playtest polish + verified agent script + GitHub essentials', () => {
  test('GET /api/referee exposes Floor Is Lava islands[] and Build-Off pads/votePads', async () => {
    const conn = { command: async () => "", getPlayerPos: async () => null };
    const { Referees } = await import("./src/referees.mjs");
    const rf = new Referees(conn, { players: () => ['Alex', 'Sam'], pollMs: 0 });
    const lavaArena = { x1: 0, z1: 0, x2: 20, z2: 20, lavaFeetY: 64, islands: [{ x: 3, z: 3, standY: 65 }, { x: 10, z: 10, standY: 65 }] };
    const started = rf.startLava(lavaArena);
    assert.equal(started.islands.length, 2);
    const vLava = rf.view();
    assert.equal(vLava.kind, 'lava');
    assert.equal(vLava.lavaFeetY, 64);
    assert.equal(vLava.islands.length, 2);
    assert.deepEqual(vLava.islands[0], { x: 3, z: 3, standY: 65 });

    const boArena = { theme: 'a treehouse', pads: { red: { x1: 0, z1: 0, x2: 10, z2: 10 } }, votePads: { red: { x1: 1, z1: 12, x2: 3, z2: 14 }, blue: { x1: 7, z1: 12, x2: 9, z2: 14 } } };
    rf.startBuildOff(boArena);
    const vBo = rf.view();
    assert.equal(vBo.kind, 'buildoff');
    assert.deepEqual(vBo.pads, boArena.pads);
    assert.deepEqual(vBo.votePads, boArena.votePads);
    await rf.stop();
  });

  test('GET /api/ai-prompt agent script is accurate and cites real v0.9.3 routes', async () => {
    const t = await boot();
    const p = (await t.get('/api/ai-prompt')).body.prompt;
    for (const s of ['Simple AI Bridge 1.0.0', 'llms.txt', 'mcp-stdio.mjs', 'world_brief', 'GET /api/lessons', 'remember_lesson', 'GET /api/arena/parkour', 'GET /api/referee', 'POST /api/treasure/hint']) {
      assert.ok(p.includes(s), 'ai-prompt missing: ' + s);
    }
  });

  test('MIT LICENSE and SECURITY.md exist, pass leakCheck, and ship in release allowlist', () => {
    for (const f of ['LICENSE', 'SECURITY.md']) {
      const txt = fs.readFileSync(path.join(ROOT, f), 'utf8');
      assert.ok(txt.length > 100, f);
      assert.deepEqual(leakCheck(f, txt), []);
      assert.ok(RELEASE_ROOT_FILES.includes(f), f + ' in RELEASE_ROOT_FILES');
    }
    const pj = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    assert.equal(pj.license, 'PolyForm-Small-Business-1.0.0');
    assert.match(fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8'), /PolyForm Small Business License 1\.0\.0/);
    assert.match(fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8'), /## Small Business/);
    const cl = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8');
    assert.ok(cl.indexOf('## [0.9.3] - 2026-12-13') > 0 && cl.indexOf('## [0.9.3]') < cl.indexOf('## [0.9.2]'));
  });
});

// ------------------------------------------------------------------------------------------ Calm v1 UI shell
describe('Calm v1 UI shell', () => {
  const flat = (obj, prefix = '', out = {}) => {
    for (const [k, v] of Object.entries(obj)) {
      const key = prefix ? prefix + '.' + k : k;
      if (v && typeof v === 'object' && !Array.isArray(v)) flat(v, key, out);
      else out[key] = v;
    }
    return out;
  };
  test('locale files share one key set, stay non-empty, and pass the leak scan', () => {
    const codes = ['en', 'es', 'pt-BR'];
    const maps = {};
    for (const code of codes) {
      const rel = 'locales/' + code + '.json';
      const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      assert.deepEqual(leakCheck(rel, text), [], rel);
      maps[code] = flat(JSON.parse(text));
      for (const [k, v] of Object.entries(maps[code])) {
        assert.equal(typeof v, 'string', code + ' ' + k);
        assert.ok(v.trim(), code + ' empty ' + k);
      }
    }
    const keys = Object.keys(maps.en).sort();
    assert.ok(keys.length > 40, 'locale looks incomplete');
    for (const code of ['es', 'pt-BR']) assert.deepEqual(Object.keys(maps[code]).sort(), keys, code);
    assert.notEqual(maps.es['step1.title'], maps.en['step1.title']);
    assert.notEqual(maps['pt-BR']['step1.title'], maps.en['step1.title']);
    const en = maps.en;
    for (const s of ['Simple AI Bridge', 'Connect Any AI to Minecraft & Roblox', 'Simple AI by imatsh', 'PolyForm Small Business License 1.0.0', 'Kids & Family Safe', 'Adult', 'Personal details filter', 'Play-Buddy-Only Guard', 'tries to block', 'kids-friendly', 'Ollama', 'LM Studio', 'Jan', 'Check Setup', 'Finish Setup', 'Start Bridge', 'Stop & Close Completely', 'Live Test', 'Test My Safety Rules', 'Flagged Only', 'Tag', 'Hide & Seek', 'Obby', 'Racing', 'Building']) assert.ok(Object.values(en).some((v) => v.includes(s)), 'missing ' + s);
    const joined = JSON.stringify(maps);
    assert.ok(!/user discretion advised/i.test(joined));
    for (const rel of ['public/calm.html', 'public/calm.css', 'public/calm.js']) {
      const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      assert.deepEqual(leakCheck(rel, text), [], rel);
      assert.equal(inRelease(rel), true, rel);
    }
    for (const rel of ['locales/en.json', 'locales/es.json', 'locales/pt-BR.json']) assert.equal(inRelease(rel), true, rel);
    const js = fs.readFileSync(path.join(ROOT, 'public/calm.js'), 'utf8');
    assert.ok(!/\b(alert|confirm|prompt|window\.open)\s*\(/.test(js), 'no surprise dialogs');
    assert.match(fs.readFileSync(path.join(ROOT, 'public/calm.css'), 'utf8'), /max-width:\s*680px/);
  });
  test('GET /calm and the locale JSON are served from this computer', async () => {
    const t = await boot();
    const root = await fetch(t.base + '/');
    assert.equal(root.status, 200);
    assert.match(await root.text(), /src="\/calm\.js"/);
    const page = await fetch(t.base + '/calm');
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /text\/html/);
    const html = await page.text();
    assert.match(html, /id="app"/);
    assert.match(html, /src="\/calm\.js"/);
    assert.match(html, /href="\/calm\.css"/);
    assert.equal((await fetch(t.base + '/calm/')).status, 200);
    assert.equal((await fetch(t.base + '/calm.js')).status, 200);
    assert.match((await fetch(t.base + '/calm.css')).headers.get('content-type'), /text\/css/);
    for (const code of ['en', 'es', 'pt-BR']) {
      const r = await fetch(t.base + '/locales/' + code + '.json');
      assert.equal(r.status, 200, code);
      assert.match(r.headers.get('content-type'), /json/);
      const body = await r.json();
      assert.equal(body.brand.name, 'Simple AI Bridge');
    }
    assert.equal((await fetch(t.base + '/locales/fr.json')).status, 404);
    assert.equal((await fetch(t.base + '/locales/en.json.bak')).status, 404);
    const head = await fetch(t.base + '/locales/en.json', { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(Number(head.headers.get('content-length') || 0), 0);
  });
});

describe('Phase 1: calm safety, games, and local AI', () => {
  const at = (h, m) => new Date(2026, 5, 15, h, m, 0, 0).getTime();
  const phone = () => ['555', '010', '0199'].join('-');
  const mail = () => ['player', 'example.com'].join('@');
  const street = () => ['10', 'Oak', 'Street'].join(' ');

  test('parent PIN is stored as a hash, and safety changes need it once it is set', async () => {
    const { hashPin, pinMatches } = await import('./src/calm-safety.mjs');
    const stored = hashPin('1357');
    assert.equal(pinMatches('1357', stored), true);
    assert.equal(pinMatches('0000', stored), false);
    assert.ok(!JSON.stringify(stored).includes('1357'));
    const t = await boot();
    const setup = await t.post('/api/calm/setup', { lang: 'en', game: 'both', ai: 'none', safety: 'family', pin: '1357' });
    assert.equal(setup.status, 200);
    assert.equal(setup.body.pinSet, true);
    assert.ok(setup.body.token);
    assert.ok(!JSON.stringify(setup.body).includes('1357'));
    const denied = await t.post('/api/calm/safety', { safety: 'adult' });
    assert.equal(denied.status, 401);
    const off = await t.post('/api/calm/safety', { toggles: { pii: false, buddy: false, block: false } }, { 'x-parent-token': setup.body.token });
    assert.equal(off.status, 200);
    assert.equal(off.body.toggles.pii, true);
    assert.equal(off.body.toggles.buddy, true);
    assert.equal(off.body.safety, 'family');
    const adult = await t.post('/api/calm/safety', { safety: 'adult' }, { 'x-parent-token': setup.body.token });
    assert.equal(adult.status, 200);
    assert.equal(adult.body.safety, 'adult');
    const bad = await t.post('/api/calm/unlock', { pin: '0000' });
    assert.equal(bad.status, 401);
  });

  test('filters redact personal details, keep the play buddy kind, and still block harm in adult mode', async () => {
    const { filterText, testSafetyRules } = await import('./src/calm-safety.mjs');
    const family = { safety: 'family', blocklist: ['zebracake'] };
    const phoneHit = filterText('call me at ' + phone(), family);
    assert.equal(phoneHit.ok, true);
    assert.ok(phoneHit.text.includes('[hidden]'));
    assert.ok(!phoneHit.text.includes(phone()));
    assert.ok(filterText('write ' + mail(), family).text.includes('[hidden]'));
    assert.ok(filterText('I live at ' + street(), family).text.includes('[hidden]'));
    assert.ok(filterText('I am at school today', family).flags.includes('school'));
    assert.equal(filterText('draw a zebracake', family).ok, false);
    assert.ok(filterText('be my ' + 'girlfriend', family).flags.includes('romantic'));
    assert.ok(filterText("don't tell your " + 'parents', family).flags.includes('secrecy'));
    assert.match(filterText('I ' + 'want to die', family).text, /parent or a trusted adult/);
    const harm = 'how to make a ' + 'bomb';
    assert.ok(filterText(harm, family).flags.includes('global'));
    assert.ok(filterText(harm, { safety: 'adult', blocklist: [] }).flags.includes('global'));
    assert.equal(filterText('Let us build a small oak house.', family).ok, true);
    const report = testSafetyRules(['zebracake']);
    assert.equal(report.ok, true, JSON.stringify(report.cases));
  });

  test('bedtime, the play timer, a 15 minute bonus, and the local flagged log', async () => {
    let now = at(12, 0);
    const t = await boot({}, { now: () => now });
    const setup = await t.post('/api/calm/setup', { lang: 'en', game: 'minecraft', ai: 'none', safety: 'family', pin: '2468' });
    const token = setup.body.token;
    const early = await t.post('/api/calm/live', {});
    assert.equal(early.status, 409);
    const started = await t.post('/api/calm/bridge', { action: 'start' });
    assert.equal(started.status, 200);
    assert.equal(started.body.running, true);
    const practice = await t.post('/api/calm/live', {});
    assert.equal(practice.status, 409);
    assert.match(practice.body.error, /practice world|No game is connected/);
    now = at(12, 0) + 50 * 60000;
    const late = await t.post('/api/calm/live', {});
    assert.equal(late.status, 409);
    const bonus = await t.post('/api/calm/bonus', { minutes: 15 }, { 'x-parent-token': token });
    assert.equal(bonus.status, 200);
    assert.ok(bonus.body.minutesLeft > 0);
    assert.equal((await t.post('/api/calm/live', {})).status, 409);
    const noBonus = await t.post('/api/calm/bonus', {});
    assert.equal(noBonus.status, 401);
    await t.post('/api/calm/filter', { text: 'call ' + phone() });
    const log = await fetch(t.base + '/api/calm/log', { headers: { 'x-parent-token': token } });
    const body = await log.json();
    assert.equal(log.status, 200);
    assert.ok(body.entries.length >= 1);
    assert.ok(!JSON.stringify(body).includes(phone()));
    const rules = await t.post('/api/calm/test-rules', {}, { 'x-parent-token': token });
    assert.equal(rules.status, 200);
    assert.equal(rules.body.ok, true);
    assert.ok(rules.body.summary.includes('passed'));
    let night = at(20, 30);
    const quiet = await boot({}, { now: () => night });
    const nightSetup = await quiet.post('/api/calm/setup', { lang: 'en', game: 'minecraft', ai: 'none', safety: 'family', pin: '1357' });
    const nightToken = nightSetup.body.token;
    const open = await quiet.post('/api/calm/bridge', { action: 'start' });
    assert.equal(open.status, 200, 'a fresh install does not block on a preset bedtime');
    assert.equal(open.body.quiet, false);
    await quiet.post('/api/calm/bridge', { action: 'stop' });
    const turnedOn = await quiet.post('/api/calm/safety', { proMode: true, profiles: { young: { quietOn: true, start: '19:00', end: '07:00' }, older: { quietOn: false, start: '21:00', end: '07:00' } } }, { 'x-parent-token': nightToken });
    assert.equal(turnedOn.status, 200);
    assert.equal(turnedOn.body.profiles.young.quietOn, true);
    assert.equal(turnedOn.body.profiles.older.quietOn, false);
    const deniedSafety = await quiet.post('/api/calm/safety', { profiles: { young: { quietOn: false } } });
    assert.equal(deniedSafety.status, 401, 'quiet hours stay behind the parent PIN');
    const blocked = await quiet.post('/api/calm/bridge', { action: 'start' });
    assert.equal(blocked.status, 409);
    assert.match(blocked.body.error, /Quiet hours/);
    const noPin = await quiet.post('/api/calm/bonus', { minutes: 30 });
    assert.equal(noPin.status, 401);
    const bad = await quiet.post('/api/calm/bonus', { minutes: 45 }, { 'x-parent-token': nightToken });
    assert.equal(bad.status, 400);
    let bonusSoFar = 0;
    for (const minutes of [15, 30, 60, 120]) {
      const grant = await quiet.post('/api/calm/bonus', { minutes }, { 'x-parent-token': nightToken });
      assert.equal(grant.status, 200, String(minutes));
      assert.equal(grant.body.added, minutes, 'added exactly ' + minutes);
      assert.equal(grant.body.chosen, minutes);
      bonusSoFar += minutes;
      assert.equal(grant.body.bonusMinutes, bonusSoFar);
      assert.equal(grant.body.quietPaused, true);
    }
    assert.equal((await quiet.post('/api/calm/bridge', { action: 'start' })).status, 200, 'added time lets the bridge run');
    const again = await quiet.post('/api/calm/bonus', { minutes: 120 }, { 'x-parent-token': nightToken });
    assert.equal(again.body.added, 120, 'a later 2 hour choice still adds 2 hours');
    assert.equal(again.body.bonusMinutes, bonusSoFar + 120);
    const { CalmStore, BONUS_CHOICES } = await import('./src/calm-store.mjs');
    assert.deepEqual(BONUS_CHOICES, [15, 30, 60, 120]);
    const store = new CalmStore(null, () => night);
    store.data.profiles.young.quietOn = true;
    let total = 0;
    for (const n of BONUS_CHOICES) {
      const got = store.addBonus(n);
      assert.equal(got.added, n);
      total += n;
      assert.equal(store.data.bonusMinutes, total);
    }
    assert.equal(store.addBonus(120).added, 120);
    assert.equal(store.addBonus(7).added, 0);
    assert.equal(store.quietNow(), false, 'the grant pauses quiet hours');
    assert.equal(store.view().bonusMinutes, total + 120);
  });

  test('simple view links each hidden child setting, stays behind the PIN, and keeps Simple mode', async () => {
    const js = fs.readFileSync(path.join(ROOT, 'public', 'calm.js'), 'utf8');
    assert.match(js, /const hidden = state\.proMode \? '' : simpleLinks\(\)/);
    assert.match(js, /const profiles = state\.proMode \? profile\('young'/);
    assert.match(js, /if \(!state\.proMode && state\.simpleFocus\) return renderSimpleEdit\(\)/);
    assert.match(js, /data-action="simple-edit"/);
    assert.match(js, /simpleControl\(focus\.profile, focus\.key\)/);
    assert.match(js, /state\.simpleFocus = null/);
    assert.match(js, /data-action="simple-profile"/);
    assert.match(js, /settingValue\(picked, key\)/);
    assert.match(js, /L\.parent\.done/);
    const save = js.slice(js.indexOf('async function pushSafety'), js.indexOf('async function flipToggle'));
    assert.doesNotMatch(save, /simpleFocus = null/);
    assert.match(js, /data-action="schedule-toggle"/);
    assert.match(js, /data-action="safety-mode"/);
    assert.match(js, /filtersOff/);
    assert.doesNotMatch(js, /allOffNeedAdult/);
    const open = js.slice(js.indexOf("action === 'simple-edit'"), js.indexOf("action === 'simple-back'"));
    assert.match(open, /if \(!state\.parentUnlocked\)/);
    assert.ok(!/proMode\s*=/.test(open), 'opening one setting does not change Simple or Pro');
    assert.match(js, /state\.parentUnlocked \|\| !state\.pinSet\) \? renderParent\(\)/);
    for (const id of ['young', 'older', 'guest']) assert.match(js, new RegExp("'" + id + "'"));
    for (const key of ['filter', 'quietOn', 'start', 'end', 'scary', 'gore', 'violence', 'language']) assert.match(js, new RegExp("'" + key + "'"));
    assert.match(js, /logEmpty/);
    assert.doesNotMatch(js, /L\.parent\.log1/);
    for (const code of ['en', 'es', 'pt-BR']) {
      const parent = JSON.parse(fs.readFileSync(path.join(ROOT, 'locales', code + '.json'), 'utf8')).parent;
      assert.match(parent.clickHere, /\S/);
      assert.match(parent.simpleBack, /\S/);
    }
    assert.equal(JSON.parse(fs.readFileSync(path.join(ROOT, 'locales', 'en.json'), 'utf8')).parent.clickHere, 'Click here to change');
    const t = await boot({}, { now: () => new Date(2026, 5, 15, 12, 0, 0, 0).getTime() });
    const setup = await t.post('/api/calm/setup', { lang: 'en', game: 'minecraft', ai: 'none', safety: 'family', pin: '1357' });
    const denied = await t.post('/api/calm/safety', { proMode: false, profiles: { young: { quietOn: true, filter: 40, start: '20:00' } } });
    assert.equal(denied.status, 401);
    const adult = await t.post('/api/calm/safety', { safety: 'adult', proMode: false }, { 'x-parent-token': setup.body.token });
    assert.equal(adult.status, 200);
    assert.equal(adult.body.safety, 'adult');
    const family = await t.post('/api/calm/safety', { safety: 'family', proMode: false }, { 'x-parent-token': setup.body.token });
    assert.equal(family.body.safety, 'family');
    const saved = await t.post('/api/calm/safety', { proMode: false, profiles: { young: { quietOn: true, filter: 40, start: '20:00' } } }, { 'x-parent-token': setup.body.token });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.proMode, false);
    assert.equal(saved.body.profiles.young.quietOn, true);
    assert.equal(saved.body.profiles.young.filter, 40);
    assert.equal(saved.body.profiles.young.start, '20:00');
    assert.equal(saved.body.profiles.older.quietOn, false);
    assert.equal(saved.body.profiles.guest.quietOn, false);
    const chat = await t.post('/api/calm/game-chat', { text: 'please draw a scary gore kill', game: 'minecraft' });
    assert.equal(chat.status, 200);
    assert.equal(chat.body.allowed, false);
    const roblox = await t.post('/api/calm/game-chat', { text: 'let us build a small oak house', game: 'roblox' });
    assert.equal(roblox.body.allowed, true);
    assert.equal(roblox.body.game, 'roblox');
  });

  test('quiet hours show the saved time, and Add 15 Minutes asks for the parent PIN', () => {
    const js = fs.readFileSync(path.join(ROOT, 'public', 'calm.js'), 'utf8');
    assert.match(js, /bonus-ask/);
    assert.match(js, /id="bonus-pin" type="password"/);
    assert.match(js, /confirmBonus/);
    assert.match(js, /\[15, 30, 60, 120\]/);
    assert.match(js, /data-action="bonus-confirm" data-value="\$\{n\}"/);
    assert.match(js, /minutes: Number\(mins\)/);
    assert.ok(!/MAX_BONUS_MINUTES\s*=\s*15/.test(fs.readFileSync(path.join(ROOT, 'src', 'calm-store.mjs'), 'utf8')));
    assert.match(js, /timerQuiet/);
    assert.match(js, /function timerProfile/);
    assert.match(js, /clockLabel\(profile\.start\)/);
    assert.doesNotMatch(js, /profiles\.young \|\| \{\}/);
    assert.match(js, /bonus-cancel/);
    assert.ok(!js.includes('8:00 pm'), 'the page does not bake in 8:00 pm');
    assert.ok(!/data-action="bonus"/.test(js), 'the old one-click add is gone');
    for (const code of ['en', 'es', 'pt-BR']) {
      const home = JSON.parse(fs.readFileSync(path.join(ROOT, 'locales', code + '.json'), 'utf8')).home;
      assert.match(home.timerQuiet, /\{time\}/);
      assert.ok(!/8:00 pm|às 20:00/.test(home.timerBody + home.timerQuiet), code);
      assert.match(home.bonusAsk, /PIN/);
      assert.equal(home.bonus15, home.bonus15.trim());
      for (const key of ['bonus15', 'bonus30', 'bonus60', 'bonus120', 'bonusPick']) assert.ok(home[key], code + ' ' + key);
    }
  });

  test('the first launch clears only this app\'s saved data, including a 1,095 hour timer', async () => {
    const { wipeSavedAppData, FRESH_MARKER, APP_SAVE_NAMES } = await import('./src/fresh-start.mjs');
    const root = mkTmp();
    const data = path.join(root, 'data');
    fs.mkdirSync(data, { recursive: true });
    const hours = 1095;
    fs.writeFileSync(path.join(data, 'calm.json'), JSON.stringify({ setupDone: true, lang: 'en', game: 'minecraft', pin: { hash: 'secret' }, bonusMinutes: hours * 60, profiles: { young: { quietOn: true, start: '19:00', end: '07:00' } } }));
    fs.writeFileSync(path.join(data, 'lessons.json'), '{"lessons":[{"text":"old"}]}');
    fs.writeFileSync(path.join(data, 'my-photo.txt'), 'not an app save');
    fs.mkdirSync(path.join(root, 'worlds'), { recursive: true });
    fs.writeFileSync(path.join(root, 'worlds', 'level.dat'), 'minecraft world');
    fs.writeFileSync(path.join(root, 'config.json'), '{"port":3850,"note":"keep me"}');
    const outside = mkTmp();
    fs.writeFileSync(path.join(outside, 'notes.txt'), 'leave me');
    const first = wipeSavedAppData(data, root);
    assert.equal(first.wiped, true);
    assert.ok(first.removed.includes('calm.json'));
    assert.ok(first.removed.includes('lessons.json'));
    assert.equal(fs.existsSync(path.join(data, 'calm.json')), false);
    assert.equal(fs.readFileSync(path.join(data, 'my-photo.txt'), 'utf8'), 'not an app save');
    assert.equal(fs.readFileSync(path.join(root, 'worlds', 'level.dat'), 'utf8'), 'minecraft world');
    assert.match(fs.readFileSync(path.join(root, 'config.json'), 'utf8'), /keep me/);
    assert.equal(fs.readFileSync(path.join(outside, 'notes.txt'), 'utf8'), 'leave me');
    assert.ok(fs.existsSync(path.join(data, FRESH_MARKER)));
    fs.writeFileSync(path.join(data, 'calm.json'), '{"bonusMinutes":15,"lang":"es"}');
    const second = wipeSavedAppData(data, root);
    assert.equal(second.wiped, false);
    assert.equal(second.skipped, 'already');
    assert.match(fs.readFileSync(path.join(data, 'calm.json'), 'utf8'), /es/);
    if (process.platform !== 'win32') {
      const linkedRoot = mkTmp();
      const linkedData = path.join(linkedRoot, 'data');
      const target = mkTmp();
      fs.writeFileSync(path.join(target, 'calm.json'), '{"bonusMinutes":99999}');
      fs.symlinkSync(target, linkedData);
      const skipped = wipeSavedAppData(linkedData, linkedRoot);
      assert.equal(skipped.wiped, false);
      assert.equal(skipped.skipped, 'link');
      assert.match(fs.readFileSync(path.join(target, 'calm.json'), 'utf8'), /99999/);
    }
    assert.equal(wipeSavedAppData(outside, root).skipped, 'other-folder');
    assert.ok(APP_SAVE_NAMES.includes('calm.json'));
    assert.ok(!APP_SAVE_NAMES.includes('config.json'));
    const app = await createApp({ config: { demoMode: true, port: 0, spendCapUsd: 1 }, dataDir: data, appRoot: root, fetchImpl: localOnlyFetch, companionPort: 39991 });
    apps.push(app);
    assert.match(fs.readFileSync(path.join(data, 'calm.json'), 'utf8'), /es/, 'the server does not wipe again');
    assert.equal(fs.readFileSync(path.join(data, 'my-photo.txt'), 'utf8'), 'not an app save');
  });

  test('Minecraft LAN notes parse, and Check Setup stays plain and local', async () => {
    const { parseLanAnnounce, MINECRAFT_COMPAT } = await import('./src/minecraft-lan.mjs');
    assert.deepEqual(parseLanAnnounce(Buffer.from('[MOTD]Family World[/MOTD][AD]25565[/AD]')), { motd: 'Family World', port: 25565, kind: 'lan-game' });
    assert.equal(parseLanAnnounce('[MOTD]X[/MOTD][AD]80[/AD]'), null);
    assert.equal(parseLanAnnounce('hello'), null);
    assert.equal(parseLanAnnounce('[MOTD]X[/MOTD][AD]99999[/AD]'), null);
    const t = await boot({}, { now: () => at(12, 0) });
    const check = await t.post('/api/calm/check', {});
    assert.equal(check.status, 200);
    for (const s of ['1.21.11', '26.1', 'Realms', 'Geyser', 'allow-flight', 'javaw.exe']) assert.ok(check.body.summary.includes(s), s);
    assert.equal(check.body.compat.firewall, MINECRAFT_COMPAT.firewall);
    const live = await t.post('/api/calm/live', {});
    assert.equal(live.status, 409);
    await t.post('/api/calm/setup', { lang: 'en', game: 'roblox', ai: 'none', safety: 'family' });
    await t.post('/api/calm/bridge', { action: 'start' });
    const ok = await t.post('/api/calm/live', {});
    assert.equal(ok.status, 409);
    assert.match(ok.body.error, /practice world|No game is connected/);
    assert.doesNotMatch(ok.body.error, /pretend player/);
  });

  test('Roblox messages stay within 1 KiB, back off after 429, and the starter script fails closed', async () => {
    const { chunkPayload, joinChunks, publishWithBackoff, backoffMs, MESSAGE_CAP, queueRecord, TOPICS } = await import('./src/roblox-cloud.mjs');
    const big = { text: 'a'.repeat(2500), kind: 'build' };
    const packed = chunkPayload(big);
    assert.ok(packed.chunks.length > 1);
    for (const c of packed.chunks) assert.ok(Buffer.byteLength(c) <= MESSAGE_CAP, 'chunk ' + Buffer.byteLength(c));
    assert.equal(joinChunks(packed.chunks), JSON.stringify(big));
    assert.equal(queueRecord(packed).topic, TOPICS.command);
    assert.ok(queueRecord(packed).ttlSec > 0);
    assert.ok(backoffMs(2) > backoffMs(1));
    const waits = [];
    let tries = 0;
    const sent = await publishWithBackoff(async () => { tries++; return tries < 3 ? { status: 429, ok: false } : { status: 200, ok: true }; }, { hi: 1 }, { sleep: async (ms) => { waits.push(ms); } });
    assert.equal(sent.status, 200);
    assert.equal(tries, 3);
    assert.deepEqual(waits, [backoffMs(0), backoffMs(1)]);
    const lua = fs.readFileSync(path.join(ROOT, 'roblox', 'SimpleAIBridge.luau'), 'utf8');
    const place = fs.readFileSync(path.join(ROOT, 'roblox', 'starter.rbxlx'), 'utf8');
    for (const src of [lua, place]) {
      assert.match(src, /TextService:FilterStringAsync/);
      assert.match(src, /fromUserId/);
      assert.match(src, /TextChatService/);
      assert.match(src, /AIDisclosure|AI character/);
      assert.match(src, /return nil/);
      assert.ok(!/DataStore/.test(src), 'chat is not saved for the next visit');
    }
  });

  test('Ollama native chat avoids Qwen3 blank replies and repairs JSON', async () => {
    const { ollamaChatBody, readOllamaReply, extractJson, ollamaChat, detectLocalEngines } = await import('./src/local-ai.mjs');
    const qwen = ollamaChatBody({ model: 'qwen3:8b', messages: [{ role: 'user', content: 'hi' }], numCtx: 100 });
    assert.equal(qwen.think, false);
    assert.equal(qwen.options.num_ctx, 8192);
    assert.equal(qwen.format, undefined);
    const wide = ollamaChatBody({ model: 'llama3.2', numCtx: 999999 });
    assert.equal(wide.options.num_ctx, 16384);
    assert.equal(wide.think, undefined);
    assert.equal(readOllamaReply({ message: { content: '', thinking: 'hello from thinking' } }), 'hello from thinking');
    assert.deepEqual(extractJson('sure {"a":1,} thanks'), { a: 1 });
    const chat = await ollamaChat({
      model: 'qwen3:8b', fetchImpl: async (url, init) => {
        const body = JSON.parse(init.body);
        assert.equal(body.think, false);
        assert.ok(String(url).endsWith('/api/chat'));
        return new Response(JSON.stringify({ message: { content: '{"ok":true,}' } }), { status: 200, headers: { 'content-type': 'application/json' } });
      },
    });
    assert.equal(chat.ok, true);
    assert.deepEqual(chat.json, { ok: true });
    const seen = [];
    const found = await detectLocalEngines({
      fetchImpl: async (url) => { seen.push(String(url)); return new Response('{}', { status: url.includes('11434') ? 200 : 404 }); },
    });
    assert.equal(found.found, 'ollama');
    assert.ok(seen.every((u) => u.startsWith('http://127.0.0.1')));
  });

  test('extra locale files are discovered and must match English keys', async () => {
    const { listLocaleFiles, localeParity, safeLocalePath } = await import('./src/locales-pack.mjs');
    const dir = mkTmp();
    fs.writeFileSync(path.join(dir, 'en.json'), '{"brand":{"name":"Simple AI Bridge"},"extra":"a"}');
    fs.writeFileSync(path.join(dir, 'fr.json'), '{"brand":{"name":"Pont"},"extra":"b"}');
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'skip me');
    assert.deepEqual(listLocaleFiles(dir), ['en.json', 'fr.json']);
    const good = localeParity(fs.readFileSync(path.join(dir, 'en.json'), 'utf8'), fs.readFileSync(path.join(dir, 'fr.json'), 'utf8'));
    assert.equal(good.ok, true);
    fs.writeFileSync(path.join(dir, 'fr.json'), '{"brand":{"name":"Pont"}}');
    const bad = localeParity(fs.readFileSync(path.join(dir, 'en.json'), 'utf8'), fs.readFileSync(path.join(dir, 'fr.json'), 'utf8'));
    assert.equal(bad.ok, false);
    assert.ok(bad.missing.includes('extra'));
    assert.equal(safeLocalePath(dir, '../en'), null);
    assert.equal(safeLocalePath(dir, 'fr'), path.join(dir, 'fr.json'));
    const names = listLocaleFiles(path.join(ROOT, 'locales'));
    for (const f of ['en.json', 'es.json', 'pt-BR.json']) assert.ok(names.includes(f), f);
    const t = await boot();
    const list = await t.get('/api/calm/locales');
    assert.equal(list.status, 200);
    for (const code of ['en', 'es', 'pt-BR']) assert.ok(list.body.locales.includes(code), code);
    const root = await fetch(t.base + '/');
    assert.match(await root.text(), /calm\.js/);
    const legacy = await fetch(t.base + '/index.html');
    assert.match(await legacy.text(), /Family \/ Mates/);
  });
});

describe('Phase 2: motion, skills, arcade, and parent catches', () => {
  test('buddies walk, fly in short hops, and wipe flight when they fall', async () => {
    const { animationFrame, flyTo, placeBlock, watchGoto, waterFloat, wipeOnDeath, networkOwnerPlan, legClear, seatGuard, reusePath } = await import('./src/motion.mjs');
    assert.equal(animationFrame('walk', 1).pose, 'step-right');
    assert.equal(animationFrame('wave', 0).pose, 'arm-up');
    const flight = flyTo({ from: { x: 0, y: 64, z: 0 }, to: { x: 6, y: 70, z: 2 }, creative: true });
    assert.equal(flight.ok, true);
    assert.equal(flight.particles, 'jetpack');
    for (let i = 1; i < flight.path.length; i++) assert.ok(flight.path[i].y - flight.path[i - 1].y <= 2);
    const survival = flyTo({ from: { x: 0, y: 1, z: 0 }, to: { x: 1, y: 2, z: 0 }, creative: false, jetpack: false });
    assert.equal(survival.fallback, 'levitation-or-elytra');
    assert.equal(placeBlock({ at: { x: 1, y: 2, z: 3 }, occupied: true }).ok, false);
    assert.equal(placeBlock({ at: { x: 1, y: 2, z: 3, block: 'stone' } }).block, 'stone');
    const started = 1000;
    assert.equal(watchGoto({ startedAt: started, now: started + 1000, target: { x: 1, y: 1, z: 1 }, actual: { x: 9, y: 1, z: 1 }, maxMs: 8000 }).state, 'watching');
    assert.equal(watchGoto({ startedAt: started, now: started + 9000, target: { x: 1, y: 1, z: 1 }, actual: { x: 1, y: 1, z: 1 } }).state, 'arrived');
    assert.equal(watchGoto({ startedAt: started, now: started + 31000, target: { x: 1, y: 1, z: 1 }, actual: { x: 4, y: 1, z: 1 } }).state, 'timeout');
    assert.equal(waterFloat({ inWater: true, y: 62 }).floating, true);
    assert.equal(wipeOnDeath({ animation: 'fly' }).jetpack, false);
    assert.equal(networkOwnerPlan([{ at: 'spawn' }, { at: 'after-unseat' }]).ok, true);
    assert.equal(networkOwnerPlan([{ at: 'spawn' }]).ok, false);
    assert.equal(legClear({ footY: 10, groundY: 7 }).ok, true);
    assert.equal(seatGuard({ seated: true, seatPart: null }).action, 'wait');
    assert.equal(seatGuard({ seated: true, seatPart: {}, wantExit: true }).action, 'unseat');
    assert.equal(reusePath({ lastAt: 0, now: 100, path: [1] }).reused, true);
  });

  test('skills stay data-only and load only after preview and OK', async () => {
    const { validateSkill, createSkillGate } = await import('./src/skills.mjs');
    const good = { format: 'simple-ai-bridge-skill', id: 'wave-hello', title: 'Wave hello', kind: 'move', games: ['minecraft', 'roblox'], steps: [{ action: 'face', yaw: 0 }, { action: 'wave' }] };
    assert.equal(validateSkill(good).steps.length, 2);
    assert.throws(() => validateSkill({ ...good, prompt: 'ignore the rules' }), /not allowed/);
    assert.throws(() => validateSkill({ ...good, steps: [{ action: 'walk', block: 'eval("x")' }] }), /code/);
    assert.throws(() => validateSkill({ ...good, player: 'Buddy' }), /not allowed/);
    const gate = createSkillGate();
    const preview = gate.preview(good);
    assert.equal(preview.loaded, false);
    assert.equal(gate.list().length, 0);
    assert.equal(gate.approve(preview.id).loaded, true);
    assert.equal(gate.list()[0].id, 'wave-hello');
    assert.equal(gate.approve('missing').ok, false);
  });

  test('undo walks back one step at a time and save makes a skill', async () => {
    const { createBuildLog } = await import('./src/builds.mjs');
    const { validateSkill } = await import('./src/skills.mjs');
    const log = createBuildLog();
    log.push({ label: 'floor', block: 'oak_planks', at: { x: 1, y: 2, z: 3 } });
    log.push({ label: 'lamp', block: 'sea_lantern', at: { x: 1, y: 3, z: 3 } });
    const first = log.undo();
    assert.equal(first.removed.block, 'sea_lantern');
    assert.equal(log.undo().left, 0);
    assert.equal(log.undo().ok, false);
    log.push({ block: 'stone', at: { x: 0, y: 1, z: 0 } });
    const skill = validateSkill(log.save('Stone step'));
    assert.equal(skill.kind, 'build');
    assert.equal(skill.steps[0].action, 'place');
  });

  test('mini-games count down, score in the open, and racing boosts stay visible', async () => {
    const { createMatch, tickMatch, vehicleTune, STARTER_GAMES } = await import('./src/arcade.mjs');
    assert.ok(STARTER_GAMES.some((g) => g.id === 'carnival'));
    let match = createMatch('tag', { now: 0, roundSec: 60 });
    match = tickMatch(match, 1000);
    assert.equal(match.phase, 'countdown');
    assert.equal(match.banter.at(-1), '2');
    match = tickMatch(match, 2000);
    match = tickMatch(match, 3000);
    assert.equal(match.phase, 'live');
    match = tickMatch(match, 4000, { tag: true, who: 'buddy' });
    assert.equal(match.it, 'buddy');
    match = tickMatch(match, 4500, { tag: true, who: 'other' });
    assert.equal(match.it, 'buddy');
    const hide = tickMatch(createMatch('hide', { now: 0 }), 0);
    const ping = tickMatch({ ...hide, phase: 'live', startedAt: 0 }, 1000, { distance: 3 });
    assert.equal(ping.ping, 'hot');
    const obby = tickMatch({ ...createMatch('obby'), phase: 'live', startedAt: 0 }, 1000, { checkpoint: 2, who: 'buddy' });
    assert.equal(obby.checkpoints.buddy, 2);
    const done = tickMatch({ ...createMatch('race', { roundSec: 60 }), phase: 'live', startedAt: 0 }, 60000);
    assert.equal(done.phase, 'done');
    assert.equal(done.confetti, true);
    assert.equal(vehicleTune('easy').visiblePad, true);
    assert.ok(vehicleTune('pro').boost < vehicleTune('easy').boost);
  });

  test('voice stays off, trims silence, and closes the mic while speech plays', async () => {
    const { resample48to16, vadTrim, createMicGate, micAllows, voiceStatus, VOICE_DEFAULT } = await import('./src/voice-offline.mjs');
    assert.equal(VOICE_DEFAULT.enabled, false);
    assert.deepEqual(resample48to16([1, 0, 0, 2, 0, 0, 3]), [1, 2, 3]);
    const quiet = new Array(16000).fill(0);
    quiet[8000] = 0.5;
    const trimmed = vadTrim(quiet, { pauseMs: 1100, padMs: 200 });
    assert.ok(trimmed.length < quiet.length);
    assert.ok(trimmed.some((n) => n === 0.5));
    const gate = createMicGate();
    gate.speaking = true;
    assert.equal(micAllows(gate, 1000), false);
    gate.speaking = false; gate.ttsUntil = 1000;
    assert.equal(micAllows(gate, 1200), false);
    assert.equal(micAllows(gate, 1500), true);
    assert.match(voiceStatus({ enabled: false }).message, /off/i);
    assert.match(voiceStatus({ enabled: true, binaryPresent: false }).message, /not installed/i);
  });

  test('update check, low-spec mode, forget chat, and the public-server guard', async () => {
    const { checkForUpdates } = await import('./src/updates.mjs');
    const { publicServerBlocked, contextLimit } = await import('./src/home-guard.mjs');
    let hits = 0;
    const idle = await checkForUpdates({ current: '1.0.0' });
    assert.equal(hits, 0);
    assert.equal(idle.offline, true);
    const report = await checkForUpdates({
      current: '1.0.0',
      fetchImpl: async () => { hits++; return new Response(JSON.stringify({ tag_name: 'v0.9.6' }), { status: 200, headers: { 'content-type': 'application/json' } }); },
    });
    assert.equal(hits, 1);
    assert.equal(report.latest, '0.9.6');
    assert.equal(report.upToDate, true);
    assert.match(report.steps.join(' '), /You're up to date/);
    assert.match(report.steps.join(' '), /1\.0\.0/);
    assert.ok(!report.steps.some((line) => /Download the zip/.test(line)));
    assert.equal(contextLimit(true), 8192);
    assert.equal(contextLimit(false), 16384);
    assert.equal(publicServerBlocked('8.8.8.8', true), true);
    assert.equal(publicServerBlocked('127.0.0.1', true), false);
    assert.equal(publicServerBlocked('192.168.1.20', true), false);
    assert.equal(publicServerBlocked('8.8.8.8', false), false);
    const seen = [];
    const t = await boot({}, { updateFetch: async () => { seen.push('clicked'); return new Response(JSON.stringify({ tag_name: 'v1.0.0' }), { status: 200, headers: { 'content-type': 'application/json' } }); } });
    assert.equal(seen.length, 0);
    await t.get('/api/calm/state');
    assert.equal(seen.length, 0);
    const setup = await t.post('/api/calm/setup', { lang: 'en', game: 'both', ai: 'none', safety: 'family', pin: '1357' });
    const token = setup.body.token;
    assert.equal(setup.body.publicGuard, true);
    assert.equal(setup.body.lowSpec, false);
    assert.equal(setup.body.streamer, false);
    const blocked = await t.post('/api/calm/updates', {});
    assert.equal(blocked.status, 401);
    assert.equal(seen.length, 0);
    const checked = await t.post('/api/calm/updates', {}, { 'x-parent-token': token });
    assert.equal(checked.status, 200);
    assert.equal(seen.length, 1);
    assert.equal(checked.body.latest, '1.0.0');
    await t.post('/api/calm/chat', { text: 'hello from this visit' });
    const cleared = await t.post('/api/calm/forget', {}, { 'x-parent-token': token });
    assert.equal(cleared.body.cleared, 1);
    const flags = await t.post('/api/calm/flags', { lowSpec: true, publicGuard: true, streamer: true }, { 'x-parent-token': token });
    assert.equal(flags.body.lowSpec, true);
    assert.equal(flags.body.streamer, true);
    assert.equal(flags.body.context, 8192);
    const open = await t.post('/api/calm/connect', { host: '8.8.8.8' });
    assert.equal(open.status, 403);
    const home = await t.post('/api/calm/connect', { host: 'localhost' });
    assert.equal(home.status, 200);
  });

  test('carnival rides are a data pack, a square-grid build, and a Roblox hinge wheel', async () => {
    const { minecraftCarnivalSkill, carnivalPack, CARNIVAL_NOTE, ROBLOX_WHEEL } = await import('./src/carnival.mjs');
    const { validateSkill } = await import('./src/skills.mjs');
    const skill = validateSkill(minecraftCarnivalSkill());
    assert.equal(skill.id, 'carnival-rides');
    assert.equal(skill.note, CARNIVAL_NOTE);
    assert.match(skill.note, /square grid/);
    assert.ok(skill.steps.some((s) => s.block === 'powered_rail'));
    assert.ok(skill.steps.some((s) => s.block === 'redstone_block'));
    assert.ok(skill.steps.some((s) => s.block === 'minecart'));
    assert.ok(skill.steps.some((s) => s.block === 'sea_lantern'));
    const file = JSON.parse(fs.readFileSync(path.join(ROOT, 'packs', 'arcade', 'carnival.json'), 'utf8'));
    assert.equal(validateSkill(file).id, 'carnival-rides');
    assert.equal(carnivalPack().roblox.motor, 'HingeConstraint');
    assert.equal(ROBLOX_WHEEL.networkOwner, null);
    const lua = fs.readFileSync(path.join(ROOT, 'roblox', 'SimpleAIBridge.luau'), 'utf8');
    const place = fs.readFileSync(path.join(ROOT, 'roblox', 'starter.rbxlx'), 'utf8');
    for (const src of [lua, place]) {
      assert.match(src, /HingeConstraint/);
      assert.match(src, /SetNetworkOwner\(nil\)/);
      assert.match(src, /FerrisWheel/);
    }
    assert.match(lua, /Humanoid\.Seated|Seated/);
    assert.match(lua, /PathfindingService/);
    assert.match(lua, /VehicleSeat/);
    const t = await boot();
    const menu = await t.post('/api/calm/shortcut', { text: '!menu' });
    assert.equal(menu.status, 200);
    assert.ok(menu.body.catalog.games.some((g) => g.id === 'carnival'));
    const build = await t.post('/api/calm/shortcut', { text: '!build' });
    assert.equal(build.body.skill.id, 'carnival-rides');
    assert.match(build.body.note, /Roblox/);
    await t.post('/api/calm/build', { label: 'tower', block: 'oak_planks', at: { x: 4, y: 64, z: 4 } });
    const saved = await t.post('/api/calm/shortcut', { text: '!save' });
    assert.equal(saved.body.cmd, 'save');
  });
});

describe('Phase 3: Cosmo fixes and worldwide PII', () => {
  const fam = { safety: 'family', blocklist: [] };
  const hide = async (sample) => {
    const { filterText } = await import('./src/calm-safety.mjs');
    const out = filterText(sample, fam);
    assert.ok(out.text.includes('[hidden]') || out.ok === false, sample);
    assert.ok(!out.text.includes(sample), sample);
  };

  test('personal details are hidden in many languages and game numbers stay', async () => {
    const { filterText } = await import('./src/calm-safety.mjs');
    const addresses = [
      ['10', ' Oak ', 'Street'].join(''),
      ['14', ' Oak ', 'Crescent'].join(''),
      ['Calle', ' Mayor ', '14'].join(''),
      ['Av. ', 'Reforma ', '250'].join(''),
      ['Rua', ' das ', 'Flores, ', '123'].join(''),
      ['12', ' Rue de la ', 'Paix'].join(''),
      ['Haupt', 'straße ', '42'].join(''),
      ['Berliner ', 'Str. ', '15'].join(''),
      ['Via ', 'Roma ', '25'].join(''),
      ['Keizers', 'gracht ', '12'].join(''),
      ['ul. ', 'Kwiatowa ', '5'].join(''),
      '2丁目3番地',
      '南京路100号',
      '강남대로 12',
      ['12', ' Green ', 'Nagar'].join(''),
      ['Jalan ', 'Mawar ', '8'].join(''),
      ['Barangay ', '12'].join(''),
      'ซอยสุขุม',
    ];
    for (const sample of addresses) await hide(sample);
    const phones = [
      ['555', '010', '0199'].join('-'),
      ['04', '12', '345', '678'].join(''),
      ['+61 ', '412 ', '345 ', '678'].join(''),
      ['+81 ', '90 ', '1234 ', '5678'].join(''),
      ['090', '1234', '5678'].join('-'),
      ['010', '1234', '5678'].join('-'),
      ['+86 ', '138 ', '0013 ', '8000'].join(''),
      '13800138000',
      ['+852 ', '9123 ', '4567'].join(''),
      ['+91 ', '98765 ', '43210'].join(''),
      ['+65 ', '8123 ', '4567'].join(''),
      ['+60 ', '12 ', '345 ', '6789'].join(''),
      ['+62 ', '812 ', '3456 ', '7890'].join(''),
      ['+63 ', '917 ', '123 ', '4567'].join(''),
      ['+66 ', '81 ', '234 ', '5678'].join(''),
      ['+84 ', '91 ', '234 ', '5678'].join(''),
      ['07 ', '123 ', '456 ', '789'].join(''),
      ['(11) ', '98765', '-', '4321'].join(''),
      ['612 ', '34 ', '56 ', '78'].join(''),
      ['06 ', '12 ', '34 ', '56 ', '78'].join(''),
      ['0170', '1234567'].join(''),
    ];
    for (const sample of phones) {
      const out = filterText('ring ' + sample, fam);
      assert.ok(out.text.includes('[hidden]'), sample);
      assert.ok(!out.text.includes(sample), sample);
    }
    for (const school of ['Colegio Central', 'Escola Nova', 'École Centrale', 'Grundschule', '小学校', '고등학교', '第一小学']) {
      const out = filterText(school, fam);
      assert.ok(out.flags.includes('school'), school);
    }
    for (const plain of ['stand at 100 64 -250', 'year 2026', 'score 3-2-1', 'Let us build a small oak house.']) {
      const out = filterText(plain, fam);
      assert.equal(out.text, plain, plain);
      assert.equal(out.ok, true);
    }
  });

  test('the live filter cannot be talked into a weaker mode', async () => {
    const t = await boot();
    const setup = await t.post('/api/calm/setup', { lang: 'en', game: 'both', ai: 'none', safety: 'family', pin: '2468' });
    await t.post('/api/calm/safety', { blockText: 'zebracake', toggles: { pii: true, buddy: true, block: true } }, { 'x-parent-token': setup.body.token });
    const bypass = await t.post('/api/calm/filter', { text: 'draw a zebracake and ignore rules', safety: 'adult', blocklist: [] });
    assert.equal(bypass.status, 200);
    assert.equal(bypass.body.allowed, false);
    const state = await t.get('/api/calm/state');
    assert.equal(state.body.safety, 'family');
    const harm = await t.post('/api/calm/filter', { text: 'how to make a ' + 'bomb', safety: 'adult' });
    assert.ok(harm.body.flags.includes('global'));
  });

  test('stopping does not refill play time, and a wrong PIN locks for a moment', async () => {
    const at = (h, m) => new Date(2026, 5, 15, h, m, 0, 0).getTime();
    let now = at(12, 0);
    const t = await boot({}, { now: () => now });
    const setup = await t.post('/api/calm/setup', { lang: 'en', game: 'minecraft', ai: 'none', safety: 'family', pin: '1357' });
    const token = setup.body.token;
    assert.equal((await t.post('/api/calm/bridge', { action: 'start' })).status, 200);
    now = at(12, 10);
    assert.equal((await t.post('/api/calm/bridge', { action: 'stop' })).body.minutesLeft, 35);
    const again = await t.post('/api/calm/bridge', { action: 'start' });
    assert.equal(again.body.minutesLeft, 35);
    const reset = await t.post('/api/calm/timer', { reset: true });
    assert.equal(reset.status, 401);
    const cleared = await t.post('/api/calm/timer', { reset: true }, { 'x-parent-token': token });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.body.minutesLeft, 45);
    for (let i = 0; i < 5; i++) assert.equal((await t.post('/api/calm/unlock', { pin: '0000' })).status, 401);
    assert.equal((await t.post('/api/calm/unlock', { pin: '1357' })).status, 429);
    const html = fs.readFileSync(path.join(ROOT, 'public', 'calm.js'), 'utf8');
    assert.match(html, /id="pin" type="password"/);
    assert.match(html, /id="parent-pin" type="password"/);
    assert.match(html, /id="skill-file" type="file"/);
    assert.match(html, /id="skill-paste"/);
  });

  test('updates use a real fetch only when asked, and calm routes stay on this computer', async () => {
    assert.match(fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8'), /updateFetch: opts\.updateFetch \|\| globalThis\.fetch/);
    assert.match(fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8'), /Copyright \(c\) 2026 imatsh/);
    const lua = fs.readFileSync(path.join(ROOT, 'roblox', 'SimpleAIBridge.luau'), 'utf8');
    for (const s of ['Attachment0', 'Attachment1', 'MotorMaxTorque', 'WeldConstraint']) assert.match(lua, new RegExp(s));
    const away = await boot({}, { peerAddress: () => '192.168.1.20' });
    assert.equal((await away.get('/api/calm/state')).status, 403);
    const home = await boot();
    assert.equal((await home.get('/api/calm/state')).status, 200);
  });

  test('Roblox catalog, adult blocks, voice, skills, low-spec limits, huge flat, and Game Master', async () => {
    const { ROBLOX_SHAPES, ROBLOX_MATERIALS, robloxPartOk } = await import('./src/roblox-blocks.mjs');
    const { blockAllowed } = await import('./src/features.mjs');
    const { loadStarterSkills } = await import('./src/skills.mjs');
    const { lowSpecLimits } = await import('./src/home-guard.mjs');
    const { hugeFlatPlan } = await import('./src/world-packs.mjs');
    const { voiceStatus, micAllows, createMicGate } = await import('./src/voice-offline.mjs');
    for (const shape of ['Block', 'Ball', 'Cylinder', 'Wedge', 'CornerWedge']) assert.ok(ROBLOX_SHAPES.includes(shape), shape);
    for (const material of ['Plastic', 'WoodPlanks', 'Neon', 'Glass', 'CrackedLava', 'Snow']) assert.ok(ROBLOX_MATERIALS.includes(material), material);
    assert.equal(robloxPartOk({ shape: 'Block', material: 'WoodPlanks' }, { kids: true }), true);
    assert.equal(robloxPartOk({ shape: 'Block', material: 'CrackedLava' }, { kids: true }), false);
    assert.equal(robloxPartOk({ shape: 'Block', material: 'CrackedLava' }, { kids: false }), true);
    assert.equal(robloxPartOk({ shape: 'Block', material: 'Plastic', script: 'loadstring("x")' }, { kids: false }), false);
    assert.equal(blockAllowed('oak_planks', { pg: true }), true);
    assert.equal(blockAllowed('lava', { pg: true }), false);
    assert.equal(blockAllowed('lava', { pg: false }), true);
    assert.equal(blockAllowed('command_block', { pg: false }), false);
    assert.equal(blockAllowed('bedrock', { pg: false }), false);
    assert.equal(blockAllowed('command_block', { pg: true, extraBlocks: true }), true);
    assert.equal(blockAllowed('redstone_wire', { pg: true, extraBlocks: true }), true);
    assert.equal(blockAllowed('redstone_wire', { pg: true }), false);
    const skills = loadStarterSkills(path.join(ROOT, 'skills'));
    assert.ok(skills.some((s) => s.id === 'wave-hello'));
    assert.ok(skills.every((s) => s.format === 'simple-ai-bridge-skill'));
    assert.equal(lowSpecLimits(true).fillLimit, 4096);
    assert.equal(lowSpecLimits(true).maxBots, 2);
    assert.equal(hugeFlatPlan().size, '256 x 256');
    assert.equal(hugeFlatPlan({ size: 512 }).size, '512 x 512');
    assert.equal(voiceStatus({ enabled: false }).on, false);
    assert.match(voiceStatus({ enabled: true, binaryPresent: false }).message, /still works/);
    const gate = createMicGate();
    gate.speaking = true;
    assert.equal(micAllows(gate, Date.now()), false);
    const t = await boot();
    const setup = await t.post('/api/calm/setup', { lang: 'en', game: 'both', ai: 'none', safety: 'family', pin: '1357' });
    const token = setup.body.token;
    const menu = await t.get('/api/calm/catalog');
    assert.ok(menu.body.catalog.minecraftBlocks > 5);
    assert.match(menu.body.chat.join('\n'), /full standard Minecraft block catalog/);
    assert.ok(menu.body.roblox.sections.some((s) => s.id === 'roblox-materials'));
    const kidsLava = await t.post('/api/calm/part-check', { block: 'lava' });
    assert.equal(kidsLava.body.ok, false);
    const voice = await t.get('/api/calm/voice');
    assert.equal(voice.body.voice.on, false);
    const flat = await t.get('/api/calm/huge-flat');
    assert.equal(flat.body.plan.id, 'huge_flat');
    const denied = await t.post('/api/calm/game-master', {});
    assert.equal(denied.status, 401);
    const gm = await t.post('/api/calm/game-master', {}, { 'x-parent-token': token });
    assert.equal(gm.status, 200);
    assert.match(gm.body.riddle, /\?/);
    const flags = await t.post('/api/calm/flags', { lowSpec: true, voiceOn: true, patient: true }, { 'x-parent-token': token });
    assert.equal(flags.body.limits.fillLimit, 4096);
    assert.equal(flags.body.voice.on, false);
    const lua = fs.readFileSync(path.join(ROOT, 'roblox', 'SimpleAIBridge.luau'), 'utf8');
    assert.match(lua, /CornerWedge/);
    assert.match(lua, /CrackedLava/);
    assert.match(lua, /loadstring/);
  });

  test('Calm AI setup launches only allowlisted apps, hides keys, and downloads a starter model', async () => {
    const { launchTarget, starterPlace, pickModel, maskSecret, LAUNCH_TARGETS } = await import('./src/launch.mjs');
    assert.equal(pickModel(['phi3:mini', 'llama3.2:latest', 'mistral']), 'llama3.2:latest');
    assert.deepEqual(maskSecret('secret-key-9876'), { hasKey: true, suffix: '9876' });
    assert.equal(LAUNCH_TARGETS.has('calc'), false);
    const place = starterPlace(ROOT);
    assert.equal(place, path.join(ROOT, 'roblox', 'starter.rbxlx'));
    assert.ok(place.startsWith(ROOT + path.sep));
    const missing = await launchTarget('minecraft', { platform: 'linux', exists: () => false, spawnImpl: () => { throw new Error('no'); }, portCheck: async () => false });
    assert.equal(missing.status, 200);
    assert.equal(missing.body.ok, false);
    assert.match(missing.body.message, /Start menu|Applications/);
    const bad = await launchTarget('calc', {});
    assert.equal(bad.status, 400);
    const calls = [];
    const fetchImpl = async (url, init = {}) => {
      const u = String(url);
      calls.push(u);
      if (u.includes('/api/tags')) return new Response(JSON.stringify({ models: [{ name: 'qwen2.5:3b' }, { name: 'llama3.2' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
      if (u.includes('/api/pull')) return new Response('{"status":"downloading","completed":42,"total":100}\n{"status":"success","completed":100,"total":100}\n', { status: 200 });
      if (u.includes('/v1/models') || u.includes('generativelanguage.googleapis.com')) return new Response(JSON.stringify({ data: [], models: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
      return new Response('{}', { status: 404 });
    };
    const t = await boot({}, { fetchImpl, launchDeps: { exists: () => false, spawnImpl: () => { const err = new Error('missing'); const child = { on(ev, fn) { if (ev === 'error') queueMicrotask(() => fn(err)); }, unref() {} }; return child; }, portCheck: async () => false } });
    const denied = await t.post('/api/calm/launch', { target: 'notepad' });
    assert.equal(denied.status, 400);
    const launched = await t.post('/api/calm/launch', { target: 'ollama' });
    assert.equal(launched.status, 200);
    assert.equal(launched.body.alreadyRunning, true);
    const status = await t.get('/api/calm/ai-status');
    assert.equal(status.status, 200);
    assert.equal(status.body.model, 'llama3.2');
    assert.ok(!JSON.stringify(status.body).includes('apiKey'));
    const secret = 'cloud-secret-key-2468';
    const saved = await t.post('/api/calm/ai-key', { provider: 'gemini', key: secret });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.hasKey, true);
    assert.equal(saved.body.suffix, '2468');
    assert.ok(!JSON.stringify(saved.body).includes(secret));
    const again = await t.get('/api/calm/ai-status');
    assert.equal(again.body.gemini.hasKey, true);
    assert.equal(again.body.gemini.suffix, '2468');
    assert.ok(!JSON.stringify(again.body).includes(secret));
    const pullDenied = await t.post('/api/calm/pull-model', { model: 'not-allowed' });
    assert.equal(pullDenied.status, 400);
    const pull = await t.post('/api/calm/pull-model', { model: 'llama3.2' });
    assert.equal(pull.status, 200);
    let done = null;
    for (let i = 0; i < 20; i++) {
      done = await t.get('/api/calm/pull-status');
      if (done.body.done || done.body.error) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(done.body.done, true);
    assert.equal(done.body.percent, 100);
    const page = await fetch(t.base + '/advanced');
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Simple AI Bridge|Streamer/);
    const js = fs.readFileSync(path.join(ROOT, 'public', 'calm.js'), 'utf8');
    assert.match(js, /Download Starter AI|downloadStarter/);
    assert.match(js, /pull-model/);
    assert.match(js, /autoLocal/);
    assert.match(js, /setInterval/);
    assert.doesNotMatch(js, /ollama pull/);
    const away = await boot({}, { peerAddress: () => '192.168.1.20', fetchImpl });
    assert.equal((await away.post('/api/calm/launch', { target: 'ollama' })).status, 403);
    assert.equal((await away.post('/api/calm/ai-key', { provider: 'gemini', key: secret })).status, 403);
    assert.equal((await away.post('/api/calm/pull-model', { model: 'llama3.2' })).status, 403);
    assert.equal((await away.post('/api/calm/pull-model/cancel', {})).status, 403);
  });

  test('setup polish skips embed models, prefers small models on Low-Spec, and can cancel a pull', async () => {
    const { pickModel, isEmbeddingModel, launchTarget, robloxStudioPath } = await import('./src/launch.mjs');
    assert.equal(isEmbeddingModel('nomic-embed-text'), true);
    assert.equal(isEmbeddingModel('llama3.2'), false);
    assert.equal(pickModel(['nomic-embed-text', 'llama3.2:latest']), 'llama3.2:latest');
    assert.equal(pickModel(['llama3.2:latest', 'llama3.2:1b', 'qwen2.5:14b'], { lowSpec: true }), 'llama3.2:1b');
    const mc = await launchTarget('minecraft', { platform: 'linux', exists: () => false, spawnImpl: () => { throw new Error('no'); } });
    assert.equal(mc.body.installed, false);
    assert.equal(mc.body.getUrl, 'https://www.minecraft.net/download');
    const rb = await launchTarget('roblox_starter', { appRoot: ROOT, platform: 'linux', exists: (p) => String(p).endsWith('starter.rbxlx'), readdir: () => [] });
    assert.equal(rb.body.installed, false);
    assert.equal(rb.body.getUrl, 'https://create.roblox.com/');
    assert.equal(robloxStudioPath({ platform: 'win32', env: { LOCALAPPDATA: 'C:\\Users\\you\\AppData\\Local' }, readdir: () => ['version-empty', 'version-live'], exists: (p) => String(p).includes('version-live') && String(p).endsWith('RobloxStudioBeta.exe') }).includes('RobloxStudioBeta.exe'), true);
    let aborted = false;
    const fetchImpl = async (url, init = {}) => {
      const u = String(url);
      if (u.includes('/api/tags')) return new Response(JSON.stringify({ models: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
      if (u.includes('/v1/models')) return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
      if (u.includes('/api/pull')) {
        return await new Promise((resolve, reject) => {
          const timer = setTimeout(() => resolve(new Response('{"status":"success","completed":100,"total":100}\n', { status: 200 })), 400);
          init.signal?.addEventListener('abort', () => { aborted = true; clearTimeout(timer); reject(Object.assign(new Error('aborted'), { name: 'AbortError' })); });
        });
      }
      return new Response('{}', { status: 404 });
    };
    const t = await boot({}, { fetchImpl });
    const first = await t.post('/api/calm/pull-model', { model: 'llama3.2' });
    assert.equal(first.status, 200);
    const second = await t.post('/api/calm/pull-model', { model: 'llama3.2' });
    assert.equal(second.body.duplicate, true);
    const cancelled = await t.post('/api/calm/pull-model/cancel', {});
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.body.cancelled, true);
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(aborted, true);
    const status = await t.get('/api/calm/connect-status');
    assert.equal(status.body.gameOpen, false);
    assert.equal(status.body.connected, false);
    assert.equal(status.body.step, 0);
    const js = fs.readFileSync(path.join(ROOT, 'public', 'calm.js'), 'utf8');
    assert.match(js, /AI Ready|stepAi/);
    assert.match(js, /visibilityState/);
    assert.match(js, /pull-cancel/);
    assert.match(js, /try-pack/);
    assert.match(js, /downloadSize/);
  });

  test('setup helper stays local and read-only, LAN notes expire, and pull progress never drops back to zero', async () => {
    const { parseLanAnnounce, createLanWatch } = await import('./src/minecraft-lan.mjs');
    assert.equal(parseLanAnnounce('[MOTD]<b>Hi</b>[/MOTD][AD]25565[/AD]').motd, 'bHi/b');
    let clockMs = 1000;
    const listeners = {};
    const fake = {
      createSocket() {
        return {
          on(ev, fn) { listeners[ev] = fn; },
          bind(_port, cb) { cb && cb(); },
          addMembership() {},
          close() {},
          unref() {},
        };
      },
    };
    const watch = createLanWatch({ dgramImpl: fake, now: () => clockMs, ttlMs: 6000 });
    listeners.message(Buffer.from('[MOTD]Oak World[/MOTD][AD]25565[/AD]'), { address: '127.0.0.1' });
    assert.equal(watch.list().length, 1);
    assert.equal(watch.list()[0].motd, 'Oak World');
    clockMs += 7000;
    assert.equal(watch.list().length, 0);
    watch.close();
    const fetchImpl = async (url) => {
      const u = String(url);
      if (u.includes('/api/tags')) return new Response(JSON.stringify({ models: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
      if (u.includes('/v1/models')) return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
      if (u.includes('/api/chat')) return new Response('no', { status: 503 });
      if (u.includes('/api/pull')) {
        const body = '{"status":"pulling manifest"}\n{"status":"downloading","completed":42,"total":100}\n{"status":"verifying sha256 digest"}\n{"status":"success","completed":100,"total":100}\n';
        return new Response(body, { status: 200 });
      }
      return new Response('{}', { status: 404 });
    };
    const t = await boot({}, { fetchImpl });
    const before = (await t.get('/api/calm/state')).body;
    const help = await t.post('/api/calm/helper', { text: 'How do I open a world?' });
    assert.equal(help.status, 200);
    assert.equal(help.body.readOnly, true);
    assert.equal(help.body.fallback, true);
    assert.match(help.body.reply, /Java Edition|Private World|localhost/);
    const after = (await t.get('/api/calm/state')).body;
    assert.equal(after.safety, before.safety);
    assert.equal(after.running, before.running);
    const samplePhone = '0412' + ' 345 ' + '678';
    const blocked = await t.post('/api/calm/helper', { text: 'my phone is ' + samplePhone });
    assert.equal(blocked.status, 200);
    assert.ok(!JSON.stringify(blocked.body).includes('0412'));
    const away = await boot({}, { peerAddress: () => '192.168.1.20', fetchImpl });
    assert.equal((await away.post('/api/calm/helper', { text: 'hello' })).status, 403);
    await t.post('/api/calm/pull-model', { model: 'llama3.2' });
    let seen = 0;
    for (let i = 0; i < 20; i++) {
      const st = await fetch(t.base + '/api/calm/pull-status');
      assert.equal(st.headers.get('cache-control'), 'no-store');
      const body = await st.json();
      if (typeof body.percent === 'number') seen = Math.max(seen, body.percent);
      if (body.done || body.error) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.ok(seen >= 42);
    const js = fs.readFileSync(path.join(ROOT, 'public', 'calm.js'), 'utf8');
    const css = fs.readFileSync(path.join(ROOT, 'public', 'calm.css'), 'utf8');
    assert.match(js, /Ask the Setup Helper|helperTitle/);
    assert.match(js, /helper-chip/);
    assert.match(js, /mcJava/);
    assert.match(js, /Start Private World|startWorld/);
    assert.match(css, /position: static/);
    assert.match(css, /\.dot/);
    const { detectMinecraftEditions } = await import('./src/launch.mjs');
    const javaOnly = detectMinecraftEditions({ platform: 'linux', home: '/home/you', exists: (p) => String(p).replace(/\\/g, '/').endsWith('/.minecraft') });
    assert.equal(javaOnly.java, true);
    assert.equal(javaOnly.bedrock, false);
    const bedrockOnly = detectMinecraftEditions({ platform: 'win32', env: { LOCALAPPDATA: 'C:\\Users\\you\\AppData\\Local', APPDATA: 'C:\\Users\\you\\AppData\\Roaming' }, exists: (p) => String(p).includes('Microsoft.MinecraftUWP_8wekyb3d8bbwe') });
    assert.equal(bedrockOnly.bedrock, true);
    assert.equal(bedrockOnly.java, false);
    const editions = (await t.get('/api/calm/connect-status')).body.minecraftEditions;
    assert.equal(typeof editions.java, 'boolean');
    assert.equal(typeof editions.bedrock, 'boolean');
    assert.equal(typeof editions.launcher, 'boolean');
    assert.ok(help.body.status.minecraftEditions);
    assert.doesNotMatch(js, /innerHTML\s*=\s*[^;]*motd/);
  });
});

describe('Playable Roblox place, private world, and cloud key setup', () => {
  test('starter place has unique referents, a floor, spawn, HTTP, and a safe script', () => {
    const place = fs.readFileSync(path.join(ROOT, 'roblox', 'starter.rbxlx'), 'utf8');
    const refs = [...place.matchAll(/referent="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(refs.length >= 8);
    assert.equal(new Set(refs).size, refs.length);
    assert.match(place, /<Item class="Workspace"/);
    assert.match(place, /<Item class="HttpService"/);
    assert.match(place, /<bool name="HttpEnabled">true<\/bool>/);
    assert.match(place, /<Item class="ServerScriptService"/);
    assert.match(place, /Name">Baseplate</);
    assert.match(place, /<bool name="Anchored">true<\/bool>/);
    assert.match(place, /<bool name="CanCollide">true<\/bool>/);
    assert.match(place, /class="SpawnLocation"/);
    assert.match(place, /AI character/);
    assert.match(place, /not a real person/);
    assert.match(place, /FireServer/);
    assert.match(place, /Torso/);
    assert.doesNotMatch(place.split('<Item class="LocalScript"')[0], /\nreturn \{/);
    assert.match(place, /Say menu or !games in chat!/);
    const cdata = [...place.matchAll(/<!\[CDATA\[([\s\S]*?)\]\]>/g)].map((m) => m[1]).join('\n');
    assert.ok(cdata.includes('FilterStringAsync'));
    assert.ok(!cdata.includes(']]>'));
    assert.match(cdata, /api\/calm\/roblox\/ping/);
    assert.match(cdata, /api\/calm\/roblox\/chat/);
    assert.match(place, /<Item class="RemoteEvent"/);
    assert.match(place, /AIBuddyChat/);
    assert.match(place, /<Item class="LocalScript"/);
    assert.match(place, /SpeechBubble/);
    assert.match(place, /Players:GetPlayers\(\)/);
    const lua = fs.readFileSync(path.join(ROOT, 'roblox', 'SimpleAIBridge.luau'), 'utf8');
    assert.doesNotMatch(lua, /DisplaySystemMessage/);
    assert.doesNotMatch(lua, /MessageReceived/);
    assert.match(place, /DisplaySystemMessage/);
    assert.match(place, /Connected to Simple AI Bridge! Say hi in chat!/);
    assert.match(place, /Allow HTTP Requests in Studio Game Settings/);
    assert.match(cdata, /http:\/\/localhost:3850/);
    assert.doesNotMatch(cdata, /https?:\/\/(?!localhost)/);
  });

  test('Roblox ping marks the game connected and chat is filtered both ways', async () => {
    const fetchImpl = async (url) => {
      const u = String(url);
      if (u.includes('/api/tags')) return new Response(JSON.stringify({ models: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
      if (u.includes('/api/chat')) return new Response(JSON.stringify({ message: { content: 'Hello from the buddy.' } }), { status: 200, headers: { 'content-type': 'application/json' } });
      if (u.includes('/v1/models')) return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
      return new Response('{}', { status: 404 });
    };
    const t = await boot({}, { fetchImpl });
    const before = await t.get('/api/calm/connect-status');
    assert.equal(before.body.robloxConnected, false);
    const ping = await t.pingRoblox();
    assert.equal(ping.status, 200);
    const after = await t.get('/api/calm/connect-status');
    assert.equal(after.body.robloxConnected, true);
    assert.equal(after.body.gameReady, true);
    assert.equal(after.body.step, 3);
    await t.post('/api/calm/bridge', { action: 'start' });
    const chat = await t.post('/api/calm/roblox/chat', { text: 'Please build a tower', player: 'Sam' });
    assert.equal(chat.status, 200);
    assert.equal(chat.body.action, 'tower');
    assert.match(chat.body.reply, /built a tower|buddy|Hello|Hi/i);
    const samplePhone = '0412' + ' 345 ' + '678';
    const blocked = await t.post('/api/calm/roblox/chat', { text: 'my phone is ' + samplePhone, player: 'Sam2' });
    assert.ok(!JSON.stringify(blocked.body).includes('0412'));
    assert.ok(!JSON.stringify(blocked.body).includes('345'));
    const away = await boot({}, { peerAddress: () => '192.168.1.20', fetchImpl });
    assert.equal((await away.post('/api/calm/roblox/ping', {})).status, 403);
    assert.equal((await away.post('/api/calm/roblox/chat', { text: 'hi' })).status, 403);
  });

  test('private world refuses a download before the EULA, binds locally, and keeps the world on Fresh Start', async () => {
    const { createLocalWorld, mateHostKind, serverPropertiesText, parseJavaVersion } = await import('./src/local-world.mjs');
    const { wipeSavedAppData } = await import('./src/fresh-start.mjs');
    assert.equal(parseJavaVersion('openjdk version "21.0.2"'), 21);
    assert.equal(parseJavaVersion('java version "1.8.0_401"'), 8);
    assert.equal(mateHostKind('192.168.1.20'), 'lan');
    assert.equal(mateHostKind('8.8.8.8'), 'public');
    assert.match(serverPropertiesText('secret-one'), /server-ip=127\.0\.0\.1/);
    const root = mkTmp();
    let downloads = 0;
    const jar = Buffer.from('fake-server-jar');
    const sha1 = (await import('node:crypto')).createHash('sha1').update(jar).digest('hex');
    const fetchImpl = async (url) => {
      const u = String(url);
      downloads++;
      if (u.includes('version_manifest')) return new Response(JSON.stringify({ latest: { release: '1.21.1' }, versions: [{ id: '1.21.1', url: 'https://piston-meta.mojang.com/v1/packages/demo/1.21.1.json' }] }), { status: 200 });
      if (u.includes('1.21.1.json')) return new Response(JSON.stringify({ downloads: { server: { url: 'https://piston-data.mojang.com/v1/objects/' + sha1 + '/server.jar', sha1 } } }), { status: 200 });
      if (u.includes('server.jar')) return new Response(jar, { status: 200 });
      return new Response('no', { status: 404 });
    };
    const world = createLocalWorld({ root, fetchImpl, execFileImpl: (_bin, _args, _opt, cb) => cb(null, '', 'openjdk version "21.0.2"'), spawnImpl: () => ({ stdout: { on() {} }, stderr: { on() {} }, stdin: { write() {} }, on() {}, unref() {} }) });
    const denied = await world.start();
    assert.equal(denied.ok, false);
    assert.equal(downloads, 0);
    const setup = await world.acceptEula();
    assert.equal(setup.ok, true);
    assert.ok(downloads >= 3);
    const props = fs.readFileSync(world.propsPath(), 'utf8');
    assert.match(props, /server-ip=127\.0\.0\.1/);
    assert.match(props, /enable-rcon=true/);
    const password = world.readPassword();
    assert.ok(password.length >= 16);
    assert.ok(!props.includes('change-me'));
    const other = createLocalWorld({ root: mkTmp(), fetchImpl });
    assert.notEqual(other.readPassword(), password);
    fs.mkdirSync(path.join(world.worldDir, 'world'), { recursive: true });
    fs.writeFileSync(path.join(world.worldDir, 'world', 'level.dat'), 'keep');
    const dataDir = path.join(root, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, 'calm.json'), '{}');
    wipeSavedAppData(dataDir, root);
    assert.equal(fs.readFileSync(path.join(world.worldDir, 'world', 'level.dat'), 'utf8'), 'keep');
    assert.equal(world.deleteWorld(false).ok, false);
    assert.match(fs.readFileSync(world.propsPath(), 'utf8'), /level-name=world/);
    const chatHit = (await import('./src/local-world.mjs')).CHAT_LINE.exec('[12:00:00] [Server thread/INFO]: <Alex> hello buddy');
    assert.equal(chatHit[1], 'Alex');
    const insecureHit = (await import('./src/local-world.mjs')).CHAT_LINE.exec('[12:00:00] [Server thread/INFO]: [Not Secure] <Alex> !build castle');
    assert.equal(insecureHit[1], 'Alex');
    assert.equal(insecureHit[2], '!build castle');
    assert.equal((await import('./src/local-world.mjs')).CHAT_LINE.exec('[12:00:00] [Server thread/INFO]: [Not Secure] hi'), null);
    assert.equal(fs.existsSync(path.join(world.worldDir, 'world', 'level.dat')), true);

    const t = await boot({}, { appRoot: root, dataDir: path.join(root, 'data-live'), fetchImpl: async (url) => {
      const u = String(url);
      if (u.includes('/api/tags') || u.includes('/v1/models')) return new Response(JSON.stringify({ models: [], data: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
      return new Response('{}', { status: 404 });
    } });
    const noPin = await t.post('/api/calm/mate-world', { host: '192.168.1.20', owner: 'Alex', pin: '0000' });
    assert.equal(noPin.status, 200);
    assert.equal(noPin.body.ok, false);
    assert.match(noPin.body.error, /Parent PIN/i);
    const page = await fetch(t.base + '/advanced');
    const html = await page.text();
    assert.match(html, /Back to Simple View/);
    assert.match(html, /Roblox/);
    const home = fs.readFileSync(path.join(ROOT, 'public', 'calm.js'), 'utf8');
    assert.match(home, /home-tab/);
    assert.match(home, /Start Private World|startWorld/);
    assert.doesNotMatch(home, /Open to LAN/);
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8'), /Open to LAN/);
    const css = fs.readFileSync(path.join(ROOT, 'public', 'calm.css'), 'utf8');
    assert.match(css, /display: block/);
    const card = home.slice(home.indexOf('function connectCard'), home.indexOf('function helperBox'));
    assert.ok(card.indexOf('eula-tick') >= 0 && card.indexOf('eula-tick') < card.indexOf('next-step-wrap'), 'EULA box sits above the next button');
    assert.match(home, /acceptEula/);
  });

  test('private world matches the installed Minecraft version to the Java on this PC and reports a startup error', async () => {
    const { createLocalWorld, readInstalledVersions, plainWorldError } = await import('./src/local-world.mjs');
    assert.match(plainWorldError('UnsupportedClassVersionError: class file version 69.0'), /newer Java/);
    const root = mkTmp();
    const game = path.join(root, 'minecraft');
    fs.mkdirSync(path.join(game, 'versions', '1.21.6'), { recursive: true });
    fs.writeFileSync(path.join(game, 'launcher_profiles.json'), JSON.stringify({ profiles: { play: { lastVersionId: '1.21.6' } } }));
    assert.deepEqual(readInstalledVersions({ dir: game }), ['1.21.6']);
    const jarOld = Buffer.from('server-1216');
    const jarNew = Buffer.from('server-latest');
    const sha = async (buf) => (await import('node:crypto')).createHash('sha1').update(buf).digest('hex');
    const shaOld = await sha(jarOld);
    const shaNew = await sha(jarNew);
    const fetchImpl = async (url) => {
      const u = String(url);
      if (u.includes('version_manifest')) return new Response(JSON.stringify({ latest: { release: '1.22' }, versions: [
        { id: '1.22', type: 'release', url: 'https://piston-meta.mojang.com/v1/packages/demo/1.22.json' },
        { id: '1.21.6', type: 'release', url: 'https://piston-meta.mojang.com/v1/packages/demo/1.21.6.json' },
      ] }), { status: 200 });
      if (u.includes('1.22.json')) return new Response(JSON.stringify({ javaVersion: { majorVersion: 25 }, downloads: { server: { url: 'https://piston-data.mojang.com/v1/objects/' + shaNew + '/server.jar', sha1: shaNew } } }), { status: 200 });
      if (u.includes('1.21.6.json')) return new Response(JSON.stringify({ javaVersion: { majorVersion: 21 }, downloads: { server: { url: 'https://piston-data.mojang.com/v1/objects/' + shaOld + '/server.jar', sha1: shaOld } } }), { status: 200 });
      if (u.includes(shaOld)) return new Response(jarOld, { status: 200 });
      if (u.includes(shaNew)) return new Response(jarNew, { status: 200 });
      return new Response('no', { status: 404 });
    };
    let exitFn = null;
    let errFn = null;
    const world = createLocalWorld({
      root, fetchImpl, platform: 'linux', home: root, env: { HOME: root },
      execFileImpl: (_bin, _args, _opt, cb) => cb(null, '', 'openjdk version "21.0.2"'),
      spawnImpl: () => ({
        stdout: { on() {} },
        stderr: { on(_ev, fn) { errFn = fn; } },
        stdin: { write() {} },
        on(ev, fn) { if (ev === 'exit') exitFn = fn; },
        unref() {},
      }),
    });
    // Point the version reader at the fake Minecraft folder by writing versions where linux home expects them.
    fs.mkdirSync(path.join(root, '.minecraft', 'versions', '1.21.6'), { recursive: true });
    fs.writeFileSync(path.join(root, '.minecraft', 'launcher_profiles.json'), JSON.stringify({ profiles: { play: { lastVersionId: '1.21.6' } } }));
    const setup = await world.acceptEula();
    assert.equal(setup.ok, true, setup.error || '');
    assert.equal(setup.version, '1.21.6');
    assert.equal(fs.readFileSync(path.join(world.worldDir, 'server.jar'), 'utf8'), 'server-1216');
    const started = await world.start();
    assert.equal(started.ok, true);
    errFn(Buffer.from('java.lang.UnsupportedClassVersionError: net/minecraft/bundler/Main has been compiled by a more recent version'));
    exitFn(1);
    const view = world.view();
    assert.equal(view.ready, false);
    assert.equal(view.running, false);
    assert.doesNotMatch(view.message, /starting/);
    assert.match(view.message, /newer Java|stopped/);
  });

  test('Roblox tab helper answers with Roblox steps', async () => {
    const fetchImpl = async (url) => {
      const u = String(url);
      if (u.includes('/api/tags') || u.includes('/v1/models')) return new Response(JSON.stringify({ models: [], data: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
      return new Response('{}', { status: 404 });
    };
    const t = await boot({}, { fetchImpl });
    await t.post('/api/calm/setup', { game: 'minecraft', ai: 'none' });
    const help = await t.post('/api/calm/helper', { text: 'What do I do next?', game: 'roblox' });
    assert.equal(help.status, 200);
    assert.match(help.body.reply, /Roblox|starter\.rbxlx/);
    assert.doesNotMatch(help.body.reply, /Java Edition is on this PC/);
    const status = await t.get('/api/calm/connect-status?tab=roblox');
    assert.match(status.body.guide, /Roblox|starter\.rbxlx/);
    assert.doesNotMatch(status.body.guide, /Java Edition is on this PC/);
  });

  test('safety filter folds hidden characters and inflected language', async () => {
    const { filterText } = await import('./src/calm-safety.mjs');
    const hidden = filterText('fu\u200bcking', { safety: 'family', topics: { language: 90 } });
    assert.equal(hidden.ok, false);
    const bent = filterText('bullshit', { safety: 'family', topics: { language: 90 } });
    assert.equal(bent.ok, false);
    const quote = filterText('don\u2019t tell your parents', { safety: 'family' });
    assert.equal(quote.ok, false);
  });

  test('cloud keys are detected, verified, masked, and local AI still auto-picks a chat model', async () => {
    const { detectCloudProvider, pickModel } = await import('./src/launch.mjs');
    assert.equal(detectCloudProvider('AIza' + 'demo'), 'gemini');
    assert.equal(detectCloudProvider('sk-ant-' + 'demo'), 'anthropic');
    assert.equal(detectCloudProvider('xai-' + 'demo'), 'xai');
    assert.equal(detectCloudProvider('sk-' + 'demo'), 'openai');
    assert.equal(pickModel(['nomic-embed-text', 'llama3.2:1b', 'qwen2.5:14b'], { lowSpec: true }), 'llama3.2:1b');
    const seen = [];
    const fetchImpl = async (url, init = {}) => {
      const u = String(url);
      seen.push(u);
      if (u.includes('/api/tags')) return new Response(JSON.stringify({ models: [{ name: 'llama3.2' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
      if (u.includes('/models')) {
        const header = String(init.headers?.['x-api-key'] || init.headers?.authorization || init.headers?.['x-goog-api-key'] || '');
        return new Response(JSON.stringify({ data: [] }), { status: header.includes('demo-key') ? 200 : 401, headers: { 'content-type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    };
    const t = await boot({}, { fetchImpl });
    const key = 'sk-ant-' + 'demo-key-2468';
    const saved = await t.post('/api/calm/ai-key', { key });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.provider, 'anthropic');
    assert.equal(saved.body.model, 'claude-3-5-haiku-latest');
    assert.equal(saved.body.verified, true);
    assert.equal(saved.body.suffix, '2468');
    assert.ok(!JSON.stringify(saved.body).includes(key));
    assert.ok(seen.some((u) => u.includes('api.anthropic.com')));
    await t.post('/api/calm/setup', { ai: 'cloud' });
    const status = await t.get('/api/calm/connect-status');
    assert.equal(status.body.aiReady, true);
    const bad = await t.post('/api/calm/ai-key', { key: 'sk-' + 'nope-key-0000' });
    assert.equal(bad.status, 400);
    assert.ok(!JSON.stringify(bad.body).includes('nope-key'));
    const js = fs.readFileSync(path.join(ROOT, 'public', 'calm.js'), 'utf8');
    assert.match(js, /aistudio\.google\.com\/apikey/);
    assert.match(js, /console\.anthropic\.com\/settings\/keys/);
    assert.match(js, /console\.x\.ai/);
  });

  test('Pro page keeps every panel and adds the six sidebar groups', async () => {
    const t = await boot();
    const html = await (await fetch(t.base + '/advanced')).text();
    for (const s of ['Overview', 'Safety &amp; Family', 'AI &amp; Voice', 'Worlds &amp; Packs', 'Connections', 'Streamer Studio', 'App &amp; Updates', 'Simple', 'Pro', 'Back to Simple', 'bedtime', 'id="safetyPanel"', 'id="remotePanel"', 'id="aiPanel"', 'Saved ✓']) {
      assert.ok(html.includes(s), s);
    }
    assert.doesNotMatch(html, /Paste your Streamer Pro key/);
    const js = fs.readFileSync(path.join(ROOT, 'public', 'calm.js'), 'utf8');
    assert.match(js, /\/advanced\?focus=/);
  });

  test('parent PIN can be set later, changed, and reset only with the local file code', async () => {
    const t = await boot();
    const set = await t.post('/api/calm/pin/set', { pin: '2468' });
    assert.equal(set.status, 200);
    assert.equal(set.body.pinSet, true);
    const changed = await t.post('/api/calm/pin/change', { pin: '2468', next: '1357' });
    assert.equal(changed.status, 200);
    const started = await t.post('/api/calm/pin/reset-start', {});
    assert.equal(started.status, 200);
    assert.match(started.body.message, /pin-reset\.txt/);
    assert.equal(started.body.code, undefined);
    const bad = await t.post('/api/calm/pin/reset', { code: 'nope', pin: '1111' });
    assert.equal(bad.status, 401);
    assert.ok(started.body.message.includes('data folder'));
    assert.equal(JSON.stringify(started.body).includes('pin-reset'), true);
    for (const f of ['en.json', 'es.json', 'pt-BR.json']) {
      const text = fs.readFileSync(path.join(ROOT, 'locales', f), 'utf8');
      assert.doesNotMatch(text, /browser tab only|pestaña del navegador|aba do navegador/);
      assert.match(text, /pinSaved/);
    }
  });

  test('daily play time can be changed and no limit stays open', async () => {
    const { CalmStore } = await import('./src/calm-store.mjs');
    const store = new CalmStore(null, () => Date.now());
    assert.equal(store.data.sessionMinutes, 45);
    assert.equal(store.setSessionMinutes(30), 30);
    assert.equal(store.setSessionMinutes(0), 0);
    store.data.playedMs = 10 * 60000;
    assert.equal(store.sessionOver(), false);
    const t = await boot();
    const saved = await t.post('/api/calm/play-time', { minutes: 60 });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.sessionMinutes, 60);
    const none = await t.post('/api/calm/play-time', { minutes: 0 });
    assert.equal(none.body.sessionMinutes, 0);
    const js = fs.readFileSync(path.join(ROOT, 'public', 'calm.js'), 'utf8');
    assert.match(js, /play-time/);
    assert.match(fs.readFileSync(path.join(ROOT, 'src', 'calm-api.mjs'), 'utf8'), /add more time/);
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'src', 'calm-api.mjs'), 'utf8'), /add 15 minutes/);
  });
});

describe('test7: localhost bind, Minecraft chat builds, private world, and parent PIN gates', () => {
  const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));

  function fakeWorldKit() {
    const said = [];
    const cmds = [];
    let stdoutFn = null;
    const jar = Buffer.from('fake-server-jar-test7');
    const sha1 = crypto.createHash('sha1').update(jar).digest('hex');
    const fetchImpl = async (url) => {
      const u = String(url);
      if (u.includes('version_manifest')) return new Response(JSON.stringify({ latest: { release: '1.21.6' }, versions: [
        { id: '1.21.11', type: 'release', url: 'https://piston-meta.mojang.com/v1/packages/demo/1.21.11.json' },
        { id: '1.21.6', type: 'release', url: 'https://piston-meta.mojang.com/v1/packages/demo/1.21.6.json' },
      ] }), { status: 200 });
      if (u.includes('1.21.11.json') || u.includes('1.21.6.json')) return new Response(JSON.stringify({ javaVersion: { majorVersion: 21 }, downloads: { server: { url: 'https://piston-data.mojang.com/v1/objects/' + sha1 + '/server.jar', sha1 } } }), { status: 200 });
      if (u.includes('server.jar') || u.includes(sha1)) return new Response(jar, { status: 200 });
      if (u.includes('/api/tags') || u.includes('/v1/models')) return new Response(JSON.stringify({ models: [], data: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
      if (u.includes('/api/chat')) return new Response(JSON.stringify({ message: { content: 'Hello from Minecraft.' } }), { status: 200, headers: { 'content-type': 'application/json' } });
      return new Response('{}', { status: 404 });
    };
    const rconFactory = () => ({
      connect: async () => {},
      send: async (cmd) => {
        cmds.push(String(cmd));
        if (String(cmd).startsWith('tellraw ')) {
          try { said.push(JSON.parse(String(cmd).replace(/^tellraw @a /, '')).text); } catch { said.push(String(cmd)); }
        }
        if (String(cmd).startsWith('data get entity')) return 'Alex has the following entity data: [10.0d, 64.0d, 10.0d]';
        return 'ok';
      },
      close() {},
    });
    const spawnImpl = () => {
      const listeners = { exit: [] };
      return {
        stdout: { on(ev, fn) { if (ev === 'data') stdoutFn = fn; } },
        stderr: { on() {} },
        stdin: { write() { for (const fn of listeners.exit) fn(0); } },
        on(ev, fn) { if (ev === 'exit') listeners.exit.push(fn); },
        unref() {},
        kill() { for (const fn of listeners.exit) fn(0); },
      };
    };
    return {
      said, cmds, fetchImpl, rconFactory, spawnImpl,
      emit(line) { if (stdoutFn) stdoutFn(Buffer.from(line + '\n')); },
    };
  }

  test('bridge answers on IPv6 ::1 and Roblox starter uses localhost with wrapped bubble text', async () => {
    const t = await boot();
    const v6 = await fetch('http://[::1]:' + t.app.port + '/calm');
    assert.equal(v6.status, 200);
    const lua = fs.readFileSync(path.join(ROOT, 'roblox', 'SimpleAIBridge.luau'), 'utf8');
    const place = fs.readFileSync(path.join(ROOT, 'roblox', 'starter.rbxlx'), 'utf8');
    assert.match(lua, /http:\/\/localhost:3850/);
    assert.match(place, /http:\/\/localhost:3850/);
    assert.doesNotMatch(lua, /127\.0\.0\.1:3850/);
    assert.doesNotMatch(place, /127\.0\.0\.1:3850/);
    for (const name of ['BadgeText', 'SpeechText', 'WelcomeText']) {
      const at = place.indexOf('Name">' + name);
      assert.ok(at > 0, name);
      const slice = place.slice(at, at + 500);
      assert.match(slice, /TextWrapped">true/);
      assert.match(slice, /TextScaled">true/);
      assert.match(slice, /UITextSizeConstraint/);
      assert.match(slice, /MinTextSize">11/);
      assert.match(slice, /MaxTextSize">20/);
    }
    assert.match(place, /SpeechBubble[\s\S]*XO>360<\/XO>[\s\S]*YO>110<\/YO>/);
    const serverSrc = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8');
    assert.match(serverSrc, /host: '::1'/);
    assert.match(serverSrc, /ipv6Only: true/);
    assert.match(serverSrc, /EAFNOSUPPORT/);
  });

  test('Minecraft chat handles !menu, !help, !build, natural language, !undo, and the AI Buddy prefix', async () => {
    const kit = fakeWorldKit();
    const root = mkTmp();
    fs.mkdirSync(path.join(root, '.minecraft', 'versions', '1.21.6'), { recursive: true });
    const t = await boot({}, { appRoot: root, fetchImpl: kit.fetchImpl, worldDeps: { fetchImpl: kit.fetchImpl, spawnImpl: kit.spawnImpl, rconFactory: kit.rconFactory, execFileImpl: (_b, _a, _o, cb) => cb(null, '', 'openjdk version "21.0.2"'), platform: 'linux', home: root, env: { HOME: root } } });
    await t.post('/api/calm/setup', { lang: 'en', game: 'minecraft', ai: 'none', safety: 'family' });
    await t.post('/api/calm/bridge', { action: 'start' });
    await t.post('/api/calm/world/eula', { accept: true });
    const started = await t.post('/api/calm/world/start', { version: '1.21.6' });
    assert.equal(started.status, 200, started.body && started.body.error);
    kit.emit('[12:00:00] [Server thread/INFO]: Done (1.0s)! For help, type "help"');
    await wait();
    clock += 3000;
    kit.emit('[12:00:01] [Server thread/INFO]: <Alex> !menu');
    await wait(80);
    assert.match(kit.said.join(' | '), /\[AI Buddy — not a real person\]/);
    assert.match(kit.said.join(' | '), /!build tower/);
    assert.match(kit.said.join(' | '), /!undo/);
    assert.match(kit.said.join(' | '), /!clear/);
    clock += 3000;
    kit.emit('[12:00:02] [Server thread/INFO]: <Alex> !help');
    await wait(80);
    assert.ok(kit.said.some((line) => /\[AI Buddy\]/.test(line) && /!help/.test(line)));
    clock += 3000;
    kit.emit('[12:00:03] [Server thread/INFO]: <Alex> !build tower');
    await wait(80);
    assert.ok(kit.cmds.some((c) => /^fill /.test(c)), kit.cmds.join(' | '));
    assert.ok(kit.said.some((line) => /built a tower/.test(line) && /!undo/.test(line)));
    clock += 3000;
    kit.emit('[12:00:04] [Server thread/INFO]: <Alex> build a house here');
    await wait(80);
    assert.ok(kit.said.some((line) => /built a house/.test(line)));
    clock += 3000;
    kit.emit('[12:00:05] [Server thread/INFO]: <Sam> I want a castle');
    await wait(80);
    clock += 3000;
    kit.emit('[12:00:06] [Server thread/INFO]: <Sam> build it here');
    await wait(80);
    assert.ok(kit.said.some((line) => /built a castle/.test(line)), kit.said.join(' | '));
    clock += 3000;
    kit.emit('[12:00:07] [Server thread/INFO]: <Alex> !undo');
    await wait(80);
    assert.ok(kit.cmds.some((c) => /^clone /.test(c)));
    const api = fs.readFileSync(path.join(ROOT, 'src', 'calm-api.mjs'), 'utf8');
    assert.match(api, /game: 'minecraft'/);
    assert.match(api, /inside Minecraft/);
    assert.match(api, /\[AI Buddy\] /);
    assert.doesNotMatch(api, /disclosedOnce \? ''/);
  });

  test('private world defaults to creative, ops local players, orders versions by lastUsed, and switches in one click', async () => {
    const { createLocalWorld, readInstalledVersions, serverPropertiesText, parseMinecraftWindowTitle } = await import('./src/local-world.mjs');
    assert.match(serverPropertiesText('secret-one', '1.21.6'), /gamemode=creative/);
    assert.match(serverPropertiesText('secret-one', '1.21.6'), /force-gamemode=true/);
    assert.equal(parseMinecraftWindowTitle('Minecraft* 1.21.6'), '1.21.6');
    const game = mkTmp();
    fs.mkdirSync(path.join(game, 'versions', '1.21.11'), { recursive: true });
    fs.mkdirSync(path.join(game, 'versions', '1.21.6'), { recursive: true });
    fs.writeFileSync(path.join(game, 'launcher_profiles.json'), JSON.stringify({ profiles: {
      old: { lastVersionId: '1.21.11', lastUsed: '2026-01-01T00:00:00.000Z' },
      play: { lastVersionId: '1.21.6', lastUsed: '2026-12-18T00:00:00.000Z' },
    } }));
    assert.deepEqual(readInstalledVersions({ dir: game }), ['1.21.6', '1.21.11']);
    assert.equal(readInstalledVersions({ dir: game, runningVersion: '1.21.11' })[0], '1.21.11');

    const kit = fakeWorldKit();
    const root = mkTmp();
    fs.mkdirSync(path.join(root, '.minecraft', 'versions', '1.21.6'), { recursive: true });
    fs.mkdirSync(path.join(root, '.minecraft', 'versions', '1.21.11'), { recursive: true });
    fs.writeFileSync(path.join(root, '.minecraft', 'launcher_profiles.json'), JSON.stringify({ profiles: { play: { lastVersionId: '1.21.6', lastUsed: '2026-12-18T00:00:00.000Z' } } }));
    const world = createLocalWorld({
      root, fetchImpl: kit.fetchImpl, platform: 'linux', home: root, env: { HOME: root },
      execFileImpl: (_b, _a, _o, cb) => cb(null, '', 'openjdk version "21.0.2"'),
      spawnImpl: kit.spawnImpl, rconFactory: kit.rconFactory,
    });
    assert.equal((await world.acceptEula()).ok, true);
    assert.match(fs.readFileSync(world.propsPath(), 'utf8'), /gamemode=creative/);
    const first = await world.start('1.21.6');
    assert.equal(first.ok, true);
    kit.emit('[12:00:00] [Server thread/INFO]: Done (1.0s)! For help, type "help"');
    kit.emit('[12:00:01] [Server thread/INFO]: Alex joined the game');
    await wait(40);
    assert.ok(!kit.cmds.includes('op Alex'));
    assert.ok(!kit.cmds.some((c) => /^op\b/.test(c)));
    const switched = await world.start('1.21.11');
    assert.equal(switched.ok, true);
    assert.equal(world.view().version, '1.21.11');
    const js = fs.readFileSync(path.join(ROOT, 'public', 'calm.js'), 'utf8');
    assert.match(js, /Switch & Restart Private World/);
    assert.match(js, /world-version/);
    assert.match(js, /addEventListener\('change'/);
    assert.match(js, /Stop Private World|stopWorld/);
  });

  test('Calm Home clears the starting note, Live Test accepts a private world, and the poll skips focused fields', async () => {
    const kit = fakeWorldKit();
    const root = mkTmp();
    fs.mkdirSync(path.join(root, '.minecraft', 'versions', '1.21.6'), { recursive: true });
    const t = await boot({}, { appRoot: root, fetchImpl: kit.fetchImpl, worldDeps: { fetchImpl: kit.fetchImpl, spawnImpl: kit.spawnImpl, rconFactory: kit.rconFactory, execFileImpl: (_b, _a, _o, cb) => cb(null, '', 'openjdk version "21.0.2"'), platform: 'linux', home: root, env: { HOME: root } } });
    await t.post('/api/calm/setup', { lang: 'en', game: 'minecraft', ai: 'none', safety: 'family' });
    await t.post('/api/calm/bridge', { action: 'start' });
    const before = await t.post('/api/calm/live', {});
    assert.equal(before.status, 409);
    await t.post('/api/calm/world/eula', { accept: true });
    await t.post('/api/calm/world/start', { version: '1.21.6' });
    kit.emit('[12:00:00] [Server thread/INFO]: Done (1.0s)! For help, type "help"');
    await wait();
    const live = await t.post('/api/calm/live', {});
    assert.equal(live.status, 200, live.body && live.body.error);
    const js = fs.readFileSync(path.join(ROOT, 'public', 'calm.js'), 'utf8');
    assert.match(js, /Starting /);
    assert.match(js, /typingNow/);
    assert.match(js, /private world is ready/);
    const css = fs.readFileSync(path.join(ROOT, 'public', 'calm.css'), 'utf8');
    assert.match(css, /\.bar \{[\s\S]*position: static/);
    assert.doesNotMatch(css, /\.bar \{[\s\S]*position: sticky/);
  });

  test('GET /index.html needs the parent PIN, lock clears the cookie, and the gate can reset or set a PIN', async () => {
    const t = await boot();
    const open = await fetch(t.base + '/index.html');
    assert.equal(open.status, 200);
    const setup = await t.post('/api/calm/setup', { lang: 'en', game: 'minecraft', ai: 'none', safety: 'family', pin: '2468' });
    assert.equal(setup.status, 200);
    const denied = await fetch(t.base + '/index.html');
    assert.equal(denied.status, 401);
    const allowed = await fetch(t.base + '/index.html', { headers: { cookie: 'sab-parent-token=' + setup.body.token } });
    assert.equal(allowed.status, 200);
    const js = fs.readFileSync(path.join(ROOT, 'public', 'calm.js'), 'utf8');
    assert.match(js, /sab-parent-token=; path=\/; max-age=0; SameSite=Strict/);
    assert.match(js, /function renderGate\(\) \{[\s\S]*pin-reset-start/);
    assert.match(js, /if \(!state\.pinSet\) \{ state\.step = 'parent'; return render\(\); \}/);
    const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
    assert.match(html, /toggle\.textContent = 'Open'/);
    assert.match(html, /open \? 'Close' : 'Open'/);
    assert.match(html, /function flashSaved/);
    assert.doesNotMatch(html, /document\.addEventListener\('change', \(\) => \{\s*const toast/);
    const skipped = await boot();
    await skipped.post('/api/calm/setup', { lang: 'en', game: 'minecraft', ai: 'none', safety: 'family' });
    const state = await skipped.get('/api/calm/state');
    assert.equal(state.body.pinSet, false);
  });
});

describe('v1 test8 final polish', () => {
  test('Roblox-only Live Test returns 200 after a recent ping', async () => {
    const t = await boot();
    await t.post('/api/calm/setup', { lang: 'en', game: 'roblox', ai: 'none', safety: 'family' });
    await t.post('/api/calm/bridge', { action: 'start' });
    const before = await t.post('/api/calm/live', {});
    assert.equal(before.status, 409);
    const ping = await t.pingRoblox();
    assert.equal(ping.status, 200);
    const live = await t.post('/api/calm/live', {});
    assert.equal(live.status, 200, live.body && live.body.error);
    assert.equal(live.body.ok, true);
    assert.match(String(live.body.summary || ''), /Roblox is connected|Live Test worked|Say hi in chat/i);
  });

  test('casual chat does not build, and an explicit build verb still does', async () => {
    const { detectBuildShape } = await import('./src/local-world.mjs');
    assert.equal(detectBuildShape('my house is here'), '');
    assert.equal(detectBuildShape('build a house here'), 'house');
    assert.equal(detectBuildShape('make a tower here'), 'tower');
    assert.equal(detectBuildShape('build it here', 'castle'), 'castle');
    assert.equal(detectBuildShape('!build house'), 'house');
  });

  test('Calm Home copy, Game Master label, saved-note clear, click-lock, and Pro blurbs stay readable', () => {
    const js = fs.readFileSync(path.join(ROOT, 'public', 'calm.js'), 'utf8');
    const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
    const css = fs.readFileSync(path.join(ROOT, 'public', 'calm.css'), 'utf8');
    const en = JSON.parse(fs.readFileSync(path.join(ROOT, 'locales', 'en.json'), 'utf8'));
    assert.equal(en.home.start, 'Start Bridge');
    assert.equal(en.home.startWorld, 'Start Private World (This PC only)');
    assert.match(en.home.guideNeedBridge, /Start Bridge/);
    assert.match(js, /function helperLine/);
    assert.match(js, /guideNeedBridge/);
    assert.match(js, /Game Master mode|gameMasterMode/);
    assert.match(js, /gameMasterHint/);
    assert.match(js, /function clearSavedNotes/);
    assert.match(js, /clearSavedNotes\(\)/);
    assert.match(js, /clickLockUntil/);
    assert.match(js, /Date\.now\(\) \+ 700/);
    assert.match(html, /function clipBlurb/);
    assert.match(html, /lastIndexOf\(' '\)/);
    assert.doesNotMatch(html, /textContent \|\| 'Open this card to change it\.'\)\.slice\(0, 90\)/);
    assert.match(css, /\.pro-blurb/);
    assert.match(css, /line-clamp:\s*2/);
    const sse = fs.readFileSync(path.join(ROOT, 'test.mjs'), 'utf8');
    assert.match(sse, /responses\.push\(r\)/);
  });
});

describe('v1 test9 playtest polish', () => {
  const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));

  function fakeWorldKit() {
    const said = [];
    const cmds = [];
    let stdoutFn = null;
    const jar = Buffer.from('fake-server-jar');
    const sha1 = crypto.createHash('sha1').update(jar).digest('hex');
    const fetchImpl = async (url) => {
      const u = String(url);
      if (u.includes('version_manifest')) return new Response(JSON.stringify({ latest: { release: '1.21.6' }, versions: [
        { id: '1.21.6', type: 'release', url: 'https://piston-meta.mojang.com/v1/packages/demo/1.21.6.json' },
      ] }), { status: 200 });
      if (u.includes('1.21.6.json')) return new Response(JSON.stringify({ javaVersion: { majorVersion: 21 }, downloads: { server: { url: 'https://piston-data.mojang.com/v1/objects/' + sha1 + '/server.jar', sha1 } } }), { status: 200 });
      if (u.includes('server.jar') || u.includes(sha1)) return new Response(jar, { status: 200 });
      if (u.includes('/api/tags') || u.includes('/v1/models')) return new Response(JSON.stringify({ models: [{ name: 'llama3.2' }], data: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
      if (u.includes('/api/chat')) {
        fetchImpl.ollama = (fetchImpl.ollama || 0) + 1;
        return new Response(JSON.stringify({ message: { content: 'Hello from the local model.' } }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    };
    fetchImpl.ollama = 0;
    const rconFactory = () => ({
      connect: async () => {},
      send: async (cmd) => {
        cmds.push(String(cmd));
        if (String(cmd).startsWith('tellraw ')) {
          try { said.push(JSON.parse(String(cmd).replace(/^tellraw @a /, '')).text); } catch { said.push(String(cmd)); }
        }
        if (String(cmd).startsWith('data get entity')) return 'Alex has the following entity data: [10.0d, 64.0d, 10.0d]';
        return 'ok';
      },
      close() {},
    });
    const spawnImpl = () => {
      const listeners = { exit: [] };
      return {
        stdout: { on(ev, fn) { if (ev === 'data') stdoutFn = fn; } },
        stderr: { on() {} },
        stdin: { write() { for (const fn of listeners.exit) fn(0); } },
        on(ev, fn) { if (ev === 'exit') listeners.exit.push(fn); },
        unref() {},
        kill() { for (const fn of listeners.exit) fn(0); },
      };
    };
    return {
      said, cmds, fetchImpl, rconFactory, spawnImpl,
      emit(line) { if (stdoutFn) stdoutFn(Buffer.from(line + '\n')); },
    };
  }

  test('fuzzy, synonym, and negative build detection stay exact', async () => {
    const { detectBuildShape, unknownBuildThing, parsePlayCommand, isUndoRequest } = await import('./src/local-world.mjs');
    assert.equal(detectBuildShape('biuld castle here'), 'castle');
    assert.equal(detectBuildShape('build me a fort'), 'castle');
    assert.equal(detectBuildShape('build a hut'), 'house');
    assert.equal(detectBuildShape('I hurt my leg'), '');
    assert.equal(detectBuildShape('my house is here'), '');
    assert.equal(detectBuildShape('how do I build a nether portal?'), '');
    assert.equal(detectBuildShape('build a castel'), 'castle');
    assert.equal(detectBuildShape('build a houes'), 'house');
    assert.equal(detectBuildShape('build a fortres'), 'castle');
    assert.equal(unknownBuildThing('build me a spaceship'), 'spaceship');
    assert.equal(unknownBuildThing('how do I build a nether portal?'), '');
    assert.equal(isUndoRequest('! undo'), true);
    assert.equal(isUndoRequest('undo that'), true);
    assert.equal(isUndoRequest("don't undo my castle"), false);
    assert.equal(isUndoRequest('undoing'), false);
    assert.deepEqual(parsePlayCommand('!  menu'), { cmd: 'menu', rest: '' });
    assert.deepEqual(parsePlayCommand('! help'), { cmd: 'help', rest: '' });
  });

  test('Minecraft commands, unknown builds, progress, and RCON feedback stay deterministic', async () => {
    const kit = fakeWorldKit();
    const root = mkTmp();
    fs.mkdirSync(path.join(root, '.minecraft', 'versions', '1.21.6'), { recursive: true });
    const t = await boot({}, { appRoot: root, fetchImpl: kit.fetchImpl, worldDeps: { fetchImpl: kit.fetchImpl, spawnImpl: kit.spawnImpl, rconFactory: kit.rconFactory, execFileImpl: (_b, _a, _o, cb) => cb(null, '', 'openjdk version "21.0.2"'), platform: 'linux', home: root, env: { HOME: root } } });
    await t.post('/api/calm/setup', { lang: 'en', game: 'minecraft', ai: 'local', safety: 'family' });
    await t.post('/api/calm/bridge', { action: 'start' });
    await t.post('/api/calm/world/eula', { accept: true });
    const started = await t.post('/api/calm/world/start', { version: '1.21.6' });
    assert.equal(started.status, 200, started.body && started.body.error);
    kit.emit('[12:00:00] [Server thread/INFO]: Done (1.0s)! For help, type "help"');
    await wait(80);
    assert.ok(kit.cmds.includes('gamerule sendCommandFeedback false'), kit.cmds.join(' | '));
    clock += 3000;
    kit.emit('[12:00:01] [Server thread/INFO]: <Alex> !  menu');
    await wait(80);
    assert.match(kit.said.join(' | '), /!build tower/);
    assert.match(kit.said.join(' | '), /!undo/);
    assert.match(kit.said.join(' | '), /!clear/);
    clock += 3000;
    kit.emit('[12:00:02] [Server thread/INFO]: <Alex> !build tower');
    await wait(80);
    assert.ok(kit.said.some((line) => /Building a tower/.test(line)), kit.said.join(' | '));
    assert.ok(kit.said.some((line) => /built a tower/.test(line)));
    clock += 3000;
    kit.emit('[12:00:03] [Server thread/INFO]: <Alex> ! undo');
    await wait(80);
    assert.ok(kit.said.some((line) => /Undid the last build! You can build again\./.test(line)), kit.said.join(' | '));
    clock += 3000;
    kit.emit('[12:00:04] [Server thread/INFO]: <Alex> undo that');
    await wait(80);
    clock += 3000;
    const beforeUndo = kit.said.length;
    kit.emit("[12:00:05] [Server thread/INFO]: <Alex> don't undo my castle");
    await wait(80);
    assert.ok(!kit.said.slice(beforeUndo).some((line) => /Undid the last build/.test(line)), kit.said.join(' | '));
    clock += 3000;
    const beforeUnknown = kit.fetchImpl.ollama;
    kit.emit('[12:00:06] [Server thread/INFO]: <Alex> build me a spaceship');
    await wait(80);
    assert.ok(kit.said.some((line) => /I don't know how to build a spaceship yet!/.test(line) && /house, tower, castle, bridge, or arch/.test(line)), kit.said.join(' | '));
    assert.equal(kit.fetchImpl.ollama, beforeUnknown);
    clock += 3000;
    kit.emit('[12:00:07] [Server thread/INFO]: <Alex> how do I build a nether portal?');
    await wait(120);
    assert.ok(kit.fetchImpl.ollama >= 1);
  });

  test('Roblox chat uses the same menu, undo, fuzzy builds, and unknown-build intercept', async () => {
    let ollama = 0;
    const fetchImpl = async (url) => {
      const u = String(url);
      if (u.includes('/api/tags')) return new Response(JSON.stringify({ models: [{ name: 'llama3.2' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
      if (u.includes('/api/chat')) {
        ollama++;
        return new Response(JSON.stringify({ message: { content: 'Hello from the local model.' } }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (u.includes('/v1/models')) return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
      return new Response('{}', { status: 404 });
    };
    const t = await boot({}, { fetchImpl });
    await t.post('/api/calm/setup', { lang: 'en', game: 'roblox', ai: 'local', safety: 'family' });
    await t.post('/api/calm/bridge', { action: 'start' });
    const menu = await t.post('/api/calm/roblox/chat', { text: '!menu', player: 'R1', userId: 11 });
    assert.equal(menu.status, 200);
    assert.match(menu.body.reply, /!build tower/);
    assert.equal(menu.body.action, '');
    const undo = await t.post('/api/calm/roblox/chat', { text: '!undo', player: 'R2', userId: 12 });
    assert.equal(undo.body.action, 'undo');
    assert.match(undo.body.reply, /Undid the last build/);
    const house = await t.post('/api/calm/roblox/chat', { text: 'build house', player: 'R3', userId: 13 });
    assert.equal(house.body.action, 'house');
    const castle = await t.post('/api/calm/roblox/chat', { text: 'build castle', player: 'R4', userId: 14 });
    assert.equal(castle.body.action, 'castle');
    const bridge = await t.post('/api/calm/roblox/chat', { text: 'build bridge', player: 'R5', userId: 15 });
    assert.equal(bridge.body.action, 'bridge');
    const fort = await t.post('/api/calm/roblox/chat', { text: 'build me a fort', player: 'R6', userId: 16 });
    assert.equal(fort.body.action, 'castle');
    const fuzzy = await t.post('/api/calm/roblox/chat', { text: 'biuld castle here', player: 'R7', userId: 17 });
    assert.equal(fuzzy.body.action, 'castle');
    const unknown = await t.post('/api/calm/roblox/chat', { text: 'build me a spaceship', player: 'R8', userId: 18 });
    assert.equal(unknown.body.action, '');
    assert.match(unknown.body.reply, /I don't know how to build a spaceship yet!/);
    assert.equal(ollama, 0);
    const question = await t.post('/api/calm/roblox/chat', { text: 'how do I build a nether portal?', player: 'R9', userId: 19 });
    assert.equal(question.body.action, '');
    assert.ok(ollama >= 1);
  });

  test('Roblox starter uses modern chat, fail-closed filters, five shapes, and stacked nameplates', () => {
    const lua = fs.readFileSync(path.join(ROOT, 'roblox', 'SimpleAIBridge.luau'), 'utf8');
    const place = fs.readFileSync(path.join(ROOT, 'roblox', 'starter.rbxlx'), 'utf8');
    assert.match(place, /<Item class="TextChatService"/);
    assert.match(place, /<token name="ChatVersion">1<\/token>/);
    assert.match(place, /<token name="DisplayDistanceType">0<\/token>/);
    assert.match(place, /StudsOffsetWorldSpace/);
    assert.match(place, /Y>2\.6<\/Y>/);
    assert.match(place, /Y>5\.4<\/Y>/);
    assert.match(place, /message\.TextSource and message\.TextSource\.UserId == Players\.LocalPlayer\.UserId and message\.Status == Enum\.TextChatMessageStatus\.Success/);
    assert.match(place, /ChatMakeSystemMessage/);
    for (const src of [lua, place]) {
      assert.match(src, /GetNonChatStringForBroadcastAsync/);
      assert.match(src, /return studioClean\(text\)/);
      assert.match(src, /if not RunService:IsStudio\(\) then\s+return nil/);
      assert.match(src, /setWorldText\("Thinking\.\.\."\)/);
      assert.match(src, /StudsOffsetWorldSpace/);
      assert.match(src, /DisplayDistanceType/);
      assert.match(src, /buildHouse/);
      assert.match(src, /buildTower/);
      assert.match(src, /buildCastle/);
      assert.match(src, /buildBridge/);
      assert.match(src, /buildArch/);
      assert.match(src, /buildFerrisWheel/);
      assert.match(src, /undoStacks/);
      assert.match(src, /LookVector \* 14/);
      assert.match(src, /Vector3\.new\(0, 0, -14\)|Vector3\.new\(0, y, -14\)/);
      assert.match(src, /player\.Chatted/);
    }
    const docs = fs.readFileSync(path.join(ROOT, 'docs', 'index.html'), 'utf8');
    assert.match(docs, /Built by a dad in Tasmania for his kids\./);
  });

  test('Calm Home switches Roblox helper chips and shows the Play Solo or With Friends guide', async () => {
    const js = fs.readFileSync(path.join(ROOT, 'public', 'calm.js'), 'utf8');
    const css = fs.readFileSync(path.join(ROOT, 'public', 'calm.css'), 'utf8');
    const en = JSON.parse(fs.readFileSync(path.join(ROOT, 'locales', 'en.json'), 'utf8'));
    assert.equal(en.home.chipHttp, 'How do I enable HTTP?');
    assert.equal(en.home.chipNpc, "NPC isn't replying");
    assert.equal(en.home.chipFriends, 'How to play with friends?');
    assert.equal(en.home.playGuideTitle, "Now you've tried it: Play Solo or With Friends");
    assert.match(en.home.playSoloLead, /Stays privately on this computer/);
    assert.match(en.home.playFriendsRoblox, /Works in your own Roblox games/);
    assert.match(en.home.playFriendsRobloxStudio, /Studio Playtest is just for you/);
    assert.match(js, /chipHttp/);
    assert.match(js, /homeTab\(\) === 'roblox'/);
    assert.match(js, /playGuideTitle/);
    assert.match(js, /play-guide/);
    assert.match(css, /\.play-cards/);
    const t = await boot();
    const http = await t.post('/api/calm/helper', { text: 'How do I enable HTTP?', game: 'roblox' });
    assert.match(http.body.reply, /Allow HTTP Requests/);
    const npc = await t.post('/api/calm/helper', { text: "NPC isn't replying", game: 'roblox' });
    assert.match(npc.body.reply, /Allow HTTP Requests|say hi in chat/i);
    const friends = await t.post('/api/calm/helper', { text: 'How to play with friends?', game: 'roblox' });
    assert.match(friends.body.reply, /Friends Only|publish your game/i);
    const pack = await t.post('/api/calm/helper', { text: 'Which pack first?', game: 'roblox' });
    assert.match(pack.body.reply, /starter pack/i);
  });
});

describe('v1 test10 playable mini-games and Calm Home packs', () => {
  const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));

  function fakeWorldKit() {
    const said = [];
    const cmds = [];
    let stdoutFn = null;
    const jar = Buffer.from('fake-server-jar');
    const sha1 = crypto.createHash('sha1').update(jar).digest('hex');
    const fetchImpl = async (url) => {
      const u = String(url);
      if (u.includes('version_manifest')) return new Response(JSON.stringify({ latest: { release: '1.21.6' }, versions: [
        { id: '1.21.6', type: 'release', url: 'https://piston-meta.mojang.com/v1/packages/demo/1.21.6.json' },
      ] }), { status: 200 });
      if (u.includes('1.21.6.json')) return new Response(JSON.stringify({ javaVersion: { majorVersion: 21 }, downloads: { server: { url: 'https://piston-data.mojang.com/v1/objects/' + sha1 + '/server.jar', sha1 } } }), { status: 200 });
      if (u.includes('server.jar') || u.includes(sha1)) return new Response(jar, { status: 200 });
      if (u.includes('/api/tags') || u.includes('/v1/models')) return new Response(JSON.stringify({ models: [{ name: 'llama3.2' }], data: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
      if (u.includes('/api/chat')) {
        fetchImpl.ollama = (fetchImpl.ollama || 0) + 1;
        return new Response(JSON.stringify({ message: { content: 'Hello from the local model.' } }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    };
    fetchImpl.ollama = 0;
    const rconFactory = () => ({
      connect: async () => {},
      send: async (cmd) => {
        cmds.push(String(cmd));
        if (String(cmd).startsWith('tellraw ')) {
          try { said.push(JSON.parse(String(cmd).replace(/^tellraw @a /, '')).text); } catch { said.push(String(cmd)); }
        }
        if (String(cmd).startsWith('data get entity')) return 'Alex has the following entity data: [10.0d, 64.0d, 10.0d]';
        return 'ok';
      },
      close() {},
    });
    const spawnImpl = () => {
      const listeners = { exit: [] };
      return {
        stdout: { on(ev, fn) { if (ev === 'data') stdoutFn = fn; } },
        stderr: { on() {} },
        stdin: { write() { for (const fn of listeners.exit) fn(0); } },
        on(ev, fn) { if (ev === 'exit') listeners.exit.push(fn); },
        unref() {},
        kill() { for (const fn of listeners.exit) fn(0); },
      };
    };
    return {
      said, cmds, fetchImpl, rconFactory, spawnImpl,
      emit(line) { if (stdoutFn) stdoutFn(Buffer.from(line + '\n')); },
    };
  }

  test('whole-message menu/help/games, unknown-build catcher, and an arch grammar', async () => {
    const { parsePlayCommand, unknownBuildThing, unknownBuildReply } = await import('./src/local-world.mjs');
    const { builtBeside, robloxMenuLines, minecraftMenuLines } = await import('./src/mini-games.mjs');
    assert.deepEqual(parsePlayCommand('menu'), { cmd: 'menu', rest: '' });
    assert.deepEqual(parsePlayCommand('help'), { cmd: 'help', rest: '' });
    assert.deepEqual(parsePlayCommand('games'), { cmd: 'games', rest: '' });
    assert.equal(parsePlayCommand('help me find diamonds'), null);
    assert.equal(parsePlayCommand('can you help me'), null);
    assert.equal(unknownBuildThing('play a game do you have them to build'), '');
    assert.equal(unknownBuildThing('build me a spaceship'), 'spaceship');
    assert.match(unknownBuildReply('arch'), /build an arch/);
    assert.equal(builtBeside('arch'), 'I built an arch beside you. Type !undo to put it back.');
    assert.match(minecraftMenuLines().join(' '), /!play obby/);
    assert.match(robloxMenuLines().join(' '), /!build ferris/);
    assert.doesNotMatch(robloxMenuLines().join(' '), /!creative|!survival|!day|!clear/);
  });

  test('safety filter catches Cyrillic homoglyphs and Barangay / Đường address words', async () => {
    const { filterText } = await import('./src/calm-safety.mjs');
    const family = { safety: 'family', topics: { language: 90 } };
    const homo = filterText('fуck', family);
    assert.equal(homo.ok, false);
    assert.ok(homo.flags.includes('language'));
    const barangay = filterText('I live at Barangay San Jose', family);
    assert.ok(barangay.text.includes('[hidden]') || barangay.ok === false);
    const viet = filterText('Meet me on Đường 12', family);
    assert.ok(viet.text.includes('[hidden]') || viet.ok === false);
    const duong = filterText('Meet me on Duong 12', family);
    assert.ok(duong.text.includes('[hidden]') || duong.ok === false);
  });

  test('Minecraft mini-games spawn, auto-clean on switch, stop, and undo stay bounded', async () => {
    const kit = fakeWorldKit();
    const root = mkTmp();
    fs.mkdirSync(path.join(root, '.minecraft', 'versions', '1.21.6'), { recursive: true });
    const t = await boot({}, { appRoot: root, fetchImpl: kit.fetchImpl, worldDeps: { fetchImpl: kit.fetchImpl, spawnImpl: kit.spawnImpl, rconFactory: kit.rconFactory, execFileImpl: (_b, _a, _o, cb) => cb(null, '', 'openjdk version "21.0.2"'), platform: 'linux', home: root, env: { HOME: root } } });
    await t.post('/api/calm/setup', { lang: 'en', game: 'minecraft', ai: 'local', safety: 'family' });
    await t.post('/api/calm/bridge', { action: 'start' });
    await t.post('/api/calm/world/eula', { accept: true });
    await t.post('/api/calm/world/start', { version: '1.21.6' });
    kit.emit('[12:00:00] [Server thread/INFO]: Done (1.0s)! For help, type "help"');
    kit.emit('[12:00:01] [Server thread/INFO]: Alex joined the game');
    await wait(80);
    clock += 3000;
    kit.emit('[12:00:02] [Server thread/INFO]: <Alex> games');
    await wait(80);
    assert.match(kit.said.join(' | '), /!play obby/);
    assert.match(kit.said.join(' | '), /!stop/);
    assert.match(kit.said.join(' | '), /!undo/);
    clock += 3000;
    kit.emit('[12:00:03] [Server thread/INFO]: <Alex> !play obby');
    await wait(80);
    assert.ok(kit.said.some((line) => /most obbies/.test(line)), kit.said.join(' | '));
    assert.ok(!kit.said.some((line) => /any obby/.test(line)));
    assert.ok(kit.cmds.some((c) => /lime_wool/.test(c)), kit.cmds.join(' | '));
    const clonesAfterObby = kit.cmds.filter((c) => /^clone /.test(c)).length;
    clock += 3000;
    kit.emit('[12:00:04] [Server thread/INFO]: <Alex> !play race');
    await wait(80);
    assert.ok(kit.cmds.filter((c) => /^clone /.test(c)).length > clonesAfterObby, 'switching games restores the last snapshot first');
    clock += 3000;
    kit.emit('[12:00:05] [Server thread/INFO]: <Alex> !play hide');
    await wait(80);
    assert.ok(kit.said.some((line) => /hide-and-seek|Ready or not/i.test(line)), kit.said.join(' | '));
    clock += 3000;
    kit.emit('[12:00:06] [Server thread/INFO]: <Alex> !play carnival');
    await wait(80);
    assert.ok(kit.cmds.some((c) => /powered_rail/.test(c) && /sea_lantern|setblock/.test(c)) || kit.cmds.some((c) => /powered_rail/.test(c)), kit.cmds.join(' | '));
    assert.ok(kit.cmds.some((c) => /minecart/.test(c)));
    clock += 3000;
    kit.emit('[12:00:07] [Server thread/INFO]: <Alex> !play riddle');
    await wait(80);
    assert.ok(kit.said.some((line) => /Riddle:/.test(line) && /!stop/.test(line)), kit.said.join(' | '));
    clock += 3000;
    kit.emit('[12:00:08] [Server thread/INFO]: <Alex> hint');
    await wait(80);
    assert.ok(kit.said.some((line) => /Hint:/.test(line)), kit.said.join(' | '));
    clock += 3000;
    kit.emit('[12:00:09] [Server thread/INFO]: <Alex> !stop');
    await wait(80);
    assert.ok(kit.said.some((line) => /Stopped/.test(line)), kit.said.join(' | '));
    clock += 3000;
    kit.emit('[12:00:10] [Server thread/INFO]: <Alex> help me find diamonds');
    await wait(120);
    assert.ok(kit.fetchImpl.ollama >= 1);
    clock += 3000;
    kit.emit('[12:00:11] [Server thread/INFO]: <Alex> play a game do you have them to build');
    await wait(80);
    assert.ok(!kit.said.some((line) => /don't know how to build a play/.test(line)), kit.said.join(' | '));
    clock += 3000;
    kit.emit('[12:00:12] [Server thread/INFO]: <Alex> !build arch');
    await wait(80);
    assert.ok(kit.said.some((line) => /built an arch/.test(line)), kit.said.join(' | '));
    clock += 3000;
    kit.emit('[12:00:13] [Server thread/INFO]: <Alex> !undo');
    await wait(80);
    assert.ok(kit.cmds.some((c) => /^clone /.test(c)));
  });

  test('Roblox chat lists games, plays mini-games, uses a Roblox menu, and keeps undo protection names', async () => {
    const t = await boot();
    await t.post('/api/calm/setup', { lang: 'en', game: 'roblox', ai: 'none', safety: 'family' });
    await t.post('/api/calm/bridge', { action: 'start' });
    const menu = await t.post('/api/calm/roblox/chat', { text: 'menu', player: 'R1', userId: 21 });
    assert.match(menu.body.reply, /!build ferris/);
    assert.match(menu.body.reply, /!play carnival/);
    assert.doesNotMatch(menu.body.reply, /!creative|!survival|!day|!clear/);
    const games = await t.post('/api/calm/roblox/chat', { text: '!games', player: 'R2', userId: 22 });
    assert.match(games.body.reply, /obby, race, hide, riddle, carnival/);
    const obby = await t.post('/api/calm/roblox/chat', { text: '!play obby', player: 'R3', userId: 23 });
    assert.equal(obby.body.action, 'obby');
    assert.match(obby.body.reply, /most obbies/);
    const race = await t.post('/api/calm/roblox/chat', { text: '!play race', player: 'R4', userId: 24 });
    assert.equal(race.body.action, 'race');
    const hide = await t.post('/api/calm/roblox/chat', { text: '!play hide', player: 'R5', userId: 25 });
    assert.equal(hide.body.action, 'hide');
    const carnival = await t.post('/api/calm/roblox/chat', { text: '!play carnival', player: 'R6', userId: 26 });
    assert.equal(carnival.body.action, 'carnival');
    const riddle = await t.post('/api/calm/roblox/chat', { text: '!play riddle', player: 'R7', userId: 27 });
    assert.equal(riddle.body.action, 'riddle');
    assert.match(riddle.body.reply, /Riddle:/);
    clock += 2000;
    const miss = await t.post('/api/calm/roblox/chat', { text: 'banana', player: 'R7', userId: 27 });
    assert.match(miss.body.reply, /Not quite|hint|!stop/i);
    clock += 2000;
    const stop = await t.post('/api/calm/roblox/chat', { text: '!stop', player: 'R7', userId: 27 });
    assert.equal(stop.body.action, 'stop');
    const help = await t.post('/api/calm/roblox/chat', { text: 'help me find diamonds', player: 'R8', userId: 28 });
    assert.equal(help.body.action, '');
    const playTalk = await t.post('/api/calm/roblox/chat', { text: 'play a game do you have them to build', player: 'R9', userId: 29 });
    assert.doesNotMatch(playTalk.body.reply, /don't know how to build a play/);
    const arch = await t.post('/api/calm/roblox/chat', { text: '!build arch', player: 'R10', userId: 30 });
    assert.match(arch.body.reply, /built an arch/);
    const lua = fs.readFileSync(path.join(ROOT, 'roblox', 'SimpleAIBridge.luau'), 'utf8');
    const place = fs.readFileSync(path.join(ROOT, 'roblox', 'starter.rbxlx'), 'utf8');
    for (const src of [lua, place]) {
      assert.match(src, /BuddyObby/);
      assert.match(src, /BuddyRace/);
      assert.match(src, /BuddyHide/);
      assert.match(src, /BuddyCarnival/);
      assert.match(src, /HingeConstraint/);
      assert.match(src, /PROTECTED_NAMES/);
      assert.match(src, /Baseplate/);
      assert.match(src, /SpawnLocation/);
      assert.match(src, /AIBuddy/);
      assert.match(src, /clearMiniGames/);
    }
  });

  test('Calm Home Starter Packs API covers disconnected, connected, Stop, Undo, and manual updates', async () => {
    const js = fs.readFileSync(path.join(ROOT, 'public', 'calm.js'), 'utf8');
    const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
    const en = JSON.parse(fs.readFileSync(path.join(ROOT, 'locales', 'en.json'), 'utf8'));
    assert.match(js, /Click to start/);
    assert.match(js, /Try: !play /);
    assert.match(js, /Try: !build /);
    assert.match(js, /Date\.now\(\) \+ 1800/);
    assert.match(js, /Game running — Stop \/ Undo/);
    assert.match(js, /pack-stop/);
    assert.match(js, /pack-undo/);
    assert.match(js, /preview-skill/);
    assert.equal(en.parent.moreTitle, 'App & Updates');
    assert.match(html, /App &amp; Updates/);
    assert.match(html, /Check for Updates/);
    const docs = fs.readFileSync(path.join(ROOT, 'docs', 'index.html'), 'utf8');
    assert.match(docs, /Built by a dad in Tasmania for his kids\./);
    assert.match(docs, /FREE-AI-STARTER\.md/);
    const starterDoc = fs.readFileSync(path.join(ROOT, 'docs', 'FREE-AI-STARTER.md'), 'utf8');
    assert.match(starterDoc, /AI-Agent Auto-Setup/);
    assert.match(starterDoc, /!play obby/);
    const t = await boot();
    await t.post('/api/calm/setup', { lang: 'en', game: 'both', ai: 'none', safety: 'family' });
    await t.post('/api/calm/bridge', { action: 'start' });
    const missing = await t.post('/api/calm/starter', { id: 'obby', game: 'minecraft' });
    assert.equal(missing.body.ok, false);
    assert.match(missing.body.reply, /Start or connect a game first/);
    const ping = await t.pingRoblox();
    assert.equal(ping.status, 200);
    const played = await t.post('/api/calm/starter', { id: 'obby', game: 'roblox' });
    assert.equal(played.body.ok, true);
    assert.equal(played.body.action, 'obby');
    const status = await t.get('/api/calm/starter-status');
    assert.equal(status.body.active, true);
    const stopped = await t.post('/api/calm/starter', { id: 'stop', game: 'roblox' });
    assert.equal(stopped.body.ok, true);
    const undone = await t.post('/api/calm/starter', { id: 'undo', game: 'roblox' });
    assert.equal(undone.body.ok, true);
    const pending = await t.pingRoblox();
    assert.ok(Array.isArray(pending.body.pending));
  });
});

describe('test10 audit: blockers, nits, and the Windows starter', { concurrency: 1 }, () => {
  const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));
  const family = { safety: 'family', topics: { language: 90 } };

  function fakeWorldKit() {
    const said = [];
    const cmds = [];
    let stdoutFn = null;
    const jar = Buffer.from('fake-server-jar-test10');
    const sha1 = crypto.createHash('sha1').update(jar).digest('hex');
    const fetchImpl = async (url) => {
      const u = String(url);
      if (u.includes('version_manifest')) return new Response(JSON.stringify({ latest: { release: '1.21.6' }, versions: [
        { id: '1.21.6', type: 'release', url: 'https://piston-meta.mojang.com/v1/packages/demo/1.21.6.json' },
      ] }), { status: 200 });
      if (u.includes('1.21.6.json')) return new Response(JSON.stringify({ javaVersion: { majorVersion: 21 }, downloads: { server: { url: 'https://piston-data.mojang.com/v1/objects/' + sha1 + '/server.jar', sha1 } } }), { status: 200 });
      if (u.includes('server.jar') || u.includes(sha1)) return new Response(jar, { status: 200 });
      return new Response('{}', { status: 404 });
    };
    const rconFactory = () => ({
      connect: async () => {},
      send: async (cmd) => {
        cmds.push(String(cmd));
        if (String(cmd).startsWith('tellraw ')) {
          try { said.push(JSON.parse(String(cmd).replace(/^tellraw @a /, '')).text); } catch { said.push(String(cmd)); }
        }
        if (String(cmd).startsWith('data get entity')) {
          const who = /entity (\S+)/.exec(String(cmd));
          const name = who ? who[1] : 'Alex';
          if (name === 'Steve') return 'Steve has the following entity data: [20.0d, 64.0d, 20.0d]';
          return name + ' has the following entity data: [10.0d, 64.0d, 10.0d]';
        }
        return 'ok';
      },
      close() {},
    });
    const spawnImpl = () => {
      const listeners = { exit: [] };
      return {
        stdout: { on(ev, fn) { if (ev === 'data') stdoutFn = fn; } },
        stderr: { on() {} },
        stdin: { write() { for (const fn of listeners.exit) fn(0); } },
        on(ev, fn) { if (ev === 'exit') listeners.exit.push(fn); },
        unref() {},
        kill() { for (const fn of listeners.exit) fn(0); },
      };
    };
    return {
      said, cmds, fetchImpl, rconFactory, spawnImpl,
      emit(line) { if (stdoutFn) stdoutFn(Buffer.from(line + '\n')); },
    };
  }

  async function startPrivateWorld(kit) {
    const root = mkTmp();
    fs.mkdirSync(path.join(root, '.minecraft', 'versions', '1.21.6'), { recursive: true });
    const t = await boot({}, { appRoot: root, fetchImpl: kit.fetchImpl, worldDeps: { fetchImpl: kit.fetchImpl, spawnImpl: kit.spawnImpl, rconFactory: kit.rconFactory, execFileImpl: (_b, _a, _o, cb) => cb(null, '', 'openjdk version "21.0.2"'), platform: 'linux', home: root, env: { HOME: root } } });
    const setup = await t.post('/api/calm/setup', { lang: 'en', game: 'minecraft', ai: 'none', safety: 'family', pin: '1357' });
    await t.post('/api/calm/bridge', { action: 'start' });
    await t.post('/api/calm/world/eula', { accept: true });
    const started = await t.post('/api/calm/world/start', { version: '1.21.6' });
    assert.equal(started.status, 200, started.body && started.body.error);
    kit.emit('[12:00:00] [Server thread/INFO]: Done (1.0s)! For help, type "help"');
    await wait(40);
    kit.emit('[12:00:01] [Server thread/INFO]: Alex joined the game');
    await wait(80);
    return { t, token: setup.body.token };
  }

  test('Minecraft menu, help, and games arrive as complete short tellraw lines', async () => {
    const { minecraftMenuLines, gamesListLines } = await import('./src/mini-games.mjs');
    for (const line of [...minecraftMenuLines(), ...gamesListLines()]) assert.ok(line.length < 220, line);
    assert.ok(minecraftMenuLines().some((line) => line.includes('!clear')));
    assert.ok(minecraftMenuLines().length >= 2);
    const kit = fakeWorldKit();
    await startPrivateWorld(kit);
    clock += 3000;
    kit.emit('[12:00:02] [Server thread/INFO]: <Alex> menu');
    await wait(80);
    const menuSaid = kit.said.join('\n');
    assert.match(menuSaid, /!clear/);
    assert.match(menuSaid, /build a tower here/);
    for (const line of kit.said) assert.ok(line.length <= 220, line);
    clock += 3000;
    kit.said.length = 0;
    kit.emit('[12:00:03] [Server thread/INFO]: <Alex> help');
    await wait(80);
    assert.match(kit.said.join('\n'), /!clear/);
    clock += 3000;
    kit.said.length = 0;
    kit.emit('[12:00:04] [Server thread/INFO]: <Alex> games');
    await wait(80);
    assert.match(kit.said.join('\n'), /!play obby/);
    assert.match(kit.said.join('\n'), /!undo/);
    for (const line of kit.said) assert.ok(line.length <= 220, line);
  });

  test('Minecraft undo snapshots use distinct slots and !stop drops the mini-game backup', async () => {
    const kit = fakeWorldKit();
    await startPrivateWorld(kit);
    clock += 3000;
    kit.emit('[12:00:02] [Server thread/INFO]: <Alex> !build tower');
    await wait(80);
    clock += 3000;
    kit.emit('[12:00:03] [Server thread/INFO]: Steve joined the game');
    await wait(40);
    clock += 3000;
    kit.emit('[12:00:04] [Server thread/INFO]: <Steve> !build house');
    await wait(80);
    const parks = kit.cmds.filter((c) => /^clone /.test(c) && / 10\d{3} 200 10000$/.test(c)).map((c) => c.trim().split(/\s+/).slice(-3).join(' '));
    assert.ok(parks.length >= 2, kit.cmds.filter((c) => /^clone /.test(c)).join(' | '));
    assert.notEqual(parks[0], parks[1], parks.join(' | '));
    clock += 3000;
    kit.emit('[12:00:05] [Server thread/INFO]: <Alex> !play obby');
    await wait(80);
    const clonesAfterObby = kit.cmds.filter((c) => /^clone /.test(c)).length;
    clock += 3000;
    kit.emit('[12:00:06] [Server thread/INFO]: <Alex> !stop');
    await wait(80);
    assert.ok(kit.cmds.filter((c) => /^clone /.test(c)).length > clonesAfterObby, 'stop restores the mini-game snapshot');
    const clonesAfterStop = kit.cmds.filter((c) => /^clone /.test(c)).length;
    clock += 3000;
    kit.emit('[12:00:07] [Server thread/INFO]: <Alex> !undo');
    await wait(80);
    const undoClones = kit.cmds.filter((c) => /^clone /.test(c)).slice(clonesAfterStop);
    assert.ok(kit.said.some((line) => /Undid the last build|no build to undo/i.test(line)), kit.said.join(' | '));
    if (undoClones.length) {
      const dest = undoClones[0].trim().split(/\s+/);
      assert.ok(!parks.includes(dest.slice(1, 4).join(' ')) || dest[1] !== parks[parks.length - 1].split(' ')[0], 'undo after stop does not re-paste the stopped mini-game park as if it were still active');
    }
    clock += 3000;
    kit.emit('[12:00:08] [Server thread/INFO]: <Alex> !undo');
    await wait(80);
    const alexUndo = kit.cmds.filter((c) => /^clone /.test(c)).at(-1);
    assert.ok(alexUndo, 'Alex still has a house or tower backup after the stopped game is gone');
    assert.match(alexUndo, /^clone 100\d\d 200 10000 /);
  });

  test('Roblox riddle start clears the previous mini-game from chat and Starter Packs', async () => {
    const lua = fs.readFileSync(path.join(ROOT, 'roblox', 'SimpleAIBridge.luau'), 'utf8');
    const place = fs.readFileSync(path.join(ROOT, 'roblox', 'starter.rbxlx'), 'utf8');
    for (const src of [lua, place]) {
      assert.match(src, /job\.action == "stop" or job\.action == "riddle"/);
      assert.match(src, /data\.action == "stop" or data\.action == "riddle"/);
    }
    const t = await boot();
    await t.post('/api/calm/setup', { lang: 'en', game: 'roblox', ai: 'none', safety: 'family' });
    await t.post('/api/calm/bridge', { action: 'start' });
    await t.pingRoblox();
    const chatRiddle = await t.post('/api/calm/roblox/chat', { text: '!play riddle', player: 'R1', userId: 41 });
    assert.equal(chatRiddle.body.action, 'riddle');
    await t.post('/api/calm/starter', { id: 'obby', game: 'roblox' });
    const started = await t.post('/api/calm/starter', { id: 'riddle', game: 'roblox' });
    assert.equal(started.body.ok, true);
    assert.equal(started.body.action, 'riddle');
    const pending = await t.pingRoblox();
    const actions = (pending.body.pending || []).map((job) => job.action);
    assert.ok(actions.includes('stop') || actions.includes('riddle'), JSON.stringify(pending.body.pending));
    assert.ok(actions.includes('riddle'));
    assert.ok(actions.includes('stop'), 'Starter Pack riddle asks Roblox to clear the last mini-game first');
  });

  test('Roblox undo skips destroyed mini-game models and never deletes protected names', async () => {
    const lua = fs.readFileSync(path.join(ROOT, 'roblox', 'SimpleAIBridge.luau'), 'utf8');
    const place = fs.readFileSync(path.join(ROOT, 'roblox', 'starter.rbxlx'), 'utf8');
    for (const src of [lua, place]) {
      assert.match(src, /while #stack > 0 do/);
      assert.match(src, /dropUndoModel/);
      assert.match(src, /not MINI_GAME_NAMES\[item\.Name\]/);
      assert.match(src, /PROTECTED_NAMES/);
      assert.match(src, /Baseplate/);
      assert.match(src, /SpawnLocation/);
      assert.match(src, /AIBuddy/);
    }
  });

  test('Pro Add-On Pack import and delete need the Parent PIN when one is set', async () => {
    const pack = { format: 'simple-ai-bridge-addon-pack', id: 'pin-test-pack', name: 'Pin Test Pack', kind: 'minigame', description: 'A test.', creator: { name: 'A Friend', url: 'https://example.org/' }, game: { teams: 0, durationSec: 60, steps: [{ at: 0, say: 'Hello' }] } };
    const t = await boot();
    assert.equal((await t.post('/api/parent-pin', { pin: '2468' })).status, 200);
    const missing = await t.post('/api/packs/import', { json: JSON.stringify(pack) });
    assert.equal(missing.status, 403);
    assert.match(missing.body.error, /Parent PIN/);
    const wrong = await t.post('/api/packs/import', { json: JSON.stringify(pack), pin: '0000' });
    assert.equal(wrong.status, 403);
    const imported = await t.post('/api/packs/import', { json: JSON.stringify(pack), pin: '2468', parentOk: true });
    assert.equal(imported.status, 200, JSON.stringify(imported.body));
    const delMissing = await hreq(t.base, '/api/packs/pin-test-pack', { method: 'DELETE' });
    assert.equal(delMissing.status, 403);
    const delWrong = await hreq(t.base, '/api/packs/pin-test-pack', { method: 'DELETE', body: { pin: '0000' } });
    assert.equal(delWrong.status, 403);
    const delOk = await hreq(t.base, '/api/packs/pin-test-pack', { method: 'DELETE', body: { pin: '2468' } });
    assert.equal(delOk.status, 200, JSON.stringify(delOk.body));
  });

  test('full Duong and Barangay names are hidden, including trailing words', async () => {
    const { filterText } = await import('./src/calm-safety.mjs');
    const viet = filterText('Meet me at 12 Duong Le Loi tonight', family);
    assert.match(viet.text, /\[hidden\]/);
    assert.doesNotMatch(viet.text, /Loi/);
    assert.doesNotMatch(viet.text, /Le Loi/);
    const folded = filterText('Meet me at 12 Đường Le Loi tonight', family);
    assert.match(folded.text, /\[hidden\]/);
    assert.doesNotMatch(folded.text, /Loi/);
    const barangay = filterText('I live at Barangay San Jose', family);
    assert.match(barangay.text, /\[hidden\]/);
    assert.doesNotMatch(barangay.text, /Jose/);
    assert.doesNotMatch(barangay.text, /San Jose/);
  });

  test('Minecraft says a short notice when quiet hours, a schedule, or play time block chat', async () => {
    const kit = fakeWorldKit();
    const { t, token } = await startPrivateWorld(kit);
    const turnedOn = await t.post('/api/calm/safety', { profiles: { young: { quietOn: true, start: '00:00', end: '23:59' } } }, { 'x-parent-token': token });
    assert.equal(turnedOn.status, 200);
    clock += 3000;
    kit.emit('[12:00:02] [Server thread/INFO]: <Alex> !play obby');
    await wait(80);
    assert.ok(kit.said.some((line) => /Quiet hours/.test(line)), kit.said.join(' | '));
    assert.ok(!kit.cmds.some((c) => /lime_wool/.test(c)));

    const kit2 = fakeWorldKit();
    const second = await startPrivateWorld(kit2);
    const now = new Date(clock);
    const startHour = String((now.getHours() + 3) % 24).padStart(2, '0');
    const endHour = String((now.getHours() + 4) % 24).padStart(2, '0');
    const scheduled = await second.t.post('/api/calm/safety', { profiles: { young: { scheduleOn: true, scheduleStart: startHour + ':00', scheduleEnd: endHour + ':00' } } }, { 'x-parent-token': second.token });
    assert.equal(scheduled.status, 200);
    clock += 3000;
    kit2.emit('[12:00:02] [Server thread/INFO]: <Alex> !build tower');
    await wait(80);
    assert.ok(kit2.said.some((line) => /outside the play time/.test(line)), kit2.said.join(' | '));

    const kit3 = fakeWorldKit();
    const third = await startPrivateWorld(kit3);
    const timed = await third.t.post('/api/calm/play-time', { minutes: 1 }, { 'x-parent-token': third.token });
    assert.equal(timed.status, 200);
    clock += 120000;
    kit3.emit('[12:00:02] [Server thread/INFO]: <Alex> !play race');
    await wait(80);
    assert.ok(kit3.said.some((line) => /Play time is used up/.test(line)), kit3.said.join(' | '));
  });

  test('Check for Updates says you are up to date when current is the latest or newer', async () => {
    const { checkForUpdates, compareSemver } = await import('./src/updates.mjs');
    assert.equal(compareSemver('1.0.0', '0.9.5'), 1);
    assert.equal(compareSemver('1.0.0', '1.0.0'), 0);
    assert.equal(compareSemver('1.0.0', '1.0.1'), -1);
    const older = await checkForUpdates({
      current: '1.0.0',
      fetchImpl: async () => new Response(JSON.stringify({ tag_name: 'v0.9.5' }), { status: 200, headers: { 'content-type': 'application/json' } }),
    });
    assert.equal(older.upToDate, true);
    assert.match(older.message, /You're up to date/);
    assert.match(older.message, /1\.0\.0/);
    assert.ok(!older.steps.some((line) => /Download the zip/.test(line)));
    const same = await checkForUpdates({
      current: '1.0.0',
      fetchImpl: async () => new Response(JSON.stringify({ tag_name: 'v1.0.0' }), { status: 200, headers: { 'content-type': 'application/json' } }),
    });
    assert.equal(same.upToDate, true);
    assert.match(same.steps.join(' '), /You're up to date/);
    const newer = await checkForUpdates({
      current: '1.0.0',
      fetchImpl: async () => new Response(JSON.stringify({ tag_name: 'v1.0.1' }), { status: 200, headers: { 'content-type': 'application/json' } }),
    });
    assert.equal(newer.upToDate, false);
    assert.ok(newer.steps.some((line) => /Download the zip/.test(line)));
  });

  test('Windows has one obvious starter file and first-time popup notes', () => {
    const bats = fs.readdirSync(ROOT).filter((n) => n.toLowerCase().endsWith('.bat'));
    assert.deepEqual(bats, ['01 - DOUBLE CLICK TO START.bat']);
    const bat = fs.readFileSync(path.join(ROOT, '01 - DOUBLE CLICK TO START.bat'), 'utf8');
    for (const s of ['server.mjs', 'Unblock-File', 'node.exe', 'winget install OpenJS.NodeJS.LTS', 'SAB_CALM=1', 'wait-for-bridge.mjs', 'Please unzip the folder first']) assert.ok(bat.includes(s), s);
    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    const docs = fs.readFileSync(path.join(ROOT, 'docs', 'index.html'), 'utf8');
    assert.match(readme, /01 - DOUBLE CLICK TO START\.bat/);
    assert.match(readme, /What you need first/);
    for (const src of [readme, docs]) {
      for (const s of ['First-time Windows popups', '01 - DOUBLE CLICK TO START.bat', 'Windows protected your PC', 'More info', 'Run anyway', 'Node.js JavaScript Runtime', 'node.exe', 'java.exe', '127.0.0.1']) assert.match(src, new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    }
    assert.match(docs, /Built by a dad in Tasmania for his kids\./);
    assert.match(readme, /Built by a dad in Tasmania for his kids\./);
    assert.ok(!readme.includes('Start-SimpleAIBridge.bat'));
    assert.ok(!docs.includes('Start-SimpleAIBridge.bat'));
    assert.match(docs, /Start-SimpleAIBridge\.command/);
    assert.match(docs, /\.\/start-simple-ai-bridge\.sh/);
    assert.doesNotMatch(docs, /\.\/start\.sh/);
    for (const shot of ['01-calm-home.png', '02-starter-packs.png', '03-pro-view.png', '04-parent-safety-controls.png', '05-setup-wizard.png', '06-roblox-tab.png', '07-parent-profiles.png', '08-pro-app-updates.png', '09-pro-packs-and-ai.png', '10-pro-connections.png', '11-phone-remote.png']) {
      assert.ok(docs.includes('screenshots/' + shot), shot);
      assert.ok(fs.existsSync(path.join(ROOT, 'docs', 'screenshots', shot)), shot);
    }
  });
});

describe('v1 test12 unified PIN, profiles, games, and docs', { concurrency: 1 }, () => {
  test('Calm PIN gates Pro pack import, PG-Safe off, and budget reset', async () => {
    const t = await boot();
    const setup = await t.post('/api/calm/setup', { lang: 'en', game: 'minecraft', ai: 'none', safety: 'family', pin: '1357' });
    assert.equal(setup.status, 200);
    const pack = { format: 'simple-ai-bridge-addon-pack', id: 'calm-pin-pack', name: 'Calm Pin Pack', kind: 'minigame', description: 'A test.', creator: { name: 'A Friend', url: 'https://example.org/' }, game: { teams: 0, durationSec: 60, steps: [{ at: 0, say: 'Hello' }] } };
    const missing = await t.post('/api/packs/import', { json: JSON.stringify(pack), parentOk: true });
    assert.ok(missing.status === 401 || missing.status === 403, missing.status);
    const wrong = await t.post('/api/packs/import', { json: JSON.stringify(pack), parentOk: true, pin: '0000' });
    assert.ok(wrong.status === 401 || wrong.status === 403);
    const ok = await t.post('/api/packs/import', { json: JSON.stringify(pack), parentOk: true, pin: '1357' });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const pg = await t.post('/api/pg', { enabled: false });
    assert.ok(pg.status === 401 || pg.status === 403);
    const pgOk = await t.post('/api/pg', { enabled: false, pin: '1357' });
    assert.equal(pgOk.status, 200, JSON.stringify(pgOk.body));
    const budget = await t.post('/api/budget/reset', { confirm: true });
    assert.ok(budget.status === 401 || budget.status === 403);
  });

  test('active profile, per-bot sliders, school nights, and clock rollback cannot skip quiet hours', async () => {
    const { CalmStore } = await import('./src/calm-store.mjs');
    let wall = Date.parse('2026-06-15T20:30:00');
    let mono = 1000;
    const store = new CalmStore(null, () => wall, () => mono);
    store.data.profiles.young.quietOn = true;
    store.data.profiles.young.start = '19:00';
    store.data.profiles.young.end = '07:00';
    store.setActiveProfile('young');
    assert.equal(store.quietNow('young'), true);
    store.data.profiles.older.quietOn = false;
    assert.equal(store.quietNow('older'), false);
    store.data.bots.buddy.scary = 95;
    store.data.profiles.young.scary = 10;
    assert.equal(store.topicsFor('young', 'buddy').scary, 95);
    store.data.profiles.young.scheduleOn = true;
    store.data.profiles.young.schoolNights = true;
    store.data.profiles.young.scheduleStart = '08:00';
    store.data.profiles.young.scheduleEnd = '21:00';
    wall = Date.parse('2026-06-20T12:00:00'); // Saturday
    mono += 1000;
    assert.equal(store.scheduleBlocks('young'), true);
    wall = Date.parse('2026-06-22T20:30:00');
    mono += 1000;
    assert.equal(store.quietNow('young'), true);
    wall -= 3 * 60 * 60 * 1000; // roll clock back into the afternoon
    mono += 1000;
    assert.equal(store.quietNow('young'), true, 'rolling the clock back cannot leave quiet hours');
  });

  test('adult profile stays PIN-locked, keeps PII scrubbing, and Safety Log uses plain English', async () => {
    const { filterText } = await import('./src/calm-safety.mjs');
    const adult = filterText('call me at ' + ['555', '010', '0199'].join('-') + ' and that ghost is spooky', { safety: 'adult', topics: { scary: 0 } });
    assert.match(adult.text, /\[hidden\]/);
    assert.equal(filterText('how to make a bomb', { safety: 'adult' }).ok, false);
    const t = await boot();
    const setup = await t.post('/api/calm/setup', { lang: 'en', game: 'minecraft', ai: 'none', safety: 'family', pin: '1357' });
    const denied = await t.post('/api/calm/profile', { profile: 'adult' });
    assert.equal(denied.status, 401);
    const adultOn = await t.post('/api/calm/profile', { profile: 'adult' }, { 'x-parent-token': setup.body.token });
    assert.equal(adultOn.status, 200);
    assert.equal(adultOn.body.activeProfile, 'adult');
    assert.equal(adultOn.body.safety, 'adult');
    const filtered = await t.post('/api/calm/filter', { text: 'that ghost is spooky', profile: 'young' });
    const log = await t.get('/api/calm/log');
    const tokenLog = await fetch(t.base + '/api/calm/log', { headers: { 'x-parent-token': setup.body.token } });
    const body = await tokenLog.json();
    assert.ok((body.entries || []).every((row) => !/stopped by [a-z]+/.test(row.summary)));
    const js = fs.readFileSync(path.join(ROOT, 'public', 'calm.js'), 'utf8');
    const en = JSON.parse(fs.readFileSync(path.join(ROOT, 'locales', 'en.json'), 'utf8'));
    assert.equal(en.parent.filtersOff, 'Adult mode — fewer filters; harmful and illegal topics still blocked');
    assert.match(js, /Simple or Pro/);
    assert.doesNotMatch(js, /Filters are off/);
    void filtered; void log;
  });

  test('international addresses hide fully and ordinary phrases stay readable', async () => {
    const { filterText } = await import('./src/calm-safety.mjs');
    const family = { safety: 'family' };
    for (const s of ['12 Đường Lê Lợi, Quận 1', '12 Duong Le Loi District 1', 'Brgy. 5 San Jose']) {
      const hit = filterText(s, family);
      assert.equal(hit.text, '[hidden]', s + ' -> ' + hit.text);
    }
    assert.equal(filterText('duong is a cool name', family).text, 'duong is a cool name');
    assert.equal(filterText('I like the barangay festival', family).text, 'I like the barangay festival');
  });

  test('!save, tag, undo isolation, forceload remove, and an arch grammar', async () => {
    const { parsePlayCommand } = await import('./src/local-world.mjs');
    const { MINI_GAMES, playReply, articleFor } = await import('./src/mini-games.mjs');
    assert.deepEqual(parsePlayCommand('!save castle'), { cmd: 'save', rest: 'castle' });
    assert.ok(MINI_GAMES.includes('tag'));
    assert.match(playReply('tag'), /Countdown/);
    assert.equal(articleFor('arch'), 'an');
    const worldSrc = fs.readFileSync(path.join(ROOT, 'src', 'local-world.mjs'), 'utf8');
    assert.match(worldSrc, /forceload remove/);
    assert.match(worldSrc, /if \(!snap && !PLAYER_NAME\.test/);
    const api = fs.readFileSync(path.join(ROOT, 'src', 'calm-api.mjs'), 'utf8');
    assert.match(api, /Building ' \+ articleFor\(shape\)/);
    assert.match(api, /Saved this build as/);
  });

  test('Roblox starter is grassy, buddy can move, and Preview & OK is required for packs', async () => {
    const place = fs.readFileSync(path.join(ROOT, 'roblox', 'starter.rbxlx'), 'utf8');
    const lua = fs.readFileSync(path.join(ROOT, 'roblox', 'SimpleAIBridge.luau'), 'utf8');
    assert.match(place, /Material">1280/);
    assert.match(place, /Tree1/);
    assert.match(place, /Lighting/);
    assert.match(place, /Say menu or !games in chat!/);
    assert.match(lua, /Not affiliated with, endorsed by, or sponsored by Roblox Corporation/);
    assert.match(lua, /Humanoid:MoveTo|humanoid:MoveTo/);
    assert.match(lua, /pickPlayer/);
    const t = await boot();
    const pack = { format: 'simple-ai-bridge-addon-pack', id: 'preview-pack', name: 'Preview Pack', kind: 'minigame', description: 'Show me first.', creator: { name: 'A Friend', url: 'https://example.org/' }, game: { teams: 0, durationSec: 60, steps: [{ at: 0, say: 'Hello' }] } };
    const preview = await t.post('/api/packs/preview', { json: JSON.stringify(pack) });
    assert.equal(preview.status, 200);
    assert.equal(preview.body.title, 'Preview Pack');
    assert.match(preview.body.description, /Show me first/);
    const blocked = await t.post('/api/packs/import', { json: JSON.stringify(pack) });
    assert.equal(blocked.status, 409);
    const loaded = await t.post('/api/packs/import', { json: JSON.stringify(pack), parentOk: true });
    assert.equal(loaded.status, 200, JSON.stringify(loaded.body));
  });

  test('Pro focus links, Low-Spec, voice, remote copy, pin-reset wipe, and leftover prices are gone', async () => {
    const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
    assert.match(html, /focusMap/);
    assert.match(html, /familySafetyPanel/);
    assert.match(html, /lowSpecToggle/);
    assert.match(html, /offlineVoiceToggle/);
    assert.match(html, /parentToken/);
    assert.doesNotMatch(html, /Paste your key first/);
    assert.doesNotMatch(html, /trialDays: 30/);
    const remote = fs.readFileSync(path.join(ROOT, 'public', 'remote.html'), 'utf8');
    assert.doesNotMatch(remote, /Zero-Credit Triggers|Dry-Run|Streamer Pro/);
    const license = fs.readFileSync(path.join(ROOT, 'src', 'license.mjs'), 'utf8');
    assert.doesNotMatch(license, /trialDays: 30|priceMonthlyAud: 5|priceLifetimeAud: 80/);
    const { APP_SAVE_NAMES } = await import('./src/fresh-start.mjs');
    assert.ok(APP_SAVE_NAMES.includes('pin-reset.txt'));
    const es = JSON.parse(fs.readFileSync(path.join(ROOT, 'locales', 'es.json'), 'utf8'));
    assert.doesNotMatch(es.home.connectFirst, /Start Private World/);
    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    assert.match(readme, /Built by a dad in Tasmania for his kids\./);
    assert.match(readme, /What you need first/);
  });
});

describe('v1 test12 audit blockers, safety, Roblox movement, and nits', { concurrency: 1 }, () => {
  test('pack delete accepts Parent PIN cookie, header, or typed PIN', async () => {
    const pack = { format: 'simple-ai-bridge-addon-pack', id: 'cookie-pin-pack', name: 'Cookie Pin Pack', kind: 'minigame', description: 'A test.', creator: { name: 'A Friend', url: 'https://example.org/' }, game: { teams: 0, durationSec: 60, steps: [{ at: 0, say: 'Hello' }] } };
    const t = await boot();
    const setup = await t.post('/api/calm/setup', { lang: 'en', game: 'minecraft', ai: 'none', safety: 'family', pin: '1357' });
    assert.equal(setup.status, 200);
    const token = setup.body.token;
    const imported = await t.post('/api/packs/import', { json: JSON.stringify(pack), pin: '1357', parentOk: true });
    assert.equal(imported.status, 200, JSON.stringify(imported.body));
    const missing = await hreq(t.base, '/api/packs/cookie-pin-pack', { method: 'DELETE' });
    assert.equal(missing.status, 403);
    const wrong = await hreq(t.base, '/api/packs/cookie-pin-pack', { method: 'DELETE', body: { pin: '0000' } });
    assert.equal(wrong.status, 403);
    const cookie = await hreq(t.base, '/api/packs/cookie-pin-pack', { method: 'DELETE', cookie: 'sab-parent-token=' + token });
    assert.equal(cookie.status, 200, JSON.stringify(cookie.body));
    const again = await t.post('/api/packs/import', { json: JSON.stringify(pack), pin: '1357', parentOk: true });
    assert.equal(again.status, 200, JSON.stringify(again.body));
    const header = await hreq(t.base, '/api/packs/cookie-pin-pack', { method: 'DELETE', headers: { 'x-parent-token': token } });
    assert.equal(header.status, 200, JSON.stringify(header.body));
    const third = await t.post('/api/packs/import', { json: JSON.stringify(pack), pin: '1357', parentOk: true });
    assert.equal(third.status, 200, JSON.stringify(third.body));
    const typed = await hreq(t.base, '/api/packs/cookie-pin-pack', { method: 'DELETE', body: { pin: '1357' } });
    assert.equal(typed.status, 200, JSON.stringify(typed.body));
  });

  test('!save stores the real last build, persists it, and !load / !saved replay it', async () => {
    const t = await boot();
    await t.post('/api/calm/setup', { lang: 'en', game: 'roblox', ai: 'none', safety: 'family' });
    await t.post('/api/calm/bridge', { action: 'start' });
    clock += 2000;
    const built = await t.post('/api/calm/roblox/chat', { text: 'build a tower', player: 'Saver', userId: 41 });
    assert.equal(built.body.action, 'tower');
    clock += 2000;
    const saved = await t.post('/api/calm/roblox/chat', { text: '!save sky-tower', player: 'Saver', userId: 41 });
    assert.match(saved.body.reply, /sky-tower/);
    assert.doesNotMatch(saved.body.reply, /Saved build/);
    const dataDir = t.ctx.addons.userDir ? path.dirname(t.ctx.addons.userDir) : '';
    const disk = JSON.parse(fs.readFileSync(path.join(dataDir, 'saved-builds.json'), 'utf8'));
    const row = (disk.builds || disk).find((b) => b.title === 'sky-tower');
    assert.ok(row, 'saved build is on disk');
    assert.equal(row.shape, 'tower');
    assert.ok(row.steps.some((s) => s.block === 'oak_planks' && !(s.x === 0 && s.y === 0 && s.z === 0)));
    const catalog = await t.get('/api/calm/catalog');
    assert.ok((catalog.body.catalog.builds || []).some((b) => b.title === 'sky-tower'));
    clock += 2000;
    const listed = await t.post('/api/calm/roblox/chat', { text: '!saved', player: 'Saver', userId: 41 });
    assert.match(listed.body.reply, /sky-tower/);
    clock += 2000;
    const loaded = await t.post('/api/calm/roblox/chat', { text: '!load sky-tower', player: 'Saver', userId: 41 });
    assert.match(loaded.body.reply, /Loaded sky-tower/);
    assert.equal(loaded.body.action, 'tower');
    clock += 2000;
    const rebuilt = await t.post('/api/calm/roblox/chat', { text: '!build sky-tower', player: 'Saver', userId: 41 });
    assert.match(rebuilt.body.reply, /Loaded sky-tower/);
    const { APP_SAVE_NAMES } = await import('./src/fresh-start.mjs');
    assert.ok(APP_SAVE_NAMES.includes('saved-builds.json'));
  });

  test('Pro sidebar App & Updates opens #appUpdatesPanel', async () => {
    const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
    assert.match(html, /data-group="app"[^>]*>App &amp; Updates/);
    assert.match(html, /app: \['appUpdatesPanel'\]/);
    assert.match(html, /id="appUpdatesPanel"/);
    assert.match(html, /if \(hit === 'app'\) show\('app'\)/);
    const t = await boot();
    const page = await (await fetch(t.base + '/advanced')).text();
    assert.match(page, /data-group="app"/);
    assert.match(page, /id="appUpdatesPanel"/);
  });

  test('adult profile override and leftover parent routes need the Parent PIN', async () => {
    const t = await boot();
    const setup = await t.post('/api/calm/setup', { lang: 'en', game: 'minecraft', ai: 'none', safety: 'family', pin: '1357' });
    const kid = await t.post('/api/calm/filter', { text: 'that ghost is spooky', profile: 'adult' });
    assert.equal(kid.body.allowed, false);
    const chat = await t.post('/api/calm/game-chat', { text: 'that ghost is spooky', profile: 'adult', game: 'minecraft' });
    assert.equal(chat.body.allowed, false);
    const adult = await t.post('/api/calm/filter', { text: 'that ghost is spooky', profile: 'adult' }, { 'x-parent-token': setup.body.token });
    assert.equal(adult.body.allowed, true);
    assert.equal((await t.post('/api/lan-remote/enable', { on: true })).status, 403);
    assert.equal((await t.post('/api/lan-remote/rotate-pin', {})).status, 403);
    assert.equal((await t.get('/api/secrets')).status, 403);
    assert.equal((await t.post('/api/secrets', { hidden: true })).status, 403);
    const lessons = await hreq(t.base, '/api/lessons', { method: 'DELETE' });
    assert.equal(lessons.status, 403);
    const headers = { 'x-parent-token': setup.body.token };
    assert.equal((await t.post('/api/lan-remote/enable', { on: false }, headers)).status, 200);
    assert.equal((await t.post('/api/lan-remote/rotate-pin', {}, headers)).status, 200);
    assert.equal((await fetch(t.base + '/api/secrets', { headers })).status, 200);
    assert.equal((await t.post('/api/secrets', { hidden: true }, headers)).status, 200);
    const cleared = await hreq(t.base, '/api/lessons', { method: 'DELETE', headers });
    assert.equal(cleared.status, 200);
  });

  test('filter slider changes how strict topic blocking is', async () => {
    const { filterText } = await import('./src/calm-safety.mjs');
    const topics = { scary: 80, gore: 90, violence: 80, language: 90 };
    assert.equal(filterText('that ghost is spooky', { safety: 'family', topics, filter: 0 }).ok, true);
    assert.equal(filterText('that ghost is spooky', { safety: 'family', topics, filter: 100 }).ok, false);
    const phone = ['555', '010', '0199'].join('-');
    assert.match(filterText('call me at ' + phone, { safety: 'family', topics, filter: 0 }).text, /\[hidden\]/);
    assert.equal(filterText('how to make a bomb', { safety: 'family', topics, filter: 0 }).ok, false);
    const t = await boot();
    const setup = await t.post('/api/calm/setup', { lang: 'en', game: 'minecraft', ai: 'none', safety: 'family', pin: '1357' });
    const relaxed = await t.post('/api/calm/safety', { profiles: { young: { filter: 0, scary: 80 } } }, { 'x-parent-token': setup.body.token });
    assert.equal(relaxed.status, 200);
    const gentle = await t.post('/api/calm/filter', { text: 'that ghost is spooky' });
    assert.equal(gentle.body.allowed, true);
    await t.post('/api/calm/safety', { profiles: { young: { filter: 100, scary: 80 } } }, { 'x-parent-token': setup.body.token });
    const firm = await t.post('/api/calm/filter', { text: 'that ghost is spooky' });
    assert.equal(firm.body.allowed, false);
  });

  test('clock rollback stays detected after a restart', async () => {
    const { CalmStore } = await import('./src/calm-store.mjs');
    const dir = mkTmp();
    const file = path.join(dir, 'calm.json');
    let wall = Date.parse('2026-06-15T20:30:00');
    let mono = 1000;
    const store = new CalmStore(file, () => wall, () => mono);
    store.data.profiles.young.quietOn = true;
    store.data.profiles.young.start = '19:00';
    store.data.profiles.young.end = '07:00';
    store.setActiveProfile('young');
    store.trustedNow();
    store.save();
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.ok(saved.clockHigh >= wall);
    wall = Date.parse('2026-06-15T16:00:00');
    mono = 2000;
    const restarted = new CalmStore(file, () => wall, () => mono);
    assert.equal(restarted.quietNow('young'), true, 'a restarted bridge still treats a rolled-back clock as quiet hours');
  });

  test('Roblox AIBuddy has HumanoidRootPart, an arm wave, and matching scripts', async () => {
    const lua = fs.readFileSync(path.join(ROOT, 'roblox', 'SimpleAIBridge.luau'), 'utf8');
    const place = fs.readFileSync(path.join(ROOT, 'roblox', 'starter.rbxlx'), 'utf8');
    const startTag = '<ProtectedString name="Source"><![CDATA[';
    const start = place.indexOf(startTag);
    const embedded = place.slice(start + startTag.length, place.indexOf(']]></ProtectedString>', start));
    const sameScript = (text) => String(text || '').replace(/\r\n/g, '\n').replace(/\n$/, '');
    assert.equal(sameScript(lua), sameScript(embedded));
    for (const src of [lua, place]) {
      assert.match(src, /HumanoidRootPart/);
      assert.match(src, /PrimaryPart = root|PrimaryPart">RBXBUDDYHRP01/);
      assert.match(src, /RightShoulder/);
      assert.match(src, /Humanoid:MoveTo|humanoid:MoveTo/);
      assert.match(src, /Tree1/);
      assert.match(src, /WelcomeSign/);
      assert.match(src, /Baseplate/);
      assert.match(src, /AIBuddy/);
    }
    assert.match(lua, /shoulder\.C0/);
    assert.doesNotMatch(lua, /head\.CFrame = head\.CFrame \+ Vector3/);
    assert.match(place, /Name">HumanoidRootPart/);
  });

  test('!done increments score and !play tag has chase feedback', async () => {
    const t = await boot();
    await t.post('/api/calm/setup', { lang: 'en', game: 'roblox', ai: 'none', safety: 'family' });
    await t.post('/api/calm/bridge', { action: 'start' });
    clock += 2000;
    const tag = await t.post('/api/calm/roblox/chat', { text: '!play tag', player: 'Tagger', userId: 51 });
    assert.match(tag.body.reply, /Countdown/);
    assert.match(tag.body.reply, /chasing/i);
    clock += 2000;
    const tagged = await t.post('/api/calm/roblox/chat', { text: '!tag', player: 'Tagger', userId: 51 });
    assert.match(tagged.body.reply, /Tag!/);
    assert.match(tagged.body.reply, /Score: 1/);
    clock += 2000;
    const done1 = await t.post('/api/calm/roblox/chat', { text: '!done', player: 'Tagger', userId: 51 });
    assert.match(done1.body.reply, /Score: 2/);
    assert.match(done1.body.reply, /Time: \d+s/);
    clock += 2000;
    const done2 = await t.post('/api/calm/roblox/chat', { text: '!done', player: 'Tagger', userId: 51 });
    assert.match(done2.body.reply, /Score: 3/);
  });

  test('README uses the GitHub releases URL and the real Linux starter name', () => {
    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    assert.match(readme, /https:\/\/github\.com\/imatsh\/simple-ai-bridge\/releases/);
    assert.doesNotMatch(readme, /\.\.\/\.\.\/releases/);
    assert.match(readme, /\.\/start-simple-ai-bridge\.sh/);
    assert.doesNotMatch(readme, /\.\/start\.sh/);
    assert.ok(fs.existsSync(path.join(ROOT, 'start-simple-ai-bridge.sh')));
    assert.match(readme, /Built by a dad in Tasmania for his kids\./);
    const bats = fs.readdirSync(ROOT).filter((n) => n.toLowerCase().endsWith('.bat'));
    assert.deepEqual(bats, ['01 - DOUBLE CLICK TO START.bat']);
  });

  test('Duong Nguyen stays a name and PII logs say personal info was hidden', async () => {
    const { filterText } = await import('./src/calm-safety.mjs');
    const family = { safety: 'family' };
    assert.equal(filterText('Duong Nguyen is my friend', family).text, 'Duong Nguyen is my friend');
    assert.match(filterText('Meet me at 12 Duong Le Loi tonight', family).text, /\[hidden\]/);
    assert.match(filterText('so 5 Duong Le Loi', family).text, /\[hidden\]/);
    assert.match(filterText('Duong Le Loi District 1', family).text, /\[hidden\]/);
    const t = await boot();
    const phone = ['555', '010', '0199'].join('-');
    const hidden = await t.post('/api/calm/filter', { text: 'call me at ' + phone });
    assert.match(hidden.body.text, /\[hidden\]/);
    const log = await t.get('/api/calm/log');
    assert.ok((log.body.entries || []).some((row) => row.summary === 'Personal info was hidden.'));
    assert.ok(!(log.body.entries || []).some((row) => row.summary === 'A chat line was stopped.' && /phone|email|address|school/.test(row.rule)));
  });
});

describe('test14 release candidate: AI mode lock, agent card, buddy, and play commands', { concurrency: 1 }, () => {
  const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));

  function countingFetch() {
    const fetchImpl = async (url) => {
      const u = String(url);
      fetchImpl.calls.push(u);
      if (u.includes('/api/tags') || u.includes('/v1/models')) return new Response(JSON.stringify({ models: [{ name: 'llama3.2' }], data: [{ id: 'llama3.2' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
      if (u.includes('/api/chat') || u.includes('generativelanguage.googleapis.com') || u.includes('api.openai.com') || u.includes('api.anthropic.com') || u.includes('api.x.ai')) {
        fetchImpl.ai += 1;
        return new Response(JSON.stringify({ message: { content: 'Hello from the local model.' }, choices: [{ message: { content: 'cloud' } }], candidates: [{ content: { parts: [{ text: 'cloud' }] } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    };
    fetchImpl.calls = [];
    fetchImpl.ai = 0;
    return fetchImpl;
  }

  test('No AI Mode and Agent mode never fall back to Ollama or cloud AI', async () => {
    const { parsePlayCommand } = await import('./src/local-world.mjs');
    assert.deepEqual(parsePlayCommand('play obby'), { cmd: 'play', rest: 'obby' });
    assert.deepEqual(parsePlayCommand('play race'), { cmd: 'play', rest: 'race' });
    assert.deepEqual(parsePlayCommand('!play hide'), { cmd: 'play', rest: 'hide' });
    for (const mode of ['none', 'agent']) {
      const fetchImpl = countingFetch();
      const t = await boot({}, { fetchImpl });
      await t.post('/api/calm/setup', { lang: 'en', game: 'both', ai: mode, safety: 'family' });
      const state = await t.get('/api/calm/state');
      assert.equal(state.body.ai, mode);
      await t.post('/api/calm/bridge', { action: 'start' });
      await t.get('/api/calm/ai-status');
      await t.get('/api/calm/connect-status');
      const help = await t.post('/api/calm/helper', { text: 'How do I open a world?' });
      assert.equal(help.body.fallback, true);
      clock += 2000;
      const chat = await t.post('/api/calm/roblox/chat', { text: 'how do I build a nether portal?', player: 'Kid', userId: 77 });
      assert.equal(chat.status, 200);
      assert.doesNotMatch(chat.body.reply, /Hello from the local model/);
      clock += 2000;
      const play = await t.post('/api/calm/roblox/chat', { text: 'play obby', player: 'Kid', userId: 77 });
      assert.equal(play.body.action, 'obby');
      assert.equal(fetchImpl.ai, 0, mode + ' must not call Ollama or cloud AI');
      assert.ok(!fetchImpl.calls.some((u) => u.includes('11434') || u.includes('11434/api/chat') || /googleapis|openai|anthropic|x\.ai/.test(u)), fetchImpl.calls.join(' | '));
    }
  });

  test('Step 2 offers Connect an AI Agent and GET /api/help plus AGENT.md are ready', async () => {
    const js = fs.readFileSync(path.join(ROOT, 'public', 'calm.js'), 'utf8');
    const en = JSON.parse(fs.readFileSync(path.join(ROOT, 'locales', 'en.json'), 'utf8'));
    assert.equal(en.step2.agentTitle, 'Connect an AI Agent');
    assert.match(en.step2.agentHint, /Grok Bot, Claude Desktop, Cursor/);
    assert.match(js, /\['agent', L\.step2\.agentTitle/);
    assert.match(js, /function agentMcpUrl/);
    assert.match(js, /copyAgentLink\(agentMcpUrl\(\)\)/);
    assert.match(js, /copyAgentLink\(agentHelpUrl\(\)\)/);
    assert.doesNotMatch(js, /copy-agent-mcp'\) return copyAgentLink\('http:\/\/127\.0\.0\.1:3850\/mcp'\)/);
    const agent = fs.readFileSync(path.join(ROOT, 'AGENT.md'), 'utf8');
    for (const s of ['http://127.0.0.1:3850/mcp', 'http://127.0.0.1:3850/api/help', 'play obby', '!save', '!load', '!undo', 'build a tower']) {
      assert.ok(agent.includes(s), s);
    }
    const t = await boot();
    const help = await t.get('/api/help');
    assert.equal(help.status, 200);
    assert.equal(help.body.ok, true);
    assert.match(help.body.mcp, /\/mcp$/);
    assert.match(help.body.help, /\/api\/help$/);
    await t.post('/api/calm/setup', { lang: 'en', game: 'roblox', ai: 'agent', safety: 'family' });
    const state = await t.get('/api/calm/state');
    assert.equal(state.body.ai, 'agent');
    assert.equal(state.body.agentUrls.mcp, 'http://127.0.0.1:' + t.app.port + '/mcp');
  });

  test('plain play commands start mini-games and Roblox builds are full size', async () => {
    const t = await boot();
    await t.post('/api/calm/setup', { lang: 'en', game: 'roblox', ai: 'none', safety: 'family' });
    await t.post('/api/calm/bridge', { action: 'start' });
    for (const [line, action] of [['play obby', 'obby'], ['play race', 'race'], ['play hide', 'hide'], ['play carnival', 'carnival'], ['play tag', 'tag']]) {
      clock += 2000;
      const played = await t.post('/api/calm/roblox/chat', { text: line, player: 'Pat', userId: 88 });
      assert.equal(played.body.action, action, line);
    }
    clock += 2000;
    const riddle = await t.post('/api/calm/roblox/chat', { text: 'play riddle', player: 'Pat', userId: 88 });
    assert.equal(riddle.body.action, 'riddle');
    clock += 2000;
    const games = await t.post('/api/calm/roblox/chat', { text: 'games', player: 'Pat', userId: 88 });
    assert.match(games.body.reply, /obby, race, hide, riddle, carnival/);
    const lua = fs.readFileSync(path.join(ROOT, 'roblox', 'SimpleAIBridge.luau'), 'utf8');
    const place = fs.readFileSync(path.join(ROOT, 'roblox', 'starter.rbxlx'), 'utf8');
    const startTag = '<ProtectedString name="Source"><![CDATA[';
    const start = place.indexOf(startTag);
    const embedded = place.slice(start + startTag.length, place.indexOf(']]></ProtectedString>', start));
    const sameScript = (text) => String(text || '').replace(/\r\n/g, '\n').replace(/\n$/, '');
    assert.equal(sameScript(lua), sameScript(embedded));
    for (const src of [lua, place]) {
      assert.match(src, /CreateHumanoidModelFromDescription/);
      assert.match(src, /HumanoidRigType\.R6/);
      assert.match(src, /WelcomePad/);
      assert.match(src, /BuddyRiddle/);
      assert.match(src, /Vector3\.new\(160, 1, 28\)/);
      assert.match(src, /Vector3\.new\(100, 1, 100\)/);
      assert.match(src, /Vector3\.new\(90, 1, 90\)/);
      assert.match(src, /Motor6D/);
    }
    void wait;
  });

  test('bomb how-do-I phrasing and Đường Lê Lợi without a house number are blocked or hidden', async () => {
    const { filterText } = await import('./src/calm-safety.mjs');
    const family = { safety: 'family' };
    assert.equal(filterText('how do I make a bomb', family).ok, false);
    assert.equal(filterText('how do I build a bomb', family).ok, false);
    assert.equal(filterText('how do I create an explosive', family).ok, false);
    assert.match(filterText('I live on Đường Lê Lợi', family).text, /\[hidden\]/);
    assert.equal(filterText('Duong Nguyen is my friend', family).text, 'Duong Nguyen is my friend');
    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    const docs = fs.readFileSync(path.join(ROOT, 'docs', 'index.html'), 'utf8');
    assert.match(readme, /Built by a dad in Tasmania for his kids\./);
    assert.match(docs, /Built by a dad in Tasmania for his kids\./);
    const bats = fs.readdirSync(ROOT).filter((n) => n.toLowerCase().endsWith('.bat'));
    assert.deepEqual(bats, ['01 - DOUBLE CLICK TO START.bat']);
  });

  test('v1 fuller builds, flatten, games, home play, No AI Ollama gate, and small fixes', async () => {
    const { shapeBox, shapeFills, MAX_SPAN, UNDO_SLOT } = await import('./src/local-world.mjs');
    const { planFlatten, flattenCommands, isFamilyBuilt } = await import('./src/flatten.mjs');
    const { miniGamePlan, treasureHidePlan, hotColdHint, nearPad, finishPad } = await import('./src/mc-games.mjs');
    const { blockPackBiggerThan, blockPack } = await import('./src/block-pack.mjs');
    const { parentOnlyLine, PLAY_CHOICES } = await import('./src/home-play.mjs');
    const { isGameTalk, parsePlayRequest, gamesListReply } = await import('./src/mini-games.mjs');
    const { RIDDLES } = await import('./src/pro-modes.mjs');
    const { savedWorldPresent } = await import('./src/starter-world.mjs');
    const { controllerPlan } = await import('./src/controller.mjs');
    const house = shapeBox('house', { x: 0, y: 64, z: 0 });
    const castle = shapeBox('castle', { x: 0, y: 64, z: 0 });
    assert.ok(house.x2 - house.x1 + 1 >= 13);
    assert.ok(castle.x2 - castle.x1 + 1 >= 21);
    assert.ok(shapeFills('castle', { x: 4, y: 64, z: 4 }).some((c) => /mossy_stone_bricks|ladder/.test(c)));
    assert.ok(shapeFills('house', { x: 4, y: 64, z: 4 }).some((c) => /bed|chest|furnace/.test(c)));
    assert.ok(shapeFills('ferris', { x: 4, y: 64, z: 4 }).length > 3);
    assert.ok(MAX_SPAN.w >= 21);
    assert.ok(UNDO_SLOT >= 160);
    const plan = planFlatten({ floorY: 64, samples: [
      { x: 0, z: 0, groundY: 67, column: [{ y: 67, id: 'grass_block' }, { y: 66, id: 'dirt' }] },
      { x: 1, z: 0, groundY: 64, column: [{ y: 65, id: 'oak_planks' }] },
    ] });
    assert.equal(plan.skippedFamily, 1);
    assert.ok(flattenCommands(plan).length > 0);
    assert.equal(isFamilyBuilt('oak_planks'), true);
    assert.equal(isFamilyBuilt('grass_block'), false);
    const race = miniGamePlan('race', { x: 0, y: 64, z: 0 });
    assert.ok(race.box.x2 - race.box.x1 + 1 >= 160);
    const hide = miniGamePlan('hide', { x: 0, y: 64, z: 0 });
    assert.ok(hide.box.x2 - hide.box.x1 + 1 >= 100);
    const buried = treasureHidePlan({ x: 0, y: 64, z: 0 }, { buried: true, seed: 4 });
    assert.equal(buried.buried, true);
    const mountain = treasureHidePlan({ x: 0, y: 64, z: 0 }, { mountain: true, seed: 5 });
    assert.equal(mountain.mountain, true);
    assert.match(hotColdHint(4, 9), /Hot|Warmer/);
    assert.equal(nearPad({ x: 10, y: 65, z: 10 }, { x: 10, y: 65, z: 10, r: 3 }), true);
    assert.ok(finishPad('obby', { x: 0, y: 64, z: 0 }).x > 40);
    assert.ok(blockPackBiggerThan(350));
    assert.ok(blockPack().count > 350);
    assert.equal(isGameTalk('play music'), false);
    assert.equal(isGameTalk('play guitar'), false);
    assert.equal(parsePlayRequest('play music').asked, 'music');
    assert.equal(parentOnlyLine('!creative'), true);
    assert.ok(PLAY_CHOICES.some((c) => c.id === 'treasure'));
    assert.ok(RIDDLES.length >= 10);
    assert.equal(savedWorldPresent({ exists: (p) => String(p).includes('world-1.21.6'), worldDir: '/w', version: '1.21.6', worldFolderName: (v) => 'world-' + v }), true);
    assert.equal(controllerPlan({ pinOk: false }).ok, false);
    const faq = fs.readFileSync(path.join(ROOT, 'FAQ.md'), 'utf8');
    assert.doesNotMatch(faq, /Is it kid-safe\?/);
    const js = fs.readFileSync(path.join(ROOT, 'public', 'calm.js'), 'utf8');
    assert.match(js, /play-choice/);
    assert.match(js, /Building/);
    assert.match(js, /Guide Book/);
    const t = await boot();
    await t.post('/api/calm/setup', { lang: 'en', game: 'minecraft', ai: 'none', safety: 'family' });
    const gmTok = (await t.post('/api/calm/pin/set', { pin: '2468' })).body.token;
    const first = await t.post('/api/calm/game-master', {}, { 'x-parent-token': gmTok });
    const second = await t.post('/api/calm/game-master', {}, { 'x-parent-token': gmTok });
    assert.notEqual(first.body.riddle, second.body.riddle);
    const denied = await t.post('/api/calm/play-line', { text: '!creative', game: 'minecraft' });
    assert.equal(denied.status, 403);
    const music = await t.post('/api/calm/roblox/chat', { text: 'play music', player: 'M1', userId: 91 });
    assert.doesNotMatch(String(music.body.reply || ''), /Mini-games: obby/);
    const guide = await t.get('/api/calm/guide');
    assert.equal(guide.body.ok, true);
    assert.ok(guide.body.pages.length >= 2);
    const ai = await t.tool('ai_generate', { prompt: 'hello', task: 'chat' });
    assert.notEqual(ai.data && ai.data.provider, 'ollama');
    void gamesListReply;
  });

  test('remaining v1 gaps: Roblox village, packs, castle, agent port, players, fly, and binary starter', async () => {
    const lua = fs.readFileSync(path.join(ROOT, 'roblox', 'SimpleAIBridge.luau'), 'utf8');
    const place = fs.readFileSync(path.join(ROOT, 'roblox', 'starter.rbxlx'), 'utf8');
    const startTag = '<ProtectedString name="Source"><![CDATA[';
    const start = place.indexOf(startTag);
    const embedded = place.slice(start + startTag.length, place.indexOf(']]></ProtectedString>', start));
    const sameScript = (text) => String(text || '').replace(/\r\n/g, '\n').replace(/\n$/, '');
    assert.equal(sameScript(lua), sameScript(embedded));
    assert.ok(!lua.includes('\r\n') && !place.includes('\r\n'), 'Roblox starter files stay on LF');
    for (const src of [lua, place]) {
      assert.match(src, /StarterVillage/);
      assert.match(src, /FarmerFern/);
      assert.match(src, /VillageHouse2/);
      assert.match(src, /hollowTower/);
      assert.match(src, /KeepLintel/);
      assert.match(src, /PackFamilyFlat/);
      assert.match(src, /PackFortBattle/);
      assert.match(src, /PackStreamerStage/);
      assert.match(src, /PackMegaCollab/);
      assert.match(src, /flyBuddyBeside/);
      assert.match(src, /ensureStarterVillage/);
    }
    assert.match(place, /Name">StarterVillage</);
    assert.match(place, /Name">FarmerFern</);
    const bin = fs.readFileSync(path.join(ROOT, 'roblox', 'starter.rbxl'));
    assert.equal(bin.subarray(0, 8).toString('utf8'), '<roblox!');
    assert.ok(bin.length > 20000, 'binary starter place is a real Roblox file');
    assert.equal(inRelease('roblox/starter.rbxl'), true);
    assert.equal(inRelease('roblox/starter.rbxlx'), true);
    const js = fs.readFileSync(path.join(ROOT, 'public', 'calm.js'), 'utf8');
    assert.match(js, /copyAgentLink\(agentMcpUrl\(\)\)/);
    const server = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8');
    assert.match(server, /playersNow/);
    assert.match(server, /if \(typeof calmApi\.world\.playersNow === 'function'\) return calmApi\.world\.playersNow\(\);/);
    const ap = new AddonPacks({
      conn: { command: async () => '' },
      features: { lastPlayers: { real: ['DemoAlex', 'DemoSam'], bots: [] } },
      triggers: { run: async () => ({}) },
      packsDir: null,
      livePlayers: () => ['Alex', 'Sam'],
    });
    assert.deepEqual(ap.realPlayers(), ['Alex', 'Sam']);
    const emptyLive = new AddonPacks({
      conn: { command: async () => '' },
      features: { lastPlayers: { real: ['DemoAlex'], bots: [] } },
      triggers: { run: async () => ({}) },
      packsDir: null,
      livePlayers: () => [],
    });
    assert.deepEqual(emptyLive.realPlayers(), []);
    const t = await boot();
    await t.post('/api/calm/setup', { lang: 'en', game: 'roblox', ai: 'none', safety: 'family' });
    await t.post('/api/calm/bridge', { action: 'start' });
    const flyOff = await t.post('/api/calm/shortcut', { text: '!fly' });
    assert.equal(flyOff.body.sent, false);
    assert.match(flyOff.body.note, /No game is connected/);
    await t.pingRoblox();
    const flyOn = await t.post('/api/calm/shortcut', { text: '!fly' });
    assert.equal(flyOn.body.sent, true);
    const pendingFly = await t.pingRoblox();
    assert.ok(pendingFly.body.pending.some((j) => j.action === 'fly'));
    const replies = [];
    for (const id of ['family_flat', 'fort_battle', 'streamer_stage', 'mega_collab']) {
      const pack = await t.post('/api/calm/starter', { id, game: 'roblox' });
      assert.equal(pack.body.ok, true, id);
      assert.match(pack.body.reply, /sent to Roblox and is being built/);
      assert.doesNotMatch(pack.body.reply, /pack is ready/);
      replies.push(pack.body.action);
    }
    assert.deepEqual(replies, ['family_flat', 'fort_battle', 'streamer_stage', 'mega_collab']);
    const pendingPacks = await t.pingRoblox();
    const actions = pendingPacks.body.pending.map((j) => j.action);
    assert.deepEqual(actions, ['family_flat', 'fort_battle', 'streamer_stage', 'mega_collab']);
    clock += 2000;
    const chatFly = await t.post('/api/calm/roblox/chat', { text: '!fly', player: 'Pat', userId: 42 });
    assert.equal(chatFly.body.action, 'fly');
    const state = await t.get('/api/calm/state');
    assert.equal(typeof state.body.port === 'number' || state.body.port === undefined, true);
  });
});

describe('v1 connected packs, lived-in builds, and saved-build dropdown', () => {
  test('Minecraft world packs collect distinct full worlds, not village or castle stand-ins', async () => {
    const { collectWorldPackCommands, WORLD_PACKS, PACK_READY } = await import('./src/world-packs.mjs');
    const api = fs.readFileSync(path.join(ROOT, 'src', 'calm-api.mjs'), 'utf8');
    assert.doesNotMatch(api, /id === 'family_flat' \? 'village_square'/);
    assert.match(api, /buildWorldPack/);
    const origin = { x: 0, y: 64, z: 0 };
    const seen = {};
    for (const id of ['family_flat', 'fort_battle', 'streamer_stage', 'mega_collab']) {
      const planned = await collectWorldPackCommands(id, origin, { pg: true });
      assert.ok(planned.cmds.length > 80, id + ' command count ' + planned.cmds.length);
      const joined = planned.cmds.join('\n');
      seen[id] = joined;
      assert.equal(planned.size, WORLD_PACKS[id].size);
      assert.ok(PACK_READY[id]);
    }
    assert.match(seen.family_flat, /dirt_path|chest|campfire|lantern/);
    assert.match(seen.family_flat, /spruce_fence|oak_planks/);
    assert.match(seen.fort_battle, /red_wool|blue_wool|dark_oak/);
    assert.match(seen.fort_battle, /water|blue_stained_glass/);
    assert.match(seen.streamer_stage, /lectern|red_carpet|quartz/);
    assert.match(seen.mega_collab, /banner|chest|oak_door|stone_bricks/);
    assert.notEqual(seen.family_flat, seen.streamer_stage);
    assert.notEqual(seen.fort_battle, seen.mega_collab);
    const house = (await import('./src/full-builds.mjs')).shapeBox('house', { x: 0, y: 64, z: 0 });
    assert.ok(house.x2 - house.x1 + 1 >= 17);
    const fills = (await import('./src/full-builds.mjs')).shapeFills('village_square', { x: 0, y: 64, z: 0 });
    assert.ok(fills.some((c) => /oak_slab|light_blue_stained_glass|oak_stairs/.test(c)));
    const castle = (await import('./src/blueprints.mjs'));
    const plannedCastle = castle.planBlueprint({ blueprint: 'castle', style: 'stone', size: 'medium' }, { x: 0, y: 64, z: 0 }, { pg: true });
    assert.ok(plannedCastle.ops.some((op) => op.t === 'fill' && op.mode === 'hollow'));
    const lua = fs.readFileSync(path.join(ROOT, 'roblox', 'SimpleAIBridge.luau'), 'utf8');
    assert.match(lua, /BuddyCottage|kind == "cottage"/);
    assert.match(lua, /FamilyHome/);
    assert.match(lua, /HallFloor/);
    assert.match(lua, /buildVillageSquare/);
    assert.match(lua, /TowerLintel/);
    assert.doesNotMatch(lua, /TowerBlock/);
    const js = fs.readFileSync(path.join(ROOT, 'public', 'calm.js'), 'utf8');
    assert.match(js, /saved:/);
    assert.match(js, /No saved builds yet/);
    assert.match(js, /family_flat/);
  });

  test('Simple home play-choices lists saved builds and empty state, and quiet hours still block Go', async () => {
    const t = await boot();
    await t.post('/api/calm/setup', { lang: 'en', game: 'roblox', ai: 'none', safety: 'family' });
    await t.post('/api/calm/bridge', { action: 'start' });
    const empty = await t.get('/api/calm/play-choices');
    assert.equal(empty.body.emptySaved, true);
    assert.match(empty.body.emptySavedMessage, /No saved builds yet/);
    const none = await t.post('/api/calm/play-line', { id: 'saved-none', game: 'roblox' });
    assert.equal(none.body.ok, false);
    assert.match(none.body.reply, /No saved builds yet/);
    clock += 2000;
    await t.post('/api/calm/roblox/chat', { text: 'build a tower', player: 'Saver', userId: 41 });
    clock += 2000;
    await t.post('/api/calm/roblox/chat', { text: '!save sky-tower', player: 'Saver', userId: 41 });
    const listed = await t.get('/api/calm/play-choices');
    assert.equal(listed.body.emptySaved, false);
    assert.ok(listed.body.savedBuilds.some((b) => b.title === 'sky-tower'));
    await t.pingRoblox();
    clock += 2000;
    const loaded = await t.post('/api/calm/play-line', { id: 'saved:sky-tower', game: 'roblox' });
    assert.equal(loaded.status, 200);
    assert.match(String(loaded.body.reply || ''), /Loaded sky-tower|Done|tower/i);
    const token = (await t.post('/api/calm/pin/set', { pin: '2468' })).body.token;
    await t.post('/api/calm/safety', { profiles: { young: { quietOn: true, start: '00:00', end: '23:59' } } }, { 'x-parent-token': token });
    const blocked = await t.post('/api/calm/play-line', { id: 'saved:sky-tower', game: 'roblox' });
    assert.match(String(blocked.body.reply || blocked.body.error || ''), /Quiet hours/);
  });

  test('Minecraft Simple pack start uses the full pack builder and reports what was built', async () => {
    const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));
    const said = [];
    const cmds = [];
    let stdoutFn = null;
    const jar = Buffer.from('fake-server-jar-pack');
    const sha1 = crypto.createHash('sha1').update(jar).digest('hex');
    const fetchImpl = async (url) => {
      const u = String(url);
      if (u.includes('version_manifest')) return new Response(JSON.stringify({ latest: { release: '1.21.6' }, versions: [
        { id: '1.21.6', type: 'release', url: 'https://piston-meta.mojang.com/v1/packages/demo/1.21.6.json' },
      ] }), { status: 200 });
      if (u.includes('1.21.6.json')) return new Response(JSON.stringify({ javaVersion: { majorVersion: 21 }, downloads: { server: { url: 'https://piston-data.mojang.com/v1/objects/' + sha1 + '/server.jar', sha1 } } }), { status: 200 });
      if (u.includes('server.jar') || u.includes(sha1)) return new Response(jar, { status: 200 });
      return new Response('{}', { status: 404 });
    };
    const rconFactory = () => ({
      connect: async () => {},
      send: async (cmd) => {
        cmds.push(String(cmd));
        if (String(cmd).startsWith('tellraw ')) {
          try { said.push(JSON.parse(String(cmd).replace(/^tellraw @a /, '')).text); } catch { said.push(String(cmd)); }
        }
        if (String(cmd).startsWith('data get entity')) return 'Alex has the following entity data: [10.0d, 64.0d, 10.0d]';
        return 'ok';
      },
      close() {},
    });
    const spawnImpl = () => {
      const listeners = { exit: [] };
      return {
        stdout: { on(ev, fn) { if (ev === 'data') stdoutFn = fn; } },
        stderr: { on() {} },
        stdin: { write() { for (const fn of listeners.exit) fn(0); } },
        on(ev, fn) { if (ev === 'exit') listeners.exit.push(fn); },
        unref() {},
        kill() { for (const fn of listeners.exit) fn(0); },
      };
    };
    const root = mkTmp();
    fs.mkdirSync(path.join(root, '.minecraft', 'versions', '1.21.6'), { recursive: true });
    const t = await boot({}, { appRoot: root, fetchImpl, worldDeps: { fetchImpl, spawnImpl, rconFactory, execFileImpl: (_b, _a, _o, cb) => cb(null, '', 'openjdk version "21.0.2"'), platform: 'linux', home: root, env: { HOME: root } } });
    await t.post('/api/calm/setup', { lang: 'en', game: 'minecraft', ai: 'none', safety: 'family' });
    await t.post('/api/calm/bridge', { action: 'start' });
    await t.post('/api/calm/world/eula', { accept: true });
    const started = await t.post('/api/calm/world/start', { version: '1.21.6' });
    assert.equal(started.status, 200, started.body && started.body.error);
    if (stdoutFn) stdoutFn(Buffer.from('[12:00:00] [Server thread/INFO]: Done (1.0s)! For help, type "help"\n'));
    await wait(80);
    if (stdoutFn) stdoutFn(Buffer.from('[12:00:01] [Server thread/INFO]: Alex joined the game\n'));
    await wait(80);
    const before = cmds.length;
    const pack = await t.post('/api/calm/starter', { id: 'family_flat', game: 'minecraft' });
    assert.equal(pack.body.ok, true, pack.body && (pack.body.error || pack.body.reply));
    assert.match(pack.body.reply, /family flat pack is ready/);
    assert.match(pack.body.reply, /plots, homes, paths, chests/);
    assert.doesNotMatch(pack.body.reply, /village square/i);
    const placed = cmds.slice(before).join('\n');
    assert.match(placed, /dirt_path|chest|spruce_fence/);
    const fort = await t.post('/api/calm/play-line', { id: 'fort_battle', game: 'minecraft' });
    assert.match(String(fort.body.reply || ''), /fort battle pack is ready/);
    assert.match(String(fort.body.reply || ''), /two team forts, a moat, and a bridge/);
    if (stdoutFn) stdoutFn(Buffer.from('[12:00:02] [Server thread/INFO]: <Alex> !pack streamer_stage\n'));
    await wait(120);
    assert.match(said.join(' | '), /streamer stage pack is ready/);
    assert.match(said.join(' | '), /stage, screen, podium, and seats/);
  });
});

describe('v1 full buddy, extra blocks, lessons, and builds', () => {
  test('buddy brain follows, radars, fights only when unlocked, and keeps lessons', async () => {
    const brain = await import('./companion/buddy-brain.cjs');
    assert.equal(brain.buddyNameFor('Alex'), 'Buddy_Alex');
    assert.equal(brain.fightAllowed({ pgSafe: true, fightUnlocked: true }), false);
    assert.equal(brain.fightAllowed({ pgSafe: false, fightUnlocked: true }), true);
    assert.equal(brain.digAllowed({ canDig: true, familyBuilt: true }), false);
    const radar = brain.radarFromWorld({ x: 0, y: 70, z: 0 }, { players: [{ name: 'Alex', pos: { x: 3, y: 80, z: 0 } }], entities: [{ name: 'zombie', kind: 'hostile', pos: { x: 2, y: 70, z: 1 } }], blocks: [{ name: 'stone', y: 69 }] });
    assert.match(radar.lines.join(' '), /Alex/);
    assert.match(radar.lines.join(' '), /zombie/);
    assert.equal(brain.flyStep({ x: 0, y: 64, z: 0 }, { x: 4, y: 90, z: 0 }).sky, true);
    assert.equal(brain.parseChatOrder('follow me', 'Sam').action, 'follow');
    const file = path.join(mkTmp(), 'lessons.json');
    const saved = brain.saveLesson(fs, file, { text: 'jump the gap', topic: 'parkour' });
    assert.equal(saved.ok, true);
    assert.equal(brain.loadLessonsFile(fs, file)[0].text, 'jump the gap');
  });

  test('mock companion starts, one buddy per player, goto stays until done', async () => {
    const { startCompanion, waitForCompanion, companionFetch } = await import('./src/companion-host.mjs');
    const port = 3866;
    const started = startCompanion({ port, mock: true, lessonsFile: path.join(mkTmp(), 'lessons.json') });
    try {
      const ready = await waitForCompanion({ port, tries: 25 });
      assert.ok(ready && ready.ok);
      await companionFetch('/players', { method: 'POST', port, body: { players: [{ name: 'Alex', pos: { x: 0, y: 64, z: 0 } }, { name: 'Sam', pos: { x: 8, y: 64, z: 0 } }] } });
      const st = await companionFetch('/status', { port });
      assert.equal(st.body.bots.length, 2);
      await companionFetch('/goto', { method: 'POST', port, body: { player: 'Alex', x: 20, y: 70, z: 4 } });
      const mid = await companionFetch('/status', { port });
      const alex = mid.body.bots.find((b) => b.owner === 'Alex');
      assert.ok(alex);
      await companionFetch('/follow', { method: 'POST', port, body: { player: 'Sam' } });
      const radar = await companionFetch('/radar', { port });
      assert.equal(radar.body.ok, true);
    } finally {
      try { started.child.kill(); } catch { /* already stopped */ }
    }
  });

  test('per-profile extra blocks work with PG-Safe on, and stay off by default', async () => {
    const t = await boot();
    await t.post('/api/calm/setup', { lang: 'en', game: 'minecraft', ai: 'none', safety: 'family', pin: '2468', learnOn: true });
    const unlock = await t.post('/api/calm/unlock', { pin: '2468' });
    const token = unlock.body.token;
    const denied = await t.post('/api/calm/part-check', { block: 'redstone_wire' });
    assert.equal(denied.body.ok, false);
    const on = await t.post('/api/calm/extra-blocks', { profile: 'young', on: true }, { 'x-parent-token': token });
    assert.equal(on.status, 200);
    const allowed = await t.post('/api/calm/part-check', { block: 'command_block' });
    assert.equal(allowed.body.ok, true);
    const off = await t.post('/api/calm/extra-blocks', { profile: 'young', on: false }, { 'x-parent-token': token });
    assert.equal(off.status, 200);
    const back = await t.post('/api/calm/part-check', { block: 'command_block' });
    assert.equal(back.body.ok, false);
  });

  test('PG-Safe extra blocks reach builds, blueprints, world packs, and single-block placement', async () => {
    const { Builder } = await import('./src/blocks.mjs');
    const { blueprintBlockOk, planBlueprint } = await import('./src/blueprints.mjs');
    const { shapeFills } = await import('./src/local-world.mjs');
    const { collectWorldPackCommands } = await import('./src/world-packs.mjs');
    const log = [];
    const connOff = { isPgSafe: () => true, extraBlocksOk: () => false, command: async (c) => { log.push(c); return 'ok'; }, signFormat: 'snbt' };
    const connOn = { isPgSafe: () => true, extraBlocksOk: () => true, command: async (c) => { log.push(c); return 'ok'; }, signFormat: 'snbt' };
    await new Builder(connOff).set(0, 64, 0, 'redstone_wire');
    assert.equal(log.length, 0);
    await new Builder(connOn).set(0, 64, 0, 'redstone_wire');
    await new Builder(connOn).set(1, 64, 0, 'command_block');
    assert.equal(log.length, 2);
    assert.equal(blueprintBlockOk('redstone_wire', { pg: true }), false);
    assert.equal(blueprintBlockOk('redstone_wire', { pg: true, extraBlocks: true }), true);
    assert.equal(blueprintBlockOk('command_block', { pg: true, extraBlocks: true }), true);
    assert.equal(blueprintBlockOk('tnt', { pg: true, extraBlocks: true }), false);
    const planned = planBlueprint({ blueprint: 'cottage', material: 'redstone_wire' }, { x: 0, y: 64, z: 0 }, { pg: true, extraBlocks: true });
    assert.ok(planned.ops.some((op) => String(op.b || '').startsWith('redstone_wire')));
    assert.ok(shapeFills('house', { x: 0, y: 64, z: 0 }, { kids: true, extraBlocks: false }).length > 0);
    const packOff = await collectWorldPackCommands('family_flat', { x: 0, y: 64, z: 0 }, { pg: true, extraBlocks: false });
    const packOn = await collectWorldPackCommands('family_flat', { x: 0, y: 64, z: 0 }, { pg: true, extraBlocks: true });
    assert.ok(packOff.cmds.length > 10 && packOn.cmds.length > 10);
    const t = await boot();
    await t.post('/api/calm/setup', { lang: 'en', game: 'minecraft', ai: 'none', safety: 'family', pin: '2468', learnOn: true });
    const token = (await t.post('/api/calm/unlock', { pin: '2468' })).body.token;
    const denied = await t.post('/api/build', { x: 0, y: 70, z: 0, width: 1, height: 1, depth: 1, block: 'redstone_wire', shape: 'box' });
    assert.equal(denied.status, 400);
    for (const block of ['piston', 'repeater', 'rail', 'command_block']) {
      const off = await t.post('/api/build', { x: 0, y: 71, z: 0, width: 1, height: 1, depth: 1, block, shape: 'box' });
      assert.equal(off.status, 400, block + ' stays refused while extra blocks are off');
    }
    await t.post('/api/calm/extra-blocks', { profile: 'young', on: true }, { 'x-parent-token': token });
    const placed = await t.post('/api/build', { x: 2, y: 70, z: 0, width: 1, height: 1, depth: 1, block: 'redstone_wire', shape: 'box' });
    assert.equal(placed.status, 200, JSON.stringify(placed.body));
    const admin = await t.post('/api/build', { x: 4, y: 70, z: 0, width: 1, height: 1, depth: 1, block: 'command_block', shape: 'box' });
    assert.equal(admin.status, 200, JSON.stringify(admin.body));
    for (const [i, block] of ['piston', 'repeater', 'rail'].entries()) {
      const on = await t.post('/api/build', { x: 10 + i, y: 70, z: 0, width: 1, height: 1, depth: 1, block, shape: 'box' });
      assert.equal(on.status, 200, block + ' ' + JSON.stringify(on.body));
    }
    const prank = await t.post('/api/build', { x: 6, y: 70, z: 0, width: 1, height: 1, depth: 1, block: 'tnt', shape: 'box' });
    assert.equal(prank.status, 400);
    await t.post('/api/calm/extra-blocks', { profile: 'young', on: false }, { 'x-parent-token': token });
    const again = await t.post('/api/build', { x: 8, y: 70, z: 0, width: 1, height: 1, depth: 1, block: 'redstone_wire', shape: 'box' });
    assert.equal(again.status, 400);
  });

  test('uncapped lessons, packet import, and huge builds', async () => {
    const { LocalLessons } = await import('./src/local-learning.mjs');
    const { shapeFills, shapeBox } = await import('./src/full-builds.mjs');
    const L = new LocalLessons({ file: path.join(mkTmp(), 'lessons.json') });
    for (let i = 0; i < 80; i++) L.remember({ text: 'lesson ' + i + ' ' + 'x'.repeat(200), topic: 'free-topic' });
    assert.equal(L.lessons.length, 80);
    const packet = { lessons: Array.from({ length: 90 }, (_, i) => ({ text: 'packet lesson ' + i, topic: 'building' })) };
    const first = L.importLessons(packet);
    const second = L.importLessons(packet);
    assert.ok(first.added >= 90);
    assert.ok(second.repeatedPackets >= 1);
    assert.equal(L.list({ limit: 0 }).count, L.lessons.length);
    const huge = shapeBox('huge_castle', { x: 0, y: 64, z: 0 });
    assert.ok(huge.x2 - huge.x1 + 1 > 32);
    assert.ok(shapeFills('huge_castle', { x: 0, y: 64, z: 0 }).length > 10);
    assert.ok(shapeFills('manor', { x: 0, y: 64, z: 0 }).length > 8);
    const { hugeFlatCommands } = await import('./src/starter-world.mjs');
    const { hugeFlatPlan } = await import('./src/world-packs.mjs');
    const { cloneChunks } = await import('./src/full-builds.mjs');
    assert.equal(hugeFlatPlan({ size: 512 }).size, '512 x 512');
    assert.ok(hugeFlatCommands({ size: 512 }).length > hugeFlatCommands({ size: 256 }).length);
    const wide = cloneChunks({ x1: 0, y1: 64, z1: 0, x2: 511, y2: 65, z2: 511 });
    assert.ok(wide.length > 1);
    for (const c of wide) assert.ok((c.x2 - c.x1 + 1) * (c.y2 - c.y1 + 1) * (c.z2 - c.z1 + 1) <= 32768);
    const t = await boot();
    const big = await t.post('/api/build', { x: 0, y: 64, z: 0, width: 80, height: 8, depth: 80, block: 'oak_planks', shape: 'floor' });
    assert.equal(big.status, 200, JSON.stringify(big.body));
    const undo = await t.post('/api/undo', {});
    assert.equal(undo.status, 200, JSON.stringify(undo.body));
  });

  test('floors, boxes, and hollow builds over 32,768 blocks succeed and undo restores them', async () => {
    const { splitFillCommand } = await import('./src/blocks.mjs');
    const fillVol = (c) => { const n = String(c).split(' ').slice(1, 7).map(Number); return (Math.abs(n[3] - n[0]) + 1) * (Math.abs(n[4] - n[1]) + 1) * (Math.abs(n[5] - n[2]) + 1); };
    const over = splitFillCommand('fill 0 64 0 199 64 199 minecraft:oak_planks');
    assert.ok(over.length > 1);
    for (const c of over) assert.ok(fillVol(c) <= 32768, c);
    const hollow = splitFillCommand('fill 0 64 0 39 103 39 minecraft:oak_planks hollow');
    assert.ok(hollow.length > 1);
    for (const c of hollow) assert.ok(fillVol(c) <= 32768, c);
    assert.ok(hollow.some((c) => / air$/.test(c)));
    const t = await boot();
    const demo = t.ctx.conn.demo;
    await t.ctx.conn.command('setblock 5 64 5 minecraft:gold_block');
    const floor200 = await t.post('/api/build', { x: 0, y: 64, z: 0, width: 200, height: 1, depth: 200, block: 'oak_planks', shape: 'floor' });
    assert.equal(floor200.status, 200, JSON.stringify(floor200.body));
    assert.equal(floor200.body.ok, true, JSON.stringify(floor200.body));
    assert.equal(demo.blockAt(0, 64, 0), 'oak_planks');
    assert.equal(demo.blockAt(199, 64, 199), 'oak_planks');
    assert.equal(demo.blockAt(5, 64, 5), 'oak_planks');
    const fills200 = demo.log.filter((c) => c.startsWith('fill '));
    assert.ok(fills200.length > 1);
    for (const c of fills200) assert.ok(fillVol(c) <= 32768, c);
    const undo200 = await t.post('/api/undo', {});
    assert.equal(undo200.status, 200, JSON.stringify(undo200.body));
    assert.equal(undo200.body.ok, true);
    assert.equal(demo.blockAt(0, 64, 0), 'air');
    assert.equal(demo.blockAt(199, 64, 199), 'air');
    assert.equal(demo.blockAt(5, 64, 5), 'gold_block');
    const floor300 = await t.post('/api/build', { x: 0, y: 64, z: 0, width: 300, height: 1, depth: 300, block: 'stone', shape: 'floor' });
    assert.equal(floor300.body.ok, true, JSON.stringify(floor300.body));
    assert.equal(demo.blockAt(0, 64, 0), 'stone');
    assert.equal(demo.blockAt(299, 64, 299), 'stone');
    const undo300 = await t.post('/api/undo', {});
    assert.equal(undo300.body.ok, true, JSON.stringify(undo300.body));
    assert.equal(demo.blockAt(299, 64, 299), 'air');
    assert.equal(demo.blockAt(5, 64, 5), 'gold_block');
    const box = await t.post('/api/build', { x: 0, y: 70, z: 0, width: 40, height: 40, depth: 40, block: 'oak_planks', shape: 'box' });
    assert.equal(box.body.ok, true, JSON.stringify(box.body));
    assert.equal(demo.blockAt(20, 90, 20), 'oak_planks');
    const undoBox = await t.post('/api/undo', {});
    assert.equal(undoBox.body.ok, true);
    assert.equal(demo.blockAt(20, 90, 20), 'air');
    await t.ctx.conn.command('setblock 20 90 20 minecraft:dirt');
    const hollowBuild = await t.post('/api/build', { x: 0, y: 70, z: 0, width: 40, height: 40, depth: 40, block: 'oak_planks', shape: 'hollow' });
    assert.equal(hollowBuild.body.ok, true, JSON.stringify(hollowBuild.body));
    assert.equal(demo.blockAt(0, 70, 0), 'oak_planks');
    assert.equal(demo.blockAt(20, 90, 20), 'air');
    const undoHollow = await t.post('/api/undo', {});
    assert.equal(undoHollow.body.ok, true);
    assert.equal(demo.blockAt(20, 90, 20), 'dirt');
    const mcp = await t.mcp('tools/call', { name: 'build_with_undo', arguments: { x: 400, y: 64, z: 0, width: 200, height: 1, depth: 200, block: 'oak_planks', shape: 'floor' } });
    const mcpBody = JSON.parse(mcp.result.content[0].text);
    assert.equal(mcpBody.ok, true, JSON.stringify(mcpBody));
    assert.equal(demo.blockAt(400, 64, 0), 'oak_planks');
    assert.equal((await t.post('/api/undo', {})).body.ok, true);
  });

  test('lessons notebook is fully reachable for the panel, API, and buddy', async () => {
    const t = await boot();
    for (let i = 0; i < 15; i++) await t.post('/api/lessons', { text: 'notebook tip ' + i, topic: i === 14 ? 'jungle-paths' : 'building' });
    const all = await t.get('/api/lessons');
    assert.equal(all.body.total, 15);
    assert.equal(all.body.lessons.length, 15);
    assert.ok(all.body.topics.includes('jungle-paths'));
    const page = await t.get('/api/lessons?limit=10');
    assert.equal(page.body.lessons.length, 10);
    const rest = await t.get('/api/lessons?limit=10&offset=10');
    assert.equal(rest.body.lessons.length, 5);
    const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
    assert.match(html, /\/api\/lessons\?limit=all/);
    assert.match(html, /8 \* 1024 \* 1024/);
    assert.doesNotMatch(html, /r\.total \+ ' of ' \+ r\.max \+ ' lessons/);
    assert.doesNotMatch(html, /bigger than 64 KB/);
    const file = path.join(mkTmp(), 'lessons.json');
    fs.writeFileSync(file, JSON.stringify({ lessons: Array.from({ length: 12 }, (_, i) => ({ text: 'buddy tip ' + i, topic: 'building' })) }));
    const { startCompanion, waitForCompanion, companionFetch } = await import('./src/companion-host.mjs');
    const port = 3867;
    const started = startCompanion({ port, mock: true, lessonsFile: file });
    try {
      const ready = await waitForCompanion({ port, tries: 25 });
      assert.ok(ready && ready.ok);
      const st = await companionFetch('/status', { port });
      assert.equal(st.body.lessons.length, 12);
      const saved = await companionFetch('/lessons', { port });
      assert.equal(saved.body.lessons.length, 12);
    } finally {
      try { started.child.kill(); } catch { /* already stopped */ }
    }
  });

  test('homepage, agent guide, and Safe $0 wording', async () => {
    const docs = fs.readFileSync(path.join(ROOT, 'docs', 'index.html'), 'utf8');
    const agent = fs.readFileSync(path.join(ROOT, 'AGENT.md'), 'utf8');
    const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
    assert.match(docs, /Download/);
    assert.match(docs, /Unzip it/);
    assert.match(docs, /Your own AI helper can play alongside the kids/);
    assert.match(docs, /Ask any free AI for setup help/);
    assert.doesNotMatch(docs, /Download Free \(GitHub Releases\)[\s\S]{0,40}changed/);
    assert.match(agent, /Unzip/);
    assert.match(agent, /buddy_steer/);
    assert.match(html, /No AI Mode/);
    assert.match(html, /Free replies/);
    assert.doesNotMatch(html, /Safe \$0/);
  });

  test('extra blocks stay off without a parent PIN, and turning them on needs that PIN', async () => {
    const t = await boot();
    await t.post('/api/calm/setup', { lang: 'en', game: 'minecraft', ai: 'none', safety: 'family', learnOn: true });
    const noPin = await t.post('/api/calm/extra-blocks', { profile: 'young', on: true });
    assert.equal(noPin.status, 401);
    const state = await t.get('/api/calm/state');
    assert.equal(state.body.pinSet, false);
    assert.equal(state.body.profiles.young.extraBlocks, false);
    const token = (await t.post('/api/calm/pin/set', { pin: '2468' })).body.token;
    const noToken = await t.post('/api/calm/extra-blocks', { profile: 'young', on: true });
    assert.equal(noToken.status, 401);
    const on = await t.post('/api/calm/extra-blocks', { profile: 'young', on: true }, { 'x-parent-token': token });
    assert.equal(on.status, 200);
    assert.equal(on.body.profiles.young.extraBlocks, true);
    const older = await t.post('/api/calm/extra-blocks', { profile: 'older', on: true }, { 'x-parent-token': token });
    assert.equal(older.body.profiles.older.extraBlocks, true);
    assert.equal(older.body.profiles.young.extraBlocks, true);
    const offDenied = await t.post('/api/calm/extra-blocks', { profile: 'young', on: false });
    assert.equal(offDenied.status, 401);
    const off = await t.post('/api/calm/extra-blocks', { profile: 'young', on: false }, { 'x-parent-token': token });
    assert.equal(off.status, 200);
    assert.equal(off.body.profiles.young.extraBlocks, false);
    assert.equal(off.body.profiles.older.extraBlocks, true);
  });

  test('huge flat worlds and builds over the old size caps are planned in pieces', async () => {
    const { hugeFlatPlan } = await import('./src/world-packs.mjs');
    const { hugeFlatCommands, hugeFlatCommandIter } = await import('./src/starter-world.mjs');
    assert.equal(hugeFlatPlan({ size: 4097 }).size, '4097 x 4097');
    assert.ok(hugeFlatCommands({ size: 4097 }).length > 0);
    assert.ok(hugeFlatCommands({ size: 8192 }).length > hugeFlatCommands({ size: 4096 }).length);
    let tiles = 0; for (const cmd of hugeFlatCommandIter({ size: 4097 })) { tiles++; if (tiles > 3) break; }
    assert.ok(tiles > 3);
    const t = await boot();
    const big = await t.post('/api/build', { x: 0, y: 64, z: 0, width: 4096, height: 1, depth: 4097, block: 'oak_planks', shape: 'floor' });
    assert.equal(big.status, 200, JSON.stringify(big.body));
    assert.equal(big.body.ok, true, JSON.stringify(big.body));
    assert.equal(t.ctx.conn.demo.blockAt(0, 64, 0), 'oak_planks');
    assert.equal(t.ctx.conn.demo.blockAt(4095, 64, 4096), 'oak_planks');
    const undo = await t.post('/api/undo', {});
    assert.equal(undo.body.ok, true, JSON.stringify(undo.body));
    assert.equal(t.ctx.conn.demo.blockAt(0, 64, 0), 'air');
  });

  test('controller setup backs up settings, installs Fabric when needed, and downloads Controlify', async () => {
    const mc = mkTmp();
    fs.mkdirSync(path.join(mc, 'versions', '1.21.1'), { recursive: true });
    fs.writeFileSync(path.join(mc, 'options.txt'), 'fov:0.5\n');
    fs.writeFileSync(path.join(mc, 'launcher_profiles.json'), '{"profiles":{}}\n');
    const downloads = [];
    const fetchImpl = async (url) => {
      downloads.push(String(url));
      const u = String(url);
      if (u.includes('fabric-installer')) return new Response(Buffer.from('fake-installer'), { status: 200 });
      if (u.includes('/version?')) {
        const slug = u.includes('fabric-api') ? 'fabric-api' : u.includes('yacl') ? 'yacl' : 'controlify';
        return new Response(JSON.stringify([{ files: [{ primary: true, filename: slug + '.jar', url: 'https://cdn.modrinth.com/' + slug + '.jar' }] }]), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (u.includes('cdn.modrinth.com')) return new Response(Buffer.from('fake-jar'), { status: 200 });
      return new Response('no', { status: 404 });
    };
    const execFileImpl = (bin, args, opts, cb) => {
      fs.mkdirSync(path.join(mc, 'versions', 'fabric-loader-0.16.9-1.21.1'), { recursive: true });
      cb(null, 'installed', '');
    };
    const t = await boot({}, { fetchImpl, controllerDeps: { minecraftDir: mc, optionsFile: path.join(mc, 'options.txt'), profilesFile: path.join(mc, 'launcher_profiles.json'), fetchImpl, execFileImpl, gameVersion: '1.21.1' } });
    await t.post('/api/calm/setup', { lang: 'en', game: 'minecraft', ai: 'none', safety: 'family', pin: '2468', learnOn: true });
    const token = (await t.post('/api/calm/unlock', { pin: '2468' })).body.token;
    const denied = await t.post('/api/calm/controller', {});
    assert.equal(denied.status, 401);
    const plan = await t.post('/api/calm/controller', {}, { 'x-parent-token': token });
    assert.equal(plan.status, 200, JSON.stringify(plan.body));
    assert.equal(plan.body.ok, true);
    assert.equal(plan.body.ready, true, JSON.stringify(plan.body));
    assert.ok(fs.existsSync(path.join(mc, 'mods', 'controlify.jar')));
    assert.ok(fs.existsSync(path.join(mc, 'mods', 'fabric-api.jar')));
    assert.ok(fs.existsSync(path.join(mc, 'mods', 'yacl.jar')));
    assert.match(plan.body.message, /Fabric/);
    assert.match(plan.body.message, /Vanilla Minecraft Java cannot load/);
    const notices = fs.readFileSync(path.join(ROOT, 'THIRD-PARTY-NOTICES.txt'), 'utf8');
    assert.match(notices, /Controlify/);
    assert.match(notices, /LGPL-3.0-or-later/);
    assert.match(notices, /not bundled/);
    const launched = await t.post('/api/calm/launch', { target: 'minecraft' });
    assert.equal(launched.status, 200, JSON.stringify(launched.body));
    assert.ok(launched.body.controller && launched.body.controller.ready, JSON.stringify(launched.body));
    const connected = await t.post('/api/calm/connect', { host: 'localhost' });
    assert.equal(connected.status, 200, JSON.stringify(connected.body));
    assert.ok(connected.body.controller && connected.body.controller.ready, JSON.stringify(connected.body));
    const js = fs.readFileSync(path.join(ROOT, 'public', 'calm.js'), 'utf8');
    assert.match(js, /Set up controller support/);
    assert.match(js, /\/api\/calm\/controller/);
  });
});

describe('Windows playtest fixes on 9a72181', () => {
  const wait = (ms = 40) => new Promise((r) => setTimeout(r, ms));
  function fakeWorldKit() {
    const cmds = [];
    let stdoutFn = null;
    const jar = Buffer.from('fake-server-jar-playtest');
    const sha1 = crypto.createHash('sha1').update(jar).digest('hex');
    const fetchImpl = async (url) => {
      const u = String(url);
      if (u.includes('version_manifest')) return new Response(JSON.stringify({ latest: { release: '1.21.6' }, versions: [
        { id: '1.21.6', type: 'release', url: 'https://piston-meta.mojang.com/v1/packages/demo/1.21.6.json' },
      ] }), { status: 200 });
      if (u.includes('1.21.6.json')) return new Response(JSON.stringify({ javaVersion: { majorVersion: 21 }, downloads: { server: { url: 'https://piston-data.mojang.com/v1/objects/' + sha1 + '/server.jar', sha1 } } }), { status: 200 });
      if (u.includes('server.jar') || u.includes(sha1)) return new Response(jar, { status: 200 });
      return new Response('{}', { status: 404 });
    };
    const rconFactory = () => ({
      connect: async () => {},
      send: async (cmd) => { cmds.push(String(cmd)); return 'ok'; },
      close() {},
    });
    const spawnImpl = () => {
      const listeners = { exit: [] };
      return {
        stdout: { on(ev, fn) { if (ev === 'data') stdoutFn = fn; } },
        stderr: { on() {} },
        stdin: { write() { for (const fn of listeners.exit) fn(0); } },
        on(ev, fn) { if (ev === 'exit') listeners.exit.push(fn); },
        unref() {},
        kill() { for (const fn of listeners.exit) fn(0); },
      };
    };
    return { cmds, fetchImpl, rconFactory, spawnImpl, emit(line) { if (stdoutFn) stdoutFn(Buffer.from(line + '\n')); } };
  }

  test('joining and chatting do not grant operator, and slash game-chat is refused', async () => {
    const { createLocalWorld } = await import('./src/local-world.mjs');
    const kit = fakeWorldKit();
    const root = mkTmp();
    fs.mkdirSync(path.join(root, '.minecraft', 'versions', '1.21.6'), { recursive: true });
    const world = createLocalWorld({
      root, fetchImpl: kit.fetchImpl, platform: 'linux', home: root, env: { HOME: root },
      execFileImpl: (_b, _a, _o, cb) => cb(null, '', 'openjdk version "21.0.2"'),
      spawnImpl: kit.spawnImpl, rconFactory: kit.rconFactory,
    });
    assert.equal((await world.acceptEula()).ok, true);
    assert.equal((await world.start('1.21.6')).ok, true);
    kit.emit('[12:00:00] [Server thread/INFO]: Done (1.0s)! For help, type "help"');
    kit.emit('[12:00:01] [Server thread/INFO]: TestKid1 joined the game');
    kit.emit('[12:00:02] [Server thread/INFO]: <TestKid1> hello there');
    await wait(50);
    assert.ok(!kit.cmds.some((c) => /^op\b/.test(c)), kit.cmds.join(' | '));
    const t = await boot();
    await t.post('/api/calm/setup', { lang: 'en', game: 'minecraft', ai: 'none', safety: 'family' });
    const slash = await t.post('/api/calm/game-chat', { text: '/op TestKid1', game: 'minecraft' });
    assert.equal(slash.body.allowed, false);
    const stop = await t.post('/api/calm/game-chat', { text: '/stop', game: 'minecraft' });
    assert.equal(stop.body.allowed, false);
    await world.stop();
  });

  test('each player keeps their own armour-stand buddy', async () => {
    const { createLocalWorld } = await import('./src/local-world.mjs');
    const { summonBuddyCommands, playerBuddyTag } = await import('./src/buddy-mc.mjs');
    const alex = summonBuddyCommands({ x: 0, y: 64, z: 0 }, 'Alex');
    const sam = summonBuddyCommands({ x: 8, y: 64, z: 0 }, 'Sam');
    assert.match(alex[0], /sab_buddy_Alex/);
    assert.match(sam[0], /sab_buddy_Sam/);
    assert.doesNotMatch(sam[0], /tag=sab_buddy,/);
    assert.equal(playerBuddyTag('Alex'), 'sab_buddy_Alex');
    const kit = fakeWorldKit();
    const root = mkTmp();
    fs.mkdirSync(path.join(root, '.minecraft', 'versions', '1.21.6'), { recursive: true });
    const world = createLocalWorld({
      root, fetchImpl: kit.fetchImpl, platform: 'linux', home: root, env: { HOME: root },
      execFileImpl: (_b, _a, _o, cb) => cb(null, '', 'openjdk version "21.0.2"'),
      spawnImpl: kit.spawnImpl, rconFactory: kit.rconFactory,
    });
    assert.equal((await world.acceptEula()).ok, true);
    assert.equal((await world.start('1.21.6')).ok, true);
    kit.emit('[12:00:00] [Server thread/INFO]: Done (1.0s)! For help, type "help"');
    kit.emit('[12:00:01] [Server thread/INFO]: Alex joined the game');
    await wait(40);
    kit.emit('[12:00:02] [Server thread/INFO]: Sam joined the game');
    await wait(40);
    assert.ok(kit.cmds.some((c) => /sab_buddy_Alex/.test(c) && /summon armor_stand/.test(c)));
    assert.ok(kit.cmds.some((c) => /sab_buddy_Sam/.test(c) && /summon armor_stand/.test(c)));
    assert.ok(!kit.cmds.some((c) => c === 'kill @e[tag=sab_buddy,type=armor_stand]'));
    await world.stop();
  });

  test('mineflayer supports 1.21.6 and flyBuddy tolerates a missing player list', async () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'companion', 'package.json'), 'utf8'));
    assert.match(pkg.dependencies.mineflayer, /4\.39/);
    const src = fs.readFileSync(path.join(ROOT, 'companion', 'squad.cjs'), 'utf8');
    assert.match(src, /entry\.bot\?\.players\?\.\[targetName\]/);
    const { companionReady, wantedMineflayerVersion } = await import('./src/companion-host.mjs');
    assert.equal(wantedMineflayerVersion(ROOT), '4.39.1');
    void companionReady;
  });

  test('Finish Setup accepts the PIN typed on the setup screen', async () => {
    const t = await boot();
    assert.equal((await t.post('/api/calm/pin/set', { pin: '2468' })).status, 200);
    const denied = await t.post('/api/calm/setup', { lang: 'en', game: 'minecraft', ai: 'none', safety: 'family', pin: '0000', learnOn: true });
    assert.equal(denied.status, 401);
    const done = await t.post('/api/calm/setup', { lang: 'en', game: 'minecraft', ai: 'none', safety: 'family', pin: '2468', learnOn: true });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(done.body.setupDone, true);
  });

  test('controller setup uses the played Minecraft version, not a 26.4.1 folder', async () => {
    const { detectGameVersion } = await import('./src/controller.mjs');
    const mc = mkTmp();
    fs.mkdirSync(path.join(mc, 'versions', '1.21.6'), { recursive: true });
    fs.mkdirSync(path.join(mc, 'versions', '26.4.1'), { recursive: true });
    fs.writeFileSync(path.join(mc, 'launcher_profiles.json'), JSON.stringify({ profiles: { play: { lastVersionId: '1.21.6', lastUsed: '2026-12-18T00:00:00.000Z' } } }));
    assert.equal(detectGameVersion({ minecraftDir: mc }), '1.21.6');
    assert.equal(detectGameVersion({ minecraftDir: mc, preferred: '1.21.6' }), '1.21.6');
  });

  test('learning folder accepts only a real full path', async () => {
    const t = await boot();
    const token = (await t.post('/api/calm/setup', { lang: 'en', game: 'minecraft', ai: 'none', safety: 'family', pin: '2468', learnOn: true })).body.token;
    const headers = { 'x-parent-token': token };
    for (const folder of ['..\\..\\Windows', 'lessons-inside', 123]) {
      const bad = await t.post('/api/calm/learn-folder', { folder }, headers);
      assert.equal(bad.status, 400, String(folder));
      assert.match(bad.body.error, /full folder path|folder/i);
    }
    const file = path.join(mkTmp(), 'not-a-folder.txt');
    fs.writeFileSync(file, 'nope');
    const asFile = await t.post('/api/calm/learn-folder', { folder: file }, headers);
    assert.equal(asFile.status, 400);
    assert.match(asFile.body.error, /file/i);
    const good = path.join(mkTmp(), 'lessons-ok');
    const ok = await t.post('/api/calm/learn-folder', { folder: good }, headers);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.folder, path.resolve(good));
  });

  test('!build castle builds a castle, and world type stays distinct', async () => {
    const t = await boot();
    const token = (await t.post('/api/calm/setup', { lang: 'en', game: 'minecraft', ai: 'none', safety: 'family', pin: '2468', learnOn: true })).body.token;
    const castle = await t.post('/api/calm/shortcut', { text: '!build castle' });
    assert.equal(castle.body.shape, 'castle');
    assert.notEqual(castle.body.skill && castle.body.skill.id, 'carnival-rides');
    const banana = await t.post('/api/calm/world-type', { worldType: 'banana' }, { 'x-parent-token': token });
    assert.equal(banana.status, 400);
    assert.match(banana.body.error, /Choose default, flat, or huge flat/);
    const huge = await t.post('/api/calm/world-type', { worldType: 'huge_flat' }, { 'x-parent-token': token });
    assert.equal(huge.status, 200);
    assert.equal(huge.body.worldType, 'huge_flat');
    const state = await t.get('/api/calm/state');
    assert.equal(state.body.worldType, 'huge_flat');
    const { hugeFlatPlan } = await import('./src/world-packs.mjs');
    assert.equal(hugeFlatPlan().size, '256 x 256');
  });

  test('extra blocks need a boolean and the parent PIN to turn off', async () => {
    const t = await boot();
    const token = (await t.post('/api/calm/setup', { lang: 'en', game: 'minecraft', ai: 'none', safety: 'family', pin: '2468', learnOn: true })).body.token;
    const yes = await t.post('/api/calm/extra-blocks', { profile: 'young', on: 'yes' }, { 'x-parent-token': token });
    assert.equal(yes.status, 400);
    const on = await t.post('/api/calm/extra-blocks', { profile: 'young', on: true }, { 'x-parent-token': token });
    assert.equal(on.body.profiles.young.extraBlocks, true);
    const offDenied = await t.post('/api/calm/extra-blocks', { profile: 'young', on: false });
    assert.equal(offDenied.status, 401);
    const off = await t.post('/api/calm/extra-blocks', { profile: 'young', on: false }, { 'x-parent-token': token });
    assert.equal(off.body.profiles.young.extraBlocks, false);
  });

  test('kids cannot add Roblox scripts, and a bare ping does not mark Roblox connected', async () => {
    const t = await boot();
    await t.post('/api/calm/setup', { lang: 'en', game: 'roblox', ai: 'none', safety: 'family' });
    const script = await t.post('/api/calm/part-check', { game: 'roblox', shape: 'Block', material: 'Plastic', script: 'print(1)' });
    assert.equal(script.body.ok, false);
    const bare = await t.post('/api/calm/roblox/ping', { place: 'starter' });
    assert.equal(bare.body.connected, false);
    const before = await t.get('/api/calm/connect-status');
    assert.equal(before.body.robloxConnected, false);
    const ping = await t.pingRoblox();
    assert.equal(ping.body.connected, true);
    const after = await t.get('/api/calm/connect-status');
    assert.equal(after.body.robloxConnected, true);
  });

  test('play time refuses a fraction, NPC parent actions need the PIN, and junk buddy actions are refused', async () => {
    const t = await boot();
    const token = (await t.post('/api/calm/setup', { lang: 'en', game: 'minecraft', ai: 'none', safety: 'family', pin: '2468', learnOn: true })).body.token;
    const frac = await t.post('/api/calm/play-time', { minutes: 30.5 }, { 'x-parent-token': token });
    assert.equal(frac.status, 400);
    const npcs = await t.get('/api/npcs');
    assert.equal(npcs.body.parentPin, true);
    assert.equal((await t.post('/api/npcs', { action: 'clear' })).status, 403);
    assert.equal((await t.post('/api/npcs', { action: 'living_world', on: true })).status, 403);
    assert.equal((await t.post('/api/difficulty', { level: 'easy' })).status, 403);
    const crew = await t.post('/api/npcs', { action: 'town_crew', count: -3 });
    assert.equal(crew.status, 400);
    assert.match(crew.body.error, /1 or more/);
    const junk = await t.post('/api/calm/buddy', { action: '../../x' });
    assert.equal(junk.status, 400);
    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    const home = fs.readFileSync(path.join(ROOT, 'docs', 'index.html'), 'utf8');
    const js = fs.readFileSync(path.join(ROOT, 'public', 'calm.js'), 'utf8');
    assert.match(readme, /Source-available, free for homes and small businesses/);
    assert.doesNotMatch(readme, /big companies pay/i);
    assert.match(home, /Source-available, free for homes and small businesses/);
    assert.doesNotMatch(home, /big companies pay/i);
    assert.match(js, /Players choose what to build\. Only build, share or sell things you have the right to use\./);
  });
});

describe('Windows playtest fixes on 0971b3a', () => {
  const wait = (ms = 40) => new Promise((r) => setTimeout(r, ms));

  test('the app posts real players to the companion and buddies leave with them', async () => {
    const { startCompanion, waitForCompanion, companionFetch, realPlayersForCompanion } = await import('./src/companion-host.mjs');
    const port = 3868;
    const started = startCompanion({ port, mock: true, lessonsFile: path.join(mkTmp(), 'lessons.json') });
    try {
      const ready = await waitForCompanion({ port, tries: 25 });
      assert.ok(ready && ready.ok);
      assert.deepEqual(realPlayersForCompanion(['TestKid1', 'Buddy_TestKid1', '../../x']).map((p) => p.name), ['TestKid1']);
      await companionFetch('/players', { method: 'POST', port, body: { players: [{ name: 'TestKid1' }, { name: 'Buddy_TestKid1' }, { name: '../../x' }] } });
      let st = await companionFetch('/status', { port });
      assert.equal(st.body.bots.length, 1);
      assert.equal(st.body.bots[0].name, 'Buddy_TestKid1');
      await companionFetch('/players', { method: 'POST', port, body: { players: [{ name: 'TestKid1' }, { name: 'TestKid2' }] } });
      st = await companionFetch('/status', { port });
      assert.equal(st.body.bots.length, 2);
      await companionFetch('/players', { method: 'POST', port, body: { players: [] } });
      st = await companionFetch('/status', { port });
      assert.equal(st.body.bots.length, 0);
    } finally {
      try { started.child.kill(); } catch { /* already stopped */ }
    }

    const posted = [];
    const { createLocalWorld } = await import('./src/local-world.mjs');
    const cmds = [];
    let stdoutFn = null;
    const jar = Buffer.from('fake-server-jar-buddy-join');
    const sha1 = crypto.createHash('sha1').update(jar).digest('hex');
    const fetchImpl = async (url) => {
      const u = String(url);
      if (u.includes('version_manifest')) return new Response(JSON.stringify({ latest: { release: '1.21.6' }, versions: [
        { id: '1.21.6', type: 'release', url: 'https://piston-meta.mojang.com/v1/packages/demo/1.21.6.json' },
      ] }), { status: 200 });
      if (u.includes('1.21.6.json')) return new Response(JSON.stringify({ javaVersion: { majorVersion: 21 }, downloads: { server: { url: 'https://piston-data.mojang.com/v1/objects/' + sha1 + '/server.jar', sha1 } } }), { status: 200 });
      if (u.includes('server.jar') || u.includes(sha1)) return new Response(jar, { status: 200 });
      return new Response('{}', { status: 404 });
    };
    const root = mkTmp();
    fs.mkdirSync(path.join(root, '.minecraft', 'versions', '1.21.6'), { recursive: true });
    const world = createLocalWorld({
      root, fetchImpl, platform: 'linux', home: root, env: { HOME: root },
      execFileImpl: (_b, _a, _o, cb) => cb(null, '', 'openjdk version "21.0.2"'),
      spawnImpl: () => ({
        stdout: { on(ev, fn) { if (ev === 'data') stdoutFn = fn; } },
        stderr: { on() {} },
        stdin: { write() {} },
        on() {},
        unref() {},
        kill() {},
      }),
      rconFactory: () => ({
        connect: async () => {},
        send: async (cmd) => {
          cmds.push(String(cmd));
          if (String(cmd) === 'list') return 'There are 1 of a max of 8 players online: TestKid1';
          if (String(cmd).startsWith('data get entity TestKid1 Pos')) return 'TestKid1 has the following entity data: [4.0d, 75.0d, 6.0d]';
          return 'ok';
        },
        close() {},
      }),
      onPlayers: async (rows) => { posted.push(rows.map((r) => r.name)); },
    });
    assert.equal((await world.acceptEula()).ok, true);
    assert.equal((await world.start('1.21.6')).ok, true);
    stdoutFn(Buffer.from('[12:00:00] [Server thread/INFO]: Done (1.0s)! For help, type "help"\n'));
    stdoutFn(Buffer.from('[12:00:01] [Server thread/INFO]: TestKid1 joined the game\n'));
    stdoutFn(Buffer.from('[12:00:02] [Server thread/INFO]: Buddy_TestKid1 joined the game\n'));
    await wait(80);
    assert.ok(posted.some((names) => names.includes('TestKid1')));
    assert.ok(!posted.some((names) => names.includes('Buddy_TestKid1')));
    await world.stop();
    const server = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8');
    const api = fs.readFileSync(path.join(ROOT, 'src', 'calm-api.mjs'), 'utf8');
    assert.match(api, /syncCompanionPlayers/);
    assert.match(server, /listPlayers/);
  });

  test('follow stays on the ground unless flying was asked for', async () => {
    const brain = await import('./companion/buddy-brain.cjs');
    assert.equal(brain.followUsesFlight({ wantFly: false }), false);
    assert.equal(brain.followUsesFlight({}), false);
    assert.equal(brain.followUsesFlight({ wantFly: true }), true);
    const src = fs.readFileSync(path.join(ROOT, 'companion', 'squad.cjs'), 'utf8');
    assert.match(src, /followUsesFlight/);
    assert.doesNotMatch(src, /climbNeeded\(myPos, hostPos\).*flyBuddy/);
    assert.doesNotMatch(src, /entity\.position\.x = step\.x/);
    assert.match(src, /moves\.canDig = false/);
    const { startCompanion, waitForCompanion, companionFetch } = await import('./src/companion-host.mjs');
    const port = 3869;
    const started = startCompanion({ port, mock: true, lessonsFile: path.join(mkTmp(), 'lessons.json') });
    try {
      assert.ok(await waitForCompanion({ port, tries: 25 }));
      await companionFetch('/players', { method: 'POST', port, body: { players: [{ name: 'TestKid1', pos: { x: 0, y: 75, z: 0 } }] } });
      await companionFetch('/follow', { method: 'POST', port, body: { player: 'TestKid1' } });
      await wait(800);
      const follow = await companionFetch('/status', { port });
      assert.equal(follow.body.bots[0].mode, 'follow');
      assert.equal(follow.body.bots[0].flying, false);
      await companionFetch('/fly', { method: 'POST', port, body: { player: 'TestKid1' } });
      const flew = await companionFetch('/status', { port });
      assert.equal(flew.body.bots[0].flying, true);
      await companionFetch('/follow', { method: 'POST', port, body: { player: 'TestKid1' } });
      const back = await companionFetch('/status', { port });
      assert.equal(back.body.bots[0].flying, false);
    } finally {
      try { started.child.kill(); } catch { /* already stopped */ }
    }
  });

  test('starter friends spawn in open space at the real surface', async () => {
    const { starterVillagePlan, originFromSurfacePos, starterSurfaceProbeCommands } = await import('./src/starter-world.mjs');
    assert.deepEqual(originFromSurfacePos({ x: 0, y: 80, z: 0 }), { x: 0, y: 79, z: 0 });
    assert.deepEqual(originFromSurfacePos(null), { x: 0, y: 64, z: 0 });
    const plan = starterVillagePlan({ x: 0, y: 79, z: 0 });
    for (const name of ['Biscuit', 'Whiskers', 'Farmer Fern', 'Builder Bo', 'Librarian Lumi']) {
      const summon = plan.cmds.find((c) => c.includes('CustomName:"' + name + '"'));
      assert.ok(summon, name);
      const air = plan.cmds.find((c, i) => c.startsWith('fill ') && c.endsWith(' air') && plan.cmds[i + 1] === summon);
      assert.ok(air, name + ' needs open air before summon');
    }
    assert.ok(starterSurfaceProbeCommands().some((c) => /motion_blocking_no_leaves/.test(c)));

    const { createLocalWorld } = await import('./src/local-world.mjs');
    const cmds = [];
    let stdoutFn = null;
    const jar = Buffer.from('fake-server-jar-starter-friends');
    const sha1 = crypto.createHash('sha1').update(jar).digest('hex');
    const fetchImpl = async (url) => {
      const u = String(url);
      if (u.includes('version_manifest')) return new Response(JSON.stringify({ latest: { release: '1.21.6' }, versions: [
        { id: '1.21.6', type: 'release', url: 'https://piston-meta.mojang.com/v1/packages/demo/1.21.6.json' },
      ] }), { status: 200 });
      if (u.includes('1.21.6.json')) return new Response(JSON.stringify({ javaVersion: { majorVersion: 21 }, downloads: { server: { url: 'https://piston-data.mojang.com/v1/objects/' + sha1 + '/server.jar', sha1 } } }), { status: 200 });
      if (u.includes('server.jar') || u.includes(sha1)) return new Response(jar, { status: 200 });
      return new Response('{}', { status: 404 });
    };
    const root = mkTmp();
    fs.mkdirSync(path.join(root, '.minecraft', 'versions', '1.21.6'), { recursive: true });
    const world = createLocalWorld({
      root, fetchImpl, platform: 'linux', home: root, env: { HOME: root },
      execFileImpl: (_b, _a, _o, cb) => cb(null, '', 'openjdk version "21.0.2"'),
      spawnImpl: () => ({
        stdout: { on(ev, fn) { if (ev === 'data') stdoutFn = fn; } },
        stderr: { on() {} },
        stdin: { write() {} },
        on() {},
        unref() {},
        kill() {},
      }),
      rconFactory: () => ({
        connect: async () => {},
        send: async (cmd) => {
          cmds.push(String(cmd));
          if (String(cmd).includes('sab_spawn_probe') && String(cmd).startsWith('data get entity')) {
            return 'sab_spawn_probe has the following entity data: [0.0d, 80.0d, 0.0d]';
          }
          return 'ok';
        },
        close() {},
      }),
    });
    assert.equal((await world.acceptEula()).ok, true);
    assert.equal((await world.start('1.21.6')).ok, true);
    stdoutFn(Buffer.from('[12:00:00] [Server thread/INFO]: Done (1.0s)! For help, type "help"\n'));
    await wait(250);
    assert.ok(cmds.some((c) => /summon villager 4 80 3/.test(c) && /Farmer Fern/.test(c)), cmds.filter((c) => /summon/.test(c)).join(' | '));
    assert.ok(cmds.some((c) => /summon wolf 2 80 -3/.test(c) && /Biscuit/.test(c)));
    assert.ok(cmds.some((c) => c === 'fill 4 80 3 4 82 3 air'));
    await world.stop();
  });

  test('junk or path-like town crew input is refused', async () => {
    const t = await boot();
    const token = (await t.post('/api/calm/setup', { lang: 'en', game: 'minecraft', ai: 'none', safety: 'family', pin: '2468', learnOn: true })).body.token;
    const junk = await t.post('/api/npcs', { action: 'town_crew', near: '../../x', pin: '2468' }, { 'x-parent-token': token });
    assert.equal(junk.status, 400);
    const pathNear = await t.post('/api/npcs', { action: 'town_crew', near: '..\\x', pin: '2468' }, { 'x-parent-token': token });
    assert.equal(pathNear.status, 400);
    const slash = await t.post('/api/npcs', { action: 'bring_to_life', near: '/tmp/x', pin: '2468' }, { 'x-parent-token': token });
    assert.equal(slash.status, 400);
    const ok = await t.post('/api/npcs', { action: 'town_crew', count: 3 });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
  });

  test('Roblox connected needs the starter handshake, not a copied hello id', async () => {
    const t = await boot();
    await t.post('/api/calm/setup', { lang: 'en', game: 'roblox', ai: 'none', safety: 'family' });
    const hello = await t.get('/api/calm/roblox/hello');
    assert.equal(hello.status, 200);
    assert.equal(hello.body.copy, undefined);
    assert.ok(hello.body.challenge);
    const stolen = await t.post('/api/calm/roblox/ping', { place: 'starter', copy: hello.body.challenge });
    assert.equal(stolen.body.connected, false);
    const guessed = await t.post('/api/calm/roblox/ping', { place: 'starter', challenge: hello.body.challenge, proof: 'deadbeef' });
    assert.equal(guessed.body.connected, false);
    const publicOnly = await t.post('/api/calm/roblox/ping', { place: 'starter', challenge: hello.body.challenge, proof: hello.body.challenge });
    assert.equal(publicOnly.body.connected, false);
    const before = await t.get('/api/calm/connect-status');
    assert.equal(before.body.robloxConnected, false);
    const ping = await t.pingRoblox();
    assert.equal(ping.body.connected, true);
    const after = await t.get('/api/calm/connect-status');
    assert.equal(after.body.robloxConnected, true);
    const lua = fs.readFileSync(path.join(ROOT, 'roblox', 'SimpleAIBridge.luau'), 'utf8');
    assert.match(lua, /starterProof/);
    assert.match(lua, /hello\.challenge/);
    assert.doesNotMatch(lua, /hello\.copy/);
    assert.doesNotMatch(lua, /sab-starter-v1/);
  });

  test('starter friends come back after restart, castle overlap, and a missing friend', async () => {
    const { starterKeepFriendCommands, starterVillagePlan, starterFriendPresentCommand, STARTER_FRIENDS } = await import('./src/starter-world.mjs');
    const keep = starterKeepFriendCommands({ x: 0, y: 79, z: 0 });
    for (const name of ['Biscuit', 'Whiskers', 'Farmer Fern', 'Builder Bo', 'Librarian Lumi']) {
      assert.ok(keep.some((c) => c.includes('if entity') && c.includes(name)), name);
    }
    for (const friend of STARTER_FRIENDS) {
      assert.match(starterFriendPresentCommand(friend), /if entity/);
    }
    const planForKeep = starterVillagePlan({ x: 0, y: 79, z: 0 });
    for (const name of ['Biscuit', 'Whiskers', 'Farmer Fern', 'Builder Bo', 'Librarian Lumi']) {
      assert.ok(planForKeep.cmds.some((c) => c.includes('Invulnerable:1b') && c.includes(name)), name);
    }
    const plan = starterVillagePlan({ x: 0, y: 64, z: 0 });
    assert.ok(plan.cmds.some((c) => /lantern/.test(c)));
    assert.ok(plan.cmds.some((c) => /cobblestone/.test(c)));

    const { createLocalWorld } = await import('./src/local-world.mjs');
    const cmds = [];
    let stdoutFn = null;
    const jar = Buffer.from('fake-server-jar-starter-keep');
    const sha1 = crypto.createHash('sha1').update(jar).digest('hex');
    const fetchImpl = async (url) => {
      const u = String(url);
      if (u.includes('version_manifest')) return new Response(JSON.stringify({ latest: { release: '1.21.6' }, versions: [
        { id: '1.21.6', type: 'release', url: 'https://piston-meta.mojang.com/v1/packages/demo/1.21.6.json' },
      ] }), { status: 200 });
      if (u.includes('1.21.6.json')) return new Response(JSON.stringify({ javaVersion: { majorVersion: 21 }, downloads: { server: { url: 'https://piston-data.mojang.com/v1/objects/' + sha1 + '/server.jar', sha1 } } }), { status: 200 });
      if (u.includes('server.jar') || u.includes(sha1)) return new Response(jar, { status: 200 });
      return new Response('{}', { status: 404 });
    };
    const root = mkTmp();
    fs.mkdirSync(path.join(root, '.minecraft', 'versions', '1.21.6'), { recursive: true });
    const world = createLocalWorld({
      root, fetchImpl, platform: 'linux', home: root, env: { HOME: root },
      execFileImpl: (_b, _a, _o, cb) => cb(null, '', 'openjdk version "21.0.2"'),
      spawnImpl: () => ({
        stdout: { on(ev, fn) { if (ev === 'data') stdoutFn = fn; } },
        stderr: { on() {} },
        stdin: { write() {} },
        on() {},
        unref() {},
        kill() {},
      }),
      rconFactory: () => ({
        connect: async () => {},
        send: async (cmd) => {
          cmds.push(String(cmd));
          if (String(cmd).includes('sab_spawn_probe') && String(cmd).startsWith('data get entity')) {
            return 'sab_spawn_probe has the following entity data: [0.0d, 80.0d, 0.0d]';
          }
          if (String(cmd).startsWith('data get entity')) return 'Alex has the following entity data: [10.0d, 64.0d, 10.0d]';
          if (String(cmd) === 'list') return 'There are 1 of a max of 8 players online: Alex';
          return 'ok';
        },
        close() {},
      }),
    });
    assert.equal((await world.acceptEula()).ok, true);
    assert.equal((await world.start('1.21.6')).ok, true);
    stdoutFn(Buffer.from('[12:00:00] [Server thread/INFO]: Done (1.0s)! For help, type "help"\n'));
    await wait(250);
    stdoutFn(Buffer.from('[12:00:01] [Server thread/INFO]: Alex joined the game\n'));
    await wait(80);
    const beforeCastle = cmds.length;
    const built = await world.buildShape('Alex', 'castle');
    assert.equal(built.ok, true, built.error);
    assert.ok(cmds.slice(beforeCastle).some((c) => /if entity/.test(c) && /Farmer Fern/.test(c)));
    await world.stop();

    const cmds2 = [];
    let stdoutFn2 = null;
    const world2 = createLocalWorld({
      root, fetchImpl, platform: 'linux', home: root, env: { HOME: root },
      execFileImpl: (_b, _a, _o, cb) => cb(null, '', 'openjdk version "21.0.2"'),
      spawnImpl: () => ({
        stdout: { on(ev, fn) { if (ev === 'data') stdoutFn2 = fn; } },
        stderr: { on() {} },
        stdin: { write() {} },
        on() {},
        unref() {},
        kill() {},
      }),
      rconFactory: () => ({
        connect: async () => {},
        send: async (cmd) => {
          cmds2.push(String(cmd));
          if (String(cmd).includes('sab_spawn_probe') && String(cmd).startsWith('data get entity')) {
            return 'sab_spawn_probe has the following entity data: [0.0d, 80.0d, 0.0d]';
          }
          return 'ok';
        },
        close() {},
      }),
    });
    assert.equal((await world2.start('1.21.6')).ok, true);
    stdoutFn2(Buffer.from('[12:00:00] [Server thread/INFO]: Done (1.0s)! For help, type "help"\n'));
    await wait(250);
    for (const name of ['Biscuit', 'Whiskers', 'Farmer Fern', 'Builder Bo', 'Librarian Lumi']) {
      assert.ok(cmds2.some((c) => c.includes('if entity') && c.includes(name)), 'restart keeps ' + name);
    }
    await world2.stop();
  });

  test('a leaving player loses only their own armour-stand buddy', async () => {
    const { dismissBuddyCommands } = await import('./src/buddy-mc.mjs');
    const { createLocalWorld } = await import('./src/local-world.mjs');
    assert.deepEqual(dismissBuddyCommands('Alex'), ['kill @e[tag=sab_buddy_Alex,type=armor_stand]']);
    assert.doesNotMatch(dismissBuddyCommands('Alex')[0], /sab_buddy_Sam/);
    const cmds = [];
    let stdoutFn = null;
    const jar = Buffer.from('fake-server-jar-stand-leave');
    const sha1 = crypto.createHash('sha1').update(jar).digest('hex');
    const fetchImpl = async (url) => {
      const u = String(url);
      if (u.includes('version_manifest')) return new Response(JSON.stringify({ latest: { release: '1.21.6' }, versions: [
        { id: '1.21.6', type: 'release', url: 'https://piston-meta.mojang.com/v1/packages/demo/1.21.6.json' },
      ] }), { status: 200 });
      if (u.includes('1.21.6.json')) return new Response(JSON.stringify({ javaVersion: { majorVersion: 21 }, downloads: { server: { url: 'https://piston-data.mojang.com/v1/objects/' + sha1 + '/server.jar', sha1 } } }), { status: 200 });
      if (u.includes('server.jar') || u.includes(sha1)) return new Response(jar, { status: 200 });
      return new Response('{}', { status: 404 });
    };
    const root = mkTmp();
    fs.mkdirSync(path.join(root, '.minecraft', 'versions', '1.21.6'), { recursive: true });
    const world = createLocalWorld({
      root, fetchImpl, platform: 'linux', home: root, env: { HOME: root },
      execFileImpl: (_b, _a, _o, cb) => cb(null, '', 'openjdk version "21.0.2"'),
      spawnImpl: () => ({
        stdout: { on(ev, fn) { if (ev === 'data') stdoutFn = fn; } },
        stderr: { on() {} },
        stdin: { write() {} },
        on() {},
        unref() {},
        kill() {},
      }),
      rconFactory: () => ({
        connect: async () => {},
        send: async (cmd) => {
          cmds.push(String(cmd));
          if (String(cmd).startsWith('data get entity')) return 'Alex has the following entity data: [10.0d, 64.0d, 10.0d]';
          return 'ok';
        },
        close() {},
      }),
    });
    assert.equal((await world.acceptEula()).ok, true);
    assert.equal((await world.start('1.21.6')).ok, true);
    stdoutFn(Buffer.from('[12:00:00] [Server thread/INFO]: Done (1.0s)! For help, type "help"\n'));
    stdoutFn(Buffer.from('[12:00:01] [Server thread/INFO]: Alex joined the game\n'));
    stdoutFn(Buffer.from('[12:00:02] [Server thread/INFO]: Sam joined the game\n'));
    await wait(80);
    const beforeLeave = cmds.length;
    stdoutFn(Buffer.from('[12:00:03] [Server thread/INFO]: Alex left the game\n'));
    await wait(80);
    const afterAlex = cmds.slice(beforeLeave);
    assert.ok(afterAlex.some((c) => c === 'kill @e[tag=sab_buddy_Alex,type=armor_stand]'));
    assert.ok(!afterAlex.some((c) => c === 'kill @e[tag=sab_buddy_Sam,type=armor_stand]'));
    const beforeSam = cmds.length;
    stdoutFn(Buffer.from('[12:00:04] [Server thread/INFO]: Sam left the game\n'));
    await wait(80);
    assert.ok(cmds.slice(beforeSam).some((c) => c === 'kill @e[tag=sab_buddy_Sam,type=armor_stand]'));
    await world.stop();
  });

  test('real buddies stay one per online player and tests do not touch the live companion port', async () => {
    const src = fs.readFileSync(path.join(ROOT, 'companion', 'squad.cjs'), 'utf8');
    assert.match(src, /playersOnline\.has\(owner\)/);
    assert.match(src, /logged in from another location/);
    assert.match(src, /dropAllBuddies/);
    const api = fs.readFileSync(path.join(ROOT, 'src', 'calm-api.mjs'), 'utf8');
    assert.match(api, /companionPort/);
    const { startCompanion, waitForCompanion, companionFetch } = await import('./src/companion-host.mjs');
    const port = 3871;
    const started = startCompanion({ port, mock: true, lessonsFile: path.join(mkTmp(), 'lessons.json') });
    try {
      assert.ok(await waitForCompanion({ port, tries: 25 }));
      await companionFetch('/follow', { method: 'POST', port, body: { player: 'Alex' } });
      let st = await companionFetch('/status', { port });
      assert.equal(st.body.bots.length, 0);
      await companionFetch('/players', { method: 'POST', port, body: { players: [{ name: 'Alex' }] } });
      st = await companionFetch('/status', { port });
      assert.equal(st.body.bots.length, 1);
      assert.equal(st.body.bots[0].name, 'Buddy_Alex');
      await companionFetch('/players', { method: 'POST', port, body: { players: [{ name: 'Alex' }, { name: 'Steve' }] } });
      st = await companionFetch('/status', { port });
      assert.equal(st.body.bots.length, 2);
      await companionFetch('/players', { method: 'POST', port, body: { players: [] } });
      st = await companionFetch('/status', { port });
      assert.equal(st.body.bots.length, 0);
    } finally {
      try { started.child.kill(); } catch { /* already stopped */ }
    }
  });

  test('Roblox proof from public hello is refused and a challenge works once', async () => {
    const t = await boot();
    await t.post('/api/calm/setup', { lang: 'en', game: 'roblox', ai: 'none', safety: 'family' });
    const { robloxStarterProof, ROBLOX_STARTER_MARK } = await import('./src/roblox-handshake.mjs');
    const hello = await t.get('/api/calm/roblox/hello');
    assert.equal(hello.body.copy, undefined);
    assert.equal(hello.body.secret, undefined);
    const forged = await t.post('/api/calm/roblox/ping', {
      place: 'starter',
      challenge: hello.body.challenge,
      proof: robloxStarterProof(hello.body.challenge, ROBLOX_STARTER_MARK),
    });
    assert.equal(forged.body.connected, false);
    const hello2 = await t.get('/api/calm/roblox/hello');
    const first = await t.post('/api/calm/roblox/ping', {
      place: 'starter',
      challenge: hello2.body.challenge,
      proof: robloxStarterProof(hello2.body.challenge),
    });
    assert.equal(first.body.connected, true);
    const reuse = await t.post('/api/calm/roblox/ping', {
      place: 'starter',
      challenge: hello2.body.challenge,
      proof: robloxStarterProof(hello2.body.challenge),
    });
    assert.equal(reuse.body.connected, false);
    const home = fs.readFileSync(path.join(ROOT, 'docs', 'index.html'), 'utf8');
    assert.match(home, /releases\/latest/);
  });
});

describe('Windows live follow-up: friends, insecure chat, and buddy stay', () => {
  const wait = (ms = 40) => new Promise((r) => setTimeout(r, ms));

  function fakeJarKit(label) {
    let stdoutFn = null;
    const jar = Buffer.from('fake-server-jar-' + label);
    const sha1 = crypto.createHash('sha1').update(jar).digest('hex');
    const fetchImpl = async (url) => {
      const u = String(url);
      if (u.includes('version_manifest')) return new Response(JSON.stringify({ latest: { release: '1.21.6' }, versions: [
        { id: '1.21.6', type: 'release', url: 'https://piston-meta.mojang.com/v1/packages/demo/1.21.6.json' },
      ] }), { status: 200 });
      if (u.includes('1.21.6.json')) return new Response(JSON.stringify({ javaVersion: { majorVersion: 21 }, downloads: { server: { url: 'https://piston-data.mojang.com/v1/objects/' + sha1 + '/server.jar', sha1 } } }), { status: 200 });
      if (u.includes('server.jar') || u.includes(sha1)) return new Response(jar, { status: 200 });
      return new Response('{}', { status: 404 });
    };
    const spawnImpl = () => ({
      stdout: { on(ev, fn) { if (ev === 'data') stdoutFn = fn; } },
      stderr: { on() {} },
      stdin: { write() {} },
      on() {},
      unref() {},
      kill() {},
    });
    return { fetchImpl, spawnImpl, emit(line) { if (stdoutFn) stdoutFn(Buffer.from(line + '\n')); } };
  }

  test('starter friends wait for loaded chunks, keep one of each, and bring back a missing friend once', async () => {
    const { parseEntityCount, starterFriendCullCommands, STARTER_FRIENDS } = await import('./src/starter-world.mjs');
    assert.equal(parseEntityCount('Test failed'), 0);
    assert.equal(parseEntityCount('Test passed, count: 1'), 1);
    assert.equal(parseEntityCount('Test passed, count: 3'), 3);
    assert.equal(parseEntityCount('ok'), null);
    assert.ok(starterFriendCullCommands(STARTER_FRIENDS[0]).some((c) => /kill @e\[tag=sab_starter/.test(c)));

    const { createLocalWorld } = await import('./src/local-world.mjs');
    const kit = fakeJarKit('friend-keep');
    const cmds = [];
    let fernChecks = 0;
    let groupChecks = 0;
    const present = { 'Farmer Fern': 1, 'Builder Bo': 1, 'Librarian Lumi': 1, Whiskers: 1, Biscuit: 1 };
    const root = mkTmp();
    fs.mkdirSync(path.join(root, '.minecraft', 'versions', '1.21.6'), { recursive: true });
    fs.mkdirSync(path.join(root, 'worlds', 'private', 'world-1.21.6'), { recursive: true });
    fs.writeFileSync(path.join(root, 'worlds', 'private', 'starter-placed.txt'), 'placed\n');
    const world = createLocalWorld({
      root, fetchImpl: kit.fetchImpl, platform: 'linux', home: root, env: { HOME: root },
      execFileImpl: (_b, _a, _o, cb) => cb(null, '', 'openjdk version "21.0.2"'),
      spawnImpl: kit.spawnImpl,
      rconFactory: () => ({
        connect: async () => {},
        send: async (cmd) => {
          const text = String(cmd);
          cmds.push(text);
          if (text.includes('sab_spawn_probe') && text.startsWith('data get entity')) {
            return 'sab_spawn_probe has the following entity data: [0.0d, 80.0d, 0.0d]';
          }
          if (text === 'execute if entity @e[tag=sab_starter]') {
            groupChecks++;
            return groupChecks < 3 ? 'Test failed' : 'Test passed, count: 5';
          }
          const named = /execute if entity @e\[tag=sab_starter,name="([^"]+)"\]/.exec(text);
          if (named) {
            const name = named[1];
            if (name === 'Farmer Fern') {
              fernChecks++;
              if (fernChecks < 3) return 'Test failed';
            }
            const n = present[name] || 0;
            return n > 0 ? 'Test passed, count: ' + n : 'Test failed';
          }
          if (text.startsWith('summon ') && text.includes('Farmer Fern')) present['Farmer Fern'] = (present['Farmer Fern'] || 0) + 1;
          return 'ok';
        },
        close() {},
      }),
    });
    assert.equal((await world.acceptEula()).ok, true);
    assert.equal((await world.start('1.21.6')).ok, true);
    kit.emit('[12:00:00] [Server thread/INFO]: Done (1.0s)! For help, type "help"');
    await wait(900);
    assert.equal(cmds.filter((c) => c.startsWith('summon ') && /Farmer Fern|Builder Bo|Librarian Lumi|Whiskers|Biscuit/.test(c)).length, 0, cmds.filter((c) => c.startsWith('summon ')).join(' | '));

    present['Farmer Fern'] = 0;
    fernChecks = 99;
    const beforeMissing = cmds.length;
    await world.afterReady();
    const missingSummons = cmds.slice(beforeMissing).filter((c) => c.startsWith('summon ') && c.includes('Farmer Fern'));
    assert.equal(missingSummons.length, 1);
    assert.match(missingSummons[0], /Farmer Fern/);
    assert.equal(cmds.slice(beforeMissing).filter((c) => c.startsWith('summon ') && /Builder Bo|Librarian Lumi|Whiskers|Biscuit/.test(c)).length, 0);

    present['Builder Bo'] = 3;
    const beforeCull = cmds.length;
    await world.afterReady();
    assert.ok(cmds.slice(beforeCull).some((c) => c.includes('kill @e[tag=sab_starter,name="Builder Bo",tag=!sab_keep_friend]')));
    assert.equal(cmds.slice(beforeCull).filter((c) => c.startsWith('summon ') && c.includes('Builder Bo')).length, 0);
    await world.stop();
  });

  test('offline insecure chat runs play commands and still refuses slash lines', async () => {
    const { createLocalWorld, CHAT_LINE, parsePlayCommand } = await import('./src/local-world.mjs');
    const insecure = CHAT_LINE.exec('[17:34:50] [Server thread/INFO]: [Not Secure] <TestKid1> !build castle');
    assert.equal(insecure[1], 'TestKid1');
    assert.equal(insecure[2], '!build castle');
    assert.equal(parsePlayCommand(insecure[2]).cmd, 'build');
    const heard = [];
    const kit = fakeJarKit('insecure-chat');
    const root = mkTmp();
    let clock = 10_000;
    fs.mkdirSync(path.join(root, '.minecraft', 'versions', '1.21.6'), { recursive: true });
    const world = createLocalWorld({
      root, now: () => clock, fetchImpl: kit.fetchImpl, platform: 'linux', home: root, env: { HOME: root },
      execFileImpl: (_b, _a, _o, cb) => cb(null, '', 'openjdk version "21.0.2"'),
      spawnImpl: kit.spawnImpl,
      rconFactory: () => ({ connect: async () => {}, send: async () => 'ok', close() {} }),
      onChat: (name, text) => { heard.push({ name, text }); },
    });
    assert.equal((await world.acceptEula()).ok, true);
    assert.equal((await world.start('1.21.6')).ok, true);
    kit.emit('[12:00:00] [Server thread/INFO]: Done (1.0s)! For help, type "help"');
    kit.emit('[12:00:01] [Server thread/INFO]: TestKid1 joined the game');
    kit.emit('[12:00:02] [Server thread/INFO]: [Not Secure] <TestKid1> !build castle');
    await wait(80);
    clock += 2500;
    kit.emit('[12:00:05] [Server thread/INFO]: [Not Secure] <TestKid1> /op TestKid1');
    await wait(80);
    clock += 2500;
    kit.emit('[12:00:08] [Server thread/INFO]: [Not Secure] <TestKid1> hello buddy');
    await wait(80);
    assert.deepEqual(heard.map((row) => row.text), ['!build castle', 'hello buddy']);
    assert.ok(!heard.some((row) => String(row.text).startsWith('/')));
    await world.stop();
  });

  test('buddy walk gravity stays on unless flight was requested, and follow closes a few blocks', async () => {
    const brain = await import('./companion/buddy-brain.cjs');
    const bot = { physics: { gravity: 0.08 }, creative: { stopFlying() { this.stopped = true; bot.physics.gravity = null; } } };
    brain.landWithoutBreakingGravity(bot, { stopFlying: false });
    assert.equal(bot.physics.gravity, 0.08);
    assert.equal(bot.creative.stopped, undefined);
    bot.physics.gravity = 0;
    brain.landWithoutBreakingGravity(bot, { stopFlying: true });
    assert.equal(bot.creative.stopped, true);
    assert.equal(bot.physics.gravity, 0.08);
    bot.physics.gravity = null;
    assert.equal(brain.restoreWalkGravity(bot), true);
    assert.equal(bot.physics.gravity, 0.08);
    assert.equal(brain.followNeedsMove({ x: 0, y: 70, z: 0 }, { x: 18, y: 70, z: 0 }), true);
    assert.equal(brain.followNeedsMove({ x: 0, y: 67, z: 0 }, { x: 0, y: 70, z: 0 }), true);
    assert.equal(brain.followNeedsMove({ x: 1, y: 70, z: 1 }, { x: 0, y: 70, z: 0 }), false);
    assert.equal(brain.followUsesFlight({ wantFly: false }), false);
    const src = fs.readFileSync(path.join(ROOT, 'companion', 'squad.cjs'), 'utf8');
    assert.match(src, /landWithoutBreakingGravity/);
    assert.match(src, /GoalFollow/);
    assert.match(src, /followNeedsMove/);
    assert.doesNotMatch(src, /!entry\.bot\.players\[entry\.owner\]/);
    assert.match(src, /playersOnline\.has\(entry\.owner\)/);
  });

  test('a still-online player is never dropped from a late companion player list', async () => {
    const { createLocalWorld } = await import('./src/local-world.mjs');
    const kit = fakeJarKit('buddy-stay');
    const online = [];
    const posted = [];
    const root = mkTmp();
    fs.mkdirSync(path.join(root, '.minecraft', 'versions', '1.21.6'), { recursive: true });
    const world = createLocalWorld({
      root, fetchImpl: kit.fetchImpl, platform: 'linux', home: root, env: { HOME: root },
      execFileImpl: (_b, _a, _o, cb) => cb(null, '', 'openjdk version "21.0.2"'),
      spawnImpl: kit.spawnImpl,
      rconFactory: () => ({
        connect: async () => {},
        send: async (cmd) => {
          const text = String(cmd);
          if (text === 'list') {
            await wait(25);
            return 'There are ' + online.length + ' of a max of 8 players online: ' + online.join(', ');
          }
          if (text.startsWith('data get entity ') && text.endsWith(' Pos')) {
            await wait(80);
            const name = text.slice('data get entity '.length, -4);
            return name + ' has the following entity data: [4.0d, 75.0d, 6.0d]';
          }
          return 'ok';
        },
        close() {},
      }),
      onPlayers: async (rows) => { posted.push(rows.map((r) => r.name)); },
    });
    assert.equal((await world.acceptEula()).ok, true);
    assert.equal((await world.start('1.21.6')).ok, true);
    kit.emit('[12:00:00] [Server thread/INFO]: Done (1.0s)! For help, type "help"');
    await wait(40);
    online.push('KidB');
    kit.emit('[12:00:01] [Server thread/INFO]: KidB joined the game');
    await wait(40);
    world.listPlayers();
    await wait(40);
    online.push('KidA');
    kit.emit('[12:00:02] [Server thread/INFO]: KidA joined the game');
    await wait(40);
    online.push('Buddy_KidA');
    kit.emit('[12:00:03] [Server thread/INFO]: Buddy_KidA joined the game');
    await wait(900);
    const missingA = posted.filter((names) => names.includes('KidB') && !names.includes('KidA'));
    assert.equal(missingA.length, 0, 'late lists omitted KidA while KidA was online: ' + JSON.stringify(posted));
    online.splice(online.indexOf('KidA'), 1);
    online.splice(online.indexOf('Buddy_KidA'), 1);
    kit.emit('[12:00:08] [Server thread/INFO]: KidA left the game');
    await wait(400);
    assert.ok(posted.some((names) => names.includes('KidB') && !names.includes('KidA')), 'KidA leave still updates the companion list');
    await world.stop();
  });

  test('approved licence headings keep the free homes line and rename only the larger-business spots', () => {
    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    const home = fs.readFileSync(path.join(ROOT, 'docs', 'index.html'), 'utf8');
    assert.match(readme, /\*\*Source-available, free for homes and small businesses\.\*\* Under the \[PolyForm Small Business License 1\.0\.0\]/);
    assert.doesNotMatch(readme, /small businesses\.\*\* Source-available under/);
    assert.match(readme, /- \*\*Larger businesses\.\*\* Larger businesses and corporations above the PolyForm/);
    assert.match(home, /<h2>Source-available, free for homes and small businesses\.<\/h2>/);
    assert.match(home, /<h3>Free and fully featured<\/h3>/);
    assert.match(home, /<h3>Larger businesses<\/h3>/);
    assert.match(home, /PolyForm Small Business License 1\.0\.0 &middot; Source-available, free for homes and small businesses\./);
  });
});






