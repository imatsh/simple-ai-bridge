// AI Build-Battle Judge: Vision scoring (via ai-client) or a witty, deterministic offline Demo Judge.
import crypto from 'node:crypto';
import { clean, JsonStore, ToolError } from './config.mjs';
import { decodeImage } from './cameraman.mjs';

const ROASTS = {
  high: ['This build has more style than my entire wardrobe.', 'I would live here. I would pay rent here.', 'The judges are speechless. Well, one judge. Me.'],
  mid: ['Solid! A few more details and it is a showstopper.', 'Good bones. Now give it some personality!', 'Nice work. The roof is doing its best.'],
  low: ['Bold choice to build a cube. Very... cube.', 'I see the vision. It is a little blurry, but I see it.', 'Hey, every legend starts somewhere. This is somewhere.'],
};
const PROMPT = 'You are a friendly, funny Minecraft build-battle judge for a family-friendly stream. Theme: "{theme}". Builder: {builder}. Score the build in the image from 0-10 for creativity, detail and theme. Reply ONLY with JSON: {"creativity":n,"detail":n,"theme":n,"roast":"one short, kind, funny sentence"}';

const clamp = (n) => Math.max(0, Math.min(10, Math.round(Number(n) || 0)));
export function parseScores(text) {
  const m = String(text || '').match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { const j = JSON.parse(m[0]); if (['creativity', 'detail', 'theme'].every((k) => k in j)) return { creativity: clamp(j.creativity), detail: clamp(j.detail), theme: clamp(j.theme), roast: String(j.roast || '').slice(0, 160) }; } catch { /* not JSON */ }
  return null;
}

export class Judge {
  constructor({ ai, conn, triggers, features, emit = () => {}, file = null, now = () => Date.now() }) {
    Object.assign(this, { ai, conn, triggers, features, emit, now });
    this.store = new JsonStore(file, { round: { theme: 'Free build', startedAt: now(), entries: [] }, history: [] });
  }
  get round() { return this.store.data.round; }
  startRound(theme = 'Free build') {
    if (this.round.entries.length) { this.store.data.history.push({ ...this.round, endedAt: this.now() }); this.store.data.history = this.store.data.history.slice(-20); }
    this.store.data.round = { theme: this.features.text(theme, 40) || 'Free build', startedAt: this.now(), entries: [] }; this.store.save();
    this.emit('judge', { msg: 'New build battle! Theme: ' + this.round.theme, silent: false });
    return { ok: true, round: this.round };
  }
  #demo(builder, theme, seedExtra) {
    const h = crypto.createHash('sha256').update(builder.toLowerCase() + '|' + theme.toLowerCase() + '|' + seedExtra).digest();
    const s = { creativity: 5 + (h[0] % 6), detail: 4 + (h[1] % 7), theme: 5 + (h[2] % 6) };
    const total = s.creativity + s.detail + s.theme;
    const pool = total >= 24 ? ROASTS.high : total >= 18 ? ROASTS.mid : ROASTS.low;
    return { ...s, roast: pool[h[3] % pool.length] };
  }
  async score({ builder, theme, imageBase64, mimeType, description = '' } = {}) {
    const who = this.features.text(builder, 24); // PG-filtered, like every name that reaches the world or overlay
    if (!who) throw new ToolError('Who built it? Give a builder name.');
    const th = this.features.text(theme || this.round.theme, 40) || 'Free build';
    let img = null;
    if (imageBase64) img = decodeImage(imageBase64, mimeType);
    let scores = null, mode = 'demo', note = null;
    if (img && this.ai.status().vision) {
      const r = await this.ai.generate({ task: 'build', prompt: PROMPT.replace('{theme}', th).replace('{builder}', who) + (description ? ' Builder notes: ' + clean(description, 200) : ''), image: { base64: img.buf.toString('base64'), mimeType: img.mimeType } });
      scores = r.ok ? parseScores(r.text) : null;
      // v0.8.3 (N13): say the real reason (too-big picture, spend cap, error), never "spend cap" for everything.
      if (scores) mode = 'vision:' + r.provider;
      else if (r.reason === 'too-big') note = (r.error || 'Image too big for a paid AI call (max about 3 MB).') + ' Used the offline judge.';
      else if (r.blocked && r.reason === 'cap') note = 'AI paused by spend cap; used the offline judge.';
      else note = 'Vision reply unusable (' + (r.error || 'no JSON') + '); used the offline judge.';
    } else if (img) note = 'No vision model configured; used the offline judge.';
    if (!scores) scores = this.#demo(who, th, img ? crypto.createHash('sha1').update(img.buf).digest('hex') : clean(description, 200));
    scores.roast = this.features.filterText(clean(scores.roast, 160)) || 'Nice build!';
    const total = scores.creativity + scores.detail + scores.theme;
    const entry = { builder: who, themeName: th, ...scores, total, mode, at: this.now() };
    const arr = this.round.entries; const i = arr.findIndex((e) => e.builder.toLowerCase() === who.toLowerCase());
    if (i >= 0) arr[i] = entry; else arr.push(entry);
    this.store.save();
    this.features.logEvent('judge', who + ' scored ' + total + '/30 for ' + th);
    this.emit('judge', { msg: who + ': ' + total + '/30. ' + scores.roast, card: entry });
    return { ok: true, entry, note, leaderboard: this.leaderboard() };
  }
  leaderboard() { return [...this.round.entries].sort((a, b) => b.total - a.total || a.at - b.at).map((e, i) => ({ rank: i + 1, builder: e.builder, total: e.total, creativity: e.creativity, detail: e.detail, theme: e.theme, roast: e.roast })); }
  async crown() {
    const lb = this.leaderboard();
    if (!lb.length) throw new ToolError('No entries yet.');
    const w = { ...lb[0], builder: this.features.text(lb[0].builder, 24) || 'Builder' };
    const fw = await this.triggers.run('fireworks', { by: 'The Judge' });
    await this.conn.command('title @a title ' + JSON.stringify({ text: w.builder + ' WINS!', color: 'gold' }));
    await this.conn.command('title @a subtitle ' + JSON.stringify({ text: this.round.theme + ' - ' + w.total + '/30', color: 'yellow' }));
    this.features.logEvent('judge', w.builder + ' won the build battle (' + this.round.theme + ')');
    this.emit('judge', { msg: 'WINNER: ' + w.builder + ' with ' + w.total + '/30!', winner: w, card: { ...w, winner: true } });
    return { ok: true, winner: w, fireworks: fw.ok, theme: this.round.theme };
  }
  view() { return { theme: this.round.theme, entries: this.round.entries.length, leaderboard: this.leaderboard().slice(0, 5) }; }
}
