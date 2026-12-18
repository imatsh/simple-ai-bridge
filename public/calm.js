// Calm v1 shell: 3-step setup, home, and the parent screen.
// What this file does: fills the page from locales/*.json and keeps choices in this browser tab.
// What it never does: no outside network calls, no telemetry, no pop-up windows.
const app = document.getElementById('app');
const cache = {};
let L = null;

function defaults() {
  return {
    lang: 'en', step: 1, game: '', ai: '', safety: 'family',
    pin: '', pinDraft: '', parentPinDraft: '', parentUnlocked: false, running: false, proMode: false,
    toggles: { pii: true, buddy: true, block: false }, blockText: '',
    profiles: {
      young: { filter: 80, start: '19:00', end: '07:00' },
      older: { filter: 55, start: '21:00', end: '07:00' },
      guest: { filter: 70, start: '20:00', end: '07:00' },
    },
    notice: '', checkNote: '', homeNotice: '', testResult: false, minutes: 45, setupDone: false,
  };
}
let state = defaults();
try {
  const saved = JSON.parse(sessionStorage.getItem('sab-calm-v1') || 'null');
  if (saved && typeof saved === 'object') {
    const base = defaults();
    state = { ...base, ...saved, toggles: { ...base.toggles, ...(saved.toggles || {}) }, profiles: { ...base.profiles, ...(saved.profiles || {}) } };
    for (const id of ['young', 'older', 'guest']) state.profiles[id] = { ...base.profiles[id], ...(saved.profiles && saved.profiles[id] || {}) };
  }
} catch { /* a blocked tab store just starts fresh */ }
if (!['en', 'es', 'pt-BR'].includes(state.lang)) state.lang = 'en';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function icon(name) {
  const d = {
    next: '<path d="M5 12h14"/><path d="M13 6l6 6-6 6"/>',
    back: '<path d="M19 12H5"/><path d="M11 18l-6-6 6-6"/>',
    check: '<path d="M5 12.5l4.2 4.2L19 7.5"/>',
    play: '<path d="M8 6l10 6-10 6V6z"/>',
    stop: '<rect x="7" y="7" width="10" height="10" rx="1.5"/>',
    parent: '<path d="M12 3.5l7 3v5.2c0 4-2.7 6.9-7 8.3-4.3-1.4-7-4.3-7-8.3V6.5l7-3z"/>',
    search: '<circle cx="11" cy="11" r="6"/><path d="M15.5 15.5L20 20"/>',
    flask: '<path d="M9 3h6"/><path d="M10 3v5.5L6 19a2 2 0 0 0 1.8 3h8.4A2 2 0 0 0 18 19l-4-10.5V3"/>',
    clock: '<circle cx="12" cy="12" r="8"/><path d="M12 8v5l3 2"/>',
  };
  return `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${d[name] || ''}</svg>`;
}
function btn(cls, action, glyph, label) {
  return `<button type="button" class="btn ${cls}" data-action="${action}">${icon(glyph)}<span>${esc(label)}</span></button>`;
}
function choice(action, value, title, hint, selected) {
  return `<button type="button" class="choice" data-action="${action}" data-value="${esc(value)}" aria-pressed="${selected ? 'true' : 'false'}">
    <span class="choice-copy"><span class="choice-title">${esc(title)}</span>${hint ? `<span class="choice-hint">${esc(hint)}</span>` : ''}</span>
    ${selected ? `<span class="choice-mark">${icon('check')}<span>${esc(L.common.chosen)}</span></span>` : ''}
  </button>`;
}
function toggleRow(key, title, hint) {
  const on = !!state.toggles[key];
  return `<button type="button" class="switch-row" role="switch" aria-checked="${on}" data-action="toggle" data-value="${key}">
    <span class="choice-copy"><span class="choice-title">${esc(title)}</span><span class="choice-hint">${esc(hint)}</span></span>
    <span class="switch-side"><span class="switch" aria-hidden="true"><span class="knob"></span></span><span class="switch-word">${esc(on ? L.common.on : L.common.off)}</span></span>
  </button>`;
}
function gameLabel() {
  return { minecraft: L.status.gameMinecraft, roblox: L.status.gameRoblox, both: L.status.gameBoth }[state.game] || L.status.gameNone;
}
function aiLabel() {
  return { local: L.status.aiLocal, cloud: L.status.aiCloud, none: L.status.aiOff }[state.ai] || L.status.aiNone;
}
function header() {
  const safety = state.safety === 'adult' ? L.status.safetyAdult : L.status.safetyFamily;
  return `<header class="bar">
    <div class="brand"><p class="brand-name">${esc(L.brand.name)}</p><p class="brand-sub">${esc(L.brand.subtitle)}</p></div>
    <button type="button" class="btn quiet parent-btn" data-action="parent">${icon('parent')}<span>${esc(L.status.parent)}</span></button>
    <div class="pills">
      <p><span class="k">${esc(L.status.game)}</span> <strong>${esc(gameLabel())}</strong></p>
      <p><span class="k">${esc(L.status.ai)}</span> <strong>${esc(aiLabel())}</strong></p>
      <p><span class="k">${esc(L.status.safety)}</span> <strong>${esc(safety)}</strong></p>
    </div>
  </header>`;
}
function footer(withLang) {
  return `<footer class="foot">
    ${withLang ? `<button type="button" class="link" data-action="edit">${esc(L.common.changeLanguage)}</button>` : ''}
    <p class="byline">${esc(L.brand.byline)}</p>
    <p class="promise">${esc(L.promise)}</p>
  </footer>`;
}
function notice() { return state.notice ? `<p class="notice" role="status">${esc(state.notice)}</p>` : ''; }
function progress(n) {
  const bars = [1, 2, 3].map((i) => `<span${i <= n ? ' class="on"' : ''}></span>`).join('');
  return `<p class="step-label">${esc(L.wizard.step.replace('{n}', String(n)))}</p><div class="bars" aria-hidden="true">${bars}</div>`;
}
function wizard(n, body, primary) {
  const back = n > 1 ? btn('quiet', 'back', 'back', L.wizard.back) : '<span></span>';
  return `${header()}<main>${progress(n)}${body}${notice()}<div class="nav">${back}${primary}</div></main>${footer(false)}`;
}

