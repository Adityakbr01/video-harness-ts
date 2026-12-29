/**
 * High-level YouTube operations: upload a Short, read channel stats, sync video stats.
 * All config comes from project.config.json; all credentials from .env.
 */
import fs from "node:fs";
import { loadProjectConfig, type ProjectConfig } from "../../config/project";
import {
  bumpCounter,
  findVideoById,
  loadState,
  loadVideos,
  mutateVideos,
  nextVideoId,
  saveState,
  statePathFor,
  upsertVideo,
  type VideoRecord,
} from "../storage/videos";
import {
  classifyGoogleError,
  createYouTubeClient,
  describeGoogleError,
  type YouTubeClient,
} from "./client";
import {
  buildVideoDescription,
  buildVideoTitle,
  dedupeTags,
  renderBioCta,
} from "./format";
import { validateMediaFile } from "./media";
import { HarnessError } from "../../utils/errors";
import { sanitizeText } from "../../utils/sanitize";
import { normalizeAffiliateLink } from "../affiliate/urlBuilder";

export interface UploadShortInput {
  filePath: string;
  title?: string;
  description?: string;
  tags?: string[];
  recordId?: string;
  privacyStatus?: "public" | "unlisted" | "private";
  confirmPublicUpload?: boolean;
  containsSyntheticMedia?: boolean;
  affiliateLink?: string;
  /** Code shown in the bio CTA when no recordId is supplied. */
  bioCode?: string;
}

export interface UploadShortResult {
  youtubeId: string;
  youtubeUrl: string;
  title: string;
  description: string;
  tags: string[];
  privacyStatus: string;
  containsSyntheticMedia: boolean;
  mediaSha256: string;
  recordId?: string;
  warnings: string[];
}

export interface YouTubeServiceDeps {
  clientFactory?: () => YouTubeClient;
  loadConfig?: () => ProjectConfig;
  videosFile?: string;
  enforceAllowedDirs?: boolean;
}

