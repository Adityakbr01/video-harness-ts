# Official Documentation Research Evidence

> Checked: 2026-12-28 (sanitized — zero secrets).

## 1. Hermes Agent (Nous Research)

- **Live VPS verified version (Oracle Linux 9.7, 950 MiB RAM):** `Hermes Agent v1.1.2 (2026.9.24)` (Python `3.14.9`, `uv 0.13.5`, bundled `ffmpeg`, `libatomic` auto-installed).
- **Dashboard & Webapp (verified on v1.1.2):**
  - `hermes dashboard` is prebuilt (`hermes_cli/web_dist`, port `9119`) and supports `--skip-build` + `hermes dashboard password --username <user> --password-stdin` (scrypt hash in `config.yaml`).
  - `hermes dashboard` prints a deprecation notice in favor of `hermes webapp` (port `9120`), which requires building `apps/desktop/dist-webapp`.
  - Unauthenticated `0.0.0.0` binds are blocked (`--insecure` is a no-op); `/api/env` returns `401` when locked.
  - Built-in env API routes (`GET/PUT/DELETE /api/env`, `POST /api/env/reveal`) surface all custom keys in `~/.hermes/.env` (`custom: true`).
- **Local dev installed version verified:** `Hermes Agent v0.20.0 (2026.8.3)` (Python 3.11.15).
- **MCP registration CLI (verified via `hermes mcp add --help`):**
  - `hermes mcp add <name> --command node --env KEY=VALUE --args <path>` (`--args` must be the last option).
  - `hermes mcp test <name>` verifies connection and tool discovery.
  - `/reload-mcp` reloads tools in an active session.
  - Top-level `mcp_servers:` key in `~/.hermes/config.yaml` (never `mcp: servers:`).
- **Skills format (verified from local installed `skills/*/SKILL.md`):**
  - YAML frontmatter: `name`, `description`, `version`, `author`, `license`, `metadata.hermes.tags`, `prerequisites.commands`.
  - Installed under `~/.hermes/skills/<skill-name>/SKILL.md` (or profile-scoped `~/.hermes/profiles/<profile>/skills/`).
- **Safe approval modes:** `approvals.mode: smart` or `manual` (never recommend `--yolo` or `off`).
- **Credential pooling & fallback (verified via `hermes auth --help`, `hermes fallback --help`):**
  - Same-provider pooling via `hermes auth add <provider>`.
  - Cross-provider failover via `hermes fallback add` / `fallback_providers:` list in `config.yaml`.
- **Native cron (verified via `hermes cron create --help`):**
  - Supports `--name`, `--deliver`, `--skill`, `--workdir`, `--model`, `--provider`, `--repeat`, `--monitor-script`, `--monitor-url`, `--no-agent`.
- **Telegram media cache (verified in upstream `gateway/platforms/base.py`):**
  - Inbound videos: `get_hermes_dir("cache/videos", "video_cache")`.
  - Inbound documents: `get_hermes_dir("cache/documents", "document_cache")`.
- **Isolated profiles (verified via `hermes profile --help`):**
  - Supports `create`, `list`, `use`, `delete`, `show`, `export`, `import`.

## 2. Model Context Protocol SDK

- **Installed:** `@modelcontextprotocol/sdk@1.32.3`, `zod@3.25.76`.
- Uses `McpServer`, `StdioServerTransport`, `server.registerTool(name, { title, description, inputSchema, annotations }, handler)`.
- `stdout` strictly reserved for JSON-RPC; diagnostics written to `stderr`.

## 3. YouTube Data API v3 & Platform Policy

- **Installed client:** `googleapis@144.0.0`.
- **Shorts links policy (Google Support):** Links in Shorts descriptions and comments (including pinned comments) have been **non-clickable** since August 31, 2023. Allowed clickable paths: Channel Profile Links and Related Video links.
- **`videos.insert` quota:** Separate quota bucket (1 unit, default 100 inserts/day per official quota docs).
- **`status.containsSyntheticMedia`:** Boolean field supported by YouTube Data API v3 `videos.insert` / `videos.update` (note: not typed in `googleapis@144.0.0`'s `v3.d.ts`, so set via typed cast when enabled; `videos.list` may not consistently echo it back).

## 4. Node.js Runtime LTS Schedule

- **Node.js 20 (Iron):** **EOL April 30, 2026** — NOT suitable for new deployments.
- **Node.js 22 (Jod):** Maintenance LTS until April 30, 2027.
- **Node.js 24 (Krypton):** Maintenance LTS until April 30, 2028 — selected target for `setup.sh` and CI.
- `package.json` `engines` set to `>=22.0.0`.
