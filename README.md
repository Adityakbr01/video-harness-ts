# video-harness (TypeScript)

Automated EarnKaro + YouTube Shorts affiliate workflow for **CartWorth (`@cartworthdaily`)**, designed for low-RAM Ubuntu VPS deployments (Oracle Cloud Free Tier / 1 GB+ RAM) with PM2.

## Features
- **Strict TypeScript (`tsc` -> `dist/index.js`)** — zero runtime compiler bloat.
- **Fail-Fast Env Validation (`zod`)** — immediately flags missing API keys on startup.
- **Weighted EarnKaro Category Rotation** — prioritizes higher-commission categories (Fashion/Footwear on Myntra & Ajio) while rotating Home, Desk, and compact Gadgets.
- **25-Video Deduplication** — avoids repeating recent products.
- **Automated YouTube Shorts Upload & Stats Sync** — uploads via YouTube Data API v3, attaches EarnKaro links + affiliate disclosure + `#ID` bio CTA.
- **Automated GitHub Pages Bio-Link Sync** — prepends new products to `products.json` and pushes to your bio-link repository.
- **5d / 10d / 30d Critic Guard** — prevents premature `PLAYBOOK.md` modifications until enough videos and time have elapsed.
- **Atomic Storage** — prevents `data/videos.json` corruption on unexpected VPS restarts.

## Quick Start (VPS)
```bash
git clone <your-private-repo-url> ~/video-harness
cd ~/video-harness
chmod +x setup.sh
./setup.sh
```
Edit `.env` with your credentials, then run `./setup.sh` again to build and launch under PM2.

## Telegram Commands
- `/now` — Generate 1 weighted EarnKaro product idea + Clip 1 & Clip 2 Gemini prompts.
- `/yt` — Check YouTube channel stats (`@cartworthdaily`).
- `/sync` — Sync latest views/likes for tracked videos and run critic check.
- `/help` — Show available commands.
- **Send Video (.mp4)** — Upload to YouTube Shorts (put your EarnKaro link in the caption to auto-attach & sync bio page).

See `docs/` for architecture, EarnKaro strategy, and full VPS restore steps.
