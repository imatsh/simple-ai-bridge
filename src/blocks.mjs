// Shared block-building helpers. Every /fill and /clone is chunked under Minecraft's 32,768-block limit.
// v0.9.1: the reply "Could not set the block" just means the block was already there, so it is counted as
// unchanged instead of being reported as an error (builds and world packs stay ok: true).
import { clean } from './config.mjs';
import { formatSignMessages } from './signs.mjs';
import { blockAllowed } from './features.mjs';

export const FILL_LIMIT = 32768;
export const box = (x1, y1, z1, x2, y2, z2) => ({ x1: Math.min(x1, x2), y1: Math.min(y1, y2), z1: Math.min(z1, z2), x2: Math.max(x1, x2), y2: Math.max(y1, y2), z2: Math.max(z1, z2) });
export const volume = (r) => (r.x2 - r.x1 + 1) * (r.y2 - r.y1 + 1) * (r.z2 - r.z1 + 1);
export const union = (rs) => rs.reduce((a, r) => box(Math.min(a.x1, r.x1), Math.min(a.y1, r.y1), Math.min(a.z1, r.z1), Math.max(a.x2, r.x2), Math.max(a.y2, r.y2), Math.max(a.z2, r.z2)));

/** Split a region into sub-boxes, each at most "limit" blocks. */
export function splitRegion(r, limit = FILL_LIMIT) {
  if (volume(r) <= limit) return [r];
  const w = r.x2 - r.x1 + 1, h = r.y2 - r.y1 + 1, d = r.z2 - r.z1 + 1;
  const tx = Math.min(w, Math.floor(Math.sqrt(limit)));
  const tz = Math.min(d, Math.floor(limit / tx));
  const ty = Math.max(1, Math.min(h, Math.floor(limit / (tx * tz))));
  const out = [];
  for (let x = r.x1; x <= r.x2; x += tx) for (let z = r.z1; z <= r.z2; z += tz) for (let y = r.y1; y <= r.y2; y += ty)
    out.push({ x1: x, y1: y, z1: z, x2: Math.min(r.x2, x + tx - 1), y2: Math.min(r.y2, y + ty - 1), z2: Math.min(r.z2, z + tz - 1) });
  return out;
}

const FILL_MODES = new Set(['replace', 'destroy', 'keep', 'hollow', 'outline']);
const fillCmd = (c, block, mode = '', filter = '') =>
  'fill ' + [c.x1, c.y1, c.z1, c.x2, c.y2, c.z2].join(' ') + ' ' + block + (mode ? ' ' + mode : '') + (filter ? ' ' + filter : '');

/**
 * Turn one /fill into commands that each stay under Minecraft's 32,768-block limit.
 * A fill that already fits is returned unchanged. Hollow fills are split into the six faces plus an air interior,
 * because splitting a hollow fill into smaller hollow boxes would leave inner walls.
 */
