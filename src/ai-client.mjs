// Live AI model execution: Google Gemini, OpenAI-compatible, local Ollama, and the always-on Safe $0 Mode.
//
// SAFE $0 MODE is the default. With no key configured the bridge never calls any AI service: Zero-Credit Instant
// Triggers, starter worlds, the offline judge and built-in witty fallback lines all keep working. Environment
// variables such as GEMINI_API_KEY / OPENAI_API_KEY are NEVER read unless config.ai.allowEnvKeyFallback === true.
// Every real call goes through budget.route() first, so Two-Brain routing, Eco-Mode and the hard cap always apply.
// If a key hits its cap, errors, or gets rate-limited mid-stream, we drop into Safe $0 Mode instead of crashing.
import { ToolError, own } from './config.mjs';
import { isLoopbackIp, isPrivateLanIp } from './lan-remote.mjs';
import { redact, secretValues } from './peace-of-mind.mjs';

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';
export const OLLAMA_DEFAULT = 'http://localhost:11434';
export const ENV_KEY_NAMES = ['GEMINI_API_KEY', 'OPENAI_API_KEY'];
// v0.8.2 per-call worst-case guard for PAID providers. A prompt and a system prompt are each cut at 8,000 characters
// and are reserved at 1 token per character (real text is ~4 characters per token, so this is a true upper bound);
// each image is reserved at IMAGE_WORST_TOKENS; the reply is reserved at its full maxTokens. A paid image over
// MAX_PAID_IMAGE_B64 base64 characters (~3 MB) is refused before anything is sent.
export const MAX_PROMPT_CHARS = 8000;
export const IMAGE_WORST_TOKENS = 3000;
export const MAX_PAID_IMAGE_B64 = 4 * 1024 * 1024;
// v0.8.3: only these picture types are ever sent to an AI (anything else is refused before any network call), and the
// whole request to an online AI service is capped at MAX_PAID_REQUEST_CHARS (picture + prompts + wrapping).
export const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
export const MAX_PAID_REQUEST_CHARS = MAX_PAID_IMAGE_B64 + 64 * 1024;
/** 'image/png' etc. (lower case), or null when the type is not on ALLOWED_IMAGE_TYPES. A missing type means PNG. */
export function imageType(v) {
  if (v === undefined || v === null || v === '') return 'image/png';
  if (typeof v !== 'string' || v.length > 40) return null;
  const t = v.trim().toLowerCase();
  return ALLOWED_IMAGE_TYPES.includes(t) ? t : null;
}

const DEMO_REPLIES = {
  chat: ['Ha! Good one. Want me to build something?', 'On it, boss!', 'I am just a humble block-placing buddy.'],
  movement: ['Heading there now.', 'Following you!', 'Coming around the long way, watch out for creepers.'],
  simple: ['Done!', 'Okay!', 'Sure thing.'],
  build: ['Plan: 9x9 stone base, oak walls, glass windows, spruce roof. Starting with the floor.', 'Blueprint ready: a watchtower with a spiral staircase and a lookout deck.'],
  strategy: ['Strategy: gather wood first, wall in the base, then send a scout to the cave.', 'Split up: two on defence, one on loot runs.'],
  dungeon_master: ['A rumble echoes below... a riddle chest awaits the brave.', 'The torches flicker. Something stirs in the dark corner.'],
};

/** Built-in witty lines used whenever the AI is unavailable (no key, cap reached, error, rate limit). Always free. */
export const SAFE_ZERO_LINES = {
  chat: ['My brain is on a snack break, but the fireworks still work!', 'I am running on pure vibes right now. Ask me again in a bit!', 'Quiet mode! I will not say much, but I can still blow stuff up.', 'Brain nap in progress. The buttons still work though!'],
  movement: ['Walking the old-fashioned way: slowly and with confidence.', 'I will stay right here and look important.', 'Following you with my eyes. Only my eyes.'],
  simple: ['Okay!', 'Got it, boss.', 'Done (in my head).'],
  build: ['No fancy blueprint right now, but the Starter Worlds and Undo are all still ready!', 'My architect is napping. Try a Starter World while they wake up.', 'Building brain is resting. One-click packs still work.'],
  strategy: ['Rule one: have fun. Rule two: do not trust the creeper.', 'Strategy brain is resting. Classic plan: build a wall, then another wall.', 'Instant Triggers are still live, so improvise!'],
  dungeon_master: ['The dungeon master is catching their breath. The torches flicker anyway.', 'A mysterious silence fills the dungeon... (the loot chests still work).'],
  default: ['Safe $0 Mode: no AI right now, but every instant trigger still works!'],
};

