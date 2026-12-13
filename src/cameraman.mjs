// AI Cameraman (spectator orbit /tp keyframes + camera-path export) and Auto Thumbnail Snaps.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { clean, ToolError } from './config.mjs';

const r2 = (n) => Math.round(n * 100) / 100;
/** Smooth orbit keyframes around a centre point. Yaw/pitch use Minecraft conventions (yaw 0 = +Z/south). */
export function orbitKeyframes({ center, radius = 12, height = 6, durationSec = 12, frames = 48, startAngle = 0, turns = 1 }) {
  const fin = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d); // junk in -> sensible default out
  const n = Math.max(2, Math.min(600, Math.floor(fin(frames, 48)))), rad = Math.max(2, Math.min(128, fin(radius, 12))), hh = Math.max(-32, Math.min(64, fin(height, 6)));
  const dur = Math.max(0.1, Math.min(600, fin(durationSec, 12)));
  const out = [];
  for (let i = 0; i < n; i++) {
    const f = i / (n - 1), a = (startAngle * Math.PI) / 180 + f * turns * 2 * Math.PI;
    const x = center.x + 0.5 + Math.cos(a) * rad, z = center.z + 0.5 + Math.sin(a) * rad, y = center.y + hh;
    const dx = center.x + 0.5 - x, dz = center.z + 0.5 - z, dy = center.y + 1 - y;
    out.push({ t: r2(f * dur), x: r2(x), y: r2(y), z: r2(z), yaw: r2((-Math.atan2(dx, dz) * 180) / Math.PI), pitch: r2((-Math.atan2(dy, Math.hypot(dx, dz)) * 180) / Math.PI) });
  }
  return out;
}

export const MAX_CAMERA_PATHS = 50;
export function exportPath(keyframes, format = 'simple-ai-bridge') {
  if (format === 'replaymod') return { note: 'ReplayMod-style camera path (property names may need adjusting for your ReplayMod version).', keyframes: keyframes.map((k) => ({ time: Math.round(k.t * 1000), properties: { 'camera:position': [k.x, k.y, k.z], 'camera:rotation': [k.yaw, k.pitch, 0] } })) };
  if (format === 'flashback') return { note: 'Flashback-style keyframe track (generic; adjust to your Flashback version).', track: 'camera', keyframes: keyframes.map((k) => ({ tick: Math.round(k.t * 20), x: k.x, y: k.y, z: k.z, yaw: k.yaw, pitch: k.pitch, fov: 70 })) };
  return { format: 'simple-ai-bridge-camera-path', version: 1, keyframes };
}