export function splitFillCommand(command, limit = FILL_LIMIT) {
  const raw = String(command ?? '');
  const text = raw.trim().replace(/^\//, '');
  if (!/^fill\b/i.test(text)) return [raw];
  const parts = text.split(/\s+/);
  if (parts.length < 8) return [raw];
  const nums = parts.slice(1, 7).map(Number);
  if (nums.some((n) => !Number.isFinite(n))) return [raw];
  const r = box(nums[0], nums[1], nums[2], nums[3], nums[4], nums[5]);
  if (volume(r) <= limit) return [raw];
  const block = parts[7];
  const mode = FILL_MODES.has(String(parts[8] || '').toLowerCase()) ? String(parts[8]).toLowerCase() : '';
  const filter = mode ? parts.slice(9).join(' ') : parts.slice(8).join(' ');
  const splitSolid = (region, fillBlock, fillMode = '', fillFilter = '') =>
    splitRegion(region, limit).map((c) => fillCmd(c, fillBlock, fillMode, fillFilter));
  if (mode !== 'hollow') return splitSolid(r, block, mode, filter);
  const w = r.x2 - r.x1 + 1, h = r.y2 - r.y1 + 1, d = r.z2 - r.z1 + 1;
  if (w <= 2 || h <= 2 || d <= 2) return splitSolid(r, block, '', filter);
  const cmds = [];
  const faces = [
    box(r.x1, r.y1, r.z1, r.x2, r.y1, r.z2),
    box(r.x1, r.y2, r.z1, r.x2, r.y2, r.z2),
    box(r.x1, r.y1 + 1, r.z1, r.x2, r.y2 - 1, r.z1),
    box(r.x1, r.y1 + 1, r.z2, r.x2, r.y2 - 1, r.z2),
    box(r.x1, r.y1 + 1, r.z1 + 1, r.x1, r.y2 - 1, r.z2 - 1),
    box(r.x2, r.y1 + 1, r.z1 + 1, r.x2, r.y2 - 1, r.z2 - 1),
  ];
  for (const face of faces) cmds.push(...splitSolid(face, block, '', filter));
  cmds.push(...splitSolid(box(r.x1 + 1, r.y1 + 1, r.z1 + 1, r.x2 - 1, r.y2 - 1, r.z2 - 1), 'air'));
  return cmds;
}

const ERR_RE = /Too many blocks|Unknown|Incorrect|Could not|outside|not loaded|Invalid|Expected|Not connected|That position/i;
/**
 * v0.9.1: Minecraft answers "Could not set the block" when the block is ALREADY that block (nothing to change).
 * That is harmless, so it is never counted as an error (it used to turn a perfect Fort Wars build red).
 */
export const BENIGN_RE = /^\s*Could not set the block\.?\s*$/i;
/** True when a Minecraft reply means a real failure (benign "already that block" replies are not failures). */
export const isFailedReply = (out) => { const s = String(out ?? ''); return !BENIGN_RE.test(s) && ERR_RE.test(s); };
export const MIN_BUILD_Y = -64, MAX_BUILD_Y = 319;

/** "minecraft:oak_stairs[facing=north]" -> "oak_stairs". */
export const blockId = (b) => String(b ?? '').toLowerCase().replace(/^minecraft:/, '').replace(/[\[{].*$/s, '').trim();

export class Builder {
  /**
   * L8 (Round 5): PG-Safe is enforced HERE, centrally, for every fill() and set() any feature makes. With PG-Safe ON
   * only Kids-Safe building blocks (and air) are placed; anything else is skipped and listed in errors. The PG state
   * comes from the connection (Features wires conn.isPgSafe) OR an optional { pg } - either one saying ON wins, so no
   * caller can switch the check off.
   */
  constructor(conn, { pg } = {}) { this.conn = conn; this.pgOpt = pg; this.commands = 0; this.blocks = 0; this.maxVolume = 0; this.errors = []; this.pgSkipped = 0; }
  get pg() {
    const opt = typeof this.pgOpt === 'function' ? !!this.pgOpt() : this.pgOpt === true;
    let fromConn = false; try { fromConn = !!this.conn?.isPgSafe?.(); } catch { fromConn = true; } // can't tell = stay safe
    return opt || fromConn;
  }
  get extraBlocks() {
    try { return !!this.conn?.extraBlocksOk?.(); } catch { return false; }
  }
  /** Is this block allowed right now? (Always a plain block id; with PG-Safe ON it must be on the Kids-Safe list.) */
  blockOk(block) {
    const id = blockId(block);
    if (!/^[a-z0-9_]{1,48}$/.test(id)) return false;
    return blockAllowed(id, { pg: this.pg, extraBlocks: this.extraBlocks });
  }
  #refuse(block) { this.pgSkipped++; this.errors.push('PG-Safe skipped "' + blockId(block).slice(0, 48) + '" (not a Kids-Safe building block)'); }
  async cmd(c) {
    this.commands++;
    const out = String(await this.conn.command(c));
    if (isFailedReply(out)) this.errors.push(out.slice(0, 140)); else if (BENIGN_RE.test(out)) this.unchanged = (this.unchanged || 0) + 1;
    return out;
  }
  async fill(r, block, mode = '', filter = '') {
    if (!this.blockOk(block) || (filter && !this.blockOk(filter))) { this.#refuse(block); return; }
    if (r.y1 < MIN_BUILD_Y || r.y2 > MAX_BUILD_Y) { this.errors.push('Skipped a fill outside the world height (y ' + r.y1 + '..' + r.y2 + ')'); return; }
    for (const c of splitRegion(r, this.conn?.lowSpec ? 4096 : FILL_LIMIT)) {
      const v = volume(c); this.maxVolume = Math.max(this.maxVolume, v); this.blocks += v;
      await this.cmd('fill ' + [c.x1, c.y1, c.z1, c.x2, c.y2, c.z2].join(' ') + ' minecraft:' + block + (mode ? ' ' + mode : '') + (filter ? ' ' + filter : ''));
    }
  }
  floor(x1, z1, x2, z2, y, block) { return this.fill(box(x1, y, z1, x2, y, z2), block); }
  async walls(r, block) {
    await this.fill(box(r.x1, r.y1, r.z1, r.x2, r.y2, r.z1), block);
    await this.fill(box(r.x1, r.y1, r.z2, r.x2, r.y2, r.z2), block);
    await this.fill(box(r.x1, r.y1, r.z1, r.x1, r.y2, r.z2), block);
    await this.fill(box(r.x2, r.y1, r.z1, r.x2, r.y2, r.z2), block);
  }
  async hollow(r, block, { floor = true, roof = true } = {}) {
    await this.walls(r, block);
    if (floor) await this.fill(box(r.x1, r.y1, r.z1, r.x2, r.y1, r.z2), block);
    if (roof) await this.fill(box(r.x1, r.y2, r.z1, r.x2, r.y2, r.z2), block);
  }
  clear(r) { return this.fill(r, 'air'); }
  set(x, y, z, block) { if (!this.blockOk(block)) { this.#refuse(block); return Promise.resolve(''); } if (y < MIN_BUILD_Y || y > MAX_BUILD_Y) { this.errors.push('Skipped a block outside the world height (y ' + y + ')'); return Promise.resolve(''); } this.blocks++; return this.cmd('setblock ' + x + ' ' + y + ' ' + z + ' minecraft:' + block); }
  sign(x, y, z, lines, rot = 8) {
    // v0.9.0: one shared sign helper (1.21.5+ SNBT strings, or 1.20 JSON when the server is older).
    const msgs = formatSignMessages([0, 1, 2, 3].map((i) => clean(lines[i] || '', 15)), { format: this.conn?.signFormat || 'snbt', filter: this.filter || ((t) => t) });
    this.blocks++;
    return this.cmd('setblock ' + x + ' ' + y + ' ' + z + ' minecraft:oak_sign[rotation=' + rot + ']{front_text:{messages:[' + msgs.join(',') + ']}}');
  }
  chest(x, y, z, items) {
    const it = items.slice(0, 27).map(([id, n], i) => '{Slot:' + i + 'b,id:"minecraft:' + id + '",count:' + n + '}');
    this.blocks++;
    return this.cmd('setblock ' + x + ' ' + y + ' ' + z + ' minecraft:chest{Items:[' + it.join(',') + ']}');
  }
  stats() { return { commands: this.commands, blocks: this.blocks, maxCommandVolume: this.maxVolume, errors: this.errors.slice(0, 5) }; }
}
