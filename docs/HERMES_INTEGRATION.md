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

## 5. Tools exposed

| Tool | Purpose | Needs `.env` |
| --- | --- | --- |
| `get_next_category` | Weighted category + store pick, recent 25 names, sample URL | no |
| `get_recent_videos` | List records from `data/videos.json` | no |
| `record_idea` | Persist a product idea, build store URL, 25-video dedup | no |
| `upload_short` | Upload `.mp4` to YouTube Shorts, update record | YouTube OAuth |
| `sync_youtube_stats` | Refresh views/likes/comments per uploaded record | YouTube OAuth |
| `get_channel_stats` | Channel subscribers/views/video count | YouTube OAuth |
| `sync_bio_page` | Upsert `products.json` in bio repo, commit, push | `BIO_REPO_DIR` |

All tools validate input with `zod` and return a JSON payload in the text
content on success. On failure they return `isError: true` with an actionable
`Error: ...` message (no stack traces, no secret values).

## 6. Scheduling example (owned by Hermes, not this repo)

Hermes cron jobs can call the tools on a schedule, e.g.:

- 09:00 daily — `get_next_category` → generate idea → `record_idea`
- after rendering — `upload_short` → `sync_bio_page`
- 22:00 daily — `sync_youtube_stats` → `get_channel_stats`

Keep the scheduling in Hermes; this repo stays a pure stdio MCP server.

## 7. Safety

- `.env` stays on the host; never paste secret values into Telegram or logs.
- Use `approvals.mode` `smart` or `manual`. Do not enable yolo mode.
- The server reads `project.config.json` and `.env` from
  `OPEN_VIDEO_HARNESS_ROOT` (defaults to the repo root), so it works regardless
  of the directory Hermes launches it from.
