/**
 * Atomic, concurrency-safe local persistence for data/videos.json & data/state.json.
 *
 * - Writes go to a temp file in the same directory, fsync, and rename into place.
 * - Cross-process updates serialize through an exclusive lockfile with stale-lock recovery.
 * - Valid prior videos.json is snapshotted to videos.json.bak before replacement.
 * - Restrictive 0600 permissions are applied on POSIX.
 * - Monotonic short-code counters prevent code reuse even after archival/removal.
 */
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { PATHS } from "../../config/paths";
import { formatZodIssues } from "../../config/project";
import { HarnessError } from "../../utils/errors";

export const CURRENT_STORAGE_SCHEMA_VERSION = 1;

export const VideoStatusSchema = z.enum([
  "idea",
  "media_validated",
  "upload_in_progress",
  "upload_outcome_unknown",
  "uploaded",
  "bio_pending",
  "published",
  "failed",
  "archived",
]);
export type VideoStatus = z.infer<typeof VideoStatusSchema>;

/** Allowed lifecycle transitions (same-state updates are always permitted for metadata/stats). */
export const ALLOWED_TRANSITIONS: Readonly<Record<VideoStatus, ReadonlySet<VideoStatus>>> = {
  idea: new Set(["media_validated", "upload_in_progress", "uploaded", "failed", "archived"]),
  media_validated: new Set(["upload_in_progress", "failed", "archived"]),
  upload_in_progress: new Set(["uploaded", "bio_pending", "upload_outcome_unknown", "failed"]),
  upload_outcome_unknown: new Set(["uploaded", "bio_pending", "published", "failed", "archived"]),
  uploaded: new Set(["bio_pending", "published", "archived"]),
  bio_pending: new Set(["published", "uploaded", "failed", "archived"]),
  published: new Set(["archived"]),
  failed: new Set(["idea", "media_validated", "upload_in_progress", "bio_pending", "archived"]),
  archived: new Set(["idea"]),
};

export function assertTransition(from: VideoStatus, to: VideoStatus): void {
  if (from === to) return;
  const allowed = ALLOWED_TRANSITIONS[from];
  if (!allowed || !allowed.has(to)) {
    throw new HarnessError(
      "INVALID_TRANSITION",
      `Invalid video lifecycle transition: ${from} -> ${to}`
    );
  }
}

export const VideoRecordSchema = z.object({
  schemaVersion: z.number().int().positive().default(CURRENT_STORAGE_SCHEMA_VERSION),
  id: z.string().regex(/^[A-Z]{1,6}\d+$/),
  createdAt: z.string(),
  updatedAt: z.string(),
  status: VideoStatusSchema,
  categoryId: z.string(),
  categoryLabel: z.string(),
  storeId: z.string(),
  storeLabel: z.string(),
  productName: z.string(),
  productId: z.string().optional(),
  slug: z.string(),
  searchQuery: z.string(),
  productUrl: z.string().url(),
  linkKind: z.enum(["search", "exact"]).default("search"),
  notes: z.string().optional(),
  affiliateLink: z.string().url().optional(),
  // Media metadata (filled in by validate_media / upload_short)
  mediaSha256: z.string().optional(),
  mediaSizeBytes: z.number().int().nonnegative().optional(),
  mediaDurationSec: z.number().nonnegative().optional(),
  // Upload tracking
  uploadStartedAt: z.string().optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  tags: z.array(z.string()).optional(),
  privacyStatus: z.enum(["public", "unlisted", "private"]).optional(),
  youtubeId: z.string().optional(),
  youtubeUrl: z.string().optional(),
  uploadedAt: z.string().optional(),
  // Bio-link sync tracking
  bioSyncedAt: z.string().optional(),
  bioCommitSha: z.string().optional(),
  bioPushError: z.string().optional(),
  // Error / reconciliation tracking
  lastError: z.string().optional(),
  lastErrorCode: z.string().optional(),
  // Stats sync (unavailable=true distinguishes hidden/deleted from genuine zero)
  views: z.number().int().nonnegative().default(0),
  likes: z.number().int().nonnegative().default(0),
  comments: z.number().int().nonnegative().default(0),
  statsUnavailable: z.boolean().default(false),
  lastSyncedAt: z.string().optional(),
});

