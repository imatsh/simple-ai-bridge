// "Check My Server": a friendly doctor for a Minecraft server folder on THIS PC.
// It only ever reads server.properties and the names in plugins/, and only writes server.properties
// (after saving server.properties.bak.<timestamp>). Hosted servers (Apex, Shockbyte, Bisect, PebbleHost...)
// are edited in the host's web panel instead, so the doctor explains that rather than touching anything.
// Network: only an optional RCON test to the server address you entered. No telemetry, no npm packages.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ToolError } from './config.mjs';

export const RCON_OFF_MSG = "Couldn't reach your Minecraft server yet — usually just means remote commands are still switched off. Want me to back up your settings file and flip it on for you?";
export const FIXED_MSG = 'All hooked up — ready to play!';
export const ALL_GOOD_MSG = "Server's all good";
const WEAK = new Set(['', 'change-me', 'password', 'minecraft', '123456', 'admin', 'rcon']);

export function parseProperties(text) {
  const map = new Map();
  for (const line of String(text).split(/\r?\n/)) { const m = line.match(/^\s*([^#!=:\s][^=:]*?)\s*[=:]\s*(.*)$/); if (m) map.set(m[1].trim(), m[2].trim()); }
  return map;
}
/** Change keys in place, keep every other line and comment; append missing keys. */
export function setProperties(text, changes) {
  const eol = /\r\n/.test(text) ? '\r\n' : '\n'; const seen = new Set();
  const lines = String(text).split(/\r?\n/).map((line) => {
    const m = line.match(/^\s*([^#!=:\s][^=:]*?)\s*[=:]/); const k = m && m[1].trim();
    if (k && Object.hasOwn(changes, k)) { seen.add(k); return k + '=' + changes[k]; }
    return line;
  });
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  for (const [k, v] of Object.entries(changes)) if (!seen.has(k)) lines.push(k + '=' + v);
  return lines.join(eol) + eol;
}
export const strongPassword = () => crypto.randomBytes(18).toString('base64url');
const weak = (p) => WEAK.has(String(p || '').toLowerCase()) || String(p || '').length < 8;

function resolveFolder(folder) {
  const raw = String(folder || '').trim().replace(/^"(.*)"$/, '$1');
  if (!raw || raw.includes('\0') || raw.length > 500) throw new ToolError('Type the folder your Minecraft server lives in (the one with server.properties).');
  let dir = path.resolve(raw);
  if (path.basename(dir) === 'server.properties') dir = path.dirname(dir);
  return { dir, file: path.join(dir, 'server.properties') };
}

export class ServerDoctor {
  constructor({ RconImpl = null, now = () => Date.now() } = {}) { this.Rcon = RconImpl; this.now = now; }
  /** Look at a local server folder (and optionally try RCON). Read-only. */
  async check({ folder, host, port, password, where = 'pc' } = {}) {
    if (where === 'online') {
      return { ok: true, where, local: false, problems: [], canFix: false, headline: 'Rented servers are set up in your host\'s web panel.',
        steps: ['Open your host\'s panel (Apex, Shockbyte, Bisect, PebbleHost...) → Files or Config → server.properties.', 'Set enable-rcon=true and pick a long rcon.password. Note the rcon.port (some hosts give you a special one).', 'Restart the server from the panel, then type its address, RCON port and password in Connect and press Test connection.'] };
    }
    const { dir, file } = resolveFolder(folder);
    if (!fs.existsSync(file)) return { ok: true, where, found: false, folder: dir, problems: [{ code: 'no-properties', message: 'No server.properties in that folder. Pick the folder you start the server from (start the server once so it creates the file).' }], canFix: false, headline: 'Could not find server.properties there yet.' };
    const text = fs.readFileSync(file, 'utf8'); const p = parseProperties(text);
    const enableRcon = String(p.get('enable-rcon')).toLowerCase() === 'true';
    const rconPort = Number(p.get('rcon.port') || 25575); const pw = p.get('rcon.password') || '';
    const pluginsDir = path.join(dir, 'plugins'); let plugins = [];
    try { plugins = fs.readdirSync(pluginsDir).filter((n) => /\.jar$/i.test(n)); } catch { /* no plugins folder */ }
    const geyser = plugins.some((n) => /geyser/i.test(n)), floodgate = plugins.some((n) => /floodgate/i.test(n));
    const problems = [];
    if (!enableRcon) problems.push({ code: 'rcon-off', message: 'Remote commands (RCON) are switched off.' });
    if (weak(pw)) problems.push({ code: 'weak-password', message: pw ? 'The RCON password is too short or too easy to guess.' : 'There is no RCON password yet.' });
    if (!(rconPort > 0 && rconPort < 65536)) problems.push({ code: 'bad-port', message: 'rcon.port is not a valid number.' });
    if (geyser && !floodgate) problems.push({ code: 'floodgate-missing', message: 'GeyserMC is installed but Floodgate is not, so Xbox / Switch players will need a Java account. Add Floodgate for the easy way.' });
    let reachable = null, reachMsg = null;
    if (host && this.Rcon && enableRcon) {
      const c = new this.Rcon({ host: String(host), port: Number(port) || rconPort, password: String(password ?? pw), timeoutMs: 2500 });
      try { await c.connect(); await c.send('list'); reachable = true; } catch (e) { reachable = false; reachMsg = String(e.message || e); } finally { try { c.close(); } catch { /* ignore */ } }
    }
    const rconProblem = problems.some((x) => ['rcon-off', 'weak-password', 'bad-port'].includes(x.code));
    const allGood = !rconProblem && reachable !== false;
    return {
      ok: true, where, found: true, folder: dir, local: true,
      properties: { enableRcon, rconPort, hasPassword: !!pw, passwordStrong: !weak(pw), serverPort: Number(p.get('server-port') || 25565), onlineMode: String(p.get('online-mode') ?? 'true') !== 'false' },
      plugins: { geyser, floodgate, count: plugins.length }, reachable, reachMessage: reachMsg, problems, canFix: rconProblem, allGood,
      headline: allGood ? ALL_GOOD_MSG : rconProblem || reachable === false ? RCON_OFF_MSG : 'Nearly there.',
    };
  }
  /** "Fix it for me (saves a backup first)": back up, enable RCON, set a strong password if needed. */
  async fix({ folder } = {}) {
    const { dir, file } = resolveFolder(folder);
    if (!fs.existsSync(file)) throw new ToolError('No server.properties in that folder, so there is nothing to fix yet.', 404);
    const text = fs.readFileSync(file, 'utf8'); const p = parseProperties(text);
    const changes = {}; const changed = [];
    if (String(p.get('enable-rcon')).toLowerCase() !== 'true') { changes['enable-rcon'] = 'true'; changed.push('Switched remote commands (RCON) on'); }
    const port = Number(p.get('rcon.port')); if (!(port > 0 && port < 65536)) { changes['rcon.port'] = '25575'; changed.push('Set the RCON port to 25575'); }
    let password = p.get('rcon.password') || '';
    if (weak(password)) { password = strongPassword(); changes['rcon.password'] = password; changed.push('Made a strong random RCON password'); }
    if (!changed.length) return { ok: true, changed: [], backup: null, message: ALL_GOOD_MSG, rcon: { port: port || 25575, password }, restartNeeded: false };
    const d = new Date(this.now()); const pad = (n) => String(n).padStart(2, '0');
    const stamp = d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
    let backup = file + '.bak.' + stamp; let n = 1; while (fs.existsSync(backup)) backup = file + '.bak.' + stamp + '-' + (n++);
    fs.copyFileSync(file, backup);
    const tmp = file + '.tmp-' + process.pid; fs.writeFileSync(tmp, setProperties(text, changes)); fs.renameSync(tmp, file);
    return { ok: true, changed, backup: path.basename(backup), message: FIXED_MSG, rcon: { port: Number(changes['rcon.port'] || port), password }, restartNeeded: true,
      next: 'Restart your Minecraft server so the change takes effect. Your old settings are saved as ' + path.basename(backup) + '.' };
  }
}
