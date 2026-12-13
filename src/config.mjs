// Config loading + tiny JSON store helpers (pure Node built-ins).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const DEFAULTS = {
  port: 3850, host: '127.0.0.1', demoMode: true, fallbackToDemo: true,
  rcon: { host: '127.0.0.1', port: 25575, password: '', timeoutMs: 4000, stagingOrigin: null },
  hostName: '',
  botNames: ['BuddyBot', 'HelperBot'],
  aliases: {},
  spendCapUsd: 1.0, ecoThreshold: 0.8, pgSafe: true, uiMode: 'family', boredomMinutes: 3,
  onboardingComplete: false, // set to true after the first-launch "Pick Your Vibe" card (or Skip)
  lane: null, // v0.8: "home" (Home & Mates, free) or "streamer" (Streamer Pro). null = ask on first launch.
  lanRemote: { enabled: false }, // v0.8 Phone / Tablet Remote: OFF by default, so the server stays on 127.0.0.1 only
  streamDeckToken: '', // made automatically on first launch; rotate it from the Stream Deck card
  models: {
    // Real list prices (editable estimates). Only a local Ollama is truly $0; a cloud model is never logged as $0.
    fast: { name: 'gemini-2.0-flash', usdPer1kIn: 0.0001, usdPer1kOut: 0.0004, maxTokens: 256, pollIntervalMs: 2000 },
    smart: { name: 'gemini-2.5-flash', usdPer1kIn: 0.0003, usdPer1kOut: 0.0025, maxTokens: 1024, pollIntervalMs: 2000 },
  },
  weather: { latitude: null, longitude: null }, // set your own town's coordinates to use live weather
  license: { key: '', trialDays: 30, priceMonthlyAud: 5, priceLifetimeAud: 80 },
  feedWindowSec: 30,
  ai: {
    provider: 'auto', timeoutMs: 30000,
    // Safe $0 Mode: environment keys (GEMINI_API_KEY / OPENAI_API_KEY) are NEVER read unless this is true.
    allowEnvKeyFallback: false,
    gemini: { apiKey: '' }, openai: { baseUrl: '', apiKey: '' },
    // Local Ollama is opt-in ($0, runs on your own PC). 'enabled' only changes anything once you say so.
    ollama: { enabled: false, baseUrl: 'http://localhost:11434', model: '' },
    safeZeroCooldownMs: 60000,
  },
  // Chat triggers are OFF until you switch them on (and then only the safe allow-list in src/stream-hooks.mjs runs).
  stream: { perViewerCooldownMs: 30000, globalCooldownMs: 3000, allowChatTriggers: false, webhookSecret: '' },
  // Mega Collab SMP (Streamer Pro; Guest Passes are always free) + Discord Auto-Whitelist
  collab: { maxGuests: 20, perViewerCooldownMs: 20000, lagShield: { windowMs: 15000, maxMobs: 12, maxExplosions: 2 }, whitelistMax: 500, bedrockWhitelistCommand: 'fwhitelist' },
  sabotage: { relayUrl: '', allowLocalRelay: false, streamerName: 'Streamer', cooldownMs: 15000, incomingCooldownMs: 10000, pollMs: 1500, maxMembers: 2 },
  obs: { url: 'ws://127.0.0.1:4455', password: '' },
  tts: { baseUrl: '', apiKey: '', voice: 'alloy', model: 'tts-1', usdPer1kChars: 0.015 },
  cameraman: { botName: 'CamBot' },
  // Discord: webhook = free auto-posts. Bot = members-only room (Streamer Pro). The token is never read from the
  // environment unless allowEnvToken is true. Never commit config.json.
  discord: { webhookUrl: '', poweredByFooter: true, autoPost: { recaps: true, judge: true, thumbnails: true }, botToken: '', allowEnvToken: false, trackRoleLoss: true, allowedChannelIds: [], paidRoleId: '', allowAnyoneInChannel: false, replies: true },
};

/** v0.8.3: the highest daily cap anyone can set (the web page, setup.mjs and config.json all agree). Bigger = clamped to this. */
export const MAX_CAP_USD = 100;
/**
 * v0.8.3: a cloud model whose price is missing, blank, $0, negative or broken is billed at this safe, deliberately
 * high default (US$ per 1,000 tokens), so a typo can never make a paid model look free. Only a local Ollama is $0.
 */
export const SAFE_DEFAULT_USD_PER_1K = { in: 0.005, out: 0.015 };
/** v0.8.3: same idea for the optional studio voice (US$ per 1,000 characters) when tts.usdPer1kChars is blank or broken. */
export const SAFE_DEFAULT_TTS_USD_PER_1K_CHARS = 0.03;

