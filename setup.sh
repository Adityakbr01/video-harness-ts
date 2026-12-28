#!/usr/bin/env bash
# TRUE 1-COMMAND setup for open-video-harness + official Hermes Agent.
# Supports Ubuntu 22.04/24.04 (apt) and Oracle Linux 9.x / RHEL (dnf).
# Safe to re-run (idempotent). Never touches legacy PM2 processes, existing secrets,
# or unrelated Hermes configs.
#
# Usage:
#   ./setup.sh                     # Interactive all-in-one setup
#   ./setup.sh --with-hermes       # Auto-install official Hermes Agent if missing
#   ./setup.sh --start-dashboard   # Configure auth + firewall + systemd auto-start on port 9119
#   ./setup.sh --non-interactive   # Skip prompts (CI / scripted install)
#   ./setup.sh --skip-hermes       # Skip Hermes config registration
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$APP_DIR"

START_DASHBOARD=0
NON_INTERACTIVE=0
SKIP_HERMES=0
WITH_HERMES=0
DASH_PORT="${DASH_PORT:-9119}"

for arg in "$@"; do
  case "$arg" in
    --start-dashboard|--start-gui|--install-service) START_DASHBOARD=1 ;;
    --non-interactive) NON_INTERACTIVE=1 ;;
    --skip-hermes) SKIP_HERMES=1 ;;
    --with-hermes) WITH_HERMES=1 ;;
    *) echo "Unknown flag: $arg" >&2; exit 2 ;;
  esac
done

export PATH="$HOME/.local/bin:$PATH"
echo "==> open-video-harness 1-click setup in $APP_DIR"

if [ "$(id -u)" -eq 0 ]; then
  echo "WARNING: Running as root. Prefer a regular user with sudo for system steps only." >&2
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
    echo "NOTE: system ffmpeg not found (Hermes v1.1+ bundles ffmpeg automatically; install EPEL/RPM Fusion if you want system ffprobe on PATH)." >&2
  fi
fi

if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: Node.js 22+ (Node 24 LTS recommended) is required." >&2
  exit 1
fi
node_major="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$node_major" -lt 22 ]; then
  echo "ERROR: Node.js >=22 required (found $(node --version); Node 20 is EOL Apr 2026)." >&2
  exit 1
fi
echo "==> node $(node --version), npm $(npm --version)"

# --- 2. Dependencies & build (minimal YouTubeClient interface keeps tsc <150 MB RAM) ---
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
  else
    echo "==> Continuing without installing Hermes (MCP config will still be prepared)."
  fi
fi

# --- 4. Setup wizard: config, masked API keys, Hermes MCP + skill + optional Dashboard auth ---
wizard_flags=()
[ "$NON_INTERACTIVE" -eq 1 ] && wizard_flags+=("--non-interactive")
[ "$SKIP_HERMES" -eq 1 ] && wizard_flags+=("--skip-hermes")
node dist/cli/setup-wizard.js "${wizard_flags[@]}"

if [ "$SKIP_HERMES" -eq 0 ] && [ -f "$APP_DIR/.env" ]; then
  node dist/cli/setup-wizard.js --sync-hermes-env --non-interactive || true
fi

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

# --- 6. Optional auto-start Hermes Web Dashboard (auth + firewall + systemd) ---
VPS_IP="$(curl -fsS --max-time 3 https://api.ipify.org 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}' || echo "127.0.0.1")"
[ -z "$VPS_IP" ] && VPS_IP="127.0.0.1"

