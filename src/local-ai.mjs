// Local AI engines on this PC: Ollama's own chat API, plus a quick look for LM Studio and Jan.
// What this file does: builds a native /api/chat body, reads the reply, and repairs JSON when a model adds stray commas.
// What it never does: no call to the public internet, no telemetry, no npm packages. format=json is never sent.
import { URL } from 'node:url';

export const ENGINES = [
  { id: 'ollama', url: 'http://127.0.0.1:11434/api/tags' },
  { id: 'lmstudio', url: 'http://127.0.0.1:1234/v1/models' },
  { id: 'jan', url: 'http://127.0.0.1:1337/v1/models' },
];

export function clampCtx(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return 8192;
  return Math.min(16384, Math.max(8192, Math.round(v)));
}

/** Native Ollama /api/chat body. Qwen3 gets think:false so the words land in content, not a side channel. */
export function ollamaChatBody({ model, messages, numCtx } = {}) {
  const name = String(model || 'llama3.2');
  const body = {
    model: name,
    messages: Array.isArray(messages) && messages.length ? messages : [{ role: 'user', content: 'Say hello in one short sentence.' }],
    stream: false,
    options: { num_ctx: clampCtx(numCtx) },
  };
  if (/qwen3/i.test(name)) body.think = false;
  return body;
}

export function readOllamaReply(data) {
  const msg = data && data.message ? data.message : {};
  const content = typeof msg.content === 'string' ? msg.content : '';
  if (content.trim()) return content;
  if (typeof msg.thinking === 'string' && msg.thinking.trim()) return msg.thinking;
  return '';
}

/** Pull the first JSON value out of a reply and fix a trailing comma. Returns null when nothing looks like JSON. */
export function extractJson(text) {
  const raw = String(text ?? '');
  const start = raw.search(/[\[{]/);
  if (start < 0) return null;
  const open = raw[start];
  const close = open === '{' ? '}' : ']';
  const end = raw.lastIndexOf(close);
  if (end <= start) return null;
  let slice = raw.slice(start, end + 1);
  slice = slice.replace(/,\s*([}\]])/g, '$1');
  try { return JSON.parse(slice); } catch { return null; }
}

function loopback(url) {
  try {
    const u = new URL(url);
    return u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '::1';
  } catch { return false; }
}

/** Ask each local engine once. A refused connection is a quiet "not running", not an error page. */
export async function detectLocalEngines({ fetchImpl = globalThis.fetch, timeoutMs = 280 } = {}) {
  const checks = ENGINES.map(async (engine) => {
    if (!loopback(engine.url)) return { id: engine.id, found: false };
    try {
      const res = await fetchImpl(engine.url, { signal: AbortSignal.timeout(timeoutMs) });
      return { id: engine.id, found: !!(res && res.ok) };
    } catch { return { id: engine.id, found: false }; }
  });
  const list = await Promise.all(checks);
  return { engines: list, found: list.find((e) => e.found)?.id || null };
}

export async function ollamaChat({ baseUrl = 'http://127.0.0.1:11434', model, messages, numCtx, fetchImpl = globalThis.fetch, timeoutMs = 4000 } = {}) {
  if (!loopback(baseUrl)) return { ok: false, error: 'Local AI stays on this PC.' };
  const body = ollamaChatBody({ model, messages, numCtx });
  const res = await fetchImpl(baseUrl.replace(/\/$/, '') + '/api/chat', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res || !res.ok) return { ok: false, error: 'The local AI did not answer.', status: res ? res.status : 0 };
  const data = await res.json();
  const text = readOllamaReply(data);
  return { ok: !!text.trim(), text, json: extractJson(text) };
}