function renderStep1() {
  const langs = [['en', L.step1.langEn], ['es', L.step1.langEs], ['pt-BR', L.step1.langPt]];
  const games = [
    ['minecraft', L.step1.gameMinecraft, L.step1.gameMinecraftHint],
    ['roblox', L.step1.gameRoblox, L.step1.gameRobloxHint],
    ['both', L.step1.gameBoth, L.step1.gameBothHint],
  ];
  const body = `<h1 id="page-title">${esc(L.step1.title)}</h1><p class="lead">${esc(L.step1.lead)}</p>
    <fieldset><legend>${esc(L.step1.languageLegend)}</legend>${langs.map(([v, label]) => choice('lang', v, label, '', state.lang === v)).join('')}</fieldset>
    <fieldset><legend>${esc(L.step1.gameLegend)}</legend>${games.map(([v, label, hint]) => choice('game', v, label, hint, state.game === v)).join('')}</fieldset>`;
  return wizard(1, body, btn('primary', 'next', 'next', L.wizard.next));
}
function renderStep2() {
  const opts = [
    ['local', L.step2.localTitle, L.step2.localHint],
    ['cloud', L.step2.cloudTitle, L.step2.cloudHint],
    ['none', L.step2.noneTitle, L.step2.noneHint],
  ];
  const note = state.checkNote ? `<p class="note" role="status">${esc(state.checkNote)}</p>` : '';
  const body = `<h1 id="page-title">${esc(L.step2.title)}</h1><p class="lead">${esc(L.step2.lead)}</p>
    <div class="stack" role="group" aria-labelledby="page-title">${opts.map(([v, label, hint]) => choice('ai', v, label, hint, state.ai === v)).join('')}</div>
    ${btn('quiet', 'check', 'search', L.step2.check)}${note}`;
  return wizard(2, body, btn('primary', 'next', 'next', L.wizard.next));
}
function renderStep3() {
  const body = `<h1 id="page-title">${esc(L.step3.title)}</h1><p class="lead">${esc(L.step3.lead)}</p>
    <div class="stack" role="group" aria-labelledby="page-title">
      ${choice('safety', 'family', L.step3.familyTitle, L.step3.familyHint, state.safety === 'family')}
      ${choice('safety', 'adult', L.step3.adultTitle, L.step3.adultHint, state.safety === 'adult')}
    </div>
    <label class="field" for="pin"><span class="lbl">${esc(L.step3.pinLabel)}</span>
      <input id="pin" type="text" inputmode="numeric" autocomplete="off" maxlength="4" value="${esc(state.pinDraft)}">
      <span class="hint">${esc(L.step3.pinHint)}</span>
    </label>`;
  return wizard(3, body, btn('primary', 'finish', 'check', L.step3.finish));
}
function renderHome() {
  const help = state.running ? L.home.readyHelp : L.home.lockedHelp;
  const disabled = state.running ? '' : 'disabled';
  const start = state.running ? '' : btn('primary', 'start', 'play', L.home.start);
  const stop = state.running ? `<div class="stop-zone"><p>${esc(L.home.stopLead)}</p>${btn('stop', 'stop', 'stop', L.home.stop)}</div>` : '';
  const heard = state.homeNotice ? `<p class="note" role="status">${esc(state.homeNotice)}</p>` : '';
  const bonus = state.parentUnlocked ? btn('quiet', 'bonus', 'clock', L.home.bonus) : `<p class="hint">${esc(L.home.bonusHelp)}</p>`;
  return `${header()}<main>
    <h1 id="page-title">${esc(L.home.title)}</h1>
    <p class="lead">${esc(L.home.lead)}</p>
    <p class="bridge">${esc(state.running ? L.home.bridgeOn : L.home.bridgeOff)}</p>
    ${start}${heard}
    <p id="secondary-help" class="hint">${esc(help)}</p>
    <div class="pair">
      <button type="button" class="btn quiet" data-action="check-home" ${disabled} aria-describedby="secondary-help">${icon('search')}<span>${esc(L.home.check)}</span></button>
      <button type="button" class="btn quiet" data-action="live" ${disabled} aria-describedby="secondary-help">${icon('flask')}<span>${esc(L.home.live)}</span></button>
    </div>
    ${stop}
    <section class="box"><h2>${esc(L.home.packsTitle)}</h2><p>${esc(L.home.packsLead)}</p><p class="packs">${esc(L.home.packs)}</p></section>
    <section class="box"><h2>${esc(L.home.timerTitle)}</h2><p>${esc(L.home.timerBody.replace('{mins}', String(state.minutes)))}</p>${bonus}</section>
    ${notice()}
  </main>${footer(true)}`;
}
function renderGate() {
  const hasPin = /^\d{4}$/.test(state.pin);
  const primary = hasPin ? btn('primary', 'unlock', 'parent', L.parent.unlock) : btn('primary', 'home', 'back', L.parent.back);
  const back = hasPin ? btn('quiet', 'home', 'back', L.parent.back) : '<span></span>';
  const field = hasPin ? `<label class="field" for="parent-pin"><span class="lbl">${esc(L.parent.pinLabel)}</span><input id="parent-pin" type="text" inputmode="numeric" autocomplete="off" maxlength="4" value="${esc(state.parentPinDraft)}"></label>` : '';
  return `${header()}<main>
    <h1 id="page-title">${esc(L.parent.gateTitle)}</h1>
    <p class="lead">${esc(hasPin ? L.parent.gateLead : L.parent.pinMissing)}</p>
    ${field}${notice()}<div class="nav">${back}${primary}</div>
  </main>${footer(true)}`;
}
function profile(id, title) {
  const p = state.profiles[id];
  const filter = Math.max(0, Math.min(100, Number(p.filter) || 0));
  return `<section class="box">
    <h2>${esc(title)}</h2>
    <label class="field"><span class="lbl">${esc(L.parent.filterLabel)}</span>
      <input type="range" min="0" max="100" value="${filter}" data-profile="${id}" data-key="filter">
      <span class="scale"><span>${esc(L.parent.filterGentle)}</span><span>${esc(L.parent.filterFirm)}</span></span>
    </label>
    <label class="field"><span class="lbl">${esc(L.parent.quietStart)}</span><input type="time" value="${esc(p.start)}" data-profile="${id}" data-key="start"></label>
    <label class="field"><span class="lbl">${esc(L.parent.quietEnd)}</span><input type="time" value="${esc(p.end)}" data-profile="${id}" data-key="end"></label>
  </section>`;
}
function renderParent() {
  const summary = state.proMode ? '' : `<p class="note">${esc(L.parent.presetSummary)}</p>`;
  const block = state.toggles.block ? `<label class="field" for="blocklist"><span class="lbl">${esc(L.parent.blockLabel)}</span><textarea id="blocklist">${esc(state.blockText)}</textarea><span class="hint">${esc(L.parent.blockHint2)}</span></label>` : '';
  const profiles = state.proMode ? profile('young', L.parent.profileYoung) + profile('older', L.parent.profileOlder) + profile('guest', L.parent.profileGuest) : '';
  const result = state.testResult ? `<p class="note" role="status">${esc(L.parent.testResult)}</p>` : '';
  return `${header()}<main>
    <h1 id="page-title">${esc(L.parent.title)}</h1>
    <p class="lead">${esc(L.parent.lead)}</p>
    <p class="hint">${esc(L.parent.unlocked)}</p>
    <fieldset><legend>${esc(L.parent.modeLegend)}</legend>
      ${choice('mode', 'simple', L.parent.simple, L.parent.simpleHint, !state.proMode)}
      ${choice('mode', 'pro', L.parent.pro, L.parent.proHint, state.proMode)}
    </fieldset>
    ${summary}
    <section class="box"><h2>${esc(L.parent.testTitle)}</h2><p>${esc(L.parent.testLead)}</p>${btn('primary', 'test-rules', 'check', L.parent.test)}${result}</section>
    <div class="stack">
      ${toggleRow('pii', L.parent.pii, L.parent.piiHint)}
      ${toggleRow('buddy', L.parent.buddy, L.parent.buddyHint)}
      ${toggleRow('block', L.parent.block, L.parent.blockHint)}
    </div>
    ${block}
    ${profiles}
    <section class="box">
      <h2>${esc(L.parent.logTitle)}</h2>
      <p class="flagged">${esc(L.parent.logFlagged)}</p>
      <p class="hint">${esc(L.parent.logNote)}</p>
      <ul class="log"><li>${esc(L.parent.log1)}</li><li>${esc(L.parent.log2)}</li><li>${esc(L.parent.log3)}</li></ul>
    </section>
    <p class="link-row"><button type="button" class="link" data-action="home">${esc(L.parent.back)}</button><button type="button" class="link" data-action="lock">${esc(L.parent.lock)}</button></p>
    ${notice()}
  </main>${footer(true)}`;
}

