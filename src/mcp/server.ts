/**
 * open-video-harness MCP server (stdio).
 *
 * Hermes Agent runs this process and calls the tools below. This server does
 * deterministic I/O only: no LLM calls, no cron, no Telegram, no reasoning.
 *
 * Start: node dist/mcp/server.js
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z, type ZodRawShape } from "zod";
import { loadProjectConfig } from "../config/project";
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
import { loadVideos } from "../modules/storage/videos";
import { validateMediaFile } from "../modules/youtube/media";
import { getChannelStats, syncYoutubeStats, uploadShort } from "../modules/youtube/service";
import { syncBioPage } from "../modules/bio-sync/bioSync";
import { isHarnessError } from "../utils/errors";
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
    "Validate media, persist upload_in_progress intent, upload to YouTube Shorts with bio-code CTA " +
      "and disclosure, and update the record. Enforces policy.requireExplicitPublicApproval before " +
      "public uploads (requires confirmPublicUpload=true). Never blindly retries upload_outcome_unknown.",
    {
      filePath: z.string().min(1).describe("Absolute path to the rendered video file"),
      recordId: z.string().optional().describe("Record id (e.g. V12) from record_idea"),
      title: z.string().max(200).optional().describe("Optional title override"),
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
