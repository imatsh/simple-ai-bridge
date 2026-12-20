// One-time fresh start for this update.
// What this file does: on the first launch, deletes Simple AI Bridge's own saved files inside its data folder
// (the old play timer, quiet-hours choices, parent PIN, and the other files this app writes there).
// What it never does: no network calls, no telemetry, no npm packages. It does not delete config.json,
// Minecraft worlds, documents, photos, or anything outside that data folder. A file in the data folder
// that this app did not create is left where it is.
import fs from 'node:fs';
import path from 'node:path';

export const FRESH_MARKER = 'fresh-start.txt';
/** Files and folders this app writes inside its data folder. Only these are removed. */
export const APP_SAVE_NAMES = [
  'calm.json', 'settings.json', 'lan-remote.json', 'budget.json', 'license.json',
  'world-memory.json', 'lessons.json', 'ai-settings.json', 'landmarks.json', 'packs.json',
  'judge.json', 'collab.json', 'whitelist.json', 'discord.json', 'saved-builds.json',
  'highlights.csv', 'highlights.edl', 'highlights-chapters.txt',
  'thumbnails', 'camera-paths', 'packs', 'pin-reset.txt',
];

export function appDataDir(root) { return path.resolve(root, 'data'); }

function ownedName(name) {
  if (APP_SAVE_NAMES.includes(name)) return true;
  return APP_SAVE_NAMES.some((n) => name === n + '.tmp' || name === n + '.bak' || name.startsWith(n + '.corrupt.'));
}

function linkOnly(child) {
  try { return fs.lstatSync(child).isSymbolicLink(); } catch { return false; }
}

/** Remove one owned save. A symlink is unlinked and its target is left alone. */
function removeOwned(dir, name) {
  const child = path.join(dir, name);
  if (linkOnly(child)) { fs.unlinkSync(child); return true; }
  let st;
  try { st = fs.lstatSync(child); } catch { return false; }
  const realDir = fs.realpathSync(dir);
  const realChild = fs.realpathSync(child);
  if (realChild !== realDir && !realChild.startsWith(realDir + path.sep)) return false;
  fs.rmSync(child, { recursive: st.isDirectory(), force: true });
  return true;
}

/**
 * Wipe this app's own saves once. dataDir must be exactly <root>/data, and that folder must not be a symlink.
 * Returns { wiped, removed, skipped }.
 */
export function wipeSavedAppData(dataDir, root) {
  const expected = appDataDir(root);
  const target = path.resolve(String(dataDir || ''));
  if (!root || target !== expected) return { wiped: false, removed: [], skipped: 'other-folder' };
  if (linkOnly(target)) return { wiped: false, removed: [], skipped: 'link' };
  let realTarget = null;
  try { realTarget = fs.realpathSync(target); } catch { realTarget = null; }
  const rootReal = fs.existsSync(root) ? fs.realpathSync(root) : path.resolve(root);
  if (realTarget && (realTarget === rootReal || !realTarget.startsWith(rootReal + path.sep))) return { wiped: false, removed: [], skipped: 'outside' };
  fs.mkdirSync(target, { recursive: true });
  if (linkOnly(target)) return { wiped: false, removed: [], skipped: 'link' };
  const marker = path.join(target, FRESH_MARKER);
  if (fs.existsSync(marker) && !linkOnly(marker)) return { wiped: false, removed: [], skipped: 'already' };
  const removed = [];
  for (const name of fs.readdirSync(target)) {
    if (name === FRESH_MARKER || !ownedName(name)) continue;
    if (removeOwned(target, name)) removed.push(name);
  }
  const note = 'Simple AI Bridge cleared its own saved data once, so an old play timer cannot come back.\nThis file only stops that clear from running again. Files outside this folder were not touched.\n';
  fs.writeFileSync(marker, note, { mode: 0o600 });
  return { wiped: removed.length > 0, removed, skipped: '' };
}
