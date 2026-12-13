// "What Would Tonight Cost?" Dry-Run Spend Simulator.
// 100% pretend: no AI call, no network, no real spend. It replays an imaginary 2-hour session twice:
//   Plain AI mode  = every viewer action is an AI call on the smart model, with the full chat history re-sent each time.
//   Simple AI Bridge = Zero-Credit Instant Triggers ($0) + Two-Brain routing + 80% Eco-Mode + Hard Spend Cap -> Safe $0 Mode.
// Prices are editable ESTIMATES (config.models for Gemini; typical small/large model prices for OpenAI-style APIs).
import { ToolError, own } from './config.mjs';

export const SIM_PRESETS = {
  family_night: { label: 'Family Night', short: 'Family Night · 2 hrs', blurb: 'A couple of kids and a parent building together for 2 hours.', chat: 3, trigger: 2, smart: 0.4, bursts: 0 },
  chill_stream: { label: 'Chill Stream', short: 'Chill Stream · 2 hrs', blurb: 'A relaxed stream with a friendly chat and the odd donation.', chat: 8, trigger: 5, smart: 1, bursts: 1 },
  chaos_stream: { label: 'Chaos Stream', short: 'Chaos Stream · 100 viewers', blurb: '100 viewers spamming commands, tips and hype for 2 hours.', chat: 25, trigger: 20, smart: 6, bursts: 2 },
};
export const SIM_CAPS = [0, 0.5, 1, 2, 5];
const DURATION_MIN = 120;
// Tokens per call. Plain AI re-sends long history; the bridge sends a compact 30-second feed.
const TOK = { plain: { chat: [1800, 120], trigger: [1800, 200], smart: [3500, 800] }, bridge: { chat: [350, 120], smart: [2000, 800] } };
const OPENAI_PRICES = { fast: { in: 0.00015, out: 0.0006 }, smart: { in: 0.0025, out: 0.01 } };

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const r2 = (n) => Math.round(n * 100) / 100, r4 = (n) => Math.round(n * 10000) / 10000;
export const fmtClock = (min) => Math.floor(min / 60) + ':' + String(Math.floor(min % 60)).padStart(2, '0');
const usd = (n) => '$' + Number(n).toFixed(2);

/** Build the (deterministic) list of imaginary events: [{ t (minutes), kind: 'chat' | 'trigger' | 'smart' }] */
function makeEvents(p, presetId) {
  const rand = rng([...presetId].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7));
  const ev = []; const carry = { chat: 0, trigger: 0, smart: 0 };
  for (let m = 0; m < DURATION_MIN; m++) {
    let mult = 0.75 + rand() * 0.5; // quiet and busy minutes
    if (p.bursts >= 1 && m >= 20 && m < 30) mult *= 2.2;   // a hype moment
    if (p.bursts >= 2 && m >= 70 && m < 85) mult *= 2.5;   // a donation storm
    for (const kind of ['chat', 'trigger', 'smart']) {
      carry[kind] += p[kind] * mult; const n = Math.floor(carry[kind]); carry[kind] -= n;
      for (let i = 0; i < n; i++) ev.push({ t: m + (i + 0.5) / Math.max(1, n), kind });
    }
  }
  return ev.sort((a, b) => a.t - b.t);
}

