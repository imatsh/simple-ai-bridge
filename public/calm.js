// Calm v1 shell: 3-step setup, home, and the parent screen.
// What this file does: fills the page from locales/*.json and keeps choices in this browser tab.
// What it never does: no outside network calls, no telemetry, no pop-up windows.
const app = document.getElementById('app');
const cache = {};
let L = null;

function defaults() {
  return {
    lang: 'en', step: 1, game: '', ai: '', safety: 'family',
    pin: '', pinDraft: '', parentPinDraft: '', pinSet: false, parentUnlocked: false, running: false, proMode: false, simpleFocus: null, logEntries: null,
    lowSpec: false, publicGuard: true, streamer: false, voiceOn: false, patient: true, gameMasterNote: '', updateNote: '', skillNote: '', skillReady: '', simpleProfile: 'young', activeProfile: 'young', controllerOn: false, controllerNote: '',
    toggles: { pii: true, buddy: true, block: false }, blockText: '',
    profiles: {
      young: { filter: 80, start: '19:00', end: '07:00', quietOn: false },
      older: { filter: 55, start: '21:00', end: '07:00', quietOn: false },
      guest: { filter: 70, start: '20:00', end: '07:00', quietOn: false },
      adult: { filter: 0, start: '23:00', end: '07:00', quietOn: false, scary: 0, gore: 0, violence: 0, language: 0 },
    },
    bots: { buddy: { filter: 80, scary: 80, gore: 90, violence: 80, language: 90 } },
    notice: '', checkNote: '', homeNotice: '', testResult: false, minutes: 45, setupDone: false,
    askingParent: false, bonusPin: '', aiBadge: '', aiModels: [], aiModel: '', cloudProvider: 'gemini', keyDraft: '', keyNote: '', launchNote: '', aiReady: false, gameReady: false, pulling: false, pullPercent: 0, learnOn: null, lessonsFolder: '',
    homeTab: '', world: null, eulaTick: false, matePin: '', mateHost: '', mateOwner: '', mateNote: '', worldMode: 'creative', clickLockUntil: {}, miniGame: { active: false, id: '', game: '' }, packNote: '', savedBuilds: [], emptySavedMessage: 'No saved builds yet. Build something, then type !save.',
  };
}
let state = defaults();
try {
  const saved = JSON.parse(sessionStorage.getItem('sab-calm-v1') || 'null');
  if (saved && typeof saved === 'object') {
    const base = defaults();
    state = { ...base, ...saved, toggles: { ...base.toggles, ...(saved.toggles || {}) }, profiles: { ...base.profiles, ...(saved.profiles || {}) } };
    for (const id of ['young', 'older', 'guest', 'adult']) state.profiles[id] = { ...base.profiles[id], ...(saved.profiles && saved.profiles[id] || {}) };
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
function flagOn(key) {
  if (key === 'lowSpec') return !!state.lowSpec;
  if (key === 'publicGuard') return state.publicGuard !== false;
  if (key === 'streamer') return !!state.streamer;
  if (key === 'voiceOn') return !!state.voiceOn;
  if (key === 'patient') return state.patient !== false;
  return !!state.toggles[key];
}
function toggleRow(key, title, hint) {
  const on = flagOn(key);
  return `<button type="button" class="switch-row" role="switch" aria-checked="${on}" data-action="toggle" data-value="${key}">
    <span class="choice-copy"><span class="choice-title">${esc(title)}</span><span class="choice-hint">${esc(hint)}</span></span>
    <span class="switch-side"><span class="switch" aria-hidden="true"><span class="knob"></span></span><span class="switch-word">${esc(on ? L.common.on : L.common.off)}</span></span>
  </button>`;
}
function gameLabel() {
  return { minecraft: L.status.gameMinecraft, roblox: L.status.gameRoblox, both: L.status.gameBoth }[state.game] || L.status.gameNone;
}
function aiLabel() {
  return { local: L.status.aiLocal, cloud: L.status.aiCloud, none: L.status.aiOff, agent: L.status.aiAgent }[state.ai] || L.status.aiNone;
}
function header() {
  const safety = state.safety === 'adult' ? L.status.safetyAdult : L.status.safetyFamily;
  return `<header class="bar">
    <div class="brand"><p class="brand-name">${esc(L.brand.name)}</p><p class="brand-sub">${esc(L.brand.subtitle)}</p></div>
    <button type="button" class="btn quiet parent-btn" data-action="parent">${icon('parent')}<span>${esc(L.status.parent)}</span></button>
    <div class="pair" role="group" aria-label="Simple or Pro">
      <a class="btn quiet" href="/">${esc((L.home && L.home.simple) || 'Simple')}</a>
      <a class="btn" href="/advanced">${esc((L.home && L.home.pro) || 'Pro')}</a>
    </div>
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
    ['agent', L.step2.agentTitle, L.step2.agentHint],
  ];
  const note = state.checkNote ? `<p class="note" role="status">${esc(state.checkNote)}</p>` : '';
  const localBox = state.ai === 'local' ? `<section class="box"><p class="note" role="status">${esc(state.aiBadge || L.step2.ollamaOff)}</p>
      <div class="pair">${btn('quiet', 'start-ollama', 'play', L.step2.startOllama)}${btn('quiet', 'recheck-ai', 'search', L.step2.recheck)}</div>
      <p><a class="link" href="https://ollama.com/download">${esc(L.step2.ollamaDownload)}</a></p>
      ${state.aiModels.length ? `<label class="field" for="ai-model"><span class="lbl">${esc(L.step2.modelLabel)}</span><select id="ai-model">${state.aiModels.map((m) => `<option value="${esc(m)}"${m === state.aiModel ? ' selected' : ''}>${esc(m)}</option>`).join('')}</select></label>` : ''}
      ${downloadBox()}
    </section>` : '';
  const keyLinks = { gemini: 'https://aistudio.google.com/apikey', openai: 'https://platform.openai.com/api-keys', anthropic: 'https://console.anthropic.com/settings/keys', xai: 'https://console.x.ai/' };
  const cloudBox = state.ai === 'cloud' ? `<section class="box">
      <label class="field" for="cloud-provider"><span class="lbl">${esc(L.step2.providerLabel)}</span><select id="cloud-provider"><option value="gemini"${state.cloudProvider === 'gemini' ? ' selected' : ''}>Gemini</option><option value="openai"${state.cloudProvider === 'openai' ? ' selected' : ''}>OpenAI</option><option value="anthropic"${state.cloudProvider === 'anthropic' ? ' selected' : ''}>Anthropic</option><option value="xai"${state.cloudProvider === 'xai' ? ' selected' : ''}>xAI</option></select></label>
      <label class="field" for="cloud-key"><span class="lbl">${esc(L.step2.keyLabel)}</span><input id="cloud-key" type="password" autocomplete="off" value="${esc(state.keyDraft)}"></label>
      <p><a class="link" id="key-page" href="${esc(keyLinks[state.cloudProvider] || keyLinks.gemini)}">${esc(L.step2.getKey)}</a></p>
      <p class="hint">${esc(L.step2.cloudAge)}</p>
      ${btn('quiet', 'save-key', 'check', L.step2.saveKey)}
      ${state.keyNote ? `<p class="note" role="status">${esc(state.keyNote)}</p>` : ''}
    </section>` : '';
  const agentBox = state.ai === 'agent' ? agentUrlsBox() : '';
  const body = `<h1 id="page-title">${esc(L.step2.title)}</h1><p class="lead">${esc(L.step2.lead)}</p>
    <div class="stack" role="group" aria-labelledby="page-title">${opts.map(([v, label, hint]) => choice('ai', v, label, hint, state.ai === v)).join('')}</div>
    ${localBox}${cloudBox}${agentBox}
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
      <input id="pin" type="password" inputmode="numeric" autocomplete="off" maxlength="4" value="${esc(state.pinDraft)}">
      <span class="hint">${esc(L.step3.pinHint)}</span>
    </label>
    <fieldset><legend>${esc(L.step3.learnLegend || 'Should the AI learn?')}</legend>
      ${choice('learn', 'yes', L.step3.learnYes || 'Yes, save lessons', L.step3.learnYesHint || 'Lessons stay on this computer.', state.learnOn === true)}
      ${choice('learn', 'no', L.step3.learnNo || 'No, do not save lessons', L.step3.learnNoHint || 'Nothing is saved.', state.learnOn === false)}
    </fieldset>`;
  return wizard(3, body, btn('primary', 'finish', 'check', L.step3.finish));
}
function renderHome() {
  const help = state.running ? L.home.readyHelp : L.home.lockedHelp;
  const disabled = state.running ? '' : 'disabled';
  const start = '';
  const stop = state.running ? `<div class="stop-zone"><p>${esc(L.home.stopLead)}</p>${btn('stop', 'stop', 'stop', L.home.stop)}</div>` : '';
  const heard = state.homeNotice ? `<p class="note" role="status">${esc(state.homeNotice)}</p>` : '';
  const bonus = bonusBox();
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
    ${connectCard()}
    ${helperBox()}
    ${state.ai === 'agent' ? agentUrlsBox() : ''}
    ${starterPacksBox()}
    ${playBox()}
    ${guideBookBox()}
    ${playGuide()}
    <section class="box"><h2>${esc(L.home.timerTitle)}</h2><p>${esc(timerLine())}</p>${bonus}</section>
    ${notice()}
  </main>${footer(true)}`;
}
function agentPort() {
  return Number(state.port) > 0 ? Number(state.port) : 3850;
}
function agentMcpUrl() {
  return 'http://127.0.0.1:' + agentPort() + '/mcp';
}
function agentHelpUrl() {
  return 'http://127.0.0.1:' + agentPort() + '/api/help';
}
function agentUrlsBox() {
  const mcp = agentMcpUrl();
  const help = agentHelpUrl();
  return `<section class="box agent-urls"><h2>${esc(L.step2.agentUrlsTitle || 'Copy these local URLs')}</h2>
    <p class="hint">${esc(L.step2.agentUrlsHint || 'The bridge chat AI stays off. Your agent uses these addresses on this computer.')}</p>
    <p><code id="agent-mcp-url">${esc(mcp)}</code> <button type="button" class="btn quiet" data-action="copy-agent-mcp">${esc(L.step2.copyUrl || 'Copy')}</button></p>
    <p><code id="agent-help-url">${esc(help)}</code> <button type="button" class="btn quiet" data-action="copy-agent-help">${esc(L.step2.copyUrl || 'Copy')}</button></p>
  </section>`;
}
function downloadBox() {
  if (state.ai !== 'local' || state.aiReady) return '';
  const busy = state.pulling;
  return `<p class="hint">${esc(L.step2.downloadSize)}</p>
    ${busy ? '' : btn('primary', state.pullError ? 'pull-model' : 'pull-model', 'play', state.pullError ? L.step2.retryDownload : L.step2.downloadStarter)}
    ${busy ? `<div class="progress-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Number(state.pullPercent) || 0}"><span style="width:${Number(state.pullPercent) || 0}%"></span></div><p class="note" role="status">${esc((state.pullStage === 'Verifying…' ? L.step2.verifying : L.step2.downloading).replace('{pct}', String(state.pullPercent || 0)))}</p>${btn('quiet', 'pull-cancel', 'stop', L.step2.cancelDownload)}` : ''}
    ${state.pullError ? `<p class="note" role="status">${esc(state.pullError)}</p>` : ''}`;
}
function launchBtn(action, label) {
  const cooling = state.openingUntil && state.openingUntil[action] > Date.now();
  return `<button type="button" class="btn quiet" data-action="${action}" ${cooling ? 'disabled' : ''}>${esc(cooling ? L.home.opening : label)}</button>`;
}
function missingLink(kind) {
  const map = { ollama: ['https://ollama.com/download', L.step2.getOllama], minecraft: ['https://www.minecraft.net/download', L.home.getMinecraft], roblox: ['https://create.roblox.com/', L.home.getRoblox] };
  const row = map[kind];
  if (!row || !state.missing || !state.missing[kind]) return '';
  return `<p><a class="link" href="${row[0]}">${esc(row[1])}</a></p>${btn('quiet', 'recheck-connect', 'search', L.step2.checkAgain)}`;
}
function homeTab() {
  if (state.homeTab === 'minecraft' || state.homeTab === 'roblox') return state.homeTab;
  return state.game === 'roblox' ? 'roblox' : 'minecraft';
}
function nextStep() {
  if (!state.running) return { action: 'start', label: L.home.start };
  if (!state.aiReady && state.ai === 'local' && !state.pulling) return { action: 'pull-model', label: L.step2.downloadStarter };
  if (!state.aiReady && state.ai === 'local') return { action: 'start-ollama', label: L.step2.startOllama };
  if (homeTab() === 'roblox' && !state.gameReady) return { action: 'launch-roblox', label: L.home.openRoblox };
  if (homeTab() === 'minecraft' && !(state.world && state.world.eula)) return { action: 'world-eula', label: L.home.acceptEula };
  if (homeTab() === 'minecraft' && !(state.world && state.world.ready)) return { action: 'world-start', label: L.home.startWorld };
  if (homeTab() === 'minecraft' && state.world && state.world.ready) {
    const selected = state.worldVersion || state.world.version;
    if (selected && state.world.version && selected !== state.world.version) return { action: 'world-start', label: (L.home.switchWorld || 'Switch & Restart Private World') + ' (' + selected + ')' };
  }
  if (state.gameReady) return { action: 'try-pack', label: L.home.tryPack };
  return { action: 'recheck-connect', label: L.step2.checkAgain };
}
function connectCard() {
  const tab = homeTab();
  const step = (n, label, on, wait) => `<li class="${on ? 'on' : ''}"><span class="dot ${on ? 'on' : wait ? 'wait' : ''}" aria-hidden="true"></span>${esc(n + '. ' + label)}</li>`;
  const next = nextStep();
  const world = state.world || {};
  const join = world.ready ? `<div class="join-row"><p>${esc(L.home.joinLine)}</p><button type="button" class="btn quiet" data-action="copy-join">${esc(L.home.copyJoin)}</button></div>` : '';
  const versions = Array.isArray(world.versions) ? world.versions : [];
  const picker = versions.length > 1 ? `<label class="field" for="world-version"><span class="lbl">${esc(L.home.versionPick)}</span><select id="world-version">${versions.map((v) => `<option value="${esc(v)}"${v === (state.worldVersion || world.version) ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select><span class="hint">${esc(L.home.versionHint)}</span></label>` : '';
  const runningNote = world.running || world.ready ? `<p class="note" role="status">${esc((L.home.runningWorld || 'Running {ver} private world').replace('{ver}', world.version || ''))}</p>` : '';
  const modePick = tab === 'minecraft' ? `<p class="pair"><button type="button" class="btn quiet" data-action="world-mode" data-value="creative">${esc(L.home.creative || 'Creative')}</button><button type="button" class="btn quiet" data-action="world-mode" data-value="survival">${esc(L.home.survival || 'Survival')}</button></p>` : '';
  const eula = tab === 'minecraft' && !world.eula ? `<label class="field"><span><input id="eula-tick" type="checkbox" ${state.eulaTick ? 'checked' : ''}> ${esc(L.home.eulaLabel)}</span></label><p><a class="link" href="https://aka.ms/MinecraftEULA">${esc(L.home.eulaLink)}</a></p>` : '';
  const javaMiss = world.javaDownload && world.message && /Java/.test(world.message) ? `<p><a class="link" href="${esc(world.javaDownload)}">${esc(L.home.getJava)}</a></p>` : '';
  const worldNote = world.message && !world.ready ? `<p class="note" role="status">${esc(world.message)}</p>` : '';
  return `<section class="box"><h2>${esc(L.home.connectTitle)}</h2>
    <ol class="steps">${step(1, L.home.stepAi, state.aiReady, !state.aiReady)}${step(2, L.home.stepGame, state.gameOpen, state.aiReady && !state.gameOpen)}${step(3, L.home.stepConnected, state.gameReady, state.gameOpen && !state.gameReady)}</ol>
    ${state.gameReady ? `<p class="ready-banner" role="status">${esc(L.home.readyBanner)}</p>` : ''}
    ${state.aiReady ? `<p class="note"><span class="dot on" aria-hidden="true"></span>${esc(L.home.aiQuiet)}</p>` : ''}
    ${downloadBox()}
    ${missingLink('ollama')}
    <div class="game-tabs" role="tablist">
      <button type="button" class="btn quiet" role="tab" data-action="home-tab" data-value="minecraft" aria-pressed="${tab === 'minecraft' ? 'true' : 'false'}">${esc(L.step1.gameMinecraft)}</button>
      <button type="button" class="btn quiet" role="tab" data-action="home-tab" data-value="roblox" aria-pressed="${tab === 'roblox' ? 'true' : 'false'}">${esc(L.step1.gameRoblox)}</button>
    </div>
    ${eula}
    ${tab === 'minecraft' ? picker : ''}
    ${tab === 'minecraft' ? runningNote : ''}
    ${modePick}
    <p class="next-step-wrap"><button type="button" class="btn primary next-step" data-action="${esc(next.action)}" ${clickLocked(next.action) ? 'disabled' : ''}>${icon('play')}<span>${esc(next.label)}</span></button></p>
    ${worldNote}
    ${btn('quiet', 'recheck-connect', 'search', L.step2.checkAgain)}
    ${state.launchNote ? `<p class="note" role="status">${esc(state.launchNote)}</p>` : ''}
    ${tab === 'minecraft' ? `<div class="game-block"><h2>${esc(L.step1.gameMinecraft)}</h2>${launchBtn('launch-minecraft', L.home.openMinecraft)}${missingLink('minecraft')}<p>${esc(L.home.mcJava)}</p><p>${esc(L.home.mcBedrock)}</p>${join}${javaMiss}${world.running ? btn('quiet', 'world-stop', 'stop', L.home.stopWorld) : ''}</div>` : ''}
    ${tab === 'roblox' ? `<div class="game-block"><h2>${esc(L.step1.gameRoblox)}</h2>${launchBtn('launch-roblox', L.home.openRoblox)}${missingLink('roblox')}<p>${esc(L.home.rbStep1)}</p><p>${esc(L.home.rbStep2)}</p></div>` : ''}
    <details class="game-block"><summary>${esc(L.home.mateTitle)}</summary>
      <p class="hint">${esc(L.home.mateHint)}</p>
      <label class="field" for="mate-pin"><span class="lbl">${esc(L.parent.pinLabel)}</span><input id="mate-pin" type="password" inputmode="numeric" maxlength="4" value="${esc(state.matePin)}"></label>
      <label class="field" for="mate-host"><span class="lbl">${esc(L.home.mateHost)}</span><input id="mate-host" type="text" value="${esc(state.mateHost)}"></label>
      <label class="field" for="mate-owner"><span class="lbl">${esc(L.home.mateOwner)}</span><input id="mate-owner" type="text" value="${esc(state.mateOwner)}"></label>
      ${btn('quiet', 'mate-join', 'play', L.home.mateJoin)}
      ${state.mateNote ? `<p class="note" role="status">${esc(state.mateNote)}</p>` : ''}
    </details>
    <p><a class="link" href="/advanced">${esc(L.home.openAdvanced)}</a></p>
  </section>`;
}
function clickLocked(action) {
  return !!(state.clickLockUntil && state.clickLockUntil[action] > Date.now());
}
function helperLine() {
  const next = nextStep();
  if (!state.running) return L.home.guideNeedBridge || ('Click ' + (L.home.start || 'Start Bridge') + ' to turn the bridge on.');
  let guide = String(state.helperGuide || L.home.guideStart || '');
  if (next.action === 'world-start') {
    const label = next.label || L.home.startWorld;
    guide = guide.replace(/Start Private World(?: \(This PC only\))?/g, label);
    if (!guide.includes(label) && /private world|mundo privado/i.test(guide)) {
      guide = (L.home.guideStartWorld || 'Click {label}. When it is ready, open Multiplayer, Direct Connection, and type localhost.').replace('{label}', label);
    }
  }
  if (next.action === 'world-eula' && next.label && !guide.includes(next.label)) {
    guide = (L.home.guideNeedEula || 'Click {label} after you tick the Minecraft EULA box.').replace('{label}', next.label);
  }
  if (next.label && /Start Bridge|Start Private World/.test(guide) && !guide.includes(next.label)) {
    guide = guide.replace(/Start Bridge|Start Private World(?: \(This PC only\))?/g, next.label);
  }
  return guide;
}
function helperChips() {
  if (homeTab() === 'roblox') {
    return [
      ['http', L.home.chipHttp || 'How do I enable HTTP?'],
      ['npc', L.home.chipNpc || "NPC isn't replying"],
      ['friends', L.home.chipFriends || 'How to play with friends?'],
      ['pack', L.home.chipPack],
    ];
  }
  return [
    ['bedrock', L.home.chipBedrock],
    ['esc', L.home.chipEsc],
    ['pack', L.home.chipPack],
  ];
}
function helperBox() {
  const chips = helperChips().map(([value, label]) => `<button type="button" class="btn quiet" data-action="helper-chip" data-value="${esc(value)}">${esc(label)}</button>`).join('');
  return `<section class="box"><h2>${esc(L.home.helperTitle)}</h2>
    <p class="hint">${esc(L.home.helperLead)}</p>
    <p class="note" role="status">${esc(helperLine())}</p>
    <p class="pair">${chips}</p>
    <label class="field" for="helper-text"><span class="lbl">${esc(L.home.helperAsk)}</span><textarea id="helper-text">${esc(state.helperDraft || '')}</textarea></label>
    ${btn('quiet', 'helper-send', 'check', L.home.helperSend)}
    ${state.helperReply ? `<p class="note helper-reply" role="status">${esc(state.helperReply)}</p>` : ''}
  </section>`;
}
function playBox() {
  const choices = [
    ['house', 'House'], ['cottage', 'Cosy Cottage'], ['cabin', 'Log Cabin'], ['tower', 'Lookout Tower'], ['castle', 'Castle'],
    ['bridge', 'Bridge'], ['arch', 'Arch'], ['ferris', 'Ferris wheel'], ['treehouse', 'Treehouse'], ['fountain', 'Town Fountain'],
    ['garden', 'Flower Garden'], ['statue', 'Hero Statue'], ['secret_base', 'Secret Base'], ['market_stall', 'Market Stall'],
    ['village_square', 'Village Square'], ['family_flat', 'Family Flat pack'], ['fort_battle', 'Fort Battle pack'],
    ['streamer_stage', 'Streamer Stage pack'], ['mega_collab', 'Mega Collab pack'], ['huge_flat', 'Huge flat world'],
    ['obby', 'Obby'], ['race', 'Race'], ['hide', 'Hide and Seek'], ['riddle', 'Riddle'], ['carnival', 'Carnival'],
    ['tag', 'Tag'], ['treasure', 'Treasure hunt'],
  ];
  const saved = Array.isArray(state.savedBuilds) ? state.savedBuilds : [];
  const savedOptions = saved.length
    ? saved.map((row) => `<option value="${esc('saved:' + (row.title || row.id))}">${esc('Saved: ' + (row.title || row.id))}</option>`).join('')
    : '<option value="saved-none" disabled>No saved builds yet</option>';
  return `<section class="box" id="play-box"><h2>Build or play</h2>
    <p class="hint">Pick something, or type a line. This works in No AI Mode after a game is connected. Parent-only commands stay off here.</p>
    <p class="hint">Players choose what to build. Only build, share or sell things you have the right to use.</p>
    <label class="field" for="play-choice"><span class="lbl">Things to build or play</span>
      <select id="play-choice">${choices.map(([id, title]) => `<option value="${esc(id)}">${esc(title)}</option>`).join('')}${savedOptions}</select>
    </label>
    ${saved.length ? '' : `<p class="hint" id="saved-empty">${esc(state.emptySavedMessage || 'No saved builds yet. Build something, then type !save.')}</p>`}
    <p>${btn('primary', 'play-choice-go', 'play', 'Go')}</p>
    <label class="field" for="play-text"><span class="lbl">Type a play line</span><input id="play-text" type="text" maxlength="240" value="${esc(state.playDraft || '')}"></label>
    <p>${btn('quiet', 'play-line-go', 'check', 'Send')}</p>
    ${state.playNote ? `<p class="note" id="play-note" role="status">${esc(state.playNote)}</p>` : ''}
  </section>`;
}
function guideBookBox() {
  return `<section class="box" id="guide-book"><h2>Guide Book</h2>
    <p class="hint">A short list of builds, packs, saved builds, and games. Type !guide in chat too.</p>
    ${btn('quiet', 'guide-open', 'search', 'Open Guide Book')}
    ${state.guideNote ? `<p class="note" role="status">${esc(state.guideNote)}</p>` : ''}
  </section>`;
}
function starterPacksBox() {
  const roblox = homeTab() === 'roblox';
  const builds = [
    ['house', L.home.packHouse || 'House', 'build'],
    ['cottage', 'Cosy Cottage', 'build'],
    ['cabin', 'Log Cabin', 'build'],
    ['tower', L.home.packTower || 'Tower', 'build'],
    ['castle', L.home.packCastle || 'Castle', 'build'],
    ['bridge', L.home.packBridge || 'Bridge', 'build'],
    ['arch', L.home.packArch || 'Arch', 'build'],
    ['ferris', L.home.packFerris || 'Ferris wheel', 'build'],
    ['treehouse', 'Treehouse', 'build'],
    ['fountain', 'Town Fountain', 'build'],
    ['garden', 'Flower Garden', 'build'],
    ['statue', 'Hero Statue', 'build'],
    ['secret_base', 'Secret Base', 'build'],
    ['market_stall', 'Market Stall', 'build'],
    ['village_square', 'Village Square', 'build'],
    ['family_flat', 'Family Flat pack', 'pack'],
    ['fort_battle', 'Fort Battle pack', 'pack'],
    ['streamer_stage', 'Streamer Stage pack', 'pack'],
    ['mega_collab', 'Mega Collab pack', 'pack'],
  ];
  const games = [
    ['obby', L.home.packObby || 'Obby', 'game'],
    ['race', L.home.packRace || 'Race', 'game'],
    ['hide', L.home.packHide || 'Hide and Seek', 'game'],
    ['riddle', L.home.packRiddle || 'Riddle', 'game'],
    ['carnival', L.home.packCarnival || 'Carnival', 'game'],
    ['tag', L.home.packTag || 'Tag', 'game'],
    ['treasure', 'Treasure hunt', 'game'],
  ];
  const card = ([id, title, kind]) => {
    const cue = kind === 'game' ? ('Try: !play ' + id) : (kind === 'pack' ? ('Try: !pack ' + id) : ('Try: !build ' + id));
    const label = kind === 'game' ? (L.home.playNow || 'Play now') : (L.home.buildNow || 'Build now');
    const locked = clickLocked('pack-' + id);
    return `<article class="pack-card"><h3>${esc(title)}</h3><p class="pack-cue">${esc(cue)}</p><button type="button" class="btn primary" data-action="pack-start" data-value="${esc(id)}" ${locked ? 'disabled' : ''}>${esc(L.home.clickToStart || 'Click to start')} · ${esc(label)}</button></article>`;
  };
  const running = state.miniGame && state.miniGame.active ? `<p class="game-pill" role="status">${esc(L.home.gameRunning || 'Game running — Stop / Undo')} <button type="button" class="btn quiet" data-action="pack-stop">${esc(L.home.gameStop || 'Stop')}</button> <button type="button" class="btn quiet" data-action="pack-undo">${esc(L.home.gameUndo || 'Undo')}</button></p>` : '';
  return `<section class="box" id="starter-packs"><h2>${esc(L.home.packsTitle)}</h2><p>${esc(L.home.packsLead)}</p><p class="packs">${esc(L.home.packs)}</p><p class="hint">${esc(L.home.packCommand)}</p>
    ${running}
    ${state.packNote ? `<p class="note" id="pack-note" role="status">${esc(state.packNote)}</p>` : ''}
    <div class="pack-cards">${builds.map(card).join('')}${games.map(card).join('')}</div>
  </section>`;
}
function playGuide() {
  const roblox = homeTab() === 'roblox';
  const friends = roblox
    ? `${esc(L.home.playFriendsRoblox)} ${esc(L.home.playFriendsRobloxStudio)}`
    : esc(L.home.playFriendsMinecraft);
  return `<section class="box" id="play-guide"><h2>${esc(L.home.playGuideTitle)}</h2>
    <div class="play-cards">
      <article class="play-card"><h3>${esc(L.home.playSoloTitle)}</h3><p>${esc(L.home.playSoloLead)}</p></article>
      <article class="play-card"><h3>${esc(L.home.playFriendsTitle)}</h3><p>${friends}</p></article>
    </div>
  </section>`;
}
function clearSavedNotes() {
  const saved = L && L.parent ? L.parent.saved : 'Saved ✓';
  if (state.notice === saved) state.notice = '';
  if (state.timeNote === saved) state.timeNote = '';
  if (state.pinNote === saved) state.pinNote = '';
}
function renderGate() {
  clearSavedNotes();
  const hasPin = !!state.pinSet;
  const primary = hasPin ? btn('primary', 'unlock', 'parent', L.parent.unlock) : btn('primary', 'home', 'back', L.parent.back);
  const back = hasPin ? btn('quiet', 'home', 'back', L.parent.back) : '<span></span>';
  const field = hasPin ? `<label class="field" for="parent-pin"><span class="lbl">${esc(L.parent.pinLabel)}</span><input id="parent-pin" type="password" inputmode="numeric" autocomplete="off" maxlength="4" value="${esc(state.parentPinDraft)}"></label>` : '';
  const forgot = hasPin ? `${btn('quiet', 'pin-reset-start', 'search', L.parent.pinForgot)}
       <label class="field" for="pin-code"><span class="lbl">${esc(L.parent.pinCode)}</span><input id="pin-code" type="text" autocomplete="off"></label>
       <label class="field" for="pin-new"><span class="lbl">${esc(L.parent.pinNext)}</span><input id="pin-new" type="password" inputmode="numeric" maxlength="4"></label>
       ${btn('quiet', 'pin-reset', 'check', L.parent.pinReset)}
       ${state.pinNote ? `<p class="note" role="status">${esc(state.pinNote)}</p>` : ''}` : '';
  return `${header()}<main>
    <h1 id="page-title">${esc(L.parent.gateTitle)}</h1>
    <p class="lead">${esc(hasPin ? L.parent.gateLead : L.parent.pinMissing)}</p>
    ${field}${forgot}${notice()}<div class="nav">${back}${primary}</div>
  </main>${footer(true)}`;
}
function quietSwitch(id, on) {
  return `<button type="button" class="switch-row" role="switch" aria-checked="${on ? 'true' : 'false'}" data-action="quiet-toggle" data-profile="${id}">
    <span class="choice-copy"><span class="choice-title">${esc(L.parent.quietToggle)}</span><span class="choice-hint">${esc(L.parent.quietToggleHint)}</span></span>
    <span class="switch-side"><span class="switch" aria-hidden="true"><span class="knob"></span></span><span class="switch-word">${esc(on ? L.common.on : L.common.off)}</span></span>
  </button>`;
}
function simpleControl(id, key) {
  const p = state.profiles[id];
  if (!p) return '';
  if (key === 'filter') {
    const filter = Math.max(0, Math.min(100, Number(p.filter) || 0));
    return `<label class="field"><span class="lbl">${esc(L.parent.filterLabel)}</span>
      <input type="range" min="0" max="100" value="${filter}" data-profile="${id}" data-key="filter">
      <span class="scale"><span>${esc(L.parent.filterGentle)}</span><span>${esc(L.parent.filterFirm)}</span></span>
    </label>`;
  }
  if (key === 'quietOn') return quietSwitch(id, p.quietOn === true);
  if (key === 'start') return `<label class="field"><span class="lbl">${esc(L.parent.quietStart)}</span><input type="time" value="${esc(p.start)}" data-profile="${id}" data-key="start"></label>`;
  if (key === 'end') return `<label class="field"><span class="lbl">${esc(L.parent.quietEnd)}</span><input type="time" value="${esc(p.end)}" data-profile="${id}" data-key="end"></label>`;
  if (['scary', 'gore', 'violence', 'language'].includes(key)) {
    const n = Math.max(0, Math.min(100, Number(p[key]) || 0));
    return `<label class="field"><span class="lbl">${esc(L.parent[key])}</span><input type="range" min="0" max="100" value="${n}" data-profile="${id}" data-key="${key}"></label>`;
  }
  if (key === 'scheduleOn') return `<button type="button" class="btn quiet" data-action="schedule-toggle" data-profile="${id}">${esc(p.scheduleOn ? L.common.on : L.common.off)}</button>`;
  if (key === 'scheduleStart') return `<label class="field"><span class="lbl">${esc(L.parent.scheduleStart)}</span><input type="time" value="${esc(p.scheduleStart || '08:00')}" data-profile="${id}" data-key="scheduleStart"></label>`;
  if (key === 'scheduleEnd') return `<label class="field"><span class="lbl">${esc(L.parent.scheduleEnd)}</span><input type="time" value="${esc(p.scheduleEnd || '19:00')}" data-profile="${id}" data-key="scheduleEnd"></label>`;
  return '';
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
    ${quietSwitch(id, p.quietOn === true)}
    <label class="field"><span class="lbl">${esc(L.parent.quietStart)}</span><input type="time" value="${esc(p.start)}" data-profile="${id}" data-key="start"></label>
    <label class="field"><span class="lbl">${esc(L.parent.quietEnd)}</span><input type="time" value="${esc(p.end)}" data-profile="${id}" data-key="end"></label>
    ${['scary', 'gore', 'violence', 'language'].map((key) => `<label class="field"><span class="lbl">${esc(L.parent[key])}</span><input type="range" min="0" max="100" value="${Math.max(0, Math.min(100, Number(p[key]) || 0))}" data-profile="${id}" data-key="${key}"></label>`).join('')}
    <button type="button" class="btn quiet" data-action="schedule-toggle" data-profile="${id}">${esc(L.parent.schedule)} ${esc(p.scheduleOn ? L.common.on : L.common.off)}</button>
    <label class="field"><span class="lbl">${esc(L.parent.scheduleStart)}</span><input type="time" value="${esc(p.scheduleStart || '08:00')}" data-profile="${id}" data-key="scheduleStart"></label>
    <label class="field"><span class="lbl">${esc(L.parent.scheduleEnd)}</span><input type="time" value="${esc(p.scheduleEnd || '19:00')}" data-profile="${id}" data-key="scheduleEnd"></label>
    <button type="button" class="btn quiet" data-action="school-toggle" data-profile="${id}">${esc(L.parent.schoolNights || 'School nights')} ${esc(p.schoolNights ? L.common.on : L.common.off)}</button>
    <button type="button" class="btn quiet" data-action="extra-blocks" data-profile="${id}">${esc(L.parent.extraBlocks || 'Redstone and admin blocks')} ${esc(p.extraBlocks ? L.common.on : L.common.off)}</button>
    <p class="hint">${esc(L.parent.extraBlocksHint || 'Off by default. PG-Safe stays on. A parent PIN is needed to change this.')}</p>
    <button type="button" class="btn quiet" data-action="fight-ok" data-profile="${id}">${esc(L.parent.fightOk || 'Buddy fighting')} ${esc(p.fightOk ? L.common.on : L.common.off)}</button>
    <p class="hint">${esc(L.parent.fightHint || 'Fighting stays off while PG-Safe is on. Turn PG-Safe off and use the parent PIN to unlock it.')}</p>
  </section>`;
}
function botBox() {
  const p = (state.bots && state.bots.buddy) || {};
  return `<section class="box"><h2>${esc(L.parent.botBuddy || 'Buddy filters')}</h2>
    ${['scary', 'gore', 'violence', 'language'].map((key) => `<label class="field"><span class="lbl">${esc(L.parent[key])}</span><input type="range" min="0" max="100" value="${Math.max(0, Math.min(100, Number(p[key]) || 0))}" data-bot="buddy" data-key="${key}"></label>`).join('')}
  </section>`;
}
function activeProfileBox() {
  const people = [['young', 'profileYoung'], ['older', 'profileOlder'], ['guest', 'profileGuest'], ['adult', 'profileAdult']];
  const picks = people.map(([id, titleKey]) => `<button type="button" class="btn quiet" data-action="active-profile" data-value="${id}">${esc(L.parent[titleKey] || id)}</button>`).join('');
  return `<section class="box"><h2>${esc(L.parent.activeProfile || 'Active profile')}</h2><p class="pair">${picks}</p></section>`;
}
function settingValue(id, key) {
  const p = state.profiles[id] || {};
  if (key === 'quietOn' || key === 'scheduleOn') return p[key] === true ? L.common.on : L.common.off;
  if (key === 'start' || key === 'end' || key === 'scheduleStart' || key === 'scheduleEnd') return clockLabel(p[key]) || String(p[key] || '');
  return String(Math.max(0, Math.min(100, Number(p[key]) || 0)));
}
function simpleLinks() {
  const keys = [['filter', 'filterLabel'], ['quietOn', 'quietToggle'], ['start', 'quietStart'], ['end', 'quietEnd'], ['scary', 'scary'], ['gore', 'gore'], ['violence', 'violence'], ['language', 'language'], ['scheduleOn', 'schedule'], ['scheduleStart', 'scheduleStart'], ['scheduleEnd', 'scheduleEnd']];
  const people = [['young', 'profileYoung'], ['older', 'profileOlder'], ['guest', 'profileGuest'], ['adult', 'profileAdult']];
  const picked = people.some(([id]) => id === state.simpleProfile) ? state.simpleProfile : 'young';
  const picks = people.map(([id, titleKey]) => `<button type="button" class="btn quiet" data-action="simple-profile" data-value="${id}">${esc(L.parent[titleKey])}</button>`).join('');
    const rows = keys.map(([key, labelKey]) => `<p><span>${esc(L.parent[labelKey])}: ${esc(settingValue(picked, key))}</span> <button type="button" class="link" data-action="simple-edit" data-profile="${picked}" data-key="${key}">${esc(L.parent.clickHere)}</button> <a class="link" href="/advanced?focus=${esc(key)}">${esc(L.parent.openPro)}</a></p>`).join('');
  return `<section class="box"><h2>${esc(L.parent.profilePick)}</h2><p class="pair">${picks}</p></section><section class="box"><h2>${esc(L.parent[people.find(([id]) => id === picked)[1]])}</h2>${rows}</section>`;
}
function renderSimpleEdit() {
  const focus = state.simpleFocus || {};
  const titles = { young: L.parent.profileYoung, older: L.parent.profileOlder, guest: L.parent.profileGuest };
  return `${header()}<main>
    <h1 id="page-title">${esc(titles[focus.profile] || '')}</h1>
    <section class="box">${simpleControl(focus.profile, focus.key)}</section>
    <p><button type="button" class="btn" data-action="simple-back">${esc(L.parent.done)}</button></p>
    ${notice()}
  </main>${footer(true)}`;
}
function pinAndTimeBox() {
  const presets = [[15, L.parent.time15], [30, L.parent.time30], [45, L.parent.time45], [60, L.parent.time60], [120, L.parent.time120], [0, L.parent.timeNone]];
  const buttons = presets.map(([n, label]) => `<button type="button" class="btn quiet" data-action="play-time" data-value="${n}">${esc(label)}</button>`).join('');
  const pin = state.pinSet
    ? `<label class="field" for="pin-now"><span class="lbl">${esc(L.parent.pinNow)}</span><input id="pin-now" type="password" inputmode="numeric" maxlength="4"></label>
       <label class="field" for="pin-next"><span class="lbl">${esc(L.parent.pinNext)}</span><input id="pin-next" type="password" inputmode="numeric" maxlength="4"></label>
       ${btn('quiet', 'pin-change', 'check', L.parent.pinChange)}
       ${btn('quiet', 'pin-reset-start', 'search', L.parent.pinForgot)}
       <label class="field" for="pin-code"><span class="lbl">${esc(L.parent.pinCode)}</span><input id="pin-code" type="text" autocomplete="off"></label>
       ${btn('quiet', 'pin-reset', 'check', L.parent.pinReset)}`
    : `<label class="field" for="pin-new"><span class="lbl">${esc(L.parent.pinSet)}</span><input id="pin-new" type="password" inputmode="numeric" maxlength="4"></label>
       ${btn('quiet', 'pin-set', 'check', L.parent.pinSet)}`;
  return `<section class="box" id="play-time-card"><h2>${esc(L.parent.timeTitle)}</h2><p class="hint">${esc(L.parent.timeHint)}</p><div class="pair">${buttons}</div>
    <label class="field" for="play-custom"><span class="lbl">${esc(L.parent.timeCustom)}</span><input id="play-custom" type="text" inputmode="numeric"></label>
    ${btn('quiet', 'play-custom', 'check', L.parent.timeSave)}
    ${state.timeNote ? `<p class="note" role="status">${esc(state.timeNote)}</p>` : ''}
    <h2>${esc(L.parent.pinTitle)}</h2><p class="hint">${esc(L.parent.pinSaved)}</p>${pin}
    ${state.pinNote ? `<p class="note" role="status">${esc(state.pinNote)}</p>` : ''}
  </section>`;
}
function renderParent() {
  if (!state.proMode && state.simpleFocus) return renderSimpleEdit();
  const summary = state.proMode ? '' : `<p class="note">${esc(L.parent.presetSummary)}</p>`;
  const block = state.toggles.block ? `<label class="field" for="blocklist"><span class="lbl">${esc(L.parent.blockLabel)}</span><textarea id="blocklist">${esc(state.blockText)}</textarea><span class="hint">${esc(L.parent.blockHint2)}</span></label>` : '';
  const hidden = state.proMode ? '' : simpleLinks();
  const profiles = state.proMode ? profile('young', L.parent.profileYoung) + profile('older', L.parent.profileOlder) + profile('guest', L.parent.profileGuest) + profile('adult', L.parent.profileAdult || 'Adult') + botBox() : '';
  const resultText = typeof state.testResult === 'string' ? state.testResult : (state.testResult ? L.parent.testResult : '');
  const result = resultText ? `<p class="note" role="status">${esc(resultText)}</p>` : '';
  return `${header()}<main>
    <h1 id="page-title">${esc(L.parent.title)}</h1>
    <p class="lead">${esc(L.parent.lead)}</p>
    <p class="hint">${esc(L.parent.unlocked)}</p>
    <fieldset><legend>${esc(L.parent.modeLegend)}</legend>
      ${choice('mode', 'simple', L.parent.simple, L.parent.simpleHint, !state.proMode)}
      ${choice('mode', 'pro', L.parent.pro, L.parent.proHint, state.proMode)}
    </fieldset>
    ${summary}
    <p class="pair"><button type="button" class="btn quiet" data-action="safety-mode" data-value="family">${esc(L.parent.familyMode)}</button><button type="button" class="btn quiet" data-action="safety-mode" data-value="adult">${esc(L.parent.adultMode)}</button></p>
    ${activeProfileBox()}
    ${state.activeProfile === 'adult' || state.safety === 'adult' ? `<p class="note" role="status">${esc(L.parent.filtersOff)}</p>` : ''}
    ${state.proMode ? '' : `<p class="pair"><button type="button" class="btn quiet" data-action="preset-defaults">${esc(L.parent.defaults)}</button><button type="button" class="btn quiet" data-action="preset-all-off">${esc(L.parent.allOff)}</button></p>`}
    ${hidden}
    <section class="box"><h2>${esc(L.parent.testTitle)}</h2><p>${esc(L.parent.testLead)}</p>${btn('primary', 'test-rules', 'check', L.parent.test)}${result}</section>
    <div class="stack">
      ${toggleRow('pii', L.parent.pii, L.parent.piiHint)}
      ${toggleRow('buddy', L.parent.buddy, L.parent.buddyHint)}
      ${toggleRow('block', L.parent.block, L.parent.blockHint)}
    </div>
    ${block}
    ${profiles}
    <section class="box">
      <h2>${esc(L.parent.learnTitle || 'Learning folder')}</h2>
      <p class="hint">${esc(state.learnOn ? (L.parent.learnOnHint || 'Lessons are saved on this computer.') : (L.parent.learnOffHint || 'Learning is off. Nothing is saved.'))}</p>
      <p class="hint">${esc(state.lessonsFolder || L.parent.learnDefaultFolder || 'The app data folder')}</p>
      <p class="pair"><button type="button" class="btn quiet" data-action="learn-open">${esc(L.parent.openFolder || 'Open folder')}</button></p>
      <label class="field" for="learn-folder"><span class="lbl">${esc(L.parent.learnFolderLabel || 'Another folder')}</span><input id="learn-folder" type="text" value="${esc(state.learnFolderDraft || '')}"></label>
      <button type="button" class="btn quiet" data-action="learn-folder">${esc(L.parent.learnFolderSave || 'Use this folder')}</button>
    </section>
    <section class="box">
      <h2>${esc(L.parent.logTitle)}</h2>
      <p class="flagged">${esc(L.parent.logFlagged)}</p>
      <p class="hint">${esc(L.parent.logNote)}</p>
      <ul class="log">${(state.logEntries && state.logEntries.length ? state.logEntries : [L.parent.logEmpty]).map((line) => '<li>' + esc(line) + '</li>').join('')}</ul>
    </section>
    <section class="box">
      <h2>${esc(L.parent.moreTitle)}</h2>
      <p class="hint">${esc(L.parent.moreHint)}</p>
      ${btn('quiet', 'updates', 'search', L.parent.updates)}
      <p class="hint">${esc(L.parent.updatesManual || 'Nothing updates by itself. Check for Updates runs only when you press the button.')}</p>
      ${state.updateNote ? `<p class="note" role="status">${esc(state.updateNote)}</p>` : ''}
      <p class="pair"><button type="button" class="btn quiet" data-action="controller">${esc(state.controllerOn ? 'Controller support is on' : 'Set up controller support')}</button></p>
      <p class="hint">Off until a parent uses the PIN. After that, Open Minecraft and Connect line up Fabric and the controller mod for this Minecraft version. Vanilla Minecraft Java cannot load controller mods, so Play uses the Fabric profile.</p>
      ${state.controllerNote ? `<p class="note" role="status">${esc(state.controllerNote)}</p>` : ''}
      ${toggleRow('lowSpec', L.parent.lowSpec, L.parent.lowSpecHint)}
      ${toggleRow('publicGuard', L.parent.publicGuard, L.parent.publicGuardHint)}
      ${toggleRow('streamer', L.parent.streamer, L.parent.streamerHint)}
      ${state.proMode ? toggleRow('voiceOn', L.parent.voice, L.parent.voiceHint) + toggleRow('patient', L.parent.patient, L.parent.patientHint) + `<button type="button" class="switch-row" data-action="game-master"><span class="choice-copy"><span class="choice-title">${esc(L.parent.gameMasterMode || L.parent.gameMaster)}</span><span class="choice-hint">${esc(L.parent.gameMasterHint || 'Riddles and story prompts for a parent. This stays off the Simple home screen.')}</span></span><span class="switch-side"><span class="switch" aria-hidden="true"><span class="knob"></span></span><span class="switch-word">${esc(L.common.off)}</span></span></button>` : ''}
      ${state.gameMasterNote ? `<p class="note" role="status">${esc(state.gameMasterNote)}</p>` : ''}
      ${btn('quiet', 'forget', 'stop', L.parent.forget)}
      <p class="hint">${esc(L.parent.skillsHint)}</p>
      <label class="field" for="skill-file"><span class="lbl">${esc(L.parent.skillFile)}</span><input id="skill-file" type="file" accept="application/json,.json"></label>
      <label class="field" for="skill-paste"><span class="lbl">${esc(L.parent.skillPaste)}</span><textarea id="skill-paste">${esc(state.skillDraft || '')}</textarea></label>
      ${btn('quiet', 'preview-skill', 'check', L.parent.preview)}
      ${state.skillNote ? `<p class="note">${esc(state.skillNote)}</p>` : ''}
      ${state.skillReady ? btn('quiet', 'approve-skill', 'check', L.parent.approve) : ''}
    </section>
    <section class="box"><h2>${esc(L.home.worldModeTitle || 'Private world mode')}</h2>
      <p class="hint">${esc(L.home.worldModeHint || 'Creative is the default so kids can build. Survival is optional.')}</p>
      <p class="pair"><button type="button" class="btn quiet" data-action="world-mode" data-value="creative">${esc(L.home.creative || 'Creative')}</button><button type="button" class="btn quiet" data-action="world-mode" data-value="survival">${esc(L.home.survival || 'Survival')}</button></p>
    </section>
    ${pinAndTimeBox()}
    <p class="link-row"><button type="button" class="link" data-action="home">${esc(L.parent.back)}</button><button type="button" class="link" data-action="lock">${esc(L.parent.lock)}</button><a class="link" href="/advanced">${esc(L.parent.advanced)}</a></p>
    ${notice()}
  </main>${footer(true)}`;
}

function screenId() {
  if (state.step === 'home') return 'home';
  if (state.step === 'parent' && (state.parentUnlocked || !state.pinSet)) return 'parent';
  if (state.step === 'gate' || state.step === 'parent') return 'gate';
  return String(state.step);
}
function typingNow() {
  const el = document.activeElement;
  if (!el || !app.contains(el)) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}
function render() {
  const html = state.step === 2 ? renderStep2()
    : state.step === 3 ? renderStep3()
    : state.step === 'home' ? renderHome()
    : state.step === 'parent' && (state.parentUnlocked || !state.pinSet) ? renderParent()
    : state.step === 'gate' || state.step === 'parent' ? renderGate()
    : renderStep1();
  const openDetails = [...app.querySelectorAll('details')].map((d) => d.open);
  const active = document.activeElement;
  const focusId = active && app.contains(active) ? active.id : '';
  const focusVal = active && 'value' in active ? active.value : null;
  app.innerHTML = html;
  [...app.querySelectorAll('details')].forEach((d, i) => { if (openDetails[i]) d.open = true; });
  if (focusId) {
    const el = document.getElementById(focusId);
    if (el) {
      if (focusVal != null && 'value' in el) el.value = focusVal;
      try { el.focus(); } catch { /* the field may have gone */ }
    }
  }
  app.dataset.ready = '1';
  app.dataset.screen = screenId();
  try {
    const copy = { ...state, pin: '', pinDraft: '', parentPinDraft: '', bonusPin: '' };
    sessionStorage.setItem('sab-calm-v1', JSON.stringify(copy));
  } catch { /* keep going */ }
}
function clockLabel(hhmm) {
  const m = /^(\d{2}):(\d{2})$/.exec(String(hhmm || ''));
  if (!m) return '';
  if (state.lang === 'pt-BR') return m[1] + ':' + m[2];
  const h = Number(m[1]);
  const suffix = h >= 12 ? 'pm' : 'am';
  return (h % 12 || 12) + ':' + m[2] + ' ' + suffix;
}
function timerProfile() {
  const ids = ['young', 'older', 'guest'];
  const active = state.profiles[state.activeProfile];
  if (active && active.quietOn === true) return active;
  for (const id of ids) if (state.profiles[id] && state.profiles[id].quietOn === true) return state.profiles[id];
  return null;
}
function timerLine() {
  const mins = String(state.minutes);
  const profile = timerProfile();
  if (state.sessionMinutes === 0) return L.home.timerOpen;
  if (profile) {
    const time = clockLabel(profile.start);
    if (time) return L.home.timerQuiet.replace('{mins}', mins).replace('{time}', time);
  }
  return L.home.timerBody.replace('{mins}', mins);
}
function bonusLabel(mins) {
  return { 15: L.home.bonus15, 30: L.home.bonus30, 60: L.home.bonus60, 120: L.home.bonus120 }[mins] || '';
}
function bonusBox() {
  if (!state.askingParent) return `${btn('quiet', 'bonus-ask', 'clock', L.home.bonus)}<p class="hint">${esc(L.home.bonusHelp)}</p>`;
  const picks = [15, 30, 60, 120].map((n) => `<button type="button" class="btn quiet" data-action="bonus-confirm" data-value="${n}"><span>${esc(bonusLabel(n))}</span></button>`).join('');
  return `<label class="field" for="bonus-pin"><span class="lbl">${esc(L.home.bonusAsk)}</span><input id="bonus-pin" type="password" inputmode="numeric" autocomplete="off" maxlength="4" value="${esc(state.bonusPin)}"></label><p class="hint">${esc(L.home.bonusPick)}</p><div class="pair">${picks}</div><p><button type="button" class="link" data-action="bonus-cancel">${esc(L.home.bonusCancel)}</button></p>`;
}
async function api(method, path, body, token) {
  const headers = { 'content-type': 'application/json' };
  if (!token) { try { token = sessionStorage.getItem('sab-parent-token') || ''; } catch { token = ''; } }
  if (token) headers['x-parent-token'] = token;
  const res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}
function applyServer(data) {
  if (!data || data.ok === false) return;
  if (data.lang) state.lang = data.lang;
  if (typeof data.game === 'string') state.game = data.game;
  if (typeof data.ai === 'string') state.ai = data.ai;
  if (typeof data.port === 'number' && data.port > 0) state.port = data.port;
  if (typeof data.learnOn === 'boolean') state.learnOn = data.learnOn;
  if (typeof data.controllerOn === 'boolean') state.controllerOn = data.controllerOn;
  if (typeof data.lessonsFolder === 'string') state.lessonsFolder = data.lessonsFolder;
  if (data.safety) state.safety = data.safety;
  state.pinSet = !!data.pinSet;
  state.setupDone = !!data.setupDone;
  state.running = !!data.running;
  if (typeof data.minutesLeft === 'number') state.minutes = data.minutesLeft;
  if (typeof data.sessionMinutes === 'number') state.sessionMinutes = data.sessionMinutes;
  if (typeof data.proMode === 'boolean') state.proMode = data.proMode;
  if (typeof data.lowSpec === 'boolean') state.lowSpec = data.lowSpec;
  if (typeof data.publicGuard === 'boolean') state.publicGuard = data.publicGuard;
  if (typeof data.streamer === 'boolean') state.streamer = data.streamer;
  if (typeof data.voiceOn === 'boolean') state.voiceOn = data.voiceOn;
  if (typeof data.patient === 'boolean') state.patient = data.patient;
  if (data.worldMode === 'survival' || data.worldMode === 'creative') state.worldMode = data.worldMode;
  if (data.toggles) state.toggles = { ...state.toggles, ...data.toggles };
  if (typeof data.blockText === 'string') state.blockText = data.blockText;
  if (data.profiles) {
    for (const id of ['young', 'older', 'guest', 'adult']) if (data.profiles[id]) state.profiles[id] = { ...state.profiles[id], ...data.profiles[id] };
    if (data.bots) state.bots = { ...state.bots, ...data.bots };
    if (data.activeProfile) state.activeProfile = data.activeProfile;
  }
}
function rememberToken(token) {
  if (!token) return;
  try { sessionStorage.setItem('sab-parent-token', token); } catch { /* the unlock still stands for this render */ }
  try { document.cookie = 'sab-parent-token=' + encodeURIComponent(token) + '; path=/; SameSite=Strict'; } catch { /* the Pro page can still ask for the PIN */ }
  state.parentUnlocked = true;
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
  if (value === 'adult' && !state.pinSet && !/^\d{4}$/.test(state.pinDraft)) {
    state.safety = 'family'; state.notice = L.step3.adultNeedPin; return render();
  }
  state.safety = value; state.notice = ''; render();
}
async function finish() {
  const pin = state.pinDraft;
  if (pin && !/^\d{4}$/.test(pin)) { state.notice = L.step3.pinBad; return render(); }
  if (state.safety === 'adult' && !state.pinSet && !/^\d{4}$/.test(pin)) { state.safety = 'family'; state.notice = L.step3.adultNeedPin; return render(); }
  if (state.learnOn !== true && state.learnOn !== false) { state.notice = L.step3.learnNeed || 'Choose whether the AI should learn.'; return render(); }
  const res = await api('POST', '/api/calm/setup', { lang: state.lang, game: state.game, ai: state.ai, safety: state.safety, pin, learnOn: state.learnOn === true });
  if (!res.data || res.status >= 400) { state.notice = (res.data && res.data.error) || L.common.saveFailed; return render(); }
  rememberToken(res.data.token);
  applyServer(res.data);
  state.pinDraft = ''; state.notice = ''; state.step = 'home'; render();
  startHomePoll();
}
function startHomePoll() {
  if (state.polling) return;
  state.polling = true;
  refreshConnect();
  if (state.ai === 'local') autoLocal();
  setInterval(() => { if (state.step === 'home' && document.visibilityState !== 'hidden') refreshConnect(); }, 4000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && state.step === 'home') refreshConnect(); });
}
async function checkSetup() {
  if (!state.ai && state.step === 2) { state.checkNote = ''; state.notice = L.step2.needChoice; return render(); }
  state.notice = '';
  const res = await api('POST', '/api/calm/check', {});
  const fallback = { local: L.step2.checkLocal, cloud: L.step2.checkCloud, none: L.step2.checkNone, agent: L.step2.checkAgent }[state.ai] || L.step2.checkLocal;
  const note = (res.data && res.data.summary) || fallback;
  if (state.step === 'home') state.homeNotice = note; else state.checkNote = note;
  render();
}
function openParent() {
  if (!state.setupDone) { state.notice = L.home.parentFirst; return render(); }
  state.notice = '';
  if (!state.pinSet) { state.step = 'parent'; return render(); }
  state.step = state.parentUnlocked ? 'parent' : 'gate';
  render();
}
async function unlock() {
  if (!state.pinSet) { state.notice = L.parent.pinMissing; return render(); }
  const res = await api('POST', '/api/calm/unlock', { pin: state.parentPinDraft });
  if (!res.data || res.status >= 400) { state.notice = (res.data && res.data.error) || L.parent.pinWrong; return render(); }
  rememberToken(res.data.token);
  state.parentPinDraft = ''; state.notice = ''; state.step = 'parent';
  const log = await api('GET', '/api/calm/log');
  if (log.data && Array.isArray(log.data.entries) && log.data.entries.length) state.logEntries = log.data.entries.map((e) => e.summary);
  render();
}
async function pushSafety() {
  const res = await api('POST', '/api/calm/safety', { safety: state.safety, activeProfile: state.activeProfile, proMode: state.proMode, toggles: state.toggles, blockText: state.blockText, profiles: state.profiles, bots: state.bots });
  if (!res.data || res.status >= 400) state.notice = (res.data && res.data.error) || L.common.saveFailed;
  else { state.notice = ''; applyServer(res.data); }
  render();
}
async function flipToggle(key) {
  if (key === 'lowSpec' || key === 'publicGuard' || key === 'streamer' || key === 'voiceOn' || key === 'patient') {
    state[key] = !flagOn(key);
    if (state.setupDone) {
      const res = await api('POST', '/api/calm/flags', { lowSpec: !!state.lowSpec, publicGuard: state.publicGuard !== false, streamer: !!state.streamer, voiceOn: !!state.voiceOn, patient: state.patient !== false });
      if (res.data && res.status < 400) applyServer(res.data);
    }
    return render();
  }
  const next = !state.toggles[key];
  if (key === 'block' && next && !state.blockText) state.blockText = L.parent.blockSample;
  state.toggles[key] = next;
  if (state.setupDone) await pushSafety(); else render();
}

async function confirmBonus(mins) {
  const pin = state.bonusPin;
  const amount = bonusLabel(Number(mins));
  if (!amount) return;
  if (!/^\d{4}$/.test(pin)) { state.homeNotice = L.parent.pinWrong; return render(); }
  const unlocked = await api('POST', '/api/calm/unlock', { pin });
  if (!unlocked.data || unlocked.status >= 400) { state.homeNotice = (unlocked.data && unlocked.data.error) || L.parent.pinWrong; return render(); }
  const res = await api('POST', '/api/calm/bonus', { minutes: Number(mins) }, unlocked.data.token);
  if (!res.data || res.status >= 400) { state.homeNotice = (res.data && res.data.error) || L.common.saveFailed; return render(); }
  applyServer(res.data);
  state.askingParent = false;
  state.bonusPin = '';
  if (res.data.added > 0 && res.data.quietPaused) state.homeNotice = L.home.bonusQuiet.replace('{amount}', amount);
  else if (res.data.added > 0) state.homeNotice = L.home.bonusDone.replace('{amount}', amount);
  else if (res.data.minutesLeft > 0) state.homeNotice = L.home.bonusAlready.replace('{mins}', String(res.data.minutesLeft));
  else state.homeNotice = L.home.bonusNone;
  render();
}
app.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled) return;
  const action = el.dataset.action;
  const value = el.dataset.value || '';
  if (action === 'lang') return setLang(value);
  if (action === 'game') { state.game = value; state.notice = ''; return render(); }
  if (action === 'ai') { state.ai = value; state.notice = ''; state.checkNote = ''; render(); if (value === 'local') autoLocal(); return; }
  if (action === 'pull-model') return startPull();
  if (action === 'pull-cancel') return cancelPull();
  if (action === 'try-pack') { const box = document.getElementById('starter-packs'); if (box) box.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
  if (action === 'play-choice-go' || action === 'play-line-go') return sendPlayLine(action === 'play-choice-go');
  if (action === 'guide-open') return openGuide();
  if (action === 'pack-start' || action === 'pack-stop' || action === 'pack-undo') {
    const lockKey = action === 'pack-start' ? ('pack-' + value) : action;
    if (clickLocked(lockKey)) return;
    state.clickLockUntil = state.clickLockUntil || {};
    state.clickLockUntil[lockKey] = Date.now() + 1800;
    el.disabled = true;
    setTimeout(() => { if (state.clickLockUntil) state.clickLockUntil[lockKey] = 0; if (state.step === 'home') render(); }, 1800);
    return startPack(action === 'pack-start' ? value : (action === 'pack-stop' ? 'stop' : 'undo'));
  }
  if (action === 'helper-send') return sendHelper();
  if (action === 'helper-chip') {
    state.helperDraft = { bedrock: L.home.chipBedrock, esc: L.home.chipEsc, pack: L.home.chipPack, http: L.home.chipHttp, npc: L.home.chipNpc, friends: L.home.chipFriends }[value] || '';
    return sendHelper();
  }
  if (action === 'start-ollama') return launchNow('ollama');
  if (action === 'recheck-ai') return refreshAi();
  if (action === 'recheck-connect') return refreshConnect();
  if (action === 'save-key') return saveCloudKey();
  if (action === 'launch-minecraft') return launchNow('minecraft');
  if (action === 'launch-roblox') return launchNow('roblox_starter');
  if (action === 'home-tab') { if (value === 'minecraft' || value === 'roblox') state.homeTab = value; render(); return refreshConnect(); }
  if (action === 'world-eula' || action === 'world-start') {
    if (clickLocked(action)) return;
    state.clickLockUntil = state.clickLockUntil || {};
    state.clickLockUntil[action] = Date.now() + 700;
    el.disabled = true;
    el.dataset.lock = '1';
    setTimeout(() => { if (state.clickLockUntil) state.clickLockUntil[action] = 0; if (state.step === 'home') render(); }, 700);
    return action === 'world-eula' ? acceptWorld() : startWorld();
  }
  if (action === 'world-stop') return stopWorld();
  if (action === 'world-mode') return setWorldMode(value);
  if (action === 'copy-join') return copyJoin();
  if (action === 'copy-agent-mcp') return copyAgentLink(agentMcpUrl());
  if (action === 'copy-agent-help') return copyAgentLink(agentHelpUrl());
  if (action === 'mate-join') return joinMate();
  if (action === 'learn') { state.learnOn = value === 'yes'; return render(); }
  if (action === 'safety') return pickSafety(value);
  if (action === 'back') { state.notice = ''; state.step = state.step === 3 ? 2 : 1; return render(); }
  if (action === 'next') return goNext();
  if (action === 'check') return checkSetup();
  if (action === 'finish') return finish();
  if (action === 'start') return (async () => { if (state.ai === 'local') await autoLocal(); const res = await api('POST', '/api/calm/bridge', { action: 'start' }); if (!res.data || res.status >= 400) { state.running = false; state.homeNotice = (res.data && res.data.error) || L.common.saveFailed; return render(); } applyServer(res.data); state.homeNotice = ''; render(); refreshConnect(); })();
  if (action === 'stop') return (async () => { const res = await api('POST', '/api/calm/bridge', { action: 'stop' }); if (res.data && res.data.ok !== false) applyServer(res.data); state.running = false; state.homeNotice = ''; render(); })();
  if (action === 'check-home') { if (!state.running) return; return checkSetup(); }
  if (action === 'live') return (async () => { if (!state.running) return; const res = await api('POST', '/api/calm/live', {}); state.homeNotice = (res.data && (res.data.summary || res.data.error)) || L.home.liveResult; render(); })();
  if (action === 'bonus-ask') {
    if (!state.pinSet) { state.homeNotice = L.home.bonusNeedPin; return render(); }
    state.askingParent = true; state.bonusPin = ''; state.homeNotice = ''; return render();
  }
  if (action === 'bonus-confirm') return confirmBonus(value);
  if (action === 'bonus-cancel') { state.askingParent = false; state.bonusPin = ''; state.homeNotice = ''; return render(); }
  if (action === 'simple-profile') { if (['young', 'older', 'guest', 'adult'].includes(value)) state.simpleProfile = value; return render(); }
  if (action === 'active-profile') return (async () => {
    const res = await api('POST', '/api/calm/profile', { profile: value });
    if (res.status >= 400) { state.notice = (res.data && res.data.error) || L.common.saveFailed; return render(); }
    applyServer(res.data); state.activeProfile = value; state.safety = value === 'adult' ? 'adult' : 'family'; render();
  })();
  if (action === 'extra-blocks') return (async () => {
    const id = el.dataset.profile;
    const on = !(state.profiles[id] && state.profiles[id].extraBlocks);
    const res = await api('POST', '/api/calm/extra-blocks', { profile: id, on });
    if (res.status >= 400) { state.notice = (res.data && res.data.error) || L.common.saveFailed; return render(); }
    applyServer(res.data); render();
  })();
  if (action === 'fight-ok') return (async () => {
    const id = el.dataset.profile;
    const on = !(state.profiles[id] && state.profiles[id].fightOk);
    const res = await api('POST', '/api/calm/fight', { profile: id, on });
    if (res.status >= 400) { state.notice = (res.data && res.data.error) || L.common.saveFailed; return render(); }
    applyServer(res.data); render();
  })();
  if (action === 'controller') return (async () => {
    const res = await api('POST', '/api/calm/controller', {});
    state.controllerOn = !!(res.data && res.data.ready);
    state.controllerNote = (res.data && (res.data.message || res.data.error)) || L.common.saveFailed;
    render();
  })();
  if (action === 'learn-open') return (async () => {
    const res = await api('POST', '/api/calm/learn-open', {});
    state.notice = (res.data && (res.data.folder || res.data.error)) || '';
    render();
  })();
  if (action === 'learn-folder') return (async () => {
    const input = document.getElementById('learn-folder');
    const folder = input ? input.value.trim() : '';
    const res = await api('POST', '/api/calm/learn-folder', { folder });
    if (res.status >= 400) { state.notice = (res.data && res.data.error) || L.common.saveFailed; return render(); }
    state.lessonsFolder = res.data.folder; state.notice = L.parent.learnFolderSaved || 'Learning folder saved. Old lessons were kept.'; render();
  })();
  if (action === 'school-toggle') {
    const id = el.dataset.profile;
    if (!state.parentUnlocked || !state.profiles[id]) return;
    state.profiles[id].schoolNights = state.profiles[id].schoolNights !== true;
    return state.setupDone ? pushSafety() : render();
  }
  if (action === 'safety-mode') {
    if (!state.parentUnlocked) { state.step = 'gate'; return render(); }
    if (value === 'adult' || value === 'family') state.safety = value;
    return state.setupDone ? pushSafety() : render();
  }
  if (action === 'schedule-toggle') {
    const id = el.dataset.profile;
    if (!state.parentUnlocked || !state.profiles[id]) return;
    state.profiles[id].scheduleOn = state.profiles[id].scheduleOn !== true;
    return state.setupDone ? pushSafety() : render();
  }
  if (action === 'quiet-toggle') {
    const id = el.dataset.profile;
    if (!state.profiles[id]) return;
    state.profiles[id].quietOn = state.profiles[id].quietOn !== true;
    return state.setupDone ? pushSafety() : render();
  }
  if (action === 'parent') return openParent();
  if (action === 'home') { state.notice = ''; state.step = state.setupDone ? 'home' : 1; return render(); }
  if (action === 'edit') { state.notice = ''; state.step = 1; return render(); }
  if (action === 'unlock') return unlock();
  if (action === 'lock') { try { sessionStorage.removeItem('sab-parent-token'); } catch { /* already locked */ } try { document.cookie = 'sab-parent-token=; path=/; max-age=0; SameSite=Strict'; } catch { /* the cookie may already be gone */ } state.parentUnlocked = false; state.parentPinDraft = ''; clearSavedNotes(); state.step = 'gate'; return render(); }
  if (action === 'mode') { state.simpleFocus = null; state.proMode = value === 'pro'; return state.setupDone ? pushSafety() : render(); }
  if (action === 'play-time') return savePlayTime(Number(value));
  if (action === 'play-custom') return savePlayTime(Number((document.getElementById('play-custom') || {}).value));
  if (action === 'pin-set') return setPinLater();
  if (action === 'pin-change') return changePin();
  if (action === 'pin-reset-start') return startPinReset();
  if (action === 'pin-reset') return finishPinReset();
  if (action === 'simple-edit') {
    if (!state.parentUnlocked) { state.step = state.pinSet ? 'gate' : 'parent'; return render(); }
    const id = el.dataset.profile;
    const key = el.dataset.key;
    if (!['young', 'older', 'guest', 'adult'].includes(id) || !['filter', 'quietOn', 'start', 'end', 'scary', 'gore', 'violence', 'language', 'scheduleOn', 'scheduleStart', 'scheduleEnd'].includes(key)) return;
    state.simpleFocus = { profile: id, key };
    return render();
  }
  if (action === 'simple-back') { state.simpleFocus = null; return render(); }
  if (action === 'preset-defaults' || action === 'preset-all-off') {
    if (!state.parentUnlocked) { state.step = 'gate'; return render(); }
    if (action === 'preset-all-off') { state.safety = 'adult'; state.activeProfile = 'adult'; }
    const level = action === 'preset-all-off' ? 0 : 80;
    for (const id of ['young', 'older', 'guest']) {
      state.profiles[id].filter = level;
      state.profiles[id].scary = level;
      state.profiles[id].gore = action === 'preset-all-off' ? 0 : 90;
      state.profiles[id].violence = level;
      state.profiles[id].language = action === 'preset-all-off' ? 0 : 90;
    }
    if (action === 'preset-all-off') { state.safety = 'adult'; state.activeProfile = 'adult'; }
    return state.setupDone ? pushSafety() : render();
  }
  if (action === 'toggle') return flipToggle(value);
  if (action === 'updates') return (async () => {
    const res = await api('POST', '/api/calm/updates', {});
    const data = res.data || {};
    state.updateNote = data.offline ? data.message : (data.upToDate ? (data.message || "You're up to date. You are on " + (data.current || '') + '.') : (data.steps || []).join(' '));
    if (!state.updateNote) state.updateNote = data.message || L.parent.updatesHint;
    render();
  })();
  if (action === 'forget') return (async () => { const res = await api('POST', '/api/calm/forget', {}); state.updateNote = res.status < 400 ? L.parent.forgetHint : ((res.data && res.data.error) || L.common.saveFailed); render(); })();
  if (action === 'game-master') return (async () => { const res = await api('POST', '/api/calm/game-master', {}); state.gameMasterNote = res.status < 400 ? res.data.riddle : ((res.data && res.data.error) || L.common.saveFailed); render(); })();
  if (action === 'preview-skill') return (async () => {
    const res = await api('POST', '/api/calm/skills/preview', { skill: state.skillDraft || null });
    if (!res.data || res.status >= 400) { state.skillNote = (res.data && res.data.error) || L.parent.skillsHint; state.skillReady = ''; return render(); }
    state.skillReady = res.data.id; state.skillNote = [res.data.title, res.data.description, res.data.target, (res.data.actions || []).join(', '), (res.data.blocks || []).join(', ')].filter(Boolean).join(' · '); render();
  })();
  if (action === 'approve-skill') return (async () => {
    const res = await api('POST', '/api/calm/skills/approve', { id: state.skillReady });
    state.skillNote = res.data && res.data.ok ? L.parent.approve : ((res.data && res.data.error) || L.parent.skillsHint);
    if (res.data && res.data.ok) state.skillReady = '';
    render();
  })();
  if (action === 'test-rules') return (async () => {
    const res = await api('POST', '/api/calm/test-rules', {});
    if (!res.data || res.status >= 400) { state.testResult = (res.data && res.data.error) || L.parent.testResult; return render(); }
    const missed = (res.data.cases || []).filter((c) => !c.pass).map((c) => c.name);
    state.testResult = res.data.summary + (missed.length ? ' ' + missed.join(', ') + '.' : '');
    render();
  })();
});
app.addEventListener('input', (e) => {
  const t = e.target;
  if (t.id === 'pin' || t.id === 'parent-pin' || t.id === 'bonus-pin') {
    const clean = String(t.value).replace(/\D/g, '').slice(0, 4);
    if (t.value !== clean) t.value = clean;
    if (t.id === 'pin') state.pinDraft = clean;
    else if (t.id === 'bonus-pin') state.bonusPin = clean;
    else state.parentPinDraft = clean;
    return;
  }
  if (t.id === 'blocklist') { state.blockText = t.value; return; }
  if (t.id === 'skill-paste') { state.skillDraft = t.value; return; }
  if (t.id === 'cloud-key') {
    state.keyDraft = t.value;
    const k = t.value.trim();
    const guess = k.startsWith('AIza') ? 'gemini' : k.startsWith('sk-ant-') ? 'anthropic' : k.startsWith('xai-') ? 'xai' : k.startsWith('sk-') ? 'openai' : '';
    if (guess) {
      state.cloudProvider = guess;
      const sel = document.getElementById('cloud-provider');
      if (sel) sel.value = guess;
      const link = document.getElementById('key-page');
      const pages = { gemini: 'https://aistudio.google.com/apikey', openai: 'https://platform.openai.com/api-keys', anthropic: 'https://console.anthropic.com/settings/keys', xai: 'https://console.x.ai/' };
      if (link) link.href = pages[guess];
    }
    return;
  }
  if (t.id === 'helper-text') { state.helperDraft = t.value; return; }
  if (t.id === 'cloud-provider') { state.cloudProvider = ['gemini', 'openai', 'anthropic', 'xai'].includes(t.value) ? t.value : 'gemini'; return; }
  if (t.id === 'ai-model') { state.aiModel = t.value; api('POST', '/api/calm/ai-model', { model: t.value }); return; }
  if (t.dataset.profile && state.profiles[t.dataset.profile]) {
    state.profiles[t.dataset.profile][t.dataset.key] = t.type === 'range' ? Number(t.value) : t.value;
  }
});
app.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  if (e.target.id === 'pin') { e.preventDefault(); finish(); }
  if (e.target.id === 'parent-pin') { e.preventDefault(); unlock(); }
  if (e.target.id === 'bonus-pin') { e.preventDefault(); }
});

