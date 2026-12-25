# Agent setup guide

This guide is for GameMaster, Grok Bot, Claude Desktop, Cursor, or another MCP client.

## 1. Download

Download the Simple AI Bridge zip from GitHub Releases. Save it to Downloads or the Desktop.

## 2. Unzip

Unzip the folder first. Do not start the app from inside the zip.

- Windows: right-click the zip, then Extract All.
- Mac: double-click the zip.
- Linux: unzip the file, then open the new folder.

## 3. Start

- Windows: double-click `01 - DOUBLE CLICK TO START.bat`
- Mac: double-click `Start-SimpleAIBridge.command`
- Linux: run `./start-simple-ai-bridge.sh`

Leave the start window open. The page should open by itself. If it does not, open `http://localhost:3850`.

The real in-world buddy starts with the app. If it cannot start, the gentle armour-stand buddy is used instead.

## 4. Finish setup

On the page:

1. Pick a language and a game.
2. Pick an AI option. For your own agent, choose **Connect an AI Agent**.
3. Set a parent PIN if a parent is there.
4. Choose whether the AI should learn. If yes, lessons stay on this computer.

## 5. Join the game

Minecraft: start the private world in the app, then join `localhost`.

Roblox: open `roblox/starter.rbxlx` or `roblox/starter.rbxl` in Roblox Studio, allow HTTP requests, press Play, then type in chat.

## 6. Connect your agent

Keep Simple AI Bridge running. Copy these URLs from the app. They use the real listen port:

- MCP: `http://127.0.0.1:3850/mcp`
- Help JSON: `http://127.0.0.1:3850/api/help`

In **Connect an AI Agent** mode the in-game chat AI stays off, so your agent can play without a second buddy answering.

## 7. See and steer the buddy

```bash
curl -s http://127.0.0.1:3850/api/help
curl -s http://127.0.0.1:3850/api/calm/buddy
curl -s http://127.0.0.1:3850/mcp -H "content-type: application/json" --data-binary "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/call\",\"params\":{\"name\":\"buddy_status\",\"arguments\":{}}}"
curl -s http://127.0.0.1:3850/mcp -H "content-type: application/json" --data-binary "{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/call\",\"params\":{\"name\":\"buddy_radar\",\"arguments\":{}}}"
curl -s http://127.0.0.1:3850/mcp -H "content-type: application/json" --data-binary "{\"jsonrpc\":\"2.0\",\"id\":3,\"method\":\"tools/call\",\"params\":{\"name\":\"buddy_steer\",\"arguments\":{\"action\":\"follow\",\"player\":\"Alex\"}}}"
```

Useful buddy actions: `follow`, `goto`, `fly`, `dig`, `undo-dig`, `say`, `place`, `item`, `chat`.

Fighting stays off while PG-Safe is on.

## Chat in the game

```text
hi
follow me
build a house
build a tower
play obby
!menu
!save sky-tower
!load sky-tower
!fly
!undo
```

Roblox HTTP chat:

```bash
curl -s http://127.0.0.1:3850/api/calm/roblox/chat -H "content-type: application/json" --data-binary "{\"text\":\"build a tower\",\"player\":\"Alex\",\"userId\":1}"
```
