// Private Minecraft Java world on this computer, plus a parent-approved mate world.
// What this file does: finds Java 21, downloads Mojang's official server jar only after the EULA is accepted, and keeps the world on 127.0.0.1.
// What it never does: no bundled server.jar, no telemetry, no npm packages, and no world delete without a clear yes.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { isLoopbackIp, isPrivateLanIp } from './lan-remote.mjs';
import { RconClient } from './rcon.mjs';
import { blockAllowed } from './features.mjs';
import { minecraftCarnivalSkill } from './carnival.mjs';
import { MINI_GAMES, WHOLE_MENU, isGameTalk, isStopRequest, minecraftMenuLines, parsePlayRequest, articleFor } from './mini-games.mjs';
import { ALL_BUILD_SHAPES, MAX_SPAN, GAME_SPAN, UNDO_SLOT, UNDO_CAP, shapeBox as fullShapeBox, shapeFills as fullShapeFills, cloneChunks, expandBox, resolveBuildShape } from './full-builds.mjs';
import { flattenBox, planFlatten, flattenCommands, parseExecuteHit, isAir, blockId } from './flatten.mjs';
import { miniGamePlan as fullMiniGamePlan, nearPad, arcadeStartCommands, confettiCommands, treasureHidePlan, hotColdHint } from './mc-games.mjs';
import { starterVillagePlan, hugeFlatCommandIter, starterSurfaceProbeCommands, originFromSurfacePos, starterForceloadCommands, starterDryPadCommands, STARTER_FRIENDS, starterFriendsPresentCommand, starterFriendPresentCommand, starterFriendSummon, starterFriendCullCommands, starterFriendUnstickCommands, parseEntityCount } from './starter-world.mjs';
import { isWorldBuddyName } from './companion-host.mjs';
import { summonBuddyCommands, followCommands, waveCommands, flyAlongCommands, unstickCommands, parseEntityPos, playerBuddyTag, dismissBuddyCommands } from './buddy-mc.mjs';
import { collectWorldPackCommands, WORLD_PACKS } from './world-packs.mjs';
import { splitFillCommand } from './blocks.mjs';

export const CHAT_LINE = /^\[[^\]]+\] \[Server thread\/INFO\]: (?:\[Not Secure\] )?<([A-Za-z0-9_.]{1,16})> (.+)$/;
export const JOIN_LINE = /^\[[^\]]+\] \[Server thread\/INFO\]: ([A-Za-z0-9_]{1,16}) joined the game$/;
export const PLAYER_NAME = /^[A-Za-z0-9_]{1,16}$/;
export const BUILD_SHAPES = ALL_BUILD_SHAPES;
const BUILD_VERBS = ['build', 'make', 'create', 'place', 'spawn', 'put'];
const SHAPE_WORDS = {
  tower: ['tower', 'lookout'],
  house: ['house', 'hut'],
  cottage: ['cottage'],
  cabin: ['cabin'],
  arch: ['arch'],
  bridge: ['bridge'],
  castle: ['castle', 'fort', 'fortress'],
  ferris: ['ferris'],
  treehouse: ['treehouse'],
  fountain: ['fountain'],
  garden: ['garden'],
  statue: ['statue'],
  secret_base: ['secret_base'],
  market_stall: ['stall', 'market'],
  village_square: ['village', 'square'],
  manor: ['manor', 'mansion'],
  keep: ['keep'],
  huge_castle: ['huge_castle', 'great_hall'],
  huge_house: ['huge_house', 'townhouse'],
};
const UNDO_LINE = /^!?\s*undo(\s+(that|it|last|build))?[.!?]*$/i;
const PLAY_COMMANDS = new Set(['menu', 'help', 'games', 'play', 'stop', 'undo', 'build', 'day', 'clear', 'creative', 'survival', 'hint', 'save', 'load', 'saved', 'done', 'finish', 'tag', 'guide', 'fly', 'race', 'pack', 'flat', 'treasure', 'wave']);
const UNDO_PARK = { x: 10000, y: 200, z: 10000 };
export { MAX_SPAN, GAME_SPAN, UNDO_SLOT, UNDO_CAP };

export const MANIFEST_URL = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
export const JAVA_DOWNLOAD = 'https://adoptium.net/temurin/releases/?version=21';
const MOJANG_HOSTS = new Set(['piston-meta.mojang.com', 'piston-data.mojang.com', 'launchermeta.mojang.com']);

export function parseJavaVersion(text) {
  const m = String(text || '').match(/version\s+"?(?:1\.)?(\d+)/i);
  return m ? Number(m[1]) : 0;
}

export function javaSearchRoots({ platform = process.platform, env = process.env, home = '' } = {}) {
  const roots = [];
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA || '';
    const pf = env['ProgramFiles(x86)'] || env.ProgramFiles || 'C:\\Program Files (x86)';
    if (local) roots.push(path.join(local, 'Packages', 'Microsoft.4297127D64EC6_8wekyb3d8bbwe', 'LocalCache', 'Local', 'runtime'));
    roots.push(path.join(pf, 'Minecraft Launcher', 'runtime'));
    if (env.ProgramFiles) roots.push(path.join(env.ProgramFiles, 'Minecraft Launcher', 'runtime'));
  } else if (platform === 'darwin') {
    roots.push(path.join(home || '', 'Library', 'Application Support', 'minecraft', 'runtime'));
  } else {
    roots.push(path.join(home || '', '.minecraft', 'runtime'));
  }
  return roots;
}

function walkJava(dir, exists, readdir, depth, out) {
  if (depth < 0 || !exists(dir)) return;
  let names = [];
  try { names = readdir(dir); } catch { return; }
  for (const name of names) {
    const child = path.join(dir, name);
    if (name === 'java' || name === 'java.exe') out.push(child);
    else walkJava(child, exists, readdir, depth - 1, out);
  }
}

export function findBundledJava({ platform = process.platform, env = process.env, home = '', exists = fs.existsSync, readdir = (d) => fs.readdirSync(d) } = {}) {
  const found = [];
  for (const root of javaSearchRoots({ platform, env, home })) walkJava(root, exists, readdir, 6, found);
  return found;
}

export function minecraftDir({ platform = process.platform, env = process.env, home = '' } = {}) {
  if (platform === 'win32') return path.join(env.APPDATA || '', '.minecraft');
  if (platform === 'darwin') return path.join(home || env.HOME || '', 'Library', 'Application Support', 'minecraft');
  return path.join(home || env.HOME || '', '.minecraft');
}

export function compareVersionsDesc(a, b) {
  const pa = String(a || '').split('.').map((n) => Number(n) || 0);
  const pb = String(b || '').split('.').map((n) => Number(n) || 0);
  for (let i = 0; i < 3; i++) {
    const d = (pb[i] || 0) - (pa[i] || 0);
    if (d) return d;
  }
  return 0;
}

export function parseMinecraftWindowTitle(title) {
  const text = String(title || '');
  const named = text.match(/Minecraft\*?\s+(\d+\.\d+(?:\.\d+)?)/i);
  if (named) return named[1];
  return '';
}

