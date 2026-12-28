/**
 * High-level YouTube operations: upload a Short, read channel stats, sync video stats.
 * All config comes from project.config.json; all credentials from .env.
 */
import fs from "node:fs";
import path from "node:path";
import { loadProjectConfig, type ProjectConfig } from "../../config/project";
import {
  findVideoById,
  loadVideos,
  saveVideos,
  upsertVideo,
  type VideoRecord,
} from "../storage/videos";
import { createYouTubeClient, describeGoogleError } from "./client";
import {
  buildVideoDescription,
  buildVideoTitle,
  dedupeTags,
  renderBioCta,
} from "./format";
import { sanitizeText } from "../../utils/sanitize";
import { normalizeAffiliateLink } from "../affiliate/urlBuilder";

export interface UploadShortInput {
  filePath: string;
  title?: string;
  description?: string;
  tags?: string[];
  recordId?: string;
  privacyStatus?: "public" | "unlisted" | "private";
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
  recordId?: string;
}

function assertVideoFile(filePath: string): string {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(
      `Video file not found: ${resolved}. Render your 9:16 clip first and pass its absolute path.`
    );
  }
  const stat = fs.statSync(resolved);
  if (!stat.isFile() || stat.size === 0) {
    throw new Error(`Video path is not a non-empty file: ${resolved}`);
  }
  const allowed = new Set([".mp4", ".mov", ".m4v", ".webm", ".mkv"]);
  if (!allowed.has(path.extname(resolved).toLowerCase())) {
    throw new Error(
      `Unsupported video extension "${path.extname(resolved)}". Use one of: ${[...allowed].join(", ")}`
    );
  }
  return resolved;
}

export async function uploadShort(input: UploadShortInput): Promise<UploadShortResult> {
  const config: ProjectConfig = loadProjectConfig();
  const filePath = assertVideoFile(input.filePath);
  const videos = loadVideos();

  let record: VideoRecord | undefined;
  if (input.recordId) {
    record = findVideoById(videos, input.recordId);
    if (!record) {
      throw new Error(
        `No record with id "${input.recordId}". Call get_recent_videos or record_idea first.`
      );
    }
    if (record.youtubeId) {
      throw new Error(
        `Record ${record.id} is already uploaded (${record.youtubeUrl ?? record.youtubeId}). ` +
          `Create a new idea instead of uploading twice.`
      );
    }
  }

  const code = record?.id ?? (sanitizeText(input.bioCode ?? "") || "BIO");
  const rawTitle = sanitizeText(input.title ?? record?.productName ?? "");
  if (!rawTitle) {
    throw new Error("A non-empty title is required (or pass a recordId whose productName can be used).");
  }
  const title = buildVideoTitle(rawTitle);
  const link = normalizeAffiliateLink(
    input.affiliateLink ?? record?.affiliateLink ?? record?.productUrl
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

  const privacyStatus = input.privacyStatus ?? config.defaults.privacyStatus;
  const youtube = createYouTubeClient();

  let videoId: string | undefined;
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
        },
      },
      media: {
        body: fs.createReadStream(filePath),
      },
    });
    videoId = res.data.id ?? undefined;
  } catch (err) {
    throw new Error(describeGoogleError(err));
  }
  if (!videoId) {
    throw new Error("YouTube did not return a video id. Check the uploaded file and retry.");
  }

  const youtubeUrl = `https://www.youtube.com/shorts/${videoId}`;
  const now = new Date().toISOString();

  if (record) {
    const updated: VideoRecord = {
      ...record,
      status: "uploaded",
      youtubeId: videoId,
      youtubeUrl,
      title,
      description,
      tags,
      uploadedAt: now,
      updatedAt: now,
    };
    saveVideos(upsertVideo(videos, updated));
  }

  return {
    youtubeId: videoId,
    youtubeUrl,
    title,
    description,
    tags,
    privacyStatus,
    ...(record ? { recordId: record.id } : {}),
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

export async function getChannelStats(): Promise<ChannelStats> {
  const config = loadProjectConfig();
  const youtube = createYouTubeClient();
  try {
    const res = await youtube.channels.list({
      part: ["snippet", "statistics", "contentDetails"],
      mine: true,
    });
    const ch = res.data.items?.[0];
    if (!ch) {
      throw new Error(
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
    throw new Error(describeGoogleError(err));
  }
}

export interface SyncStatsResult {
  synced: number;
  notFound: string[];
  note?: string;
  videos: Array<{ id: string; youtubeId: string; views: number; likes: number; comments: number }>;
}

export async function syncYoutubeStats(recordIds?: string[]): Promise<SyncStatsResult> {
  const videos = loadVideos();
  const targetIds = recordIds?.map((id) => id.trim().toUpperCase());
  const targets = videos.filter(
    (v) =>
      v.youtubeId &&
      v.status === "uploaded" &&
      (!targetIds?.length || targetIds.includes(v.id.toUpperCase()))
  );

  if (targets.length === 0) {
    return {
      synced: 0,
      notFound: [],
      videos: [],
      ...(targets.length === 0 && recordIds?.length
        ? { note: "None of the requested record ids are uploaded videos with a youtubeId." }
        : { note: "No uploaded videos found in data/videos.json; upload a Short first." }),
    };
  }

  const youtube = createYouTubeClient();
  const byYoutubeId = new Map<string, { views: number; likes: number; comments: number }>();
  const ids = targets.map((v) => v.youtubeId as string);

  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    let res;
    try {
      res = await youtube.videos.list({ part: ["statistics"], id: chunk });
    } catch (err) {
      throw new Error(describeGoogleError(err));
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
      continue;
    }
    const updated: VideoRecord = {
      ...v,
      views: stats.views,
      likes: stats.likes,
      comments: stats.comments,
      lastSyncedAt: now,
      updatedAt: now,
    };
    updatedById.set(v.id, updated);
    summary.push({ id: v.id, youtubeId: v.youtubeId as string, ...stats });
  }

  if (updatedById.size > 0) {
    saveVideos(videos.map((v) => updatedById.get(v.id) ?? v));
  }

  return { synced: updatedById.size, notFound, videos: summary };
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
