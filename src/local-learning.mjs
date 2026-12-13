// $0 Local Learning (v0.9.2): short one-line lessons an AI buddy can save and re-read, kept ONLY on this computer.
// What this file does: stores up to MAX_LESSONS short lessons (MAX_LESSON_CHARS characters each) in data/lessons.json.
// Each lesson has a topic (parkour, ctw, building, lava, treasure, zombies, buildoff, general) and an outcome
// ("worked" or "failed"). Saving the same lesson again does not make a copy: it bumps the count and moves it to the
// front. When the list is full, the oldest lesson is removed automatically.
// Shared by default: there is ONE notebook for every connected AI companion (shared: true). When one AI cracks a
// trick and saves it (learnedBy says which one), every other AI gets it from get_lessons straight away, so nobody
// has to re-try from scratch.
// Why: a small local AI (for example Ollama) forgets everything between games. get_lessons hands it a tiny,
// low-token list of what worked and what failed, so it plays a bit smarter next time, for $0.
// Zero lock-in: exportJson() / exportMarkdown() give you a backup file (JSON to re-import, or a plain-English
// Markdown cheat sheet grouped by topic to paste into any free local AI), and importLessons() merges an exported JSON
// file back in with the same cleaning, topics and caps. All of it happens on this computer.
// What it never does: no network calls, no cloud or paid AI, no telemetry, no npm packages. Web links, email
// addresses and phone-number-looking text are refused, so lessons stay short game tips, not personal details.
import { JsonStore, ToolError, clean } from './config.mjs';

