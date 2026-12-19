// Private Minecraft Java world on this computer, plus a parent-approved mate world.
// What this file does: finds Java 21, downloads Mojang's official server jar only after the EULA is accepted, and keeps the world on 127.0.0.1.
// What it never does: no bundled server.jar, no telemetry, no npm packages, and no world delete without a clear yes.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { isLoopbackIp, isPrivateLanIp } from './lan-remote.mjs';
import { RconClient } from './rcon.mjs';

export const CHAT_LINE = /^\[[^\]]+\] \[Server thread\/INFO\]: <([A-Za-z0-9_.]{1,16})> (.+)$/;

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

export function minecraftDir({ platform = process.platform, env = process.env, home = '' } = {}) {
  if (platform === 'win32') return path.join(env.APPDATA || '', '.minecraft');
  if (platform === 'darwin') return path.join(home || env.HOME || '', 'Library', 'Application Support', 'minecraft');
  return path.join(home || env.HOME || '', '.minecraft');
}

/** Installed Java Edition versions, newest-looking names first. Reads folders and launcher_profiles.json only. */
export function readInstalledVersions({ dir, exists = fs.existsSync, readdir = (d) => fs.readdirSync(d), readFile = (f) => fs.readFileSync(f, 'utf8') } = {}) {
  const found = [];
  const add = (id) => {
    const name = String(id || '').trim();
    if (/^\d+\.\d+(\.\d+)?$/.test(name) && !found.includes(name)) found.push(name);
  };
  const versionsDir = path.join(dir || '', 'versions');
  if (dir && exists(versionsDir)) {
    let names = [];
    try { names = readdir(versionsDir); } catch { names = []; }
    for (const name of names) add(name);
  }
  const profiles = path.join(dir || '', 'launcher_profiles.json');
  if (dir && exists(profiles)) {
    try {
      const data = JSON.parse(readFile(profiles));
      const rows = Object.values(data.profiles || {}).filter((row) => row && typeof row === 'object');
      rows.sort((a, b) => String(b.lastUsed || '').localeCompare(String(a.lastUsed || '')));
      for (const row of rows) add(row.lastVersionId);
    } catch { /* a broken launcher file is ignored */ }
  }
  return found;
}

export function plainWorldError(log) {
  const text = String(log || '');
  if (/UnsupportedClassVersionError/i.test(text)) return 'This private world needs a newer Java than the one on this PC. The game version was matched again. Press Start Private World.';
  const line = text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).slice(-1)[0] || '';
  if (line) return 'The private world stopped: ' + line.slice(0, 180);
  return 'The private world stopped before it was ready.';
}

