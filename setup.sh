#!/usr/bin/env bash
# TRUE 1-COMMAND setup for open-video-harness + official Hermes Agent on Ubuntu 22.04/24.04.
# Uses Hermes's BUILT-IN Web Dashboard (`hermes dashboard`) — zero duplicate GUI server.
# Safe to re-run (idempotent). Never touches legacy PM2 processes, existing secrets,
# or unrelated Hermes configs.
#
# Usage:
#   ./setup.sh                     # Interactive all-in-one setup
#   ./setup.sh --start-dashboard   # Also start official Hermes Dashboard on VPS IP (port 9119)
#   ./setup.sh --with-hermes       # Auto-install official Hermes Agent if missing
#   ./setup.sh --non-interactive   # Skip prompts (CI / scripted install)
#   ./setup.sh --skip-hermes       # Skip Hermes config registration
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$APP_DIR"

START_DASHBOARD=0
NON_INTERACTIVE=0
SKIP_HERMES=0
WITH_HERMES=0

for arg in "$@"; do
  case "$arg" in
    --start-dashboard|--start-gui) START_DASHBOARD=1 ;;
    --non-interactive) NON_INTERACTIVE=1 ;;
    --skip-hermes) SKIP_HERMES=1 ;;
    --with-hermes) WITH_HERMES=1 ;;
    *) echo "Unknown flag: $arg" >&2; exit 2 ;;
  esac
done

echo "==> open-video-harness 1-click setup in $APP_DIR"

if [ "$(id -u)" -eq 0 ]; then
  echo "WARNING: Running as root. Prefer a regular user with sudo for apt only." >&2
fi

# --- 1. System packages (Debian/Ubuntu) ---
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
elif command -v dnf >/dev/null 2>&1; then
  missing=()
  for pkg in git curl jq; do
    command -v "$pkg" >/dev/null 2>&1 || missing+=("$pkg")
  done
  if [ "${#missing[@]}" -gt 0 ]; then
    echo "==> Installing missing packages via dnf: ${missing[*]}"
    sudo dnf install -y "${missing[@]}"
  fi
  if ! command -v node >/dev/null 2>&1 || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
    echo "==> Installing Node.js 24 LTS via NodeSource (dnf)"
    tmp_nodesource="$(mktemp)"
    trap 'rm -f "$tmp_nodesource"' EXIT
    curl -fsSL https://rpm.nodesource.com/setup_24.x -o "$tmp_nodesource"
    sudo bash "$tmp_nodesource"
    sudo dnf install -y nodejs
    rm -f "$tmp_nodesource"
  fi
  if ! command -v ffmpeg >/dev/null 2>&1; then
    echo "NOTE: ffmpeg not found. Install EPEL/RPM Fusion if you want ffprobe duration/aspect checks." >&2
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

# --- 2. Dependencies & build ---
if [ -f package-lock.json ]; then
  npm ci --no-audit --no-fund
else
  npm install --no-audit --no-fund
fi

echo "==> Typechecking & building dist/"
# Low-RAM VPS (e.g. 1 GB + swap): googleapis types need >480 MB default V8 heap during tsc.
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=1024}"
npm run typecheck
npm run build
unset NODE_OPTIONS
node --check dist/mcp/server.js
node --check dist/cli/doctor.js
node --check dist/cli/import-legacy.js
node --check dist/cli/setup-wizard.js

# --- 3. Hermes Agent auto-detection (optional official install) ---
if [ "$SKIP_HERMES" -eq 0 ] && ! command -v hermes >/dev/null 2>&1; then
  install_h="$WITH_HERMES"
  if [ "$install_h" -eq 0 ] && [ "$NON_INTERACTIVE" -eq 0 ] && [ -t 0 ]; then
    read -r -p "Hermes Agent CLI not found. Install official Hermes Agent now? (y/N): " ans
    [[ "${ans,,}" == "y" || "${ans,,}" == "yes" ]] && install_h=1
  fi
  if [ "$install_h" -eq 1 ]; then
    echo "==> Installing official Hermes Agent (https://hermesagent.com/)"
    tmp_h="$(mktemp)"
    curl -fsSL https://raw.githubusercontent.com/NousResearch/hermes-agent/main/scripts/install.sh -o "$tmp_h"
    bash "$tmp_h"
    rm -f "$tmp_h"
    export PATH="$HOME/.local/bin:$PATH"
  else
    echo "==> Continuing without installing Hermes (MCP config will still be prepared)."
  fi
fi

# --- 4. Interactive wizard: channel config, masked API keys, Hermes MCP + skill + Dashboard auth ---
wizard_flags=()
[ "$NON_INTERACTIVE" -eq 1 ] && wizard_flags+=("--non-interactive")
[ "$SKIP_HERMES" -eq 1 ] && wizard_flags+=("--skip-hermes")
node dist/cli/setup-wizard.js "${wizard_flags[@]}"

chmod 700 data tmp media || true
[ -f data/videos.json ] && chmod 600 data/videos.json || true
[ -f project.config.json ] && chmod 600 project.config.json || true
[ -f .env ] && chmod 600 .env || true

# --- 5. Verification ---
echo "==> Running unit & integration tests"
npm test

echo "==> Running MCP stdio smoke test"
npm run verify:mcp

echo "==> Running doctor"
npm run doctor

if [ "$SKIP_HERMES" -eq 0 ] && command -v hermes >/dev/null 2>&1; then
  echo "==> Verifying live Hermes MCP connection"
  hermes mcp test open_video_harness || echo "WARNING: hermes mcp test returned non-zero (run /reload-mcp after fixing config)."
fi

# --- 6. VPS IP detection & optional official Hermes Dashboard launch ---
DASH_PORT="${DASH_PORT:-9119}"
VPS_IP="$(curl -fsS --max-time 3 https://api.ipify.org 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}' || echo "127.0.0.1")"
[ -z "$VPS_IP" ] && VPS_IP="127.0.0.1"

if [ "$START_DASHBOARD" -eq 1 ] && command -v hermes >/dev/null 2>&1; then
  echo "==> Launching official Hermes Dashboard on 0.0.0.0:${DASH_PORT}"
  nohup hermes dashboard --host 0.0.0.0 --port "$DASH_PORT" --no-open > "$APP_DIR/tmp/hermes-dashboard.log" 2>&1 &
  sleep 2
  echo "    URL: http://${VPS_IP}:${DASH_PORT}"
  echo "    (Requires Basic Auth or Nous Portal OAuth configured — Hermes blocks unauthenticated public binds.)"
  echo "    Manage: hermes dashboard --status | hermes dashboard --stop"
else
  echo ""
  echo "==> Setup complete!"
  echo "    Official Hermes Web Dashboard (built-in — no duplicate GUI needed):"
  echo "      Local (SSH tunnel): ssh -L ${DASH_PORT}:127.0.0.1:${DASH_PORT} <user>@${VPS_IP}"
  echo "                          hermes dashboard --port ${DASH_PORT} --no-open"
  echo "      VPS IP (with auth): hermes dashboard --host 0.0.0.0 --port ${DASH_PORT} --no-open"
fi

echo ""
echo "Next Hermes steps:"
echo "  1. hermes auth add openrouter    # or groq / gemini"
echo "  2. hermes fallback add"
echo "  3. hermes gateway setup          # connect Telegram (do NOT reuse legacy bot token)"
echo "  4. Inside Hermes session: /reload-mcp"
