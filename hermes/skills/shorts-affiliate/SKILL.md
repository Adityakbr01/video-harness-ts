---
name: shorts-affiliate
description: Produce, upload and track affiliate YouTube Shorts using the open-video-harness MCP tools. Use when asked to create a Short, pick the next product, upload a rendered clip, sync stats, or update the bio-link page.
---

# Shorts Affiliate Workflow

The `open_video_harness` MCP server does deterministic I/O. You (Hermes) do the
creative reasoning, rendering, scheduling and messaging.

## Procedure

1. **Pick a category** — call `get_next_category` (optionally pass
   `excludeCategoryIds`). It returns a weighted category, a store, a suggested
   search query, a sample URL, and the recent 25 product names to avoid.
2. **Choose a product** — invent or research a specific product inside that
   category. Respect `category.avoidTerms`. If you want a different store, use
   one listed in the category.
3. **Write the Short** — 9:16, 10–15 s. One hook in the first 2 seconds, one
   product, clean text overlay. No fake logos, prices or claims.
4. **Record the idea** — call `record_idea` with `productName` (plus optional
   `categoryId`, `storeId`, `searchQuery`, `notes`, `affiliateLink`). It returns
   the video code (e.g. `V12`), the store URL and the bio CTA. It rejects
   duplicates within the last 25 videos.
5. **Render the clip** on your side (ffmpeg, a video model, etc.) and note the
   absolute path of the `.mp4`.
6. **Upload** — call `upload_short` with `filePath`, `recordId`, optional
   `title`, `description`, `tags`, `privacyStatus`. The tool appends the bio CTA
   (with the code) and the affiliate disclosure from `project.config.json`.
7. **Sync the bio page** — call `sync_bio_page` with the same `recordId` so the
   public bio page lists that code and link. Use `dryRun: true` to validate.
8. **Track** — later call `sync_youtube_stats` (optionally with `recordIds`) and
   `get_channel_stats`. Report the numbers to the user.
9. **Review** — inspect `get_recent_videos` to see what was made and uploaded.
   Update your playbooks with what performed well.

## Pitfalls

- **Shorts links are not clickable.** Never rely on a URL in the description or
  comment. Always use the video code + "link in channel bio" CTA.
- Do not upload the same record twice: `upload_short` refuses a record that
  already has a `youtubeId`. Create a new idea instead.
- Do not repeat products from the last 25 records; `record_idea` will error.
- All config (channel, categories, stores, disclosure, CTA) is in
  `project.config.json`. Do not ask the user to edit source code.
- YouTube OAuth and the bio repo are configured in `.env`. If a tool reports a
  missing env var, tell the user which keys to set; never print secret values.
- Do not run `ts-node`/`tsx`; use `node dist/mcp/server.js` only.
- Do not stop or modify any unrelated legacy processes on the host.

## Verification

- After `upload_short`: confirm the returned `youtubeUrl` and that the record
  status became `uploaded` (visible in `get_recent_videos`).
- After `sync_bio_page`: check the result has `pushed: true` (or `dryRun` info).
- After `sync_youtube_stats`: the result reports `synced` counts and `notFound`.
- If the MCP server misbehaves: run `node dist/cli/doctor.js` in the repo and
  share its output with the user; `/reload-mcp` in Hermes reloads the tools.
