#!/usr/bin/env node
// 1-command release builder: node scripts/build-release.mjs [--out <folder>]
// What this file does: packs the app into Simple-AI-Bridge-v<version>.zip plus a SHA256SUMS.txt next to it, in
// dist-release/ by default (git-ignored). Inside the zip there is also a SHA256SUMS.txt listing every file, so the
// "Verify Files" button can check a downloaded copy.
// What it leaves out, always: config.json (and any config.*.json except the example), data/, .env files, *.bak
// backups, *.log and logs/, node_modules/, .git/, *.tmp, keys, earlier releases and drafts. Before writing anything it
// scans every file for things that look like real API keys, tokens, webhook links or private keys and stops if it
// finds one. It also stops on personal details (an email address, a home folder path with a real user name, a phone
// number, a street address, map coordinates, or a home-network IP address that is not one of the generic examples
// used in the docs and tests) and on old licence wording that the public copy must not use.
// v0.8.3: there is NO list of private words or names in here (not even as fingerprints): only generic patterns.
// Only the files and folders named in RELEASE_ROOT_FILES / RELEASE_DIRS are ever zipped, so a stray extra folder or
// file sitting in the app folder can never end up in the download. The test suite (test.mjs) is included, so
// "npm test" works straight from the zip; it holds only generic checks and goes through the same leak scan.
// How: pure Node.js (zlib for compression, our own tiny zip writer). No zip program, no npm packages, no network
// calls, no telemetry. Same input gives the same zip (fixed file dates), so anyone can rebuild and compare.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { listAppFiles, sha256, sumsText } from '../src/peace-of-mind.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET_PATTERNS = [
  ['a Google API key', /AIza[0-9A-Za-z_-]{30,}/], ['an OpenAI-style key', /\bsk-(proj-)?[A-Za-z0-9_-]{20,}/],
  ['a Discord bot token', /\b[MNO][A-Za-z\d_-]{23,27}\.[A-Za-z\d_-]{6}\.[A-Za-z\d_-]{27,}\b/], ['a real Discord webhook', /discord(app)?\.com\/api\/webhooks\/\d{15,}\/[A-Za-z0-9_-]{30,}/],
  ['a GitHub / Slack token', /\bghp_[A-Za-z0-9]{30,}|\bxox[abp]-[A-Za-z0-9-]{10,}/], ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['an email address', /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z0-9.-]*[A-Za-z]{2,}/],
  ['old licence wording (the public copy is simply "30-day free trial, then A$5/mo or A$80 lifetime")', new RegExp('hono' + 'u?r[ -]system|no hard ' + 'lock|never ' + 'locks?|honour-' + 'based', 'i')],
];
// v0.8.3 personal-detail patterns (generic, no names). Each is [what, global regex, optional "is this one fine?" check].
// Home folder user names that are obviously made-up examples (docs and test fixtures) are allowed.
export const GENERIC_USERS = new Set(['someone', 'alice', 'bob', 'you', 'yourname', 'user', 'username', 'me', 'example', 'name', 'runner', 'steve', 'alex']);
// Home-network addresses used as made-up examples in the docs and tests. Any OTHER private address stops the build.
export const GENERIC_PRIVATE_IPS = new Set(['10.0.0.0', '172.16.0.0', '192.168.0.0', '10.0.0.1', '10.0.0.2', '10.0.0.5', '10.0.0.9', '10.1.2.3', '10.2.3.4',
  '172.16.0.1', '172.16.0.9', '172.31.9.9', '172.31.255.1', '172.31.255.255', '192.168.0.1', '192.168.0.7', '192.168.1.1', '192.168.1.2', '192.168.1.5',
  '192.168.1.20', '192.168.1.50', '192.168.1.77', '192.168.1.78', '192.168.1.99', '192.168.50.60']);
