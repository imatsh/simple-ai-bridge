// A local catalog and the $0 chat shortcuts. Nothing here calls an AI.
// What this file does: lists blocks, packs, saved builds, and mini-games, and understands !menu and the other shortcuts.
// What it never does: no network calls, no telemetry, no npm packages.
import { robloxCatalog, ROBLOX_MATERIALS, ROBLOX_SHAPES } from './roblox-blocks.mjs';
import { KIDS_SAFE_BLOCKS } from './features.mjs';

export const BASIC_BLOCKS = ['oak_planks', 'stone', 'glass', 'white_wool', 'oak_log'];
export const SHORTCUTS = ['!menu', '!build', '!race', '!game', '!fly', '!save', '!undo'];

export function catalog({ packs = [], builds = [], games = [], kids = true } = {}) {
  const roblox = robloxCatalog({ kids });
  return {
    blocks: BASIC_BLOCKS.slice(),
    minecraftBlocks: KIDS_SAFE_BLOCKS.size,
    minecraftNote: 'The full standard Minecraft block catalog is available. Kids profiles use the Kids-Safe list.',
    roblox,
    robloxNote: 'The full standard Roblox part, material, and colour catalog is available.',
    packs: packs.map((p) => ({ id: p.id, title: p.title || p.name })),
    builds: builds.map((b) => ({ id: b.id, title: b.title })),
    games: games.map((g) => ({ id: g.id, title: g.title })),
  };
}

export function chatMenu(cat) {
  const lines = ['Menu', 'Blocks: ' + cat.blocks.join(', '), cat.minecraftNote || 'The full standard Minecraft block catalog is available.', 'Roblox parts: ' + ROBLOX_SHAPES.join(', '), 'Roblox materials: ' + ROBLOX_MATERIALS.length + ' standard materials.'];
  if (cat.games.length) lines.push('Games: ' + cat.games.map((g) => g.title).join(', '));
  if (cat.builds.length) lines.push('Saved builds: ' + cat.builds.map((b) => b.title).join(', '));
  lines.push('Shortcuts: ' + SHORTCUTS.join(' '));
  return lines;
}

export function guideBook(cat) {
  return chatMenu(cat).map((line, i) => ({ page: i + 1, text: line }));
}

export function robloxMenu(cat) {
  return { collapsed: true, sections: [
    { id: 'blocks', title: 'Basic blocks', items: cat.blocks },
    { id: 'roblox-parts', title: 'Roblox parts', items: (cat.roblox && cat.roblox.shapes) || ROBLOX_SHAPES },
    { id: 'roblox-materials', title: 'Roblox materials', items: (cat.roblox && cat.roblox.materials) || ROBLOX_MATERIALS },
    { id: 'roblox-colors', title: 'Roblox colours', items: (cat.roblox && cat.roblox.colors) || [] },
    { id: 'packs', title: 'Starter packs', items: cat.packs.map((p) => p.title) },
    { id: 'builds', title: 'Saved builds', items: cat.builds.map((b) => b.title) },
    { id: 'games', title: 'Mini-games', items: cat.games.map((g) => g.title) },
  ] };
}

export function parseShortcut(text) {
  const word = String(text || '').trim().toLowerCase().split(/\s+/)[0];
  if (!SHORTCUTS.includes(word)) return null;
  return { cmd: word.slice(1) };
}
