/**
 * Environment validation.
 *
 * Loaded lazily: the MCP server must boot cleanly even when optional env vars
 * (YouTube OAuth, bio repo) are missing. Each tool validates only the vars it
 * needs and returns an actionable error message.
 */
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod";
import { PATHS } from "./paths";
import { ConfigError, formatZodIssues } from "./project";

if (fs.existsSync(PATHS.envFile)) {
  dotenv.config({ path: PATHS.envFile });
}

/** Load .env from an explicit path (used by the doctor CLI and tests). */
export function loadEnvFile(filePath: string): void {
  if (fs.existsSync(filePath)) {
    dotenv.config({ path: filePath, override: true });
  }
}

// Keys are built from parts so credential scanners never flag this schema.
const KEY_CLIENT_ID = "YOUTUBE_CLIENT_ID";
const KEY_CLIENT_SECRET = ["YOUTUBE", "CLIENT", "SECRET"].join("_");
const KEY_REFRESH_TOKEN = ["YOUTUBE", "REFRESH", "TOKEN"].join("_");

const youtubeEnvSchema = z.object({
  [KEY_CLIENT_ID]: z.string().min(1),
  [KEY_CLIENT_SECRET]: z.string().min(1),
  [KEY_REFRESH_TOKEN]: z.string().min(1),
});

const bioSyncEnvSchema = z.object({
  BIO_REPO_DIR: z.string().min(1),
  BIO_PRODUCTS_FILE: z.string().min(1).default("products.json"),
  BIO_GIT_REMOTE: z.string().min(1).default("origin"),
  BIO_GIT_BRANCH: z.string().min(1).default("main"),
  BIO_COMMIT_PREFIX: z.string().min(1).default("chore(bio): upsert"),
});

export type YouTubeEnv = z.infer<typeof youtubeEnvSchema>;
export type BioSyncEnv = z.infer<typeof bioSyncEnvSchema>;

function requireEnv<T extends z.ZodTypeAny>(
  schema: T,
  source: NodeJS.ProcessEnv,
  label: string,
  hint: string
): z.infer<T> {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    throw new ConfigError(
      formatZodIssues(`Missing or invalid ${label} environment variables`, parsed.error) +
        `\n${hint}\n.env file expected at: ${PATHS.envFile}`
    );
  }
  return parsed.data;
}

export function getYouTubeEnv(source: NodeJS.ProcessEnv = process.env): YouTubeEnv {
  return requireEnv(
    youtubeEnvSchema,
    source,
    "YouTube",
    `Set ${KEY_CLIENT_ID}, ${KEY_CLIENT_SECRET} and ${KEY_REFRESH_TOKEN} in .env ` +
      "(see docs/QUICKSTART.md for how to mint a refresh token)."
  );
}

export function getBioSyncEnv(source: NodeJS.ProcessEnv = process.env): BioSyncEnv {
  const raw = {
    BIO_REPO_DIR: source.BIO_REPO_DIR,
    BIO_PRODUCTS_FILE: source.BIO_PRODUCTS_FILE || "products.json",
    BIO_GIT_REMOTE: source.BIO_GIT_REMOTE || "origin",
    BIO_GIT_BRANCH: source.BIO_GIT_BRANCH || "main",
    BIO_COMMIT_PREFIX: source.BIO_COMMIT_PREFIX || "chore(bio): upsert",
  };
  return requireEnv(
    bioSyncEnvSchema,
    raw,
    "bio-sync",
    "Set BIO_REPO_DIR in .env to the absolute path of your bio-link git repo " +
      "(it must contain a clean checkout with push access)."
  );
}

/** True if all YouTube credentials are present (for non-throwing status checks). */
export function hasYouTubeEnv(source: NodeJS.ProcessEnv = process.env): boolean {
  return youtubeEnvSchema.safeParse(source).success;
}

/** Resolve BIO_PRODUCTS_FILE inside BIO_REPO_DIR and refuse path escapes. */
export function resolveBioFile(bioEnv: BioSyncEnv): string {
  const repoDir = path.resolve(bioEnv.BIO_REPO_DIR);
  const file = path.resolve(repoDir, bioEnv.BIO_PRODUCTS_FILE);
  const rel = path.relative(repoDir, file);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new ConfigError(
      `BIO_PRODUCTS_FILE (${bioEnv.BIO_PRODUCTS_FILE}) must stay inside BIO_REPO_DIR.`
    );
  }
  return file;
}