const validIp = (ip) => ip.split('.').every((o) => Number(o) <= 255);
// v0.8.4 (M3/N16): expanded personal patterns (AU phones, case-insensitive streets + PO Box, 2-decimal coords, IPv6 ULA, CGNAT, ~user, /HOME/).
export const GENERIC_CGNAT_IPS = new Set(['100.64.0.1', '100.64.1.1', '100.64.0.0', 'fc00::']);
const validCoordPair = (m) => { const a = parseFloat(m[1]), b = parseFloat(m[2]); return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a) <= 90 && Math.abs(b) <= 180; };
export const PERSONAL_PATTERNS = [
  ['a home folder path with a real user name', /(?:\/home\/|\/Users\/|\b[A-Za-z]:\\{1,2}Users\\{1,2}|(?<![A-Za-z0-9_.%])~)([A-Za-z][A-Za-z0-9._-]{1,})/gi, (m) => GENERIC_USERS.has(m[1].toLowerCase())],
  ['a phone number', /(?<![\w.+])(?:\+?61[ .-]?\(?0?[2-9]\)?[ .-]?\d{3,4}[ .-]?\d{3,4}|\+\d{1,3}[ .-]?\(?\d{1,4}\)?[ .-]?\d{3,4}[ .-]?\d{3,4}|\(0\d\)[ .-]?\d{4}[ .-]?\d{4}|04\d{2}[ .-]?\d{3}[ .-]?\d{3}|0[2378][ .-]\d{4}[ .-]\d{4}|\(\d{3}\) ?\d{3}-\d{4}|\d{3}-\d{3}-\d{4})(?![\w.])/g],
  ['a street address', /\b(?:\d{1,5}[A-Za-z]? [A-Za-z]{3,}(?: [A-Za-z]{2,})? (?:Street|St|Road|Rd|Avenue|Ave|Drive|Dr|Court|Ct|Crescent|Cres|Parade|Pde|Highway|Hwy|Boulevard|Blvd|Terrace|Tce|Close|Lane|Ln|Way|Place|Pl)|P\.?O\.? Box \d{1,6})\b/gi],
  ['map coordinates', /(?<![\w.])(-?\d{1,2}\.\d{2,})\s*,\s*(-?\d{1,3}\.\d{2,})(?![\w.])|"?(?:latitude|longitude|lat|lng|lon)"?\s*[:=]\s*-?\d{1,3}\.\d{2,}/gi, (m) => m[1] !== undefined && !validCoordPair(m)],
  ['a home-network IP address that is not a generic example', /(?<![\w.])(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}(?![\w.]*\d)/g, (m) => !validIp(m[0]) || GENERIC_PRIVATE_IPS.has(m[0])],
  ['a CGNAT / private IPv6 address', /(?<![\w.])100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}(?![\w.]*\d)|(?<![A-Za-z0-9:])f[cd][0-9a-f]{2}:[0-9a-f:]*:/gi, (m) => GENERIC_CGNAT_IPS.has(m[0])],
];
/** Problems in one file's text (secrets, personal details, old licence wording). Exported for the tests. */
export function leakCheck(name, text) {
  if (/\.(png|gif|jpe?g|webp|ico|rbxl)$/i.test(name)) return [];
  const out = [];
  for (const [what, re] of SECRET_PATTERNS) if (re.test(text)) out.push(name + ' looks like it contains ' + what);
  for (const [what, re, fine] of PERSONAL_PATTERNS) {
    for (const m of text.matchAll(re)) { if (fine && fine(m)) continue; out.push(name + ' looks like it contains ' + what + ' (' + m[0].slice(0, 40) + ')'); break; }
  }
  return out;
}
/** v0.8.3: the ONLY top-level files and folders that may go into the release zip (an explicit allowlist). */
export const RELEASE_ROOT_FILES = ['.gitattributes', '.gitignore', 'AGENT.md', 'CHANGELOG.md', 'FAQ.md', 'HELP.md', 'LICENSE', 'README.md', 'SECURITY.md', 'SETUP.md', '01 - DOUBLE CLICK TO START.bat', 'Start-SimpleAIBridge.command',
  'config.example.json', 'llms.txt', 'mcp-stdio.mjs', 'package.json', 'server.mjs', 'setup.mjs', 'start-simple-ai-bridge.sh', 'test.mjs', 'wait-for-bridge.mjs', 'THIRD-PARTY-NOTICES.txt'];
