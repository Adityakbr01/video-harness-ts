# Migration, Disaster Recovery & Rollback

## Legacy Production Isolation

If you are migrating from an existing live bot (e.g., `~/video-harness/bot.js`
running under PM2):

- **Never** run both bots simultaneously with the same `TELEGRAM_BOT_TOKEN`.
- **Never** point `BIO_REPO_DIR` at the live production bio repo during testing.
- **Never** stop or delete legacy PM2 processes until cutover is approved.

## 1. Read-Only Legacy Import

Export your legacy records to a JSON file (do not modify the live file), then
dry-run the importer:

```bash
npm run import:legacy -- --source /path/to/legacy-export.json --dry-run
```

If the summary looks clean (`imported`, `skippedDuplicates`, `incompatible`):

```bash
npm run import:legacy -- --source /path/to/legacy-export.json
```

The importer:
- Leaves the source file untouched (read-only).
- Preserves short codes (`V9`, `V10`, ...), YouTube IDs, affiliate URLs, and stats.
- Bumps monotonic counters in `data/state.json` so future codes never collide.
- Skips duplicate IDs, YouTube IDs, and normalized product names.

## 2. Backup & Restore

Files to back up:
- `project.config.json`
- `.env` (encrypt at rest; never commit)
- `data/videos.json`, `data/videos.json.bak`, `data/state.json`
- `~/.hermes/` (or your isolated profile directory via `hermes backup`)

Restore:
1. Restore `data/videos.json` (or recover from `data/videos.json.bak`) and `data/state.json`.
2. Restore `project.config.json` and `.env` (`chmod 600 .env`).
3. Run `npm run doctor` and `npm run verify:mcp`.

## 3. Recovering Pending / Ambiguous Operations

Call `get_pending_operations` inside Hermes (or inspect `data/videos.json`):

- **`upload_outcome_unknown`**: A network error or timeout occurred during
  `videos.insert`. **Do not blindly retry.** Check YouTube Studio first:
  - If the video is present, call `reconcile_operation` with `targetStatus: "uploaded"` and the confirmed `youtubeId`, then call `sync_bio_page`.
  - If absent, call `reconcile_operation` with `targetStatus: "idea"` before retrying `upload_short`.
- **`bio_pending`**: `products.json` was committed locally (`bioCommitSha` saved),
  but `git push` failed. Fix remote auth/branch/conflicts in `BIO_REPO_DIR`, then
  re-run `sync_bio_page` (idempotent).
- **`failed`**: Inspect `lastError` and `lastErrorCode`, resolve the cause, and
  retry or reconcile.

## 4. Manual Cutover Checklist

1. Back up the legacy directory, data, and PM2 config.
2. Verify `open-video-harness`: `npm run doctor`, `npm test`, `npm run verify:mcp`.
3. Import legacy records and confirm counts with `get_project_status`.
4. Verify Hermes integration in an isolated profile (`hermes mcp test open_video_harness`).
5. Verify read-only YouTube access (`get_channel_stats`).
6. At the approved cutover window, stop legacy Telegram polling/cron first.
7. Enable the Hermes gateway (`hermes gateway setup` / `hermes gateway start`)
   and install desired `hermes cron` schedules (see `hermes/cron.examples.md`).
8. Verify Telegram chat, `get_channel_stats`, and the first approved private upload.
9. Monitor `get_pending_operations` for 48 hours.

## 5. Rollback

1. Stop the Hermes gateway (`hermes gateway stop`) and pause `ovh-*` cron jobs.
2. Re-enable the legacy service only after confirming Telegram polling is stopped on Hermes.
3. No legacy files or data were modified by `open-video-harness`, so rollback is immediate.
