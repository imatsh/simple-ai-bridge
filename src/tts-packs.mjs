// Talking AI personas (browser Web Speech API for free + optional studio TTS via BYO key) and Shareable Challenge Packs.
// Studio TTS (paid, optional) obeys Safe $0 Mode and your daily spend cap like every AI call, and goes through the
// app's counted fetch, so it shows on the Safety Card. The browser voice is always free.
// v0.9.2 (no confusing duplicates): the built-in streamer challenge that used to be called "Floor Is Lava" is now
// "Lava Bridge Dash" (id lava_bridge_dash; the old id floor_is_lava still finds it), so it never looks like the
// Floor Is Lava mini-game pack. Two voices were renamed so they don't look like the personality packs:
// "Builder Buddy" is now "Calm Coach" and "Grumpy Boss" is now "Deadpan Boss" (their ids, builder_buddy and
// grumpy_boss, are unchanged, so saved settings keep working).
// What it never does: no telemetry, no npm packages.
import { clean, JsonStore, ToolError, own, strictNumber, SAFE_DEFAULT_TTS_USD_PER_1K_CHARS } from './config.mjs';
import { isLocalHost } from './ai-client.mjs';
import { TRIGGERS } from './triggers.mjs';

export const PERSONAS = {
  hype_man: { name: 'Hype-Man', style: 'You are an over-the-top, wholesome hype-man. Short, loud, positive sentences. Lots of energy. Never mean.', voice: { rate: 1.15, pitch: 1.3 },
    lines: { trigger: 'LET\'S GOOO! {by} just dropped {what}!', tip: 'HUGE thanks {by}! {what} incoming!', idle: 'Who is ready for some CHAOS?!', win: 'CHAMPION ALERT! {by} takes it!' } },
  grumpy_boss: { name: 'Deadpan Boss', style: 'You are a grumpy but secretly soft-hearted boss. Dry, sarcastic, PG. Complain about everything, then help anyway.', voice: { rate: 0.9, pitch: 0.7 },
    lines: { trigger: 'Oh great. {by} wanted {what}. Wonderful.', tip: 'Fine, {by}. {what}. Happy now?', idle: 'If nobody does anything soon I am taking a nap.', win: 'Hmph. {by} won. I suppose that was... adequate.' } },
  sneaky_spy: { name: 'Sneaky Spy', style: 'You are a whispery secret agent narrating everything as a covert mission. Mysterious, playful, PG.', voice: { rate: 1.0, pitch: 1.0 },
    lines: { trigger: 'Agent {by} has deployed {what}. Proceed... carefully.', tip: 'Funds received from agent {by}. Activating {what}.', idle: 'The perimeter is quiet. Too quiet.', win: 'Mission accomplished. Agent {by}, you are the best.' } },
  builder_buddy: { name: 'Calm Coach', style: 'You are a calm, gentle building helper for families and young kids. Short, kind, encouraging sentences. Celebrate effort, suggest simple next steps, never scary.', voice: { rate: 0.95, pitch: 1.05 },
    lines: { trigger: 'Ooh, {by} added {what}. Lovely work!', tip: 'Thank you so much, {by}! {what} coming up.', idle: 'What shall we build together next?', win: 'Well done, {by}! That was a brilliant build.' } },
  clueless_rookie: { name: 'Clueless Rookie', style: 'You are an enthusiastic rookie who misunderstands things in funny ways. Kind, silly, PG.', voice: { rate: 1.05, pitch: 1.5 },
    lines: { trigger: 'Wait, {by} did {what}? Is that good? I think that is good!', tip: 'Thanks {by}! What does {what} do? Oh no. Oh YES.', idle: 'Is this the part where we build stuff?', win: '{by} won?! I knew it! I mean, I guessed it!' } },
};

