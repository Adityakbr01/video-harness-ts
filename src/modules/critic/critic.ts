/**
 * Deterministic 5-day / 10-day / 30-day critic safety guard.
 *
 * Enforces observation windows, minimum evidence thresholds, and cooldown
 * periods before autonomous playbook or category-weight edits are allowed.
 */
import type { ProjectConfig } from "../../config/project";
import type { HarnessState, VideoRecord } from "../storage/videos";

export interface CriticWindowStatus {
  windowDays: number;
  eligible: boolean;
  uploadedInWindow: number;
  syncedInWindow: number;
  oldestUploadedDaysAgo: number | null;
  blockers: string[];
  categorySummary: Array<{
    categoryId: string;
    videos: number;
    synced: number;
    totalViews: number;
    totalLikes: number;
    avgViews: number;
  }>;
}

export interface CriticEligibilityResult {
  checkedAt: string;
  anyEligible: boolean;
  cooldownActive: boolean;
  cooldownRemainingHours: number;
  lastCriticChangeAt?: string;
  totalUploaded: number;
  totalSynced: number;
  windows: CriticWindowStatus[];
  note: string;
}

const UPLOADED_STATUSES = new Set(["uploaded", "bio_pending", "published"]);

export function evaluateCriticEligibility(
  config: ProjectConfig,
  videos: VideoRecord[],
  state: HarnessState,
  now: Date = new Date()
): CriticEligibilityResult {
  const { windowsDays, minUploadedVideos, minSyncedVideos, cooldownHours } = config.critic;
  const nowMs = now.getTime();

  let cooldownRemainingHours = 0;
  let cooldownActive = false;
  if (state.lastCriticChangeAt && cooldownHours > 0) {
    const elapsedHours = (nowMs - Date.parse(state.lastCriticChangeAt)) / 3_600_000;
    if (Number.isFinite(elapsedHours) && elapsedHours < cooldownHours) {
      cooldownActive = true;
      cooldownRemainingHours = Math.ceil(cooldownHours - elapsedHours);
    }
  }

  const uploaded = videos.filter((v) => UPLOADED_STATUSES.has(v.status) && v.uploadedAt);
  const synced = uploaded.filter((v) => Boolean(v.lastSyncedAt) && !v.statsUnavailable);

  const windows: CriticWindowStatus[] = [...windowsDays]
    .sort((a, b) => a - b)
    .map((days) => {
      const cutoffMs = nowMs - days * 86_400_000;
      const inWindow = uploaded.filter((v) => {
        const ts = Date.parse(v.uploadedAt as string);
        return Number.isFinite(ts) && ts >= cutoffMs;
      });
      const syncedInWindow = inWindow.filter((v) => Boolean(v.lastSyncedAt) && !v.statsUnavailable);

      let oldestDays: number | null = null;
      if (uploaded.length > 0) {
        const oldestTs = Math.min(
          ...uploaded
            .map((v) => Date.parse(v.uploadedAt as string))
            .filter((t) => Number.isFinite(t))
        );
        if (Number.isFinite(oldestTs)) {
          oldestDays = Math.floor((nowMs - oldestTs) / 86_400_000);
        }
      }

      const blockers: string[] = [];
      if (oldestDays === null || oldestDays < days) {
        blockers.push(
          `Observation window incomplete: oldest upload is ${oldestDays ?? 0}d ago (need >= ${days}d).`
        );
      }
      if (inWindow.length < minUploadedVideos) {
        blockers.push(
          `Insufficient uploads in ${days}d window: ${inWindow.length}/${minUploadedVideos}.`
        );
      }
      if (syncedInWindow.length < minSyncedVideos) {
        blockers.push(
          `Insufficient synced stats in ${days}d window: ${syncedInWindow.length}/${minSyncedVideos}.`
        );
      }
      if (cooldownActive) {
        blockers.push(
          `Critic cooldown active: ${cooldownRemainingHours}h remaining since last strategy change.`
        );
      }

      const byCat = new Map<
        string,
        { videos: number; synced: number; totalViews: number; totalLikes: number }
      >();
      for (const v of inWindow) {
        const entry = byCat.get(v.categoryId) ?? {
          videos: 0,
          synced: 0,
          totalViews: 0,
          totalLikes: 0,
        };
        entry.videos++;
        if (v.lastSyncedAt && !v.statsUnavailable) {
          entry.synced++;
          entry.totalViews += v.views;
          entry.totalLikes += v.likes;
        }
        byCat.set(v.categoryId, entry);
      }

      const categorySummary = [...byCat.entries()].map(([categoryId, s]) => ({
        categoryId,
        ...s,
        avgViews: s.synced > 0 ? Math.round(s.totalViews / s.synced) : 0,
      }));

      return {
        windowDays: days,
        eligible: blockers.length === 0,
        uploadedInWindow: inWindow.length,
        syncedInWindow: syncedInWindow.length,
        oldestUploadedDaysAgo: oldestDays,
        blockers,
        categorySummary,
      };
    });

  const anyEligible = windows.some((w) => w.eligible);
  return {
    checkedAt: now.toISOString(),
    anyEligible,
    cooldownActive,
    cooldownRemainingHours,
    ...(state.lastCriticChangeAt ? { lastCriticChangeAt: state.lastCriticChangeAt } : {}),
    totalUploaded: uploaded.length,
    totalSynced: synced.length,
    windows,
    note: anyEligible
      ? "At least one critic window is eligible. Propose small, evidence-backed edits; never infer revenue from views alone."
      : "CRITIC_GUARD_BLOCKED: Wait for observation window, upload/sync thresholds, and cooldown before changing playbooks or weights.",
  };
}
