/**
 * Read-only legacy data import utility.
 *
 * Usage:
 *   node dist/cli/import-legacy.js --source /path/to/legacy-videos.json [--dry-run] [--target /path/to/videos.json]
 *
 * Reads the legacy export without modifying it, maps compatible records into
 * VideoRecord format (preserving short codes, YouTube IDs, affiliate URLs, and
 * historical stats), detects duplicates, and atomically writes only to the new
 * application storage.
 */
import fs from "node:fs";
import path from "node:path";
import { PATHS } from "../config/paths";
import {
  bumpCounter,
  findVideoById,
  loadVideos,
  mutateVideos,
  upsertVideo,
  type VideoRecord,
} from "../modules/storage/videos";
import { normalizeForCompare, sanitizeText, slugify } from "../utils/sanitize";

interface LegacyRow {
  id?: string;
  code?: string;
  productName?: string;
  product?: string;
  title?: string;
  categoryId?: string;
  category?: string;
  storeId?: string;
  store?: string;
  productUrl?: string;
  url?: string;
  affiliateLink?: string;
  youtubeId?: string;
  youtubeUrl?: string;
  views?: number;
  likes?: number;
  comments?: number;
  createdAt?: string;
  uploadedAt?: string;
  notes?: string;
}

export interface ImportSummary {
  dryRun: boolean;
  sourceFile: string;
  targetFile: string;
  totalSourceRows: number;
  imported: number;
  skippedDuplicates: number;
  incompatible: Array<{ index: number; reason: string }>;
}

function parseUrlSafe(raw: string | undefined): string | undefined {
  if (!raw?.trim()) return undefined;
  try {
    const u = new URL(raw.trim());
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

export function importLegacyVideos(
  sourceFile: string,
  opts: { dryRun?: boolean; targetFile?: string } = {}
): ImportSummary {
  const dryRun = Boolean(opts.dryRun);
  const absSource = path.resolve(sourceFile);
  const absTarget = path.resolve(opts.targetFile ?? PATHS.videosFile);

  if (!fs.existsSync(absSource)) {
    throw new Error(`Source legacy file not found: ${absSource}`);
  }
  const raw = JSON.parse(fs.readFileSync(absSource, "utf8")) as unknown;
  const rows: unknown[] = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && Array.isArray((raw as { videos?: unknown[] }).videos)
      ? (raw as { videos: unknown[] }).videos
      : (() => {
          throw new Error("Legacy export must be a JSON array or an object with a `videos` array.");
        })();

  const existing = loadVideos(absTarget);
  const seenNames = new Set(existing.map((v) => normalizeForCompare(v.productName)));
  const seenYtIds = new Set(existing.map((v) => v.youtubeId).filter(Boolean));
  const toAdd: VideoRecord[] = [];
  const incompatible: ImportSummary["incompatible"] = [];
  let skippedDuplicates = 0;

  rows.forEach((item, index) => {
    if (!item || typeof item !== "object") {
      incompatible.push({ index, reason: "row is not an object" });
      return;
    }
    const row = item as LegacyRow;
    const rawId = (row.id ?? row.code ?? "").toString().replace(/^#/, "").trim().toUpperCase();
    if (!/^[A-Z]{1,6}\d+$/.test(rawId)) {
      incompatible.push({ index, reason: `invalid or missing short code "${rawId}"` });
      return;
    }
    const productName = sanitizeText(row.productName ?? row.product ?? row.title ?? "", {
      maxLength: 140,
    });
    if (productName.length < 2) {
      incompatible.push({ index, reason: `missing product name for ${rawId}` });
      return;
    }
    const productUrl = parseUrlSafe(row.productUrl ?? row.url ?? row.affiliateLink);
    if (!productUrl) {
      incompatible.push({ index, reason: `missing or invalid productUrl for ${rawId}` });
      return;
    }
    const affiliateLink = parseUrlSafe(row.affiliateLink);
    const youtubeId = row.youtubeId?.trim() || undefined;

    if (
      findVideoById([...existing, ...toAdd], rawId) ||
      (youtubeId && seenYtIds.has(youtubeId)) ||
      seenNames.has(normalizeForCompare(productName))
    ) {
      skippedDuplicates++;
      return;
    }

    const now = new Date().toISOString();
    const createdAt = row.createdAt && !Number.isNaN(Date.parse(row.createdAt)) ? row.createdAt : now;
    const uploadedAt =
      row.uploadedAt && !Number.isNaN(Date.parse(row.uploadedAt)) ? row.uploadedAt : undefined;
    const categoryRaw = sanitizeText(row.categoryId ?? row.category ?? "general", { maxLength: 60 });
    const storeRaw = sanitizeText(row.storeId ?? row.store ?? "store", { maxLength: 60 });

    const rec: VideoRecord = {
      schemaVersion: 1,
      id: rawId,
      createdAt,
      updatedAt: now,
      status: youtubeId ? "uploaded" : "idea",
      categoryId: slugify(categoryRaw, 40),
      categoryLabel: sanitizeText(row.category ?? categoryRaw, { maxLength: 80 }),
      storeId: slugify(storeRaw, 40),
      storeLabel: sanitizeText(row.store ?? storeRaw, { maxLength: 80 }),
      productName,
      slug: slugify(productName),
      searchQuery: productName,
      productUrl,
      linkKind: "search",
      ...(row.notes ? { notes: sanitizeText(row.notes, { multiline: true, maxLength: 1000 }) } : {}),
      ...(affiliateLink ? { affiliateLink } : {}),
      ...(youtubeId
        ? {
            youtubeId,
            youtubeUrl: row.youtubeUrl ?? `https://www.youtube.com/shorts/${youtubeId}`,
            uploadedAt: uploadedAt ?? createdAt,
          }
        : {}),
      views: Math.max(0, Math.floor(Number(row.views ?? 0) || 0)),
      likes: Math.max(0, Math.floor(Number(row.likes ?? 0) || 0)),
      comments: Math.max(0, Math.floor(Number(row.comments ?? 0) || 0)),
      statsUnavailable: false,
    };
    seenNames.add(normalizeForCompare(productName));
    if (youtubeId) seenYtIds.add(youtubeId);
    toAdd.push(rec);
  });

  if (!dryRun && toAdd.length > 0) {
    mutateVideos((curr, state) => {
      let nextVideos = curr;
      let nextState = state;
      for (const rec of toAdd) {
        nextVideos = upsertVideo(nextVideos, rec);
        const prefix = rec.id.replace(/\d+$/, "");
        nextState = bumpCounter(nextState, rec.id, prefix);
      }
      return { videos: nextVideos, state: nextState, result: undefined };
    }, absTarget);
  }

  return {
    dryRun,
    sourceFile: absSource,
    targetFile: absTarget,
    totalSourceRows: rows.length,
    imported: toAdd.length,
    skippedDuplicates,
    incompatible,
  };
}

function main(): void {
  const args = process.argv.slice(2);
  const srcIdx = args.indexOf("--source");
  const tgtIdx = args.indexOf("--target");
  const dryRun = args.includes("--dry-run");

  if (srcIdx === -1 || !args[srcIdx + 1]) {
    console.error(
      "Usage: node dist/cli/import-legacy.js --source <legacy.json> [--target <videos.json>] [--dry-run]"
    );
    process.exit(1);
  }
  const source = args[srcIdx + 1] as string;
  const target = tgtIdx !== -1 ? args[tgtIdx + 1] : undefined;
  const summary = importLegacyVideos(source, { dryRun, targetFile: target });
  console.log(JSON.stringify(summary, null, 2));
}

if (require.main === module) {
  main();
}
