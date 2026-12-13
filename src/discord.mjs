// Discord integration (zero dependencies).
//  FREE   - Webhook: post session recaps, Build-Judge scorecards and thumbnail snaps to a channel.
//  PRO    - Bot: members with your Paid Member role can fire Zero-Credit triggers or chat with the world
//           from a members-only Discord room. Uses Node 22+ native WebSocket + fetch (Discord Gateway v10).
// Secrets (webhook URL, bot token) live only in config.json / data/discord.json on this PC. The bot token is
// never read from the environment unless discord.allowEnvToken === true. Nothing here ever logs a secret.
//
// The ONLY addresses this file can contact: your own webhook URL (checked to be https://discord.com or
// https://discordapp.com /api/webhooks/...), https://discord.com/api/v10 (bot replies) and
// wss://gateway.discord.gg (bot connection). Nothing is contacted until you add a webhook or press Connect bot.
// Auto-Whitelist: "!join <name>" / "!leave" and role-loss events are handed to collab-smp.mjs, which validates
// the name before any server command. No telemetry, no npm packages (Node built-ins only).
import { clean, ToolError, JsonStore } from './config.mjs';
import { webSocketProblem } from './compat.mjs';

const WEBHOOK_RE = /^\/api\/webhooks\/(\d{15,25})\/([A-Za-z0-9_-]{30,120})\/?$/;
export const DISCORD_API = 'https://discord.com/api/v10';
export const GATEWAY_URL = 'wss://gateway.discord.gg/?v=10&encoding=json';
// GUILDS (1) + GUILD_MESSAGES (512) + MESSAGE_CONTENT (32768)
export const INTENTS = 1 | 512 | 32768;
// + GUILD_MEMBERS (2, privileged "Server Members Intent"): lets the bot see role changes so a member who loses the
// supporter role is taken off the Minecraft whitelist automatically. Turn off with discord.trackRoleLoss: false.
export const MEMBER_INTENT = 2;
const SNOWFLAKE = /^\d{15,25}$/;

/** Strict webhook check: only https://discord.com/api/webhooks/... or https://discordapp.com/api/webhooks/... (no SSRF). */
export function validateWebhookUrl(raw) {
  const s = String(raw ?? '').trim();
  if (!s) throw new ToolError('Paste a Discord webhook URL (Server Settings → Integrations → Webhooks → Copy Webhook URL).');
  let u; try { u = new URL(s); } catch { throw new ToolError('That does not look like a Discord webhook URL.'); }
  if (u.protocol !== 'https:' || !['discord.com', 'discordapp.com'].includes(u.hostname) || u.port || u.username || u.password || u.search || u.hash || !WEBHOOK_RE.test(u.pathname)) {
    throw new ToolError('Only Discord webhook URLs are allowed: https://discord.com/api/webhooks/<id>/<token>.');
  }
  const [, id, token] = u.pathname.match(WEBHOOK_RE);
  return { url: 'https://' + u.hostname + '/api/webhooks/' + id + '/' + token, id, token };
}
export const maskSecret = (s) => (s ? '••••••' + String(s).slice(-4) : '');
const ids = (a) => (Array.isArray(a) ? a : String(a || '').split(/[\s,]+/)).map(String).filter((x) => SNOWFLAKE.test(x)).slice(0, 25);

