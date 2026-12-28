# Architecture

`open-video-harness` is a **strict TypeScript deterministic MCP tool layer** for
the official **Hermes Agent (Nous Research)**. It is intentionally **not** a
standalone bot, cron daemon, or LLM router.

## Ownership Boundaries

| Layer | Owner |
| --- | --- |
| Telegram gateway, attachments, user chat | Hermes Agent (`hermes gateway`) |
| LLM reasoning, research, prompt writing | Hermes Agent |
| Multi-key pooling & cross-provider fallback | Hermes Agent (`hermes auth add`, `hermes fallback add`) |
| Scheduling & job delivery | Hermes Agent (`hermes cron`) |
| Long-term memory & playbook iteration | Hermes Agent memory + `shorts-affiliate` skill |
| Config & env validation (fail-fast Zod) | `open-video-harness` (`src/config/`) |
| Weighted categories, dedup, URL templates | `open-video-harness` (`src/modules/affiliate/`) |
| Atomic storage, lockfile, backups, monotonic IDs | `open-video-harness` (`src/modules/storage/`) |
| Media validation (path/symlink, SHA-256, ffprobe) | `open-video-harness` (`src/modules/youtube/media.ts`) |
| YouTube OAuth2 upload, stats, safety gates | `open-video-harness` (`src/modules/youtube/`) |
| Bio-link JSON upsert & safe Git push | `open-video-harness` (`src/modules/bio-sync/`) |
| 5d/10d/30d critic eligibility guard | `open-video-harness` (`src/modules/critic/`) |

## Data Flow

```mermaid
flowchart LR
  U[User on Telegram / CLI] <--> H[Hermes Agent v0.20+]
  H -->|MCP stdio JSON-RPC| S[node dist/mcp/server.js]
  S --> C[project.config.json + .env]
  S --> D[(data/videos.json + state.json<br/>atomic + lockfile + .bak)]
  S --> M[Media validator + ffprobe]
  S --> Y[YouTube Data API v3]
  S --> G[Bio-link Git Repo<br/>products.json]
```

## Video Lifecycle State Machine

```mermaid
stateDiagram-v2
  [*] --> idea
  idea --> media_validated
  idea --> upload_in_progress
  media_validated --> upload_in_progress
  upload_in_progress --> uploaded
  upload_in_progress --> upload_outcome_unknown
  upload_in_progress --> failed
  upload_outcome_unknown --> uploaded
  upload_outcome_unknown --> published
  upload_outcome_unknown --> failed
  uploaded --> bio_pending
  uploaded --> published
  bio_pending --> published
  bio_pending --> failed
  failed --> idea
  failed --> bio_pending
  published --> archived
```

## Low-RAM Design

- Compiled ahead-of-time with `tsc` to `dist/` (no `ts-node`/`tsx` in production).
- Minimal local `YouTubeClient` interface in `src/modules/youtube/client.ts` avoids parsing `googleapis`'s 200+ MB `.d.ts` graph during `tsc` (prevents OOM on 950 MB–1 GB RAM VPS hosts and natively types `containsSyntheticMedia`).
- `googleapis` is lazy-loaded only inside YouTube tools so non-YouTube calls boot fast.
- Video uploads and SHA-256 fingerprinting use Node streams (constant RAM).
- Storage uses local JSON + `fsync` + atomic rename + exclusive lockfile (zero DB daemon).
- Tests use Node's built-in `node:test` runner (zero extra test dependencies).

## Security Model

- All tool inputs are validated with Zod and treated as untrusted.
- `redactSecrets()` scrubs known sensitive env values and `Bearer` tokens from every error.
- `validate_media` resolves symlinks and enforces `media.allowedDirs`.
- `upload_short` enforces `policy.requireExplicitPublicApproval` (default `true`).
- `sync_bio_page` uses argument-array `execFileSync("git", [...])`, refuses conflicts/unrelated staged files, and never force-pushes.
- External web content researched by Hermes must be treated as untrusted data.
