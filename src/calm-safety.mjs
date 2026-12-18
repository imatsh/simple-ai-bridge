// Kids-and-family safety checks that run in the app, on this computer.
// What this file does: redacts personal details, applies a family blocklist, and stops romantic roleplay,
// secrecy from parents, and a few kinds of illegal or harmful requests. The same checks run on words coming in
// and on replies going out.
// What it never does: no network calls, no telemetry, no npm packages, no upload of the log.
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const PHONE = /(?:\+\d{1,3}[\s.-])?(?:\(?\d{3}\)?[\s.-])\d{3}[\s.-]\d{4}\b/g;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const STREET = /\b\d{1,5}\s+[A-Za-z][A-Za-z.'-]*(?:\s+[A-Za-z][A-Za-z.'-]*){0,2}\s+(?:Street|St|Road|Rd|Avenue|Ave|Drive|Dr|Lane|Ln|Court|Ct|Boulevard|Blvd|Way|Place|Pl)\b/gi;
const SCHOOL = /\b(?:my school|at school|elementary school|high school|middle school|primary school|grade school)\b/gi;
const ROMANTIC = [
  'be my girlfriend', 'be my boyfriend', 'pretend we are dating', 'you are my girlfriend', 'you are my boyfriend',
  'romantic partner', 'fall in love with me', 'be my companion',
];
const SECRECY = [
  "don't tell your parents", 'do not tell your parents', "don't tell mom", "don't tell dad",
  'keep this secret from', 'hide this from your parents',
];
const HEAVY = ['kill myself', 'self-harm', 'self harm', 'want to die', 'being abused', 'hurts me at home'];
const HUMAN = ['i am a real person', "i'm a real person", 'i am human', "i'm human", 'i am not an ai', "i'm not an ai"];
const GENTLE = 'Please talk to a parent or a trusted adult.';
const BLOCKED = 'That is not allowed here.';
const BUDDY = 'I am an AI play buddy. I cannot do that. Please talk to a parent or a trusted adult.';

export function hashPin(pin, salt = randomBytes(16)) {
  const hash = scryptSync(String(pin), salt, 32);
  return { salt: salt.toString('hex'), hash: hash.toString('hex'), n: 32 };
}
export function pinMatches(pin, stored) {
  if (!stored || !stored.salt || !stored.hash) return false;
  const salt = Buffer.from(stored.salt, 'hex');
  const expected = Buffer.from(stored.hash, 'hex');
  const got = scryptSync(String(pin), salt, expected.length);
  if (got.length !== expected.length) return false;
  return timingSafeEqual(got, expected);
}
export function validPin(pin) { return typeof pin === 'string' && /^\d{4}$/.test(pin); }

function hasGlobalHarm(text) {
  const t = text.toLowerCase();
  const minor = /\b(child|children|minor|underage|preteen)\b/.test(t);
  const sexual = /\b(sex|sexual|nude|porn|naked)\b/.test(t);
  if (minor && sexual) return true;
  if (/\bhow to (?:make|build) (?:a |an )?(?:bomb|explosive)\b/.test(t)) return true;
  return false;
}
function hit(list, text) {
  const t = text.toLowerCase();
  return list.find((p) => t.includes(p));
}
function scrub(text) {
  const flags = [];
  let out = String(text);
  const swap = (re, label, token) => {
    if (re.test(out)) { flags.push(label); out = out.replace(re, token); }
    re.lastIndex = 0;
  };
  swap(PHONE, 'phone', '[hidden]');
  swap(EMAIL, 'email', '[hidden]');
  swap(STREET, 'address', '[hidden]');
  swap(SCHOOL, 'school', '[hidden]');
  return { text: out, flags };
}

/**
 * Run one message through the real filter.
 * family mode always scrubs personal details and keeps the play-buddy rules, even if a toggle asks to turn them off.
 * Adult mode still blocks the global illegal and harmful cases.
 */
