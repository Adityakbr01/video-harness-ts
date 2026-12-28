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

## 5. Tools exposed (15)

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

## 8. Built-in Web Dashboard & `.env` Management (VPS IP Ready)

Hermes Agent includes a built-in Web Dashboard (`GET/PUT/DELETE /api/env`,
`POST /api/env/reveal`, MCP/skills/sessions management):

- **Auto-sync all harness keys:** `npm run setup -- --sync-hermes-env --non-interactive`
  copies allowed keys from repo `.env` into `~/.hermes/.env` (`chmod 600`, never printed).
  Any key in `~/.hermes/.env` appears in the Dashboard **Keys/Env** tab (`custom: true`).
- **Live override:** `src/config/env.ts` loads repo `.env` first, then applies
  non-empty keys from `$HERMES_HOME/.env` so GUI edits take effect immediately.
- **1-click import/export:**
  - `npm run setup -- --import-env /path/to/keys.env`
  - `npm run setup -- --export-env ./backup.env`
  - `npm run setup -- --export-env ./template.env --redacted`
- **v1.1.2 note:** `hermes dashboard` is deprecated in favor of `hermes webapp`
  (port `9120`), which requires building `apps/desktop/dist-webapp`. On 1 GB RAM
  VPS hosts, `setup.sh --start-dashboard` uses the prebuilt
  `hermes dashboard --skip-build` bundle (`hermes_cli/web_dist`), installs a
  `systemd` auto-start unit (`hermes-dashboard.service`), opens `9119/tcp` in
  `firewalld`/`ufw`, and enforces Basic Auth (`401` on unauthenticated `/api/env`).
  Remember to also allow Ingress TCP `9119` in your cloud Security List (or use
  an SSH tunnel + HTTPS reverse proxy for long-term public access).