export function simulateSpend({ preset = 'family_night', capUsd = 1, provider = 'gemini', models, ecoThreshold = 0.8 } = {}) {
  const P = own(SIM_PRESETS, preset);
  if (!P) throw new ToolError('Presets: ' + Object.keys(SIM_PRESETS).join(', '));
  if (!['gemini', 'openai'].includes(provider)) throw new ToolError('Provider must be gemini or openai.');
  const cap = Number(capUsd);
  if (!Number.isFinite(cap) || cap < 0 || cap > 100) throw new ToolError('Pick a daily cap between $0 and $100.');
  const m = models || { fast: { usdPer1kIn: 0, usdPer1kOut: 0 }, smart: { usdPer1kIn: 0.0003, usdPer1kOut: 0.0025 } };
  const price = provider === 'openai'
    ? { fast: OPENAI_PRICES.fast, smart: OPENAI_PRICES.smart }
    : { fast: { in: m.fast.usdPer1kIn, out: m.fast.usdPer1kOut }, smart: { in: m.smart.usdPer1kIn, out: m.smart.usdPer1kOut } };
  const cost = (brain, tin, tout) => (tin * price[brain].in + tout * price[brain].out) / 1000;
  const events = makeEvents(P, preset);
  const eco = Math.min(0.99, Math.max(0.1, Number(ecoThreshold) || 0.8));

  // ---- Plain AI mode: everything is a smart-model call, no cap, no routing
  const plain = { usd: 0, calls: 0, tin: 0, tout: 0 }; const plainSeries = new Float64Array(DURATION_MIN + 1); let plainCrossMin = null, pi = 0;
  const bridge = { usd: 0, aiCalls: 0, zeroCredit: 0, safeZero: 0, tin: 0, tout: 0 }; const bridgeSeries = new Float64Array(DURATION_MIN + 1); const modeAt = new Array(DURATION_MIN + 1).fill('normal');
  let ecoAtMin = null, capAtMin = null, bi = 0, curMode = 'normal';
  const freeOnly = cap <= 0; // cap of $0 = free models only, smart brain disabled (same rule as the real router)
  for (const e of events) {
    // plain
    const [pin, pout] = TOK.plain[e.kind]; const pc = cost('smart', pin, pout);
    plain.usd += pc; plain.calls++; plain.tin += pin; plain.tout += pout;
    if (plainCrossMin === null && cap > 0 && plain.usd >= cap) plainCrossMin = e.t;
    // bridge
    if (e.kind === 'trigger') { bridge.zeroCredit++; }
    else if (curMode === 'safe-zero') { bridge.safeZero++; }
    else {
      const brain = e.kind === 'smart' && !freeOnly ? 'smart' : 'fast';
      let [bin, bout] = e.kind === 'smart' ? TOK.bridge.smart : TOK.bridge.chat;
      if (curMode === 'eco') bout = Math.round(bout * 0.5); // Eco-Mode: shorter replies
      const c = cost(brain, bin, bout);
      if (cap > 0 && bridge.usd + c >= cap - 1e-12) { bridge.usd = cap; capAtMin = e.t; curMode = 'safe-zero'; bridge.safeZero++; }
      else { bridge.usd += c; bridge.aiCalls++; bridge.tin += bin; bridge.tout += bout; if (cap > 0 && curMode === 'normal' && bridge.usd >= cap * eco) { curMode = 'eco'; ecoAtMin = e.t; } }
    }
    // minute-end snapshots
    const minNow = Math.min(DURATION_MIN, Math.ceil(e.t));
    while (pi <= minNow) { plainSeries[pi] = plain.usd; pi++; }
    while (bi <= minNow) { bridgeSeries[bi] = bridge.usd; modeAt[bi] = curMode; bi++; }
  }
  while (pi <= DURATION_MIN) plainSeries[pi++] = plain.usd;
  while (bi <= DURATION_MIN) { bridgeSeries[bi] = bridge.usd; modeAt[bi] = curMode; bi++; }

  const finalBridge = cap > 0 ? Math.min(bridge.usd, cap) : bridge.usd;
  const savedUsd = Math.max(0, plain.usd - finalBridge);
  const savedPct = plain.usd > 0 ? Math.round((savedUsd / plain.usd) * 1000) / 10 : 0;
  const timeline = [];
  for (let min = 0; min <= DURATION_MIN; min += 5) timeline.push({ min, clock: fmtClock(min), plainUsd: r4(plainSeries[min]), bridgeUsd: r4(bridgeSeries[min]), bridgeMode: modeAt[min], bridgePct: cap > 0 ? Math.round(Math.min(100, (bridgeSeries[min] / cap) * 100)) : 0 });

  const steps = [{ atMin: 0, clock: '0:00', type: 'start', text: 'Stream starts. Both setups begin at $0.00.' }];
  if (plainCrossMin !== null && (capAtMin === null || plainCrossMin < capAtMin)) steps.push({ atMin: r2(plainCrossMin), clock: fmtClock(plainCrossMin), type: 'plain-over', text: 'Plain AI Mode passes your ' + usd(cap) + ' cap with nothing to stop it. It keeps spending.' });
  if (ecoAtMin !== null) steps.push({ atMin: r2(ecoAtMin), clock: fmtClock(ecoAtMin), type: 'eco', text: '80% Auto Eco-Mode kicks in at ' + usd(cap * eco) + ': replies get shorter and polling slows so the budget stretches instead of cutting out.' });
  if (capAtMin !== null) steps.push({ atMin: r2(capAtMin), clock: fmtClock(capAtMin), type: 'cap', text: 'Hard Spend Cap reached (' + usd(cap) + '). Simple AI Bridge drops into Safe $0 Mode: Zero-Credit triggers keep firing and the buddy switches to built-in witty lines. No crash, no bill.' });
  steps.push({ atMin: DURATION_MIN, clock: fmtClock(DURATION_MIN), type: 'end', text: 'Stream ends. Plain AI Mode: ' + usd(plain.usd) + '. Simple AI Bridge: ' + usd(finalBridge) + (savedPct > 0 ? ' (' + savedPct + '% saved).' : '.') });
  steps.sort((a, b) => a.atMin - b.atMin);

  const kind = P.label;
  const summary = capAtMin !== null
    ? 'Even on a ' + kind + ', your bill stops dead at ' + usd(cap) + ' and your game never crashes.'
    : cap <= 0 ? 'With a $0 cap the bridge only uses free models, so a ' + kind + ' costs ' + usd(finalBridge) + ' and every trigger still works.'
    : 'On a ' + kind + ', Simple AI Bridge would cost about ' + usd(finalBridge) + ', comfortably under your ' + usd(cap) + ' cap' + (plain.usd > cap ? ', while Plain AI Mode would blow past it at ' + usd(plain.usd) + '.' : '.');

  return {
    ok: true, simulation: true, realSpendUsd: 0, aiCallsMade: 0, preset, label: P.label, short: P.short, blurb: P.blurb, provider, capUsd: cap, durationMin: DURATION_MIN,
    plain: { totalUsd: r2(plain.usd), calls: plain.calls, tokensIn: plain.tin, tokensOut: plain.tout, crossesCapAtMin: plainCrossMin === null ? null : r2(plainCrossMin), crossesCapAtClock: plainCrossMin === null ? null : fmtClock(plainCrossMin) },
    bridge: { totalUsd: r2(finalBridge), aiCalls: bridge.aiCalls, zeroCreditCalls: bridge.zeroCredit, safeZeroReplies: bridge.safeZero, tokensIn: bridge.tin, tokensOut: bridge.tout, pctOfCap: cap > 0 ? Math.round((finalBridge / cap) * 1000) / 10 : 0,
      ecoModeAtMin: ecoAtMin === null ? null : r2(ecoAtMin), ecoModeAtClock: ecoAtMin === null ? null : fmtClock(ecoAtMin), hardCapAtMin: capAtMin === null ? null : r2(capAtMin), hardCapAtClock: capAtMin === null ? null : fmtClock(capAtMin), hardCapHit: capAtMin !== null, safeZeroActiveAfterCap: capAtMin !== null, triggersContinued: capAtMin !== null ? events.filter((e) => e.kind === 'trigger' && e.t >= capAtMin).length : bridge.zeroCredit },
    savedUsd: r2(savedUsd), savedPct, steps, timeline, summary,
    note: 'Simulation only: nothing was sent to any AI service and no money was spent. Prices are editable estimates.',
  };
}
