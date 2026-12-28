# open-video-harness

A generic, **MIT-licensed** short-form affiliate video automation kit in strict
TypeScript. It is the deterministic I/O layer for **Hermes Agent (Nous Research)**:
YouTube Shorts uploads, channel/video stats sync, store URL building, 25-video
dedup, and static bio-link page sync.

Fork it, edit `project.config.json` and `.env`, connect it to your own Hermes
Agent, and run automated YouTube Shorts + affiliate workflows without touching
source code.

## What lives where

- **Hermes Agent owns:** LLM reasoning and multi-provider routing, Telegram
  gateway, cron scheduling, persistent memory, and self-improving playbooks.
- **This repo owns only deterministic I/O:**
  1. Config & env validation with `zod` (fail fast, actionable messages)
  2. Atomic persistence in `data/videos.json`
  3. Template-based store URL builders (no hardcoded affiliate networks)
  4. YouTube Data API v3 upload, channel stats, video stats sync
  5. Static bio-link page sync (`products.json` + `git push`)
  6. A stdio MCP server: `dist/mcp/server.js` with 7 typed tools

```mermaid
flowchart LR
  H[Hermes Agent<br/>LLM · Telegram · cron · memory] -->|MCP stdio| S[dist/mcp/server.js]
  S --> V[(data/videos.json)]
  S --> Y[YouTube Data API v3]
  S --> G[Bio-link git repo]
  C[project.config.json] --> S
  E[.env] --> S
```

## Tools

| Tool | Description |
| --- | --- |
| `get_next_category` | Weighted category + store pick, recent 25 names, sample URL |
| `get_recent_videos` | Newest records from `data/videos.json` |
| `record_idea` | Persist a product idea, build URL, enforce 25-video dedup |
| `upload_short` | Upload a vertical clip to YouTube Shorts |
| `sync_youtube_stats` | Sync views/likes/comments into records |
| `get_channel_stats` | Subscribers, total views, video count |
| `sync_bio_page` | Upsert `products.json`, commit, push |

## Install

```bash
git clone <your-fork-url> open-video-harness
cd open-video-harness
chmod +x setup.sh
./setup.sh
```

Then:

```bash
cp project.config.example.json project.config.json   # edit for your channel
cp .env.example .env                                 # fill in your keys
npm run doctor                                       # validate everything
npm run verify:mcp                                   # smoke-test the MCP server
```

## Connect Hermes Agent

```bash
hermes mcp add open_video_harness --command node \
  --args "$(pwd)/dist/mcp/server.js"
hermes mcp test open_video_harness
```

In a Hermes session: `/reload-mcp`. Install the skill:

```bash
mkdir -p ~/.hermes/skills
cp -r hermes/skills/shorts-affiliate ~/.hermes/skills/
```

Full guide: [docs/QUICKSTART.md](docs/QUICKSTART.md) and
[docs/HERMES_INTEGRATION.md](docs/HERMES_INTEGRATION.md).

## YouTube Shorts CTA rule

Links in Shorts descriptions and comments are **not clickable**. Every upload
therefore includes a bio CTA built from `channel.bioCtaTemplate` using the video
code (`{{id}}`), e.g.:

> Full link is in my channel bio — look for V12

The bio page (`products.json`, synced by `sync_bio_page`) shows the matching
`code` and link.

## Customize

- `project.config.json` — channel, niche, disclosure, CTA template, weighted
  categories, store URL templates. See [docs/CUSTOM_AFFILIATE.md](docs/CUSTOM_AFFILIATE.md).
- `.env` — YouTube OAuth and bio repo path. Never commit it.
- `hermes/SOUL.md.example` — brand persona template.
- `examples/` — optional presets (e.g. `cartworth-earnkaro.config.json`), never
  imported by `src/`.

## Project layout

```
project.config.example.json   channel + store config template
examples/                     optional presets
hermes/                       SOUL template, config snippet, skill
src/config/                   zod env + project schemas
src/modules/storage/          atomic data/videos.json persistence
src/modules/affiliate/        URL builder, weighted picker, 25-video dedup
src/modules/youtube/          OAuth2 upload, channel + video stats
src/modules/bio-sync/         products.json + git push
src/mcp/server.ts             stdio MCP server
docs/                         quickstart, Hermes integration, custom stores
setup.sh                      one-command VPS bootstrap
```

## Scripts

```bash
npm run typecheck    # tsc --noEmit
npm run build        # tsc -> dist/
npm run doctor       # validate config, data and env presence
npm run verify:mcp   # start dist/mcp/server.js over stdio and list tools (dev)
npm run mcp          # run the MCP server directly
```

## License

MIT — see [LICENSE](LICENSE).
