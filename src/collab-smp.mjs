// Mega Collab SMP: one host runs Simple AI Bridge, up to 20 guest streamers share the same Minecraft server.
//  - Guest Passes are always free (no key needed). Each guest links a Minecraft name, a team colour and an
//    optional stream channel, so their chat can buff / gift THEMSELVES or prank a RIVAL streamer or team.
//  - Global Lag Shield: one sliding-window budget for mobs and explosions across ALL streamer chats combined.
//    Anything over budget is swapped for lag-free fun (fireworks + a shout-out) instead of failing.
//  - Discord Auto-Whitelist: paid members type !join <name>; one Minecraft name per Discord member.
// Every name that reaches a server command is validated first, so chat can never inject RCON commands.
//
// What this file touches: Minecraft commands through the existing RCON connection (team, effect, summon,
// whitelist / fwhitelist), data/collab.json and data/whitelist.json on this PC, and (only if you link a guest's
// Twitch channel) Twitch's public read-only chat socket, anonymously.
// What it never touches: no other network calls, no telemetry, no accounts, no npm packages (Node built-ins only).
import crypto from 'node:crypto';
import { ToolError, clean, own, JsonStore } from './config.mjs';
import { TwitchChat } from './stream-hooks.mjs';

export const MAX_GUESTS = 20;
export const TEAMS = {
  red: { label: 'Red', mc: 'red', block: 'red' },
  blue: { label: 'Blue', mc: 'blue', block: 'blue' },
  green: { label: 'Green', mc: 'green', block: 'lime' },
  gold: { label: 'Gold', mc: 'yellow', block: 'yellow' },
  purple: { label: 'Purple', mc: 'light_purple', block: 'purple' },
  aqua: { label: 'Aqua', mc: 'aqua', block: 'light_blue' },
  orange: { label: 'Orange', mc: 'gold', block: 'orange' },
  white: { label: 'White', mc: 'white', block: 'white' },
};
export const TEAM_IDS = Object.keys(TEAMS);
const teamTag = (id) => 'collab_' + id;

// ------------------------------------------------------------------ Minecraft name validation (anti-injection)
const JAVA_RE = /^[A-Za-z0-9_]{3,16}$/;
const BEDROCK_RE = /^\.[A-Za-z0-9_]{1,15}$/;
export const NAME_HELP = 'Minecraft names are 3-16 letters, numbers or _ (Bedrock / Xbox players: a dot then your gamertag, with spaces as _, e.g. .Cool_Gamer).';
/** Strict: Java [A-Za-z0-9_]{3,16} or Floodgate-style ".Gamertag". No spaces, newlines, slashes or selectors, ever. */
export function validateMcName(raw, { allowBedrock = true } = {}) {
  if (typeof raw !== 'string') throw new ToolError(NAME_HELP);
  const s = raw.replace(/^[ \t]+|[ \t]+$/g, '');
  if (!s || s.length > 16 || /[^A-Za-z0-9_.]/.test(s)) throw new ToolError(NAME_HELP);
  if (JAVA_RE.test(s)) return { name: s, edition: 'java', key: s.toLowerCase() };
  if (allowBedrock && BEDROCK_RE.test(s)) return { name: s, edition: 'bedrock', gamertag: s.slice(1), key: s.toLowerCase() };
  throw new ToolError(NAME_HELP);
}
const safeArg = (s) => { if (!/^[.A-Za-z0-9_]{1,16}$/.test(s)) throw new ToolError(NAME_HELP); return s; };