function screenId() {
  if (state.step === 'home') return 'home';
  if (state.step === 'parent' && state.parentUnlocked) return 'parent';
  if (state.step === 'gate' || state.step === 'parent') return 'gate';
  return String(state.step);
}
function render() {
  const html = state.step === 2 ? renderStep2()
    : state.step === 3 ? renderStep3()
    : state.step === 'home' ? renderHome()
    : state.step === 'parent' && state.parentUnlocked ? renderParent()
    : state.step === 'gate' || state.step === 'parent' ? renderGate()
    : renderStep1();
  app.innerHTML = html;
  app.dataset.ready = '1';
  app.dataset.screen = screenId();
  try { sessionStorage.setItem('sab-calm-v1', JSON.stringify(state)); } catch { /* keep going */ }
}

async function loadLocale(code) {
  if (!cache[code]) {
    const path = '/locales/' + code + '.json';
    const res = await fetch(path);
    if (!res.ok) throw new Error('locale');
    cache[code] = await res.json();
  }
  L = cache[code];
  document.documentElement.lang = code;
  document.title = L.brand.name + ' — ' + L.brand.subtitle;
}
async function setLang(code) {
  const prev = L && L.parent ? L.parent.blockSample : '';
  await loadLocale(code);
  state.lang = code;
  if (prev && state.blockText === prev) state.blockText = L.parent.blockSample;
  state.notice = '';
  render();
}
function goNext() {
  if (state.step === 1) {
    if (!state.game) { state.notice = L.step1.needGame; return render(); }
    state.notice = ''; state.step = 2; return render();
  }
  if (state.step === 2) {
    if (!state.ai) { state.notice = L.step2.needAi; return render(); }
    state.notice = ''; state.step = 3; return render();
  }
}
function pickSafety(value) {
  if (value === 'adult' && !/^\d{4}$/.test(state.pinDraft)) {
    state.safety = 'family'; state.notice = L.step3.adultNeedPin; return render();
  }
  state.safety = value; state.notice = ''; render();
}
function finish() {
  const pin = state.pinDraft;
  if (pin && !/^\d{4}$/.test(pin)) { state.notice = L.step3.pinBad; return render(); }
  if (state.safety === 'adult' && !/^\d{4}$/.test(pin)) { state.safety = 'family'; state.notice = L.step3.adultNeedPin; return render(); }
  state.pin = pin; state.setupDone = true; state.notice = ''; state.step = 'home'; render();
}
function checkSetup() {
  if (!state.ai) { state.checkNote = ''; state.notice = L.step2.needChoice; return render(); }
  state.notice = '';
  state.checkNote = { local: L.step2.checkLocal, cloud: L.step2.checkCloud, none: L.step2.checkNone }[state.ai] || '';
  render();
}
function openParent() {
  if (!state.setupDone) { state.notice = L.home.parentFirst; return render(); }
  state.notice = '';
  state.step = state.parentUnlocked ? 'parent' : 'gate';
  render();
}
function unlock() {
  if (!/^\d{4}$/.test(state.pin)) { state.notice = L.parent.pinMissing; return render(); }
  if (state.parentPinDraft !== state.pin) { state.notice = L.parent.pinWrong; return render(); }
  state.parentUnlocked = true; state.notice = ''; state.step = 'parent'; render();
}
function flipToggle(key) {
  const next = !state.toggles[key];
  if (key === 'block' && next && !state.blockText) state.blockText = L.parent.blockSample;
  state.toggles[key] = next;
  render();
}

