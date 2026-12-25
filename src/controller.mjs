// Opt-in controller support for Minecraft Java. A parent turns this on behind the Parent PIN.
// What this file does: backs up launcher settings, installs Fabric when needed, and downloads licence-compatible
// controller mods (Controlify, Fabric API, and YACL) for the detected game version.
// What it never does: no homemade controller driver, no silent install, no telemetry, no npm packages, and no
// bundled Minecraft or CurseForge files. Vanilla Minecraft Java still cannot load controller mods.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

export const CONTROLLER_UA = 'simple-ai-bridge/1.0.0 (https://github.com/imatsh/simple-ai-bridge)';
export const FABRIC_INSTALLER = {
  version: '1.0.1',
  url: 'https://maven.fabricmc.net/net/fabricmc/fabric-installer/1.0.1/fabric-installer-1.0.1.jar',
  license: 'Apache-2.0',
};

export const CONTROLLER_MODS = [
  {
    id: 'controllable',
    name: 'Controllable',
    license: 'MIT',
    url: 'https://github.com/MrCrayfish/Controllable',
    why: 'MIT licence allows redistribution. Used when a matching jar is already on this computer.',
  },
  {
    id: 'controlify',
    name: 'Controlify',
    license: 'LGPL-3.0-or-later',
    url: 'https://github.com/isXander/Controlify',
    why: 'LGPL licence allows redistribution with notices. Downloaded with Fabric API and YACL after a parent PIN.',
  },
];

export function optionsPath({ platform = process.platform, env = process.env, home = '' } = {}) {
  if (platform === 'win32') return path.join(env.APPDATA || '', '.minecraft', 'options.txt');
  if (platform === 'darwin') return path.join(home || env.HOME || '', 'Library', 'Application Support', 'minecraft', 'options.txt');
  return path.join(home || env.HOME || '', '.minecraft', 'options.txt');
}

export function detectLoader({ minecraftDir, exists = fs.existsSync, readdir = (d) => fs.readdirSync(d) } = {}) {
  const mods = path.join(minecraftDir || '', 'mods');
  const versions = path.join(minecraftDir || '', 'versions');
  let names = [];
  try { names = exists(versions) ? readdir(versions) : []; } catch { names = []; }
  const fabric = names.some((n) => /fabric/i.test(n)) || exists(path.join(minecraftDir || '', 'fabric-loader'));
  const forge = names.some((n) => /forge|neoforge/i.test(n));
  return { modsDir: mods, fabric, forge, any: fabric || forge };
}

export function isMinecraftJavaVersion(id) {
  return /^1\.\d+(\.\d+)?$/.test(String(id || '').trim());
}

export function listMinecraftJavaVersions({ minecraftDir, exists = fs.existsSync, readdir = (d) => fs.readdirSync(d) } = {}) {
  const versions = path.join(minecraftDir || '', 'versions');
  let names = [];
  try { names = exists(versions) ? readdir(versions) : []; } catch { names = []; }
  const ids = names.filter((n) => isMinecraftJavaVersion(n));
  ids.sort((a, b) => {
    const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
    for (let i = 0; i < 3; i++) { const d = (pb[i] || 0) - (pa[i] || 0); if (d) return d; }
    return 0;
  });
  return ids;
}

export function detectGameVersion({ minecraftDir, exists = fs.existsSync, readdir = (d) => fs.readdirSync(d), readFile = (f) => fs.readFileSync(f, 'utf8'), preferred = '' } = {}) {
  if (isMinecraftJavaVersion(preferred)) return String(preferred).trim();
  const profiles = path.join(minecraftDir || '', 'launcher_profiles.json');
  if (minecraftDir && exists(profiles)) {
    try {
      const data = JSON.parse(readFile(profiles));
      const rows = Object.values(data.profiles || {}).filter((row) => row && typeof row === 'object');
      rows.sort((a, b) => String(b.lastUsed || '').localeCompare(String(a.lastUsed || '')));
      for (const row of rows) {
        const id = String(row.lastVersionId || '').replace(/^.*?(1\.\d+(?:\.\d+)?).*$/, '$1');
        if (isMinecraftJavaVersion(id)) return id;
      }
    } catch { /* a broken launcher file is ignored */ }
  }
  return listMinecraftJavaVersions({ minecraftDir, exists, readdir })[0] || '';
}