export type VideoRecord = z.infer<typeof VideoRecordSchema>;

export const HarnessStateSchema = z.object({
  schemaVersion: z.number().int().positive().default(1),
  /** Highest allocated numeric suffix per short-code prefix (monotonic, never decreases). */
  counters: z.record(z.string(), z.number().int().nonnegative()).default({}),
  /** Timestamp of last accepted critic/playbook change (for cooldown enforcement). */
  lastCriticChangeAt: z.string().optional(),
});
export type HarnessState = z.infer<typeof HarnessStateSchema>;

export class StorageError extends HarnessError {
  constructor(message: string) {
    super("STORAGE_ERROR", message);
    this.name = "StorageError";
  }
}

function tryChmod600(filePath: string): void {
  if (process.platform === "win32") return;
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    /* ignore on filesystems that disallow chmod */
  }
}

export function atomicWriteJson(
  filePath: string,
  data: unknown,
  opts: { backup?: boolean } = {}
): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`);
  const json = JSON.stringify(data, null, 2) + "\n";
  let fd: number | null = null;
  try {
    fd = fs.openSync(tmpPath, "w", 0o600);
    fs.writeFileSync(fd, json, "utf8");
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    tryChmod600(tmpPath);

    if (opts.backup && fs.existsSync(filePath)) {
      const bakPath = `${filePath}.bak`;
      try {
        fs.copyFileSync(filePath, bakPath);
        tryChmod600(bakPath);
      } catch {
        /* best-effort backup; do not block primary atomic write */
      }
    }

    try {
      fs.renameSync(tmpPath, filePath);
    } catch {
      // Windows can refuse rename over an existing file in rare cases.
      fs.copyFileSync(tmpPath, filePath);
      fs.unlinkSync(tmpPath);
    }
    tryChmod600(filePath);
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

export interface LockOptions {
  timeoutMs?: number;
  staleMs?: number;
  pollMs?: number;
}

function sleepSync(ms: number): void {
  const sab = new SharedArrayBuffer(4);
  const view = new Int32Array(sab);
  Atomics.wait(view, 0, 0, ms);
}

/**
 * Execute `fn` while holding an exclusive lockfile adjacent to `targetFile`.
 * Safely recovers stale locks older than `staleMs`.
 */
export function withFileLock<T>(
  lockPath: string,
  fn: () => T,
  opts: LockOptions = {}
): T {
  const timeoutMs = opts.timeoutMs ?? 5_000;
  const staleMs = opts.staleMs ?? 30_000;
  const pollMs = opts.pollMs ?? 25;
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });

  const deadline = Date.now() + timeoutMs;
  let acquired = false;
  while (!acquired) {
    try {
      const fd = fs.openSync(lockPath, "wx", 0o600);
      fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }), "utf8");
      fs.closeSync(fd);
      acquired = true;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "EEXIST") {
        throw new StorageError(`Could not acquire lock ${lockPath}: ${(err as Error).message}`);
      }
      // Check for stale lock
      try {
        const stat = fs.statSync(lockPath);
        if (Date.now() - stat.mtimeMs > staleMs) {
          fs.unlinkSync(lockPath);
          continue;
        }
      } catch {
        // Lock disappeared between open and stat; retry immediately.
        continue;
      }
      if (Date.now() >= deadline) {
        throw new StorageError(
          `Timed out waiting for storage lock (${lockPath}) after ${timeoutMs}ms.`
        );
      }
      sleepSync(pollMs);
    }
  }

  try {
    return fn();
  } finally {
    try {
      fs.unlinkSync(lockPath);
    } catch {
      /* ignore if already cleaned */
    }
  }
}

export function loadVideos(filePath: string = PATHS.videosFile): VideoRecord[] {
  if (!fs.existsSync(filePath)) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (err) {
    throw new StorageError(
      `videos storage is not valid JSON (${(err as Error).message}). ` +
        `Fix or restore it from backup (${filePath}.bak): ${filePath}`
    );
  }
  const parsed = z.array(VideoRecordSchema).safeParse(raw);
  if (!parsed.success) {
    throw new StorageError(
      formatZodIssues(`videos storage failed schema validation: ${filePath}`, parsed.error)
    );
  }
  return parsed.data;
}

export function saveVideos(videos: VideoRecord[], filePath: string = PATHS.videosFile): void {
  atomicWriteJson(filePath, videos, { backup: true });
}

export function loadState(stateFile: string = PATHS.stateFile): HarnessState {
  if (!fs.existsSync(stateFile)) {
    return { schemaVersion: 1, counters: {} };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(stateFile, "utf8"));
  } catch (err) {
    throw new StorageError(
      `state file is not valid JSON (${(err as Error).message}). Fix or restore: ${stateFile}`
    );
  }
  const parsed = HarnessStateSchema.safeParse(raw);
  if (!parsed.success) {
    throw new StorageError(
      formatZodIssues(`state file failed schema validation: ${stateFile}`, parsed.error)
    );
  }
  return parsed.data;
}

export function saveState(state: HarnessState, stateFile: string = PATHS.stateFile): void {
  atomicWriteJson(stateFile, state, { backup: true });
}

export function lockPathFor(videosFile: string = PATHS.videosFile): string {
  return path.join(path.dirname(videosFile), `.${path.basename(videosFile)}.lock`);
}

export function statePathFor(videosFile: string = PATHS.videosFile): string {
  return videosFile === PATHS.videosFile
    ? PATHS.stateFile
    : path.join(path.dirname(videosFile), "state.json");
}

/** Run a read-modify-write mutation on videos.json under an exclusive file lock. */
export function mutateVideos<T>(
  mutator: (videos: VideoRecord[], state: HarnessState) => {
    videos?: VideoRecord[];
    state?: HarnessState;
    result: T;
  },
  filePath: string = PATHS.videosFile,
  lockOpts?: LockOptions
): T {
  const lockFile = lockPathFor(filePath);
  const stateFile = statePathFor(filePath);
  return withFileLock(
    lockFile,
    () => {
      const videos = loadVideos(filePath);
      const state = loadState(stateFile);
      const out = mutator(videos, state);
      if (out.videos) saveVideos(out.videos, filePath);
      if (out.state) saveState(out.state, stateFile);
      return out.result;
    },
    lockOpts
  );
}

export function parseCodeNumber(id: string, prefix: string): number {
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`^${escaped}(\\d+)$`, "i").exec(id.trim());
  return m ? Number(m[1]) : 0;
}

export function nextVideoId(
  videos: VideoRecord[],
  prefix = "V",
  state?: HarnessState
): string {
  const cleanPrefix = prefix.trim().toUpperCase() || "V";
  const fromRecords = videos.reduce((acc, v) => Math.max(acc, parseCodeNumber(v.id, cleanPrefix)), 0);
  const fromState = state?.counters[cleanPrefix] ?? 0;
  const nextNum = Math.max(fromRecords, fromState) + 1;
  return `${cleanPrefix}${nextNum}`;
}

export function bumpCounter(state: HarnessState, id: string, prefix = "V"): HarnessState {
  const cleanPrefix = prefix.trim().toUpperCase() || "V";
  const num = parseCodeNumber(id, cleanPrefix);
  const current = state.counters[cleanPrefix] ?? 0;
  if (num <= current) return state;
  return {
    ...state,
    counters: {
      ...state.counters,
      [cleanPrefix]: num,
    },
  };
}

export function findVideoById(videos: VideoRecord[], id: string): VideoRecord | undefined {
  const wanted = id.trim().toUpperCase();
  return videos.find((v) => v.id.toUpperCase() === wanted);
}

/** Insert or replace a record by id, preserving creation order (newest appended). */
export function upsertVideo(videos: VideoRecord[], record: VideoRecord): VideoRecord[] {
  const idx = videos.findIndex((v) => v.id.toUpperCase() === record.id.toUpperCase());
  if (idx === -1) return [...videos, record];
  const copy = [...videos];
  copy[idx] = record;
  return copy;
}
