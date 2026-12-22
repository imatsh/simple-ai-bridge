// Playable starter mini-games for Minecraft and Roblox.
// What this file does: names the games, writes kid-safe replies, and checks riddle answers.
// What it never does: no network calls, no telemetry, no npm packages.
import { RIDDLES } from './pro-modes.mjs';

export const MINI_GAMES = ['obby', 'race', 'hide', 'riddle', 'carnival', 'tag', 'treasure'];
export const STARTER_BUILDS = ['house', 'tower', 'castle', 'bridge', 'arch', 'ferris', 'cottage', 'cabin'];
export const ROBLOX_STARTER_BUILDS = [...STARTER_BUILDS];
export const WHOLE_MENU = /^!?\s*(menu|help|games)[.!?]*$/i;
export const PLAY_LINE = /^!?\s*play(?:\s+([A-Za-z][A-Za-z0-9_-]*))?[.!?]*$/i;
export const STOP_LINE = /^!?\s*stop(?:\s+(?:the\s+)?(?:game|mini-?game))?[.!?]*$/i;
export const HINT_LINE = /^!?\s*hint[.!?]*$/i;

const GAME_ALIAS = {
  obby: 'obby',
  obstacle: 'obby',
  parkour: 'obby',
  race: 'race',
  racing: 'race',
  hide: 'hide',
  seek: 'hide',
  hideseek: 'hide',
  'hide-and-seek': 'hide',
  riddle: 'riddle',
  riddles: 'riddle',
  carnival: 'carnival',
  rides: 'carnival',
  tag: 'tag',
  tig: 'tag',
  treasure: 'treasure',
  hunt: 'treasure',
};

export function articleFor(word) {
  return /^[aeiou]/i.test(String(word || '')) ? 'an' : 'a';
}

export function builtBeside(shape) {
  const name = String(shape || 'build');
  if (name === 'ferris') return 'I built a ferris wheel beside you. Type !undo to put it back.';
  return 'I built ' + articleFor(name) + ' ' + name + ' beside you. Type !undo to put it back.';
}

export function wholeMenuCommand(text) {
  const hit = String(text || '').trim().match(WHOLE_MENU);
  return hit ? hit[1].toLowerCase() : '';
}

export function parseMiniGameName(text) {
  const raw = String(text || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '');
  return GAME_ALIAS[raw] || (MINI_GAMES.includes(raw) ? raw : '');
}

export function parsePlayRequest(text) {
  const raw = String(text || '').trim();
  const hit = raw.match(PLAY_LINE);
  if (!hit) return null;
  const asked = String(hit[1] || '').trim();
  return { cmd: 'play', game: parseMiniGameName(asked), asked };
}

export function isStopRequest(text) {
  return STOP_LINE.test(String(text || '').trim());
}

export function isHintRequest(text) {
  return HINT_LINE.test(String(text || '').trim());
}

export function isGameTalk(text) {
  const q = String(text || '').toLowerCase();
  if (/\b(play music|play guitar|play song|play a song)\b/.test(q)) return false;
  if (/\b(mini-?games?|obby|riddle|carnival|hide and seek|tag|treasure)\b/.test(q)) return true;
  if (/\b(play a game|play games|do you have (any )?games|what games)\b/.test(q)) return true;
  if (/\bgames?\b/.test(q) && /\b(play|have|any|them)\b/.test(q)) return true;
  return false;
}

export function gamesListLines() {
  return [
    'Mini-games: obby, race, hide, riddle, carnival, tag, treasure.',
    'Try !play obby. Type !done at the finish, !tag in tag, !stop to stop a game, or !undo to put the last build back.',
  ];
}

export function gamesListReply() {
  return gamesListLines().join(' ');
}

export function minecraftMenuLines() {
  return [
    'Commands: !menu  !help  !games  !guide  !stop  !undo  !save  !load  !done  !tag',
    '!build tower  !build house  !build cottage  !build cabin  !build arch  !build bridge  !build castle  !build ferris',
    '!play obby  !play race  !play hide  !play riddle  !play carnival  !play tag  !play treasure',
    '!pack family_flat  !pack fort_battle  !pack streamer_stage  !pack mega_collab  !fly  !race',
    '!creative  !survival  !day  !clear',
    'Or say "build a tower here". Type !undo to put the last build back. Type !games to see mini-games.',
  ];
}

export function robloxMenuLines() {
  return [
    'Commands: !menu  !help  !games  !guide  !build house  !build cottage  !build tower  !build castle  !build bridge  !build arch  !build ferris  !play obby  !play race  !play hide  !play riddle  !play carnival  !play tag  !play treasure  !save  !load  !done  !tag  !stop  !undo',
    'Or say "build a tower here". Type !undo to put the last build back. Type !games to see mini-games.',
  ];
}

