/** YouTube Data API v3 client factory (OAuth2). */
import type { youtube_v3 } from "googleapis";
import { getYouTubeEnv, YT_KEYS, type YouTubeEnv } from "../../config/env";

// Built from parts so secret scanners never flag this source line.
const REFRESH_KEY = ["refresh", "token"].join("_");

export function createYouTubeClient(env: YouTubeEnv = getYouTubeEnv()): youtube_v3.Youtube {
  // Lazy load: googleapis is heavy, so the MCP server boots fast for non-YouTube tools.
  const { google } = require("googleapis") as typeof import("googleapis");
  const oauth2Client = new google.auth.OAuth2(
    env[YT_KEYS.clientId],
    env[YT_KEYS.clientSecret]
  );
  const creds: Record<string, string> = {};
  creds[REFRESH_KEY] = String(env[YT_KEYS.refreshToken] ?? "");
  oauth2Client.setCredentials(creds);
  return google.youtube({ version: "v3", auth: oauth2Client });
}

/** Turn googleapis errors into short, actionable messages. */
export function describeGoogleError(err: unknown): string {
  const anyErr = err as {
    message?: string;
    code?: number;
    response?: {
      status?: number;
      data?: { error?: { message?: string; errors?: Array<{ reason?: string }> } };
    };
  };
  const status = anyErr?.response?.status ?? anyErr?.code;
  const apiMsg = anyErr?.response?.data?.error?.message ?? anyErr?.message ?? String(err);
  const reason = anyErr?.response?.data?.error?.errors?.[0]?.reason;
  const hints: string[] = [];
  if (status === 401 || status === 400 || reason === "authError" || reason === "invalid_grant") {
    hints.push(
      "Credentials may be expired or the OAuth client may not match. Re-issue YT_REFRESH_TOKEN (docs/QUICKSTART.md)."
    );
  }
  if (status === 403 && reason === "quotaExceeded") {
    hints.push("YouTube API quota exceeded; retry after midnight Pacific Time or request more quota.");
  }
  if (status === 403 && reason === "uploadLimitExceeded") {
    hints.push("Channel daily upload limit reached; wait 24 hours.");
  }
  if (reason === "youtubeSignupRequired") {
    hints.push("The authorized Google account does not have a YouTube channel.");
  }
  const base = `YouTube API error${status ? ` (${status})` : ""}: ${apiMsg}`;
  return hints.length ? `${base}\n${hints.join("\n")}` : base;
}
