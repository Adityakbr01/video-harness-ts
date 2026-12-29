/**
 * open-video-harness MCP server (stdio).
 *
 * Hermes Agent runs this process and calls the tools below. This server does
 * deterministic I/O only: no LLM calls, no cron, no Telegram, no reasoning.
 *
 * Start: node dist/mcp/server.js
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import dotenv from "dotenv";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z, type ZodRawShape } from "zod";
import { ALLOWED_ENV_WRITE_KEYS, deleteEnvKey, updateEnvFile } from "../cli/setup-wizard";
import { PATHS } from "../config/paths";
import { loadProjectConfig, parseProjectConfig } from "../config/project";
import {
  buildAffiliateUrl,
  checkDuplicate,
  getCriticEligibility,
  getNextCategory,
  getPendingOperations,
  getProjectStatus,
  getRecentVideos,
  getVideo,
  reconcileOperation,
  recordIdea,
} from "../modules/affiliate/service";
import { atomicWriteJson, loadVideos } from "../modules/storage/videos";
import { validateMediaFile } from "../modules/youtube/media";
import {
  getChannelStats,
  listChannelVideos,
  syncYoutubeStats,
  uploadShort,
} from "../modules/youtube/service";
import { syncBioPage } from "../modules/bio-sync/bioSync";
import { HarnessError, isHarnessError } from "../utils/errors";
import { redactSecrets } from "../utils/sanitize";

const SERVER_NAME = "open-video-harness";
const SERVER_VERSION = "1.0.0";

type ToolAnnotations = {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
};

type ToolResult = {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
};

function ok(data: unknown): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

function fail(err: unknown): ToolResult {
  const code = isHarnessError(err) ? err.code : "EXTERNAL_API_ERROR";
  const rawMessage = err instanceof Error ? err.message : String(err);
  const message = redactSecrets(rawMessage);
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: JSON.stringify({ error: true, errorCode: code, message }, null, 2),
      },
    ],
  };
}

async function run(fn: () => unknown | Promise<unknown>): Promise<ToolResult> {
  try {
    return ok(await fn());
  } catch (err) {
    return fail(err);
  }
}

/**
 * Thin wrapper around McpServer.registerTool.
 * Keeps per-tool generic inference shallow so `tsc` stays fast and low-RAM;
 * the SDK still validates arguments against the zod shape at runtime.
 */
function addTool<S extends ZodRawShape>(
  server: McpServer,
  name: string,
  title: string,
  description: string,
  shape: S,
  annotations: ToolAnnotations,
  handler: (args: z.infer<z.ZodObject<S>>) => unknown | Promise<unknown>
): void {
  const register = server.registerTool.bind(server) as unknown as (
    n: string,
    cfg: {
      title: string;
      description: string;
      inputSchema: ZodRawShape;
      annotations: ToolAnnotations;
    },
    cb: (args: unknown) => Promise<ToolResult>
  ) => unknown;
  register(name, { title, description, inputSchema: shape, annotations }, async (args) =>
    run(() => handler(args as z.infer<z.ZodObject<S>>))
  );
}

const READ_ONLY: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const READ_ONLY_REMOTE: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