export const RELEASE_DIRS = ['companion', 'docs', 'locales', 'packs', 'public', 'relay', 'roblox', 'scripts', 'skills', 'src'];
/** v0.8.4 (M3/N16): exact file-level allowlist so nested stray files inside src/ or public/ can NEVER ship. */
export const RELEASE_FILES = new Set([
  ...RELEASE_ROOT_FILES,
  'packs/coop-capture-the-wool.json', 'packs/coop-floor-is-lava.json', 'packs/coop-lucky-drop-chaos.json',
  'packs/coop-parkour-sprint.json', 'packs/coop-team-build-off.json', 'packs/coop-treasure-hunt.json', 'packs/coop-zombie-wave-defense.json',
  'packs/persona-dramatic-narrator.json', 'packs/persona-friendly-kids-builder.json', 'packs/persona-game-show-host.json',
  'packs/persona-grumpy-dwarf.json', 'packs/persona-tactical-commander.json',
  'locales/en.json', 'locales/es.json', 'locales/pt-BR.json',
  'public/calm.css', 'public/calm.html', 'public/calm.js',
  'public/index.html', 'public/overlay-scoreboard.html', 'public/overlay-subtitles.html', 'public/overlay.html', 'public/remote.html',
  'relay/cloudflare-worker.mjs', 'relay/wrangler.toml',
  'scripts/build-release.mjs',
  'companion/README.md', 'companion/package.json', 'companion/squad.cjs', 'companion/buddy-brain.cjs', 'docs/AI-PARKOUR-SKILL.md', 'docs/media/01-first-run-safe-mode.png', 'docs/media/02-peace-of-mind-safety.png', 'docs/media/03-verify-files-warning-check.png', 'docs/media/04-spend-cap-and-undo.png', 'docs/media/05-local-ai-lessons.png', 'docs/media/safety-and-warnings.gif', 'docs/media/in-game-chaos-stage.png', 'docs/media/in-game-floor-is-lava-squad.png', 'docs/media/in-game-family-flat-plots.png',
  'docs/FREE-AI-STARTER.md',
  'packs/arcade/carnival.json',
  'roblox/SimpleAIBridge.luau', 'roblox/starter.rbxlx', 'roblox/starter.rbxl',
  'skills/wave-hello.json', 'skills/small-house.json', 'skills/roblox-block.json',
  'src/addon-packs.mjs', 'src/arcade.mjs', 'src/builds.mjs', 'src/calm-api.mjs', 'src/calm-safety.mjs', 'src/calm-store.mjs', 'src/carnival.mjs', 'src/catalog.mjs', 'src/roblox-blocks.mjs', 'src/capture-the-wool.mjs', 'src/home-guard.mjs', 'src/locales-pack.mjs', 'src/local-ai.mjs', 'src/launch.mjs', 'src/minecraft-lan.mjs', 'src/motion.mjs', 'src/referees.mjs', 'src/roblox-cloud.mjs', 'src/skills.mjs', 'src/updates.mjs', 'src/voice-offline.mjs', 'src/local-learning.mjs', 'src/ai-client.mjs', 'src/arenas.mjs', 'src/blocks.mjs', 'src/blueprints.mjs', 'src/npcs.mjs', 'src/signs.mjs', 'src/support-info.mjs', 'src/budget.mjs', 'src/cameraman.mjs', 'src/collab-smp.mjs',
  'src/compat.mjs', 'src/config-file.mjs', 'src/config.mjs', 'src/discord.mjs', 'src/features.mjs', 'src/fresh-start.mjs', 'src/judge.mjs', 'src/local-world.mjs', 'src/mini-games.mjs', 'src/roblox-starter.mjs',
  'src/lan-remote.mjs', 'src/lanes.mjs', 'src/license.mjs', 'src/net-guard.mjs', 'src/obs.mjs', 'src/peace-of-mind.mjs',
  'src/presets.mjs', 'src/pro-modes.mjs', 'src/rcon.mjs', 'src/sabotage.mjs', 'src/server-doctor.mjs', 'src/spend-sim.mjs',
  'src/stage23.mjs', 'src/stream-hooks.mjs', 'src/streamdeck.mjs', 'src/triggers.mjs', 'src/tts-packs.mjs', 'src/world-memory.mjs', 'src/world-packs.mjs',
  'src/full-builds.mjs', 'src/flatten.mjs', 'src/mc-games.mjs', 'src/starter-world.mjs', 'src/buddy-mc.mjs', 'src/controller.mjs', 'src/block-pack.mjs', 'src/home-play.mjs',
  'src/companion-host.mjs', 'src/extra-blocks.mjs', 'src/learning-setup.mjs', 'src/roblox-handshake.mjs',
  'skills/parkour-sprint.json', 'skills/home-obby.json', 'skills/home-treasure.json',
]);
/** True when a relative path (forward slashes) is allowed in the release zip. */
export function inRelease(rel) { return RELEASE_FILES.has(rel); }

