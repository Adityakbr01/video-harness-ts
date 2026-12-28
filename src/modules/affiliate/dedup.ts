/** 25-video dedup window for product names / slugs. */
import type { VideoRecord } from "../storage/videos";
import { normalizeForCompare, slugify } from "../../utils/sanitize";

export const RECENT_WINDOW = 25;

/** Most recent records (by createdAt, then id), capped at `limit`. */
export function recentVideos(videos: VideoRecord[], limit: number = RECENT_WINDOW): VideoRecord[] {
  return [...videos]
    .sort((a, b) => {
      const t = a.createdAt.localeCompare(b.createdAt);
      if (t !== 0) return t;
      return idNumber(a.id) - idNumber(b.id);
    })
    .slice(-limit);
}

function idNumber(id: string): number {
  const m = /^V(\d+)$/i.exec(id);
  return m ? Number(m[1]) : 0;
}

function wordsOf(s: string): string[] {
  return normalizeForCompare(s).split(" ").filter(Boolean);
}

/**
 * True when `candidate` matches any of the recent records by slug, normalized
 * name, or strong containment (e.g. "aesthetic lamp under 999" vs "aesthetic lamp").
 */
export function findDuplicate(
  candidate: string,
  recent: VideoRecord[]
): VideoRecord | undefined {
  const candNorm = normalizeForCompare(candidate);
  if (!candNorm) return undefined;
  const candSlug = slugify(candidate);
  const candWords = wordsOf(candidate);

  for (const v of recent) {
    if (slugify(v.productName) === candSlug) return v;
    if (normalizeForCompare(v.productName) === candNorm) return v;
    // Word overlap: 80%+ of the shorter name's words are present.
    const recWords = wordsOf(v.productName);
    if (recWords.length && candWords.length) {
      const set = new Set(recWords);
      const hits = candWords.filter((w) => set.has(w)).length;
      const minLen = Math.min(recWords.length, candWords.length);
      if (minLen >= 2 && hits / minLen >= 0.8) return v;
    }
  }
  return undefined;
}