export function createServer(): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });

  addTool(
    server,
    "get_project_status",
    "Get project status and capabilities",
    "Return sanitized project configuration summary, video lifecycle counts, next short code, " +
      "configured capability flags (no secrets), and critic guard windows.",
    {},
    READ_ONLY,
    () => getProjectStatus()
  );

  addTool(
    server,
    "get_next_category",
    "Get next weighted category",
    "Pick the next enabled product category and store using weights from project.config.json. " +
      "Avoids the previous video's category by default and returns recent product names to avoid repeating.",
    {
      excludeCategoryIds: z.array(z.string()).optional().describe("Category ids to skip"),
      excludeStoreIds: z.array(z.string()).optional().describe("Store ids to skip"),
      avoidLastCategory: z.boolean().optional().describe("Skip most recent record's category"),
    },
    READ_ONLY,
    (args) => getNextCategory(args)
  );

  addTool(
    server,
    "get_recent_videos",
    "Get recent videos",
    "Return records from data/videos.json, newest first. Defaults to the configured dedup window (25).",
    {
      limit: z.number().int().min(1).max(100).optional().describe("How many records (default 25)"),
      status: z
        .enum([
          "idea",
          "media_validated",
          "upload_in_progress",
          "upload_outcome_unknown",
          "uploaded",
          "bio_pending",
          "published",
          "failed",
          "archived",
        ])
        .optional()
        .describe("Optional lifecycle status filter"),
    },
    READ_ONLY,
    (args) => getRecentVideos(args)
  );

  addTool(
    server,
    "check_duplicate",
    "Check product duplicate",
    "Deterministically check whether a candidate product name, productId, or URL matches any recent video " +
      "inside the configured dedup window (default 25).",
    {
      productName: z.string().min(1).max(140).describe("Candidate product name"),
      productId: z.string().max(80).optional().describe("Optional canonical product id"),
      productUrl: z.string().max(500).optional().describe("Optional canonical product/affiliate URL"),
    },
    READ_ONLY,
    (args) => checkDuplicate(args)
  );

  addTool(
    server,
    "build_affiliate_url",
    "Build affiliate/store URL from template",
    "Render a configured store URL template ({{query}}, {{slug}}, {{product}}, {{product_id}}, {{affiliate_tag}}) " +
      "with strict HTTPS, domain allowlist, and unresolved-placeholder checks.",
    {
      storeId: z.string().min(1).describe("Store id defined in project.config.json"),
      productName: z.string().min(1).max(140).describe("Product name"),
      searchQuery: z.string().max(120).optional().describe("Optional search query override"),
      productId: z.string().max(80).optional().describe("Optional exact product id for {{product_id}}"),
    },
    READ_ONLY,
    (args) => buildAffiliateUrl(args)
  );

  addTool(
    server,
    "record_idea",
    "Record a product idea",
    "Atomically persist a new idea with a monotonic short code (e.g. V1, V2), rendered store URL, " +
      "and bio CTA. Enforces recent-window deduplication. Generate the idea and script with your own reasoning first.",
    {
      productName: z.string().min(2).max(140).describe("Short product name"),
      categoryId: z.string().optional().describe("Category id from project.config.json"),
      storeId: z.string().optional().describe("Store id allowed by the category"),
      searchQuery: z.string().max(120).optional().describe("Search query for the store URL"),
      productId: z.string().max(80).optional().describe("Optional canonical product id"),
      notes: z.string().max(1000).optional().describe("Free-form idea notes / prompt summary"),
      affiliateLink: z.string().optional().describe("Tracked affiliate link override (HTTPS)"),
      allowDuplicate: z.boolean().optional().describe("Bypass duplicate check if intentional"),
    },
    { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    (args) => recordIdea(args)
  );

  addTool(
    server,
    "get_video",
    "Get single video record",
    "Return the full record for a specific short code (e.g. V12).",
    {
      recordId: z.string().min(1).describe("Short code (e.g. V12)"),
    },
    READ_ONLY,
    (args) => getVideo(args.recordId)
  );

  addTool(
    server,
    "validate_media",
    "Validate local video file",
    "Validate path boundaries (including symlink resolution), extension, file size, streamed SHA-256 " +
      "fingerprint, duplicate upload check, and ffprobe metadata (duration, resolution, vertical framing).",
    {
      filePath: z.string().min(1).describe("Absolute path to a video file inside permitted media dirs"),
    },
    READ_ONLY,
    async (args) => {
      const config = loadProjectConfig();
      const videos = loadVideos();
      return validateMediaFile(args.filePath, config, { existingVideos: videos });
    }
  );

  addTool(
    server,
    "upload_short",
    "Upload a YouTube Short",
    "REQUIRED: filePath AND (recordId OR title). Validate media, persist upload_in_progress intent, " +
      "upload to YouTube Shorts with bio-code CTA and disclosure, and update the record. " +
      "Enforces policy.requireExplicitPublicApproval before public uploads (requires confirmPublicUpload=true). " +
      "Never blindly retries upload_outcome_unknown.",
    {
      filePath: z.string().min(1).describe("Absolute path to the rendered video file"),
      recordId: z
        .string()
        .optional()
        .describe("Record id (e.g. V4) from record_idea. Provide recordId or title."),
      title: z
        .string()
        .max(200)
        .optional()
        .describe("Video title (required if recordId is omitted or has no productName)."),
      description: z.string().max(4000).optional().describe("Optional description body"),
      tags: z.array(z.string()).optional().describe("Extra tags/hashtags"),
      privacyStatus: z.enum(["public", "unlisted", "private"]).optional().describe("Privacy status"),
      confirmPublicUpload: z
        .boolean()
        .optional()
        .describe("Must be true for public uploads when requireExplicitPublicApproval is enabled"),
      containsSyntheticMedia: z
        .boolean()
        .optional()
        .describe("Declare realistic altered/AI-generated media (YouTube status disclosure)"),
      affiliateLink: z.string().optional().describe("Optional HTTPS affiliate link override"),
      bioCode: z.string().max(20).optional().describe("CTA code when no recordId is supplied"),
    },
    { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    (args) => uploadShort(args)
  );

  addTool(
    server,
    "sync_youtube_stats",
    "Sync YouTube video stats",
    "Batch-fetch views/likes/comments for uploaded videos from YouTube Data API v3 and persist them. " +
      "Distinguishes unavailable/hidden stats (statsUnavailable=true) from genuine zeros.",
    {
      recordIds: z.array(z.string()).optional().describe("Optional record ids to sync"),
    },
    { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    (args) => syncYoutubeStats(args.recordIds)
  );

  addTool(
    server,
    "get_channel_stats",
    "Get YouTube channel stats",
    "Return channel title, handle, subscriber count, total views, and video count for the authorized channel.",
    {},
    READ_ONLY_REMOTE,
    () => getChannelStats()
  );

  addTool(
    server,
    "list_channel_videos",
    "List & import existing YouTube channel videos",
    "Fetch existing videos directly from the authorized YouTube channel's uploads playlist " +
      "(title, description, privacy, views, likes, comments). Set importMissing=true to auto-import " +
      "them into data/videos.json so dedup, stats sync, and research work immediately.",
    {
      maxResults: z.number().int().min(1).max(50).optional().describe("Max videos to fetch (default 25)"),
      importMissing: z
        .boolean()
        .optional()
        .describe("If true, auto-import missing videos into data/videos.json"),
    },
    { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    (args) => listChannelVideos(args)
  );

  addTool(
    server,
    "sync_bio_page",
    "Sync bio-link page",
    "Idempotently upsert a product into the bio-link repo's products.json, refuse merge conflicts, " +
      "commit only that file, and push to the configured remote/branch. Persists bio_pending on push failure.",
    {
      recordId: z.string().min(1).describe("Record id (e.g. V12) to publish"),
      image: z.string().optional().describe("Optional image URL"),
      title: z.string().max(140).optional().describe("Optional title override"),
      url: z.string().optional().describe("Optional URL override"),
      maxItems: z.number().int().min(1).max(500).optional().describe("Max items kept (default 100)"),
      dryRun: z.boolean().optional().describe("Validate and report without writing or pushing"),
    },
    { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    (args) => syncBioPage(args)
  );

  addTool(
    server,
    "get_pending_operations",
    "List pending or failed operations",
    "Return videos in upload_in_progress, upload_outcome_unknown, bio_pending, or failed states.",
    {},
    READ_ONLY,
    () => getPendingOperations()
  );

  addTool(
    server,
    "reconcile_operation",
    "Reconcile ambiguous or failed record",
    "Explicitly resolve a record's status (e.g. after checking YouTube Studio for upload_outcome_unknown).",
    {
      recordId: z.string().min(1).describe("Record id to reconcile"),
      targetStatus: z
        .enum(["idea", "uploaded", "published", "bio_pending", "failed", "archived"])
        .describe("Validated target status"),
      youtubeId: z.string().optional().describe("Confirmed YouTube video id if uploaded"),
      note: z.string().max(300).optional().describe("Operator reconciliation note"),
    },
    { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    (args) => reconcileOperation(args)
  );

  addTool(
    server,
    "get_critic_eligibility",
    "Check 5d/10d/30d critic safety guard",
    "Deterministically evaluate whether observation windows (default 5/10/30 days), upload/sync counts, " +
      "and cooldowns allow playbook or category-weight adjustments.",
    {},
    READ_ONLY,
    () => getCriticEligibility()
  );

  const SENSITIVE_LOCK_KEYS = new Set([
    "TELEGRAM_BOT_TOKEN",
    "TELEGRAM_CHAT_ID",
    "YT_REFRESH_TOKEN",
  ]);
  const ENV_GROUPS: Record<string, string[]> = {
    groq: ["GROQ_API_KEY_1", "GROQ_API_KEY_2", "GROQ_API_KEY_3", "GROQ_API_KEY_4"],
    gemini: ["GEMINI_API_KEY_1", "GEMINI_API_KEY_2", "GEMINI_API_KEY_3", "GEMINI_API_KEY_4"],
    openrouter: [
      "OPENROUTER_API_KEY_1",
      "OPENROUTER_API_KEY_2",
      "OPENROUTER_API_KEY_3",
      "OPENROUTER_API_KEY_4",
    ],
    youtube: ["YT_CLIENT_ID", "YT_CLIENT_SECRET", "YT_REFRESH_TOKEN"],
    telegram: ["TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID"],
    amazonTags: ["AMAZON_IN_TAG", "AMAZON_US_TAG"],
    bio: ["BIO_REPO_DIR", "BIO_PRODUCTS_FILE", "BIO_GIT_REMOTE", "BIO_GIT_BRANCH"],
  };

  addTool(
    server,
    "manage_env_keys",
    "Manage API keys and env vars (CRUD)",
    "List, set/update, or delete allowlisted keys (GROQ_API_KEY_1..4, GEMINI_API_KEY_1..4, " +
      "OPENROUTER_API_KEY_1..4, YT_*, TELEGRAM_*, AMAZON_*_TAG, BIO_*). Writes chmod 600 to both " +
      "repo .env and ~/.hermes/.env. NEVER echoes secret values. Changing TELEGRAM_* or " +
      "YT_REFRESH_TOKEN requires confirmSensitive=true.",
    {
      action: z.enum(["list", "set", "delete"]).describe("CRUD operation"),
      key: z.string().optional().describe("Allowlisted env key name (required for set/delete)"),
      value: z.string().optional().describe("New secret/config value (required for set; never echoed)"),
      confirmSensitive: z
        .boolean()
        .optional()
        .describe("Required true when updating/deleting TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, or YT_REFRESH_TOKEN"),
    },
    { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    (args) => {
      const hermesHome = process.env.HERMES_HOME || path.join(os.homedir(), ".hermes");
      const hermesEnvPath = path.join(hermesHome, ".env");
      const repoEnvPath = PATHS.envFile;

      if (args.action === "list") {
        const readFileMap = (p: string) =>
          fs.existsSync(p) ? dotenv.parse(fs.readFileSync(p)) : {};
        const repoMap = readFileMap(repoEnvPath);
        const hermesMap = readFileMap(hermesEnvPath);
        const isSet = (k: string) =>
          ((process.env[k] ?? "").trim().length > 0) ||
          ((repoMap[k] ?? "").trim().length > 0) ||
          ((hermesMap[k] ?? "").trim().length > 0);
        const groups: Record<string, { count: string; keys: Array<{ key: string; status: "set" | "empty" }> }> = {};
        for (const [group, keys] of Object.entries(ENV_GROUPS)) {
          const items = keys.map((key) => ({ key, status: isSet(key) ? ("set" as const) : ("empty" as const) }));
          const setCount = items.filter((i) => i.status === "set").length;
          groups[group] = { count: `${setCount}/${keys.length}`, keys: items };
        }
        return {
          action: "list",
          groups,
          securityNote: "Values are never displayed. Delete Telegram messages that contained keys after updating.",
        };
      }

      const key = (args.key ?? "").trim();
      if (!key || !ALLOWED_ENV_WRITE_KEYS.has(key)) {
        throw new HarnessError(
          "CONFIG_INVALID",
          `Key "${key || "(empty)"}" is not allowed. Allowed keys: ${[...ALLOWED_ENV_WRITE_KEYS].join(", ")}`
        );
      }
      if (SENSITIVE_LOCK_KEYS.has(key) && !args.confirmSensitive) {
        throw new HarnessError(
          "APPROVAL_REQUIRED",
          `Updating or deleting ${key} can disconnect Telegram or YouTube OAuth. Ask the user to confirm and pass confirmSensitive=true.`
        );
      }
      const needsGatewayRestart =
        key.startsWith("TELEGRAM_") ||
        key.startsWith("GROQ_") ||
        key.startsWith("GEMINI_") ||
        key.startsWith("OPENROUTER_");

      if (args.action === "set") {
        const val = args.value ?? "";
        if (/[\r\n]/.test(val) || !val.trim()) {
          throw new HarnessError("CONFIG_INVALID", "value must be a non-empty single line string.");
        }
        const cleaned = val.trim();
        updateEnvFile(repoEnvPath, { [key]: cleaned });
        let syncedToHermes = false;
        if (fs.existsSync(hermesHome) || path.resolve(hermesEnvPath) !== path.resolve(repoEnvPath)) {
          try {
            updateEnvFile(hermesEnvPath, { [key]: cleaned });
            syncedToHermes = true;
          } catch {
            syncedToHermes = false;
          }
        }
        process.env[key] = cleaned;
        return {
          action: "set",
          key,
          status: "set",
          syncedToHermes,
          restartRequiredForGateway: needsGatewayRestart,
          securityNote: "Secret value stored (chmod 600) and never echoed. Delete the chat message containing the key.",
        };
      }

      // delete
      const removedRepo = deleteEnvKey(repoEnvPath, key);
      const removedHermes = deleteEnvKey(hermesEnvPath, key);
      delete process.env[key];
      return {
        action: "delete",
        key,
        status: "empty",
        removedFromRepoEnv: removedRepo,
        removedFromHermesEnv: removedHermes,
        restartRequiredForGateway: needsGatewayRestart,
      };
    }
  );

  const EDITABLE_SETTING_KEYS = [
    "channel.name",
    "channel.handle",
    "channel.niche",
    "channel.region",
    "channel.locale",
    "channel.timezone",
    "channel.currency",
    "channel.bioUrl",
    "channel.bioCtaTemplate",
    "channel.disclosure",
    "defaults.privacyStatus",
    "defaults.dedupWindow",
    "defaults.avoidLastCategory",
    "defaults.includeAffiliateLinkInDescription",
    "defaults.containsSyntheticMedia",
    "critic.minUploadedVideos",
    "critic.minSyncedVideos",
    "critic.cooldownHours",
  ] as const;

  addTool(
    server,
    "manage_project_config",
    "Manage categories, stores, and module settings (CRUD)",
    "View or safely update project.config.json (categories, stores, channel info, default privacy, " +
      "dedup window, critic thresholds). Validates full Zod schema before atomic write with backup. " +
      "Never allows disabling policy.requireExplicitPublicApproval or expanding media.allowedDirs.",
    {
      action: z
        .enum(["view", "upsert_category", "delete_category", "upsert_store", "delete_store", "update_setting"])
        .describe("CRUD operation on project.config.json"),
      id: z.string().optional().describe("Category or store id (for delete_category/delete_store)"),
      category: z
        .object({
          id: z.string().min(1),
          label: z.string().min(1).optional(),
          weight: z.number().positive().optional(),
          enabled: z.boolean().optional(),
          stores: z.array(z.string().min(1)).min(1).optional(),
          querySuffix: z.string().max(80).optional(),
          avoidTerms: z.array(z.string().min(1)).optional(),
        })
        .optional(),
      store: z
        .object({
          id: z.string().min(1),
          label: z.string().min(1).optional(),
          urlTemplate: z.string().url().optional(),
          linkKind: z.enum(["search", "exact"]).optional(),
          affiliateTagEnv: z.string().optional(),
          allowedDomains: z.array(z.string().min(1)).optional(),
          requireHttps: z.boolean().optional(),
        })
        .optional(),
      setting: z
        .object({
          key: z.enum(EDITABLE_SETTING_KEYS),
          value: z.union([z.string(), z.number(), z.boolean()]),
        })
        .optional(),
      confirmSensitive: z
        .boolean()
        .optional()
        .describe("Required true when changing defaults.privacyStatus to public"),
    },
    { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    (args) => {
      const configPath = process.env.PROJECT_CONFIG
        ? path.resolve(process.env.PROJECT_CONFIG)
        : PATHS.projectConfig;
      const current = loadProjectConfig(configPath);
      if (args.action === "view") {
        return {
          action: "view",
          channel: current.channel,
          defaults: current.defaults,
          policy: current.policy,
          critic: current.critic,
          categories: current.categories,
          stores: current.stores,
          editableSettings: EDITABLE_SETTING_KEYS,
        };
      }

      const draft = JSON.parse(JSON.stringify(current));
      if (args.action === "upsert_category") {
        if (!args.category) throw new HarnessError("CONFIG_INVALID", "category object is required.");
        const idx = draft.categories.findIndex((c: { id: string }) => c.id === args.category!.id);
        if (idx >= 0) {
          draft.categories[idx] = { ...draft.categories[idx], ...args.category };
        } else {
          draft.categories.push(args.category);
        }
      } else if (args.action === "delete_category") {
        if (!args.id) throw new HarnessError("CONFIG_INVALID", "id is required.");
        const next = draft.categories.filter((c: { id: string }) => c.id !== args.id);
        if (next.length === draft.categories.length) {
          throw new HarnessError("CONFIG_INVALID", `Category "${args.id}" not found.`);
        }
        draft.categories = next;
      } else if (args.action === "upsert_store") {
        if (!args.store) throw new HarnessError("CONFIG_INVALID", "store object is required.");
        const { id, ...rest } = args.store;
        draft.stores[id] = { ...(draft.stores[id] ?? {}), ...rest };
      } else if (args.action === "delete_store") {
        if (!args.id || !draft.stores[args.id]) {
          throw new HarnessError("CONFIG_INVALID", `Store "${args.id ?? ""}" not found.`);
        }
        delete draft.stores[args.id];
      } else if (args.action === "update_setting") {
        if (!args.setting) throw new HarnessError("CONFIG_INVALID", "setting object is required.");
        if (
          args.setting.key === "defaults.privacyStatus" &&
          args.setting.value === "public" &&
          !args.confirmSensitive
        ) {
          throw new HarnessError(
            "APPROVAL_REQUIRED",
            "Changing default upload privacy to public requires confirmSensitive=true."
          );
        }
        const [section, field] = args.setting.key.split(".");
        if (!section || !field || !(section in draft)) {
          throw new HarnessError("CONFIG_INVALID", `Unsupported setting key: ${args.setting.key}`);
        }
        draft[section][field] = args.setting.value;
      }

      const validated = parseProjectConfig(draft, path.basename(configPath));
      atomicWriteJson(configPath, validated, { backup: true });
      return {
        action: args.action,
        saved: true,
        categoryCount: validated.categories.length,
        enabledCategoryCount: validated.categories.filter((c) => c.enabled).length,
        storeCount: Object.keys(validated.stores).length,
        defaultPrivacyStatus: validated.defaults.privacyStatus,
      };
    }
  );

  return server;
}

async function main(): Promise<void> {
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // stdout is reserved for MCP JSON-RPC; status goes to stderr.
  console.error(`[${SERVER_NAME}] MCP server v${SERVER_VERSION} ready on stdio`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`[${SERVER_NAME}] fatal: ${redactSecrets((err as Error).stack ?? String(err))}`);
    process.exit(1);
  });
}
