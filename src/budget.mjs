// Two-Brain Model Router + Hard Spend Cap + 80% Auto Eco-Mode + Live Spend Meter.
// What this file does: picks the fast or smart brain for a task, estimates the cost, and refuses anything that would
// go over your daily cap. A $0 cap means exactly that: NO paid AI calls at all (fast or smart). Only a truly free
// model (a local Ollama on your own computer / home network) still runs at $0. Studio TTS voices are charged here too.
// v0.8.2 hardening: every token count and dollar amount is checked before it touches the meter. Negative numbers,
// NaN, Infinity and text like "abc" can never lower, wipe or switch off the cap; spendUsd is always a finite number >= 0.
// Real AI calls reserve their WORST-CASE cost up front (longest possible prompt + full reply), so one oversized
// prompt or image can't sneak far past what is left of the cap.
// What it never does: no network calls, no telemetry, no npm packages. Your spend is kept in data/budget.json.
// v0.8.3 hardening (second blind stress test): a provider reporting 0 / 0 usage can't make a paid call free (the
// reserved estimate stays charged); calls with no prompt are reserved at MIN_PAID_TOKENS in and out at least; a cloud
// model with a blank / $0 / broken price is billed at SAFE_DEFAULT_USD_PER_1K; a custom model override is billed at
// the higher of the fast / smart prices; a call that finishes after a meter reset still adds its real cost; the cap is
// never above MAX_CAP_USD ($100); and realSpendUsd remembers real paid spend so demo buttons can't wipe it.
import { JsonStore, ToolError, strictNumber, MAX_CAP_USD, SAFE_DEFAULT_USD_PER_1K } from './config.mjs';

/** Largest token estimate a caller (an AI over MCP, or the REST API) may send. Bigger or broken values are refused. */
export const MAX_EST_TOKENS = 200000;
/** A finite whole number from 0 to max, or null when v is missing / negative / NaN / Infinity / not a number. */
export function tokenCount(v, max = MAX_EST_TOKENS) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return null;
  return Math.min(max, Math.floor(v));
}
/** A finite dollar amount >= 0, or null. */
export function usdAmount(v, max = 1e6) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > max) return null;
  return v;
}
/** v0.8.3: a usable price (> 0, finite), or null when it is blank / $0 / negative / broken. */
/** v0.8.4 (M2/N8): usable price (> 0, finite); values >= 1000 clamp to 999 (conservative ceiling) instead of falling back to a lower default. */
export const validPrice = (v) => { const n = typeof v === 'string' ? strictNumber(v) : v; return typeof n === 'number' && Number.isFinite(n) && n >= 1e-5 ? Math.min(n, 999) : null; };
/** v0.8.3: smallest token count reserved for a paid call in each direction (stops 0 / 0 estimates from being free). */
export const MIN_PAID_TOKENS = 250;
/**
 * The cap that is really enforced. config.json is the source of truth; an older copy saved in data/settings.json
 * (v0.8.1 and earlier "Use This Cap") may only make it LOWER, never higher. Blank / broken / negative = $0.
 */
export function effectiveCap(configCap, legacyCap) {
  const c = strictNumber(configCap); const base = Number.isFinite(c) && c > 0 ? c : 0;
  const capped = Math.min(base, MAX_CAP_USD);
  if (typeof legacyCap === 'number' && Number.isFinite(legacyCap) && legacyCap >= 0) return Math.min(capped, legacyCap);
  return capped;
}

export const FAST_TASKS = new Set(['chat', 'movement', 'simple']);
export const SMART_TASKS = new Set(['build', 'strategy', 'dungeon_master']);
export const SAVED_USD_PER_ZERO_CREDIT_CALL = 0.002; // rough estimate of what an AI call would have cost

const localDate = (ms) => new Date(ms).toLocaleDateString('en-CA');

