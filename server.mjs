#!/usr/bin/env node
// Simple AI Bridge (Connect Any AI to Minecraft): the server.
// What this file does: serves the dashboard, the REST API, live updates (Server-Sent Events) and the JSON-RPC 2.0 MCP
// endpoint. It listens on 127.0.0.1 (this computer only). v0.8 adds the two lanes (Home & Mates / Streamer Pro), the
// Free Add-On Packs shelf, the opt-in Phone / Tablet Remote (home Wi-Fi only, PIN-protected, off by default), the
// Peace-of-Mind Safety Card, Verify Files, the Safe Debug Report and the Stop & Close Completely button.
// What it never does: no telemetry, no analytics, no phone-home or licence-server pings, no npm packages, nothing
// installed into startup or system folders. Every outside website it contacts (only for things you switch on) is
// counted live on the Safety Card. Pure Node.js 20+.
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { EventEmitter } from 'node:events';
import { ROOT, DEFAULTS, deepMerge, loadConfig, JsonStore, ToolError, strictNumber } from './src/config.mjs';
import { wipeSavedAppData } from './src/fresh-start.mjs';
import { effectiveCap, tokenCount, MAX_EST_TOKENS } from './src/budget.mjs';
import { Connection } from './src/rcon.mjs';
import { Triggers, TRIGGERS } from './src/triggers.mjs';
import { Budget } from './src/budget.mjs';
import { License } from './src/license.mjs';
import { chunkPayload } from './src/roblox-cloud.mjs';
import { Features } from './src/features.mjs';
import { buildStage23 } from './src/stage23.mjs';
import { ConfigFile } from './src/config-file.mjs';
import { VIBES, listVibes, applyVibe, preflight, fixPreflight } from './src/presets.mjs';
import { TEAMS } from './src/collab-smp.mjs';
import { newToken, validToken, tokenMatches, isLoopback, parseAction, links as sdLinks, STREAMDECK_ACTIONS } from './src/streamdeck.mjs';
import { LANES, isLane, laneForMode, modeForLane, laneView } from './src/lanes.mjs';
import { AddonPacks } from './src/addon-packs.mjs';
import { LanRemote, isLoopbackIp, isPrivateLanIp, remoteAllowed, lanAddresses } from './src/lan-remote.mjs';
import { OutboundLog, countingFetch, countingWebSocket, verifyFiles, redact, secretValues, SAFETY_PROMPT, isAdmin } from './src/peace-of-mind.mjs';
import { BlueprintLibrary } from './src/blueprints.mjs';
import { NpcDirector, CHAOS_SQUADS } from './src/npcs.mjs';
import { Arenas, WOW_KINDS } from './src/arenas.mjs';
import { CaptureTheWool } from './src/capture-the-wool.mjs';
import { Referees } from './src/referees.mjs';
import { LocalLessons, LESSON_TOPICS, LESSON_OUTCOMES, MAX_LEARNED_BY_CHARS } from './src/local-learning.mjs';
import { ensureCompanionPackages, startCompanion, waitForCompanion, companionFetch } from './src/companion-host.mjs';
import { lessonsFileFor } from './src/learning-setup.mjs';
import { safeSupportInfo } from './src/support-info.mjs';
import { createCalmApi } from './src/calm-api.mjs';
import { safeLocalePath } from './src/locales-pack.mjs';

export const VERSION = '1.0.0';
/** Constant-time compare of two secrets (hashes first, so different lengths don't leak timing). */
function secretMatches(given, expected) {
  if (typeof given !== 'string' || typeof expected !== 'string' || !given || !expected) return false;
  return crypto.timingSafeEqual(crypto.createHash('sha256').update(given).digest(), crypto.createHash('sha256').update(expected).digest());
}
/** Triggers the phone remote never shows (they only make sense from the dashboard). */
const REMOTE_HIDDEN_TRIGGERS = new Set(['skin_reset']);
export const PRODUCT = 'Simple AI Bridge';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8' };
const UI_MODES = ['family', 'budget', 'stream'];
// The three OBS Browser Sources (all local HTML/CSS + Server-Sent Events, transparent background).
export const OVERLAYS = [
  { id: 'main', name: 'Main chaos + alerts', path: '/overlay', file: 'overlay.html', width: 1920, height: 1080 },
  { id: 'subtitles', name: 'Subtitles (AI co-host captions)', path: '/overlay/subtitles', file: 'overlay-subtitles.html', width: 1200, height: 300 },
  { id: 'scoreboard', name: 'Mega Collab scoreboard', path: '/overlay/scoreboard', file: 'overlay-scoreboard.html', width: 500, height: 700 },
];
const OVERLAY_FILES = new Map(OVERLAYS.map((o) => [o.path, o.file]));
const LOCAL_ONLY = new Set(['127.0.0.1', 'localhost', '::1']);
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const obj = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
/** v0.9.1: the five names AIs use for "which player" (see normalizePlayerArgs). */
export const PLAYER_KEYS = ['player', 'near', 'owner', 'target', 'by'];