export async function uploadShort(
  input: UploadShortInput,
  deps: YouTubeServiceDeps = {}
): Promise<UploadShortResult> {
  const config: ProjectConfig = (deps.loadConfig ?? loadProjectConfig)();
  const videos = loadVideos(deps.videosFile);

  let record: VideoRecord | undefined;
  if (input.recordId) {
    record = findVideoById(videos, input.recordId);
    if (!record) {
      throw new HarnessError(
        "NOT_FOUND",
        `No record with id "${input.recordId}". Call get_recent_videos or record_idea first.`
      );
    }
    if (record.youtubeId) {
      throw new HarnessError(
        "INVALID_TRANSITION",
        `Record ${record.id} is already uploaded (${record.youtubeUrl ?? record.youtubeId}). ` +
          `Create a new idea instead of uploading twice.`
      );
    }
    if (record.status === "upload_outcome_unknown" || record.status === "upload_in_progress") {
      throw new HarnessError(
        "UPLOAD_OUTCOME_UNKNOWN",
        `Record ${record.id} has status "${record.status}". Check YouTube Studio first and use ` +
          `reconcile_operation before retrying to avoid duplicate uploads.`
      );
    }
  }

  const privacyStatus = input.privacyStatus ?? config.defaults.privacyStatus;
  if (
    privacyStatus === "public" &&
    config.policy.requireExplicitPublicApproval &&
    !input.confirmPublicUpload
  ) {
    throw new HarnessError(
      "APPROVAL_REQUIRED",
      `Public upload blocked by policy.requireExplicitPublicApproval. ` +
        `Ask the operator for explicit confirmation and retry with confirmPublicUpload=true, ` +
        `or upload as privacyStatus="private" / "unlisted".`
    );
  }

  const code = record?.id ?? (sanitizeText(input.bioCode ?? "") || "BIO");
  const rawTitle = sanitizeText(input.title ?? record?.productName ?? "");
  if (!rawTitle) {
    const ideaIds = videos
      .filter((v) => !v.youtubeId && v.status === "idea")
      .slice(-3)
      .map((v) => `${v.id} (${v.productName})`);
    const hint = ideaIds.length
      ? ` Available idea records: ${ideaIds.join(", ")}.`
      : ` No un-uploaded idea records exist yet; pass "title" directly or call record_idea first.`;
    throw new HarnessError(
      "CONFIG_INVALID",
      `A non-empty title is required (or pass a recordId whose productName can be used).${hint} ` +
        `Retry with e.g. {"filePath": "${input.filePath}", "title": "Your Short Title #Shorts"}.`
    );
  }

  const media = await validateMediaFile(input.filePath, config, {
    existingVideos: videos,
    enforceAllowedDirs: deps.enforceAllowedDirs,
  });

  if (media.duplicateOfRecordId) {
    throw new HarnessError(
      "DUPLICATE_PRODUCT",
      `Identical media file (SHA-256) was already uploaded for record ${media.duplicateOfRecordId}.`
    );
  }

  const title = buildVideoTitle(rawTitle);
  const store = record ? config.stores[record.storeId] : undefined;
  const link = normalizeAffiliateLink(
    input.affiliateLink ?? record?.affiliateLink ?? record?.productUrl,
    { requireHttps: store?.requireHttps ?? true, allowedDomains: store?.allowedDomains }
  );

  const description = buildVideoDescription({
    config,
    id: code,
    body: input.description ?? record?.notes,
    affiliateLink: link,
    extraTags: input.tags,
  });

  const tags = dedupeTags([
    ...(config.defaults.tags ?? []),
    ...(input.tags ?? []),
    ...(record ? [record.categoryLabel, record.productName] : []),
  ]);

  const containsSyntheticMedia =
    input.containsSyntheticMedia ?? config.defaults.containsSyntheticMedia;

  const youtube = (deps.clientFactory ?? createYouTubeClient)();

  // Persist upload intent BEFORE calling external API so crash/timeout is detectable.
  if (record) {
    const startAt = new Date().toISOString();
    mutateVideos(
      (curr) => {
        const latest = findVideoById(curr, record!.id) ?? record!;
        const inProgress: VideoRecord = {
          ...latest,
          status: "upload_in_progress",
          uploadStartedAt: startAt,
          updatedAt: startAt,
          mediaSha256: media.sha256,
          mediaSizeBytes: media.sizeBytes,
          ...(media.durationSec !== undefined ? { mediaDurationSec: media.durationSec } : {}),
          title,
          description,
          tags,
          privacyStatus,
          lastError: undefined,
          lastErrorCode: undefined,
        };
        return { videos: upsertVideo(curr, inProgress), result: undefined };
      },
      deps.videosFile
    );
  }

  let videoId: string | undefined;
  const mediaStream = fs.createReadStream(media.filePath);
  try {
    const res = await youtube.videos.insert({
      part: ["snippet", "status"],
      requestBody: {
        snippet: {
          title,
          description,
          tags,
          categoryId: config.defaults.youtubeCategoryId,
          defaultLanguage: config.defaults.language,
        },
        status: {
          privacyStatus,
          selfDeclaredMadeForKids: false,
          ...(containsSyntheticMedia ? { containsSyntheticMedia: true } : {}),
        },
      },
      media: {
        body: mediaStream,
      },
    });
    videoId = res.data.id ?? undefined;
  } catch (err) {
    const classified = classifyGoogleError(err);
    const isAmbiguous = classified.kind === "ambiguous_network";
    if (record) {
      const failAt = new Date().toISOString();
      mutateVideos(
        (curr) => {
          const latest = findVideoById(curr, record!.id) ?? record!;
          const updated: VideoRecord = {
            ...latest,
            status: isAmbiguous ? "upload_outcome_unknown" : "failed",
            updatedAt: failAt,
            lastError: classified.message,
            lastErrorCode: isAmbiguous ? "UPLOAD_OUTCOME_UNKNOWN" : "EXTERNAL_API_ERROR",
          };
          return { videos: upsertVideo(curr, updated), result: undefined };
        },
        deps.videosFile
      );
    }
    throw new HarnessError(
      isAmbiguous ? "UPLOAD_OUTCOME_UNKNOWN" : "EXTERNAL_API_ERROR",
      isAmbiguous
        ? `${classified.message}\nUpload outcome is UNKNOWN — check YouTube Studio before retrying and run reconcile_operation.`
        : classified.message
    );
  } finally {
    if (!mediaStream.destroyed) {
      mediaStream.on("error", () => {});
      mediaStream.destroy();
    }
  }

  if (!videoId) {
    if (record) {
      const failAt = new Date().toISOString();
      mutateVideos(
        (curr) => {
          const latest = findVideoById(curr, record!.id) ?? record!;
          return {
            videos: upsertVideo(curr, {
              ...latest,
              status: "upload_outcome_unknown",
              updatedAt: failAt,
              lastError: "YouTube did not return a video id.",
              lastErrorCode: "UPLOAD_OUTCOME_UNKNOWN",
            }),
            result: undefined,
          };
        },
        deps.videosFile
      );
    }
    throw new HarnessError(
      "UPLOAD_OUTCOME_UNKNOWN",
      "YouTube did not return a video id. Check YouTube Studio before retrying."
    );
  }

  const youtubeUrl = `https://www.youtube.com/shorts/${videoId}`;
  const now = new Date().toISOString();

  if (record) {
    mutateVideos(
      (curr) => {
        const latest = findVideoById(curr, record!.id) ?? record!;
        const updated: VideoRecord = {
          ...latest,
          status: "uploaded",
          youtubeId: videoId,
          youtubeUrl,
          title,
          description,
          tags,
          privacyStatus,
          mediaSha256: media.sha256,
          mediaSizeBytes: media.sizeBytes,
          ...(media.durationSec !== undefined ? { mediaDurationSec: media.durationSec } : {}),
          uploadedAt: now,
          updatedAt: now,
          lastError: undefined,
          lastErrorCode: undefined,
        };
        return { videos: upsertVideo(curr, updated), result: undefined };
      },
      deps.videosFile
    );
  }

  return {
    youtubeId: videoId,
    youtubeUrl,
    title,
    description,
    tags,
    privacyStatus,
    containsSyntheticMedia,
    mediaSha256: media.sha256,
    ...(record ? { recordId: record.id } : {}),
    warnings: media.warnings,
  };
}