export function deepMerge(base, extra) {
  if (Array.isArray(base) || typeof base !== 'object' || base === null) return extra === undefined ? base : extra;
  const out = { ...base };
  for (const [k, v] of Object.entries(extra || {})) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    out[k] = (v && typeof v === 'object' && !Array.isArray(v) && typeof base[k] === 'object' && base[k] && !Array.isArray(base[k]))
      ? deepMerge(base[k], v) : v;
  }
  return out;
}

/** Loads config.json (or $CONNECTOR_CONFIG), falling back to config.example.json, then built-in defaults. */
export function loadConfig({ dir = ROOT, overrides = {} } = {}) {
  const candidates = [process.env.CONNECTOR_CONFIG, path.join(dir, 'config.json'), path.join(dir, 'config.example.json')].filter(Boolean);
  let source = 'built-in defaults', data = {};
  for (const f of candidates) {
    if (!fs.existsSync(f)) continue;
    try { const text = fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''); data = text.trim() ? JSON.parse(text) : null; source = f; break; } // an empty file = null (warned below)
    catch (e) { throw new Error('Could not parse ' + f + ': ' + e.message); }
  }
  // v0.8.2: an empty, [] or null config.json is not silently accepted: say so plainly, then boot on safe defaults.
  let warning = null;
  if (data === null || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).length === 0) {
    warning = path.basename(source) + ' is empty or not a settings object (' + (data === null ? 'empty or null' : Array.isArray(data) ? '[]' : typeof data === 'object' ? '{}' : typeof data) + '), so the safe built-in defaults are used (demo mode, $1 cap, PG-Safe on). Run "node setup.mjs" to make a proper one.';
    console.warn('  WARNING: ' + warning);
    data = {};
  }
  let config = deepMerge(DEFAULTS, data);
  if (process.env.PORT) { const p = /^\d{1,5}$/.test(process.env.PORT) ? Number(process.env.PORT) : NaN; if (Number.isInteger(p) && p >= 0 && p < 65536) config.port = p; else console.warn('Ignoring PORT=' + String(process.env.PORT).slice(0, 12) + ' (not a valid port number); using ' + config.port); }
  if (process.env.HOST) config.host = process.env.HOST;
  if (process.env.RCON_PASSWORD) config.rcon.password = process.env.RCON_PASSWORD;
  config = deepMerge(config, overrides);
  { const c = strictNumber(config.spendCapUsd); if (Number.isFinite(c) && c > MAX_CAP_USD) console.warn('  WARNING: spendCapUsd $' + c + ' is above the $' + MAX_CAP_USD + ' maximum, so $' + MAX_CAP_USD + ' is enforced.'); } // v0.8.3
  return { config, source, warning };
}

/**
 * Strip anything that could break out of a Minecraft command / JSON text component: quotes, backslashes, braces,
 * brackets, $, ;, backticks, angle brackets, newlines and control characters. Apostrophes (') are KEPT so messages
 * read naturally ("Time's up!"); every place that puts text inside single-quoted SNBT uses snbtStr() below.
 * Target selectors such as @a / @e are removed so chat text can never pick targets.
 */
export function clean(text, max = 40) {
  return stripMcCodes(String(text ?? '')).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/@[aeprsn](?![A-Za-z0-9_])/gi, '').replace(/["\\{}\[\]$;`<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
}
/** v0.8.2: removes Minecraft formatting codes (the section sign plus a colour / style letter, e.g. red or obfuscated text). */
export const stripMcCodes = (text) => String(text ?? '').replace(/\u00a7[0-9a-fk-orx]?/gi, '');
/**
 * v0.8.2 strict number check: a real finite number, or a plain decimal string like "12" / "-3.5". Booleans, arrays,
 * hex ("0x10"), exponents ("1e308"), "NaN", "Infinity" and everything else give NaN, so callers can reject them.
 */
export function strictNumber(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  if (typeof v === 'string' && /^\s*-?\d{1,15}(\.\d{1,10})?\s*$/.test(v)) return Number(v);
  return NaN;
}
/** A single-quoted SNBT string with ' and \ escaped, e.g. snbtStr(JSON.stringify("Bob's pet")) -> '"Bob\'s pet"'. */
export const snbtStr = (s) => "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";

/** Own-property lookup (so a key like "__proto__" or "constructor" can never match a built-in). */
export const own = (map, key) => (map && typeof key === 'string' && Object.hasOwn(map, key) ? map[key] : undefined);

export class ToolError extends Error {
  constructor(message, code = 400) { super(message); this.code = code; }
}

export class JsonStore {
  constructor(file, defaults = {}) {
    this.file = file; this.data = structuredClone(defaults);
    if (file && fs.existsSync(file)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid store root');
        this.data = { ...structuredClone(defaults), ...parsed };
      }
      catch {
        // Corrupt file: keep a copy as <file>.corrupt.<time> (so nothing is silently lost), then start fresh.
        try { this.corruptBackup = file + '.corrupt.' + Date.now(); fs.copyFileSync(file, this.corruptBackup); } catch { this.corruptBackup = null; }
      }
    }
  }
  save() {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
}
