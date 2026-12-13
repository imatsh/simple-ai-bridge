# Simple AI Bridge: FAQ

## What does it cost to run?
The bridge is free. AI costs depend on the model you plug in. Chat goes to a free model, and lots of fun actions are **Zero-Credit Instant Triggers** that never call an AI. Chat and donation triggers, world packs, sabotage, the offline judge and browser voices are free too. Set `spendCapUsd` for a daily limit. At 80%, Eco-Mode shortens replies; at 100% the AI rests while triggers keep working. The meter shows rough estimates; the AI's real reported usage replaces each estimate once a call finishes.

## Can I use it for free?
Yes. The default is **Safe $0 Mode**: no key, nothing sent to any AI service, nothing that can cost money. The demo world, triggers, starter worlds, chat triggers, sabotage and the offline judge all work, and the AI buddy answers with built-in witty lines. Add Gemini's free tier (limits change, so check https://ai.google.dev) or opt in to Ollama on your own PC whenever you like.

## What is Safe $0 Mode?
It is what you get with no key, and also what the bridge falls back to if a paid key hits its cap, errors or is rate-limited mid-stream. The game never crashes, every Zero-Credit trigger keeps working, and the top-bar pill says so (`Safe $0 Mode (No API Key)` or `Cap Hit → Safe $0 Mode Active`). It recovers by itself after a short cooldown.

## I already have GEMINI_API_KEY on my PC. Will it be used?
No, not unless you opt in. Environment keys are ignored unless `"ai": { "allowEnvKeyFallback": true }` is set in `config.json` (the wizard asks you).

## What Would Tonight Cost?
A simulator in the launcher. It replays a pretend 2-hour session (Family Night, Chill Stream or Chaos Stream) twice, once with plain AI and once with Simple AI Bridge, and shows when Eco-Mode (80%) and the hard cap would kick in. It is **estimates only**, makes no AI calls and spends $0.00. **Use This Cap** sets your live daily cap.

## What does the 30-Second Viral Moment button do?
It plays a pretend stream highlight: a $5 tip fills the Hype bar, a Creeper and Fireworks fire, the persona speaks, an OBS marker drops and the spend meter shows $0.00. On a real server it asks you to confirm first because it really spawns a creeper and fireworks.

## Can console / Xbox players join?
Not through RCON directly. Console players join a **Java** server through **Geyser + Floodgate**, and MCXboxBroadcast makes it show in their Friends list. Their names get a leading dot (`.Gamertag`), which the bridge understands.

## Is it kid-safe?
Turn on **PG / Sponsor-Safe** (on by default). It:
- replaces bad words in names, labels, signs, voices and judge comments with ****;
- refuses griefing blocks (TNT, lava, fire...);
- swaps scary things: creeper becomes confetti, waves become bouncy slimes, thunder becomes rain, and a "traitor" buddy just acts silly;
- applies to sabotage coming from another streamer too.
No filter is perfect. Supervise young players, and use the big **PAUSE** button whenever you need it.

## What happens when chat goes wild?
Press **PAUSE EVERYTHING**. New chat, donation and sabotage actions wait in a queue, and nothing runs. **Resume** runs them, **Cancel queue** drops them, and **Emergency stop** does both and halts the AI.

## Will a starter world wreck my map?
Each pack snapshots the land first, so **Undo last build** puts it back exactly. It spawns beside you (not on top of you), and only changes the world spawn if you tick that box. That spawn change is the one thing undo doesn't reverse. On a real server, set `rcon.stagingOrigin` first (see SETUP.md).

## How does Streamer Pro work?
- **Free Home & Mates**: free forever, bring your own key, up to 2 bots.
- **Streamer Pro**: 30-day free trial, then A$5/month or A$80 lifetime; keys checked locally, never phones home. A$5/month is a manual top-up (never auto-charges your card if you have the spare change), and A$80 lifetime includes permanent private Discord room access and early access to new worlds/creations before other players.

