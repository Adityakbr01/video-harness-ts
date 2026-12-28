/**
 * Sync a product entry into a static bio-link page (products.json) and push it.
 *
 * - Atomic JSON writes, duplicate short-code protection, safe argument-array git calls.
 * - Detects merge conflicts / unrelated dirty working trees (refuses destructive git).
 * - Separates local commit success from remote push success (persists bio_pending on push failure).
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { getBioSyncEnv, resolveBioFile, type BioSyncEnv } from "../../config/env";
import { loadProjectConfig } from "../../config/project";
import {
  atomicWriteJson,
  findVideoById,
  loadVideos,
  mutateVideos,
  upsertVideo,
} from "../storage/videos";
import { HarnessError } from "../../utils/errors";
import { redactSecrets, sanitizeText, slugify } from "../../utils/sanitize";

export const DEFAULT_MAX_BIO_ITEMS = 100;

export interface BioProduct {
  id: string;
  code: string;
  title: string;
  category: string;
  store: string;
  url: string;
  image?: string;
  updatedAt: string;
}

export interface SyncBioInput {
  recordId: string;
  /** Optional image / thumbnail URL for richer bio pages. */
  image?: string;
  /** Optional title override (defaults to the record's productName). */
  title?: string;
  /** Optional affiliate URL override (defaults to record.affiliateLink ?? record.productUrl). */
  url?: string;
  maxItems?: number;
  dryRun?: boolean;
}

export interface SyncBioDeps {
  bioEnv?: BioSyncEnv;
  videosFile?: string;
  skipConfigLoad?: boolean;
}

export interface SyncBioResult {
  ok: boolean;
  file: string;
  id: string;
  committed: boolean;
  pushed: boolean;
  commitSha?: string;
  dryRun: boolean;
  message: string;
}

function normaliseUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new HarnessError("CONFIG_INVALID", `Bio product url is not valid: ${raw}`);
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") {
    throw new HarnessError("CONFIG_INVALID", "Bio product url must use http or https");
  }
  if (u.username || u.password) {
    throw new HarnessError("CONFIG_INVALID", "Bio product url must not contain embedded credentials");
  }
  return u.toString();
}

function runGit(cwd: string, args: string[]): string {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      timeout: 30_000,
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch (err) {
    const e = err as { stderr?: string; stdout?: string; message?: string };
    const detail = redactSecrets(
      (e.stderr || e.stdout || e.message || String(err)).toString().trim()
    );
    throw new Error(`git ${args[0]} failed: ${detail}`);
  }
}

export function loadBioProducts(filePath: string): BioProduct[] {
  if (!fs.existsSync(filePath)) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (err) {
    throw new HarnessError(
      "STORAGE_ERROR",
      `Could not parse ${filePath} as JSON: ${(err as Error).message}. Fix the file before syncing.`
    );
  }
  if (!Array.isArray(raw)) {
    throw new HarnessError("STORAGE_ERROR", `${filePath} must contain a JSON array of products.`);
  }
  return raw.filter((x): x is BioProduct => !!x && typeof x === "object" && "id" in x);
}

