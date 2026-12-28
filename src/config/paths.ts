import path from "node:path";

/**
 * Repo root. By default this is two levels up from dist/config (or src/config),
 * so the MCP server works no matter which cwd Hermes launches it from.
 * Override with OPEN_VIDEO_HARNESS_ROOT if you keep data/config elsewhere.
 */
export function getRootDir(): string {
  return process.env.OPEN_VIDEO_HARNESS_ROOT
    ? path.resolve(process.env.OPEN_VIDEO_HARNESS_ROOT)
    : path.resolve(__dirname, "..", "..");
}

const ROOT = getRootDir();

export const PATHS = {
  root: ROOT,
  projectConfig: process.env.PROJECT_CONFIG
    ? path.resolve(process.env.PROJECT_CONFIG)
    : path.join(ROOT, "project.config.json"),
  envFile: path.join(ROOT, ".env"),
  dataDir: path.join(ROOT, "data"),
  videosFile: path.join(ROOT, "data", "videos.json"),
  videosBackupFile: path.join(ROOT, "data", "videos.json.bak"),
  videosLockFile: path.join(ROOT, "data", ".videos.lock"),
  stateFile: path.join(ROOT, "data", "state.json"),
  tmpDir: path.join(ROOT, "tmp"),
  mediaDir: path.join(ROOT, "media"),
} as const;
