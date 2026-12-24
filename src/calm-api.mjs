// HTTP actions for the calm shell. The page calls these. The checks run on this computer.
// What this file does: saves setup, checks the parent PIN, runs the safety filter, and answers Check Setup and Live Test.
// What it never does: no telemetry, no licence server, no npm packages, no upload of the log or the PIN.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { CalmStore, cleanProfile, blocklistOf, PROFILES, KID_PROFILES, BONUS_CHOICES } from './calm-store.mjs';
import { filterText, testSafetyRules, validPin } from './calm-safety.mjs';
import { discoverLan, MINECRAFT_COMPAT, createLanWatch } from './minecraft-lan.mjs';
import { detectLocalEngines, ollamaChat } from './local-ai.mjs';
import { listLocaleFiles, safeLocalePath } from './locales-pack.mjs';
import { checkForUpdates } from './updates.mjs';
import { createSkillGate, loadStarterSkills } from './skills.mjs';
import { createBuildLog, shapeSteps } from './builds.mjs';
import { catalog, chatMenu, parseShortcut, robloxMenu, guideBook } from './catalog.mjs';
import { PLAY_CHOICES, parentOnlyLine, progressWords, choiceToLine } from './home-play.mjs';
import { installControllerSupport, optionsPath } from './controller.mjs';
import { minecraftDir } from './local-world.mjs';
import { STARTER_GAMES, createMatch } from './arcade.mjs';
import { flyTo } from './motion.mjs';
import { minecraftCarnivalSkill } from './carnival.mjs';
import { publicServerBlocked, contextLimit, lowSpecLimits } from './home-guard.mjs';
import { voiceStatus, voiceBinaryPresent, createMicGate, micAllows } from './voice-offline.mjs';
import { hugeFlatPlan } from './world-packs.mjs';
import { RIDDLES } from './pro-modes.mjs';
import { robloxPartOk } from './roblox-blocks.mjs';
import { blockAllowed } from './features.mjs';
import { ROOT } from './config.mjs';
import { launchTarget, maskSecret, readLocalModels, pickModel, STARTER_MODELS, detectMinecraftEditions, detectCloudProvider, CLOUD_DEFAULTS } from './launch.mjs';
import { createLocalWorld, createMateWorld, detectBuildShape, findNamedShape, minecraftHelpLines, parsePlayCommand, unknownBuildThing, unknownBuildReply, PLAYER_NAME } from './local-world.mjs';
import { articleFor, builtBeside, connectGamePrompt, createRiddleSession, gamesListLines, gamesListReply, isGameTalk, isHintRequest, playReply, riddlePrompt, robloxMenuLines, starterPacks, stopReply } from './mini-games.mjs';
import { createRobloxQueue, isRobloxSpawnAction, ROBLOX_PACK_ACTIONS } from './roblox-starter.mjs';
import { companionFetch, syncCompanionPlayers, COMPANION_PORT } from './companion-host.mjs';
import { robloxStarterProof } from './roblox-handshake.mjs';
import { extraBlockAllowed } from './extra-blocks.mjs';
import { lessonsFileFor, openFolder, moveLessonsFolder, acceptLessonsFolder } from './learning-setup.mjs';
import { resolveBuildShape } from './full-builds.mjs';

const LANG = /^[A-Za-z0-9_-]{1,40}$/;
const GAMES = new Set(['', 'minecraft', 'roblox', 'both']);
const AIS = new Set(['', 'local', 'cloud', 'none', 'agent', 'ollama']);
let listenPort = 3850;
function agentMcpUrl() { return 'http://127.0.0.1:' + listenPort + '/mcp'; }
function agentHelpUrl() { return 'http://127.0.0.1:' + listenPort + '/api/help'; }

function tokenHash(token) { return createHash('sha256').update(token).digest('hex'); }