export async function createApp(opts = {}) {
  const loaded = opts.config ? { config: deepMerge(DEFAULTS, opts.config), source: 'inline' } : loadConfig();
  // config.json is kept in sync for onboardingComplete, streamDeckToken and a saved connection (other keys are never touched).
  const cfgPath = opts.configPath !== undefined ? opts.configPath : (opts.config ? null : (process.env.CONNECTOR_CONFIG || path.join(ROOT, 'config.json')));
  if (opts.config && cfgPath && fs.existsSync(cfgPath)) { try { loaded.config = deepMerge(loaded.config, JSON.parse(fs.readFileSync(cfgPath, 'utf8'))); } catch { /* a broken file is reported by setup.mjs --check */ } }
  const config = loaded.config;
  const configFile = new ConfigFile({ file: cfgPath, seedFile: !opts.config && loaded.source !== cfgPath && fs.existsSync(String(loaded.source)) ? loaded.source : null, config });
  if (!validToken(config.streamDeckToken)) configFile.update({ streamDeckToken: newToken() });
  if (configFile.warning) console.warn('  WARNING: ' + configFile.warning); // v0.8.3: a blank / [] / null / "text" config.json never stops the start
  const peerAddress = opts.peerAddress || ((req) => req.socket.remoteAddress);
  const now = opts.now || (() => Date.now());
  // v0.8 Peace-of-Mind: every outside address goes through these, so the Safety Card can count them live.
  const outbound = new OutboundLog({ now });
  const appFetch = countingFetch(outbound, opts.fetchImpl);
  const AppWS = countingWebSocket(outbound, opts.WebSocketImpl || globalThis.WebSocket);
  const AppDiscordWS = opts.discordWebSocketImpl ? countingWebSocket(outbound, opts.discordWebSocketImpl) : null;
  const appRoot = opts.appRoot || ROOT;
  const dataDir = opts.dataDir || process.env.DATA_DIR || path.join(appRoot, 'data');
  wipeSavedAppData(dataDir, appRoot);
  fs.mkdirSync(dataDir, { recursive: true });
  const publicDir = path.join(ROOT, 'public');
  const calmApi = createCalmApi({ dataDir, now, fetchImpl: appFetch, updateFetch: opts.updateFetch || globalThis.fetch, conn: null, appRoot, config, saveConfig: (patch) => configFile.update(patch), launchDeps: opts.launchDeps || null, worldDeps: opts.worldDeps || null, controllerDeps: opts.controllerDeps || null, port: config.port, companionPort: opts.companionPort });

  const settings = new JsonStore(path.join(dataDir, 'settings.json'), { uiMode: config.uiMode, pgSafe: config.pgSafe, secretsHidden: true, safeZero: false, dryRun: false, vibe: null });
  // v0.8 lanes: "home" (Home & Mates, free) or "streamer" (Streamer Pro), saved as "lane" in config.json.
  let laneChosen = isLane(config.lane);
  let lane = laneChosen ? config.lane : (settings.data.uiMode === 'stream' ? 'streamer' : 'home');
  const lanRemote = new LanRemote({ file: path.join(dataDir, 'lan-remote.json'), now });
  const lanOn = () => !!(config.lanRemote && config.lanRemote.enabled === true);
  const bus = new EventEmitter(); bus.setMaxListeners(100);
  const activity = []; let seq = 0;
  const timers = new Set();
  const ai = { state: 'idle', label: 'Ready' };
  let s23 = null;

  function emit(type, data = {}) {
    const item = { id: ++seq, ts: now(), type, ...data };
    activity.push(item); if (activity.length > 100) activity.shift();
    bus.emit('activity', item);
  }
  function aiPulse(state, label, ms = 2500) {
    Object.assign(ai, { state, label }); bus.emit('activity', { id: ++seq, ts: now(), type: 'ai', msg: label, silent: true });
    const t = setTimeout(() => { timers.delete(t); Object.assign(ai, { state: 'idle', label: 'Ready' }); bus.emit('activity', { id: ++seq, ts: now(), type: 'ai', msg: 'Ready', silent: true }); }, ms);
    t.unref?.(); timers.add(t);
  }

  // v0.8.2: config.json is the ONE place the daily cap lives. "Use This Cap" writes it there (0600 permissions), so
  // config.json, "node setup.mjs --check" and the running server always show the same number. A cap that v0.8.1 saved
  // in data/settings.json can only LOWER the cap (never raise it); it is moved into config.json once and then removed.
  // v0.8.3 (N10): a cap of 0, negative, blank, NaN or anything that is not a plain number locks paid AI, so "Use This Cap"
  // can't raise a broken cap (fix spendCapUsd in config.json and restart instead).
  const capNum = strictNumber(config.spendCapUsd);
  const configLocksZero = !(Number.isFinite(capNum) && capNum > 0);
  Object.defineProperty(config, 'configLocksZero', { value: configLocksZero, enumerable: false, configurable: true });
  if (Object.hasOwn(settings.data, 'spendCapUsd')) {
    const legacy = settings.data.spendCapUsd, enforced = effectiveCap(config.spendCapUsd, legacy);
    delete settings.data.spendCapUsd; settings.save();
    if (enforced !== Number(config.spendCapUsd)) { try { configFile.update({ spendCapUsd: enforced }); } catch { config.spendCapUsd = enforced; } }
  }
  const conn = new Connection(config);
  // The Peace-of-Mind card counts the Minecraft server too (your own server, so it is listed as the game link, never an outside website).
  conn.onConnect = (host, port) => outbound.noteTcp?.(host, port);
  const budget = new Budget(config, { file: path.join(dataDir, 'budget.json'), now });
  const license = new License(config, { file: path.join(dataDir, 'license.json'), now });
  calmApi.link.conn = conn;
  conn.lowSpec = !!calmApi.store.data.lowSpec;
  const features = new Features({ conn, config, settings, memoryFile: path.join(dataDir, 'world-memory.json'), emit, now, fetchImpl: appFetch, extraBlocks: () => !!(calmApi.store.profile() && calmApi.store.profile().extraBlocks) });
  const triggers = new Triggers({
    conn, isPg: () => features.pg, filterText: (t) => features.filterText(t),
    onRun: (res) => {
      budget.recordZeroCredit();
      if (res.challenge) features.setChallenge(res.challenge);
      features.logEvent('trigger', res.message);
    },
  });

  const v09 = {}; // v0.9.0 helpers filled in below (NPCs, stream hooks)
  const publicState = () => ({
    ok: true, version: VERSION, serverNow: now(), connection: conn.status(), uiMode: settings.data.uiMode, pgSafe: features.pg,
    ai: { ...ai, eco: budget.ecoMode, paused: budget.hardStop }, players: features.lastPlayers, hype: features.hypePublic(),
    challenge: features.activeChallenge(), agenda: features.agendaPublic(), budget: budget.snapshot(), license: license.status(),
    undoAvailable: features.history.length, history: features.historyList(), undoLabel: features.undoLabel(), lastBuild: features.lastBuild ? features.lastBuild.label : null,
    npcs: v09.npcs ? v09.npcs.view() : null, allowChatTriggers: !!(v09.hooks && v09.hooks.allowChatTriggers), boredom: { enabled: features.boredom.enabled, quietMinutes: features.boredom.quietMinutes, fired: features.boredom.fired },
    recent: activity.filter((a) => !a.silent).slice(-25),
    product: PRODUCT,
    lane, laneChosen, laneName: LANES[lane].name,
    onboardingComplete: config.onboardingComplete === true, secretsHidden: !!settings.data.secretsHidden, safeZero: !!settings.data.safeZero, dryRun: conn.dryRun, vibe: settings.data.vibe || null,
    ...(s23 ? { status: s23.statusView(), ...s23.state() } : {}),
  });

  // ------------------------------------------------------------------ tools (shared by MCP and REST)
  const triggerIds = Object.keys(TRIGGERS);
  const tools = {
    world_state: {
      description: 'Current world snapshot: real players vs bots, guests, PG mode, spend meter, hype train, challenge timer, undo availability.',
      inputSchema: obj(),
      handler: async () => { await features.pollPlayers(); return publicState(); },
    },
    instant_trigger: {
      description: 'Run a Zero-Credit Instant Trigger (no AI call, costs nothing). Triggers: ' + triggerIds.join(', ') + '. PG-Safe mode swaps scary ones for friendly versions.',
      inputSchema: obj({ trigger: { type: 'string', enum: triggerIds }, by: { type: 'string', description: 'Who triggered it (shown on the OBS overlay)' } }, ['trigger']),
      handler: async (a) => { const r = await triggers.run(a.trigger, { by: a.by }); if (!r.ok) throw new ToolError(r.error); return r; },
    },
    build_with_undo: {
      description: 'Build a box/hollow/floor of blocks. A snapshot is taken first so undo_last_build can restore it (last 5 kept). Omit x/y/z to build next to the first real player.',
      inputSchema: obj({ x: { type: 'integer' }, y: { type: 'integer' }, z: { type: 'integer' }, width: { type: 'integer' }, height: { type: 'integer' }, depth: { type: 'integer' }, block: { type: 'string', description: 'e.g. oak_planks' }, shape: { type: 'string', enum: ['hollow', 'box', 'floor'] }, label: { type: 'string' } }),
      handler: async (a) => { aiPulse('building', 'Building ' + (a.label || 'something') + '...'); return features.buildWithUndo(a); },
    },
    undo_last_build: { description: 'Undo the most recent build or prank (keeps the last 5).', inputSchema: obj(), handler: async () => features.undoLastBuild() },
    route_ai_task: {
      description: 'Two-Brain router: chat/movement/simple go to the free Fast brain; build/strategy/dungeon_master go to the Smart brain. Applies Eco-Mode at 80% of the daily cap and a hard stop at 100%. Returns model, maxTokens and poll interval to use.',
      inputSchema: obj({ task: { type: 'string', enum: ['chat', 'movement', 'simple', 'build', 'strategy', 'dungeon_master'] }, prompt: { type: 'string' }, estTokensIn: { type: 'integer', minimum: 0, maximum: MAX_EST_TOKENS }, estTokensOut: { type: 'integer', minimum: 0, maximum: MAX_EST_TOKENS } }, ['task']),
      handler: async (a) => {
        // v0.8.2: token estimates come from the caller (often an AI), so they are checked here too (the REST route
        // skips the MCP schema check). Only whole numbers from 0 to MAX_EST_TOKENS; anything else is refused, so an AI
        // can never lower, wipe or switch off its own spend meter. Real calls also reserve the server's own worst case.
        for (const k of ['estTokensIn', 'estTokensOut']) {
          if (a[k] === undefined || a[k] === null) continue;
          if (!Number.isInteger(a[k]) || tokenCount(a[k]) !== a[k]) throw new ToolError(k + ' must be a whole number from 0 to ' + MAX_EST_TOKENS + '.');
        }
        // Stage 2: with a prompt, the chosen model is really called (Gemini / OpenAI-compatible / Ollama, or offline demo).
        if (a.prompt) {
          const g = await s23.ai.generate({ task: a.task, prompt: a.prompt, estTokensIn: a.estTokensIn });
          aiPulse(g.fallback ? 'paused' : 'thinking', g.fallback ? 'No AI Mode' : 'Thinking (' + g.decision.brain + ' brain)');
          emit('ai', { msg: g.fallback ? 'No AI Mode: ' + g.note : 'AI "' + g.decision.task + '" answered by ' + g.provider + ' (' + g.model + ')' });
          return { ...g.decision, reply: g.text, provider: g.provider, ok: g.ok, fallback: !!g.fallback, safeZero: !!g.safeZero, error: g.error ? redact(String(g.error), secretValues(config)) : null, usage: g.usage || null }; // M5 (Round 5): keys never echo back
        }
        const d = budget.route(a.task, { estTokensIn: a.estTokensIn, estTokensOut: a.estTokensOut, isFree: (m) => s23.ai.isFreeModel(m) });
        const reply = d.allowed && conn.isDemo ? '[simulated ' + d.model + '] Got it. (Pass a prompt to get a real reply.)' : null;
        aiPulse(d.allowed ? 'thinking' : 'paused', d.allowed ? 'Thinking (' + d.brain + ' brain' + (d.ecoMode ? ', eco' : '') + ')' : 'AI paused (cap reached)');
        emit('ai', { msg: d.allowed ? 'AI task "' + d.task + '" routed to the ' + d.brain + ' brain (' + d.model + ')' + (d.ecoMode ? ' [Eco]' : '') : 'AI blocked: ' + d.reason });
        return { ...d, reply };
      },
    },
    adopt_pet: {
      description: 'Adopt-a-Pet: summon a viewer-named pet mob and get a roleplay line for it. Mobs: cat, wolf, parrot, axolotl, fox, rabbit, pig, chicken, llama, bee, panda, horse.',
      inputSchema: obj({ owner: { type: 'string' }, pet_name: { type: 'string' }, mob: { type: 'string' } }, ['pet_name']),
      handler: async (a) => features.adoptPet(a),
    },
    subtle_prank: {
      description: 'Harmless, undoable prank near a player: cryptic_sign, door_swap (trapdoors), chest_nudge (a surprise chest with an apple).',
      inputSchema: obj({ type: { type: 'string', enum: ['cryptic_sign', 'door_swap', 'chest_nudge'] }, target: { type: 'string' } }),
      handler: async (a) => features.subtlePrank(a),
    },
    previously_on_recap: {
      description: 'A "Previously On..." recap (about 20 seconds spoken) from saved world memory (events, grudges, inside jokes).',
      inputSchema: obj({ announce: { type: 'boolean', description: 'Also broadcast it in game chat' } }),
      handler: async (a) => features.previouslyOn(a),
    },
    secret_agenda: {
      description: 'Secret Agenda Mode: "start" picks a hidden goal at stream start (only the AI sees it), "reveal" announces it at the end, "status" checks.',
      inputSchema: obj({ action: { type: 'string', enum: ['start', 'reveal', 'status'] } }),
      handler: async (a, via) => features.agendaAction(a.action || 'status', { reveal: via === 'mcp' }),
    },
    hype_train_update: {
      description: 'Update the OBS Hype-Train goal bar. action: add | set | reset | configure. When the goal is hit, the reward trigger (default fireworks) fires.',
      inputSchema: obj({ action: { type: 'string', enum: ['add', 'set', 'reset', 'configure'] }, amount: { type: 'number' }, label: { type: 'string' }, unit: { type: 'string' }, target: { type: 'integer' }, reward: { type: 'string', enum: triggerIds } }),
      handler: async (a) => {
        const r = await features.hypeUpdate(a);
        if (r.completed) r.rewardResult = await triggers.run(r.reward || 'fireworks', { by: 'Hype Train' });
        return r;
      },
    },
    list_players: { description: 'Real players vs bots vs guests (Bedrock dot-names supported).', inputSchema: obj(), handler: async () => ({ ok: true, ...(await features.pollPlayers()) }) },
    weather_sync: {
      description: 'Real-World Weather Sync: pass a condition ("rain", "sunny", "thunderstorm"...) or omit to look it up from the configured latitude/longitude.',
      inputSchema: obj({ condition: { type: 'string' } }),
      handler: async (a) => features.syncWeather(a),
    },
    budget_status: { description: 'Live Spend Meter: spend, cap, eco mode, calls, zero-credit calls saved.', inputSchema: obj(), handler: async () => ({ ok: true, ...budget.snapshot() }) },
    license_status: { description: 'License status: free for homes and small businesses. No trial and no licence check.', inputSchema: obj(), handler: async () => ({ ok: true, ...license.status() }) },
  };

  /**
   * v0.9.1: "which player" has five common names. AIs (and people) say player, near, owner, target or by, so every
   * tool accepts any of them: an alias the tool doesn't list is moved onto the player-name field it does list (first
   * empty one, in that order). Tools with no player field simply ignore it instead of failing.
   */
  function normalizePlayerArgs(schema, args) {
    if (!schema || !args || typeof args !== 'object' || Array.isArray(args)) return args;
    const props = schema.properties || {};
    const accepts = PLAYER_KEYS.filter((k) => Object.hasOwn(props, k) && (props[k].type === undefined || props[k].type === 'string') && !Array.isArray(props[k].enum));
    const aliases = PLAYER_KEYS.filter((k) => !Object.hasOwn(props, k) && Object.hasOwn(args, k) && (typeof args[k] === 'string' || args[k] === null || args[k] === undefined));
    if (!aliases.length) return args;
    const out = { ...args };
    for (const k of aliases) {
      const v = out[k]; delete out[k];
      if (typeof v !== 'string' || !v.trim()) continue;
      const into = accepts.find((t) => out[t] === undefined || out[t] === null || out[t] === '');
      if (into) out[into] = v.trim();
    }
    return out;
  }
  /** MCP argument check against a tool's inputSchema: required keys, basic types, enums, and unknown keys when additionalProperties is false. */
  function validateArgs(schema, args) {
    if (!schema || schema.type !== 'object') return null;
    const props = schema.properties || {};
    for (const k of schema.required || []) if (args[k] === undefined || args[k] === null) return 'missing required argument "' + k + '"';
    const is = (t, v) => (t === 'string' ? typeof v === 'string' : t === 'integer' ? Number.isInteger(v) : t === 'number' ? typeof v === 'number' && Number.isFinite(v) : t === 'boolean' ? typeof v === 'boolean' : t === 'array' ? Array.isArray(v) : t === 'object' ? !!v && typeof v === 'object' && !Array.isArray(v) : true);
    for (const [k, v] of Object.entries(args)) {
      const s = Object.hasOwn(props, k) ? props[k] : null;
      if (!s) { if (schema.additionalProperties === false) return 'unknown argument "' + k.slice(0, 40) + '"'; continue; }
      if (v === undefined || v === null || !s.type) continue;
      const types = Array.isArray(s.type) ? s.type : [s.type];
      if (!types.some((t) => is(t, v))) return '"' + k + '" must be ' + types.map((t) => (t === 'integer' ? 'a whole number' : t === 'array' ? 'a list' : 'a ' + t)).join(' or ');
      if (typeof v === 'number' && ((typeof s.minimum === 'number' && v < s.minimum) || (typeof s.maximum === 'number' && v > s.maximum))) return '"' + k + '" must be from ' + (s.minimum ?? '-∞') + ' to ' + (s.maximum ?? '∞');
      if (Array.isArray(s.enum) && !s.enum.includes(v)) return 'Unknown ' + k + ' "' + String(v).slice(0, 40) + '". ' + k + ' must be one of: ' + s.enum.join(', ');
    }
    return null;
  }

  async function callTool(name, args = {}, via = 'rest') {
    const t = Object.hasOwn(tools, name) ? tools[name] : null;
    if (!t) throw new ToolError('Unknown tool: ' + String(name).slice(0, 40), 404);
    if (args === null || typeof args !== 'object' || Array.isArray(args)) throw new ToolError('Arguments must be an object');
    return t.handler(normalizePlayerArgs(t.inputSchema, args), via);
  }

  s23 = buildStage23({ config, conn, budget, license, features, triggers, emit, now, dataDir, callTool, aiPulse, selfUrl: () => app.url || '', fetchImpl: appFetch, WebSocketImpl: AppWS, settings, lookupImpl: opts.lookupImpl || null, discordWebSocketImpl: AppDiscordWS, configFile, requirePin: (pin, what) => npcs.verifyPin(pin, what) });
  Object.assign(tools, s23.tools);

  // ------------------------------------------------------------------ MCP (JSON-RPC 2.0)
  const SUPPORTED = ['2025-06-18', '2025-03-26', '2024-11-05'];
  const rpcErr = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
  async function rpc(msg) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return rpcErr(null, -32600, 'Invalid Request');
    const hasId = Object.hasOwn(msg, 'id'); const id = msg.id;
    if (hasId && id !== null && typeof id !== 'string' && !(typeof id === 'number' && Number.isFinite(id))) return rpcErr(null, -32600, 'Invalid Request: id must be a string or number');
    if (msg.params !== undefined && (msg.params === null || typeof msg.params !== 'object' || Array.isArray(msg.params))) return hasId ? rpcErr(id, -32602, 'Invalid params: params must be an object') : null;
    const p = msg.params || {};
    const ok = (result) => (hasId ? { jsonrpc: '2.0', id, result } : null);
    switch (msg.method) {
      case 'initialize':
        return ok({
          protocolVersion: SUPPORTED.includes(p.protocolVersion) ? p.protocolVersion : SUPPORTED[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'simple-ai-bridge', title: PRODUCT, version: VERSION },
          instructions: 'Simple AI Bridge: connects any AI to Minecraft. Use instant_trigger for free actions, route_ai_task before any paid AI call, and build_with_undo for safe building.',
        });
      case 'ping': return ok({});
      case 'tools/list': return ok({ tools: Object.entries(tools).map(([name, t]) => ({ name, description: t.description, inputSchema: t.inputSchema })) });
      case 'tools/call': {
        if (typeof p.name !== 'string' || !Object.hasOwn(tools, p.name)) return hasId ? rpcErr(id, -32602, 'Unknown tool: ' + String(p.name).slice(0, 40)) : null;
        const rawArgs = p.arguments ?? {};
        if (rawArgs === null || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) return hasId ? rpcErr(id, -32602, 'Invalid params: arguments must be an object') : null;
        const args = normalizePlayerArgs(tools[p.name].inputSchema, rawArgs); // v0.9.1: player / near / owner / target / by
        // Bad arguments come back as a tool error (isError) so the AI can read the message and try again.
        const bad = validateArgs(tools[p.name].inputSchema, args);
        if (bad) return ok({ content: [{ type: 'text', text: 'Error: ' + bad }], isError: true });
        try {
          const result = await callTool(p.name, args, 'mcp');
          return ok({ content: [{ type: 'text', text: JSON.stringify(result, null, 2) }], isError: false });
        } catch (e) {
          return ok({ content: [{ type: 'text', text: 'Error: ' + e.message }], isError: true });
        }
      }
      default:
        if (msg.method.startsWith('notifications/') || !hasId) return null;
        return rpcErr(id, -32601, 'Method not found: ' + msg.method.slice(0, 40));
    }
  }

  // ------------------------------------------------------------------ REST routes
  const needDemo = () => { if (!conn.isDemo) throw new ToolError('Demo-only action (you are connected to a real server).'); };
  const routes = {
    'GET /api/health': async () => ({ ok: true, version: VERSION, mode: conn.status().mode, uptimeSec: Math.round(process.uptime()) }),
    'GET /api/state': async () => { await features.pollPlayers(); return publicState(); },
    'GET /api/tools': async () => ({ ok: true, tools: Object.entries(tools).map(([name, t]) => ({ name, description: t.description })) }),
    'GET /api/triggers': async () => ({ ok: true, pgSafe: features.pg, triggers: triggers.list() }),
    'GET /api/players': async () => ({ ok: true, ...(await features.pollPlayers()) }),
    'GET /api/budget': async () => ({ ok: true, ...budget.snapshot() }),
    'GET /api/license': async () => ({ ok: true, ...license.status() }),
    'GET /api/recap': async () => features.previouslyOn({}),
    'POST /api/trigger': (b) => callTool('instant_trigger', { trigger: b.trigger ?? b.id, by: b.by }),
    'POST /api/build': (b) => callTool('build_with_undo', b),
    'POST /api/undo': () => callTool('undo_last_build'),
    'POST /api/route': (b) => callTool('route_ai_task', b),
    // v0.8.4 (H3): PG-Safe is dashboard-only (never exposed to an AI over MCP).
    // H3 (Round 5): switching PG-Safe OFF needs the Parent PIN when one is set (switching it ON never does).
    'POST /api/pg': async (b) => {
      const on = typeof b.enabled === 'boolean' ? b.enabled : typeof b.on === 'boolean' ? b.on : true;
      if (on === false) npcs.verifyPin(b.pin, 'Switching PG-Safe off');
      return features.setPg(on);
    },
    'POST /api/pet': (b) => callTool('adopt_pet', b),
    'POST /api/prank': (b) => callTool('subtle_prank', b),
    'POST /api/recap': (b) => callTool('previously_on_recap', b),
    'POST /api/agenda': (b) => callTool('secret_agenda', b),
    'POST /api/hype': (b) => callTool('hype_train_update', b),
    'POST /api/weather': (b) => callTool('weather_sync', b),
    'POST /api/grudge': async (b) => features.addGrudge(b.player, b.text),
    'POST /api/joke': async (b) => features.addJoke(b.text),
    'POST /api/boredom/check': async (b) => features.checkBoredom({ force: !!b.force }),
    'POST /api/boredom': async (b) => features.setBoredom({ enabled: typeof b.enabled === 'boolean' ? b.enabled : undefined, quietMinutes: b.quietMinutes }),
    'POST /api/mode': async (b) => {
      if (!UI_MODES.includes(b.uiMode)) throw new ToolError('uiMode must be one of ' + UI_MODES.join(', '));
      const nextLane = laneForMode(b.uiMode, lane);
      if (nextLane !== lane) setLane(nextLane, 'mode');
      settings.data.uiMode = b.uiMode; settings.save(); emit('mode', { msg: 'Switched to ' + b.uiMode + ' mode', silent: true }); return { ok: true, uiMode: b.uiMode, lane };
    },
    'POST /api/license/starting-out': async () => { const r = license.generateStartingOutKey(); emit('license', { msg: 'Free Starting Out key activated' }); return r; },
    'POST /api/license/activate': async (b) => { const r = license.activateKey(b.key); if (!r.ok) throw new ToolError(r.error); emit('license', { msg: 'License key activated. Thank you!' }); return r; },
    'POST /api/budget/simulate': async (b) => {
      needDemo();
      // v0.8.3 (N6): the demo meter buttons only work while the AI itself is in demo / No AI Mode / local mode. With a paid
      // AI live, or any real spend today, they are refused so they can never wipe or bend the real meter.
      if (s23?.ai?.connection?.().mode === 'cloud') throw new ToolError('Demo spend buttons are off while a paid AI is connected, so the real spend meter can\'t be changed. Switch on No AI Mode to use them.', 403);
      if (budget.realSpendUsd > 0) throw new ToolError('Demo spend buttons are off because real AI spend was recorded today. The real meter can only be reset with POST /api/budget/reset (confirm: true).', 403); const s = b.ratio !== undefined ? budget.setSpendRatio(b.ratio) : budget.addSpend(b.usd); emit('budget', { msg: 'Demo: spend set to ' + s.pct + '% of the daily cap' }); return { ok: true, ...s }; },
    'POST /api/budget/reset': async (b) => {
      if (b.confirm !== true) throw new ToolError('This clears today\'s real spend meter. Send confirm: true to reset it.', 409);
      npcs.verifyPin(b.pin, 'Resetting the spend meter'); // H3 (Round 5)
      const s = budget.reset(); emit('budget', { msg: 'Spend meter reset' }); return { ok: true, ...s }; },
    'POST /api/demo/join': async (b) => { needDemo(); const n = String(b.name || 'Visitor' + Math.floor(Math.random() * 900 + 100)).replace(/[^A-Za-z0-9_.]/g, '').slice(0, 16); if (!n) throw new ToolError('Bad name'); conn.demo.join(n); await features.pollPlayers(); return { ok: true, joined: n, players: features.lastPlayers }; },
    'POST /api/demo/leave': async (b) => { needDemo(); conn.demo.leave(String(b.name)); await features.pollPlayers(); return { ok: true, players: features.lastPlayers }; },
    'POST /api/demo/chat': async () => { needDemo(); const c = conn.demo.simulateChat(); features.touch(); emit('chat', { msg: '<' + c.from + '> ' + c.text }); return { ok: true, ...c }; },
  };

  Object.assign(routes, s23.routes);
  // ------------------------------------------------------------------ v0.7 Big-Streamer Out-of-the-Box
  const ai2 = s23.ai, hooks = s23.hooks;
  ai2.forceSafeZero = settings.data.safeZero === true;
  conn.dryRun = settings.data.dryRun === true;
  if (settings.data.cooldowns) { const c = settings.data.cooldowns; if (Number.isFinite(c.perViewerMs)) hooks.perViewerMs = c.perViewerMs; if (Number.isFinite(c.globalMs)) hooks.globalMs = c.globalMs; }
  // Restart keeps your vibe: chat triggers and the buddy's persona come back as you left them (boredom is restored by Features).
  if (typeof settings.data.allowChatTriggers === 'boolean') hooks.allowChatTriggers = settings.data.allowChatTriggers;
  if (typeof settings.data.persona === 'string') { try { s23.personas.set(settings.data.persona); } catch { /* a removed pack: keep the default */ } }
  // Dry-Run Preview: simulated commands are batched into one friendly feed line (a starter world is ~1,000 commands).
  let dryBatch = [], dryTimer = null;
  conn.onDryRun = (cmd) => {
    dryBatch.push(cmd);
    if (dryTimer) return;
    dryTimer = setTimeout(() => {
      timers.delete(dryTimer); dryTimer = null; const b = dryBatch; dryBatch = [];
      emit('dryrun', { msg: '🧪 Dry run: ' + b.length + ' command' + (b.length === 1 ? '' : 's') + ' simulated, nothing sent to a server' + (b.length <= 3 ? ': ' + b.map((c) => c.slice(0, 60)).join(' · ') : ' (first: ' + b[0].slice(0, 60) + ')'), count: b.length });
    }, 150);
    dryTimer.unref?.(); timers.add(dryTimer);
  };
  const completeOnboarding = (via) => {
    if (config.onboardingComplete === true) return false;
    configFile.update({ onboardingComplete: true });
    emit('onboarding', { msg: via === 'skip' ? 'Welcome in! Setup skipped. Everything is in the menus whenever you want it.' : 'Welcome in! First-time setup done.', via, silent: true });
    return true;
  };
  const setSecrets = (on) => { settings.data.secretsHidden = !!on; settings.save(); emit('secrets', { msg: on ? '🙈 Secrets hidden (OBS safe)' : '👀 Secrets shown: careful if you are live', hidden: !!on }); return { ok: true, secretsHidden: !!on }; };
  const setSafeZero = (on) => { settings.data.safeZero = !!on; settings.save(); ai2.forceSafeZero = !!on; emit('ai', { msg: on ? '🛡️ Paid AI off: nothing can cost money. Your saved key is kept.' : 'Paid AI is on again: your saved AI key (if any) is used, within your spend cap.', safeZero: !!on }); return { ok: true, safeZero: !!on, pill: ai2.pill() }; };
  const goCtx = () => ({ settings, features, config, budget, collab: s23.collab, conn, hooks, personas: s23.personas, emit, teams: TEAMS, configFile, setSecrets, setSafeZero, aiPulse, aiPill: () => ai2.pill() });
  function fireTestAlert(by = 'Test') {
    emit('trigger', { msg: '🎉 Test alert from ' + by + '! Your OBS overlay is working.', test: true });
    emit('subtitle', { msg: 'AI Co-Host: Testing, testing… your captions look great!', text: 'Testing, testing… your captions look great!', speaker: 'AI Co-Host', test: true });
    emit('collab', { msg: '🧪 Scoreboard test: Team Red gets a pretend buff', emoji: '🧪', from: by, to: 'Team Red (test)', team: 'red', kind: 'buff', test: true });
    return { ok: true, sent: ['alert', 'subtitle', 'scoreboard'], overlays: OVERLAYS.map((o) => o.path) };
  }
  const deckToken = () => config.streamDeckToken;
  async function runDeck({ action, arg }) {
    const r = await ({
      pause: async () => hooks.pause(), resume: async () => hooks.resume(),
      'toggle-pause': async () => (hooks.view().paused ? hooks.resume() : hooks.pause()),
      undo: () => callTool('undo_last_build'),
      'toggle-secrets': async () => setSecrets(!settings.data.secretsHidden),
      'test-alert': async () => fireTestAlert('Stream Deck'),
      trigger: () => callTool('instant_trigger', { trigger: arg, by: 'Stream Deck' }),
      world: () => callTool('spawn_world_pack', { pack: arg }),
    })[action]();
    return { ok: true, action: action + (arg ? '/' + arg : ''), result: r };
  }
  const deckLinks = () => sdLinks(app.url || ('http://127.0.0.1:' + config.port), deckToken(), { triggers: triggerIds, worlds: s23.worldPacks.list().map((p) => p.id) });
  const needLoopback = (req) => { if (!isLoopback(peerAddress(req))) throw new ToolError('Stream Deck links only work on the computer running Simple AI Bridge.', 403); };
  const aiPrompt = () => [
    'You are helping me customise Simple AI Bridge ' + VERSION + ', a free, local, zero-dependency Node.js app that connects AI and live-stream chat to Minecraft.',
    'Start by reading llms.txt in the repo: it maps every file, every outbound connection and where secrets are kept.',
    '',
    'My setup: dashboard at ' + (app.url || 'http://localhost:' + config.port) + '/, MCP endpoint at ' + (app.url || 'http://localhost:' + config.port) + '/mcp (JSON-RPC 2.0, ' + Object.keys(tools).length + ' tools) or stdio via mcp-stdio.mjs.',
    'Live context: call world_brief (World Notebook) and get_lessons / GET /api/lessons ($0 Local Learning notebook) first, and save helpful findings with remember_lesson. Live game coords: GET /api/arena/parkour (pads[]), GET /api/referee (Floor Is Lava islands[], Build-Off pads/votePads), POST /api/treasure/hint.',
    'Current vibe: ' + (settings.data.vibe ? VIBES[settings.data.vibe].name : 'none picked yet') + '. PG filter: ' + (features.pg ? 'on' : 'off') + '. No AI Mode: ' + (settings.data.safeZero ? 'on' : 'off') + '.',
    'Built-in triggers: ' + triggerIds.join(', ') + '.',
    'Co-host personas: hype_man, grumpy_boss, sneaky_spy, builder_buddy, clueless_rookie.',
    '',
    'Please help me with ONE of these (ask which):',
    '1. Design 5 new chat triggers for my stream (name, chat command, what happens, a PG-safe version), as JSON I can paste into a Custom Trigger Pack.',
    '2. Write a new co-host persona (name, style prompt, 4 short lines for trigger / tip / idle / win).',
    '3. Audit the code: confirm there is no telemetry, no hidden network calls and no secrets in the repo, using llms.txt as the map, and list anything that does not match.',
    '',
    'The real in-world buddy starts with the app. Use buddy_status, buddy_radar, and buddy_steer to see and move it. If the real buddy cannot start, the gentle armour-stand buddy is used instead.',
    'Rules: keep everything family-friendly, never ask me for my API keys, tokens or passwords. Fighting stays off while PG-Safe is on.',
  ].join('\n');
  const HOST_RE = /^[A-Za-z0-9][A-Za-z0-9.\-]{0,99}$/;
  Object.assign(routes, {
    'GET /api/onboarding': async () => ({ ok: true, complete: config.onboardingComplete === true, vibes: listVibes(), dryRun: conn.dryRun, persistent: configFile.persistent }),
    'POST /api/onboarding/complete': async (b) => { const changed = completeOnboarding(b.via === 'skip' ? 'skip' : String(b.via || 'skip').slice(0, 20)); return { ok: true, complete: true, changed }; },
    'GET /api/dryrun': async () => ({ ok: true, dryRun: conn.dryRun, simulated: conn.dryRunCount }),
    'POST /api/dryrun': async (b) => {
      const on = typeof b.on === 'boolean' ? b.on : !conn.dryRun;
      conn.dryRun = on; settings.data.dryRun = on; settings.save();
      emit('dryrun', { msg: on ? '🧪 Dry-Run Preview on: triggers, overlays, Guest Passes and starter worlds run in a pretend world. Nothing touches a server.' : 'Dry-Run Preview off: commands go to your server again.', dryRun: on });
      return { ok: true, dryRun: on };
    },
    'GET /api/presets': async () => ({ ok: true, vibes: listVibes(), current: settings.data.vibe || null }),
    'POST /api/presets/apply': async (b) => { const r = await applyVibe(b.id ?? b.vibe, goCtx()); setLane(r.uiMode === 'stream' ? 'streamer' : 'home', 'vibe', { keepMode: true }); completeOnboarding('vibe'); return { ...r, lane }; },
    'GET /api/preflight': async () => preflight(goCtx()),
    'POST /api/preflight/fix': async (b) => fixPreflight(b.id, goCtx()),
    'GET /api/secrets': async (b) => { npcs.verifyPin(b && b.pin, 'Viewing hidden secrets'); return { ok: true, secretsHidden: !!settings.data.secretsHidden }; },
    'POST /api/secrets': async (b) => { npcs.verifyPin(b.pin, 'Changing hidden secrets'); return setSecrets(typeof b.hidden === 'boolean' ? b.hidden : !settings.data.secretsHidden); },
    'POST /api/safe-zero': async (b) => setSafeZero(typeof b.on === 'boolean' ? b.on : !settings.data.safeZero),
    'GET /api/overlays': async () => ({ ok: true, overlays: OVERLAYS.map((o) => ({ ...o, url: (app.url || 'http://localhost:' + config.port) + o.path })) }),
    'POST /api/overlay/test': async () => fireTestAlert('Test'),
    'GET /api/ai-prompt': async () => ({ ok: true, prompt: aiPrompt() }),
    'POST /api/connection/save': async (b) => {
      const host = String(b.host || '').trim(), port = Number(b.port || 25575);
      if (!HOST_RE.test(host)) throw new ToolError('Type the server address like 127.0.0.1, 192.168.1.20 or play.example.net (no http://).');
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new ToolError('The RCON port is a number from 1 to 65535 (usually 25575).');
      const rcon = { host, port }; if (typeof b.password === 'string' && b.password) rcon.password = b.password.slice(0, 200);
      configFile.update({ rcon, demoMode: false });
      completeOnboarding('connection');
      emit('connection', { msg: 'Minecraft connection saved. Restart Simple AI Bridge to connect to it.', silent: true });
      return { ok: true, saved: true, restartNeeded: true, persistent: configFile.persistent };
    },
  });

  routes['GET /api/status'] = async () => ({ version: VERSION, product: PRODUCT, ...s23.statusView() });
  routes['GET /api/roblox/status'] = async () => {
    const key = config.roblox && config.roblox.apiKey;
    if (!key) return { ok: true, configured: false, message: 'Roblox cloud is off until a key is saved on this computer. The rest of the app still works.' };
    return { ok: true, configured: true, sample: chunkPayload({ kind: 'wake' }).chunks.length };
  };

  // ------------------------------------------------------------------ v0.8 Home & Mates / Streamer Pro lanes
  function setLane(next, via = 'pick', { keepMode = false } = {}) {
    if (!isLane(next)) throw new ToolError('lane must be "home" (Home & Mates) or "streamer" (Streamer Pro)');
    const changed = next !== lane; lane = next; laneChosen = true;
    if (config.lane !== next) configFile.update({ lane: next });
    if (!keepMode) {
      const m = changed && next === 'streamer' ? 'stream' : modeForLane(next, settings.data.uiMode);
      if (m !== settings.data.uiMode) { settings.data.uiMode = m; settings.save(); }
    }
    if (changed || via === 'pick') emit('lane', { msg: LANES[next].emoji + ' ' + LANES[next].name + (next === 'home' ? ': streaming bits tucked away. Safety stays on.' : ': stream tools unlocked. Safety stays on.'), lane: next });
    return { ...laneView(lane), uiMode: settings.data.uiMode, persistent: configFile.persistent };
  }
  calmApi.link.setLane = (next) => setLane(next, 'calm');

  // ------------------------------------------------------------------ v0.8 Free Add-On Packs
  const ai3 = s23.ai;
  const addons = new AddonPacks({ conn, features, triggers, personas: s23.personas, emit, now, packsDir: opts.packsDir || path.join(ROOT, 'packs'), userDir: path.join(dataDir, 'packs'),
    build: (b) => callTool('build_with_undo', b), isSafeZero: () => { try { return ai3.pill().state === 'safe-zero'; } catch { return true; } },
    aiBuddiesPlay: config.aiBuddiesPlay !== false, isFortLive: () => !!s23.worldPacks?.fortTimer,
    liveCommand: async (c) => {
      if (calmApi.world && calmApi.world.view && calmApi.world.view().ready && typeof calmApi.world.rcon === 'function') return calmApi.world.rcon(c);
      return null;
    },
    livePlayers: () => {
      if (!(calmApi.world && calmApi.world.view && calmApi.world.view().ready)) return null;
      if (typeof calmApi.world.playersNow === 'function') return calmApi.world.playersNow();
      const name = calmApi.world.gameView && calmApi.world.gameView().lastPlayer;
      return name ? [name] : [];
    } });
  // ------------------------------------------------------------------ v0.9.0 Lived-In worlds, blueprints, arenas, UX gems
  const parentTok = { value: '' };
  const parentTokenFrom = (req) => {
    const headerToken = req.headers['x-parent-token'];
    const cookie = String(req.headers.cookie || '');
    const fromCookie = /(?:^|;\s*)sab-parent-token=([^;]+)/.exec(cookie);
    return typeof headerToken === 'string' && headerToken ? headerToken : (fromCookie ? decodeURIComponent(fromCookie[1]) : '');
  };
  const npcs = new NpcDirector({ conn, features, settings, emit, now, calmPin: {
    pinSet: () => calmApi.store.pinSet(),
    checkPin: (pin) => calmApi.store.checkPin(pin),
    setPin: (pin) => calmApi.store.setPin(pin),
    clearPin: () => calmApi.store.clearPin(),
    tokenOk: () => calmApi.parentOk(parentTok.value),
  } });
  const arenas = new Arenas({ conn, features, emit, now, npcs, players: () => addons.realPlayers(), aiRiddle: async (prompt) => {
    // AI Treasure Master only when an AI is really switched on (never in No AI Mode); otherwise a built-in riddle.
    if (ai3.forceSafeZero || ai3.connection().mode === 'safe-zero') return null;
    const r = await ai3.generate({ task: 'chat', prompt, system: 'You are a kind Treasure Master in a family Minecraft game. Reply with a short riddle only. Never use real names.' });
    return r && r.ok !== false && !r.fallback && r.provider !== 'demo' ? r.text : null;
  } });
  const blueprints = new BlueprintLibrary({ conn, features, emit, onBuilt: async (plan) => { const b = plan.bounds; return npcs.townCrew({ at: { x: Math.floor((b.x1 + b.x2) / 2), y: b.y1 + 1, z: b.z1 - 1 }, count: 6 }); } });
  v09.npcs = npcs; v09.hooks = s23.hooks;
  // v0.9.1: Capture the Wool is a real game loop (pedestals, spawnpoints, pickups, glowing carriers, scoring, fireworks).
  const ctw = new CaptureTheWool({ conn, features, emit, now, pollMs: Number.isFinite(Number(config.ctwPollMs)) ? Number(config.ctwPollMs) : 1000 });
  // Mini-games build their arena for real when they start (Parkour course, pretend-lava arena, chicken party, treasure chest, wool bases).
  // v0.9.2: backend referees run the rules (Parkour finish pad, Floor Is Lava touches, Build-Off votes, Zombie fort
  // safety + cleanup), so an AI never has to poll for them. Timers are unref()'d and stop with the game.
  const referees = new Referees({ conn, features, emit, now, players: () => addons.realPlayers(), pollMs: Number.isFinite(Number(config.refereePollMs)) ? Number(config.refereePollMs) : 1000 });
  const packSeconds = (id) => { try { return addons.get(id).game.durationSec; } catch { return 480; } };
  addons.arena = async (id, info = {}) => {
    await referees.stop('replaced'); addons.summonSpot = null;
    switch (id) {
      case 'coop-parkour-sprint': { const r = await arenas.parkour(); return { ...r, ...referees.startParkour(r) }; }
      case 'coop-floor-is-lava': { const r = await arenas.lavaArena(); return { ...r, ...referees.startLava(r.referee) }; }
      case 'coop-lucky-drop-chaos': return arenas.luckyDrop();
      case 'coop-treasure-hunt': return arenas.treasureHunt({ rounds: 3, timeoutMs: packSeconds(id) * 1000 });
      case 'coop-capture-the-wool': return ctw.start({ teams: info.teams || {} });
      case 'coop-team-build-off': { const r = await arenas.buildOffArena(); return { ...r, ...referees.startBuildOff(r, { teams: info.teams || {} }) }; }
      case 'coop-zombie-wave-defense': {
        const r = await arenas.zombieFort(); const g = await referees.startZombies(r);
        addons.summonSpot = (i) => r.spawnSpots[i % r.spawnSpots.length];
        return { ...r, ...g };
      }
      default: return null;
    }
  };
  addons.onStop = async (id, reason) => {
    addons.summonSpot = null;
    if (id === 'coop-capture-the-wool') return ctw.stop(reason);
    if (id === 'coop-treasure-hunt') return arenas.endHunt(reason);
    return referees.active ? referees.stop(reason) : null;
  };
  // Solo Fort Wars: a Red-Team Guard Squad defends the red fort when you are playing on your own.
  { const wp = s23.worldPacks, rawSpawn = wp.spawn.bind(wp);
    wp.spawn = async (a = {}) => {
      const r = await rawSpawn(a);
      if (r && r.pack === 'fort_battle' && a.soloGuards !== false && features.lastPlayers.real.length <= 1) { try { r.guards = await npcs.redTeamGuards({ at: { x: r.origin.x - 60, y: r.origin.y, z: r.origin.z }, pin: a.pin }); } catch (e) { r.guards = { ok: false, error: e.message }; } }
      return r;
    }; }
  tools.build_blueprint = {
    description: 'Free offline blueprint library ($0, no AI needed): cottage, cabin, castle, tower, treehouse, bridge, fountain, garden, statue, secret_base, market_stall, village_square. Mix with style (oak, spruce, birch, cherry, stone, sandstone, deepslate, neon, quartz) and size (small, medium, large). Clears trees inside the site and adds a foundation skirt on uneven ground. Always undoable, PG-Safe checked, auto-lit. moveNpcsIn adds a friendly crew.',
    inputSchema: obj({ blueprint: { type: 'string' }, style: { type: 'string' }, size: { type: 'string', enum: ['small', 'medium', 'large'] }, material: { type: 'string' }, near: { type: 'string' }, x: { type: 'integer' }, y: { type: 'integer' }, z: { type: 'integer' }, moveNpcsIn: { type: 'boolean' }, request: { type: 'string', description: 'Or: the raw JSON a small AI wrote (broken JSON falls back safely)' } }),
    handler: async (a) => { aiPulse('building', 'Building a blueprint...', 3000); return blueprints.build(a); },
  };
  tools.world_npcs = {
    description: 'Lived-In NPCs: town_crew / bring_to_life (friendly named villagers, golem, pets, Loot Goblin), clear (only SAB NPCs, tag sab_npc), living_world (on/off gentle ambient moments), status. Chaos squads are dashboard-only.',
    inputSchema: obj({ action: { type: 'string', enum: ['town_crew', 'bring_to_life', 'clear', 'living_world', 'status'] }, near: { type: 'string' }, count: { type: 'integer' }, on: { type: 'boolean' } }, ['action']),
    handler: async (a) => ({ town_crew: () => npcs.townCrew(a), bring_to_life: () => npcs.bringToLife(a), clear: () => npcs.clear({ pin: a.pin }), living_world: async () => npcs.setLiving(a.on !== false, a.pin), status: async () => ({ ok: true, ...npcs.view() }) }[a.action] || (() => { throw new ToolError('Unknown action'); }))(),
  };
  tools.mini_arena = {
    description: 'Build a real, undoable mini-game area in front of the player: parkour (floating course), floor_is_lava (pretend glowing lava, no real lava), lucky_drop (chicken flock + fireworks), treasure_hunt (hidden chest + warmer/colder hints), build_off (v0.9.2: Red and Blue build pads, divider wall, voting pads, a PG-safe theme), zombie_fort (v0.9.2: cobblestone + oak barricade ring with a gate).',
    inputSchema: obj({ kind: { type: 'string', enum: ['parkour', 'floor_is_lava', 'lucky_drop', 'treasure_hunt', 'build_off', 'zombie_fort'] }, near: { type: 'string' }, theme: { type: 'string', description: 'build_off only: a theme word, e.g. "pirate" (else a random PG-safe theme)' } }, ['kind']),
    handler: async (a) => ({ parkour: () => arenas.parkour(a), floor_is_lava: () => arenas.lavaArena(a), lucky_drop: () => arenas.luckyDrop(a), treasure_hunt: () => arenas.treasureHunt(a), build_off: () => arenas.buildOffArena(a), zombie_fort: () => arenas.zombieFort(a) }[a.kind] || (() => { throw new ToolError('Unknown arena'); }))(),
  };
  tools.addon_packs = {
    description: 'Free Add-On Packs (co-op mini-games and AI buddy personalities). action: list | start | stop | banter. Mini-games auto-team the real players and tidy up afterwards; personalities change the AI buddy voice ($0 in No AI Mode).',
    inputSchema: obj({ action: { type: 'string', enum: ['list', 'start', 'stop', 'banter'] }, id: { type: 'string' } }),
    handler: async (a) => ((a.action || 'list') === 'list' ? { ok: true, ...addons.view() } : addons.run(a.id, { action: a.action })),
  };
  // ------------------------------------------------------------------ v0.8.1 Portable Local World Notebook
  // Plain notes (max 50) saved in data/world-memory.json on THIS computer. Any AI that connects (Gemini, Grok,
  // Claude, ChatGPT, a local Ollama...) reads the same notebook, so swapping AI brains never loses what the world remembers.
  tools.remember_note = {
    description: 'World Notebook: save a short note about this world (who likes what, house rules, where things are). Kept on this computer in data/world-memory.json, max 50 notes; the same subject + text is not saved twice. Any AI you connect can read it.',
    inputSchema: obj({ subject: { type: 'string', description: 'What it is about, e.g. "Sam" or "house rules"' }, text: { type: 'string', description: 'The note itself (up to 200 characters)' }, by: { type: 'string', description: 'Who wrote it (optional)' }, id: { type: 'string', description: 'Update this note id instead of adding a new one' } }, ['subject', 'text']),
    handler: async (a) => features.rememberNote({ subject: a.subject, text: a.text, by: a.by, id: a.id }),
  };
  tools.list_notes = {
    description: 'World Notebook: list the saved notes (newest last). Optional subject filter.',
    inputSchema: obj({ subject: { type: 'string' } }),
    handler: async (a) => features.notesList({ subject: a.subject }),
  };
  // ------------------------------------------------------------------ v0.9.2 $0 Local Learning (shared lessons)
  // ONE shared notebook (data/lessons.json) for every connected AI companion: when one AI learns a trick, all of them
  // see it in get_lessons straight away. Strictly local: no network, no cloud or paid AI, $0.
  const lessons = new LocalLessons({
    file: lessonsFileFor(calmApi.store.data.lessonsFolder, dataDir),
    now,
    filter: (t) => features.filterText(t),
    enabled: () => (calmApi.store.data.learnAsked ? calmApi.store.data.learnOn === true : true),
  });
  tools.remember_lesson = {
    description: 'Local Learning: save one lesson about what worked or failed in a game, e.g. "sprint-jump the 3-block parkour gaps". Saved locally on this computer only and SHARED with every connected AI companion. Set learnedBy to your companion name (optional). Same lesson twice stays one entry. If a parent turned learning off, nothing is saved.',
    inputSchema: obj({ text: { type: 'string', description: 'The lesson' }, topic: { type: 'string', description: 'Any short topic name. Suggested: ' + LESSON_TOPICS.join(', ') }, outcome: { type: 'string', enum: LESSON_OUTCOMES }, learnedBy: { type: 'string', description: 'Which AI companion learned it (optional, up to ' + MAX_LEARNED_BY_CHARS + ' characters; default "squad")' } }, ['text']),
    handler: async (a) => { const r = lessons.remember(a); emit('lessons', { msg: '🧠 New shared lesson (' + r.lesson.topic + ', ' + r.lesson.outcome + ') from ' + r.lesson.learnedBy, silent: true }); return r; },
  };
  tools.buddy_status = {
    description: 'See the real in-world buddy: positions, follow target, radar summary, and whether the armour-stand fallback is in use.',
    inputSchema: obj(),
    handler: async () => {
      try { return { ok: true, ...(await companionFetch('/status')).body, radar: (await companionFetch('/radar')).body.radar }; }
      catch { return { ok: true, fallback: true, note: 'The real buddy is not running. The gentle armour-stand buddy is used instead.' }; }
    },
  };
  tools.buddy_radar = {
    description: 'In-world radar: nearby players, mobs, blocks, and heights around the buddy.',
    inputSchema: obj(),
    handler: async () => {
      try { return (await companionFetch('/radar')).body; }
      catch { return { ok: false, fallback: true, error: 'The real buddy is not running.' }; }
    },
  };
  tools.buddy_steer = {
    description: 'Steer the real buddy: follow, goto, fly, dig, undo-dig, say, place, item, or chat. Fighting stays off while PG-Safe is on.',
    inputSchema: obj({ action: { type: 'string' }, player: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' }, message: { type: 'string' }, block: { type: 'string' }, item: { type: 'string' }, text: { type: 'string' } }, ['action']),
    handler: async (a) => {
      const action = String(a.action || '');
      const map = { follow: '/follow', goto: '/goto', fly: '/fly', dig: '/dig', 'undo-dig': '/undo-dig', say: '/say', place: '/place', item: '/item', chat: '/chat' };
      if (!map[action]) throw new ToolError('Use follow, goto, fly, dig, undo-dig, say, place, item, or chat.');
      try { return (await companionFetch(map[action], { method: action === 'radar' ? 'GET' : 'POST', body: a })).body; }
      catch { return { ok: false, fallback: true, error: 'The real buddy is not running. The gentle armour-stand buddy is used instead.' }; }
    },
  };
  tools.get_lessons = {
    description: '$0 Local Learning: read the SHARED lessons every connected AI companion has saved (newest first), optionally for one topic. Check this BEFORE retrying a tricky game (parkour, ctw, lava, treasure, zombies, buildoff, building) so you reuse what another AI already learned instead of re-trying from scratch. The "prompt" field is a compact, low-token block for small local models.',
    inputSchema: obj({ topic: { type: 'string', description: 'Optional topic filter' }, limit: { type: 'integer', description: 'How many to return. Default 10. Use 0 for every lesson.' } }),
    handler: async (a) => lessons.list({ topic: a.topic, limit: a.limit }),
  };
  tools.forget_note = {
    description: 'World Notebook: forget one note by id, or every note with a subject.',
    inputSchema: obj({ id: { type: 'string' }, subject: { type: 'string' } }),
    handler: async (a) => features.forgetNote({ id: a.id, subject: a.subject }),
  };
  tools.world_brief = {
    description: 'World Notebook: a short briefing for a newly connected AI (notes, landmarks, grudges, inside jokes, recent events). Call this first after switching AI brains.',
    inputSchema: obj(),
    handler: async () => features.worldBrief({ landmarks: s23.landmarks.all() }),
  };
  routes['GET /api/notes'] = async () => callTool('list_notes', {});
  routes['POST /api/notes'] = async (b) => callTool('remember_note', { subject: b.subject, text: b.text, by: b.by, id: b.id });
  routes['POST /api/notes/forget'] = async (b) => callTool('forget_note', { id: b.id, subject: b.subject });
  routes['POST /api/notes/clear'] = async (b) => { if (b.confirm !== true) throw new ToolError('This forgets every note. Send confirm: true.', 409); return features.clearNotes(); };
  routes['GET /api/world-brief'] = async () => callTool('world_brief', {});
  // v0.9.2 $0 Local Learning: one shared lesson notebook on this computer.
  routes['GET /api/lessons'] = async (_body, query) => {
    const limit = query && typeof query.get === 'function' ? query.get('limit') : null;
    const topic = query && typeof query.get === 'function' ? query.get('topic') : null;
    const offset = query && typeof query.get === 'function' ? query.get('offset') : null;
    return lessons.list({ topic: topic || undefined, limit: limit == null || limit === '' ? 'all' : limit, offset: offset || 0 });
  };
  routes['POST /api/lessons'] = async (b) => callTool('remember_lesson', { text: b.text, topic: b.topic, outcome: b.outcome, ...(b.learnedBy !== undefined ? { learnedBy: b.learnedBy } : {}) });
  routes['POST /api/lessons/import'] = async (b) => { const r = lessons.importLessons(b.json !== undefined ? b.json : b); emit('lessons', { msg: '📥 Imported ' + r.added + ' lesson(s), merged ' + r.merged, silent: true }); return r; };
  routes['DELETE /api/lessons'] = async (b) => { npcs.verifyPin(b && b.pin, 'Clearing local AI lessons'); const r = lessons.clear({}); emit('lessons', { msg: '🧹 Local AI lessons cleared', silent: true }); return r; };
  // "Connect My AI": ready-to-paste settings for Claude Desktop (stdio, via mcp-stdio.mjs) and Cursor (HTTP /mcp).
  routes['GET /api/connect-ai'] = async () => {
    const mcpUrl = (app.url || 'http://localhost:' + config.port).replace('://127.0.0.1', '://localhost') + '/mcp', stdio = path.join(ROOT, 'mcp-stdio.mjs');
    const claudeDesktop = { mcpServers: { 'simple-ai-bridge': { command: 'node', args: [stdio], ...(app.port && app.port !== 3850 ? { env: { SAB_PORT: String(app.port) } } : {}) } } };
    const cursor = { mcpServers: { 'simple-ai-bridge': { url: mcpUrl } } };
    return { ok: true, mcpUrl, stdioScript: stdio, toolCount: Object.keys(tools).length, claudeDesktop, cursor,
      steps: ['Claude Desktop: Settings → Developer → Edit Config, paste the Claude Desktop block, save, then restart Claude Desktop.', 'Cursor: Settings → MCP → Add new MCP server (or edit .cursor/mcp.json), paste the Cursor block.', 'Keep Simple AI Bridge running while you chat. Your AI can call world_brief first to catch up on the World Notebook.'] };
  };
  tools.safety_status = { description: 'Peace-of-Mind Safety Card: admin rights, startup/system folders, outside websites contacted this session, No AI Mode, lane.', inputSchema: obj(), handler: async () => safetyStatus() };

  // ------------------------------------------------------------------ v0.8 Peace-of-Mind Pack
  function safetyStatus() {
    const out = outbound.view(), admin = isAdmin(), safeZero = (() => { try { return ai3.pill().state === 'safe-zero'; } catch { return !!settings.data.safeZero; } })();
    const hosts = out.outside.map((h) => h.host);
    return {
      ok: true, badge: out.outsideCount === 0 ? '🛡️ Local Only · Nothing Installed' : '🌐 Cloud Connected (' + out.outsideCount + ' outside) · Nothing Installed', version: VERSION, lane, adminRights: admin, installedToStartup: false, systemFolders: false,
      listening: lanOn() ? 'this computer + phones/tablets on your home Wi-Fi (PIN needed)' : 'this computer only (127.0.0.1)', lanRemote: lanOn(),
      outsideWebsites: out.outsideCount, outsideRequests: out.outsideRequests, outside: out.outside, homeNetwork: out.homeNetwork, minecraftServer: conn.status().mode === 'rcon' ? 'connected' : 'not connected (demo / practice world)',
      safeZero, secretsHidden: !!settings.data.secretsHidden, pgSafe: features.pg, spendCapUsd: budget.snapshot().capUsd, folder: path.basename(appRoot),
      lines: [
        admin ? '⚠️ Running as administrator. Simple AI Bridge never needs that, so next time just double-click the launcher normally.' : '✅ No admin rights used. Simple AI Bridge never asks for them.',
        '✅ Nothing installed: nothing was added to Windows or Mac startup, system folders or the registry.',
        out.outsideCount === 0 ? '✅ 0 outside websites contacted this session.' : 'ℹ️ ' + out.outsideCount + ' outside website' + (out.outsideCount === 1 ? '' : 's') + ' contacted this session (only things you switched on): ' + hosts.join(', '),
        lanOn() ? '📱 Phone / Tablet Remote is ON: devices on your home Wi-Fi can open it with your PIN. Nobody on the internet can.' : '🏠 Only this computer can open Simple AI Bridge.',
        safeZero ? '💸 No AI Mode: nothing can cost money.' : '💸 Your spend cap is $' + budget.snapshot().capUsd.toFixed(2) + ' a day. AI pauses when it is reached.',
      ],
      deleteNote: 'Want it gone forever? Just delete this one folder ("' + path.basename(appRoot) + '"). Nothing else was added to your computer.',
    };
  }
  // Debug report: secrets AND personal details (location, names, server address, Discord ids, channels) are replaced.
  const PRIVATE_KEY = /pass|key|token|secret|webhook|^lat|^lon|latitude|longitude|alias|host|streamer|channel|guild|role|botname|owner|email|city|location|^name$|baseurl|relayurl|^url$/i;
  const configSnapshot = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, PRIVATE_KEY.test(k) && (v === null || typeof v !== 'object' || Array.isArray(v)) ? (v === '' || v === null || v === undefined || (Array.isArray(v) && !v.length) ? '(not set)' : typeof v === 'boolean' ? v : '[hidden]') : (v && typeof v === 'object' && !Array.isArray(v) ? configSnapshot(v) : v)])) : o);
  function debugReport() {
    const st = conn.status(), b = budget.snapshot(), out = outbound.view(), pv = addons.view();
    let pill = null; try { pill = ai3.pill(); } catch { /* fine */ }
    const lines = [
      'Simple AI Bridge debug report (safe to share: keys, tokens, passwords, IP addresses and user names are removed)',
      'Version: ' + VERSION + ' | Node ' + process.versions.node + ' | ' + process.platform + ' ' + process.arch,
      'Lane: ' + lane + ' (' + LANES[lane].name + ') | Tab: ' + settings.data.uiMode + ' | Onboarding done: ' + (config.onboardingComplete === true),
      'Minecraft link: ' + st.mode + (st.lastError ? ' | last error: ' + st.lastError : ''),
      'AI: ' + (pill ? pill.label : 'unknown') + ' | No AI Mode: ' + (settings.data.safeZero ? 'on' : 'auto') + ' | Dry-Run: ' + (conn.dryRun ? 'on' : 'off') + ' | PG: ' + (features.pg ? 'on' : 'off') + ' | Secrets Hidden: ' + (settings.data.secretsHidden ? 'on' : 'off'),
      'Spend: $' + b.spendUsd.toFixed(2) + ' of $' + b.capUsd.toFixed(2) + ' | AI calls: ' + b.calls + ' | Zero-credit actions: ' + b.zeroCreditCalls,
      'Phone remote: ' + (lanOn() ? 'on' : 'off') + ' | Outside websites this session: ' + out.outsideCount + (out.outsideCount ? ' (' + out.outside.map((h) => h.host + ' x' + h.count).join(', ') + ')' : ''),
      'Add-On Packs: ' + pv.packs.length + ' loaded (' + pv.builtinCount + ' built-in)' + (pv.problems.length ? ' | problems: ' + pv.problems.map((p) => p.file + ': ' + p.error).join('; ') : '') + (pv.active ? ' | playing: ' + pv.active.id : ''),
      '', 'Settings (secrets removed):', JSON.stringify(configSnapshot(config), null, 1),
      '', 'Recent activity: omitted from shareable report to keep player names and chat private (' + activity.length + ' local event(s) in memory).',
    ];
    return redact(lines.join('\n'), secretValues(config, [lanRemote.pin, config.streamDeckToken]));
  }
  function remoteInfo() {
    const port = app.port || config.port;
    return { ok: true, enabled: lanOn(), pin: lanRemote.pin, urls: lanOn() ? lanAddresses(opts.networkInterfaces ? opts.networkInterfaces() : undefined).map((ip) => 'http://' + ip + ':' + port + '/remote') : [],
      localUrl: 'http://localhost:' + port + '/remote', listening: app.host || null, restartNeeded: lanOn() !== (app.host === '0.0.0.0'), secretsHidden: !!settings.data.secretsHidden };
  }
  Object.assign(routes, {
    'GET /api/lane': async () => ({ ...laneView(lane, { chosen: laneChosen }), uiMode: settings.data.uiMode }),
    'POST /api/lane': async (b) => { const r = setLane(b.lane, 'pick'); return r; },
    'GET /api/packs': async () => ({ ok: true, ...addons.view() }),
    // ---- v0.9.0
    'GET /api/blueprints': async () => ({ ok: true, ...blueprints.list() }),
    'POST /api/blueprint': (b) => callTool('build_blueprint', b),
    'GET /api/npcs': async () => ({ ok: true, ...npcs.view(), squads: Object.entries(CHAOS_SQUADS).map(([id, s]) => ({ id, name: s.name })) }),
    'POST /api/npcs': async (b) => {
      switch (b.action) {
        case 'town_crew': case 'bring_to_life': return npcs.townCrew(b);
        case 'chaos': return npcs.chaosSquad({ squad: b.squad, pin: b.pin, near: b.near });
        case 'chest_guardian': return npcs.chestGuardian({ pin: b.pin, at: arenas.hunt ? arenas.hunt.chest : undefined });
        case 'clear': return npcs.clear({ chaosOnly: b.chaosOnly === true, pin: b.pin });
        case 'living_world': return npcs.setLiving(b.on !== false, b.pin);
        case 'ambient': return npcs.ambient();
        default: throw new ToolError('NPC actions: town_crew, bring_to_life, chaos, chest_guardian, clear, living_world.');
      }
    },
    'POST /api/parent-pin': async (b) => npcs.setPin({ pin: b.pin, oldPin: b.oldPin }),
    'POST /api/difficulty': async (b) => npcs.setDifficulty(String(b.level || 'easy'), b.pin),
    'POST /api/arena': (b) => callTool('mini_arena', b),
    'GET /api/arena/parkour': async () => arenas.parkourInfo(),
    'GET /api/ctw': async () => ({ ok: true, ...ctw.view() }),
    'GET /api/referee': async () => ({ ok: true, ...referees.view() }),
    'POST /api/referee/votes': async () => referees.countVotes(),
    'POST /api/treasure/hint': async () => arenas.hint(),
    'POST /api/wow': async (b) => { if (!WOW_KINDS.includes(b.kind)) throw new ToolError('kind: ' + WOW_KINDS.join(', ')); return arenas.wow(b.kind); },
    'POST /api/rescue': async (b) => arenas.rescue({ near: b.near }),
    'POST /api/sunny': async () => arenas.sunnyDay(),
    'POST /api/host': async (b) => { const r = features.setHost(b.name); await features.pollPlayers().catch(() => {}); return { ...r, players: features.lastPlayers }; },
    'POST /api/version-check': async () => ({ ok: true, version: (await conn.detectVersion())?.text || null, signFormat: conn.signFormat }),
    'GET /api/support-info': async () => ({ ok: true, text: safeSupportInfo({ version: VERSION, config, conn, lastError: conn.lastError }) }),
    'POST /api/deck/chat-triggers': async (b) => { const r = s23.hooks.setAllowChatTriggers(b.enabled === true); settings.data.allowChatTriggers = r.allowChatTriggers; settings.save(); return r; },
    'POST /api/packs/run': async (b) => (b.action === 'finish' ? addons.finishNow() : addons.run(b.id, { action: typeof b.action === 'string' ? b.action : 'start' })),
    'POST /api/packs/preview': async (b) => addons.preview(b.pack !== undefined ? b.pack : b.json),
    'POST /api/packs/import': async (b) => { npcs.verifyPin(b.pin, 'Importing an Add-On Pack'); if (b.parentOk !== true && b.ok !== true) throw new ToolError('Preview the pack and press Parent OK before loading it.', 409); return addons.import(b.pack !== undefined ? b.pack : b.json); },
    'POST /api/packs/reload': async () => ({ ok: true, packs: addons.load(), problems: addons.problems }),
    'GET /api/safety-status': async () => safetyStatus(),
    'GET /api/safety-verify': async () => verifyFiles(appRoot),
    'GET /api/safety-prompt': async () => ({ ok: true, prompt: SAFETY_PROMPT }),
    'GET /api/debug-report': async () => ({ ok: true, report: debugReport() }),
    'GET /api/lan-remote': async () => remoteInfo(),
    'POST /api/lan-remote/rotate-pin': async (b) => { npcs.verifyPin(b && b.pin, 'Rotating the phone remote PIN'); lanRemote.rotate(); emit('remote', { msg: '🔑 New phone remote PIN: phones need to sign in again.' }); return remoteInfo(); },
    'POST /api/lan-remote/enable': async (b) => {
      npcs.verifyPin(b && b.pin, 'Changing the phone remote');
      const on = typeof b.on === 'boolean' ? b.on : !lanOn();
      configFile.update({ lanRemote: { enabled: on } });
      emit('remote', { msg: on ? '📱 Phone / Tablet Remote switched on. Restart Simple AI Bridge so phones on your home Wi-Fi can reach it.' : 'Phone / Tablet Remote switched off. Restart to go back to this-computer-only.' });
      return { ...remoteInfo(), persistent: configFile.persistent };
    },
  });

  // Phone remote: what a phone may see and press (no keys, passwords, tokens or server addresses, ever).
  const remoteState = () => {
    const pv = addons.view();
    return { ok: true, version: VERSION, lane, laneName: LANES[lane].name, paused: !!hooks.view().paused, undoAvailable: features.history.length, pgSafe: features.pg, dryRun: conn.dryRun,
      players: (features.lastPlayers.real || []).length,
      minigames: pv.packs.filter((p) => p.kind === 'minigame').map((p) => ({ id: p.id, name: p.name, teams: p.teams || 0, durationSec: p.durationSec })),
      activeGame: pv.active ? { id: pv.active.id, name: pv.active.name, endsAt: pv.active.endsAt } : null,
      triggers: triggers.list().filter((x) => !REMOTE_HIDDEN_TRIGGERS.has(x.id)).map((x) => ({ id: x.id, label: x.label, emoji: x.emoji })),
      worlds: LANES[lane].worlds.map((id) => ({ id, name: (s23.worldPacks.list().find((w) => w.id === id) || { name: id }).name })),
      obsTestAlert: lane === 'streamer' };
  };
  async function remoteAction(b) {
    const a = String(b.action || ''), id = typeof b.id === 'string' ? b.id : '';
    const done = (message) => ({ ok: true, action: a, message, state: remoteState() });
    switch (a) {
      case 'panic-pause': { hooks.pause(); const g = addons.active ? await addons.stop('paused') : null; emit('remote', { msg: '🛑 Panic Pause from the phone remote' }); return done('Paused. Stream actions are on hold' + (g && g.stopped ? ' and the mini-game stopped' : '') + '.'); }
      case 'resume': await hooks.resume(); return done('Back on.');
      case 'undo': { const r = await callTool('undo_last_build'); return done('Undid ' + (r.undone || 'the last change') + '.'); }
      case 'game-start': { const p = addons.get(id); if (p.kind !== 'minigame') throw new ToolError('That is not a mini-game.'); const r = await addons.run(id, { action: 'start' }); return done(r.name + ' started.'); }
      case 'game-stop': await addons.stop('stopped'); return done('Mini-game stopped and tidied up.');
      case 'trigger': { if (!Object.hasOwn(TRIGGERS, id) || REMOTE_HIDDEN_TRIGGERS.has(id)) throw new ToolError('Unknown trigger.'); const r = await callTool('instant_trigger', { trigger: id, by: 'Phone remote' }); return done(r.message || 'Done.'); }
      case 'world': { if (!LANES[lane].worlds.includes(id)) throw new ToolError('That starter world is not in this lane.'); const r = await callTool('spawn_world_pack', { pack: id }); return done('Built ' + (r.name || id) + '. Undo puts it all back.'); }
      case 'test-alert': if (lane !== 'streamer') throw new ToolError('The OBS test alert is a Streamer Pro button.'); fireTestAlert('Phone remote'); return done('Test alert sent to OBS.');
      default: throw new ToolError('Remote buttons: panic-pause, resume, undo, game-start, game-stop, trigger, world, test-alert.');
    }
  }

  // ------------------------------------------------------------------ HTTP plumbing
  const sse = new Set();
  const MAX_SSE = 32; // dashboards + overlays + phones; more than this is almost certainly a stuck loop
  const sendSse = (res, event, data) => { try { res.write('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n'); } catch { sse.delete(res); } };
  let stateTimer = null;
  bus.on('activity', (item) => {
    s23.onActivity(item);
    for (const r of sse) sendSse(r, 'activity', item);
    if (!stateTimer) stateTimer = setTimeout(() => { stateTimer = null; const st = publicState(); for (const r of sse) sendSse(r, 'state', st); }, 60);
  });

  const json = (res, code, body) => { const s = JSON.stringify(body); res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'content-security-policy': "frame-ancestors 'none'", 'content-length': Buffer.byteLength(s) }); res.end(s); };
  const BIG = /^\/(mcp|api\/judge|api\/tools\/(thumbnail|build_judge|ai_generate))$/;
  async function readBody(req, limit = 65536) {
    let size = 0; const chunks = [];
    for await (const c of req) { size += c.length; if (size > limit) throw new ToolError('Request too large', 413); chunks.push(c); }
    return Buffer.concat(chunks).toString('utf8');
  }
  function serveStatic(req, res, pathname) {
    let rel; try { rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, ''); } catch { return json(res, 400, { ok: false, error: 'Bad address' }); }
    if (rel.includes('\0')) return json(res, 404, { ok: false, error: 'Not found' });
    const file = path.resolve(publicDir, rel);
    if (file !== publicDir && !file.startsWith(publicDir + path.sep)) return json(res, 403, { ok: false, error: 'Forbidden' });
    fs.readFile(file, (err, data) => {
      if (err) return json(res, 404, { ok: false, error: 'Not found' });
      const isOverlay = path.basename(file).startsWith('overlay');
      const hdrs = { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' };
      if (!isOverlay) { hdrs['x-frame-options'] = 'DENY'; hdrs['content-security-policy'] = "frame-ancestors 'none'"; }
      res.writeHead(200, hdrs);
      res.end(req.method === 'HEAD' ? undefined : data);
    });
  }

  async function handleRemote(req, res, pathname, peer, local) {
    const sub = pathname.slice('/api/remote/'.length).replace(/\/+$/, '');
    const body = async () => { const raw = await readBody(req, 4096); if (!raw.trim()) return {}; let b; try { b = JSON.parse(raw); } catch { throw new ToolError('Body must be valid JSON'); } if (!b || typeof b !== 'object' || Array.isArray(b)) throw new ToolError('Body must be a JSON object'); return b; };
    const withCookie = (cookie, obj2) => { const s = JSON.stringify(obj2); res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': cookie, 'content-length': Buffer.byteLength(s) }); return res.end(s); };
    if (sub === 'login' && req.method === 'POST') {
      const b = await body();
      if (local) return json(res, 200, { ok: true, local: true });
      const r = lanRemote.login(peer, b.pin);
      if (!r.ok) return json(res, r.locked ? 429 : 401, { ok: false, error: r.error, retryAfterSec: r.retryAfterSec || 0 });
      emit('remote', { msg: '📱 A phone or tablet signed in to the remote' });
      return withCookie(lanRemote.cookie(r.token), { ok: true });
    }
    if (sub === 'logout' && req.method === 'POST') { lanRemote.logout(req.headers.cookie); return withCookie(lanRemote.clearCookie(), { ok: true }); }
    const authed = local || !!lanRemote.session(req.headers.cookie, peer);
    if (sub === 'whoami' && req.method === 'GET') return json(res, 200, { ok: true, signedIn: authed, local, enabled: lanOn() });
    if (!authed) return json(res, 401, { ok: false, needPin: true, error: 'Type the 6-digit PIN shown on your computer.' });
    if (sub === 'state' && req.method === 'GET') return json(res, 200, remoteState());
    if (sub === 'action' && req.method === 'POST') return json(res, 200, await remoteAction(await body()));
    return json(res, 404, { ok: false, error: 'No such remote button.' });
  }

  const onRequest = async (req, res) => {
    try {
      let url; try { url = new URL(req.url, 'http://' + (req.headers.host || 'localhost')); } catch { return json(res, 400, { ok: false, error: 'Bad address' }); }
      const pathname = url.pathname;
      if (s23 && s23.ai) s23.ai.blockOllama = typeof calmApi.blocksOllama === 'function' && calmApi.blocksOllama();
      // Phone / Tablet Remote guard: anything that isn't this computer is refused, unless the remote is switched on
      // AND the device is on a private home network (10.x, 172.16-31.x, 192.168.x, IPv6 fc00::/7 or fe80::/10). Even
      // then it only reaches /remote and /api/remote/*. v0.8.1: this guard ALWAYS applies, even if someone starts the
      // app with HOST=0.0.0.0, so the dashboard, settings, MCP and admin routes stay on this computer only.
      const peer = peerAddress(req), local = isLoopbackIp(peer);
      if (!local && /^\/api\/(lan-remote|debug-report|shutdown|safety-|streamdeck)/.test(pathname)) return json(res, 403, { ok: false, error: 'That only works on the computer running Simple AI Bridge.' });
      // LAN Cross-Stream Sabotage: another PC on your home network may use /relay (it has its own room tokens and rate
      // limits), but only when you opted in with sabotage.allowLocalRelay. Nothing else is opened up.
      const lanRelay = !local && pathname.startsWith('/relay') && config.sabotage?.allowLocalRelay === true && isPrivateLanIp(peer);
      if (!local && !lanRelay) {
        if (!remoteAllowed(peer, lanOn())) return json(res, 403, { ok: false, error: lanOn() ? 'Only devices on your home Wi-Fi can use the remote.' : 'Simple AI Bridge only answers the computer it is running on. (The Phone / Tablet Remote is switched off.)' });
        if (!/^(?:(?:\d{1,3}\.){3}\d{1,3}|\[[0-9A-Fa-f:.]+(?:%25[A-Za-z0-9_.-]+)?\])(?::\d{1,5})?$/.test(String(req.headers.host || ''))) return json(res, 403, { ok: false, error: 'Open the remote with the number address shown on your computer, like http://192.168.1.20:3850/remote' });
        if (!(pathname === '/remote' || pathname === '/remote/' || pathname.startsWith('/api/remote/'))) return json(res, 403, { ok: false, error: 'From a phone or tablet only the remote (/remote) works. Everything else stays on the computer running Simple AI Bridge.' });
      }
      // Anti DNS-rebinding: this computer must use a local host name (localhost / 127.0.0.1 / [::1]), whatever HOST says.
      if (local && req.headers.host && !LOCAL_HOSTS.has(url.hostname.toLowerCase())) return json(res, 403, { ok: false, error: 'This address is not allowed. Open http://localhost:' + (app.port || config.port) + '/' });
      // Block cross-site requests (a random website must not be able to poke your Minecraft server).
      const origin = req.headers.origin;
      if (origin && req.method !== 'GET' && req.method !== 'HEAD') {
        let ok = false; try { ok = new URL(origin).host === req.headers.host; } catch { /* bad origin */ }
        if (!ok) return json(res, 403, { ok: false, error: 'Cross-origin request blocked' });
      }
      // ---- v0.8: phone remote, Stop & Close Completely, Add-On Pack export / delete
      if (pathname === '/remote' || pathname === '/remote/') { if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res, '/remote.html'); return json(res, 405, { ok: false, error: 'Method not allowed' }); }
      if (pathname.startsWith('/api/remote/')) return await handleRemote(req, res, pathname, peer, local);
      if (pathname === '/api/shutdown') {
        if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'Use the Stop & Close Completely button.' });
        if (!local) return json(res, 403, { ok: false, error: 'Stop & Close only works on the computer running Simple AI Bridge.' });
        emit('shutdown', { msg: '⏹️ Stop & Close Completely: turning off now.' });
        json(res, 200, { ok: true, message: 'Simple AI Bridge is turning off completely. You can close this tab. Nothing keeps running in the background.' });
        const t = setTimeout(() => { Promise.resolve().then(() => (opts.onShutdown || app.onShutdown || (() => {}))()).catch(() => {}); }, 200); t.unref?.();
        return;
      }
      const packExport = /^\/api\/packs\/export\/([A-Za-z0-9_-]{1,60})$/.exec(pathname);
      if (packExport && (req.method === 'GET' || req.method === 'HEAD')) { const x = addons.export(packExport[1]); res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-disposition': 'attachment; filename="' + x.filename + '"', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); return res.end(req.method === 'HEAD' ? undefined : x.json); }
      const packDel = /^\/api\/packs\/([A-Za-z0-9_-]{1,60})$/.exec(pathname);
      if (packDel && req.method === 'DELETE') {
        parentTok.value = parentTokenFrom(req);
        let pin = url.searchParams.get('pin') || '';
        const raw = await readBody(req, 4096);
        if (raw.trim()) {
          let parsed;
          try { parsed = JSON.parse(raw); } catch { throw new ToolError('Body must be valid JSON'); }
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new ToolError('Body must be a JSON object');
          if (typeof parsed.pin === 'string' || typeof parsed.pin === 'number') pin = String(parsed.pin);
        }
        npcs.verifyPin(pin, 'Removing an Add-On Pack');
        return json(res, 200, addons.remove(packDel[1]));
      }
      // v0.9.2: zero lock-in lesson backups (JSON to re-import, Markdown for any free local AI). Built on this computer.
      if (pathname === '/api/lessons/export' && (req.method === 'GET' || req.method === 'HEAD')) {
        const md = url.searchParams.get('format') === 'md';
        const body = md ? lessons.exportMarkdown() : lessons.exportJson();
        res.writeHead(200, { 'content-type': (md ? 'text/markdown' : 'application/json') + '; charset=utf-8', 'content-disposition': 'attachment; filename="simple-ai-bridge-lessons.' + (md ? 'md' : 'json') + '"', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
        return res.end(req.method === 'HEAD' ? undefined : body);
      }
      if (pathname === '/api/help' && (req.method === 'GET' || req.method === 'HEAD')) {
        const port = app.port || config.port || 3850;
        const help = {
          ok: true,
          product: 'Simple AI Bridge',
          mcp: 'http://127.0.0.1:' + port + '/mcp',
          help: 'http://127.0.0.1:' + port + '/api/help',
          note: 'Keep Simple AI Bridge running. Chat AI stays off in No AI Mode and AI Agent mode. Game HTTP and MCP stay on.',
          examples: {
            status: { method: 'POST', url: 'http://127.0.0.1:' + port + '/mcp', body: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'world_state', arguments: {} } } },
            robloxChat: { method: 'POST', url: 'http://127.0.0.1:' + port + '/api/calm/roblox/chat', body: { text: 'build a tower', player: 'Alex', userId: 1 } },
            minecraftChat: 'Type in Minecraft chat: build a tower here',
            playObby: 'Type in chat: play obby   or   !play obby',
            playRace: '!play race',
            playHide: '!play hide',
            playRiddle: '!play riddle',
            playCarnival: '!play carnival',
            playTag: '!play tag',
            save: '!save sky-tower',
            load: '!load sky-tower',
            undo: '!undo',
            stop: '!stop',
            buddy: { method: 'POST', url: 'http://127.0.0.1:' + port + '/mcp', body: { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'buddy_status', arguments: {} } } },
          },
          setup: [
            'Download the zip from GitHub Releases.',
            'Unzip the folder. Do not run it from inside the zip.',
            'Windows: double-click 01 - DOUBLE CLICK TO START.bat. Mac: Start-SimpleAIBridge.command. Linux: ./start-simple-ai-bridge.sh',
            'Wait for the page to open, then finish the three setup steps.',
            'Minecraft: start the private world, then join localhost.',
            'Roblox: open roblox/starter.rbxlx in Roblox Studio, allow HTTP requests, press Play.',
            'Keep this app open. Then connect your agent to the MCP URL above.',
          ],
          readMore: 'AGENT.md',
        };
        return json(res, 200, help);
      }
      if (pathname === '/llms.txt' && (req.method === 'GET' || req.method === 'HEAD')) {
        let txt = ''; try { txt = fs.readFileSync(path.join(ROOT, 'llms.txt'), 'utf8'); } catch { return json(res, 404, { ok: false, error: 'llms.txt is missing from this folder.' }); }
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-length': Buffer.byteLength(txt) });
        return res.end(req.method === 'HEAD' ? undefined : txt);
      }
      if (pathname === '/mcp') {
        if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST' }); return res.end(); }
        let msg;
        try { msg = JSON.parse(await readBody(req, 8 * 1024 * 1024)); } catch (e) { if (e instanceof ToolError) throw e; return json(res, 200, rpcErr(null, -32700, 'Parse error')); }
        if (Array.isArray(msg)) {
          if (!msg.length) return json(res, 200, rpcErr(null, -32600, 'Invalid Request'));
          const out = (await Promise.all(msg.map(rpc))).filter(Boolean);
          if (!out.length) { res.writeHead(202); return res.end(); }
          return json(res, 200, out);
        }
        const out = await rpc(msg);
        if (!out) { res.writeHead(202); return res.end(); }
        return json(res, 200, out);
      }
      if (pathname === '/api/events' && req.method === 'GET') {
        if (sse.size >= MAX_SSE) return json(res, 503, { ok: false, error: 'Too many live pages are open. Close a few dashboard or overlay tabs and try again.' });
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
        res.write('retry: 2000\n\n'); sendSse(res, 'state', publicState());
        sse.add(res);
        const hb = setInterval(() => res.write(': hb\n\n'), 15000); hb.unref?.();
        req.on('close', () => { clearInterval(hb); sse.delete(res); });
        return;
      }
      if (pathname.startsWith('/relay')) {
        const body = req.method === 'POST' ? await readBody(req, 16384) : undefined;
        const headers = { 'content-type': 'application/json', 'cf-connecting-ip': req.socket.remoteAddress || 'local' };
        if (req.headers.authorization) headers.authorization = req.headers.authorization;
        const r = await s23.relay.handle(new Request('http://relay.local' + req.url, { method: req.method, headers, body }));
        let txt; try { txt = await r.text(); } catch { txt = JSON.stringify({ ok: false, error: 'The local relay could not answer.' }); }
        res.writeHead(r.status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); return res.end(txt);
      }
      if (pathname.startsWith('/thumbnails/') && (req.method === 'GET' || req.method === 'HEAD')) {
        const fp = s23.thumbnailPath(pathname.slice(12));
        if (!fp) return json(res, 404, { ok: false, error: 'Not found' });
        return fs.readFile(fp, (err, data) => {
          if (err) return json(res, 404, { ok: false, error: 'Not found' });
          res.writeHead(200, { 'content-type': MIME[path.extname(fp)] || ({ '.jpg': 'image/jpeg', '.webp': 'image/webp' })[path.extname(fp)] || 'application/octet-stream', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" });
          res.end(req.method === 'HEAD' ? undefined : data);
        });
      }
      if ((pathname.startsWith('/api/stream/') || pathname === '/api/collab/chat') && s23.webhookSecret) {
        // Header first (X-Webhook-Secret or X-Bridge-Secret); ?secret= still works for tools that can't set headers. Compared in constant time.
        const got = req.headers['x-webhook-secret'] || req.headers['x-bridge-secret'] || url.searchParams.get('secret');
        if (typeof got !== 'string' || !got || !secretMatches(got, String(s23.webhookSecret))) return json(res, 401, { ok: false, error: 'Bad or missing webhook secret' });
      }
      // Stream Deck links: GET or POST, this computer only, secret token checked in constant time.
      const deck = parseAction(pathname);
      if (deck && (req.method === 'GET' || req.method === 'POST')) {
        if (!isLoopback(peerAddress(req))) return json(res, 403, { ok: false, error: 'Stream Deck links only work on the computer running Simple AI Bridge.' });
        const tok = url.searchParams.get('token') || req.headers['x-streamdeck-token'];
        if (!tok) return json(res, 401, { ok: false, error: 'Missing token. Copy the link again from the Stream Deck card.' });
        if (!tokenMatches(String(tok), deckToken())) return json(res, 401, { ok: false, error: 'Wrong or old token. Copy the link again from the Stream Deck card.' });
        return json(res, 200, await runDeck(deck));
      }
      if (pathname === '/api/streamdeck' || pathname === '/api/streamdeck/rotate') {
        needLoopback(req);
        if (req.method === 'GET' && pathname === '/api/streamdeck') return json(res, 200, { ok: true, token: deckToken(), actions: STREAMDECK_ACTIONS, links: deckLinks() });
        if (req.method === 'POST' && pathname === '/api/streamdeck/rotate') { configFile.update({ streamDeckToken: newToken() }); emit('streamdeck', { msg: '🔑 New Stream Deck token: copy your buttons again (old links stopped working).' }); return json(res, 200, { ok: true, rotated: true, token: deckToken(), links: deckLinks() }); }
      }
      // Calm shell is the front door. The older dashboard stays at /index.html for a parent who asks for it.
      if ((pathname === '/' || pathname === '/calm' || pathname === '/calm/') && (req.method === 'GET' || req.method === 'HEAD')) return serveStatic(req, res, '/calm.html');
      if ((pathname === '/advanced' || pathname === '/advanced/' || pathname === '/index.html') && (req.method === 'GET' || req.method === 'HEAD')) {
        if (calmApi.store.pinSet()) {
          const headerToken = req.headers['x-parent-token'];
          const cookie = String(req.headers.cookie || '');
          const fromCookie = /(?:^|;\s*)sab-parent-token=([^;]+)/.exec(cookie);
          const tok = typeof headerToken === 'string' ? headerToken : (fromCookie ? decodeURIComponent(fromCookie[1]) : '');
          if (!calmApi.parentOk(tok)) return json(res, 401, { ok: false, error: 'A parent PIN is required to open the Pro dashboard.' });
        }
        return serveStatic(req, res, '/index.html');
      }
      const localeFile = /^\/locales\/([A-Za-z0-9_-]{1,40})\.json$/.exec(pathname);
      if (localeFile && (req.method === 'GET' || req.method === 'HEAD')) {
        const fp = safeLocalePath(path.join(ROOT, 'locales'), localeFile[1]);
        if (!fp) return json(res, 404, { ok: false, error: 'Not found' });
        return fs.readFile(fp, (err, data) => {
          if (err) return json(res, 404, { ok: false, error: 'Not found' });
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'content-security-policy': "frame-ancestors 'none'" });
          res.end(req.method === 'HEAD' ? undefined : data);
        });
      }
      if (pathname.startsWith('/api/calm')) {
        if (!isLoopbackIp(peer)) return json(res, 403, { ok: false, error: 'Parent controls only work on the computer running Simple AI Bridge.' });
        if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'POST') return json(res, 405, { ok: false, error: 'Method not allowed' });
        let body = {};
        if (req.method === 'POST') {
          const raw = await readBody(req, 65536);
          if (raw.trim()) { try { body = JSON.parse(raw); } catch { return json(res, 400, { ok: false, error: 'Body must be valid JSON' }); } if (!body || typeof body !== 'object' || Array.isArray(body)) return json(res, 400, { ok: false, error: 'Body must be a JSON object' }); }
        }
        const tok = parentTokenFrom(req);
        parentTok.value = tok;
        const result = await calmApi.handle({ method: req.method === 'HEAD' ? 'GET' : req.method, pathname, body, token: tok, query: url.searchParams });
        return json(res, result.status, result.body);
      }
      if (pathname.startsWith('/api/')) {
        parentTok.value = parentTokenFrom(req);
        const key = req.method + ' ' + pathname.replace(/\/+$/, '');
        const tm = /^\/api\/tools\/([a-z_]+)$/.exec(pathname);
        let handler = routes[key];
        if (!handler && tm && req.method === 'POST') handler = (b) => callTool(tm[1], b);
        if (!handler) return json(res, 404, { ok: false, error: 'No such endpoint: ' + req.method + ' ' + pathname });
        let body = {};
        if (req.method === 'POST' || req.method === 'DELETE') { const raw = await readBody(req, BIG.test(pathname) || pathname === '/api/lessons/import' ? 8 * 1024 * 1024 : 65536); if (raw.trim()) { try { body = JSON.parse(raw); } catch { throw new ToolError('Body must be valid JSON'); } if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new ToolError('Body must be a JSON object, like {"trigger":"fireworks"}'); } }
        if (req.method === 'GET' && url.searchParams.get('pin')) body.pin = url.searchParams.get('pin');
        return json(res, 200, await handler(body, url.searchParams));
      }
      if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res, OVERLAY_FILES.has(pathname.replace(/\/+$/, '') || '/') ? '/' + OVERLAY_FILES.get(pathname.replace(/\/+$/, '')) : pathname);
      return json(res, 405, { ok: false, error: 'Method not allowed' });
    } catch (e) {
      if (res.headersSent) return res.end();
      const code = e instanceof ToolError ? e.code : 500;
      return json(res, code, { ok: false, error: e.message });
    }
  };
  const server = http.createServer(onRequest);
  let ipv6Server = null;

  const app = {
    server, config, ctx: { conn, budget, license, features, triggers, settings, tools, publicState, emit, addons, lanRemote, outbound, npcs, arenas, blueprints, referees, lessons, ctw, get lane() { return lane; }, get s23() { return s23; } }, port: null, url: null, rpc, callTool, onShutdown: null,
    async start(port = config.port, host) {
      // v0.8: stays on 127.0.0.1 unless you switched on the Phone / Tablet Remote (then the remote guard above applies).
      host = host || (lanOn() && LOCAL_ONLY.has(config.host) ? '0.0.0.0' : config.host);
      await conn.init(); await features.pollPlayers();
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, resolve); });
      app.port = server.address().port; app.host = host;
      if (typeof calmApi.setListenPort === 'function') calmApi.setListenPort(app.port);
      app.url = 'http://' + (host === '0.0.0.0' || host === '::' ? 'localhost' : host) + ':' + app.port;
      if (opts.startCompanion === true || process.env.SAB_START_COMPANION === '1') {
        Promise.resolve().then(async () => {
          try {
            if (process.env.SAB_COMPANION_MOCK !== '1') await ensureCompanionPackages({ root: appRoot });
            const started = startCompanion({ root: appRoot, bridgePort: app.port, lessonsFile: lessonsFileFor(calmApi.store.data.lessonsFolder, dataDir), mock: process.env.SAB_COMPANION_MOCK === '1' });
            app.companion = started.child;
            await waitForCompanion({ tries: 12 });
            if (typeof calmApi.world.listPlayers === 'function') await calmApi.world.listPlayers().catch(() => {});
          } catch { app.companion = null; }
        });
      }
      if (host === '127.0.0.1' || host === 'localhost') {
        ipv6Server = http.createServer(onRequest);
        await new Promise((resolve) => {
          const fail = (err) => {
            const code = err && err.code;
            ipv6Server = null;
            if (code === 'EAFNOSUPPORT' || code === 'EADDRNOTAVAIL' || code === 'EADDRINUSE') return resolve();
            resolve();
          };
          ipv6Server.once('error', fail);
          try { ipv6Server.listen({ host: '::1', port: app.port, ipv6Only: true }, () => { ipv6Server.off('error', fail); resolve(); }); }
          catch (err) { fail(err); }
        });
      }
      for (const [fn, ms] of [[() => features.pollPlayers().catch(() => {}), 5000], [() => features.checkBoredom().catch(() => {}), 15000], [() => (calmApi.world.view().ready && typeof calmApi.world.listPlayers === 'function' ? calmApi.world.listPlayers() : Promise.resolve()).catch(() => {}), 4000]]) { const t = setInterval(fn, ms); t.unref?.(); timers.add(t); }
      return app;
    },
    async stop() {
      for (const t of timers) { clearTimeout(t); clearInterval(t); } timers.clear(); clearTimeout(stateTimer);
      for (const r of sse) r.end(); sse.clear();
      await Promise.race([addons.close().catch(() => {}), new Promise((r) => { const t = setTimeout(r, 1500); t.unref?.(); })]); // tidy a running mini-game first
      npcs.stop(); arenas.stop(); await referees.stop('closed').catch(() => {}); s23.worldPacks.stop?.(); await ctw.stop('closed').catch(() => {});
      try { await calmApi.world.stop(); } catch { /* the private world is already stopped */ }
      try { if (app.companion) app.companion.kill(); } catch { /* companion already stopped */ }
      conn.close(); s23.stop();
      await new Promise((r) => { server.close(() => r()); server.closeAllConnections?.(); });
      if (ipv6Server) await new Promise((r) => { ipv6Server.close(() => r()); ipv6Server.closeAllConnections?.(); ipv6Server = null; });
    },
  };
  return app;
}

