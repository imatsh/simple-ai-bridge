#!/usr/bin/env node
// Simple AI Bridge: "Connect My AI" for apps that speak MCP over stdio (Claude Desktop, Cursor, and others).
// What this file does: reads MCP JSON-RPC messages, one per line, from standard input, passes each one to the
// Simple AI Bridge that is already running on THIS computer (http://127.0.0.1:<port>/mcp), and writes the answer
// back on standard output. That is all: it is a tiny pipe between your AI app and the bridge.
// The port is SAB_PORT, else PORT, else "port" in config.json, else 3850 (the same rule as server.mjs).
// What it never does: it only ever talks to 127.0.0.1 (never the internet), sends no telemetry, stores nothing,
// installs nothing and uses no npm packages. Messages go to stdout; plain-English notes go to stderr.
// Example (Claude Desktop, claude_desktop_config.json):
//   { "mcpServers": { "simple-ai-bridge": { "command": "node", "args": ["/full/path/to/mcp-stdio.mjs"] } } }
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
function configPort() {
  try { const p = Number(JSON.parse(fs.readFileSync(path.join(HERE, 'config.json'), 'utf8')).port); return Number.isInteger(p) && p > 0 && p < 65536 ? p : null; } catch { return null; }
}
const envPort = Number(process.env.SAB_PORT || process.env.PORT || 0);
export const PORT = Number.isInteger(envPort) && envPort > 0 && envPort < 65536 ? envPort : configPort() || 3850;
export const MCP_URL = 'http://127.0.0.1:' + PORT + '/mcp';
const MAX_LINE = 8 * 1024 * 1024;

const note = (s) => process.stderr.write('[simple-ai-bridge] ' + s + '\n');
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');
const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

/** Forward one JSON-RPC message (or batch) to the local bridge. Returns the reply object, or null for notifications. */
export async function forward(msg, { fetchImpl = fetch, url = MCP_URL } = {}) {
  const id = msg && typeof msg === 'object' && !Array.isArray(msg) ? msg.id : null;
  const isNotification = msg && typeof msg === 'object' && !Array.isArray(msg) && !Object.hasOwn(msg, 'id');
  let r;
  try {
    r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(msg), signal: AbortSignal.timeout(120000) });
  } catch {
    return isNotification ? null : rpcError(id, -32000, 'Simple AI Bridge is not running on this computer (nothing answered on port ' + PORT + '). Double-click the Simple AI Bridge launcher, then try again.');
  }
  if (r.status === 202) return null;
  const text = await r.text().catch(() => '');
  try { return JSON.parse(text); } catch { return isNotification ? null : rpcError(id, -32603, 'Simple AI Bridge answered with HTTP ' + r.status + ' instead of JSON.'); }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  note('ready: passing messages to ' + MCP_URL + ' (this computer only)');
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  let chain = Promise.resolve(); // answer in order
  rl.on('line', (line) => {
    const raw = line.trim(); if (!raw) return;
    chain = chain.then(async () => {
      if (raw.length > MAX_LINE) return send(rpcError(null, -32600, 'Message too large'));
      let msg; try { msg = JSON.parse(raw); } catch { return send(rpcError(null, -32700, 'Parse error')); }
      const out = await forward(msg);
      if (out) send(out);
    }).catch((e) => note('error: ' + (e?.message || e)));
  });
  rl.on('close', () => { chain.finally(() => process.exit(0)); });
}
