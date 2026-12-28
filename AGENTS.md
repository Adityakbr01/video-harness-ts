# Repository Guidance (`open-video-harness`)

- **GUI-first for non-technical users:** Always prioritize browser-based workflows and minimal CLI. Never force non-technical users to manually edit `.env`, YAML, or JSON files when a browser flow can handle it.
- **Lowest RAM on 1 GB / 1 CPU VPS:** Avoid always-running extra web servers, background daemons, or duplicate dashboards. Prefer the official built-in **Hermes Web Dashboard (`:9119`)** for daily management and **on-demand, auto-closing tools (`npm run env-gui`, `0 MB` idle RAM, no extra firewall port)** for infrequent tasks.
- **Hermes Agent is the actual bot:** Do not build competing Telegram polling bots, LLM routers, or cron daemons in `src/`.
- **Strict security:** Never commit, print, or echo `.env` values. Keep `data/DASHBOARD_ACCESS.txt` (`chmod 600`) gitignored and documented clearly.
- **Keep `README.md` slim:** Put detailed step-by-step guides (with screenshots) in focused files under `docs/` and link to them from `README.md`.
- **Keep `tsc` low-RAM:** Keep the minimal `YouTubeClient` interface in `src/modules/youtube/client.ts` (never import `googleapis`'s full `.d.ts` graph in `src/`).
