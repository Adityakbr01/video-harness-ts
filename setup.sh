#!/usr/bin/env bash
# Idempotent Ubuntu 22.04/24.04 VPS bootstrap for open-video-harness.
# Safe to re-run. Never touches legacy PM2 processes, existing secrets, or unrelated Hermes profiles.
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$APP_DIR"

REGISTER_HERMES="${REGISTER_HERMES:-0}"
HERMES_PROFILE="${HERMES_PROFILE:-}"

echo "==> open-video-harness setup in $APP_DIR"

if [ "$(id -u)" -eq 0 ]; then
  echo "WARNING: Running as root. Prefer running as a regular user with sudo for apt only." >&2
fi

# --- System packages (Debian/Ubuntu with apt-get) ---
if command -v apt-get >/dev/null 2>&1; then
  missing=()
  for pkg in git curl ffmpeg jq; do
    command -v "$pkg" >/dev/null 2>&1 || missing+=("$pkg")
  done
  if [ "${#missing[@]}" -gt 0 ]; then
    echo "==> Installing missing packages: ${missing[*]}"
    sudo apt-get update -y
    sudo apt-get install -y "${missing[@]}"
  fi

  need_node=0
  if ! command -v node >/dev/null 2>&1; then
    need_node=1
  else
    node_major="$(node -p 'process.versions.node.split(".")[0]')"
    if [ "$node_major" -lt 22 ]; then
      echo "==> Detected Node v${node_major} (Node 20 is EOL Apr 2026); installing Node 24 LTS"
      need_node=1
    fi
  fi

  if [ "$need_node" -eq 1 ]; then
    echo "==> Installing Node.js 24 LTS (Krypton)"
    tmp_nodesource="$(mktemp)"
    trap 'rm -f "$tmp_nodesource"' EXIT
    curl -fsSL https://deb.nodesource.com/setup_24.x -o "$tmp_nodesource"
    sudo -E bash "$tmp_nodesource"
    sudo apt-get install -y nodejs
    rm -f "$tmp_nodesource"
  fi
fi

if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: Node.js 22+ (Node 24 LTS recommended) is required." >&2
  exit 1
fi
node_major="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$node_major" -lt 22 ]; then
  echo "ERROR: Node.js >=22 required (found $(node --version); Node 20 is EOL)." >&2
  exit 1
fi
echo "==> node $(node --version), npm $(npm --version)"

# --- Runtime directories & initial data ---
mkdir -p data tmp media
[ -f data/videos.json ] || printf "[]\n" > data/videos.json
chmod 700 data tmp media || true
chmod 600 data/videos.json || true

# --- Config templates (never overwrite existing user files) ---
if [ ! -f project.config.json ]; then
  cp project.config.example.json project.config.json
  chmod 600 project.config.json || true
  echo "==> Created project.config.json from example — edit it for your channel."
fi
if [ ! -f .env ]; then
  cp .env.example .env
  chmod 600 .env || true
  echo "==> Created .env from example — fill in YouTube OAuth and BIO_REPO_DIR."
else
  chmod 600 .env || true
fi

# --- Dependencies, typecheck, build, tests, MCP smoke ---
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
node --check dist/cli/import-legacy.js

echo "==> Automated unit & integration tests"
npm test

echo "==> MCP stdio smoke test"
npm run verify:mcp

# --- Optional Hermes skill install & MCP registration (idempotent, opt-in) ---
HERMES_HOME_DIR="${HERMES_HOME:-$HOME/.hermes}"
if [ -n "$HERMES_PROFILE" ]; then
  HERMES_HOME_DIR="$HOME/.hermes/profiles/$HERMES_PROFILE"
fi

if command -v hermes >/dev/null 2>&1; then
  echo "==> Detected Hermes CLI: $(hermes --version | head -n 1)"
  if [ "$REGISTER_HERMES" = "1" ]; then
    mkdir -p "$HERMES_HOME_DIR/skills"
    target_skill="$HERMES_HOME_DIR/skills/shorts-affiliate"
    if [ ! -e "$target_skill" ]; then
      ln -s "$APP_DIR/hermes/skills/shorts-affiliate" "$target_skill"
      echo "==> Linked skill: $target_skill"
    else
      echo "==> Skill already exists at $target_skill (not overwritten)"
    fi
    if [ -f "$HERMES_HOME_DIR/config.yaml" ]; then
      cp "$HERMES_HOME_DIR/config.yaml" "$HERMES_HOME_DIR/config.yaml.bak.$(date +%Y%m%d%H%M%S)"
    fi
    hermes mcp add open_video_harness \
      --command node \
      --env "OPEN_VIDEO_HARNESS_ROOT=$APP_DIR" \
      --args "$APP_DIR/dist/mcp/server.js"
    hermes mcp test open_video_harness
  else
    echo "==> Skipping automatic Hermes registration (set REGISTER_HERMES=1 to register MCP + skill)."
  fi
else
  echo "==> Hermes CLI not found. Install from https://hermesagent.com/ before registering MCP."
fi

echo ""
echo "Setup complete."
echo "Next steps:"
echo "  1. Edit project.config.json (channel, categories, stores, media.allowedDirs, CTA)."
echo "  2. Edit .env (YT_CLIENT_ID, YT_CLIENT_SECRET, YT_REFRESH_TOKEN, BIO_REPO_DIR)."
echo "  3. npm run doctor"
echo "  4. hermes mcp add open_video_harness --command node --env OPEN_VIDEO_HARNESS_ROOT=\"$APP_DIR\" --args \"$APP_DIR/dist/mcp/server.js\""
echo "  5. hermes mcp test open_video_harness  (and /reload-mcp inside Hermes)"
echo "  6. mkdir -p ~/.hermes/skills && ln -s \"$APP_DIR/hermes/skills/shorts-affiliate\" ~/.hermes/skills/shorts-affiliate"
echo "  7. Configure Telegram/LLM via Hermes (hermes gateway setup, hermes auth add, hermes fallback add)."
