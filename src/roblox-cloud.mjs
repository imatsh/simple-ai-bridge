// Roblox Open Cloud transport for wake-ups and commands, used only with a key you save on this PC.
// What this file does: splits a payload so each message stays within 1 KiB, queues chunks with a short TTL,
// and waits longer after each HTTP 429.
// What it never does: no telemetry, no npm packages, no call at all unless you pass a key and a send function.
import { randomBytes } from 'node:crypto';

export const MESSAGE_CAP = 1024;
export const TOPICS = { wake: 'sab-wake', command: 'sab-cmd' };
export const QUEUE_TTL_SEC = 120;

export function backoffMs(attempt) {
  const n = Math.max(0, Number(attempt) || 0);
  return Math.min(8000, 200 * (2 ** n));
}

function envelope(id, index, total, body) {
  return JSON.stringify({ id, i: index, n: total, b: body });
}

/** Split a JSON value into messages that each stay at or under MESSAGE_CAP bytes. */
export function chunkPayload(value, cap = MESSAGE_CAP) {
  const json = typeof value === 'string' ? value : JSON.stringify(value);
  const id = randomBytes(4).toString('hex');
  const chunks = [];
  let offset = 0;
  const totalGuess = Math.max(1, Math.ceil(Buffer.byteLength(json) / Math.max(32, cap - 80)));
  while (offset < json.length) {
    let size = Math.min(json.length - offset, 200);
    let piece = '';
    let packed = '';
    while (size > 0) {
      piece = json.slice(offset, offset + size);
      packed = envelope(id, chunks.length, totalGuess, piece);
      if (Buffer.byteLength(packed) <= cap) break;
      size = Math.floor(size * 0.7);
    }
    if (!piece) throw new Error('A Roblox message could not be made small enough.');
    chunks.push(packed);
    offset += piece.length;
  }
  const fixed = chunks.map((packed, i) => {
    const obj = JSON.parse(packed);
    obj.n = chunks.length; obj.i = i;
    const again = JSON.stringify(obj);
    if (Buffer.byteLength(again) > cap) throw new Error('A Roblox message is over 1 KiB.');
    return again;
  });
  return { id, ttlSec: QUEUE_TTL_SEC, topic: TOPICS.command, chunks: fixed };
}

export function joinChunks(chunks) {
  const parts = chunks.map((c) => JSON.parse(c)).sort((a, b) => a.i - b.i);
  return parts.map((p) => p.b).join('');
}

/**
 * Send one body. When the sender answers 429, wait backoffMs and try again.
 * sleep is injectable so tests do not really wait.
 */
export async function publishWithBackoff(send, body, { maxAttempts = 5, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  let last = { status: 0, ok: false };
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    last = await send(body);
    if (!last || last.status !== 429) return last;
    if (attempt < maxAttempts - 1) await sleep(backoffMs(attempt));
  }
  return last;
}

export function queueRecord(chunked) {
  return { id: chunked.id, ttlSec: chunked.ttlSec, topic: chunked.topic, count: chunked.chunks.length };
}
