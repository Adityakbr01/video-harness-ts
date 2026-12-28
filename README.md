# open-video-harness

Generic, **MIT-licensed** short-form affiliate video automation kit written in
**strict TypeScript** as the deterministic **MCP tool layer** for the official
**Hermes Agent (Nous Research)**.

- **Hermes Agent is the actual bot:** Telegram chat, media intake, product research, prompts, multi-key pooling, provider fallback, cron scheduling, memory, and the built-in Web Dashboard (`http://<VPS_IP>:9119`).
- **`open-video-harness` is strictly deterministic I/O:** 15 typed MCP tools over stdio (`dist/mcp/server.js`) — no standalone bot, no cron daemon, no LLM router, no duplicate GUI, and no hardcoded brands.

```mermaid
flowchart LR
  H[Hermes Agent<br/>LLM · Telegram · cron · Dashboard] -->|MCP stdio| S[dist/mcp/server.js]
  S --> V[(data/videos.json + state.json)]
  S --> Y[YouTube Data API v3]
  S --> G[Bio-link Git repo]
  C[project.config.json] --> S
  E[.env / ~/.hermes/.env] --> S
```

## 1-Command Setup (Ubuntu `apt` & Oracle Linux `dnf`)

```bash
git clone <your-fork-url> ~/open-video-harness && cd ~/open-video-harness && chmod +x setup.sh && ./setup.sh --with-hermes --start-dashboard
```

Already cloned? Re-run safely (idempotent — preserves `.env`, `project.config.json`, and existing dashboard password):

```bash
cd ~/open-video-harness && git pull && chmod +x setup.sh && ./setup.sh --with-hermes --start-dashboard
```

## Documentation (Pick What You Need)

| Guide | What It Covers |
| --- | --- |
| [docs/QUICKSTART.md](docs/QUICKSTART.md) | Requirements, config, YouTube OAuth refresh token, bio repo, troubleshooting |
| [docs/ORACLE_CLOUD_SETUP.md](docs/ORACLE_CLOUD_SETUP.md) | **Step-by-step screenshots** to open port `9119` on Oracle Cloud |
| [docs/DASHBOARD_LOGIN.md](docs/DASHBOARD_LOGIN.md) | Finding/resetting Dashboard login, why no `admin`/`admin`, login troubleshooting, HTTPS |
| [docs/ENV_MANAGEMENT.md](docs/ENV_MANAGEMENT.md) | Managing all `.env` keys in GUI + 1-click import, export, and sync |
| [docs/HERMES_INTEGRATION.md](docs/HERMES_INTEGRATION.md) | MCP registration, `config.yaml`, 15 tools, skills, Telegram media dirs |
| [docs/CUSTOM_AFFILIATE.md](docs/CUSTOM_AFFILIATE.md) | Store URL templates, weighted categories, bio-link JSON schema |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Module design, lifecycle state machine, low-RAM VPS optimizations |
| [docs/MIGRATION_AND_RECOVERY.md](docs/MIGRATION_AND_RECOVERY.md) | Legacy read-only import, backup/restore, pending recovery, cutover/rollback |
| [hermes/cron.examples.md](hermes/cron.examples.md) | Native `hermes cron create` scheduling examples |

## Safety Defaults

- Default upload privacy is **`private`**; public uploads require `confirmPublicUpload: true` (`APPROVAL_REQUIRED`).
- YouTube Shorts description/comment links are **not clickable** — uploads automatically append a `#{{id}}` bio-code CTA and disclosure.
- Secrets are redacted from errors; `.env` and `project.config.json` are gitignored.
- Playbook/weight changes are gated by deterministic 5d/10d/30d critic guards.

## Common Scripts

```bash
npm run setup        # Interactive config & key wizard
npm run doctor       # Validate config, data, ffprobe, and env presence
npm test             # Run unit & integration test suite
npm run verify:mcp   # Smoke-test MCP stdio handshake and all 15 tools
```

## License

MIT — see [LICENSE](LICENSE).
