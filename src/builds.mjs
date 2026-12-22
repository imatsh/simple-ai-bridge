// Multi-step undo and one-click save for a build.
// What this file does: remembers each placed step, undoes the newest one, and saves the rest as a data-only skill.
// What it never does: no network calls, no telemetry, no npm packages, no player names.
import fs from 'node:fs';
import path from 'node:path';

let seq = 1;

function slugId(title) {
  const raw = String(title || 'saved-build').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return raw.length >= 3 ? raw : 'saved-build';
}

function cleanSteps(steps, fallback) {
  const rows = Array.isArray(steps) ? steps : [];
  const out = [];
  for (const step of rows) {
    if (!step || typeof step !== 'object') continue;
    const block = String(step.block || fallback.block || 'oak_planks').replace(/[^A-Za-z0-9_]/g, '').slice(0, 40) || 'oak_planks';
    const x = Number(step.x), y = Number(step.y), z = Number(step.z);
    if (![x, y, z].every((n) => Number.isFinite(n))) continue;
    out.push({ action: 'place', x, y, z, block });
    if (out.length >= 2000) break;
  }
  if (out.length) return out;
  const at = fallback.at || { x: 0, y: 64, z: 0 };
  return [{ action: 'place', x: Number(at.x) || 0, y: Number(at.y) || 64, z: Number(at.z) || 0, block: fallback.block || 'oak_planks' }];
}

export function shapeSteps(shape, origin, block) {
  const o = origin && Number.isFinite(Number(origin.x)) ? { x: Number(origin.x), y: Number(origin.y) || 64, z: Number(origin.z) } : { x: 4, y: 64, z: 4 };
  const mat = block || (shape === 'castle' || shape === 'arch' ? 'stone' : 'oak_planks');
  const steps = [];
  const add = (x, y, z, b = mat) => { if (steps.length < 40) steps.push({ action: 'place', x, y, z, block: b }); };
  const cap = 400;
  const addMany = (x, y, z, b = mat) => { if (steps.length < cap) steps.push({ action: 'place', x, y, z, block: b }); };
  if (shape === 'tower') {
    for (let y = 0; y < 16; y++) for (let x = 0; x < 7; x++) for (let z = 0; z < 7; z++) if (x === 0 || z === 0 || x === 6 || z === 6) addMany(o.x + x, o.y + y, o.z + z, y === 0 ? 'oak_planks' : 'stone_bricks');
    return steps;
  }
  if (shape === 'house' || shape === 'cottage' || shape === 'cabin') {
    for (let x = 0; x < 13; x++) for (let z = 0; z < 11; z++) addMany(o.x + x, o.y, o.z + z, 'oak_planks');
    for (let y = 1; y < 6; y++) for (let x = 0; x < 13; x++) for (let z = 0; z < 11; z++) if (x === 0 || z === 0 || x === 12 || z === 10) addMany(o.x + x, o.y + y, o.z + z);
    addMany(o.x + 2, o.y + 1, o.z + 2, 'red_bed');
    addMany(o.x + 10, o.y + 1, o.z + 8, 'chest');
    return steps;
  }
  if (shape === 'arch') {
    for (let y = 0; y < 7; y++) { addMany(o.x, o.y + y, o.z + 1, 'stone_bricks'); addMany(o.x + 10, o.y + y, o.z + 1, 'stone_bricks'); }
    for (let x = 0; x < 11; x++) addMany(o.x + x, o.y + 7, o.z + 1, 'stone_bricks');
    return steps;
  }
  if (shape === 'bridge') {
    for (let x = 0; x < 21; x++) for (let z = 0; z < 5; z++) addMany(o.x + x, o.y + 2, o.z + z);
    return steps;
  }
  if (shape === 'castle') {
    for (let x = 0; x < 21; x++) for (let z = 0; z < 21; z++) if (x === 0 || z === 0 || x === 20 || z === 20) {
      for (let y = 0; y < 7; y++) addMany(o.x + x, o.y + y, o.z + z, 'stone_bricks');
    }
    for (const [tx, tz] of [[0, 0], [16, 0], [0, 16], [16, 16]]) {
      for (let y = 0; y < 13; y++) addMany(o.x + tx + 2, o.y + y, o.z + tz + 2, 'mossy_stone_bricks');
    }
    for (let y = 0; y < 12; y++) addMany(o.x + 10, o.y + y, o.z + 10, 'stone_bricks');
    return steps;
  }
  if (shape === 'ferris') {
    addMany(o.x + 6, o.y, o.z + 3, 'oak_planks');
    for (let y = 1; y < 9; y++) addMany(o.x + 6, o.y + y, o.z + 3, 'oak_log');
    addMany(o.x + 6, o.y + 13, o.z + 3, 'white_wool');
    addMany(o.x + 11, o.y + 8, o.z + 3, 'white_wool');
    return steps;
  }
  add(o.x, o.y, o.z, mat);
  return steps;
}

