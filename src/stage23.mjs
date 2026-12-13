// Stage 2 + Stage 3 registry: builds every module, wires them together, and exposes MCP tools + REST routes.
import path from 'node:path';
import fs from 'node:fs';
import { ToolError, clean, own, JsonStore, strictNumber } from './config.mjs';
import { RconClient } from './rcon.mjs';
import { isLocalHost } from './ai-client.mjs';
import { simulateSpend, SIM_PRESETS, SIM_CAPS } from './spend-sim.mjs';
import { Discord } from './discord.mjs';
import { ServerDoctor } from './server-doctor.mjs';
import { TRIGGERS, resolveTrigger } from './triggers.mjs';
import { CollabSMP, Whitelist, COLLAB_ACTIONS, TEAM_IDS } from './collab-smp.mjs';
import { AiClient } from './ai-client.mjs';
import { StreamHooks, TwitchChat } from './stream-hooks.mjs';
import { EventFeed, Landmarks, WorldReader } from './world-memory.mjs';
import { ChatBuildsIt, DungeonMaster, Mystery, Squads, PRESETS, SQUAD_MODES } from './pro-modes.mjs';
import { Personas, ChallengePacks, PERSONAS } from './tts-packs.mjs';
import { ObsClient, Highlights } from './obs.mjs';
import { isLoopbackIp } from './lan-remote.mjs';

/** OBS WebSocket must be on THIS computer: ws:// to localhost / 127.x / ::1 only (no wss, no LAN, no internet). */
export function obsUrlProblem(raw) {
  let u; try { u = new URL(String(raw)); } catch { return 'That OBS address does not look right. It should look like ws://127.0.0.1:4455'; }
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (u.protocol !== 'ws:') return 'OBS must use a ws:// address on this computer (like ws://127.0.0.1:4455).';
  if (u.username || u.password) return 'Put the OBS password in the password box, not in the address.';
  if (host !== 'localhost' && !isLoopbackIp(host)) return 'For safety, OBS can only be reached on this computer (localhost / 127.0.0.1).';
  return null;
}
import { Sabotage, LocalRelay } from './sabotage.mjs';
import { Cameraman } from './cameraman.mjs';
import { Judge } from './judge.mjs';
import { WorldPacks, WORLD_PACKS } from './world-packs.mjs';

const obj = (properties = {}, required = []) => ({ type: 'object', properties, required });
const str = (d, e) => ({ type: 'string', ...(d ? { description: d } : {}), ...(e ? { enum: e } : {}) });
const GEAR = ['leather', 'iron', 'diamond', 'netherite'];

