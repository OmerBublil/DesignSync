#!/bin/bash
# Double-click to start DesignSync on macOS (opens http://localhost:4321).
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.nvm/versions/node/$(ls "$HOME/.nvm/versions/node" 2>/dev/null | tail -1)/bin:$PATH"
if ! command -v npm >/dev/null; then
  echo "Node.js is not installed. Get it from https://nodejs.org and run this again."
  read -r -p "Press Enter to close"; exit 1
fi
echo "Installing / updating dependencies..."; npm install --no-audit --no-fund --loglevel=error
echo "Checking the headless browser (first run downloads it)..."
npx playwright install chromium
echo
echo "Starting DesignSync — keep this window open. Close it to stop the server."
( for i in $(seq 1 60); do sleep 1; curl -s -o /dev/null http://localhost:4321/api/health && { open http://localhost:4321; break; }; done ) &
npm run dev -- -p 4321
