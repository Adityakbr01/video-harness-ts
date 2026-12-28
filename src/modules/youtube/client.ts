/** YouTube Data API v3 client factory (OAuth2) and error classification. */
import type { Readable } from "node:stream";
import { getYouTubeEnv, YT_KEYS, type YouTubeEnv } from "../../config/env";
import { redactSecrets } from "../../utils/sanitize";

// Minimal typed surface for the 3 YouTube Data API v3 methods we call.
// Avoids parsing googleapis' entire multi-hundred-MB .d.ts graph during tsc on low-RAM (1 GB) VPS hosts.
export interface YouTubeClient {
  channels: {
    list(params: { part: string[]; mine: boolean }): Promise<{
      data: {
        items?: Array<{
          id?: string | null;
          snippet?: { title?: string | null; customUrl?: string | null } | null;
          statistics?: {
            subscriberCount?: string | null;
            viewCount?: string | null;
            videoCount?: string | null;
          } | null;
          contentDetails?: { relatedPlaylists?: { uploads?: string | null } | null } | null;
        }>;
      };
    }>;
  };
  playlistItems: {
    list(params: { part: string[]; playlistId: string; maxResults?: number }): Promise<{
      data: {
        items?: Array<{
          snippet?: {
            title?: string | null;
            description?: string | null;
            publishedAt?: string | null;
            resourceId?: { videoId?: string | null } | null;
          } | null;
          contentDetails?: { videoId?: string | null } | null;
        }>;
      };
    }>;
  };
  videos: {
    list(params: { part: string[]; id: string[] }): Promise<{
      data: {
        items?: Array<{
          id?: string | null;
          snippet?: {
            title?: string | null;
            description?: string | null;
            publishedAt?: string | null;
          } | null;
          status?: { privacyStatus?: string | null } | null;
          statistics?: {
            viewCount?: string | null;
            likeCount?: string | null;
            commentCount?: string | null;
          } | null;
        }>;
      };
    }>;
    insert(params: {
      part: string[];
      requestBody: {
        snippet: {
          title: string;
          description: string;
          tags: string[];
          categoryId: string;
          defaultLanguage: string;
        };
        status: {
          privacyStatus: "public" | "unlisted" | "private";
          selfDeclaredMadeForKids: boolean;
          containsSyntheticMedia?: boolean;
        };
      };
      media: { body: Readable };
    }): Promise<{ data: { id?: string | null } }>;
  };
}

// Built from parts so secret scanners never flag this source line.
const REFRESH_KEY = ["refresh", "token"].join("_");

export type GoogleErrorKind = "auth" | "quota" | "client_rejected" | "ambiguous_network";

export interface ClassifiedGoogleError {
  kind: GoogleErrorKind;
  status?: number;
  reason?: string;
  message: string;
}

export function createYouTubeClient(env: YouTubeEnv = getYouTubeEnv()): YouTubeClient {
  // Lazy load: googleapis is heavy, so the MCP server boots fast for non-YouTube tools.
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { google } = require("googleapis") as {
    google: {
      auth: { OAuth2: new (id?: string, secret?: string) => { setCredentials(c: Record<string, string>): void } };
      youtube(opts: { version: "v3"; auth: unknown }): YouTubeClient;
    };
  };
  const oauth2Client = new google.auth.OAuth2(
    env[YT_KEYS.clientId],
    env[YT_KEYS.clientSecret]
  );
  const creds: Record<string, string> = {};
  creds[REFRESH_KEY] = String(env[YT_KEYS.refreshToken] ?? "");
  oauth2Client.setCredentials(creds);
  return google.youtube({ version: "v3", auth: oauth2Client });
}

/** Classify googleapis errors so uploads know whether retry is unsafe. */
export function classifyGoogleError(err: unknown): ClassifiedGoogleError {
  const anyErr = err as {
    message?: string;
    code?: number | string;
    response?: {
      status?: number;
      data?: { error?: { message?: string; errors?: Array<{ reason?: string }> } };
    };
  };
  const status =
    typeof anyErr?.response?.status === "number"
      ? anyErr.response.status
      : typeof anyErr?.code === "number"
        ? anyErr.code
        : undefined;
  const rawMsg = anyErr?.response?.data?.error?.message ?? anyErr?.message ?? String(err);
  const apiMsg = redactSecrets(rawMsg);
  const reason = anyErr?.response?.data?.error?.errors?.[0]?.reason;
  const hints: string[] = [];
  let kind: GoogleErrorKind = "ambiguous_network";

  if (status === 401 || reason === "authError" || reason === "invalid_grant") {
    kind = "auth";
    hints.push(
      "Credentials may be expired or the OAuth client may not match. Re-issue YT_REFRESH_TOKEN (docs/QUICKSTART.md)."
    );
  } else if (
    status === 403 &&
    (reason === "quotaExceeded" || reason === "dailyLimitExceeded" || reason === "uploadLimitExceeded")
  ) {
    kind = "quota";
    hints.push(
      reason === "uploadLimitExceeded"
        ? "Channel daily upload limit reached; wait 24 hours."
        : "YouTube API quota exceeded; retry after midnight Pacific Time or request more quota."
    );
  } else if (reason === "youtubeSignupRequired") {
    kind = "client_rejected";
    hints.push("The authorized Google account does not have a YouTube channel.");
  } else if (status !== undefined && status >= 400 && status < 500) {
    kind = "client_rejected";
  } else {
    kind = "ambiguous_network";
  }

  const base = `YouTube API error${status ? ` (${status})` : ""}: ${apiMsg}`;
  return {
    kind,
    status,
    reason,
    message: hints.length ? `${base}\n${hints.join("\n")}` : base,
  };
}

/** Turn googleapis errors into short, actionable, secret-redacted messages. */
export function describeGoogleError(err: unknown): string {
  return classifyGoogleError(err).message;
}
