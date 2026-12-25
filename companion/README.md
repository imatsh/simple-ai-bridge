# In-world buddy companion

The real buddy starts with Simple AI Bridge. There is no separate install step for everyday use.

The companion logs local Mineflayer buddy avatars into the private Minecraft world on this computer. Each player can have their own buddy. The buddy can follow, fly, dig, climb, read chat, show a radar, and share the lessons notebook.

If the real buddy cannot start, the app keeps the gentle armour-stand buddy.

## Local control

The companion listens on `127.0.0.1` only. The app forwards buddy requests, so agents should use the bridge MCP tools `buddy_status`, `buddy_radar`, and `buddy_steer`.

> The private world stays on this computer. Offline buddy names are only for that private world. Do not open the world to the internet.

## For AI agents

Start Simple AI Bridge, join the game, then use the bridge MCP URL. Do not ask the player to install the companion by hand.
