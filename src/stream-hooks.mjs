// Multi-platform live chat + donation triggers + Creator Control Deck (pause / cancel queue).
// v0.8.1: chat triggers are OFF by default and, when on, only a safe allow-list runs; TikTok gift combos count once
// (at repeatEnd); a Twitch gift bomb counts once (not once per gifted sub); tips in other currencies are converted
// with a rough table (500 JPY is about US$3, not $500); held actions resume at a gentle pace; viewer names go
// through the PG filter.
// v0.9.0 Universal No-Surprise Gate: Twitch, YouTube, TikTok AND Discord all go through ONE gate (gate() below).
// Viewer chat commands (!fireworks, !rain, !loot...) are OFF by default on all four (Discord no longer opts itself in),
// a command that arrives while they are OFF gives a clear 1-line hint, strict global + per-viewer cooldowns apply on
// every platform, and while PAUSED free chat commands are DROPPED (never queued to ambush you on Resume). Paid
// tips / subs are still held for you to decide. Emergency Stop also disconnects live Twitch chat and the Discord bot.
// What it never does: no telemetry, no npm packages.
import { clean, ToolError } from './config.mjs';
import { resolveTrigger } from './triggers.mjs';
import { webSocketProblem } from './compat.mjs';

// ---------- Twitch IRC parsing ----------
export function parseIrc(line) {
  let rest = String(line), tags = {}, prefix = null;
  if (rest.startsWith('@')) { const i = rest.indexOf(' '); for (const kv of rest.slice(1, i).split(';')) { const [k, v = ''] = kv.split('='); tags[k] = v.replace(/\\s/g, ' ').replace(/\\:/g, ';'); } rest = rest.slice(i + 1); }
  if (rest.startsWith(':')) { const i = rest.indexOf(' '); prefix = rest.slice(1, i); rest = rest.slice(i + 1); }
  const ti = rest.indexOf(' :'); const trailing = ti >= 0 ? rest.slice(ti + 2) : null; const head = (ti >= 0 ? rest.slice(0, ti) : rest).split(' ').filter(Boolean);
  return { tags, prefix, command: head[0], params: head.slice(1), trailing };
}

// v0.8.2 strict amounts: a real finite number, or a plain decimal string ("5", "4.99", "$5.00"). Text such as
// "5; DROP", "1e308", "0x10", "NaN", negatives and booleans count as 0 (they used to have their letters stripped,
// so "1e308" became 1308). Tip and gift amounts are also capped at MAX_TIP_USD.
export const MAX_TIP_USD = 10000;
export function num(v) {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? v : 0;
  if (typeof v !== 'string') return 0;
  const m = /^\s*\$?\s*(\d{1,15}(?:\.\d{1,6})?)\s*$/.exec(v);
  const n = m ? Number(m[1]) : 0;
  return Number.isFinite(n) && n > 0 ? n : 0;
}
const ev = (platform, type, user, extra = {}) => {
  const e = { platform, type, user: clean(user || 'anonymous', 32) || 'anonymous', ...extra };
  if (e.amount !== undefined) e.amount = Math.min(MAX_TIP_USD, typeof e.amount === 'number' && Number.isFinite(e.amount) && e.amount > 0 ? e.amount : 0);
  if (e.text !== undefined) { e.text = clean(e.text, 200); const m = /^!([a-z0-9_]{1,20})\s*(.*)$/i.exec(e.text); if (type === 'chat' && m) { e.command = m[1].toLowerCase(); e.args = m[2]; } }
  return e;
};
export const TIKTOK_USD_PER_DIAMOND = 0.005; // rough creator-side estimate; edit to taste
/** Rough US-dollar value of 1 unit of each currency (only used to pick a tip tier, never for money). Edit in config: stream.currencyRates. */
export const USD_PER = { USD: 1, AUD: 0.65, NZD: 0.6, CAD: 0.73, EUR: 1.08, GBP: 1.27, JPY: 0.0067, KRW: 0.00074, INR: 0.012, BRL: 0.18, MXN: 0.055, CHF: 1.12, SEK: 0.095, NOK: 0.093, DKK: 0.145, PLN: 0.25, SGD: 0.74, HKD: 0.13, PHP: 0.017, IDR: 0.000063, ZAR: 0.054, TRY: 0.03, RUB: 0.011, CNY: 0.14, TWD: 0.031, THB: 0.028, MYR: 0.22 };
let RATES = { ...USD_PER };
export function setCurrencyRates(extra) { RATES = { ...USD_PER }; for (const [k, v] of Object.entries(extra || {})) if (/^[A-Z]{3}$/.test(k) && Number(v) > 0) RATES[k] = Number(v); }
/** Amount in rough US dollars. Unknown currencies count as the smallest tip (never as a big one). */
export function toUsd(amount, currency) {
  const a = num(amount); if (!currency) return a;
  const c = String(currency).toUpperCase().trim(); const r = RATES[c];
  return r ? Math.round(a * r * 100) / 100 : (a > 0 ? 0.01 : 0);
}
/** Chat commands that may run when chat triggers are switched on: gentle, non-destructive ones only. */
export const CHAT_SAFE_TRIGGERS = ['fireworks', 'pg_confetti', 'rain', 'clear_weather', 'day', 'speed_boost', 'heal_all', 'loot_drop'];

