# Simple AI Bridge

[![Tests](https://github.com/imatsh/simple-ai-bridge/actions/workflows/ci.yml/badge.svg)](https://github.com/imatsh/simple-ai-bridge/actions/workflows/ci.yml)

Free for families and small businesses — big companies pay.

As copyright owner, I also grant free, perpetual permission for personal, home, family, and non-commercial use. Versions up to v0.9.5 remain available under the MIT License. The small-business limit is US$1M (2019 USD, inflation-adjusted).

Provided 'as is', without warranty of any kind, to the fullest extent permitted by applicable law. Nothing here limits any mandatory consumer rights you may have in your country or region.

Works in your own Roblox games, or any game built with Simple AI. Runs as an NPC, so it follows Roblox's rules.

Optional Cloud AI keys must be set up and managed by a parent or guardian (18+ or the age of digital consent in your region) under that provider's own age, privacy, and billing terms. Spend figures are local estimates.

`config.json` stores API keys locally. Protect the computer account and never share `config.json`. Anyone who deploys the optional Cloudflare relay operates that relay themselves.

Simple AI Bridge is a local play buddy for Minecraft and Roblox. It runs on your own computer.

PolyForm Small Business License 1.0.0 covers homes, families, and small businesses with fewer than 100 people and less than US$1M annual revenue. There are no nag screens, trials, or licence keys.

## Three green lights

1. **AI Ready.** Start local AI, or save your own cloud key.
2. **Game Open.** For Minecraft, press **Start Private World (This PC only)** after you accept the Minecraft EULA. For Roblox, open `starter.rbxlx` in Roblox Studio.
3. **Connected!** In Minecraft: Multiplayer → Direct Connection → type `localhost`. In Roblox Studio, press Play and say hi in chat.

On Calm Home, **Starter Packs & Mini-Games** are clickable cards. Each card has **Click to start** and a chat cue such as `Try: !build house` or `Try: !play obby`. If no game is connected, the page asks you to start or connect a game first. In chat, type `menu` or `help` with or without `!`. Mini-games are `obby`, `race`, `hide`, `riddle`, and `carnival`. Roblox starter builds also include `!build ferris`.

Tries to block unsafe chat and personal details. Filters help keep chat kids-friendly, though no automated filter is 100% perfect. Parent supervision is always recommended for young players.

NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.

Not affiliated with, endorsed by, or sponsored by Roblox Corporation.

### Give Your Minecraft World an AI Buddy — Free & Kid-Safe

Imagine playing Minecraft solo or with family and having an AI buddy right there to **insta-build forts, houses, towns, and starter worlds**, run built-in mini-games (**Floor Is Lava**, **Capture the Wool**, **Treasure Hunt**), or team up and battle alongside you — with **one-click Undo** if anything gets messy.

- **Free at home (or big-brain AI if you want):** Runs 100% free on your own computer using local AI (Ollama) and instant button triggers — or plug in Gemini, Claude, ChatGPT, or Grok whenever you want bigger builds.
- **Play together across devices:** Works on PC (Java), plus Xbox, Switch, iPad, and phones when connected via Geyser.
- **Built for Kid & Online Safety:** Runs privately on your own home computer — **no public servers with random strangers**, **no tracking or data collection**, a **Kid-Safe PG toggle**, and open-source code so any parent can paste this link into ChatGPT, Claude, Gemini, or Grok and ask *"Is this safe?"* before downloading.

> **👉 [Visit the Friendly Overview Page](https://imatsh.github.io/simple-ai-bridge/) · [⬇ Download Free (v1.0.0 ZIP)](https://github.com/imatsh/simple-ai-bridge/releases/download/v1.0.0/Simple-AI-Bridge-v1.0.0.zip) · [Release Notes & Checksums](https://github.com/imatsh/simple-ai-bridge/releases/tag/v1.0.0)**

**Zero npm dependencies. Zero server bills. Five-minute setup. Starts in Safe $0 Mode: no key, nothing sent to any AI service, nothing that can cost money.**

### Two ways to play / No surprise bills

1. **Plug in your own AI agent.** Claude Desktop, Cursor, Grok Bot, or a free local AI on this PC can drive the bridge. No API key is required for the local one, and nothing is billed from here.
2. **Ride with the in-game buddy.** That is the fun mode: a kids-friendly buddy that walks, flies, and plays mini-games with you, including carnival rides. Shortcuts such as `menu`, `help`, `!menu`, `!build`, `!games`, `!play obby`, `!stop`, and `!undo` work even at $0.

Bills only happen if you later choose a paid key of your own. Safe $0 Mode never sends a paid call.

---

## Built Live in Minecraft (1-Click Safe $0 Mode)

![Streamer Chaos Stage built live in Minecraft](docs/media/in-game-chaos-stage.png)

| Floor Is Lava Arena + Live AI Squad Bot | Family Flat Builder Pack (Free 40×40 Plots & Walkways) |
| :---: | :---: |
| ![Floor Is Lava Arena with live AI Squad bot](docs/media/in-game-floor-is-lava-squad.png) | ![Family Flat Builder Pack fenced 40x40 plots and walkways](docs/media/in-game-family-flat-plots.png) |

### Safety & Setup Tour

![Simple AI Bridge Safety & Setup Tour](docs/media/safety-and-warnings.gif)

| First-Run Setup (`Safe $0 Mode` Default) | Peace-of-Mind Safety & Spend Guardrails |
| :---: | :---: |
| ![First-Run Setup Screen](docs/media/01-first-run-safe-mode.png) | ![Peace-of-Mind Safety and Spend Controls](docs/media/02-peace-of-mind-safety.png) |

> **First-time Windows popups**
>
> 1. Unzip the folder, then double-click **`01 - DOUBLE CLICK TO START.bat`**.
> 2. If Windows shows a blue SmartScreen popup (*"Windows protected your PC"*), click **More info → Run anyway**. That is normal for a free open-source app without a paid signing certificate.
> 3. If Windows Firewall asks to Allow **`Node.js JavaScript Runtime` (`node.exe`)** (or **Java (`java.exe`)** when starting a Minecraft Private World), click **Allow** once. It only runs locally on your own computer (`127.0.0.1`), and Windows remembers your choice for that folder.
>
> On a Mac, the first time you may need to **right-click `Start-SimpleAIBridge.command` → Open**. You can inspect every line of the launcher first, or click **🤖 Ask Your Own AI If This Is Safe** inside the dashboard.

<details>
<summary><strong>Technical summary (for developers &amp; streamers)</strong></summary>

Turn **any AI** (Claude Desktop or Cursor via MCP, or Claude, ChatGPT, Gemini, Grok via API key, or a free local Ollama — web-only chat pages cannot talk directly to localhost without MCP or an API key) into a live Minecraft co-host, world-builder, battle buddy and stream chaos engine, **or run it with no AI at all**: a lot of the fun is free local commands.

</details>

## Your first 60 seconds

1. **Double-click a launcher** (it checks for Node.js 20+; if it's missing it shows the one-line install command, and https://nodejs.org/ as a fallback):
   - Windows: `01 - DOUBLE CLICK TO START.bat`
   - Mac: `Start-SimpleAIBridge.command` (first time: right-click → Open)
   - Linux: `start-simple-ai-bridge.sh`
   - or, from a terminal: `node server.mjs`
2. Your browser opens http://localhost:3850/ as soon as the bridge is ready. The first time, a **Pick Your Vibe** card offers four one-click setups (or **Skip — take me straight in**). A banner at the top says **Demo / Safe $0 Mode** with a live **$0.00** spend meter and three big buttons: **Build Family Flat**, **Trigger Fireworks**, **Run Chaos Poll**.
3. When you're ready: **Connect to My Real Minecraft World →** opens a short guide plus a *Test connection* button.
4. Streaming? Switch to **Streamer Live** and press **Simulate a 30-Second Viral Stream Moment**: a pretend $5 tip from a viewer fills the Hype bar, a Creeper and Fireworks fire, the persona says "Uh oh, A viewer just tipped $5 to ruin your fort!", an OBS highlight marker drops, and the spend meter flashes **$0.00**. It runs five steps, makes zero AI calls and costs nothing.

| What | URL |
|---|---|
| Launcher (Family / Budget / Streamer modes) | http://localhost:3850/ |
| OBS overlay: main chaos + alerts (1920 × 1080, transparent) | http://localhost:3850/overlay |
| OBS overlay: AI co-host subtitles (1200 × 300) | http://localhost:3850/overlay/subtitles |
| OBS overlay: Mega Collab scoreboard (500 × 700) | http://localhost:3850/overlay/scoreboard |
| MCP server (JSON-RPC 2.0, HTTP POST) | http://localhost:3850/mcp |
| Plain-English AI status (the top-bar pill) | http://localhost:3850/api/status |
| Live events (Server-Sent Events) | http://localhost:3850/api/events |
| Calm setup shell (preview) | http://localhost:3850/calm |

---

## Safe $0 Mode (the default)

- With no key configured, **nothing is ever sent to an AI service.** Triggers, starter worlds, undo, the offline judge and built-in witty fallback lines all work.
- **Your PC's `GEMINI_API_KEY` / `OPENAI_API_KEY` environment variables are ignored** unless you set `"ai": { "allowEnvKeyFallback": true }` in `config.json`. The wizard asks plainly: *"We spotted an existing key on your PC — stay in Safe $0 Mode (default) or opt in to use it?"*
- **Local Ollama is opt-in** and only on this computer or your home network (the wizard or the web page checks `http://localhost:11434/api/tags` with a short timeout). It costs $0.
- **If a paid key hits its cap, errors or gets rate-limited mid-stream, the bridge doesn't crash**: it drops into Safe $0 Mode, keeps every Zero-Credit trigger going, answers chat with a witty built-in line, and recovers by itself after a short cooldown.
- A **status pill** in the top bar always tells you which of these is true:
  `Safe $0 Mode (No API Key)` · `Local Ollama ($0)` · `Gemini Connected (Cap: $1.00)` (or your provider's name) · `Cap Hit → Safe $0 Mode Active` (also shown for errors and rate limits).

### What Would Tonight Cost?
A dry-run **spend simulator** in the launcher (**Simulation Only — $0.00 Real Spend**). Pick *Family Night · 2 hrs*, *Chill Stream · 2 hrs* or *Chaos Stream · 100 viewers*, pick a cap ($0.50 / $1.00 / $2.00 / $5.00), and watch a two-bar race between "plain AI answers everything" and Simple AI Bridge, with the exact moment Eco-Mode starts (80%) and the moment the local spend cap (estimate) flips to Safe $0 Mode. **Use This Cap** applies your choice to the live budget. It makes no AI calls and spends nothing. The numbers are **estimates** from a fixed, pretend 2-hour session and editable model prices, not a quote. (REST: `POST /api/demo/spend-sim`; MCP tool: `spend_sim`.)

---

## Why Simple AI Bridge?

- **Bring Your Own AI (and your own key):** any MCP-compatible AI client can drive the 57 tools; the built-in AI calls work with Gemini's free tier, OpenAI-compatible APIs or local Ollama. You stay in control of your spend.
- **Java first, Bedrock through Geyser:** commands use Java 1.21+ syntax (PaperMC is a good fit). With GeyserMC + Floodgate, Xbox, Switch and iPad players can join the same world.
- **Test before you touch a live world:** the built-in **Demo Simulator** lets you try every mode and button without a Minecraft server.
- **Zero dependencies:** pure Node.js ESM, nothing to `npm install`.

## Two lanes: Home & Mates (Free) or Streamer Pro
The first time you open the dashboard it asks one simple question: **how will you play?** You can switch any time with the lane switch in the top bar (it is saved as `"lane"` in `config.json`).

- **🏡 Home & Mates (Free):** for playing at home with family and friends. Every streaming bit is tucked away completely (no Twitch / YouTube / TikTok / Kick hooks, no OBS overlays, no Stream Deck, no Discord VIP Auto-Whitelist, no Mega Collab SMP, no Cross-Stream Sabotage). The words are friendlier too: **Minecraft Game Link** instead of "RCON", **Undo Last Change** instead of "undo last build", **settings file** instead of "JSON". Starter worlds: **Family Flat** and **Fort Battle**. Discord: free webhook recaps.
- **🎥 Streamer Pro:** everything for going live. Starter worlds: **Streamer Chaos Stage** and **Mega Collab Hub**. Discord: webhook recaps plus the members-only bot, Paid Member Role ID and VIP Auto-Whitelist.

**Safety is always on, in both lanes.** Secrets Hidden, the basic Anti-Lag Shield, PG-Safe, the Spend Cap and Safe $0 Mode, Undo snapshots, Check My Server and the Peace-of-Mind Safety Card work exactly the same in both.

## Pick your mode (3-mode web launcher)

One local dashboard (works on a second monitor, or your phone over Wi-Fi) that hides the clutter you don't need:

1. **Family & Mates (free forever):** kid-safe PG toggle, one-click Undo, a daily credit cap, and the zero-setup **Collab Guest Pass** (friends hop on your server and are detected automatically).
2. **Budget / $0 Setup (free forever):** built around free Gemini keys, **13 Zero-Credit Instant Triggers** and **Two-Brain Routing** (cheap/free model for chatter, smart model only for big builds).
3. **Streamer Live (Streamer Pro, free):** second-screen control deck with Panic Pause/Cancel, a transparent OBS Hype-Train overlay, stream hooks (Twitch chat, Streamlabs, StreamElements, YouTube, TikTok), talking AI personas, OBS highlight markers, Cross-Stream Sabotage, the AI Cameraman, the Vision Build-Battle Judge, the **Mega Collab SMP** (up to 20 streamers, free Guest Passes) and **Discord Auto-Whitelist**.

## Hard credit and budget controls

Nobody should get a surprise AI bill mid-stream:

- **13 Zero-Credit Instant Triggers:** creeper, loot drop, fireworks, rain, clear weather, night, day, speed boost, skin swap, skin reset, fort timer, heal everyone, and the PG-safe confetti that stands in for the creeper. They run as plain RCON commands with **0 AI calls**.
- **Two-Brain Routing:** a free/fast model for everyday chat and movement; the heavy model only for big builds or strategy.
- **Local spend cap (estimate) + 80% Eco-Mode:** at 80% of your daily cap replies get shorter and polling slows instead of cutting out; at 100% paid AI stops and **Safe $0 Mode** takes over while triggers keep firing.
- **Live Spend Meter + Panic Pause:** estimated session usage on the control screen, plus a one-click pause/cancel if chat gets wild.

> **Billing & Liability Notice:** Simple AI Bridge starts in **Safe $0 Mode** with no AI keys and runs on your own computer. Its spend meter and daily cap are local estimates based on token prices, not a limit set by your AI provider. If you add your own paid AI key, you're responsible for that provider account and its charges, so please also set a hard spending limit in your provider's dashboard. This software comes "as is" under the [PolyForm Small Business License 1.0.0](LICENSE), but nothing here limits any rights you have under the Australian Consumer Law.

## Never start on a blank map: 4 one-click starter worlds
Every pack is built with chunked `/fill` commands (split under Minecraft's 32,768-block limit) and saves an **undo snapshot** first.
- **Family Flat** (`family_flat`): four 40×40 fenced plots around a lantern-lit plaza with campfires, benches, flower-lined paths and stocked chests.
- **Fort Battle** (`fort_battle`): two weathered stone-brick castles with towers, banners and battlements, a moat with a long bridge, trenches and barricades, and teams set up.
- **Streamer Stage** (`streamer_stage`): a stadium with tiered seats, a grand archway, a red-carpet runway, a host podium, build plinths, prize drop zones and a firework ring.
- **Mega Collab Hub** (`mega_collab`): a lantern plaza and round Chaos Dome arena ringed by eight numbered team bases (Red, Blue, Green, Gold, Purple, Aqua, Orange, White), with lantern-lit paths, campfires, benches and a community welcome board.

## What it does

**Everyday**
- Zero-Credit Instant Triggers, Two-Brain routing, spend cap + Eco-Mode (above).
- **PG / Sponsor-Safe** switch: filters bad words, refuses griefing blocks, swaps scary things for silly ones (a creeper becomes confetti).
- **Undo**: every build is snapshotted first, and the last 5 can be rolled back.
- Guest Pass (Bedrock .names understood), pets, pranks, grudges, "Previously on..." recaps, hype train, secret agenda, real-weather sync.

**Streaming and play**
- **Real AI calls:** Gemini (free key), Ollama / LM Studio / any OpenAI-compatible server, with picture input for Vision. Every call goes through the spend meter.
- **Live chat and donations:** Twitch chat (read-only, no login), plus Streamlabs, StreamElements, YouTube and TikTok events through local webhooks. Tip tiers: under $5 fireworks, $5–19.99 a mob (confetti in PG), $20+ the buddy turns traitor for 2 minutes (just silly in PG). Subs upgrade the buddy's gear; likes fill the hype bar. Cooldowns are per viewer and global.
- **Creator Control Deck:** one big **PAUSE** button holds every chat or donation action; resume, cancel the queue, or emergency-stop.
- **World memory:** a 30-second "what just happened" feed, saved landmarks, sign and chest reading, hotbar peek.
- **Pro modes:** Chat-Builds-It, AI Dungeon Master, Between-Episodes Mystery, Multi-Bot Squads.
- **Voices:** Hype-Man, Deadpan Boss, Sneaky Spy, Calm Coach and Clueless Rookie, read aloud by your browser for free (or a studio voice with your own key).
- **Challenge packs:** "10-Minute Fort Raid", "Floor Is Lava", "Chat Controls Everything", plus JSON export and import.
- **OBS:** highlight markers saved as CSV, EDL and YouTube chapters; saves the Replay Buffer when connected.

**Collabs and content**
- **Cross-Stream Sabotage:** two streamers share a 6-digit code and their chats send each other (PG-filtered, pausable) chaos, over your LAN or through your own free Cloudflare relay.
- **AI Cameraman:** orbit shots of a player or landmark with a spectator camera bot, saved as camera paths.
- **Thumbnail snaps** and the **Build-Battle Judge** (Vision AI, or a fair offline judge) with a leaderboard and fireworks for the winner.

## Optional In-World AI Squad Companion (`companion/`)

Want to watch your AIs actually log into Minecraft, wander in **True Free Roam**, tag along in **Follow Me**, defend you with **Bodyguard**, stumble, and learn from your shared `$0` lessons? See [`companion/README.md`](companion/README.md) — kept completely separate so core Simple AI Bridge stays **zero npm dependencies**. If an AI agent is installing Simple AI Bridge for you, it will **ask for your OK first** before installing `companion/` (which installs Mineflayer inside `companion/` only and needs `online-mode=false` on a local/LAN server for offline test avatars).

## New in v0.9.3 ("Live Playtest Polish + GitHub Release Ready")
Polished from a real multi-bot playtest on a live Paper 1.21.6 server — plus MIT open-source licensing and verified AI instructions:
- **Treasure Hunt upgraded:** chests always spawn on open surface ground (never buried in a hillside), hot/cold distance hints tick every 1.5 s, a glowing sparkle pillar marks the chest, and the win radius is 3 blocks.
- **Clean emojis on Paper 1.21.6:** RCON chat and title payloads use ASCII `\uXXXX` escapes across all gameplay modules so emojis never garble.
- **Smarter AI coordinates:** `GET /api/referee` now exposes Floor Is Lava `islands[]` and Build-Off `pads` / `votePads`, and `GET /api/ai-prompt` gives any connected AI the live 57-tool setup and `$0` Local Learning workflow.
- **Proved live at $0.00 with local Ollama (`qwen2.5:3b`):**
  - *Before (0 lessons):* guessed generic advice (*"Floor Is Lava: keep hydrated, use obsidian"*).
  - *After loading shared `data/lessons.json`:* quoted exact bridge rules (step 3 blocks outside the build pad before `/fill`, stay on 2-block-tall safe islands, call `/api/treasure/hint`), spoke in Minecraft chat, and saved a new lesson itself — total AI cost **$0.00**.

## New in v0.9.2 ("Release-Ready Packs + $0 Local Learning")
Every bundled mini-game now has real rules run by a small backend referee, so an AI never has to watch for them:
- **Parkour Sprint:** the referee spots who lands on the Emerald Finish Pad first, announces the winner and everyone's time, and fires fireworks. The course is built for normal vanilla jumps: no Jump Boost.
- **Floor Is Lava:** after a 10-second head start, anyone whose feet touch the glowing orange floor hears "touched the lava!" and the last one standing is the Lava Legend. (Still pretend lava: no real lava, ever.)
- **Team Build-Off:** real Red and Blue build pads with a glass divider and two voting pads, a surprise PG-safe theme each game (pirate ship, rocket pad, mini castle, ice-cream shop...), and a real vote count at the end.
- **Zombie Wave Defense:** a starter cobblestone and oak barricade ring, a heads-up when PG-Safe turns zombies into tiny bouncy slimes or the world is on Peaceful, keepInventory during the game, and on Stop or victory the leftover mobs are cleared and it turns day.
- **Treasure Hunt:** one clear game: 3 hidden chests in a row with everyone's own warmer / colder hints; first to a chest scores it.
- **Capture the Wool:** the pack text is honest: snowballs just give a playful knockback.
- **No duplicate names:** the streamer challenge is now "Lava Bridge Dash", and the voices are "Calm Coach" and "Deadpan Boss".
- **$0 Local Learning:** AI companions save one-line lessons ("worked" / "failed") with remember_lesson and read them with get_lessons. One shared notebook on your computer (data/lessons.json, up to 50), so when one AI learns a trick every connected AI gets it. The dashboard's "Local AI Lessons ($0)" panel shows them, downloads a backup (.json, or a .md cheat sheet for any free local AI), imports a backup, and warns you before clearing. Nothing is ever sent anywhere.

## New in v0.9.1 ("Live Playtest Cleanup")
Twelve fixes found by playing for real on a Paper 1.21.6 server:
- **Undo on fresh chunks:** loading new chunks (forceload) gets a 20-second wait, so it no longer times out.
- **Split-screen dashboard:** the top bar never covers "Reset today's meter" any more, and errors never just say "OK".
- **Tidy mini-games:** stopping, finishing or swapping a game removes leftover scoreboards (including an old Fort Wars sidebar), hides the sidebar and clears titles. Clearer start / stop messages.
- **Better blueprints:** trees and grass inside the build area are cleared first, a foundation fills gaps on bumpy ground, and the new **Neon Glow** style really glows (it used to quietly turn into Oak).
- **Town Crew lands on solid ground:** every NPC spot is checked for ground underneath and room to stand, so nobody spawns inside a hill.
- **Reading the world on Paper 1.21.6:** hotbar_peek returns all 9 hotbar slots (0 to 8), and read_sign reads 1.21.6 sign text.
- **"Could not set the block"** (the block was already there) is no longer counted as a failure, so Fort Wars shows a green tick.
- **AI-friendly tools:** every MCP tool accepts player, near, owner, target or by for "which player".
- **AI buddies can play:** 1 person + 1 AI buddy avatar can start 2-player games.
- **Capture the Wool for real:** wool pedestals, base spawnpoints, keepInventory, no friendly fire, glowing carriers, points and fireworks when you bring the wool home.
- **Parkour Sprint:** a starter step onto Pad 1 (no Jump Boost needed) and the exact pad list for AIs. How an AI can beat any parkour course: [docs/AI-PARKOUR-SKILL.md](docs/AI-PARKOUR-SKILL.md).

## New in v0.9.0 ("Lived-In Worlds")
- **Paper 1.21.6 works:** no more RCON drop after the first command, plus a quiet one-time reconnect if the link blips.
- **Undo just works:** no parking spot to set up (it uses the empty sky far away) and it force-loads the parking chunks only while it needs them.
- **Free Offline Blueprint Library:** 12 blueprints (Cosy Cottage, Log Cabin, Mini Castle, Lookout Tower, Treehouse, Lantern Bridge, Town Fountain, Flower Garden, Hero Statue, Secret Base, Market Stall, Village Square) in 8 styles and 3 sizes. $0, always undoable, PG-Safe checked and lit up so mobs don't spawn inside.
- **Lived-In NPCs:** a named Town Crew, "Move NPCs In!", "Bring My Area to Life", gentle Living World moments and a cheeky Loot Goblin. Clear SAB NPCs only ever removes ours.
- **Chaos & Rival NPCs** (PG-Safe OFF, Parent PIN if you set one) and a solo Red-Team Guard Squad for Fort Wars. Never Creepers, Ghasts or the Wither.
- **Real mini-game arenas:** a floating Parkour course, a pretend-lava Floor Is Lava arena, Lucky Drop chicken parties, a $0 Treasure Hunt with warmer / colder hints, and a 6-rocket fireworks volley.
- **No-Surprise chat gate:** viewer chat commands are OFF by default on Twitch, YouTube, TikTok and Discord, are dropped while paused, and Emergency Stop also disconnects Twitch chat and the Discord bot.
- **Easier to use:** Voice ON/OFF on the main bar (free, on-device voices), a clear 3-way AI Brain choice, a tidy connection card, readable buttons, plain-English results, Named Undo, Rescue Me, Sunny Day and Copy Safe Support Info.
- **Node 20 users:** the launchers switch on WebSocket support for you, so Twitch, OBS and Discord work on Node 20 and 22.
- Full list: [CHANGELOG.md](CHANGELOG.md).

## New in v0.8.3 ("Round 2 tune-up")
A second independent blind stress test of v0.8.2 found 16 more rough edges. Every one is fixed and has its own automated test:
- **🔏 Privacy:** the release builder no longer carries any list of private words (not even scrambled fingerprints). It only looks for generic things: keys, tokens, emails, home folder paths, phone numbers, street addresses, map coordinates and home-network IP addresses. Only the files and folders on its release list are ever zipped, so a stray folder in your app folder can't sneak into the download.
- **🧯 A blank `config.json` can't stop the start:** a 0-byte or blank file is read as "no settings yet" with a plain warning. If it holds `[]`, `null`, `"hello"` or a number, it is copied to `config.json.bak` first, so nothing you typed is lost.
- **💸 The spend cap can't be talked down to $0:** an AI service that reports 0 / 0 tokens still pays the reserved estimate; a quick `route_ai_task` with no prompt and 0 / 0 estimates is counted at a small minimum; a custom model override (`ai.openai.model`) is billed at the higher of your fast / smart prices; a cloud model with a blank or $0 price is billed at a safe default (and `node setup.mjs --check` warns you); a call that finishes after you reset the meter still adds its cost; and the cap tops out at **$100** everywhere (web page, `setup.mjs` and `config.json`).
- **🎛️ Demo buttons stay demo:** the "simulate spending" buttons are refused (HTTP 403) while a paid AI is connected or real AI spend was recorded today, so they can never wipe the real meter.
- **🖼️ Pictures:** only PNG, JPEG, WebP or GIF picture types are sent to an AI (anything else is refused before any network call), and the whole request to an online AI service has a size limit. The Build-Battle Judge now says "picture too big" when that is the reason, instead of blaming the spend cap.
- **🧱 Kids-Safe building blocks:** PG-Safe is now an **allowlist**. Only ordinary building and decoration blocks (planks, logs, stone, bricks, glass, wool, concrete, copper, lights, furniture, flowers and friends) can be placed while it is on. Portals, spawners, traps, admin blocks and anything new or unusual are refused automatically.
- **🧹 Smaller fixes:** a broken or negative cap in `config.json` is locked like a $0 cap; `setup.mjs` reads numbers strictly (`1e308`, `0x10` and `1e3` are refused) and reminds you that hand edits to `config.json` need a restart; an online AI address with no API key never says "Connected"; Ollama "not found" answers `ok: false`, and odd addresses (like an IPv6 zone ID) get HTTP 403 on both detect and enable; and the studio voice never counts as $0 when its price is blank.

## New in v0.8.2 ("Spend-cap lock-down and safety tune-up")
After an independent blind stress test of v0.8.1, every finding is fixed and has its own automated test:
- **🔒 The spend cap can't be bent:** token estimates and dollar amounts must be real numbers from 0 up. Negative numbers, `NaN`, `Infinity` and text like `"abc"` are refused (over the REST API and MCP `route_ai_task`), so an AI can never lower, wipe or switch off its own spend meter. `spendUsd` is always a finite number of $0 or more, and a damaged `data/budget.json` is repaired on start.
- **🧾 Provider usage is checked:** negative, missing or broken `usage` numbers from an AI service (or a proxy) are ignored, and the meter never drops below what it was before the call.
- **🧮 Worst-case guard before every paid call:** each paid call reserves its worst case up front (longest possible prompt, full reply length, a fixed amount per image), and paid images over about 3 MB are refused before anything is sent.
- **🎚️ One home for the cap:** "Use This Cap" now saves straight into `config.json` (private 0600 file), so lowering `spendCapUsd` in `config.json` always works, and `config.json`, `node setup.mjs --check` and the running server always show the same cap. An old cap left in `data/settings.json` can only make it lower, never higher.
- **🧒 Stricter PG-Safe:** command blocks, structure blocks, jigsaws, barriers, every mob head and wall head, respawn anchors and lava cauldrons are blocked, and Minecraft colour / formatting codes are stripped from labels, signs, names and chat.
- **🧹 Tidier edges:** a non-JSON "HTTP 200" from an AI service counts as a failed call (Safe $0 fallback, nothing charged); tips are parsed strictly and capped at $10,000; numbers such as `true`, `[5]` or `"0x10"` are refused instead of being guessed; a blocked Ollama address gets HTTP 403; an empty, `[]` or `null` `config.json` gets a clear warning; `PORT=abc` falls back to a real port in every message; the banner no longer says "No API Key" when a custom AI address is saved; and the setup wizard stops cleanly (nothing saved) if piped answers run out.
- **✅ `npm test` works straight from the zip:** `test.mjs` now ships in the release, with generic privacy checks only.
- **📁 Runtime files:** Some files are not in the download because they are created on demand, the first time you use the feature that needs them: `data/` (your settings, spend meter and notes), `highlights-chapters.txt` / `highlights.csv` / `highlights.edl` (when you mark a highlight) and `request.json` (only if you make one yourself for the Windows `curl` example in SETUP.md).

## New in v0.8.1 ("World Notebook and a safety tune-up")
- **📓 World Notebook (both lanes):** up to 50 short notes about your world ("Sam: loves redstone", "house rules: no TNT near spawn"), saved on this computer in `data/world-memory.json`. Any AI you connect (Gemini, Grok, Claude, ChatGPT or a local Ollama) reads the same notebook, so switching AI brains never loses what the world remembers. MCP tools: `remember_note`, `list_notes`, `forget_note` and `world_brief` (a short catch-up for a newly connected AI). REST: `GET/POST /api/notes`, `POST /api/notes/forget`, `POST /api/notes/clear` (needs `confirm: true`), `GET /api/world-brief`.
- **🔌 Connect My AI:** a card with copy-paste settings for **Claude Desktop** (through the tiny `mcp-stdio.mjs` pipe) and **Cursor** (straight to `http://localhost:3850/mcp`). Both talk only to this computer.
- **Calmer defaults:** chat commands from Twitch / YouTube / TikTok / Kick are **off until you switch them on** (`stream.allowChatTriggers`, or the *Chat Runs My World* vibe), and the Boredom Detector is off until you turn it on (its surprise is now a firework and a cookie, it never places chests). Your vibe, persona and these switches come back after a restart.
- **Money stays put:** a **$0 cap means no paid AI calls at all** (only a free local Ollama can still answer). The optional studio voice counts towards your spend cap and stays off in Safe $0 Mode. **Use This Cap** asks you to confirm in the browser before it changes your real cap (and warns if that would raise a $0 cap); resetting the spend meter through the API (`POST /api/budget/reset`) needs `confirm: true`, and the Chaos Poll asks first when you are connected to a real server.
- **No pretend fallback:** if your real Minecraft server can't be reached, the bridge says **Not connected** and tries again every 10 seconds, instead of quietly switching to the practice world.
- **Undo you can count on:** each of the 5 undo snapshots gets its own 176 × 176 parking slot, and the Go-Live Check **Fix** button runs the five `/forceload` commands for you (121 chunks each, under Minecraft's 256-chunk limit). A `/fill` that Minecraft refuses is reported instead of "done", players standing where a starter world goes are moved just outside first, and undoing Fort Battle also removes its teams, scoreboard and landmarks.
- **Smaller fixes:** long RCON replies arrive in full, apostrophes stay in names ("Bob's Pet"), sign and chest reading understands 1.21.5+, riddle answers match whole words, Secrets Hidden also masks room and Guest Pass codes on the OBS overlay, OBS reconnects by itself (this computer only), the Discord bot handles heartbeats and rate limits, the phone remote's PIN session is tied to the device, and the "this computer only" guard now applies even if you start it with `HOST=0.0.0.0`.

## New in v0.8 ("Home & Mates, Packs and Peace of Mind")
- **Two lanes** (see above): **Home & Mates (Free)** hides every streaming bit and uses Normal-Person Words; **Streamer Pro** has the full stream toolkit. Safety works in both.
- **12 Free Add-On Packs** on a new **Free Add-On Packs** shelf. All free, no streaming account and no AI key needed:
  - **7 co-op mini-games** for your home or LAN server. They sort the real players into teams automatically, call out timers and fun events, and tidy up afterwards (teams removed, effects cleared, leftover mobs removed): **Team Build-Off**, **Floor Is Lava** (pretend lava, no real lava is placed), **Capture the Wool**, **Kid-Safe Treasure Hunt Race**, **Zombie Wave Defense**, **Parkour Sprint** and **Lucky Drop Chaos**.
  - **5 AI Buddy personalities**: **Tactical Squad Commander**, **Grumpy Dwarf Builder**, **Game-Show Host**, **Overly Dramatic Narrator** and **Friendly Kids Builder**. They talk with ready-made lines in Safe $0 Mode, or use their style with a free local Ollama or any AI key.
  - **Import / Export with creator credit**: share a pack as a small `.json` file. Packs are plain data, never code: they are checked against a strict list of safe actions, and server-admin commands (`op`, `deop`, `stop`, `ban`, `kick`, `whitelist`, `execute` and friends) are always refused. Built-in packs can't be deleted.
- **📱 Phone / Tablet Remote (Home Wi-Fi)** at `/remote`: big touch buttons for iPhone, iPad, Android and Chromebook browsers: **Panic Pause**, **Undo**, the co-op mini-games, Zero-Credit triggers, your lane's starter worlds and (in Streamer Pro) the OBS test alert. It is **off until you switch it on**. When it's on, only devices on your home Wi-Fi can reach it, and only with the random 6-digit PIN shown on your computer (5 wrong tries locks that device out for 10 minutes). The remote never sees your keys, passwords or tokens, and it can't shut anything down.
- **🛡️ Peace-of-Mind Pack** for anyone who's nervous about computers:
  - an always-visible **🛡️ Local Only · Nothing Installed** badge and an **Is This Safe?** card in plain English: no admin rights used, nothing added to startup or system folders, a **live count of every outside website contacted this session** (it stays at **0** in Safe $0 Mode), and *"Want it gone forever? Just delete this one folder."*
  - **Verify Files**: checks every app file against `SHA256SUMS.txt` (included in release downloads) to catch accidental edits or corrupted files.
  - a big **Stop & Close Completely** button: turns the bridge off and the launcher window closes by itself.
  - **Copy Safe Debug Report** (keys, tokens, passwords, IP addresses and your user name are removed, so it's safe for a bug report) and **Ask Your Own AI If This Is Safe** (a ready-made question for Grok, ChatGPT or Claude).
  - **Calm launcher windows**: a friendly title (*Simple AI Bridge — Safe & Local*), a clean screen and three plain-English lines. Plain text launchers only: no hidden `.vbs` or `.exe` wrappers.
- **1-command release builder**: `node scripts/build-release.mjs` makes a clean `Simple-AI-Bridge-v1.0.0.zip` (test suite included) plus `SHA256SUMS.txt` in `dist-release/`, leaving out `config.json`, `data/`, `.env`, backups, logs, `node_modules` and `.git`, and refusing to build if anything looks like a real key.
- **Mobile-friendly dashboard**: bigger buttons and one-column cards on small screens.

## New in v0.7 ("Big-Streamer Out-of-the-Box")
- **Pick Your Vibe** (first launch only): a welcome card offers four one-click setups, with a big **Skip — take me straight in** button. Pick one, save your Minecraft connection, or press Skip, and the card never shows again (`onboardingComplete: true` is saved in `config.json`). You can change vibe any time from the Go-Live Check.
  - **Tactical Squad Chaos**: high-energy banter, timed surprise ambushes when it goes quiet, a sneaky-spy co-host.
  - **Chat Runs My World**: rapid Twitch / YouTube / TikTok triggers with balanced cooldowns.
  - **Mega Collab Night**: Lag Shield on and all 8 teams set up on the server, ready for Guest Passes.
  - **Family / Chill Co-Op**: the strictest PG filter, zero explosions or griefing, and the gentle **Calm Coach** co-host.
  Every vibe turns on **Secrets Hidden** and **Safe $0 Mode**. Your saved API keys, Discord token and RCON details are never changed or wiped; Safe $0 just stops a saved key being used until you switch it off.
- **Dry-Run Preview**: the 🧪 badge in the top bar (or `POST /api/dryrun`). Test triggers, OBS overlays, Guest Passes and starter worlds with no server at all: commands go to a pretend world and show in the activity feed, and the overlays get real events.
- **Go-Live Check** (Streamer Live): five green / amber lights (Secrets Hidden, Spend Cap / Safe $0, PG / Sponsor filter, Lag Shield, World Backup / Undo), each amber one with a one-click **Fix** button.
- **10-Second OBS Setup**: three transparent Browser Sources, each with a **Copy URL** button and its size, plus a **Fire Test Alert** button that sends an alert, a caption and a scoreboard flash.
  - `/overlay` (1920 × 1080): the main chaos and alerts overlay
  - `/overlay/subtitles` (1200 × 300): big, high-contrast AI co-host captions that fade on their own
  - `/overlay/scoreboard` (500 × 700): live Mega Collab teams, colours, buffs and sabotage hits
- **Copy for Stream Deck** buttons: one link per control (pause, resume, pause/resume toggle, undo, hide/show secrets, test alert, any trigger, any starter world) for an Elgato Stream Deck "Website" action, Touch Portal or Loupedeck. Each link carries a random token from your `config.json`, works only on this computer, and stops working when you press **New token**.
- **Launchers that wait for you**: if Node.js is missing or too old they show the exact install command (`winget install OpenJS.NodeJS.LTS` on Windows, `brew install node` on a Mac, your package manager or `nvm install --lts` on Linux) and wait for a key press. The browser opens only once the bridge answers on `/api/status`.
- **Copy AI Setup Prompt**: a ready-made prompt for Grok, ChatGPT or Claude to design triggers, write a co-host persona or audit the code (it points them at `llms.txt`, and contains no keys or passwords).

## New in v0.6 ("Mega Collab SMP + Discord Auto-Whitelist")
- **Mega Collab SMP** (Streamer Live): one host runs Simple AI Bridge and up to **20 guest streamers** join the same server. Guest Passes are always free (no key needed). Each guest links a Minecraft name, a team colour (Red, Blue, Green, Gold, Purple, Aqua, Orange or White) and an optional Twitch channel. Their chat can then:
  - send buffs and gifts to its own streamer: `!buff`, `!gift`, `!heal`, `!cake`
  - send chaos to a rival streamer or a whole team: `!creeper @RivalName`, `!zombies blue`, `!chickens red`
  Chaos can't hit your own streamer or team. Everything still goes through PG-Safe, per-viewer cooldowns and the PAUSE button.
- **Global Lag Shield**: one shared budget for all streamer chats combined (default: at most 12 mobs and 2 explosions every 15 seconds). When ten busy chats go wild, extra chaos becomes fireworks and a shout-out instead of lagging the server, and the deck shows a calm note. You can change the limits in the panel.
- **Discord Auto-Whitelist** (Streamer Pro): supporters with your paid role type `!join TheirMinecraftName` in your members channel and are added to the server whitelist.
  - Java names and Bedrock `.Gamertag` names (via Floodgate's `fwhitelist`) are accepted, and anything else is refused before it reaches the server.
  - Each member gets **one** name; a new `!join` swaps the old name out.
  - `!leave` removes your name. Losing the role or leaving the Discord server removes it automatically.
  - The member table is hidden behind **Secrets Hidden** on stream.
- **Mega Collab Hub** starter world (`mega_collab`): a lantern plaza around a round Chaos Dome arena, with campfires and benches, grand lantern archways, a community welcome board, a ring road, and eight numbered team bases. Each base has a cosy cabin, a team bed, a banner and a stocked chest. Fully chunked and undoable.

## New in v0.5 ("Real-World Ready")
- **Check My Server** (Connect screen): finds your `server.properties`, spots why remote commands are off, and offers **Fix it for me (saves a backup first)**. It writes `server.properties.bak.<time>` first, turns on `enable-rcon` and sets a strong random password if you don't have one. Once you're connected it shrinks to a quiet green "Server's all good" link.
- **On this PC, or rented online?** The setup wizard and the Connect screen ask where your world lives, with panel steps for rented servers (Apex, Shockbyte, Bisect, PebbleHost and friends).
- **Secrets Hidden (Safe for OBS)**: in Streamer Live mode (on by default) your server address, passwords, API keys, Discord webhook/token and Sabotage room codes show as `••••••  [Peek]`, so chat can't read them if you drag the page onto stream. It isn't shown in Family mode.
- **Discord**: paste a free channel webhook and session recaps, Build Judge scorecards and thumbnail snaps post themselves (with an optional "Powered by Simple AI Bridge" footer). Streamer Pro can also run a Discord bot so members with your supporter role can fire Zero-Credit triggers (`!fireworks`) or talk to the world (`!say hi`) from chosen channels.
- **Creator Credits**: when you export a challenge pack you can add your creator name and channel link, and they show up neatly for whoever imports it.
- **End Session**: shows a short recap of how many viewer moments fired and what the AI cost.
- **Safer Sabotage relays**: only public `https://` relays are accepted. Home-network and loopback addresses are refused unless you opt in for LAN play with `"sabotage": { "allowLocalRelay": true }`.

## Honest status: what is real and what is simulated

| Part | Status |
|---|---|
| RCON, triggers, undo, world packs | Real. **Live-playtested on Paper 1.21.6** (all 6 mini-games, blueprints, Undo, and 3-bot squads) plus automated protocol tests. Java **1.21+** syntax. |
| Gemini / OpenAI-compatible / Ollama | Real HTTP calls. **Live-tested with free local Ollama (`qwen2.5:3b`) at $0.00**; paid cloud APIs tested with recorded-shape mocks. |
| Safe $0 fallback, status pill, viral moment, spend simulator | Real code, tested. The simulator's dollar figures are **estimates** from a pretend session. |
| Twitch chat | Real anonymous IRC over WebSocket (needs Node 22+). Tested with a fake socket. |
| Streamlabs / StreamElements / YouTube / TikTok | Payloads understood, but something has to POST them to `/api/stream/<platform>`. TikTok and YouTube amounts are converted to rough dollars. |
| OBS WebSocket v5 | Real protocol and auth (needs Node 22+). Tested with a fake OBS. |
| Sabotage relay | The same code runs locally (tested) and as a Cloudflare Worker (deploy-ready, not deployed). |
| Cameraman paths | Keyframes play live with /tp. The ReplayMod / Flashback JSON is a starting point, not an official import format. |
| Thumbnails | Demo snaps are drawn title cards. Real screenshots must be uploaded, because RCON cannot take pictures. |
| Discord | Webhook posts and the Gateway bot are real HTTPS / WebSocket code (bot needs Node 22+). Tested with mocks, **not yet against a live Discord server**. |
| Mega Collab SMP + Lag Shield | Real commands through RCON with strict name checks. Tested on the demo world and with ten simulated streamer chats, **not yet on a live 20-streamer server**. |
| Discord Auto-Whitelist | Real `whitelist` / Floodgate `fwhitelist` commands. Tested with a mocked Discord Gateway, **not yet against a live Discord server**. |
| Check My Server | Real file edits with a backup first. Tested on temporary server folders. |
| Launchers | The Linux launcher and its Node-missing message are tested, and the Windows `.bat` launcher is live-tested on Windows 11 with Node 20 (start, auto-open browser, and clean shutdown). The Mac `.command` is written to the same recipe but **not yet run on real macOS**. |

## Supported Minecraft editions
- **Java Edition** servers (vanilla, Paper, Spigot, Fabric, Forge...) with RCON enabled.
- **Bedrock / console / Xbox** players join a Java server through Geyser + Floodgate (and MCXboxBroadcast for consoles). A native Bedrock Dedicated Server has no RCON, so it isn't supported directly.

## Supported AI clients
Anything that talks MCP over HTTP POST (protocol 2025-06-18, 2025-03-26, 2024-11-05), plus stdio apps such as Claude Desktop through `mcp-stdio.mjs` (see **Connect My AI**). There are 57 tools, including `remember_lesson`, `get_lessons`, `remember_note`, `list_notes`, `forget_note`, `world_brief`, `world_state`, `instant_trigger`, `build_with_undo`, `undo_last_build`, `route_ai_task`, `ai_generate`, `ai_status`, `stream_ingest`, `stream_control`, `event_feed`, `landmark`, `chat_builds_it`, `dungeon_master`, `persona`, `challenge_pack`, `highlight_marker`, `sabotage`, `cameraman_orbit`, `build_judge`, `spawn_world_pack`, `viral_moment`, `chaos_poll`, `spend_sim`, `collab_smp` and `discord_whitelist`. A plain REST API (`/api/...`, `/api/tools/<name>`) mirrors them.

## 5-minute setup
**Requirements:** Node.js 20+ (22+ for the Twitch and OBS live links); no `npm install`. For a real server: PaperMC (or any Java server) 1.21+ with `enable-rcon=true`, or just use Demo Mode.

```bash
node setup.mjs          # friendly wizard: PC or rented server, RCON, cap, Safe $0 / Ollama, Discord; writes config.json
node setup.mjs --check  # health check only
node server.mjs         # or double-click a launcher
npm test                # 417 automated tests (no network, no real AI)
node scripts/build-release.mjs   # optional: a clean release zip + SHA256SUMS.txt in dist-release/
```
More in **SETUP.md** (real server, AI keys, OBS, relay), **FAQ.md** and **HELP.md**.

## Pricing

| Edition | Price | What's included |
| :--- | :--- | :--- |
| **Free (Home & Mates)** | **$0 forever** | Bring your own key (or none), Java + Bedrock via Geyser, 12 Free Add-On Packs (7 co-op mini-games + 5 AI buddy personalities), Phone / Tablet Remote, every safety feature, Family Flat + Fort Battle starter worlds, 13 Zero-Credit triggers, Family & Budget modes, spend cap + Eco-Mode, kid-safe PG toggle, Collab Guest Pass, and bots with no paid cap |
| **Streamer Pro** | **Free for homes and small businesses** | Everything in Free + Streamer Live deck, stream hooks and donations, OBS overlay and highlight markers, Chat-Builds-It, Dungeon Master, personas, challenge packs, Cross-Stream Sabotage, Cameraman, Build-Battle Judge, Mega Collab SMP with Lag Shield, Discord bot + Auto-Whitelist. |

**Nothing is for sale.** Homes and small businesses can use every feature. There is no trial timer, no price, and no licence check.

## What's Live vs Coming Soon

- **Live in the code now (417/417 automated tests passing):** everything described above, including Safe $0 Mode, the status pill, the demo banner, `$0` Local Learning, the viral moment, the chaos poll, the spend simulator, the launchers, and the setup wizard. Live-playtested on Paper 1.21.6 and free local Ollama.
- **Coming Soon:**
  - One-click desktop installers (`.exe` / `.dmg`); today it runs from the launchers or `node server.mjs`.
  - A public hosted relay URL for Cross-Stream Sabotage (the Worker code and `wrangler.toml` are ready to self-host).
  - Online checkout for optional Pro keys (**nothing is for sale yet** — this is a 100% free open-source preview while we gather player feedback).
  - A live Geyser console (Xbox/Switch/iPad) end-to-end pass and live paid-key tests against Gemini / OpenAI.
  - macOS launcher testing on a real Mac (`01 - DOUBLE CLICK TO START.bat` is the Windows starter).

## Quick FAQ
- **Does it work with my free Gemini key?** Yes: put it in `config.json` (or opt in to a key already on your PC). Zero-Credit triggers mean whole sessions can run for $0.
- **I have no key at all.** Perfect: that's Safe $0 Mode.
- **Can my friends join without installing anything?** Yes. With the Collab Guest Pass they just join your server and are detected automatically.
- **Can other streamers join my server for a big collab?** Yes. Mega Collab SMP takes up to 20 guest streamers, and Guest Passes are always free for them.
- **Will chat wreck my world?** Starter packs and big builds snapshot first, and Streamer Live has cooldowns plus a Panic Pause.
- **Is this an official Minecraft product?** No. It's an independent, community-built tool and is not affiliated with Mojang or Microsoft.

## Code Tour (Easy to Audit)
Pure Node.js (ES modules), **zero npm dependencies**, **no telemetry**, and no update or licence checks that call home. Each file explains at the top what it touches. The quickest way to check the important parts:

| Want to check... | Look at |
| :--- | :--- |
| The local web server: binds to 127.0.0.1, host-name and cross-site guards, all REST + MCP routes (with argument checks) | `server.mjs` |
| Connect My AI for Claude Desktop and other stdio apps (talks only to 127.0.0.1) | `mcp-stdio.mjs` |
| Safe $0 Mode, and how AI keys are used (and that environment keys are ignored by default) | `src/ai-client.mjs`, `src/budget.mjs`, `src/config.mjs` |
| Every Minecraft command (RCON client, and the demo world used in tests) | `src/rcon.mjs`, `src/triggers.mjs`, `src/blocks.mjs` |
| Discord webhook and bot (strict URL check, masked token, role gate, !join / !leave) | `src/discord.mjs` |
| Mega Collab SMP, Lag Shield and Minecraft-name validation for the whitelist | `src/collab-smp.mjs` |
| Sabotage relay address checks (no private or local addresses) | `src/net-guard.mjs`, `src/sabotage.mjs`, `relay/` |
| Check My Server (backup first, only touches server.properties) | `src/server-doctor.mjs` |
| Starter worlds (chunked /fill + undo) | `src/world-packs.mjs` |
| Licence: keys checked locally, nothing sent anywhere | `src/license.mjs` |
| Wiring of all the Stage 2/3 features | `src/stage23.mjs` |
| Pick Your Vibe presets and the Go-Live Check (never touch keys, tokens or RCON details) | `src/presets.mjs` |
| Stream Deck links: random token, constant-time check, this-computer-only guard | `src/streamdeck.mjs` |
| The two lanes, what each one shows, and the Normal-Person Words | `src/lanes.mjs` |
| Free Add-On Packs: strict JSON-only checks, the safe-action allowlist, teams and tidy-up | `src/addon-packs.mjs`, `packs/` |
| Capture the Wool game loop and mini-game arenas (Parkour pads, starter step) | `src/capture-the-wool.mjs`, `src/arenas.mjs`, `docs/AI-PARKOUR-SKILL.md` |
| Phone / Tablet Remote: off by default, home-Wi-Fi-only guard, PIN, lockout, session cookie | `src/lan-remote.mjs`, `public/remote.html` |
| Safety Card, outside-website counter, Verify Files and the Safe Debug Report redaction | `src/peace-of-mind.mjs` |
| The release builder (what goes in the zip and what never does) | `scripts/build-release.mjs` |
| How `config.json` is updated (only named keys, atomic write) | `src/config-file.mjs` |
| Launchers and the "wait until it's ready" helper (talks only to 127.0.0.1) | `01 - DOUBLE CLICK TO START.bat`, `Start-SimpleAIBridge.command`, `start-simple-ai-bridge.sh`, `wait-for-bridge.mjs` |
| The web page, the three OBS overlays and "Secrets Hidden" masking | `public/index.html`, `public/overlay.html`, `public/overlay-subtitles.html`, `public/overlay-scoreboard.html` |
| Every outbound connection the app can make, in one list | `llms.txt` |
| Tests, including the no-outside-network guard and the personal-info / secret scanner | `test.mjs` (`npm test`) |

Private stuff stays on your PC: `config.json` (your keys, RCON password, Discord webhook / token) and the `data/` folder are both in `.gitignore`, along with `.env`, `*.bak` backups and logs.

## Files
`server.mjs` (HTTP + SSE + MCP + REST) · `mcp-stdio.mjs` (Connect My AI for stdio apps) · `setup.mjs` · `test.mjs` · `config.example.json` · `.gitattributes` · launchers: `01 - DOUBLE CLICK TO START.bat`, `Start-SimpleAIBridge.command`, `start-simple-ai-bridge.sh` · `wait-for-bridge.mjs`

`packs/`: 12 Free Add-On Packs (`coop-*.json`, `persona-*.json`) · `scripts/`: `build-release.mjs`

`src/`: `lanes` · `addon-packs` · `lan-remote` · `peace-of-mind` · `config` · `compat` · `rcon` · `blocks` · `triggers` · `budget` · `license` · `features` · `stage23` · `ai-client` · `spend-sim` · `stream-hooks` · `world-memory` · `pro-modes` · `tts-packs` · `obs` · `sabotage` · `cameraman` · `judge` · `world-packs` · `discord` · `server-doctor` · `net-guard` · `collab-smp` · `presets` · `streamdeck` · `config-file`

`relay/`: `cloudflare-worker.mjs` · `wrangler.toml` · `public/`: `index.html` · `remote.html` · `overlay.html` · `overlay-subtitles.html` · `overlay-scoreboard.html` · `llms.txt` (an AI-readable index of the repo)

## Security notes
- Listens on **127.0.0.1 only** by default, and answers only to `localhost` / `127.0.0.1` host names (a guard against DNS-rebinding).
- For a phone or tablet, switch on the **Phone / Tablet Remote** instead of changing `host`: only private home-network addresses are let in, only to `/remote`, and only with the PIN. Public internet addresses are always refused, and **Stop & Close Completely**, the Safe Debug Report and the PIN itself only work on the computer running the bridge.
- Even if you start it with `"host": "0.0.0.0"` (or `HOST=0.0.0.0`), other devices still can't open the dashboard, settings or MCP: the same guard only lets home-network devices reach the PIN-locked remote (when it's on), and `/relay` for LAN Cross-Stream Sabotage when you set `sabotage.allowLocalRelay`.
- Cross-site POSTs from web pages are rejected, and player text is cleaned before it goes into a command.
- Set `stream.webhookSecret` if anything outside your PC can reach the webhooks, and send it in the `X-Webhook-Secret` header (it is compared in constant time; `?secret=` still works for tools that can't set headers).
- `config.json` holds your RCON password and AI keys. It is git-ignored; keep it private. Environment keys are **ignored** unless you set `ai.allowEnvKeyFallback` to `true`.
- Ollama is only ever contacted on this computer or your home network, and only after you opt in. Only that local Ollama counts as free: a $0 cap blocks every paid model.
- OBS can only be reached on this computer (`ws://localhost` / `127.0.0.1`), never over the network.
- Sabotage rooms use random tokens, size limits and rate limits, and incoming sabotage always goes through PG-Safe and the PAUSE button. Relay URLs must be public `https://` addresses (checked again after the name is looked up) unless you set `sabotage.allowLocalRelay`.
- Discord: webhook URLs must be real `https://discord.com/api/webhooks/...` links. The bot token lives only in `config.json`; `DISCORD_BOT_TOKEN` on your PC is ignored unless you set `discord.allowEnvToken`. Bot replies never ping anyone, and chat from Discord goes through the PG filter, cooldowns and PAUSE.
- Check My Server only edits `server.properties` when you press the fix button. It saves a backup first, and the AI tools can't call it.
- Mega Collab and the Auto-Whitelist only accept Minecraft names made of letters, numbers and `_` (or `.Gamertag` for Bedrock), up to 16 characters, so chat can't sneak extra server commands in. Each Discord member has one name. Guest chats can only use the collab actions list, and the Lag Shield caps mobs and explosions across all chats.
- **Secrets Hidden** masks what's on screen. It doesn't encrypt anything, so still keep `config.json` private.

---

## License & Security

- **License:** [PolyForm Small Business License 1.0.0](LICENSE) — free for homes and small businesses (`Copyright (c) 2026 imatsh`).
- **Security:** See [SECURITY.md](SECURITY.md) for private vulnerability reporting and how to self-audit the code with your own AI.