export interface ChannelStats {
  channelId?: string;
  title: string;
  handle: string;
  subscribers: number;
  totalViews: number;
  videoCount: number;
  uploadsPlaylistId?: string;
}

export async function getChannelStats(deps: YouTubeServiceDeps = {}): Promise<ChannelStats> {
  const config = (deps.loadConfig ?? loadProjectConfig)();
  const youtube = (deps.clientFactory ?? createYouTubeClient)();
  try {
    const res = await youtube.channels.list({
      part: ["snippet", "statistics", "contentDetails"],
      mine: true,
    });
    const ch = res.data.items?.[0];
    if (!ch) {
      throw new HarnessError(
        "EXTERNAL_API_ERROR",
        "No YouTube channel found for the authorized account. Make sure the Google account has a channel."
      );
    }
    return {
      channelId: ch.id ?? undefined,
      title: ch.snippet?.title ?? config.channel.name,
      handle: ch.snippet?.customUrl ?? config.channel.handle,
      subscribers: Number(ch.statistics?.subscriberCount ?? 0),
      totalViews: Number(ch.statistics?.viewCount ?? 0),
      videoCount: Number(ch.statistics?.videoCount ?? 0),
      uploadsPlaylistId: ch.contentDetails?.relatedPlaylists?.uploads ?? undefined,
    };
  } catch (err) {
    if (err instanceof HarnessError) throw err;
    throw new HarnessError("EXTERNAL_API_ERROR", describeGoogleError(err));
  }
}

export interface SyncStatsResult {
  synced: number;
  notFound: string[];
  note?: string;
  videos: Array<{ id: string; youtubeId: string; views: number; likes: number; comments: number }>;
}

const SYNCABLE_STATUSES = new Set(["uploaded", "bio_pending", "published"]);

