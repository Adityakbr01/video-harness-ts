/**
 * Deterministic media validation before upload.
 *
 * - Prevents path traversal and symlink escapes outside allowed media directories.
 * - Streams SHA-256 fingerprint so large MP4s are never loaded into memory.
 * - Uses ffprobe (when available) to inspect duration, resolution, and codecs.
 */
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { PATHS } from "../../config/paths";
import type { ProjectConfig } from "../../config/project";
import { HarnessError } from "../../utils/errors";
import type { VideoRecord } from "../storage/videos";

export interface MediaProbeResult {
  filePath: string;
  extension: string;
  sizeBytes: number;
  sha256: string;
  durationSec?: number;
  width?: number;
  height?: number;
  codec?: string;
  isVertical?: boolean;
  ffprobeAvailable: boolean;
  duplicateOfRecordId?: string;
  warnings: string[];
}

function resolveAllowedRoots(config: ProjectConfig, extraAllowedDirs: string[] = []): string[] {
  const raw = [PATHS.tmpDir, PATHS.mediaDir, ...config.media.allowedDirs, ...extraAllowedDirs];
  const roots: string[] = [];
  for (const dir of raw) {
    if (!dir?.trim()) continue;
    const abs = path.resolve(dir);
    try {
      roots.push(fs.realpathSync(abs));
    } catch {
      roots.push(abs);
    }
  }
  return roots;
}

function isInsideRoot(target: string, root: string): boolean {
  const rel = path.relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export async function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

function tryFfprobe(filePath: string): {
  available: boolean;
  durationSec?: number;
  width?: number;
  height?: number;
  codec?: string;
} {
  try {
    const out = execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=width,height,codec_name:format=duration",
        "-of",
        "json",
        filePath,
      ],
      { encoding: "utf8", timeout: 10_000, stdio: ["ignore", "pipe", "pipe"] }
    );
    const parsed = JSON.parse(out) as {
      streams?: Array<{ width?: number; height?: number; codec_name?: string }>;
      format?: { duration?: string };
    };
    const stream = parsed.streams?.[0];
    const dur = parsed.format?.duration ? Number(parsed.format.duration) : undefined;
    return {
      available: true,
      width: stream?.width,
      height: stream?.height,
      codec: stream?.codec_name,
      durationSec: dur && Number.isFinite(dur) ? Number(dur.toFixed(2)) : undefined,
    };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      return { available: false };
    }
    return { available: true };
  }
}

export async function validateMediaFile(
  filePath: string,
  config: ProjectConfig,
  opts: {
    existingVideos?: VideoRecord[];
    extraAllowedDirs?: string[];
    enforceAllowedDirs?: boolean;
  } = {}
): Promise<MediaProbeResult> {
  if (!filePath || !filePath.trim()) {
    throw new HarnessError("MEDIA_INVALID", "Video filePath must not be empty.");
  }

  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    throw new HarnessError(
      "MEDIA_INVALID",
      `Video file not found: ${resolved}. Render your 9:16 clip first and pass its absolute path.`
    );
  }

  let realPath: string;
  try {
    realPath = fs.realpathSync(resolved);
  } catch (err) {
    throw new HarnessError(
      "MEDIA_INVALID",
      `Could not resolve video path ${resolved}: ${(err as Error).message}`
    );
  }

  const enforce = opts.enforceAllowedDirs ?? true;
  if (enforce) {
    const roots = resolveAllowedRoots(config, opts.extraAllowedDirs);
    if (!roots.some((r) => isInsideRoot(realPath, r))) {
      throw new HarnessError(
        "MEDIA_INVALID",
        `Video path is outside permitted media directories (${roots.join(", ")}). ` +
          `Place clips in tmp/ or media/, or add the directory (e.g. ~/.hermes/cache/videos) to media.allowedDirs in project.config.json.`
      );
    }
  }

  const stat = fs.lstatSync(realPath);
  if (!stat.isFile() || stat.size === 0) {
    throw new HarnessError("MEDIA_INVALID", `Video path is not a non-empty regular file: ${realPath}`);
  }

  const ext = path.extname(realPath).toLowerCase();
  const allowedExts = new Set(config.media.allowedExtensions.map((e) => e.toLowerCase()));
  if (!allowedExts.has(ext)) {
    throw new HarnessError(
      "MEDIA_INVALID",
      `Unsupported video extension "${ext}". Allowed: ${[...allowedExts].join(", ")}`
    );
  }

  const maxBytes = config.media.maxFileSizeMb * 1024 * 1024;
  if (stat.size > maxBytes) {
    throw new HarnessError(
      "MEDIA_INVALID",
      `Video file exceeds maxFileSizeMb (${config.media.maxFileSizeMb} MB): ${(stat.size / (1024 * 1024)).toFixed(1)} MB`
    );
  }

  const sha256 = await sha256File(realPath);
  const warnings: string[] = [];

  const dupRecord = opts.existingVideos?.find(
    (v) => v.mediaSha256 && v.mediaSha256 === sha256 && Boolean(v.youtubeId)
  );
  if (dupRecord) {
    warnings.push(`Identical media bytes already uploaded as ${dupRecord.id} (${dupRecord.youtubeId}).`);
  }

  const probe = tryFfprobe(realPath);
  if (!probe.available) {
    warnings.push("ffprobe not found on PATH; duration and aspect ratio were not inspected.");
  } else {
    if (probe.durationSec !== undefined && probe.durationSec > config.media.maxDurationSeconds) {
      throw new HarnessError(
        "MEDIA_INVALID",
        `Video duration ${probe.durationSec}s exceeds maxDurationSeconds (${config.media.maxDurationSeconds}s).`
      );
    }
    if (probe.width && probe.height && probe.width > probe.height) {
      warnings.push(
        `Video is landscape (${probe.width}x${probe.height}); YouTube Shorts require vertical (9:16) or square framing.`
      );
    }
  }

  return {
    filePath: realPath,
    extension: ext,
    sizeBytes: stat.size,
    sha256,
    ...(probe.durationSec !== undefined ? { durationSec: probe.durationSec } : {}),
    ...(probe.width !== undefined ? { width: probe.width } : {}),
    ...(probe.height !== undefined ? { height: probe.height } : {}),
    ...(probe.codec ? { codec: probe.codec } : {}),
    ...(probe.width && probe.height ? { isVertical: probe.height >= probe.width } : {}),
    ffprobeAvailable: probe.available,
    ...(dupRecord ? { duplicateOfRecordId: dupRecord.id } : {}),
    warnings,
  };
}
