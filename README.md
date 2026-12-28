# open-video-harness

A generic, **MIT-licensed** short-form affiliate video automation kit written in
**strict TypeScript** and designed as the deterministic tool layer for the official
open-source **Hermes Agent (Nous Research)**.

## What this project does (and does not do)

- **Hermes Agent IS the actual bot:** It owns Telegram chat, media intake, product
  research, reasoning, prompt writing, multi-key LLM pooling (`hermes auth`),
  provider fallback (`hermes fallback`), scheduling (`hermes cron`), memory, and
  approval flows (`approvals.mode: smart`).
- **`open-video-harness` is strictly deterministic I/O:** It exposes 15 typed MCP
  tools over stdio (`dist/mcp/server.js`) with zero standalone Telegram polling,
  zero cron daemons, zero custom LLM routers, and zero hardcoded brands.

```mermaid
flowchart LR
  H[Hermes Agent v0.20+<br/>LLM · Telegram · cron · memory] -->|MCP stdio| S[dist/mcp/server.js]
  S --> V[(data/videos.json + state.json)]
  S --> Y[YouTube Data API v3]
  S --> G[Bio-link Git repo]
  C[project.config.json] --> S
  E[.env] --> S
```

## MCP Tools (15)

| Tool | Purpose | Needs `.env` |
| --- | --- | --- |
| `get_project_status` | Sanitized config summary, lifecycle counts, capability flags | no |
| `get_next_category` | Weighted enabled category + store pick, recent dedup list | no |
| `get_recent_videos` | Newest records from `data/videos.json` | no |
| `check_duplicate` | Deterministic dedup by name, slug, overlap, `productId`, URL | no |
| `build_affiliate_url` | Template URL rendering (`{{query}}`, `{{slug}}`, `{{product_id}}`, `{{affiliate_tag}}`) | optional tag |
| `record_idea` | Atomic idea persistence + monotonic short code + bio CTA | no |
| `get_video` | Fetch a single record by short code | no |
| `validate_media` | Path/symlink boundary check, streamed SHA-256, `ffprobe` probe | no |
| `upload_short` | Streamed Shorts upload, approval gate, unknown-outcome guard | `YT_*` |
| `sync_youtube_stats` | Batched stats sync; distinguishes unavailable vs zero | `YT_*` |
| `get_channel_stats` | Authenticated channel summary | `YT_*` |
| `sync_bio_page` | Conflict-safe `products.json` upsert, commit, push, `bio_pending` recovery | `BIO_REPO_DIR` |
| `get_pending_operations` | List in-progress, unknown, `bio_pending`, and failed records | no |
| `reconcile_operation` | Explicit operator resolution of ambiguous/failed records | no |
| `get_critic_eligibility` | Deterministic 5d/10d/30d critic safety guard + cooldown | no |

## Quickstart

Requires **Node.js 22+** (**Node.js 24 LTS** recommended; Node 20 is EOL Apr 2026).

```bash
git clone <your-fork-url> open-video-harness
cd open-video-harness
chmod +x setup.sh
./setup.sh
```

Then configure:

```bash
# Edit project.config.json (channel, categories, stores, media.allowedDirs, CTA)
# Edit .env (YT_CLIENT_ID, YT_CLIENT_SECRET, YT_REFRESH_TOKEN, BIO_REPO_DIR)
npm run doctor
npm test
npm run verify:mcp
```

## Connect to Hermes Agent

```bash
hermes mcp add open_video_harness \
  --command node \
  --env "OPEN_VIDEO_HARNESS_ROOT=$(pwd)" \
  --args "$(pwd)/dist/mcp/server.js"
hermes mcp test open_video_harness
```

Inside a Hermes session, run `/reload-mcp`. Install the native skill:

```bash
mkdir -p ~/.hermes/skills
ln -s "$(pwd)/hermes/skills/shorts-affiliate" ~/.hermes/skills/shorts-affiliate
```

See [docs/HERMES_INTEGRATION.md](docs/HERMES_INTEGRATION.md),
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md),
[docs/CUSTOM_AFFILIATE.md](docs/CUSTOM_AFFILIATE.md),
[docs/MIGRATION_AND_RECOVERY.md](docs/MIGRATION_AND_RECOVERY.md), and
[hermes/cron.examples.md](hermes/cron.examples.md).

## YouTube Shorts Funnel Rule

Links in YouTube Shorts descriptions and comments are **not clickable** (YouTube
policy since August 2023). Every upload automatically appends a configured
short-code bio CTA (e.g. `Full link is in my channel bio — look for #V12`) and
affiliate disclosure. `sync_bio_page` pushes the matching entry to `products.json`.

## Safety Defaults

- Default upload privacy is **`private`**.
- `policy.requireExplicitPublicApproval: true` blocks public uploads without
  `confirmPublicUpload: true` (`APPROVAL_REQUIRED`).
- Secrets are redacted from all error strings; `.env` is never committed.
- Ambiguous upload failures transition to `upload_outcome_unknown` to prevent
  duplicate uploads.
- Playbook/weight edits are gated by deterministic 5d/10d/30d critic guards.

## License

MIT — see [LICENSE](LICENSE).
