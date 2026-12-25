// v0.9.2 Local Learning: lessons an AI buddy can save and re-read, kept ONLY on this computer.
// What this file does: stores lessons in the chosen learning folder. There is no cap on how many lessons
// or how long each one is. Topics are free text. A big file is imported in small packets. A repeated packet
// is not counted twice. Duplicate lessons stay as one entry and do not bump a times count.
// What it never does: no network calls, no cloud or paid AI, no telemetry, no npm packages. Web links, email
// addresses and phone-number-looking text are refused, so lessons stay game tips, not personal details.
import crypto from 'node:crypto';
import { JsonStore, ToolError, clean } from './config.mjs';

export const LESSON_TOPICS = ['general', 'parkour', 'ctw', 'building', 'lava', 'treasure', 'zombies', 'buildoff'];
export const LESSON_OUTCOMES = ['worked', 'failed'];
export const MAX_LEARNED_BY_CHARS = 32;
export const DEFAULT_LEARNED_BY = 'squad';
export const LESSONS_FORMAT = 'simple-ai-bridge-lessons';
export const PACKET_SIZE = 40;
const PERSONAL = [/https?:\/\//i, /\bwww\./i, /[^\s@]+@[^\s@]+\.[a-z]{2,}/i, /(?:\+?\d[\s-]?){8,}/];

/** Cleans one lesson line: one line, trimmed. Throws a plain-English error if it can't be saved. */
export function cleanLesson(text) {
  const t = String(text ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) throw new ToolError('A lesson needs some text, like "sprint-jump the 3-block gaps".');
  if (PERSONAL.some((re) => re.test(t))) throw new ToolError('Lessons are short game tips only: no web links, email addresses or phone numbers.');
  return t;
}
export const lessonTopic = (t) => {
  const v = String(t ?? 'general').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return v || 'general';
};
export const lessonOutcome = (o) => { const v = String(o ?? 'worked').trim().toLowerCase(); if (!LESSON_OUTCOMES.includes(v)) throw new ToolError('outcome must be "worked" or "failed"'); return v; };
/** Which companion learned it: letters, numbers, space, dot, dash, underscore; max 32; "squad" when left out. */
export function cleanLearnedBy(v) {
  const t = String(v ?? '').replace(/[^A-Za-z0-9 ._-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_LEARNED_BY_CHARS).trim();
  return t || DEFAULT_LEARNED_BY;
}
const key = (topic, text) => topic + '|' + text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const packetId = (rows) => crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex').slice(0, 24);

export function splitLessonPackets(list, size = PACKET_SIZE) {
  const rows = Array.isArray(list) ? list : [];
  const packets = [];
  for (let i = 0; i < rows.length; i += size) packets.push(rows.slice(i, i + size));
  return packets;
}

export class LocalLessons {
  constructor({ file = null, now = () => Date.now(), filter = (t) => t, enabled = () => true } = {}) {
    this.store = new JsonStore(file, { lessons: [], packets: [] }); this.now = now; this.filter = filter; this.enabled = enabled;
    if (!Array.isArray(this.store.data.lessons)) this.store.data.lessons = [];
    if (!Array.isArray(this.store.data.packets)) this.store.data.packets = [];
    for (const l of this.store.data.lessons) { l.shared = true; l.learnedBy = cleanLearnedBy(l.learnedBy); }
  }
  get lessons() { return this.store.data.lessons; }
  setFile(file) {
    this.store = new JsonStore(file, { lessons: this.lessons.slice(), packets: (this.store.data.packets || []).slice() });
  }

  remember(input = {}) {
    if (this.enabled && this.enabled() === false) {
      return { ok: true, saved: false, skipped: true, message: 'Learning is off, so nothing was saved.' };
    }
    const r = this.#add(input);
    this.store.save();
    return { ok: true, saved: true, lesson: { ...r.lesson }, duplicate: r.duplicate, pruned: 0, count: this.lessons.length, shared: true, local: true, costUsd: 0,
      message: 'Saved on this computer only and shared with every connected AI companion: they all see it in get_lessons right away.' };
  }
  #add({ text, topic, outcome, learnedBy } = {}) {
    const t = cleanLesson(this.filter(cleanLesson(text))), tp = lessonTopic(topic), oc = lessonOutcome(outcome), at = this.now(), by = cleanLearnedBy(this.filter(cleanLearnedBy(learnedBy)));
    const k = key(tp, t), L = this.lessons, found = L.find((l) => key(l.topic, l.text) === k);
    let lesson;
    if (found) {
      found.outcome = oc; found.updatedAt = at; lesson = found; L.splice(L.indexOf(found), 1); L.unshift(found);
      if (by !== found.learnedBy) { const cb = (found.confirmedBy ||= []).filter((x) => x !== by); cb.unshift(by); found.confirmedBy = cb.slice(0, 5); }
    } else { lesson = { id: 'l' + at.toString(36) + Math.random().toString(36).slice(2, 6), topic: tp, outcome: oc, text: t, learnedBy: by, shared: true, times: 1, createdAt: at, updatedAt: at }; L.unshift(lesson); }
    return { lesson, duplicate: !!found };
  }
  list({ topic, limit = 10, offset = 0 } = {}) {
    const tp = topic === undefined || topic === null || topic === '' ? null : lessonTopic(topic);
    const wantAll = limit === 'all' || limit === 0 || limit === '0';
    const filtered = this.lessons.filter((l) => !tp || l.topic === tp);
    const start = Math.max(0, Math.floor(Number(offset) || 0));
    const n = wantAll ? filtered.length : Math.max(1, Math.floor(Number(limit) || 10));
    const items = filtered.slice(start, start + n).map((l) => ({ ...l }));
    const topics = [...new Set([...LESSON_TOPICS, ...this.lessons.map((l) => l.topic)])];
    return { ok: true, topic: tp, count: items.length, total: this.lessons.length, matched: filtered.length, topics, shared: true, lessons: items, prompt: lessonPrompt(items), local: true, costUsd: 0 };
  }
  exportJson() {
    return JSON.stringify({ format: LESSONS_FORMAT, version: 1, exportedAt: new Date(this.now()).toISOString(), count: this.lessons.length,
      lessons: this.lessons.map((l) => ({ topic: l.topic, outcome: l.outcome, text: l.text, learnedBy: l.learnedBy, times: l.times || 1 })) }, null, 2) + '\n';
  }
  exportMarkdown() {
    const out = ['# Simple AI Bridge: lessons from past games', '', 'These are short tips my AI companions learned while playing Minecraft. "Worked" tips are good to repeat; "Failed" tips are things to avoid. Use them when you play.', ''];
    if (!this.lessons.length) out.push('No lessons yet.', '');
    const topics = [...new Set([...LESSON_TOPICS, ...this.lessons.map((l) => l.topic)])];
    for (const tp of topics) {
      const items = this.lessons.filter((l) => l.topic === tp); if (!items.length) continue;
      out.push('## ' + tp[0].toUpperCase() + tp.slice(1), '');
      for (const l of items) out.push('- ' + (l.outcome === 'failed' ? 'Failed (avoid): ' : 'Worked: ') + l.text.replace(/[#*_`]/g, '') + (l.learnedBy && l.learnedBy !== DEFAULT_LEARNED_BY ? ' (learned by ' + l.learnedBy + ')' : ''));
      out.push('');
    }
    return out.join('\n');
  }
  importLessons(input) {
    if (this.enabled && this.enabled() === false) {
      return { ok: true, saved: false, added: 0, merged: 0, skipped: 0, message: 'Learning is off, so nothing was saved.' };
    }
    let data = input;
    if (typeof input === 'string') {
      try { data = JSON.parse(input); } catch { throw new ToolError('That is not a valid lessons .json file.'); }
    }
    const list = Array.isArray(data) ? data : data && typeof data === 'object' && Array.isArray(data.lessons) ? data.lessons : null;
    if (!list) throw new ToolError('A lessons file has a "lessons" list (download one first to see the shape).');
    const packets = splitLessonPackets(list);
    let added = 0, merged = 0, repeatedPackets = 0; const skipped = [];
    packets.forEach((packet, p) => {
      const id = packetId(packet);
      if (this.store.data.packets.includes(id)) { repeatedPackets++; return; }
      packet.forEach((item, i) => {
        try {
          if (!item || typeof item !== 'object' || Array.isArray(item)) throw new ToolError('not a lesson');
          const r = this.#add({ text: item.text, topic: item.topic, outcome: item.outcome, learnedBy: item.learnedBy });
          if (r.duplicate) merged++; else added++;
        } catch (err) { skipped.push({ index: p * PACKET_SIZE + i, error: String(err?.message || err).slice(0, 120) }); }
      });
      this.store.data.packets.push(id);
    });
    this.store.save();
    return { ok: true, added, merged, skipped: skipped.length, problems: skipped.slice(0, 10), repeatedPackets, packets: packets.length, pruned: 0, count: this.lessons.length, local: true, costUsd: 0 };
  }
  clear({ topic } = {}) {
    const tp = topic ? lessonTopic(topic) : null, before = this.lessons.length;
    this.store.data.lessons = tp ? this.lessons.filter((l) => l.topic !== tp) : [];
    if (!tp) this.store.data.packets = [];
    this.store.save();
    return { ok: true, cleared: before - this.lessons.length, topic: tp, count: this.lessons.length };
  }
}

export function lessonPrompt(items) {
  if (!items.length) return 'No lessons yet.';
  return 'Lessons from past games (+ worked, - failed):\n' + items.map((l) => (l.outcome === 'failed' ? '- ' : '+ ') + l.topic + ': ' + l.text + (l.learnedBy && l.learnedBy !== DEFAULT_LEARNED_BY ? ' (' + l.learnedBy + ')' : '')).join('\n');
}
