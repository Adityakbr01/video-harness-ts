# Native Hermes Scheduling Examples

Schedules are owned **exclusively by Hermes Agent** (`hermes cron`) — never by
`node-cron` or a daemon inside `open-video-harness`.

All commands below match verified **Hermes Agent v0.20.0** CLI syntax. Replace
`/abs/path/to/open-video-harness` with your checkout path and adjust delivery
targets (`local`, `telegram`, or `telegram:<chat_id>`).

> **Safety note:** Do **not** enable unattended public publishing. Schedule only
> research, stats sync, reconciliation checks, and critic eligibility reviews.

## 1. Daily idea & prompt generation (09:00)

```bash
hermes cron create "0 9 * * *" \
  --name "ovh-daily-idea" \
  --skill shorts-affiliate \
  --workdir /abs/path/to/open-video-harness \
  --deliver telegram \
  "Call get_next_category, research one non-duplicate product matching the category and avoiding avoidTerms, verify with check_duplicate, call record_idea, and send me the short code, store URL, bio CTA, and a 9:16 12-second video prompt."
```

## 2. Daily YouTube stats sync (22:00)

```bash
hermes cron create "0 22 * * *" \
  --name "ovh-daily-stats" \
  --skill shorts-affiliate \
  --workdir /abs/path/to/open-video-harness \
  --deliver telegram \
  "Call sync_youtube_stats, then get_channel_stats, then get_pending_operations. Summarize total views, likes, unavailable stats, and any pending/failed records."
```

## 3. Weekly critic eligibility check (Sundays 10:00)

```bash
hermes cron create "0 10 * * 0" \
  --name "ovh-weekly-critic" \
  --skill shorts-affiliate \
  --workdir /abs/path/to/open-video-harness \
  --deliver telegram \
  "Call get_critic_eligibility. If anyEligible is false, report the blockers and make no playbook changes. If eligible, propose small evidence-backed adjustments for my approval."
```

## Managing jobs

```bash
hermes cron list
hermes cron status
hermes cron pause ovh-daily-idea
hermes cron resume ovh-daily-idea
hermes cron remove ovh-daily-idea
```
