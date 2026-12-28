/** Deterministic idea-selection, status, and reconciliation helpers exposed through MCP tools. */
import { loadProjectConfig, type ProjectConfig } from "../../config/project";
import { hasBioSyncEnv, hasYouTubeEnv, optionalEnvStatus } from "../../config/env";
import { PATHS } from "../../config/paths";
import {
  assertTransition,
  bumpCounter,
  findVideoById,
  loadState,
  loadVideos,
  mutateVideos,
  nextVideoId,
  upsertVideo,
  type VideoRecord,
  type VideoStatus,
} from "../storage/videos";
import { pickCategory } from "./categories";
import { findDuplicateDetailed, recentVideos } from "./dedup";
import { buildStoreUrlDetailed, normalizeAffiliateLink } from "./urlBuilder";
import { renderBioCta } from "../youtube/format";
import { evaluateCriticEligibility, type CriticEligibilityResult } from "../critic/critic";
import { HarnessError } from "../../utils/errors";
import { sanitizeText, slugify } from "../../utils/sanitize";

export interface GetNextCategoryInput {
  excludeCategoryIds?: string[];
  excludeStoreIds?: string[];
  /** Skip the category of the most recent record (defaults to config.defaults.avoidLastCategory). */
  avoidLastCategory?: boolean;
}

export interface NextCategoryResult {
  category: { id: string; label: string; weight: number; querySuffix?: string; avoidTerms: string[] };
  store: { id: string; label: string; urlTemplate: string; linkKind: "search" | "exact" };
  suggestedQuery: string;
  sampleUrl: string;
  nextShortCode: string;
  bioCtaExample: string;
  recentProductNames: string[];
  dedupWindow: number;
  totalVideos: number;
}

export function getProjectStatus() {
  const config = loadProjectConfig();
  const videos = loadVideos();
  const state = loadState();
  const byStatus: Record<string, number> = {};
  for (const v of videos) {
    byStatus[v.status] = (byStatus[v.status] ?? 0) + 1;
  }
  return {
    root: PATHS.root,
    schemaVersion: config.schemaVersion,
    channel: {
      name: config.channel.name,
      handle: config.channel.handle,
      niche: config.channel.niche,
      region: config.channel.region,
      locale: config.channel.locale,
      timezone: config.channel.timezone,
      currency: config.channel.currency,
      shortCodePrefix: config.channel.shortCodePrefix,
      bioUrlConfigured: Boolean(config.channel.bioUrl),
    },
    defaults: {
      privacyStatus: config.defaults.privacyStatus,
      dedupWindow: config.defaults.dedupWindow,
      requireExplicitPublicApproval: config.policy.requireExplicitPublicApproval,
      containsSyntheticMedia: config.defaults.containsSyntheticMedia,
    },
    categoriesCount: config.categories.filter((c) => c.enabled).length,
    storesCount: Object.keys(config.stores).length,
    videos: {
      total: videos.length,
      byStatus,
      nextShortCode: nextVideoId(videos, config.channel.shortCodePrefix, state),
    },
    capabilities: {
      youtubeOAuthConfigured: hasYouTubeEnv(),
      bioRepoConfigured: hasBioSyncEnv(),
      optionalKeyCounts: optionalEnvStatus(),
    },
    critic: {
      windowsDays: config.critic.windowsDays,
      cooldownHours: config.critic.cooldownHours,
      lastCriticChangeAt: state.lastCriticChangeAt ?? null,
    },
  };
}