## Free vs Pro?
| | Free (Home & Mates) | Streamer Pro |
|---|---|---|
| Price | Free forever | 30 days free, then A$5/mo (manual top-up — never auto-charges) or A$80 lifetime (permanent private Discord room + early access to new worlds/creations) |
| Triggers, undo, PG, guests, pets, pranks, starter worlds | Yes | Yes |
| AI chat and voices | Yes | Yes |
| Challenge packs, Dungeon Master, Between-Episodes Mystery, personas, Chat-Builds-It | No | Yes |
| Bots in a squad | 2 | More |
| Stream extras (live chat, donations, OBS markers, sabotage, cameraman, judge, Discord bot) | No | Yes |
| Discord webhook recaps and scorecards | Yes | Yes |
| Mega Collab SMP (host up to 20 streamers) and Discord Auto-Whitelist | No | Yes |
| Joining someone's collab with a Guest Pass | Always free | Always free |

## My server won't connect. What now?
Press **Check My Server** on the Connect screen. If your world is on this PC, it can back up `server.properties` and switch remote commands (RCON) on for you. Then restart the Minecraft server. Rented servers (Apex, Shockbyte, Bisect, PebbleHost...) are set up in your host's web panel: open Files → `server.properties`, set `enable-rcon=true` and a long `rcon.password`, restart, and copy the address and RCON port into the Connect screen.

## Is it safe to show the page on stream?
In Streamer Live, keep **Secrets Hidden (Safe for OBS)** switched on (it is by default). Addresses, passwords, keys, Discord links and room codes stay hidden behind **Peek**.

## How do I post to Discord?
In your Discord server go to Server Settings → Integrations → Webhooks → New Webhook → Copy Webhook URL, then paste it in the Discord panel and press **Test**. Recaps, judge scorecards and thumbnails post automatically, and you can switch each one off. The members-only Discord bot (Streamer Pro) needs a bot token, the channel IDs it may listen in, and your supporter role ID in `config.json`. Turn on **Message Content Intent** for the bot in the Discord Developer Portal.

## Can I credit myself on a challenge pack?
Yes. **Export** asks for an optional creator name and an `https://` channel link, and anyone who imports the pack sees the credit.

## Can lots of streamers share one server?
Yes, with **Mega Collab SMP** (Streamer Live mode). The host presses **Make a free Guest Pass** for each guest, up to 20. Guests type the code with their Minecraft name, a team colour and (optionally) their Twitch channel. After that:
- Each streamer's chat can send buffs and gifts to its own streamer (`!buff`, `!gift`, `!heal`).
- It can send chaos to a rival streamer or a whole team (`!creeper @Name`, `!zombies blue`).
- The **Lag Shield** keeps all chats combined under a mob and explosion budget. Anything over it turns into fireworks instead of lag.

## How does Discord Auto-Whitelist work?
- Supporters with your paid Discord role type `!join TheirMinecraftName` in your members channel (Bedrock players: `!join .Their_Gamertag`).
- Each member gets one spot: joining again swaps the name.
- `!leave` removes it, and losing the role or leaving the Discord server removes it automatically.
- Only real Minecraft-style names are accepted, so nobody can slip a server command in.

## What are the Pick Your Vibe presets?
Four one-click setups shown on first launch: Tactical Squad Chaos, Chat Runs My World, Mega Collab Night and Family / Chill Co-Op. Each sets the mode, PG filter, cooldowns, co-host voice and Lag Shield, and switches on Secrets Hidden and Safe $0. They never touch your API keys, Discord token or RCON details.

## Can I test everything without a server?
Yes. **Dry-Run Preview** (the 🧪 badge) runs triggers, Guest Passes, starter worlds and the OBS overlays in a pretend world, and the activity feed shows what would have been sent.

## Does it work with a Stream Deck?
Yes. The **Stream Deck buttons** card gives you a link for pause, resume, undo, hide secrets, test alert, every trigger and every starter world. Paste a link into a Stream Deck **Website** action, Touch Portal or Loupedeck. The links carry a secret token, work only on the computer running the bridge, and you can cancel them all with **New token**.

## Where is my data?
In `data/` next to the server: settings, budget, licence, world memory, `landmarks.json`, `packs/`, `highlights.*`, `camera-paths/`, `thumbnails/`, `discord.json`, `collab.json`, `whitelist.json`. Check My Server backups sit next to your `server.properties`. Delete the folder to reset.