/** Installed Java Edition versions. lastUsed from the launcher comes first, then a running window, then folders. */
export function readInstalledVersions({ dir, exists = fs.existsSync, readdir = (d) => fs.readdirSync(d), readFile = (f) => fs.readFileSync(f, 'utf8'), runningVersion = '' } = {}) {
  const found = [];
  const add = (id) => {
    const name = String(id || '').trim();
    if (/^\d+\.\d+(\.\d+)?$/.test(name) && !found.includes(name)) found.push(name);
  };
  add(runningVersion);
  const profiles = path.join(dir || '', 'launcher_profiles.json');
  if (dir && exists(profiles)) {
    try {
      const data = JSON.parse(readFile(profiles));
      const rows = Object.values(data.profiles || {}).filter((row) => row && typeof row === 'object');
      rows.sort((a, b) => String(b.lastUsed || '').localeCompare(String(a.lastUsed || '')));
      for (const row of rows) add(row.lastVersionId);
    } catch { /* a broken launcher file is ignored */ }
  }
  const versionsDir = path.join(dir || '', 'versions');
  const extras = [];
  if (dir && exists(versionsDir)) {
    let names = [];
    try { names = readdir(versionsDir); } catch { names = []; }
    for (const name of names) {
      const clean = String(name || '').trim();
      if (/^\d+\.\d+(\.\d+)?$/.test(clean) && !found.includes(clean) && !extras.includes(clean)) extras.push(clean);
    }
  }
  extras.sort(compareVersionsDesc);
  for (const name of extras) add(name);
  return found;
}

export function parsePlayerPos(text) {
  const tagged = [...String(text || '').matchAll(/(-?\d+(?:\.\d+)?)d/g)].map((m) => Math.floor(Number(m[1])));
  if (tagged.length >= 3 && tagged.every((n) => Number.isFinite(n))) return { x: tagged[0], y: tagged[1], z: tagged[2] };
  return null;
}

