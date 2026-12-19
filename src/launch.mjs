// Allowlisted launches for Ollama, Minecraft, and the bundled Roblox starter place.
// What this file does: finds a known app, starts it without a shell command built from user text, and reports a plain result.
// What it never does: no user text in a command, no network beyond this PC, no telemetry, no npm packages.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';

export const LAUNCH_TARGETS = new Set(['ollama', 'minecraft', 'roblox_starter']);

export function starterPlace(appRoot) {
  const root = path.resolve(appRoot);
  const file = path.resolve(root, 'roblox', 'starter.rbxlx');
  const prefix = root.endsWith(path.sep) ? root : root + path.sep;
  if (file !== path.join(root, 'roblox', 'starter.rbxlx') || !file.startsWith(prefix)) {
    const err = new Error('The starter place must stay inside the app folder.');
    err.code = 'path';
    throw err;
  }
  return file;
}

export function portOpen(port, host = '127.0.0.1', timeoutMs = 250) {
  return new Promise((resolve) => {
    const sock = net.connect({ port, host });
    const done = (value) => { sock.removeAllListeners(); sock.destroy(); resolve(value); };
    sock.setTimeout(timeoutMs, () => done(false));
    sock.on('connect', () => done(true));
    sock.on('error', () => done(false));
  });
}

function firstExisting(paths, exists) {
  return paths.find((p) => p && exists(p)) || '';
}

export function ollamaCandidates(platform = process.platform, env = process.env) {
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA || '';
    return [path.join(local, 'Programs', 'Ollama', 'ollama.exe'), 'ollama'];
  }
  if (platform === 'darwin') return ['/usr/local/bin/ollama', '/opt/homebrew/bin/ollama', '/Applications/Ollama.app/Contents/Resources/ollama', 'ollama'];
  return ['/usr/local/bin/ollama', '/usr/bin/ollama', 'ollama'];
}

export function minecraftCandidates(platform = process.platform, env = process.env) {
  if (platform === 'win32') {
    const pf = env['ProgramFiles'] || 'C:\\Program Files';
    const pfx = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    return [
      path.join(pfx, 'Minecraft Launcher', 'MinecraftLauncher.exe'),
      path.join(pf, 'Minecraft Launcher', 'MinecraftLauncher.exe'),
      path.join(env.LOCALAPPDATA || '', 'Programs', 'Minecraft Launcher', 'MinecraftLauncher.exe'),
    ];
  }
  if (platform === 'darwin') return ['/Applications/Minecraft.app'];
  return ['/usr/bin/minecraft-launcher', '/usr/local/bin/minecraft-launcher', 'minecraft-launcher'];
}

function spawnDetached(command, args, spawnImpl) {
  return new Promise((resolve) => {
    let child;
    try { child = spawnImpl(command, args, { detached: true, stdio: 'ignore', windowsHide: true }); }
    catch { return resolve({ ok: false }); }
    if (!child) return resolve({ ok: false });
    child.on?.('error', () => resolve({ ok: false }));
    child.unref?.();
    setTimeout(() => resolve({ ok: true }), 30);
  });
}

