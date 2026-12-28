/**
 * Setup doctor: node dist/cli/doctor.js
 * Validates project.config.json, data/videos.json and reports which optional
 * env vars are configured. Never prints secret values.
 */
import fs from "node:fs";
import { PATHS } from "../config/paths";
import { ConfigError, loadProjectConfig } from "../config/project";
import {
  hasYouTubeEnv,
  getBioSyncEnv,
  resolveBioFile,
  optionalEnvStatus,
  YT_KEYS,
} from "../config/env";
import { loadVideos } from "../modules/storage/videos";

function main(): void {
  let failed = false;

  console.log(`open-video-harness doctor`);
  console.log(`root: ${PATHS.root}`);

  try {
    const config = loadProjectConfig();
    console.log(
      `[ok] project.config.json: channel "${config.channel.name}" (${config.channel.handle}), ` +
        `${config.categories.length} categories, ${Object.keys(config.stores).length} stores`
    );
  } catch (err) {
    failed = true;
    console.error(`[fail] ${(err as Error).message}`);
  }

  try {
    const videos = loadVideos();
    const uploaded = videos.filter((v) => v.status === "uploaded").length;
    console.log(`[ok] data/videos.json: ${videos.length} records (${uploaded} uploaded)`);
  } catch (err) {
    failed = true;
    console.error(`[fail] ${(err as Error).message}`);
  }

  if (hasYouTubeEnv()) {
    console.log(
      `[ok] YouTube env: ${YT_KEYS.clientId}, ${YT_KEYS.clientSecret}, ${YT_KEYS.refreshToken} present`
    );
  } else {
    console.log(
      `[--] YouTube env not set (${YT_KEYS.clientId}, ${YT_KEYS.clientSecret}, ${YT_KEYS.refreshToken}); ` +
        "upload_short, sync_youtube_stats, get_channel_stats will fail until set"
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
    if (err instanceof ConfigError) {
      console.log("[--] bio-sync env not set (sync_bio_page will fail until set)");
    } else {
      failed = true;
      console.error(`[fail] ${(err as Error).message}`);
    }
  }

  if (failed) process.exit(1);
}

main();