function tokensOf(text) {
  return String(text || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

function stemWord(word) {
  const w = String(word || '').toLowerCase();
  if (w.length >= 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length >= 5 && w.endsWith('es')) return w.slice(0, -2);
  if (w.length >= 4 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

function editDistanceOne(a, b) {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  if (la === lb) {
    const diffs = [];
    for (let i = 0; i < la; i++) if (a[i] !== b[i]) diffs.push(i);
    if (diffs.length === 1) return true;
    return diffs.length === 2 && diffs[1] === diffs[0] + 1 && a[diffs[0]] === b[diffs[1]] && a[diffs[1]] === b[diffs[0]];
  }
  const longer = la > lb ? a : b;
  const shorter = la > lb ? b : a;
  let i = 0;
  let j = 0;
  let skips = 0;
  while (i < longer.length && j < shorter.length) {
    if (longer[i] === shorter[j]) { i++; j++; }
    else {
      skips++;
      i++;
      if (skips > 1) return false;
    }
  }
  return true;
}

function wordMatchesTarget(token, target) {
  const word = String(token || '').toLowerCase();
  const want = String(target || '').toLowerCase();
  if (!word || !want) return false;
  if (word === want) return true;
  if (want.length < 4) return false;
  if (word.length < 4) return false;
  const stem = stemWord(word);
  if (stem === want || word === want + 's' || word === want + 'es' || word === want + 'ing') return true;
  if (stem.length >= 4 && (stem === want || editDistanceOne(stem, want))) return true;
  return editDistanceOne(word, want);
}

export function findNamedShape(text) {
  const q = String(text || '').toLowerCase();
  const words = tokensOf(q);
  for (const shape of BUILD_SHAPES) {
    for (const name of SHAPE_WORDS[shape]) {
      if (name.length < 4) {
        if (new RegExp('\\b' + name + '\\b').test(q)) return shape;
      } else if (words.some((word) => wordMatchesTarget(word, name))) {
        return shape;
      }
    }
  }
  return '';
}

function hasBuildVerb(text) {
  const q = String(text || '').trim().toLowerCase();
  if (/^!\s*build\b/.test(q)) return true;
  return tokensOf(q).some((word) => BUILD_VERBS.some((verb) => (verb.length < 4 ? word === verb : wordMatchesTarget(word, verb))));
}

export function isHowToQuestion(text) {
  const q = String(text || '').trim().toLowerCase();
  if (/^(how|what|why|when|where|who)\b/.test(q)) return true;
  if (/\bhow (do|can|to|would|should|does)\b/.test(q)) return true;
  return /\?$/.test(q) && /\b(how|what|why)\b/.test(q);
}

export function isUndoRequest(text) {
  return UNDO_LINE.test(String(text || '').trim());
}

export function parsePlayCommand(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  if (isUndoRequest(raw)) return { cmd: 'undo', rest: '' };
  if (isStopRequest(raw)) return { cmd: 'stop', rest: '' };
  const whole = raw.match(WHOLE_MENU);
  if (whole) return { cmd: whole[1].toLowerCase(), rest: '' };
  const play = parsePlayRequest(raw);
  if (play) return { cmd: 'play', rest: play.game || play.asked || '' };
  const hit = raw.match(/^!\s*([A-Za-z]+)(?:\s+(.*))?$/);
  if (!hit) return null;
  const cmd = hit[1].toLowerCase();
  if (!PLAY_COMMANDS.has(cmd)) return null;
  return { cmd, rest: String(hit[2] || '').trim() };
}

export function detectBuildShape(text, lastShape = '') {
  const q = String(text || '').trim().toLowerCase();
  const cmd = q.match(/^!\s*build(?:\s+(.+))?$/);
  if (cmd) {
    const named = findNamedShape(cmd[1] || '') || findNamedShape(q);
    if (named) return named;
    if (!(cmd[1] || '').trim() && BUILD_SHAPES.includes(lastShape)) return lastShape;
    return '';
  }
  const named = findNamedShape(q);
  const wantsBuild = hasBuildVerb(q);
  if (wantsBuild && named) return named;
  if ((/\bbuild it here\b/.test(q) || /\bbuild here\b/.test(q) || /^!\s*build$/.test(q)) && BUILD_SHAPES.includes(lastShape)) return lastShape;
  if (named && wantsBuild && /\bhere\b/.test(q)) return named;
  return '';
}

export function unknownBuildThing(text) {
  const raw = String(text || '').trim();
  if (!raw || isHowToQuestion(raw) || detectBuildShape(raw) || isUndoRequest(raw) || isGameTalk(raw)) return '';
  const parsed = parsePlayCommand(raw);
  if (parsed && parsed.cmd !== 'build') return '';
  const bangBuild = !!(parsed && parsed.cmd === 'build');
  const words = tokensOf(raw);
  const startsWithBuild = words.length > 0 && BUILD_VERBS.some((verb) => verb.length < 4 ? words[0] === verb : wordMatchesTarget(words[0], verb));
  if (!bangBuild && !startsWithBuild) return '';
  const body = bangBuild ? parsed.rest : raw;
  if (bangBuild && !String(body || '').trim()) return '';
  const skip = new Set(['me', 'us', 'a', 'an', 'the', 'my', 'our', 'please', 'here', 'it', 'this', 'that', 'some', 'for']);
  const bodyWords = tokensOf(body);
  let i = 0;
  while (i < bodyWords.length && (skip.has(bodyWords[i]) || BUILD_VERBS.some((verb) => verb.length < 4 ? bodyWords[i] === verb : wordMatchesTarget(bodyWords[i], verb)))) i++;
  const thing = String(bodyWords[i] || '').slice(0, 40);
  if (!thing || findNamedShape(thing) || skip.has(thing) || MINI_GAMES.includes(thing) || thing === 'game' || thing === 'games' || thing === 'play') return bangBuild ? 'that' : '';
  return thing;
}

export function unknownBuildReply(thing) {
  const clean = String(thing || 'that').replace(/[^a-z0-9 -]/gi, '').trim().slice(0, 40) || 'that';
  return "I don't know how to build " + articleFor(clean) + ' ' + clean + " yet! Right now I can build a house, tower, castle, bridge, or arch, plus cottage, cabin, and a ferris wheel — type !menu to see everything I can do.";
}

export function minecraftHelpLines() {
  return minecraftMenuLines();
}

export function playHelpLines() {
  return minecraftHelpLines();
}

function clampY(y) {
  const n = Math.floor(Number(y) || 64);
  return Math.max(-60, Math.min(310, n));
}

export function buildOrigin(pos) {
  const x = Math.floor(Number(pos && pos.x) || 0) + 4;
  const y = clampY(pos && pos.y);
  const z = Math.floor(Number(pos && pos.z) || 0);
  return { x, y, z };
}

export function shapeBox(shape, origin) {
  return fullShapeBox(shape, origin);
}

export function shapeFills(shape, origin, { kids = true, extraBlocks = false } = {}) {
  const fills = fullShapeFills(shape, origin, { kids });
  if (!fills.length) return [];
  if (kids) {
    for (const cmd of fills) {
      const block = String(cmd).split(' ').pop().replace(/\[.*$/, '');
      if (block && block !== 'air' && block !== 'hollow' && !blockAllowed(block.replace(/\[.*/, ''), { pg: true, extraBlocks }) && !/door|bed|stairs|slab|fence|pane|sign|ladder|chest/.test(block)) {
        if (!blockAllowed(block.split('[')[0], { pg: true, extraBlocks })) return [];
      }
    }
  }
  return fills;
}

function gameBox(origin, span = GAME_SPAN) {
  return {
    x1: origin.x, y1: origin.y, z1: origin.z,
    x2: origin.x + span.w - 1, y2: origin.y + span.h - 1, z2: origin.z + span.d - 1,
  };
}

function fillCmd(x1, y1, z1, x2, y2, z2, block) {
  return 'fill ' + x1 + ' ' + y1 + ' ' + z1 + ' ' + x2 + ' ' + y2 + ' ' + z2 + ' ' + block;
}

export function miniGamePlan(game, origin, { kids = true } = {}) {
  const plan = fullMiniGamePlan(game, origin);
  if (kids) {
    for (const cmd of plan.cmds) {
      if (/lava|tnt|fire/.test(cmd)) return { box: plan.box, cmds: [], finish: plan.finish };
    }
  }
  return plan;
}

export function plainWorldError(log) {
  const text = String(log || '');
  if (/UnsupportedClassVersionError/i.test(text)) return 'This private world needs a newer Java than the one on this PC. The game version was matched again. Press Start Private World.';
  const line = text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).slice(-1)[0] || '';
  if (line) return 'The private world stopped: ' + line.slice(0, 180);
  return 'The private world stopped before it was ready.';
}

export function mateHostKind(host) {
  const h = String(host || '').trim().toLowerCase();
  if (!h || h === 'localhost' || isLoopbackIp(h)) return 'local';
  if (isPrivateLanIp(h)) return 'lan';
  if (/^[a-z0-9.-]+$/.test(h) || /^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return 'public';
  return 'bad';
}

export function worldFolderName(version) {
  const clean = String(version || '').replace(/[^0-9.]/g, '');
  return clean ? 'world-' + clean : 'world';
}

export function serverPropertiesText(password, version, mode = 'creative', worldType = 'default') {
  const gamemode = mode === 'survival' ? 'survival' : 'creative';
  const lines = [
    'server-ip=127.0.0.1',
    'server-port=25565',
    'enable-rcon=true',
    'rcon.port=25575',
    'rcon.password=' + password,
    'online-mode=false',
    'motd=Private world on this computer',
    'level-name=' + worldFolderName(version),
    'spawn-protection=0',
    'max-players=8',
    'gamemode=' + gamemode,
    'force-gamemode=true',
  ];
  if (worldType === 'flat' || worldType === 'huge_flat') lines.push('level-type=minecraft:flat');
  lines.push('');
  return lines.join('\n');
}

function mojangUrl(raw) {
  let url;
  try { url = new URL(String(raw || '')); } catch { return null; }
  if (url.protocol !== 'https:' || !MOJANG_HOSTS.has(url.hostname)) return null;
  return url.href;
}

export function createLocalWorld({
  root,
  now = () => Date.now(),
  fetchImpl = globalThis.fetch,
  spawnImpl = spawn,
  execFileImpl = execFile,
  exists = fs.existsSync,
  lowSpec = () => false,
  platform = process.platform,
  env = process.env,
  home = '',
  onChat = null,
  rconFactory = null,
  gameMode = () => 'creative',
  worldType = () => 'default',
  runningVersion = '',
  companionFly = null,
  extraBlocks = () => false,
  onPlayers = null,
} = {}) {
  const worldDir = path.join(root, 'worlds', 'private');
  const state = { eula: false, running: false, ready: false, starting: false, java: '', javaMajor: 0, message: '', child: null, password: '', version: '', versions: [], log: '', disclosed: false, runningClientVersion: runningVersion, lastUndo: null, undoStack: [], undoByPlayer: new Map(), activeGame: null, lastPlayer: '', players: [], feedbackOff: false, undoSlot: 0, starterPlaced: false, firstStart: false, starterOrigin: { x: 0, y: 64, z: 0 }, buddyOn: false, hunt: null, gameWatch: null, playerWatch: null, buddyWatch: null };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const chatCool = new Map();
  const gameDir = minecraftDir({ platform, env, home });
  const modeNow = () => (typeof gameMode === 'function' ? gameMode() : gameMode) === 'survival' ? 'survival' : 'creative';
  const savedType = () => {
    const t = typeof worldType === 'function' ? worldType() : worldType;
    if (t === 'huge_flat') return 'huge_flat';
    if (t === 'flat') return 'flat';
    return 'default';
  };
  const typeNow = () => (savedType() === 'default' ? 'default' : 'flat');
  function savedWorldExists(version = state.version) {
    const names = [worldFolderName(version), 'world'];
    return names.some((name) => exists(path.join(worldDir, name)));
  }

  function secretPath() { return path.join(worldDir, 'rcon.secret'); }
  function propsPath() { return path.join(worldDir, 'server.properties'); }
  function jarPath() { return path.join(worldDir, 'server.jar'); }
  function eulaPath() { return path.join(worldDir, 'eula.txt'); }
  function versionPath() { return path.join(worldDir, 'server-version.txt'); }

  function readPassword() {
    if (state.password) return state.password;
    try {
      const saved = fs.readFileSync(secretPath(), 'utf8').trim();
      if (saved) { state.password = saved; return saved; }
    } catch { /* first run makes a new password */ }
    state.password = crypto.randomBytes(18).toString('base64url');
    return state.password;
  }

  function view() {
    return {
      eula: state.eula || (exists(eulaPath()) && /eula\s*=\s*true/i.test(fs.readFileSync(eulaPath(), 'utf8'))),
      jar: exists(jarPath()),
      running: state.running,
      ready: state.ready,
      java: state.java,
      javaMajor: state.javaMajor,
      version: state.version || (exists(versionPath()) ? fs.readFileSync(versionPath(), 'utf8').trim() : ''),
      versions: state.versions.length ? state.versions : readInstalledVersions({ dir: gameDir, exists, runningVersion: state.runningClientVersion }),
      join: 'localhost',
      message: state.message,
      javaDownload: JAVA_DOWNLOAD,
      worldKept: savedWorldExists(),
      gameMode: modeNow(),
      worldType: savedType(),
    };
  }

  async function probeJava(bin) {
    return await new Promise((resolve) => {
      execFileImpl(bin, ['-version'], { timeout: 4000 }, (err, stdout, stderr) => {
        const text = String(stderr || '') + String(stdout || '');
        resolve(parseJavaVersion(text));
      });
    });
  }

  async function findJava() {
    const pathMajor = await probeJava('java');
    if (pathMajor >= 17) { state.java = 'java'; state.javaMajor = pathMajor; return { ok: true, bin: 'java', major: pathMajor }; }
    let best = { bin: '', major: 0 };
    for (const bin of findBundledJava({ platform, env, home, exists })) {
      const major = await probeJava(bin);
      if (major > best.major) best = { bin, major };
    }
    if (best.major >= 17) { state.java = best.bin; state.javaMajor = best.major; return { ok: true, bin: best.bin, major: best.major }; }
    state.message = 'Java is needed for the private world.';
    return { ok: false, bin: '', major: pathMajor || best.major, download: JAVA_DOWNLOAD };
  }

  async function readVersion(row) {
    const versionUrl = mojangUrl(row && row.url);
    if (!versionUrl) return null;
    const verRes = await fetchImpl(versionUrl);
    if (!verRes || !verRes.ok) return null;
    return verRes.json();
  }

  async function chooseRelease(manifest, javaMajor, wanted) {
    const rows = (manifest.versions || []).filter((v) => v && v.id && v.url && (!v.type || v.type === 'release'));
    const installed = readInstalledVersions({ dir: gameDir, exists, runningVersion: state.runningClientVersion });
    state.versions = installed.filter((id) => rows.some((v) => v.id === id));
    const order = [];
    if (wanted && rows.some((v) => v.id === wanted)) order.push(wanted);
    for (const id of state.versions) if (!order.includes(id)) order.push(id);
    for (const row of rows) if (!order.includes(row.id)) order.push(row.id);
    let checked = 0;
    for (const id of order) {
      if (checked >= 16) break;
      checked++;
      const row = rows.find((v) => v.id === id);
      const ver = await readVersion(row);
      if (!ver) continue;
      const need = Number(ver.javaVersion && ver.javaVersion.majorVersion) || 0;
      if (!need || need <= javaMajor) return { id, ver };
    }
    return null;
  }

  async function downloadJar(wanted) {
    if (!view().eula) return { ok: false, error: 'Accept the Minecraft EULA before the server file is downloaded.' };
    const java = state.javaMajor ? { ok: true, major: state.javaMajor } : await findJava();
    if (!java.ok) return { ok: false, error: state.message, download: JAVA_DOWNLOAD };
    const manRes = await fetchImpl(MANIFEST_URL);
    if (!manRes || !manRes.ok) return { ok: false, error: 'The Minecraft version list did not download.' };
    const manifest = await manRes.json();
    const picked = await chooseRelease(manifest, java.major, wanted || state.version);
    if (!picked) return { ok: false, error: 'No official Minecraft server matches the Java on this PC.' };
    const saved = exists(versionPath()) ? fs.readFileSync(versionPath(), 'utf8').trim() : '';
    if (exists(jarPath()) && saved === picked.id) { state.version = picked.id; return { ok: true, version: picked.id }; }
    const server = picked.ver && picked.ver.downloads && picked.ver.downloads.server;
    const jarUrl = mojangUrl(server && server.url);
    if (!jarUrl || !server.sha1) return { ok: false, error: 'The official server file link was missing.' };
    const jarRes = await fetchImpl(jarUrl);
    if (!jarRes || !jarRes.ok) return { ok: false, error: 'The official server file did not download.' };
    const buf = Buffer.from(await jarRes.arrayBuffer());
    const sha = crypto.createHash('sha1').update(buf).digest('hex');
    if (sha !== String(server.sha1).toLowerCase()) return { ok: false, error: 'The server file did not match Mojang\'s checksum.' };
    fs.mkdirSync(worldDir, { recursive: true });
    fs.writeFileSync(jarPath(), buf);
    fs.writeFileSync(versionPath(), picked.id + '\n');
    state.version = picked.id;
    return { ok: true, version: picked.id };
  }

  async function acceptEula() {
    fs.mkdirSync(worldDir, { recursive: true });
    fs.writeFileSync(eulaPath(), 'eula=true\n');
    state.eula = true;
    const password = readPassword();
    fs.writeFileSync(secretPath(), password + '\n', { mode: 0o600 });
    fs.writeFileSync(propsPath(), serverPropertiesText(password, state.version, modeNow(), typeNow()), { mode: 0o600 });
    if (!exists(jarPath())) {
      const got = await downloadJar();
      if (!got.ok) return got;
    }
    return { ok: true, ...view() };
  }

  function makeRcon() {
    if (typeof rconFactory === 'function') return rconFactory({ password: readPassword() });
    return new RconClient({ host: '127.0.0.1', port: 25575, password: readPassword(), timeoutMs: 1500 });
  }

  async function probeRcon() {
    const client = makeRcon();
    try {
      await client.connect();
      state.ready = true;
      state.message = 'The private world is ready.';
      if (!state.feedbackOff) {
        try { await client.send('gamerule sendCommandFeedback false'); state.feedbackOff = true; } catch { /* the next ready probe can try again */ }
      }
      return true;
    } catch { return false; }
    finally { try { client.close(); } catch { /* already closed */ } }
  }

  async function rcon(command) {
    const client = makeRcon();
    try {
      await client.connect();
      let last = '';
      for (const cmd of splitFillCommand(String(command || ''))) last = await client.send(cmd);
      return last;
    } catch { return ''; }
    finally { try { client.close(); } catch { /* already closed */ } }
  }

  async function say(text) {
    const clean = String(text || '').replace(/[\r\n\u0000§]/g, ' ').slice(0, 240);
    if (!clean) return false;
    const client = makeRcon();
    try {
      await client.connect();
      await client.send('tellraw @a ' + JSON.stringify({ text: clean, color: 'green' }));
      return true;
    } catch { return false; }
    finally { try { client.close(); } catch { /* already closed */ } }
  }

  function appOpsPath() { return path.join(worldDir, 'app-ops.json'); }
  function opsJsonPath() { return path.join(worldDir, 'ops.json'); }
  function readNameList(file) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      const rows = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.names) ? parsed.names : []);
      return rows.map((row) => String(row && row.name ? row.name : row || '')).filter((n) => PLAYER_NAME.test(n));
    } catch { return []; }
  }
  function writeAppOps(names) {
    try {
      fs.mkdirSync(worldDir, { recursive: true });
      fs.writeFileSync(appOpsPath(), JSON.stringify({ names: [...new Set(names.filter((n) => PLAYER_NAME.test(n)))] }, null, 2), { mode: 0o600 });
    } catch { /* the next start can try again */ }
  }
  async function grantOp() {
    // Kids must not become operators. Older callers cannot grant rights.
    return false;
  }
  async function revokeAppOps() {
    const recorded = exists(appOpsPath());
    const names = recorded ? readNameList(appOpsPath()) : readNameList(opsJsonPath());
    for (const name of names) await rcon('deop ' + name);
    writeAppOps([]);
    return names;
  }

  async function playerPos(name) {
    if (!PLAYER_NAME.test(String(name || ''))) return null;
    const out = await rcon('data get entity ' + name + ' Pos');
    return parsePlayerPos(out) || { x: 8, y: 64, z: 8 };
  }

  function writeProps() {
    const password = readPassword();
    fs.mkdirSync(worldDir, { recursive: true });
    fs.writeFileSync(propsPath(), serverPropertiesText(password, state.version, modeNow(), typeNow()), { mode: 0o600 });
  }

  async function applyGameMode(mode) {
    const next = mode === 'survival' ? 'survival' : 'creative';
    writeProps();
    if (state.running) await rcon('gamemode ' + next + ' @a');
    return { ok: true, gameMode: next };
  }

  async function runSafe(command) {
    const clean = String(command || '').trim();
    if (clean === 'time set day' || clean === 'weather clear') {
      await rcon(clean);
      return true;
    }
    return false;
  }

  async function sampleColumn(x, z, floorY) {
    const column = [];
    let groundY = floorY;
    let found = false;
    for (let y = floorY + 8; y >= floorY - 8; y--) {
      const air = await rcon('execute if block ' + x + ' ' + y + ' ' + z + ' minecraft:air');
      if (!parseExecuteHit(air) && String(air || '') !== 'ok' && String(air || '') !== '') {
        found = true;
        groundY = y;
        column.push({ y, id: 'stone' });
        break;
      }
      if (String(air || '') === 'ok' || String(air || '') === '') {
        return { x, z, groundY: floorY, column: [{ y: floorY, id: 'grass_block' }], unknown: true };
      }
      column.push({ y, id: parseExecuteHit(air) ? 'air' : 'stone' });
    }
    if (!found) groundY = floorY;
    const built = await rcon('execute if block ' + x + ' ' + (floorY + 1) + ' ' + z + ' minecraft:oak_planks');
    if (parseExecuteHit(built)) column.push({ y: floorY + 1, id: 'oak_planks' });
    return { x, z, groundY, column };
  }

  async function flattenForBuild(box, floorY) {
    const area = flattenBox(box);
    const samples = [];
    for (let x = area.x1; x <= area.x2; x += 2) {
      for (let z = area.z1; z <= area.z2; z += 2) {
        samples.push(await sampleColumn(x, z, floorY));
      }
    }
    if (samples.some((s) => s.unknown)) return { ok: true, skipped: true, cmds: [] };
    const plan = planFlatten({ samples, floorY, cap: 6 });
    return { ok: true, plan, cmds: flattenCommands(plan), box: area };
  }

  const extraOn = () => (typeof extraBlocks === 'function' ? !!extraBlocks() : !!extraBlocks);
  async function buildShape(name, shape, { kids = true } = {}) {
    if (!PLAYER_NAME.test(String(name || ''))) return { ok: false, error: 'That player name is not allowed.' };
    const id = resolveBuildShape(shape) || shape;
    if (!BUILD_SHAPES.includes(id)) return { ok: false, error: 'Pick a build from the menu, such as house, castle, cottage, or ferris.' };
    const pos = await playerPos(name);
    const origin = buildOrigin(pos);
    if (Math.abs(origin.x - pos.x) + Math.abs(origin.z - pos.z) < 3) origin.x = pos.x + 4;
    const box = shapeBox(id, origin);
    const fills = shapeFills(id, origin, { kids, extraBlocks: extraOn() });
    if (!fills.length) return { ok: false, error: 'That build uses a block that is not allowed.' };
    const snapBox = expandBox(flattenBox(box), 0, 0, 0);
    const park = nextPark(snapBox);
    await snapshotBox(snapBox, park);
    const flat = await flattenForBuild(box, origin.y);
    for (const cmd of flat.cmds || []) await rcon(cmd);
    for (const cmd of fills) await rcon(cmd);
    rememberUndo(name, { box: snapBox, park, game: '' });
    await keepStarterFriends();
    return { ok: true, shape: id, origin, box };
  }

  async function buildWorldPack(name, pack, { kids = true } = {}) {
    if (!PLAYER_NAME.test(String(name || ''))) return { ok: false, error: 'That player name is not allowed.' };
    const id = String(pack || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
    if (!WORLD_PACKS[id]) return { ok: false, error: 'Pick family_flat, fort_battle, streamer_stage, or mega_collab.' };
    const pos = await playerPos(name);
    const half = Math.ceil(Number(String(WORLD_PACKS[id].size).split(' x ')[0]) / 2);
    const origin = { x: Math.floor(pos.x) + half + 8, y: clampY(pos.y), z: Math.floor(pos.z) };
    const planned = await collectWorldPackCommands(id, origin, { pg: !!kids, extraBlocks: extraOn() });
    if (!planned || !planned.cmds.length) return { ok: false, error: 'That pack did not finish.' };
    const box = planned.bounds;
    const snapBox = expandBox(flattenBox(box), 0, 0, 0);
    const park = nextPark(snapBox);
    await snapshotBox(snapBox, park);
    const flat = await flattenForBuild(box, origin.y);
    for (const cmd of flat.cmds || []) await rcon(cmd);
    for (const cmd of planned.cmds) await rcon(cmd);
    rememberUndo(name, { box: snapBox, park, game: '' });
    await keepStarterFriends();
    return { ok: true, pack: id, name: planned.name, origin, box, size: planned.size, ready: planned.ready, commands: planned.cmds.length };
  }

  function nextPark(box) {
    const slot = state.undoSlot++;
    const spanX = Math.max(UNDO_SLOT, (box ? box.x2 - box.x1 + 1 : UNDO_SLOT) + 16);
    return { x: UNDO_PARK.x + slot * spanX, y: UNDO_PARK.y, z: UNDO_PARK.z, spanX, spanZ: Math.max(UNDO_SLOT, (box ? box.z2 - box.z1 + 1 : UNDO_SLOT) + 16) };
  }

  async function forceloadBox(x1, z1, x2, z2, add = true) {
    const step = 256;
    for (let x = x1; x <= x2; x += step) {
      for (let z = z1; z <= z2; z += step) {
        await rcon((add ? 'forceload add ' : 'forceload remove ') + x + ' ' + z + ' ' + Math.min(x2, x + step - 1) + ' ' + Math.min(z2, z + step - 1));
      }
    }
  }

  async function snapshotBox(box, park) {
    const spanX = Math.max(31, box.x2 - box.x1);
    const spanZ = Math.max(31, box.z2 - box.z1);
    await forceloadBox(park.x, park.z, park.x + spanX, park.z + spanZ, true);
    for (const part of cloneChunks(box)) {
      await rcon('clone ' + part.x1 + ' ' + part.y1 + ' ' + part.z1 + ' ' + part.x2 + ' ' + part.y2 + ' ' + part.z2 + ' ' + (park.x + (part.x1 - box.x1)) + ' ' + (park.y + (part.y1 - box.y1)) + ' ' + (park.z + (part.z1 - box.z1)));
    }
  }

  async function releasePark(park) {
    if (!park) return;
    try { await forceloadBox(park.x, park.z, park.x + (park.spanX || 31), park.z + (park.spanZ || 31), false); } catch { /* the snapshot is already restored or gone */ }
  }

  function rememberUndo(name, snap) {
    state.lastUndo = snap;
    state.undoStack.push(snap);
    while (state.undoStack.length > UNDO_CAP) {
      const old = state.undoStack.shift();
      releasePark(old && old.park);
    }
    if (PLAYER_NAME.test(String(name || ''))) {
      const stack = state.undoByPlayer.get(name) || [];
      stack.push(snap);
      while (stack.length > UNDO_CAP) {
        const old = stack.shift();
        releasePark(old && old.park);
      }
      state.undoByPlayer.set(name, stack);
    }
  }

  async function restoreSnap(snap) {
    if (!snap) return false;
    const box = snap.box;
    const park = snap.park;
    for (const part of cloneChunks(box)) {
      await rcon('clone ' + (park.x + (part.x1 - box.x1)) + ' ' + (park.y + (part.y1 - box.y1)) + ' ' + (park.z + (part.z1 - box.z1)) + ' ' + (park.x + (part.x2 - box.x1)) + ' ' + (park.y + (part.y2 - box.y1)) + ' ' + (park.z + (part.z2 - box.z1)) + ' ' + part.x1 + ' ' + part.y1 + ' ' + part.z1);
    }
    if (snap.game === 'carnival') {
      await rcon('kill @e[type=minecart,x=' + box.x1 + ',y=' + box.y1 + ',z=' + box.z1 + ',dx=' + (box.x2 - box.x1) + ',dy=' + (box.y2 - box.y1) + ',dz=' + (box.z2 - box.z1) + ']');
    }
    await releasePark(park);
    return true;
  }

  function dropSnap(snap) {
    if (!snap) return;
    state.undoStack = state.undoStack.filter((item) => item !== snap);
    for (const [name, stack] of state.undoByPlayer) {
      state.undoByPlayer.set(name, stack.filter((item) => item !== snap));
    }
    if (state.lastUndo === snap) state.lastUndo = state.undoStack[state.undoStack.length - 1] || null;
  }

  async function clearActiveGame() {
    if (!state.activeGame) return false;
    const snap = state.activeGame;
    await restoreSnap(snap);
    dropSnap(snap);
    state.activeGame = null;
    return true;
  }

  async function spawnMiniGame(name, game, { kids = true } = {}) {
    if ((!MINI_GAMES.includes(game) && game !== 'treasure') || game === 'riddle') return { ok: false, error: 'Pick obby, race, hide, riddle, tag, carnival, or treasure.' };
    const who = PLAYER_NAME.test(String(name || '')) ? name : state.lastPlayer;
    if (!PLAYER_NAME.test(String(who || ''))) return { ok: false, error: 'Join the private world first, then start a mini-game.' };
    await clearActiveGame();
    const pos = await playerPos(who);
    const origin = buildOrigin(pos);
    const plan = miniGamePlan(game, origin, { kids });
    if (!plan.cmds.length) return { ok: false, error: 'That mini-game uses a block that is not allowed.' };
    const box = plan.box;
    if ((box.x2 - box.x1 + 1) > GAME_SPAN.w || (box.y2 - box.y1 + 1) > GAME_SPAN.h || (box.z2 - box.z1 + 1) > GAME_SPAN.d) {
      return { ok: false, error: 'That mini-game is too big to spawn safely.' };
    }
    const park = nextPark(box);
    await snapshotBox(box, park);
    for (const cmd of plan.cmds) await rcon(cmd);
    for (const cmd of arcadeStartCommands(game)) await rcon(cmd);
    const snap = { box, park, game, origin, finish: plan.finish };
    rememberUndo(who, snap);
    state.activeGame = snap;
    if (game === 'treasure') {
      const hide = treasureHidePlan(origin, { buried: true, mountain: (origin.x + origin.z) % 2 === 0, seed: origin.x + 3 });
      state.hunt = { chest: hide, last: hide.dist };
    }
    startGameWatch(who);
    return { ok: true, game, origin, box, finish: plan.finish };
  }

  function startGameWatch(name) {
    stopGameWatch();
    state.gameWatch = setInterval(() => { Promise.resolve(tickGame(name)).catch(() => {}); }, 1500);
    state.gameWatch.unref?.();
  }
  function stopGameWatch() {
    if (state.gameWatch) clearInterval(state.gameWatch);
    state.gameWatch = null;
  }
  async function tickGame(name) {
    if (!state.activeGame) return;
    const pos = await playerPos(name);
    if (state.activeGame.game === 'treasure' && state.hunt) {
      const d = Math.round(Math.hypot(pos.x - state.hunt.chest.x, pos.z - state.hunt.chest.z));
      const hint = hotColdHint(d, state.hunt.last);
      state.hunt.last = d;
      await rcon('title ' + name + ' actionbar {"text":"' + hint.replace(/"/g, '') + '","color":"gold"}');
      if (d <= 3) {
        for (const cmd of confettiCommands()) await rcon(cmd);
        await say('[AI Buddy] You found the treasure!');
        state.hunt = null;
      }
      return;
    }
    if (state.activeGame.finish && nearPad(pos, state.activeGame.finish)) {
      for (const cmd of confettiCommands()) await rcon(cmd);
      await say('[AI Buddy] You reached the finish!');
    }
    if (state.activeGame.game === 'tag') {
      await rcon('effect give ' + name + ' glowing 2 0 true');
    }
  }

  async function undoLast(name = '') {
    let snap = null;
    if (PLAYER_NAME.test(String(name || ''))) {
      const stack = state.undoByPlayer.get(name) || [];
      snap = stack.pop() || null;
      state.undoByPlayer.set(name, stack);
    }
    if (!snap && !PLAYER_NAME.test(String(name || ''))) snap = state.undoStack.pop() || state.lastUndo;
    if (!snap) return { ok: false, error: 'There is no build to undo yet.' };
    await restoreSnap(snap);
    if (state.activeGame && state.activeGame === snap) state.activeGame = null;
    dropSnap(snap);
    state.lastUndo = state.undoStack[state.undoStack.length - 1] || null;
    return { ok: true };
  }

  function gameView() {
    return { active: !!(state.activeGame || false), game: state.activeGame ? state.activeGame.game : '', lastPlayer: state.lastPlayer };
  }

  function takeLines(chunk, carry) {
    const next = carry + String(chunk);
    const lines = next.split(/\r?\n/);
    return { lines: lines.slice(0, -1), rest: lines[lines.length - 1] || '' };
  }

  async function start(wanted) {
    if (!view().eula) return { ok: false, error: 'Accept the Minecraft EULA first.' };
    if (state.starting) return { ok: true, ...view() };
    const saved = exists(versionPath()) ? fs.readFileSync(versionPath(), 'utf8').trim() : '';
    if (state.running && wanted && saved && wanted !== saved) {
      await stop();
      state.version = wanted;
    }
    if (state.running) return { ok: true, ...view() };
    state.starting = true;
    try {
      const java = await findJava();
      if (!java.ok) return { ok: false, error: state.message, download: JAVA_DOWNLOAD };
      const label = wanted || saved || 'Minecraft';
      state.message = 'Gathering info for Minecraft ' + label + '...';
      if (!exists(jarPath()) || (wanted && wanted !== saved) || !saved) {
        state.message = 'Downloading ' + label + ' server...';
        const got = await downloadJar(wanted);
        if (!got.ok) return got;
      }
      const password = readPassword();
      state.firstStart = !savedWorldExists(state.version || wanted);
      state.starterPlaced = false;
      fs.writeFileSync(propsPath(), serverPropertiesText(password, state.version || wanted, modeNow(), typeNow()), { mode: 0o600 });
      state.message = 'Starting ' + (state.version || label) + ' private world...';
      const mem = lowSpec() ? '-Xmx1G' : '-Xmx2G';
      const child = spawnImpl(java.bin, ['-Xms512M', mem, '-jar', 'server.jar', 'nogui'], { cwd: worldDir, stdio: ['pipe', 'pipe', 'pipe'] });
      state.child = child;
      state.running = true;
      state.ready = false;
      state.feedbackOff = false;
      state.log = '';
      let outCarry = '';
      let errCarry = '';
      const onLine = (line) => {
        state.log = (state.log + line + '\n').slice(-4000);
        if (/Done \(/i.test(line)) {
          state.ready = true;
          state.message = 'The private world is ready.';
          if (!state.feedbackOff) {
            state.feedbackOff = true;
            Promise.resolve(rcon('gamerule sendCommandFeedback false')).catch(() => {});
          }
          Promise.resolve(revokeAppOps()).catch(() => {});
          Promise.resolve(afterReady()).catch(() => {});
          Promise.resolve(listPlayers()).catch(() => {});
          startPlayerWatch();
        }
        else if (/UnsupportedClassVersionError/i.test(line)) {
          state.ready = false;
          state.running = false;
          state.message = plainWorldError(line);
        }
        const joined = JOIN_LINE.exec(line);
        if (joined) {
          if (!isWorldBuddyName(joined[1])) {
            state.lastPlayer = joined[1];
            if (!state.players.includes(joined[1])) state.players.push(joined[1]);
            Promise.resolve(ensureBuddy(joined[1])).catch(() => {});
            Promise.resolve(listPlayers()).catch(() => {});
          }
        }
        const left = /^\[[^\]]+\] \[Server thread\/INFO\]: ([A-Za-z0-9_]{1,16}) left the game$/.exec(line);
        if (left && !isWorldBuddyName(left[1])) {
          state.players = state.players.filter((n) => n !== left[1]);
          if (state.lastPlayer === left[1]) state.lastPlayer = state.players[0] || '';
          Promise.resolve(dismissBuddy(left[1])).catch(() => {});
          Promise.resolve(listPlayers()).catch(() => {});
        }
        const chat = CHAT_LINE.exec(line);
        if (!chat || typeof onChat !== 'function') return;
        const name = chat[1];
        const text = chat[2];
        if (text.startsWith('/')) return;
        if (PLAYER_NAME.test(name)) {
          state.lastPlayer = name;
        }
        const last = chatCool.get(name) || 0;
        if (now() - last < 2000) return;
        chatCool.set(name, now());
        Promise.resolve(onChat(name, text)).catch(() => {});
      };
      child.stdout?.on?.('data', (chunk) => {
        const part = takeLines(chunk, outCarry);
        outCarry = part.rest;
        for (const line of part.lines) onLine(line);
      });
      child.stderr?.on?.('data', (chunk) => {
        const part = takeLines(chunk, errCarry);
        errCarry = part.rest;
        for (const line of part.lines) onLine(line);
      });
      child.on?.('error', (err) => {
        state.running = false;
        state.ready = false;
        state.child = null;
        state.message = plainWorldError(err && err.message);
      });
      child.on?.('exit', () => {
        const failed = !state.ready;
        state.running = false;
        state.ready = false;
        state.child = null;
        if (failed) state.message = plainWorldError(state.log);
      });
      child.unref?.();
      return { ok: true, ...view() };
    } finally { state.starting = false; }
  }

  function waitExit(child, ms) {
    if (!child) return Promise.resolve(true);
    if (!child.pid && typeof child.kill !== 'function') return Promise.resolve(true);
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), ms);
      child.on?.('exit', () => { clearTimeout(timer); resolve(true); });
    });
  }

  async function stop() {
    const child = state.child;
    if (child && child.stdin && typeof child.stdin.write === 'function') {
      try { child.stdin.write('stop\n'); } catch { /* the process may already be gone */ }
    }
    let exited = await waitExit(child, child && child.pid ? 8000 : 20);
    if (!exited && child && typeof child.kill === 'function') {
      try { child.kill('SIGTERM'); } catch { /* already gone */ }
      exited = await waitExit(child, 2000);
    }
    if (!exited && child && typeof child.kill === 'function') {
      try { child.kill('SIGKILL'); } catch { /* already gone */ }
      await waitExit(child, 1000);
    }
    state.running = false;
    state.ready = false;
    state.child = null;
    state.feedbackOff = false;
    stopGameWatch();
    stopPlayerWatch();
    playerSyncGen += 1;
    state.players = [];
    Promise.resolve(notifyPlayers()).catch(() => {});
    state.message = 'The private world is stopped.';
    return { ok: true, ...view() };
  }

  async function waitRcon(tries = 12) {
    for (let i = 0; i < tries; i++) {
      if (await probeRcon()) return true;
      await sleep(80);
    }
    return false;
  }

  async function blockIs(x, y, z, block) {
    const out = String(await rcon('execute if block ' + x + ' ' + y + ' ' + z + ' ' + block));
    return /passed/i.test(out) && !/failed/i.test(out);
  }

  async function findStarterOrigin() {
    const fallback = { x: 0, y: 64, z: 0 };
    if (savedType() === 'flat' || savedType() === 'huge_flat') return fallback;
    try {
      for (const cmd of starterForceloadCommands()) await rcon(cmd);
      const cmds = starterSurfaceProbeCommands();
      for (const cmd of cmds.slice(0, 3)) await rcon(cmd);
      const pos = parsePlayerPos(await rcon(cmds[3]));
      await rcon(cmds[4]);
      let origin = originFromSurfacePos(pos, fallback);
      const wet = await blockIs(origin.x, origin.y, origin.z, 'water')
        || await blockIs(origin.x, origin.y + 1, origin.z, 'water')
        || await blockIs(origin.x, origin.y, origin.z, 'kelp')
        || await blockIs(origin.x, origin.y, origin.z, 'seagrass');
      if (wet) {
        origin = { x: origin.x, y: Math.max(origin.y + 1, 63), z: origin.z };
        for (const cmd of starterDryPadCommands(origin)) await rcon(cmd);
      }
      return origin;
    } catch {
      return fallback;
    }
  }

  async function villagePresent(origin) {
    return blockIs(origin.x, origin.y + 1, origin.z, 'lantern')
      || blockIs(origin.x, origin.y, origin.z, 'cobblestone');
  }

  async function friendCount(friend) {
    return parseEntityCount(await rcon(starterFriendPresentCommand(friend)));
  }

  async function waitForStarterFriends() {
    for (let i = 0; i < 20; i++) {
      const n = parseEntityCount(await rcon(starterFriendsPresentCommand()));
      if (n == null) return;
      if (n > 0) return;
      await sleep(100);
    }
  }

  async function keepStarterFriends() {
    const origin = state.starterOrigin || { x: 0, y: 64, z: 0 };
    for (const cmd of starterForceloadCommands()) await rcon(cmd);
    await waitForStarterFriends();
    for (const friend of STARTER_FRIENDS) {
      let count = await friendCount(friend);
      for (let i = 0; count === 0 && i < 12; i++) {
        await sleep(100);
        count = await friendCount(friend);
      }
      if (count == null) {
        for (const cmd of starterFriendUnstickCommands(friend, origin)) await rcon(cmd);
        continue;
      }
      if (count > 1) {
        for (const cmd of starterFriendCullCommands(friend)) await rcon(cmd);
      }
      if (count === 0) await rcon(starterFriendSummon(friend, origin));
      for (const cmd of starterFriendUnstickCommands(friend, origin)) await rcon(cmd);
    }
  }

  async function afterReady() {
    if (state.starterPlaced) {
      await keepStarterFriends();
      return;
    }
    await waitRcon();
    const marker = path.join(worldDir, 'starter-placed.txt');
    const needed = path.join(worldDir, 'starter-needed.txt');
    if (state.firstStart) {
      try { fs.writeFileSync(needed, 'needed\n'); } catch { /* the next start can try again */ }
    }
    const origin = await findStarterOrigin();
    state.starterOrigin = origin;
    const shouldPlace = state.firstStart || exists(needed) || (exists(marker) === false && state.firstStart);
    if (shouldPlace && !(await villagePresent(origin))) {
      if (savedType() === 'huge_flat' && state.firstStart) {
        for (const cmd of hugeFlatCommandIter(origin)) await rcon(cmd);
      }
      const village = starterVillagePlan(origin);
      for (const cmd of village.cmds) await rcon(cmd);
    }
    const placed = await villagePresent(origin) || shouldPlace;
    if (placed) {
      try { fs.writeFileSync(marker, 'placed\n'); } catch { /* the next start can try again */ }
      try { if (exists(needed)) fs.unlinkSync(needed); } catch { /* ignore */ }
    }
    if (placed || exists(marker)) await keepStarterFriends();
    state.starterPlaced = true;
  }

  let playerSyncGen = 0;
  let listPlayersChain = Promise.resolve([]);

  function listPlayers() {
    const run = listPlayersChain.then(() => listPlayersNow(), () => listPlayersNow());
    listPlayersChain = run.then((rows) => rows, () => state.players.slice());
    return run;
  }

  async function listPlayersNow() {
    const gen = playerSyncGen;
    if (!state.running) {
      state.players = [];
      await notifyPlayers();
      return [];
    }
    const out = await rcon('list');
    if (gen !== playerSyncGen || !state.running) return state.players.slice();
    const m = String(out || '').match(/:\s*(.*)$/);
    if (m) state.players = m[1].split(',').map((s) => s.trim()).filter((n) => PLAYER_NAME.test(n) && !isWorldBuddyName(n));
    await notifyPlayers();
    return state.players.slice();
  }

  async function notifyPlayers() {
    if (typeof onPlayers !== 'function') return;
    const gen = playerSyncGen;
    const names = state.running ? state.players.slice() : [];
    const rows = [];
    for (const name of names) {
      let pos;
      try { pos = parsePlayerPos(await rcon('data get entity ' + name + ' Pos')) || undefined; } catch { pos = undefined; }
      rows.push(pos ? { name, pos } : { name });
    }
    if (gen !== playerSyncGen) {
      if (!state.running) await onPlayers([]);
      return;
    }
    const latest = state.running ? state.players.slice() : [];
    if (latest.length !== names.length || latest.some((name, i) => name !== names[i])) return;
    await onPlayers(state.running ? rows : []);
  }

  function playersNow() {
    return state.players.slice();
  }

  function startPlayerWatch() {
    stopPlayerWatch();
    state.playerWatch = setInterval(() => {
      Promise.resolve(listPlayers()).catch(() => {});
      if (state.starterPlaced) Promise.resolve(keepStarterFriends()).catch(() => {});
    }, 2000);
    state.playerWatch.unref?.();
    startBuddyWatch();
  }
  function stopPlayerWatch() {
    if (state.playerWatch) clearInterval(state.playerWatch);
    state.playerWatch = null;
    stopBuddyWatch();
  }
  function startBuddyWatch() {
    stopBuddyWatch();
    state.buddyWatch = setInterval(() => {
      const names = state.players.slice();
      for (const who of names) {
        if (isWorldBuddyName(who)) continue;
        Promise.resolve(tickBuddy(who)).catch(() => {});
      }
    }, 1500);
    state.buddyWatch.unref?.();
  }
  function stopBuddyWatch() {
    if (state.buddyWatch) clearInterval(state.buddyWatch);
    state.buddyWatch = null;
  }

  async function dismissBuddy(name) {
    if (!PLAYER_NAME.test(String(name || ''))) return;
    for (const cmd of dismissBuddyCommands(name)) await rcon(cmd);
  }

  async function ensureBuddy(name) {
    const pos = await playerPos(name);
    for (const cmd of summonBuddyCommands(pos, name)) await rcon(cmd);
    state.buddyOn = true;
    return tickBuddy(name);
  }

  async function tickBuddy(name) {
    if (!PLAYER_NAME.test(String(name || state.lastPlayer || ''))) return { ok: false };
    const who = PLAYER_NAME.test(String(name || '')) ? name : state.lastPlayer;
    const player = await playerPos(who);
    const buddy = parseEntityPos(await rcon('data get entity @e[tag=' + playerBuddyTag(who) + ',limit=1] Pos'));
    for (const cmd of unstickCommands(player, buddy, who)) await rcon(cmd);
    for (const cmd of followCommands(who, buddy, player)) await rcon(cmd);
    return { ok: true };
  }

  async function waveBuddy() {
    const who = state.lastPlayer || (state.players[0] || '');
    for (const cmd of waveCommands(who)) await rcon(cmd);
    return { ok: true };
  }

  async function flyBuddy(name) {
    const who = name || state.lastPlayer;
    const pos = await playerPos(who);
    if (typeof companionFly === 'function') {
      try {
        const real = await companionFly(who, pos);
        if (real && real.ok) return { ok: true, real: true };
      } catch { /* armour-stand fallback below */ }
    }
    for (const cmd of flyAlongCommands(pos, who)) await rcon(cmd);
    await rcon('tp @e[tag=' + playerBuddyTag(who) + ',limit=1] ' + Math.round(pos.x + 2) + ' ' + Math.round((pos.y || 64) + 8) + ' ' + Math.round(pos.z));
    return { ok: true, real: false };
  }

  async function huntHint(name) {
    if (!state.hunt) return { ok: false, hint: 'There is no treasure hunt running.' };
    const pos = await playerPos(name || state.lastPlayer);
    const d = Math.round(Math.hypot(pos.x - state.hunt.chest.x, pos.z - state.hunt.chest.z));
    const hint = hotColdHint(d, state.hunt.last);
    state.hunt.last = d;
    return { ok: true, hint, distance: d };
  }

  function deleteWorld(confirm) {
    if (state.running) return { ok: false, error: 'Stop the private world before deleting it.' };
    if (confirm !== true) return { ok: false, error: 'Deleting the saved world needs a clear yes.' };
    const folder = worldFolderName(state.version || (exists(versionPath()) ? fs.readFileSync(versionPath(), 'utf8').trim() : ''));
    for (const name of [folder, 'world']) {
      const world = path.join(worldDir, name);
      if (exists(world)) fs.rmSync(world, { recursive: true, force: true });
    }
    return { ok: true, deleted: true };
  }

  function detectRunningClient() {
    if (platform !== 'win32' || typeof execFileImpl !== 'function') return;
    try {
      execFileImpl('powershell.exe', ['-NoProfile', '-Command', 'Get-Process | Where-Object { $_.MainWindowTitle } | Select-Object -ExpandProperty MainWindowTitle'], { timeout: 2500 }, (err, stdout) => {
        if (err) return;
        for (const line of String(stdout || '').split(/\r?\n/)) {
          const ver = parseMinecraftWindowTitle(line);
          if (ver) { state.runningClientVersion = ver; break; }
        }
      });
    } catch { /* a missing PowerShell just leaves the launcher order */ }
  }
  detectRunningClient();

  return { view, acceptEula, start, stop, deleteWorld, findJava, worldDir, readPassword, propsPath, probeRcon, say, rcon, grantOp, revokeAppOps, buildShape, buildWorldPack, undoLast, spawnMiniGame, clearActiveGame, gameView, applyGameMode, runSafe, writeProps, listPlayers, playersNow, ensureBuddy, tickBuddy, waveBuddy, flyBuddy, huntHint, afterReady };
}