## Does it work on modded worlds?
Commands go through RCON, so any Java server that accepts vanilla commands works. Modded blocks aren't used by the packs or presets.

## Home & Mates or Streamer Pro: which lane should I pick?
**Home & Mates (Free)** if you're playing at home with family or friends: all the streaming bits are hidden and the words are friendlier. **Streamer Pro** if you go live. You can switch any time in the top bar, and every safety feature (Secrets Hidden, Anti-Lag, PG-Safe, Spend Cap / Safe $0, Undo, Check My Server, the Safety Card) works in both.

## What are the Free Add-On Packs?
Twelve free extras on the Free Add-On Packs shelf: seven co-op mini-games for your home or LAN server (Team Build-Off, Floor Is Lava, Capture the Wool, Kid-Safe Treasure Hunt Race, Zombie Wave Defense, Parkour Sprint, Lucky Drop Chaos) and five AI buddy personalities (Tactical Squad Commander, Grumpy Dwarf Builder, Game-Show Host, Overly Dramatic Narrator, Friendly Kids Builder). They need no streaming account and no AI key.

## Can a shared pack do anything nasty?
No. A pack is a plain data file, never code. Every pack is checked against a strict list of safe actions (messages, timers, gentle effects, safe items and mobs, small undoable builds). Server-admin commands like `op`, `deop`, `stop`, `ban`, `kick`, `whitelist` and `execute` are always refused, and a pack that breaks the rules is skipped with a plain-English reason.

## Can I use my phone or tablet as a remote?
Yes: switch on the **Phone / Tablet Remote** on your computer, restart once, then open the address it shows on your phone (same Wi-Fi) and type the 6-digit PIN. It works in Safari, Chrome and Samsung Internet on iPhone, iPad, Android and Chromebook. Nobody on the internet can reach it, and it never sees your keys or passwords.

## My partner is nervous about computers. Is this safe?
Click the **🛡️ Local Only · Nothing Installed** badge for the plain-English version: no admin rights, nothing installed into startup or system folders, and a live count of every outside website contacted (0 in Safe $0 Mode). **Verify Files** checks nothing has been changed, and **Ask Your Own AI If This Is Safe** copies a ready-made question you can paste into any AI along with the project.

## How do I turn it off or remove it?
Press **Stop & Close Completely**: it turns off and the launcher window closes by itself, with nothing left running in the background. To remove it forever, delete the folder. Nothing else was added to your computer.

## Does the in-game AI remember things? What if I switch from Gemini to another AI?
Yes. The **📓 World Notebook** keeps up to 50 short notes about your world (who likes what, house rules, where things are) in `data/world-memory.json` on your computer. The notebook belongs to the bridge, not to the AI, so if you swap Gemini for Grok, Claude, ChatGPT or a local Ollama, the new AI reads the same notes (tools `list_notes` and `world_brief`) and carries on. You can add or forget notes yourself, and **Forget all notes** asks first. Nothing in it is sent anywhere unless the AI you connected asks for it.

## How do I connect Claude Desktop or Cursor?
Open the **🔌 Connect My AI** card and press copy. Claude Desktop uses the small `mcp-stdio.mjs` helper that comes in the folder; Cursor connects straight to `http://localhost:3850/mcp`. Both only talk to your own computer, and the bridge must be running.

## What changed in v0.8.3?
A second safety tune-up after another independent stress test: the release download carries no private word lists at all and only ever packs its own files; a blank `config.json` no longer stops the app starting (odd ones are kept as `config.json.bak`); the spend cap can't be dodged with 0-token replies, 0 / 0 estimates, a custom model name, a $0 price or a reset mid-call, and it tops out at $100; demo spend buttons are off while a paid AI is live; only normal picture types are sent to an AI; and PG-Safe now only allows ordinary building blocks.

## What changed in v0.8.2?
A safety tune-up after an independent stress test: the daily spend cap can no longer be bent by odd numbers (from you, an AI or an AI service), "Use This Cap" now saves into `config.json` so a lower cap you type there always wins, PG-Safe blocks more admin and spooky blocks and strips colour codes, and `npm test` works straight from the zip. See **New in v0.8.2** in README.md.