export const BUILTIN_PACKS = [
  { id: 'fort_raid_10', name: '10-Minute Fort Raid', version: 1, author: 'Built-in', description: 'Build a fort in 5 minutes, then defend it for 5. Loot drops every few minutes.', durationSec: 600,
    rules: ['Phase 1 (5 min): build a fort.', 'Phase 2 (5 min): defend it from the chaos.', 'Last fort standing wins.'],
    setup: { triggers: ['fort_timer', 'loot_drop'], challenge: { label: 'Fort Raid: build phase', seconds: 300 }, hype: { label: 'Raid boss meter', target: 100, unit: 'likes' }, persona: 'hype_man' },
    chatCommands: { '!loot': 'loot_drop', '!heal': 'heal_all', '!boom': 'creeper' } },
  { id: 'lava_bridge_dash', name: 'Lava Bridge Dash', version: 1, author: 'Built-in', description: 'A streamer challenge on play-fair rules: touch the ground and you are out! Stay on blocks you place. (No real lava is placed. For the arena game with a real referee, use the Floor Is Lava mini-game pack.)', durationSec: 300,
    rules: ['Touching grass, dirt or sand = you are out.', 'Build bridges to survive.', 'Last player off the ground wins.'],
    setup: { triggers: ['speed_boost', 'pg_confetti'], challenge: { label: 'Lava Bridge Dash!', seconds: 300 }, hype: { label: 'Lava rising', target: 50, unit: 'votes' }, persona: 'clueless_rookie' },
    chatCommands: { '!speed': 'speed_boost', '!party': 'pg_confetti' } },
  { id: 'chat_controls', name: 'Chat Controls Everything', version: 1, author: 'Built-in', description: 'Viewers run the weather, time and chaos with chat commands. Streamer just has to survive.', durationSec: 900,
    rules: ['Chat commands are on for everyone.', 'Cooldowns keep it fair.', 'Streamer must finish a build before the timer ends.'],
    setup: { triggers: ['day'], challenge: { label: 'Finish the build!', seconds: 900 }, hype: { label: 'Chaos meter', target: 200, unit: 'messages' }, persona: 'sneaky_spy' },
    chatCommands: { '!rain': 'rain', '!sun': 'clear_weather', '!night': 'night', '!day': 'day', '!fireworks': 'fireworks', '!loot': 'loot_drop', '!disguise': 'skin_swap' } },
];

