# Managing `.env` Keys (GUI + 1-Click Import/Export)

All keys live in **`.env`** (repo root) and can be synced directly into **`~/.hermes/.env`** (`chmod 600`) so they appear in **Hermes Dashboard → Keys/Env** (`custom: true`).

## Live Sync Behavior

- `src/config/env.ts` loads repo `.env` first, then applies non-empty keys from `$HERMES_HOME/.env`.
- Edits made inside **Hermes Dashboard → Keys/Env** therefore take effect immediately in `open-video-harness` MCP tools.
- Explicit shell environment variables always take precedence over both files.

## Supported Keys (Allowlist)

- **YouTube Data API v3 OAuth:** `YT_CLIENT_ID`, `YT_CLIENT_SECRET`, `YT_REFRESH_TOKEN`
- **LLM Pools (Hermes-owned):** `GROQ_API_KEY_1..4`, `GEMINI_API_KEY_1..4`, `OPENROUTER_API_KEY_1..4`
- **Telegram (Hermes-owned):** `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`
- **Affiliate Tags:** `AMAZON_IN_TAG`, `AMAZON_US_TAG`
- **Bio-Link Repo:** `BIO_REPO_DIR`, `BIO_PRODUCTS_FILE`, `BIO_GIT_REMOTE`, `BIO_GIT_BRANCH`
- **Dashboard Auth:** `HERMES_DASHBOARD_BASIC_AUTH_USERNAME`, `HERMES_DASHBOARD_BASIC_AUTH_PASSWORD`, `HERMES_DASHBOARD_BASIC_AUTH_PASSWORD_HASH`, `HERMES_DASHBOARD_BASIC_AUTH_SECRET`

## 1-Click Commands

```bash
# Interactive wizard (masked prompts; Enter keeps existing values)
npm run setup

# Sync repo .env -> ~/.hermes/.env (editable in GUI; values never printed)
npm run setup -- --sync-hermes-env --non-interactive

# 1-click import from any .env file into BOTH repo .env and ~/.hermes/.env
npm run setup -- --import-env /path/to/keys.env

# 1-click full backup (chmod 600 — keep private, never commit)
npm run setup -- --export-env ./backup.env

# 1-click redacted template export (blank values, safe to share)
npm run setup -- --export-env ./template.env --redacted
```

For Hermes native multi-key rotation and cross-provider failover:

```bash
hermes auth add openrouter   # or groq / gemini
hermes fallback add
```
