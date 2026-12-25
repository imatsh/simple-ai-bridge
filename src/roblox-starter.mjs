// Roblox starter actions and safety names. The live place script stays in roblox/.
// What this file does: lists spawn actions, protected instance names, and pending Calm Home jobs.
// What it never does: no network calls, no telemetry, no npm packages.
export const ROBLOX_PROTECTED = ['Baseplate', 'SpawnLocation', 'AIBuddy', 'WelcomeSign', 'WelcomePad', 'Tree1', 'Tree2', 'Tree3', 'Tree4', 'VillageHouse', 'VillageFriend', 'StarterVillage', 'BuddyCar', 'BuddyPlane'];
export const ROBLOX_PACK_ACTIONS = ['family_flat', 'fort_battle', 'streamer_stage', 'mega_collab'];
export const ROBLOX_BUILD_ACTIONS = ['house', 'tower', 'castle', 'bridge', 'arch', 'ferris', 'cottage', 'cabin', 'treehouse', 'fountain', 'garden', 'statue', 'secret_base', 'market_stall', 'village_square', 'village', ...ROBLOX_PACK_ACTIONS];
export const ROBLOX_GAME_ACTIONS = ['obby', 'race', 'hide', 'carnival', 'tag', 'treasure'];
export const ROBLOX_CHAT_ACTIONS = [...ROBLOX_BUILD_ACTIONS, ...ROBLOX_GAME_ACTIONS, 'undo', 'stop', 'riddle', 'car', 'plane', 'fly'];

export function isProtectedRobloxName(name) {
  return ROBLOX_PROTECTED.includes(String(name || ''));
}

export function isRobloxSpawnAction(action) {
  return ROBLOX_BUILD_ACTIONS.includes(action) || ROBLOX_GAME_ACTIONS.includes(action);
}

export function createRobloxQueue() {
  const pending = [];
  return {
    push(job) {
      if (!job || typeof job !== 'object') return;
      pending.push({
        action: String(job.action || ''),
        reply: String(job.reply || ''),
        game: String(job.game || ''),
        player: String(job.player || ''),
        userId: Number(job.userId) || 0,
      });
      while (pending.length > 8) pending.shift();
    },
    take() {
      return pending.splice(0, pending.length);
    },
    peek() {
      return pending.slice();
    },
  };
}
