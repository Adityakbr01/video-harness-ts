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
2. Tap **Start** — copy the numeric **`Id`** it replies with (e.g. `5827184818`).
   - This locks your VPS bot so **only you** can control it (`TELEGRAM_ALLOWED_USERS`).

## Step 3 — Run 1 Command on Your Fresh VPS

SSH into your VPS (Ubuntu 22.04/24.04 or Oracle Linux 9.x) and run:

```bash
git clone <your-fork-url> ~/open-video-harness && cd ~/open-video-harness && chmod +x setup.sh && ./setup.sh --with-hermes
```

What `./setup.sh --with-hermes` does automatically:
1. Installs missing packages (`git`, `curl`, `jq`, `tar`, `openssl`, **Node.js 24 LTS**; `ffmpeg` on Ubuntu — Hermes v1.1+ bundles `ffmpeg`).
2. Installs dependencies (`npm ci`), typechecks, builds `dist/`, runs all unit tests, and verifies the 15-tool MCP server.
3. Installs official **Hermes Agent** (if missing).
4. Runs the guided wizard to ask for:
   - Your **Channel Name**, **Handle**, **Niche**, **Bio URL**, and default privacy (`private`).
   - Your **masked API keys** (YouTube OAuth, LLM provider keys, **new Telegram Bot Token**, **Telegram User ID**).
5. Automatically sets **`TELEGRAM_ALLOWED_USERS`** and **`TELEGRAM_HOME_CHANNEL`** in `~/.hermes/.env` (`chmod 600`) so only you can use the bot and cron reports go to your phone.
6. Registers `open_video_harness` MCP + `shorts-affiliate` skill + adds `~/.hermes/cache/videos` and `~/.hermes/cache/documents` to `media.allowedDirs`.
7. Installs & enables **`hermes-gateway.service`** as a per-user systemd service with `loginctl enable-linger` (auto-starts on VPS reboot, auto-restarts on crash, **zero Web Dashboard running**!).
8. Creates the 3 native cron schedules (`ovh-daily-idea`, `ovh-daily-stats`, `ovh-weekly-critic`).
9. Prints a verification summary (`hermes gateway status`, `hermes mcp test`, `hermes cron list`).

## Step 4 — Choose Your Fast LLM & Fallback (1 Minute)

On the VPS (once):

```bash
hermes config set model.provider gemini
hermes config set model.default gemini-3.1-flash-lite
hermes config set approvals.mode smart

# Optional: add extra keys for 4-key rotation & failover
hermes auth add groq
hermes auth add gemini
hermes auth add openrouter
hermes fallback add
```

## Step 5 — Say Hi to Your Bot on Telegram!

Open the bot you created in Step 1 and send:
> `Run get_project_status and tell me my next short code and capabilities.`

You should get a reply within seconds! See [TELEGRAM_COMMANDS.md](TELEGRAM_COMMANDS.md) for every command and workflow prompt.

---

## Managing / Updating API Keys Later (Never Paste Keys in Telegram!)

Because Telegram messages are sent to your LLM provider and stored in logs, **never paste raw API keys into Telegram chat**. Use the on-demand local importer (`0 MB` idle RAM, auto-closes, zero open firewall ports):

1. On VPS: `cd ~/open-video-harness && npm run env-gui`
2. On your PC: `ssh -L 9122:127.0.0.1:9122 <user>@<YOUR_VPS_IP>`
3. Open the printed `http://127.0.0.1:9122/?token=...` link → update/drag-drop `.env` → click **Done — Close & Free RAM**.
4. Restart gateway: `hermes gateway restart`

---

## Troubleshooting

| Problem | Cause | Fix |
| --- | --- | --- |
| Bot doesn't reply at all | Gateway stopped or wrong `TELEGRAM_ALLOWED_USERS` | Run `hermes gateway status`; check `cat ~/.hermes/.env \| grep TELEGRAM_` (without sharing the token) |
| `HTTP 409 Conflict` in logs | Two bots polling the same `TELEGRAM_BOT_TOKEN` | Create a new bot in `@BotFather` (Step 1) or stop the other running bot, then `hermes gateway restart` |
| `HTTP 401 Unauthorized` in logs | Invalid/revoked bot token | Verify token from `@BotFather` and update via `npm run env-gui` |
| `HTTP 402` or stalled reply | Out of OpenRouter credits or slow model | Switch to `gemini-3.1-flash-lite` or `groq` (`hermes config set model.default gemini-3.1-flash-lite`) + `hermes fallback add` |
| MP4 upload rejected as outside `allowedDirs` | Missing Hermes cache path | Ensure `~/.hermes/cache/videos` and `~/.hermes/cache/documents` are in `project.config.json` → `media.allowedDirs` |
| View live logs | Debugging | `tail -n 50 ~/.hermes/logs/gateway.log` |