export async function launchTarget(target, {
  appRoot, platform = process.platform, env = process.env, exists = fs.existsSync,
  spawnImpl = spawn, portCheck = portOpen,
} = {}) {
  if (!LAUNCH_TARGETS.has(target)) return { status: 400, body: { ok: false, error: 'That launch is not allowed.' } };
  if (target === 'ollama') {
    if (await portCheck(11434)) return { status: 200, body: { ok: true, alreadyRunning: true, message: 'Ollama is already running.' } };
    const bin = firstExisting(ollamaCandidates(platform, env).filter((p) => p !== 'ollama'), exists) || 'ollama';
    const started = await spawnDetached(bin, ['serve'], spawnImpl);
    if (!started.ok) return { status: 200, body: { ok: false, message: 'Ollama is not installed yet. Download it from https://ollama.com/download' } };
    return { status: 200, body: { ok: true, started: true, message: 'Ollama was asked to start. Press Recheck in a moment.' } };
  }
  if (target === 'minecraft') {
    const found = firstExisting(minecraftCandidates(platform, env), exists);
    if (platform === 'win32' && !found) {
      const started = await spawnDetached('explorer.exe', ['shell:AppsFolder\\Microsoft.4297127D64EC6_8wekyb3d8bbwe!Minecraft'], spawnImpl);
      if (started.ok) return { status: 200, body: { ok: true, message: 'Minecraft Launcher was asked to open.' } };
    }
    if (!found) return { status: 200, body: { ok: false, message: "Couldn't find Minecraft Launcher automatically — open it from your Start menu or Applications folder." } };
    const command = platform === 'darwin' ? 'open' : found;
    const args = platform === 'darwin' ? [found] : [];
    const started = await spawnDetached(command, args, spawnImpl);
    if (!started.ok) return { status: 200, body: { ok: false, message: "Couldn't find Minecraft Launcher automatically — open it from your Start menu or Applications folder." } };
    return { status: 200, body: { ok: true, message: 'Minecraft Launcher was asked to open.' } };
  }
  const file = starterPlace(appRoot);
  if (!exists(file)) return { status: 200, body: { ok: false, path: file, message: 'The starter place is missing: ' + file } };
  const opener = platform === 'win32' ? ['cmd.exe', ['/c', 'start', '', file]] : platform === 'darwin' ? ['open', [file]] : ['xdg-open', [file]];
  const started = await spawnDetached(opener[0], opener[1], spawnImpl);
  if (!started.ok) return { status: 200, body: { ok: false, path: file, message: 'Roblox Studio could not open the starter place. Open this file yourself: ' + file } };
  return { status: 200, body: { ok: true, path: file, message: 'The starter place was asked to open.' } };
}

export const STARTER_MODELS = new Set(['llama3.2', 'llama3.2:3b']);
const PREFER = ['llama3.2', 'qwen2.5', 'gemma2', 'mistral', 'phi3'];

export function pickModel(models) {
  const list = Array.isArray(models) ? models.filter((m) => typeof m === 'string' && m) : [];
  for (const want of PREFER) {
    const hit = list.find((m) => m === want || m.startsWith(want + ':'));
    if (hit) return hit;
  }
  return list[0] || '';
}

export function maskSecret(value) {
  const text = String(value || '');
  if (!text) return { hasKey: false, suffix: '' };
  return { hasKey: true, suffix: text.slice(-4) };
}

export async function readLocalModels({ fetchImpl = globalThis.fetch, timeoutMs = 400 } = {}) {
  const engines = [
    { id: 'ollama', url: 'http://127.0.0.1:11434/api/tags', names: (data) => (data.models || []).map((m) => m.name).filter(Boolean) },
    { id: 'lmstudio', url: 'http://127.0.0.1:1234/v1/models', names: (data) => (data.data || []).map((m) => m.id).filter(Boolean) },
    { id: 'jan', url: 'http://127.0.0.1:1337/v1/models', names: (data) => (data.data || []).map((m) => m.id).filter(Boolean) },
  ];
  const out = [];
  for (const engine of engines) {
    try {
      const res = await fetchImpl(engine.url, { signal: AbortSignal.timeout(timeoutMs) });
      if (!res || !res.ok) { out.push({ id: engine.id, running: false, models: [] }); continue; }
      const data = await res.json();
      out.push({ id: engine.id, running: true, models: engine.names(data) });
    } catch { out.push({ id: engine.id, running: false, models: [] }); }
  }
  const ollama = out.find((e) => e.id === 'ollama');
  let badge = "Ollama isn't running yet";
  if (ollama?.running) badge = 'Ollama is running (' + ollama.models.length + ' model' + (ollama.models.length === 1 ? '' : 's') + ' ready)';
  else if (out.some((e) => e.running)) badge = out.find((e) => e.running).id + ' is running';
  return { engines: out, badge, models: out.flatMap((e) => e.models) };
}
