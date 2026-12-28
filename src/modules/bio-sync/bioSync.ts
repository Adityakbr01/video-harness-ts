/**
 * Sync a product entry into a static bio-link page (products.json) and push it.
 *
 * The bio repo is a separate git checkout (GitHub Pages, Cloudflare Pages, etc.)
 * whose frontend reads products.json. Nothing here is network-specific.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { getBioSyncEnv, resolveBioFile, type BioSyncEnv } from "../../config/env";
import { loadProjectConfig } from "../../config/project";
import { atomicWriteJson, findVideoById, loadVideos, type VideoRecord } from "../storage/videos";
import { sanitizeText, slugify } from "../../utils/sanitize";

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

export interface SyncBioResult {
  ok: boolean;
  file: string;
  id: string;
  committed: boolean;
  pushed: boolean;
  dryRun: boolean;
  message: string;
}

function normaliseUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(`Bio product url is not valid: ${raw}`);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw new Error("Bio product url must use http or https");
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
    const detail = (e.stderr || e.stdout || e.message || String(err)).toString().trim();
    throw new Error(`git ${args[0]} failed: ${detail}`);
  }
}

export function loadBioProducts(filePath: string): BioProduct[] {
  if (!fs.existsSync(filePath)) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (err) {
    throw new Error(
      `Could not parse ${filePath} as JSON: ${(err as Error).message}. Fix the file before syncing.`
    );
  }
  if (!Array.isArray(raw)) {
    throw new Error(`${filePath} must contain a JSON array of products.`);
  }
  return raw.filter((x): x is BioProduct => !!x && typeof x === "object" && "id" in x);
}

export function syncBioPage(input: SyncBioInput): SyncBioResult {
  const bioEnv: BioSyncEnv = getBioSyncEnv();
  const repoDir = path.resolve(bioEnv.BIO_REPO_DIR);
  if (!fs.existsSync(repoDir) || !fs.statSync(repoDir).isDirectory()) {
    throw new Error(
      `BIO_REPO_DIR does not exist or is not a directory: ${repoDir}. ` +
        `Clone your bio-link repository there first.`
    );
  }
  if (!fs.existsSync(path.join(repoDir, ".git"))) {
    throw new Error(
      `BIO_REPO_DIR is not a git repository (no .git): ${repoDir}. ` +
        `Clone your bio-link repository or run "git init" there.`
    );
  }

  const file = resolveBioFile(bioEnv);
  const videos = loadVideos();
  const record = findVideoById(videos, input.recordId);
  if (!record) {
    throw new Error(
      `No record with id "${input.recordId}" in data/videos.json. Call record_idea first.`
    );
  }

  const config = loadProjectConfig();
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
  const next = [entry, ...existing.filter((p) => p.id !== entry.id)].slice(0, maxItems);

  if (input.dryRun) {
    return {
      ok: true,
      file,
      id: record.id,
      committed: false,
      pushed: false,
      dryRun: true,
      message: `Dry run: would write ${next.length} product(s) to ${file} and push.`,
    };
  }

  atomicWriteJson(file, next);

  const relPath = path.relative(repoDir, file).split(path.sep).join("/");
  runGit(repoDir, ["add", "--", relPath]);

  const staged = runGit(repoDir, ["status", "--porcelain", "--", relPath]);
  if (!staged) {
    return {
      ok: true,
      file,
      id: record.id,
      committed: false,
      pushed: false,
      dryRun: false,
      message: `No changes to commit for ${record.id} (entry already up to date).`,
    };
  }

  const message = `${bioEnv.BIO_COMMIT_PREFIX} ${record.id}: ${slugify(title, 40)}`;
  // Never let a missing git identity on the host break the sync if it is already configured globally.
  runGit(repoDir, ["commit", "-m", message, "--", relPath]);

  try {
    runGit(repoDir, ["push", bioEnv.BIO_GIT_REMOTE, bioEnv.BIO_GIT_BRANCH]);
  } catch (err) {
    throw new Error(
      `Committed locally in ${repoDir} (${message}) but push to ${bioEnv.BIO_GIT_REMOTE}/${bioEnv.BIO_GIT_BRANCH} failed: ` +
        `${(err as Error).message}\nResolve the git issue (auth, remote, branch) and push manually, or re-run sync_bio_page.`
    );
  }

  return {
    ok: true,
    file,
    id: record.id,
    committed: true,
    pushed: true,
    dryRun: false,
    message: `Synced ${record.id} to ${relPath} and pushed to ${bioEnv.BIO_GIT_REMOTE}/${bioEnv.BIO_GIT_BRANCH}.`,
  };
}

export type { VideoRecord };