export class Discord {
  constructor({ config = {}, fetchImpl = (...a) => fetch(...a), WebSocketImpl, emit = () => {}, file = null, now = () => Date.now(), env = process.env,
    onTrigger = async () => ({}), onChat = async () => ({}), onWhitelist = async () => ({ ok: false, error: 'The whitelist is not set up on this bridge.' }), license = null, filterText = (t) => t } = {}) {
    Object.assign(this, { config, fetch: fetchImpl, emit, now, env, onTrigger, onChat, onWhitelist, license, filterText });
    this.WS = WebSocketImpl;
    this.store = new JsonStore(file, { webhookUrl: '', autoPost: null });
    this.ws = null; this.hb = null; this.seq = null; this.botUser = null; this.state = 'off'; this.lastError = null; this.retry = 0; this.retryTimer = null; this.wanted = false;
    this.stats = { posted: 0, dropped: 0, failed: 0, commands: 0, denied: 0, chats: 0, joins: 0, leaves: 0, roleRemovals: 0 };
    this.queue = []; this.lastPost = 0; this.timer = null;
  }
  get c() { return this.config.discord || {}; }
  // ------------------------------------------------------------------ webhook (free)
  get webhookUrl() { const u = this.store.data.webhookUrl || this.c.webhookUrl || ''; try { return u ? validateWebhookUrl(u).url : ''; } catch { return ''; } }
  get autoPost() { return { recaps: true, judge: true, thumbnails: true, ...(this.c.autoPost || {}), ...(this.store.data.autoPost || {}) }; }
  setWebhook(url) {
    if (url === '' || url === null) { this.store.data.webhookUrl = ''; this.store.save(); return { ok: true, webhook: false }; }
    const v = validateWebhookUrl(url); this.store.data.webhookUrl = v.url; this.store.save();
    return { ok: true, webhook: true, webhookMasked: maskSecret(v.token) };
  }
  setAutoPost(a = {}) { const cur = this.autoPost; for (const k of ['recaps', 'judge', 'thumbnails']) if (typeof a[k] === 'boolean') cur[k] = a[k]; this.store.data.autoPost = cur; this.store.save(); return { ok: true, autoPost: cur }; }
  #footer() { return this.c.poweredByFooter === false ? undefined : { text: 'Powered by Simple AI Bridge' }; }
  /** Build the message for a kind of announcement. Everything is PG-filtered and mentions are disabled. */
  build(kind, d = {}) {
    const f = (t, n) => this.filterText(clean(String(t ?? ''), n));
    let embed;
    if (kind === 'recap') embed = { title: '🎬 Session recap', description: f(d.text || 'What a session!', 1500), color: 0x5eead4, fields: [d.moments !== undefined && { name: 'Viewer moments', value: String(Number(d.moments) || 0), inline: true }, d.spendUsd !== undefined && { name: 'AI spend', value: '$' + Number(d.spendUsd || 0).toFixed(2), inline: true }].filter(Boolean) };
    else if (kind === 'judge') embed = { title: (d.winner ? '🏆 Winner: ' : '🔨 Build judged: ') + f(d.builder || 'Builder', 40), description: (d.themeName ? 'Theme: ' + f(d.themeName, 40) + '\n' : '') + '"' + f(d.roast || '', 200) + '"', color: d.winner ? 0xfbbf24 : 0xa78bfa,
      fields: [['Creativity', d.creativity], ['Detail', d.detail], ['Theme', typeof d.theme === 'number' ? d.theme : d.themeScore]].filter(([, v]) => v !== undefined).map(([name, v]) => ({ name, value: String(v) + '/10', inline: true })).concat(d.total !== undefined ? [{ name: 'Total', value: d.total + ' / 30', inline: true }] : []) };
    else if (kind === 'thumbnail') embed = { title: '📸 New thumbnail snap', description: f(d.label || d.msg || 'Epic moment', 200), color: 0xf472b6 };
    else if (kind === 'message') embed = { description: f(d.text, 1500), color: 0x5eead4 };
    else throw new ToolError('Discord posts can be: recap, judge, thumbnail, message');
    if (!embed.description && kind === 'message') throw new ToolError('Nothing to post.');
    const footer = this.#footer(); if (footer) embed.footer = footer;
    return { username: 'Simple AI Bridge', embeds: [embed], allowed_mentions: { parse: [] } };
  }
  /** Post now (user-initiated). */
  async post(kind, data) {
    const url = this.webhookUrl; if (!url) throw new ToolError('No Discord webhook yet. Paste one in the Discord panel (free).');
    const waitMs = (this.backoffUntil || 0) - this.now();
    if (waitMs > 0) throw new ToolError('Discord asked us to slow down. Try again in ' + Math.ceil(waitMs / 1000) + 's.', 429);
    const body = this.build(kind, data);
    const r = await this.fetch(url + '?wait=true', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000) });
    if (r.status === 429) { // rate limited: wait as long as Discord asks (1 s to 60 s)
      let ra = Number(r.headers?.get?.('retry-after')); try { const j = await r.json(); if (Number.isFinite(Number(j?.retry_after))) ra = Number(j.retry_after); } catch { /* no body */ }
      this.backoffUntil = this.now() + Math.min(60000, Math.max(1000, (Number.isFinite(ra) && ra > 0 ? ra : 5) * 1000));
    }
    if (!r.ok) { this.stats.failed++; this.lastError = 'Discord webhook said HTTP ' + r.status + (r.status === 404 ? ' (the webhook was deleted; paste a new one)' : r.status === 429 ? ' (slow down)' : ''); throw new ToolError(this.lastError, r.status === 429 ? 429 : 400); }
    this.stats.posted++; this.lastPost = this.now(); this.lastError = null;
    return { ok: true, kind, posted: true };
  }
  /** Auto-post from live activity (rate limited: 1 per 2 s, max 5 waiting; never throws). */
  onActivity(a) {
    if (!a || !this.webhookUrl) return;
    const ap = this.autoPost; let job = null;
    if (a.type === 'judge' && a.card && ap.judge) job = ['judge', { ...a.card, winner: !!a.winner || !!a.card.winner }];
    else if (a.type === 'thumbnail' && ap.thumbnails) job = ['thumbnail', { label: String(a.msg || '').replace(/^Thumbnail saved:\s*/, '') }];
    else if (a.type === 'session' && a.recap && ap.recaps) job = ['recap', a.recap];
    if (!job) return;
    if (this.queue.length >= 5) { this.stats.dropped++; return; }
    this.queue.push(job); this.#pump();
  }
  #pump() {
    if (this.timer || !this.queue.length) return;
    const wait = Math.max(0, 2000 - (this.now() - this.lastPost));
    const backoff = Math.max(0, (this.backoffUntil || 0) - this.now());
    this.timer = setTimeout(async () => { this.timer = null; const job = this.queue.shift(); try { await this.post(...job); } catch (e) { if (e?.code === 429 && this.queue.length < 5) this.queue.unshift(job); } this.#pump(); }, Math.max(backoff, this.lastPost ? wait : 0));
    this.timer.unref?.();
  }
  // ------------------------------------------------------------------ bot (Streamer Pro)
  get token() { return String(this.c.botToken || (this.c.allowEnvToken === true ? this.env.DISCORD_BOT_TOKEN || '' : '')).trim(); }
  get intents() { return INTENTS | (this.c.trackRoleLoss === false ? 0 : MEMBER_INTENT); }
  get allowedChannels() { return ids(this.c.allowedChannelIds); }
  /** Optional: only listen to one Discord server (config.discord.guildId). */
  get guildId() { return SNOWFLAKE.test(String(this.c.guildId || '')) ? String(this.c.guildId) : ''; }
  get paidRole() { return SNOWFLAKE.test(String(this.c.paidRoleId || '')) ? String(this.c.paidRoleId) : ''; }
  connect() {
    const WS = this.WS || globalThis.WebSocket;
    const problem = webSocketProblem(WS, 'The Discord bot'); if (problem) { this.lastError = problem; throw new ToolError(problem); }
    if (!this.token) throw new ToolError('Add your bot token to config.json → "discord": { "botToken": "..." } (Discord Developer Portal → your app → Bot → Reset Token).');
    if (!this.allowedChannels.length) throw new ToolError('Add the members-only channel id(s) to "discord": { "allowedChannelIds": ["..."] } so the bot only listens there.');
    if (!this.paidRole && this.c.allowAnyoneInChannel !== true) throw new ToolError('Add your Paid Member role id to "discord": { "paidRoleId": "..." } (or set allowAnyoneInChannel: true if the channel itself is members-only).');
    if (this.wanted && this.ws && (this.state === 'connecting' || this.state === 'connected')) return { ok: true, state: this.state, already: true }; // never two connections at once
    this.#drop();
    this.wanted = true; this.#open(WS);
    return { ok: true, state: this.state };
  }
  /** Close the old socket quietly (no auto-reconnect from it). */
  #drop() {
    clearTimeout(this.retryTimer); clearInterval(this.hb); this.hb = null;
    const old = this.ws; this.ws = null;
    if (old) { old.onclose = null; old.onmessage = null; old.onerror = null; try { old.close(1000); } catch { /* ignore */ } }
  }
  #open(WS) {
    clearTimeout(this.retryTimer); this.state = 'connecting';
    let ws; try { ws = new WS(this.c.gatewayUrl && /^wss:\/\/gateway(-[a-z0-9-]+)?\.discord\.gg\//.test(this.c.gatewayUrl) ? this.c.gatewayUrl : GATEWAY_URL); } catch (e) { this.lastError = 'Could not open the Discord connection: ' + e.message; this.state = 'error'; return; }
    this.ws = ws;
    ws.onmessage = (ev) => { let m; try { m = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data)); } catch { return; } this.#gateway(m).catch((e) => { this.lastError = e.message; }); };
    ws.onclose = (ev) => {
      clearInterval(this.hb); this.hb = null; if (this.ws === ws) this.ws = null;
      const code = ev?.code;
      const fatal = { 4004: 'Discord says the bot token is wrong. Reset it in the Developer Portal and paste the new one.', 4014: 'Turn on "Message Content Intent" and "Server Members Intent" for your bot (Developer Portal → Bot → Privileged Gateway Intents), or set "trackRoleLoss": false.', 4013: 'Discord rejected the intents.', 4010: 'Discord rejected the shard setup.', 4011: 'This bot needs sharding.', 4012: 'Discord API version not supported.' }[code];
      if (fatal) { this.lastError = fatal; this.state = 'error'; this.wanted = false; this.emit('discord', { msg: 'Discord bot stopped: ' + fatal }); return; }
      if (!this.wanted) { this.state = 'off'; return; }
      this.state = 'reconnecting'; const delay = Math.min(60000, 1000 * 2 ** Math.min(6, this.retry++));
      this.retryTimer = setTimeout(() => this.#open(WS), delay); this.retryTimer.unref?.();
    };
    ws.onerror = () => { this.lastError = 'Discord connection error (it will retry).'; };
  }
  #send(o) { try { this.ws?.send(JSON.stringify(o)); } catch { /* closed */ } }
  async #gateway(m) {
    if (m.s !== null && m.s !== undefined) this.seq = m.s;
    if (m.op === 10) {
      const every = Math.max(1000, Number(m.d?.heartbeat_interval) || 41250);
      // Heartbeat; if Discord never ACKed (op 11) the last one, the link is a zombie: close it and reconnect.
      this.acked = true; clearInterval(this.hb);
      this.hb = setInterval(() => { if (!this.acked) { this.lastError = 'Discord stopped answering heartbeats; reconnecting.'; try { this.ws?.close(4000); } catch { /* ignore */ } return; } this.acked = false; this.#send({ op: 1, d: this.seq }); }, every); this.hb.unref?.();
      this.#send({ op: 2, d: { token: this.token, intents: this.intents, properties: { os: process.platform, browser: 'simple-ai-bridge', device: 'simple-ai-bridge' } } });
      return;
    }
    if (m.op === 11) { this.acked = true; return; }
    if (m.op === 1) return this.#send({ op: 1, d: this.seq });
    // 7 = Discord asks us to reconnect; 9 = invalid session (start a fresh one: no resume, so forget the sequence).
    if (m.op === 7 || m.op === 9) { if (m.op === 9) this.seq = null; try { this.ws?.close(4000); } catch { /* ignore */ } return; }
    if (m.op !== 0) return;
    if (m.t === 'READY') { this.botUser = { id: m.d?.user?.id, name: clean(m.d?.user?.username || 'bot', 32) }; this.state = 'connected'; this.retry = 0; this.lastError = null; this.emit('discord', { msg: 'Discord bot connected as ' + this.botUser.name }); return; }
    if (m.t === 'MESSAGE_CREATE') await this.handleMessage(m.d || {});
    if (m.t === 'GUILD_MEMBER_UPDATE' || m.t === 'GUILD_MEMBER_REMOVE') await this.handleMemberChange(m.t, m.d || {});
  }
  /** One Discord message. Exported for tests via the class. Returns what happened (never throws). */
  async handleMessage(d) {
    const text = String(d.content || '').trim();
    // v0.9.0: never react to bots (including ourselves), webhooks or Discord system messages.
    if (!text.startsWith('!') || d.author?.bot || d.author?.system || d.webhook_id || (this.botUser?.id && String(d.author?.id) === String(this.botUser.id))) return { status: 'ignored' };
    if (this.guildId && String(d.guild_id ?? '') !== this.guildId) return { status: 'ignored', reason: 'guild' };
    if (!this.allowedChannels.includes(String(d.channel_id))) return { status: 'ignored', reason: 'channel' };
    const roles = Array.isArray(d.member?.roles) ? d.member.roles.map(String) : [];
    const user = clean(d.member?.nick || d.author?.global_name || d.author?.username || 'member', 24) || 'member';
    const authorId = String(d.author?.id ?? '');
    if (/^!leave$/i.test(text)) { // anyone may take their own name off, even after their role ended
      if (!SNOWFLAKE.test(authorId)) return { status: 'ignored' };
      this.stats.leaves++; const r = await this.onWhitelist({ action: 'leave', discordId: authorId, user });
      await this.#reply(d.channel_id, d.id, r?.ok === false ? '✖ ' + (r.error || 'Could not do that.') : r?.message || '👋 Done.');
      return { status: r?.ok === false ? 'failed' : 'left', user, result: r };
    }
    if (this.paidRole ? !roles.includes(this.paidRole) : this.c.allowAnyoneInChannel !== true) {
      this.stats.denied++; await this.#reply(d.channel_id, d.id, 'This room is for members with the supporter role. 💜');
      return { status: 'denied', user };
    }
    const [cmd, ...rest] = text.slice(1).split(/\s+/); const arg = rest.join(' ');
    if (/^join$/i.test(cmd)) {
      if (!SNOWFLAKE.test(authorId)) return { status: 'ignored' };
      const name = text.slice(1 + cmd.length).replace(/^ +/, '');
      this.stats.joins++; const r = await this.onWhitelist({ action: 'join', discordId: authorId, user, name });
      await this.#reply(d.channel_id, d.id, r?.ok === false ? '✖ ' + (r.error || 'Could not do that.') : r?.message || '✅ Done.');
      return { status: r?.ok === false ? 'failed' : 'joined', user, result: r };
    }
    if (/^(say|mc|chat)$/i.test(cmd)) {
      if (!arg) return { status: 'ignored' };
      this.stats.chats++; const r = await this.onChat({ user, text: clean(arg, 120), command: cmd.toLowerCase() }); // M1 (Round 5): gated in onChat
      await this.#reply(d.channel_id, d.id, r?.ok === false ? '✖ ' + (r.error || 'Could not send that.') : '💬 Sent to the world!');
      return { status: r?.ok === false ? (r.status || 'failed') : 'chat', user, result: r };
    }
    const trig = /^(trigger|t)$/i.test(cmd) ? rest[0] : cmd;
    this.stats.commands++;
    const r = await this.onTrigger({ trigger: String(trig || '').toLowerCase(), user });
    await this.#reply(d.channel_id, d.id, r?.message || (r?.ok === false ? '✖ ' + (r.error || 'Nope') : '⚡ Done!'));
    return { status: r?.status || (r?.ok === false ? 'failed' : 'done'), user, result: r };
  }
  /** Role changes: when a member loses the supporter role (or leaves the server) their whitelist spot is removed. */
  async handleMemberChange(type, d = {}) {
    const id = String(d.user?.id ?? '');
    if (!SNOWFLAKE.test(id) || !this.paidRole) return { status: 'ignored' };
    if (this.guildId && String(d.guild_id ?? '') !== this.guildId) return { status: 'ignored', reason: 'guild' };
    const roles = Array.isArray(d.roles) ? d.roles.map(String) : [];
    if (type === 'GUILD_MEMBER_UPDATE' && roles.includes(this.paidRole)) return { status: 'ignored' };
    const r = await this.onWhitelist({ action: 'role_lost', discordId: id, reason: type === 'GUILD_MEMBER_REMOVE' ? 'server' : 'role' });
    if (r?.removed) this.stats.roleRemovals++;
    return { status: r?.removed ? 'removed' : 'ignored', result: r };
  }
  async #reply(channelId, messageId, text) {
    if (!this.token || !SNOWFLAKE.test(String(channelId)) || this.c.replies === false) return;
    try {
      await this.fetch(DISCORD_API + '/channels/' + channelId + '/messages', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bot ' + this.token },
        body: JSON.stringify({ content: this.filterText(clean(text, 300)), allowed_mentions: { parse: [] }, ...(SNOWFLAKE.test(String(messageId)) ? { message_reference: { message_id: String(messageId), fail_if_not_exists: false } } : {}) }), signal: AbortSignal.timeout(8000) });
    } catch { /* replies are best-effort */ }
  }
  disconnect() { this.wanted = false; clearTimeout(this.retryTimer); clearInterval(this.hb); this.hb = null; try { this.ws?.close(1000); } catch { /* ignore */ } this.ws = null; this.state = 'off'; return { ok: true, state: 'off' }; }
  stop() { this.disconnect(); clearTimeout(this.timer); this.timer = null; this.queue = []; }
  status() {
    const lic = this.license?.status?.();
    return { webhook: !!this.webhookUrl, webhookMasked: this.webhookUrl ? maskSecret(this.webhookUrl.split('/').pop()) : '', autoPost: this.autoPost, poweredByFooter: this.c.poweredByFooter !== false,
      bot: { state: this.state, user: this.botUser?.name || null, tokenSet: !!this.token, tokenMasked: maskSecret(this.token), allowedChannels: this.allowedChannels.length, paidRoleSet: !!this.paidRole, lastError: this.lastError,
        needsNode22: !!webSocketProblem(this.WS || globalThis.WebSocket), edition: lic ? lic.edition : null },
      stats: { ...this.stats }, lastError: this.lastError };
  }
}
