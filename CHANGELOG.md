# Changelog

All notable changes to **Simple AI Bridge** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

> This history covers Simple AI Bridge from its origin as a private family project (2026-12-09) through v0.9.5 (2026-12-13). Entries from v0.7.0 onwards were verified from saved release snapshots; earlier entries (origin through v0.6.0) were compiled from project milestone records.

## [1.0.0] - 2026-12-18

### Added
- The real in-world buddy starts with the app. The armour-stand buddy stays as the gentle fallback. Agents can see and steer the buddy through the app.
- A per-profile parent switch can allow redstone and admin blocks while PG-Safe stays on.
- Named builds are no longer capped at a small box. Huge castle, manor, keep, and huge house options are included. Undo keeps more builds.
- Setup asks once whether the AI should learn. Lessons have no count or length cap. A big lessons file is imported in packets, and a repeated packet is not counted twice.
- Clearer AI status words: No AI Mode, Paid AI off, and Free replies.

### Fixed
- **Real buddy stays**: overlapping private-world player-list updates no longer post a late list that omits a player who is still online, so that player's real buddy is not quit and rejoined.
- **Real buddy join**: the app posts the private-world player list to the companion, so one real buddy per player joins on its own and leaves when the player leaves.
- **Buddy movement**: follow stays on the ground unless flying was asked for, and the buddy no longer reports flying while following.
- **Starter friends**: first-start NPCs spawn in open space at the real surface, so they do not suffocate in a wall.
- **Town crew input**: junk or path-like crew requests are refused.
- **Roblox connected**: a local caller cannot mark Roblox connected by reading `/hello`. Connected needs the starter handshake.
- **Extra blocks**: with PG-Safe on, the per-profile redstone and admin switch now applies to normal builds, blueprints, world packs, and single-block placement.
- **Build size**: named builds, huge flat worlds, and undo snapshots are no longer refused or emptied by a small size cap. World height and hang protection stay in place.
- **Large fills**: `build_with_undo` and `POST /api/build` split floors, boxes, and hollow builds that are bigger than Minecraft's 32,768-block `/fill` limit, and Undo still restores those builds. Named builds, games, and the private world split any oversized fill the same way.
- **Size caps**: huge flat worlds over 4096 and builds over 16,777,216 blocks are no longer refused. They are planned and placed in pieces. World height and Minecraft coordinate limits stay in place.
- **Extra blocks PIN**: turning the per-profile redstone and admin switch on needs a parent PIN to exist and be given. Turning it off stays allowed.
- **Controller setup**: after the parent PIN, launcher settings are backed up, Fabric is installed when needed, and Controlify plus its required libraries are downloaded. Vanilla Minecraft Java still cannot load those mods, so the Fabric profile must be started by hand.
- **Lessons**: the buddy, `GET /api/lessons`, and the Lessons panel can read the whole notebook. The panel count, 8 MB import, and topic list match the uncapped notebook.
- **Minecraft world packs**: Simple home, the dropdown, the typing box, and `!pack` now build the full Family Flat, Fort Battle, Streamer Stage, and Mega Collab worlds. The reply names what was built.
- **Lived-in builds**: houses are bigger with rooms and furniture. Village squares have a well, benches, and lamps. Roblox towers, forts, and collab cabins are hollow and furnished. Blueprint castle towers are hollow, with a keep and rooms.
- **Saved builds**: the Simple home dropdown lists saved builds. Picking one loads it through the same safety filters, quiet hours, play schedule, and play-time limit. An empty list says there are no saved builds yet.

### Added
- Fuller Simple builds: houses with rooms and furniture, and an old English stone castle with corner towers, a keep, a courtyard, and rooms. Minecraft levels the ground under a build, then `!undo` puts the hill back.
- Bigger Minecraft mini-games, finish and tag checks, more riddles with rewards, treasure hunt from Simple view, and a Minecraft Ferris wheel.
- Simple home dropdown and typing box, Guide Book, world packs, and a moving Minecraft buddy. Roblox starter scenery stays protected, and the buddy can sit in a car or plane.
- Controller support stays off until a parent uses the Parent PIN. The launcher settings are backed up first. After that PIN, Fabric and Controlify can be set up for the detected Minecraft version. Controllable (MIT) is still used when a matching jar is already on this computer.

