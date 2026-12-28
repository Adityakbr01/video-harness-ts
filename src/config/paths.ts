import path from "node:path";

/**
 * Repo root. By default this is two levels up from dist/config (or src/config),
 * so the MCP server works no matter which cwd Hermes launches it from.
 * Override with OPEN_VIDEO_HARNESS_ROOT if you keep data/config elsewhere.
 */
const ROOT = process.env.OPEN_VIDEO_HARNESS_ROOT
  ? path.resolve(process.env.OPEN_VIDEO_HARNESS_ROOT)
  : path.resolve(__dirname, "..", "..");

export const PATHS = {
  root: ROOT,
  projectConfig: process.env.PROJECT_CONFIG
    ? path.resolve(process.env.PROJECT_CONFIG)
    : path.join(ROOT, "project.config.json"),
  envFile: path.join(ROOT, ".env"),
  dataDir: path.join(ROOT, "data"),
  videosFile: path.join(ROOT, "data", "videos.json"),
} as const;
