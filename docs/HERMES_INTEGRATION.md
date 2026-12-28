# Hermes Agent Integration

Hermes Agent (Nous Research) owns the non-deterministic layer:

- LLM reasoning and multi-provider routing (OpenRouter, Groq, Gemini, Ollama, ...)
- Telegram gateway
- cron scheduling
- persistent memory
- self-improving playbooks / skills

`open-video-harness` exposes deterministic I/O as MCP tools. It never calls an
LLM, polls Telegram, or schedules itself.

## 1. Build the MCP server

```bash
npm ci && npm run build
ls dist/mcp/server.js
```

Always launch the compiled file with `node`. Do not use `ts-node` or `tsx`.

## 2. Register the MCP server

### Option A — CLI (recommended)

```bash
hermes mcp add open_video_harness \
  --command node \
  --env "OPEN_VIDEO_HARNESS_ROOT=/abs/path/to/open-video-harness" \
  --args /abs/path/to/open-video-harness/dist/mcp/server.js
hermes mcp test open_video_harness
```

### Option B — config file

Merge `hermes/config.snippet.yaml` into `~/.hermes/config.yaml`.
`mcp_servers:` must be a **top-level** key:

```yaml
mcp_servers:
  open_video_harness:
    command: node
    args:
      - "/abs/path/to/open-video-harness/dist/mcp/server.js"
    env:
      OPEN_VIDEO_HARNESS_ROOT: "/abs/path/to/open-video-harness"
```

Do **not** write `mcp: servers:` — that is invalid. Do not use a `mcpServers`
wrapper either; Hermes expects the top-level `mcp_servers:`.

Keep approvals conservative:

```yaml
approvals:
  mode: smart   # or manual — never bypass approvals
```

## 3. Reload and test inside Hermes

In a running Hermes session:

```
/reload-mcp
```

Then ask: "Call get_channel_stats" or "Use get_next_category". If tools do not
appear, check `hermes mcp test open_video_harness` and the YAML indentation.

## 4. Install the skill and persona

```bash
mkdir -p ~/.hermes/skills
cp -r hermes/skills/shorts-affiliate ~/.hermes/skills/
```

Copy `hermes/SOUL.md.example` into your Hermes agent's `SOUL.md` (or its persona
file) and fill in the placeholders. Do not copy secrets into `SOUL.md`.

## 5. Tools exposed (17)

| Tool | Purpose | Needs `.env` |
| --- | --- | --- |
| `get_project_status` | Sanitized config summary, counts, capability flags | no |
| `get_next_category` | Weighted enabled category + store pick, recent dedup list | no |
| `get_recent_videos` | List records from `data/videos.json` | no |
| `check_duplicate` | Deterministic duplicate check (name, slug, overlap, `productId`, URL) | no |
| `build_affiliate_url` | Render store template with strict URL/placeholder checks | optional tag |
| `record_idea` | Persist a product idea atomically + monotonic short code | no |
| `get_video` | Fetch one record by short code | no |
| `validate_media` | Path/symlink boundary check, streamed SHA-256, `ffprobe` probe | no |
| `upload_short` | Upload to YouTube Shorts with approval gate & unknown-outcome guard | YouTube OAuth |
| `sync_youtube_stats` | Refresh views/likes/comments; tracks `statsUnavailable` | YouTube OAuth |
| `get_channel_stats` | Channel subscribers/views/video count | YouTube OAuth |
| `sync_bio_page` | Conflict-safe `products.json` upsert, commit, push, `bio_pending` | `BIO_REPO_DIR` |
| `get_pending_operations` | List in-progress, unknown, `bio_pending`, failed records | no |
| `reconcile_operation` | Explicitly resolve ambiguous/failed records | no |
| `get_critic_eligibility` | Deterministic 5d/10d/30d critic guard + cooldown | no |
| `manage_env_keys` | CRUD (`list`/`set`/`delete`) for allowlisted keys in `.env` & `~/.hermes/.env` (never echoes values) | no |
| `manage_project_config` | CRUD for categories, stores, channel info & defaults in `project.config.json` (Zod validated + backup) | no |

### Telegram media cache paths

Inbound Telegram videos and documents are cached by Hermes under
`~/.hermes/cache/videos` and `~/.hermes/cache/documents`. Add the absolute path
to `media.allowedDirs` in `project.config.json` before calling `validate_media`
or `upload_short`.

### Credential pooling & fallback

Configure key rotation and cross-provider failover natively inside Hermes:

```bash
hermes auth add openrouter
hermes auth add groq
hermes fallback add
```

## 6. Scheduling (owned by Hermes, not this repo)

See [../hermes/cron.examples.md](../hermes/cron.examples.md) for exact verified
`hermes cron create` commands (`--name`, `--skill`, `--workdir`, `--deliver`).

## 7. Safety

- `.env` stays on the host; never paste secret values into Telegram or logs.
- Use `approvals.mode` `smart` or `manual`. Do not enable yolo mode.
- The server reads `project.config.json` and `.env` from
  `OPEN_VIDEO_HARNESS_ROOT` (defaults to the repo root), so it works regardless
  of the directory Hermes launches it from.

## 8. Telegram-First Operations & `.env` Management

See dedicated guides:
- **Fresh VPS 1-command Telegram setup (zero web ports):** [FRESH_VPS_TELEGRAM_SETUP.md](FRESH_VPS_TELEGRAM_SETUP.md)
- **All Telegram commands, prompts, MP4 upload & cron:** [TELEGRAM_COMMANDS.md](TELEGRAM_COMMANDS.md)
- **Adding/rotating API keys safely (`npm run setup`, `npm run import:env`):** [ENV_MANAGEMENT.md](ENV_MANAGEMENT.md)
