#!/usr/bin/env node
// 5-Minute Setup Wizard & Health Check.
//   node setup.mjs           interactive wizard (writes config.json)
//   node setup.mjs --check   non-interactive diagnostics (exit code 1 if anything FAILS)
//   node setup.mjs --yes     accept all defaults (demo mode, Safe $0 Mode) and write config.json
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { pathToFileURL } from 'node:url';
import { ROOT, DEFAULTS, deepMerge, loadConfig, strictNumber, MAX_CAP_USD, SAFE_DEFAULT_USD_PER_1K } from './src/config.mjs';
import { effectiveCap, validPrice } from './src/budget.mjs';
import { RconClient } from './src/rcon.mjs';
import { envKeysSpotted, detectOllama } from './src/ai-client.mjs';
import { validateWebhookUrl } from './src/discord.mjs';

const args = new Set(process.argv.slice(2));
const results = [];
const mark = { pass: 'PASS', warn: 'WARN', fail: 'FAIL', note: 'NOTE' };
const log = (level, name, detail = '') => { results.push({ level, name, detail }); console.log('  [' + mark[level] + '] ' + name + (detail ? ' - ' + detail : '')); };

/** v0.8.3: a whole port number 1-65535 typed as plain digits, or the fallback. */
function portOr(v, fallback) { const n = strictNumber(v); return Number.isInteger(n) && n > 0 && n < 65536 ? n : fallback; }

function portFree(port, host) {
  return new Promise((resolve) => {
    const s = net.createServer(); s.once('error', () => resolve(false));
    s.listen(port, host, () => s.close(() => resolve(true)));
  });
}

