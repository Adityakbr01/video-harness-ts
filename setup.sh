#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$APP_DIR"

echo "Setting up video-harness (TypeScript) in $APP_DIR ..."

for pkg in git ffmpeg curl; do
  if ! command -v "$pkg" >/dev/null 2>&1; then
    sudo apt-get update -y
    sudo apt-get install -y "$pkg"
  fi
done

if ! command -v node >/dev/null 2>&1; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi

command -v pm2 >/dev/null 2>&1 || sudo npm install -g pm2

mkdir -p data tmp artifacts docs
[ -f data/videos.json ] || echo "[]" > data/videos.json

if [ -f package-lock.json ]; then
  npm ci
else
  npm install
fi

npm run typecheck
npm run build

if [ ! -f .env ]; then
  cp .env.example .env
  echo ".env created from .env.example — fill in your secret keys, then run:"
  echo "  ./setup.sh"
  exit 0
fi

if pm2 describe video-harness >/dev/null 2>&1; then
  pm2 restart video-harness --update-env
else
  pm2 start dist/index.js --name video-harness
fi

pm2 save

echo ""
echo "video-harness (TS) is LIVE!"
echo "If this is a fresh VPS, enable auto-start on reboot once:"
echo "  pm2 startup | tail -n 1 | bash && pm2 save"