export function getNextCategory(input: GetNextCategoryInput = {}): NextCategoryResult {
  const config = loadProjectConfig();
  const videos = loadVideos();
  const state = loadState();
  const dedupWindow = config.defaults.dedupWindow;
  const recent = recentVideos(videos, dedupWindow);

  const excludeCategoryIds = new Set<string>(input.excludeCategoryIds ?? []);
  const avoidLast = input.avoidLastCategory ?? config.defaults.avoidLastCategory;
  if (avoidLast && recent.length > 0) {
    const last = recent[recent.length - 1];
    if (last) excludeCategoryIds.add(last.categoryId);
  }

  const picked = pickCategory(config, {
    excludeCategoryIds: [...excludeCategoryIds],
    excludeStoreIds: input.excludeStoreIds ?? [],
  });

  const nextCode = nextVideoId(videos, config.channel.shortCodePrefix, state);
  const bioCtaExample = renderBioCta(config.channel.bioCtaTemplate, {
    id: nextCode,
    handle: config.channel.handle,
    channelName: config.channel.name,
    bioUrl: config.channel.bioUrl,
  });

  return {
    category: {
      id: picked.category.id,
      label: picked.category.label,
      weight: picked.category.weight,
      ...(picked.category.querySuffix ? { querySuffix: picked.category.querySuffix } : {}),
      avoidTerms: picked.category.avoidTerms,
    },
    store: {
      id: picked.storeId,
      label: picked.store.label,
      urlTemplate: picked.store.urlTemplate,
      linkKind: picked.store.linkKind,
    },
    suggestedQuery: picked.suggestedQuery,
    sampleUrl: picked.sampleUrl,
    nextShortCode: nextCode,
    bioCtaExample,
    recentProductNames: recent.map((v) => `${v.id}: ${v.productName}`),
    dedupWindow,
    totalVideos: videos.length,
  };
}

export interface CheckDuplicateInput {
  productName: string;
  productId?: string;
  productUrl?: string;
}

export function checkDuplicate(input: CheckDuplicateInput) {
  const config = loadProjectConfig();
  const videos = loadVideos();
  const dedupWindow = config.defaults.dedupWindow;
  const recent = recentVideos(videos, dedupWindow);
  const match = findDuplicateDetailed(input, recent);
  return {
    duplicate: Boolean(match),
    checkedAgainst: recent.length,
    dedupWindow,
    ...(match
      ? {
          reason: match.reason,
          matchedRecordId: match.record.id,
          matchedProductName: match.record.productName,
          matchedStatus: match.record.status,
        }
      : {}),
  };
}

export interface BuildAffiliateUrlInput {
  storeId: string;
  productName: string;
  searchQuery?: string;
  productId?: string;
}

export function buildAffiliateUrl(input: BuildAffiliateUrlInput) {
  const config = loadProjectConfig();
  const store = config.stores[input.storeId];
  if (!store) {
    throw new HarnessError(
      "CONFIG_INVALID",
      `Unknown storeId "${input.storeId}". Available: ${Object.keys(config.stores).join(", ")}`
    );
  }
  const built = buildStoreUrlDetailed(store, {
    productName: input.productName,
    searchQuery: input.searchQuery,
    productId: input.productId,
  });
  return {
    storeId: input.storeId,
    storeLabel: store.label,
    ...built,
  };
}

export interface RecordIdeaInput {
  productName: string;
  categoryId?: string;
  storeId?: string;
  searchQuery?: string;
  productId?: string;
  notes?: string;
  affiliateLink?: string;
  allowDuplicate?: boolean;
}

export interface RecordIdeaResult {
  record: VideoRecord;
  bioCta: string;
  dedupCheckedAgainst: number;
}

function resolveCategory(config: ProjectConfig, categoryId?: string) {
  if (categoryId) {
    const found = config.categories.find((c) => c.id === categoryId);
    if (!found) {
      throw new HarnessError(
        "CONFIG_INVALID",
        `Unknown categoryId "${categoryId}". Available: ${config.categories.map((c) => c.id).join(", ")}`
      );
    }
    if (!found.enabled) {
      throw new HarnessError("CONFIG_INVALID", `Category "${categoryId}" is disabled in config.`);
    }
    return found;
  }
  return pickCategory(config).category;
}