export class Personas {
  constructor({ emit = () => {}, filter = (t) => t, config = {}, fetchImpl = (...a) => fetch(...a), budget = null, isSafeZero = () => false } = {}) {
    Object.assign(this, { emit, filter, config, fetch: fetchImpl, budget, isSafeZero }); this.current = 'hype_man'; this.spoken = 0;
    this.extra = Object.create(null); // v0.8: AI Buddy Personality packs (validated by src/addon-packs.mjs) live here, per app
  }
  /** A built-in persona or one added by a Free Add-On personality pack. */
  def(id) { return own(PERSONAS, id) || (typeof id === 'string' && Object.hasOwn(this.extra, id) ? this.extra[id] : undefined); }
  has(id) { return !!this.def(id); }
  register(id, p) { this.extra[id] = { name: p.name, style: p.style, voice: p.voice || { rate: 1, pitch: 1 }, lines: p.lines, addon: true }; return this.extra[id]; }
  list() { return Object.entries(PERSONAS).concat(Object.entries(this.extra)).map(([id, p]) => ({ id, name: p.name, style: p.style, voice: p.voice, ...(p.addon ? { addon: true } : {}) })); }
  set(id) { const p = this.def(id); if (!p) throw new ToolError('Personas: ' + Object.keys(PERSONAS).concat(Object.keys(this.extra)).join(', ')); this.current = id; this.emit('persona', { msg: 'Persona is now ' + p.name, silent: true }); return { ok: true, persona: id, name: p.name }; }
  stylePrompt(id = this.current) { return (this.def(id) || this.def(this.current) || PERSONAS.hype_man).style + ' Keep every reply under 25 words and family friendly.'; }
  line(kind, vars = {}, id = this.current) {
    const p = this.def(id) || this.def(this.current) || PERSONAS.hype_man; let t = own(p.lines, kind) || p.lines.idle || p.lines.trigger;
    if (Array.isArray(t)) t = t[Math.floor(Math.random() * t.length)] || '';
    return String(t).replace(/\{(\w+)\}/g, (_, k) => clean(vars[k] ?? '', 40));
  }
  /** Emits a speech event; the web launcher speaks it with the browser's free speechSynthesis. */
  speak(text, { persona } = {}) {
    const id = persona && this.def(persona) ? persona : (this.def(this.current) ? this.current : 'hype_man');
    const t = this.filter(clean(String(text ?? '').replace(/\$/g, '\uFF04'), 200).replace(/\uFF04/g, () => '$')); // speech is only read aloud, never run as a command, so $ is safe here
    if (!t) throw new ToolError('Nothing to say.');
    this.spoken++;
    const p = this.def(id);
    const ev = { msg: p.name + ': ' + t, text: t, persona: id, voice: p.voice };
    this.emit('speech', ev);
    return { ok: true, ...ev };
  }
  /** Optional studio TTS (OpenAI-compatible /audio/speech) with a BYO key. Returns base64 audio. */
  async studio(text) {
    const c = this.config.tts || {};
    if (!c.apiKey || !c.baseUrl) return { ok: false, error: 'Studio TTS not configured (tts.baseUrl + tts.apiKey). The browser voice is free and always works.' };
    let local = false; try { local = isLocalHost(new URL(c.baseUrl).hostname); } catch { return { ok: false, error: 'tts.baseUrl is not a valid web address.' }; }
    if (!local && this.isSafeZero()) return { ok: false, safeZero: true, error: 'Safe $0 Mode is on, so the paid studio voice is off. The browser voice is free and always works.' };
    const input = this.filter(clean(text, 400));
    if (!input) throw new ToolError('Nothing to say.');
    // Rough price of a cloud TTS voice (about US$15 per million characters); edit tts.usdPer1kChars to match yours.
    // v0.8.3: a blank, null, $0, negative or broken price uses a safe non-zero default (never $0 for a cloud voice).
    const cost = local ? 0 : input.length * ttsRate(c.usdPer1kChars) / 1000;
    let epoch;
    if (!local && this.budget) { const ch = this.budget.charge(cost, 'studio voice'); if (!ch.allowed) return { ok: false, blocked: true, error: ch.reason + ' The browser voice is free and always works.' }; epoch = ch.epoch; }
    let res;
    try { res = await this.fetch(c.baseUrl.replace(/\/$/, '') + '/audio/speech', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + c.apiKey }, body: JSON.stringify({ model: c.model || 'tts-1', voice: c.voice || 'alloy', input }), redirect: 'error', signal: AbortSignal.timeout(20000) }); }
    catch (e) { const code = String(e?.cause?.code || e?.code || ''); if (!local && this.budget && /^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ERR_INVALID_URL)$/.test(code)) this.budget.uncharge(cost, epoch); return { ok: false, error: 'TTS failed: ' + String(e?.message || e).slice(0, 120) }; }
    if (!res.ok) return { ok: false, error: 'TTS HTTP ' + res.status };
    const buf = Buffer.from(await res.arrayBuffer());
    return { ok: true, mimeType: res.headers.get('content-type') || 'audio/mpeg', base64: buf.toString('base64'), bytes: buf.length };
  }
}

/** v0.8.3: studio voice price per 1,000 characters. Blank / null / $0 / negative / broken = SAFE_DEFAULT_TTS_USD_PER_1K_CHARS. */
export function ttsRate(v) {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? strictNumber(v) : NaN;
  return Number.isFinite(n) && n >= 1e-5 ? Math.min(n, 999) : SAFE_DEFAULT_TTS_USD_PER_1K_CHARS;
}

