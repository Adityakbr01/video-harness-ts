/** Small, dependency-free sanitizers and secret redaction helpers. */

/** Remove control characters and normalize whitespace. Keeps newlines when multiline=true. */
export function sanitizeText(input: string, opts: { multiline?: boolean; maxLength?: number } = {}): string {
  const multiline = opts.multiline ?? false;
  let out = String(input ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\r\n?/g, "\n");
  if (multiline) {
    out = out
      .split("\n")
      .map((line) => line.replace(/[ \t]+/g, " ").trim())
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  } else {
    out = out.replace(/\s+/g, " ").trim();
  }
  if (opts.maxLength !== undefined && out.length > opts.maxLength) {
    out = out.slice(0, opts.maxLength).trimEnd();
  }
  return out;
}

/** URL-safe slug: lowercase ascii, hyphen separated. Falls back to "item". */
export function slugify(input: string, maxLength = 60): string {
  const slug = String(input ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLength)
    .replace(/-+$/g, "");
  return slug || "item";
}

/** Normalize a product name for duplicate detection. */
export function normalizeForCompare(input: string): string {
  return String(input ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Escape characters that could break simple templating / HTML bio pages. */
export function escapeHtml(input: string): string {
  return String(input ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Trim to a maximum length on a word boundary where possible. */
export function truncate(input: string, maxLength: number): string {
  const s = String(input ?? "");
  if (s.length <= maxLength) return s;
  const cut = s.slice(0, Math.max(0, maxLength - 1));
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > maxLength * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd() + "…";
}

const SENSITIVE_ENV_PATTERN = /(TOKEN|SECRET|API_KEY|KEY_\d+|PASSWORD|CREDENTIAL|CLIENT_ID)/i;

/**
 * Redact known secret environment values and common credential patterns from
 * logs, exceptions, and MCP error payloads. Never reveals prefixes or suffixes.
 */
export function redactSecrets(input: string, env: NodeJS.ProcessEnv = process.env): string {
  let out = String(input ?? "");
  for (const [key, value] of Object.entries(env)) {
    if (!SENSITIVE_ENV_PATTERN.test(key)) continue;
    const trimmed = value?.trim();
    if (!trimmed || trimmed.length < 6) continue;
    if (out.includes(trimmed)) {
      out = out.split(trimmed).join(`[REDACTED:${key}]`);
    }
  }
  out = out.replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer [REDACTED]");
  return out;
}