export function recordIdea(input: RecordIdeaInput): RecordIdeaResult {
  const config = loadProjectConfig();
  const dedupWindow = config.defaults.dedupWindow;
  const prefix = config.channel.shortCodePrefix;

  const productName = sanitizeText(input.productName, { maxLength: 140 });
  if (productName.length < 2) {
    throw new HarnessError("CONFIG_INVALID", "productName must be at least 2 characters.");
  }

  const category = resolveCategory(config, input.categoryId);
  const allowedStores = category.stores.filter((id) => config.stores[id]);
  const storeId = input.storeId ?? allowedStores[0];
  if (!storeId || !config.stores[storeId]) {
    throw new HarnessError(
      "CONFIG_INVALID",
      `Unknown storeId "${input.storeId ?? ""}". Available in category "${category.id}": ${allowedStores.join(", ")}`
    );
  }
  if (!allowedStores.includes(storeId)) {
    throw new HarnessError(
      "CONFIG_INVALID",
      `Store "${storeId}" is not part of category "${category.id}". Use one of: ${allowedStores.join(", ")}`
    );
  }
  const store = config.stores[storeId];
  if (!store) {
    throw new HarnessError("CONFIG_INVALID", `Store "${storeId}" is not defined in config.`);
  }

  const searchQuery = sanitizeText(
    input.searchQuery ?? [productName, category.querySuffix].filter(Boolean).join(" "),
    { maxLength: 120 }
  );
  const built = buildStoreUrlDetailed(store, {
    productName,
    searchQuery,
    productId: input.productId,
  });
  const affiliateLink = normalizeAffiliateLink(input.affiliateLink, {
    requireHttps: store.requireHttps,
    allowedDomains: store.allowedDomains,
  });
  const notes = input.notes ? sanitizeText(input.notes, { multiline: true, maxLength: 1000 }) : undefined;

  return mutateVideos((videos, state) => {
    const recent = recentVideos(videos, dedupWindow);
    if (!input.allowDuplicate) {
      const dup = findDuplicateDetailed(
        {
          productName,
          productId: input.productId,
          productUrl: affiliateLink ?? built.url,
        },
        recent
      );
      if (dup) {
        throw new HarnessError(
          "DUPLICATE_PRODUCT",
          `Duplicate product (${dup.reason}): "${productName}" matches ${dup.record.id} ("${dup.record.productName}") ` +
            `within the last ${dedupWindow} videos. Pick another product, or pass allowDuplicate=true if intentional.`
        );
      }
    }

    const now = new Date().toISOString();
    const id = nextVideoId(videos, prefix, state);
    const record: VideoRecord = {
      schemaVersion: 1,
      id,
      createdAt: now,
      updatedAt: now,
      status: "idea",
      categoryId: category.id,
      categoryLabel: category.label,
      storeId,
      storeLabel: store.label,
      productName,
      ...(input.productId?.trim() ? { productId: sanitizeText(input.productId, { maxLength: 80 }) } : {}),
      slug: slugify(productName),
      searchQuery: built.searchQuery,
      productUrl: built.url,
      linkKind: built.linkKind,
      ...(notes ? { notes } : {}),
      ...(affiliateLink ? { affiliateLink } : {}),
      views: 0,
      likes: 0,
      comments: 0,
      statsUnavailable: false,
    };

    const nextState = bumpCounter(state, id, prefix);
    return {
      videos: upsertVideo(videos, record),
      state: nextState,
      result: {
        record,
        bioCta: renderBioCta(config.channel.bioCtaTemplate, {
          id: record.id,
          handle: config.channel.handle,
          channelName: config.channel.name,
          bioUrl: config.channel.bioUrl,
        }),
        dedupCheckedAgainst: recent.length,
      },
    };
  });
}

export interface GetRecentVideosInput {
  limit?: number;
  status?: VideoStatus;
}

export interface RecentVideosResult {
  total: number;
  returned: number;
  dedupWindow: number;
  videos: VideoRecord[];
}

