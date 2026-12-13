#!/usr/bin/env node
// Launcher helper: waits until Simple AI Bridge is really listening, then (with --open) opens your browser.
// What this file does: asks http://127.0.0.1:<port>/api/status on THIS computer every half second, for up to
// 60 seconds. Only when the bridge answers does it open http://localhost:<port>/ in your default browser.
// What it never does: it never talks to the internet, sends no telemetry and installs nothing.
// Usage: node wait-for-bridge.mjs [port] --open   (no port = PORT, else "port" in config.json, else 3850: the same rule as server.mjs)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function configPort() {
  try { const p = Number(JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'config.json'), 'utf8')).port); return Number.isInteger(p) && p > 0 && p < 65536 ? p : null; } catch { return null; }
}
const rawArg = process.argv[2] && process.argv[2] !== '--open' ? process.argv[2] : '';
if (rawArg && !/^\d+$/.test(rawArg)) { console.error('  wait-for-bridge: bad port ' + rawArg); process.exit(2); }
const argPort = rawArg;
// v0.8.2: a broken PORT (like PORT=abc) is ignored, exactly like server.mjs does, so we never print localhost:abc.
const envPort = /^\d{1,5}$/.test(String(process.env.PORT || '')) && Number(process.env.PORT) > 0 && Number(process.env.PORT) < 65536 ? Number(process.env.PORT) : null;
const port = Number(argPort || envPort || configPort() || 3850);
const open = process.argv.includes('--open');
if (!Number.isInteger(port) || port < 1 || port > 65535) { console.error('  wait-for-bridge: bad port ' + process.argv[2]); process.exit(2); }
const statusUrl = 'http://127.0.0.1:' + port + '/api/status', pageUrl = 'http://localhost:' + port + '/';

function openBrowser(url) {
  const cmd = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try { const p = spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true }); p.on('error', () => console.log('  Open this address in your browser: ' + url)); p.unref(); }
  catch { console.log('  Open this address in your browser: ' + url); }
}
const deadline = Date.now() + 60000;
(async function poll() {
  try { const r = await fetch(statusUrl, { signal: AbortSignal.timeout(1500) }); if (r.ok) { if (open) openBrowser(pageUrl); process.exit(0); } } catch { /* not listening yet */ }
  if (Date.now() > deadline) { console.log('\n  Simple AI Bridge did not answer within 60 seconds. If it started, open ' + pageUrl + ' yourself.'); process.exit(1); }
  setTimeout(poll, 500);
})();
