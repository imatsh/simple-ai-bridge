// Simple home dropdown, typing box, and parent-only command rules.
// What this file does: lists play choices, blocks parent-only lines from the child typing box, and names progress words.
// What it never does: no network calls, no telemetry, no npm packages.

export const PARENT_ONLY = new Set(['creative', 'survival', 'stop-world', 'delete', 'pin', 'eula', 'controller']);

export const PLAY_CHOICES = [
  { id: 'house', kind: 'build', title: 'House' },
  { id: 'cottage', kind: 'build', title: 'Cosy Cottage' },
  { id: 'cabin', kind: 'build', title: 'Log Cabin' },
  { id: 'tower', kind: 'build', title: 'Lookout Tower' },
  { id: 'castle', kind: 'build', title: 'Castle' },
  { id: 'bridge', kind: 'build', title: 'Bridge' },
  { id: 'arch', kind: 'build', title: 'Arch' },
  { id: 'ferris', kind: 'build', title: 'Ferris wheel' },
  { id: 'treehouse', kind: 'build', title: 'Treehouse' },
  { id: 'fountain', kind: 'build', title: 'Town Fountain' },
  { id: 'garden', kind: 'build', title: 'Flower Garden' },
  { id: 'statue', kind: 'build', title: 'Hero Statue' },
  { id: 'secret_base', kind: 'build', title: 'Secret Base' },
  { id: 'market_stall', kind: 'build', title: 'Market Stall' },
  { id: 'village_square', kind: 'build', title: 'Village Square' },
  { id: 'manor', kind: 'build', title: 'Manor house' },
  { id: 'keep', kind: 'build', title: 'Castle keep' },
  { id: 'huge_castle', kind: 'build', title: 'Huge castle' },
  { id: 'huge_house', kind: 'build', title: 'Huge house' },
  { id: 'family_flat', kind: 'pack', title: 'Family Flat pack' },
  { id: 'fort_battle', kind: 'pack', title: 'Fort Battle pack' },
  { id: 'streamer_stage', kind: 'pack', title: 'Streamer Stage pack' },
  { id: 'mega_collab', kind: 'pack', title: 'Mega Collab pack' },
  { id: 'huge_flat', kind: 'world', title: 'Huge flat world' },
  { id: 'obby', kind: 'game', title: 'Obby' },
  { id: 'race', kind: 'game', title: 'Race' },
  { id: 'hide', kind: 'game', title: 'Hide and Seek' },
  { id: 'riddle', kind: 'game', title: 'Riddle' },
  { id: 'carnival', kind: 'game', title: 'Carnival' },
  { id: 'tag', kind: 'game', title: 'Tag' },
  { id: 'treasure', kind: 'game', title: 'Treasure hunt' },
];

export function playChoices({ roblox = false } = {}) {
  return PLAY_CHOICES.filter((row) => roblox || row.id !== 'huge_flat' || true);
}

export function parentOnlyLine(text) {
  const raw = String(text || '').trim().toLowerCase();
  if (/^!?\s*(creative|survival)\b/.test(raw)) return true;
  if (/\b(parent pin|delete world|stop private world|controller support)\b/.test(raw)) return true;
  return false;
}

export function progressWords(state) {
  if (state === 'building') return 'Building…';
  if (state === 'done') return 'Done';
  if (state === 'failed') return 'That build did not finish.';
  return '';
}

export function choiceToLine(id) {
  const raw = String(id || '');
  if (raw.startsWith('saved:')) {
    const name = raw.slice(6).trim();
    return name ? ('!load ' + name) : '';
  }
  const row = PLAY_CHOICES.find((item) => item.id === raw);
  if (!row) return '';
  if (row.kind === 'game') return '!play ' + row.id;
  if (row.kind === 'pack') return '!pack ' + row.id;
  if (row.kind === 'world') return '!flat';
  return '!build ' + row.id;
}
