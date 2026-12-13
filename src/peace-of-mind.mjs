// Peace-of-Mind Pack: the "Is This Safe?" card, Verify Files, the Safe Debug Report and the outside-website counter.
// What this file does:
//   - OutboundLog counts every outside website Simple AI Bridge contacts this session (it wraps the app's fetch and
//     WebSocket, so nothing can slip past it). In Safe $0 Mode with nothing switched on, the count stays at 0.
//   - listAppFiles() lists the app's own files (never config.json, data/, .env, backups, logs, node_modules or .git).
//     The release builder (scripts/build-release.mjs) uses the same list, so what you verify is what ships.
//   - verifyFiles() checks those files against SHA256SUMS.txt when it is there (release downloads include it),
//     or reports a local SHA-256 fingerprint when it is not (normal when running from a copy of the source).
//   - redact() strips API keys, tokens, passwords, IP addresses and your home-folder user name from any text, so the
//     "Copy Safe Debug Report" button is safe to paste into a public bug report.
// What it never does: no network calls, no telemetry, no npm packages. It only reads the app's own folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { isPrivateHost } from './net-guard.mjs';

let adminCache = null;
/**
 * Is Simple AI Bridge running with admin rights? Mac/Linux: user id 0 (root). Windows: "net session" only works
 * for an administrator (it lists this PC's own file-sharing sessions; nothing is sent anywhere). Checked once.
 */
export function isAdmin({ platform = process.platform, run = (cmd, args) => execFileSync(cmd, args, { stdio: 'ignore', timeout: 4000, windowsHide: true }) } = {}) {
  if (adminCache !== null && arguments.length === 0) return adminCache;
  let v = false;
  try {
    if (platform === 'win32') { try { run('net', ['session']); v = true; } catch { v = false; } }
    else v = typeof process.getuid === 'function' && process.getuid() === 0;
  } catch { v = false; }
  if (arguments.length === 0) adminCache = v;
  return v;
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0']);
export class OutboundLog {
  constructor({ now = () => Date.now() } = {}) { this.now = now; this.hosts = new Map(); this.startedAt = now(); }
  /** A plain TCP connection (the Minecraft RCON link) counts too, unless it is this computer. */
  noteTcp(host, port, via = 'rcon') { const h = String(host || ''); if (!h) return; this.note('tcp://' + (h.includes(':') && !h.startsWith('[') ? '[' + h + ']' : h) + (port ? ':' + Number(port) : ''), via); }
  note(url, via = 'fetch') {
    let host; try { host = new URL(String(url)).hostname.toLowerCase().replace(/^\[|\]$/g, ''); } catch { return; }
    if (!host || LOOPBACK.has(host) || /^127\./.test(host)) return;
    const kind = isPrivateHost(host) ? 'home' : 'outside';
    const h = this.hosts.get(host) || { host, kind, count: 0, via: new Set(), first: this.now() };
    h.count++; h.via.add(via); h.last = this.now(); this.hosts.set(host, h);
  }
  view() {
    const all = [...this.hosts.values()].map((h) => ({ host: h.host, kind: h.kind, count: h.count, via: [...h.via], first: h.first, last: h.last }));
    const outside = all.filter((h) => h.kind === 'outside');
    return { outsideCount: outside.length, outsideRequests: outside.reduce((n, h) => n + h.count, 0), outside, homeNetwork: all.filter((h) => h.kind === 'home'), since: this.startedAt };
  }
}
/** A fetch that writes every address into the log first. */
export const countingFetch = (log, base) => (url, init) => { log.note(typeof url === 'object' && url && url.url ? url.url : url, 'fetch'); return (base || globalThis.fetch)(url, init); };
/** A WebSocket class that writes every address into the log first (or undefined on Node 20 without WebSocket). */
export function countingWebSocket(log, Base) {
  if (typeof Base !== 'function') return undefined;
  return class CountedWebSocket extends Base { constructor(url, protocols) { log.note(String(url).replace(/^ws/, 'http'), 'websocket'); super(url, protocols); } };
}

// ------------------------------------------------------------------ app files (shared with the release builder)
const SKIP_DIRS = new Set(['node_modules', '.git', 'data', 'logs', 'dist-release', '.wrangler', '.vscode', '.idea']);
const SKIP_ROOT = new Set([]); // v0.8.2: test.mjs ships too, so anyone can run npm test on the release
const SKIP_FILE = [/^config\.json$/, /^config\.(?!example\.json$).*\.json$/, /^\.env(\..*)?$/, /\.bak[^/]*$/, /^config\.json\..+$/, /\.log$/, /\.tmp$/, /\.pem$/, /\.key$/, /^npm-debug\.log/, /^\.DS_Store$/, /^Thumbs\.db$/, /^SHA256SUMS\.txt$/, /^package-lock\.json$/, /^README_PITCH_DRAFT\.md$/, /\.zip$/];
/** True when a path (relative, with forward slashes) is a private or machine-specific file that must never ship. */
export function isExcluded(rel) {
  const parts = rel.split('/');
  if (parts.some((p) => SKIP_DIRS.has(p))) return true;
  if (parts[0] === 'packs' && parts[1] === 'user') return true;
  if (parts.length === 1 && SKIP_ROOT.has(parts[0])) return true;
  return SKIP_FILE.some((re) => re.test(parts[parts.length - 1]));
}
/** Every app file under root (sorted, forward slashes), minus anything private. */
export function listAppFiles(root) {
  const out = [];
  (function walk(dir, rel) {
    // Byte order (not locale order), so every computer lists files the same way and the zip is reproducible.
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => Buffer.compare(Buffer.from(a.name), Buffer.from(b.name)))) {
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && !isExcluded(r + '/x')) walk(path.join(dir, e.name), r); continue; }
      if (e.isFile() && !isExcluded(r)) out.push(r);
    }
  })(root, '');
  return out;
}
export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
export const sumsText = (root, files) => files.map((f) => sha256(fs.readFileSync(path.join(root, f))) + '  ' + f).join('\n') + '\n';

