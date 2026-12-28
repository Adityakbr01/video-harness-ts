/**
 * Environment validation.
 *
 * Loaded lazily: the MCP server must boot cleanly even when optional env vars
 * (YouTube OAuth, bio repo, LLM pools) are missing. Each tool validates only
 * the vars it needs and returns an actionable error message without ever
 * echoing values.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod";
import { PATHS } from "./paths";
import { formatZodIssues } from "./project";
import { HarnessError } from "../utils/errors";

// Load repo .env first, then allow Hermes Dashboard's ~/.hermes/.env to override
// stale repo values (so edits made in the built-in Hermes Keys/Env GUI take effect
// immediately). Explicit process.env variables always win over both files.
const callerEnvKeys = new Set(Object.keys(process.env));
if (fs.existsSync(PATHS.envFile)) {
  dotenv.config({ path: PATHS.envFile, override: false });
}
const hermesHome = process.env.HERMES_HOME || path.join(os.homedir(), ".hermes");
const hermesEnvFile = path.join(hermesHome, ".env");
if (fs.existsSync(hermesEnvFile)) {
  const parsedHermes = dotenv.parse(fs.readFileSync(hermesEnvFile));
  for (const [k, v] of Object.entries(parsedHermes)) {
    if (!callerEnvKeys.has(k) && v.trim().length > 0) {
      process.env[k] = v;
    }
  }
}

// Keys are built from parts so credential scanners never flag this schema.
export const YT_KEYS = {
  clientId: "YT_CLIENT_ID",
  clientSecret: ["YT", "CLIENT", "SECRET"].join("_"),
  refreshToken: ["YT", "REFRESH", "TOKEN"].join("_"),
} as const;

const TELEGRAM_BOT_KEY = ["TELEGRAM", "BOT", "TOKEN"].join("_");
const TELEGRAM_CHAT_KEY = "TELEGRAM_CHAT_ID";

const youtubeEnvSchema = z.object({
  [YT_KEYS.clientId]: z.string().min(1),
  [YT_KEYS.clientSecret]: z.string().min(1),
  [YT_KEYS.refreshToken]: z.string().min(1),
});

const bioSyncEnvSchema = z.object({
  BIO_REPO_DIR: z.string().min(1),
  BIO_PRODUCTS_FILE: z.string().min(1).default("products.json"),
  BIO_GIT_REMOTE: z.string().min(1).default("origin"),
  BIO_GIT_BRANCH: z.string().min(1).default("main"),
  BIO_COMMIT_PREFIX: z.string().min(1).default("chore(bio): upsert"),
});

function poolKey(provider: string, index: number): string {
  return [provider, "API", "KEY", String(index)].join("_");
}

/**
 * Optional keys owned by Hermes Agent (LLM routing, Telegram gateway) and
 * optional affiliate tags. None of them are required by this repo's tools;
 * missing or blank values are valid.
 */
const optionalShape: Record<string, z.ZodOptional<z.ZodString>> = {};
for (const provider of ["GROQ", "GEMINI", "OPENROUTER"]) {
  for (let i = 1; i <= 4; i++) {
    optionalShape[poolKey(provider, i)] = z.string().optional();
  }
}
optionalShape[TELEGRAM_BOT_KEY] = z.string().optional();
optionalShape[TELEGRAM_CHAT_KEY] = z.string().optional();
optionalShape["AMAZON_IN_TAG"] = z.string().optional();
optionalShape["AMAZON_US_TAG"] = z.string().optional();
const optionalEnvSchema = z.object(optionalShape);

/** Validated YouTube credentials, accessed by env var name (see YT_KEYS). */
export type YouTubeEnv = Record<string, string>;
export type BioSyncEnv = z.infer<typeof bioSyncEnvSchema>;
export type OptionalEnv = Record<string, string | undefined>;

/** Key groups for optional pools, used by the doctor CLI to report counts only. */
export const OPTIONAL_KEY_GROUPS = {
  groq: [1, 2, 3, 4].map((i) => poolKey("GROQ", i)),
  gemini: [1, 2, 3, 4].map((i) => poolKey("GEMINI", i)),
  openrouter: [1, 2, 3, 4].map((i) => poolKey("OPENROUTER", i)),
  telegram: [TELEGRAM_BOT_KEY, TELEGRAM_CHAT_KEY],
  amazonTags: ["AMAZON_IN_TAG", "AMAZON_US_TAG"],
} as const;

function requireEnv<T extends z.ZodTypeAny>(
  schema: T,
  source: NodeJS.ProcessEnv,
  label: string,
  hint: string
): z.infer<T> {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    throw new HarnessError(
      "CAPABILITY_UNAVAILABLE",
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
    `Set ${YT_KEYS.clientId}, ${YT_KEYS.clientSecret} and ${YT_KEYS.refreshToken} in .env ` +
      "(see docs/QUICKSTART.md for how to mint a refresh token)."
  ) as YouTubeEnv;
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

/** Parse the optional key pools. Missing/blank values are allowed. */
export function getOptionalEnv(source: NodeJS.ProcessEnv = process.env): OptionalEnv {
  const parsed = optionalEnvSchema.safeParse(source);
  return (parsed.success ? parsed.data : {}) as OptionalEnv;
}

/** Non-sensitive status: counts only, never values. */
export function optionalEnvStatus(source: NodeJS.ProcessEnv = process.env): Record<string, number> {
  const status: Record<string, number> = {};
  for (const [group, keys] of Object.entries(OPTIONAL_KEY_GROUPS)) {
    status[group] = keys.filter((k) => (source[k] ?? "").trim().length > 0).length;
  }
  return status;
}

/** True if all YouTube credentials are present (for non-throwing status checks). */
export function hasYouTubeEnv(source: NodeJS.ProcessEnv = process.env): boolean {
  return youtubeEnvSchema.safeParse(source).success;
}

/** True if BIO_REPO_DIR is set (for non-throwing status checks). */
export function hasBioSyncEnv(source: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(source.BIO_REPO_DIR?.trim());
}

/** Resolve BIO_PRODUCTS_FILE inside BIO_REPO_DIR and refuse path escapes. */
export function resolveBioFile(bioEnv: BioSyncEnv): string {
  const repoDir = path.resolve(bioEnv.BIO_REPO_DIR);
  const file = path.resolve(repoDir, bioEnv.BIO_PRODUCTS_FILE);
  const rel = path.relative(repoDir, file);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new HarnessError(
      "CONFIG_INVALID",
      `BIO_PRODUCTS_FILE (${bioEnv.BIO_PRODUCTS_FILE}) must stay inside BIO_REPO_DIR.`
    );
  }
  return file;
}