export function mateHostKind(host) {
  const h = String(host || '').trim().toLowerCase();
  if (!h || h === 'localhost' || isLoopbackIp(h)) return 'local';
  if (isPrivateLanIp(h)) return 'lan';
  if (/^[a-z0-9.-]+$/.test(h) || /^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return 'public';
  return 'bad';
}

export function worldFolderName(version) {
  const clean = String(version || '').replace(/[^0-9.]/g, '');
  return clean ? 'world-' + clean : 'world';
}

export function serverPropertiesText(password, version) {
  return [
    'server-ip=127.0.0.1',
    'server-port=25565',
    'enable-rcon=true',
    'rcon.port=25575',
    'rcon.password=' + password,
    'online-mode=true',
    'motd=Private world on this computer',
    'level-name=' + worldFolderName(version),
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
  onChat = null,
  rconFactory = null,
} = {}) {
  const worldDir = path.join(root, 'worlds', 'private');
  const state = { eula: false, running: false, ready: false, starting: false, java: '', javaMajor: 0, message: '', child: null, password: '', version: '', versions: [], log: '', disclosed: false };
  const chatCool = new Map();
  const gameDir = minecraftDir({ platform, env, home });

  function secretPath() { return path.join(worldDir, 'rcon.secret'); }
  function propsPath() { return path.join(worldDir, 'server.properties'); }
  function jarPath() { return path.join(worldDir, 'server.jar'); }
  function eulaPath() { return path.join(worldDir, 'eula.txt'); }
  function versionPath() { return path.join(worldDir, 'server-version.txt'); }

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
      javaMajor: state.javaMajor,
      version: state.version || (exists(versionPath()) ? fs.readFileSync(versionPath(), 'utf8').trim() : ''),
      versions: state.versions.length ? state.versions : readInstalledVersions({ dir: gameDir, exists }),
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
    if (pathMajor >= 17) { state.java = 'java'; state.javaMajor = pathMajor; return { ok: true, bin: 'java', major: pathMajor }; }
    let best = { bin: '', major: 0 };
    for (const bin of findBundledJava({ platform, env, home, exists })) {
      const major = await probeJava(bin);
      if (major > best.major) best = { bin, major };
    }
    if (best.major >= 17) { state.java = best.bin; state.javaMajor = best.major; return { ok: true, bin: best.bin, major: best.major }; }
    state.message = 'Java is needed for the private world.';
    return { ok: false, bin: '', major: pathMajor || best.major, download: JAVA_DOWNLOAD };
  }

  async function readVersion(row) {
    const versionUrl = mojangUrl(row && row.url);
    if (!versionUrl) return null;
    const verRes = await fetchImpl(versionUrl);
    if (!verRes || !verRes.ok) return null;
    return verRes.json();
  }

  async function chooseRelease(manifest, javaMajor, wanted) {
    const rows = (manifest.versions || []).filter((v) => v && v.id && v.url && (!v.type || v.type === 'release'));
    const installed = readInstalledVersions({ dir: gameDir, exists });
    state.versions = installed.filter((id) => rows.some((v) => v.id === id));
    const order = [];
    if (wanted && rows.some((v) => v.id === wanted)) order.push(wanted);
    for (const id of state.versions) if (!order.includes(id)) order.push(id);
    for (const row of rows) if (!order.includes(row.id)) order.push(row.id);
    let checked = 0;
    for (const id of order) {
      if (checked >= 16) break;
      checked++;
      const row = rows.find((v) => v.id === id);
      const ver = await readVersion(row);
      if (!ver) continue;
      const need = Number(ver.javaVersion && ver.javaVersion.majorVersion) || 0;
      if (!need || need <= javaMajor) return { id, ver };
    }
    return null;
  }

  async function downloadJar(wanted) {
    if (!view().eula) return { ok: false, error: 'Accept the Minecraft EULA before the server file is downloaded.' };
    const java = state.javaMajor ? { ok: true, major: state.javaMajor } : await findJava();
    if (!java.ok) return { ok: false, error: state.message, download: JAVA_DOWNLOAD };
    const manRes = await fetchImpl(MANIFEST_URL);
    if (!manRes || !manRes.ok) return { ok: false, error: 'The Minecraft version list did not download.' };
    const manifest = await manRes.json();
    const picked = await chooseRelease(manifest, java.major, wanted || state.version);
    if (!picked) return { ok: false, error: 'No official Minecraft server matches the Java on this PC.' };
    const saved = exists(versionPath()) ? fs.readFileSync(versionPath(), 'utf8').trim() : '';
    if (exists(jarPath()) && saved === picked.id) { state.version = picked.id; return { ok: true, version: picked.id }; }
    const server = picked.ver && picked.ver.downloads && picked.ver.downloads.server;
    const jarUrl = mojangUrl(server && server.url);
    if (!jarUrl || !server.sha1) return { ok: false, error: 'The official server file link was missing.' };
    const jarRes = await fetchImpl(jarUrl);
    if (!jarRes || !jarRes.ok) return { ok: false, error: 'The official server file did not download.' };
    const buf = Buffer.from(await jarRes.arrayBuffer());
    const sha = crypto.createHash('sha1').update(buf).digest('hex');
    if (sha !== String(server.sha1).toLowerCase()) return { ok: false, error: 'The server file did not match Mojang\'s checksum.' };
    fs.mkdirSync(worldDir, { recursive: true });
    fs.writeFileSync(jarPath(), buf);
    fs.writeFileSync(versionPath(), picked.id + '\n');
    state.version = picked.id;
    return { ok: true, version: picked.id };
  }

  async function acceptEula() {
    fs.mkdirSync(worldDir, { recursive: true });
    fs.writeFileSync(eulaPath(), 'eula=true\n');
    state.eula = true;
    const password = readPassword();
    fs.writeFileSync(secretPath(), password + '\n', { mode: 0o600 });
    fs.writeFileSync(propsPath(), serverPropertiesText(password, state.version), { mode: 0o600 });
    if (!exists(jarPath())) {
      const got = await downloadJar();
      if (!got.ok) return got;
    }
    return { ok: true, ...view() };
  }

  function makeRcon() {
    if (typeof rconFactory === 'function') return rconFactory({ password: readPassword() });
    return new RconClient({ host: '127.0.0.1', port: 25575, password: readPassword(), timeoutMs: 1500 });
  }

  async function probeRcon() {
    const client = makeRcon();
    try {
      await client.connect();
      state.ready = true;
      state.message = 'The private world is ready.';
      return true;
    } catch { return false; }
    finally { try { client.close(); } catch { /* already closed */ } }
  }

  async function say(text) {
    const clean = String(text || '').replace(/[\r\n\u0000§]/g, ' ').slice(0, 240);
    if (!clean) return false;
    const client = makeRcon();
    try {
      await client.connect();
      await client.send('tellraw @a ' + JSON.stringify({ text: clean, color: 'green' }));
      return true;
    } catch { return false; }
    finally { try { client.close(); } catch { /* already closed */ } }
  }

  function takeLines(chunk, carry) {
    const next = carry + String(chunk);
    const lines = next.split(/\r?\n/);
    return { lines: lines.slice(0, -1), rest: lines[lines.length - 1] || '' };
  }

  async function start(wanted) {
    if (!view().eula) return { ok: false, error: 'Accept the Minecraft EULA first.' };
    if (state.starting) return { ok: true, ...view() };
    const saved = exists(versionPath()) ? fs.readFileSync(versionPath(), 'utf8').trim() : '';
    if (state.running && wanted && saved && wanted !== saved) {
      await stop();
      state.version = wanted;
      state.message = 'Version changed to ' + wanted + '. Click Start Private World again, then log back into localhost in Minecraft.';
      return { ok: false, error: state.message, versionChanged: true, ...view() };
    }
    if (state.running) return { ok: true, ...view() };
    state.starting = true;
    try {
      const java = await findJava();
      if (!java.ok) return { ok: false, error: state.message, download: JAVA_DOWNLOAD };
      const label = wanted || saved || 'Minecraft';
      state.message = 'Gathering info for Minecraft ' + label + '...';
      if (!exists(jarPath()) || (wanted && wanted !== saved) || !saved) {
        state.message = 'Downloading ' + label + ' server...';
        const got = await downloadJar(wanted);
        if (!got.ok) return got;
      }
      const password = readPassword();
      fs.writeFileSync(propsPath(), serverPropertiesText(password, state.version || wanted), { mode: 0o600 });
      state.message = 'Starting ' + (state.version || label) + ' private world...';
      const mem = lowSpec() ? '-Xmx1G' : '-Xmx2G';
      const child = spawnImpl(java.bin, ['-Xms512M', mem, '-jar', 'server.jar', 'nogui'], { cwd: worldDir, stdio: ['pipe', 'pipe', 'pipe'] });
      state.child = child;
      state.running = true;
      state.ready = false;
      state.log = '';
      let outCarry = '';
      let errCarry = '';
      const onLine = (line) => {
        state.log = (state.log + line + '\n').slice(-4000);
        if (/Done \(/i.test(line)) { state.ready = true; state.message = 'The private world is ready.'; }
        else if (/UnsupportedClassVersionError/i.test(line)) {
          state.ready = false;
          state.running = false;
          state.message = plainWorldError(line);
        }
        const chat = CHAT_LINE.exec(line);
        if (!chat || typeof onChat !== 'function') return;
        const name = chat[1];
        const text = chat[2];
        if (text.startsWith('/')) return;
        const last = chatCool.get(name) || 0;
        if (now() - last < 2000) return;
        chatCool.set(name, now());
        Promise.resolve(onChat(name, text)).catch(() => {});
      };
      child.stdout?.on?.('data', (chunk) => {
        const part = takeLines(chunk, outCarry);
        outCarry = part.rest;
        for (const line of part.lines) onLine(line);
      });
      child.stderr?.on?.('data', (chunk) => {
        const part = takeLines(chunk, errCarry);
        errCarry = part.rest;
        for (const line of part.lines) onLine(line);
      });
      child.on?.('error', (err) => {
        state.running = false;
        state.ready = false;
        state.child = null;
        state.message = plainWorldError(err && err.message);
      });
      child.on?.('exit', () => {
        const failed = !state.ready;
        state.running = false;
        state.ready = false;
        state.child = null;
        if (failed) state.message = plainWorldError(state.log);
      });
      child.unref?.();
      return { ok: true, ...view() };
    } finally { state.starting = false; }
  }

  function waitExit(child, ms) {
    if (!child) return Promise.resolve(true);
    if (!child.pid && typeof child.kill !== 'function') return Promise.resolve(true);
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), ms);
      child.on?.('exit', () => { clearTimeout(timer); resolve(true); });
    });
  }

  async function stop() {
    const child = state.child;
    if (child && child.stdin && typeof child.stdin.write === 'function') {
      try { child.stdin.write('stop\n'); } catch { /* the process may already be gone */ }
    }
    let exited = await waitExit(child, child && child.pid ? 8000 : 20);
    if (!exited && child && typeof child.kill === 'function') {
      try { child.kill('SIGTERM'); } catch { /* already gone */ }
      exited = await waitExit(child, 2000);
    }
    if (!exited && child && typeof child.kill === 'function') {
      try { child.kill('SIGKILL'); } catch { /* already gone */ }
      await waitExit(child, 1000);
    }
    state.running = false;
    state.ready = false;
    state.child = null;
    state.message = 'The private world is stopped.';
    return { ok: true, ...view() };
  }

  function deleteWorld(confirm) {
    if (state.running) return { ok: false, error: 'Stop the private world before deleting it.' };
    if (confirm !== true) return { ok: false, error: 'Deleting the saved world needs a clear yes.' };
    const folder = worldFolderName(state.version || (exists(versionPath()) ? fs.readFileSync(versionPath(), 'utf8').trim() : ''));
    for (const name of [folder, 'world']) {
      const world = path.join(worldDir, name);
      if (exists(world)) fs.rmSync(world, { recursive: true, force: true });
    }
    return { ok: true, deleted: true };
  }

  return { view, acceptEula, start, stop, deleteWorld, findJava, worldDir, readPassword, propsPath, probeRcon, say };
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