app.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled) return;
  const action = el.dataset.action;
  const value = el.dataset.value || '';
  if (action === 'lang') return setLang(value);
  if (action === 'game') { state.game = value; state.notice = ''; return render(); }
  if (action === 'ai') { state.ai = value; state.notice = ''; state.checkNote = ''; return render(); }
  if (action === 'safety') return pickSafety(value);
  if (action === 'back') { state.notice = ''; state.step = state.step === 3 ? 2 : 1; return render(); }
  if (action === 'next') return goNext();
  if (action === 'check') return checkSetup();
  if (action === 'finish') return finish();
  if (action === 'start') { state.running = true; state.homeNotice = ''; return render(); }
  if (action === 'stop') { state.running = false; state.homeNotice = ''; return render(); }
  if (action === 'check-home') { if (!state.running) return; state.homeNotice = L.home.checkResult; return render(); }
  if (action === 'live') { if (!state.running) return; state.homeNotice = L.home.liveResult; return render(); }
  if (action === 'bonus') { if (!state.parentUnlocked) return; state.minutes += 15; state.homeNotice = L.home.bonusDone; return render(); }
  if (action === 'parent') return openParent();
  if (action === 'home') { state.notice = ''; state.step = state.setupDone ? 'home' : 1; return render(); }
  if (action === 'edit') { state.notice = ''; state.step = 1; return render(); }
  if (action === 'unlock') return unlock();
  if (action === 'lock') { state.parentUnlocked = false; state.parentPinDraft = ''; state.step = 'gate'; return render(); }
  if (action === 'mode') { state.proMode = value === 'pro'; return render(); }
  if (action === 'toggle') return flipToggle(value);
  if (action === 'test-rules') { state.testResult = true; return render(); }
});
app.addEventListener('input', (e) => {
  const t = e.target;
  if (t.id === 'pin' || t.id === 'parent-pin') {
    const clean = String(t.value).replace(/\D/g, '').slice(0, 4);
    if (t.value !== clean) t.value = clean;
    if (t.id === 'pin') state.pinDraft = clean; else state.parentPinDraft = clean;
    return;
  }
  if (t.id === 'blocklist') { state.blockText = t.value; return; }
  if (t.dataset.profile && state.profiles[t.dataset.profile]) {
    state.profiles[t.dataset.profile][t.dataset.key] = t.type === 'range' ? Number(t.value) : t.value;
  }
});
app.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  if (e.target.id === 'pin') { e.preventDefault(); finish(); }
  if (e.target.id === 'parent-pin') { e.preventDefault(); unlock(); }
});

loadLocale(state.lang).then(render).catch(() => {
  app.dataset.ready = '0';
  app.innerHTML = '<p class="notice">The language file could not be read. Refresh this page.</p>';
});