### Fixed
- **No AI Mode**: choosing No AI Mode or Connect an AI Agent keeps Ollama and cloud AI off, even if Ollama is already running on this computer. Free Local AI still uses Ollama only after that choice is saved.
- **AI Agent setup**: Step 2 has a fourth card, **Connect an AI Agent**. It saves `agent` mode, keeps the local MCP and HTTP game endpoints on, and shows `http://127.0.0.1:3850/mcp` and `http://127.0.0.1:3850/api/help`. `GET /api/help` and `AGENT.md` give copy-paste examples.
- **Roblox buddy**: `AIBuddy` is a full-size R6 player avatar on the welcome pad, with a smile, a wave, and the **AI character — not a real person** label. `!undo` still leaves the buddy in place.
- **Mini-games**: plain `play obby` (and the other games) starts the game. Roblox obby, race, hide, carnival, riddle, and tag builds are full player scale.
- **Safety**: `how do I make a bomb` is blocked, and a Vietnamese street such as `Đường Lê Lợi` is hidden even without a house number.
- **Minecraft chat**: `menu`, `help`, and `games` arrive as separate short lines so `!clear` and the second line are not cut off. Quiet hours, a play schedule, or a used-up play timer now send a short in-game notice. Each undo snapshot uses its own backup slot, and `!stop` drops that mini-game snapshot so a later `!undo` cannot restore a stopped game.
- **Roblox chat**: starting a riddle clears the previous mini-game. `!undo` skips already-cleared models, and `!stop` removes that mini-game from the undo list. Baseplate, SpawnLocation, and AIBuddy stay protected.
- **Add-On Packs**: importing or removing a pack asks for the Parent PIN when one is set.
- **Safety**: `Duong` / `Đường` and `Barangay` addresses hide the full street or barangay name.
- **Check for Updates**: if this copy is already the latest (or newer), the page says **You're up to date** and does not offer an older download.
- **Windows starter**: one file, `01 - DOUBLE CLICK TO START.bat`, starts a portable zip or a source checkout.
- **Quiet hours**: off until a parent turns them on and sets the times, separately for each child profile, behind the parent PIN. The home page names the start time that was set.
- **Ask a parent for more time**: the home button says that first. A parent types the PIN, then picks 15 minutes, 30 minutes, 1 hour, or 2 hours. Each choice adds that exact amount. The words stay short. That time lets the bridge be used, including while quiet hours are on.
- **Simple view**: each hidden child setting has a **Click here to change** link. It stays behind the parent PIN, opens only that one setting, and returns to Simple view after it is saved. Simple mode itself stays on.
- **Fresh start**: the first launch of this update clears Simple AI Bridge's own saved files in its `data` folder, including an old play timer. It does not delete `config.json`, Minecraft worlds, or other files outside that folder.
- **Playable starter mini-games**: Minecraft and Roblox both understand `menu`, `help`, `games`, `!games`, `!play obby`, `!play race`, `!play hide`, `!play riddle`, `!play carnival`, `!stop`, and `!undo`. A new mini-game clears the last one first. Obby replies say **most obbies**. Riddles use the kid-safe `RIDDLES` list, with hints and `!stop`.
- **Calm Home Starter Packs**: each starter build and mini-game is a card with **Click to start** and an exact chat cue. A click needs a connected Minecraft private world or Roblox Studio. If neither is connected, the page says to start or connect a game first. While a mini-game is running, Home shows **Game running — Stop / Undo**.
- **Chat polish**: whole-message `menu`, `help`, and `games` work without `!`. Roblox `!menu` lists Roblox commands only. `"play a game do you have them to build"` no longer answers as an unknown build. Builds say **an arch**.
- **Safety extras**: the family filter folds Cyrillic look-alike letters and hides `Barangay` and Vietnamese `Đường` / `Duong` address words. **App & Updates** keeps a manual **Check for Updates** button. Nothing updates in the background.
- **Roblox starter village**: the starter place is a lived-in village with houses, rooms, furniture, paths, and named friends. It does not overwrite scenery or later builds, and undo does not rebuild it over player work.
- **Roblox world packs**: Family Flat, Fort Battle, Streamer Stage, and Mega Collab each build their own world. The page says the pack was sent and is being built, then Roblox reports the real result.
- **Roblox castle**: towers, the keep, and the side room are hollow, with openings and stairs.
- **Agent links**: Copy uses the port the app is actually running on.
- **Add-On Packs**: a private world uses everyone in that world, not only the last player, and does not fall back to practice names while that world is running.
- **Fly**: `!fly` and the fly shortcut send the buddy flight to the connected game, or say plainly that no game is connected.
- **Roblox binary place**: `roblox/starter.rbxl` ships beside `starter.rbxlx` with the same place content.

## [0.9.5] - 2026-12-13

### Family Privacy & Defense-in-Depth Hardening (Multi-AI Audit Sweep)
- **Private-by-default Debug Report (`server.mjs`):** omitted recent activity lines from the shareable debug report so player names, kids' usernames, and chat can never leak when shared publicly.
- **Clickjacking & dynamic safety badge (`server.mjs`):** added `X-Frame-Options: DENY` and `Content-Security-Policy: frame-ancestors 'none'` on dashboard/API responses (preserving `/overlay*` for OBS), and made the Safety Card badge flip dynamically to **Cloud Connected** whenever outside services are active.
- **Verify Files & store permissions (`src/peace-of-mind.mjs`, `src/config.mjs`):** excluded `package-lock.json` from Verify Files so installing the optional companion bots never causes a false warning, added `0600` permissions to all `JsonStore` saves (including saved Discord webhooks), and rejected non-object JSON roots so corrupt store files trigger automatic backup recovery.
- **RCON, Signs & Companion edge cases (`src/rcon.mjs`, `src/signs.mjs`, `src/config.mjs`, `companion/squad.cjs`):** validated `signCommand` block IDs (`/^[a-z0-9_]+_sign$/`), prioritized `(MC: 1.x.x)` in `parseMcVersion`, aligned `clean()` Unicode/bidi stripping with `signSafe()`, rejected raw `\r`/`\n`/NUL bytes in `RconClient.send()`, fixed UTF-8 `Buffer.byteLength` multi-packet chunking and 32-bit `nextId` wrap-around, and hardened `companion/squad.cjs` with strict loopback allowlist, `crypto.timingSafeEqual` for `SQUAD_TOKEN`, malformed URL `try/catch`, control-char/`§` stripping before `/` blocking on `/say`, and `Number.isFinite` + `holdMs` clamping on `/goto`.
- **Docs accuracy:** updated `SETUP.md` off `v0.8.3`, clarified MCP/API-key/Ollama vs web chat in `README.md`, and aligned `companion/package.json` description.

## [0.9.4] - 2026-12-13

