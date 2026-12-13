// Copy Safe Support Info (v0.9.0): a short block of facts you can paste when asking anyone (or any AI) for help.
// What this file does: lists the app version, Node version, computer type, Minecraft server version, RCON status and
// the last error, then runs it through the same redactor as the Safe Debug Report. API keys, RCON passwords, tokens,
// webhook links, PINs, your user name and local network addresses are all stripped. "localhost" stays readable.
// What it never does: it sends nothing anywhere (you copy it yourself), no telemetry, no npm packages.
import { redact, secretValues } from './peace-of-mind.mjs';

const PRIVATE_IP = /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|169\.254\.\d{1,3}\.\d{1,3})\b/g;
const SECRETISH = /\b(password|passwd|pass|api[_-]?key|token|secret|pin|webhook)\b\s*[:=]\s*\S+/gi;

/** Extra scrub on top of redact(): key=value secrets and any private LAN address. */
export function scrubSupport(text, secrets = []) {
  return redact(String(text ?? '').replace(SECRETISH, (m, k) => k + '=[hidden]').replace(PRIVATE_IP, '[ip]'), secrets);
}

export function safeSupportInfo({ version, config = {}, conn = null, lastError = null, extra = [] } = {}) {
  const st = conn ? conn.status() : {};
  const lines = [
    'Simple AI Bridge ' + version,
    'Node.js ' + process.versions.node + ' on ' + process.platform + ' ' + process.arch,
    'Minecraft server version: ' + (st.serverVersion || (st.demo ? 'demo / dry run' : 'not detected')),
    'Sign format: ' + (st.signFormat || 'snbt'),
    'RCON status: ' + (st.mode === 'rcon' ? 'connected' : st.mode === 'disconnected' ? 'not connected (retrying)' : st.demo ? 'demo / dry run' : String(st.mode || 'unknown')),
    'Last error: ' + (lastError || st.lastError || 'none'),
    ...extra.map(String),
  ];
  return scrubSupport(lines.join('\n'), secretValues(config));
}