const ID_RE = /^[a-z0-9_]{3,40}$/;
/** Optional creator credits for shared packs: a display name and a public https channel link (nothing else). */
export function creditsOf(p = {}) {
  const out = {};
  const by = clean(p.createdBy || '', 40); if (by) out.createdBy = by;
  if (p.channelUrl) {
    let u; try { u = new URL(String(p.channelUrl).trim()); } catch { throw new ToolError('Channel link must be a full web address like https://twitch.tv/yourname'); }
    if (u.protocol !== 'https:' || u.username || u.password || String(p.channelUrl).length > 200) throw new ToolError('Channel link must be a public https:// address (200 characters max).');
    out.channelUrl = u.href;
  }
  return out;
}
export function validatePack(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) throw new ToolError('Pack must be a JSON object.');
  if (!ID_RE.test(p.id || '')) throw new ToolError('Pack id must be 3-40 chars: a-z, 0-9, _');
  const name = clean(p.name, 40); if (!name) throw new ToolError('Pack needs a name.');
  const dur = Math.floor(Number(p.durationSec || 600)); if (!(dur > 0 && dur <= 7200)) throw new ToolError('durationSec must be 1-7200.');
  const s = p.setup || {};
  const triggers = (s.triggers || []).slice(0, 10).map(String);
  for (const t of triggers) if (!own(TRIGGERS, t)) throw new ToolError('Unknown trigger in pack: ' + clean(t, 20));
  const chat = {};
  for (const [k, v] of Object.entries(p.chatCommands || {}).slice(0, 30)) {
    if (!/^![a-z0-9_]{1,20}$/.test(k)) throw new ToolError('Chat commands look like !rain');
    if (!own(TRIGGERS, v)) throw new ToolError('Unknown trigger for ' + k);
    chat[k] = v;
  }
  return {
    id: p.id, name, version: Math.floor(Number(p.version) || 1), author: clean(p.author || 'Community', 40), ...creditsOf(p), description: clean(p.description, 300), durationSec: dur,
    rules: (p.rules || []).slice(0, 10).map((r) => clean(r, 120)).filter(Boolean),
    setup: {
      triggers,
      challenge: s.challenge ? { label: clean(s.challenge.label, 50) || name, seconds: Math.min(7200, Math.max(10, Math.floor(Number(s.challenge.seconds) || dur))) } : null,
      hype: s.hype ? { label: clean(s.hype.label, 40) || 'Goal', target: Math.min(1e6, Math.max(1, Math.floor(Number(s.hype.target) || 50))), unit: clean(s.hype.unit || 'likes', 12) } : null,
      persona: own(PERSONAS, s.persona) ? s.persona : null,
    },
    chatCommands: chat,
  };
}

/** v0.9.2: old built-in challenge ids that were renamed (the old id still finds the pack). */
export const LEGACY_PACK_IDS = { floor_is_lava: 'lava_bridge_dash' };

export class ChallengePacks {
  constructor({ file = null } = {}) { this.store = new JsonStore(file, { packs: [] }); this.active = null; }
  list() { return [...BUILTIN_PACKS.map((p) => ({ ...p, builtin: true })), ...this.store.data.packs.map((p) => ({ ...p, builtin: false }))]; }
  get(id) { const want = Object.hasOwn(LEGACY_PACK_IDS, id) && !this.store.data.packs.some((p) => p.id === id) ? LEGACY_PACK_IDS[id] : id; return this.list().find((p) => p.id === want) || null; }
  export(id, credits = {}) { const p = this.get(id); if (!p) throw new ToolError('No pack ' + clean(id, 30), 404); const { builtin, ...rest } = p; return JSON.stringify({ format: 'simple-ai-bridge-challenge-pack', ...rest, ...creditsOf({ ...rest, ...Object.fromEntries(Object.entries(credits).filter(([, v]) => v)) }) }, null, 2); }
  import(json) {
    let p = json;
    if (typeof json === 'string') { if (json.length > 50000) throw new ToolError('Pack too large.'); try { p = JSON.parse(json); } catch { throw new ToolError('Pack is not valid JSON.'); } }
    const v = validatePack(p);
    if (BUILTIN_PACKS.some((b) => b.id === v.id)) throw new ToolError('That id belongs to a built-in pack; rename it.');
    const arr = this.store.data.packs; const i = arr.findIndex((x) => x.id === v.id);
    if (i >= 0) arr[i] = v; else arr.push(v);
    if (arr.length > 100) arr.shift();
    this.store.save();
    return v;
  }
  remove(id) { const arr = this.store.data.packs; const i = arr.findIndex((x) => x.id === id); if (i < 0) return false; arr.splice(i, 1); this.store.save(); return true; }
}