export function createMateWorld({ now = () => Date.now() } = {}) {
  const state = { host: '127.0.0.1', owner: '', connected: false, warning: '', lastChat: 0 };
  function connect({ host, owner, pinOk }) {
    if (!pinOk) return { ok: false, error: 'A parent PIN is required to join a mate\'s world.' };
    const kind = mateHostKind(host);
    if (kind === 'bad') return { ok: false, error: 'Type a home address such as 192.168.1.20.' };
    const name = String(owner || '').trim();
    if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) return { ok: false, error: 'Type the owner Minecraft name.' };
    state.host = kind === 'local' ? '127.0.0.1' : String(host).trim();
    state.owner = name;
    state.connected = true;
    state.warning = kind === 'public' ? 'That address is on the public internet. Only continue if a parent trusts this server.' : '';
    return { ok: true, host: state.host, owner: state.owner, kind, warning: state.warning };
  }
  function allowChat(player) {
    if (!state.connected) return { ok: false, error: 'No mate world is connected.' };
    if (String(player || '') !== state.owner) return { ok: false, error: 'Only the owner name can give commands.' };
    if (now() - state.lastChat < 2000) return { ok: false, error: 'Wait a moment before the next chat line.' };
    state.lastChat = now();
    return { ok: true };
  }
  function view() { return { host: state.host, owner: state.owner, connected: state.connected, warning: state.warning }; }
  return { connect, allowChat, view };
}