export function createBuildLog({ file = null } = {}) {
  const stack = [];
  let last = null;
  let saved = [];
  if (file && fs.existsSync(file)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      const rows = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.builds) ? parsed.builds : []);
      saved = rows.filter((row) => row && typeof row === 'object' && row.title);
    } catch { saved = []; }
  }
  const persist = () => {
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ builds: saved }, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, file);
  };
  const rowFrom = (step) => {
    const shape = String(step.shape || step.label || '').slice(0, 40);
    const at = step.at || step.origin || { x: 0, y: 0, z: 0 };
    const block = step.block || (shape === 'castle' || shape === 'arch' ? 'stone' : 'oak_planks');
    return {
      id: seq++,
      label: String(step.label || shape || 'place').slice(0, 40),
      block,
      at: { x: Number(at.x) || 0, y: Number(at.y) || 0, z: Number(at.z) || 0 },
      shape,
      game: step.game === 'roblox' ? 'roblox' : (step.game === 'minecraft' ? 'minecraft' : ''),
      player: String(step.player || '').slice(0, 24),
      steps: Array.isArray(step.steps) && step.steps.length ? step.steps : (shape ? shapeSteps(shape, at, block) : null),
    };
  };
  return {
    push(step) {
      const row = rowFrom(step || {});
      stack.push(row);
      last = row;
      return row;
    },
    remember(build) {
      return this.push(build || {});
    },
    last() { return last; },
    undo() {
      const row = stack.pop();
      last = stack[stack.length - 1] || null;
      return row ? { ok: true, removed: row, left: stack.length } : { ok: false, error: 'Nothing to undo.', left: 0 };
    },
    save(title = 'Saved build') {
      const source = last || stack[stack.length - 1];
      if (!source) {
        return {
          format: 'simple-ai-bridge-skill', id: 'saved-build', title: String(title || 'Saved build').slice(0, 60), kind: 'build', games: ['minecraft', 'roblox'],
          steps: [{ action: 'place', x: 0, y: 0, z: 0, block: 'oak_planks' }],
        };
      }
      const name = String(title || source.shape || source.label || 'Saved build').slice(0, 60) || 'Saved build';
      const skill = {
        format: 'simple-ai-bridge-skill', id: slugId(name), title: name, kind: 'build', games: ['minecraft', 'roblox'],
        steps: cleanSteps(source.steps, source),
      };
      const stored = { ...skill, shape: source.shape || '', game: source.game || '', origin: source.at, block: source.block };
      const idx = saved.findIndex((b) => String(b.title).toLowerCase() === name.toLowerCase() || b.id === skill.id);
      if (idx >= 0) saved[idx] = stored; else saved.push(stored);
      persist();
      return skill;
    },
    list() { return saved.map((b) => ({ id: b.id, title: b.title, shape: b.shape || '', game: b.game || '' })); },
    find(name) {
      const q = String(name || '').trim().toLowerCase();
      if (!q) return null;
      return saved.find((b) => String(b.title).toLowerCase() === q || String(b.id).toLowerCase() === q) || null;
    },
    size() { return stack.length; },
    savedCount() { return saved.length; },
  };
}
