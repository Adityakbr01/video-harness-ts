/**
 * Atomic local persistence for data/videos.json.
 *
 * Writes go to a temp file in the same directory and are renamed into place,
 * so a crash or reboot mid-write cannot leave a truncated database.
 */
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { PATHS } from "../../config/paths";
import { formatZodIssues } from "../../config/project";

export const VideoStatusSchema = z.enum(["idea", "uploaded"]);
export type VideoStatus = z.infer<typeof VideoStatusSchema>;

export const VideoRecordSchema = z.object({
  id: z.string().regex(/^V\d+$/),
  createdAt: z.string(),
  updatedAt: z.string(),
  status: VideoStatusSchema,
  categoryId: z.string(),
  categoryLabel: z.string(),
  storeId: z.string(),
  storeLabel: z.string(),
  productName: z.string(),
  slug: z.string(),
  searchQuery: z.string(),
  productUrl: z.string().url(),
  notes: z.string().optional(),
  affiliateLink: z.string().url().optional(),
  // Filled in on upload
  title: z.string().optional(),
  description: z.string().optional(),
  tags: z.array(z.string()).optional(),
  youtubeId: z.string().optional(),
  youtubeUrl: z.string().optional(),
  uploadedAt: z.string().optional(),
  // Filled in by stats sync
  views: z.number().int().nonnegative().default(0),
  likes: z.number().int().nonnegative().default(0),
  comments: z.number().int().nonnegative().default(0),
  lastSyncedAt: z.string().optional(),
});

export type VideoRecord = z.infer<typeof VideoRecordSchema>;

export class StorageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StorageError";
  }
}

export function atomicWriteJson(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`);
  const json = JSON.stringify(data, null, 2) + "\n";
  let fd: number | null = null;
  try {
    fd = fs.openSync(tmpPath, "w");
    fs.writeFileSync(fd, json, "utf8");
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    try {
      fs.renameSync(tmpPath, filePath);
    } catch {
      // Windows can refuse rename over an existing file in rare cases.
      fs.copyFileSync(tmpPath, filePath);
      fs.unlinkSync(tmpPath);
    }
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        /* ignore */
      }
    }
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      /* ignore */
    }
    throw new StorageError(`Failed to write ${filePath}: ${(err as Error).message}`);
  }
}

export function loadVideos(filePath: string = PATHS.videosFile): VideoRecord[] {
  if (!fs.existsSync(filePath)) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (err) {
    throw new StorageError(
      `data/videos.json is not valid JSON (${(err as Error).message}). ` +
        `Fix or restore it from a backup: ${filePath}`
    );
  }
  const parsed = z.array(VideoRecordSchema).safeParse(raw);
  if (!parsed.success) {
    throw new StorageError(
      formatZodIssues(`data/videos.json failed validation: ${filePath}`, parsed.error)
    );
  }
  return parsed.data;
}

export function saveVideos(videos: VideoRecord[], filePath: string = PATHS.videosFile): void {
  atomicWriteJson(filePath, videos);
}

export function nextVideoId(videos: VideoRecord[]): string {
  const max = videos.reduce((acc, v) => {
    const m = /^V(\d+)$/i.exec(v.id);
    return m ? Math.max(acc, Number(m[1])) : acc;
  }, 0);
  return `V${max + 1}`;
}

export function findVideoById(videos: VideoRecord[], id: string): VideoRecord | undefined {
  const wanted = id.trim().toUpperCase();
  return videos.find((v) => v.id.toUpperCase() === wanted);
}

/** Insert or replace a record by id, preserving creation order (newest appended). */
export function upsertVideo(videos: VideoRecord[], record: VideoRecord): VideoRecord[] {
  const idx = videos.findIndex((v) => v.id === record.id);
  if (idx === -1) return [...videos, record];
  const copy = [...videos];
  copy[idx] = record;
  return copy;
}
