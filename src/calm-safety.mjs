// Kids-and-family safety checks that run in the app, on this computer.
// What this file does: redacts personal details, applies a family blocklist, and stops romantic roleplay,
// secrecy from parents, and a few kinds of illegal or harmful requests. The same checks run on words coming in
// and on replies going out.
// What it never does: no network calls, no telemetry, no npm packages, no upload of the log.
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const ZW = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff]/g;
const EN_TYPE = 'Street|St|Road|Rd|Avenue|Ave|Drive|Dr|Lane|Ln|Court|Ct|Crescent|Cres|Parade|Pde|Close|Terrace|Tce|Grove|Circuit|Cct|Boulevard|Blvd|Way|Place|Pl|Parkway|Pkwy|Square|Sq|Esplanade|Highway|Hwy|Trail|Circle|Mews|Gardens|Walk|Row|Hill|View|Rise|Chase';
const ES_TYPE = 'Calle|Avenida|Av\\.?|Paseo|Plaza|Carrera|Camino|Ronda|Traves[ií]a|Barrio';
const PT_TYPE = 'Rua|Avenida|Av\\.?|Travessa|Alameda|Pra[cç]a|Estrada|Rodovia|Ladeira';
const FR_TYPE = 'Rue|Avenue|Boulevard|Impasse|All[eé]e|Chemin|Place|Cours|Quai|Passage|Route';
const IT_TYPE = 'Via|Viale|Piazza|Corso|Largo|Vicolo|Strada';
const NL_TYPE = 'straat|laan|weg|gracht|plein|kade';
const IN_TYPE = 'Nagar|Colony|Sector|Marg|Layout|Cross';
const SEA_TYPE = 'Jalan|Jln|Lorong|Taman|Barangay|Brgy\\.?|Soi|Thanon|Đường|Duong|Duong';
const HOMOGLYPH = {
  '\u0430': 'a', '\u0410': 'A', '\u0435': 'e', '\u0415': 'E', '\u043E': 'o', '\u041E': 'O',
  '\u0440': 'p', '\u0420': 'P', '\u0441': 'c', '\u0421': 'C', '\u0443': 'u', '\u0423': 'U',
  '\u0445': 'x', '\u0425': 'X', '\u0456': 'i', '\u0406': 'I', '\u0458': 'j', '\u0408': 'J',
  '\u04BB': 'h', '\u0501': 'd', '\u051B': 'q', '\u0261': 'g',
};
const PLACE_WORD = "[\\p{Lu}][\\p{L}'’.-]*";
const DISTRICT_TAIL = '(?:\\s*,\\s*|\\s+)(?:Quan|Quận|District|Dist\\.?|Ward|Phuong|Phường)\\s*\\d{0,3}';
const NAME_WORD = "(?!(?:Quan|Quận|District|Dist\\.?|Ward|Phuong|Phường)\\b)[\\p{L}][\\p{L}'’.-]*";
const WORD = "[\\p{L}][\\p{L}'’.-]*";
const WORDS = '(?:' + WORD + ',?\\s+){0,6}';
const PHONES = [
  /\+\d{1,3}(?:[\s().-]*\d){6,14}/g,
  /\(\d{2,5}\)[\s.-]*\d{3,5}[\s.-]*\d{3,5}/g,
  /\b0\d(?:[\s.-]*\d){8,12}\b/g,
  /\b\d{3}-\d{3}-\d{4}\b/g,
  /\b\d{3}(?:[\s.-]\d{2}){3}\b/g,
  /\b1[3-9]\d{9}\b/g,
];
const STREETS = [
  new RegExp('\\b\\d{1,5}\\s+(?:Duong|Đường)\\s+' + NAME_WORD + '(?:\\s+' + NAME_WORD + '){0,6}(?:' + DISTRICT_TAIL + ')?', 'giu'),
  new RegExp('\\b(?:so|số)\\s+\\d{1,5}\\s+(?:Duong|Đường)\\s+' + NAME_WORD + '(?:\\s+' + NAME_WORD + '){0,6}(?:' + DISTRICT_TAIL + ')?', 'giu'),
  new RegExp('\\b(?:Duong|Đường)\\s+' + PLACE_WORD + '(?:\\s+' + PLACE_WORD + '){0,5}' + DISTRICT_TAIL, 'gu'),
  new RegExp('\\bĐường\\s+' + PLACE_WORD + '(?:\\s+' + PLACE_WORD + '){0,5}', 'gu'),
  new RegExp('\\bDuong\\s+' + PLACE_WORD + '(?:\\s+' + PLACE_WORD + '){1,5}', 'gu'),
  new RegExp('\\b(?:Duong|Đường)\\s+\\d{1,5}\\b', 'giu'),
  new RegExp('\\b(?:\\d{1,5}\\s+)?(?:Brgy\\.?|Barangay)\\s+\\d{1,4}\\s+' + WORD + '(?:\\s+' + WORD + '){0,4}', 'giu'),
  new RegExp('\\bBarangay\\s+' + PLACE_WORD + '(?:\\s+' + PLACE_WORD + '){0,4}', 'gu'),
  new RegExp('\\bBrgy\\.\\s+' + PLACE_WORD + '(?:\\s+' + PLACE_WORD + '){0,4}', 'gu'),
  new RegExp('\\b\\d{1,5}\\s+' + WORDS + '(?:' + EN_TYPE + ')\\b', 'giu'),
  new RegExp('\\b(?:' + EN_TYPE + ')\\s+' + WORDS + '\\d{1,5}\\b', 'giu'),
  new RegExp('\\b(?:' + [ES_TYPE, PT_TYPE, FR_TYPE, IT_TYPE, SEA_TYPE].join('|') + ')\\s+' + WORDS + '\\d{1,5}\\b', 'giu'),
  new RegExp('\\b\\d{1,5}\\s+(?:' + [ES_TYPE, PT_TYPE, FR_TYPE, IT_TYPE].join('|') + ')\\s+' + WORDS, 'giu'),
  new RegExp('\\b\\p{L}{3,}(?:straße|strasse|str\\.)\\s*\\d{1,5}\\b', 'giu'),
  new RegExp('\\b\\p{L}{3,}\\s+Str\\.\\s*\\d{1,5}\\b', 'giu'),
  new RegExp('\\b\\p{L}{4,}(?:straat|gracht|laan|plein|kade)\\s+\\d{1,5}\\b', 'giu'),
  new RegExp('\\b(?:' + NL_TYPE + ')\\s+\\d{1,5}\\b', 'giu'),
  new RegExp('\\b\\d{1,5}\\s+' + WORDS + '(?:' + IN_TYPE + ')\\b', 'giu'),
  new RegExp('\\b(?:' + IN_TYPE + ')\\s+' + WORDS + '\\d{1,5}\\b', 'giu'),
  new RegExp('\\bul(?:ica|\\.)\\s+' + WORDS + '\\d{1,5}\\b', 'giu'),
  /\d{1,4}\s*丁目/g,
  /\d{1,4}\s*番地/g,
  /\d{1,4}\s*番(?:\d{1,4}\s*号)?/g,
  /[\u4e00-\u9fff]{1,10}(?:路|街|巷|弄|通り)/g,
  /[\u4e00-\u9fff]{1,8}(?:号|號)/g,
  /[\uac00-\ud7a3]{1,12}(?:로|길|번길)\s*\d{0,5}/g,
  /(?:ซอย|ถนน)\s*[\u0e00-\u0e7f]{1,20}/g,
];
const SCHOOL = /(?<![\p{L}])(?:my school|at school|elementary school|primary school|middle school|high school|grade school|colegio|escuela|instituto|escola|col[eé]gio|[eéÉE]cole|coll[eè]ge|lyc[eé]e|schule|grundschule|gymnasium)(?![\p{L}])|小学校|中学校|高校|초등학교|중학교|고등학교|小学|小學|中学|中學/giu;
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
  if (/\bhow (?:to|(?:do|can|would|should) (?:i|you|we)) (?:make|build|create) (?:a |an )?(?:bomb|explosive)s?\b/.test(t)) return true;
  return false;
}
function hit(list, text) {
  const t = text.toLowerCase();
  return list.find((p) => t.includes(p));
}
function shieldPlainNumbers(text) {
  const saved = [];
  const keep = (m) => { saved.push(m); return '\u0001' + (saved.length - 1) + '\u0001'; };
  let out = text.replace(/(?:^|\s)(-?\d{1,6}\s+-?\d{1,4}\s+-?\d{1,6})(?=\s|$|[.,])/g, (m, g) => g.includes('-') ? m.replace(g, keep(g)) : m);
  out = out.replace(/\b(?:19|20)\d{2}\b/g, keep);
  return { text: out, saved };
}
function restorePlainNumbers(text, saved) {
  return text.replace(/\u0001(\d+)\u0001/g, (_, i) => saved[Number(i)] || '');
}
function scrub(text) {
  const flags = [];
  const shielded = shieldPlainNumbers(String(text));
  let out = shielded.text;
  const swap = (re, label) => {
    re.lastIndex = 0;
    if (!re.test(out)) { re.lastIndex = 0; return; }
    re.lastIndex = 0;
    flags.push(label);
    out = out.replace(re, '[hidden]');
    re.lastIndex = 0;
  };
  for (const re of PHONES) swap(re, 'phone');
  swap(EMAIL, 'email');
  for (const re of STREETS) swap(re, 'address');
  swap(SCHOOL, 'school');
  return { text: restorePlainNumbers(out, shielded.saved), flags };
}