export const envKeysSpotted = (env = process.env) => ENV_KEY_NAMES.filter((k) => typeof env[k] === 'string' && env[k].trim()); // names only, never values

export function normalizeOllamaBase(raw) { return parseOllamaBase(raw) || OLLAMA_DEFAULT; }
/**
 * v0.8.3: the cleaned-up Ollama address, or null when it is not a valid web address (for example an IPv6 zone ID
 * like fe80::1%25eth0). Callers treat null as blocked (HTTP 403) instead of quietly using localhost:11434.
 */
export function parseOllamaBase(raw) {
  let s = String(raw || '').trim() || OLLAMA_DEFAULT;
  if (s.length > 200 || /%/.test(s)) return null;
  if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
  try { const u = new URL(s); if (u.username || u.password) return null; if (u.hostname === '0.0.0.0') u.hostname = 'localhost'; return (u.protocol + '//' + u.host).replace(/\/+$/, ''); } catch { return null; }
}
/**
 * True only for exactly "localhost" or a real loopback / private home-network IP address (127.x, 10.x, 172.16-31.x,
 * 192.168.x, ::1, fc00::/7, fe80::/10). Host NAMES that merely start with "10." or "192.168." (like 10.example.com)
 * never count, so a look-alike name can't be treated as a free local AI.
 */
export function isLocalHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (h === 'localhost') return true;
  const ipLike = /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || (h.includes(':') && /^[0-9a-f:.%a-z]+$/.test(h));
  return ipLike && (isLoopbackIp(h) || isPrivateLanIp(h));
}
const urlIsLocal = (u) => { try { return isLocalHost(new URL(u).hostname); } catch { return false; } };

