// Data-only movement and build patterns for Minecraft and Roblox.
// What this file does: checks a skill file is plain data, shows a preview, and loads it only after OK.
// What it never does: no code, no free-text prompts, no player names, no network, no npm packages.
import fs from 'node:fs';
import path from 'node:path';

const ACTIONS = new Set(['walk', 'jump', 'face', 'wave', 'idle', 'fly', 'place', 'goto', 'wait']);
const BANNED_KEYS = /^(prompt|system|instruction|code|script|player|username|mcname|owner)$/i;
const CODE = /function\s*\(|=>|\brequire\s*\(|\beval\s*\(|\bimport\s+|<\s*script|\bloadstring\b|\bos\.execute\b/i;

function bad(message) { const e = new Error(message); e.code = 'skill'; throw e; }

function walk(value, key) {
  if (key && BANNED_KEYS.test(key)) bad('That field is not allowed in a skill.');
  if (typeof value === 'string') {
    if (CODE.test(value)) bad('A skill cannot hold code.');
    if (value.length > 80) bad('A skill step is too long to be data.');
    return;
  }
  if (Array.isArray(value)) { value.forEach((v) => walk(v)); return; }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) walk(v, k);
  }
}

export function validateSkill(input) {
  const raw = typeof input === 'string' ? JSON.parse(input) : input;
  walk(raw);
  if (!raw || raw.format !== 'simple-ai-bridge-skill') bad('This is not a skill file.');
  if (typeof raw.id !== 'string' || !/^[a-z0-9-]{3,40}$/.test(raw.id)) bad('The skill id is not valid.');
  if (typeof raw.title !== 'string' || !raw.title.trim() || raw.title.length > 60) bad('The skill needs a short title.');
  if (!['move', 'route', 'build'].includes(raw.kind)) bad('The skill kind is not valid.');
  const games = raw.games || ['minecraft', 'roblox'];
  if (!Array.isArray(games) || games.some((g) => g !== 'minecraft' && g !== 'roblox')) bad('Games must be Minecraft, Roblox, or both.');
  if (!Array.isArray(raw.steps) || !raw.steps.length || raw.steps.length > 40) bad('A skill needs 1 to 40 steps.');
  const steps = raw.steps.map((s) => {
    if (!s || !ACTIONS.has(s.action)) bad('A step uses an unknown action.');
    const step = { action: s.action };
    for (const k of ['x', 'y', 'z', 'yaw']) if (s[k] !== undefined) {
      if (typeof s[k] !== 'number' || !Number.isFinite(s[k])) bad('A step coordinate must be a number.');
      step[k] = s[k];
    }
    if (s.block !== undefined) {
      if (typeof s.block !== 'string' || !/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(s.block)) bad('A block name is not valid.');
      step.block = s.block;
    }
    if (s.ms !== undefined) {
      if (typeof s.ms !== 'number' || s.ms < 0 || s.ms > 30000) bad('A wait is out of range.');
      step.ms = s.ms;
    }
    return step;
  });
  const out = { format: raw.format, id: raw.id, title: raw.title.trim(), kind: raw.kind, games, steps };
  if (typeof raw.note === 'string') out.note = raw.note;
  return out;
}

export function loadStarterSkills(dir) {
  const out = [];
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return out; }
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    out.push(validateSkill(JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'))));
  }
  return out;
}

export function createSkillGate() {
  const pending = new Map();
  const loaded = [];
  return {
    preview(input) {
      const skill = validateSkill(input);
      pending.set(skill.id, skill);
      return { ok: true, id: skill.id, title: skill.title, description: skill.note || skill.title, kind: skill.kind, games: skill.games, target: skill.games.join(' and '), actions: skill.steps.map((s) => s.action), blocks: skill.steps.map((s) => s.block).filter(Boolean), steps: skill.steps.length, preview: skill.steps.slice(0, 8), loaded: false };
    },
    approve(id) {
      const skill = pending.get(id);
      if (!skill) return { ok: false, error: 'Preview that skill first.' };
      pending.delete(id);
      loaded.push(skill);
      return { ok: true, id: skill.id, loaded: true };
    },
    list() { return loaded.map((s) => ({ id: s.id, title: s.title, kind: s.kind })); },
  };
}
