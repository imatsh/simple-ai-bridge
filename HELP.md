# Simple AI Bridge: Troubleshooting

## What you need first
The Windows PC, Mac, or Linux computer you play on must already have **Minecraft (Java Edition)** and/or **Roblox Studio** downloaded. Simple AI Bridge connects to your games. It does not include or install them.

On Windows, double-click `01 - DOUBLE CLICK TO START.bat`. For setup help, you can ask **free Gemini**, **free Grok**, or **Grok Bot** to walk through the steps.


## In-game chat and Calm Home packs
- Type `menu`, `help`, or `games` as the whole message, with or without `!`. A sentence such as `help me find diamonds` still goes to the buddy chat.
- Starter builds: `!build house`, `cottage`, `cabin`, `tower`, `castle`, `bridge`, `arch`, or `ferris`. Type `!menu` or `!guide` to see the fuller list.
- Mini-games: `!games`, then `!play obby`, `!play race`, `!play hide`, `!play riddle`, `!play carnival`, `!play tag`, or `!play treasure`. Type `!done` at the finish, `!tag` in tag, `!stop` to stop, or `!undo` to put the last spawn back.
- Calm Home Starter Packs are clickable. Under the cards there is a dropdown and a typing box. They work after a game is connected, including in No AI Mode. Parent-only commands do not work from that box.
- If the page does not open, go to `http://localhost:3850`. Leave the small black window open while you play.
- **Check for Updates** lives under **App & Updates**. It runs only when a parent presses the button.

Start with `node setup.mjs --check`. It tells you what's wrong in plain words.

## The badge says "Not connected to Minecraft (retrying every 10 s)"
1. `server.properties` has `enable-rcon=true`, the port and the password, and you **restarted** Minecraft.
2. `config.json` has `"demoMode": false` and the same port and password. "authentication failed" means the password is wrong.
3. Same PC: host `127.0.0.1`. Another PC: use its LAN IP.
4. It retries every 10 seconds by itself; restart the bridge to retry straight away.

## Firewall
- Allow inbound TCP 25575 only if the bridge runs on a **different** PC from Minecraft. Never expose RCON to the internet.
- OBS and the overlays only work on the computer running Simple AI Bridge (local-only).
- Phone / Tablet Remote: switch it on in the dashboard. It opens to home Wi-Fi by itself, so you don't change `HOST`. Allow inbound TCP 3850 in the firewall if a phone can't connect (trusted home network only).
- LAN Cross-Stream Sabotage between two PCs: both PCs set `"sabotage": { "allowLocalRelay": true }`, and the PC hosting the room must be reachable on the home network (`HOST=0.0.0.0`, or the phone remote switched on). Only `/relay` is opened.

## "Port 3850 is in use"
It's probably already running. Otherwise set `"port"` or run `PORT=3900 node server.mjs`.

## The pill says "free local mode" / AI says "offline demo reply" / AI errors
- `free local mode (No API Key)` is normal: no key is set, so built-in replies are used and nothing can cost money. Add a free Gemini key, free Grok, or opt in to Ollama (SETUP.md §3).
- You have `GEMINI_API_KEY` set but it isn't used? That's on purpose: set `"ai": { "allowEnvKeyFallback": true }` to opt in (or paste the key into `config.json`).
- `Cap Hit → free local mode Active`, `AI Error → ...` or `Rate-Limited → ...`: the bridge keeps running on free built-in lines and triggers, and retries the AI by itself after about a minute.
- "HTTP 400/403": the key is wrong or the API isn't enabled. "HTTP 429": you've hit the free daily limit, so wait or switch to Ollama.
- Ollama: make sure `ollama serve` is running and the model is pulled. Vision needs a vision model such as `llava`.
- "Daily spend cap reached": raise `spendCapUsd` (or pick one in **What Would Tonight Cost? → Use This Cap**) or wait until tomorrow. Triggers still work.
- Ollama "No answer": start it (`ollama serve`), then press detect again. It must be on this PC or your home network.