export function backupFile({ file, backupDir, label, readFile = (f) => fs.readFileSync(f), writeFile = (f, t) => fs.writeFileSync(f, t), exists = fs.existsSync, mkdir = (d) => fs.mkdirSync(d, { recursive: true }) } = {}) {
  if (!file || !exists(file)) return { ok: true, backedUp: false, reason: 'No ' + (label || 'file') + ' yet.' };
  mkdir(backupDir);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(backupDir, path.basename(file) + '.' + stamp + '.bak');
  writeFile(dest, readFile(file));
  return { ok: true, backedUp: true, path: dest };
}

export function backupOptions({ optionsFile, backupDir, ...rest } = {}) {
  return backupFile({ file: optionsFile, backupDir, label: 'launcher options file', ...rest });
}

export function controllerPlan({ pinOk, loader, backup }) {
  if (!pinOk) return { ok: false, error: 'A parent PIN is required to turn on controller support.' };
  if (!backup || backup.ok === false) return { ok: false, error: 'The launcher settings backup did not finish, so controller support stayed off.' };
  if (!loader || !loader.any) {
    return {
      ok: true,
      ready: false,
      message: 'Controller support needs a Fabric, Forge, or NeoForge Minecraft install first. Vanilla Minecraft Java cannot load Controlify or Controllable. The launcher settings were backed up. No homemade driver was added.',
      mods: CONTROLLER_MODS,
    };
  }
  const pick = loader.fabric || loader.forge ? CONTROLLER_MODS[0] : CONTROLLER_MODS[1];
  return {
    ok: true,
    ready: true,
    mod: pick,
    message: 'Controller support can use ' + pick.name + ' (' + pick.license + '). Vanilla Minecraft Java cannot load controller mods, so a Fabric, Forge, or NeoForge install is still required. If a matching mod file is already in the app controller-mods folder, it is copied into the Minecraft mods folder. Otherwise a parent still needs to add the matching mod for this game version. Simple AI Bridge does not write its own controller driver.',
    mods: CONTROLLER_MODS,
  };
}

function runFile(execFileImpl, bin, args, timeout = 120000) {
  return new Promise((resolve) => {
    execFileImpl(bin, args, { timeout }, (err, stdout, stderr) => {
      resolve({ ok: !err, stdout: String(stdout || ''), stderr: String(stderr || ''), error: err ? String(err.message || err) : '' });
    });
  });
}

async function downloadTo(fetchImpl, url, dest) {
  const res = await fetchImpl(url, { headers: { 'User-Agent': CONTROLLER_UA, Accept: '*/*' } });
  if (!res || !res.ok) throw new Error('Download failed for ' + url);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buf);
  return dest;
}

async function modrinthJar(fetchImpl, slug, gameVersion, loader, destDir) {
  const q = 'https://api.modrinth.com/v2/project/' + encodeURIComponent(slug) + '/version?loaders=' + encodeURIComponent(JSON.stringify([loader])) + '&game_versions=' + encodeURIComponent(JSON.stringify([gameVersion]));
  const res = await fetchImpl(q, { headers: { 'User-Agent': CONTROLLER_UA, Accept: 'application/json' } });
  if (!res || !res.ok) throw new Error('No ' + slug + ' download for Minecraft ' + gameVersion);
  const rows = await res.json();
  const file = rows && rows[0] && (rows[0].files || []).find((f) => f.primary) || (rows && rows[0] && rows[0].files && rows[0].files[0]);
  if (!file || !file.url) throw new Error('No ' + slug + ' file for Minecraft ' + gameVersion);
  const dest = path.join(destDir, file.filename || (slug + '.jar'));
  await downloadTo(fetchImpl, file.url, dest);
  return dest;
}

