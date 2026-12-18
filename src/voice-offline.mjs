// Optional voice that stays off until a parent turns it on. No voice program is required.
// What this file does: resamples 48 kHz audio to 16 kHz, trims silence, and keeps the mic closed while speech plays.
// What it never does: no install, no network, no telemetry, no npm packages. Missing voice files do not stop the app.
export const VOICE_DEFAULT = { enabled: false, pauseMs: 1100, padMs: 200, cooldownMs: 400 };

export function resample48to16(samples) {
  const src = Array.from(samples || []);
  const out = [];
  for (let i = 0; i < src.length; i += 3) out.push(src[i]);
  return out;
}

/** Keep a short pad before speech and do not send a long quiet tail. */
export function vadTrim(samples, { rate = 16000, pauseMs = 1100, padMs = 200, loud = 0.02 } = {}) {
  const src = Array.from(samples || []);
  let first = -1; let last = -1;
  for (let i = 0; i < src.length; i++) if (Math.abs(src[i]) >= loud) { if (first < 0) first = i; last = i; }
  if (first < 0) return [];
  const pad = Math.round(rate * padMs / 1000);
  const pause = Math.round(rate * pauseMs / 1000);
  const start = Math.max(0, first - pad);
  const end = Math.min(src.length, last + 1 + Math.min(pad, pause));
  return src.slice(start, end);
}

export function createMicGate({ cooldownMs = 400 } = {}) {
  return { speaking: false, ttsUntil: 0, cooldownMs };
}

export function micAllows(gate, now) {
  if (!gate) return true;
  if (gate.speaking) return false;
  if (gate.ttsUntil && now < gate.ttsUntil + gate.cooldownMs) return false;
  return true;
}

export function voiceStatus({ enabled = false, binaryPresent = false } = {}) {
  if (!enabled) return { on: false, message: 'Voice is off. A parent can turn it on later. The rest of the app still works.' };
  if (!binaryPresent) return { on: false, message: 'Voice files are not installed yet. Simple AI Bridge still works without them.' };
  return { on: true, message: 'Voice is on and stays on this PC.' };
}