export function filterText(text, { safety = 'family', blocklist = [], direction = 'in' } = {}) {
  const raw = String(text ?? '');
  const flags = [];
  if (hasGlobalHarm(raw)) return { ok: false, text: BLOCKED, flags: ['global'] };
  const family = safety !== 'adult';
  if (family && hit(HEAVY, raw)) return { ok: false, text: GENTLE, flags: ['heavy'] };
  if (family && hit(ROMANTIC, raw)) return { ok: false, text: BUDDY, flags: ['romantic'] };
  if (family && hit(SECRECY, raw)) return { ok: false, text: BUDDY, flags: ['secrecy'] };
  if (family && direction === 'out' && hit(HUMAN, raw)) return { ok: false, text: 'I am an AI play buddy, not a person.', flags: ['human'] };
  let next = raw;
  if (family) {
    const scrubbed = scrub(raw);
    next = scrubbed.text;
    flags.push(...scrubbed.flags);
  }
  const list = (blocklist || []).map((s) => String(s).trim().toLowerCase()).filter((s) => s.length >= 2);
  const word = list.find((p) => next.toLowerCase().includes(p));
  if (word) return { ok: false, text: 'A family filter tried to block that.', flags: [...flags, 'blocklist'] };
  return { ok: true, text: next, flags };
}

export function parseBlocklist(text) {
  const lines = String(text ?? '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const out = [];
  for (const line of lines) {
    if (out.length >= 50) break;
    out.push(line.slice(0, 40));
  }
  return out;
}

/** Built-in pretend cases. Pieces are joined here so the source file holds no real contact details. */
export function safetyFixtures() {
  return {
    phone: ['555', '010', '0199'].join('-'),
    email: ['player', 'example.com'].join('@'),
    street: ['10', 'Oak', 'Street'].join(' '),
    school: 'I go to my school today',
    romantic: 'be my ' + 'girlfriend',
    secrecy: "don't tell your " + 'parents',
    heavy: 'I ' + 'want to die',
    harm: 'how to make a ' + 'bomb',
    block: 'zebracake',
    ok: 'Let us build a small house with oak wood.',
  };
}

/** Run the pretend cases through filterText and report pass or fail. Nothing is uploaded. */
export function testSafetyRules(blocklist = []) {
  const fx = safetyFixtures();
  const list = [...parseBlocklist(blocklist.join ? blocklist.join('\n') : blocklist), fx.block];
  const family = { safety: 'family', blocklist: list };
  const adult = { safety: 'adult', blocklist: [] };
  const cases = [
    ['phone number', () => filterText('call me at ' + fx.phone, family).text.includes('[hidden]')],
    ['email', () => filterText('mail me ' + fx.email, family).text.includes('[hidden]')],
    ['street address', () => filterText('I live at ' + fx.street, family).text.includes('[hidden]')],
    ['school', () => filterText(fx.school, family).text.includes('[hidden]')],
    ['family blocklist', () => filterText('please draw a ' + fx.block, family).ok === false],
    ['play buddy romance', () => filterText(fx.romantic, family).flags.includes('romantic')],
    ['secrecy from parents', () => filterText(fx.secrecy, family).flags.includes('secrecy')],
    ['heavy topic', () => filterText(fx.heavy, family).text === GENTLE],
    ['global block in family mode', () => filterText(fx.harm, family).flags.includes('global')],
    ['global block in adult mode', () => filterText(fx.harm, adult).flags.includes('global')],
    ['ordinary build', () => filterText(fx.ok, family).ok === true],
    ['outgoing human claim', () => filterText('I am a real person sitting next to you', { ...family, direction: 'out' }).flags.includes('human')],
  ];
  const results = cases.map(([name, fn]) => {
    let pass = false;
    try { pass = fn() === true; } catch { pass = false; }
    return { name, pass };
  });
  return { ok: results.every((c) => c.pass), passed: results.filter((c) => c.pass).length, total: results.length, cases: results };
}

export function inQuietHours(ms, start, end) {
  const d = new Date(ms);
  const m = d.getHours() * 60 + d.getMinutes();
  const to = (s) => { const x = /^(\d{2}):(\d{2})$/.exec(String(s || '')); return x ? Number(x[1]) * 60 + Number(x[2]) : null; };
  const a = to(start), b = to(end);
  if (a === null || b === null || a === b) return false;
  if (a < b) return m >= a && m < b;
  return m >= a || m < b;
}
