// Minecraft Open to LAN announcements, read on this computer only.
// What this file does: understands the short UDP note a local world sends, and listens briefly for one.
// What it never does: no telemetry, no npm packages, no connection to a public server.
import dgram from 'node:dgram';
import os from 'node:os';

export const LAN_GROUP = '224.0.2.60';
export const LAN_PORT = 4445;

/** Pull the world name and port out of a LAN announcement. Returns null when the note is not one of ours. */
export function parseLanAnnounce(buf) {
  const text = Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf ?? '');
  const motd = /\[MOTD\]([\s\S]*?)\[\/MOTD\]/.exec(text);
  const ad = /\[AD\](\d{1,5})\[\/AD\]/.exec(text);
  if (!motd || !ad) return null;
  const port = Number(ad[1]);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return null;
  const name = motd[1].replace(/\u00a7./g, '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
  return { motd: name || 'Minecraft world', port, kind: 'lan-game' };
}

function joinLan(sock) {
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const info of list || []) {
      if (info.family !== 'IPv4' && info.family !== 4) continue;
      try { sock.addMembership(LAN_GROUP, info.address); } catch { /* a VPN or virtual adapter can refuse the group */ }
    }
  }
  try { sock.addMembership(LAN_GROUP); } catch { /* listening without the group is still safe */ }
}

/** Keep listening for Open to LAN notes. A world disappears about 6 seconds after its last note. This never speaks RCON. */
export function createLanWatch({ dgramImpl = dgram, now = () => Date.now(), ttlMs = 6000 } = {}) {
  const worlds = new Map();
  let sock = null;
  const prune = () => {
    const t = now();
    for (const [key, row] of worlds) if (t - row.seen > ttlMs) worlds.delete(key);
  };
  try {
    sock = dgramImpl.createSocket({ type: 'udp4', reuseAddr: true });
    sock.on('error', () => { try { sock.close(); } catch { /* already closed */ } sock = null; });
    sock.on('message', (msg, rinfo) => {
      const parsed = parseLanAnnounce(msg);
      if (!parsed) return;
      const host = rinfo && rinfo.address ? String(rinfo.address) : '';
      worlds.set(host + ':' + parsed.port, { motd: parsed.motd, seen: now(), kind: 'lan-game' });
    });
    sock.bind(LAN_PORT, () => joinLan(sock));
    sock.unref?.();
  } catch { sock = null; }
  return {
    list() {
      prune();
      return [...worlds.values()].map((w) => ({ motd: w.motd, kind: 'lan-game' }));
    },
    close() { try { sock && sock.close(); } catch { /* already closed */ } sock = null; worlds.clear(); },
  };
}

/**
 * Listen for a short time. If nothing arrives, or this PC will not join the group, the caller gets a calm fallback.
 * timeoutMs stays small so Check Setup never sits and waits.
 */
export function discoverLan({ timeoutMs = 280, dgramImpl = dgram } = {}) {
  return new Promise((resolve) => {
    let sock = null; let done = false;
    const finish = (result) => {
      if (done) return; done = true; clearTimeout(timer);
      try { sock && sock.close(); } catch { /* already closed */ }
      resolve(result);
    };
    const timer = setTimeout(() => finish({ found: [], timedOut: true }), timeoutMs);
    timer.unref?.();
    try { sock = dgramImpl.createSocket({ type: 'udp4', reuseAddr: true }); }
    catch { return finish({ found: [], timedOut: true, fallback: true }); }
    sock.unref?.();
    const found = [];
    sock.on('error', () => finish({ found, timedOut: true, fallback: true }));
    sock.on('message', (msg, rinfo) => {
      const parsed = parseLanAnnounce(msg);
      if (!parsed) return;
      const host = rinfo && rinfo.address ? String(rinfo.address) : '';
      if (!found.some((f) => f.host === host && f.port === parsed.port)) found.push({ ...parsed, host });
    });
    try {
      sock.bind(LAN_PORT, () => {
        try { sock.addMembership(LAN_GROUP); } catch { /* listening without the group is still a valid fallback */ }
      });
    } catch { finish({ found: [], timedOut: true, fallback: true }); }
  });
}

export const MINECRAFT_COMPAT = {
  versions: 'Minecraft Java up to 1.21.11 and 26.1',
  realms: 'Realms works when you open the world to LAN from this PC.',
  geyser: 'For Geyser, chat signing needs to be ready or some players cannot talk.',
  flight: 'Set allow-flight=true if the buddy should fly.',
  firewall: 'If you use Windows and no world appears, allow javaw.exe through the firewall.',
};
