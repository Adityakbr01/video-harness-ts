/**
 * Template-based affiliate/store URL builder.
 * Zero networks are hardcoded: everything comes from project.config.json.
 */
import type { StoreConfig } from "../../config/project";
import { slugify } from "../../utils/sanitize";

export interface BuildUrlInput {
  productName: string;
  searchQuery?: string;
}

/**
 * Supported placeholders:
 *   {{query}}  URL-encoded search query (defaults to productName)
 *   {{slug}}   URL-safe product slug
 *   {{product}} URL-encoded product name
 */
export function buildStoreUrl(store: StoreConfig, input: BuildUrlInput): string {
  const productName = input.productName.trim();
  if (!productName) throw new Error("productName must not be empty");
  const query = (input.searchQuery ?? productName).trim() || productName;
  const slug = slugify(productName);

  const url = store.urlTemplate
    .replace(/\{\{\s*query\s*\}\}/g, encodeURIComponent(query))
    .replace(/\{\{\s*product\s*\}\}/g, encodeURIComponent(productName))
    .replace(/\{\{\s*slug\s*\}\}/g, encodeURIComponent(slug));

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`Store URL template produced an invalid URL: ${url}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Store URL must use http(s): ${url}`);
  }
  return parsed.toString();
}

/** Validate a user-supplied affiliate URL override. */
export function normalizeAffiliateLink(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`affiliateLink is not a valid URL: ${trimmed}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("affiliateLink must use http or https");
  }
  return parsed.toString();
}