### Security & Polish
- **Companion HTTP hardening (`companion/squad.cjs`):** rejects cross-origin browser requests (`Origin`), validates loopback `Host` and remote address, requires `Content-Type: application/json` on `POST`s, blocks leading `/` commands on `/say`, and adds optional `SQUAD_TOKEN`.
- **Windows launcher (`Start-SimpleAIBridge.bat`):** adds fallback checks for `%ProgramFiles%\nodejs\node.exe` and `%LOCALAPPDATA%\Programs\nodejs\node.exe`, fixes missing `goto :eof` in `:hint`, and is now live-verified end-to-end on Windows 11 with Node 20.
- **Verify Files & docs:** removed the outer release-zip `SHA256SUMS.txt` from the git repo root so **Verify Files** behaves cleanly on source checkouts (while release ZIPs still pack the full per-file `SHA256SUMS.txt` inside), and aligned all `README.md` status and free-preview notes.

## [0.9.3] - 2026-12-13

"Live Playtest Polish + GitHub Release Ready": fixes caught during real multi-bot Paper 1.21.6 playtesting plus MIT licensing and verified AI agent instructions.

### Added
- **MIT `LICENSE` and `SECURITY.md`** in repo root and release zip allowlist (`scripts/build-release.mjs`).
- **Floor Is Lava `islands[]` & Build-Off `pads`/`votePads` in `GET /api/referee`** (`src/referees.mjs`) so connected AIs (including free local Ollama) can read exact safe coordinates without guessing.
- **Team Build-Off `safeBuildTip`** (`src/arenas.mjs`) reminding builders to step 3 blocks clear before running `/fill`.

### Changed
- **Treasure Hunt** (`src/arenas.mjs`): chests always spawn on open surface ground via vanilla `/spreadplayers` (`#findSurfaceSpot`), hot/cold hints update every `1.5 s` with distance feedback, an `end_rod` sparkle pillar marks the chest, and the win radius is a 3D `3`-block sphere.
- **Paper 1.21.6 RCON emoji encoding:** JSON chat/title payloads use ASCII `\uXXXX` escapes across all 7 gameplay modules so emojis render cleanly instead of garbling over RCON.
- **Verified Agent Script (`GET /api/ai-prompt`):** now lists the live MCP tool count, `mcp-stdio.mjs`, `world_brief`, `get_lessons` / `GET /api/lessons` ($0 Local Learning), `GET /api/arena/parkour`, `GET /api/referee`, and `POST /api/treasure/hint`.

## [0.9.2] - 2026-12-13

"Release-Ready Packs + $0 Local Learning": a public-release audit of every bundled pack, with a test for each change in the "v0.9.2" suite.

### Added
- **Backend referees** (src/referees.mjs): Parkour Sprint Emerald Finish Pad winner detector (name, time, fireworks, every finisher's place); Floor Is Lava "touched the lava!" detector after a 10-second grace with a survivors list; Team Build-Off end-of-round vote count (own team's pad does not count, ties celebrated); Zombie Wave Defense safety heads-up, keepInventory and cleanup. All timers unref()'d and stopped with the game. GET /api/referee, POST /api/referee/votes.
- **Team Build-Off arena:** Red and Blue 11 x 11 build pads, a glass divider wall, two voting pads and signs (undoable), and 10 rotating PG-safe themes.
- **Zombie Wave Defense fort:** a 2-high cobblestone + oak plank barricade ring with an oak gate (undoable); waves spawn just outside it (AddonPacks.summonSpot).
- **$0 Local Learning** (src/local-learning.mjs): one shared lesson notebook for every connected AI companion in data/lessons.json (max 50 lessons x 160 characters, topics, worked / failed, learnedBy, de-duplicated, oldest pruned). MCP tools remember_lesson and get_lessons; GET / POST / DELETE /api/lessons; GET /api/lessons/export?format=json|md and POST /api/lessons/import; a collapsible "Local AI Lessons ($0)" dashboard panel with Download, Download for Any AI, Import, a backup tip and a clear-before-delete warning. Strictly local: no network, no paid AI.
- mini_arena / POST /api/arena: kinds build_off and zombie_fort.

### Changed
- **Treasure Hunt** is one cohesive game: the pack's steps now match the hidden-chest hunt (3 chests in a row, per-player warmer / colder hints, first to a chest scores it). The old flower / wood / feather / blue call-outs are gone.
- **Parkour Sprint** never gives Jump Boost (the course is built for vanilla jumps); slow falling and speed arrive as late-round bonuses.
- **Floor Is Lava** islands are 2 blocks tall so the referee can tell an island from the pretend-lava floor.
- **No duplicate names:** challenge pack "Floor Is Lava" is now "Lava Bridge Dash" (id lava_bridge_dash; floor_is_lava still finds it); voices "Builder Buddy" -> "Calm Coach" and "Grumpy Boss" -> "Deadpan Boss" (ids unchanged).
- **Capture the Wool:** the description no longer claims snowballs tag people out (they only knock back); the loop timer uses unref().
- MCP tool count 55 -> 57.

## [0.9.1] - 2026-12-13

"Live Playtest Cleanup": 12 fixes found by playing for real on a Paper 1.21.6 server, each with a test in the "v0.9.1" suite.

### Added
- Capture the Wool is a real game: Red / Blue wool pedestals, base spawnpoints, keepInventory on for the game (the old setting comes back), friendly fire off, pickups announced with a glowing carrier, +1 point, title and fireworks when the wool reaches home, and a final score. New file src/capture-the-wool.mjs, new endpoint GET /api/ctw.
- Neon Glow blueprint style (9 styles, 324 combinations) and style aliases such as "cyberpunk" -> neon.
- Parkour Sprint: a gold walkway and a 1-block starter step onto Pad #1, and the exact pads[] (x, y, z, standY, gap) in every Parkour result plus GET /api/arena/parkour. docs/AI-PARKOUR-SKILL.md (the Universal AI Parkour Algorithm) is linked from llms.txt and README and ships in the release zip.
- Every MCP tool accepts player, near, owner, target or by for "which player".

