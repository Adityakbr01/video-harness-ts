# Quickstart (under 10 minutes)

`open-video-harness` is the deterministic I/O layer for your Hermes Agent:
it stores video records, builds store URLs, uploads YouTube Shorts, syncs
stats, and pushes your static bio-link page. Hermes Agent does the reasoning,
scheduling, Telegram and memory.

## 0. Requirements

- Node.js 22+ (**Node.js 24 LTS** recommended; Node 20 reached EOL Apr 2026)
- Git, `curl`, `jq`, `tar`, and `ffmpeg`/`ffprobe` (`setup.sh` installs missing deps on both Ubuntu `apt` and Oracle Linux `dnf`; Hermes v1.1+ also bundles `ffmpeg`)
- Official Hermes Agent (`./setup.sh --with-hermes` installs it automatically if missing)
- A Google Cloud project with YouTube Data API v3 enabled (for uploads)
- Optional: a git repo for your static bio-link page (GitHub Pages etc.)

## 1. Install

```bash
git clone <your-fork-url> open-video-harness
cd open-video-harness
chmod +x setup.sh
./setup.sh
```

Or manually:

```bash
npm install
npm run typecheck
npm run build
```

`setup.sh` installs Node/git/ffmpeg if missing, installs dependencies,
typechecks, builds `dist/`, and prepares `data/` and `project.config.json`.

## 2. Configure your channel

```bash
cp project.config.example.json project.config.json
```

Edit `project.config.json`:

| Field | What it means |
| --- | --- |
| `channel.name`, `handle`, `niche` | Your YouTube channel identity |
| `channel.bioUrl` | URL of your public bio-link page |
| `channel.bioCtaTemplate` | CTA shown in every Short. Use `{{id}}` (video code) and/or `{{handle}}`. |
| `channel.disclosure` | Affiliate disclosure appended to descriptions |
| `defaults.tags` | Base hashtags/tags |
| `defaults.privacyStatus` | `public`, `unlisted` or `private` |
| `defaults.includeAffiliateLinkInDescription` | Include the link in the description too |
| `categories` | Weighted categories. `weight` controls rotation; `stores` lists allowed stores; `querySuffix` adds words to the search query. |
| `stores` | Store URL templates using `{{query}}` and/or `{{slug}}` |

**Shorts links are not clickable.** Keep the CTA pointing at your channel bio
with a per-video code, e.g.
`"Full link is in my channel bio — look for {{id}}"`.

Validate any time with:

```bash
npm run doctor
```

## 3. Configure secrets (Browser GUI Recommended)

Prefer the browser over editing files manually — see [ENV_MANAGEMENT.md](ENV_MANAGEMENT.md):
- **Single keys / edits:** Open **Hermes Dashboard** (`http://<VPS_IP>:9119`) → **Keys/Env** tab.
- **Bulk `.env` drag & drop or multi-key provider picker:** Run `npm run env-gui` (zero extra firewall port, auto-closes to `0 MB` idle RAM).
- **Power-user CLI fallback:** `cp .env.example .env` or `npm run import:env -- ~/keys.env`.

Fill in `YT_CLIENT_ID`, `YT_CLIENT_SECRET`, `YT_REFRESH_TOKEN`,
and `BIO_REPO_DIR` (absolute path to a local checkout of your bio-link repo).
Leave `BIO_GIT_REMOTE`/`BIO_GIT_BRANCH` at `origin`/`main` unless different.

The LLM key pools (`GROQ_API_KEY_1..4`, `GEMINI_API_KEY_1..4`,
`OPENROUTER_API_KEY_1..4`), Telegram vars and optional `AMAZON_IN_TAG` /
`AMAZON_US_TAG` are optional here — Hermes Agent owns those integrations.

### Minting the YouTube refresh token

1. In Google Cloud Console enable **YouTube Data API v3** and create an
   **OAuth client ID** of type *Desktop app*.
2. Use the [OAuth 2.0 Playground](https://developers.google.com/oauthplayground/):
   set your own client ID/secret in the gear menu, authorize
   `https://www.googleapis.com/auth/youtube` and
   `https://www.googleapis.com/auth/youtube.upload`, then exchange the
   authorization code for tokens.
3. Put the client ID, client secret and refresh token into `.env`.

The refresh token must belong to the Google account that owns the channel.

### Bio-link repo

Point `BIO_REPO_DIR` at a clone that can push to your pages host, e.g.:

```bash
git clone git@github.com:you/your-links.git ~/your-links
```

Then set `BIO_REPO_DIR=/home/you/your-links`. `sync_bio_page` writes
`products.json` in that repo (newest first), commits and pushes. Your page
should render `products.json` (fields: `id`, `code`, `title`, `category`,
`store`, `url`, optional `image`). See `examples/bio-products.json`.

## 4. Connect Hermes Agent

```bash
hermes mcp add open_video_harness --command node \
  --env "OPEN_VIDEO_HARNESS_ROOT=$(pwd)" \
  --args "$(pwd)/dist/mcp/server.js"
hermes mcp test open_video_harness
```

Inside a Hermes session run `/reload-mcp`, then ask it to use
`get_next_category`. Full details in [HERMES_INTEGRATION.md](HERMES_INTEGRATION.md).

Install the skill:

```bash
mkdir -p ~/.hermes/skills
cp -r hermes/skills/shorts-affiliate ~/.hermes/skills/
```

## 5. Smoke test without YouTube

```bash
npm run verify:mcp     # starts dist/mcp/server.js and lists its 7 tools
npm run doctor         # validates config + data + env presence
```

MCP tool calls that work without any credentials:
`get_next_category`, `get_recent_videos`, `record_idea`, `sync_bio_page`
(with `dryRun: true`).

Uploads require `YT_*`; bio push requires `BIO_REPO_DIR`.

## Troubleshooting

- **"Project config not found"** — copy `project.config.example.json` to
  `project.config.json` in the repo root.
- **"Missing or invalid YouTube environment variables"** — fill `.env`, then
  re-run `hermes mcp test open_video_harness`.
- **`git push failed`** — check the bio repo's remote auth (`git -C "$BIO_REPO_DIR" push`).
- **No tools in Hermes** — run `/reload-mcp`; verify `mcp_servers:` is top-level
  in `~/.hermes/config.yaml`.
- **Dashboard unreachable on VPS IP** — follow the step-by-step screenshot guide in [ORACLE_CLOUD_SETUP.md](ORACLE_CLOUD_SETUP.md).
- **Dashboard login / auth error on `0.0.0.0`** — see [DASHBOARD_LOGIN.md](DASHBOARD_LOGIN.md) (reset with `hermes dashboard password` + restart service).
- **`hermes webapp` fails with missing `dist-webapp`** — use the prebuilt
  `hermes dashboard --skip-build` bundle on low-RAM VPS hosts (`setup.sh` does this automatically).
- **Windows CRLF errors in `setup.sh`** — repo includes `.gitattributes` enforcing
  LF on `*.sh`; if copied manually, run `sed -i 's/\r$//' setup.sh`.
