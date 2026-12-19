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
    let settled = false;
    const done = (value) => { if (!settled) { settled = true; resolve(value); } };
    let child;
    try { child = spawnImpl(command, args, { detached: true, stdio: 'ignore', windowsHide: true }); }
    catch (e) { return done({ ok: false, code: e && e.code }); }
    if (!child) return done({ ok: false });
    child.on?.('error', (e) => done({ ok: false, code: e && e.code }));
    child.unref?.();
    setTimeout(() => done({ ok: true }), 40);
  });
}

export const CLOUD_DEFAULTS = {
  gemini: { model: 'gemini-2.0-flash', keyUrl: 'https://aistudio.google.com/apikey' },
  openai: { model: 'gpt-4o-mini', keyUrl: 'https://platform.openai.com/api-keys', baseUrl: 'https://api.openai.com/v1' },
  anthropic: { model: 'claude-3-5-haiku-latest', keyUrl: 'https://console.anthropic.com/settings/keys' },
  xai: { model: 'grok-3-mini', keyUrl: 'https://console.x.ai/', baseUrl: 'https://api.x.ai/v1' },
};

/** Guess the cloud provider from a pasted key. Longer prefixes win, so sk-ant- is not treated as OpenAI. */
export function detectCloudProvider(key) {
  const k = String(key || '').trim();
  if (k.startsWith('AIza')) return 'gemini';
  if (k.startsWith('sk-ant-')) return 'anthropic';
  if (k.startsWith('xai-')) return 'xai';
  if (k.startsWith('sk-')) return 'openai';
  return '';
}

export function isEmbeddingModel(name) {
  return /embed|nomic-embed|mxbai-embed|bge-|all-minilm|snowflake-arctic-embed/i.test(String(name || ''));
}

export function chatModels(models) {
  return (Array.isArray(models) ? models : []).filter((m) => typeof m === 'string' && m && !isEmbeddingModel(m));
}

export function robloxStudioPath({ platform = process.platform, env = process.env, exists = fs.existsSync, readdir = fs.readdirSync } = {}) {
  if (platform === 'darwin') return exists('/Applications/RobloxStudio.app') ? '/Applications/RobloxStudio.app' : '';
  if (platform !== 'win32') return exists('/usr/bin/roblox-studio') ? '/usr/bin/roblox-studio' : '';
  const root = path.join(env.LOCALAPPDATA || '', 'Roblox', 'Versions');
  let names = [];
  try { names = readdir(root); } catch { return ''; }
  for (const name of names) {
    if (!/^version-/i.test(name)) continue;
    const exe = path.join(root, name, 'RobloxStudioBeta.exe');
    if (exists(exe)) return exe;
  }
  return '';
}

export function minecraftStorePresent({ env = process.env, exists = fs.existsSync } = {}) {
  const local = env.LOCALAPPDATA || '';
  // Minecraft Launcher package only. Minecraft for Windows (Bedrock) is a different app and is not opened here.
  return exists(path.join(local, 'Packages', 'Microsoft.4297127D64EC6_8wekyb3d8bbwe'));
}

export const MINECRAFT_LAUNCHER_APP = 'shell:AppsFolder\\Microsoft.4297127D64EC6_8wekyb3d8bbwe!Minecraft';

/** Read-only look at the usual install folders. Nothing is opened or changed. */
export function detectMinecraftEditions({ platform = process.platform, env = process.env, home = '', exists = fs.existsSync } = {}) {
  const root = home || env.HOME || env.USERPROFILE || '';
  const javaPaths = [];
  if (platform === 'win32') javaPaths.push(path.join(env.APPDATA || '', '.minecraft'));
  else if (platform === 'darwin') javaPaths.push(path.join(root, 'Library', 'Application Support', 'minecraft'));
  else javaPaths.push(path.join(root, '.minecraft'));
  const java = javaPaths.some((p) => p && exists(p));
  const bedrock = platform === 'win32' && exists(path.join(env.LOCALAPPDATA || '', 'Packages', 'Microsoft.MinecraftUWP_8wekyb3d8bbwe'));
  const launcher = minecraftCandidates(platform, env).some((p) => p && exists(p)) || minecraftStorePresent({ env, exists });
  return { java, bedrock, launcher };
}