if [ "$START_DASHBOARD" -eq 1 ] && command -v hermes >/dev/null 2>&1; then
  HERMES_BIN="$(command -v hermes)"
  HERMES_HOME_DIR="${HERMES_HOME:-$HOME/.hermes}"
  HERMES_ENV="$HERMES_HOME_DIR/.env"
  mkdir -p "$HERMES_HOME_DIR"
  touch "$HERMES_ENV"
  chmod 600 "$HERMES_ENV"

  # Ensure Basic Auth exists (never overwrite existing credentials; required for 0.0.0.0 bind).
  has_auth=0
  if grep -qE '^HERMES_DASHBOARD_BASIC_AUTH_(PASSWORD|PASSWORD_HASH)=.+' "$HERMES_ENV" 2>/dev/null; then
    has_auth=1
  elif [ -f "$HERMES_HOME_DIR/config.yaml" ] && grep -qE 'password_hash:\s*\S+' "$HERMES_HOME_DIR/config.yaml" 2>/dev/null; then
    has_auth=1
  fi

  GENERATED_PW=""
  if [ "$has_auth" -eq 0 ]; then
    DASH_USER="admin"
    if [ "$NON_INTERACTIVE" -eq 0 ] && [ -t 0 ]; then
      read -r -s -p "Set Hermes Dashboard password (Enter to auto-generate a strong password): " USER_PW
      echo ""
      GENERATED_PW="$USER_PW"
    fi
    if [ -z "$GENERATED_PW" ]; then
      GENERATED_PW="$(openssl rand -base64 18 | tr -d '/+=')"
    fi
    if hermes dashboard password --help 2>/dev/null | grep -q -- '--password-stdin'; then
      printf '%s\n' "$GENERATED_PW" | hermes dashboard password --username "$DASH_USER" --password-stdin || has_auth=0
      if grep -qE 'password_hash:\s*\S+' "$HERMES_HOME_DIR/config.yaml" 2>/dev/null; then
        has_auth=1
      fi
    fi
    if [ "$has_auth" -eq 0 ]; then
      DASH_SECRET="$(openssl rand -hex 32)"
      {
        echo "HERMES_DASHBOARD_BASIC_AUTH_USERNAME=${DASH_USER}"
        echo "HERMES_DASHBOARD_BASIC_AUTH_PASSWORD=${GENERATED_PW}"
        echo "HERMES_DASHBOARD_BASIC_AUTH_SECRET=${DASH_SECRET}"
      } >> "$HERMES_ENV"
      chmod 600 "$HERMES_ENV"
    fi
    echo ""
    echo "================================================================"
    echo "  HERMES DASHBOARD LOGIN (SAVE NOW & CHANGE AFTER FIRST LOGIN!)"
    echo "  URL:      http://${VPS_IP}:${DASH_PORT}"
    echo "  Username: ${DASH_USER}"
    echo "  Password: ${GENERATED_PW}"
    echo "  Reset:    hermes dashboard password --username ${DASH_USER}"
    echo "            sudo systemctl restart hermes-dashboard"
    echo "================================================================"
  else
    echo "==> Existing Hermes Dashboard auth detected (preserved)."
  fi

  # Always save/update local backup credentials file on VPS (chmod 600, gitignored).
  ACCESS_FILE="$APP_DIR/data/DASHBOARD_ACCESS.txt"
  BACKUP_USER="${DASH_USER:-$(grep '^HERMES_DASHBOARD_BASIC_AUTH_USERNAME=' "$HERMES_ENV" 2>/dev/null | cut -d= -f2- || echo "admin")}"
  BACKUP_PASS="${GENERATED_PW:-$(grep '^HERMES_DASHBOARD_BASIC_AUTH_PASSWORD=' "$HERMES_ENV" 2>/dev/null | cut -d= -f2- || echo "<hashed in ~/.hermes/config.yaml — reset with: hermes dashboard password>")}"
  mkdir -p "$APP_DIR/data"
  cat > "$ACCESS_FILE" <<EOF
================================================================
  HERMES WEB DASHBOARD ACCESS BACKUP (KEEP PRIVATE - chmod 600)
================================================================
URL:      http://${VPS_IP}:${DASH_PORT}
Username: ${BACKUP_USER}
Password: ${BACKUP_PASS}

Change / reset password anytime:
  hermes dashboard password --username ${BACKUP_USER}
  sudo systemctl restart hermes-dashboard

Manage service:
  sudo systemctl status hermes-dashboard
  sudo systemctl restart hermes-dashboard
  sudo systemctl stop hermes-dashboard

SSH tunnel alternative (no open port required):
  ssh -L ${DASH_PORT}:127.0.0.1:${DASH_PORT} $(id -un)@${VPS_IP}
  Then open: http://127.0.0.1:${DASH_PORT}