export async function syncYoutubeStats(
  recordIds?: string[],
  deps: YouTubeServiceDeps = {}
): Promise<SyncStatsResult> {
  const videos = loadVideos(deps.videosFile);
  const targetIds = recordIds?.map((id) => id.trim().toUpperCase());
  const targets = videos.filter(
    (v) =>
      v.youtubeId &&
      SYNCABLE_STATUSES.has(v.status) &&
      (!targetIds?.length || targetIds.includes(v.id.toUpperCase()))
  );

  if (targets.length === 0) {
    return {
      synced: 0,
      notFound: [],
      videos: [],
      note: recordIds?.length
        ? "None of the requested record ids are uploaded videos with a youtubeId."
        : "No uploaded videos found in data/videos.json; upload a Short first.",
    };
  }

  const youtube = (deps.clientFactory ?? createYouTubeClient)();
  const byYoutubeId = new Map<string, { views: number; likes: number; comments: number }>();
  const ids = targets.map((v) => v.youtubeId as string);

  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    let res;
    try {
      res = await youtube.videos.list({ part: ["statistics"], id: chunk });
    } catch (err) {
      throw new HarnessError("EXTERNAL_API_ERROR", describeGoogleError(err));
    }
    for (const item of res.data.items ?? []) {
      if (!item.id) continue;
      byYoutubeId.set(item.id, {
        views: Number(item.statistics?.viewCount ?? 0),
        likes: Number(item.statistics?.likeCount ?? 0),
        comments: Number(item.statistics?.commentCount ?? 0),
      });
    }
  }

  const now = new Date().toISOString();
  const notFound: string[] = [];
  const summary: SyncStatsResult["videos"] = [];
  const updatedById = new Map<string, VideoRecord>();

  for (const v of targets) {
    const stats = byYoutubeId.get(v.youtubeId as string);
    if (!stats) {
      notFound.push(v.id);
      updatedById.set(v.id, {
        ...v,
        statsUnavailable: true,
        lastSyncedAt: now,
        updatedAt: now,
      });
      continue;
    }
    updatedById.set(v.id, {
      ...v,
      views: stats.views,
      likes: stats.likes,
      comments: stats.comments,
      statsUnavailable: false,
      lastSyncedAt: now,
      updatedAt: now,
    });
    summary.push({ id: v.id, youtubeId: v.youtubeId as string, ...stats });
  }

  if (updatedById.size > 0) {
    mutateVideos(
      (curr) => ({
        videos: curr.map((v) => updatedById.get(v.id) ?? v),
        result: undefined,
      }),
      deps.videosFile
    );
  }

  return { synced: summary.length, notFound, videos: summary };
}

/**
 * List existing videos directly from the authorized channel's uploads playlist.
 * When importMissing=true, inserts any videos not yet in data/videos.json with
 * monotonic short codes so dedup, stats sync, and research work immediately.
 */