export const MAX_LESSONS = 50;
export const MAX_LESSON_CHARS = 160;
export const LESSON_TOPICS = ['general', 'parkour', 'ctw', 'building', 'lava', 'treasure', 'zombies', 'buildoff'];
export const LESSON_OUTCOMES = ['worked', 'failed'];
export const MAX_LEARNED_BY_CHARS = 32;
export const DEFAULT_LEARNED_BY = 'squad';
export const LESSONS_FORMAT = 'simple-ai-bridge-lessons';
export const MAX_IMPORT_BYTES = 64 * 1024;
export const MAX_IMPORT_ITEMS = 200;
const PERSONAL = [/https?:\/\//i, /\bwww\./i, /[^\s@]+@[^\s@]+\.[a-z]{2,}/i, /(?:\+?\d[\s-]?){8,}/];

/** Cleans one lesson line: one line, trimmed, at most MAX_LESSON_CHARS. Throws a plain-English error if it can't be saved. */
export function cleanLesson(text) {
  const t = String(text ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) throw new ToolError('A lesson needs some text, like "sprint-jump the 3-block gaps".');
  if (PERSONAL.some((re) => re.test(t))) throw new ToolError('Lessons are short game tips only: no web links, email addresses or phone numbers.');
  return clean(t, MAX_LESSON_CHARS);
}
export const lessonTopic = (t) => { const v = String(t ?? 'general').trim().toLowerCase(); if (!LESSON_TOPICS.includes(v)) throw new ToolError('topic must be one of: ' + LESSON_TOPICS.join(', ')); return v; };
export const lessonOutcome = (o) => { const v = String(o ?? 'worked').trim().toLowerCase(); if (!LESSON_OUTCOMES.includes(v)) throw new ToolError('outcome must be "worked" or "failed"'); return v; };
/** Which companion learned it: letters, numbers, space, dot, dash, underscore; max 32; "squad" when left out. */
export function cleanLearnedBy(v) {
  const t = String(v ?? '').replace(/[^A-Za-z0-9 ._-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_LEARNED_BY_CHARS).trim();
  return t || DEFAULT_LEARNED_BY;
}
const key = (topic, text) => topic + '|' + text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export class LocalLessons {
  constructor({ file = null, now = () => Date.now(), filter = (t) => t } = {}) {
    this.store = new JsonStore(file, { lessons: [] }); this.now = now; this.filter = filter;
    if (!Array.isArray(this.store.data.lessons)) this.store.data.lessons = [];
    for (const l of this.store.data.lessons) { l.shared = true; l.learnedBy = cleanLearnedBy(l.learnedBy); }
    this.#prune();
  }
  get lessons() { return this.store.data.lessons; }
  #prune() { const L = this.lessons; L.sort((a, b) => b.updatedAt - a.updatedAt); if (L.length > MAX_LESSONS) L.length = MAX_LESSONS; }

  /** Saves one lesson (or bumps the same lesson if it is already saved). */
  remember(input = {}) {
    const r = this.#add(input); const before = this.lessons.length; this.#prune(); const pruned = Math.max(0, before - this.lessons.length);
    this.store.save();
    return { ok: true, lesson: { ...r.lesson }, duplicate: r.duplicate, pruned, count: this.lessons.length, max: MAX_LESSONS, shared: true, local: true, costUsd: 0,
      message: 'Saved on this computer only (data/lessons.json, $0) and shared with every connected AI companion: they all see it in get_lessons right away.' };
  }
  #add({ text, topic, outcome, learnedBy } = {}) {
    const t = cleanLesson(this.filter(cleanLesson(text))), tp = lessonTopic(topic), oc = lessonOutcome(outcome), at = this.now(), by = cleanLearnedBy(this.filter(cleanLearnedBy(learnedBy)));
    const k = key(tp, t), L = this.lessons, found = L.find((l) => key(l.topic, l.text) === k);
    let lesson;
    if (found) {
      found.outcome = oc; found.times = (found.times || 1) + 1; found.updatedAt = at; lesson = found; L.splice(L.indexOf(found), 1); L.unshift(found);
      if (by !== found.learnedBy) { const cb = (found.confirmedBy ||= []).filter((x) => x !== by); cb.unshift(by); found.confirmedBy = cb.slice(0, 5); }
    } else { lesson = { id: 'l' + at.toString(36) + Math.random().toString(36).slice(2, 6), topic: tp, outcome: oc, text: t, learnedBy: by, shared: true, times: 1, createdAt: at, updatedAt: at }; L.unshift(lesson); }
    return { lesson, duplicate: !!found };
  }
  /** The newest shared lessons first (from every companion), optionally for one topic. Any AI may ask. */
  list({ topic, limit = 10 } = {}) {
    const tp = topic === undefined || topic === null || topic === '' ? null : lessonTopic(topic);
    const n = Math.max(1, Math.min(MAX_LESSONS, Math.floor(Number(limit) || 10)));
    const items = this.lessons.filter((l) => !tp || l.topic === tp).slice(0, n).map((l) => ({ ...l }));
    return { ok: true, topic: tp, count: items.length, total: this.lessons.length, max: MAX_LESSONS, shared: true, lessons: items, prompt: lessonPrompt(items), local: true, costUsd: 0 };
  }
  /** Backup file contents: every lesson as JSON (re-importable with importLessons). */
  exportJson() {
    return JSON.stringify({ format: LESSONS_FORMAT, version: 1, exportedAt: new Date(this.now()).toISOString(), count: this.lessons.length,
      lessons: this.lessons.map((l) => ({ topic: l.topic, outcome: l.outcome, text: l.text, learnedBy: l.learnedBy, times: l.times || 1 })) }, null, 2) + '\n';
  }
  /** A plain-English Markdown cheat sheet grouped by topic, ready to paste into any free local AI. */
  exportMarkdown() {
    const out = ['# Simple AI Bridge: lessons from past games', '', 'These are short tips my AI companions learned while playing Minecraft. "Worked" tips are good to repeat; "Failed" tips are things to avoid. Use them when you play.', ''];
    if (!this.lessons.length) out.push('No lessons yet.', '');
    for (const tp of LESSON_TOPICS) {
      const items = this.lessons.filter((l) => l.topic === tp); if (!items.length) continue;
      out.push('## ' + tp[0].toUpperCase() + tp.slice(1), '');
      for (const l of items) out.push('- ' + (l.outcome === 'failed' ? 'Failed (avoid): ' : 'Worked: ') + l.text.replace(/[#*_`]/g, '') + (l.learnedBy && l.learnedBy !== DEFAULT_LEARNED_BY ? ' (learned by ' + l.learnedBy + ')' : ''));
      out.push('');
    }
    return out.join('\n');
  }
  /** Merges lessons from an exported JSON file (text or object). Same cleaning and caps; bad lines are skipped, not saved. */
  importLessons(input) {
    let data = input;
    if (typeof input === 'string') {
      if (Buffer.byteLength(input) > MAX_IMPORT_BYTES) throw new ToolError('That lessons file is bigger than 64 KB.');
      try { data = JSON.parse(input); } catch { throw new ToolError('That is not a valid lessons .json file.'); }
    }
    const list = Array.isArray(data) ? data : data && typeof data === 'object' && Array.isArray(data.lessons) ? data.lessons : null;
    if (!list) throw new ToolError('A lessons file has a "lessons" list (download one first to see the shape).');
    if (list.length > MAX_IMPORT_ITEMS) throw new ToolError('Too many lessons in one file (' + MAX_IMPORT_ITEMS + ' max).');
    let added = 0, merged = 0; const skipped = [];
    list.forEach((item, i) => {
      try {
        if (!item || typeof item !== 'object' || Array.isArray(item)) throw new ToolError('not a lesson');
        const r = this.#add({ text: item.text, topic: item.topic, outcome: item.outcome, learnedBy: item.learnedBy });
        if (r.duplicate) merged++; else added++;
      } catch (err) { skipped.push({ index: i, error: String(err?.message || err).slice(0, 120) }); }
    });
    const before = this.lessons.length; this.#prune(); const pruned = Math.max(0, before - this.lessons.length);
    this.store.save();
    return { ok: true, added, merged, skipped: skipped.length, problems: skipped.slice(0, 10), pruned, count: this.lessons.length, max: MAX_LESSONS, local: true, costUsd: 0 };
  }
  /** Forgets every lesson (or just one topic). */
  clear({ topic } = {}) {
    const tp = topic ? lessonTopic(topic) : null, before = this.lessons.length;
    this.store.data.lessons = tp ? this.lessons.filter((l) => l.topic !== tp) : [];
    this.store.save();
    return { ok: true, cleared: before - this.lessons.length, topic: tp, count: this.lessons.length };
  }
}

/** A tiny, low-token block for a small local AI's prompt: one line per lesson, "+" worked, "-" failed. */
export function lessonPrompt(items) {
  if (!items.length) return 'No lessons yet.';
  return 'Lessons from past games (+ worked, - failed):\n' + items.map((l) => (l.outcome === 'failed' ? '- ' : '+ ') + l.topic + ': ' + l.text + (l.learnedBy && l.learnedBy !== DEFAULT_LEARNED_BY ? ' (' + l.learnedBy + ')' : '')).join('\n');
}