EOF
  chmod 600 "$ACCESS_FILE"
  echo ""
  echo "================================================================"
  echo "  HERMES DASHBOARD ACCESS SAVED TO:"
  echo "    ${ACCESS_FILE}"
  echo "  View anytime on VPS:  cat ${ACCESS_FILE}"
  echo "  URL:      http://${VPS_IP}:${DASH_PORT}"
  echo "  Username: ${BACKUP_USER}"
  echo "  Password: ${BACKUP_PASS}"
  echo "================================================================"

  # Open OS firewall port (firewalld on Oracle Linux/RHEL, ufw on Ubuntu if active).
  if command -v firewall-cmd >/dev/null 2>&1 && sudo systemctl is-active --quiet firewalld 2>/dev/null; then
    sudo firewall-cmd --add-port="${DASH_PORT}/tcp" --permanent >/dev/null
    sudo firewall-cmd --reload >/dev/null
    echo "==> Opened ${DASH_PORT}/tcp in firewalld"
  elif command -v ufw >/dev/null 2>&1 && sudo ufw status 2>/dev/null | grep -q "Status: active"; then
    sudo ufw allow "${DASH_PORT}/tcp" >/dev/null
    echo "==> Opened ${DASH_PORT}/tcp in ufw"
  fi

  # Stop any prior loopback dashboard so 0.0.0.0 bind succeeds cleanly.
  hermes dashboard --stop >/dev/null 2>&1 || true

  # Use --skip-build when prebuilt web_dist exists (avoids high RAM build on 1 GB VPS).
  SKIP_BUILD_FLAG=""
  if [ -d "$HERMES_HOME_DIR/hermes-agent/hermes_cli/web_dist" ]; then
    SKIP_BUILD_FLAG="--skip-build"
  fi

  if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
    RUN_USER="$(id -un)"
    sudo tee /etc/systemd/system/hermes-dashboard.service >/dev/null <<EOF
[Unit]
Description=Hermes Agent Web Dashboard (open-video-harness)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${RUN_USER}
Environment=HOME=${HOME}
Environment=PATH=${HOME}/.local/bin:/usr/local/bin:/usr/bin:/bin
WorkingDirectory=${APP_DIR}
ExecStart=${HERMES_BIN} dashboard --host 0.0.0.0 --port ${DASH_PORT} --no-open ${SKIP_BUILD_FLAG}
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
    sudo systemctl daemon-reload
    sudo systemctl enable --now hermes-dashboard.service
    echo "==> Waiting for Hermes Dashboard on port ${DASH_PORT} (can take 15-25s on 1 GB VPS)..."
    ready=0
    for _ in $(seq 1 30); do
      code="$(curl -sS -o /dev/null -w '%{http_code}' "http://127.0.0.1:${DASH_PORT}/" 2>/dev/null || echo "000")"
      if [ "$code" = "200" ] || [ "$code" = "302" ]; then
        ready=1
        break
      fi
      sleep 1
    done
    unauth_code="$(curl -sS -o /dev/null -w '%{http_code}' "http://127.0.0.1:${DASH_PORT}/api/env" 2>/dev/null || echo "000")"
    echo "==> Dashboard status: ready=${ready}, /api/env unauth HTTP=${unauth_code} (expected 401)"
  else
    nohup "$HERMES_BIN" dashboard --host 0.0.0.0 --port "$DASH_PORT" --no-open $SKIP_BUILD_FLAG > "$APP_DIR/tmp/hermes-dashboard.log" 2>&1 &
    echo "==> Dashboard launched in background (log: $APP_DIR/tmp/hermes-dashboard.log)"
  fi

  echo ""
  echo "    Browser URL: http://${VPS_IP}:${DASH_PORT}"
  echo "    Cloud Firewall Reminder: If unreachable externally, allow Ingress TCP ${DASH_PORT}"
  echo "    in your Oracle Cloud VCN Security List (or AWS/GCP firewall)."
  echo "    Manage: sudo systemctl status|restart|stop hermes-dashboard"
else
  echo ""
  echo "==> Setup complete!"
  echo "    To enable auto-starting browser GUI on port ${DASH_PORT}, re-run:"
  echo "      ./setup.sh --start-dashboard"
  echo "    Or via SSH tunnel (no open port required):"
  echo "      ssh -L ${DASH_PORT}:127.0.0.1:${DASH_PORT} <user>@${VPS_IP}"
  echo "      hermes dashboard --port ${DASH_PORT} --no-open"
fi

echo ""
echo "Next Hermes steps:"
echo "  1. hermes auth add openrouter    # or groq / gemini (multi-key pooling)"
echo "  2. hermes fallback add           # cross-provider failover"
echo "  3. hermes gateway setup          # connect Telegram (do NOT reuse legacy bot token)"
echo "  4. Inside Hermes session: /reload-mcp"
