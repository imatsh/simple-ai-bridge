// Private Minecraft Java world on this computer, plus a parent-approved mate world.
// What this file does: finds Java 21, downloads Mojang's official server jar only after the EULA is accepted, and keeps the world on 127.0.0.1.
// What it never does: no bundled server.jar, no telemetry, no npm packages, and no world delete without a clear yes.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';

export const MANIFEST_URL = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
export const JAVA_DOWNLOAD = 'https://adoptium.net/temurin/releases/?version=21';
const MOJANG_HOSTS = new Set(['piston-meta.mojang.com', 'piston-data.mojang.com', 'launchermeta.mojang.com']);

export function parseJavaVersion(text) {
  const m = String(text || '').match(/version\s+"?(?:1\.)?(\d+)/i);
  return m ? Number(m[1]) : 0;
}

export function javaSearchRoots({ platform = process.platform, env = process.env, home = '' } = {}) {
  const roots = [];
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA || '';
    const pf = env['ProgramFiles(x86)'] || env.ProgramFiles || 'C:\\Program Files (x86)';
    if (local) roots.push(path.join(local, 'Packages', 'Microsoft.4297127D64EC6_8wekyb3d8bbwe', 'LocalCache', 'Local', 'runtime'));
    roots.push(path.join(pf, 'Minecraft Launcher', 'runtime'));
    if (env.ProgramFiles) roots.push(path.join(env.ProgramFiles, 'Minecraft Launcher', 'runtime'));
  } else if (platform === 'darwin') {
    roots.push(path.join(home || '', 'Library', 'Application Support', 'minecraft', 'runtime'));
  } else {
    roots.push(path.join(home || '', '.minecraft', 'runtime'));
  }
  return roots;
}

function walkJava(dir, exists, readdir, depth, out) {
  if (depth < 0 || !exists(dir)) return;
  let names = [];
  try { names = readdir(dir); } catch { return; }
  for (const name of names) {
    const child = path.join(dir, name);
    if (name === 'java' || name === 'java.exe') out.push(child);
    else walkJava(child, exists, readdir, depth - 1, out);
  }
}

export function findBundledJava({ platform = process.platform, env = process.env, home = '', exists = fs.existsSync, readdir = (d) => fs.readdirSync(d) } = {}) {
  const found = [];
  for (const root of javaSearchRoots({ platform, env, home })) walkJava(root, exists, readdir, 6, found);
  return found;
}

