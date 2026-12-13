# Optional In-World AI Squad Companion (`companion/`)

Core **Simple AI Bridge** has **zero npm dependencies** and controls Minecraft cleanly over RCON.

Want your AI buddies to actually **log into the world as real Minecraft avatars** — wandering the park in **True Free Roam**, tagging along in **Follow Me**, defending you with **Bodyguard**, regrouping after respawn, and learning from your shared `$0` `data/lessons.json` notebook (stumbles and all)?

This optional companion runs alongside Simple AI Bridge in its own isolated folder so the main bridge stays 100% dependency-free.

## Quick Start

1. Make sure your Minecraft Java server is running (`online-mode=false` for local/LAN offline test bots) and Simple AI Bridge is running on `http://127.0.0.1:3850`.
2. Install the optional companion packages **inside `companion/` only**:
   ```bash
   cd companion
   npm install
   ```
3. Start your squad (defaults to `Buddy1,Buddy2,Buddy3` on `127.0.0.1:25565`):
   ```bash
   MC_PORT=25565 HOST_NAME=YourMinecraftName SQUAD_BOTS=Buddy1,Buddy2,Buddy3 node squad.cjs
   ```

## Local Control Endpoints (`http://127.0.0.1:3855`, loopback only)
- `GET /status` — live bot positions, connection state, `roamMode` (`free` | `follow` | `off`), and `bodyguardOn`.
- `POST /roam` — `{ "mode": "free" | "follow" | "off" }` (switch between untethered **True Free Roam** and **Follow Me**).
- `POST /goto` — `{ "bot": "Buddy1" | "all", "x": 0, "y": 64, "z": 0, "range": 1, "holdMs": 10000 }` (`holdMs` pauses roaming so bots stay put on voting pads or Lava islands).
- `POST /say` — `{ "bot": "Buddy1", "message": "Hello!" }`
- `POST /stop` — stop all active pathfinding goals.

> **Privacy & Safety:** Listens on `127.0.0.1` only, rejects browser `Origin` headers and non-loopback `Host` headers, requires `Content-Type: application/json` on `POST` calls, blocks `/` server commands on `/say`, supports optional `SQUAD_TOKEN` auth, sends zero telemetry, and never touches the internet.
>
> **Important `online-mode=false` Warning:** Offline mode disables Minecraft account checks so local bots can join. **Only** use `online-mode=false` on a private home/LAN server with **no port forwarding** to the internet, and do not op (`op`) the companion bots.

## For AI Agents

Always ask for the player's explicit OK before running `cd companion && npm install` or changing `online-mode=false` on a local/LAN test server. Keep core Simple AI Bridge 100% zero npm dependencies.