// ------------------------------------------------------------------ Global Lag Shield
export const LAG_DEFAULTS = { windowMs: 15000, maxMobs: 12, maxExplosions: 2 };
const lim = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d; };
export class LagShield {
  constructor(o = {}, now = () => Date.now()) { this.now = now; this.log = []; this.stats = { allowed: 0, downgraded: 0 }; this.configure({ ...LAG_DEFAULTS, ...o }); }
  configure(o = {}) {
    this.windowMs = lim(o.windowMs ?? this.windowMs, 1000, 600000, LAG_DEFAULTS.windowMs);
    this.maxMobs = lim(o.maxMobs ?? this.maxMobs, 0, 200, LAG_DEFAULTS.maxMobs);
    this.maxExplosions = lim(o.maxExplosions ?? this.maxExplosions, 0, 50, LAG_DEFAULTS.maxExplosions);
    return this.view();
  }
  #trim() { const t = this.now() - this.windowMs; while (this.log.length && this.log[0].at <= t) this.log.shift(); }
  usage() { this.#trim(); return this.log.reduce((a, e) => ({ mobs: a.mobs + e.mobs, explosions: a.explosions + e.explosions }), { mobs: 0, explosions: 0 }); }
  /** Charge a cost. Returns true (and records it) if it fits the shared window, false if it should be downgraded. */
  allow({ mobs = 0, explosions = 0 } = {}) {
    if (!mobs && !explosions) return true;
    const u = this.usage();
    if (u.mobs + mobs > this.maxMobs || u.explosions + explosions > this.maxExplosions) { this.stats.downgraded++; return false; }
    this.log.push({ at: this.now(), mobs, explosions }); this.stats.allowed++;
    return true;
  }
  view() { const u = this.log ? this.usage() : { mobs: 0, explosions: 0 }; return { windowMs: this.windowMs, maxMobs: this.maxMobs, maxExplosions: this.maxExplosions, used: u, stats: { ...(this.stats || {}) } }; }
}
/** Costs of the built-in global triggers that spawn mobs or explode (used when a collab is running). */
export const HEAVY_TRIGGERS = { creeper: { mobs: 1, explosions: 1 } };

// ------------------------------------------------------------------ targeted collab actions ("S" = a safe selector)
const tell = (text, color = 'gold') => 'tellraw @a ' + JSON.stringify({ text, color });
const FIREWORK = (s) => 'execute at ' + s + ' run summon firework_rocket ~ ~1 ~ {LifeTime:20}';
export const COLLAB_ACTIONS = {
  speed_boost: { kind: 'buff', label: 'Speed Boost', emoji: '⚡', aliases: ['buff', 'speed'], cmds: (s) => ['effect give ' + s + ' minecraft:speed 30 1 true'] },
  jump_boost: { kind: 'buff', label: 'Jump Boost', emoji: '🦘', aliases: ['jump'], cmds: (s) => ['effect give ' + s + ' minecraft:jump_boost 30 1 true'] },
  heal: { kind: 'buff', label: 'Heal & Feed', emoji: '❤️', aliases: ['heal_all'], cmds: (s) => ['effect give ' + s + ' minecraft:instant_health 1 2 true', 'effect give ' + s + ' minecraft:saturation 5 5 true'] },
  loot_drop: { kind: 'gift', label: 'Loot Drop', emoji: '💎', aliases: ['gift', 'loot'], cmds: (s) => ['execute at ' + s + ' run summon item ~ ~2 ~ {Item:{id:"minecraft:diamond",count:2}}'] },
  golden_apple: { kind: 'gift', label: 'Golden Apple', emoji: '🍏', aliases: ['apple'], cmds: (s) => ['give ' + s + ' minecraft:golden_apple 1'] },
  cake: { kind: 'gift', label: 'Party Cake', emoji: '🎂', cmds: (s) => ['give ' + s + ' minecraft:cake 1'] },
  fireworks: { kind: 'fun', label: 'Fireworks', emoji: '🎆', aliases: ['firework'], cmds: (s) => [FIREWORK(s), 'playsound minecraft:entity.firework_rocket.launch master ' + s] },
  confetti: { kind: 'fun', label: 'Confetti', emoji: '🎉', aliases: ['pg_confetti'], cmds: (s) => ['execute at ' + s + ' run particle minecraft:happy_villager ~ ~1 ~ 1 1 1 0.1 40', 'playsound minecraft:entity.player.levelup master ' + s] },
  creeper: { kind: 'chaos', label: 'Surprise Creeper', emoji: '💥', aliases: ['chaos', 'boom'], unsafe: true, pgSwap: 'chickens', cost: { mobs: 1, explosions: 1 },
    cmds: (s) => ['execute at ' + s + ' run summon creeper ~3 ~ ~3 {Fuse:40,ExplosionRadius:1b}'] },
  zombies: { kind: 'chaos', label: 'Zombie Trio', emoji: '🧟', aliases: ['zombie'], unsafe: true, pgSwap: 'chickens', cost: { mobs: 3 },
    cmds: (s) => [-3, 0, 3].map((d) => 'execute at ' + s + ' run summon zombie ~' + d + ' ~ ~4 {PersistenceRequired:0b}') },
  chickens: { kind: 'chaos', label: 'Chicken Stampede', emoji: '🐔', aliases: ['chicken'], cost: { mobs: 4 }, cmds: (s) => [-2, -1, 1, 2].map((d) => 'execute at ' + s + ' run summon chicken ~' + d + ' ~1 ~2') },
  slowness: { kind: 'chaos', label: 'Sticky Boots', emoji: '🐌', aliases: ['slow'], cmds: (s) => ['effect give ' + s + ' minecraft:slowness 15 1 true'] },
  pumpkin: { kind: 'chaos', label: 'Pumpkin Head', emoji: '🎃', aliases: ['disguise'], cmds: (s) => ['item replace entity ' + s + ' armor.head with minecraft:carved_pumpkin'] },
  levitate: { kind: 'chaos', label: 'Float Away', emoji: '🎈', aliases: ['float'], cmds: (s) => ['effect give ' + s + ' minecraft:slow_falling 13 0 true', 'effect give ' + s + ' minecraft:levitation 3 0 true'] },
};
const ACTION_ALIASES = new Map();
for (const [id, a] of Object.entries(COLLAB_ACTIONS)) { ACTION_ALIASES.set(id, id); for (const al of a.aliases || []) ACTION_ALIASES.set(al, id); }
export const resolveCollabAction = (n) => ACTION_ALIASES.get(String(n || '').toLowerCase()) || null;

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => 'GP-' + Array.from({ length: 8 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
const CODE_RE = /^GP-[A-HJ-NP-Z2-9]{8}$/;
function cleanChannel(v) {
  const s = String(v ?? '').trim(); if (!s) return null;
  if (/^[A-Za-z0-9_]{3,25}$/.test(s)) return { platform: 'twitch', name: s.toLowerCase(), url: 'https://www.twitch.tv/' + s.toLowerCase() };
  let u; try { u = new URL(s); } catch { throw new ToolError('Stream channel: a Twitch name (letters, numbers, _) or a full https:// link.'); }
  if (u.protocol !== 'https:' || u.username || u.password || s.length > 200) throw new ToolError('Stream channel links must be public https:// addresses.');
  const tw = /^(www\.)?twitch\.tv$/i.test(u.hostname) && /^\/([A-Za-z0-9_]{3,25})\/?$/.exec(u.pathname);
  return tw ? { platform: 'twitch', name: tw[1].toLowerCase(), url: 'https://www.twitch.tv/' + tw[1].toLowerCase() } : { platform: 'link', name: clean(u.hostname, 40), url: u.href };
}

export class CollabSMP {
  constructor({ config = {}, conn, emit = () => {}, now = () => Date.now(), file = null, enqueue = null, isPg = () => true, WebSocketImpl, filterText = (t) => t } = {}) {
    Object.assign(this, { config, conn, emit, now, isPg, filterText });
    const g = Number(config.collab?.maxGiftsPerMinute); this.maxGiftsPerMinute = Number.isFinite(g) && g >= 1 ? Math.min(600, Math.floor(g)) : 20;
    this.WS = WebSocketImpl;
    this.store = new JsonStore(file, { passes: [], shield: null });
    if (!Array.isArray(this.store.data.passes)) this.store.data.passes = [];
    this.shield = new LagShield({ ...LAG_DEFAULTS, ...(this.c.lagShield || {}), ...(this.store.data.shield || {}) }, now);
    this.enqueue = enqueue || ((ev, action) => this.fire(action).then((result) => ({ status: 'done', result })));
    this.lastByViewer = new Map(); this.chats = new Map();
    this.counts = { passes: 0, fired: 0, downgraded: 0, cooldown: 0, ignored: 0 };
  }
  get c() { return this.config.collab || {}; }
  get maxGuests() { return lim(this.c.maxGuests, 1, MAX_GUESTS, MAX_GUESTS); }
  get perViewerMs() { return lim(this.c.perViewerCooldownMs, 0, 600000, 20000); }
  get passes() { return this.store.data.passes; }
  get guests() { return this.passes.filter((p) => p.redeemed); }
  /** True once at least one streamer has joined, so global heavy triggers also share the Lag Shield. */
  get active() { return this.guests.length > 0; }
  #save() { this.store.save(); }
  find(code) { const c = String(code || '').trim().toUpperCase(); return this.passes.find((p) => p.code === c) || null; }

  // ---------------------------------------------------------------- Guest Passes (always free)
  createPass({ label } = {}) {
    if (this.passes.length >= this.maxGuests) throw new ToolError('This collab already has ' + this.maxGuests + ' Guest Passes. Remove one to make room.');
    let code; do code = newCode(); while (this.find(code));
    const p = { code, label: clean(label || 'Guest streamer', 32), createdAt: this.now(), redeemed: false };
    this.passes.push(p); this.counts.passes++; this.#save();
    this.emit('collab', { msg: 'New Guest Pass ready: ' + p.label });
    return { ok: true, code, label: p.label, free: true, share: 'Join my Mega Collab SMP! Open Simple AI Bridge → Mega Collab SMP → Join, and type Guest Pass ' + code + '.' };
  }
  async redeem({ code, streamer, mcName, team, channel } = {}) {
    const p = this.find(code);
    if (!CODE_RE.test(String(code || '').trim().toUpperCase()) || !p) throw new ToolError('That Guest Pass code was not found. Check it with the host (it looks like GP-ABCD2345).', 404);
    const v = validateMcName(mcName);
    const t = own(TEAMS, String(team || '').toLowerCase()) ? String(team).toLowerCase() : null;
    if (!t) throw new ToolError('Pick a team colour: ' + TEAM_IDS.join(', ') + '.');
    const name = this.filterText(clean(streamer || v.name, 24)) || v.name;
    const clash = this.guests.find((g) => g.code !== p.code && (g.mcKey === v.key || g.streamer.toLowerCase() === name.toLowerCase()));
    if (clash) throw new ToolError('Another streamer in this collab already uses that name.');
    const ch = cleanChannel(channel);
    if (p.redeemed && p.mcKey !== v.key) await this.#leaveTeam(p);
    Object.assign(p, { redeemed: true, streamer: name, mcName: v.name, mcKey: v.key, edition: v.edition, team: t, channel: ch, joinedAt: this.now() });
    this.#save();
    await this.#joinTeam(p);
    this.emit('collab', { msg: '🤝 ' + name + ' joined the Mega Collab SMP on Team ' + TEAMS[t].label + '!', team: t, from: name });
    return { ok: true, guest: this.#public(p), tip: 'Your chat can now type !buff, !gift or !loot_drop (for you) and !chaos <rival or team> (for a rival).' };
  }
  async #joinTeam(p) {
    const tag = teamTag(p.team);
    await this.conn.command('team add ' + tag);
    await this.conn.command('team modify ' + tag + ' color ' + TEAMS[p.team].mc);
    await this.conn.command('team join ' + tag + ' ' + safeArg(p.mcName));
  }
  async #leaveTeam(p) { try { await this.conn.command('team leave ' + safeArg(p.mcName)); } catch { /* best effort */ } }
  async remove({ code } = {}) {
    const p = this.find(code); if (!p) throw new ToolError('No Guest Pass with that code.', 404);
    this.disconnectChat(p.code);
    if (p.redeemed) await this.#leaveTeam(p);
    this.store.data.passes = this.passes.filter((x) => x !== p); this.#save();
    this.emit('collab', { msg: (p.streamer || p.label) + ' left the collab' });
    return { ok: true, removed: p.code };
  }
  #public(p) { return { code: p.code, label: p.label, redeemed: !!p.redeemed, streamer: p.streamer || null, mcName: p.mcName || null, edition: p.edition || null, team: p.team || null, teamLabel: p.team ? TEAMS[p.team].label : null, channel: p.channel || null, chatLive: this.chats.get(p.code)?.status().connected || false }; }

  // ---------------------------------------------------------------- targeting
  /** "me" / "" → self, "@name" / "name" → that streamer, "red" / "team red" / "red team" → the whole team. */
  resolveTarget(token, from) {
    const raw = String(token || '').trim().toLowerCase().replace(/^@/, '').replace(/^team\s+/, '').replace(/\s+team$/, '');
    if (!raw || raw === 'me' || raw === 'myself' || raw === 'self') return from ? { type: 'player', guest: from, self: true } : null;
    if (own(TEAMS, raw)) return { type: 'team', team: raw, self: !!from && from.team === raw };
    const g = this.guests.find((x) => x.streamer.toLowerCase() === raw || x.mcKey === raw);
    return g ? { type: 'player', guest: g, self: !!from && g.code === from.code } : null;
  }
  #selector(target) {
    if (target.type === 'team') return { sel: '@a[team=' + teamTag(target.team) + ']', count: Math.max(1, this.guests.filter((g) => g.team === target.team).length), label: 'Team ' + TEAMS[target.team].label };
    return { sel: safeArg(target.guest.mcName), count: 1, label: target.guest.streamer };
  }
  /** Chat from one streamer's audience: "!buff", "!gift", "!creeper blue", "!zombies @RivalName". */
  async chat({ code, user, text, platform = 'custom' } = {}) {
    const g = this.find(code);
    if (!g || !g.redeemed) throw new ToolError('Unknown streamer. Use the Guest Pass code of a streamer who has joined.', 404);
    const m = /^!([a-z_]{1,20})(?:\s+(.{0,40}))?$/i.exec(String(text || '').trim());
    const who = this.filterText(clean(user || 'viewer', 24)) || 'viewer'; // PG-filter viewer names before they reach the world
    if (!m) { this.counts.ignored++; return { status: 'ignored' }; }
    const id = resolveCollabAction(m[1]);
    if (!id) { this.counts.ignored++; return { status: 'ignored' }; }
    const def = COLLAB_ACTIONS[id];
    const target = this.resolveTarget(def.kind === 'chaos' && !m[2] ? '' : m[2], g);
    if (def.kind === 'chaos' && (!m[2] || !target)) return { status: 'needs_target', message: 'Chaos is for rivals: try !' + m[1].toLowerCase() + ' @StreamerName or !' + m[1].toLowerCase() + ' blue.' };
    if (!target) return { status: 'needs_target', message: 'Who is that for? Try !' + m[1].toLowerCase() + ' (for your streamer) or !' + m[1].toLowerCase() + ' @StreamerName.' };
    if (def.kind === 'chaos' && target.self) return { status: 'needs_target', message: 'Chaos is for rivals, not your own streamer! Pick another streamer or team.' };
    const key = g.code + ':' + platform + ':' + who.toLowerCase(), n = this.now(), last = this.lastByViewer.get(key);
    if (last !== undefined && n - last < this.perViewerMs) { this.counts.cooldown++; return { status: 'cooldown', retryInMs: this.perViewerMs - (n - last) }; }
    this.lastByViewer.set(key, n); if (this.lastByViewer.size > 5000) this.lastByViewer.clear();
    const action = { kind: 'collab', action: id, from: g.code, user: who, target: target.type === 'team' ? { team: target.team } : { code: target.guest.code } };
    const item = await this.enqueue({ platform: 'collab', type: 'collab', user: who + '@' + g.streamer }, action);
    return { status: item?.status || 'done', result: item?.result || null, item };
  }
  /** Run a targeted action now (called through the Control Deck queue so PAUSE / cancel still work). */
  async fire({ action, from, user = 'viewer', target } = {}) {
    let id = resolveCollabAction(action); if (!id) throw new ToolError('Collab actions: ' + Object.keys(COLLAB_ACTIONS).join(', '));
    const src = from ? this.find(from) : null;
    const t = target?.team ? (own(TEAMS, target.team) ? { type: 'team', team: target.team } : null) : target?.code ? (() => { const g = this.find(target.code); return g?.redeemed ? { type: 'player', guest: g } : null; })() : null;
    if (!t) throw new ToolError('That streamer or team is not in the collab any more.');
    const requested = id; let swapped = false;
    if (this.isPg() && COLLAB_ACTIONS[id].unsafe) { id = COLLAB_ACTIONS[id].pgSwap; swapped = true; }
    const def = COLLAB_ACTIONS[id];
    const { sel, count, label } = this.#selector(t);
    const cost = def.cost ? { mobs: (def.cost.mobs || 0) * count, explosions: (def.cost.explosions || 0) * count } : null;
    const by = this.filterText(clean(user, 24)) || 'viewer', fromName = src?.streamer || 'Host';
    let downgraded = false, cmds;
    // Global gift cap: all chats together can hand out at most maxGiftsPerMinute gifts (default 20), so items never flood the server.
    let giftCapped = false;
    if (def.kind === 'gift') { const n = this.now(); this.giftTimes = (this.giftTimes || []).filter((t0) => n - t0 < 60000); if (this.giftTimes.length >= this.maxGiftsPerMinute) giftCapped = true; else this.giftTimes.push(n); }
    if (giftCapped) {
      downgraded = true; this.counts.downgraded++;
      cmds = [...COLLAB_ACTIONS.fireworks.cmds(sel), tell('🎁 ' + by + ' (' + fromName + "'s chat) sent " + def.label + ' to ' + label + '! Gift limit reached for this minute, so it became fireworks.', 'aqua')];
    } else if (cost && !this.shield.allow(cost)) {
      downgraded = true; this.counts.downgraded++;
      cmds = [...COLLAB_ACTIONS.fireworks.cmds(sel), tell('🛡️ ' + by + ' (' + fromName + "'s chat) sent " + def.label + ' to ' + label + '! The Lag Shield turned it into fireworks to keep the server smooth.', 'aqua')];
    } else cmds = [...def.cmds(sel), tell(def.emoji + ' ' + by + ' (' + fromName + "'s chat) sent " + def.label + ' to ' + label + '!', def.kind === 'chaos' ? 'red' : 'green')];
    for (const c of cmds) await this.conn.command(c);
    this.counts.fired++;
    // Live scoreboard (for the /overlay/scoreboard Browser Source): what each team received this session.
    const team = t.type === 'team' ? t.team : t.guest.team;
    if (team && own(TEAMS, team)) { this.score ||= {}; const s = (this.score[team] ||= { buffs: 0, gifts: 0, fun: 0, hits: 0, shielded: 0 }); if (downgraded) s.shielded++; else if (def.kind === 'buff') s.buffs++; else if (def.kind === 'gift') s.gifts++; else if (def.kind === 'chaos') s.hits++; else s.fun++; }
    const msg = downgraded ? '🛡️ Lag Shield: ' + def.label + ' for ' + label + ' became fireworks (server stays smooth)' : def.emoji + ' ' + fromName + ' → ' + label + ': ' + def.label;
    this.emit('collab', { msg, from: fromName, to: label, action: id, emoji: downgraded ? '🎆' : def.emoji, kind: def.kind, team: t.type === 'team' ? t.team : t.guest.team, downgraded, calm: downgraded });
    return { ok: true, action: id, requested, swapped, downgraded, ran: downgraded ? 'fireworks' : id, label: def.label, target: label, by, from: fromName, aiCalls: 0 };
  }
  /** Shield check for the host's global triggers (tips, chat) while a collab is running. */
  allowGlobal(trigger) { const cost = own(HEAVY_TRIGGERS, trigger); return !cost || !this.active || this.shield.allow(cost); }
  setShield(o = {}) { const v = this.shield.configure(o); this.store.data.shield = { windowMs: v.windowMs, maxMobs: v.maxMobs, maxExplosions: v.maxExplosions }; this.#save(); return { ok: true, shield: v }; }

  // ---------------------------------------------------------------- guest Twitch chats (anonymous, read-only)
  connectChat(code) {
    const g = this.find(code); if (!g?.redeemed) throw new ToolError('That streamer has not joined yet.', 404);
    if (g.channel?.platform !== 'twitch') throw new ToolError('Live chat links work for Twitch channels. For other platforms, POST chat to /api/collab/chat.');
    this.disconnectChat(g.code);
    const tc = new TwitchChat({ ...(this.WS ? { WebSocketImpl: this.WS } : {}),
      onEvent: (e) => { if (e.type === 'chat' && e.text) this.chat({ code: g.code, user: e.user, text: e.text, platform: 'twitch' }).catch(() => {}); }, onStatus: () => {} });
    const status = tc.connect(g.channel.name);
    this.chats.set(g.code, tc);
    return { ok: true, channel: g.channel.name, status };
  }
  disconnectChat(code) { const tc = this.chats.get(code); if (tc) { tc.stop(); this.chats.delete(code); } return { ok: true }; }
  stop() { for (const k of [...this.chats.keys()]) this.disconnectChat(k); }
  view() {
    return { ok: true, free: true, maxGuests: this.maxGuests, passes: this.passes.map((p) => this.#public(p)), teams: TEAM_IDS.map((id) => ({ id, label: TEAMS[id].label, members: this.guests.filter((g) => g.team === id).map((g) => g.streamer), score: { buffs: 0, gifts: 0, fun: 0, hits: 0, shielded: 0, ...(this.score?.[id] || {}) } })),
      shield: this.shield.view(), counts: { ...this.counts }, actions: Object.entries(COLLAB_ACTIONS).map(([id, a]) => ({ id, label: a.label, emoji: a.emoji, kind: a.kind })) };
  }
}

// ------------------------------------------------------------------ Discord Auto-Whitelist
const SNOWFLAKE = /^\d{15,25}$/;
export class Whitelist {
  constructor({ config = {}, conn, file = null, emit = () => {}, now = () => Date.now() } = {}) {
    Object.assign(this, { config, conn, emit, now });
    this.store = new JsonStore(file, { members: [] });
    if (!Array.isArray(this.store.data.members)) this.store.data.members = [];
  }
  get c() { return this.config.collab || {}; }
  get members() { return this.store.data.members; }
  get max() { return lim(this.c.whitelistMax, 1, 5000, 500); }
  get bedrockCmd() { return this.c.bedrockWhitelistCommand === 'whitelist' ? 'whitelist' : 'fwhitelist'; }
  #cmd(op, m) {
    if (m.edition === 'bedrock') return this.bedrockCmd + ' ' + op + ' ' + safeArg(this.bedrockCmd === 'fwhitelist' ? m.gamertag : m.name);
    return 'whitelist ' + op + ' ' + safeArg(m.name);
  }
  async #run(op, m) {
    const out = String(await this.conn.command(this.#cmd(op, m)));
    if (op === 'add' && /does not exist|Unknown|Incorrect|Could not|not found/i.test(out)) throw new ToolError('The server could not find that Minecraft account. Check the spelling (Bedrock players start with a dot).');
    return out;
  }
  /** Add or replace this Discord member's one whitelisted name. */
  async join({ discordId, discordName, name, source = 'discord' } = {}) {
    const id = String(discordId ?? '');
    if (!SNOWFLAKE.test(id) && !/^host:[a-z0-9_.]{1,16}$/.test(id)) throw new ToolError('Unknown Discord member.');
    const v = validateMcName(typeof name === 'string' ? name : '');
    if (this.members.some((m) => m.key === v.key && m.discordId !== id)) throw new ToolError('That Minecraft name is already linked to another member.');
    const cur = this.members.find((m) => m.discordId === id);
    if (cur && cur.key === v.key) return { ok: true, unchanged: true, member: this.#public(cur), message: '✅ ' + v.name + ' is already on the whitelist.' };
    if (!cur && this.members.length >= this.max) throw new ToolError('The whitelist is full right now. Ask the host.');
    const entry = { discordId: id, discordName: clean(discordName || 'member', 32) || 'member', name: v.name, key: v.key, edition: v.edition, gamertag: v.gamertag, source, at: this.now() };
    if (cur) await this.#run('remove', cur);
    try { await this.#run('add', entry); }
    catch (e) { if (cur) await this.#run('add', cur).catch(() => {}); throw e; }
    this.store.data.members = this.members.filter((m) => m !== cur).concat(entry); this.store.save();
    this.emit('whitelist', { msg: cur ? '✅ A supporter switched their whitelist name' : '✅ A supporter joined the server whitelist' }); // names stay in the (maskable) table only
    return { ok: true, member: this.#public(entry), replaced: cur ? cur.name : null,
      message: cur ? '✅ Switched your whitelist spot from ' + cur.name + ' to ' + entry.name + '.' : '✅ ' + entry.name + ' is on the whitelist. See you in there!' };
  }
  /** Remove by Discord member (self !leave, role lost, left the server) or by Minecraft name (host). */
  async leave({ discordId, name, reason = 'left' } = {}) {
    let m = null;
    if (discordId !== undefined && discordId !== null && discordId !== '') m = this.members.find((x) => x.discordId === String(discordId));
    else if (typeof name === 'string') { const v = validateMcName(name); m = this.members.find((x) => x.key === v.key); }
    if (!m) return { ok: true, removed: null, message: 'You were not on the whitelist.' };
    await this.#run('remove', m);
    this.store.data.members = this.members.filter((x) => x !== m); this.store.save();
    const why = { role: ' (supporter role ended)', host: ' (removed by the host)', left: '', server: ' (left the Discord server)' }[reason] ?? '';
    this.emit('whitelist', { msg: '👋 A whitelist spot was freed' + why });
    return { ok: true, removed: m.name, reason, message: '👋 ' + m.name + ' is off the whitelist. Come back any time!' };
  }
  #public(m) { return { discordId: m.discordId, discordName: m.discordName, name: m.name, edition: m.edition, source: m.source, at: m.at }; }
  list() { return { ok: true, count: this.members.length, max: this.max, bedrockCommand: this.bedrockCmd, members: this.members.map((m) => this.#public(m)) }; }
}