export function selectFabricProfile({ profilesFile, exists = fs.existsSync, readFile = (f) => fs.readFileSync(f, 'utf8'), writeFile = (f, t) => fs.writeFileSync(f, t) } = {}) {
  if (!profilesFile || !exists(profilesFile)) return { ok: false, selected: false, reason: 'No launcher profiles file yet.' };
  try {
    const data = JSON.parse(readFile(profilesFile));
    const profiles = data && data.profiles && typeof data.profiles === 'object' ? data.profiles : {};
    const key = Object.keys(profiles).find((id) => /fabric/i.test(id) || /fabric/i.test(String(profiles[id] && (profiles[id].lastVersionId || profiles[id].name) || '')));
    if (!key) return { ok: true, selected: false, reason: 'No Fabric profile yet.' };
    data.selectedProfile = key;
    writeFile(profilesFile, JSON.stringify(data, null, 2));
    return { ok: true, selected: true, profile: key };
  } catch {
    return { ok: false, selected: false, reason: 'The launcher profiles file could not be updated.' };
  }
}

function copyJars(fromDir, toDir) {
  if (!fromDir || !fs.existsSync(fromDir)) return [];
  fs.mkdirSync(toDir, { recursive: true });
  const copied = [];
  for (const name of fs.readdirSync(fromDir)) {
    if (!/\.jar$/i.test(name)) continue;
    fs.copyFileSync(path.join(fromDir, name), path.join(toDir, name));
    copied.push(name);
  }
  return copied;
}

/**
 * After the parent PIN: back up launcher settings, install Fabric if vanilla is all that is present, then download
 * Controlify and its required libraries for the detected Minecraft version. Nothing is bundled in the app zip.
 */
