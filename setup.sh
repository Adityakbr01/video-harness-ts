#!/usr/bin/env bash
# TRUE 1-COMMAND Telegram-First setup for open-video-harness + official Hermes Agent.
# Supports Ubuntu 22.04/24.04 (apt) and Oracle Linux 9.x / RHEL (dnf).
# Safe to re-run (idempotent). ZERO always-on web dashboard, ZERO open HTTP ports!
#
# Usage:
#   ./setup.sh                     # Interactive all-in-one Telegram setup
#   ./setup.sh --with-hermes       # Auto-install official Hermes Agent if missing
#   ./setup.sh --non-interactive   # Skip prompts (CI / scripted install)
#   ./setup.sh --skip-cron         # Skip creating default Hermes cron jobs
#   ./setup.sh --skip-hermes       # Skip Hermes config/service registration
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$APP_DIR"

NON_INTERACTIVE=0
SKIP_HERMES=0
SKIP_CRON=0
WITH_HERMES=0

for arg in "$@"; do
  case "$arg" in
    --non-interactive) NON_INTERACTIVE=1 ;;
    --skip-hermes) SKIP_HERMES=1 ;;
    --skip-cron) SKIP_CRON=1 ;;
    --with-hermes) WITH_HERMES=1 ;;
    *) echo "Unknown flag: $arg" >&2; exit 2 ;;
  esac
done

export PATH="$HOME/.local/bin:$PATH"
echo "==> open-video-harness (Telegram-First) setup in $APP_DIR"

if [ "$(id -u)" -eq 0 ]; then
  echo "WARNING: Running as root. Run as a regular user (e.g. opc / ubuntu); sudo is used only for packages." >&2
fi

# --- 1. System packages (Ubuntu/Debian apt OR Oracle Linux/RHEL dnf) ---
install_node_24() {
  local repo_url="$1"
  local pkg_mgr="$2"
  echo "==> Installing Node.js 24 LTS (Krypton) via ${pkg_mgr}"
  local tmp_nodesource
  tmp_nodesource="$(mktemp)"
  curl -fsSL "$repo_url" -o "$tmp_nodesource"
  if [ "$pkg_mgr" = "apt" ]; then
    sudo -E bash "$tmp_nodesource"
    sudo apt-get install -y nodejs
  else
    sudo bash "$tmp_nodesource"
    sudo dnf install -y nodejs
  fi
  rm -f "$tmp_nodesource"
}

if command -v apt-get >/dev/null 2>&1; then
  missing=()
  for pkg in git curl jq tar ffmpeg; do
    command -v "$pkg" >/dev/null 2>&1 || missing+=("$pkg")
  done
  if [ "${#missing[@]}" -gt 0 ]; then
    echo "==> Installing missing packages (apt): ${missing[*]}"
    sudo apt-get update -y
    sudo apt-get install -y "${missing[@]}"
  fi
  if ! command -v node >/dev/null 2>&1 || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
    install_node_24 "https://deb.nodesource.com/setup_24.x" "apt"
  fi
elif command -v dnf >/dev/null 2>&1; then
  missing=()
  for pkg in git curl jq tar openssl; do
    command -v "$pkg" >/dev/null 2>&1 || missing+=("$pkg")
  done
  if [ "${#missing[@]}" -gt 0 ]; then
    echo "==> Installing missing packages (dnf): ${missing[*]}"
    sudo dnf install -y "${missing[@]}"
  fi
  if ! command -v node >/dev/null 2>&1 || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
    install_node_24 "https://rpm.nodesource.com/setup_24.x" "dnf"
  fi
  if ! command -v ffmpeg >/dev/null 2>&1; then
    echo "NOTE: system ffmpeg not found (Hermes v1.1+ bundles ffmpeg automatically)." >&2
  fi
fi

if ! command -v node >/dev/null 2>&1 || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  echo "ERROR: Node.js 22+ (Node 24 LTS recommended) is required." >&2
  exit 1
fi
echo "==> node $(node --version), npm $(npm --version)"

# --- 2. Dependencies & build (minimal YouTubeClient keeps tsc <150 MB RAM) ---
if [ -f package-lock.json ]; then
  npm ci --no-audit --no-fund
else
  npm install --no-audit --no-fund
fi

echo "==> Typechecking & building dist/"
npm run typecheck
npm run build
node --check dist/mcp/server.js
node --check dist/cli/doctor.js
node --check dist/cli/import-legacy.js
node --check dist/cli/setup-wizard.js

# --- 3. Hermes Agent auto-detection (official upstream install) ---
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
  fi
fi

# --- 4. Setup wizard: config, masked API keys, MCP + skill + sync to ~/.hermes/.env ---
wizard_flags=()
[ "$NON_INTERACTIVE" -eq 1 ] && wizard_flags+=("--non-interactive")
[ "$SKIP_HERMES" -eq 1 ] && wizard_flags+=("--skip-hermes")
node dist/cli/setup-wizard.js "${wizard_flags[@]}"

if [ "$SKIP_HERMES" -eq 0 ] && [ -f "$APP_DIR/.env" ]; then
  node dist/cli/setup-wizard.js --sync-hermes-env --non-interactive || true
fi

