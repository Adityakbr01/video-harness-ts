/** Configurable recent-video dedup window (default 25) for product names, ids, and URLs. */
import type { VideoRecord } from "../storage/videos";
import { normalizeForCompare, slugify } from "../../utils/sanitize";

export const RECENT_WINDOW = 25;

/** Most recent records (by createdAt, then numeric id), capped at `limit`. */
export function recentVideos(videos: VideoRecord[], limit: number = RECENT_WINDOW): VideoRecord[] {
  return [...videos]
    .filter((v) => v.status !== "archived")
    .sort((a, b) => {
      const t = a.createdAt.localeCompare(b.createdAt);
      if (t !== 0) return t;
      return idNumber(a.id) - idNumber(b.id);
    })
    .slice(-limit);
}

function idNumber(id: string): number {
  const m = /(\d+)$/.exec(id);
  return m ? Number(m[1]) : 0;
}

function wordsOf(s: string): string[] {
  return normalizeForCompare(s).split(" ").filter(Boolean);
}

function canonicalUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const u = new URL(raw);
    u.hash = "";
    return u.toString().replace(/\/+$/, "").toLowerCase();
  } catch {
    return undefined;
  }
}

export interface DuplicateCheckInput {
  productName: string;
  productId?: string;
  productUrl?: string;
}

export interface DuplicateMatch {
  record: VideoRecord;
  reason: "product_id" | "url" | "slug" | "normalized_name" | "word_overlap";
}

/**
 * Check `candidate` against recent records using exact productId, canonical URL,
 * slug, normalized name, or strong word overlap (80%+ of shorter name's words).
 */
export function findDuplicateDetailed(
  candidate: string | DuplicateCheckInput,
  recent: VideoRecord[]
): DuplicateMatch | undefined {
  const input: DuplicateCheckInput =
    typeof candidate === "string" ? { productName: candidate } : candidate;
  const candNorm = normalizeForCompare(input.productName);
  const candSlug = candNorm ? slugify(input.productName) : "";
  const candWords = candNorm ? wordsOf(input.productName) : [];
  const candPid = input.productId?.trim().toLowerCase();
  const candUrl = canonicalUrl(input.productUrl);

  for (const v of recent) {
    if (candPid && v.productId && v.productId.trim().toLowerCase() === candPid) {
      return { record: v, reason: "product_id" };
    }
    if (candUrl) {
      const recUrl = canonicalUrl(v.affiliateLink ?? v.productUrl);
      if (recUrl && recUrl === candUrl) return { record: v, reason: "url" };
    }
    if (!candNorm) continue;
    if (slugify(v.productName) === candSlug) return { record: v, reason: "slug" };
    if (normalizeForCompare(v.productName) === candNorm) {
      return { record: v, reason: "normalized_name" };
    }
    const recWords = wordsOf(v.productName);
    if (recWords.length && candWords.length) {
      const set = new Set(recWords);
      const hits = candWords.filter((w) => set.has(w)).length;
      const minLen = Math.min(recWords.length, candWords.length);
      if (minLen >= 2 && hits / minLen >= 0.8) {
        return { record: v, reason: "word_overlap" };
      }
    }
  }
  return undefined;
}

export function findDuplicate(
  candidate: string,
  recent: VideoRecord[]
): VideoRecord | undefined {
  return findDuplicateDetailed(candidate, recent)?.record;
}
