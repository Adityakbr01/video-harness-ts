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

## 1-Command Setup & Official Hermes Web Dashboard

Works on **Ubuntu 22.04/24.04 (`apt`)** and **Oracle Linux (`dnf`)** — installs
`git`, `curl`, `jq`, **Node.js 24 LTS** (Node 20 is EOL Apr 2026), and `ffmpeg` (on apt).

```bash
git clone <your-fork-url> ~/open-video-harness && cd ~/open-video-harness && chmod +x setup.sh && ./setup.sh --with-hermes --start-dashboard
```

Already cloned? Update and re-run safely (idempotent — preserves `.env` and `project.config.json`):

```bash
cd ~/open-video-harness && git pull && chmod +x setup.sh && ./setup.sh --with-hermes --start-dashboard
```

`./setup.sh` runs everything end-to-end in one command:
1. Installs missing system deps (`git`, `curl`, `jq`, Node 24 LTS; `ffmpeg`/`ffprobe` on apt).
2. Runs `npm ci`, typecheck, `tsc` build, `npm test`, and MCP stdio smoke test.
3. Detects/installs official **Hermes Agent** (`--with-hermes`).
4. Runs the interactive wizard (`npm run setup`) to configure `project.config.json`, masked API keys in `.env` (`chmod 600`), sync all keys into `~/.hermes/.env`, and configure Basic Auth for **Hermes's built-in Web Dashboard**.
5. Backs up `~/.hermes/config.yaml`, merges `mcp_servers.open_video_harness`, links the `shorts-affiliate` skill, and runs `hermes mcp test open_video_harness`.
6. Starts Hermes's **official built-in Web Dashboard** (`hermes dashboard`, port `9119`) — zero duplicate GUI server!

### Opening the Web GUI Safely

- **Recommended (SSH tunnel — no open port required):**
  ```bash
  ssh -L 9119:127.0.0.1:9119 <user>@<YOUR_VPS_IP>
  ```
  Then open `http://127.0.0.1:9119` → **Keys/Env** tab to add, edit, reveal, or delete all synced keys.
- **Direct VPS IP (auth required):** Hermes blocks unauthenticated `0.0.0.0` binds.
  Configure Basic Auth during setup (or run `hermes dashboard register` for Nous Portal OAuth),
  allow TCP port `9119` in your cloud Security List and firewall (Oracle Linux:
  `sudo firewall-cmd --add-port=9119/tcp --permanent && sudo firewall-cmd --reload`),
  then open `http://<YOUR_VPS_IP>:9119`.

### Post-Setup Hermes Steps

```bash
hermes auth add openrouter   # or groq / gemini (multi-key pooling)
hermes fallback add          # cross-provider failover chain
hermes gateway setup         # connect Telegram (do NOT reuse an active legacy bot token)
```

*(Note: on Oracle Linux, install `ffmpeg` via EPEL/RPM Fusion if you want `ffprobe` duration/aspect checks.)*

Individual commands:

```bash
npm run setup                                            # Interactive wizard (channel, keys, Hermes Dashboard auth)
npm run setup -- --sync-hermes-env --non-interactive     # Sync all .env keys -> ~/.hermes/.env (editable in Hermes Dashboard GUI!)
npm run setup -- --import-env /path/to/keys.env          # 1-click import .env into repo + Hermes Dashboard
npm run setup -- --export-env ./backup.env               # 1-click full backup (chmod 600)
npm run setup -- --export-env ./template.env --redacted  # 1-click redacted template export (safe to share)
hermes dashboard --port 9119                             # Local built-in Web GUI (Keys/Env tab edits ALL synced keys!)
hermes dashboard --host 0.0.0.0 --port 9119 --no-open    # VPS IP Web GUI (auth required)
hermes dashboard --status                                # Check status / --stop to stop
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
