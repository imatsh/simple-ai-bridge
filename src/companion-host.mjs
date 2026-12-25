// Starts the real in-world buddy with the app. Core bridge stays free of Mineflayer imports.
// What this file does: installs companion packages if needed, starts companion/squad.cjs, and forwards local buddy calls.
// What it never does: no telemetry, no public listen, no player-name spoofing.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT } from './config.mjs';

export const COMPANION_PORT = 3855;
export const REAL_PLAYER_NAME = /^[A-Za-z0-9_]{1,16}$/;

export function isWorldBuddyName(name) {
  return /^Buddy_/i.test(String(name || ''));
}

export function realPlayersForCompanion(names) {
  const out = [];
  const seen = new Set();
  for (const row of Array.isArray(names) ? names : []) {
    const name = String(row && row.name ? row.name : row || '').trim();
    if (!REAL_PLAYER_NAME.test(name) || isWorldBuddyName(name) || seen.has(name)) continue;
    seen.add(name);
    const pos = row && row.pos && Number.isFinite(Number(row.pos.x)) ? {
      x: Number(row.pos.x),
      y: Number(row.pos.y),
      z: Number(row.pos.z),
    } : undefined;
    out.push(pos ? { name, pos } : { name });
  }
  return out;
}

export async function syncCompanionPlayers(names, { port = COMPANION_PORT, fetchImpl = globalThis.fetch } = {}) {
  if (!Number(port)) return { status: 0, body: { ok: false, error: 'The real buddy is not running.' } };
  const players = realPlayersForCompanion(names);
  try {
    return await companionFetch('/players', { method: 'POST', body: { players }, port, fetchImpl });
  } catch {
    return { status: 0, body: { ok: false, error: 'The real buddy is not running.' } };
  }
}

export function companionDir(root = ROOT) {
  return path.join(root, 'companion');
}

function versionParts(value) {
  return String(value || '').split('.').map((n) => Number(n) || 0);
}

function versionAtLeast(have, want) {
  const a = versionParts(have), b = versionParts(want);
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) > (b[i] || 0)) return true;
    if ((a[i] || 0) < (b[i] || 0)) return false;
  }
  return true;
}

export function wantedMineflayerVersion(root = ROOT) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(companionDir(root), 'package.json'), 'utf8'));
    return String(pkg.dependencies && pkg.dependencies.mineflayer || '').replace(/^[^\d]*/, '') || '4.39.1';
  } catch {
    return '4.39.1';
  }
}

export function installedMineflayerVersion(root = ROOT) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(companionDir(root), 'node_modules', 'mineflayer', 'package.json'), 'utf8'));
    return String(pkg.version || '');
  } catch {
    return '';
  }
}

export function companionReady(root = ROOT) {
  const installed = installedMineflayerVersion(root);
  return !!installed && versionAtLeast(installed, wantedMineflayerVersion(root));
}

export function ensureCompanionPackages({ root = ROOT, spawnImpl = spawn, npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm' } = {}) {
  if (companionReady(root)) return Promise.resolve({ ok: true, installed: false });
  const dir = companionDir(root);
  if (!fs.existsSync(path.join(dir, 'package.json'))) return Promise.resolve({ ok: false, error: 'The buddy folder is missing from this download.' });
  return new Promise((resolve) => {
    const child = spawnImpl(npmCmd, ['install', '--omit=dev', '--no-fund', '--no-audit'], { cwd: dir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let detail = '';
    const take = (chunk) => { detail = (detail + String(chunk)).slice(-240); };
    child.stdout?.on('data', take);
    child.stderr?.on('data', take);
    const timer = setTimeout(() => { try { child.kill(); } catch { /* already stopped */ } }, 180000);
    timer.unref?.();
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, error: 'The real buddy packages could not be installed. The gentle armour-stand buddy will be used.', detail: String(err.message || err).slice(0, 240) });
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code !== 0) resolve({ ok: false, error: 'The real buddy packages could not be installed. The gentle armour-stand buddy will be used.', detail });
      else resolve({ ok: companionReady(root), installed: true });
    });
  });
}

export function startCompanion({
  root = ROOT,
  port = COMPANION_PORT,
  bridgePort = 3850,
  lessonsFile = path.join(root, 'data', 'lessons.json'),
  mock = process.env.SAB_COMPANION_MOCK === '1',
  spawnImpl = spawn,
  nodeBin = process.execPath,
} = {}) {
  const dir = companionDir(root);
  const script = path.join(dir, 'squad.cjs');
  if (!fs.existsSync(script)) return { ok: false, child: null, error: 'companion/squad.cjs is missing.' };
  const child = spawnImpl(nodeBin, [script], {
    cwd: dir,
    env: {
      ...process.env,
      SQUAD_PORT: String(port),
      BRIDGE_URL: 'http://127.0.0.1:' + bridgePort,
      LESSONS_FILE: lessonsFile,
      SAB_COMPANION_MOCK: mock ? '1' : (process.env.SAB_COMPANION_MOCK || ''),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  return { ok: true, child, port };
}

export async function companionFetch(pathname, { method = 'GET', body = null, port = COMPANION_PORT, fetchImpl = globalThis.fetch } = {}) {
  const url = 'http://127.0.0.1:' + port + pathname;
  const init = { method, headers: { host: '127.0.0.1:' + port } };
  if (method === 'POST') {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body || {});
  }
  const res = await fetchImpl(url, init);
  const data = await res.json().catch(() => ({ ok: false, error: 'The buddy did not answer.' }));
  return { status: res.status, body: data };
}

export async function waitForCompanion({ port = COMPANION_PORT, tries = 20, fetchImpl = globalThis.fetch } = {}) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await companionFetch('/status', { port, fetchImpl });
      if (r.body && r.body.ok) return r.body;
    } catch { /* still starting */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  return null;
}
