// Opt-in controller support for Minecraft Java. A parent turns this on behind the Parent PIN.
// What this file does: backs up launcher options, looks for a compatible mod loader, and explains Controlify or Controllable.
// What it never does: no homemade controller driver, no silent install, no telemetry, no npm packages.
import fs from 'node:fs';
import path from 'node:path';

export const CONTROLLER_MODS = [
  {
    id: 'controllable',
    name: 'Controllable',
    license: 'MIT',
    url: 'https://github.com/MrCrayfish/Controllable',
    why: 'MIT licence allows redistribution. Used only when a compatible Fabric, Forge, or NeoForge loader is already installed.',
  },
  {
    id: 'controlify',
    name: 'Controlify',
    license: 'LGPL-3.0-or-later',
    url: 'https://github.com/isXander/Controlify',
    why: 'LGPL licence allows redistribution with notices. Used only when a compatible Fabric or NeoForge loader is already installed.',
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

export function backupOptions({ optionsFile, backupDir, readFile = (f) => fs.readFileSync(f), writeFile = (f, t) => fs.writeFileSync(f, t), exists = fs.existsSync, mkdir = (d) => fs.mkdirSync(d, { recursive: true }) } = {}) {
  if (!optionsFile || !exists(optionsFile)) return { ok: true, backedUp: false, reason: 'No launcher options file yet.' };
  mkdir(backupDir);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(backupDir, 'options.txt.' + stamp + '.bak');
  writeFile(dest, readFile(optionsFile));
  return { ok: true, backedUp: true, path: dest };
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