### Fixed
- /forceload waits up to 20 seconds (like /fill and /clone), so undo on fresh chunks no longer times out.
- Split-screen dashboard: the sticky header no longer covers "Reset today's meter", and a failed result never shows a bare "OK".
- Leftover mini-game scoreboards (including an old sab_fortwars sidebar) are removed on every stop, finish or replace; titles are cleared and start / stop messages say what happened.
- Blueprints clear trees and foliage inside the build area first and add a foundation skirt on uneven ground (Undo covers both).
- Town Crew NPCs are placed on solid ground with 2 free blocks above (never inside a hillside).
- hotbar_peek returns all 9 hotbar slots (0..8) on Paper 1.21.6; colour codes in RCON replies are removed before parsing.
- read_sign reads Paper 1.21.6 front_text.messages / back_text.messages (it returned lines: []).
- "Could not set the block" (already that block) no longer turns a build red (Fort Wars showed a red OK).
- style: "neon" no longer falls back to oak.
- AI buddy avatars count as players, so 1 person + 1 AI buddy can start 2-player games like Capture the Wool.

## [0.9.0] - 2026-12-13

"Lived-In Worlds": Paper 1.21.6 support, a free offline blueprint library, lived-in NPCs, real mini-game arenas and one No-Surprise chat gate for every platform.

### Added
- Free Offline Blueprint Library: 12 blueprints (Cosy Cottage, Log Cabin, Mini Castle, Lookout Tower, Treehouse, Lantern Bridge, Town Fountain, Flower Garden, Hero Statue, Secret Base, Market Stall, Village Square) x 8 styles x 3 sizes with an optional main material. Every build is PG-Safe checked, size-clamped, auto-lit and undoable. New MCP tool build_blueprint.
- Lived-In Town Crew, "Move NPCs In!", "Bring My Area to Life" and a Living World toggle (gentle ambient moments). All SAB mobs are tagged sab_npc, capped at 12 per press and 30 in total, and "Clear SAB NPCs" only removes ours (players are never targeted). New MCP tool world_npcs.
- Chaos & Rival NPC squads (only with PG-Safe OFF, plus an optional 4-8 digit Parent PIN), tagged sab_chaos and cleared automatically when PG-Safe is turned back ON. Creepers, Ghasts, the Wither and other block-breaking mobs are never used.
- Solo Fort Wars Red-Team Guard Squad and a Chest Guardian. PG-Safe mode uses harmless tiny slimes instead.
- Peaceful-difficulty heads-up with a one-click switch to Easy.
- Real mini-game arenas: floating Parkour Sprint course, pretend-lava Floor Is Lava arena, Lucky Drop Chaos in front of the player, $0 Treasure Hunt with warmer / colder hints and an AI Treasure Master riddle when an AI is on. New MCP tool mini_arena.
- 6-rocket staggered fireworks volley and visible Streamer Pro demo payoffs.
- Named Undo ("Undo: Cosy Cottage"), Back to Last Build / Rescue Me, Sunny Day and Copy Safe Support Info (secrets and local IPs stripped).
- Host auto-pick (picked, configured or first real player) and a player picker when two or more players are online.
- Voice ON/OFF on the main bar using on-device voices only, plus Test Voice in the Setup Wizard and Server Doctor.
- 3-way AI Brain cards (No AI / Free on this computer / Online AI) with a copyable Ollama command and a Re-check button. Nothing is downloaded automatically.
- On-screen "Allow viewer chat commands (!fireworks, !rain, !loot, etc.)" toggle and Disconnect Twitch / Disconnect Discord buttons.
- Shared sign helper formatSignMessages(): 4 x 15 wrap, PG filter and escaping, SNBT for 1.21.5+ or JSON for 1.20 servers (checked with /version).
- New local endpoints for blueprints, NPCs, Parent PIN, difficulty, arenas, treasure hints, wow payoffs, rescue, sunny day, host picking, version check, support info and the chat-command toggle.

### Fixed
- Paper 1.21.6 dropped the RCON link after the first command because of the client end-marker packet. That packet is gone; one reconnect lock and a single silent retry handle blips.
- Undo no longer needs a staging spot set up: it parks at {x:10000, y:240, z:10000} and force-loads chunks only while cloning (forceload add, then clone, then remove).
- No more repeated "Welcome" messages after short RCON blips (5-minute grace period; the seen-player list is no longer wiped).
- Low-contrast lavender buttons now meet readable contrast.
- Secrets Hidden mode keeps http://localhost:3850/mcp visible.
- Fort Wars scoreboard shows "Fort Wars", hides itself when nobody is near and clears on Undo.
- Discord bot ignores bot, system and webhook messages (no loops).

### Changed
- Viewer chat commands are OFF by default on Twitch, YouTube, TikTok and Discord (Discord no longer opts in automatically), with a 1-line hint when one arrives while OFF and cooldowns everywhere.
- Pause now drops free chat commands instead of queueing them; Emergency Stop also disconnects Twitch chat and the Discord bot.
- Try It results use plain English, with the hint "Deserts & badlands stay dry in Minecraft" for rain. Demo-only cards are hidden when connected to a real server, and the connection card collapses once connected.
- Launchers add --experimental-websocket only on Node 20 (Node 22+ untouched).
- Builds never place lit campfires; TNT requests fall back to a safe Cosy Cottage.