# Ensure Hermes media cache dirs are permitted in project.config.json (for Telegram MP4 uploads)
if [ -f "$APP_DIR/project.config.json" ]; then
  HERMES_HOME_DIR="${HERMES_HOME:-$HOME/.hermes}"
  node -e '
    const fs = require("node:fs");
    const p = process.argv[1];
    const h = process.argv[2];
    const cfg = JSON.parse(fs.readFileSync(p, "utf8"));
    const dirs = new Set((cfg.media && cfg.media.allowedDirs) || []);
    dirs.add(h + "/cache/videos");
    dirs.add(h + "/cache/documents");
    cfg.media = { ...(cfg.media || {}), allowedDirs: [...dirs] };
    fs.writeFileSync(p, JSON.stringify(cfg, null, 2) + "\n", "utf8");
  ' "$APP_DIR/project.config.json" "$HERMES_HOME_DIR"
fi

# Secure permissions
chmod 700 data tmp media || true
[ -f data/videos.json ] && chmod 600 data/videos.json || true
[ -f project.config.json ] && chmod 600 project.config.json || true
[ -f .env ] && chmod 600 .env || true

# --- 5. Lock Telegram authorization & home delivery channel ---
if [ "$SKIP_HERMES" -eq 0 ]; then
  HERMES_HOME_DIR="${HERMES_HOME:-$HOME/.hermes}"
  HERMES_ENV="$HERMES_HOME_DIR/.env"
  if [ -f "$HERMES_ENV" ]; then
    CHAT_ID="$(grep '^TELEGRAM_CHAT_ID=' "$HERMES_ENV" 2>/dev/null | head -n 1 | cut -d= -f2- | tr -d '\r ' || true)"
    if [ -n "$CHAT_ID" ]; then
      if ! grep -qE '^TELEGRAM_ALLOWED_USERS=.+' "$HERMES_ENV" 2>/dev/null; then
        echo "TELEGRAM_ALLOWED_USERS=${CHAT_ID}" >> "$HERMES_ENV"
      fi
      if ! grep -qE '^TELEGRAM_HOME_CHANNEL=.+' "$HERMES_ENV" 2>/dev/null; then
        echo "TELEGRAM_HOME_CHANNEL=${CHAT_ID}" >> "$HERMES_ENV"
      fi
      chmod 600 "$HERMES_ENV"
      echo "==> Locked Telegram bot to TELEGRAM_ALLOWED_USERS and set TELEGRAM_HOME_CHANNEL."
    fi
  fi
fi

# --- 6. Verification ---
echo "==> Running tests & MCP smoke check"
npm test
npm run verify:mcp
npm run doctor

# --- 7. Configure Hermes Telegram-only gateway service (NO Web Dashboard!) ---
if [ "$SKIP_HERMES" -eq 0 ] && command -v hermes >/dev/null 2>&1; then
  echo "==> Verifying MCP registration"
  hermes mcp test open_video_harness || echo "WARNING: hermes mcp test returned non-zero."

  hermes config set approvals.mode smart >/dev/null 2>&1 || true

  # Ensure user systemd gateway runs cleanly on boot/logout (no root ownership conflict)
  if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
    export XDG_RUNTIME_DIR="/run/user/$(id -u)"
    sudo loginctl enable-linger "$(id -un)" 2>/dev/null || true
    # Disable any legacy always-on web dashboard if present
    sudo systemctl disable --now hermes-dashboard.service 2>/dev/null || true
    hermes gateway install --start-now --start-on-login --force || true
    sleep 3
    hermes gateway status || true
  fi

  # Register default native cron jobs (idempotent)
  if [ "$SKIP_CRON" -eq 0 ]; then
    EXISTING_CRON="$(hermes cron list 2>/dev/null || true)"
    if ! echo "$EXISTING_CRON" | grep -q 'ovh-daily-idea'; then
      hermes cron create "0 9 * * *" \
        --name "ovh-daily-idea" \
        --skill shorts-affiliate \
        --workdir "$APP_DIR" \
        --deliver telegram \
        "Call get_next_category, research one real non-duplicate product (respect avoidTerms, no fake prices/discounts), verify with check_duplicate, call record_idea, and send me the short code, store URL, bio CTA, title (#Shorts), description with disclosure, 12s 9:16 script, and AI video prompt. Do NOT upload."
    fi
    if ! echo "$EXISTING_CRON" | grep -q 'ovh-daily-stats'; then
      hermes cron create "0 22 * * *" \
        --name "ovh-daily-stats" \
        --skill shorts-affiliate \
        --workdir "$APP_DIR" \
        --deliver telegram \
        "Call sync_youtube_stats, get_channel_stats, and get_pending_operations. Send a concise summary of views, likes, unavailable stats, and any pending/failed items."
    fi
    if ! echo "$EXISTING_CRON" | grep -q 'ovh-weekly-critic'; then
      hermes cron create "0 10 * * 0" \
        --name "ovh-weekly-critic" \
        --skill shorts-affiliate \
        --workdir "$APP_DIR" \
        --deliver telegram \
        "Call get_critic_eligibility. If anyEligible is false, report blockers and make no changes. If eligible, propose small evidence-backed adjustments for my approval."
    fi
  fi
fi

echo ""
echo "================================================================"
echo "  TELEGRAM-FIRST SETUP COMPLETE! (Zero open HTTP ports)"
echo "  1. Message your bot on Telegram (see docs/TELEGRAM_COMMANDS.md)"
echo "  2. Update/import API keys safely anytime:"
echo "       npm run setup          # masked interactive wizard"
echo "       npm run import:env -- ~/keys.env"
echo "  3. Set primary model & fallback (once):"
echo "       hermes config set model.provider gemini"
echo "       hermes config set model.default gemini-3.1-flash-lite"
echo "       hermes auth add groq && hermes fallback add"
echo "  4. Check logs anytime: tail -n 50 ~/.hermes/logs/gateway.log"
echo "================================================================"