export function playReply(game) {
  if (game === 'obby') return 'I spawned a safe obstacle course in front of you, with jumps, platforms, checkpoints, and a finish pad. That is how most obbies work. Countdown: 3, 2, 1, go! Type !done at the finish. Type !stop to clear it, or !undo.';
  if (game === 'race') return 'I spawned a sprint course in front of you, with a start marker and a finish marker. Countdown: 3, 2, 1, go! Type !done at the finish. Type !stop to clear it, or !undo.';
  if (game === 'hide') return 'I spawned hiding spots and a mini arena. Hide-and-seek countdown: 10, 9, 8... Ready or not! Type !done when you are found or safe. Type !stop to clear it, or !undo.';
  if (game === 'carnival') return 'I spawned the carnival ride in front of you. Type !stop to clear it, or !undo.';
  if (game === 'tag') return 'Tag is ready. Countdown: 3, 2, 1, go! One player is It. Type !done when someone is tagged. Type !stop to clear it, or !undo.';
  if (game === 'treasure') return 'Treasure hunt is ready. A chest is hidden nearby, sometimes buried or in a little mountain. Follow the hot and cold hints. Type !stop to clear it, or !undo.';
  if (game === 'riddle') return '';
  return gamesListReply();
}

export function stopReply(hadGame) {
  return hadGame ? 'Stopped. The mini-game is cleared.' : 'There is no mini-game running.';
}

export function pickRiddle(index = 0) {
  const i = Math.abs(Math.floor(Number(index) || 0)) % RIDDLES.length;
  return RIDDLES[i];
}

export function riddlePrompt(riddle) {
  return 'Riddle: ' + riddle.q + ' Type your answer in chat, or type hint. Type !stop to end the riddle.';
}

export function riddleHint(riddle) {
  const answer = String((riddle && riddle.a && riddle.a[0]) || '');
  if (!answer) return 'Try a short, simple word.';
  return 'Hint: it starts with ' + answer[0] + ' and has ' + answer.length + ' letters.';
}

export function riddleAnswered(riddle, text) {
  const t = String(text || '').toLowerCase().replace(/[^a-z ]/g, '').trim();
  if (!t || !riddle || !Array.isArray(riddle.a)) return false;
  return riddle.a.some((answer) => {
    const want = String(answer || '').toLowerCase().replace(/[^a-z ]/g, '').trim();
    return want && (t === want || new RegExp('\\b' + want.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(t));
  });
}

export function riddleWinReply(riddle) {
  const reward = riddle && riddle.reward ? riddle.reward.replace(/_/g, ' ') : 'a cookie';
  return 'Yes! You solved the riddle. Your reward is ' + reward + '. Type !play riddle for another one, or !stop.';
}

export function riddleMissReply() {
  return 'Not quite. Try again, type hint, or type !stop.';
}

export function createRiddleSession() {
  let current = null;
  let next = 0;
  return {
    active() { return !!current; },
    current() { return current; },
    start() {
      current = pickRiddle(next);
      next += 1;
      return current;
    },
    stop() {
      const had = !!current;
      current = null;
      return had;
    },
    hint() {
      return current ? riddleHint(current) : 'There is no riddle running. Type !play riddle.';
    },
    answer(text) {
      if (!current) return { ok: false, reply: '' };
      if (riddleAnswered(current, text)) {
        const won = current;
        current = null;
        return { ok: true, correct: true, reply: riddleWinReply(won), reward: won.reward || 'cookie' };
      }
      return { ok: true, correct: false, reply: riddleMissReply() };
    },
  };
}

export function starterPacks({ roblox = false } = {}) {
  const builds = (roblox ? ROBLOX_STARTER_BUILDS : STARTER_BUILDS).map((id) => ({
    id,
    kind: 'build',
    title: id === 'ferris' ? 'Ferris wheel' : id[0].toUpperCase() + id.slice(1),
    button: 'Build now',
    cue: 'Try: !build ' + id,
  }));
  const games = MINI_GAMES.map((id) => ({
    id,
    kind: 'game',
    title: id === 'hide' ? 'Hide and Seek' : id === 'tag' ? 'Tag' : id[0].toUpperCase() + id.slice(1),
    button: 'Play now',
    cue: 'Try: !play ' + id,
  }));
  return [...builds, ...games];
}

export function connectGamePrompt() {
  return 'Start or connect a game first. For Minecraft, press Start Private World (This PC only) and join with localhost. For Roblox, open starter.rbxlx in Roblox Studio and press Play.';
}