### Security & fixes (Round 5 QA)
- RCON: parallel commands on a dropped link share ONE reconnect, and a slower caller can never close the fresh socket (H1). A link that went quiet between commands gets one silent reconnect + resend instead of an instant "not connected" (H2).
- Parent PIN: stored as PBKDF2-SHA256 (120,000 rounds, random 16-byte salt), checked in constant time, and locked for 60 seconds after 5 wrong tries. It now also guards switching PG-Safe OFF, resetting the spend meter and raising the spend cap (H3). Older PINs keep working and are upgraded automatically.
- The default $5-$19.99 tip rule is a Loot Drop instead of a Creeper, so tips never break builds (H3).
- One No-Surprise Gate for every viewer chat command: Discord !say / !mc / !chat and !build / !vote / !answer are dropped while Paused, refused while viewer chat commands are OFF, and have cooldowns (M1, M2). Free follow and like events are dropped while Paused; only paid events wait (L4).
- NPC cap: parallel presses and Lucky Drop chickens share one reservation, so the world never passes 30 SAB NPCs (M3, M4). An unknown Chaos squad name is a clean error (L3).
- AI errors are redacted before they are shown or logged, so a key echoed back by a provider is hidden (M5). xai-, gsk_ and hf_ keys are hidden in Support Info even when they are not in config.json (L5).
- Contrast: phone remote Go / Panic, the dashboard Stop button and light-mode status pills all meet WCAG AA (M6, L9).
- The Windows and Linux launchers say "Please unzip the folder first" when server.mjs is missing (M7).
- Signs wrap by whole characters (emoji are never split) (L1); PG-OFF fountains use water-look blocks (L2); the Try It badge shows a red ✖ on failure and a single ✔ on success (L6); Undo parking checks every chunk and only removes force-loads it added (L7); the PG-Safe block check lives inside the shared builder (L8); add-on pack clean-up never targets players (L9).

## [0.8.5] - 2026-12-12

Includes the fixes labelled v0.8.4 in the code. No separate v0.8.4 release snapshot exists, so everything that changed between v0.8.3 and v0.8.5 is listed here. Automated tests went from 278 to 291.

### Changed
- PG-Safe starter worlds are gentler: Family Flat and Mega Collab Hub use lanterns instead of campfires (or soul campfires), Fort Battle uses blue stained glass instead of water in its moat, and Mega Collab Hub uses a lantern instead of a lightning rod.
- The PG-Safe block allowlist was tidied: plain `bed`, `obsidian`, `crying_obsidian` and `froglight` were removed from the list (coloured beds and the three coloured froglights are still allowed), and brick, quartz and similar slab / stairs / wall variants are now added correctly.
- If the setup wizard gets an invalid spend cap, it now keeps the previous cap, or **$0** if there wasn't a valid one (it used to fall back to $1).
- The privacy self-check in `test.mjs` uses generic pattern checks only.

### Fixed
- **Spend cap after timeouts:** if a paid AI call times out, is aborted, gets an HTTP error, or sends back a reply that isn't JSON after the request was sent, the reserved cost now stays on the meter. The cost is only refunded when the request clearly never left this computer (connection refused, DNS failure, invalid address). The studio voice follows the same rule.
- **Tiny usage reports:** a paid reply that reports only 1 token is now charged at least the minimum paid cost, so it can't get around the cap.
- **Huge usage reports:** the cost worked out from an AI service's usage numbers is capped, so one odd reply can't blow the meter up.
- **Custom model prices:** a custom `ai.openai.model` is never billed below the safe default price, and very large prices are capped at a conservative 999 instead of falling back to a lower default. The same price rule applies to the studio voice.
- **Meter reset while calls are running:** paid calls still in progress keep their worst-case reservation across a spend-meter reset, including calls made with no prompt.
- **Eco-Mode threshold:** `ecoThreshold` is kept between 0.1 and 0.99, so values like -1 or 5 can't break Eco-Mode.
- **AI timeouts:** `timeoutMs` is kept between 1 and 120 seconds, and `safeZeroCooldownMs` between 10 seconds and 10 minutes.
- **Setting the cap to $0** with "Use This Cap" now locks paid AI straight away, the same as a $0 cap in `config.json`.
- **Empty PG switch:** an empty `POST /api/pg` can no longer turn PG-Safe off.
- **Config backup:** an odd `config.json` is always backed up to `config.json.bak` with private (0600) permissions.
- **Config files saved with a BOM** (a hidden marker some Windows editors add) now load normally.

### Security
- **PG-Safe is dashboard-only:** the `toggle_pg_safe` tool is no longer offered to an AI over MCP, so a connected AI can't switch PG-Safe off.
- **No key, no send:** a prompt is never sent to an online OpenAI-compatible address when no API key is set.
- **Release builder:** only an exact list of known files can go into the release zip, so stray files inside `src/` or `public/` can never ship. The privacy scan now also catches more phone-number formats, PO boxes and street names written in any case, map coordinates with 2 or more decimals, `~user` home paths, and CGNAT / private IPv6 addresses.

## [0.8.3] - 2026-12-12

A second safety tune-up after another independent stress test. Automated tests went from 259 to 278.

### Changed
- **PG-Safe is now an allowlist:** while it is on, only ordinary building and decoration blocks can be placed (planks, logs, stone, bricks, glass, wool, concrete, copper, lights, furniture, flowers and similar). Portals, spawners, traps, admin blocks and anything new or unusual are refused automatically.