export async function installControllerSupport({
  pinOk,
  minecraftDir,
  optionsFile,
  profilesFile,
  backupDir,
  downloadDir,
  bundledDir,
  fetchImpl = globalThis.fetch,
  execFileImpl = execFile,
  javaBin = 'java',
  gameVersion = '',
} = {}) {
  if (!pinOk) return { ok: false, ready: false, error: 'A parent PIN is required to turn on controller support.' };
  const optionsBackup = backupOptions({ optionsFile, backupDir });
  const profilesBackup = backupFile({ file: profilesFile, backupDir, label: 'launcher profiles file' });
  if (!optionsBackup.ok || !profilesBackup.ok) return { ok: false, ready: false, error: 'The launcher settings backup did not finish, so controller support stayed off.' };
  if (!minecraftDir) {
    return { ok: true, ready: false, backup: optionsBackup, message: 'Minecraft Java was not found on this computer. Install Minecraft Java first, then try controller setup again. Vanilla Minecraft Java cannot load controller mods by itself.', mods: CONTROLLER_MODS, manual: ['Install Minecraft Java Edition', 'Open the Fabric profile after setup'] };
  }
  fs.mkdirSync(minecraftDir, { recursive: true });
  let loader = detectLoader({ minecraftDir });
  let version = detectGameVersion({ minecraftDir, preferred: gameVersion });
  const manual = [];
  if (!loader.any) {
    if (!version) {
      return { ok: true, ready: false, backup: optionsBackup, message: 'Minecraft Java is present, but no game version folder was found, so Fabric could not be installed. Open Minecraft Java once, then try controller setup again.', mods: CONTROLLER_MODS, manual: ['Start Minecraft Java once so a version folder exists'] };
    }
    try {
      fs.mkdirSync(downloadDir, { recursive: true });
      const installer = path.join(downloadDir, 'fabric-installer-' + FABRIC_INSTALLER.version + '.jar');
      if (!fs.existsSync(installer)) await downloadTo(fetchImpl, FABRIC_INSTALLER.url, installer);
      const ran = await runFile(execFileImpl, javaBin, ['-jar', installer, 'client', '-dir', minecraftDir, '-mcversion', version, '-downloadMinecraft']);
      loader = detectLoader({ minecraftDir });
      if (!ran.ok || !loader.any) {
        return { ok: true, ready: false, backup: optionsBackup, message: 'Fabric could not be installed automatically. Java is needed, and the Minecraft launcher must be closed. Vanilla Minecraft Java cannot load controller mods. ' + (ran.error || ran.stderr || '').slice(0, 160), mods: CONTROLLER_MODS, manual: ['Close the Minecraft launcher', 'Install Fabric for Minecraft ' + version, 'Then run controller setup again'] };
      }
    } catch (err) {
      return { ok: true, ready: false, backup: optionsBackup, message: 'Fabric could not be downloaded or installed: ' + String(err.message || err).slice(0, 160) + '. Vanilla Minecraft Java cannot load controller mods.', mods: CONTROLLER_MODS, manual: ['Install Fabric for this Minecraft version', 'Then run controller setup again'] };
    }
  }
  const modsDir = loader.modsDir || path.join(minecraftDir, 'mods');
  fs.mkdirSync(modsDir, { recursive: true });
  const copied = copyJars(bundledDir, modsDir);
  let downloaded = [];
  if (version && loader.fabric) {
    try {
      fs.mkdirSync(downloadDir, { recursive: true });
      const tryVersions = [version, ...listMinecraftJavaVersions({ minecraftDir }).filter((id) => id !== version)];
      let lastErr = null;
      let used = version;
      for (const candidate of tryVersions) {
        try {
          const got = [];
          for (const slug of ['fabric-api', 'yacl', 'controlify']) {
            got.push(path.basename(await modrinthJar(fetchImpl, slug, candidate, 'fabric', downloadDir)));
          }
          downloaded = got;
          used = candidate;
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
        }
      }
      if (lastErr) throw lastErr;
      copyJars(downloadDir, modsDir);
      version = used;
    } catch (err) {
      manual.push('Download Controlify, Fabric API, and YACL for Minecraft ' + version);
      return {
        ok: true,
        ready: copied.length > 0,
        backup: optionsBackup,
        loader,
        version,
        copied,
        downloaded,
        message: 'The mod loader is ready, but the controller mods could not be downloaded: ' + String(err.message || err).slice(0, 160) + '. Add Controlify (LGPL-3.0-or-later), Fabric API, and YACL for Minecraft ' + version + ', then start the Fabric profile. Vanilla Minecraft Java still cannot load these mods.',
        mods: CONTROLLER_MODS,
        manual,
      };
    }
  } else if (!version) {
    manual.push('Pick the Minecraft version and add a matching controller mod');
  }
  const jars = fs.existsSync(modsDir) ? fs.readdirSync(modsDir).filter((n) => /\.jar$/i.test(n)) : [];
  const hasControl = jars.some((n) => /controlify|controllable/i.test(n));
  const profile = selectFabricProfile({ profilesFile });
  if (!hasControl) manual.push('Add Controlify or Controllable for this Minecraft version');
  if (!profile.selected) manual.push('In the Minecraft launcher, pick the Fabric profile, then press Play');
  const ready = !!(loader.any && hasControl);
  return {
    ok: true,
    ready,
    backup: optionsBackup,
    loader,
    version,
    copied,
    downloaded,
    profile,
    mod: CONTROLLER_MODS[1],
    mods: CONTROLLER_MODS,
    manual,
    message: ready
      ? (profile.selected
        ? 'Controller support is lined up. Fabric, Controlify, Fabric API, and YACL are in place for Minecraft ' + (version || 'this version') + '. Open Minecraft and press Play. Vanilla Minecraft Java cannot load these mods. No homemade driver was added.'
        : 'Controller mods are in the mods folder. In the Minecraft launcher, pick the Fabric profile, then press Play. Vanilla Minecraft Java cannot load these mods. No homemade driver was added.')
      : 'Controller setup finished as far as this computer allows. ' + (manual[0] || 'Start the Fabric profile after the matching mods are in place.') + ' Vanilla Minecraft Java cannot load controller mods.',
  };
}