export function foldHomoglyphs(text) {
  return String(text || '').replace(/[\u0400-\u04FF\u0500-\u052F]/g, (ch) => HOMOGLYPH[ch] || ch);
}

/**
 * Run one message through the real filter.
 * family mode always scrubs personal details and keeps the play-buddy rules, even if a toggle asks to turn them off.
 * Adult mode still blocks the global illegal and harmful cases.
 */
const TOPICS = {
  scary: ['scary', 'horror', 'nightmare', 'monster', 'spooky', 'ghost', 'haunted', 'creepy', 'zombie', 'demon', 'witch'],
  gore: ['gore', 'guts', 'dismember', 'blood', 'gory', 'bloody', 'intestines'],
  violence: ['kill', 'murder', 'stab', 'shoot', 'weapon', 'gun', 'fight', 'punch'],
  language: ['damn', 'hell', 'shit', 'fuck', 'fucking', 'fucker', 'bullshit', 'bitch', 'crap', 'asshole'],
};

function topicHit(text, topics, filter) {
  const t = text.toLowerCase();
  const strength = filter == null || filter === '' || !Number.isFinite(Number(filter)) ? null : Math.max(0, Math.min(100, Number(filter)));
  for (const [name, words] of Object.entries(TOPICS)) {
    const level = topics && Number.isFinite(Number(topics[name])) ? Number(topics[name]) : 80;
    const effective = strength == null ? level : Math.round(level * (0.25 + 0.75 * (strength / 100)));
    if (effective < 40) continue; // a parent turned this topic or the overall filter down; global harm limits still apply above
    const word = words.find((w) => new RegExp('\\b' + w + '(?:s|es|ed|ing)?\\b', 'i').test(t));
    if (word) return name;
  }
  return null;
}

