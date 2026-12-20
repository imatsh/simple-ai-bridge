# Simple AI Bridge: 5-Minute Setup Guide

## 0. Try it with no Minecraft server (30 seconds)
Double-click a launcher: `01 - DOUBLE CLICK TO START.bat` (Windows), `Start-SimpleAIBridge.command` (Mac; first time right-click → Open) or `start-simple-ai-bridge.sh` (Linux). Each checks that Node.js 20+ is installed, starts the bridge, waits until it answers, then opens your browser. If Node is missing or too old, it shows the one-line install command and waits for a key press:
- Windows: `winget install OpenJS.NodeJS.LTS`
- Mac: `brew install node`
- Linux: your package manager (for example `sudo apt install nodejs npm`), or `nvm install --lts` if that version is too old
- Anywhere: the LTS installer from https://nodejs.org/

The first time, a **Pick Your Vibe** card appears: choose Tactical Squad Chaos, Chat Runs My World, Mega Collab Night or Family / Chill Co-Op, or press **Skip — take me straight in**. Want to rehearse with no server at all? Press the 🧪 **Dry-Run** badge in the top bar. Or run it by hand:
```bash
node server.mjs
```
Open http://localhost:3850/. You're in **Demo / free local mode**: the top bar pill says `free local mode (No API Key)`, nothing is sent to any AI service and the spend meter stays at **$0.00**. Press **Build Family Flat**, **Trigger Fireworks** or **Run Chaos Poll** in the banner, or any **Try It** button. In **Streamer Live**, **Simulate a 30-Second Viral Stream Moment** plays a whole pretend tip-to-highlight sequence for $0.00, and **What Would Tonight Cost?** estimates a session before you spend anything.

## 1. Run the wizard (2 minutes)
The first question is **"Where's your Minecraft world? On this PC, or rented online like Apex / Shockbyte / Bisect / PebbleHost?"** Answer `demo` (the default), `pc` or `online`.
```bash
node setup.mjs          # interactive, writes config.json
node setup.mjs --check  # health check only
node setup.mjs --yes    # accept every default: demo + free local mode
```
The last question is about AI and **defaults to free local mode**. If the wizard spots a `GEMINI_API_KEY` / `OPENAI_API_KEY` on your PC it asks *"We spotted an existing key on your PC — stay in free local mode (default) or opt in to use it?"*. It can also look for a local Ollama (only if you say yes) and takes an optional Gemini key. Answers can be piped in, and `CONNECTOR_CONFIG=/path/config.json` picks another config file.

## 2. Connect a real Java server (optional)
In `server.properties`:
```
enable-rcon=true
rcon.port=25575
rcon.password=pick-a-strong-password
```
**Shortcut (world on this PC):** on the Connect screen, type your server folder and press **Check My Server**. If remote commands are off, press **Fix it for me (saves a backup first)**: it saves `server.properties.bak.<time>`, sets `enable-rcon=true` and a strong random `rcon.password` if you don't have one, and fills them into the Connect form. Restart Minecraft afterwards.

**Rented server (Apex, Shockbyte, Bisect, PebbleHost...):** in your host's web panel open Files → `server.properties`, make the same three changes (some hosts assign their own RCON port; use that one), restart from the panel, then put the server's address and RCON port into the Connect screen.

Restart Minecraft. In `config.json` set `"demoMode": false` and the same host, port and password (the wizard does this). Never port-forward RCON to the internet.