export function buildStage23({ config, conn, budget, license, features, triggers, emit, now, dataDir, callTool, aiPulse = () => {}, selfUrl = () => '', fetchImpl, WebSocketImpl, settings = null, lookupImpl = null, discordWebSocketImpl = null, configFile = null, requirePin = () => true }) {
  const f = (p) => path.join(dataDir, p);
  const aiStore = new JsonStore(f('ai-settings.json'), { ollama: {} });
  const ai = new AiClient(config, { budget, store: aiStore, now, onModeChange: (p) => emit('ai', { msg: p.label + '. ' + p.hint, statusChange: p.state }), ...(fetchImpl ? { fetchImpl } : {}) });
  const feed = new EventFeed({ windowMs: (config.feedWindowSec || 30) * 1000, now });
  const landmarks = new Landmarks({ file: f('landmarks.json'), now });
  const reader = new WorldReader(conn);
  const personas = new Personas({ emit, filter: (t) => features.filterText(t), config, budget, isSafeZero: () => { try { return ai.forceSafeZero || ai.pill().state === 'safe-zero'; } catch { return true; } }, ...(fetchImpl ? { fetchImpl } : {}) });
  const packs = new ChallengePacks({ file: f('packs.json') });
  const chatBuilds = new ChatBuildsIt({ features, conn, emit });
  const dm = new DungeonMaster({ features, conn, emit, now });
  const mystery = new Mystery({ features, conn, landmarks, emit, now });
  const squads = new Squads({ conn, license, emit, config });
  const highlights = new Highlights({ dataDir, now });
  const cameraman = new Cameraman({ conn, landmarks, features, config, dataDir, emit, now });
  const judge = new Judge({ ai, conn, triggers, features, emit, file: f('judge.json'), now });
  const worldPacks = new WorldPacks({ conn, features, landmarks, emit });
  const relay = new LocalRelay({ maxMembers: (config.sabotage && config.sabotage.maxMembers) || 2 });
  const buddy = { gear: -1, traitor: null };
  let obs = null, obsWanted = false, obsTimer = null;
  /** OBS restarted or crashed: quietly try again every 10 seconds until it is back (or you press Disconnect). */
  const obsReconnect = () => {
    if (!obsWanted || obsTimer) return;
    highlights.setObs(null); emit('obs', { msg: 'OBS link dropped. Trying again every 10 seconds...', silent: true });
    obsTimer = setTimeout(async () => { obsTimer = null; if (!obsWanted || !obs) return; try { await obs.connect(); obs.onDrop = obsReconnect; highlights.setObs(obs); emit('obs', { msg: 'OBS link is back.' }); } catch { obsReconnect(); } }, 10000);
    obsTimer.unref?.();
  };

  /** The AI buddy bot's name: from config.botNames, else a bot that is online right now. Never a made-up name. */
  const botName = () => {
    const ok = (n) => typeof n === 'string' && /^[A-Za-z0-9_]{1,16}$/.test(n);
    const n = (config.botNames || []).find(ok) || (features.lastPlayers?.bots || []).find(ok);
    if (!n) throw new ToolError('No AI buddy bot is online. Start your Mindcraft/bot first, or add its name to botNames in config.json.', 409);
    return n;
  };
  // ---------------------------------------------------------------- first-60-seconds demos (all $0, zero AI calls)
  const sleep = (ms) => new Promise((r) => { const t = setTimeout(r, ms); t.unref?.(); });
  const money = (n) => '$' + Number(n || 0).toFixed(2);
  /** The 30-second viral stream moment: tip -> hype bar -> instant triggers -> talking persona -> highlight marker -> $0.00 meter. */
  async function viralMoment(a = {}) {
    if (!conn.isDemo && a.confirmLive !== true) throw new ToolError('This pretend viral moment would really spawn a creeper and fireworks in your live world. Send confirmLive: true if that is what you want.', 409);
    const viewer = clean(a.viewer || 'A viewer', 16) || 'A viewer', amount = 5, pace = Math.max(0, Math.min(5000, strictNumber(a.paceMs ?? 0) || 0));
    const b0 = budget.snapshot(), t0 = Date.now(), steps = [];
    const run = async (n, id, title, fn) => {
      const s0 = Date.now();
      try { steps.push({ n, id, title, ok: true, ...(await fn()), ms: Date.now() - s0 }); }
      catch (e) { steps.push({ n, id, title, ok: false, error: e.message, ms: Date.now() - s0 }); }
      emit('demo', { msg: 'Viral moment ' + n + '/5: ' + title, step: n });
      if (pace && n < 5) await sleep(pace);
    };
    await run(1, 'tip', viewer + ' tips ' + money(amount) + ' and the Hype-Train bar fills', async () => {
      emit('stream', { msg: '[demo] ' + viewer + ' tipped ' + money(amount), platform: 'demo', eventType: 'tip' });
      const h = await callTool('hype_train_update', { action: 'add', amount: amount * 5 });
      return { tip: { user: viewer, amountUsd: amount }, hype: { label: h.label, current: h.current, target: h.target, pct: h.pct, goalsHit: h.completedGoals } };
    });
    await run(2, 'triggers', 'Zero-Credit Instant Triggers fire: Creeper + Fireworks', async () => {
      const out = [];
      for (const id of ['creeper', 'fireworks']) { const r = await triggers.run(id, { by: viewer }); if (!r.ok) throw new Error(r.error); out.push({ requested: r.requested, ran: r.ran, label: r.label, swapped: r.swapped, aiCalls: r.aiCalls, ms: r.ms }); }
      return { triggers: out, aiCalls: 0 };
    });
    await run(3, 'persona', 'The talking AI persona chimes in', async () => {
      const s = personas.speak('Uh oh, ' + viewer + ' just tipped ' + money(amount).replace('.00', '') + ' to ruin your fort!');
      return { persona: s.persona, line: s.text };
    });
    await run(4, 'highlight', 'An OBS highlight marker drops automatically', async () => {
      const m = await highlights.mark('Viral moment - tip chaos from ' + viewer, { by: viewer });
      return { marker: { n: m.n, timecode: m.timecode, label: m.label, source: m.source, replaySaved: m.replaySaved }, note: m.note };
    });
    await run(5, 'meter', 'The Spend Meter flashes ' + money(0) + ' (Zero-Credit)', async () => {
      const b1 = budget.snapshot();
      emit('meter', { msg: 'Spend Meter: ' + money(b1.spendUsd - b0.spendUsd) + ' (all Zero-Credit)', flash: true });
      return { spendBeforeUsd: b0.spendUsd, spendAfterUsd: b1.spendUsd, display: money(b1.spendUsd - b0.spendUsd), flash: true };
    });
    const b1 = budget.snapshot();
    return { ok: steps.every((s) => s.ok), name: '30-Second Viral Stream Moment', demo: conn.isDemo, steps, aiCalls: b1.calls - b0.calls, spend: { beforeUsd: b0.spendUsd, afterUsd: b1.spendUsd, deltaUsd: Math.round((b1.spendUsd - b0.spendUsd) * 1e6) / 1e6, display: money(b1.spendUsd - b0.spendUsd), zeroCreditCallsAdded: b1.zeroCreditCalls - b0.zeroCreditCalls }, totalMs: Date.now() - t0 };
  }
  let pollN = 0;
  /** Chaos Poll: three random chaos options, pretend viewers vote, the winner runs as a free instant trigger. */
  async function chaosPoll(a = {}) {
    if (!conn.isDemo && a.confirmLive !== true) throw new ToolError('The Chaos Poll would really run its winning event (maybe a creeper) in your live world. Send confirmLive: true if that is what you want.', 409);
    const pool = ['fireworks', 'rain', 'speed_boost', 'loot_drop', 'heal_all', 'night', 'creeper'];
    let seed = (now() + (++pollN) * 7919) >>> 0; const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    const opts = []; while (opts.length < 3) { const id = pool[Math.floor(rnd() * pool.length)]; if (!opts.some((o) => o.id === id)) opts.push({ id, label: TRIGGERS[id].label, emoji: TRIGGERS[id].emoji, votes: 0 }); }
    const voters = ['Viewer 1', 'Viewer 2', 'Viewer 3', 'Viewer 4', 'Viewer 5', 'Viewer 6', 'Viewer 7', 'Viewer 8'];
    for (const v of voters) { const o = opts[Math.floor(rnd() * opts.length)]; o.votes++; }
    const winner = opts.reduce((w, o) => (o.votes > w.votes ? o : w), opts[0]);
    const b0 = budget.snapshot();
    const r = await triggers.run(winner.id, { by: 'Chaos Poll' });
    emit('poll', { msg: 'Chaos Poll: ' + winner.label + ' won with ' + winner.votes + ' of ' + voters.length + ' votes!' });
    const b1 = budget.snapshot();
    return { ok: true, question: 'What should happen next?', options: opts, totalVotes: voters.length, winner: { id: winner.id, label: winner.label, votes: winner.votes }, ran: r.ran, swapped: r.swapped, message: r.message, aiCalls: b1.calls - b0.calls, spend: { deltaUsd: Math.round((b1.spendUsd - b0.spendUsd) * 1e6) / 1e6, display: money(b1.spendUsd - b0.spendUsd) } };
  }
  const statusView = () => {
    const a = ai.status(), b = budget.snapshot();
    return { ok: true, pill: a.pill, mode: conn.status().mode, demo: conn.isDemo, safeZeroMode: a.safeZeroMode, safeZeroFallbackActive: a.safeZeroFallbackActive, fallbackReason: a.fallbackReason,
      provider: { fast: a.fast, smart: a.smart, vision: a.vision }, ollama: a.ollama, envKeyFallbackAllowed: a.envKeyFallbackAllowed, envKeysIgnored: a.envKeysIgnored,
      spend: { usd: b.spendUsd, display: money(b.spendUsd), capUsd: b.capUsd, pct: b.pct, ecoMode: b.ecoMode, hardStop: b.hardStop, zeroCreditCalls: b.zeroCreditCalls, aiCalls: b.calls },
      node: { version: process.versions.node, webSocket: typeof globalThis.WebSocket === 'function' } };
  };
  /** Try an RCON login with typed-in details (nothing is saved). */
  async function connectionTest(b = {}) {
    const host = String(b.host || '127.0.0.1').trim(), port = b.port === undefined || b.port === null || b.port === '' ? 25575 : strictNumber(b.port);
    // Works for a server on this PC, your home network, or a rented one (Apex, Shockbyte, Bisect, PebbleHost...). Nothing is saved.
    if (!/^[A-Za-z0-9][A-Za-z0-9.\-]{0,99}$/.test(host)) throw new ToolError('Type the server address like 127.0.0.1, 192.168.1.20 or play.example.net (no http://).');
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new ToolError('The RCON port should be a number like 25575.');
    const c = new RconClient({ host, port, password: String(b.password || ''), timeoutMs: 2500 });
    try { await c.connect(); const out = await c.send('list'); c.close(); return { ok: true, reachable: true, message: 'Connected! Your Minecraft server answered. ' + String(out).slice(0, 80) }; }
    catch (e) {
      c.close(); const m = String(e.message || e);
      const message = /ECONNREFUSED/.test(m) ? 'Nothing is listening on ' + host + ':' + port + '. Is the server running with enable-rcon=true, and did you restart it?' : /authentication/i.test(m) ? 'The server answered but the RCON password is wrong.' : /timed out/i.test(m) ? 'No answer from ' + host + ':' + port + '. Check the address and any firewall.' : /ENOTFOUND|EAI_AGAIN/.test(m) ? 'Could not find a computer called ' + host + '.' : 'Could not connect: ' + m.slice(0, 120);
      return { ok: true, reachable: false, message };
    }
  }

  async function upgradeGear(by) {
    buddy.gear = Math.min(GEAR.length - 1, buddy.gear + 1);
    const g = GEAR[buddy.gear], bot = botName();
    await conn.command('item replace entity ' + bot + ' armor.chest with minecraft:' + g + '_chestplate');
    await conn.command('item replace entity ' + bot + ' armor.head with minecraft:' + g + '_helmet');
    await conn.command('tellraw @a ' + JSON.stringify({ text: clean(by, 24) + ' subscribed! ' + bot + ' upgraded to ' + g + ' gear.', color: 'aqua' }));
    features.logEvent('gear', bot + ' upgraded to ' + g + ' gear thanks to ' + clean(by, 24));
    return { ok: true, bot, gear: g, level: buddy.gear + 1 };
  }
  async function traitor(by, seconds = 120) {
    const mode = features.pg ? 'silly' : 'traitor', bot = botName(), s = Math.min(600, Math.max(10, strictNumber(seconds ?? 120) || 120));
    buddy.traitor = { mode, until: now() + s * 1000, by: clean(by, 24) };
    await conn.command('effect give ' + bot + ' minecraft:glowing ' + s + ' 0 true');
    await conn.command('tellraw @a ' + JSON.stringify({ text: mode === 'traitor' ? bot + ' has turned TRAITOR for ' + s + 's! (thanks ' + clean(by, 24) + ')' : bot + ' has gone totally silly for ' + s + 's! (thanks ' + clean(by, 24) + ')', color: 'red' }));
    features.logEvent('traitor', bot + ' went ' + mode + ' for ' + s + 's');
    personas.speak(mode === 'traitor' ? 'Uh oh. I am on the other team now!' : 'I forgot which way is up!');
    return { ok: true, bot, mode, seconds: s, pgSafe: features.pg };
  }
  const traitorView = () => (buddy.traitor && buddy.traitor.until > now() ? { ...buddy.traitor, secondsLeft: Math.ceil((buddy.traitor.until - now()) / 1000) } : null);

  async function exec(action, ev) {
    switch (action.kind) {
      case 'trigger': {
        const tid = resolveTrigger(action.trigger);
        if (!(features.pg && TRIGGERS[tid]?.unsafe) && !collab.allowGlobal(tid)) { // Global Lag Shield (shared by every streamer's chat)
          const r = await triggers.run('fireworks', { by: ev.user });
          emit('collab', { msg: '🛡️ Lag Shield: ' + clean(action.trigger, 20) + ' became fireworks (server stays smooth)', downgraded: true, calm: true, emoji: '🎆' });
          return { ...r, requested: action.trigger, downgraded: true };
        }
        const r = await triggers.run(action.trigger, { by: ev.user });
        if (r.ok && ev.platform !== 'sabotage') personas.speak(personas.line(['tip', 'gift', 'sub'].includes(ev.type) ? 'tip' : 'trigger', { by: ev.user, what: r.label }));
        return r;
      }
      case 'hype': return callTool('hype_train_update', { action: 'add', amount: ev.count || 1 });
      case 'ai_gear': return upgradeGear(ev.user);
      case 'traitor': return traitor(ev.user, action.seconds);
      case 'vote': return chatBuilds.vote(parseInt(ev.args, 10), ev.user);
      case 'build_propose': return chatBuilds.propose({ by: ev.user, prompt: ev.args || '' });
      case 'dm_answer': return dm.answer(ev.user, ev.args);
      case 'speak': return personas.speak(action.text || ev.text);
      case 'collab': return collab.fire(action);
      default: throw new Error('Unknown action ' + action.kind);
    }
  }
  const activePack = { id: null };
  const hooks = new StreamHooks({ config, executor: exec, emit, filterText: (t) => features.filterText(t), chatCommands: () => (activePack.id ? packs.get(activePack.id)?.chatCommands : {}) || {}, now });
  const twitch = new TwitchChat({ ...(WebSocketImpl ? { WebSocketImpl } : {}), onEvent: (e) => hooks.handle(e).catch(() => {}), onStatus: (s) => emit('stream', { msg: 'Twitch chat ' + (s.connected ? 'connected to #' + s.channel : 'disconnected'), silent: !s.connected }) });
  const sabotage = new Sabotage({ config, selfUrl, ...(fetchImpl ? { fetchImpl } : {}), ...(lookupImpl ? { lookup: lookupImpl } : {}), emit, now, filterText: (t) => features.filterText(t),
    onIncoming: async ({ trigger, by, from }) => hooks.enqueueAction({ platform: 'sabotage', type: 'sabotage', user: by + '@' + from }, { kind: 'trigger', trigger }, 'sabotage') });

  // ---------------------------------------------------------------- Mega Collab SMP (Guest Passes are free) + Discord Auto-Whitelist
  const collab = new CollabSMP({ config, conn, emit, now, file: f('collab.json'), isPg: () => features.pg, filterText: (t) => features.filterText(t), ...(WebSocketImpl ? { WebSocketImpl } : {}),
    enqueue: (ev, action) => hooks.enqueueAction(ev, action, 'collab') });
  const whitelist = new Whitelist({ config, conn, file: f('whitelist.json'), emit, now });
  // ---------------------------------------------------------------- Discord (webhook free; members-room bot = Streamer Pro)
  const discord = new Discord({ config, ...(fetchImpl ? { fetchImpl } : {}), ...(discordWebSocketImpl || WebSocketImpl ? { WebSocketImpl: discordWebSocketImpl || WebSocketImpl } : {}), emit, now, license, file: f('discord.json'),
    filterText: (t) => features.filterText(t),
    onWhitelist: async (a) => {
      try { return a.action === 'join' ? await whitelist.join({ discordId: a.discordId, discordName: a.user, name: a.name }) : await whitelist.leave({ discordId: a.discordId, reason: a.action === 'role_lost' ? a.reason : 'left' }); }
      catch (e) { return { ok: false, error: e.message }; }
    },
    onTrigger: async ({ trigger, user }) => {
      if (!/^[a-z0-9_]{1,24}$/.test(trigger)) return { ok: false, status: 'ignored', error: 'Try !fireworks, !loot_drop, !rain or !say hello' };
      const r = await hooks.ingest('discord', { type: 'chat', user, text: '!' + trigger });
      const it = r.items[0] || { status: 'ignored' };
      const message = it.status === 'done' ? '⚡ ' + (it.result?.label || trigger) + ' fired in the world!' : it.status === 'queued' ? '⏸ The streamer has paused actions. Yours is waiting.' : it.status === 'dropped_paused' ? '⏸ The streamer has paused chat commands right now. Try again later.' : it.status === 'chat_off' ? '⛔ Chat commands are switched off right now.' : it.status === 'cooldown' ? '⏳ Cooling down, try again in ' + Math.ceil((it.retryInMs || 1000) / 1000) + 's.' : it.status === 'failed' ? '✖ That did not work this time.' : '🤔 Unknown command. Try !fireworks, !loot_drop, !rain or !say hello';
      return { ok: it.status !== 'failed', status: it.status, message };
    },
    onChat: async ({ user, text, command = 'say' }) => {
      // M1 (Round 5): Discord !say / !mc / !chat go through the SAME No-Surprise Gate as every viewer chat command:
      // dropped while Paused, refused while "Allow viewer chat commands" is OFF, and per-viewer + global cooldowns.
      const g = hooks.viewerChat('discord', user, command);
      if (g) return { ok: false, status: g.status, error: g.status === 'dropped_paused' ? 'The streamer has paused chat commands right now. Try again later.' : g.status === 'chat_off' ? 'Chat commands are switched off right now.' : 'Slow down a little: try again in ' + Math.ceil((g.retryInMs || 1000) / 1000) + 's.' };
      const t = features.filterText(clean(text, 100)); if (!t) return { ok: false, error: 'Nothing to say.' };
      const who = features.filterText(clean(user, 24)) || 'Discord friend';
      await conn.command('say [Discord] ' + who + ': ' + t);
      emit('discord', { msg: '[Discord] <' + who + '> ' + t });
      return { ok: true };
    } });
  // v0.9.0: Emergency Stop also hangs up live Twitch chat and the Discord bot.
  hooks.onEmergency = () => {
    const out = [];
    if (twitch.ws || twitch.status().connected) out.push('Twitch chat');
    twitch.stop();
    if (discord.ws || (discord.state && discord.state !== 'off')) out.push('Discord bot');
    try { discord.disconnect(); } catch { /* already off */ }
    return out;
  };
  const doctor = new ServerDoctor({ RconImpl: RconClient, now });
  // ---------------------------------------------------------------- end-of-session summary + gratitude nudge
  let session = null;
  const sessionMark = () => { const b = budget.snapshot(); session = { at: now(), zero: b.zeroCreditCalls, spend: b.spendUsd, calls: b.calls, builds: features.history.length, actions: hooks.counts.actions }; };
  sessionMark();
  function endSession() {
    const b = budget.snapshot();
    const moments = Math.max(0, b.zeroCreditCalls - session.zero) + Math.max(0, hooks.counts.actions - session.actions - Math.max(0, b.zeroCreditCalls - session.zero));
    const spendUsd = Math.max(0, Math.round((b.spendUsd - session.spend) * 100) / 100), aiCalls = Math.max(0, b.calls - session.calls);
    const used = moments > 0 || aiCalls > 0 || features.history.length !== session.builds;
    const lo = { priceMonthlyAud: 5, priceLifetimeAud: 80, ...(config.license || {}) };
    let chipInUrl = null; try { const u = new URL(String(lo.chipInUrl || '')); if (u.protocol === 'https:') chipInUrl = u.href; } catch { /* none set */ }
    const minutes = Math.round((now() - session.at) / 60000);
    const message = used
      ? 'Cracking session! ' + moments + ' viewer ' + (moments === 1 ? 'moment' : 'moments') + ' fired and your AI spend stayed at $' + spendUsd.toFixed(2) + '. Simple AI Bridge is built by a dad for his kids and stays free for families — if it\'s helping your stream, you can back it for A$' + lo.priceMonthlyAud + '/mo or A$' + lo.priceLifetimeAud + ' once. Zero pressure.'
      : 'Session ended. See you next time!';
    const recap = { text: 'Session wrapped after ' + minutes + ' min: ' + moments + ' viewer moments, $' + spendUsd.toFixed(2) + ' AI spend.', moments, spendUsd };
    if (used) emit('session', { msg: 'Session ended: ' + moments + ' viewer moments, $' + spendUsd.toFixed(2) + ' AI spend', recap });
    sessionMark();
    return { ok: true, used, showNudge: used, moments, spendUsd, aiCalls, minutes, message, buttons: used ? ['Chip In', 'All good for now'] : [], chipInUrl };
  }

  async function startPack(id) {
    const p = packs.get(id); if (!p) throw new ToolError('No pack ' + clean(id, 30), 404);
    activePack.id = p.id;
    const s = p.setup || {};
    if (s.persona) personas.set(s.persona);
    if (s.hype) await features.hypeUpdate({ action: 'configure', label: s.hype.label, target: s.hype.target, unit: s.hype.unit });
    if (s.challenge) features.setChallenge(s.challenge);
    const ran = [];
    for (const t of s.triggers || []) ran.push((await triggers.run(t, { by: p.name })).ran);
    personas.speak('Challenge pack: ' + p.name + '. ' + (p.rules || [])[0]);
    features.logEvent('pack', 'Started challenge pack: ' + p.name);
    return { ok: true, pack: p.id, name: p.name, rules: p.rules, chatCommands: Object.keys(p.chatCommands || {}), triggersRan: ran };
  }

  const act = (a, map) => { const fn = typeof (a.action ?? 'status') === 'string' ? own(map, a.action || 'status') : undefined; if (!fn) throw new ToolError('action must be one of: ' + Object.keys(map).join(', ')); return fn(); };

  const tools = {
    ai_generate: { description: 'Run a real AI model call through the Two-Brain router (Gemini, OpenAI-compatible/Ollama, or offline demo). Respects Eco-Mode and the hard spend cap. Optional image for Vision.',
      inputSchema: obj({ task: str('', ['chat', 'movement', 'simple', 'build', 'strategy', 'dungeon_master']), prompt: str(), system: str(), persona: str('', Object.keys(PERSONAS)), image_base64: str(), mime_type: str() }, ['prompt']),
      handler: async (a) => { if (a.persona && !personas.has(a.persona)) throw new ToolError('Personas: ' + Object.keys(PERSONAS).join(', ')); aiPulse('thinking', 'Thinking...'); const system = a.system || (a.persona ? personas.stylePrompt(a.persona) : '') + (a.task === 'chat' ? ' Recent events: ' + feed.compact(300).text : ''); return ai.generate({ task: a.task || 'chat', prompt: a.prompt, system, image: a.image_base64 ? { base64: a.image_base64, mimeType: a.mime_type } : null }); } },
    stream_ingest: { description: 'Feed a live-stream event (twitch | streamlabs | streamelements | youtube | tiktok | custom payload). Rules turn tips/subs/likes/chat commands into game actions with cooldowns and PG filtering.',
      inputSchema: obj({ platform: str('', ['twitch', 'streamlabs', 'streamelements', 'youtube', 'tiktok', 'custom']), payload: { type: 'object' } }, ['platform', 'payload']),
      handler: async (a) => hooks.ingest(a.platform, a.payload || {}) },
    stream_control: { description: 'Creator Control Deck: pause (hold incoming actions), resume, cancel (drop held actions), emergency_stop (pause + cancel), status.',
      inputSchema: obj({ action: str('', ['pause', 'resume', 'cancel', 'emergency_stop', 'status']) }),
      handler: async (a) => act(a, { pause: () => hooks.pause(), resume: () => hooks.resume(), cancel: () => hooks.cancel(), emergency_stop: () => hooks.emergencyStop(), status: () => hooks.view() }) },
    twitch_connect: { description: 'Read a public Twitch channel chat anonymously (no login). action: connect | disconnect | status.',
      inputSchema: obj({ action: str('', ['connect', 'disconnect', 'status']), channel: str() }),
      handler: async (a) => act(a, { connect: () => ({ ok: true, ...twitch.connect(a.channel) }), disconnect: () => { twitch.stop(); return { ok: true, ...twitch.status() }; }, status: () => ({ ok: true, ...twitch.status() }) }) },
    event_feed: { description: 'The last ~30 seconds of game and stream events in a compact, low-token form for AI context.', inputSchema: obj(), handler: async () => ({ ok: true, ...feed.compact(), recent: feed.recent() }) },
    landmark: { description: 'Shared world memory of named places. action: save | list | get | delete | nearest.',
      inputSchema: obj({ action: str('', ['save', 'list', 'get', 'delete', 'nearest']), name: str(), kind: str(), x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' }, note: str(), player: str() }),
      handler: async (a) => act(a, { save: async () => {
          const has = ['x', 'y', 'z'].every((k) => a[k] !== undefined && a[k] !== null && a[k] !== '');
          if (has) return { ok: true, landmark: landmarks.save(a) };
          // No coordinates given: use where the player (or the host) is standing right now.
          const who = (typeof a.player === 'string' && /^[A-Za-z0-9_]{1,16}$/.test(a.player) ? a.player : null) || features.lastPlayers?.host || features.lastPlayers?.real?.[0];
          const pos = who ? await conn.getPlayerPos(who) : null;
          if (!pos) throw new ToolError('Give x, y, z, or have a player online so I can save where they are standing.');
          return { ok: true, landmark: landmarks.save({ ...a, x: pos.x, y: pos.y, z: pos.z }), from: who };
        }, list: () => ({ ok: true, landmarks: landmarks.all(a.kind) }), status: () => ({ ok: true, landmarks: landmarks.all() }),
        get: () => { const l = landmarks.get(a.name); if (!l) throw new ToolError('No landmark ' + clean(a.name, 30), 404); return { ok: true, landmark: l }; },
        delete: () => ({ ok: landmarks.remove(a.name) }), nearest: () => ({ ok: true, landmark: landmarks.nearest(...['x', 'y', 'z'].map((k) => { const n = strictNumber(a[k]); if (!Number.isFinite(n)) throw new ToolError(k + ' must be a number.'); return n; })) }) }) },
    read_sign: { description: 'Read the text on a sign at x y z.', inputSchema: obj({ x: { type: 'integer' }, y: { type: 'integer' }, z: { type: 'integer' } }, ['x', 'y', 'z']), handler: async (a) => reader.readSign(a.x, a.y, a.z) },
    read_chest: { description: 'List the items in a chest/barrel at x y z.', inputSchema: obj({ x: { type: 'integer' }, y: { type: 'integer' }, z: { type: 'integer' } }, ['x', 'y', 'z']), handler: async (a) => reader.readChest(a.x, a.y, a.z) },
    hotbar_peek: { description: "Peek at a player's hotbar (slots 0-8).", inputSchema: obj({ player: str() }, ['player']), handler: async (a) => reader.hotbar(a.player) },
    chat_builds_it: { description: 'Chat-Builds-It: viewers propose (giant_duck, watchtower, bridge, bunker, custom WxHxD) and vote; build constructs the winner with an undo snapshot first.',
      inputSchema: obj({ action: str('', ['propose', 'vote', 'build', 'status']), by: str(), preset: str('', [...Object.keys(PRESETS), 'custom']), prompt: str(), id: { type: 'integer' }, width: { type: 'integer' }, height: { type: 'integer' }, depth: { type: 'integer' }, block: str(), length: { type: 'integer' }, x: { type: 'integer' }, y: { type: 'integer' }, z: { type: 'integer' } }),
      handler: async (a) => act(a, { propose: () => chatBuilds.propose(a), vote: () => chatBuilds.vote(a.id, a.by), build: () => chatBuilds.buildWinner(a), status: () => ({ ok: true, ...chatBuilds.view() }) }) },
    dungeon_master: { description: 'AI Dungeon Master: riddle (hide a riddle chest), wave (escalating mini-boss waves; PG uses bouncy slimes), answer, pace (suggest/run the next drama beat), status.',
      inputSchema: obj({ action: str('', ['riddle', 'wave', 'answer', 'pace', 'status']), user: str(), text: str(), execute: { type: 'boolean' } }),
      handler: async (a) => act(a, { riddle: () => dm.riddleChest(a), wave: () => dm.spawnWave(), answer: () => dm.answer(a.user, a.text), pace: () => dm.pace(a), status: () => ({ ok: true, ...dm.view() }) }) },
    mystery: { description: 'Between-Episodes Mystery: drop (sign | ruin | clue_chest) while offline, hook (a teaser for the next stream), found.',
      inputSchema: obj({ action: str('', ['drop', 'hook', 'found']), kind: str('', ['sign', 'ruin', 'clue_chest']), near: str(), n: { type: 'integer' } }),
      handler: async (a) => act({ action: a.action || 'hook' }, { drop: () => mystery.drop(a), hook: () => mystery.hook(), found: () => mystery.found(a.n) }) },
    squads: { description: 'Multi-Bot Squads with shared mission + scoreboard: create (3v3_fort_wars | 1v5_hunters | 2v2_build_race), score, end, status. Free edition shows a friendly notice above 2 bots.',
      inputSchema: obj({ action: str('', ['create', 'score', 'end', 'status']), mode: str('', Object.keys(SQUAD_MODES)), bots: { type: 'array', items: { type: 'string' } }, team: str(), points: { type: 'integer' } }),
      handler: async (a) => act(a, { create: () => squads.create(a), score: () => squads.score(a.team, a.points), end: () => squads.end(), status: () => ({ ok: true, squad: squads.view() }) }) },
    persona: { description: 'Talking personas (Hype-Man, Deadpan Boss, Sneaky Spy, Calm Coach, Clueless Rookie): list, set, speak (the launcher reads it aloud), studio (optional BYO-key TTS audio).',
      inputSchema: obj({ action: str('', ['list', 'set', 'speak', 'studio']), persona: str('', Object.keys(PERSONAS)), text: str() }),
      handler: async (a) => act({ action: a.action || 'list' }, { list: () => ({ ok: true, current: personas.current, personas: personas.list() }), set: () => personas.set(a.persona), speak: () => personas.speak(a.text, a), studio: () => personas.studio(a.text) }) },
    challenge_pack: { description: 'Shareable Challenge Packs: list, start, export (JSON), import (JSON), delete.',
      inputSchema: obj({ action: str('', ['list', 'start', 'export', 'import', 'delete']), id: str(), json: str(), createdBy: str('Optional creator credit for export'), channelUrl: str('Optional https channel link for export') }),
      handler: async (a) => act({ action: a.action || 'list' }, { list: () => ({ ok: true, active: activePack.id, packs: packs.list().map((p) => ({ id: p.id, name: p.name, description: p.description, builtin: p.builtin, durationSec: p.durationSec, createdBy: p.createdBy || null, channelUrl: p.channelUrl || null })) }),
        start: () => startPack(a.id), export: () => ({ ok: true, id: a.id, json: packs.export(a.id, { createdBy: a.createdBy, channelUrl: a.channelUrl }) }), import: () => ({ ok: true, pack: packs.import(a.json) }), delete: () => ({ ok: packs.remove(a.id) }) }) },
    highlight_marker: { description: 'Drop a highlight marker (writes data/highlights.csv, .edl and chapters; saves the OBS replay buffer when OBS is connected).',
      inputSchema: obj({ label: str(), by: str() }), handler: async (a) => highlights.mark(a.label, a) },
    obs_connect: { description: 'Connect to OBS WebSocket v5 (default ws://127.0.0.1:4455). action: connect | disconnect | status.',
      inputSchema: obj({ action: str('', ['connect', 'disconnect', 'status']), url: str(), password: str() }),
      handler: async (a) => act(a, {
        connect: async () => {
          const url = a.url || config.obs?.url || 'ws://127.0.0.1:4455'; const bad = obsUrlProblem(url); if (bad) throw new ToolError(bad, 400);
          obsWanted = false; clearTimeout(obsTimer); obsTimer = null; obs?.close();
          obs = new ObsClient({ url, password: a.password ?? config.obs?.password ?? '', ...(WebSocketImpl ? { WebSocketImpl } : {}) });
          try { await obs.connect(); highlights.setObs(obs); obsWanted = true; obs.onDrop = obsReconnect; return { ok: true, connected: true }; } catch (e) { highlights.setObs(null); throw new ToolError(e.message, 502); }
        },
        disconnect: () => { obsWanted = false; clearTimeout(obsTimer); obsTimer = null; obs?.close(); highlights.setObs(null); return { ok: true, connected: false }; },
        status: () => ({ ok: true, connected: !!obs?.identified, markers: highlights.markers.length, lastError: obs?.lastError || null }) }) },
    sabotage: { description: 'Cross-Stream Sabotage: create a 6-digit room, join one, send a trigger to the other stream, poll, leave, status. Incoming sabotage goes through the Control Deck (pause/cancel) and PG mode.',
      inputSchema: obj({ action: str('', ['create', 'join', 'send', 'poll', 'leave', 'status']), code: str(), name: str(), relay_url: str(), trigger: str('', Object.keys(TRIGGERS)), by: str() }),
      handler: async (a) => act(a, { create: () => sabotage.create({ name: a.name, relayUrl: a.relay_url }), join: () => sabotage.join({ code: a.code, name: a.name, relayUrl: a.relay_url }), send: () => sabotage.send(a), poll: () => sabotage.pollOnce(), leave: () => sabotage.leave(), status: () => ({ ok: true, ...sabotage.view() }) }) },
    cameraman_orbit: { description: 'AI Cameraman: smooth spectator orbit around a player, landmark or {x,y,z} via /tp keyframes; also saves a camera path JSON (simple-ai-bridge | replaymod | flashback).',
      inputSchema: obj({ target: str(), radius: { type: 'number' }, height: { type: 'number' }, durationSec: { type: 'number' }, frames: { type: 'integer' }, play: { type: 'boolean' }, format: str('', ['simple-ai-bridge', 'replaymod', 'flashback']), stop: { type: 'boolean' } }),
      handler: async (a) => (a.stop ? cameraman.stop() : cameraman.orbit(a)) },
    thumbnail: { description: 'Auto Thumbnail Snaps: snap (clean demo capture), upload (base64 PNG/JPEG/WebP from a spectator client), list.',
      inputSchema: obj({ action: str('', ['snap', 'upload', 'list']), label: str(), player: str(), image_base64: str(), mime_type: str() }),
      handler: async (a) => act({ action: a.action || 'list' }, { snap: () => cameraman.snap(a), upload: () => cameraman.upload({ base64: a.image_base64, mimeType: a.mime_type, label: a.label, player: a.player }), list: () => ({ ok: true, thumbnails: cameraman.list() }) }) },
    build_judge: { description: 'AI Build-Battle Judge: score (builder + optional base64 image; Vision when configured, witty offline judge otherwise), crown (fireworks for the winner), start_round, leaderboard.',
      inputSchema: obj({ action: str('', ['score', 'crown', 'start_round', 'leaderboard']), builder: str(), theme: str(), image_base64: str(), mime_type: str(), description: str() }),
      handler: async (a) => act({ action: a.action || 'leaderboard' }, { score: () => judge.score({ ...a, imageBase64: a.image_base64, mimeType: a.mime_type }), crown: () => judge.crown(), start_round: () => judge.startRound(a.theme), leaderboard: () => ({ ok: true, theme: judge.round.theme, leaderboard: judge.leaderboard() }) }) },
    ai_status: { description: 'Plain-English AI status: Safe $0 Mode (no key), Local Ollama ($0), a connected provider with its cap, or the mid-stream Safe $0 fallback.', inputSchema: obj(), handler: async () => statusView() },
    viral_moment: { description: 'Run the choreographed 30-Second Viral Stream Moment (pretend $5 tip -> hype bar -> creeper + fireworks -> persona line -> OBS highlight marker -> $0.00 spend meter). All Zero-Credit.',
      inputSchema: obj({ viewer: str(), paceMs: { type: 'integer' }, confirmLive: { type: 'boolean' } }), handler: async (a) => viralMoment(a) },
    chaos_poll: { description: 'Run a Chaos Poll: 3 random chaos options, pretend viewers vote, the winner fires as a free Zero-Credit trigger. On a real Minecraft server it only runs when confirmLive is true (the winning event really happens there).',
      inputSchema: obj({ confirmLive: { type: 'boolean' } }), handler: async (a) => chaosPoll({ confirmLive: a?.confirmLive }) },
    spend_sim: { description: 'What Would Tonight Cost? A dry-run simulation (no real spend, no AI calls) comparing Plain AI Mode with Simple AI Bridge over a pretend 2-hour session.',
      inputSchema: obj({ preset: str('', Object.keys(SIM_PRESETS)), capUsd: { type: 'number' }, provider: str('', ['gemini', 'openai']) }), handler: async (a) => runSim(a) },
    discord_status: { description: 'Discord status: webhook (free auto-posts for recaps, judge scorecards and thumbnails) and the members-room bot (Streamer Pro). Secrets are always masked.', inputSchema: obj(), handler: async () => ({ ok: true, ...discord.status() }) },
    discord_post: { description: 'Post to your Discord channel through the configured webhook: a session recap or a short PG message.',
      inputSchema: obj({ kind: str('', ['recap', 'message']), text: str() }, ['kind']), handler: async (a) => discord.post(a.kind === 'recap' ? 'recap' : 'message', { text: a.text }) },
    end_session: { description: 'End the session: returns viewer moments fired and AI spend, and (only if the app was actually used) a friendly thank-you note.', inputSchema: obj(), handler: async () => endSession() },
    collab_smp: { description: 'Mega Collab SMP: up to 20 streamers on one server. Guest Passes are free. action: status | create_pass | redeem (code, streamer, mcName, team, channel) | remove (code) | fire (action, target team or code) | chat (code, user, text) | shield (windowMs, maxMobs, maxExplosions).',
      inputSchema: obj({ action: str('', ['status', 'create_pass', 'redeem', 'remove', 'fire', 'chat', 'shield']), code: str(), label: str(), streamer: str(), mcName: str(), team: str('', TEAM_IDS), channel: str(), collabAction: str('', Object.keys(COLLAB_ACTIONS)), targetTeam: str('', TEAM_IDS), targetCode: str(), user: str(), text: str(), windowMs: { type: 'integer' }, maxMobs: { type: 'integer' }, maxExplosions: { type: 'integer' } }),
      handler: async (a) => act(a, { status: () => collab.view(), create_pass: () => collab.createPass(a), redeem: () => collab.redeem(a), remove: () => collab.remove(a),
        fire: () => hooks.enqueueAction({ platform: 'collab', type: 'collab', user: 'Host' }, { kind: 'collab', action: a.collabAction, user: 'Host', target: a.targetTeam ? { team: a.targetTeam } : { code: a.targetCode } }, 'collab').then((it) => { if (it.status === 'failed') throw new ToolError(it.result?.error || 'Could not fire that.'); return { ok: true, status: it.status, result: it.result }; }),
        chat: () => collab.chat(a), shield: () => collab.setShield(a) }) },
    discord_whitelist: { description: 'Discord Auto-Whitelist (paid members type !join <MinecraftName>). action: list | remove (name or discordId). Adding is done by members themselves or the host in the app.',
      inputSchema: obj({ action: str('', ['list', 'remove']), name: str(), discordId: str() }),
      handler: async (a) => act(a, { list: () => whitelist.list(), remove: () => whitelist.leave({ discordId: a.discordId || undefined, name: a.discordId ? undefined : a.name, reason: 'host' }) }) },
    list_world_packs: { description: 'List the Starter World Packs (family_flat, fort_battle, streamer_stage, mega_collab).', inputSchema: obj(), handler: async () => ({ ok: true, packs: worldPacks.list() }) },
    spawn_world_pack: { description: 'Spawn a big Starter World Pack next to the host (or at x,y,z = centre). Always snapshots first so undo_last_build restores the land.',
      inputSchema: obj({ pack: str('', Object.keys(WORLD_PACKS)), x: { type: 'integer' }, y: { type: 'integer' }, z: { type: 'integer' }, near: str(), setSpawn: { type: 'boolean' } }, ['pack']),
      handler: async (a) => { aiPulse('building', 'Building ' + (own(WORLD_PACKS, a.pack)?.name || 'a pack') + '...', 4000); return worldPacks.spawn(a); } },
  };

  const runSim = (b = {}) => simulateSpend({ preset: b.preset || 'family_night', capUsd: b.capUsd === undefined || b.capUsd === null || b.capUsd === '' ? config.spendCapUsd : b.capUsd, provider: b.provider || 'gemini', models: config.models, ecoThreshold: config.ecoThreshold });
  const routes = {
    'GET /api/demo/spend-sim': async () => ({ ok: true, presets: Object.entries(SIM_PRESETS).map(([id, p]) => ({ id, label: p.label, short: p.short, blurb: p.blurb })), caps: SIM_CAPS, currentCapUsd: config.spendCapUsd, simulation: true, realSpendUsd: 0 }),
    'POST /api/demo/spend-sim': async (b) => runSim(b),
    'POST /api/demo/spend-sim/apply': async (b) => {
      // This one changes your REAL daily cap (not a simulation), so the request must say confirm: true.
      if (b.confirm !== true) throw new ToolError('This changes your real daily spend cap. Send confirm: true to apply it.', 409);
      const cap = strictNumber(b.capUsd); // v0.8.2: true, [5], "0x10", "Infinity" are refused (no loose Number() coercion)
      if (b.capUsd === '' || b.capUsd === null || !Number.isFinite(cap) || cap < 0 || cap > 100) throw new ToolError('Pick a daily cap between $0 and $100.');
      // H3 (Round 5): RAISING the cap needs the Parent PIN when one is set (lowering it never does).
      const current = strictNumber(config.spendCapUsd);
      if (cap > (Number.isFinite(current) && current > 0 ? Math.min(current, 100) : 0)) requirePin(b.pin, 'Raising the spend cap');
      if (config.configLocksZero && cap > 0) throw new ToolError('config.json sets spendCapUsd to 0 (or a blank, negative or broken value), which locks paid AI calls. Change spendCapUsd in config.json (and restart) before raising the cap here.', 409);
      // v0.8.2: saved straight into config.json (0600), the one place the cap lives, so a later hand edit of config.json
      // always wins and "node setup.mjs --check" shows exactly the cap the server enforces.
      if (configFile) configFile.update({ spendCapUsd: cap }); else config.spendCapUsd = cap;
      if (cap === 0) Object.defineProperty(config, 'configLocksZero', { value: true, enumerable: false, configurable: true });
      if (settings && Object.hasOwn(settings.data, 'spendCapUsd')) { delete settings.data.spendCapUsd; settings.save(); }
      emit('budget', { msg: 'Daily spend cap set to ' + money(cap) + ' (Eco-Mode at ' + Math.round((Number(config.ecoThreshold) || 0.8) * 100) + '%)' });
      return { ok: true, capUsd: cap, realCapChanged: true, budget: budget.snapshot() };
    },
    'POST /api/demo/viral-moment': async (b) => viralMoment(b),
    'POST /api/demo/chaos-poll': async (b) => chaosPoll(b),
    'GET /api/status': async () => statusView(),
    'POST /api/ai/ollama': async (b) => {
      const action = b.action || 'detect';
      if (action === 'detect') {
        const d = await ai.detectOllama(b.baseUrl);
        // v0.8.2: an address that is not this computer / home network is refused with HTTP 403 and ok: false.
        if (d.blocked) throw new ToolError(d.error || 'Ollama must be on this computer or your home network.', 403);
        // v0.8.3 (N14): "not found" is ok: false (with found: false and the plain reason), never a cheerful ok: true.
        return { ...d, ok: d.found === true, pill: ai.pill() };
      }
      if (action === 'enable') {
        let model = b.model;
        if (!model) { const d = ai.lastDetect?.found && !b.baseUrl ? ai.lastDetect : await ai.detectOllama(b.baseUrl); if (d.blocked) throw new ToolError(d.error || 'Ollama must be on this computer or your home network.', 403); if (!d.found) throw new ToolError(d.error || 'Ollama was not found.'); model = d.models[0] || ''; }
        return ai.setOllama({ enabled: true, model, baseUrl: b.baseUrl });
      }
      if (action === 'disable') return ai.setOllama({ enabled: false });
      throw new ToolError('action must be detect, enable or disable');
    },
    'POST /api/connection/test': async (b) => connectionTest(b),
    'POST /api/server-doctor/check': async (b) => doctor.check(b),
    'POST /api/server-doctor/fix': async (b) => { const r = await doctor.fix(b); emit('doctor', { msg: r.message + (r.backup ? ' (backup: ' + r.backup + ')' : '') }); return r; },
    'GET /api/discord': async () => ({ ok: true, ...discord.status() }),
    'POST /api/discord/webhook': async (b) => discord.setWebhook(b.url),
    'POST /api/discord/autopost': async (b) => discord.setAutoPost(b),
    'POST /api/discord/test': async () => discord.post('message', { text: '👋 Simple AI Bridge is connected to this channel.' }),
    'POST /api/discord/post': async (b) => discord.post(String(b.kind || 'message'), b),
    'POST /api/discord/bot': async (b) => (b.action === 'disconnect' ? discord.disconnect() : b.action === 'connect' ? discord.connect() : (() => { throw new ToolError('action must be connect or disconnect'); })()),
    'POST /api/session/end': async () => endSession(),
    'GET /api/world-packs': async () => ({ ok: true, packs: worldPacks.list() }),
    'POST /api/world-packs': (b) => callTool('spawn_world_pack', b),
    'POST /api/world-packs/fireworks': () => worldPacks.fireworks(),
    'GET /api/collab': async () => collab.view(),
    'POST /api/collab/pass': (b) => callTool('collab_smp', { ...b, action: 'create_pass' }),
    'POST /api/collab/redeem': (b) => callTool('collab_smp', { ...b, action: 'redeem' }),
    'POST /api/collab/remove': (b) => callTool('collab_smp', { ...b, action: 'remove' }),
    'POST /api/collab/fire': (b) => callTool('collab_smp', { ...b, action: 'fire' }),
    'POST /api/collab/chat': (b) => collab.chat({ code: b.code, user: b.user, text: b.text, platform: typeof b.platform === 'string' ? clean(b.platform, 16) : 'custom' }),
    'POST /api/collab/shield': (b) => callTool('collab_smp', { ...b, action: 'shield' }),
    'POST /api/collab/chat-link': async (b) => (b.action === 'disconnect' ? collab.disconnectChat(String(b.code || '')) : collab.connectChat(b.code)),
    'GET /api/whitelist': async () => whitelist.list(),
    'POST /api/whitelist/add': async (b) => { const v = typeof b.name === 'string' ? b.name.trim().toLowerCase() : ''; return whitelist.join({ discordId: b.discordId || 'host:' + (/^[a-z0-9_.]{1,16}$/.test(v) ? v : 'x'), discordName: b.discordName || 'Host', name: b.name, source: 'host' }); },
    'POST /api/whitelist/remove': async (b) => whitelist.leave({ discordId: b.discordId || undefined, name: b.discordId ? undefined : b.name, reason: 'host' }),
    'GET /api/feed': async () => ({ ok: true, ...feed.compact(), recent: feed.recent() }),
    'GET /api/landmarks': async () => ({ ok: true, landmarks: landmarks.all() }),
    'GET /api/thumbnails': async () => ({ ok: true, thumbnails: cameraman.list() }),
    'GET /api/personas': async () => ({ ok: true, current: personas.current, personas: personas.list() }),
    'GET /api/deck': async () => hooks.view(),
    'POST /api/deck/pause': async () => hooks.pause(),
    'POST /api/deck/resume': async () => hooks.resume(),
    'POST /api/deck/cancel': async () => hooks.cancel(),
    'POST /api/deck/stop': async () => hooks.emergencyStop(),
    'POST /api/judge': (b) => callTool('build_judge', { action: 'score', ...b }),
    'POST /api/obs/marker': (b) => callTool('highlight_marker', b),
  };
  for (const p of ['twitch', 'streamlabs', 'streamelements', 'youtube', 'tiktok', 'custom']) routes['POST /api/stream/' + p] = (b) => hooks.ingest(p, b);

  return {
    tools, routes, ai, hooks, statusView, discord, doctor, endSession, collab, whitelist, feed, landmarks, personas, packs, chatBuilds, dm, mystery, squads, highlights, cameraman, judge, worldPacks, sabotage, twitch, relay, buddy,
    webhookSecret: (config.stream && config.stream.webhookSecret) || '',
    onActivity(item) { if (!item.silent || item.type === 'stream') feed.push(item.type, item.msg); discord.onActivity(item); },
    state: () => ({
      s23: {
        ai: ai.status(), deck: (() => { const v = hooks.view(); return { paused: v.paused, held: v.held, counts: v.counts, queue: v.queue.slice(0, 10) }; })(), twitch: twitch.status(),
        persona: { current: personas.current, name: (personas.def(personas.current) || PERSONAS.hype_man).name }, activePack: activePack.id, discord: discord.status(), collab: collab.view(), whitelist: whitelist.list(), sabotage: sabotage.view(), judge: judge.view(),
        obs: { connected: !!obs?.identified, markers: highlights.markers.length }, chatBuilds: chatBuilds.view(), dungeon: dm.view(), squad: squads.view(),
        buddy: { gear: buddy.gear >= 0 ? GEAR[buddy.gear] : null, traitor: traitorView() }, landmarks: landmarks.all().slice(-12), thumbnails: cameraman.list().slice(0, 6), worldPacks: worldPacks.list().map((p) => ({ id: p.id, name: p.name, size: p.size })),
      },
    }),
    thumbnailPath: (name) => cameraman.filePath(name),
    stop() { obsWanted = false; clearTimeout(obsTimer); twitch.stop(); sabotage.stop(); cameraman.stop(); obs?.close(); discord.stop(); collab.stop(); },
  };
}
