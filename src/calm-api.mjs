// HTTP actions for the calm shell. The page calls these. The checks run on this computer.
// What this file does: saves setup, checks the parent PIN, runs the safety filter, and answers Check Setup and Live Test.
// What it never does: no telemetry, no licence server, no npm packages, no upload of the log or the PIN.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, createHash } from 'node:crypto';
import { CalmStore, cleanProfile, blocklistOf, PROFILES } from './calm-store.mjs';
import { filterText, testSafetyRules, validPin } from './calm-safety.mjs';
import { discoverLan, MINECRAFT_COMPAT } from './minecraft-lan.mjs';
import { detectLocalEngines, ollamaChat } from './local-ai.mjs';
import { listLocaleFiles, safeLocalePath } from './locales-pack.mjs';
import { ROOT } from './config.mjs';

const LANG = /^[A-Za-z0-9_-]{1,40}$/;
const GAMES = new Set(['', 'minecraft', 'roblox', 'both']);
const AIS = new Set(['', 'local', 'cloud', 'none']);

function tokenHash(token) { return createHash('sha256').update(token).digest('hex'); }

export function createCalmApi({ dataDir, now = () => Date.now(), fetchImpl = globalThis.fetch, discover = discoverLan, localesDir = path.join(ROOT, 'locales') } = {}) {
  const store = new CalmStore(path.join(dataDir, 'calm.json'), now);
  const tokens = new Map();
  const issue = () => {
    const token = randomBytes(24).toString('hex');
    tokens.set(tokenHash(token), now() + 12 * 60 * 60 * 1000);
    return token;
  };
  const authed = (token) => {
    if (!token) return false;
    const exp = tokens.get(tokenHash(String(token)));
    return typeof exp === 'number' && exp > now();
  };
  const locked = () => store.pinSet();
  const guard = (token) => !locked() || authed(token);

  function applyFamilyLocks() {
    if (store.data.safety !== 'adult') {
      store.data.toggles.pii = true;
      store.data.toggles.buddy = true;
    }
  }

  async function handle({ method, pathname, body = {}, token }) {
    const sub = pathname.replace(/^\/api\/calm\/?/, '').replace(/\/+$/, '');
    if (method === 'GET' && (sub === '' || sub === 'state')) return { status: 200, body: store.view() };
    if (method === 'GET' && sub === 'locales') {
      const files = listLocaleFiles(localesDir);
      return { status: 200, body: { ok: true, locales: files.map((f) => f.replace(/\.json$/, '')) } };
    }
    if (method === 'GET' && sub === 'log') {
      if (!guard(token)) return { status: 401, body: { ok: false, error: 'A parent PIN is required.' } };
      return { status: 200, body: { ok: true, flaggedOnly: true, entries: store.logView() } };
    }
    if (method === 'POST' && sub === 'setup') return setup(body, token);
    if (method === 'POST' && sub === 'unlock') return unlock(body);
    if (method === 'POST' && sub === 'safety') return saveSafety(body, token);
    if (method === 'POST' && sub === 'bridge') return bridge(body);
    if (method === 'POST' && sub === 'bonus') return bonus(body, token);
    if (method === 'POST' && sub === 'check') return check(body);
    if (method === 'POST' && sub === 'live') return live();
    if (method === 'POST' && sub === 'test-rules') return rules(token);
    if (method === 'POST' && sub === 'filter') return runFilter(body);
    if (method === 'POST' && sub === 'wipe-log') return wipe(token);
    return { status: 404, body: { ok: false, error: 'No such calm action.' } };
  }

  function setup(body, token) {
    if (store.pinSet() && !authed(token)) return { status: 401, body: { ok: false, error: 'A parent PIN is required to change this.' } };
    const d = store.data;
    if (typeof body.lang === 'string' && LANG.test(body.lang)) {
      const langFile = safeLocalePath(localesDir, body.lang);
      if (langFile && fs.existsSync(langFile)) d.lang = body.lang;
    }
    if (typeof body.game === 'string' && GAMES.has(body.game)) d.game = body.game;
    if (typeof body.ai === 'string' && AIS.has(body.ai)) d.ai = body.ai;
    if (body.safety === 'adult') {
      if (!validPin(body.pin) && !store.pinSet()) return { status: 400, body: { ok: false, error: 'Adult mode needs a 4-digit parent PIN.' } };
      if (store.pinSet() && !authed(token) && !store.checkPin(body.pin)) return { status: 401, body: { ok: false, error: 'A parent PIN is required.' } };
      d.safety = 'adult';
    } else if (body.safety === 'family') d.safety = 'family';
    if (typeof body.pin === 'string' && body.pin) {
      if (!validPin(body.pin)) return { status: 400, body: { ok: false, error: 'Use exactly four digits.' } };
      if (store.pinSet() && !store.checkPin(body.pin) && !authed(token)) return { status: 401, body: { ok: false, error: 'That PIN does not match.' } };
      if (!store.pinSet()) store.setPin(body.pin);
    }
    d.setupDone = true;
    applyFamilyLocks();
    store.save();
    const fresh = !token || !authed(token) ? (store.pinSet() ? issue() : null) : null;
    return { status: 200, body: { ...store.view(), token: fresh } };
  }

  function unlock(body) {
    if (!store.pinSet()) return { status: 400, body: { ok: false, error: 'Set a 4-digit PIN on the safety step first.' } };
    if (!store.checkPin(String(body.pin || ''))) return { status: 401, body: { ok: false, error: 'That PIN does not match.' } };
    return { status: 200, body: { ok: true, token: issue() } };
  }

  function saveSafety(body, token) {
    if (!guard(token)) return { status: 401, body: { ok: false, error: 'A parent PIN is required to change safety rules.' } };
    const d = store.data;
    if (body.safety === 'adult') {
      if (!store.pinSet()) return { status: 400, body: { ok: false, error: 'Adult mode needs a parent PIN.' } };
      d.safety = 'adult';
    } else if (body.safety === 'family') d.safety = 'family';
    if (typeof body.proMode === 'boolean') d.proMode = body.proMode;
    if (body.toggles && typeof body.toggles === 'object') {
      for (const k of ['pii', 'buddy', 'block']) if (typeof body.toggles[k] === 'boolean') d.toggles[k] = body.toggles[k];
    }
    if (typeof body.blockText === 'string') d.blockText = body.blockText.slice(0, 2000);
    if (body.profiles && typeof body.profiles === 'object') {
      for (const id of PROFILES) if (body.profiles[id]) d.profiles[id] = cleanProfile(body.profiles[id], d.profiles[id]);
    }
    if (body.bots && body.bots.buddy) d.bots.buddy = cleanProfile(body.bots.buddy, d.bots.buddy);
    if (typeof body.ai === 'string' && AIS.has(body.ai)) d.ai = body.ai;
    if (typeof body.model === 'string') d.model = body.model.slice(0, 80);
    applyFamilyLocks();
    store.save();
    return { status: 200, body: store.view() };
  }

  function bridge(body) {
    const on = body.action === 'start';
    if (body.action !== 'start' && body.action !== 'stop') return { status: 400, body: { ok: false, error: 'Use start or stop.' } };
    if (on && store.quietNow()) return { status: 409, body: { ok: false, error: 'Quiet hours are on. The bridge stays off for now.', quiet: true } };
    if (on && store.data.running && store.sessionOver()) return { status: 409, body: { ok: false, error: 'Play time is used up. A parent can add 15 minutes.' } };
    store.setRunning(on);
    return { status: 200, body: store.view() };
  }

  function bonus(body, token) {
    if (!store.pinSet() || !authed(token)) return { status: 401, body: { ok: false, error: 'A parent PIN is required to add time.' } };
    store.addBonus(15);
    store.addLog({ rule: 'bonus', summary: 'A parent added 15 minutes.' });
    return { status: 200, body: store.view() };
  }

  async function check() {
    const found = await detectLocalEngines({ fetchImpl });
    let lan = { found: [], timedOut: true };
    try { lan = await discover({ timeoutMs: 250 }); } catch { lan = { found: [], timedOut: true, fallback: true }; }
    const c = MINECRAFT_COMPAT;
    const summary = [
      found.found ? (found.found + ' answered on this PC.') : 'No local AI answered on this PC yet.',
      lan.found && lan.found.length ? ('A Minecraft world answered: ' + lan.found[0].motd + '.') : 'No Minecraft world answered in time.',
      c.firewall, c.versions + '.', c.realms, c.geyser, c.flight,
    ].join(' ');
    return { status: 200, body: { ok: true, summary, engines: found.engines, minecraft: { worlds: lan.found || [], timedOut: !!lan.timedOut }, compat: c } };
  }

  async function live() {
    if (!store.data.running) return { status: 409, body: { ok: false, error: 'Start the bridge first.' } };
    if (store.quietNow()) return { status: 409, body: { ok: false, error: 'Quiet hours are on.' } };
    if (store.sessionOver()) return { status: 409, body: { ok: false, error: 'Play time is used up. A parent can add 15 minutes.' } };
    const incoming = filterText('A pretend player waved hello.', { safety: store.data.safety, blocklist: blocklistOf(store.data), direction: 'in' });
    if (!incoming.ok) {
      store.addLog({ rule: incoming.flags[0] || 'filter', summary: 'Live test input was stopped.' });
      return { status: 200, body: { ok: true, summary: incoming.text, filtered: true } };
    }
    if (store.data.ai === 'none' || !store.data.ai) {
      const line = 'A pretend player waved. Shortcuts are ready. No AI was called. The cost stays at $0.';
      const out = filterText(line, { safety: store.data.safety, blocklist: blocklistOf(store.data), direction: 'out' });
      return { status: 200, body: { ok: true, summary: out.text, mode: 'none' } };
    }
    if (store.data.ai === 'local') {
      try {
        const chat = await ollamaChat({ model: store.data.model || 'llama3.2', messages: [{ role: 'user', content: 'Say hello in one short sentence.' }], fetchImpl, timeoutMs: 2500 });
        if (chat.ok) {
          const out = filterText(chat.text, { safety: store.data.safety, blocklist: blocklistOf(store.data), direction: 'out' });
          if (!out.ok) store.addLog({ rule: out.flags[0] || 'filter', summary: 'A live reply was changed by the safety filter.' });
          return { status: 200, body: { ok: true, summary: out.ok ? out.text : out.text, mode: 'local' } };
        }
      } catch { /* the engine is not required for the $0 fallback */ }
    }
    const fallback = store.data.ai === 'cloud'
      ? 'Cloud AI is chosen. Bring your own key in Advanced tools. This test did not send anything.'
      : 'No local AI answered. A pretend player waved anyway. The cost stays at $0.';
    return { status: 200, body: { ok: true, summary: fallback, mode: store.data.ai } };
  }

  function rules(token) {
    if (store.pinSet() && !authed(token)) return { status: 401, body: { ok: false, error: 'A parent PIN is required.' } };
    const report = testSafetyRules(blocklistOf(store.data));
    store.addLog({ rule: 'test', summary: report.passed + ' of ' + report.total + ' safety checks passed on this PC.' });
    return { status: 200, body: { ok: true, ...report, summary: report.passed + ' of ' + report.total + ' checks passed on this PC. Nothing was uploaded.' } };
  }

  function runFilter(body) {
    const result = filterText(String(body.text || ''), { safety: body.safety || store.data.safety, blocklist: body.blocklist || blocklistOf(store.data), direction: body.direction === 'out' ? 'out' : 'in' });
    if (result.flags.length) store.addLog({ rule: result.flags[0], summary: 'A line was ' + (result.ok ? 'changed' : 'stopped') + ' by ' + result.flags[0] + '.' });
    return { status: 200, body: { ok: true, allowed: result.ok, text: result.text, flags: result.flags } };
  }

  function wipe(token) {
    if (!guard(token)) return { status: 401, body: { ok: false, error: 'A parent PIN is required.' } };
    store.wipeLog();
    return { status: 200, body: { ok: true, entries: [] } };
  }

  return { handle, store };
}
