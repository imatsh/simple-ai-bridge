#!/usr/bin/env bash
# Simple AI Bridge launcher for macOS: double-click this file.
# (If macOS says it cannot be opened, right-click it and choose Open once: that is Gatekeeper being careful with
# downloaded files. This is a plain text script you can read in TextEdit first.)
# What it does: adds the usual Homebrew folders to PATH (Finder windows don't load them), then runs
# start-simple-ai-bridge.sh, which checks Node.js 20+ (suggesting "brew install node" if needed), waits for the
# bridge to answer on /api/status, and opens your browser. (v0.9.0: on Node 20 it also adds --experimental-websocket
# so Twitch, OBS and Discord work; Node 22+ needs nothing extra.)
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
HERE="$(cd "$(dirname "$0")" && pwd)"
if [ ! -f "$HERE/start-simple-ai-bridge.sh" ]; then
  printf '\n  start-simple-ai-bridge.sh is missing from this folder. Download Simple AI Bridge again and keep all files together.\n\n'
  printf 'Press Enter to close this window... '; read -r _; exit 1
fi
printf '  If macOS Sequoia blocks the first open: System Settings, Privacy and Security, Open Anyway.\n'
exec bash "$HERE/start-simple-ai-bridge.sh"
