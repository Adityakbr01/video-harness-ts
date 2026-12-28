# Managing & Importing All Provider `.env` Keys

This project is **100% Telegram-first** (no Web Dashboard, no `env-gui` server, zero open HTTP ports).

> **Security rule:** Never commit `.env` or share keys publicly. Keep `chmod 600` on `.env` and `~/.hermes/.env`.

## 1. Manage Keys Directly From Telegram (CRUD)

Ask your Hermes bot in Telegram (uses `manage_env_keys` — **never echoes values**, saves `chmod 600` to both `.env` and `~/.hermes/.env`):

- **View:** `Show all my API key statuses`
- **Add / Update:** `Set AMAZON_IN_TAG to yourtag-21` or `Update GROQ_API_KEY_1 to <key>`
- **Delete:** `Delete AMAZON_US_TAG`
- Always **delete the Telegram message** containing a secret key after confirmation.

## 2. Interactive Setup Wizard (Safest — Masked Prompts)

```bash
cd ~/open-video-harness && npm run setup
```

- Asks for each key with **hidden/masked input** (press Enter to keep existing values).
- Updates **both** `~/open-video-harness/.env` and `~/.hermes/.env` (`chmod 600`).

## 3. 1-Click Bulk Import (All Providers At Once)

Save your keys to a temporary file (`nano ~/keys.env`), then run:

```bash
cd ~/open-video-harness && npm run import:env -- ~/keys.env && rm -f ~/keys.env
```

Or from your Windows / Mac PC:

```powershell
scp path\to\your.env opc@<YOUR_VPS_IP>:~/keys.env
ssh opc@<YOUR_VPS_IP> "cd ~/open-video-harness && npm run import:env -- ~/keys.env && rm -f ~/keys.env"
```

Prints per-provider counts only (`groq 4/4, gemini 4/4, openrouter 4/4, youtube 3/3, telegram 2/2`) — never prints values!

## 4. Export Backup or Safe Template

```bash
# Full private backup (chmod 600 — keep private, never commit!)
cd ~/open-video-harness && npm run export:env -- ~/ovh-backup.env

# Redacted template (blank values — safe to share)
cd ~/open-video-harness && npm run export:env -- ~/ovh-template.env --redacted
```

## 5. Activating True 4-Key Rotation in Hermes

Hermes reads its **native credential pool** for automatic key rotation & failover:

```bash
hermes auth add groq         # run once per Groq key
hermes auth add gemini       # run once per Gemini key
hermes auth add openrouter   # run once per OpenRouter key
hermes fallback add          # cross-provider failover (Groq -> Gemini -> OpenRouter)
hermes gateway restart
```

Verify anytime: `hermes auth status groq`, `hermes auth status gemini`, `hermes auth status openrouter`, `hermes fallback list`.

## Supported Keys (Allowlist)

- **YouTube OAuth:** `YT_CLIENT_ID`, `YT_CLIENT_SECRET`, `YT_REFRESH_TOKEN`
- **LLM Pools:** `GROQ_API_KEY_1..4`, `GEMINI_API_KEY_1..4`, `OPENROUTER_API_KEY_1..4`
- **Telegram:** `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` (`setup.sh` sets `TELEGRAM_ALLOWED_USERS` & `TELEGRAM_HOME_CHANNEL` automatically)
- **Affiliate Tags:** `AMAZON_IN_TAG`, `AMAZON_US_TAG`
- **Bio-Link Repo:** `BIO_REPO_DIR`, `BIO_PRODUCTS_FILE`, `BIO_GIT_REMOTE`, `BIO_GIT_BRANCH`
