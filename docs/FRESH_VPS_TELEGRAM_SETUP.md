# Fresh VPS Setup Guide (100% Telegram-Only, Zero Web Ports)

Follow this step-by-step guide to go from a **brand-new Ubuntu or Oracle Linux VPS** to a live **Telegram-controlled affiliate Shorts bot** powered by official **Hermes Agent**.

> **Zero firewall configuration needed.** Unlike web dashboards, Telegram uses outbound polling only — you do **not** need to open any port (`9119`, `80`, `443`) in Oracle Cloud, AWS, or `firewalld`.

---

## Step 1 — Create Your Dedicated Telegram Bot (1 Minute, On Your Phone)

1. Open **Telegram** and search for **`@BotFather`** (verified blue tick).
2. Send: `/newbot`
3. Give it a **Display Name** (e.g. `My Shorts Helper`) and a **Username** ending in `bot` (e.g. `my_shorts_helper_bot`).
4. **Copy the Bot Token** `@BotFather` sends you (looks like `123456789:ABC...`). Keep it private!
   - *Important:* Never reuse a bot token that is already running on another bot (causes `HTTP 409 Conflict`).

## Step 2 — Get Your Telegram User ID (10 Seconds)

1. Open **Telegram** and search for **`@userinfobot`**.
2. Tap **Start** — copy only the **numeric `Id`** line it replies with:
   ```text
   @your_username
   Id: 1234567890   <-- copy only this number!
   ```
   - This locks your VPS bot so **only you** can control it (`TELEGRAM_ALLOWED_USERS`).

## Step 3 — Run 1 Command on Your Fresh VPS

SSH into your VPS (Ubuntu 22.04/24.04 or Oracle Linux 9.x) and run this **1 command** (works even on a minimal fresh VPS where `git` is not pre-installed):

```bash
(command -v git >/dev/null || (command -v apt-get >/dev/null && sudo apt-get update && sudo apt-get install -y git) || sudo dnf install -y git) && git clone https://github.com/Adityakbr01/video-harness-ts.git ~/open-video-harness && cd ~/open-video-harness && chmod +x setup.sh && ./setup.sh --with-hermes
```

What `./setup.sh --with-hermes` does automatically:
1. Installs missing packages (`git`, `curl`, `jq`, `tar`, `openssl`, **Node.js 24 LTS**; `ffmpeg` on Ubuntu — Hermes v1.1+ bundles `ffmpeg`).
2. Installs dependencies (`npm ci`), typechecks, builds `dist/`, runs all unit tests, and verifies the 17-tool MCP server.
3. Installs official **Hermes Agent** (if missing).
   - *Note:* During install, Hermes shows `Building the web UI…` (part of upstream installer — takes 2–4 min on 1 GB RAM; we never start the web UI).
   - When asked `Run Hermes in the background at login? [Y/n]:`, press **`Y`** (or **Enter**).
4. Runs the **live, self-verifying retry-loop wizard**:
   - **AI Model Setup (loops until a real API call passes):** choose **Gemini**, **Groq**, **OpenRouter**, or a **custom OpenAI-compatible HTTPS URL**. Every provider/key/URL/model is tested live *before* saving — if rejected (`401`, `402`, `404`, `429`, timeout), it explains why and lets you retry.
   - **Telegram Setup (loops until live ping passes):** verifies token (`getMe`), checks webhooks, detects **`HTTP 409 Conflict`** *before* starting the gateway, and sends a real test message to your phone (reminding you to tap **Start** if needed).
   - You can re-run either stage anytime: `npm run setup -- --only-ai` or `npm run setup -- --only-telegram`.
5. Automatically sets **`TELEGRAM_ALLOWED_USERS`** and **`TELEGRAM_HOME_CHANNEL`** in `~/.hermes/.env` (`chmod 600`) so only you can use the bot and cron reports go to your phone.
6. Registers `open_video_harness` MCP + `shorts-affiliate` skill + adds `~/.hermes/cache/videos` and `~/.hermes/cache/documents` to `media.allowedDirs`.
7. Installs & enables **`hermes-gateway.service`** as a per-user systemd service with `loginctl enable-linger` (auto-starts on VPS reboot, auto-restarts on crash, **zero Web Dashboard running**!).
8. Creates the 3 native cron schedules (`ovh-daily-idea`, `ovh-daily-stats`, `ovh-weekly-critic`).
9. Prints a verification summary (`hermes gateway status`, `hermes mcp test`, `hermes cron list`).