/** Verify Files: compare against SHA256SUMS.txt when present, otherwise report a local fingerprint. */
export function verifyFiles(root) {
  const sumsFile = path.join(root, 'SHA256SUMS.txt');
  if (fs.existsSync(sumsFile)) {
    const lines = fs.readFileSync(sumsFile, 'utf8').split(/\r?\n/).filter((l) => l.trim());
    const matched = [], changed = [], missing = []; let skipped = 0;
    for (const l of lines) {
      const m = /^([a-f0-9]{64})\s+\*?(.+)$/.exec(l.trim()); if (!m) { skipped++; continue; }
      const rel = m[2].replace(/\\/g, '/');
      if (rel.split('/').includes('..') || rel.startsWith('/') || /^[A-Za-z]:/.test(rel)) { skipped++; continue; }
      const p = path.join(root, rel);
      if (!fs.existsSync(p)) { missing.push(rel); continue; }
      (sha256(fs.readFileSync(p)) === m[1] ? matched : changed).push(rel);
    }
    // Any app file that is NOT in the list is unexpected (something was added after the release was built).
    const listed = new Set(lines.map((l) => (/^[a-f0-9]{64}\s+\*?(.+)$/.exec(l.trim()) || [])[1]).filter(Boolean).map((r) => r.replace(/\\/g, '/')));
    const extra = listAppFiles(root).filter((f) => !listed.has(f));
    const good = !changed.length && !missing.length && !extra.length && matched.length > 0;
    return { ok: true, mode: 'sha256sums', allGood: good, checked: matched.length + changed.length + missing.length, matched: matched.length, changed, missing, extra, skipped,
      message: good ? '✅ All ' + matched.length + ' files match SHA256SUMS.txt: nothing has been changed since the release was built.' : '⚠️ ' + (changed.length + missing.length + extra.length) + ' file(s) differ from SHA256SUMS.txt (changed, missing or added). If you didn\'t change them, download a fresh copy.' };
  }
  const files = listAppFiles(root);
  return { ok: true, mode: 'local', allGood: false, verified: false, checked: files.length, files: files.length, fingerprint: sha256(sumsText(root, files)),
    message: '⚠️ Not verified: there is no SHA256SUMS.txt here (normal when running from the source code). Fingerprinted ' + files.length + ' app files locally. Official release downloads include SHA256SUMS.txt so every file can be checked.' };
}