export function syncBioPage(input: SyncBioInput, deps: SyncBioDeps = {}): SyncBioResult {
  const bioEnv: BioSyncEnv = deps.bioEnv ?? getBioSyncEnv();
  const repoDir = path.resolve(bioEnv.BIO_REPO_DIR);
  if (!fs.existsSync(repoDir) || !fs.statSync(repoDir).isDirectory()) {
    throw new HarnessError(
      "CAPABILITY_UNAVAILABLE",
      `BIO_REPO_DIR does not exist or is not a directory: ${repoDir}. Clone your bio-link repository there first.`
    );
  }
  if (!fs.existsSync(path.join(repoDir, ".git"))) {
    throw new HarnessError(
      "CAPABILITY_UNAVAILABLE",
      `BIO_REPO_DIR is not a git repository (no .git): ${repoDir}. Clone your bio-link repository or run "git init" there.`
    );
  }

  const file = resolveBioFile(bioEnv);
  const relPath = path.relative(repoDir, file).split(path.sep).join("/");
  const videos = loadVideos(deps.videosFile);
  const record = findVideoById(videos, input.recordId);
  if (!record) {
    throw new HarnessError(
      "NOT_FOUND",
      `No record with id "${input.recordId}" in data/videos.json. Call record_idea first.`
    );
  }

  if (!deps.skipConfigLoad) {
    loadProjectConfig();
  }

  const url = normaliseUrl(input.url ?? record.affiliateLink ?? record.productUrl);
  const title =
    sanitizeText(input.title ?? record.productName, { maxLength: 120 }) || record.productName;
  const category = sanitizeText(record.categoryLabel, { maxLength: 80 });
  const store = sanitizeText(record.storeLabel || record.storeId, { maxLength: 80 });
  const image = input.image ? normaliseUrl(input.image) : undefined;

  const entry: BioProduct = {
    id: record.id,
    code: record.id,
    title,
    category,
    store,
    url,
    ...(image ? { image } : {}),
    updatedAt: new Date().toISOString(),
  };

  const maxItems = Math.max(1, Math.min(input.maxItems ?? DEFAULT_MAX_BIO_ITEMS, 500));
  const existing = loadBioProducts(file);
  const next = [entry, ...existing.filter((p) => p.id !== entry.id && p.code !== entry.code)].slice(
    0,
    maxItems
  );

  if (input.dryRun) {
    return {
      ok: true,
      file,
      id: record.id,
      committed: false,
      pushed: false,
      dryRun: true,
      message: `Dry run: would write ${next.length} product(s) to ${file} and push to ${bioEnv.BIO_GIT_REMOTE}/${bioEnv.BIO_GIT_BRANCH}.`,
    };
  }

  // Refuse to commit over merge conflicts or unrelated staged changes.
  const statusOut = runGit(repoDir, ["status", "--porcelain"]);
  if (statusOut) {
    const lines = statusOut.split(/\r?\n/).filter(Boolean);
    const hasConflict = lines.some((l) => /^(UU|AA|DD|AU|UA|DU|UD)\s/.test(l));
    if (hasConflict) {
      throw new HarnessError(
        "GIT_CONFLICT",
        `BIO_REPO_DIR has unresolved merge conflicts in ${repoDir}. Resolve conflicts manually before syncing.`
      );
    }
    const unrelatedStaged = lines.filter((l) => {
      const stagedFlag = l[0];
      const filePart = l.slice(3).trim();
      return stagedFlag && stagedFlag !== " " && stagedFlag !== "?" && filePart !== relPath;
    });
    if (unrelatedStaged.length > 0) {
      throw new HarnessError(
        "GIT_CONFLICT",
        `BIO_REPO_DIR has unrelated staged changes (${unrelatedStaged.join(", ")}). Commit or unstage them first.`
      );
    }
  }

  atomicWriteJson(file, next);
  runGit(repoDir, ["add", "--", relPath]);

  const staged = runGit(repoDir, ["status", "--porcelain", "--", relPath]);
  let committed = false;
  let commitSha: string | undefined;

  if (staged) {
    const message = `${bioEnv.BIO_COMMIT_PREFIX} ${record.id}: ${slugify(title, 40)}`;
    runGit(repoDir, ["commit", "-m", message, "--", relPath]);
    committed = true;
    try {
      commitSha = runGit(repoDir, ["rev-parse", "--short", "HEAD"]);
    } catch {
      /* optional */
    }
  }

  try {
    runGit(repoDir, ["push", bioEnv.BIO_GIT_REMOTE, bioEnv.BIO_GIT_BRANCH]);
  } catch (err) {
    const pushErr = (err as Error).message;
    const now = new Date().toISOString();
    mutateVideos(
      (curr) => {
        const latest = findVideoById(curr, record.id) ?? record;
        const canMoveToBioPending =
          latest.status === "uploaded" ||
          latest.status === "published" ||
          latest.status === "bio_pending" ||
          latest.status === "failed";
        return {
          videos: upsertVideo(curr, {
            ...latest,
            status: canMoveToBioPending ? "bio_pending" : latest.status,
            ...(commitSha ? { bioCommitSha: commitSha } : {}),
            bioPushError: pushErr,
            lastError: pushErr,
            lastErrorCode: "BIO_SYNC_PENDING",
            updatedAt: now,
          }),
          result: undefined,
        };
      },
      deps.videosFile
    );
    throw new HarnessError(
      "BIO_SYNC_PENDING",
      `Local bio update ${committed ? `committed (${commitSha ?? "HEAD"})` : "already committed"} in ${repoDir}, ` +
        `but push to ${bioEnv.BIO_GIT_REMOTE}/${bioEnv.BIO_GIT_BRANCH} failed: ${pushErr}\n` +
        `Resolve the git remote/auth issue and re-run sync_bio_page (safe and idempotent).`
    );
  }

  const now = new Date().toISOString();
  mutateVideos(
    (curr) => {
      const latest = findVideoById(curr, record.id) ?? record;
      const nextStatus = latest.youtubeId ? "published" : latest.status;
      return {
        videos: upsertVideo(curr, {
          ...latest,
          status: nextStatus,
          bioSyncedAt: now,
          ...(commitSha ? { bioCommitSha: commitSha } : {}),
          bioPushError: undefined,
          ...(latest.lastErrorCode === "BIO_SYNC_PENDING"
            ? { lastError: undefined, lastErrorCode: undefined }
            : {}),
          updatedAt: now,
        }),
        result: undefined,
      };
    },
    deps.videosFile
  );

  return {
    ok: true,
    file,
    id: record.id,
    committed,
    pushed: true,
    ...(commitSha ? { commitSha } : {}),
    dryRun: false,
    message: committed
      ? `Synced ${record.id} to ${relPath} (${commitSha ?? "committed"}) and pushed to ${bioEnv.BIO_GIT_REMOTE}/${bioEnv.BIO_GIT_BRANCH}.`
      : `No new file diff for ${record.id}; ensured remote ${bioEnv.BIO_GIT_REMOTE}/${bioEnv.BIO_GIT_BRANCH} is pushed.`,
  };
}