/** Normalize a platform payload into zero or more events: chat | like | sub | tip | gift | follow. Amounts are treated as USD-ish. */
export function normalize(platform, p) {
  const out = [];
  if (!p || typeof p !== 'object') return out;
  switch (platform) {
    case 'twitch': {
      const t = p.tags || {}, user = t['display-name'] || (p.prefix || '').split('!')[0];
      const mid = t['msg-id'] || '';
      if (p.command === 'USERNOTICE' && mid === 'subgift' && t['msg-param-community-gift-id']) break; // part of a gift bomb: already counted once below
      if (p.command === 'PRIVMSG') {
        if (t.bits) out.push(ev('twitch', 'tip', user, { amount: num(t.bits) / 100, text: p.trailing || '', bits: num(t.bits) }));
        else out.push(ev('twitch', 'chat', user, { text: p.trailing || '' }));
      } else if (p.command === 'USERNOTICE' && /^(sub|resub|subgift|submysterygift)$/.test(t['msg-id'] || '')) {
        out.push(ev('twitch', 'sub', user || t.login, { tier: t['msg-param-sub-plan'] || '1000', months: num(t['msg-param-cumulative-months']) || 1, ...(mid === 'submysterygift' ? { gifts: num(t['msg-param-mass-gift-count']) || 1 } : {}) }));
      }
      break;
    }
    case 'streamlabs': {
      const items = Array.isArray(p.message) ? p.message : [p.message || p];
      for (const m of items) {
        if (!m) continue;
        if (p.type === 'donation') out.push(ev('streamlabs', 'tip', m.name || m.from, { amount: toUsd(num(m.amount), m.currency), originalAmount: num(m.amount), currency: m.currency || null, text: m.message || '' }));
        else if (p.type === 'subscription' || p.type === 'resub') out.push(ev('streamlabs', 'sub', m.name, { tier: m.sub_plan || '1000', months: num(m.months) || 1 }));
        else if (p.type === 'bits') out.push(ev('streamlabs', 'tip', m.name, { amount: num(m.amount) / 100, text: m.message || '' }));
        else if (p.type === 'follow') out.push(ev('streamlabs', 'follow', m.name));
      }
      break;
    }
    case 'streamelements': {
      const type = p.type || (p.listener || '').replace('-latest', '');
      const d = p.data || p.event || {};
      const user = d.displayName || d.username || d.name;
      if (type === 'tip') out.push(ev('streamelements', 'tip', user, { amount: toUsd(num(d.amount), d.currency), originalAmount: num(d.amount), currency: d.currency || null, text: d.message || '' }));
      else if (type === 'subscriber') out.push(ev('streamelements', 'sub', user, { tier: String(d.tier || '1000'), months: num(d.amount) || 1 }));
      else if (type === 'cheer') out.push(ev('streamelements', 'tip', user, { amount: num(d.amount) / 100, text: d.message || '' }));
      else if (type === 'follower' || type === 'follow') out.push(ev('streamelements', 'follow', user));
      break;
    }
    case 'youtube': {
      const items = Array.isArray(p.items) ? p.items : [p];
      for (const it of items) {
        const s = it.snippet || {}, user = it.authorDetails?.displayName || s.authorDisplayName;
        if (s.type === 'superChatEvent') out.push(ev('youtube', 'tip', user, { amount: toUsd(num(s.superChatDetails?.amountMicros) / 1e6, s.superChatDetails?.currency), currency: s.superChatDetails?.currency || null, text: s.superChatDetails?.userComment || '' }));
        else if (s.type === 'superStickerEvent') out.push(ev('youtube', 'tip', user, { amount: toUsd(num(s.superStickerDetails?.amountMicros) / 1e6, s.superStickerDetails?.currency), currency: s.superStickerDetails?.currency || null, text: '' }));
        else if (s.type === 'newSponsorEvent' || s.type === 'memberMilestoneChatEvent') out.push(ev('youtube', 'sub', user, { tier: 'member' }));
        else if (s.type === 'textMessageEvent' || s.displayMessage) out.push(ev('youtube', 'chat', user, { text: s.displayMessage || s.textMessageDetails?.messageText || '' }));
        else if (it.type === 'like' || p.likes) out.push(ev('youtube', 'like', user, { count: num(it.count || p.likes) || 1 }));
      }
      break;
    }
    case 'tiktok': {
      const e = p.event || p.type, d = p.data || p;
      const user = d.uniqueId || d.nickname || d.user;
      if (e === 'chat') out.push(ev('tiktok', 'chat', user, { text: d.comment || '' }));
      // Streakable gifts arrive many times during a combo (repeatEnd: false) with a growing repeatCount: count only the final one.
      else if (e === 'gift' && (d.repeatEnd === false || d.repeatEnd === 0) && Number(d.giftType) === 1) break;
      else if (e === 'gift') { const diamonds = num(d.diamondCount) * (num(d.repeatCount) || 1); out.push(ev('tiktok', 'gift', user, { amount: Math.round(diamonds * TIKTOK_USD_PER_DIAMOND * 100) / 100, gift: clean(d.giftName, 30), diamonds })); }
      else if (e === 'like') out.push(ev('tiktok', 'like', user, { count: num(d.likeCount) || 1 }));
      else if (e === 'subscribe') out.push(ev('tiktok', 'sub', user, { tier: 'subscriber' }));
      else if (e === 'follow') out.push(ev('tiktok', 'follow', user));
      break;
    }
    default: {
      const types = ['chat', 'like', 'sub', 'tip', 'gift', 'follow'];
      if (types.includes(p.type)) out.push(ev(clean(platform, 16) || 'custom', p.type, p.user, { text: p.text, amount: p.amount !== undefined ? num(p.amount) : undefined, count: p.count !== undefined ? num(p.count) : undefined }));
    }
  }
  return out;
}

