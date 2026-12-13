#!/usr/bin/env bash
# Simple AI Bridge launcher for Linux (and macOS via Start-SimpleAIBridge.command).
# What it does: checks Node.js 20+ is installed (and tells you the exact install command if not), starts the
# bridge, waits until it is really listening on /api/status, then opens your browser. Nothing is installed or changed.
# It is a plain text script you can read. "Stop & Close Completely" in the browser turns the bridge off and ends this script.
# v0.9.0: on Node 20 only, it adds --experimental-websocket so Twitch chat, OBS and the Discord bot work there too.
# On Node 22 and newer nothing extra is added (WebSocket is built in).
cd "${0%/*}" 2>/dev/null || cd "$(dirname "$0")" || exit 1
# A calm window: friendly title and a clean screen (only when this is a real terminal window).
if [ -t 1 ]; then printf '\033]0;%s\007' 'Simple AI Bridge — Safe & Local'; printf '\033[2J\033[H'; fi

say() { printf '%s\n' "$*"; }
pause_a_bit() { if [ -t 0 ]; then printf 'Press Enter to close this window... '; read -r _; fi; }

# M7 (Round 5): run from inside a zip (or with files missing)? Say so kindly instead of showing a raw Node error.
for f in server.mjs wait-for-bridge.mjs src/rcon.mjs; do
  if [ ! -f "$f" ]; then
    say ""
    say "  Please unzip the folder first."
    say "  Simple AI Bridge could not find $f next to this launcher. That usually means it was opened straight"
    say "  from inside the .zip file. Extract (unzip) the whole folder, open it, and run this launcher from there."
    say "  (If files are missing, download Simple AI Bridge again and keep all the files together.)"
    say ""
    pause_a_bit
    exit 1
  fi
done

install_hint() {
  if [ "$(uname -s 2>/dev/null || true)" = "Darwin" ]; then
    say "  On a Mac, the easiest way is Homebrew:   brew install node"
    say "  (No Homebrew? Download the LTS installer from https://nodejs.org/ instead.)"
  elif command -v apt-get >/dev/null 2>&1; then
    say "  Ubuntu / Debian / Mint:   sudo apt install nodejs npm   (check: node -v must say v20 or newer)"
  elif command -v dnf >/dev/null 2>&1; then
    say "  Fedora:   sudo dnf install nodejs"
  elif command -v pacman >/dev/null 2>&1; then
    say "  Arch / SteamOS desktop:   sudo pacman -S nodejs npm"
  elif command -v zypper >/dev/null 2>&1; then
    say "  openSUSE:   sudo zypper install nodejs20"
  else
    say "  Install Node.js 20 or newer with your package manager, or from https://nodejs.org/"
  fi
  say "  If your package manager only has an old version, nvm works everywhere:   nvm install --lts"
}

need_node() {
  say ""
  if [ -n "$1" ]; then say "  Simple AI Bridge needs Node.js 20 or newer. This computer has Node.js $1."
  else say "  Simple AI Bridge needs Node.js 20 or newer, and it was not found on this computer."; fi
  say "  It is free and takes a minute:"
  say ""
  install_hint
  say ""
  say "  Then double-click this launcher again."
  say ""
  pause_a_bit
  exit 1
}

command -v node >/dev/null 2>&1 || need_node ""
NODE_V="$(node -p 'process.versions.node' 2>/dev/null)"
NODE_MAJOR="${NODE_V%%.*}"
case "$NODE_MAJOR" in ''|*[!0-9]*) need_node "$NODE_V" ;; esac
[ "$NODE_MAJOR" -ge 20 ] || need_node "$NODE_V"

# Node 20 needs a flag for WebSocket (Twitch, OBS, Discord). Node 22+ has it built in, so stays completely clean.
NODE_FLAGS=""
if [ "$NODE_MAJOR" -eq 20 ] && node --experimental-websocket -e '0' >/dev/null 2>&1; then NODE_FLAGS="--experimental-websocket"; fi

# The port comes from PORT (if you set it), else "port" in config.json, else 3850. The launcher never forces one.
export SAB_CALM=1
say ""
say "  Simple AI Bridge is starting safely on this computer. Nothing is being installed."
say "  Your browser opens by itself in a moment."
say "  If it does not, open http://localhost:3850/ (or the port you set)."
say "  To turn it off: click \"Stop & Close Completely\" in your browser, or close this window (Ctrl+C works too)."
say ""
node wait-for-bridge.mjs --open &
WAITER=$!
if [ -n "$NODE_FLAGS" ]; then node --experimental-websocket server.mjs; else node server.mjs; fi
code=$?
kill "$WAITER" >/dev/null 2>&1
if [ "$code" -ne 0 ]; then say ""; say "  Simple AI Bridge stopped (code $code). The message above says why."; pause_a_bit; fi
exit "$code"