## Step 4 — Follow the Exact Prompts You Will See

1. **Hermes installer:** Shows `Building the web UI…` (part of upstream installer — takes 2–4 min on 1 GB RAM; we never start the web UI).
2. **Background service:**
   ```text
   Run Hermes in the background at login? [Y/n]: y
   ```
   Press **`y`** (or **Enter**) so the bot stays online after you close SSH.
3. **Channel settings:** Enter your channel name, handle, niche, bio-link URL, and default privacy (press **Enter** to keep safe defaults like `private`).
4. **AI Model Setup (live-tested before saving):**
   ```text
   Provider (1-4) [1]: 1   # 1=gemini, 2=groq, 3=openrouter, 4=custom
   ```
   - For **Gemini / Groq / OpenRouter**, the HTTPS URL and default model are **built in** — just paste your API key (input is hidden for safety).
   - For **`4) custom`**, enter your OpenAI-compatible `https://` Base URL, model name, and key.
   - If the key/URL fails (`401`, `402`, `404`, `429`, timeout), it prints the reason and **loops until a real API call passes**.
5. **Telegram Bot Setup (live-tested before saving):**
   - Paste your **`TELEGRAM_BOT_TOKEN`** (hidden input).
   - Paste your numeric **`TELEGRAM_CHAT_ID`** from Step 2.
   - Wait for `[PASS] Connected to @... and sent test message`.
   - If you see `403` / `400`, open your new bot in Telegram, tap **Start**, and retry.
   - If you see `409 Conflict`, another bot is using that token — create a fresh bot in `@BotFather`.
6. **Optional keys:** Press `n` (you can add YouTube/Amazon/Bio-Link keys later from **Telegram** or `npm run setup`).

## Step 5 — Say Hi to Your Bot on Telegram & Verify

Open your new bot in Telegram and send:
> `Show all my API key statuses`
> `Run get_project_status and tell me my next short code and capabilities.`

You should get a reply within seconds! Optional VPS health check:

```bash
hermes mcp test open_video_harness   # Tools discovered: 17
hermes gateway status                # running
hermes cron list                     # 3 active jobs (daily idea, stats, critic)
```

Optional 4-key rotation & cross-provider failover (once):

```bash
hermes auth add groq
hermes auth add gemini
hermes auth add openrouter
hermes fallback add
```

See [TELEGRAM_COMMANDS.md](TELEGRAM_COMMANDS.md) for every command and workflow prompt.

---

## Managing / Updating API Keys Later

Use the masked interactive wizard or 1-click bulk importer (zero web server, zero open port):

```bash
cd ~/open-video-harness && npm run setup
# or bulk import:
cd ~/open-video-harness && npm run import:env -- ~/keys.env && rm -f ~/keys.env
hermes gateway restart
```

See [ENV_MANAGEMENT.md](ENV_MANAGEMENT.md) for backup/export and 4-key rotation pooling.

---

## Troubleshooting

| Problem | Cause | Fix |
| --- | --- | --- |
| Bot doesn't reply at all | Gateway stopped or wrong `TELEGRAM_ALLOWED_USERS` | Run `hermes gateway status`; check `cat ~/.hermes/.env \| grep TELEGRAM_` (without sharing the token) |
| `HTTP 409 Conflict` in logs | Two bots polling the same `TELEGRAM_BOT_TOKEN` | Create a new bot in `@BotFather` (Step 1) or stop the other running bot, then `hermes gateway restart` |
| `HTTP 401 Unauthorized` in logs | Invalid/revoked bot token | Verify token from `@BotFather` and update via `npm run setup` |
| `HTTP 402` or stalled reply | Out of OpenRouter credits or slow model | Switch to `gemini-3.1-flash-lite` or `groq` (`hermes config set model.default gemini-3.1-flash-lite`) + `hermes fallback add` |
| MP4 upload rejected as outside `allowedDirs` | Missing Hermes cache path | Ensure `~/.hermes/cache/videos` and `~/.hermes/cache/documents` are in `project.config.json` → `media.allowedDirs` |
| View live logs | Debugging | `tail -n 50 ~/.hermes/logs/gateway.log` |
