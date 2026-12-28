# Audit & Legacy-to-Hermes Feature Parity Matrix

> Generated: 2026-12-28 (sanitized — zero secret values, zero personal identifiers).

## Environment Discovery

- Target repository: `D:\CLIENT_PROJECTS\APPS\video-harness-ts` (branch `master`).
- OS: Windows (`Microsoft Windows NT 10.0.26300.0`).
- Installed tools: `node v26.14.0`, `npm 12.2.3`, `git`, `ffmpeg` + `ffprobe` (8.1.1), `hermes` v0.20.0 (2026.8.3), `ssh`. `jq` missing on Windows host (installed by `setup.sh` on Ubuntu).
- Legacy production VPS: helper exists at desktop path (contents NOT read/printed); live `~/video-harness/bot.js` / PM2 process was **NOT** accessed, modified, stopped, or restarted.
- `.env`: present with 19 populated key-value lines (exact names verified by boolean presence check only; values never read or printed).

## Legacy Feature Parity Matrix

| Legacy Feature | Hermes-Native Implementation | Deterministic MCP Tool | Tests | Status |
| --- | --- | --- | --- | --- |
| Weighted category selection | Hermes calls tool before ideation | `get_next_category` | Unit (`harness.test.js`) | PASS |
| Category exclusions & disabled flag | Config-driven `avoidTerms`, `enabled` | `get_next_category`, `record_idea` | Unit | PASS |
| 25-video deduplication | Deterministic + Hermes semantic review | `check_duplicate`, `record_idea` | Unit (name/slug/overlap/id/url) | PASS |
| Product research & video prompt | Native Hermes reasoning + `shorts-affiliate` skill | None (agent-owned) | Skill inspection | PASS |
| Short-code allocation (`#V9`...) | Monotonic persisted counter in `data/state.json` | `record_idea` | Unit (survives removal) | PASS |
| Affiliate URL generation | Template engine (`{{query}}`, `{{slug}}`, `{{product_id}}`, `{{affiliate_tag}}`) | `build_affiliate_url`, `record_idea` | Unit | PASS |
| Telegram bot (`/now`, `/yt`, `/sync`) | Native Hermes gateway + natural-language skill | MCP tools above | Documented; live Telegram NOT run to avoid token collision | UNVERIFIED (by design) |
| Telegram MP4 intake | Hermes caches inbound videos in `~/.hermes/cache/videos` / `cache/documents` | `validate_media` | Unit (path/ext/SHA-256) | PASS |
| YouTube Shorts upload | Hermes calls upload tool with approval gate | `upload_short` | Mocked integration (`APPROVAL_REQUIRED`, `UPLOAD_OUTCOME_UNKNOWN`) | PASS |
| YouTube stats & channel sync | Native Hermes cron + tool calls | `sync_youtube_stats`, `get_channel_stats` | Mocked + live read-only channel check | PASS |
| Bio-link `products.json` + Git push | Conflict-safe atomic upsert + separate commit/push | `sync_bio_page` | Integration w/ local bare git remote | PASS |
| Pending/ambiguous recovery | Operator + Hermes reconciliation flow | `get_pending_operations`, `reconcile_operation` | Unit/mocked | PASS |
| 5d/10d/30d critic safety guard | Deterministic window, threshold & cooldown check | `get_critic_eligibility` | Unit | PASS |
| LLM 4-key rotation / fallback | Native `hermes auth add` + `hermes fallback add` | None (Hermes-owned) | Verified CLI flags | PASS |
| Legacy data migration | Read-only importer CLI | `npm run import:legacy` | Unit (dry-run, dedup, ID preserve) | PASS |

## Note on Legacy `~/video-harness/bot.js`

Legacy `bot.js` lives on the remote VPS and was **not** accessed to preserve strict production isolation. Parity is mapped against the requirements and existing repository context. Run `npm run import:legacy -- --source <export.json> --dry-run` against an exported copy when ready to migrate.