## Twitch or OBS won't connect: "needs Node.js 22 or newer"
These live links need **Node 22 or newer** (`node -v`); the message says so in plain English and nothing else is affected. Everything else runs on Node 20.

## Launchers
- "needs Node.js 20 or newer": the launcher shows the exact command for your computer. Windows: `winget install OpenJS.NodeJS.LTS`. Mac: `brew install node`. Linux: your package manager, or `nvm install --lts`. (Or download the LTS installer from https://nodejs.org/.) Then double-click the launcher again.
- The browser didn't open: the launcher waits up to 60 seconds for the bridge to answer on `/api/status`, then gives up quietly. Open http://localhost:3850/ yourself. If the window shows an error, that message says why.
- Mac: if the `.command` file won't open, right-click it → Open once. Linux: run `bash start-simple-ai-bridge.sh` (or `chmod +x` it).
- "Port is already in use": the bridge is probably already running, so open http://localhost:3850/.
- OBS: check that **Tools → WebSocket Server Settings** is enabled, the port is 4455 and the password matches. "wrong password" means authentication failed.
- Twitch: use just the channel name (letters, numbers, underscore).

## Donations don't do anything
- POST to `/api/stream/<platform>` and check the reply's `items[].status`: `queued` means the deck is **paused**, `cooldown` means try again shortly, and `ignored` means no rule matched.
- A 401 reply means `stream.webhookSecret` is set: send the `x-bridge-secret` header.

## Sabotage
- "Room not found": codes expire after 12 hours, or you typed it wrong. "Room is full": rooms hold 2 by default.
- LAN: B's relay address must be `http://<A's-ip>:3850/relay`, B needs `"sabotage": { "allowLocalRelay": true }`, and A must run with `HOST=0.0.0.0`.
- "Relay addresses must start with https://" / "points at this PC or a private network": public relays must be `https://`, and home-network addresses need `allowLocalRelay` (above).
- "cooling down" / 429: there's a 15-second cooldown between sends and relay limits per minute.
- Nothing arrives: check whether you pressed **PAUSE**. Incoming sabotage waits there too.

## "Couldn't reach your Minecraft server yet"
That usually means remote commands (RCON) are still switched off. On the Connect screen press **Check My Server**, then **Fix it for me (saves a backup first)**, and restart Minecraft. Your old settings are saved as `server.properties.bak.<time>` next to the original, so to undo just rename it back. For a rented server, make the change in your host's panel and use the RCON port the host shows.

## Discord
- "That isn't a Discord webhook link": copy it again from Server Settings → Integrations → Webhooks. It must start with `https://discord.com/api/webhooks/`.
- Bot says "needs Node.js 22 or newer": update Node. Webhook posts still work on older Node.
- Bot connects then stops with "Message Content Intent": turn that switch on in the Developer Portal → Bot.
- Bot stops with "token was rejected": reset the token in the Developer Portal and paste it into `config.json` again.
- Members get "This room is for members with the supporter role": check `paidRoleId` and that the channel ID is in `allowedChannelIds`.

## Mega Collab SMP
- "That Guest Pass code was not found": codes look like `GP-ABCD2345`. Ask the host for a fresh one.
- Chat says "Chaos is for rivals": chaos needs a target that isn't your own streamer or team, e.g. `!creeper @RivalName` or `!creeper blue`.
- Chaos turned into fireworks: that's the Lag Shield keeping the server smooth. The panel shows how much of the budget is in use.
- A guest's Twitch chat doesn't work: linking needs Node.js 22 or newer and a Twitch channel name on their pass.

## Discord Auto-Whitelist
- "Minecraft names are 3-16 letters, numbers or _": Java names only use those characters. Bedrock players add a dot and use _ for spaces (`.Cool_Gamer`).
- "already linked to another member": each Minecraft name belongs to one Discord member. The host can free it in the member table.
- Bedrock players aren't let in: check that Floodgate is installed (it provides `fwhitelist`) and that `/whitelist on` is set.
- Names don't drop off when someone loses the role: turn on **Server Members Intent** for the bot and reconnect it.

## I can't see the Secrets Hidden switch
Since v0.8 it shows in every tab and both lanes (top bar). If the top bar is squashed on a small screen, scroll the header sideways or turn the phone.

## Starter worlds and big builds
- Every `/fill` is split under 32,768 blocks automatically. If you still see errors, the area isn't loaded: stand closer or `/forceload` it.
- Real-server undo needs `rcon.stagingOrigin` (SETUP.md §2). Each of the 5 snapshots can be up to 176 × 176 blocks wide (every starter world fits); the slots sit side by side along X.
- "Snapshot failed" or "not loaded": the parking area isn't force-loaded. Press **Fix** on the Go-Live Check (it runs the 5 `/forceload add` commands) or paste them from SETUP.md §2.
- "No blocks were cloned" during a snapshot is fine: that spot already matched, so there was nothing to copy.
- "Not connected": your real server can't be reached. Nothing runs until it connects again (it retries every 10 seconds). Check the server is on and RCON is enabled.
- Undo is a convenience, not a backup. Keep normal world backups.

## Cameraman does nothing
The camera bot (`CamBot` by default) must be logged in to the server. RCON can move it but can't create a player. Orbit targets can be a player name or a saved landmark.

## Bedrock dot-names (.Gamertag)
Geyser + Floodgate players get a leading dot. They're shown without it and counted as real players. Add `"aliases": { ".Gamertag": "Zed" }` for friendly names and `botNames` for your bot accounts.

## MCXboxBroadcast: friends can't see the world
Re-run it and sign in to the spare Microsoft account again (sign-ins expire). Make sure your players are friends with that account, and check that UDP 19132 is reachable.

## Commands error on my server version
Commands use Java **1.21+** syntax (`count:` item components, `front_text` signs). For older versions edit `src/triggers.mjs`, `src/features.mjs` and `src/blocks.mjs`.

## Pick Your Vibe card / first launch
The welcome card shows once. **Skip — take me straight in**, picking a vibe, or saving your connection hides it for good (`"onboardingComplete": true` in `config.json`). To see it again, set that to `false` and restart. Vibes never change your API keys, Discord token or RCON details. They do switch on **free local mode**, so a saved key isn't used until you press **Fix** / turn Safe $0 off (`POST /api/safe-zero {"on": false}`).

## Dry-Run Preview
The 🧪 badge in the top bar turns it on and off. While it's on, nothing reaches your Minecraft server: commands run in a pretend world and the feed says how many were simulated. Overlays, Guest Passes and starter worlds all still work, so you can rehearse a stream. Turn it off before you go live.

## Go-Live Check stays amber
Press the **Fix** button beside the amber line. "World Backup / Undo" on a real server sets an empty parking area for undo snapshots (around x 30000, z 30000, below y 0) in `config.json`. Keep that area empty, and force-load it with `/forceload add 29990 29990 30500 30500`.

## 10-Second OBS Setup
There are three Browser Sources: `/overlay` (1920 × 1080), `/overlay/subtitles` (1200 × 300) and `/overlay/scoreboard` (500 × 700). Press **Fire Test Alert** and all three should react within a second. The old `/overlay.html` address still works.

## Stream Deck buttons don't work
- Copy the link again from the **Stream Deck buttons** card. After **New token**, every old link stops working.
- The links only work on the computer running Simple AI Bridge (they answer 403 from any other device), even with `HOST=0.0.0.0`.
- In the Elgato Stream Deck app, use **System → Website** and tick **GET request in background**. GET and POST both work, and the token can go in an `x-streamdeck-token` header instead.

## Copy AI Setup Prompt
It copies a prompt you can paste into Grok, ChatGPT or Claude. It includes your trigger names and the local addresses, but never your keys, tokens, passwords or server address.

## Overlay is blank in OBS
Open the URL in a normal browser first. The pill should say "Buddy ready" (or "Buddy ready · Safe $0"). In OBS right-click the source → **Refresh cache**.

## The phone remote won't load
- Is it switched on? The **📱 Phone / Tablet Remote** box on the computer must say it's on, and you need to **restart** Simple AI Bridge once after switching it on.
- Same Wi-Fi? The phone must be on your home network (not mobile data, not a guest network that blocks devices from seeing each other).
- Use the number address the box shows (like `http://192.168.1.20:3850/remote`). Names like `mypc.local` are refused on purpose.
- Windows Firewall: allow Node.js on **private** networks when asked (or add an inbound rule for port 3850, private only).
- "Too many wrong PINs": wait 10 minutes, or press **🔑 New PIN** on the computer (that also signs every phone out).
- "Only devices on your home Wi-Fi": your phone has a public address (for example on mobile data). That's the guard doing its job.

## A pack won't import
The message says exactly what's wrong (for example `"op" is a server-admin command and is never allowed`, or `unknown field`). Packs must be plain `.json` with `"format": "simple-ai-bridge-addon-pack"`, 32 KB or smaller, and can't reuse a built-in pack's id. Built-in packs can't be deleted. A mini-game says it needs more players? Team games need at least 2 people online.

## Verify Files says something changed
If you edited a file yourself, that's expected. Otherwise download a fresh copy. Running from the source code (no `SHA256SUMS.txt`)? It shows a local fingerprint instead, which is normal.

## Stop & Close Completely
It only works on the computer running Simple AI Bridge (never from a phone). After you press it the launcher window closes by itself. If a window stays open on a Mac, it just says the process finished; close it.

## Copy Safe Debug Report
Paste it into a bug report as-is: API keys, tokens, passwords, IP addresses and your computer's user name are already removed. Have a quick read first anyway.

## Building a release zip
`node scripts/build-release.mjs` stops with a message if any file looks like it contains a real key: remove it and run it again. The zip and `SHA256SUMS.txt` land in `dist-release/` (git-ignored).

## A file the docs mention is not in my folder
Some files are not in the download because they are created on demand, the first time you use the feature that needs them: `data/` (your settings, spend meter and notes), `highlights-chapters.txt` / `highlights.csv` / `highlights.edl` (when you mark a highlight) and `request.json` (only if you make one yourself for the Windows `curl` example in SETUP.md). Nothing is missing from your download.

## Things that changed in v0.8.3 (you might notice these)
- **PG-Safe only allows ordinary building blocks now.** If a build is refused with "PG-Safe mode blocks ...", pick a normal building block (planks, stone, glass, wool, concrete...) or turn PG-Safe off for grown-up worlds.
- **"Demo spend buttons are off"**: the simulate-spending buttons only work in free local mode with no real AI spend today. To clear a real meter use `POST /api/budget/reset` with `confirm: true`.
- **A `config.json.bak` appeared:** your `config.json` held something that wasn't settings (like `[]` or `null`), so it was kept as a backup before the app saved its own settings.
- **"set up, but no API key is set"** in the top bar: you saved an online AI address without its key. Add the key, or nothing will be sent.
- **The cap won't go above $100**, and a broken cap in `config.json` (blank, negative, text) locks paid AI until you fix it and restart.

## Tests
`npm test` runs all 424 tests (they ship in the release zip too, so it works straight after unzipping) on random ports in temp folders. They never touch your data, a real server, or any outside service (AI keys in the environment are ignored during tests, and a guard fails the run if anything tries to reach a non-local address).

## Chat commands do nothing
Since v0.8.1 viewer chat commands (`!fireworks` and friends) are **off until you switch them on**: set `"stream": { "allowChatTriggers": true }` in `config.json` or pick the **Chat Runs My World** vibe. Donations, subs and the members-only Discord bot are not affected.

## The World Notebook
Notes live in `data/world-memory.json` on this computer (up to 50; the oldest drops off). Any AI you connect can read them with `list_notes` or `world_brief`. **Forget all notes** asks first.