const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  // A stream must never die from a stray error: log it in plain English and keep going.
  process.on('unhandledRejection', (e) => console.error('\n  [Simple AI Bridge] Something went wrong in the background (kept running): ' + String(e?.message || e)));
  process.on('uncaughtException', (e) => console.error('\n  [Simple AI Bridge] Unexpected error (kept running): ' + String(e?.message || e)));
  let app;
  try { process.env.SAB_START_COMPANION = process.env.SAB_START_COMPANION || '1'; app = await createApp(); await app.start(); }
  catch (e) {
    if (e?.code === 'EADDRINUSE') console.error('\n  Port is already in use. Simple AI Bridge is probably already running: open http://localhost:' + (app?.config?.port || 3850) + '/ in your browser.\n  (To run a second copy, start it with PORT=3900 node server.mjs)\n');
    else console.error('\n  Could not start Simple AI Bridge: ' + (e?.message || e) + '\n  Run "node setup.mjs --check" for a plain-English health check.\n');
    process.exit(1);
  }
  let quitting = false;
  const quit = async () => { if (quitting) return; quitting = true; try { await app.stop(); } catch { /* exiting anyway */ } process.exit(0); };
  app.onShutdown = quit; // the Stop & Close Completely button
  process.on('SIGINT', quit); process.on('SIGTERM', quit);
  const remote = app.host === '0.0.0.0' && app.config.lanRemote && app.config.lanRemote.enabled === true;
  if (process.env.SAB_CALM === '1') {
    // Calm launcher window: three plain-English lines, no techy scroll.
    // writeSync so a piped launcher or test sees the lines even when stdout is not a terminal.
    const calmOut = '\n  Simple AI Bridge is running. Leave this window open while you use it.\n'
      + '  Your browser opens at http://localhost:' + app.port + '/' + (remote ? '  ·  Phone remote: on (home Wi-Fi + PIN)' : '') + '\n'
      + '  To stop: click "Stop & Close Completely" in the browser, or close this window.\n\n';
    try { fs.writeSync(1, calmOut); } catch { console.log(calmOut); }
  } else {
  const s = app.ctx.conn.status();
  console.log('\n  ' + PRODUCT + ' ' + VERSION + '  (Connect Any AI to Minecraft)');
  console.log('  Mode:     ' + (s.demo ? 'DEMO / sandbox (no real server touched)' : s.mode === 'disconnected' ? 'NOT CONNECTED to your Minecraft server (retrying every 10 s; nothing runs until it connects)' : 'LIVE RCON ' + s.host + ':' + s.port) + (s.lastError ? '  [RCON error: ' + s.lastError + ']' : ''));
  const pill = app.ctx.tools.ai_status ? (await app.callTool('ai_status')).pill : null;
  if (pill) console.log('  AI:       ' + pill.label);
  console.log('  Launcher: ' + app.url + '/');
  for (const o of OVERLAYS) console.log('  OBS:      ' + app.url + o.path + '   (' + o.width + 'x' + o.height + ', ' + o.name + ')');
  console.log('  MCP:      ' + app.url + '/mcp   (JSON-RPC 2.0 over HTTP POST)');
  if (remote) console.log('  Remote:   ' + app.url + '/remote   (Phone / Tablet Remote is ON: home Wi-Fi devices only, PIN needed)');
  else if (!['127.0.0.1', 'localhost', '::1'].includes(app.host)) console.log('\n  NOTE: listening on ' + app.host + '. Other devices still can NOT open the dashboard, settings or MCP: those stay on this computer.\n  They only reach the PIN-locked Phone / Tablet Remote, and only if you switch it on (home Wi-Fi addresses only).');
  console.log('\n  Press Ctrl+C (or "Stop & Close Completely" in the browser) to stop.\n');
  }
}
