# open-video-harness

Generic, **MIT-licensed**, **Telegram-first** short-form affiliate video automation
kit written in **strict TypeScript** and powered by the official **Hermes Agent
(Nous Research)**.

- **100% Telegram-controlled (No open web ports):** Chat, product research, video prompts, MP4 intake, approvals, analytics, memory, and cron schedules all run on **Telegram** via `hermes-gateway.service`.
- **Built for 1 GB / 1 CPU VPS hosts:** No always-on Web Dashboard, no duplicate bot, no cron daemon, no LLM router, no HTTP ports opened on the internet.
- **`open-video-harness` is strictly deterministic I/O:** 17 typed MCP tools over stdio (`dist/mcp/server.js`) — including full zero-leak CRUD for API keys, categories, stores, and settings — zero hardcoded brands or networks.

```mermaid
flowchart LR
  Phone[You on Telegram] <--> GW[Hermes Agent Gateway<br/>Memory · Skills · Cron · Fallback]
  GW -->|MCP stdio| MCP[open-video-harness<br/>17 deterministic tools]
  MCP --> V[(data/videos.json + state.json)]
  MCP --> Y[YouTube Data API v3]
  MCP --> G[Bio-link Git repo]
```

## 1-Command Fresh VPS Setup (Ubuntu `apt` & Oracle Linux `dnf`)

Even on a **minimal fresh VPS** (auto-installs `git` if missing):

```bash
(command -v git >/dev/null || (command -v apt-get >/dev/null && sudo apt-get update && sudo apt-get install -y git) || sudo dnf install -y git) && git clone https://github.com/Adityakbr01/video-harness-ts.git ~/open-video-harness && cd ~/open-video-harness && chmod +x setup.sh && ./setup.sh --with-hermes
```

Already cloned? Update safely (idempotent — preserves `.env`, `project.config.json`, and `data/videos.json`):

```bash
cd ~/open-video-harness && git pull && chmod +x setup.sh && ./setup.sh --with-hermes
```

## Step-by-Step Documentation

| Guide | What It Covers |
| --- | --- |
| [docs/FRESH_VPS_TELEGRAM_SETUP.md](docs/FRESH_VPS_TELEGRAM_SETUP.md) | **Start here (Non-technical):** `@BotFather`, User ID, fresh VPS 1-command setup, zero firewall ports |
| [docs/TELEGRAM_COMMANDS.md](docs/TELEGRAM_COMMANDS.md) | **Complete Telegram cheat sheet:** All built-in commands, natural-language prompts, MP4 upload, cron |
| [docs/ENV_MANAGEMENT.md](docs/ENV_MANAGEMENT.md) | Adding/rotating API keys safely (`npm run setup`, `npm run import:env`) + 4-key rotation |
| [docs/HERMES_INTEGRATION.md](docs/HERMES_INTEGRATION.md) | MCP registration, `config.yaml`, 17 tools, skills, Telegram media cache paths |
| [docs/CUSTOM_AFFILIATE.md](docs/CUSTOM_AFFILIATE.md) | Custom stores, URL templates, weighted categories, bio-link JSON schema |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Module design, lifecycle state machine, low-RAM optimizations |
| [docs/MIGRATION_AND_RECOVERY.md](docs/MIGRATION_AND_RECOVERY.md) | Legacy import, backup/restore, pending recovery, cutover & rollback |
| [hermes/cron.examples.md](hermes/cron.examples.md) | Native `hermes cron create` scheduling examples |

## Safety Defaults

- **No open web ports** (Telegram polling only; SSH is the only inbound port needed).
- **`TELEGRAM_ALLOWED_USERS`** locks the bot strictly to your Telegram account.
- Default upload privacy is **`private`**; public uploads require explicit confirmation (`APPROVAL_REQUIRED`).
- YouTube Shorts links in descriptions/comments are **not clickable** — every Short gets a `#{{id}}` bio-code CTA + disclosure.
- Playbook/weight changes are gated by deterministic 5d/10d/30d critic guards.

## License

MIT — see [LICENSE](LICENSE).