**Undo on a real server** needs `rcon.stagingOrigin`, e.g. `{ "x": 0, "y": -60, "z": 20000 }`: an **empty, loaded** area where snapshots are parked (it gets overwritten). There are 5 snapshot slots side by side along X, each 176 × 176 blocks (11 × 11 = 121 chunks), so keep an area about 880 × 176 blocks clear there. Keep it loaded with one `/forceload add` per slot (each is under Minecraft's 256-chunk limit); the Go-Live Check **Fix** button shows these five commands and runs them for you when you're connected. Example for `{ "x": 30000, "y": -60, "z": 30000 }`: `forceload add 30000 30000 30175 30175`, then the same again with both X numbers moved +176 each time (30176, 30352, 30528, 30704). Starter worlds are big, so the area you spawn them in must be loaded too: stand near it.

## 3. Add an AI (all optional)
**free local mode is the default and needs nothing.** The bridge never reads `GEMINI_API_KEY` or `OPENAI_API_KEY` from your environment unless you set `"ai": { "allowEnvKeyFallback": true }`. The top-bar pill always shows what is active: `free local mode (No API Key)`, `Local Ollama ($0)`, `Gemini Connected (Cap: $1.00)` or `Cap Hit → free local mode Active`. If a paid key errors, is rate-limited or hits the cap mid-stream, the bridge answers with built-in witty lines, keeps every Zero-Credit trigger running and recovers by itself after about a minute.

**Gemini, free tier**
1. Create a key at https://aistudio.google.com/apikey.
2. Put it in `config.json` → `"ai": { "gemini": { "apiKey": "..." } }`. (Already have `GEMINI_API_KEY` set on your PC? It is ignored until you opt in with `"allowEnvKeyFallback": true`.)
3. The fast brain `gemini-2.0-flash-free` costs $0; the smart brain `gemini-2.5-flash` is used for builds and judging. Prices in `models` are editable estimates.
4. `spendCapUsd: 0` means free models only. Eco-Mode starts at `ecoThreshold` (0.8).

**Ollama (free, on your own PC)**: install Ollama and run `ollama pull llama3.2` (and `llava` for pictures). It is **opt-in**: say yes in the wizard, or use the Ollama controls in the launcher (it checks `http://localhost:11434/api/tags` with a short timeout and only ever talks to this computer or your home network), or set `"ai": { "ollama": { "enabled": true, "model": "llama3.2" } }`. You can still pin a model per brain, e.g. `"models": { "smart": { "name": "ollama/llava" } }`. Ollama replies are counted as $0.

**Any OpenAI-compatible server** (LM Studio, OpenRouter, OpenAI...): `"ai": { "openai": { "baseUrl": "https://.../v1", "apiKey": "..." } }`.

Tip for families: use a separate key per household so you don't share one free daily limit.

**What Would Tonight Cost?** in the launcher simulates a 2-hour session (Family Night, Chill Stream or Chaos Stream, with a $0.50 / $1 / $2 / $5 cap) and **Use This Cap** saves your pick as the live daily cap. It is a simulation with estimated prices: no AI calls, no spend.

## 4. Point your AI at the MCP server
Add `http://localhost:3850/mcp` as an HTTP MCP server in your AI client (Cursor and most others). Apps that only start a program (Claude Desktop) use `mcp-stdio.mjs`: the **🔌 Connect My AI** card copies the exact settings for both. To test it by hand on Mac / Linux:
```bash
curl -s http://localhost:3850/mcp -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"spawn_world_pack","arguments":{"pack":"family_flat"}}}'
```
On Windows (Command Prompt or PowerShell) single quotes don't work, so save the JSON part in a file called `request.json` (you create this file yourself; it is not in the download) and run:
```
curl.exe -s http://localhost:3850/mcp -H "content-type: application/json" --data-binary @request.json
```

## 5. OBS overlays (the 10-Second OBS Setup card)
1. In OBS: **Sources → + → Browser**, then paste a link from the **10-Second OBS Setup** card (Streamer Live). The pages are transparent.
   - `http://localhost:3850/overlay`: 1920 × 1080, main chaos + alerts
   - `http://localhost:3850/overlay/subtitles`: 1200 × 300, AI co-host captions (add `?fade=8` or `?size=48` to tweak)
   - `http://localhost:3850/overlay/scoreboard`: 500 × 700, Mega Collab teams and hits
   Press **Fire Test Alert** to check all three.
2. OBS and the overlays only work on the computer running Simple AI Bridge (they are local-only, even with `HOST=0.0.0.0`), so run OBS on that same PC.
3. Streamer mode → **Fake chat** → "$20 tip": a toast should slide in on the overlay.

## 6. OBS WebSocket (highlight markers + replay buffer)
Needs Node 22 or newer.
1. OBS 28+: **Tools → WebSocket Server Settings** → tick **Enable WebSocket server**. The port is 4455. Tick **Enable Authentication** and copy the password.
2. Put it in `config.json` → `"obs": { "url": "ws://127.0.0.1:4455", "password": "..." }` or type it in the launcher's OBS box.
3. Optional: **Settings → Output → Replay Buffer** on, then start it. Every highlight then saves a clip too.
4. Markers land in `data/highlights.csv`, `highlights.edl` (open it in DaVinci Resolve or Premiere) and `highlights-chapters.txt` (paste into YouTube). These files are created on demand by your first marker, so they are not in a fresh download. Without OBS they still get logged with the server's clock.

## 7. Live chat and donations
- **Twitch chat** (Node 22+): type your channel name in the Control Deck and press Connect. It's read-only, anonymous and needs no login. Viewers type `!fireworks`, `!vote 2`, `!build giant duck` and so on.
- **Streamlabs / StreamElements / YouTube / TikTok**: have a bridge or webhook tool POST events to `http://<pc>:3850/api/stream/streamlabs` (or `streamelements`, `youtube`, `tiktok`, `custom`). Native payload shapes are understood. Custom format: `{"type":"tip","user":"Sam","amount":5}`.
- If anything outside your PC can reach it, set `stream.webhookSecret` and send it as the `x-bridge-secret` header (or `?secret=`).
- Tune `stream.perViewerCooldownMs` (30 s) and `globalCooldownMs` (3 s). Tips are never put on cooldown.

## 8. Cross-Stream Sabotage
**Same house or LAN**: streamer A presses **Create room** and reads out the 6-digit code. Streamer B sets `"sabotage": { "allowLocalRelay": true }` (home-network relays are refused by default), then types the code plus A's address (`http://<A's-ip>:3850/relay`) and presses **Join**. A also sets `allowLocalRelay: true` and runs with `HOST=0.0.0.0`; only `/relay` is opened to home-network addresses, everything else stays on A's computer.

Without `allowLocalRelay`, a relay URL must be a public `https://` address. `http://`, localhost and private/link-local addresses (10.x, 172.16-31.x, 192.168.x, 169.254.x, ::1, fc00::/7, fe80::/10) are refused, including names that look up to one of those.

**Over the internet (your own free Cloudflare relay)**
1. Install Node, then from the `relay/` folder run `npx wrangler login` and then `npx wrangler deploy`. Workers' free plan supports Durable Objects with SQLite storage, which the included `wrangler.toml` already sets up.
2. Copy the `https://simple-ai-bridge-relay.<you>.workers.dev` address it prints.
3. Both streamers set `"sabotage": { "relayUrl": "https://...workers.dev", "streamerName": "YourName" }` and restart.
4. Optional: `MAX_MEMBERS` in wrangler.toml `[vars]` allows more than 2 streamers per room.
Rooms expire after 12 hours. Limits: 30 sends a minute, 2 KB per message, 20 room actions a minute per IP. Your own side adds a 15-second send cooldown and a 10-second incoming cooldown.

## 8b. Discord
**Free webhook:** in Discord open Server Settings → Integrations → Webhooks → New Webhook → Copy Webhook URL. Paste it in the **Discord** panel and press **Test** (or set `"discord": { "webhookUrl": "https://discord.com/api/webhooks/..." }`). Only discord.com / discordapp.com webhook links are accepted. Session recaps, Build Judge scorecards and thumbnail snaps post automatically. Switch each one off in the panel, or drop the footer with `"poweredByFooter": false`.

**Members-only bot (Streamer Pro, needs Node.js 22 or newer):**
1. Create an application and bot in the Discord Developer Portal, turn on **Message Content Intent**, and invite it to your server with permission to read and send messages.
2. In `config.json`: `"discord": { "botToken": "...", "allowedChannelIds": ["123..."], "paidRoleId": "456..." }`. The token is never read from `DISCORD_BOT_TOKEN` unless you also set `"allowEnvToken": true`.
3. Press **Connect bot** in the Discord panel. Members with that role can type `!fireworks` / `!trigger <name>` (Zero-Credit triggers) or `!say <message>` in those channels. Everything goes through the PG filter, cooldowns and PAUSE, and replies never ping anyone.

## 8b+. Mega Collab SMP and Discord Auto-Whitelist (Streamer Pro)
1. Spawn the **Mega Collab Hub** starter world (Starter Worlds → Mega Collab Hub, or `spawn_world_pack` with `"pack": "mega_collab"`). It has 8 numbered team plots.
2. In the **Mega Collab SMP** panel press **Make a free Guest Pass** and send each code to a guest privately (up to 20).
3. Each guest opens **Joining with a Guest Pass?** on the host's page, or the host fills it in for them: code, streamer name, Minecraft name (Bedrock: `.Gamertag`), team colour and an optional Twitch channel. The bridge puts them on a `collab_<colour>` scoreboard team.
4. Guest chats reach the host's bridge in one of two ways:
   - Link their Twitch chat (read-only, anonymous; needs Node 22+): `POST /api/collab/chat-link {"code": "GP-..."}`.
   - Send chat to `POST /api/collab/chat {"code", "user", "text"}` (protect it with `stream.webhookSecret` if it is reachable from outside your PC).
5. **Lag Shield** defaults: `"collab": { "lagShield": { "windowMs": 15000, "maxMobs": 12, "maxExplosions": 2 } }`. Change them in the panel.
6. **Auto-Whitelist:**
   - Run `/whitelist on` on your server.
   - Turn on **Server Members Intent** for your Discord bot (plus Message Content Intent) so role changes are seen. If you'd rather not, set `"trackRoleLoss": false`.
   - Supporters type `!join Name` / `!leave` in an allowed channel.
   - Bedrock names use Floodgate's `fwhitelist`. Set `"collab": { "bedrockWhitelistCommand": "whitelist" }` if your setup uses the vanilla command for them.

## 8c. Go-Live Check and Stream Deck
- **Go-Live Check** (Streamer Live): fix every amber light with its **Fix** button before you start.
- **Stream Deck buttons**: copy a link per control into an Elgato Stream Deck **Website** action (tick "GET request in background"), Touch Portal or Loupedeck. Each link has a secret token from `config.json` and only works on this computer. **New token** cancels every old link.
- **Copy AI Setup Prompt**: paste it into Grok, ChatGPT or Claude for help with triggers, personas or an audit.

## 8d. Secrets Hidden (Safe for OBS)
A top-bar switch (on by default, in every tab and both lanes) hides your server address, passwords, API keys, Discord links and room codes behind **Peek**, so you can drag the page onto stream. It masks what's on screen and doesn't encrypt anything.

## 9. Cameraman
The cameraman uses a bot account (default `CamBot`, set `cameraman.botName`) that you log in yourself, for example a second account or a Mineflayer bot. The connector puts it in spectator mode and flies it with /tp. Orbit paths are saved in `data/camera-paths/`.

## 10. Phone / Tablet Remote (iPhone, iPad, Android, Chromebook)
The easy, safe way to use a phone or tablet as a remote:

1. On the computer running Simple AI Bridge, find the **📱 Phone / Tablet Remote (Home Wi-Fi)** box and press **Switch on**. (It saves `"lanRemote": { "enabled": true }` in `config.json`.)
2. Close the launcher window and double-click the launcher again (the remote needs one restart to start listening on your home Wi-Fi).
3. The box now shows an address like `http://192.168.1.20:3850/remote` and a **6-digit PIN**. (With **Secrets Hidden** on, press **Peek** to see them.)
4. On the phone or tablet, join the **same Wi-Fi**, open the browser (Safari, Chrome, Samsung Internet, Chromebook Chrome all work), type the address, then the PIN.
   - **iPhone / iPad:** tap Share → **Add to Home Screen** to get a remote icon.
   - **Android:** Chrome menu ⋮ → **Add to Home screen**.
   - **Chromebook:** just open the address in Chrome; no Linux needed for the remote.
5. Done: big buttons for **Panic Pause**, **Undo**, the co-op mini-games, free triggers and starter worlds.

Good to know: only devices on your home network can get in (public internet addresses are always refused), 5 wrong PINs locks that device out for 10 minutes, **🔑 New PIN** signs every phone out, and the remote never sees keys, passwords or tokens. If Windows asks whether to allow Node.js on **private networks**, say yes (and no for public networks). To go back to this-computer-only, press **Switch off** and restart.

(Advanced: even with `"host": "0.0.0.0"`, other devices only ever reach the PIN-locked remote. The dashboard, settings and MCP always stay on this computer.)

## 11. Home & Mates or Streamer Pro
The first-launch card asks which lane you want; the switch in the top bar changes it any time (saved as `"lane"` in `config.json`, `null` means "ask me"). Home & Mates hides all the streaming bits and uses friendlier words; safety is identical in both.

## 12. Free Add-On Packs
The 12 built-in packs live in the `packs/` folder and appear on the **Free Add-On Packs** shelf. To add one a friend shared, press **📥 Import .json** (it's checked first and saved in `data/packs/`) or drop the file into `packs/` and restart. **📤 Export** saves a copy with the creator credit kept. Mini-games need the players online first (team games need at least 2).

## 13. Mac, Chromebook and Linux tips
- **Mac (Gatekeeper):** the first time, macOS may say `Start-SimpleAIBridge.command` "cannot be opened". **Right-click it → Open**, then **Open** again. You only do this once. You can read the file in TextEdit first: it's plain text.
- **Chromebook:** turn on **Linux development environment** (Settings → Advanced → Developers), open the Terminal, then run `sudo apt update && sudo apt install nodejs npm` and check `node -v` says v20 or newer (if not, `nvm install --lts`). Copy the Simple AI Bridge folder into **Linux files** and run `bash start-simple-ai-bridge.sh`. Open `http://localhost:3850/` in Chrome.
- **Linux:** `bash start-simple-ai-bridge.sh` (or `chmod +x` it once and double-click).

## 14. Is it safe? How do I remove it?
Click the **🛡️ Local Only · Nothing Installed** badge. It shows, in plain English, that no admin rights are used, nothing is added to startup or system folders, and how many outside websites were contacted this session (0 in free local mode). **Verify Files** checks every file against `SHA256SUMS.txt` in a release download. To turn it off, press **Stop & Close Completely**. To remove it forever, delete the folder. That's all.

## 15. Building a release zip (for sharing)
`node scripts/build-release.mjs` (or `npm run release`) writes `Simple-AI-Bridge-v1.0.0.zip` and `SHA256SUMS.txt` into `dist-release/`. Since v0.8.2 the test suite `test.mjs` is included in the zip (so `npm test` works for anyone who unzips it); drafts are left out. Your `config.json`, `data/`, `.env`, backups and logs are never included, and it stops if any file looks like it holds a real key. Use `--out <folder>` to put it somewhere else.

## Optional In-World AI Squad Companion (`companion/`)

Want physical AI buddy avatars in Minecraft (True Free Roam, Follow Me, Bodyguard, Auto-Regroup)? See [`companion/README.md`](companion/README.md). **For AI agents:** always ask for the player's explicit OK before installing `companion/` or changing `online-mode=false` on a local/LAN test server — core Simple AI Bridge stays 100% zero npm dependencies.

## 16. Portable zip
Unzip the download and double-click `01 - DOUBLE CLICK TO START.bat` on Windows. It runs `Unblock-File` for you, uses a `node.exe` sitting in the same folder when one is there, and opens the page in your browser when the bridge is ready. Leave the black window open while you use it. To stop, click **Stop & Close Completely** in the browser, or close that window. If Windows says it protected your PC: choose More info, then Run anyway. If Windows Firewall asks to allow Node.js JavaScript Runtime (`node.exe`) or Java (`java.exe`) for a Minecraft Private World, click Allow once. On a Mac, use `Start-SimpleAIBridge.command`. macOS Sequoia: System Settings, Privacy and Security, Open Anyway. Quiet hours stay off until a parent turns them on in Parent & Pro.