export function mateHostKind(host) {
  const h = String(host || '').trim().toLowerCase();
  if (!h || h === 'localhost' || h === '127.0.0.1' || h === '::1') return 'local';
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(h) || /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return 'lan';
  if (/^[a-z0-9.-]+$/.test(h) || /^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return 'public';
  return 'bad';
}

export function serverPropertiesText(password) {
  return [
    'server-ip=127.0.0.1',
    'server-port=25565',
    'enable-rcon=true',
    'rcon.port=25575',
    'rcon.password=' + password,
    'online-mode=true',
    'motd=Private world on this PC',
    'level-name=world',
    'spawn-protection=0',
    'max-players=8',
    '',
  ].join('\n');
}

function mojangUrl(raw) {
  let url;
  try { url = new URL(String(raw || '')); } catch { return null; }
  if (url.protocol !== 'https:' || !MOJANG_HOSTS.has(url.hostname)) return null;
  return url.href;
}

export function createLocalWorld({
  root,
  now = () => Date.now(),
  fetchImpl = globalThis.fetch,
  spawnImpl = spawn,
  execFileImpl = execFile,
  exists = fs.existsSync,
  lowSpec = () => false,
  platform = process.platform,
  env = process.env,
  home = '',
} = {}) {
  const worldDir = path.join(root, 'worlds', 'private');
  const state = { eula: false, running: false, ready: false, java: '', message: '', child: null, password: '' };

  function secretPath() { return path.join(worldDir, 'rcon.secret'); }
  function propsPath() { return path.join(worldDir, 'server.properties'); }
  function jarPath() { return path.join(worldDir, 'server.jar'); }
  function eulaPath() { return path.join(worldDir, 'eula.txt'); }

  function readPassword() {
    if (state.password) return state.password;
    try {
      const saved = fs.readFileSync(secretPath(), 'utf8').trim();
      if (saved) { state.password = saved; return saved; }
    } catch { /* first run makes a new password */ }
    state.password = crypto.randomBytes(18).toString('base64url');
    return state.password;
  }

  function view() {
    return {
      eula: state.eula || (exists(eulaPath()) && /eula\s*=\s*true/i.test(fs.readFileSync(eulaPath(), 'utf8'))),
      jar: exists(jarPath()),
      running: state.running,
      ready: state.ready,
      java: state.java,
      join: 'localhost',
      message: state.message,
      javaDownload: JAVA_DOWNLOAD,
      worldKept: exists(path.join(worldDir, 'world')),
    };
  }

  async function probeJava(bin) {
    return await new Promise((resolve) => {
      execFileImpl(bin, ['-version'], { timeout: 4000 }, (err, stdout, stderr) => {
        const text = String(stderr || '') + String(stdout || '');
        resolve(parseJavaVersion(text));
      });
    });
  }

  async function findJava() {
    const pathMajor = await probeJava('java');
    if (pathMajor >= 21) { state.java = 'java'; return { ok: true, bin: 'java', major: pathMajor }; }
    for (const bin of findBundledJava({ platform, env, home, exists })) {
      const major = await probeJava(bin);
      if (major >= 21) { state.java = bin; return { ok: true, bin, major }; }
    }
    state.message = 'Java 21 is needed for the private world.';
    return { ok: false, bin: '', major: pathMajor, download: JAVA_DOWNLOAD };
  }

  async function downloadJar() {
    if (!view().eula) return { ok: false, error: 'Accept the Minecraft EULA before the server file is downloaded.' };
    const manRes = await fetchImpl(MANIFEST_URL);
    if (!manRes || !manRes.ok) return { ok: false, error: 'The Minecraft version list did not download.' };
    const manifest = await manRes.json();
    const latest = manifest && manifest.latest && manifest.latest.release;
    const row = (manifest.versions || []).find((v) => v.id === latest);
    const versionUrl = mojangUrl(row && row.url);
    if (!versionUrl) return { ok: false, error: 'The Minecraft version link was not an official Mojang address.' };
    const verRes = await fetchImpl(versionUrl);
    if (!verRes || !verRes.ok) return { ok: false, error: 'The Minecraft version file did not download.' };
    const ver = await verRes.json();
    const server = ver && ver.downloads && ver.downloads.server;
    const jarUrl = mojangUrl(server && server.url);
    if (!jarUrl || !server.sha1) return { ok: false, error: 'The official server file link was missing.' };
    const jarRes = await fetchImpl(jarUrl);
    if (!jarRes || !jarRes.ok) return { ok: false, error: 'The official server file did not download.' };
    const buf = Buffer.from(await jarRes.arrayBuffer());
    const sha = crypto.createHash('sha1').update(buf).digest('hex');
    if (sha !== String(server.sha1).toLowerCase()) return { ok: false, error: 'The server file did not match Mojang\'s checksum.' };
    fs.mkdirSync(worldDir, { recursive: true });
    fs.writeFileSync(jarPath(), buf);
    return { ok: true, version: latest };
  }

  async function acceptEula() {
    fs.mkdirSync(worldDir, { recursive: true });
    fs.writeFileSync(eulaPath(), 'eula=true\n');
    state.eula = true;
    const password = readPassword();
    fs.writeFileSync(secretPath(), password + '\n', { mode: 0o600 });
    fs.writeFileSync(propsPath(), serverPropertiesText(password));
    if (!exists(jarPath())) {
      const got = await downloadJar();
      if (!got.ok) return got;
    }
    return { ok: true, ...view() };
  }

  async function start() {
    if (!view().eula) return { ok: false, error: 'Accept the Minecraft EULA first.' };
    if (state.running) return { ok: true, ...view() };
    const java = await findJava();
    if (!java.ok) return { ok: false, error: state.message, download: JAVA_DOWNLOAD };
    if (!exists(jarPath())) {
      const got = await downloadJar();
      if (!got.ok) return got;
    }
    const password = readPassword();
    fs.writeFileSync(propsPath(), serverPropertiesText(password));
    const mem = lowSpec() ? '-Xmx1G' : '-Xmx2G';
    const child = spawnImpl(java.bin, ['-Xms512M', mem, '-jar', 'server.jar', 'nogui'], { cwd: worldDir, stdio: ['pipe', 'pipe', 'pipe'] });
    state.child = child;
    state.running = true;
    state.ready = false;
    state.message = 'The private world is starting.';
    const onText = (chunk) => {
      if (/Done \(/i.test(String(chunk))) { state.ready = true; state.message = 'The private world is ready.'; }
    };
    child.stdout?.on?.('data', onText);
    child.stderr?.on?.('data', onText);
    child.on?.('exit', () => { state.running = false; state.ready = false; state.child = null; });
    child.unref?.();
    return { ok: true, ...view() };
  }

  async function stop() {
    const child = state.child;
    if (child && child.stdin && typeof child.stdin.write === 'function') {
      try { child.stdin.write('stop\n'); } catch { /* the process may already be gone */ }
    }
    state.running = false;
    state.ready = false;
    state.child = null;
    state.message = 'The private world is stopped.';
    return { ok: true, ...view() };
  }

  function deleteWorld(confirm) {
    if (confirm !== true) return { ok: false, error: 'Deleting the saved world needs a clear yes.' };
    const world = path.join(worldDir, 'world');
    if (exists(world)) fs.rmSync(world, { recursive: true, force: true });
    return { ok: true, deleted: true };
  }

  return { view, acceptEula, start, stop, deleteWorld, findJava, worldDir, readPassword, propsPath };
}

export function createMateWorld({ now = () => Date.now() } = {}) {
  const state = { host: '127.0.0.1', owner: '', connected: false, warning: '', lastChat: 0 };
  function connect({ host, owner, pinOk }) {
    if (!pinOk) return { ok: false, error: 'A parent PIN is required to join a mate\'s world.' };
    const kind = mateHostKind(host);
    if (kind === 'bad') return { ok: false, error: 'Type a home address such as 192.168.1.20.' };
    const name = String(owner || '').trim();
    if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) return { ok: false, error: 'Type the owner Minecraft name.' };
    state.host = kind === 'local' ? '127.0.0.1' : String(host).trim();
    state.owner = name;
    state.connected = true;
    state.warning = kind === 'public' ? 'That address is on the public internet. Only continue if a parent trusts this server.' : '';
    return { ok: true, host: state.host, owner: state.owner, kind, warning: state.warning };
  }
  function allowChat(player) {
    if (!state.connected) return { ok: false, error: 'No mate world is connected.' };
    if (String(player || '') !== state.owner) return { ok: false, error: 'Only the owner name can give commands.' };
    if (now() - state.lastChat < 2000) return { ok: false, error: 'Wait a moment before the next chat line.' };
    state.lastChat = now();
    return { ok: true };
  }
  function view() { return { host: state.host, owner: state.owner, connected: state.connected, warning: state.warning }; }
  return { connect, allowChat, view };
}