// ------------------------------------------------------------------ redaction
const ASSIGN = /("?(?:password|apiKey|api_key|botToken|token|secret|webhookUrl|webhookSecret|streamDeckToken|pin)"?\s*[:=]\s*)"[^"]*"/gi;
const KEY_PATTERNS = [
  /AIza[0-9A-Za-z_-]{20,}/g, /\bsk-(?:proj-)?[A-Za-z0-9_-]{16,}/g, /\b[MNO][A-Za-z\d_-]{23,27}\.[A-Za-z\d_-]{6}\.[A-Za-z\d_-]{20,}\b/g,
  /https?:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/[^\s"']+/gi, /\bghp_[A-Za-z0-9]{20,}|\bxox[abp]-[A-Za-z0-9-]{10,}/g, /\b(?:Bearer|Bot)\s+[A-Za-z0-9._-]{12,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  // L5 (Round 5): xAI, Groq and Hugging Face keys are hidden even when they are not in config.json.
  /\bxai-[A-Za-z0-9_-]{16,}/g, /\bgsk_[A-Za-z0-9]{16,}/g, /\bhf_[A-Za-z0-9]{16,}/g,
];
const IPV4 = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const IPV6 = /(?<![\w:])(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}(?![\w:])|(?<![\w:])(?:[0-9a-f]{1,4}:){1,6}:(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*)?(?![\w:])|::1\b|::ffff:[0-9a-f.:]+/gi;
const escRe = (s) => s.replace(/[.*+?^$(){}|[\]\\]/g, (c) => '\\' + c);
function whoAmI() { try { return os.userInfo().username; } catch { return ''; } }
/** Remove secrets, IP addresses and home-folder user names from text. "secrets" = exact values to hide too. */
export function redact(text, secrets = [], { home = os.homedir(), user = whoAmI() } = {}) {
  // v0.9.0: "localhost" and 127.0.0.1 are never secrets, so http://localhost:3850/mcp always stays readable (it used
  // to come out as http://:3850/mcp when a short secret or the user name matched part of it).
  const kept = [];
  let t = String(text ?? '').replace(/\blocalhost\b|\b127\.0\.0\.1\b/gi, (m) => { kept.push(m); return '\u0001' + (kept.length - 1) + '\u0001'; });
  for (const s of [...secrets].filter((x) => typeof x === 'string' && x.length >= 4).sort((a, b) => b.length - a.length)) t = t.split(s).join('[hidden]');
  t = t.replace(ASSIGN, (m, pre) => pre + '"[hidden]"');
  for (const re of KEY_PATTERNS) t = t.replace(re, '[hidden]');
  if (home && home.length > 2) t = t.split(home).join('<home>');
  t = t.replace(/([A-Za-z]:\\Users\\)[^\\\s"']+/gi, '$1<user>').replace(/\/(Users|home)\/[^/\s"']+/g, '/$1/<user>');
  if (user && user.length >= 3) t = t.replace(new RegExp('\\b' + escRe(user) + '\\b', 'g'), '<user>');
  t = t.replace(IPV4, '[ip]').replace(IPV6, '[ip]');
  return t.replace(/\u0001(\d+)\u0001/g, (m, i) => kept[Number(i)] ?? '');
}
/** All secret values in a config (and extras) so redact() can hide them by value as well as by pattern. */
export function secretValues(config, extra = []) {
  const out = [...extra];
  (function walk(o, k) {
    if (typeof o === 'string') { if (/pass|key|token|secret|webhook/i.test(k || '') && o.length >= 4) out.push(o); return; }
    if (o && typeof o === 'object') for (const [kk, v] of Object.entries(o)) walk(v, kk);
  })(config, '');
  if (config && config.rcon && config.rcon.host) out.push(String(config.rcon.host));
  return out.filter((x) => typeof x === 'string' && x.length >= 4 && !['127.0.0.1', 'localhost'].includes(x));
}

export const SAFETY_PROMPT = [
  'Please check whether this program is safe for my family\'s computer, and explain it in plain English (no jargon).',
  'It is "Simple AI Bridge", a free Node.js app that connects AI to a Minecraft server. The source code is a plain folder of readable files with no npm packages.',
  'Start with llms.txt in the folder: it lists every file, every outside address the code can contact, and where secrets are kept.',
  'Please check: 1) Does it install anything into Windows or Mac startup or system folders? 2) Does it ever ask for admin rights?',
  '3) Does it send any telemetry, analytics or data anywhere I did not switch on? 4) Can a website or another device on my network control it?',
  '5) Is deleting the folder enough to remove it completely?',
  'Answer each question with yes or no first, then one or two short sentences. If anything looks risky, say exactly which file and line.',
].join('\n');
