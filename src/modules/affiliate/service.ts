/** Deterministic idea-selection helpers exposed through MCP tools. */
import { loadProjectConfig, type ProjectConfig } from "../../config/project";
import {
  findVideoById,
  loadVideos,
  nextVideoId,
  saveVideos,
  upsertVideo,
  type VideoRecord,
  type VideoStatus,
} from "../storage/videos";
import { pickCategory } from "./categories";
import { RECENT_WINDOW, findDuplicate, recentVideos } from "./dedup";
import { buildStoreUrl, normalizeAffiliateLink } from "./urlBuilder";
import { renderBioCta } from "../youtube/format";
import { sanitizeText, slugify } from "../../utils/sanitize";

export interface GetNextCategoryInput {
  excludeCategoryIds?: string[];
  excludeStoreIds?: string[];
  /** Skip the category of the most recent record (default true). */
  avoidLastCategory?: boolean;
}

export interface NextCategoryResult {
  category: { id: string; label: string; weight: number; querySuffix?: string; avoidTerms: string[] };
  store: { id: string; label: string; urlTemplate: string };
  suggestedQuery: string;
  sampleUrl: string;
  bioCtaExample: string;
  recentProductNames: string[];
  dedupWindow: number;
  totalVideos: number;
}

export function getNextCategory(input: GetNextCategoryInput = {}): NextCategoryResult {
  const config = loadProjectConfig();
  const videos = loadVideos();
  const recent = recentVideos(videos, RECENT_WINDOW);

  const excludeCategoryIds = new Set<string>(input.excludeCategoryIds ?? []);
  if (input.avoidLastCategory !== false && recent.length > 0) {
    const last = recent[recent.length - 1];
    if (last) excludeCategoryIds.add(last.categoryId);
  }

  const picked = pickCategory(config, {
    excludeCategoryIds: [...excludeCategoryIds],
    excludeStoreIds: input.excludeStoreIds ?? [],
  });

  const bioCtaExample = renderBioCta(config.channel.bioCtaTemplate, {
    id: nextVideoId(videos),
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
    },
    suggestedQuery: picked.suggestedQuery,
    sampleUrl: picked.sampleUrl,
    bioCtaExample,
    recentProductNames: recent.map((v) => `${v.id}: ${v.productName}`),
    dedupWindow: RECENT_WINDOW,
    totalVideos: videos.length,
  };
}

export interface RecordIdeaInput {
  productName: string;
  categoryId?: string;
  storeId?: string;
  searchQuery?: string;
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
      throw new Error(
        `Unknown categoryId "${categoryId}". Available: ${config.categories.map((c) => c.id).join(", ")}`
      );
    }
    return found;
  }
  return pickCategory(config).category;
}

export function recordIdea(input: RecordIdeaInput): RecordIdeaResult {
  const config = loadProjectConfig();
  const videos = loadVideos();
  const recent = recentVideos(videos, RECENT_WINDOW);

  const productName = sanitizeText(input.productName, { maxLength: 140 });
  if (productName.length < 2) {
    throw new Error("productName must be at least 2 characters.");
  }

  if (!input.allowDuplicate) {
    const dup = findDuplicate(productName, recent);
    if (dup) {
      throw new Error(
        `Duplicate product: "${productName}" is too similar to ${dup.id} ("${dup.productName}") ` +
          `within the last ${RECENT_WINDOW} videos. Pick another product, or pass allowDuplicate=true if this is intentional.`
      );
    }
  }

  const category = resolveCategory(config, input.categoryId);
  const allowedStores = category.stores.filter((id) => config.stores[id]);
  const storeId = input.storeId ?? allowedStores[0];
  if (!storeId || !config.stores[storeId]) {
    throw new Error(
      `Unknown storeId "${input.storeId ?? ""}". Available in category "${category.id}": ${allowedStores.join(", ")}`
    );
  }
  if (!allowedStores.includes(storeId)) {
    throw new Error(
      `Store "${storeId}" is not part of category "${category.id}". Use one of: ${allowedStores.join(", ")}`
    );
  }
  const store = config.stores[storeId];
  if (!store) throw new Error(`Store "${storeId}" is not defined in project.config.json.`);

  const searchQuery = sanitizeText(
    input.searchQuery ?? [productName, category.querySuffix].filter(Boolean).join(" "),
    { maxLength: 120 }
  );
  const productUrl = buildStoreUrl(store, { productName, searchQuery });
  const affiliateLink = normalizeAffiliateLink(input.affiliateLink);
  const notes = input.notes ? sanitizeText(input.notes, { multiline: true, maxLength: 1000 }) : undefined;

  const now = new Date().toISOString();
  const record: VideoRecord = {
    id: nextVideoId(videos),
    createdAt: now,
    updatedAt: now,
    status: "idea",
    categoryId: category.id,
    categoryLabel: category.label,
    storeId,
    storeLabel: store.label,
    productName,
    slug: slugify(productName),
    searchQuery,
    productUrl,
    ...(notes ? { notes } : {}),
    ...(affiliateLink ? { affiliateLink } : {}),
    views: 0,
    likes: 0,
    comments: 0,
  };

  saveVideos(upsertVideo(videos, record));

  return {
    record,
    bioCta: renderBioCta(config.channel.bioCtaTemplate, {
      id: record.id,
      handle: config.channel.handle,
      channelName: config.channel.name,
      bioUrl: config.channel.bioUrl,
    }),
    dedupCheckedAgainst: recent.length,
  };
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
  const videos = loadVideos();
  const limit = Math.max(1, Math.min(input.limit ?? RECENT_WINDOW, 100));
  const filtered = input.status ? videos.filter((v) => v.status === input.status) : videos;
  const sorted = [...filtered].sort((a, b) => {
    const t = b.createdAt.localeCompare(a.createdAt);
    if (t !== 0) return t;
    return (parseInt(b.id.slice(1), 10) || 0) - (parseInt(a.id.slice(1), 10) || 0);
  });
  return {
    total: filtered.length,
    returned: Math.min(limit, sorted.length),
    dedupWindow: RECENT_WINDOW,
    videos: sorted.slice(0, limit),
  };
}

/** Look up a single record (used by tests and future tools). */
export function getVideo(id: string): VideoRecord | undefined {
  return findVideoById(loadVideos(), id);
}