export function getRecentVideos(input: GetRecentVideosInput = {}): RecentVideosResult {
  const config = loadProjectConfig();
  const dedupWindow = config.defaults.dedupWindow;
  const videos = loadVideos();
  const limit = Math.max(1, Math.min(input.limit ?? dedupWindow, 100));
  const filtered = input.status ? videos.filter((v) => v.status === input.status) : videos;
  const sorted = [...filtered].sort((a, b) => {
    const t = b.createdAt.localeCompare(a.createdAt);
    if (t !== 0) return t;
    return (parseInt(b.id.replace(/\D+/g, ""), 10) || 0) - (parseInt(a.id.replace(/\D+/g, ""), 10) || 0);
  });
  return {
    total: filtered.length,
    returned: Math.min(limit, sorted.length),
    dedupWindow,
    videos: sorted.slice(0, limit),
  };
}

/** Look up a single record by short code (case-insensitive). */
export function getVideo(id: string): VideoRecord {
  const found = findVideoById(loadVideos(), id);
  if (!found) {
    throw new HarnessError("NOT_FOUND", `No record with id "${id}" in data/videos.json.`);
  }
  return found;
}

/** Return records needing operator attention or retry. */
export function getPendingOperations() {
  const videos = loadVideos();
  const pendingStatuses = new Set<VideoStatus>([
    "upload_in_progress",
    "upload_outcome_unknown",
    "bio_pending",
    "failed",
  ]);
  const items = videos
    .filter((v) => pendingStatuses.has(v.status))
    .map((v) => ({
      id: v.id,
      status: v.status,
      productName: v.productName,
      youtubeId: v.youtubeId ?? null,
      bioCommitSha: v.bioCommitSha ?? null,
      bioPushError: v.bioPushError ?? null,
      lastError: v.lastError ?? null,
      lastErrorCode: v.lastErrorCode ?? null,
      updatedAt: v.updatedAt,
    }));
  return { count: items.length, items };
}

export interface ReconcileInput {
  recordId: string;
  targetStatus: "idea" | "uploaded" | "published" | "bio_pending" | "failed" | "archived";
  youtubeId?: string;
  note?: string;
}

/**
 * Explicitly resolve an ambiguous or failed record (e.g. after operator checks
 * YouTube Studio for an upload_outcome_unknown video).
 */
export function reconcileOperation(input: ReconcileInput): VideoRecord {
  return mutateVideos((videos) => {
    const existing = findVideoById(videos, input.recordId);
    if (!existing) {
      throw new HarnessError("NOT_FOUND", `No record with id "${input.recordId}".`);
    }
    assertTransition(existing.status, input.targetStatus);
    const now = new Date().toISOString();
    const ytId = input.youtubeId?.trim() || existing.youtubeId;
    const updated: VideoRecord = {
      ...existing,
      status: input.targetStatus,
      updatedAt: now,
      ...(ytId
        ? {
            youtubeId: ytId,
            youtubeUrl: `https://www.youtube.com/shorts/${ytId}`,
            uploadedAt: existing.uploadedAt ?? now,
          }
        : {}),
      ...(input.targetStatus === "published" ? { bioPushError: undefined } : {}),
      ...(input.targetStatus === "idea" || input.targetStatus === "uploaded" || input.targetStatus === "published"
        ? { lastError: undefined, lastErrorCode: undefined }
        : {}),
      ...(input.note
        ? {
            notes: [existing.notes, `[reconciled ${now}] ${sanitizeText(input.note, { maxLength: 300 })}`]
              .filter(Boolean)
              .join("\n"),
          }
        : {}),
    };
    return {
      videos: upsertVideo(videos, updated),
      result: updated,
    };
  });
}

export function getCriticEligibility(): CriticEligibilityResult {
  const config = loadProjectConfig();
  const videos = loadVideos();
  const state = loadState();
  return evaluateCriticEligibility(config, videos, state);
}