export function createCalmApi({ dataDir, now = () => Date.now(), fetchImpl = globalThis.fetch, updateFetch = null, discover = discoverLan, localesDir = path.join(ROOT, 'locales'), conn = null, setLane = null, appRoot = ROOT, config = null, saveConfig = null, launchDeps = null, worldDeps = null, controllerDeps = null, port = 3850, companionPort = COMPANION_PORT } = {}) {
  listenPort = Number(port) > 0 ? Number(port) : 3850;
  const buddyPort = Number(companionPort) > 0 ? Number(companionPort) : 0;
  const toCompanion = (pathname, init = {}) => companionFetch(pathname, { ...init, port: buddyPort, fetchImpl });
  const syncPlayers = (rows) => syncCompanionPlayers(rows, { port: buddyPort, fetchImpl });
  const link = { conn, setLane };
  const store = new CalmStore(path.join(dataDir, 'calm.json'), now);
  const tokens = new Map();
  const chat = [];
  const skills = createSkillGate();
  const starters = loadStarterSkills(path.join(ROOT, 'skills'));
  const micGate = createMicGate();
  const pull = { running: false, percent: 0, model: '', done: false, error: '', cancelled: false, stage: '', mb: 0 };
  let pullAbort = null;
  const launchCool = new Map();
  let launcherOpened = false;
  const lanWatch = createLanWatch({ now });
  store.listenPort = listenPort;
  const extraBlocksOn = () => !!(store.profile() && store.profile().extraBlocks);
  const fightOk = () => store.data.safety !== 'family' ? !!(store.profile() && store.profile().fightOk) : false;
  const world = createLocalWorld({ root: appRoot, now, fetchImpl, lowSpec: () => !!store.data.lowSpec, gameMode: () => store.data.worldMode === 'survival' ? 'survival' : 'creative', worldType: () => store.data.worldType === 'huge_flat' ? 'huge_flat' : store.data.worldType === 'flat' ? 'flat' : 'default', extraBlocks: extraBlocksOn, onChat: (name, text) => { worldChat(name, text); }, companionFly: async (name) => {
    try { return (await toCompanion('/fly', { method: 'POST', body: { player: name } })).body; } catch { return { ok: false }; }
  }, onPlayers: async (rows) => { await syncPlayers(rows); }, ...(worldDeps || {}) });
  let gameMasterAt = 0;
  const lastBuildHint = new Map();
  const mate = createMateWorld({ now });
  let robloxPingAt = 0;
  const robloxChallenges = new Map();
  let lastRoblox = { player: '', userId: 0 };
  let disclosedOnce = false;
  const mateChat = { last: 0 };
  const builds = createBuildLog({ file: path.join(dataDir, 'saved-builds.json') });
  const riddles = { minecraft: createRiddleSession(), roblox: createRiddleSession() };
  const robloxQueue = createRobloxQueue();
  const miniGame = { active: false, id: '', game: '' };
  const calls = { updates: 0 };
  const pinTries = { n: 0, until: 0 };
  const issue = () => {
    const token = randomBytes(24).toString('hex');
    tokens.set(tokenHash(token), now() + 12 * 60 * 60 * 1000);
    return token;
  };
  const authed = (token) => {
    if (!token) return false;
    const exp = tokens.get(tokenHash(String(token)));
    return typeof exp === 'number' && exp > now();
  };
  const locked = () => store.pinSet();
  const guard = (token) => !locked() || authed(token);
  const liveProfile = (wanted) => (PROFILES.includes(wanted) ? wanted : store.activeProfile());
  const liveBot = (wanted) => (wanted === 'buddy' ? wanted : store.activeBot());
  const liveSafety = () => (store.adultActive() ? 'adult' : 'family');
  const liveTopics = (profile, bot) => store.topicsFor(liveProfile(profile), liveBot(bot));
  const liveFilter = (profile) => store.filterFor(liveProfile(profile));
  const adultOverrideOk = (token, body) => !store.pinSet() ? false : (authed(token) || store.checkPin(String((body && body.pin) || '')));
  const resolveSafetyProfile = (wanted, token, body) => {
    if (wanted === 'adult' && store.activeProfile() !== 'adult' && !adultOverrideOk(token, body)) return store.activeProfile();
    return liveProfile(wanted);
  };
  const safetyFor = (profile) => (profile === 'adult' || store.adultActive() ? (profile === 'adult' ? 'adult' : liveSafety()) : 'family');
  const filterOpts = (profile, bot, direction = 'in') => {
    const who = liveProfile(profile);
    return { safety: who === 'adult' ? 'adult' : liveSafety(), blocklist: blocklistOf(store.data), direction, topics: store.topicsFor(who, liveBot(bot)), filter: store.filterFor(who) };
  };
  const kidsWorld = () => !store.adultActive();
  const parentNeeded = (token, body, what) => {
    if (!store.pinSet()) return null;
    if (authed(token) || store.checkPin(String((body && body.pin) || ''))) return null;
    return { status: 401, body: { ok: false, error: 'A parent PIN is required to ' + what + '.' } };
  };

  function applyFamilyLocks() {
    store.data.toggles.pii = true;
    store.data.toggles.buddy = true;
    store.syncSafety();
  }
  function savedAiMode() {
    const mode = String(store.data.ai || '');
    return mode === 'ollama' ? 'local' : mode;
  }
  function localAiChosen() { return savedAiMode() === 'local'; }
  function blocksOllama() {
    const mode = savedAiMode();
    return mode === 'none' || mode === 'agent';
  }
  function chatAiOff() {
    const mode = savedAiMode();
    return mode === 'none' || mode === 'agent' || mode === '';
  }
  function persistAiMode(mode) {
    const next = mode === 'ollama' ? 'local' : mode;
    store.data.ai = next;
    if (typeof saveConfig === 'function') {
      if (next === 'local') saveConfig({ ai: { ollama: { enabled: true }, provider: 'auto' } });
      else saveConfig({ ai: { ollama: { enabled: false } } });
    }
    if (config && config.ai && config.ai.ollama) config.ai.ollama.enabled = next === 'local';
  }
  function emptyLocalModels() {
    return { engines: [{ id: 'ollama', running: false, models: [] }], badge: '', models: [] };
  }
  async function localModelsIfChosen() {
    if (blocksOllama()) return emptyLocalModels();
    return readLocalModels({ fetchImpl });
  }
  function agentUrls() {
    store.listenPort = listenPort;
    return { mcp: agentMcpUrl(), help: agentHelpUrl() };
  }
  function setListenPort(port) {
    if (Number(port) > 0) listenPort = Number(port);
    store.listenPort = listenPort;
  }

  async function handle({ method, pathname, body = {}, token, query = null }) {
    const sub = pathname.replace(/^\/api\/calm\/?/, '').replace(/\/+$/, '');
    if (method === 'GET' && (sub === '' || sub === 'state')) return { status: 200, body: store.view() };
    if (method === 'GET' && sub === 'locales') {
      const files = listLocaleFiles(localesDir);
      return { status: 200, body: { ok: true, locales: files.map((f) => f.replace(/\.json$/, '')) } };
    }
    if (method === 'GET' && sub === 'log') {
      if (!guard(token)) return { status: 401, body: { ok: false, error: 'A parent PIN is required.' } };
      return { status: 200, body: { ok: true, flaggedOnly: true, entries: store.logView() } };
    }
    if (method === 'POST' && sub === 'setup') return setup(body, token);
    if (method === 'POST' && sub === 'unlock') return unlock(body);
    if (method === 'POST' && sub === 'safety') return saveSafety(body, token);
    if (method === 'POST' && sub === 'bridge') return bridge(body, token);
    if (method === 'POST' && sub === 'bonus') return bonus(body, token);
    if (method === 'POST' && sub === 'timer') return timer(body, token);
    if (method === 'POST' && sub === 'check') return check(body);
    if (method === 'POST' && sub === 'live') return live();
    if (method === 'POST' && sub === 'test-rules') return rules(token);
    if (method === 'POST' && sub === 'filter') return runFilter(body, token);
    if (method === 'POST' && sub === 'wipe-log') return wipe(token);
    if (method === 'POST' && sub === 'updates') return updates(token);
    if (method === 'POST' && sub === 'forget') return forget(token);
    if (method === 'POST' && sub === 'flags') return flags(body, token);
    if (method === 'POST' && sub === 'skills/preview') return skillPreview(body, token);
    if (method === 'POST' && sub === 'skills/approve') return skillApprove(body, token);
    if (method === 'POST' && sub === 'build') return pushBuild(body, token);
    if (method === 'POST' && sub === 'undo') return undo(token);
    if (method === 'POST' && sub === 'save-build') return saveBuild(token);
    if (method === 'POST' && sub === 'shortcut') return shortcut(body, token);
    if (method === 'POST' && sub === 'game-chat') return gameChat(body, token);
    if (method === 'POST' && sub === 'play-line') return playLine(body, token);
    if (method === 'GET' && sub === 'play-choices') {
      const saved = builds.list();
      return { status: 200, body: { ok: true, choices: PLAY_CHOICES, savedBuilds: saved, emptySaved: saved.length === 0, emptySavedMessage: saved.length ? '' : 'No saved builds yet. Build something, then type !save.' } };
    }
    if (method === 'GET' && sub === 'guide') return { status: 200, body: { ok: true, pages: guideBook(menu().catalog) } };
    if (method === 'GET' && sub === 'saved-export') return savedExport(query);
    if (method === 'POST' && sub === 'controller') return await controllerSetup(body, token);
    if (method === 'POST' && sub === 'world-type') return worldTypeSet(body, token);
    if (method === 'GET' && sub === 'catalog') return { status: 200, body: { ok: true, ...menu() } };
    if (method === 'GET' && sub === 'voice') return { status: 200, body: { ok: true, voice: voiceStatus({ enabled: !!store.data.voiceOn, binaryPresent: voiceBinaryPresent(), micPresent: false, patient: store.data.patient !== false }), micOpen: micAllows(micGate, now()) } };
    if (method === 'POST' && sub === 'game-master') return gameMaster(token);
    if (method === 'GET' && sub === 'huge-flat') return { status: 200, body: { ok: true, plan: hugeFlatPlan() } };
    if (method === 'POST' && sub === 'part-check') return partCheck(body);
    if (method === 'POST' && sub === 'connect') return await connect(body);
    if (method === 'GET' && sub === 'ai-status') return aiStatus();
    if (method === 'POST' && sub === 'ai-model') return saveModel(body, token);
    if (method === 'POST' && sub === 'ai-key') return saveKey(body, token);
    if (method === 'GET' && sub === 'connect-status') return connectStatus(query && typeof query.get === 'function' ? query.get('tab') : '');
    if (method === 'POST' && sub === 'launch') return launch(body);
    if (method === 'POST' && sub === 'pull-model') return pullModel(body);
    if (method === 'POST' && sub === 'pull-model/cancel') return cancelPull();
    if (method === 'GET' && sub === 'pull-status') return { status: 200, body: { ok: true, ...pull } };
    if (method === 'POST' && sub === 'helper') return helper(body);
    if (method === 'GET' && sub === 'roblox/hello') return { status: 200, body: robloxHello() };
    if (method === 'POST' && sub === 'roblox/ping') return robloxPing(body);
    if (method === 'POST' && sub === 'roblox/chat') return robloxChat(body);
    if (method === 'POST' && sub === 'starter') return starterAction(body);
    if (method === 'GET' && sub === 'starter-status') return { status: 200, body: starterStatus() };
    if (method === 'GET' && sub === 'world') return { status: 200, body: { ok: true, ...world.view(), mate: mate.view() } };
    if (method === 'POST' && sub === 'world/eula') return worldEula(body);
    if (method === 'POST' && sub === 'world/start') return worldStart(body);
    if (method === 'POST' && sub === 'world/stop') return worldStop(body, token);
    if (method === 'POST' && sub === 'world/mode') return worldMode(body, token);
    if (method === 'POST' && sub === 'world/delete') return worldDelete(body, token);
    if (method === 'POST' && sub === 'mate-world') return mateConnect(body, token);
    if (method === 'POST' && sub === 'mate-chat') return mateSay(body);
    if (method === 'POST' && sub === 'chat') return remember(body);
    if (method === 'POST' && sub === 'pin/set') return pinSetLater(body, token);
    if (method === 'POST' && sub === 'pin/change') return pinChange(body, token);
    if (method === 'POST' && sub === 'pin/reset-start') return pinResetStart();
    if (method === 'POST' && sub === 'pin/reset') return pinReset(body);
    if (method === 'POST' && sub === 'play-time') return playTime(body, token);
    if (method === 'POST' && sub === 'profile') return setProfile(body, token);
    if (method === 'POST' && sub === 'learn') return learnChoice(body, token);
    if (method === 'POST' && sub === 'learn-folder') return learnFolder(body, token);
    if (method === 'POST' && sub === 'learn-open') return learnOpen(token);
    if (method === 'GET' && sub === 'buddy') return buddyStatus();
    if (method === 'POST' && sub === 'buddy') return buddySteer(body, token);
    if (method === 'POST' && sub === 'extra-blocks') return extraBlocksSet(body, token);
    if (method === 'POST' && sub === 'fight') return fightSet(body, token);
    return { status: 404, body: { ok: false, error: 'No such calm action.' } };
  }

  function setup(body, token) {
    if (store.pinSet() && !authed(token) && !store.checkPin(String((body && body.pin) || ''))) return { status: 401, body: { ok: false, error: 'A parent PIN is required to change this.' } };
    const d = store.data;
    if (typeof body.lang === 'string' && LANG.test(body.lang)) {
      const langFile = safeLocalePath(localesDir, body.lang);
      if (langFile && fs.existsSync(langFile)) d.lang = body.lang;
    }
    if (typeof body.game === 'string' && GAMES.has(body.game)) d.game = body.game;
    if (typeof body.ai === 'string' && AIS.has(body.ai)) persistAiMode(body.ai);
    if (body.safety === 'adult' || body.activeProfile === 'adult') {
      if (!validPin(body.pin) && !store.pinSet()) return { status: 400, body: { ok: false, error: 'Adult mode needs a 4-digit parent PIN.' } };
      if (store.pinSet() && !authed(token) && !store.checkPin(body.pin)) return { status: 401, body: { ok: false, error: 'A parent PIN is required.' } };
      d.activeProfile = 'adult';
    } else if (body.safety === 'family') {
      if (d.activeProfile === 'adult') d.activeProfile = 'young';
    }
    if (typeof body.pin === 'string' && body.pin) {
      if (!validPin(body.pin)) return { status: 400, body: { ok: false, error: 'Use exactly four digits.' } };
      if (store.pinSet() && !store.checkPin(body.pin) && !authed(token)) return { status: 401, body: { ok: false, error: 'That PIN does not match.' } };
      if (!store.pinSet()) store.setPin(body.pin);
    }
    if (typeof body.learnOn === 'boolean') {
      d.learnOn = body.learnOn;
      d.learnAsked = true;
    }
    d.setupDone = true;
    applyFamilyLocks();
    store.save();
    const fresh = !token || !authed(token) ? (store.pinSet() ? issue() : null) : null;
    return { status: 200, body: { ...store.view(), token: fresh } };
  }

  function unlock(body) {
    const blocked = pinGate(body.pin);
    if (blocked) return blocked;
    return { status: 200, body: { ok: true, token: issue() } };
  }
  function pinGate(pin) {
    if (pinTries.until > now()) return { status: 429, body: { ok: false, error: 'Too many tries. Wait a moment and try again.' } };
    if (!store.pinSet()) return { status: 400, body: { ok: false, error: 'Set a 4-digit PIN first.' } };
    if (!store.checkPin(String(pin || ''))) {
      pinTries.n += 1;
      if (pinTries.n >= 5) { pinTries.until = now() + 60000; pinTries.n = 0; }
      return { status: 401, body: { ok: false, error: 'That PIN does not match.' } };
    }
    pinTries.n = 0;
    return null;
  }

  function saveSafety(body, token) {
    if (!guard(token)) return { status: 401, body: { ok: false, error: 'A parent PIN is required to change safety rules.' } };
    const d = store.data;
    if (body.safety === 'adult' || body.activeProfile === 'adult') {
      if (!store.pinSet()) return { status: 400, body: { ok: false, error: 'Adult mode needs a parent PIN.' } };
      d.activeProfile = 'adult';
    } else if (body.safety === 'family' && d.activeProfile === 'adult') d.activeProfile = 'young';
    if (PROFILES.includes(body.activeProfile) && body.activeProfile !== 'adult') d.activeProfile = body.activeProfile;
    if (body.activeBot === 'buddy') d.activeBot = 'buddy';
    if (typeof body.proMode === 'boolean') d.proMode = body.proMode;
    if (body.toggles && typeof body.toggles === 'object') {
      for (const k of ['pii', 'buddy', 'block']) if (typeof body.toggles[k] === 'boolean') d.toggles[k] = body.toggles[k];
    }
    if (typeof body.blockText === 'string') d.blockText = body.blockText.slice(0, 2000);
    if (body.profiles && typeof body.profiles === 'object') {
      for (const id of PROFILES) if (body.profiles[id]) d.profiles[id] = cleanProfile(body.profiles[id], d.profiles[id]);
    }
    if (body.bots && body.bots.buddy) d.bots.buddy = cleanProfile(body.bots.buddy, d.bots.buddy);
    if (body.profiles && body.profiles.adult) d.profiles.adult = cleanProfile(body.profiles.adult, d.profiles.adult);
    if (typeof body.ai === 'string' && AIS.has(body.ai)) persistAiMode(body.ai);
    if (typeof body.model === 'string') d.model = body.model.slice(0, 80);
    applyFamilyLocks();
    store.save();
    return { status: 200, body: store.view() };
  }

  function bridge(body, token) {
    const on = body.action === 'start';
    if (body.action !== 'start' && body.action !== 'stop') return { status: 400, body: { ok: false, error: 'Use start or stop.' } };
    const who = liveProfile();
    if (on && store.quietNow(who)) return { status: 409, body: { ok: false, error: 'Quiet hours are on. The bridge stays off for now.', quiet: true } };
    if (on && store.scheduleBlocks(who)) return { status: 409, body: { ok: false, error: 'This is outside the play time a parent set.', schedule: true } };
    if (on && store.sessionOver()) return { status: 409, body: { ok: false, error: 'Play time is used up. A parent can add more time.' } };
    store.setRunning(on);
    return { status: 200, body: store.view() };
  }

  function bonus(body, token) {
    if (!store.pinSet() || !authed(token)) return { status: 401, body: { ok: false, error: 'A parent PIN is required to add time.' } };
    const minutes = Math.round(Number(body && body.minutes));
    if (!BONUS_CHOICES.includes(minutes)) return { status: 400, body: { ok: false, error: 'Pick 15 minutes, 30 minutes, 1 hour, or 2 hours.' } };
    const grant = store.addBonus(minutes);
    if (grant.added > 0) store.addLog({ rule: 'bonus', summary: grant.quietPaused ? 'A parent added ' + minutes + ' minutes and paused quiet hours for that time.' : 'A parent added ' + minutes + ' minutes.' });
    return { status: 200, body: { ...store.view(), added: grant.added, already: grant.already, quietPaused: grant.quietPaused, chosen: minutes } };
  }
  function timer(body, token) {
    if (!store.pinSet() || !authed(token)) return { status: 401, body: { ok: false, error: 'A parent PIN is required to reset play time.' } };
    if (body.reset !== true) return { status: 400, body: { ok: false, error: 'Say reset to clear play time.' } };
    store.resetTimer();
    return { status: 200, body: store.view() };
  }

  async function check() {
    const found = chatAiOff() || savedAiMode() === 'cloud' ? { found: null, engines: [] } : await detectLocalEngines({ fetchImpl });
    let lan = { found: [], timedOut: true };
    try { lan = await discover({ timeoutMs: 250 }); } catch { lan = { found: [], timedOut: true, fallback: true }; }
    const c = MINECRAFT_COMPAT;
    const summary = [
      found.found ? (found.found + ' answered on this PC.') : 'No local AI answered on this PC yet.',
      lan.found && lan.found.length ? ('A Minecraft world answered: ' + lan.found[0].motd + '.') : 'No Minecraft world answered in time.',
      c.firewall, c.versions + '.', c.realms, c.geyser, c.flight,
    ].join(' ');
    return { status: 200, body: { ok: true, summary, engines: found.engines, minecraft: { worlds: lan.found || [], timedOut: !!lan.timedOut }, compat: c } };
  }

  async function live() {
    if (!store.data.running) return { status: 409, body: { ok: false, error: 'Start the bridge first.' } };
    if (store.quietNow(liveProfile())) return { status: 409, body: { ok: false, error: 'Quiet hours are on.' } };
    if (store.sessionOver()) return { status: 409, body: { ok: false, error: 'Play time is used up. A parent can add more time.' } };
    const game = link.conn && typeof link.conn.status === 'function' ? link.conn.status() : null;
    const liveGame = game && game.mode === 'rcon' && !game.demo;
    const privateReady = !!(world.view && world.view().ready);
    const robloxReady = robloxPingAt > 0 && now() - robloxPingAt <= 15000;
    if (!liveGame && !privateReady && !robloxReady) return { status: 409, body: { ok: false, error: game && game.demo ? 'This is the practice world, not a connected Minecraft or Roblox game.' : 'No game is connected. Start Minecraft or Roblox, then try Live Test again.' } };
    const incoming = filterText('A player waved hello.', filterOpts(null, null, 'in'));
    if (!incoming.ok) {
      store.addLog({ rule: incoming.flags[0] || 'filter', summary: 'Live test input was stopped.' });
      return { status: 200, body: { ok: true, summary: incoming.text, filtered: true } };
    }
    if (chatAiOff()) {
      const line = savedAiMode() === 'agent'
        ? 'AI Agent mode is on. The in-game chat AI stays off. Connect your agent to ' + agentMcpUrl() + '. The cost stays at $0.'
        : (robloxReady && !privateReady && !liveGame
        ? 'Roblox is connected. Live Test worked. Say hi in chat to your AI buddy. The cost stays at $0.'
        : 'A player waved. Shortcuts are ready. No AI was called. The cost stays at $0.');
      const out = filterText(line, filterOpts(null, null, 'out'));
      try {
        if (privateReady) await world.say(out.text);
        else if (liveGame && link.conn && typeof link.conn.command === 'function') await link.conn.command('tellraw @a ' + JSON.stringify({ text: out.text, color: 'green' }));
      } catch { /* the summary still says what happened */ }
      return { status: 200, body: { ok: true, summary: out.text, mode: robloxReady && !privateReady && !liveGame ? 'roblox' : 'none' } };
    }
    if (localAiChosen()) {
      try {
        const chat = await ollamaChat({ model: store.data.model || 'llama3.2', messages: [{ role: 'user', content: 'Say hello in one short sentence.' }], fetchImpl, timeoutMs: 2500 });
        if (chat.ok) {
          const out = filterText(chat.text, filterOpts(null, null, 'out'));
          if (!out.ok) store.addLog({ rule: out.flags[0] || 'filter', summary: 'A live reply was changed by the safety filter.' });
          return { status: 200, body: { ok: true, summary: out.ok ? out.text : out.text, mode: 'local' } };
        }
      } catch { /* the engine is not required for the $0 fallback */ }
    }
    if (robloxReady && !privateReady && !liveGame) {
      return { status: 200, body: { ok: true, summary: 'Roblox is connected. Live Test worked. Say hi in chat to your AI buddy.', mode: 'roblox' } };
    }
    const fallback = store.data.ai === 'cloud'
      ? 'Cloud AI is chosen. Bring your own key in Advanced tools. This test did not send anything.'
      : 'No local AI answered. The connected game still got a safe hello. The cost stays at $0.';
    return { status: 200, body: { ok: true, summary: fallback, mode: store.data.ai } };
  }

  function rules(token) {
    if (store.pinSet() && !authed(token)) return { status: 401, body: { ok: false, error: 'A parent PIN is required.' } };
    const report = testSafetyRules(blocklistOf(store.data));
    store.addLog({ rule: 'test', summary: report.passed + ' of ' + report.total + ' safety checks passed on this PC.' });
    return { status: 200, body: { ok: true, ...report, summary: report.passed + ' of ' + report.total + ' checks passed on this PC. Nothing was uploaded.' } };
  }

  function runFilter(body, token) {
    const who = resolveSafetyProfile(body.profile, token, body);
    const result = filterText(String(body.text || ''), { ...filterOpts(who, body.bot, body.direction === 'out' ? 'out' : 'in'), safety: who === 'adult' ? 'adult' : liveSafety() });
    noteFilter(result);
    return { status: 200, body: { ok: true, allowed: result.ok, text: result.text, flags: result.flags } };
  }

  function wipe(token) {
    if (!guard(token)) return { status: 401, body: { ok: false, error: 'A parent PIN is required.' } };
    store.wipeLog();
    return { status: 200, body: { ok: true, entries: [] } };
  }

  function parent(token) {
    if (!guard(token)) return { status: 401, body: { ok: false, error: 'A parent PIN is required.' } };
    return null;
  }
  async function updates(token) {
    const denied = parent(token); if (denied) return denied;
    calls.updates += 1;
    const report = await checkForUpdates({ fetchImpl: updateFetch, current: '1.0.0' });
    return { status: 200, body: report };
  }
  function forget(token) {
    const denied = parent(token); if (denied) return denied;
    const n = chat.length; chat.length = 0;
    return { status: 200, body: { ok: true, cleared: n } };
  }
  function flags(body, token) {
    const denied = parent(token); if (denied) return denied;
    if (typeof body.lowSpec === 'boolean') store.data.lowSpec = body.lowSpec;
    if (typeof body.publicGuard === 'boolean') store.data.publicGuard = body.publicGuard;
    if (typeof body.streamer === 'boolean') store.data.streamer = body.streamer;
    if (typeof body.voiceOn === 'boolean') store.data.voiceOn = body.voiceOn;
    if (typeof body.patient === 'boolean') store.data.patient = body.patient;
    store.save();
    if (typeof link.setLane === 'function' && typeof body.streamer === 'boolean') link.setLane(body.streamer ? 'streamer' : 'home');
    if (link.conn) link.conn.lowSpec = !!store.data.lowSpec;
    const limits = lowSpecLimits(store.data.lowSpec);
    return { status: 200, body: { ...store.view(), context: limits.context, limits, voice: voiceStatus({ enabled: !!store.data.voiceOn, binaryPresent: voiceBinaryPresent(), micPresent: false, patient: store.data.patient !== false }) } };
  }
  function skillPreview(body, token) {
    const denied = parent(token); if (denied) return denied;
    try { return { status: 200, body: skills.preview(body.skill || body) }; }
    catch (e) { return { status: 400, body: { ok: false, error: e.message } }; }
  }
  function skillApprove(body, token) {
    const denied = parent(token); if (denied) return denied;
    const result = skills.approve(String(body.id || ''));
    return { status: result.ok ? 200 : 400, body: result };
  }
  function pushBuild(body, token) {
    const denied = parent(token); if (denied) return denied;
    const row = builds.push({ label: body.label, block: body.block, at: body.at });
    return { status: 200, body: { ok: true, step: row, left: builds.size() } };
  }
  function undo(token) {
    const denied = parent(token); if (denied) return denied;
    return { status: 200, body: builds.undo() };
  }
  function saveBuild(token) {
    const denied = parent(token); if (denied) return denied;
    const skill = saveLatestBuild('');
    if (!skill) return { status: 400, body: { ok: false, error: 'Build something first, then save.' } };
    return { status: 200, body: { ok: true, skill } };
  }
  function menu() {
    const cat = catalog({ packs: [...starters, ...skills.list()], builds: builds.list(), games: STARTER_GAMES, kids: kidsWorld() });
    return { catalog: cat, chat: chatMenu(cat), roblox: robloxMenu(cat) };
  }
  async function shortcut(body, token) {
    if (typeof body.text !== 'string') return { status: 400, body: { ok: false, error: 'Type a shortcut.' } };
    const parsed = parseShortcut(body.text);
    if (parsed && (parsed.cmd === 'undo' || parsed.cmd === 'save') && !guard(token)) return { status: 401, body: { ok: false, error: 'A parent PIN is required for undo or save.' } };
    if (!parsed) return { status: 400, body: { ok: false, error: 'That shortcut is not in the menu.' } };
    if (parsed.cmd === 'undo') return { status: 200, body: { ok: true, cmd: 'undo', ...builds.undo() } };
    if (parsed.cmd === 'save') {
      const skill = saveLatestBuild(String(body.name || parsed.rest || ''));
      if (!skill) return { status: 400, body: { ok: false, error: 'Build something first, then type !save.' } };
      return { status: 200, body: { ok: true, cmd: 'save', skill } };
    }
    if (parsed.cmd === 'menu' || parsed.cmd === 'game') return { status: 200, body: { ok: true, cmd: parsed.cmd, ...menu() } };
    if (parsed.cmd === 'build') {
      const named = resolveBuildShape(parsed.rest) || detectBuildShape('!build ' + String(parsed.rest || ''));
      if (named) {
        const live = gamesConnected();
        if (live) return startBuildPack(live, named);
        return { status: 200, body: { ok: true, cmd: 'build', shape: named, reply: 'Ready to build a ' + named + '.' } };
      }
      if (parsed.rest && builds.find(parsed.rest)) {
        const live = gamesConnected() || 'minecraft';
        const loaded = await replaySaved(builds.find(parsed.rest), live === 'roblox' ? 'roblox' : 'minecraft', world.gameView().lastPlayer || 'home');
        return { status: 200, body: { ok: loaded.ok !== false, cmd: 'build', ...loaded } };
      }
      const skill = minecraftCarnivalSkill();
      return { status: 200, body: { ok: true, cmd: 'build', skill, note: skill.note } };
    }
    const game = link.conn && typeof link.conn.status === 'function' ? link.conn.status() : null;
    const liveGame = game && game.mode === 'rcon' && !game.demo;
    if (parsed.cmd === 'fly') {
      const plan = flyTo({ from: { x: 0, y: 64, z: 0 }, to: { x: 0, y: 70, z: 4 }, creative: true });
      const live = gamesConnected();
      if (live === 'minecraft' && world.view().ready) {
        const who = world.gameView().lastPlayer;
        if (!who) return { status: 200, body: { ok: false, cmd: 'fly', plan, sent: false, note: 'Join the private world first, then try again.' } };
        await world.flyBuddy(who);
        return { status: 200, body: { ok: true, cmd: 'fly', plan, sent: true, note: 'The buddy is flying beside you.' } };
      }
      if (live === 'roblox') {
        robloxQueue.push({ action: 'fly', reply: 'The buddy is flying beside you.', game: '', player: lastRoblox.player, userId: lastRoblox.userId });
        return { status: 200, body: { ok: true, cmd: 'fly', plan, sent: true, note: 'The buddy is flying beside you.' } };
      }
      return { status: 200, body: { ok: false, cmd: 'fly', plan, sent: false, note: 'No game is connected, so nothing was sent.' } };
    }
    if (parsed.cmd === 'race') {
      const match = createMatch('race', { now: now() });
      return { status: 200, body: { ok: true, cmd: 'race', match, note: liveGame ? 'Race is ready for the connected game.' : 'No game is connected, so the race waits.' } };
    }
    return { status: 200, body: { ok: true, cmd: parsed.cmd } };
  }
  function gameChat(body, token) {
    const raw = String(body.text || '');
    if (raw.trim().startsWith('/')) {
      return { status: 200, body: { ok: true, allowed: false, text: 'Slash commands are not allowed.', game: body.game === 'roblox' ? 'roblox' : 'minecraft' } };
    }
    const who = resolveSafetyProfile(body.profile, token, body);
    const incoming = filterText(raw, { ...filterOpts(who, body.bot, 'in'), safety: who === 'adult' ? 'adult' : liveSafety() });
    if (!incoming.ok) {
      noteFilter(incoming, 'A game chat line was stopped.');
      return { status: 200, body: { ok: true, allowed: false, text: incoming.text, game: body.game === 'roblox' ? 'roblox' : 'minecraft' } };
    }
    noteFilter(incoming);
    const shortcutHit = parseShortcut(incoming.text);
    return { status: 200, body: { ok: true, allowed: true, text: incoming.text, shortcut: shortcutHit ? shortcutHit.cmd : null, game: body.game === 'roblox' ? 'roblox' : 'minecraft' } };
  }
  async function aiStatus() {
    const local = await localModelsIfChosen();
    let model = config?.ai?.ollama?.model || '';
    if (!blocksOllama() && savedAiMode() !== 'cloud' && !model && local.models.length) {
      model = pickModel(local.models, { lowSpec: !!store.data.lowSpec });
      if (model && typeof saveConfig === 'function') saveConfig({ ai: { ollama: { enabled: true, model }, provider: 'auto' } });
    }
    const gemini = maskSecret(config?.ai?.gemini?.apiKey);
    const openai = maskSecret(config?.ai?.openai?.apiKey);
    const anthropic = maskSecret(config?.ai?.anthropic?.apiKey);
    const xai = maskSecret(config?.ai?.xai?.apiKey);
    return { status: 200, body: { ok: true, ...local, model, picked: model, gemini, openai, anthropic, xai, provider: config?.ai?.provider || 'auto', keyLinks: Object.fromEntries(Object.entries(CLOUD_DEFAULTS).map(([id, row]) => [id, row.keyUrl])), pull: { ...pull } } };
  }
  function saveModel(body, token) {
    if (!guard(token)) return { status: 401, body: { ok: false, error: 'A parent PIN is required to change the AI model.' } };
    const model = String(body.model || '').trim();
    if (!/^[A-Za-z0-9._:/-]{1,80}$/.test(model)) return { status: 400, body: { ok: false, error: 'Choose a model from the list.' } };
    if (blocksOllama()) return { status: 409, body: { ok: false, error: 'Choose Free Local AI before picking a local model.' } };
    if (typeof saveConfig === 'function') saveConfig({ ai: { ollama: { enabled: true, model }, provider: 'auto' } });
    return { status: 200, body: { ok: true, model } };
  }
  async function verifyCloudKey(provider, key) {
    const spec = {
      gemini: { url: 'https://generativelanguage.googleapis.com/v1beta/models', headers: { 'x-goog-api-key': key } },
      openai: { url: 'https://api.openai.com/v1/models', headers: { authorization: 'Bearer ' + key } },
      anthropic: { url: 'https://api.anthropic.com/v1/models', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' } },
      xai: { url: 'https://api.x.ai/v1/models', headers: { authorization: 'Bearer ' + key } },
    }[provider];
    if (!spec) return false;
    try {
      const res = await fetchImpl(spec.url, { method: 'GET', headers: spec.headers, signal: AbortSignal.timeout(8000) });
      return !!(res && res.ok);
    } catch { return false; }
  }
  async function saveKey(body, token) {
    if (!guard(token)) return { status: 401, body: { ok: false, error: 'A parent PIN is required to save a key.' } };
    const key = String(body.key || '').trim();
    const guessed = detectCloudProvider(key);
    const asked = ['gemini', 'openai', 'anthropic', 'xai'].includes(body.provider) ? body.provider : '';
    const provider = guessed || asked;
    if (!provider) return { status: 400, body: { ok: false, error: 'Paste a Gemini, OpenAI, Anthropic, or xAI key.' } };
    if (key.length < 8 || key.length > 200) return { status: 400, body: { ok: false, error: 'Paste the key, then press Save Key.' } };
    const verified = await verifyCloudKey(provider, key);
    if (!verified) return { status: 400, body: { ok: false, error: 'That key did not answer. Check it and try again.', provider } };
    const model = CLOUD_DEFAULTS[provider].model;
    if (typeof saveConfig === 'function') {
      if (provider === 'gemini') saveConfig({ ai: { provider: 'gemini', gemini: { apiKey: key } }, models: { fast: { name: model } } });
      else if (provider === 'openai') saveConfig({ ai: { provider: 'openai', openai: { apiKey: key, baseUrl: CLOUD_DEFAULTS.openai.baseUrl, model } } });
      else if (provider === 'anthropic') saveConfig({ ai: { provider: 'anthropic', anthropic: { apiKey: key, model } } });
      else saveConfig({ ai: { provider: 'openai', xai: { apiKey: key, model }, openai: { apiKey: key, baseUrl: CLOUD_DEFAULTS.xai.baseUrl, model } } });
    }
    if (config && config.ai) {
      config.ai.provider = provider === 'xai' ? 'openai' : provider;
      if (provider === 'gemini') config.ai.gemini = { ...(config.ai.gemini || {}), apiKey: key };
      if (provider === 'openai' || provider === 'xai') config.ai.openai = { ...(config.ai.openai || {}), apiKey: key, baseUrl: CLOUD_DEFAULTS[provider].baseUrl, model };
      if (provider === 'anthropic') config.ai.anthropic = { apiKey: key, model };
      if (provider === 'xai') config.ai.xai = { apiKey: key, model };
    }
    return { status: 200, body: { ok: true, provider, model, verified: true, ready: true, ...maskSecret(key) } };
  }
  async function connectStatus(tab) {
    const local = await localModelsIfChosen();
    const hasKey = !!(config?.ai?.gemini?.apiKey || config?.ai?.openai?.apiKey || config?.ai?.anthropic?.apiKey || config?.ai?.xai?.apiKey);
    const mode = savedAiMode();
    const aiReady = mode === 'none' || mode === 'agent' || (mode === 'cloud' && hasKey) || (mode !== 'cloud' && local.models.length > 0);
    const game = link.conn && typeof link.conn.status === 'function' ? link.conn.status() : null;
    const rconReady = !!(game && game.mode === 'rcon' && !game.demo);
    const lanWorlds = lanWatch.list();
    const lanWorldFound = lanWorlds.length > 0;
    const robloxConnected = robloxPingAt > 0 && now() - robloxPingAt <= 15000;
    if (world.view().running && !world.view().ready) await world.probeRcon();
    const privateReady = world.view().ready;
    const mateReady = mate.view().connected;
    const gameReady = rconReady || privateReady || mateReady || robloxConnected;
    const editions = detectMinecraftEditions();
    const selectedGame = tab === 'roblox' || tab === 'minecraft' ? tab : (store.data.game || '');
    const snap = { aiReady, gameOpen: launcherOpened || privateReady || robloxConnected || lanWorldFound, gameReady, lanWorldFound, robloxConnected, privateReady, selectedGame, minecraftEditions: editions };
    const gameState = world.gameView();
    if (gameState.active) { miniGame.active = true; miniGame.id = gameState.game; miniGame.game = 'minecraft'; }
    return { status: 200, body: { ok: true, aiReady, ollamaReady: !blocksOllama() && local.engines.some((e) => e.id === 'ollama' && e.running), modelName: config?.ai?.ollama?.model || '', gameOpen: snap.gameOpen, gameReady, connected: gameReady, lanWorldFound, lanWorlds: lanWorlds.map((w) => w.motd), rconReady, robloxConnected, privateReady, world: world.view(), minecraftEditions: editions, badge: local.badge, game: store.data.game, ai: mode, agentUrls: mode === 'agent' ? agentUrls() : null, practice: !!(game && game.demo), guide: liveGuide(snap), step: gameReady ? 3 : snap.gameOpen ? 2 : aiReady ? 1 : 0, miniGame: { ...miniGame }, packs: starterPacks({ roblox: selectedGame === 'roblox' }) } };
  }
  function liveGuide(snap) {
    if (snap.robloxConnected) return 'Roblox is connected. Say hi in chat to talk to your AI buddy.';
    if (snap.selectedGame === 'roblox') return snap.gameOpen ? 'Click Play in Roblox Studio and say hi in chat to your AI buddy.' : 'Open starter.rbxlx in Roblox Studio, turn on Allow HTTP Requests, then press Play.';
    if (snap.privateReady || snap.gameReady) return 'The private world is ready. In Minecraft: Multiplayer, Direct Connection, type localhost.';
    const editions = snap.minecraftEditions || {};
    if (snap.aiReady && editions.bedrock && !editions.java) return 'I see Minecraft for Windows (Bedrock) on this PC — open the Minecraft Launcher and pick Minecraft: Java Edition on the left sidebar (it\'s included with PC Minecraft), then click Play.';
    if (snap.aiReady && editions.java) return 'Java Edition is on this PC. Click Start Private World (This PC only), then join with localhost.';
    if (savedAiMode() === 'agent') return 'AI Agent mode is on. Copy ' + agentMcpUrl() + ' into your agent. The in-game chat AI stays off.';
    if (savedAiMode() === 'none') return snap.selectedGame === 'roblox' ? 'No AI Mode is on. Click Open starter.rbxlx in Roblox Studio.' : 'No AI Mode is on. Click Start Private World (This PC only).';
    if (snap.aiReady) return snap.selectedGame === 'roblox' ? 'AI is ready. Click Open starter.rbxlx in Roblox Studio.' : 'AI is ready. Click Start Private World (This PC only).';
    return 'AI is not ready yet. Click Start Ollama, or click Download Starter AI if Ollama is running with no model.';
  }
  function pruneRobloxChallenges() {
    const t = now();
    for (const [key, exp] of robloxChallenges) if (exp < t) robloxChallenges.delete(key);
  }
  function robloxHello() {
    pruneRobloxChallenges();
    const challenge = randomBytes(16).toString('hex');
    robloxChallenges.set(challenge, now() + 120000);
    return { ok: true, challenge, port: listenPort };
  }
  function robloxPing(body) {
    pruneRobloxChallenges();
    const place = String((body && body.place) || '');
    const challenge = String((body && body.challenge) || '');
    const proof = String((body && body.proof) || '');
    const exp = robloxChallenges.get(challenge);
    const ok = place === 'starter' && !!challenge && typeof exp === 'number' && exp >= now() && proof === robloxStarterProof(challenge);
    if (challenge) robloxChallenges.delete(challenge);
    if (!ok) {
      return { status: 200, body: { ok: false, connected: false, error: 'Roblox has not connected to this copy of Simple AI Bridge.' } };
    }
    robloxPingAt = now();
    return { status: 200, body: { ok: true, connected: true, pending: robloxQueue.take() } };
  }
  function starterStatus() {
    const gameState = world.gameView();
    if (gameState.active) return { ok: true, active: true, id: gameState.game, game: 'minecraft' };
    return { ok: true, ...miniGame };
  }
  function safeOut(text) {
    const outgoing = filterText(String(text || '').slice(0, 400), filterOpts(null, null, 'out'));
    if (!outgoing.ok) store.addLog({ rule: outgoing.flags[0] || 'filter', summary: 'A chat line was stopped.' });
    return outgoing;
  }
  function gamesConnected(prefer) {
    const privateReady = world.view().ready;
    const robloxConnected = robloxPingAt > 0 && now() - robloxPingAt <= 15000;
    if (prefer === 'minecraft' && privateReady) return 'minecraft';
    if (prefer === 'roblox' && robloxConnected) return 'roblox';
    if (privateReady) return 'minecraft';
    if (robloxConnected) return 'roblox';
    return '';
  }
  async function starterAction(body) {
    const blockedPlay = playBlocked();
    if (blockedPlay) return { status: 200, body: { ok: false, error: blockedPlay, reply: blockedPlay } };
    const prefer = body && (body.game === 'roblox' || body.game === 'minecraft') ? body.game : '';
    const live = gamesConnected(prefer);
    if (!live) return { status: 200, body: { ok: false, error: connectGamePrompt(), reply: connectGamePrompt() } };
    const action = String((body && (body.action || body.id || body.pack)) || '').trim().toLowerCase();
    if (action === 'stop') return stopMiniGame(live);
    if (action === 'undo') return undoMiniGame(live);
    if (['house', 'tower', 'castle', 'bridge', 'arch', 'ferris', 'cottage', 'cabin', 'treehouse', 'fountain', 'garden', 'statue', 'secret_base', 'market_stall', 'village_square'].includes(action)) return startBuildPack(live, action);
    if (['obby', 'race', 'hide', 'riddle', 'carnival', 'tag', 'treasure'].includes(action)) return startMiniGame(live, action, 'home');
    if (['family_flat', 'fort_battle', 'streamer_stage', 'mega_collab'].includes(action)) return startWorldPack(live, action);
    if (action === 'huge_flat' || action === 'flat') return startHugeFlat(live);
    return { status: 400, body: { ok: false, error: 'Pick a starter build or a mini-game.' } };
  }
  async function startBuildPack(live, shape) {
    if (live === 'roblox' && shape === 'ferris') {
      const reply = safeOut(builtBeside('ferris')).text;
      robloxQueue.push({ action: 'ferris', reply, game: '', player: lastRoblox.player, userId: lastRoblox.userId });
      return { status: 200, body: { ok: true, game: 'roblox', action: 'ferris', reply } };
    }
    if (live === 'minecraft') {
      const who = world.gameView().lastPlayer;
      const built = await world.buildShape(who, shape, { kids: kidsWorld() });
      if (built.ok) rememberBuild(shape, { shape, game: 'minecraft', player: who, origin: built.origin });
      const reply = safeOut(built.ok ? builtBeside(shape) : (built.error || 'I could not build that just now.')).text;
      if (built.ok) await world.say('[AI Buddy] ' + reply);
      return { status: built.ok ? 200 : 409, body: { ok: built.ok, game: 'minecraft', action: shape, reply, error: built.ok ? '' : reply } };
    }
    if (live === 'roblox') {
      const reply = safeOut(builtBeside(shape)).text;
      robloxQueue.push({ action: shape, reply, game: '', player: lastRoblox.player, userId: lastRoblox.userId });
      return { status: 200, body: { ok: true, game: 'roblox', action: shape, reply } };
    }
    return { status: 200, body: { ok: false, error: connectGamePrompt(), reply: connectGamePrompt() } };
  }
  async function startMiniGame(live, game, who, { announce = true, queue = true } = {}) {
    riddles.minecraft.stop();
    riddles.roblox.stop();
    if (live === 'minecraft') await world.clearActiveGame();
    if (game === 'treasure' && live === 'minecraft') {
      miniGame.active = true; miniGame.id = 'treasure'; miniGame.game = live; miniGame.startedAt = now();
      const spawned = await world.spawnMiniGame(who === 'home' ? world.gameView().lastPlayer : who, 'treasure', { kids: kidsWorld() });
      if (!spawned.ok) {
        miniGame.active = false; miniGame.id = ''; miniGame.game = '';
        return { status: 409, body: { ok: false, error: spawned.error, reply: spawned.error } };
      }
      const reply = safeOut(playReply('treasure')).text;
      if (announce) await world.say('[AI Buddy] ' + reply);
      return { status: 200, body: { ok: true, game: live, action: 'treasure', reply, miniGame: { ...miniGame } } };
    }
    if (game === 'riddle') {
      const riddle = riddles[live].start();
      miniGame.active = true; miniGame.id = 'riddle'; miniGame.game = live; miniGame.startedAt = now();
      const reply = safeOut(riddlePrompt(riddle)).text;
      if (announce && live === 'minecraft') await world.say('[AI Buddy] ' + reply);
      if (queue && live === 'roblox') {
        robloxQueue.push({ action: 'stop', reply: '', game: '', player: lastRoblox.player || (who === 'home' ? '' : who), userId: lastRoblox.userId });
        robloxQueue.push({ action: 'riddle', reply, game: 'riddle', player: lastRoblox.player || (who === 'home' ? '' : who), userId: lastRoblox.userId });
      }
      return { status: 200, body: { ok: true, game: live, action: 'riddle', reply, miniGame: { ...miniGame } } };
    }
    miniGame.active = true; miniGame.id = game; miniGame.game = live; miniGame.startedAt = now(); miniGame.tags = 0;
    const reply = safeOut(game === 'tag' ? (playReply(game) + ' The buddy is chasing!') : playReply(game)).text;
    if (live === 'minecraft') {
      const spawned = await world.spawnMiniGame(who === 'home' ? world.gameView().lastPlayer : who, game, { kids: kidsWorld() });
      if (!spawned.ok) {
        miniGame.active = false; miniGame.id = ''; miniGame.game = '';
        return { status: 409, body: { ok: false, error: spawned.error, reply: spawned.error } };
      }
      if (announce) await world.say('[AI Buddy] ' + reply);
    } else if (queue) {
      robloxQueue.push({ action: game, reply, game, player: lastRoblox.player || (who === 'home' ? '' : who), userId: lastRoblox.userId });
    }
    return { status: 200, body: { ok: true, game: live, action: game, reply, miniGame: { ...miniGame } } };
  }
  async function clearMiniGame(live) {
    const had = miniGame.active || world.gameView().active || riddles.minecraft.active() || riddles.roblox.active();
    riddles.minecraft.stop();
    riddles.roblox.stop();
    if (live === 'minecraft' || world.gameView().active) await world.clearActiveGame();
    if (live === 'roblox' || miniGame.game === 'roblox') robloxQueue.push({ action: 'stop', reply: '', game: '' });
    miniGame.active = false; miniGame.id = ''; miniGame.game = '';
    return had;
  }
  async function stopMiniGame(live, { announce = true, queue = true } = {}) {
    const had = miniGame.active || world.gameView().active || riddles.minecraft.active() || riddles.roblox.active();
    riddles.minecraft.stop();
    riddles.roblox.stop();
    if (live === 'minecraft' || world.gameView().active) await world.clearActiveGame();
    if (queue && (live === 'roblox' || miniGame.game === 'roblox')) robloxQueue.push({ action: 'stop', reply: '', game: '' });
    miniGame.active = false; miniGame.id = ''; miniGame.game = '';
    const reply = safeOut(stopReply(had)).text;
    if (announce && live === 'minecraft') await world.say('[AI Buddy] ' + reply);
    return { status: 200, body: { ok: true, game: live, action: 'stop', reply, miniGame: { ...miniGame } } };
  }
  async function undoMiniGame(live) {
    if (live === 'minecraft') {
      const undone = await world.undoLast(world.gameView().lastPlayer);
      riddles.minecraft.stop();
      miniGame.active = false; miniGame.id = ''; miniGame.game = '';
      const reply = safeOut(undone.ok ? 'Undid the last build! You can build again.' : (undone.error || 'There is no build to undo yet.')).text;
      await world.say('[AI Buddy] ' + reply);
      return { status: 200, body: { ok: undone.ok, game: 'minecraft', action: 'undo', reply } };
    }
    riddles.roblox.stop();
    miniGame.active = false; miniGame.id = ''; miniGame.game = '';
    const reply = safeOut('Undid the last build! You can build again.').text;
    robloxQueue.push({ action: 'undo', reply, game: '' });
    return { status: 200, body: { ok: true, game: 'roblox', action: 'undo', reply } };
  }
  function buildAction(text, lastShape = '') {
    const shape = detectBuildShape(text, lastShape);
    if (shape) return shape;
    if (/\bferris\b/.test(String(text || '').toLowerCase())) return 'ferris';
    return '';
  }
  function buddyPrompt(game) {
    if (game === 'minecraft') return 'You are an AI Buddy inside Minecraft on this computer. Reply in one or two short sentences. Never claim that you built something unless the game code already built it. You can tell the player to say build a tower, house, cottage, castle, bridge, arch, or ferris wheel, or to type !menu.';
    return 'You are a kids-friendly play buddy in Roblox. Reply in one or two short sentences. Never claim that you built something unless the game code already built it. You can tell the player to say build a house, tower, castle, bridge, or arch, or to type !menu. A ferris wheel still works if they ask for one.';
  }
  async function askAi(text, { game = 'roblox' } = {}) {
    const model = config?.ai?.ollama?.model || 'llama3.2';
    const system = buddyPrompt(game);
    if (chatAiOff()) {
      return game === 'minecraft'
        ? 'Hi! I am your AI buddy in Minecraft. Say build a tower here, or type !menu.'
        : 'Hi! I am your AI buddy. Ask me to build a tower, an arch, or a ferris wheel.';
    }
    if (localAiChosen()) {
      try {
        const chat = await ollamaChat({ model, timeoutMs: 20000, fetchImpl, messages: [
          { role: 'system', content: system },
          { role: 'user', content: text },
        ] });
        if (chat && chat.ok && chat.text) return chat.text;
      } catch { /* a canned line is used when the local AI is quiet */ }
    }
    if (savedAiMode() === 'cloud') {
      const anthropicKey = config?.ai?.anthropic?.apiKey;
      if (anthropicKey && config?.ai?.provider === 'anthropic') {
        try {
          const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-api-key': anthropicKey, 'anthropic-version': '2023-06-01' },
            body: JSON.stringify({ model: config.ai.anthropic.model || CLOUD_DEFAULTS.anthropic.model, max_tokens: 120, system, messages: [{ role: 'user', content: text }] }),
            signal: AbortSignal.timeout(20000),
          });
          const data = res && res.ok ? await res.json() : null;
          const line = data?.content?.[0]?.text;
          if (line) return String(line);
        } catch { /* canned line below */ }
      }
      const key = config?.ai?.provider === 'openai' ? config?.ai?.openai?.apiKey : config?.ai?.gemini?.apiKey;
      if (key && config?.ai?.provider === 'openai') {
        try {
          const res = await fetchImpl((config.ai.openai.baseUrl || 'https://api.openai.com/v1').replace(/\/$/, '') + '/chat/completions', {
            method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
            body: JSON.stringify({ model: config.ai.openai.model || 'gpt-4o-mini', messages: [{ role: 'system', content: system }, { role: 'user', content: text }] }),
            signal: AbortSignal.timeout(20000),
          });
          const data = res && res.ok ? await res.json() : null;
          const line = data?.choices?.[0]?.message?.content;
          if (line) return String(line);
        } catch { /* canned line below */ }
      } else if (key) {
        try {
          const res = await fetchImpl('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent', {
            method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
            body: JSON.stringify({ contents: [{ parts: [{ text: system + ' ' + text }] }] }),
            signal: AbortSignal.timeout(20000),
          });
          const data = res && res.ok ? await res.json() : null;
          const line = data?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (line) return String(line);
        } catch { /* canned line below */ }
      }
    }
    return game === 'minecraft'
      ? 'Hi! I am your AI buddy in Minecraft. Say build a tower here, or type !menu.'
      : 'Hi! I am your AI buddy. Ask me to build a tower, an arch, or a ferris wheel.';
  }
  function playBlocked() {
    const who = liveProfile();
    if (!store.data.running) return 'Start the bridge first.';
    if (store.quietNow(who)) return 'Quiet hours are on.';
    if (store.scheduleBlocks(who)) return 'This is outside the play time a parent set.';
    if (store.sessionOver()) return 'Play time is used up.';
    return '';
  }
  const scores = new Map();
  function rememberBuild(label, extra = {}) {
    const shape = String(extra.shape || label || 'build').slice(0, 40);
    const origin = extra.origin || extra.at || { x: 4, y: 64, z: 4 };
    const block = extra.block || (shape === 'castle' || shape === 'arch' ? 'stone' : 'oak_planks');
    builds.remember({
      label: String(label || shape).slice(0, 40),
      shape,
      block,
      origin,
      at: origin,
      game: extra.game || '',
      player: extra.player || '',
      steps: extra.steps || shapeSteps(shape, origin, block),
    });
  }
  function saveLatestBuild(name) {
    const last = builds.last();
    if (!last) return null;
    const title = String(name || last.shape || last.label || 'Saved build').slice(0, 60) || 'Saved build';
    return builds.save(title);
  }
  function savedListReply() {
    const rows = builds.list();
    return rows.length ? ('Saved builds: ' + rows.map((b) => b.title).join(', ') + '. Type !load and a name to build one again.') : 'No saved builds yet. Build something, then type !save.';
  }
  function scoreFor(who) {
    const key = String(who || 'guest');
    if (!scores.has(key)) scores.set(key, { score: 0, rounds: 0 });
    return scores.get(key);
  }
  function finishLine(who) {
    if (!miniGame.active) return 'There is no mini-game running.';
    const row = scoreFor(who);
    row.score += 1;
    row.rounds += 1;
    const elapsed = Math.max(0, Math.round((now() - (miniGame.startedAt || now())) / 1000));
    return 'Nice! You finished ' + miniGame.id + '. Score: ' + row.score + '. Time: ' + elapsed + 's. Type !stop to clear the game.';
  }
  function tagLine(who) {
    if (!miniGame.active || miniGame.id !== 'tag') return 'Start tag first with !play tag.';
    const row = scoreFor(who);
    row.score += 1;
    miniGame.tags = (miniGame.tags || 0) + 1;
    return 'Tag! The buddy chased and tagged. Score: ' + row.score + '. Run to the lime pad, or type !done.';
  }
  async function replaySaved(saved, game, who) {
    if (!saved) return { ok: false, reply: 'No saved build with that name. Type !saved to see the list.' };
    rememberBuild(saved.shape || saved.title, { shape: saved.shape || saved.title, game, player: who, origin: saved.origin, block: saved.block, steps: saved.steps });
    if (game === 'minecraft' && saved.shape && world.view().ready) {
      const built = await world.buildShape(who, saved.shape, { kids: kidsWorld() });
      return { ok: built.ok, reply: built.ok ? ('Loaded ' + saved.title + '. ' + builtBeside(saved.shape)) : (built.error || 'I could not load that build just now.'), action: saved.shape };
    }
    if (game === 'minecraft' && Array.isArray(saved.steps) && world.view().ready && typeof world.rcon === 'function') {
      for (const step of saved.steps) {
        if (step && step.action === 'place') await world.rcon('setblock ' + step.x + ' ' + step.y + ' ' + step.z + ' ' + step.block);
      }
      return { ok: true, reply: 'Loaded ' + saved.title + ' beside you. Type !undo to put it back.', action: saved.shape || 'tower' };
    }
    return { ok: true, reply: 'Loaded ' + saved.title + '. I built it again beside you.', action: saved.shape || 'tower' };
  }
  const robloxCool = new Map();
  const sessionChat = new Map();
  const robloxBuildHint = new Map();
  function rememberRoblox(who, reply) {
    const lines = sessionChat.get(who) || [];
    lines.push(reply);
    sessionChat.set(who, lines.slice(-20));
  }
  function robloxDeterministic(who, reply, action = '') {
    const outgoing = safeOut(reply);
    rememberRoblox(who, outgoing.text);
    return { status: 200, body: { ok: outgoing.ok, allowed: outgoing.ok, reply: outgoing.text, action: outgoing.ok ? action : '' } };
  }
  async function handleRiddleChat(live, line) {
    const session = riddles[live];
    if (!session.active()) return '';
    if (isHintRequest(line)) return session.hint();
    const command = parsePlayCommand(line);
    if (command) return '';
    return session.answer(line).reply;
  }
  async function robloxChat(body) {
    if (typeof body.text !== 'string') return { status: 400, body: { ok: false, error: 'Chat text must be words.' } };
    const blockedPlay = playBlocked();
    if (blockedPlay) return { status: 200, body: { ok: true, allowed: false, reply: blockedPlay, action: '' } };
    const who = String(body.userId || body.player || 'guest');
    lastRoblox = { player: String(body.player || ''), userId: Number(body.userId) || 0 };
    if (now() - (robloxCool.get(who) || 0) < 1500) return { status: 200, body: { ok: true, allowed: false, reply: 'Wait a moment before the next chat line.', action: '' } };
    robloxCool.set(who, now());
    const incoming = filterText(body.text.slice(0, 240), filterOpts(null, null, 'in'));
    if (!incoming.ok) {
      noteFilter(incoming, 'A Roblox chat line was stopped.');
      const blocked = filterText(incoming.text, filterOpts(null, null, 'out'));
      return { status: 200, body: { ok: true, allowed: false, reply: blocked.text, action: '' } };
    }
    noteFilter(incoming);
    const line = incoming.text;
    const command = parsePlayCommand(line);
    if (command && (command.cmd === 'menu' || command.cmd === 'help')) return robloxDeterministic(who, robloxMenuLines().join(' '));
    if (command && command.cmd === 'guide') return robloxDeterministic(who, guideBook(menu().catalog).map((p) => p.text).join(' '));
    if (command && command.cmd === 'games') return robloxDeterministic(who, gamesListReply());
    if (command && command.cmd === 'stop') {
      const stopped = await stopMiniGame('roblox', { announce: false, queue: false });
      return robloxDeterministic(who, stopped.body.reply, 'stop');
    }
    if (command && command.cmd === 'play') {
      if (!command.rest) return robloxDeterministic(who, gamesListReply());
      if (!['obby', 'race', 'hide', 'riddle', 'carnival', 'tag', 'treasure'].includes(command.rest)) return robloxDeterministic(who, 'I do not know a game called ' + command.rest + '. Type !games to see the list.');
      const started = await startMiniGame('roblox', command.rest, who, { announce: false, queue: false });
      return robloxDeterministic(who, started.body.reply, started.body.ok ? started.body.action : '');
    }
    if (command && command.cmd === 'undo') {
      riddles.roblox.stop();
      miniGame.active = false; miniGame.id = ''; miniGame.game = '';
      return robloxDeterministic(who, 'Undid the last build! You can build again.', 'undo');
    }
    if (command && command.cmd === 'save') {
      const skill = saveLatestBuild(command.rest || '');
      return robloxDeterministic(who, skill ? ('Saved this build as ' + skill.title + '.') : 'Build something first, then type !save.');
    }
    if (command && command.cmd === 'saved') return robloxDeterministic(who, savedListReply());
    if (command && command.cmd === 'load') {
      const loaded = await replaySaved(builds.find(command.rest), 'roblox', who);
      return robloxDeterministic(who, loaded.reply, loaded.ok ? loaded.action : '');
    }
    if (command && command.cmd === 'build' && command.rest && builds.find(command.rest)) {
      const loaded = await replaySaved(builds.find(command.rest), 'roblox', who);
      return robloxDeterministic(who, loaded.reply, loaded.ok ? loaded.action : '');
    }
    if (command && command.cmd === 'fly') return robloxDeterministic(who, 'The buddy is flying beside you.', 'fly');
    if (command && command.cmd === 'pack') {
      const packed = await startWorldPack('roblox', command.rest, { queue: false });
      return robloxDeterministic(who, packed.body.reply || packed.body.error, packed.body.ok ? packed.body.action : '');
    }
    if (command && command.cmd === 'tag') return robloxDeterministic(who, tagLine(who));
    if (command && (command.cmd === 'done' || command.cmd === 'finish')) {
      return robloxDeterministic(who, finishLine(who));
    }
    const riddleReply = await handleRiddleChat('roblox', line);
    if (riddleReply) {
      if (!riddles.roblox.active()) { miniGame.active = false; miniGame.id = ''; miniGame.game = ''; }
      return robloxDeterministic(who, riddleReply);
    }
    const hinted = findNamedShape(line);
    if (hinted) robloxBuildHint.set(who, hinted);
    const shape = detectBuildShape(line, robloxBuildHint.get(who) || '');
    if (shape) {
      robloxBuildHint.set(who, shape);
      rememberBuild(shape, { shape, game: 'roblox', player: who });
      return robloxDeterministic(who, builtBeside(shape), shape);
    }
    if (/\bferris\b/.test(line.toLowerCase()) && !isGameTalk(line)) {
      rememberBuild('ferris', { shape: 'ferris', game: 'roblox', player: who });
      return robloxDeterministic(who, builtBeside('ferris'), 'ferris');
    }
    if (/\b(car|drive)\b/.test(line.toLowerCase())) return robloxDeterministic(who, 'The buddy is getting in the car.', 'car');
    if (/\bplane\b/.test(line.toLowerCase())) return robloxDeterministic(who, 'The buddy is getting in the plane.', 'plane');
    if (/\bfly\b/.test(line.toLowerCase()) && !/\bfly to\b/.test(line.toLowerCase())) return robloxDeterministic(who, 'The buddy is flying beside you.', 'fly');
    if (isGameTalk(line) && !detectBuildShape(line)) return robloxDeterministic(who, gamesListReply());
    const unknown = unknownBuildThing(line);
    if (unknown) return robloxDeterministic(who, unknownBuildReply(unknown));
    const raw = await askAi(line, { game: 'roblox' });
    const outgoing = filterText(String(raw).slice(0, 400), filterOpts(null, null, 'out'));
    if (!outgoing.ok || piiFlag(outgoing.flags)) noteFilter(outgoing);
    rememberRoblox(who, outgoing.text);
    return { status: 200, body: { ok: true, allowed: outgoing.ok, reply: outgoing.text, action: outgoing.ok ? buildAction(line, robloxBuildHint.get(who) || '') : '' } };
  }
  function plainFlag(flag) {
    return ({ secrecy: 'A line asked a child to keep a secret.', heavy: 'A heavy topic was stopped.', blocklist: 'A family blocklist word was stopped.', romantic: 'A romantic line was stopped.', global: 'A harmful line was stopped.', language: 'A language filter stopped a line.', scary: 'A scary line was stopped.', gore: 'A gore line was stopped.', violence: 'A violence line was stopped.', phone: 'Personal info was hidden.', email: 'Personal info was hidden.', address: 'Personal info was hidden.', school: 'Personal info was hidden.' })[flag] || 'A chat line was stopped.';
  }
  function piiFlag(flags) {
    return (flags || []).find((flag) => flag === 'phone' || flag === 'email' || flag === 'address' || flag === 'school') || '';
  }
  function noteFilter(result, blockedSummary = '') {
    if (!result || !result.flags || !result.flags.length) return;
    const hidden = piiFlag(result.flags);
    if (hidden) store.addLog({ rule: hidden, summary: 'Personal info was hidden.' });
    else if (!result.ok) store.addLog({ rule: result.flags[0] || 'filter', summary: blockedSummary || plainFlag(result.flags[0]) });
  }
  function buddyPrefix() {
    const prefix = disclosedOnce ? '[AI Buddy] ' : '[AI Buddy — not a real person] ';
    disclosedOnce = true;
    return prefix;
  }
  let lastBuddyReply = '';
  async function sayBuddy(text) {
    const outgoing = safeOut(text);
    if (!outgoing.ok) return;
    lastBuddyReply = outgoing.text;
    const prefix = buddyPrefix();
    const room = Math.max(40, 220 - prefix.length);
    await world.say(prefix + String(outgoing.text || '').slice(0, room));
  }
  async function sayBuddyLines(lines) {
    for (const line of lines) await sayBuddy(line);
  }
  async function worldChat(name, text) {
    const blocked = playBlocked();
    if (blocked) {
      if (PLAYER_NAME.test(String(name || ''))) await sayBuddy(blocked);
      return;
    }
    if (!PLAYER_NAME.test(String(name || ''))) return;
    const incoming = filterText(String(text || '').slice(0, 240).trim(), filterOpts(null, null, 'in'));
    if (!incoming.ok) { noteFilter(incoming); return; }
    noteFilter(incoming);
    const rawLine = incoming.text;
    const command = parsePlayCommand(rawLine);
    if (command && (command.cmd === 'menu' || command.cmd === 'help')) {
      await sayBuddyLines(minecraftHelpLines());
      return;
    }
    if (command && command.cmd === 'guide') {
      await sayBuddyLines(guideBook(menu().catalog).map((p) => p.text).slice(0, 6));
      return;
    }
    if (command && command.cmd === 'fly') {
      await world.flyBuddy(name);
      await sayBuddy('The buddy is flying beside you.');
      return;
    }
    if (command && command.cmd === 'race') {
      const started = await startMiniGame('minecraft', 'race', name, { announce: false, queue: false });
      await sayBuddy(started.body.reply);
      return;
    }
    if (command && command.cmd === 'pack') {
      const packed = await startWorldPack('minecraft', command.rest);
      await sayBuddy(packed.body.reply || packed.body.error);
      return;
    }
    if (command && command.cmd === 'flat') {
      const flat = await startHugeFlat('minecraft');
      await sayBuddy(flat.body.reply || flat.body.error);
      return;
    }
    if (command && command.cmd === 'wave') {
      await world.waveBuddy();
      await sayBuddy('The buddy waves hello.');
      return;
    }
    if (command && command.cmd === 'games') {
      await sayBuddyLines(gamesListLines());
      return;
    }
    if (command && command.cmd === 'stop') {
      const stopped = await stopMiniGame('minecraft', { announce: false, queue: false });
      await sayBuddy(stopped.body.reply);
      return;
    }
    if (command && command.cmd === 'play') {
      if (!command.rest) { await sayBuddyLines(gamesListLines()); return; }
      if (!['obby', 'race', 'hide', 'riddle', 'carnival', 'tag', 'treasure'].includes(command.rest)) {
        await sayBuddy('I do not know a game called ' + command.rest + '. Type !games to see the list.');
        return;
      }
      const started = await startMiniGame('minecraft', command.rest, name, { announce: false, queue: false });
      await sayBuddy(started.body.reply);
      return;
    }
    if (command && command.cmd === 'undo') {
      const undone = await world.undoLast(name);
      riddles.minecraft.stop();
      miniGame.active = false; miniGame.id = ''; miniGame.game = '';
      await sayBuddy(undone.ok ? 'Undid the last build! You can build again.' : (undone.error || 'There is no build to undo yet.'));
      return;
    }
    if (command && command.cmd === 'save') {
      const skill = saveLatestBuild(command.rest || '');
      await sayBuddy(skill ? ('Saved this build as ' + skill.title + '.') : 'Build something first, then type !save.');
      return;
    }
    if (command && command.cmd === 'saved') {
      await sayBuddy(savedListReply());
      return;
    }
    if (command && command.cmd === 'load') {
      const loaded = await replaySaved(builds.find(command.rest), 'minecraft', name);
      await sayBuddy(loaded.reply);
      return;
    }
    if (command && command.cmd === 'build' && command.rest && builds.find(command.rest)) {
      const loaded = await replaySaved(builds.find(command.rest), 'minecraft', name);
      await sayBuddy(loaded.reply);
      return;
    }
    if (command && command.cmd === 'tag') {
      await sayBuddy(tagLine(name));
      return;
    }
    if (command && (command.cmd === 'done' || command.cmd === 'finish')) {
      await sayBuddy(finishLine(name));
      return;
    }
    const riddleReply = await handleRiddleChat('minecraft', rawLine);
    if (riddleReply) {
      if (!riddles.minecraft.active()) { miniGame.active = false; miniGame.id = ''; miniGame.game = ''; }
      if (/solved the riddle/.test(riddleReply) && world.view().ready) {
        await world.rcon('give ' + name + ' cookie 3');
      }
      await sayBuddy(riddleReply);
      return;
    }
    if (command && command.cmd === 'day') {
      await world.runSafe('time set day');
      await sayBuddy('It is daytime now.');
      return;
    }
    if (command && command.cmd === 'clear') {
      await world.runSafe('weather clear');
      await sayBuddy('The weather is clear.');
      return;
    }
    if (command && (command.cmd === 'creative' || command.cmd === 'survival')) {
      const mode = command.cmd === 'survival' ? 'survival' : 'creative';
      store.data.worldMode = mode;
      store.save();
      await world.applyGameMode(mode);
      await sayBuddy('This private world is now ' + mode + '.');
      return;
    }
    const hinted = findNamedShape(rawLine);
    if (hinted) lastBuildHint.set(name, hinted);
    const shape = detectBuildShape(rawLine, lastBuildHint.get(name) || '');
    if (shape) {
      await sayBuddy('Building ' + articleFor(shape) + ' ' + shape + '...');
      const built = await world.buildShape(name, shape, { kids: kidsWorld() });
      if (built.ok) rememberBuild(shape, { shape, game: 'minecraft', player: name, origin: built.origin });
      if (built.ok) lastBuildHint.set(name, shape);
      await sayBuddy(built.ok ? builtBeside(shape) : (built.error || 'I could not build that just now.'));
      return;
    }
    if (isGameTalk(rawLine) && !detectBuildShape(rawLine)) {
      await sayBuddyLines(gamesListLines());
      return;
    }
    const unknown = unknownBuildThing(rawLine);
    if (unknown) {
      await sayBuddy(unknownBuildReply(unknown));
      return;
    }
    const raw = await askAi(rawLine, { game: 'minecraft' });
    const outgoing = filterText(String(raw).slice(0, 300), filterOpts(null, null, 'out'));
    if (!outgoing.ok) { store.addLog({ rule: outgoing.flags[0] || 'filter', summary: plainFlag(outgoing.flags[0]) }); return; }
    await sayBuddy(outgoing.text);
  }
  async function worldMode(body, token) {
    const denied = parentNeeded(token, body, 'change the private world mode');
    if (denied) return denied;
    const mode = body && body.mode === 'survival' ? 'survival' : 'creative';
    store.data.worldMode = mode;
    store.save();
    await world.applyGameMode(mode);
    return { status: 200, body: { ok: true, worldMode: mode, ...world.view() } };
  }
  async function worldEula(body) {
    if (body.accept !== true) return { status: 400, body: { ok: false, error: 'Tick Accept Minecraft EULA and Set Up first.' } };
    const result = await world.acceptEula();
    return { status: result.ok ? 200 : 502, body: result };
  }
  async function worldStart(body) {
    const wanted = body && typeof body.version === 'string' && /^\d+\.\d+(\.\d+)?$/.test(body.version) ? body.version : '';
    const result = await world.start(wanted);
    return { status: result.ok ? 200 : 409, body: result };
  }
  async function worldStop(body, token) {
    const denied = parentNeeded(token, body, 'stop the private world');
    if (denied) return denied;
    return { status: 200, body: await world.stop() };
  }
  function worldDelete(body, token) {
    if (store.pinSet() && !authed(token)) {
      const blocked = pinGate(body.pin);
      if (blocked) return blocked;
    }
    const result = world.deleteWorld(body.confirm === true);
    return { status: result.ok ? 200 : 400, body: result };
  }
  function mateConnect(body, token) {
    if (!store.pinSet()) return { status: 200, body: { ok: false, needPinSetup: true, error: 'Ask a parent to set a 4-digit Parent PIN first. Then Join a mate\'s world can open.' } };
    let pinOk = authed(token);
    if (!pinOk) {
      const blocked = pinGate(body.pin);
      if (blocked) return blocked;
      pinOk = true;
    }
    const result = mate.connect({ host: body.host, owner: body.owner, pinOk });
    const status = result.ok ? 200 : (result.error && /PIN/.test(result.error) ? 401 : 400);
    return { status, body: result };
  }
  function mateSay(body) {
    if (typeof body.text !== 'string') return { status: 400, body: { ok: false, error: 'Chat text must be words.' } };
    const blockedPlay = playBlocked();
    if (blockedPlay) return { status: 200, body: { ok: true, allowed: false, reply: blockedPlay } };
    const gate = mate.allowChat(body.player);
    if (!gate.ok) return { status: 200, body: { ok: true, allowed: false, reply: gate.error } };
    const incoming = filterText(String(body.text || '').slice(0, 240), filterOpts(null, null, 'in'));
    if (!incoming.ok) return { status: 200, body: { ok: true, allowed: false, reply: incoming.text } };
    const outgoing = filterText(incoming.text, filterOpts(null, null, 'out'));
    if (!outgoing.ok) store.addLog({ rule: outgoing.flags[0] || 'filter', summary: plainFlag(outgoing.flags[0]) });
    return { status: 200, body: { ok: true, allowed: outgoing.ok, reply: outgoing.text } };
  }
  async function launch(body) {
    const target = body && body.target;
    if (target === 'ollama' && blocksOllama()) return { status: 409, body: { ok: false, error: 'Ollama stays off unless Free Local AI is chosen.' } };
    const last = launchCool.get(target) || 0;
    if (now() - last < 6000) return { status: 200, body: { ok: true, opening: true, cooldown: true, message: 'Opening…' } };
    launchCool.set(target, now());
    let controller = null;
    if (target === 'minecraft' && store.data.controllerOn) controller = await lineUpController();
    const result = await launchTarget(target, { appRoot, fetchImpl, ...(launchDeps || {}) });
    if (result.body && result.body.ok && (target === 'minecraft' || target === 'roblox_starter')) launcherOpened = true;
    if (controller && result.body) {
      result.body.controller = controller;
      result.body.message = [result.body.message, controller.message].filter(Boolean).join(' ');
    }
    return result;
  }
  async function pullModel(body) {
    if (blocksOllama()) return { status: 409, body: { ok: false, error: 'Ollama stays off unless Free Local AI is chosen.' } };
    const model = STARTER_MODELS.has(body && body.model) ? body.model : 'llama3.2';
    if (body && body.model && !STARTER_MODELS.has(body.model)) return { status: 400, body: { ok: false, error: 'That model is not on the starter list.' } };
    if (pull.running && pull.model === model) return { status: 200, body: { ok: true, ...pull, duplicate: true } };
    if (pull.running) return { status: 200, body: { ok: true, ...pull, duplicate: true } };
    pull.running = true; pull.percent = 0; pull.model = model; pull.done = false; pull.error = ''; pull.cancelled = false;
    pullAbort = new AbortController();
    const signal = pullAbort.signal;
    (async () => {
      try {
        const res = await fetchImpl('http://127.0.0.1:11434/api/pull', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: model, stream: true }), signal });
        if (!res || !res.ok) throw new Error('Ollama did not start the download.');
        let buf = '';
        const take = (chunk) => {
          buf += chunk;
          const lines = buf.split('\n');
          buf = lines.pop() || '';
          for (const line of lines) applyPullLine(pull, line);
        };
        if (res.body && typeof res.body.getReader === 'function') {
          const reader = res.body.getReader();
          const dec = new TextDecoder();
          while (true) {
            const part = await reader.read();
            if (part.done) break;
            if (signal.aborted) return;
            take(dec.decode(part.value, { stream: true }));
          }
          take(dec.decode());
        } else {
          take(await res.text());
        }
        if (buf.trim()) applyPullLine(pull, buf);
        if (signal.aborted) return;
        if (pull.error) { pull.running = false; pull.done = false; return; }
        pull.percent = 100; pull.done = true; pull.running = false;
        if (typeof saveConfig === 'function') saveConfig({ ai: { ollama: { enabled: true, model }, provider: 'auto' } });
      } catch (e) {
        pull.running = false;
        if (signal.aborted || (e && e.name === 'AbortError')) { pull.cancelled = true; pull.error = ''; }
        else pull.error = 'The starter AI download stopped. Press Retry. Ollama can continue a partial download.';
      }
    })();
    return { status: 200, body: { ok: true, ...pull } };
  }
  function applyPullLine(state, line) {
    if (!String(line || '').trim()) return;
    let row = null;
    try { row = JSON.parse(line); } catch { return; }
    if (row.error) { state.error = 'The starter AI download stopped. Press Retry. Ollama can continue a partial download.'; state.running = false; state.done = false; return; }
    const status = String(row.status || '');
    if (/verif/i.test(status)) state.stage = 'Verifying…';
    else if (/download|pull/i.test(status)) state.stage = 'Downloading…';
    if (row.total > 0) {
      const pct = Math.max(0, Math.min(100, Math.round((Number(row.completed) || 0) * 100 / row.total)));
      state.percent = Math.max(state.percent || 0, pct);
      state.mb = Math.round(((Number(row.completed) || 0) / (1024 * 1024)) * 10) / 10;
    }
  }
  function cancelPull() {
    if (pullAbort) pullAbort.abort();
    pull.running = false; pull.cancelled = true; pull.done = false;
    return { status: 200, body: { ok: true, ...pull } };
  }
  const CHEAT = [
    'Minecraft Java: click Start Private World (This PC only). When it is ready, open Multiplayer, Direct Connection, and type localhost.',
    'Minecraft for Windows (Bedrock) cannot join that private Java world. Switch to Minecraft: Java Edition in the Minecraft Launcher.',
    'A mate world needs a parent PIN. The usual home is this PC only.',
    'Roblox: open starter.rbxlx in Roblox Studio, allow HTTP requests if asked, press Play, and chat to the NPC.',
    'Roblox HTTP: in Studio open Game Settings, then Security, and turn on Allow HTTP Requests.',
    'If the Roblox NPC is not replying: leave Simple AI Bridge open, turn on Allow HTTP Requests, press Play, and say hi in chat.',
    'Roblox with friends: Studio Playtest is just for you. Publish the game in Roblox Studio to play with friends. You can set it to Friends Only. It works in your own Roblox games, or any game built with Simple AI. It runs as an NPC, so it follows Roblox\'s rules.',
    'Minecraft with friends: Play Solo stays on this computer. Join a Mate\'s World needs the Parent PIN. Kids-friendly filters stay on. Stick to private or mate worlds, not public servers.',
    'Starter packs are on Calm Home after the game is connected. Try a starter pack.',
  ].join(' ');
  function fallbackHelp(question, snap) {
    const q = String(question || '').toLowerCase();
    const roblox = snap.selectedGame === 'roblox' || /roblox|studio/.test(q);
    if (/enable http|allow http|http requests|how do i enable http/.test(q)) return 'In Roblox Studio, open Game Settings, then Security, and turn on Allow HTTP Requests. Then press Play and say hi in chat.';
    if (/npc isn.?t replying|npc not replying|npc is not replying|isn.?t replying/.test(q)) return 'Leave Simple AI Bridge open on this computer. In Roblox Studio, turn on Allow HTTP Requests, press Play, and say hi in chat. The NPC replies after the buddy on this computer answers.';
    if (/play with friends|with friends/.test(q)) {
      if (roblox) return 'Studio Playtest is just for you. To play with friends, publish your game in Roblox Studio. You can set it to Friends Only. It works in your own Roblox games, or any game built with Simple AI. It runs as an NPC, so it follows Roblox\'s rules.';
      return 'Play Solo stays privately on this computer. To play with a friend, a parent unlocks Join a Mate\'s World with the Parent PIN. Kids-friendly filters stay on. Stick to private or mate worlds, not public servers.';
    }
    if (/which pack first|pack first/.test(q)) return 'Starter packs appear after the game is connected. Press Try a starter pack.';
    if (roblox) return 'Open starter.rbxlx in Roblox Studio. Turn on Allow HTTP Requests in Game Settings, Security, then press Play and say hi in chat.';
    if (/bedrock|windows/.test(q) || (snap.minecraftEditions && snap.minecraftEditions.bedrock && !snap.minecraftEditions.java)) return 'I see Minecraft for Windows (Bedrock) on this PC — open the Minecraft Launcher and pick Minecraft: Java Edition on the left sidebar (it\'s included with PC Minecraft), then click Play.';
    if (snap.minecraftEditions && snap.minecraftEditions.java && !/roblox|pack|server|curse|mod/.test(q)) return 'Java Edition is on this PC. Click Start Private World (This PC only), then join with localhost.';
    if (/server|curse|mod|mate/.test(q)) return 'A mate world needs a parent PIN. This PC stays the usual home.';
    if (/pack/.test(q)) return 'Starter packs appear after the game is connected. Press Try a starter pack.';
    return 'Click Start Private World (This PC only). When it is ready, open Multiplayer, Direct Connection, and type localhost.';
  }
  async function helper(body) {
    const incoming = filterText(String(body.text || '').slice(0, 400), filterOpts(null, null, 'in'));
    if (!incoming.ok) return { status: 200, body: { ok: true, readOnly: true, reply: incoming.text, fallback: true } };
    const local = await localModelsIfChosen();
    const snap = {
      ollamaReady: localAiChosen() && local.engines.some((e) => e.id === 'ollama' && e.running),
      modelName: config?.ai?.ollama?.model || '',
      selectedGame: body.game === 'roblox' || body.game === 'minecraft' ? body.game : (store.data.game || ''),
      lanWorldFound: lanWatch.list().length > 0,
      bridgeOn: !!store.data.running,
      minecraftEditions: detectMinecraftEditions(),
    };
    let reply = fallbackHelp(incoming.text, snap);
    let fallback = true;
    const knownHelp = /enable http|allow http|http requests|npc isn.?t replying|npc not replying|npc is not replying|play with friends|which pack first|pack first/i.test(incoming.text);
    if (localAiChosen() && !knownHelp && snap.ollamaReady) {
      try {
        const chat = await ollamaChat({
          model: snap.modelName || 'llama3.2',
          timeoutMs: 20000,
          fetchImpl,
          messages: [
            { role: 'system', content: 'Answer only from this verified setup sheet. Do not invent menu names. ' + CHEAT + ' Status: ' + JSON.stringify(snap) },
            { role: 'user', content: incoming.text },
          ],
        });
        if (chat && chat.ok && chat.text) { reply = chat.text; fallback = false; }
      } catch { /* the verified sheet is the answer when the local AI is slow */ }
    }
    const outgoing = filterText(String(reply).slice(0, 600), filterOpts(null, null, 'out'));
    const readyNow = world.view().ready || (robloxPingAt > 0 && now() - robloxPingAt <= 15000);
    return { status: 200, body: { ok: true, readOnly: true, reply: outgoing.text, fallback, guide: liveGuide({ aiReady: snap.ollamaReady || savedAiMode() === 'none' || savedAiMode() === 'agent', gameOpen: launcherOpened || snap.lanWorldFound || readyNow, gameReady: readyNow, lanWorldFound: snap.lanWorldFound, selectedGame: snap.selectedGame, minecraftEditions: snap.minecraftEditions }), status: snap } };
  }
  async function connect(body) {
    if (publicServerBlocked(body.host, store.data.publicGuard !== false)) return { status: 403, body: { ok: false, error: 'That server is on the public internet. The home guard is on.' } };
    const controller = store.data.controllerOn ? await lineUpController() : null;
    return { status: 200, body: { ok: true, host: body.host || 'localhost', controller } };
  }
  async function startWorldPack(live, pack, { queue = true } = {}) {
    const id = String(pack || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
    if (!ROBLOX_PACK_ACTIONS.includes(id)) {
      return { status: 400, body: { ok: false, error: 'Pick family_flat, fort_battle, streamer_stage, or mega_collab.', reply: 'Pick a world pack from the menu.' } };
    }
    if (live === 'minecraft' && world.view().ready) {
      const who = world.gameView().lastPlayer;
      const built = typeof world.buildWorldPack === 'function'
        ? await world.buildWorldPack(who, id, { kids: kidsWorld() })
        : { ok: false, error: 'That pack did not finish.' };
      const title = id.replace(/_/g, ' ');
      const reply = built.ok
        ? ('The ' + title + ' pack is ready beside you: ' + (built.ready || 'the full pack world') + '. Type !undo to put it back.')
        : (built.error || 'That pack did not finish.');
      if (built.ok) await world.say('[AI Buddy] ' + reply);
      return { status: built.ok ? 200 : 409, body: { ok: built.ok, game: 'minecraft', action: id, reply, size: built.size || '', ready: built.ready || '' } };
    }
    if (live === 'roblox') {
      const title = id.replace(/_/g, ' ');
      const reply = 'The ' + title + ' pack was sent to Roblox and is being built.';
      if (queue) robloxQueue.push({ action: id, reply, game: '', player: lastRoblox.player, userId: lastRoblox.userId });
      return { status: 200, body: { ok: true, game: 'roblox', action: id, reply, building: true } };
    }
    return { status: 200, body: { ok: false, error: connectGamePrompt(), reply: connectGamePrompt() } };
  }
  async function startHugeFlat(live) {
    if (live !== 'minecraft' || !world.view().ready) return { status: 200, body: { ok: false, error: connectGamePrompt(), reply: connectGamePrompt() } };
    if (world.view().worldKept) return { status: 200, body: { ok: false, error: 'A saved world is already here. Huge flat is only for a first start.', reply: 'A saved world is already here. Huge flat is only for a first start.' } };
    store.data.worldType = 'huge_flat';
    store.save();
    world.writeProps();
    const reply = 'Huge flat world is chosen. Stop and start the private world to use it. A saved world is never overwritten.';
    return { status: 200, body: { ok: true, reply, worldType: 'huge_flat' } };
  }
  function savedExport(query) {
    const name = query && typeof query.get === 'function' ? query.get('name') : '';
    const saved = builds.find(name) || builds.list()[0];
    if (!saved) return { status: 404, body: { ok: false, error: 'No saved build to export yet.' } };
    const full = builds.find(saved.title) || saved;
    return { status: 200, body: { ok: true, file: (full.title || 'saved-build') + '.json', build: full } };
  }
  async function playLine(body, token) {
    if (body && body.id === 'saved-none') {
      const empty = 'No saved builds yet. Build something, then type !save.';
      return { status: 200, body: { ok: false, error: empty, reply: empty, progress: '' } };
    }
    const text = String((body && body.text) || '').trim() || choiceToLine(body && body.id);
    if (!text) return { status: 400, body: { ok: false, error: 'Pick something to build or play, or type a line.', reply: 'Pick something to build or play, or type a line.' } };
    if (parentOnlyLine(text)) return { status: 403, body: { ok: false, error: 'That command is for a parent.', reply: 'That command is for a parent. Ask a parent to use Parent & Pro.' } };
    const blockedPlay = playBlocked();
    if (blockedPlay) return { status: 200, body: { ok: false, error: blockedPlay, reply: blockedPlay, progress: '' } };
    const prefer = body && (body.game === 'roblox' || body.game === 'minecraft') ? body.game : '';
    const live = gamesConnected(prefer);
    if (!live) return { status: 200, body: { ok: false, error: connectGamePrompt(), reply: connectGamePrompt() } };
    if (live === 'minecraft') {
      const who = world.gameView().lastPlayer;
      if (!who) return { status: 200, body: { ok: false, reply: 'Join the private world first, then try again.', error: 'Join the private world first, then try again.' } };
      lastBuddyReply = '';
      await worldChat(who, text);
      const reply = lastBuddyReply || 'Done';
      const failed = /could not|did not|not allowed|Join the private world/i.test(reply);
      return { status: 200, body: { ok: !failed, game: 'minecraft', reply, progress: failed ? 'That build did not finish.' : 'Done' } };
    }
    const chat = await robloxChat({ text, player: lastRoblox.player || 'Home', userId: lastRoblox.userId || 1 });
    return { status: chat.status, body: { ...chat.body, progress: chat.body && chat.body.ok === false ? 'That build did not finish.' : 'Done' } };
  }
  async function lineUpController() {
    const deps = controllerDeps || {};
    const home = deps.home || '';
    const mcDir = deps.minecraftDir || minecraftDir({ platform: process.platform, env: process.env, home });
    return installControllerSupport({
      pinOk: true,
      minecraftDir: mcDir,
      optionsFile: deps.optionsFile || optionsPath({ platform: process.platform, env: process.env, home }),
      profilesFile: deps.profilesFile || path.join(mcDir, 'launcher_profiles.json'),
      backupDir: path.join(dataDir, 'controller-backup'),
      downloadDir: path.join(dataDir, 'controller-downloads'),
      bundledDir: path.join(appRoot, 'controller-mods'),
      fetchImpl: deps.fetchImpl || fetchImpl,
      execFileImpl: deps.execFileImpl,
      javaBin: deps.javaBin || 'java',
      gameVersion: deps.gameVersion || world.view().version || (world.view().versions && world.view().versions[0]) || '',
    });
  }
  async function controllerSetup(body, token) {
    if (!store.pinSet()) return { status: 401, body: { ok: false, error: 'Set a parent PIN first, then turn on controller support.' } };
    const denied = parentNeeded(token, body, 'turn on controller support');
    if (denied) return denied;
    const plan = await lineUpController();
    if (plan.ok) { store.data.controllerOn = !!plan.ready; store.save(); }
    return { status: plan.ok ? 200 : 400, body: plan };
  }
  function worldTypeSet(body, token) {
    const denied = parentNeeded(token, body, 'choose the world type');
    if (denied) return denied;
    const wanted = body && body.worldType;
    if (wanted !== 'default' && wanted !== 'flat' && wanted !== 'huge_flat') {
      return { status: 400, body: { ok: false, error: 'Choose default, flat, or huge flat.' } };
    }
    store.data.worldType = wanted;
    store.save();
    world.writeProps();
    return { status: 200, body: { ok: true, worldType: store.data.worldType } };
  }
  function gameMaster(token) {
    const denied = parent(token); if (denied) return denied;
    const riddle = RIDDLES[gameMasterAt % RIDDLES.length];
    gameMasterAt += 1;
    return { status: 200, body: { ok: true, mode: 'game-master', riddle: riddle.q, note: 'Game Master is ready. It stays off the Simple home screen.' } };
  }
  function partCheck(body) {
    const kids = kidsWorld();
    if (body.game === 'roblox') {
      const ok = robloxPartOk({ shape: body.shape, material: body.material, script: body.script }, { kids });
      return { status: 200, body: { ok, kids } };
    }
    const ok = blockAllowed(body.block, { pg: kids, extraBlocks: extraBlocksOn() }) || (extraBlocksOn() && extraBlockAllowed(body.block));
    return { status: 200, body: { ok, kids } };
  }
  function pinSetLater(body, token) {
    if (store.pinSet()) return { status: 400, body: { ok: false, error: 'A parent PIN is already set. Use Change PIN.' } };
    if (!validPin(String(body.pin || ''))) return { status: 400, body: { ok: false, error: 'Use exactly four digits.' } };
    store.setPin(String(body.pin));
    return { status: 200, body: { ok: true, pinSet: true, token: issue() } };
  }
  function pinChange(body, token) {
    const blocked = pinGate(body.pin);
    if (blocked) return blocked;
    if (!validPin(String(body.next || ''))) return { status: 400, body: { ok: false, error: 'Use exactly four digits for the new PIN.' } };
    store.setPin(String(body.next));
    return { status: 200, body: { ok: true, token: issue() } };
  }
  function resetFile() { return path.join(dataDir, 'pin-reset.txt'); }
  function pinResetStart() {
    const code = randomBytes(4).toString('hex');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(resetFile(), code + '\n', { mode: 0o600 });
    return { status: 200, body: { ok: true, message: 'A reset code was saved on this computer in the data folder, in pin-reset.txt. Open that file and type the code. A browser button alone cannot clear the PIN.' } };
  }
  function pinReset(body) {
    let saved = '';
    try { saved = fs.readFileSync(resetFile(), 'utf8').trim(); } catch { saved = ''; }
    if (!saved || String(body.code || '').trim() !== saved) return { status: 401, body: { ok: false, error: 'That reset code does not match the file on this computer.' } };
    if (!validPin(String(body.pin || ''))) return { status: 400, body: { ok: false, error: 'Use exactly four digits.' } };
    store.setPin(String(body.pin));
    try { fs.unlinkSync(resetFile()); } catch { /* the code is already used */ }
    pinTries.n = 0; pinTries.until = 0;
    return { status: 200, body: { ok: true, token: issue() } };
  }
  function playTime(body, token) {
    if (!guard(token)) return { status: 401, body: { ok: false, error: 'A parent PIN is required to change play time.' } };
    const saved = store.setSessionMinutes(body.minutes);
    if (saved === null) return { status: 400, body: { ok: false, error: 'Pick 15, 30, 45, 60, 120, no limit, or a number of minutes from 1 to 240.' } };
    return { status: 200, body: { ...store.view(), saved: true } };
  }
  function setProfile(body, token) {
    const id = String((body && body.profile) || '');
    if (!PROFILES.includes(id)) return { status: 400, body: { ok: false, error: 'Pick younger, older, guest, or adult.' } };
    if (id === 'adult') {
      if (!store.pinSet()) return { status: 400, body: { ok: false, error: 'Adult mode needs a parent PIN.' } };
      if (!guard(token) && !store.checkPin(String((body && body.pin) || ''))) return { status: 401, body: { ok: false, error: 'A parent PIN is required for the adult profile.' } };
    } else if (store.pinSet() && store.adultActive() && !guard(token)) {
      return { status: 401, body: { ok: false, error: 'A parent PIN is required to leave the adult profile.' } };
    }
    store.setActiveProfile(id);
    if (body && body.bot === 'buddy') { store.data.activeBot = 'buddy'; store.save(); }
    return { status: 200, body: store.view() };
  }
  function learnChoice(body, token) {
    const denied = parentNeeded(token, body, 'choose learning');
    if (denied) return denied;
    store.data.learnOn = body && body.learnOn === true;
    store.data.learnAsked = true;
    if (!store.data.lessonsFolder) store.data.lessonsFolder = dataDir;
    store.save();
    return { status: 200, body: { ...store.view(), folder: store.data.lessonsFolder } };
  }
  function learnFolder(body, token) {
    const denied = parentNeeded(token, body, 'change the learning folder');
    if (denied) return denied;
    const accepted = acceptLessonsFolder(body && body.folder);
    if (!accepted.ok) return { status: 400, body: { ok: false, error: accepted.error } };
    const next = accepted.folder;
    const from = lessonsFileFor(store.data.lessonsFolder, dataDir);
    const dest = moveLessonsFolder({ fromFile: from, toDir: next });
    store.data.lessonsFolder = next;
    store.save();
    return { status: 200, body: { ok: true, folder: next, file: dest } };
  }
  function learnOpen(token) {
    const denied = parentNeeded(token, {}, 'open the learning folder');
    if (denied) return denied;
    const folder = store.data.lessonsFolder || dataDir;
    return { status: 200, body: openFolder(folder) };
  }
  async function buddyStatus() {
    try {
      const st = await toCompanion('/status');
      const radar = await toCompanion('/radar');
      return { status: 200, body: { ok: true, companion: st.body, radar: radar.body && radar.body.radar, fallback: !(st.body && st.body.real) } };
    } catch {
      return { status: 200, body: { ok: true, fallback: true, companion: null, note: 'The real buddy is not running. The gentle armour-stand buddy is used instead.' } };
    }
  }
  async function buddySteer(body, token) {
    const action = String((body && body.action) || 'status');
    if (action === 'fight' || action === 'safety') {
      const denied = parentNeeded(token, body, 'change buddy fighting');
      if (denied) return denied;
    }
    try {
      if (action === 'follow') return { status: 200, body: (await toCompanion('/follow', { method: 'POST', body })).body };
      if (action === 'goto') return { status: 200, body: (await toCompanion('/goto', { method: 'POST', body })).body };
      if (action === 'fly') return { status: 200, body: (await toCompanion('/fly', { method: 'POST', body })).body };
      if (action === 'dig') return { status: 200, body: (await toCompanion('/dig', { method: 'POST', body })).body };
      if (action === 'undo-dig') return { status: 200, body: (await toCompanion('/undo-dig', { method: 'POST', body: {} })).body };
      if (action === 'radar') return { status: 200, body: (await toCompanion('/radar')).body };
      if (action === 'say') return { status: 200, body: (await toCompanion('/say', { method: 'POST', body })).body };
      if (action === 'place') return { status: 200, body: (await toCompanion('/place', { method: 'POST', body })).body };
      if (action === 'item') return { status: 200, body: (await toCompanion('/item', { method: 'POST', body })).body };
      if (action === 'chat') return { status: 200, body: (await toCompanion('/chat', { method: 'POST', body })).body };
      if (action === 'status' || action === 'fight' || action === 'safety') return buddyStatus();
      return { status: 400, body: { ok: false, error: 'That buddy action is not allowed.' } };
    } catch {
      return { status: 200, body: { ok: false, fallback: true, error: 'The real buddy is not running. The gentle armour-stand buddy is used instead.' } };
    }
  }
  function extraBlocksSet(body, token) {
    if (!body || (body.on !== true && body.on !== false)) return { status: 400, body: { ok: false, error: 'Use true or false.' } };
    if (!store.pinSet()) return { status: 401, body: { ok: false, error: 'Set a parent PIN first, then change redstone and admin blocks.' } };
    const denied = parentNeeded(token, body, body.on ? 'allow redstone and admin blocks' : 'turn off redstone and admin blocks');
    if (denied) return denied;
    const id = PROFILES.includes(body.profile) ? body.profile : store.activeProfile();
    store.data.profiles[id].extraBlocks = body.on === true;
    store.save();
    return { status: 200, body: store.view() };
  }
  async function fightSet(body, token) {
    const denied = parentNeeded(token, body, 'unlock buddy fighting');
    if (denied) return denied;
    const id = PROFILES.includes(body.profile) ? body.profile : store.activeProfile();
    if (body.on === true && id !== 'adult' && store.data.safety !== 'adult') {
      return { status: 400, body: { ok: false, error: 'Fighting stays off while PG-Safe is on. Turn PG-Safe off and use the parent PIN.' } };
    }
    store.data.profiles[id].fightOk = body.on === true;
    store.save();
    try {
      await toCompanion('/safety', { method: 'POST', body: { pgSafe: !store.data.profiles[id].fightOk, fightUnlocked: !!store.data.profiles[id].fightOk, canDig: true } });
    } catch { /* fallback buddy stays gentle */ }
    return { status: 200, body: store.view() };
  }
  function remember(body) {
    if (typeof body.text !== 'string') return { status: 400, body: { ok: false, error: 'Chat text must be words.' } };
    const incoming = filterText(body.text.slice(0, 400), filterOpts(null, null, 'in'));
    if (!incoming.ok) {
      store.addLog({ rule: incoming.flags[0] || 'filter', summary: plainFlag(incoming.flags[0]) });
      return { status: 200, body: { ok: true, allowed: false, lines: chat.length } };
    }
    chat.push(incoming.text.slice(0, 200));
    if (chat.length > 50) chat.splice(0, chat.length - 50);
    return { status: 200, body: { ok: true, allowed: true, lines: chat.length } };
  }

  return { handle, store, calls, chat, link, world, mate, parentOk: (token) => authed(token), setListenPort, blocksOllama };
}
