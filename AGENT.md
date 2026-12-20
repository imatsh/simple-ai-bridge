# Agent cheat-sheet

Keep Simple AI Bridge running on this computer. Then copy these URLs:

- MCP: `http://127.0.0.1:3850/mcp`
- Help JSON: `http://127.0.0.1:3850/api/help`

The bridge HTTP and MCP game endpoints stay on. In **Connect an AI Agent** mode the in-game chat AI stays off, so your agent can play and build without a second buddy answering.

## Status

```bash
curl -s http://127.0.0.1:3850/api/help
curl -s http://127.0.0.1:3850/api/health
curl -s http://127.0.0.1:3850/mcp -H "content-type: application/json" --data-binary "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/call\",\"params\":{\"name\":\"world_state\",\"arguments\":{}}}"
```

## Chat in the game

Minecraft private world: join `localhost`, then type in chat.

Roblox: open `roblox/starter.rbxlx` in Roblox Studio, allow HTTP requests, press Play, then type in chat.

```text
hi
build a tower here
build a house
!menu
```

Roblox HTTP chat (same words the player would type):

```bash
curl -s http://127.0.0.1:3850/api/calm/roblox/chat -H "content-type: application/json" --data-binary "{\"text\":\"build a tower\",\"player\":\"Alex\",\"userId\":1}"
```

## Build in Roblox and Minecraft

```text
build a house
build a tower
build a castle
build a bridge
build an arch
!build ferris
```

`!build ferris` is the Roblox Ferris wheel. Minecraft uses the house, tower, castle, bridge, and arch builds.

## Mini-games

Plain `play obby` works. `!play obby` also works. `games`, `menu`, and `help` still show the list.

```text
play obby
play race
play hide
play riddle
play carnival
play tag
!done
!stop
```

## Save, load, undo

```text
!save sky-tower
!saved
!load sky-tower
!undo
```

`!undo` puts back the last build or mini-game. It does not remove the welcome sign, trees, or AIBuddy.