export async function healthCheck({ dir = ROOT } = {}) {
  console.log('\nSimple AI Bridge: health check\n');
  const major = Number(process.versions.node.split('.')[0]);
  major >= 20 ? log('pass', 'Node.js ' + process.versions.node) : log('fail', 'Node.js ' + process.versions.node, 'need 20 or newer (https://nodejs.org)');

  let config, source, warning;
  try { ({ config, source, warning } = loadConfig({ dir })); log('pass', 'Config loaded', source); }
  catch (e) { log('fail', 'Config', e.message); return results; }
  if (warning) log('warn', 'Config is empty', warning);
  if (source.endsWith('config.example.json')) log('warn', 'Using config.example.json', 'run "npm run setup" to create your own config.json');

  for (const f of ['server.mjs', 'public/index.html', 'public/overlay.html', 'public/overlay-subtitles.html', 'public/overlay-scoreboard.html', 'src/presets.mjs', 'src/streamdeck.mjs', 'src/config-file.mjs', 'wait-for-bridge.mjs', 'src/rcon.mjs', 'src/triggers.mjs', 'src/budget.mjs', 'src/license.mjs', 'src/features.mjs', 'src/ai-client.mjs', 'src/stream-hooks.mjs', 'src/world-memory.mjs', 'src/pro-modes.mjs', 'src/tts-packs.mjs', 'src/obs.mjs', 'src/sabotage.mjs', 'src/cameraman.mjs', 'src/judge.mjs', 'src/world-packs.mjs', 'src/stage23.mjs', 'src/discord.mjs', 'src/server-doctor.mjs', 'src/net-guard.mjs', 'src/collab-smp.mjs', 'relay/cloudflare-worker.mjs']) {
    fs.existsSync(path.join(dir, f)) ? log('pass', 'File ' + f) : log('fail', 'File ' + f, 'missing');
  }

  const dataDir = process.env.DATA_DIR || path.join(dir, 'data');
  try { fs.mkdirSync(dataDir, { recursive: true }); const t = path.join(dataDir, '.write-test'); fs.writeFileSync(t, 'ok'); fs.unlinkSync(t); log('pass', 'Data folder writable', dataDir); }
  catch (e) { log('fail', 'Data folder', e.message); }

  const ec = config.ecoThreshold;
  (ec > 0 && ec < 1) ? log('pass', 'ecoThreshold ' + ec) : log('fail', 'ecoThreshold', 'must be between 0 and 1 (e.g. 0.8)');
  // v0.8.2: show the cap the server really enforces. config.json is the source of truth; a cap left in data/settings.json by
  // v0.8.1 can only lower it (the server moves it into config.json on its next start).
  let legacyCap; try { legacyCap = JSON.parse(fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8')).spendCapUsd; } catch { legacyCap = undefined; }
  const capN = strictNumber(config.spendCapUsd);
  // v0.8.3: the same strict rules as the web page: a plain number from 0 to MAX_CAP_USD. "1e308", "0x10", "1e3", true or [5] are refused.
  if (!Number.isFinite(capN) || capN < 0) log('fail', 'spendCapUsd', 'must be a plain number from 0 to ' + MAX_CAP_USD + ' (blank or broken counts as $0 = no paid AI)');
  else if (capN > MAX_CAP_USD) log('fail', 'spendCapUsd', '$' + capN + ' is above the $' + MAX_CAP_USD + ' maximum (the server only ever enforces $' + MAX_CAP_USD + '); pick 0 to ' + MAX_CAP_USD);
  else { const enforced = effectiveCap(capN, legacyCap); log('pass', 'spendCapUsd $' + enforced + ' (enforced daily cap' + (enforced !== capN ? '; an older saved cap of $' + legacyCap + ' is lower than config.json $' + capN + ' and wins until the server moves it into config.json' : ', from config.json') + ')'); }
  ['family', 'budget', 'stream'].includes(config.uiMode) ? log('pass', 'uiMode ' + config.uiMode) : log('fail', 'uiMode', 'must be family, budget or stream');
  log(config.pgSafe ? 'pass' : 'warn', 'PG / Sponsor-Safe ' + (config.pgSafe ? 'ON' : 'OFF'));
  // v0.8.3 (N8): a cloud model with a blank / $0 / broken price is billed at a safe default, and an override is billed high.
  for (const b of ['fast', 'smart']) {
    const m = config.models?.[b] || {};
    if (String(m.name || '').startsWith('ollama/')) continue; // a local Ollama is really $0
    for (const [k, d] of [['usdPer1kIn', SAFE_DEFAULT_USD_PER_1K.in], ['usdPer1kOut', SAFE_DEFAULT_USD_PER_1K.out]]) {
      if (validPrice(m[k]) === null) log('warn', 'models.' + b + '.' + k, 'is blank, $0 or broken for a cloud model, so the spend cap bills it at a safe default of $' + d + ' per 1,000 tokens. Put the real price here.');
    }
  }
  if (String(config.ai?.openai?.model || '').trim()) log('warn', 'ai.openai.model override', 'is set, so every call is billed at the higher of your fast / smart prices (check they match that model)');
  log('note', 'Hand edits', 'changes to config.json only take effect after you restart Simple AI Bridge (if it is already running)');

  if (!process.env.CHECK_SKIP_PORT) {
    (await portFree(config.port, config.host)) ? log('pass', 'Port ' + config.port + ' is free') : log('warn', 'Port ' + config.port + ' is in use', 'is the connector already running? Change "port" in config.json if not');
  }

  const ai = config.ai || {}, spotted = envKeysSpotted();
  if (ai.gemini?.apiKey) log('pass', 'AI provider', 'Gemini key set in config.json (daily cap $' + config.spendCapUsd + ')');
  else if (ai.openai?.baseUrl) log('pass', 'AI provider', 'OpenAI-compatible: ' + ai.openai.baseUrl);
  else if (ai.ollama?.enabled) log('pass', 'AI provider', 'Local Ollama ($0) at ' + (ai.ollama.baseUrl || 'http://localhost:11434'));
  else if (ai.allowEnvKeyFallback === true && spotted.length) log('pass', 'AI provider', 'using the key from your PC environment (' + spotted.join(', ') + ') because you opted in; cap $' + config.spendCapUsd);
  else log('pass', 'AI provider', 'Safe $0 Mode (No API Key): nothing is sent to any AI service; triggers, starter worlds and the offline judge all work');
  if (spotted.length && ai.allowEnvKeyFallback !== true) log('pass', 'Existing key on this PC ignored', spotted.join(', ') + ' found in your environment but NOT used (Safe $0 Mode). To use it, set "ai": { "allowEnvKeyFallback": true } in config.json');
  log(typeof globalThis.WebSocket === 'function' ? 'pass' : 'warn', 'WebSocket (Twitch chat, OBS, Discord bot)', typeof globalThis.WebSocket === 'function' ? 'built in' : 'needs Node.js 22 or newer; everything else works');
  const dc = config.discord || {};
  if (dc.webhookUrl) { try { validateWebhookUrl(dc.webhookUrl); log('pass', 'Discord webhook', 'set (free auto-posts)'); } catch (e) { log('fail', 'Discord webhook', e.message); } }
  if (dc.botToken || (dc.allowEnvToken === true && process.env.DISCORD_BOT_TOKEN)) log(Array.isArray(dc.allowedChannelIds) && dc.allowedChannelIds.length && (dc.paidRoleId || dc.allowAnyoneInChannel === true) ? 'pass' : 'warn', 'Discord bot', 'token set (hidden)' + (Array.isArray(dc.allowedChannelIds) && dc.allowedChannelIds.length ? '' : '; add allowedChannelIds') + (dc.paidRoleId || dc.allowAnyoneInChannel === true ? '' : '; add paidRoleId'));
  if (process.env.DISCORD_BOT_TOKEN && dc.allowEnvToken !== true) log('pass', 'DISCORD_BOT_TOKEN on this PC ignored', 'set "discord": { "allowEnvToken": true } to use it');
  if (config.demoMode) log('pass', 'Demo / Sandbox mode', 'no Minecraft server needed; every feature works with simulated players');
  else {
    if (!config.rcon.password || config.rcon.password === 'change-me') log('fail', 'RCON password', 'set rcon.password (same as rcon.password in server.properties)');
    try { const c = new RconClient({ ...config.rcon, timeoutMs: 2500 }); await c.connect(); const out = await c.send('list'); c.close(); log('pass', 'RCON reachable', out.slice(0, 60)); }
    catch (e) { log(config.fallbackToDemo === false ? 'fail' : 'warn', 'RCON ' + config.rcon.host + ':' + config.rcon.port, e.message + ' (see HELP.md; the bridge will start as Not connected to Minecraft and retry every 10 s until RCON is reachable)'); }
  }
  const f = results.filter((r) => r.level === 'fail').length, w = results.filter((r) => r.level === 'warn').length;
  console.log('\n' + (f ? 'RESULT: ' + f + ' problem(s) to fix.' : 'RESULT: all good' + (w ? ' (' + w + ' warning(s))' : '') + '.') + '\n');
  return results;
}

/** Answers come from the keyboard, or (when input is piped) from the lines that were piped in. */
async function makeAsker(defaults) {
  if (defaults) return { ask: async (q, d) => d, close() {} };
  if (stdin.isTTY) {
    const rl = readline.createInterface({ input: stdin, output: stdout });
    return { ask: async (q, d) => { const a = (await rl.question(q + (d !== '' && d !== undefined ? ' [' + d + ']' : '') + ': ')).trim(); return a || d; }, close: () => rl.close() };
  }
  let text = ''; for await (const chunk of stdin) text += chunk;
  const lines = text.split(/\r?\n/);
  // v0.8.2: if the piped answers run out early, stop cleanly: nothing is saved and the exit code is 1 (never a
  // half-finished config.json with a quiet "all good"). Use  node setup.mjs --yes  to accept every default.
  return { ask: async (q, d) => { stdout.write(q + (d !== '' && d !== undefined ? ' [' + d + ']' : '') + ': \n'); if (!lines.length) throw new SetupInputEnded(q); const a = lines.shift().trim(); return a || d; }, close() {} };
}

class SetupInputEnded extends Error { constructor(q) { super('The answers ran out at: "' + String(q).trim().slice(0, 60) + '"'); } }

async function wizard() {
  try { await runWizard(); }
  catch (e) {
    if (!(e instanceof SetupInputEnded)) throw e;
    console.error('\nSetup stopped: ' + e.message + '.\nNothing was saved. Run  node setup.mjs  in a terminal to answer the questions, or  node setup.mjs --yes  to accept all the safe defaults.\n');
    process.exit(1);
  }
}

async function runWizard() {
  const defaults = args.has('--yes');
  const { ask, close } = await makeAsker(defaults);
  console.log('\nWelcome to Simple AI Bridge! This takes about 5 minutes. Press Enter to accept [defaults].\n');
  console.log('You start in Safe $0 Mode: no AI key needed, nothing is sent to any AI service, and nothing can cost money.\n');
  const existing = process.env.CONNECTOR_CONFIG || path.join(ROOT, 'config.json');
  let old = {};
  if (fs.existsSync(existing)) {
    try { old = JSON.parse(fs.readFileSync(existing, 'utf8')); if (!old || typeof old !== 'object' || Array.isArray(old)) throw new Error('not an object'); }
    catch { old = {}; try { fs.copyFileSync(existing, existing + '.bak'); } catch { /* ignore */ } console.log('Note: your old config.json could not be read, so a fresh one will be saved (the old one was kept as config.json.bak).\n'); }
  }
  const base = deepMerge(DEFAULTS, old);
  const whereAns = (await ask("1/7  Where's your Minecraft world? On this PC, or rented online like Apex / Shockbyte / Bisect / PebbleHost? [demo / pc / online]  (demo = try it with no server first)", base.demoMode ? 'demo' : 'pc')).toLowerCase();
  const where = /^(o|r)/.test(whereAns) ? 'online' : /^(p|l|t|this|n|h)/.test(whereAns) ? 'pc' : 'demo'; // "home" = this PC
  const demo = where === 'demo';
  if (demo) console.log('2/7  Server address: skipped (demo mode needs no Minecraft server; run setup again later to connect one).');
  const cfg = { ...base, demoMode: demo, rcon: { ...base.rcon }, ai: { ...base.ai, gemini: { ...base.ai.gemini }, ollama: { ...base.ai.ollama } }, discord: { ...(base.discord || {}) } };
  if (where === 'pc') {
    console.log('\nOn this PC: in your server folder open server.properties and set enable-rcon=true, rcon.port=25575 and rcon.password=<something long>, then restart.');
    console.log('Tip: the web page has a "Check My Server" button that can do this for you (it saves a backup first).');
    cfg.rcon.host = await ask('2/7  Server address', base.rcon.host || '127.0.0.1');
    cfg.rcon.port = portOr(await ask('     RCON port', base.rcon.port), base.rcon.port);
    cfg.rcon.password = (await ask('     RCON password (stored only in config.json on this computer' + (base.rcon.password ? '; Enter = keep the saved one' : '') + ')', '')) || base.rcon.password || '';
  } else if (where === 'online') {
    console.log('\nRented server: in your host\'s web panel open Files → server.properties, set enable-rcon=true and a long rcon.password,');
    console.log('note the rcon.port (some hosts give you a special one), then restart the server from the panel.');
    cfg.rcon.host = await ask('2/7  Server address from your host\'s panel (just the IP or name, no :port)', base.rcon.host === '127.0.0.1' ? '' : base.rcon.host);
    cfg.rcon.port = portOr(await ask('     RCON port (from your host\'s panel)', base.rcon.port), base.rcon.port);
    cfg.rcon.password = (await ask('     RCON password (stored only in config.json on this computer' + (base.rcon.password ? '; Enter = keep the saved one' : '') + ')', '')) || base.rcon.password || '';
  }
  cfg.botNames = (await ask('3/7  Your AI bot account names (comma separated, so they are not counted as players)', base.botNames.join(','))).split(',').map((x) => x.trim()).filter(Boolean);
  const mode = (await ask('4/7  Starting mode: family / budget / stream', base.uiMode)).toLowerCase();
  cfg.uiMode = ['family', 'budget', 'stream'].includes(mode) ? mode : base.uiMode;
  // v0.8.3 (N3): strict number, $0 to $100 (same as the web page). "1e308", "0x10", "1e3" or "abc" are refused.
  const capAns = await ask('5/7  Daily AI spend cap in USD, 0 to ' + MAX_CAP_USD + ' (0 = free models only)', base.spendCapUsd);
  const cap = strictNumber(capAns);
  if (Number.isFinite(cap) && cap >= 0 && cap <= MAX_CAP_USD) cfg.spendCapUsd = cap;
  else { const keep = Math.min(Math.max(0, Number.isFinite(strictNumber(base.spendCapUsd)) ? strictNumber(base.spendCapUsd) : 0), MAX_CAP_USD); cfg.spendCapUsd = keep; console.log('     "' + String(capAns).slice(0, 20) + '" is not a plain number from 0 to ' + MAX_CAP_USD + ', so the cap stays $' + keep + '.'); }
  cfg.pgSafe = (await ask('6/7  Keep PG / Sponsor-Safe mode on? y/n', base.pgSafe ? 'y' : 'n')).toLowerCase().startsWith('y');

  console.log('\n7/7  AI brain (optional). The default is Safe $0 Mode, which needs nothing.');
  const spotted = envKeysSpotted();
  if (spotted.length) {
    const a = (await ask('We spotted an existing key on your PC (' + spotted.join(', ') + ') — stay in Safe $0 Mode (default) or opt in to use it? [stay/use]', 'stay')).toLowerCase();
    cfg.ai.allowEnvKeyFallback = /^(u|o|y)/.test(a);
    console.log(cfg.ai.allowEnvKeyFallback ? '     OK: that key will be used, always within your $' + cfg.spendCapUsd + ' daily cap.' : '     OK: staying in Safe $0 Mode. That key will not be read.');
  }
  if ((await ask('     Look for a free local Ollama on this PC? y/n', 'n')).toLowerCase().startsWith('y')) {
    const d = await detectOllama({ baseUrl: process.env.OLLAMA_HOST });
    if (d.found) {
      console.log('     Found Ollama at ' + d.baseUrl + (d.models.length ? ' with: ' + d.models.slice(0, 5).join(', ') : ' (no models downloaded yet)'));
      if ((await ask('     Use it? Free, runs on your own PC. y/n', 'y')).toLowerCase().startsWith('y')) cfg.ai.ollama = { ...cfg.ai.ollama, enabled: true, baseUrl: d.baseUrl, model: d.models[0] || '' };
    } else console.log('     ' + (d.error || 'Ollama not found.') + ' You can try again later from the web page.');
  }
  const key = (await ask('     Paste a Gemini API key (optional, Enter = ' + (base.ai?.gemini?.apiKey ? 'keep the saved one' : 'stay in Safe $0 Mode') + '). It stays in config.json on this computer only', '')).trim();
  if (key) cfg.ai.gemini.apiKey = key;
  const hook = (await ask('     Discord webhook URL for free recap / scorecard posts (optional, Enter = skip)', '')).trim();
  if (hook) { try { cfg.discord.webhookUrl = validateWebhookUrl(hook).url; console.log('     OK: Discord posts are on.'); } catch (e) { console.log('     Skipped: ' + e.message); } }
  close();
  try { fs.mkdirSync(path.dirname(existing), { recursive: true }); fs.writeFileSync(existing, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 }); try { fs.chmodSync(existing, 0o600); } catch { /* Windows */ } }
  catch (e) { console.error('\nCould not save ' + existing + ': ' + e.message); process.exit(1); }
  console.log('\nSaved ' + existing);
  await healthCheck();
  console.log('Next: double-click 01 - DOUBLE CLICK TO START.bat on Windows (or run  node server.mjs ) then open http://localhost:' + cfg.port + '/\n');
}

const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  if (args.has('--check')) { const r = await healthCheck(); process.exit(r.some((x) => x.level === 'fail') ? 1 : 0); }
  else await wizard();
}