export class Budget {
  constructor(config, { file = null, now = () => Date.now() } = {}) {
    this.config = config; this.now = now;
    this.store = new JsonStore(file, { date: localDate(now()), spendUsd: 0, realSpendUsd: 0, calls: 0, tokens: 0, zeroCreditCalls: 0, byBrain: { fast: 0, smart: 0 }, denied: 0 });
    this.epoch = 0; // v0.8.3: goes up on every reset / new day, so a call that started before it is settled correctly
    this.inFlight = new Map(); // v0.8.4 (N9): tracks active paid reservations so reset() never loses worst-case cap protection
    this.#sane();
    this.#rollover();
  }
  /** A damaged budget.json (spendUsd null / NaN / negative / text) is repaired so the cap always works. */
  #sane() {
    const s = this.store.data;
    if (typeof s.spendUsd !== 'number' || !Number.isFinite(s.spendUsd) || s.spendUsd < 0) s.spendUsd = 0;
    for (const k of ['calls', 'tokens', 'zeroCreditCalls', 'denied', 'realSpendUsd']) if (typeof s[k] !== 'number' || !Number.isFinite(s[k]) || s[k] < 0) s[k] = 0;
    if (!s.byBrain || typeof s.byBrain !== 'object') s.byBrain = { fast: 0, smart: 0 };
  }
  /** Every change to spendUsd goes through here: the result is always finite and never below 0. */
  #setSpend(v) { this.s.spendUsd = typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0; }
  get s() { return this.store.data; }
  #rollover() {
    const today = localDate(this.now());
    if (this.s.date !== today) { this.epoch++; Object.assign(this.s, { date: today, spendUsd: 0, realSpendUsd: 0, calls: 0, tokens: 0, zeroCreditCalls: 0, byBrain: { fast: 0, smart: 0 }, denied: 0 }); this.store.save(); }
  }
  /** The daily cap in dollars. Blank, broken or negative values count as $0 (= no paid AI), never as "unlimited". */
  get cap() { const n = strictNumber(this.config.spendCapUsd); return Number.isFinite(n) && n > 0 ? Math.min(n, MAX_CAP_USD) : 0; } // v0.8.3: never above $100
  /**
   * v0.8.3: the prices used for a paid brain. Blank / $0 / broken prices use SAFE_DEFAULT_USD_PER_1K. When a custom
   * model override is set (ai.openai.model), whatever brain asked, it is billed at the HIGHER of the fast and smart
   * prices, so an expensive override can never be billed at the cheap fast-brain rate.
   */
  rates(brain) {
    const one = (m = {}) => ({ in: validPrice(m.usdPer1kIn) ?? SAFE_DEFAULT_USD_PER_1K.in, out: validPrice(m.usdPer1kOut) ?? SAFE_DEFAULT_USD_PER_1K.out });
    const models = this.config.models || {};
    const override = String(this.config.ai?.openai?.model || '').trim();
    // v0.8.4 (M2/N8): an ai.openai.model override (e.g. gpt-4o) never bills below SAFE_DEFAULT_USD_PER_1K.
    if (override) { const f = one(models.fast), s = one(models.smart); return { in: Math.max(f.in, s.in, SAFE_DEFAULT_USD_PER_1K.in), out: Math.max(f.out, s.out, SAFE_DEFAULT_USD_PER_1K.out), override: true }; }
    return { ...one(models[brain]), override: false };
  }
  /** v0.8.4: ecoThreshold clamped to [0.1, 0.99] so -1 or 5 can't break Eco-Mode. */
  get threshold() { const n = strictNumber(this.config.ecoThreshold); return Number.isFinite(n) ? Math.min(0.99, Math.max(0.1, n)) : 0.8; }
  get ratio() { const s = Number.isFinite(this.s.spendUsd) ? this.s.spendUsd : 0; return this.cap > 0 ? s / this.cap : 1; }
  /** Paid AI is paused: the cap is reached, or the cap is $0 (strictly blocked). */
  get hardStop() { return this.cap <= 0 || !Number.isFinite(this.s.spendUsd) || this.s.spendUsd >= this.cap - 1e-12; }
  get ecoMode() { return !this.hardStop && this.cap > 0 && this.ratio >= this.threshold - 1e-12; }

  recordZeroCredit() { this.#rollover(); this.s.zeroCreditCalls++; this.store.save(); }

  /** Decide which brain handles a task, apply eco/hard-stop rules, and record the estimated cost. */
  route(task, { estTokensIn, estTokensOut, isFree = null, worstCase = false } = {}) {
    this.#rollover();
    // Missing or broken estimates fall back to safe defaults; they can never be negative, NaN or Infinity.
    estTokensIn = tokenCount(estTokensIn) ?? 600;
    estTokensOut = tokenCount(estTokensOut) ?? undefined;
    const t = String(task || 'simple').toLowerCase();
    const known = FAST_TASKS.has(t) || SMART_TASKS.has(t);
    let brain = SMART_TASKS.has(t) ? 'smart' : 'fast';
    const notes = [];
    const freeOf = (b) => { try { return typeof isFree === 'function' && !!isFree(this.config.models[b].name); } catch { return false; } };
    if (!known) notes.push('Unknown task type "' + t.slice(0, 20) + '"; treated as simple (fast brain).');
    if (brain === 'smart' && this.hardStop && !freeOf('smart') && freeOf('fast')) { brain = 'fast'; notes.push('Paid AI is paused (cap reached or $0 cap), so the free local fast brain is used instead.'); }
    const m = this.config.models[brain];
    const free = freeOf(brain);
    const eco = this.ecoMode;
    const base = {
      task: t, brain, model: m.name, ecoMode: eco, hardStop: this.hardStop, spendUsd: this.#r(this.s.spendUsd), capUsd: this.cap, notes, free,
    };
    if (free) { // a local Ollama: really $0, so the cap does not need to stop it
      const maxTokens = Math.max(32, Math.round(Number(m.maxTokens) || 256)), outTok = Math.min(maxTokens, worstCase ? maxTokens : estTokensOut ?? Math.round(maxTokens * 0.5));
      this.s.calls++; this.s.tokens += estTokensIn + outTok; this.s.byBrain[brain]++; this.store.save();
      return { ...base, allowed: true, maxTokens, pollIntervalMs: Math.round(m.pollIntervalMs), estTokens: estTokensIn + outTok, estCostUsd: 0, reason: 'Local AI on your own computer: $0.' };
    }
    if (this.hardStop) {
      this.s.denied++; this.store.save();
      return { ...base, allowed: false, maxTokens: 0, pollIntervalMs: null, estCostUsd: 0, reason: this.cap <= 0 ? 'Your daily cap is $0, so paid AI is switched off (fast and smart). Zero-Credit Instant Triggers still work.' : 'Daily spend cap reached. AI is paused (fast and smart); Zero-Credit Instant Triggers still work.' };
    }
    const maxTokens = Math.max(32, Math.round((Number(m.maxTokens) || 256) * (eco ? 0.5 : 1)));
    const pollIntervalMs = Math.round((Number(m.pollIntervalMs) || 2000) * (eco ? 2.5 : 1));
    // worstCase (real AI calls): reserve the full reply length, not a guess, so the cap check is a true upper bound.
    // v0.8.3: a paid estimate is never below MIN_PAID_TOKENS each way (or the whole reply length if that is shorter), so
    // 0 / 0 estimates (e.g. route_ai_task with no prompt) can't be used to make calls free.
    const outTok = Math.max(Math.min(maxTokens, MIN_PAID_TOKENS), Math.min(maxTokens, worstCase ? maxTokens : estTokensOut ?? Math.round(maxTokens * 0.5)));
    estTokensIn = Math.max(MIN_PAID_TOKENS, estTokensIn);
    const rate = this.rates(brain);
    if (rate.override) notes.push('A custom model is set, so it is billed at the higher of your fast / smart prices.');
    const cost = this.#r((estTokensIn * rate.in + outTok * rate.out) / 1000); // rounded once, so a refund gives back exactly this
    const nowMs = Date.now(); let oldInFlight = 0; for (const [k, item] of this.inFlight.entries()) { if (nowMs - (item.at || 0) > 600000) { this.inFlight.delete(k); continue; } if (item.epoch !== this.epoch) oldInFlight += item.cost; }
    if (this.s.spendUsd + oldInFlight + cost > this.cap + 1e-12) {
      this.s.denied++; this.store.save();
      return { ...base, allowed: false, hardStop: false, maxTokens, pollIntervalMs, estCostUsd: this.#r(cost), reason: 'This call would push today over the spend cap. Try a cheaper (fast-brain) task.' };
    }
    this.s.calls++; this.s.tokens += estTokensIn + outTok; this.#setSpend(this.s.spendUsd + cost); this.s.byBrain[brain]++;
    this.store.save();
    const dec = { ...base, allowed: true, spendUsd: this.#r(this.s.spendUsd), maxTokens, pollIntervalMs, estTokens: estTokensIn + outTok, estCostUsd: this.#r(cost), rateIn: rate.in, rateOut: rate.out, epoch: this.epoch, ecoMode: this.ecoMode, hardStop: this.hardStop,
      reason: eco ? 'Eco-Mode: shorter replies and slower polling to stretch your budget.' : 'Normal mode.' };
    if (worstCase) this.inFlight.set(dec, { cost: this.#r(cost), epoch: this.epoch, at: Date.now() });
    return dec;
  }

  /** After a real call, swap the estimated cost for the actual cost from the provider's usage numbers. */
  // v0.8.2: usage numbers that are missing, negative, NaN or Infinity are ignored (the reserved estimate stays charged),
  // so a provider or proxy can never wipe the meter. The swap can only take back what this call itself reserved, so
  // spendUsd never drops below what it was before the call (and never below $0).
  reconcile(decision, tokensIn, tokensOut, { free = false } = {}) {
    if (!decision?.allowed) return 0;
    this.#rollover();
    const reserved = usdAmount(decision.estCostUsd) ?? 0;
    const tin = tokenCount(tokensIn, 1e9), tout = tokenCount(tokensOut, 1e9);
    const rateIn = validPrice(decision.rateIn) ?? this.rates(decision.brain).in, rateOut = validPrice(decision.rateOut) ?? this.rates(decision.brain).out;
    let actual = free ? 0 : (tin === null || tout === null) ? reserved : ((tin * rateIn) + (tout * rateOut)) / 1000; // free = local/offline reply: $0
    this.inFlight.delete(decision);
    // v0.8.4 (H1/N4): 0/0 usage keeps reserved; tiny usage (e.g. 0/1 or 1/0 tokens) is floored at MIN_PAID_TOKENS cost.
    if (!free) {
      const minOut = Math.min(decision.maxTokens || MIN_PAID_TOKENS, MIN_PAID_TOKENS);
      const minFloor = this.#r((MIN_PAID_TOKENS * rateIn + minOut * rateOut) / 1000);
      if (!(actual > 0)) actual = reserved;
      else if (actual < minFloor) actual = Math.min(reserved, minFloor);
    }
    actual = Math.min(actual, Math.max(reserved * 10, this.cap * 2, 1));
    if (decision.epoch !== undefined && decision.epoch !== this.epoch) {
      // v0.8.3 (N9): the meter was reset (or a new day started) while this call was running, so its reservation is
      // already gone. Add the call's real cost to the fresh meter instead of dropping it.
      if (!free) { this.#setSpend(this.s.spendUsd + actual); this.s.realSpendUsd = (this.s.realSpendUsd || 0) + actual; }
      this.s.calls++; this.s.byBrain[decision.brain] = (this.s.byBrain[decision.brain] || 0) + 1; this.s.tokens += (tin || 0) + (tout || 0);
      this.store.save();
      return this.#r(actual);
    }
    const before = Math.max(0, this.s.spendUsd - reserved); // the spend before this call reserved anything
    this.#setSpend(Math.max(before, this.s.spendUsd - reserved + actual));
    if (!free) this.s.realSpendUsd = (this.s.realSpendUsd || 0) + actual;
    this.s.tokens = Math.max(0, this.s.tokens - (decision.estTokens || 0) + (tin || 0) + (tout || 0));
    this.store.save();
    return this.#r(actual);
  }

  /** A call that failed never happened: give back what route() reserved for it. */
  /** v0.8.4 (H2): timeout/abort after sending keeps the reserved charge and marks it as real spend. */
  keepCharge(decision) {
    if (!decision?.allowed) return;
    this.inFlight.delete(decision);
    this.#rollover();
    const reserved = usdAmount(decision.estCostUsd) ?? 0;
    if (reserved <= 0) return;
    if (decision.epoch !== undefined && decision.epoch !== this.epoch) {
      this.#setSpend(this.s.spendUsd + reserved);
      this.s.calls++; this.s.byBrain[decision.brain] = (this.s.byBrain[decision.brain] || 0) + 1;
    }
    this.s.realSpendUsd = (this.s.realSpendUsd || 0) + reserved;
    this.store.save();
  }
  refund(decision) {
    if (!decision?.allowed) return;
    this.inFlight.delete(decision);
    this.#rollover();
    if (decision.epoch !== undefined && decision.epoch !== this.epoch) return; // v0.8.3: already wiped by a reset, nothing to give back
    this.#setSpend(this.s.spendUsd - (usdAmount(decision.estCostUsd) ?? 0)); this.s.tokens = Math.max(0, this.s.tokens - (decision.estTokens || 0));
    this.s.calls = Math.max(0, this.s.calls - 1); if (this.s.byBrain[decision.brain] > 0) this.s.byBrain[decision.brain]--;
    this.store.save();
  }

  /**
   * Charge a non-chat paid extra (Studio TTS voices). Refused, and nothing is recorded, if it would go over the cap
   * (a $0 cap refuses everything). Returns { allowed, reason? }.
   */
  charge(usd, label = 'extra') {
    this.#rollover();
    const cost = usdAmount(usd);
    if (cost === null) { this.s.denied++; this.store.save(); return { allowed: false, reason: 'That ' + label + ' price is not a valid amount, so nothing was charged.' }; }
    if (this.hardStop || this.s.spendUsd + cost > this.cap + 1e-12) { this.s.denied++; this.store.save(); return { allowed: false, reason: this.cap <= 0 ? 'Your daily cap is $0, so paid ' + label + ' is switched off.' : 'This would push today over your spend cap, so paid ' + label + ' is paused.' }; }
    this.#setSpend(this.s.spendUsd + cost); this.s.realSpendUsd = (this.s.realSpendUsd || 0) + cost; this.s.calls++; this.store.save();
    return { allowed: true, estCostUsd: this.#r(cost), epoch: this.epoch };
  }
  /** Give back a charge() whose call then failed (skipped if the meter was reset in between: nothing left to give back). */
  uncharge(usd, epoch) {
    this.#rollover(); if (epoch !== undefined && epoch !== this.epoch) return;
    const c = usdAmount(usd) ?? 0; this.#setSpend(this.s.spendUsd - c); this.s.realSpendUsd = Math.max(0, (this.s.realSpendUsd || 0) - c); this.s.calls = Math.max(0, this.s.calls - 1); this.store.save();
  }
  /** v0.8.3: real money spent today on paid AI / studio voice (not demo button spend). */
  get realSpendUsd() { this.#rollover(); return this.#r(this.s.realSpendUsd || 0); }

  /** Demo helper: add spend directly (used by the "simulate spending" buttons and tests). */
  // v0.8.2: only finite amounts are accepted (a negative demo amount lowers the meter, but never below $0).
  addSpend(usd) {
    const n = usd === undefined || usd === null ? 0 : strictNumber(usd); // "Infinity", "abc", true, [5] are refused
    if (!Number.isFinite(n) || Math.abs(n) > 1e6) throw new ToolError('usd must be a finite number of dollars (e.g. 0.25).');
    this.#rollover(); this.#setSpend(this.s.spendUsd + n); this.store.save(); return this.snapshot();
  }
  setSpendRatio(ratio) {
    const r = strictNumber(ratio);
    if (!Number.isFinite(r) || r < 0 || r > 10) throw new ToolError('ratio must be a number from 0 to 10 (1 = the whole cap).');
    this.#rollover(); this.#setSpend(r * this.cap); this.store.save(); return this.snapshot();
  }
  reset() { this.epoch++; this.store.data = { date: localDate(this.now()), spendUsd: 0, realSpendUsd: 0, calls: 0, tokens: 0, zeroCreditCalls: 0, byBrain: { fast: 0, smart: 0 }, denied: 0 }; this.store.save(); return this.snapshot(); }

  #r(n) { return Number.isFinite(n) ? Math.round(n * 1e6) / 1e6 : 0; }

  snapshot() {
    this.#rollover();
    const s = this.s;
    return {
      date: s.date, capUsd: this.cap, spendUsd: this.#r(s.spendUsd), pct: Math.round(this.ratio * 1000) / 10, ecoThresholdPct: Math.round(this.threshold * 100),
      ecoMode: this.ecoMode, hardStop: this.hardStop, calls: s.calls, tokens: s.tokens, byBrain: { ...s.byBrain }, denied: s.denied,
      zeroCreditCalls: s.zeroCreditCalls, savedUsdEstimate: this.#r(s.zeroCreditCalls * SAVED_USD_PER_ZERO_CREDIT_CALL),
      models: { fast: this.config.models.fast.name, smart: this.config.models.smart.name },
      status: this.hardStop ? 'paused' : this.ecoMode ? 'eco' : 'normal',
    };
  }
}