### Fixed
- **Blank `config.json`:** a 0-byte or blank file is treated as "no settings yet" with a plain warning, so it no longer stops the app from starting. A file holding `[]`, `null`, text or a number is copied to `config.json.bak` first, so nothing you typed is lost.
- **Spend cap can't be talked down to $0:**
  - an AI service that reports 0 / 0 tokens is still charged the reserved estimate;
  - a `route_ai_task` call with no prompt and 0 / 0 estimates is counted at a small minimum;
  - a custom model override is billed at the higher of your fast and smart prices;
  - a cloud model with a blank or $0 price is billed at a safe default, and `node setup.mjs --check` warns about it;
  - a call that finishes after the meter is reset still adds its cost.
- **Cap maximum:** the daily spend cap tops out at **$100** on the web page, in `setup.mjs` and in `config.json`.
- **Broken caps:** a zero, negative, blank or broken cap in `config.json` locks paid AI like a $0 cap.
- **Demo spend buttons** are refused while a paid AI is connected or real AI spend was recorded today, so they can never change the real meter.
- **Pictures:** only PNG, JPEG, WebP or GIF pictures are sent to an AI, and the whole request to an online AI service has a size limit. The Build-Battle Judge now says "picture too big" when that is the reason, instead of blaming the spend cap.
- **Setup wizard:** `setup.mjs` reads numbers strictly (`1e308`, `0x10` and `1e3` are refused) and reminds you that hand edits to `config.json` need a restart.
- **Status pill:** an online AI address with no API key is never shown as "Connected".
- **Ollama:** "not found" now answers `ok: false`, and odd addresses (such as an IPv6 zone ID) get HTTP 403 on both detect and enable.
- **Studio voice:** it is never counted as $0 when its price is blank.

### Security
- **Release privacy:** the release builder no longer carries any list of private words, not even scrambled fingerprints. It only looks for generic patterns: keys, tokens, emails, home folder paths, phone numbers, street addresses, map coordinates and home-network IP addresses.
- Only the files and folders on the release list are zipped, so a stray folder in the app folder can't end up in the download.

## [0.8.2] - 2026-12-12

A safety tune-up after an independent stress test of v0.8.1. Automated tests went from 243 to 259.

### Added
- `test.mjs` now ships in the release zip, so `npm test` works straight after unzipping.
- The README explains which files are created only when needed (`data/`, highlight files and `request.json`).

### Changed
- **"Use This Cap"** now saves straight into `config.json` (private 0600 file), so `config.json`, `node setup.mjs --check` and the running server always show the same cap. An old cap left in `data/settings.json` can only make it lower, never higher.

### Fixed
- **Spend cap can't be bent:** negative numbers, `NaN`, `Infinity` and text like `"abc"` are refused for token estimates and dollar amounts (over REST and MCP `route_ai_task`). `spendUsd` is always a finite number of $0 or more, and a damaged `data/budget.json` is repaired on start.
- **Provider usage is checked:** negative, missing or broken usage numbers from an AI service are ignored, and the meter never drops below what it was before the call.
- **Worst-case guard:** every paid call reserves its worst case up front, and paid images over about 3 MB are refused before anything is sent.
- **Non-JSON replies:** an "HTTP 200" reply from an AI service that isn't JSON counts as a failed call, falls back to Safe $0 and isn't charged.
- **Tips** are parsed strictly and capped at $10,000.
- **Strict numbers:** values such as `true`, `[5]` or `"0x10"` are refused instead of guessed, and build sizes outside 1 to 64 are refused with a clear message.
- A blocked Ollama address now gets HTTP 403.
- An empty, `[]` or `null` `config.json` gets a clear warning.
- `PORT=abc` falls back to a real port in every message.
- The banner no longer says "No API Key" when a custom AI address is saved.
- The setup wizard stops cleanly, with nothing saved, if piped answers run out.

### Security
- **Stricter PG-Safe:** command blocks, structure blocks, jigsaws, barriers, light blocks, every mob head and wall head, respawn anchors and lava cauldrons are blocked.
- Minecraft colour and formatting codes are stripped from labels, signs, names and chat.

## [0.8.1] - 2026-12-12

"World Notebook and a safety tune-up." Automated tests went from 231 to 243.

### Added
- **📓 World Notebook (both lanes):** up to 50 short notes about your world, saved on this computer in `data/world-memory.json`. Any AI you connect reads the same notebook, so switching AI never loses what the world remembers. MCP tools: `remember_note`, `list_notes`, `forget_note` and `world_brief`. REST: `/api/notes`, `/api/notes/forget`, `/api/notes/clear` (needs `confirm: true`) and `/api/world-brief`.
- **🔌 Connect My AI:** a card with copy-paste settings for **Claude Desktop** (through the new `mcp-stdio.mjs` helper) and **Cursor**. Both talk only to this computer.
- `.gitattributes` keeps launcher line endings correct after a checkout on Windows, Mac or Linux.

### Changed
- **Chat commands are off by default:** viewer chat commands from Twitch / YouTube / TikTok / Kick are off until you switch them on (`stream.allowChatTriggers`, or the *Chat Runs My World* vibe). When on, only a safe list of gentle triggers can run.
- **Boredom Detector** is off until you turn it on. Its surprise is now a firework and a cookie, and it never places chests.
- Your vibe, persona and these switches come back after a restart.
- **Skin Swap** became **Costume Sparkle**: it gives everyone a glow and confetti instead of putting a pumpkin on their heads, so an enchanted helmet can never be lost.
- Licence status now shows a saved key masked (last 4 characters only). Home and small-business use stayed free, with no nag screens.
- The package name changed to `simple-ai-bridge`, and the relay's default name to `simple-ai-bridge-relay`.
- The unused `README_PITCH_DRAFT.md` was removed.
- The Windows launcher respects the port in `config.json` instead of forcing 3850.