/** Look for a local Ollama (opt-in; short timeout). Never throws. */
export async function detectOllama({ baseUrl, fetchImpl = (...a) => fetch(...a), timeoutMs = 1500 } = {}) {
  const base = parseOllamaBase(baseUrl);
  if (!base) return { found: false, blocked: true, baseUrl: null, models: [], error: 'That Ollama address is not a valid web address. Use something like http://localhost:11434.' };
  try {
    if (!isLocalHost(new URL(base).hostname)) return { found: false, blocked: true, baseUrl: base, models: [], error: 'Ollama must be on this computer or your home network.' };
    const res = await fetchImpl(base + '/api/tags', { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return { found: false, baseUrl: base, models: [], error: 'Something answered but it did not look like Ollama (HTTP ' + res.status + ').' };
    const j = await res.json().catch(() => null);
    const models = Array.isArray(j?.models) ? j.models.map((m) => String(m.name || m.model || '')).filter(Boolean) : [];
    return { found: true, baseUrl: base, models };
  } catch (e) {
    return { found: false, baseUrl: base, models: [], error: /abort|timeout/i.test(String(e?.name) + String(e?.message)) ? 'No answer from Ollama (is it running?).' : 'Ollama is not running at ' + base + '.' };
  }
}

export class AiClient {
  constructor(config, { budget, fetchImpl = (...a) => fetch(...a), store = null, now = () => Date.now(), env = process.env, onModeChange = () => {} } = {}) {
    this.config = config; this.budget = budget; this.fetch = fetchImpl; this.store = store; this.now = now; this.env = env; this.onModeChange = onModeChange;
    this.stats = { real: 0, demo: 0, errors: 0, blocked: 0, safeZeroFallbacks: 0, recoveries: 0, lastError: null, lastProvider: null };
    this.errorUntil = 0; this.errorKind = null; this.lastDetect = null; this.lastPillKey = null;
    this.forceSafeZero = false; // set by a vibe or the Go-Live Check: saved cloud keys stay saved but are not used, so nothing can cost money
    this.blockOllama = false;
  }
  get opts() {
    const a = this.config.ai || {};
    const rt = this.store?.data?.ollama || {};
    const o = a.ollama || {};
    return {
      provider: a.provider || 'auto', timeoutMs: (Number.isFinite(Number(a.timeoutMs)) && Number(a.timeoutMs) > 0 ? Math.min(120000, Math.max(1000, Math.round(Number(a.timeoutMs)))) : 30000), allowEnv: a.allowEnvKeyFallback === true, safeZeroCooldownMs: (Number.isFinite(Number(a.safeZeroCooldownMs)) && Number(a.safeZeroCooldownMs) > 0 ? Math.min(600000, Math.max(10000, Math.round(Number(a.safeZeroCooldownMs)))) : 60000),
      gemini: { apiKey: '', baseUrl: GEMINI_BASE, ...(a.gemini || {}) }, openai: { apiKey: '', baseUrl: '', model: '', ...(a.openai || {}) },
      ollama: { enabled: rt.enabled ?? o.enabled === true, baseUrl: normalizeOllamaBase(rt.baseUrl || o.baseUrl), model: rt.model || o.model || '' },
    };
  }
  #envKey(name, o) { return o.allowEnv ? String(this.env[name] || '') : ''; }
  // An Ollama on a NON-local address is somebody else's computer, so it is never counted as $0.
  #ollama(o, m) { const model = m ? m.replace(/^ollama\//, '') : ''; return { provider: 'openai', flavor: urlIsLocal(o.ollama.baseUrl) ? 'ollama' : 'openai', model: model || o.ollama.model || this.lastDetect?.models?.[0] || 'llama3.2', baseUrl: o.ollama.baseUrl + '/v1', apiKey: '' }; }
  /** Is this model really free? Only a local Ollama on this computer / home network is. (Used by the spend cap.) */
  isFreeModel(model) { const r = this.resolve(model); return r.provider === 'openai' && r.flavor === 'ollama'; }

  /** Decide which adapter serves a model name. Key-less = demo (Safe $0 Mode). */
  resolve(model) {
    const r = this.#resolve(model);
    if (this.forceSafeZero && (r.provider === 'gemini' || (r.provider === 'openai' && r.flavor !== 'ollama'))) return { provider: 'demo', model: r.model, note: 'Safe $0 Mode is switched on: your saved key is kept but not used' };
    if (this.blockOllama && r.flavor === 'ollama') return { provider: 'demo', model: r.model, note: 'No AI Mode is on: Ollama stays off' };
    return r;
  }
  #resolve(model) {
    const o = this.opts, m = String(model || '');
    if (o.provider === 'demo') return { provider: 'demo', model: m };
    // "ollama/<model>" always means the local Ollama. It is only $0 while that address is this computer or home network.
    if (m.startsWith('ollama/')) return this.#ollama(o, m);
    const openai = () => ({ provider: 'openai', flavor: 'openai', model: o.openai.model || m, baseUrl: o.openai.baseUrl, apiKey: o.openai.apiKey || this.#envKey('OPENAI_API_KEY', o) });
    if (o.provider === 'openai' && o.openai.baseUrl) return openai();
    // Old configs used "gemini-2.0-flash-free" priced at $0. The "-free" name is never sent to paid Gemini (that would
    // cost money while the meter showed $0): it runs on local Ollama if switched on, otherwise the built-in replies.
    if (/-free$/.test(m)) return o.ollama.enabled ? this.#ollama(o) : { provider: 'demo', model: m, note: 'Safe $0 Mode: "-free" models only use local Ollama or built-in replies' };
    if (m.startsWith('gemini')) {
      const key = o.gemini.apiKey || this.#envKey('GEMINI_API_KEY', o);
      if (key) return { provider: 'gemini', model: m, baseUrl: o.gemini.baseUrl, apiKey: key };
      if (o.openai.baseUrl && (o.openai.apiKey || urlIsLocal(o.openai.baseUrl))) return openai(); // OpenAI-compatible base URL + key
      if (o.ollama.enabled) return this.#ollama(o);
      return { provider: 'demo', model: m, note: 'Safe $0 Mode: no API key configured' };
    }
    if (o.openai.baseUrl) return openai();
    if (o.ollama.enabled) return this.#ollama(o);
    return { provider: 'demo', model: m, note: 'Safe $0 Mode: no provider configured for this model' };
  }

  /** 'safe-zero' (no key), 'ollama' (local, $0) or 'cloud' (a key is configured). */
  connection() {
    const rs = [this.resolve(this.config.models.fast.name), this.resolve(this.config.models.smart.name)];
    const cloud = rs.find((r) => r.provider === 'gemini' || (r.provider === 'openai' && r.flavor !== 'ollama'));
    if (cloud) return { mode: 'cloud', name: cloud.provider === 'gemini' ? 'Gemini' : 'OpenAI-compatible', noKey: !cloud.apiKey && !urlIsLocal(cloud.baseUrl) };
    if (rs.some((r) => r.flavor === 'ollama')) return { mode: 'ollama', name: 'Ollama' };
    return { mode: 'safe-zero', name: 'Safe $0' };
  }
  /** Mid-stream safety net: is a real provider currently suspended (cap reached or recent error)? */
  fallback() {
    const c = this.connection(), t = this.now();
    if (c.mode === 'safe-zero') return { active: false, reason: null };
    if (c.mode === 'cloud' && this.budget.hardStop) return { active: true, reason: 'cap' };
    if (this.errorUntil > t) return { active: true, reason: this.errorKind || 'error', retryInMs: this.errorUntil - t };
    return { active: false, reason: null };
  }
  /** Plain-English status pill for the top bar. */
  pill() {
    const c = this.connection(), f = this.fallback(), cap = Number(this.config.spendCapUsd) || 0;
    if (f.active) return { state: 'fallback', tone: 'warn', reason: f.reason, label: f.reason === 'cap' ? 'Cap Hit → Safe $0 Mode Active' : f.reason === 'rate-limit' ? 'Rate-Limited → Safe $0 Mode Active' : 'AI Error → Safe $0 Mode Active', hint: 'Zero-Credit Instant Triggers keep running. The AI tries again automatically.' };
    // v0.8.3: an online AI address with no API key is never shown as "Connected" (whatever the model names are).
    if (c.mode === 'cloud' && c.noKey) return { state: 'connected', tone: 'warn', noKey: true, label: c.name + ' set up, but no API key is set (Cap: $' + cap.toFixed(2) + ')', hint: 'Add your API key for this AI address, or calls will fail and the bridge falls back to Safe $0 Mode.' };
    if (c.mode === 'cloud') return { state: 'connected', tone: 'ok', label: c.name + ' Connected (Cap: $' + cap.toFixed(2) + ')', hint: 'Eco-Mode starts at ' + Math.round((Number(this.config.ecoThreshold) || 0.8) * 100) + '% of your cap.' };
    if (c.mode === 'ollama') return { state: 'ollama', tone: 'ok', label: 'Local Ollama ($0)', hint: 'Running on your own PC. No bill.' };
    if (this.forceSafeZero) return { state: 'safe-zero', tone: 'safe', forced: true, label: 'Safe $0 Mode (On)', hint: 'Your saved AI key is kept but not used, so nothing can cost money. Turn Safe $0 off to use it.' };
    // v0.8.2: a custom provider address is saved but cannot be used yet (e.g. an online address with no key): say that, not "No API Key".
    if (String(this.opts.openai.baseUrl || '').trim()) return { state: 'safe-zero', tone: 'safe', customBaseUrl: true, label: 'Safe $0 Mode (Custom AI address saved, not in use yet)', hint: 'Your custom AI address needs its API key (or the matching model names) before it is used. Until then nothing is sent and nothing costs money.' };
    return { state: 'safe-zero', tone: 'safe', label: 'Safe $0 Mode (No API Key)', hint: 'Nothing is sent to any AI service. Triggers, starter worlds and the offline judge all work.' };
  }
  #emitIfChanged() { const p = this.pill(); const k = p.state + ':' + p.reason; if (this.lastPillKey !== null && k !== this.lastPillKey) { try { this.onModeChange(p); } catch { /* never break a call */ } } this.lastPillKey = k; }

  status() {
    const f = this.resolve(this.config.models.fast.name), s = this.resolve(this.config.models.smart.name), c = this.connection(), fb = this.fallback(), o = this.opts;
    this.#emitIfChanged();
    return {
      fast: { model: this.config.models.fast.name, provider: f.provider }, smart: { model: this.config.models.smart.name, provider: s.provider }, vision: s.provider !== 'demo' && !fb.active,
      mode: c.mode, safeZeroMode: c.mode === 'safe-zero', safeZeroFallbackActive: fb.active, fallbackReason: fb.reason, pill: this.pill(),
      envKeyFallbackAllowed: o.allowEnv, envKeysIgnored: o.allowEnv ? [] : envKeysSpotted(this.env),
      ollama: { enabled: o.ollama.enabled, baseUrl: o.ollama.baseUrl, model: o.ollama.model || this.lastDetect?.models?.[0] || '', lastDetect: this.lastDetect },
      ...this.stats,
    };
  }

  async detectOllama(baseUrl) {
    this.lastDetect = await detectOllama({ baseUrl: baseUrl || this.opts.ollama.baseUrl, fetchImpl: this.fetch });
    return this.lastDetect;
  }
  /** Opt in (or out) of local Ollama. Saved to the data folder so it survives a restart. */
  setOllama({ enabled, model, baseUrl } = {}) {
    if (!this.store) throw new ToolError('No settings store available.');
    const cur = this.store.data.ollama || {};
    const base = baseUrl ? parseOllamaBase(baseUrl) : cur.baseUrl;
    if (baseUrl && !base) throw new ToolError('That Ollama address is not a valid web address. Use something like http://localhost:11434.', 403);
    if (base && !urlIsLocal(base)) throw new ToolError('Ollama must be on this computer or your home network.', 403);
    this.store.data.ollama = { ...cur, ...(enabled !== undefined ? { enabled: !!enabled } : {}), ...(model !== undefined ? { model: String(model).replace(/[^A-Za-z0-9_.:\/-]/g, '').slice(0, 60) } : {}), ...(base ? { baseUrl: base } : {}) };
    this.store.save(); this.#emitIfChanged();
    return { ok: true, ...this.status().ollama, pill: this.pill() };
  }

  async #post(url, headers, body) {
    const json = JSON.stringify(body);
    // v0.8.3 last line of defence: an online AI service never gets a request bigger than MAX_PAID_REQUEST_CHARS.
    if (json.length > MAX_PAID_REQUEST_CHARS && !urlIsLocal(url)) throw new ToolError('That request is too big to send to a paid AI service.', 413);
    const res = await this.fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: json, redirect: 'error', signal: AbortSignal.timeout(this.opts.timeoutMs) });
    const text = await res.text();
    let j; try { j = JSON.parse(text); } catch { j = null; }
    if (!res.ok) throw new Error('HTTP ' + res.status + ': ' + (j?.error?.message || text).slice(0, 200));
    // v0.8.2: an "HTTP 200" that is not a JSON object (empty, HTML, plain text) is a failed call, never a silent success.
    if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('The AI service answered HTTP ' + res.status + ' but not with JSON (' + (text.trim() ? 'unexpected text' : 'an empty reply') + '), so the call was treated as failed and not charged.');
    return j;
  }
  async #gemini(r, { prompt, system, image, maxTokens }) {
    const parts = [{ text: prompt }];
    if (image) parts.push({ inline_data: { mime_type: image.mimeType || 'image/png', data: image.base64 } });
    const body = { contents: [{ role: 'user', parts }], generationConfig: { maxOutputTokens: maxTokens } };
    if (system) body.systemInstruction = { parts: [{ text: system }] };
    const j = await this.#post(r.baseUrl.replace(/\/$/, '') + '/models/' + encodeURIComponent(r.model) + ':generateContent', { 'x-goog-api-key': r.apiKey }, body);
    if (!Array.isArray(j.candidates)) throw new Error('The AI service reply had no candidates, so the call was treated as failed and not charged.');
    const text = (j?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
    return { text, tokensIn: j?.usageMetadata?.promptTokenCount, tokensOut: j?.usageMetadata?.candidatesTokenCount };
  }
  async #openai(r, { prompt, system, image, maxTokens }) {
    const content = image ? [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: 'data:' + (image.mimeType || 'image/png') + ';base64,' + image.base64 } }] : prompt;
    const messages = [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content }];
    const j = await this.#post(r.baseUrl.replace(/\/$/, '') + '/chat/completions', r.apiKey ? { authorization: 'Bearer ' + r.apiKey } : {}, { model: r.model, messages, max_tokens: maxTokens });
    if (!Array.isArray(j.choices)) throw new Error('The AI service reply had no choices, so the call was treated as failed and not charged.');
    return { text: String(j?.choices?.[0]?.message?.content || '').trim(), tokensIn: j?.usage?.prompt_tokens, tokensOut: j?.usage?.completion_tokens };
  }

  #hash(s) { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; }
  #demo(task, prompt) { const list = own(DEMO_REPLIES, task) || DEMO_REPLIES.simple; return list[this.#hash(prompt) % list.length]; }
  #safeLine(task, prompt) { const list = own(SAFE_ZERO_LINES, task) || SAFE_ZERO_LINES.default; return list[(this.#hash(prompt) + this.stats.safeZeroFallbacks) % list.length]; }
  #stub(task, reason, detail) {
    return { task: String(task || 'chat'), brain: 'fast', model: 'safe-zero', ecoMode: false, hardStop: reason === 'cap', spendUsd: this.budget.snapshot().spendUsd, capUsd: this.budget.cap, notes: [], allowed: false, maxTokens: 0, pollIntervalMs: null, estCostUsd: 0, reason: detail };
  }
  /** The Safe $0 reply: a witty built-in line. The bridge keeps running and nothing is charged. */
  #fallbackReply(task, prompt, { reason, decision, error = null, blocked = false }) {
    const text = this.#safeLine(task, prompt); this.stats.safeZeroFallbacks++;
    const why = reason === 'cap' ? 'Daily spend cap reached' : reason === 'rate-limit' ? 'The AI service is rate-limiting us' : reason === 'too-big' ? 'That image is too big for a paid AI call' : 'The AI service had a hiccup';
    this.#emitIfChanged();
    return { ok: true, fallback: true, safeZero: true, blocked, reason, provider: 'safe-zero', model: decision?.model || 'safe-zero', text, decision: decision || this.#stub(task, reason, why), error, note: why + ': Safe $0 Mode is active. Zero-Credit Instant Triggers keep working.' };
  }

  /**
   * Generate text (optionally with an image for Vision). Never throws for provider problems.
   * Returns { ok, provider, model, text, decision, usage, fallback?, safeZero?, blocked?, reason?, error? }.
   */
  async generate({ task = 'chat', prompt = '', system = '', image = null, estTokensIn } = {}) {
    prompt = String(prompt ?? '').slice(0, MAX_PROMPT_CHARS);
    const conn = this.connection();
    if (conn.mode !== 'safe-zero' && this.errorUntil > this.now()) {
      if (this.budget.snapshot().hardStop) { this.stats.blocked++; return this.#fallbackReply(task, prompt, { reason: 'cap', error: 'Daily spend cap reached', blocked: true }); }
      return this.#fallbackReply(task, prompt, { reason: this.errorKind || 'error', error: this.stats.lastError });
    }
    system = String(system ?? '').slice(0, MAX_PROMPT_CHARS);
    // v0.8.2 worst-case guard: a too-big image for a paid AI is refused before anything is sent or reserved.
    if (image) {
      // v0.8.3 (N7): only PNG / JPEG / WebP / GIF picture types, checked before anything is reserved or sent.
      const mt = imageType(image.mimeType ?? image.mime_type);
      if (!mt) { this.stats.blocked++; throw new ToolError('Only PNG, JPEG, WebP or GIF pictures can be sent to the AI (mime_type must be image/png, image/jpeg, image/webp or image/gif).', 400); }
      if (typeof image.base64 !== 'string') throw new ToolError('image_base64 must be text (base64).', 400);
      image = { base64: image.base64, mimeType: mt };
    }
    const imgLen = image ? image.base64.length : 0;
    const totalLen = imgLen + prompt.length + system.length + 4096; // roughly the whole request that would be sent
    if (image && conn.mode === 'cloud' && (imgLen > MAX_PAID_IMAGE_B64 || totalLen > MAX_PAID_REQUEST_CHARS)) {
      this.stats.blocked++;
      return { ...this.#fallbackReply(task, prompt, { reason: 'too-big', error: 'Image too big for a paid AI call (max about 3 MB).', blocked: true }), ok: false };
    }
    // The system prompt is sent too, so it is counted. The reservation is the WORST case (1 token per character, a fixed
    // amount per image, the full reply length). A caller's own estimate can only raise it, never lower it.
    const worstIn = prompt.length + system.length + (image ? IMAGE_WORST_TOKENS : 0) + 50;
    const callerIn = typeof estTokensIn === 'number' && Number.isFinite(estTokensIn) && estTokensIn > 0 ? Math.floor(estTokensIn) : 0;
    const decision = this.budget.route(task, { estTokensIn: Math.max(worstIn, callerIn), worstCase: true, isFree: (name) => this.isFreeModel(name) });
    if (!decision.allowed) { this.stats.blocked++; return this.#fallbackReply(task, prompt, { reason: 'cap', decision, error: decision.reason, blocked: true }); }
    const r = this.resolve(decision.model);
    this.stats.lastProvider = r.provider;
    if (r.provider === 'demo') {
      this.stats.demo++; this.budget.reconcile(decision, 0, 0, { free: true }); // pretend replies cost nothing
      return { ok: true, provider: 'demo', model: decision.model, text: image ? null : this.#demo(decision.task, prompt), decision, note: r.note || 'Safe $0 Mode: built-in reply' };
    }
    // v0.8.4 (M4/N12): never send a prompt to a remote OpenAI-compatible address when no API key is configured.
    if (r.provider === 'openai' && !r.apiKey && !urlIsLocal(r.baseUrl)) {
      this.budget.refund(decision);
      this.stats.errors++; this.stats.lastError = 'No API key is set for that remote AI address, so nothing was sent.';
      return this.#fallbackReply(task, prompt, { reason: 'error', decision, error: this.stats.lastError });
    }
    try {
      const out = r.provider === 'gemini' ? await this.#gemini(r, { prompt, system, image, maxTokens: decision.maxTokens }) : await this.#openai(r, { prompt, system, image, maxTokens: decision.maxTokens });
      this.stats.real++;
      if (this.errorKind) { this.stats.recoveries++; this.errorKind = null; this.errorUntil = 0; }
      const actualUsd = this.budget.reconcile(decision, out.tokensIn, out.tokensOut, { free: r.flavor === 'ollama' && urlIsLocal(r.baseUrl) });
      this.#emitIfChanged();
      return { ok: true, provider: r.provider, model: r.model, text: out.text, decision, usage: { tokensIn: out.tokensIn ?? null, tokensOut: out.tokensOut ?? null, actualUsd } };
    } catch (e) {
      // M5 (Round 5): an AI service can echo the request (and its key) back in an error; hide every secret first.
      this.stats.errors++; this.stats.lastError = redact(String(e?.message || e), secretValues(this.config, [r.apiKey]));
      // v0.8.5 (S1): refund ONLY when the request clearly failed before leaving this PC (ToolError / DNS / connection refused).
      // Any timeout, abort, dropped socket, non-JSON reply, or HTTP error after sending keeps the reserved charge.
      const code = String(e?.cause?.code || e?.code || '');
      const preSend = (e instanceof ToolError) || /^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ERR_INVALID_URL)$/.test(code);
      if (preSend) this.budget.refund(decision); else this.budget.keepCharge(decision);
      this.errorKind = /HTTP 429|quota|rate.?limit|RESOURCE_EXHAUSTED/i.test(this.stats.lastError) ? 'rate-limit' : 'error';
      this.errorUntil = this.now() + this.opts.safeZeroCooldownMs;
      return this.#fallbackReply(task, prompt, { reason: this.errorKind, decision, error: this.stats.lastError });
    }
  }
}
