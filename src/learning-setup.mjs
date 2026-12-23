// First-run learning choice and the local lessons folder.
// Lessons stay on this computer. If a parent says No, nothing is saved.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

export function defaultLessonsDir(dataDir) {
  return path.join(dataDir);
}

export function lessonsFileFor(folder, dataDir) {
  const dir = folder && path.isAbsolute(folder) ? folder : defaultLessonsDir(dataDir);
  return path.join(dir, 'lessons.json');
}

/** Only a real full folder path is accepted. Relative paths, numbers, and files get a plain error. */
export function acceptLessonsFolder(raw) {
  if (typeof raw !== 'string') return { ok: false, error: 'Use a full folder path on this computer.' };
  const next = raw.trim();
  if (!next) return { ok: false, error: 'Pick a folder on this computer.' };
  if (!path.isAbsolute(next)) return { ok: false, error: 'Use a full folder path on this computer.' };
  const resolved = path.resolve(next);
  try {
    if (fs.existsSync(resolved)) {
      const st = fs.statSync(resolved);
      if (!st.isDirectory()) return { ok: false, error: 'That path is a file. Pick a folder.' };
    } else {
      fs.mkdirSync(resolved, { recursive: true });
    }
  } catch {
    return { ok: false, error: 'That folder could not be used. Pick a real folder on this computer.' };
  }
  return { ok: true, folder: resolved };
}

export function openFolder(folder, { platform = process.platform, spawnImpl = spawn } = {}) {
  if (!folder) return { ok: false, error: 'No learning folder is set.' };
  fs.mkdirSync(folder, { recursive: true });
  const cmd = platform === 'win32' ? 'explorer' : platform === 'darwin' ? 'open' : 'xdg-open';
  try {
    spawnImpl(cmd, [folder], { detached: true, stdio: 'ignore' }).unref?.();
    return { ok: true, folder };
  } catch (err) {
    return { ok: false, error: 'The folder could not be opened.', folder, detail: String(err.message || err) };
  }
}

export function moveLessonsFolder({ fromFile, toDir }) {
  fs.mkdirSync(toDir, { recursive: true });
  const dest = path.join(toDir, 'lessons.json');
  if (fromFile && fs.existsSync(fromFile) && path.resolve(fromFile) !== path.resolve(dest)) {
    if (!fs.existsSync(dest)) fs.copyFileSync(fromFile, dest);
    else {
      try {
        const oldData = JSON.parse(fs.readFileSync(fromFile, 'utf8'));
        const newData = JSON.parse(fs.readFileSync(dest, 'utf8'));
        const oldList = Array.isArray(oldData.lessons) ? oldData.lessons : [];
        const newList = Array.isArray(newData.lessons) ? newData.lessons : [];
        const seen = new Set(newList.map((l) => String(l.topic || '') + '|' + String(l.text || '').toLowerCase()));
        for (const row of oldList) {
          const key = String(row.topic || '') + '|' + String(row.text || '').toLowerCase();
          if (!seen.has(key)) newList.push(row);
        }
        fs.writeFileSync(dest, JSON.stringify({ ...newData, lessons: newList }, null, 2));
      } catch {
        fs.copyFileSync(fromFile, dest);
      }
    }
  }
  return dest;
}