app.addEventListener('input', (e) => {
  const t = e.target;
  if (t.id === 'mate-pin') state.matePin = t.value;
  if (t.id === 'mate-host') state.mateHost = t.value;
  if (t.id === 'mate-owner') state.mateOwner = t.value;
  if (t.id === 'world-version') { state.worldVersion = t.value; render(); }
});
app.addEventListener('change', (e) => {
  const t = e.target;
  if (t.id === 'world-version') { state.worldVersion = t.value; render(); }
  if (t.dataset && t.dataset.profile && state.profiles[t.dataset.profile]) {
    state.profiles[t.dataset.profile][t.dataset.key] = t.type === 'range' ? Number(t.value) : t.value;
    if (state.setupDone) pushSafety();
  }
  if (t.dataset && t.dataset.bot && state.bots && state.bots[t.dataset.bot]) {
    state.bots[t.dataset.bot][t.dataset.key] = t.type === 'range' ? Number(t.value) : t.value;
    if (state.setupDone) pushSafety();
  }
  if (t.id === 'blocklist') { state.blockText = t.value; if (state.setupDone) pushSafety(); }
  if (t.id === 'eula-tick') state.eulaTick = !!t.checked;
  if (t.id === 'mate-pin') state.matePin = t.value;
  if (t.id === 'mate-host') state.mateHost = t.value;
  if (t.id === 'mate-owner') state.mateOwner = t.value;
  if (t.id === 'skill-paste') state.skillDraft = t.value;
  if (t.id === 'skill-file' && t.files && t.files[0]) {
    const reader = new FileReader();
    reader.onload = () => { state.skillDraft = String(reader.result || ''); render(); };
    reader.readAsText(t.files[0]);
  }
});
async function refreshAi() {
  const res = await api('GET', '/api/calm/ai-status');
  if (res.data && res.status < 400) {
    state.aiBadge = res.data.badge || '';
    state.aiModels = Array.isArray(res.data.models) ? res.data.models : [];
    if (res.data.model) state.aiModel = res.data.model;
    else if (!state.aiModel && state.aiModels[0]) state.aiModel = state.aiModels[0];
  }
  render();
}
async function autoLocal() {
  await refreshAi();
  if (!/running/i.test(state.aiBadge || '')) {
    await api('POST', '/api/calm/launch', { target: 'ollama' });
    await new Promise((r) => setTimeout(r, 800));
    await refreshAi();
  }
}
async function startPull() {
  if (state.pulling) return;
  state.pulling = true; state.pullPercent = 0; state.pullError = ''; state.pullFails = 0; render();
  const res = await api('POST', '/api/calm/pull-model', { model: 'llama3.2' });
  if (!res.data || res.status >= 400) { state.pulling = false; state.pullError = (res.data && res.data.error) || L.common.saveFailed; return render(); }
  const tick = async () => {
    let st;
    try { st = await api('GET', '/api/calm/pull-status'); state.pullFails = 0; }
    catch { state.pullFails = (state.pullFails || 0) + 1; if (state.pullFails >= 3) { state.pulling = false; state.pullError = L.common.saveFailed; return render(); } setTimeout(tick, 700); return; }
    if (st.data && typeof st.data.percent === 'number') state.pullPercent = Math.max(state.pullPercent || 0, st.data.percent);
    if (st.data && st.data.stage) state.pullStage = st.data.stage;
    if (st.data && st.data.cancelled) { state.pulling = false; return render(); }
    if (st.data && st.data.done) { state.pulling = false; await refreshAi(); await refreshConnect(); return; }
    if (st.data && st.data.error) { state.pulling = false; state.pullError = st.data.error; return render(); }
    render();
    setTimeout(tick, 700);
  };
  tick();
}
async function cancelPull() {
  await api('POST', '/api/calm/pull-model/cancel', {});
  state.pulling = false; state.pullError = '';
  render();
}
async function refreshConnect() {
  if (document.visibilityState === 'hidden') return;
  const res = await api('GET', '/api/calm/connect-status?tab=' + encodeURIComponent(homeTab()));
  if (res.data && res.status < 400) {
    state.aiReady = !!res.data.aiReady;
    state.gameOpen = !!res.data.gameOpen;
    state.gameReady = !!res.data.gameReady;
    state.lanWorldFound = !!res.data.lanWorldFound;
    if (res.data.world) state.world = res.data.world;
    if (res.data.guide) state.helperGuide = res.data.guide;
    if (res.data.world && res.data.world.version && !state.worldVersion) state.worldVersion = res.data.world.version;
    if (res.data.world && res.data.world.ready && /Starting /.test(state.launchNote || '')) state.launchNote = (res.data.world.version || '') + ' private world is ready — join localhost in Minecraft.';
    if (res.data.world && res.data.world.gameMode) state.worldMode = res.data.world.gameMode;
    if (res.data.miniGame) state.miniGame = res.data.miniGame;
  }
  try {
    const saved = await api('GET', '/api/calm/play-choices');
    if (saved.data && saved.status < 400) {
      state.savedBuilds = Array.isArray(saved.data.savedBuilds) ? saved.data.savedBuilds : [];
      state.emptySavedMessage = saved.data.emptySavedMessage || 'No saved builds yet. Build something, then type !save.';
    }
  } catch { /* the dropdown still lists the built-in choices */ }
  if (state.step === 'home' && typingNow()) return;
  render();
}
async function launchNow(target) {
  const action = target === 'ollama' ? 'start-ollama' : target === 'minecraft' ? 'launch-minecraft' : 'launch-roblox';
  state.openingUntil = state.openingUntil || {};
  state.openingUntil[action] = Date.now() + 6000;
  render();
  const res = await api('POST', '/api/calm/launch', { target });
  const data = res.data || {};
  state.launchNote = data.message || data.error || L.common.saveFailed;
  state.missing = state.missing || {};
  if (data.installed === false) state.missing[target === 'roblox_starter' ? 'roblox' : target] = true;
  else if (data.ok) state.missing[target === 'roblox_starter' ? 'roblox' : target] = false;
  if (data.opened) state.gameOpen = true;
  if (state.step === 2) state.checkNote = state.launchNote;
  render();
  if (target === 'ollama') setTimeout(refreshAi, 800);
}
async function acceptWorld() {
  const tick = document.getElementById('eula-tick');
  if (tick) state.eulaTick = !!tick.checked;
  if (!state.eulaTick) { state.launchNote = L.home.eulaNeed; return render(); }
  const res = await api('POST', '/api/calm/world/eula', { accept: true });
  state.world = res.data || state.world;
  state.launchNote = res.status < 400 ? L.home.eulaDone : ((res.data && res.data.error) || L.common.saveFailed);
  render();
}
async function startWorld() {
  const picked = document.getElementById('world-version');
  if (picked) state.worldVersion = picked.value;
  const res = await api('POST', '/api/calm/world/start', { version: state.worldVersion || '' });
  state.world = res.data && res.data.ready !== undefined ? res.data : state.world;
  state.launchNote = (res.data && (res.data.message || res.data.error)) || '';
  render();
  refreshConnect();
}
async function stopWorld() {
  const res = await api('POST', '/api/calm/world/stop', {});
  state.world = res.data || state.world;
  render();
}
async function setWorldMode(mode) {
  const next = mode === 'survival' ? 'survival' : 'creative';
  const res = await api('POST', '/api/calm/world/mode', { mode: next });
  if (res.data && res.status < 400) {
    state.worldMode = res.data.worldMode || next;
    if (res.data.ready !== undefined) state.world = res.data;
    state.launchNote = 'Private world mode: ' + state.worldMode;
  } else state.launchNote = (res.data && res.data.error) || L.common.saveFailed;
  render();
}
async function startPack(id) {
  state.packNote = 'Building…';
  render();
  const res = await api('POST', '/api/calm/starter', { id, game: homeTab() });
  const data = res.data || {};
  if (data.ok) state.packNote = 'Done. ' + (data.reply || '');
  else state.packNote = data.reply || data.error || 'That build did not finish.';
  if (data.miniGame) state.miniGame = data.miniGame;
  else if (id === 'stop' || id === 'undo') state.miniGame = { active: false, id: '', game: '' };
  else if (data.ok && ['obby', 'race', 'hide', 'riddle', 'carnival', 'tag'].includes(id)) state.miniGame = { active: true, id, game: homeTab() };
  render();
  const note = document.getElementById('pack-note');
  if (note) note.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
async function sendPlayLine(fromChoice) {
  const choice = document.getElementById('play-choice');
  const typed = document.getElementById('play-text');
  if (typed) state.playDraft = typed.value;
  const id = fromChoice && choice ? choice.value : '';
  if (fromChoice && id === 'saved-none') {
    state.playNote = state.emptySavedMessage || 'No saved builds yet. Build something, then type !save.';
    render();
    return;
  }
  const text = fromChoice ? '' : (state.playDraft || '');
  state.playNote = 'Building…';
  render();
  const res = await api('POST', '/api/calm/play-line', { id, text, game: homeTab() });
  const data = res.data || {};
  state.playNote = data.ok ? ('Done. ' + (data.reply || '')) : (data.reply || data.error || 'That build did not finish.');
  render();
}
async function openGuide() {
  const res = await api('GET', '/api/calm/guide');
  const pages = res.data && Array.isArray(res.data.pages) ? res.data.pages : [];
  state.guideNote = pages.length ? pages.map((p) => p.text).join(' ') : 'The Guide Book is not ready yet.';
  render();
}
async function copyJoin() {
  try { await navigator.clipboard.writeText('localhost'); state.launchNote = L.home.copied; }
  catch { state.launchNote = 'localhost'; }
  render();
}
async function copyAgentLink(link) {
  try { await navigator.clipboard.writeText(link); state.homeNotice = link; state.checkNote = link; }
  catch { state.homeNotice = link; state.checkNote = link; }
  render();
}
async function joinMate() {
  const pin = document.getElementById('mate-pin');
  const host = document.getElementById('mate-host');
  const owner = document.getElementById('mate-owner');
  if (pin) state.matePin = pin.value;
  if (host) state.mateHost = host.value;
  if (owner) state.mateOwner = owner.value;
  const res = await api('POST', '/api/calm/mate-world', { pin: state.matePin, host: state.mateHost, owner: state.mateOwner });
  state.mateNote = res.status < 400 ? (res.data.warning || L.home.mateOk) : ((res.data && res.data.error) || L.common.saveFailed);
  state.matePin = '';
  render();
}
async function savePlayTime(minutes) {
  const res = await api('POST', '/api/calm/play-time', { minutes });
  state.timeNote = res.status < 400 ? L.parent.saved : ((res.data && res.data.error) || L.common.saveFailed);
  if (res.data && typeof res.data.sessionMinutes === 'number') state.sessionMinutes = res.data.sessionMinutes;
  if (res.data && typeof res.data.minutesLeft === 'number') state.minutes = res.data.minutesLeft;
  render();
}
async function setPinLater() {
  const pin = ((document.getElementById('pin-new') || {}).value || '').trim();
  const res = await api('POST', '/api/calm/pin/set', { pin });
  state.pinNote = res.status < 400 ? L.parent.saved : ((res.data && res.data.error) || L.common.saveFailed);
  if (res.data && res.data.token) rememberToken(res.data.token);
  if (res.status < 400) state.pinSet = true;
  render();
}
async function changePin() {
  const pin = ((document.getElementById('pin-now') || {}).value || '').trim();
  const next = ((document.getElementById('pin-next') || {}).value || '').trim();
  const res = await api('POST', '/api/calm/pin/change', { pin, next });
  state.pinNote = res.status < 400 ? L.parent.saved : ((res.data && res.data.error) || L.common.saveFailed);
  if (res.data && res.data.token) rememberToken(res.data.token);
  render();
}
async function startPinReset() {
  const res = await api('POST', '/api/calm/pin/reset-start', {});
  state.pinNote = (res.data && (res.data.message || res.data.error)) || L.common.saveFailed;
  render();
}
async function finishPinReset() {
  const code = ((document.getElementById('pin-code') || {}).value || '').trim();
  const pin = ((document.getElementById('pin-next') || document.getElementById('pin-new') || {}).value || '').trim();
  const res = await api('POST', '/api/calm/pin/reset', { code, pin });
  state.pinNote = res.status < 400 ? L.parent.saved : ((res.data && res.data.error) || L.common.saveFailed);
  if (res.data && res.data.token) rememberToken(res.data.token);
  render();
}
async function sendHelper() {
  const res = await api('POST', '/api/calm/helper', { text: state.helperDraft || '', game: homeTab() });
  state.helperReply = (res.data && res.data.reply) || ((res.data && res.data.error) || L.common.saveFailed);
  render();
}
async function saveCloudKey() {
  const res = await api('POST', '/api/calm/ai-key', { provider: state.cloudProvider, key: state.keyDraft });
  state.keyDraft = '';
  state.keyNote = res.status < 400 ? L.step2.keySaved.replace('{suffix}', res.data.suffix || '') : ((res.data && res.data.error) || L.common.saveFailed);
  if (res.status < 400 && res.data && res.data.verified) state.aiReady = true;
  render();
}
async function boot() {
  try {
    const res = await fetch('/api/calm/state');
    const data = await res.json();
    if (data && data.setupDone) {
      applyServer(data);
      state.step = 'home';
      let token = '';
      try { token = sessionStorage.getItem('sab-parent-token') || ''; } catch { token = ''; }
      if (token && data.pinSet) {
        const log = await api('GET', '/api/calm/log');
        if (log.status === 200) {
          state.parentUnlocked = true;
          if (Array.isArray(log.data.entries) && log.data.entries.length) state.logEntries = log.data.entries.map((e) => e.summary);
        } else { try { sessionStorage.removeItem('sab-parent-token'); } catch { /* already gone */ } }
      }
    }
  } catch { /* a missing save still opens the wizard */ }
  try {
    await loadLocale(state.lang); render();
    if (state.step === 'home') startHomePoll();
  }
  catch {
    app.dataset.ready = '0';
    app.innerHTML = '<p class="notice">The language file could not be read. Refresh this page.</p>';
  }
}
boot();
