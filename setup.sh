#!/usr/bin/env bash
# One-command Ubuntu/Debian VPS bootstrap for open-video-harness.
# Safe to re-run. Does NOT touch any other service, PM2 process or legacy bot.
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$APP_DIR"

echo "==> open-video-harness setup in $APP_DIR"

# --- System packages (only on Debian/Ubuntu with apt) ---
if command -v apt-get >/dev/null 2>&1; then
  missing=()
  for pkg in git ffmpeg curl; do
    command -v "$pkg" >/dev/null 2>&1 || missing+=("$pkg")
  done
  if [ "${#missing[@]}" -gt 0 ]; then
    echo "==> Installing: ${missing[*]}"
    sudo apt-get update -y
    sudo apt-get install -y "${missing[@]}"
  fi
  if ! command -v node >/dev/null 2>&1; then
    echo "==> Installing Node.js 20 LTS"
    curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
    sudo apt-get install -y nodejs
  fi
fi

if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: Node.js 20+ is required. Install it and re-run ./setup.sh" >&2
  exit 1
fi
echo "==> node $(node --version), npm $(npm --version)"

# --- Directories and initial data ---
mkdir -p data tmp
[ -f data/videos.json ] || echo "[]" > data/videos.json

# --- Config templates (never overwrite existing user files) ---
if [ ! -f project.config.json ]; then
  cp project.config.example.json project.config.json
  echo "==> Created project.config.json from example — edit it for your channel."
fi
if [ ! -f .env ]; then
  cp .env.example .env
  echo "==> Created .env from example — fill in YouTube OAuth and bio repo path."
fi

# --- Dependencies and build ---
if [ -f package-lock.json ]; then
  npm ci --no-audit --no-fund
else
  npm install --no-audit --no-fund
fi

echo "==> Typechecking"
npm run typecheck

echo "==> Building to dist/"
npm run build

echo "==> Syntax check"
node --check dist/mcp/server.js
node --check dist/cli/doctor.js

echo "==> MCP smoke test"
node scripts/verify-mcp.js

echo ""
echo "Setup complete."
echo "Next steps:"
echo "  1. Edit project.config.json (channel, categories, stores, CTA)."
echo "  2. Edit .env (YT_CLIENT_ID, YT_CLIENT_SECRET, YT_REFRESH_TOKEN, BIO_REPO_DIR)."
echo "  3. npm run doctor"
echo "  4. hermes mcp add open_video_harness --command node --args \"$APP_DIR/dist/mcp/server.js\""
echo "  5. hermes mcp test open_video_harness  (and /reload-mcp inside Hermes)"