// ---------------------------------------------------------------- tiny zip writer (stored + deflate, no zip64)
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
const DOS_TIME = 0, DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1; // fixed 2026-01-01 00:00 for reproducible zips
export function makeZip(entries) {
  const locals = [], centrals = []; let offset = 0;
  for (const { name, data, mode = 0o644 } of entries) {
    const nameBuf = Buffer.from(name, 'utf8'), deflated = zlib.deflateRawSync(data, { level: 9 });
    const useDeflate = deflated.length < data.length, body = useDeflate ? deflated : data, crc = crc32(data);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(useDeflate ? 8 : 0, 8);
    lh.writeUInt16LE(DOS_TIME, 10); lh.writeUInt16LE(DOS_DATE, 12); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nameBuf.length, 26); lh.writeUInt16LE(0, 28);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(0x031e, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(useDeflate ? 8 : 0, 10);
    ch.writeUInt16LE(DOS_TIME, 12); ch.writeUInt16LE(DOS_DATE, 14); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30); ch.writeUInt16LE(0, 32); ch.writeUInt16LE(0, 34); ch.writeUInt16LE(0, 36); ch.writeUInt32LE(((0o100000 | mode) << 16) >>> 0, 38); ch.writeUInt32LE(offset, 42);
    locals.push(lh, nameBuf, body); centrals.push(ch, nameBuf); offset += 30 + nameBuf.length + body.length;
  }
  const cd = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

/** Builds the release. Returns { zip, sums, files, bytes, version }. */
export function buildRelease({ root = ROOT, outDir = path.join(ROOT, 'dist-release') } = {}) {
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('package.json version looks wrong: ' + version);
  const resolvedOut = path.resolve(outDir);
  const files = listAppFiles(root).filter((f) => !path.resolve(root, f).startsWith(resolvedOut + path.sep)).filter(inRelease);
  if (files.includes('README_PITCH_DRAFT.md')) throw new Error('Drafts must not be in the release.');
  for (const need of ['server.mjs', 'package.json', 'README.md', 'llms.txt', 'config.example.json', 'public/index.html', 'public/remote.html']) if (!files.includes(need)) throw new Error('Missing ' + need + ': run this from the Simple AI Bridge folder.');
  const problems = [];
  for (const f of files) problems.push(...leakCheck(f, fs.readFileSync(path.join(root, f), 'utf8')));
  if (problems.length) throw new Error('Stopped: ' + problems.join('; ') + '. Remove it and try again.');
  const folder = 'Simple-AI-Bridge-v' + version + '/';
  const innerSums = sumsText(root, files);
  const entries = files.map((f) => ({ name: folder + f, data: fs.readFileSync(path.join(root, f)), mode: /\.(sh|command)$/.test(f) || f === 'scripts/build-release.mjs' ? 0o755 : 0o644 }));
  entries.push({ name: folder + 'SHA256SUMS.txt', data: Buffer.from(innerSums), mode: 0o644 });
  const zipBuf = makeZip(entries);
  fs.mkdirSync(resolvedOut, { recursive: true });
  const zipName = 'Simple-AI-Bridge-v' + version + '.zip';
  const zipPath = path.join(resolvedOut, zipName), sumsPath = path.join(resolvedOut, 'SHA256SUMS.txt');
  fs.writeFileSync(zipPath, zipBuf); fs.writeFileSync(sumsPath, sha256(zipBuf) + '  ' + zipName + '\n');
  return { ok: true, version, zip: zipPath, sums: sumsPath, files: entries.length, bytes: zipBuf.length, sha256: sha256(zipBuf) };
}

const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  const i = process.argv.indexOf('--out');
  const outDir = i > 0 && process.argv[i + 1] ? path.resolve(process.argv[i + 1]) : path.join(ROOT, 'dist-release');
  try {
    const r = buildRelease({ outDir });
    console.log('\n  ✅ Built ' + path.basename(r.zip) + ' (' + r.files + ' files, ' + (r.bytes / 1024).toFixed(0) + ' KB)');
    console.log('  📁 ' + r.zip + '\n  🔒 ' + r.sums + '\n  SHA-256: ' + r.sha256 + '\n  Left out: config.json, data/, .env, backups, logs, node_modules, .git.\n');
  } catch (e) { console.error('\n  ✖ ' + e.message + '\n'); process.exit(1); }
}
