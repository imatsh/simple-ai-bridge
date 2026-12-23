// "Pick Your Vibe" presets and the Pre-Flight "Go-Live Check".
// What this file does: four one-click setups (UI mode, PG filter, Secrets Hidden, cooldowns, persona, Lag Shield,
// and a $0 spend cap so nothing can cost money) and five go-live checks, each with a one-click fix.
// What it never touches: API keys, the Discord webhook or bot token, and RCON details are NEVER changed or
// wiped by a preset. No network calls, no telemetry, no npm packages.
import { ToolError, own } from './config.mjs';
import { LAG_DEFAULTS } from './collab-smp.mjs';
import { forceloadCommands } from './rcon.mjs';

export const VIBES = {
  tactical_squad: {
    name: 'Tactical Squad Chaos', emoji: '🎯', blurb: 'High-energy banter, timed surprise ambushes when things go quiet, and a sneaky-spy co-host.',
    uiMode: 'stream', pgSafe: true, secretsHidden: true, persona: 'sneaky_spy', cooldowns: { perViewerMs: 20000, globalMs: 2500 },
    ambush: { enabled: true, quietMinutes: 2 }, lagShield: { ...LAG_DEFAULTS },
  },
  chat_runs_world: {
    name: 'Chat Runs My World', emoji: '💬', blurb: 'Rapid chat triggers from Twitch, YouTube and TikTok with balanced cooldowns, so chat stays in charge without spamming.',
    uiMode: 'stream', pgSafe: true, secretsHidden: true, persona: 'hype_man', cooldowns: { perViewerMs: 10000, globalMs: 1500 }, allowChatTriggers: true,
    ambush: { enabled: false }, lagShield: { ...LAG_DEFAULTS },
  },
  mega_collab_night: {
    name: 'Mega Collab Night', emoji: '🤝', blurb: 'Lag Shield on, all 8 teams set up on the server and ready for Guest Passes, and a grumpy-boss referee.',
    uiMode: 'stream', pgSafe: null, secretsHidden: true, persona: 'grumpy_boss', cooldowns: { perViewerMs: 20000, globalMs: 3000 },
    ambush: { enabled: false }, lagShield: { ...LAG_DEFAULTS }, teams: true,
  },
  family_chill: {
    name: 'Family / Chill Co-Op', emoji: '🏡', blurb: 'The strictest PG filter, no explosions or griefing (the Lag Shield allows zero explosions), slow cooldowns and the gentle Calm Coach voice.',
    uiMode: 'family', pgSafe: true, secretsHidden: true, persona: 'builder_buddy', cooldowns: { perViewerMs: 45000, globalMs: 6000 },
    ambush: { enabled: false }, lagShield: { windowMs: 30000, maxMobs: 4, maxExplosions: 0 },
  },
};
export const VIBE_IDS = Object.keys(VIBES);
export const listVibes = () => VIBE_IDS.map((id) => ({ id, name: VIBES[id].name, emoji: VIBES[id].emoji, blurb: VIBES[id].blurb, uiMode: VIBES[id].uiMode, safeZero: true }));

/** Apply a vibe. ctx = { settings, features, config, hooks, collab, personas, conn, emit, teams, setSafeZero, setSecrets }. */
export async function applyVibe(id, ctx) {
  const v = typeof id === 'string' ? own(VIBES, id) : undefined;
  if (!v) throw new ToolError('Pick one of: ' + VIBE_IDS.join(', '));
  const { settings, features, hooks, collab, personas, conn } = ctx;
  settings.data.uiMode = v.uiMode;
  if (v.pgSafe !== null) features.setPg(v.pgSafe);
  ctx.setSecrets(v.secretsHidden);
  ctx.setSafeZero(true); // No AI Mode: saved keys stay saved but are not used, so nothing can cost money. One click turns it off.
  hooks.perViewerMs = v.cooldowns.perViewerMs; hooks.globalMs = v.cooldowns.globalMs;
  if (typeof v.allowChatTriggers === 'boolean') hooks.allowChatTriggers = v.allowChatTriggers;
  settings.data.cooldowns = { ...v.cooldowns };
  // Saved so a restart keeps the same vibe (boredom, persona and chat triggers come back as you left them).
  if (typeof features.setBoredom === 'function') features.setBoredom({ enabled: !!v.ambush.enabled, quietMinutes: v.ambush.quietMinutes });
  else { features.boredom.enabled = !!v.ambush.enabled; if (v.ambush.quietMinutes) features.boredom.quietMinutes = v.ambush.quietMinutes; }
  personas.set(v.persona);
  settings.data.persona = v.persona; settings.data.allowChatTriggers = hooks.allowChatTriggers === true;
  collab.setShield(v.lagShield);
  let teams = 0;
  if (v.teams) for (const [tid, t] of Object.entries(ctx.teams)) { await conn.command('team add collab_' + tid); await conn.command('team modify collab_' + tid + ' color ' + t.mc); teams++; }
  settings.data.vibe = id; settings.save();
  ctx.emit('vibe', { msg: v.emoji + ' Vibe set: ' + v.name + '. No AI Mode is on, and your saved keys and server details are untouched.' });
  return { ok: true, vibe: id, name: v.name, uiMode: v.uiMode, pgSafe: features.pg, secretsHidden: !!settings.data.secretsHidden, safeZero: true, persona: v.persona,
    cooldowns: v.cooldowns, lagShield: collab.shield.view(), teamsReady: teams, credentialsTouched: false };
}