// ---------- Twitch anonymous read-only chat ----------
export class TwitchChat {
  constructor({ WebSocketImpl = globalThis.WebSocket, url = 'wss://irc-ws.chat.twitch.tv:443', onEvent = () => {}, onStatus = () => {} } = {}) {
    Object.assign(this, { WS: WebSocketImpl, url, onEvent, onStatus }); this.ws = null; this.channel = null; this.connected = false; this.stopped = true; this.messages = 0; this.retry = 0; this.timer = null;
  }
  connect(channel) {
    const ch = String(channel || '').toLowerCase().replace(/^#/, '');
    if (!/^[a-z0-9_]{2,25}$/.test(ch)) throw new ToolError('Invalid Twitch channel name.');
    const problem = webSocketProblem(this.WS, 'Live Twitch chat'); if (problem) throw new ToolError(problem, 501);
    this.stop(); this.channel = ch; this.stopped = false; this.#open();
    return this.status();
  }
  #retry() {
    if (this.stopped) return;
    const delay = Math.min(30000, 1000 * 2 ** this.retry++);
    clearTimeout(this.timer); this.timer = setTimeout(() => this.#open(), delay); this.timer.unref?.();
  }
  #open() {
    let ws;
    try { ws = new this.WS(this.url); } catch (e) { this.lastError = 'Could not start the Twitch connection: ' + e.message; this.#retry(); return; } // never let a reconnect crash the app
    this.ws = ws;
    const guard = (fn) => (...a) => { try { return fn(...a); } catch (e) { this.lastError = e.message; } };
    ws.onopen = guard(() => {
      ws.send('CAP REQ :twitch.tv/tags twitch.tv/commands'); ws.send('PASS SCHMOOPIIE');
      ws.send('NICK justinfan' + Math.floor(10000 + Math.random() * 89999)); ws.send('JOIN #' + this.channel);
    });
    ws.onmessage = guard((m) => {
      for (const line of String(m.data).split('\r\n').filter(Boolean)) {
        if (line.startsWith('PING')) { ws.send('PONG :tmi.twitch.tv'); continue; }
        const p = parseIrc(line);
        if (p.command === '366' || p.command === 'JOIN') { if (!this.connected) { this.connected = true; this.retry = 0; this.lastError = null; this.onStatus(this.status()); } continue; }
        if (p.command === 'PRIVMSG' || p.command === 'USERNOTICE') { this.messages++; for (const e of normalize('twitch', p)) this.onEvent(e); }
      }
    });
    ws.onclose = guard(() => { if (this.ws !== ws) return; this.connected = false; this.onStatus(this.status()); this.#retry(); });
    ws.onerror = guard(() => { this.lastError = 'Twitch connection hiccup (will retry)'; });
  }
  stop() { this.stopped = true; clearTimeout(this.timer); const ws = this.ws; this.ws = null; try { ws?.close(); } catch {} this.connected = false; }
  status() { return { channel: this.channel, connected: this.connected, messages: this.messages, running: !this.stopped, lastError: this.lastError || null }; }
}

// ---------- Rules, cooldowns and the Creator Control Deck queue ----------
/** The four live platforms that share the No-Surprise Gate. */
export const GATED_PLATFORMS = ['twitch', 'youtube', 'tiktok', 'discord'];
export const DEFAULT_RULES = [
  { id: 'tip_20_traitor', when: { type: ['tip', 'gift'], minAmount: 20 }, action: { kind: 'traitor', seconds: 120 } },
  // H3 (Round 5): a $5-$19.99 tip used to spawn a Creeper when PG-Safe was OFF. Tips must never grief builds, so it is
  // a Loot Drop now (no mobs, nothing that breaks blocks). You can still add your own rules in config.json.
  { id: 'tip_5_loot', when: { type: ['tip', 'gift'], minAmount: 5, maxAmount: 19.99 }, action: { kind: 'trigger', trigger: 'loot_drop' } },
  { id: 'tip_small_fireworks', when: { type: ['tip', 'gift'], minAmount: 0.01, maxAmount: 4.99 }, action: { kind: 'trigger', trigger: 'fireworks' } },
  { id: 'sub_gear', when: { type: 'sub' }, action: { kind: 'ai_gear' } },
  { id: 'like_hype', when: { type: 'like' }, action: { kind: 'hype' } },
  { id: 'follow_confetti', when: { type: 'follow' }, action: { kind: 'trigger', trigger: 'pg_confetti' } },
  { id: 'chat_vote', when: { type: 'chat', command: 'vote' }, action: { kind: 'vote' } },
  { id: 'chat_build', when: { type: 'chat', command: 'build' }, action: { kind: 'build_propose' } },
  { id: 'chat_answer', when: { type: 'chat', command: 'answer' }, action: { kind: 'dm_answer' } },
];
const PAID = new Set(['tip', 'gift', 'sub']);
const NO_COOLDOWN = new Set(['hype', 'vote', 'dm_answer']);
/** M2 (Round 5): viewer chat commands that skip only the GLOBAL cooldown (many viewers vote at once); per-viewer still applies. */
const NO_GLOBAL_COOLDOWN = new Set(['vote']);

export class StreamHooks {
  constructor({ config = {}, executor = async () => ({}), emit = () => {}, filterText = (t) => t, chatCommands = () => ({}), now = () => Date.now() } = {}) {
    const s = config.stream || {};
    Object.assign(this, { executor, emit, filterText, chatCommands, now });
    this.rules = Array.isArray(s.rules) && s.rules.length ? s.rules : DEFAULT_RULES;
    this.perViewerMs = s.perViewerCooldownMs ?? 30000; this.globalMs = s.globalCooldownMs ?? 3000;
    this.allowChatTriggers = s.allowChatTriggers === true; // off unless you switch it on
    this.chatAllowList = (Array.isArray(s.chatTriggerAllowList) ? s.chatTriggerAllowList : CHAT_SAFE_TRIGGERS).map((x) => resolveTrigger(x)).filter((x) => x && x !== 'skin_reset');
    this.resumePaceMs = Number.isFinite(s.resumePaceMs) ? Math.max(0, s.resumePaceMs) : 250;
    if (s.currencyRates) setCurrencyRates(s.currencyRates);
    this.paused = false; this.queue = []; this.seq = 0; this.lastByViewer = new Map(); this.lastGlobal = 0;
    this.counts = { events: 0, actions: 0, cooldown: 0, cancelled: 0, ignored: 0, chatOff: 0, droppedPaused: 0 };
    this.lastHintAt = -Infinity; this.lastHint = null; this.onEmergency = null;
  }
  /** Is this a viewer chat command that would change the world (a trigger or an Add-On Pack chat command)? */
  #isChatTrigger(e) {
    if (e.type !== 'chat' || !e.command) return false;
    const packMap = this.chatCommands() || {};
    if (Object.hasOwn(packMap, '!' + e.command)) return true;
    const asked = resolveTrigger(e.command);
    return !!asked && this.chatAllowList.includes(asked);
  }
  /**
   * v0.9.0 the ONE gate for every platform. Returns null when the event may go on, or a result object when it stops here.
   * Order: paused (free events are dropped) -> chat commands switched off (1-line hint) -> carry on to rules + cooldowns.
   * L4 (Round 5): while Paused EVERY free event (chat, follow, like) is dropped; only paid ones (tip, gift, sub) wait.
   * M2 (Round 5): "Allow viewer chat commands" OFF now stops EVERY !command (!build, !vote, !answer, pack commands,
   * triggers), not just the trigger list.
   */
  gate(e) {
    const free = !PAID.has(e.type);
    if (this.paused && free) { this.counts.droppedPaused++; return { status: 'dropped_paused', event: e, hint: 'Paused: free viewer events (chat commands, follows, likes) are dropped (not saved for later).' }; }
    if (e.type === 'chat' && e.command && !this.allowChatTriggers) {
      this.counts.chatOff++;
      const hint = '💡 ' + e.platform + ' viewer typed !' + clean(e.command, 20) + ' but "Allow viewer chat commands" is OFF (switch it on in the Creator Control Deck).';
      const n = this.now();
      if (n - this.lastHintAt > 10000) { this.lastHintAt = n; this.emit('deck', { msg: hint, hint: true }); }
      this.lastHint = hint;
      return { status: 'chat_off', event: e, hint };
    }
    return null;
  }
  /** Per-viewer + global cooldowns. Returns a cooldown result, or null (and records the use). */
  #cooldown(e, kind) {
    const n = this.now(), key = e.platform + ':' + String(e.user || '').toLowerCase();
    const isCmd = e.type === 'chat' && !!e.command;
    if (PAID.has(e.type) || (!isCmd && NO_COOLDOWN.has(kind))) return null;
    const last = this.lastByViewer.get(key) || 0;
    if (n - last < this.perViewerMs) { this.counts.cooldown++; return { status: 'cooldown', scope: 'viewer', retryInMs: this.perViewerMs - (n - last), event: e }; }
    const global = !NO_GLOBAL_COOLDOWN.has(kind);
    if (global && n - this.lastGlobal < this.globalMs) { this.counts.cooldown++; return { status: 'cooldown', scope: 'global', retryInMs: this.globalMs - (n - this.lastGlobal), event: e }; }
    this.lastByViewer.set(key, n); if (global) this.lastGlobal = n;
    if (this.lastByViewer.size > 5000) this.lastByViewer.clear();
    return null;
  }
  /**
   * M1 (Round 5): viewer chat that goes straight into the world (Discord !say / !mc / !chat) uses the same gate:
   * dropped while Paused, refused while chat commands are OFF, and per-viewer + global cooldowns. null = go ahead.
   */
  viewerChat(platform, user, command = 'say') {
    this.counts.events++;
    const e = { platform, type: 'chat', user: this.filterText(clean(user, 24)) || 'anonymous', command: String(command || 'say').toLowerCase(), text: '!' + command };
    return this.gate(e) || this.#cooldown(e, 'chat');
  }
  setAllowChatTriggers(on) { this.allowChatTriggers = on === true; this.emit('deck', { msg: this.allowChatTriggers ? '✅ Viewer chat commands are ON (cooldowns apply)' : '⛔ Viewer chat commands are OFF' }); return { ok: true, allowChatTriggers: this.allowChatTriggers }; }
  #match(e) {
    const cands = this.rules.filter((r) => {
      const w = r.when || {}; const types = [].concat(w.type || []);
      if (types.length && !types.includes(e.type)) return false;
      if (w.platform && w.platform !== e.platform) return false;
      if (w.command && w.command !== e.command) return false;
      if (w.minAmount !== undefined && !((e.amount || 0) >= w.minAmount)) return false;
      if (w.maxAmount !== undefined && !((e.amount || 0) <= w.maxAmount)) return false;
      return true;
    }).sort((a, b) => (b.when?.minAmount || 0) - (a.when?.minAmount || 0));
    if (cands.length) return { rule: cands[0].id, action: { ...cands[0].action } };
    if (e.type === 'chat' && e.command) {
      const packMap = this.chatCommands() || {};
      const fromPack = !this.allowChatTriggers || resolveTrigger(packMap['!' + e.command]) === 'skin_reset' ? null : packMap['!' + e.command];
      const asked = resolveTrigger(e.command);
      // v0.9.0: every platform (Discord too) needs allowChatTriggers. No silent opt-ins.
      const optedIn = this.allowChatTriggers;
      const trig = fromPack || (optedIn && asked && this.chatAllowList.includes(asked) ? asked : null);
      if (trig) return { rule: fromPack ? 'pack_command' : 'chat_trigger', action: { kind: 'trigger', trigger: trig } };
    }
    return null;
  }
  /** Ingest a raw platform payload. Returns the queue items created. */
  async ingest(platform, payload) {
    const events = normalize(platform, payload);
    const items = [];
    for (const e of events) items.push(await this.handle(e));
    return { ok: true, events: events.length, items };
  }
  async handle(e) {
    this.counts.events++;
    if (e.text) e.text = this.filterText(e.text);
    e.user = this.filterText(e.user) || 'anonymous';
    const label = e.type === 'chat' ? '<' + e.user + '> ' + e.text : e.user + ' ' + ({ tip: 'tipped $' + (e.amount || 0).toFixed(2), gift: 'sent ' + (e.gift || 'a gift') + ' ($' + (e.amount || 0).toFixed(2) + ')', sub: 'subscribed', like: 'sent ' + (e.count || 1) + ' likes', follow: 'followed' }[e.type] || e.type);
    this.emit('stream', { msg: '[' + e.platform + '] ' + label, platform: e.platform, eventType: e.type, silent: e.type === 'like' });
    const g = this.gate(e); if (g) return g;
    const m = this.#match(e);
    if (!m) { this.counts.ignored++; return { status: 'ignored', event: e }; }
    const n = this.now();
    const cd = this.#cooldown(e, m.action.kind); if (cd) return cd; // M2 (Round 5): every !command has cooldowns too
    const item = { id: ++this.seq, at: n, status: 'queued', rule: m.rule, action: m.action, event: e, result: null };
    this.queue.push(item); if (this.queue.length > 200) this.queue.shift();
    if (!this.paused) await this.#run(item);
    else this.emit('queue', { msg: 'Held (paused): ' + label, silent: true });
    return item;
  }
  /** Inject an action directly (e.g. incoming Cross-Stream Sabotage). Skips rules/cooldowns but respects Pause/Cancel. */
  async enqueueAction(event, action, rule = 'direct') {
    const e = { platform: 'custom', type: 'custom', user: 'system', ...event };
    const item = { id: ++this.seq, at: this.now(), status: 'queued', rule, action, event: e, result: null };
    this.queue.push(item); if (this.queue.length > 200) this.queue.shift();
    if (!this.paused) await this.#run(item);
    return item;
  }
  async #run(item) {
    if (item.status !== 'queued') return;
    item.status = 'running';
    try { item.result = await this.executor(item.action, item.event); item.status = 'done'; this.counts.actions++; }
    catch (e) { item.status = 'failed'; item.result = { error: e.message }; }
  }
  pause() { this.paused = true; this.emit('deck', { msg: 'PAUSED: incoming stream actions are on hold' }); return this.view(); }
  async resume() {
    this.paused = false; this.emit('deck', { msg: 'Resumed: running held actions' });
    // Held actions run one by one at a gentle pace (not 200 back-to-back), and Pause stops them again.
    let first = true;
    for (const it of this.queue.filter((q) => q.status === 'queued')) {
      if (this.paused) break;
      if (!first && this.resumePaceMs) await new Promise((r) => { const tm = setTimeout(r, this.resumePaceMs); tm.unref?.(); });
      if (this.paused) break;
      first = false; await this.#run(it);
    }
    return this.view();
  }
  cancel() {
    let n = 0; for (const it of this.queue) if (it.status === 'queued') { it.status = 'cancelled'; n++; }
    this.counts.cancelled += n; this.emit('deck', { msg: 'Cancelled ' + n + ' queued action' + (n === 1 ? '' : 's') });
    return { ...this.view(), cancelled: n };
  }
  emergencyStop() {
    this.paused = true; const r = this.cancel();
    let disconnected = [];
    try { disconnected = this.onEmergency?.() || []; } catch { /* still stopped */ }
    this.emit('deck', { msg: 'EMERGENCY STOP: everything paused and cleared' + (disconnected.length ? ', ' + disconnected.join(' and ') + ' disconnected' : '') });
    return { ...r, paused: true, disconnected };
  }
  cancelOne(id) { const it = this.queue.find((q) => q.id === Number(id)); if (!it || it.status !== 'queued') return false; it.status = 'cancelled'; this.counts.cancelled++; return true; }
  view() {
    return { ok: true, paused: this.paused, allowChatTriggers: this.allowChatTriggers, lastHint: this.lastHint, held: this.queue.filter((q) => q.status === 'queued').length, counts: { ...this.counts },
      cooldowns: { perViewerMs: this.perViewerMs, globalMs: this.globalMs },
      queue: this.queue.slice(-20).reverse().map((q) => ({ id: q.id, status: q.status, rule: q.rule, action: q.action.kind + (q.action.trigger ? ':' + q.action.trigger : ''), user: q.event.user, platform: q.event.platform, type: q.event.type, amount: q.event.amount ?? null })) };
  }
}
