# Telegram Complete Cheat Sheet (All Methods & Prompts)

Everything below works directly from your **Telegram app on your phone** once `hermes-gateway.service` is running.

---

## 1. Built-In Hermes Slash Commands

| Command | What It Does |
| --- | --- |
| `/help` | Shows all available Telegram commands (`60` menu items; use `/help <page>` for more) |
| `/status` | Shows active gateway, model, and session info |
| `/new` or `/reset` | Starts a fresh conversation (keeps long-term `MEMORY.md` intact!) |
| `/stop` or `/cancel` | Immediately interrupts a stuck or running task in this chat |
| `/approve` | Approves a pending action when `approvals.mode` asks for confirmation |
| `/usage` | Shows usage summary (private chat only) |
| `/reload-mcp` | Hot-reloads `open_video_harness` MCP tools without restarting the whole VPS |

*(Because `open-video-harness` relies on Hermes's native orchestration, there is no rigid `/now` or `/yt` parser — you can just talk naturally in English or Hinglish!)*

---

## 2. Daily Affiliate Video Workflow (Replaces Legacy `/now`)

Send any of these messages:

- **Full safe idea + script + prompt (no upload):**
  > Use the shorts-affiliate skill to run today's full affiliate Short workflow (stop before uploading): pick a weighted category, find one real non-duplicate product (respect avoidTerms, no fake prices/discounts), check_duplicate, record_idea, and send me the short code, bio CTA, title (#Shorts), description with disclosure, 12s 9:16 script, and AI video prompt.
- **Quick category pick only:**
  > Call `get_next_category` and tell me what category and store are next.
- **Check if a product was already used:**
  > Call `check_duplicate` for `"minimal ceramic lamp"`.
- **View recent 25 videos:**
  > Show my last 25 recorded videos with their status and short codes.
- **Inspect one record:**
  > Call `get_video` for `V1`.

---

## 3. Uploading an MP4 Directly From Telegram

1. Send the rendered **9:16 vertical `.mp4`** directly to your bot in Telegram (as a video or file attachment).
2. Reply/caption:
   > Validate this video for `#V1` and upload it as **private** first.
3. Hermes automatically:
   - Saves the inbound MP4 under `~/.hermes/cache/videos` (or `cache/documents`).
   - Calls `validate_media` (path boundary, SHA-256 fingerprint, duplicate check, `ffprobe` duration/aspect ratio).
   - Calls `upload_short` with `#V1` bio CTA + disclosure (default privacy **`private`**; public uploads are blocked until you explicitly confirm `confirmPublicUpload: true`!).
4. Once uploaded and ready for public:
   > Publish `#V1` and call `sync_bio_page` (run `dryRun: true` first, then push).

*(Remember: YouTube Shorts links in descriptions & comments are **NOT clickable** — always direct viewers to your channel bio using the `#V1` short code.)*

---

## 4. Stats, Analytics & Memory (Replaces Legacy `/yt` & `/sync`)

- **Sync all video views/likes/comments:**
  > Call `sync_youtube_stats` and summarize my best-performing videos and categories.
- **Channel overview:**
  > Call `get_channel_stats`.
- **Check what's stuck / failed:**
  > Call `get_pending_operations`.
- **Fix an ambiguous upload (`upload_outcome_unknown`):**
  > After checking YouTube Studio, reconcile `V3` as `uploaded` with YouTube ID `<ID>` (or `idea` if it never appeared).
- **Check 5d / 10d / 30d critic safety guard:**
  > Call `get_critic_eligibility` and explain whether playbook or category-weight edits are allowed yet.
- **Remember preferences long-term (Hermes native memory):**
  > Remember in your memory: keep all video hooks under 2 seconds and avoid showing prices in overlays.

---

## 5. Full CRUD Control From Telegram (Keys, Modules, Categories & Models)

You can manage **keys, categories, affiliate stores, module defaults, and YouTube settings** right from Telegram via natural language (backed by deterministic MCP tools `manage_env_keys` and `manage_project_config`):

### A. API Keys & Env CRUD (`manage_env_keys`)

Covers all allowlisted keys: `GROQ_API_KEY_1..4`, `GEMINI_API_KEY_1..4`, `OPENROUTER_API_KEY_1..4`, `YT_CLIENT_ID`, `YT_CLIENT_SECRET`, `YT_REFRESH_TOKEN`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `AMAZON_IN_TAG`, `AMAZON_US_TAG`, `BIO_REPO_DIR`, `BIO_PRODUCTS_FILE`, `BIO_GIT_REMOTE`, `BIO_GIT_BRANCH`.

- **View all key statuses (safe — never prints values):**
  > Show all my API key statuses (youtube, groq, gemini, openrouter, telegram, amazon tags, bio).
- **Add / Update any key:**
  > Set `AMAZON_IN_TAG` to `yourtag-21`
  > Update `GROQ_API_KEY_2` to `<your-key>`
- **Delete / Clear any key:**
  > Delete `AMAZON_US_TAG`
  > Clear `OPENROUTER_API_KEY_4`
- **Safety lock:** Changing or deleting `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, or `YT_REFRESH_TOKEN` requires you to confirm first so a typo never locks you out.

> **Important Security Tip:** When you paste a secret key into Telegram, **delete that message immediately** after Hermes confirms it's saved (it is written `chmod 600` to both `~/open-video-harness/.env` and `~/.hermes/.env` and never echoed back). For maximum safety on bulk changes, use `npm run setup` or `npm run import:env`.

### B. YouTube, Categories, Stores & Module CRUD (`manage_project_config`)

- **View full config & active modules:**
  > View my project config, categories, stores, and YouTube defaults.
- **Enable / Disable / Reweight a category:**
  > Disable category `beauty` / Set weight of `tech` category to `40`.
- **Add / Edit / Delete a category:**
  > Add category `fitness` with label `Fitness Gear`, weight `20`, store `amazon_in`.
- **Add / Edit / Delete an affiliate store:**
  > Add store `my_shop` with HTTPS template `https://example.com/search?q={{query}}`.
- **Change channel or YouTube defaults:**
  > Set `defaults.dedupWindow` to `30` / Set `defaults.privacyStatus` to `private` (switching default to `public` asks confirmation first).

### C. Models, Provider Rotation & Cron

- **Check active setup:**
  > Run `get_project_status` and tell me my next short code and which integrations are configured.
- **Switch model / check fallback (SSH once for native Hermes pool rotation):**
  - `hermes config set model.default gemini-3.1-flash-lite`
  - `hermes auth add groq` / `gemini` / `openrouter`
  - `hermes fallback add`
  - `hermes gateway restart`
- **Cron schedules (already created by `setup.sh`):**
  - **`ovh-daily-idea`** (`0 9 * * *`) — Daily idea + script + video prompt sent to Telegram (no upload)
  - **`ovh-daily-stats`** (`0 22 * * *`) — Daily stats sync + pending ops report
  - **`ovh-weekly-critic`** (`0 10 * * 0`) — Weekly 5d/10d/30d critic guard check
  - *Control via SSH or chat:* `hermes cron list`, `hermes cron pause ovh-daily-idea`, `hermes cron resume ovh-daily-idea`.

---

## 6. Security Rule Summary

- **Never** leave raw API keys, OAuth secrets, or passwords sitting in Telegram chat history — delete the message immediately after `manage_env_keys` confirms it was saved.
- Prefer `npm run setup` or `npm run import:env` whenever rotating keys in bulk — see [ENV_MANAGEMENT.md](ENV_MANAGEMENT.md).