export async function launchTarget(target, {
  appRoot, platform = process.platform, env = process.env, exists = fs.existsSync,
  spawnImpl = spawn, portCheck = portOpen, fetchImpl = globalThis.fetch, readdir = fs.readdirSync,
} = {}) {
  if (!LAUNCH_TARGETS.has(target)) return { status: 400, body: { ok: false, error: 'That launch is not allowed.' } };
  if (target === 'ollama') {
    try {
      const tags = await fetchImpl('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(2000) });
      if (tags && tags.ok) return { status: 200, body: { ok: true, alreadyRunning: true, installed: true, message: 'Ollama is already running.' } };
    } catch { /* not answering yet */ }
    if (await portCheck(11434)) return { status: 200, body: { ok: true, alreadyRunning: true, installed: true, message: 'Ollama is already running.' } };
    const known = firstExisting(ollamaCandidates(platform, env).filter((p) => p !== 'ollama'), exists);
    if (!known && platform === 'win32') return { status: 200, body: { ok: false, installed: false, getUrl: 'https://ollama.com/download', message: 'Ollama is not installed yet.' } };
    const started = await spawnDetached(known || 'ollama', ['serve'], spawnImpl);
    if (!started.ok) return { status: 200, body: { ok: false, installed: false, getUrl: 'https://ollama.com/download', message: 'Ollama is not installed yet.' } };
    return { status: 200, body: { ok: true, started: true, installed: true, message: 'Ollama was asked to start.' } };
  }
  if (target === 'minecraft') {
    const found = firstExisting(minecraftCandidates(platform, env), exists);
    const store = platform === 'win32' && minecraftStorePresent({ env, exists });
    if (!found && !store) return { status: 200, body: { ok: false, installed: false, getUrl: 'https://www.minecraft.net/download', message: "Couldn't find Minecraft Launcher automatically — open it from your Start menu or Applications folder." } };
    if (!found && store) {
      const started = await spawnDetached('explorer.exe', [MINECRAFT_LAUNCHER_APP], spawnImpl);
      if (!started.ok) return { status: 200, body: { ok: false, installed: false, getUrl: 'https://www.minecraft.net/download', message: "Couldn't find Minecraft Launcher automatically — open it from your Start menu or Applications folder." } };
      return { status: 200, body: { ok: true, installed: true, opened: true, message: 'Minecraft Launcher was asked to open.' } };
    }
    const command = platform === 'darwin' ? 'open' : found;
    const args = platform === 'darwin' ? [found] : [];
    const started = await spawnDetached(command, args, spawnImpl);
    if (!started.ok) return { status: 200, body: { ok: false, installed: false, getUrl: 'https://www.minecraft.net/download', message: "Couldn't find Minecraft Launcher automatically — open it from your Start menu or Applications folder." } };
    return { status: 200, body: { ok: true, installed: true, opened: true, message: 'Minecraft Launcher was asked to open.' } };
  }
  const file = starterPlace(appRoot);
  if (!exists(file)) return { status: 200, body: { ok: false, installed: false, path: file, message: 'The starter place is missing: ' + file } };
  if (!robloxStudioPath({ platform, env, exists, readdir })) return { status: 200, body: { ok: false, installed: false, getUrl: 'https://create.roblox.com/', path: file, message: 'Roblox Studio is not installed yet.' } };
  const studioExe = robloxStudioPath({ platform, env, exists, readdir });
  const opener = platform === 'win32' && studioExe && studioExe.endsWith('.exe') ? [studioExe, [file]] : platform === 'darwin' ? ['open', [file]] : ['xdg-open', [file]];
  const started = await spawnDetached(opener[0], opener[1], spawnImpl);
  if (!started.ok) return { status: 200, body: { ok: false, installed: true, getUrl: 'https://create.roblox.com/', path: file, message: 'Roblox Studio could not open the starter place. Open this file yourself: ' + file } };
  return { status: 200, body: { ok: true, installed: true, opened: true, path: file, message: 'The starter place was asked to open.' } };
}

export const STARTER_MODELS = new Set(['llama3.2', 'llama3.2:3b']);
const PREFER = ['llama3.2', 'qwen2.5', 'gemma2', 'mistral', 'phi3'];
const SMALL = ['llama3.2:1b', 'llama3.2:3b', 'llama3.2', 'qwen2.5:1.5b', 'qwen2.5:3b', 'gemma2:2b', 'phi3:mini'];

export function pickModel(models, { lowSpec = false } = {}) {
  const list = chatModels(models);
  const order = lowSpec ? SMALL : PREFER;
  for (const want of order) {
    const hit = list.find((m) => m === want || m.startsWith(want + ':') || (lowSpec && m === want));
    if (hit) return hit;
  }
  if (lowSpec) {
    const small = list.find((m) => /:(1b|1\.5b|2b|3b)$/i.test(m) || /mini/i.test(m));
    if (small) return small;
  }
  return list[0] || '';
}

export function maskSecret(value) {
  const text = String(value || '');
  if (!text) return { hasKey: false, suffix: '' };
  return { hasKey: true, suffix: text.slice(-4) };
}

export async function readLocalModels({ fetchImpl = globalThis.fetch, timeoutMs = 2000 } = {}) {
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
      out.push({ id: engine.id, running: true, models: chatModels(engine.names(data)) });
    } catch { out.push({ id: engine.id, running: false, models: [] }); }
  }
  const ollama = out.find((e) => e.id === 'ollama');
  let badge = "Ollama isn't running yet";
  if (ollama?.running) badge = 'Ollama is running (' + ollama.models.length + ' model' + (ollama.models.length === 1 ? '' : 's') + ' ready)';
  else if (out.some((e) => e.running)) badge = out.find((e) => e.running).id + ' is running';
  return { engines: out, badge, models: out.flatMap((e) => e.models) };
}
