# Repository Guidance (`open-video-harness`)

- **Telegram-first (Permanent):** Daily control, chat, ideation, MP4 intake, approvals, analytics, and cron delivery run 100% through **official Hermes Agent Telegram Gateway** (`hermes-gateway.service`). Do **NOT** install or enable an always-on Web Dashboard, `env-gui` web helper, or open HTTP ports (e.g. `9119`, `9122`).
- **Lowest RAM on 1 GB / 1 CPU VPS:** Keep only the Hermes Gateway (`hermes-gateway.service`) and its `open_video_harness` MCP stdio tool server running.
- **Non-technical friendly:** Write clear, step-by-step guides with zero jargon in `docs/` and keep `README.md` slim with links.
- **Hermes Agent is the actual bot:** Do not build competing Telegram polling bots, LLM routers, or cron daemons in `src/`.
- **Strict security:** Never commit, print, or echo `.env` values. Always require `TELEGRAM_ALLOWED_USERS` and `TELEGRAM_HOME_CHANNEL`.
- **Keep `tsc` low-RAM:** Keep the minimal `YouTubeClient` interface in `src/modules/youtube/client.ts` (never import `googleapis`'s full `.d.ts` graph in `src/`).
