/** Build YouTube title / description / CTA text with sanitization. */
import type { ProjectConfig } from "../../config/project";
import { sanitizeText, truncate } from "../../utils/sanitize";

export const YOUTUBE_TITLE_LIMIT = 100;
export const YOUTUBE_DESCRIPTION_LIMIT = 5000;
export const YOUTUBE_TAG_LIMIT = 500;

export interface CtaContext {
  id: string;
  handle?: string;
  channelName?: string;
  bioUrl?: string;
}

/** Render the configured bio CTA. Shorts description links are NOT clickable, so a code is used. */
export function renderBioCta(template: string, ctx: CtaContext): string {
  return sanitizeText(
    template
      .replace(/\{\{\s*id\s*\}\}/gi, ctx.id)
      .replace(/\{\{\s*handle\s*\}\}/gi, ctx.handle ?? "")
      .replace(/\{\{\s*channel\s*\}\}/gi, ctx.channelName ?? "")
      .replace(/\{\{\s*bioUrl\s*\}\}/gi, ctx.bioUrl ?? ""),
    { maxLength: 300 }
  );
}

export function buildVideoTitle(rawTitle: string): string {
  let title = sanitizeText(rawTitle);
  if (!title) title = "Untitled Short";
  const hasShorts = /#shorts\b/i.test(title);
  if (!hasShorts) {
    const room = YOUTUBE_TITLE_LIMIT - " #Shorts".length;
    title = `${truncate(title, room)} #Shorts`;
  }
  return truncate(title, YOUTUBE_TITLE_LIMIT);
}

export interface DescriptionInput {
  config: ProjectConfig;
  /** The short code viewers look for on the bio page, e.g. V12. */
  id: string;
  /** Free-form description written by the agent (sanitized). */
  body?: string;
  /** Affiliate / product link for this item, if any. */
  affiliateLink?: string;
  /** Override config.defaults.includeAffiliateLinkInDescription. */
  includeAffiliateLink?: boolean;
  extraTags?: string[];
}

export function buildVideoDescription(input: DescriptionInput): string {
  const { config } = input;
  const channel = config.channel;
  const includeLink =
    input.includeAffiliateLink ?? config.defaults.includeAffiliateLinkInDescription;

  const cta = renderBioCta(channel.bioCtaTemplate, {
    id: input.id,
    handle: channel.handle,
    channelName: channel.name,
    bioUrl: channel.bioUrl,
  });

  const parts: string[] = [cta];
  const body = sanitizeText(input.body ?? "", { multiline: true, maxLength: 3000 });
  if (body) parts.push(body);
  if (includeLink && input.affiliateLink) {
    parts.push(`Product link: ${input.affiliateLink}`);
  }
  parts.push(sanitizeText(channel.disclosure, { maxLength: 300 }));

  const tagList = dedupeTags([...(config.defaults.tags ?? []), ...(input.extraTags ?? [])]);
  if (tagList.length) {
    parts.push(tagList.map((t) => `#${t.replace(/[^A-Za-z0-9_]/g, "")}`).filter((t) => t.length > 1).join(" "));
  }

  return truncate(parts.filter(Boolean).join("\n\n"), YOUTUBE_DESCRIPTION_LIMIT);
}

/** Normalize tags: strip '#', collapse whitespace, dedupe case-insensitively, respect YouTube's 500-char cap. */
export function dedupeTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  let total = 0;
  for (const raw of tags) {
    const tag = sanitizeText(String(raw).replace(/^#+/, "")).replace(/[^A-Za-z0-9 _-]/g, "");
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    const added = (out.length ? 1 : 0) + tag.length;
    if (total + added > YOUTUBE_TAG_LIMIT) break;
    seen.add(key);
    out.push(tag);
    total += added;
  }
  return out;
}