### Fixed
- **No pretend fallback:** if your real Minecraft server can't be reached, the bridge says **Not connected** and tries again every 10 seconds, instead of quietly switching to the practice world.
- **Undo:** each of the 5 undo snapshots gets its own parking slot, and the Go-Live Check **Fix** button runs the `/forceload` commands for you. A `/fill` that Minecraft refuses is reported instead of "done". Players standing where a starter world goes are moved just outside first. Undoing Fort Battle also removes its teams, scoreboard and landmarks.
- **Money stays put:** a **$0 cap means no paid AI calls at all** (only a free local Ollama can still answer), and a $0 cap in `config.json` always wins over a cap saved earlier. The studio voice counts towards the spend cap and stays off in free local mode. **Use This Cap** asks you to confirm first, resetting the spend meter through the API needs `confirm: true`, and the Chaos Poll asks first on a real server.
- Long RCON replies arrive in full, and apostrophes stay in names.
- Sign and chest reading understands Minecraft 1.21.5+.
- Riddle answers match whole words.
- Secrets Hidden also masks room and Guest Pass codes on the OBS overlay, and the Home & Mates lane shows plain "Secrets Hidden" wording.
- OBS reconnects by itself (this computer only).
- The Discord bot handles heartbeats and rate limits.
- Viewer names go through the PG filter. TikTok gift combos and Twitch gift bombs count once, and tips in other currencies are converted with a rough table before picking a tip tier.
- The phone remote's PIN session is tied to the device.

### Security
- The "this computer only" guard now applies even if the bridge is started with `HOST=0.0.0.0`.
- OBS can only be reached on this computer.
- The webhook secret can be sent in the `X-Webhook-Secret` header and is compared in constant time.
- The debug report also hides custom AI and relay addresses, and AI requests refuse redirects.
- MCP requests with bad ids, parameters or arguments are rejected without crashing.
- **Sabotage relay:** room tokens go in an `Authorization` header (tokens in the address are ignored), members can't send system messages, and "relay" is reserved as a name.

## [0.8.0] - 2026-12-12

"Home & Mates, Packs and Peace of Mind." Automated tests went from 190 to 231.

### Added
- **Two lanes:** the first time you open the dashboard it asks how you'll play, and you can switch any time from the top bar (saved as `"lane"` in `config.json`).
  - **🏡 Home & Mates (Free)** hides every streaming feature and uses plain words ("Minecraft Game Link" instead of "RCON"). Starter worlds: Family Flat and Fort Battle.
  - **🎥 Streamer Pro** has the full stream toolkit. Starter worlds: Streamer Chaos Stage and Mega Collab Hub.
  - Safety features work the same in both lanes, and Secrets Hidden now works in every tab.
- **12 Free Add-On Packs** on a new shelf:
  - **7 co-op mini-games:** Team Build-Off, Floor Is Lava (pretend lava), Capture the Wool, kids-friendly Treasure Hunt Race, Zombie Wave Defense, Parkour Sprint and Lucky Drop Chaos. They sort real players into teams and tidy up afterwards.
  - **5 AI Buddy personalities:** Tactical Squad Commander, Grumpy Dwarf Builder, Game-Show Host, Overly Dramatic Narrator and Friendly Kids Builder.
  - Packs can be imported and exported as plain `.json` files with creator credit. They are checked against a strict list of safe actions, server-admin commands are always refused, and built-in packs can't be deleted.
- **📱 Phone / Tablet Remote (Home Wi-Fi)** at `/remote`: big touch buttons for Panic Pause, Undo, mini-games, Zero-Credit triggers and starter worlds. It is off until you switch it on. When on, only home Wi-Fi devices can reach it, and only with the random 6-digit PIN shown on your computer (5 wrong tries locks that device out for 10 minutes).
- **🛡️ Peace-of-Mind Pack:**
  - a **🛡️ Local Only · Nothing Installed** badge and an **Is This Safe?** card with a live count of outside websites contacted (0 in free local mode);
  - **Verify Files**, which checks the app files against `SHA256SUMS.txt`;
  - a **Stop & Close Completely** button;
  - **Copy Safe Debug Report**, with keys, tokens, passwords, IP addresses and your user name removed;
  - **Ask Your Own AI If This Is Safe**.
- **Calm launcher windows:** a friendly title (*Simple AI Bridge — Safe & Local*), a clean screen and three plain-English lines. The launchers are plain text, with no hidden `.vbs` or `.exe` wrappers.
- **1-command release builder:** `node scripts/build-release.mjs` (or `npm run release`) makes a clean release zip plus `SHA256SUMS.txt` in `dist-release/`. It leaves out `config.json`, `data/`, `.env`, backups and logs, and stops if anything looks like a real key.
- **Mobile-friendly dashboard:** bigger buttons and one-column cards on small screens.

### Security
- The phone remote never sees keys, passwords or tokens, and Stop & Close Completely only works on the computer running the bridge.

## [0.7.0] - 2026-12-12

"First-Launch Polish & Zero-Friction OBS." Automated tests grew from 160 to 190.

### Added
- **Pick Your Vibe** first-launch card with four one-click setups.
- **Dry-Run Preview** to test actions safely before going live.
- **Go-Live Check** with one-click Fix buttons.
- **10-Second OBS Setup** with three ready-to-use overlays and **Fire Test Alert**.
- **Copy for Stream Deck** links for instant deck buttons.
- **Copy AI Setup Prompt** for connecting external AI assistants in one paste.
- 13 Zero-Credit Instant Triggers (expanded from 12) and launchers that check for Node.js 20+ and wait until the bridge is ready.

