/**
 * Template-based affiliate/store URL builder.
 * Zero networks are hardcoded: everything comes from project.config.json.
 */
import type { StoreConfig } from "../../config/project";
import { slugify } from "../../utils/sanitize";

export interface BuildUrlInput {
  productName: string;
  searchQuery?: string;
  productId?: string;
  affiliateTag?: string;
  env?: NodeJS.ProcessEnv;
}

export interface BuiltUrlResult {
  url: string;
  slug: string;
  searchQuery: string;
  linkKind: "search" | "exact";
}

function assertSafeUrl(
  raw: string,
  opts: { requireHttps?: boolean; allowedDomains?: string[]; label?: string } = {}
): string {
  const label = opts.label ?? "URL";
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`${label} is not a valid URL: ${raw}`);
  }
  const requireHttps = opts.requireHttps ?? true;
  if (requireHttps && parsed.protocol !== "https:") {
    throw new Error(`${label} must use https:// (got ${parsed.protocol})`);
  }
  if (!requireHttps && parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`${label} must use http:// or https:// (got ${parsed.protocol})`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(`${label} must not contain embedded credentials`);
  }
  if (opts.allowedDomains && opts.allowedDomains.length > 0) {
    const host = parsed.hostname.toLowerCase();
    const ok = opts.allowedDomains.some((d) => {
      const domain = d.trim().toLowerCase().replace(/^\.+/, "");
      return domain.length > 0 && (host === domain || host.endsWith(`.${domain}`));
    });
    if (!ok) {
      throw new Error(
        `${label} host "${host}" is not in allowedDomains (${opts.allowedDomains.join(", ")})`
      );
    }
  }
  return parsed.toString();
}

/**
 * Supported placeholders:
 *   {{query}}          URL-encoded search query (defaults to productName)
 *   {{slug}}           URL-safe, hyphenated product slug
 *   {{product}}        URL-encoded product name
 *   {{product_id}}     URL-encoded exact product identifier (when provided)
 *   {{affiliate_tag}}  URL-encoded affiliate tag (from input or store.affiliateTagEnv)
 */
export function buildStoreUrlDetailed(store: StoreConfig, input: BuildUrlInput): BuiltUrlResult {
  const productName = input.productName.trim();
  if (!productName) throw new Error("productName must not be empty");
  const searchQuery = (input.searchQuery ?? productName).trim() || productName;
  const slug = slugify(productName);
  const env = input.env ?? process.env;
  const tag =
    input.affiliateTag?.trim() ||
    (store.affiliateTagEnv ? env[store.affiliateTagEnv]?.trim() : undefined);

  let rendered = store.urlTemplate
    .replace(/\{\{\s*query\s*\}\}/g, encodeURIComponent(searchQuery))
    .replace(/\{\{\s*product\s*\}\}/g, encodeURIComponent(productName))
    .replace(/\{\{\s*slug\s*\}\}/g, encodeURIComponent(slug));

  if (input.productId?.trim()) {
    rendered = rendered.replace(
      /\{\{\s*product_id\s*\}\}/g,
      encodeURIComponent(input.productId.trim())
    );
  }
  if (tag) {
    rendered = rendered.replace(/\{\{\s*affiliate_tag\s*\}\}/g, encodeURIComponent(tag));
  }

  const unresolved = rendered.match(/\{\{[^}]+\}\}/g);
  if (unresolved && unresolved.length > 0) {
    throw new Error(
      `Store URL template has unresolved placeholder(s): ${[...new Set(unresolved)].join(", ")}` +
        (unresolved.some((p) => p.includes("affiliate_tag")) && store.affiliateTagEnv
          ? ` (set ${store.affiliateTagEnv} in .env)`
          : "")
    );
  }

  const url = assertSafeUrl(rendered, {
    requireHttps: store.requireHttps ?? true,
    allowedDomains: store.allowedDomains,
    label: "Store URL",
  });

  return {
    url,
    slug,
    searchQuery,
    linkKind: store.linkKind ?? "search",
  };
}

export function buildStoreUrl(store: StoreConfig, input: BuildUrlInput): string {
  return buildStoreUrlDetailed(store, input).url;
}

/** Validate a user-supplied affiliate URL override. */
export function normalizeAffiliateLink(
  raw: string | undefined,
  opts: { requireHttps?: boolean; allowedDomains?: string[] } = {}
): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  return assertSafeUrl(trimmed, {
    requireHttps: opts.requireHttps ?? true,
    allowedDomains: opts.allowedDomains,
    label: "affiliateLink",
  });
}
