/**
 * Setup doctor: node dist/cli/doctor.js
 * Validates project.config.json, data/videos.json, ffprobe availability,
 * and reports which env vars are configured. Never prints secret values.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { PATHS } from "../config/paths";
import { loadProjectConfig } from "../config/project";
import {
  hasYouTubeEnv,
  getBioSyncEnv,
  resolveBioFile,
  optionalEnvStatus,
  YT_KEYS,
} from "../config/env";
import { loadState, loadVideos } from "../modules/storage/videos";
import { isHarnessError } from "../utils/errors";

function hasCommand(cmd: string): boolean {
  try {
    execFileSync(cmd, ["-version"], { stdio: "ignore", timeout: 3_000 });
    return true;
  } catch {
    return false;
  }
}

function main(): void {
  let failed = false;

  console.log("open-video-harness doctor");
  console.log(`root: ${PATHS.root}`);
  console.log(`node: ${process.version}`);

  try {
    const config = loadProjectConfig();
    const enabledCats = config.categories.filter((c) => c.enabled).length;
    console.log(
      `[ok] project.config.json (v${config.schemaVersion}): channel "${config.channel.name}" ` +
        `(${config.channel.handle}), ${enabledCats}/${config.categories.length} enabled categories, ` +
        `${Object.keys(config.stores).length} stores, defaultPrivacy=${config.defaults.privacyStatus}, ` +
        `requirePublicApproval=${config.policy.requireExplicitPublicApproval}, ` +
        `criticWindows=[${config.critic.windowsDays.join(",")}]d`
    );
  } catch (err) {
    failed = true;
    console.error(`[fail] ${(err as Error).message}`);
  }

  try {
    const videos = loadVideos();
    const state = loadState();
    const uploaded = videos.filter((v) =>
      ["uploaded", "bio_pending", "published"].includes(v.status)
    ).length;
    const pending = videos.filter((v) =>
      ["upload_in_progress", "upload_outcome_unknown", "bio_pending", "failed"].includes(v.status)
    ).length;
    console.log(
      `[ok] data/videos.json: ${videos.length} records (${uploaded} uploaded/published, ` +
        `${pending} pending/failed); state counters=${JSON.stringify(state.counters)}`
    );
  } catch (err) {
    failed = true;
    console.error(`[fail] ${(err as Error).message}`);
  }

  console.log(`[${hasCommand("ffprobe") ? "ok" : "--"}] ffprobe: ${hasCommand("ffprobe") ? "available" : "missing (duration/aspect checks skipped)"}`);

  if (hasYouTubeEnv()) {
    console.log(
      `[ok] YouTube env: ${YT_KEYS.clientId}, ${YT_KEYS.clientSecret}, ${YT_KEYS.refreshToken} present`
    );
  } else {
    console.log(
      `[--] YouTube env not set (${YT_KEYS.clientId}, ${YT_KEYS.clientSecret}, ${YT_KEYS.refreshToken}); ` +
        "upload_short, sync_youtube_stats, get_channel_stats will return CAPABILITY_UNAVAILABLE"
    );
  }

  const optional = optionalEnvStatus();
  console.log(
    `[..] optional env: groq ${optional.groq ?? 0}/4, gemini ${optional.gemini ?? 0}/4, ` +
      `openrouter ${optional.openrouter ?? 0}/4, telegram ${optional.telegram ?? 0}/2, ` +
      `amazon tags ${optional.amazonTags ?? 0}/2 (values never printed)`
  );

  try {
    const bio = getBioSyncEnv();
    const file = resolveBioFile(bio);
    const repoOk = fs.existsSync(bio.BIO_REPO_DIR);
    console.log(
      `[${repoOk ? "ok" : "--"}] bio-sync: repo ${bio.BIO_REPO_DIR} ${repoOk ? "found" : "NOT found"}, ` +
        `products file ${file}`
    );
  } catch (err) {
    if (isHarnessError(err) && err.code === "CAPABILITY_UNAVAILABLE") {
      console.log("[--] bio-sync env not set (sync_bio_page will return CAPABILITY_UNAVAILABLE)");
    } else {
      failed = true;
      console.error(`[fail] ${(err as Error).message}`);
    }
  }

  if (failed) process.exit(1);
}

main();