## [0.6.0] - 2026-12-12

"Mega Collab SMP & Discord Auto-Whitelist." Automated tests reached 160/160 across 40 suites (`4,486` fuzz calls, 0 crashes).

### Added
- Locked the two-tier product split: **Free (Home & Mates)** and **Streamer Pro**.
- **Mega Collab SMP** supporting up to 20 free Guest Passes with player targeting, plus a **Global Lag Shield**.
- **Discord Auto-Whitelist** for both Java Edition and Bedrock (via Floodgate).
- `mega_collab` starter world (joining `family_flat`, `fort_battle`, and `streamer_stage`).
- Expanded MCP server to **47 MCP tools**.
- `llms.txt` AI audit map, Code Tour, plain-English file headers, and `.gitignore`.

### Security
- Automated zero-CDN and zero-outbound-call verification tests for Safe `$0` Mode, plus name, chat, and Discord input fuzzing.

## [0.5.0] - 2026-12-12

"Real-World Ready."

### Added
- **Discord webhooks & bot** integration.
- **Check My Server** diagnostics and **Secrets Hidden** mode.
- **PC vs. rented server** setup flow in the Setup Wizard.
- **Creator Credits** and **End-of-Session Summary**.

### Security
- Locked down the Sabotage relay against SSRF (`src/net-guard.mjs`).
- Automated zero-personal-info checks across app files and documentation.

## [0.4.0] - 2026-12-12

"Safe `$0` Mode & First 60 Seconds."

### Added
- **Safe `$0` Mode** as the strict default: never silently touches an existing key, with automatic fallback and self-recovery on cap, error, or rate-limit and a live status pill.
- **First-60-Seconds** demo banner, viral moment button, and chaos poll.
- **"What Would Tonight Cost?"** dry-run spend simulator.

### Fixed
- Hardened launcher reliability, HTML safety, setup wizard checks, and honest documentation audit.

## [0.3.0] - 2026-12-12

"Collabs & Starter Worlds" (Stage 3).

### Added
- **Cross-Stream Sabotage** with 6-digit rooms, tokens, rate limits, and a self-hostable local/LAN relay.
- **AI Cameraman** with automatic thumbnail snaps, and **AI Build-Battle Judge**.
- Hand-crafted, chunked, undoable **Starter World Packs**: `family_flat`, `fort_battle`, and `streamer_stage`.

## [0.2.0] - 2026-12-12

"Streamer & World Memory" (Stage 2).

### Added
- **Multi-AI client** (Gemini, OpenAI-compatible / Ollama, and Demo) wired directly to the daily spend cap.
- **Multi-platform live chat & donation triggers** (Twitch, YouTube, TikTok, Streamlabs, StreamElements) plus the **Creator Control Deck** (Pause / Cancel / Panic Pause).
- **World memory:** event feed, landmarks, sign and chest readers, and hotbar peek.
- **Pro modes:** **Chat-Builds-It**, **AI Dungeon Master**, **Between-Episodes Mystery**, and **Multi-Bot Squads**.
- **Talking personas** with TTS voices and shareable **Challenge Packs**.
- **OBS WebSocket v5** integration with automatic highlight markers.

## [0.1.0] - 2026-12-12

"Stage 1 Core" — First standalone product build. Automated tests: 49/49 passing.

### Added
- Named **Simple AI Bridge** (*"Connect Any AI to Minecraft"*) and locked the core engineering rules: **zero npm dependencies**, **zero telemetry / phone-homes / auto-downloads**, **100% open human- and AI-readable code**, warm plain-English copy, and **Safe `$0` Mode** as the default.
- Zero-dependency Node.js core with Minecraft Java RCON client, offline **Demo Simulator**, MCP JSON-RPC 2.0 server, and REST API.
- **12 Zero-Credit Instant Triggers**, **Two-Brain Routing**, **80% Auto Eco-Mode**, a **100% hard daily Spend Cap**, and a live **Spend Meter**.
- **PG / Sponsor-Safe** filter, builds with **5-step Undo**, **Adopt-a-Pet**, harmless pranks, **"Previously on..."** recaps, real-weather sync, and **Guest Pass**.
- **3-Mode Web Dashboard** with SSE live updates, **OBS Hype-Train** overlay, **5-minute Setup Wizard** (`setup.mjs`), Free / Streamer Pro licensing, and plain-English **README**, **SETUP**, **FAQ**, and **HELP** docs.

## [Origin] - 2026-12-09 to 2026-12-11

From a private family project to a universal product idea.

### Milestones
- **2026-12-09 to 2026-12-10 (Family Project):** Started as a private home project on a family PC — an AI Minecraft helper that kids could chat and build with in a vanilla flat world, backed by hourly world backups so builds stayed safe.
- **2026-12-11 (Afternoon — Crossplay & RCON-to-MCP Bridge):** Upgraded the home server to Paper `1.21.6` with Geyser and Floodgate so Java (PC) and Bedrock (console) players could play together with multiple AI buddies. Built a direct RCON-to-MCP Minecraft bridge (`scan_area`, `what_player_sees`, `build_batch`, safe command guardrails, and credit/detail toggles) so AI helpers could build and play inside Minecraft without touching the host computer.
- **2026-12-11 (Evening — The Product Pivot):** Realised any family, group of mates, or streamer could use this. Pivoted the private home bridge into a universal Minecraft AI connector that works with any AI over standard MCP, with a genuinely great **Free** tier (*Home & Mates*) and a paid **Streamer Pro** tier for creators, packaged with plain-English docs.
