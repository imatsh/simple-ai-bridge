// Network guards: keep outgoing requests on safe, public https addresses (SSRF protection).
// Used before Simple AI Bridge contacts a Sabotage relay you typed in: the address must be https://, must not
// carry a password, and must not point (directly or through DNS) at this PC, your home network, link-local or
// other reserved addresses. LAN play is an explicit opt-in (sabotage.allowLocalRelay).
// What this file touches: a DNS lookup of the relay's host name, nothing else. No requests, no telemetry,
// no npm packages (Node's built-in dns module only).
import dns from 'node:dns';

const V4_PRIVATE = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
];
const v4num = (s) => { const p = s.split('.'); if (p.length !== 4 || p.some((x) => !/^\d{1,3}$/.test(x) || Number(x) > 255)) return null; return p.reduce((n, x) => n * 256 + Number(x), 0); };
function v4Private(ip) {
  const n = v4num(ip); if (n === null) return false;
  return V4_PRIVATE.some(([base, bits]) => { const b = v4num(base); const size = 2 ** (32 - bits); return n >= b && n < b + size; });
}
/** Expand an IPv6 address into its 8 numbers (handles "::" and a trailing dotted IPv4 part). null = not valid IPv6. */
export function v6groups(ip) {
  let h = String(ip || '').toLowerCase().replace(/%.*$/, '');
  const dot = /(\d+\.\d+\.\d+\.\d+)$/.exec(h);
  if (dot) { const n = v4num(dot[1]); if (n === null) return null; h = h.slice(0, -dot[1].length) + ((n >>> 16) & 0xffff).toString(16) + ':' + (n & 0xffff).toString(16); }
  if (!/^[0-9a-f:]+$/.test(h) || (h.match(/::/g) || []).length > 1) return null;
  const [l, r] = h.includes('::') ? h.split('::') : [h, null];
  const L = l ? l.split(':') : [], Rt = r ? r.split(':') : [];
  if ([...L, ...Rt].some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  const fill = r === null ? 0 : 8 - L.length - Rt.length;
  if ((r === null && L.length !== 8) || fill < 0 || (r !== null && fill < 1)) return null;
  return [...L, ...Array(fill).fill('0'), ...Rt].map((g) => parseInt(g, 16));
}
function v6Private(ip) {
  const g = v6groups(ip); if (!g) return true;                        // anything we can't read is refused
  if (g.every((x) => x === 0)) return true;                           // ::
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true; // ::1
  if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || g[5] === 0)) return true; // IPv4-mapped / -compatible: never needed for a relay
  const f = g[0];
  if ((f & 0xfe00) === 0xfc00) return true;   // fc00::/7 unique local
  if ((f & 0xffc0) === 0xfe80) return true;   // fe80::/10 link local
  if ((f & 0xffc0) === 0xfec0) return true;   // fec0::/10 old site-local
  if ((f & 0xff00) === 0xff00) return true;   // multicast
  if (f === 0x2002) return true;              // 2002::/16 6to4 (can wrap a private IPv4 address)
  if (f === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true; // 100::/64 discard
  if (f === 0x0064 && g[1] === 0xff9b) return true;                        // 64:ff9b::/96 NAT64 (+ 64:ff9b:1::/48)
  if (f === 0x2001 && g[1] === 0x0db8) return true;                        // 2001:db8::/32 documentation
  if (f === 0x2001 && g[1] === 0) return true;                             // 2001::/32 Teredo (can wrap a private IPv4 address)
  return false;
}
/** True for localhost, home-network names and any private, loopback, link-local or reserved IP address. */
export function isPrivateHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!h) return true;
  if (h === 'localhost' || /\.(localhost|local|lan|internal|home\.arpa|intranet|corp)$/.test(h)) return true;
  if (h.includes(':')) return v6Private(h);
  if (/^[\d.]+$/.test(h)) return v4num(h) === null ? true : v4Private(h);
  return false;
}
export const defaultLookup = (host) => dns.promises.lookup(host, { all: true, verbatim: true });

/**
 * Check that a URL is a public https address. Resolves the name and refuses it if ANY address is private
 * (stops DNS tricks that point a public-looking name at your router or this PC). Returns the normalised URL.
 */
export async function assertPublicHttps(raw, { lookup = defaultLookup, what = 'That address' } = {}) {
  let u; try { u = new URL(String(raw || '').trim()); } catch { throw Object.assign(new Error(what + " doesn't look like a web address."), { code: 400 }); }
  if (u.protocol !== 'https:') throw Object.assign(new Error(what + ' must start with https://'), { code: 400 });
  if (u.username || u.password) throw Object.assign(new Error(what + ' must not contain a user name or password.'), { code: 400 });
  if (isPrivateHost(u.hostname)) throw Object.assign(new Error(what + ' points at this PC or a private network, which is blocked for safety.'), { code: 400 });
  if (!/^[\d.]+$/.test(u.hostname) && !u.hostname.startsWith('[')) {
    let addrs; try { addrs = await lookup(u.hostname); } catch { throw Object.assign(new Error('Could not find ' + u.hostname + '. Check the spelling and your internet connection.'), { code: 400 }); }
    const list = (Array.isArray(addrs) ? addrs : [addrs]).map((a) => (typeof a === 'string' ? a : a?.address)).filter(Boolean);
    // Re-check every resolved address as a plain IP (never as a name), so DNS can't sneak a private address past us.
    if (!list.length || list.some((a) => !/^[\d.]+$|:/.test(a) || isPrivateHost(a))) throw Object.assign(new Error(what + ' resolves to a private network address, which is blocked for safety.'), { code: 400 });
  }
  return u.origin + u.pathname.replace(/\/+$/, '') + u.search;
}