// ------------------------------------------------------------------ Pre-Flight "Go-Live Check"
/** ctx = { settings, features, config, budget, collab, conn, aiPill } */
export function preflight(ctx) {
  const { settings, features, config, collab, conn } = ctx;
  const pill = ctx.aiPill();
  const sh = collab.shield.view();
  const cap = Number(config.spendCapUsd) || 0;
  const demoLike = conn.isDemo || conn.dryRun;
  const items = [
    { id: 'secrets', label: 'Secrets Hidden (OBS Safe)', ok: settings.data.secretsHidden === true,
      detail: settings.data.secretsHidden === true ? 'Addresses, keys and codes are masked on screen.' : 'Your server address, keys and codes would show on stream.', fix: 'Hide my secrets' },
    { id: 'spend', label: 'Spend Cap / Paid AI off', ok: pill.state === 'safe-zero' || pill.state === 'ollama' || (cap > 0 && cap <= 5),
      detail: pill.state === 'safe-zero' ? 'No AI Mode: nothing can cost money.' : pill.state === 'ollama' ? 'Local Ollama: free, on your own PC.' : cap > 0 && cap <= 5 ? 'AI key in use with a daily cap of $' + cap.toFixed(2) + '.' : cap > 5 ? 'Daily cap is $' + cap.toFixed(2) + ', which is high for a stream.' : 'An AI key is in use with no daily cap.', fix: 'Switch on No AI Mode' },
    { id: 'pg', label: 'PG / Sponsor Filter', ok: features.pg, detail: features.pg ? 'Chat and AI text are filtered and the scary triggers are swapped for friendly ones.' : 'Unfiltered: fine with mates, risky on a sponsored stream.', fix: 'Turn PG on' },
    { id: 'lag', label: 'Lag Shield Ready', ok: sh.maxMobs <= 20 && sh.maxExplosions <= 3 && sh.windowMs >= 10000,
      detail: 'Max ' + sh.maxMobs + ' mobs and ' + sh.maxExplosions + ' explosions per ' + Math.round(sh.windowMs / 1000) + 's, all chats combined.', fix: 'Use safe limits' },
    { id: 'undo', label: 'World Backup / Undo Ready', ok: demoLike || !!config.rcon.stagingOrigin,
      detail: demoLike ? 'Undo snapshots are kept in memory (demo / dry run).' : config.rcon.stagingOrigin ? 'Undo snapshots park at x ' + config.rcon.stagingOrigin.x + ', z ' + config.rcon.stagingOrigin.z + '.' : 'Real-server undo needs an empty parking area for snapshots.', fix: 'Set an undo parking area' },
  ].map((i) => ({ ...i, status: i.ok ? 'green' : 'amber', fix: i.ok ? null : i.fix }));
  const ready = items.filter((i) => i.ok).length;
  return { ok: true, ready, total: items.length, allGreen: ready === items.length, headline: ready === items.length ? 'All green. Have a great stream!' : ready + ' of ' + items.length + ' ready. One click on each Fix button sorts the rest.', items };
}
export const UNDO_PARKING = { x: 30000, y: -60, z: 30000 };
export async function fixPreflight(id, ctx) {
  const map = {
    secrets: () => ctx.setSecrets(true),
    spend: () => ctx.setSafeZero(true),
    pg: () => ctx.features.setPg(true),
    lag: () => ctx.collab.setShield({ ...LAG_DEFAULTS }),
    undo: async () => {
      if (!ctx.config.rcon.stagingOrigin) ctx.configFile.update({ rcon: { stagingOrigin: { ...UNDO_PARKING } } });
      const so = ctx.config.rcon.stagingOrigin || UNDO_PARKING, cmds = forceloadCommands(so);
      // On a real server we keep the parking area loaded right away (5 commands, 121 chunks each: under the 256-chunk limit).
      let ran = 0; const c = ctx.conn;
      if (c && !c.isDemo && !c.disconnected) for (const cmd of cmds) { try { await c.command(cmd); ran++; } catch { /* reported below */ } }
      return { note: 'Keep the area around x ' + so.x + ', z ' + so.z + ' (y ' + so.y + ') empty. ' + (ran === cmds.length && ran ? 'It is force-loaded now.' : 'Force-load it on your server with: ' + cmds.join(' ; ')), forceload: cmds, forceloadRan: ran };
    },
  };
  const fn = typeof id === 'string' ? own(map, id) : undefined;
  if (!fn) throw new ToolError('Fix one of: ' + Object.keys(map).join(', '));
  const extra = (await fn()) || {};
  ctx.emit('preflight', { msg: '✔ Go-Live Check: fixed ' + id });
  return { ...preflight(ctx), fixed: id, note: extra.note || null, ...(extra.forceload ? { forceload: extra.forceload, forceloadRan: extra.forceloadRan } : {}) };
}