export async function listChannelVideos(
  opts: { maxResults?: number; importMissing?: boolean } = {},
  deps: YouTubeServiceDeps = {}
): Promise<{
  count: number;
  imported: number;
  videos: Array<{
    youtubeId: string;
    youtubeUrl: string;
    title: string;
    description: string;
    publishedAt?: string;
    privacyStatus?: string;
    views?: number;
    likes?: number;
    comments?: number;
    recordId?: string;
  }>;
}> {
  const youtube = (deps.clientFactory ?? createYouTubeClient)();
  const config: ProjectConfig = (deps.loadConfig ?? loadProjectConfig)();
  const maxResults = Math.min(Math.max(opts.maxResults ?? 25, 1), 50);

  let uploadsPlaylistId: string | undefined;
  try {
    const chRes = await youtube.channels.list({ part: ["contentDetails"], mine: true });
    uploadsPlaylistId = chRes.data.items?.[0]?.contentDetails?.relatedPlaylists?.uploads ?? undefined;
  } catch (err) {
    throw new HarnessError("EXTERNAL_API_ERROR", describeGoogleError(err));
  }
  if (!uploadsPlaylistId) {
    return { count: 0, imported: 0, videos: [] };
  }

  let videoIds: string[] = [];
  try {
    const plRes = await youtube.playlistItems.list({
      part: ["contentDetails"],
      playlistId: uploadsPlaylistId,
      maxResults,
    });
    videoIds = (plRes.data.items ?? [])
      .map((item) => item.contentDetails?.videoId ?? "")
      .filter(Boolean);
  } catch (err) {
    throw new HarnessError("EXTERNAL_API_ERROR", describeGoogleError(err));
  }
  if (videoIds.length === 0) {
    return { count: 0, imported: 0, videos: [] };
  }

  const items: Array<{
    youtubeId: string;
    youtubeUrl: string;
    title: string;
    description: string;
    publishedAt?: string;
    privacyStatus?: string;
    views?: number;
    likes?: number;
    comments?: number;
    recordId?: string;
  }> = [];

  try {
    const vRes = await youtube.videos.list({
      part: ["snippet", "statistics", "status"],
      id: videoIds,
    });
    for (const v of vRes.data.items ?? []) {
      const id = v.id;
      if (!id) continue;
      items.push({
        youtubeId: id,
        youtubeUrl: `https://youtube.com/shorts/${id}`,
        title: v.snippet?.title ?? "",
        description: v.snippet?.description ?? "",
        publishedAt: v.snippet?.publishedAt ?? undefined,
        privacyStatus: v.status?.privacyStatus ?? undefined,
        views: v.statistics?.viewCount != null ? Number(v.statistics.viewCount) : undefined,
        likes: v.statistics?.likeCount != null ? Number(v.statistics.likeCount) : undefined,
        comments: v.statistics?.commentCount != null ? Number(v.statistics.commentCount) : undefined,
      });
    }
  } catch (err) {
    throw new HarnessError("EXTERNAL_API_ERROR", describeGoogleError(err));
  }

  let imported = 0;
  if (opts.importMissing && items.length > 0) {
    const now = new Date().toISOString();
    const stateFile = statePathFor(deps.videosFile);
    let state = loadState(stateFile);
    mutateVideos((existing) => {
      const byYt = new Map(existing.filter((r) => r.youtubeId).map((r) => [r.youtubeId as string, r]));
      const next = [...existing];
      for (const item of items) {
        const hit = byYt.get(item.youtubeId);
        if (hit) {
          item.recordId = hit.id;
          continue;
        }
        const newId = nextVideoId(next, config.channel.shortCodePrefix, state);
        state = bumpCounter(state, newId, config.channel.shortCodePrefix);
        const cleanTitle = sanitizeText(item.title || item.youtubeId, { maxLength: 140 });
        const rec: VideoRecord = {
          schemaVersion: 1,
          id: newId,
          status: item.privacyStatus === "public" ? "published" : "uploaded",
          categoryId: "imported",
          categoryLabel: "Imported",
          storeId: "youtube",
          storeLabel: "YouTube",
          productName: cleanTitle,
          slug: cleanTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || item.youtubeId.toLowerCase(),
          searchQuery: cleanTitle,
          productUrl: item.youtubeUrl,
          linkKind: "exact",
          youtubeId: item.youtubeId,
          youtubeUrl: item.youtubeUrl,
          privacyStatus:
            item.privacyStatus === "public" || item.privacyStatus === "unlisted" || item.privacyStatus === "private"
              ? item.privacyStatus
              : "private",
          views: item.views ?? 0,
          likes: item.likes ?? 0,
          comments: item.comments ?? 0,
          statsUnavailable: item.views === undefined,
          notes: item.description.slice(0, 500) || undefined,
          createdAt: item.publishedAt ?? now,
          updatedAt: now,
          uploadedAt: item.publishedAt ?? now,
          lastSyncedAt: now,
        };
        next.push(rec);
        byYt.set(item.youtubeId, rec);
        item.recordId = newId;
        imported++;
      }
      return { videos: next, result: undefined };
    }, deps.videosFile);
    if (imported > 0) saveState(state, stateFile);
  } else {
    const existing = loadVideos(deps.videosFile);
    const byYt = new Map(existing.filter((r) => r.youtubeId).map((r) => [r.youtubeId as string, r]));
    for (const item of items) {
      item.recordId = byYt.get(item.youtubeId)?.id;
    }
  }

  return { count: items.length, imported, videos: items };
}

/** Helper used by tests: render the bio CTA for a config + code. */
export function previewBioCta(config: ProjectConfig, code: string): string {
  return renderBioCta(config.channel.bioCtaTemplate, {
    id: code,
    handle: config.channel.handle,
    channelName: config.channel.name,
    bioUrl: config.channel.bioUrl,
  });
}