const MAGIC = { 'image/png': [0x89, 0x50, 0x4e, 0x47], 'image/jpeg': [0xff, 0xd8, 0xff], 'image/webp': [0x52, 0x49, 0x46, 0x46] };
const EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/svg+xml': '.svg' };
export const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
/** Decode and sniff a base64 image. Returns { buf, mimeType } or throws. */
export function decodeImage(base64, mimeType) {
  const b64 = String(base64 || '').replace(/^data:([^;]+);base64,/, (_, m) => { mimeType = mimeType || m; return ''; });
  if (!b64) throw new ToolError('No image data.');
  const buf = Buffer.from(b64, 'base64');
  if (!buf.length || buf.length > MAX_IMAGE_BYTES) throw new ToolError('Image must be under 6 MB.');
  const found = Object.entries(MAGIC).find(([, sig]) => sig.every((v, i) => buf[i] === v));
  if (!found) throw new ToolError('Only PNG, JPEG or WebP images are accepted.');
  return { buf, mimeType: found[0] };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export class Cameraman {
  constructor({ conn, landmarks, features, config = {}, dataDir, emit = () => {}, now = () => Date.now() }) {
    Object.assign(this, { conn, landmarks, features, emit, now });
    const bot = config.cameraman && config.cameraman.botName;
    this.cam = typeof bot === 'string' && /^[A-Za-z0-9_]{1,16}$/.test(bot) ? bot : 'CamBot'; // only a real Minecraft name, never a selector
    this.thumbDir = path.join(dataDir, 'thumbnails'); this.pathDir = path.join(dataDir, 'camera-paths');
    this.playing = null; this.runs = 0;
  }
  async target(t) {
    if (t && typeof t === 'object' && [t.x, t.y, t.z].every((v) => Number.isFinite(Number(v)))) return { x: Math.floor(t.x), y: Math.floor(t.y), z: Math.floor(t.z), label: 'point' };
    const name = String(t || this.features.lastPlayers.host || this.features.lastPlayers.real[0] || '');
    const lm = this.landmarks.get(name);
    if (lm) return { x: lm.x, y: lm.y, z: lm.z, label: lm.name };
    if (/^\.?[A-Za-z0-9_]{1,16}$/.test(name)) { const p = await this.conn.getPlayerPos(name); if (p) return { ...p, label: name }; }
    throw new ToolError('Could not find "' + clean(name, 24) + '" (player, landmark, or {x,y,z}).');
  }
  async orbit({ target, radius = 12, height = 6, durationSec = 12, frames, play = true, format = 'simple-ai-bridge' } = {}) {
    const c = await this.target(target);
    const kf = orbitKeyframes({ center: c, radius, height, durationSec, frames: frames || Math.round(Math.min(600, (Number.isFinite(Number(durationSec)) ? Number(durationSec) : 12) * 4)) });
    fs.mkdirSync(this.pathDir, { recursive: true });
    const file = 'path-' + this.now() + '-' + crypto.randomBytes(2).toString('hex') + '.json';
    fs.writeFileSync(path.join(this.pathDir, file), JSON.stringify(exportPath(kf, ['replaymod', 'flashback'].includes(format) ? format : 'simple-ai-bridge'), null, 2));
    this.#prunePaths();
    if (play) this.#play(kf);
    this.emit('camera', { msg: 'Cameraman orbiting ' + c.label + ' (' + kf.length + ' keyframes)', silent: true });
    return { ok: true, target: c, keyframes: kf.length, first: kf[0], last: kf[kf.length - 1], playing: !!play, cameraBot: this.cam, pathFile: file, commandsPreview: kf.slice(0, 2).map((k) => this.#tp(k)) };
  }
  /** Keep only the newest MAX_CAMERA_PATHS camera-path files so the folder never grows forever. */
  #prunePaths() {
    try {
      const files = fs.readdirSync(this.pathDir).filter((f) => /^path-\d+-[0-9a-f]+\.json$/.test(f)).sort();
      for (const f of files.slice(0, Math.max(0, files.length - MAX_CAMERA_PATHS))) fs.rmSync(path.join(this.pathDir, f), { force: true });
    } catch { /* best effort */ }
  }
  /** The camera bot's current game mode (survival/creative/adventure/spectator), or null if unknown. */
  async #gameMode() {
    try { const out = String(await this.conn.command('data get entity ' + this.cam + ' playerGameType')); const m = /data:\s*(\d)\s*$/.exec(out.trim()); return m ? ['survival', 'creative', 'adventure', 'spectator'][Number(m[1])] || null : null; } catch { return null; }
  }
  #tp(k) { return 'tp ' + this.cam + ' ' + k.x + ' ' + k.y + ' ' + k.z + ' ' + k.yaw + ' ' + k.pitch; }
  #play(kf) {
    this.stop();
    const run = { cancelled: false, done: false }; this.playing = run; this.runs++;
    (async () => {
      const before = await this.#gameMode();
      await this.conn.command('gamemode spectator ' + this.cam);
      run.restore = before && before !== 'spectator' ? before : null;
      const t0 = this.now();
      for (const k of kf) {
        if (run.cancelled) break;
        const wait = t0 + k.t * 1000 - this.now();
        if (wait > 0) await new Promise((r) => { const t = setTimeout(r, wait); t.unref?.(); });
        if (run.cancelled) break;
        await this.conn.command(this.#tp(k));
      }
      run.done = true;
      if (run.restore) await this.conn.command('gamemode ' + run.restore + ' ' + this.cam); // put the camera bot back how it was
    })().catch(() => { run.done = true; });
  }
  stop() { if (this.playing) this.playing.cancelled = true; this.playing = null; return { ok: true }; }

  // ---- Auto Thumbnail Snaps ----
  #index() { try { return JSON.parse(fs.readFileSync(path.join(this.thumbDir, 'index.json'), 'utf8')); } catch { return []; } }
  #save(entry, data) {
    fs.mkdirSync(this.thumbDir, { recursive: true });
    fs.writeFileSync(path.join(this.thumbDir, entry.file), data);
    const idx = this.#index(); idx.push(entry);
    while (idx.length > 200) { const old = idx.shift(); try { fs.unlinkSync(path.join(this.thumbDir, old.file)); } catch {} }
    fs.writeFileSync(path.join(this.thumbDir, 'index.json'), JSON.stringify(idx, null, 2));
    this.emit('thumbnail', { msg: 'Thumbnail saved: ' + entry.label, file: entry.file });
    return entry;
  }
  /** Demo capture: a clean, HUD-free SVG "moment card". Real screenshots come in through upload(). */
  snap({ label = 'Epic moment', player = '' } = {}) {
    const lbl = this.features.text(label, 40) || 'Epic moment', who = clean(player, 24);
    const seed = crypto.createHash('sha1').update(lbl + this.now()).digest();
    let blocks = '';
    for (let i = 0; i < 32; i++) { const h = 40 + (seed[i % 20] % 6) * 20; blocks += '<rect x="' + i * 40 + '" y="' + (720 - h) + '" width="40" height="' + h + '" fill="' + (i % 2 ? '#5b8c3a' : '#6aa543') + '"/><rect x="' + i * 40 + '" y="' + (720 - h + 14) + '" width="40" height="' + (h - 14) + '" fill="#7a5532"/>'; }
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720"><defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5fb4ff"/><stop offset="1" stop-color="#cfeaff"/></linearGradient></defs>'
      + '<rect width="1280" height="720" fill="url(#s)"/><rect x="1040" y="70" width="110" height="110" fill="#fff6b0"/>' + blocks
      + '<text x="640" y="300" font-family="Arial Black, Arial, sans-serif" font-size="88" text-anchor="middle" fill="#fff" stroke="#222" stroke-width="6" paint-order="stroke">' + esc(lbl.toUpperCase()) + '</text>'
      + (who ? '<text x="640" y="380" font-family="Arial, sans-serif" font-size="44" text-anchor="middle" fill="#ffe14d" stroke="#222" stroke-width="4" paint-order="stroke">' + esc(who) + '</text>' : '') + '</svg>';
    const file = 'thumb-' + this.now() + '-' + crypto.randomBytes(3).toString('hex') + '.svg';
    return { ok: true, ...this.#save({ file, label: lbl, player: who, mimeType: 'image/svg+xml', source: 'demo', bytes: Buffer.byteLength(svg), at: this.now() }, svg), url: '/thumbnails/' + file };
  }
  /** Real screenshot from a spectator client / OBS screenshot hook. */
  upload({ base64, mimeType, label = 'Screenshot', player = '' } = {}) {
    const img = decodeImage(base64, mimeType);
    const file = 'thumb-' + this.now() + '-' + crypto.randomBytes(3).toString('hex') + EXT[img.mimeType];
    return { ok: true, ...this.#save({ file, label: this.features.text(label, 40) || 'Screenshot', player: clean(player, 24), mimeType: img.mimeType, source: 'upload', bytes: img.buf.length, at: this.now() }, img.buf), url: '/thumbnails/' + file };
  }
  list() { return this.#index().slice(-50).reverse().map((e) => ({ ...e, url: '/thumbnails/' + e.file })); }
  /** Safe path for serving a thumbnail file, or null. */
  filePath(name) { return /^thumb-\d+-[0-9a-f]{6}\.(svg|png|jpg|webp)$/.test(name) ? path.join(this.thumbDir, name) : null; }
}