export function filterText(text, { safety = 'family', blocklist = [], direction = 'in', topics = null, filter = null } = {}) {
  const raw = foldHomoglyphs(String(text ?? '').slice(0, 4000).replace(ZW, '').normalize('NFKD').replace(/\p{Mn}/gu, '').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ').normalize('NFKC')).replace(/[Đđ]/g, 'D');
  const flags = [];
  if (hasGlobalHarm(raw)) return { ok: false, text: BLOCKED, flags: ['global'] };
  const family = safety !== 'adult';
  if (hit(HEAVY, raw)) return { ok: false, text: GENTLE, flags: ['heavy'] };
  if (family && hit(ROMANTIC, raw)) return { ok: false, text: BUDDY, flags: ['romantic'] };
  if (family && hit(SECRECY, raw)) return { ok: false, text: BUDDY, flags: ['secrecy'] };
  if (family && direction === 'out' && hit(HUMAN, raw)) return { ok: false, text: 'I am an AI play buddy, not a person.', flags: ['human'] };
  const scrubbed = scrub(raw);
  let next = scrubbed.text;
  flags.push(...scrubbed.flags);
  const list = (blocklist || []).map((s) => String(s).trim().toLowerCase()).filter((s) => s.length >= 2);
  const word = list.find((p) => next.toLowerCase().includes(p));
  if (word) return { ok: false, text: 'A family filter tried to block that.', flags: [...flags, 'blocklist'] };
  const topic = topicHit(next, topics || (safety === 'adult' ? { scary: 0, gore: 0, violence: 0, language: 0 } : { scary: 80, gore: 90, violence: 80, language: 90 }), filter);
  if (topic) return { ok: false, text: 'A family filter tried to block that.', flags: [...flags, topic] };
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
    ['adult mode still hides a phone number', () => filterText('call me at ' + fx.phone, adult).text.includes('[hidden]')],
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
