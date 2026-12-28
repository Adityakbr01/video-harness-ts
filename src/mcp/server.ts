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
import { ConfigError } from "../config/project";
import { StorageError } from "../modules/storage/videos";
import { getNextCategory, getRecentVideos, recordIdea } from "../modules/affiliate/service";
import { getChannelStats, syncYoutubeStats, uploadShort } from "../modules/youtube/service";
import { syncBioPage } from "../modules/bio-sync/bioSync";

const SERVER_NAME = "open-video-harness";
const SERVER_VERSION = "1.0.0";

type ToolResult = {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
};

function ok(data: unknown): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

function fail(err: unknown): ToolResult {
  const message =
    err instanceof ConfigError || err instanceof StorageError
      ? err.message
      : err instanceof Error
        ? err.message
        : String(err);
  return { isError: true, content: [{ type: "text", text: `Error: ${message}` }] };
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
 * Keeps the per-tool generic inference shallow so `tsc` stays fast and low-RAM;
 * the SDK still validates arguments against the zod shape at runtime.
 */
function addTool<S extends ZodRawShape>(
  server: McpServer,
  name: string,
  title: string,
  description: string,
  shape: S,
  handler: (args: z.infer<z.ZodObject<S>>) => unknown | Promise<unknown>
): void {
  const register = server.registerTool.bind(server) as unknown as (
    n: string,
    cfg: { title: string; description: string; inputSchema: ZodRawShape },
    cb: (args: unknown) => Promise<ToolResult>
  ) => unknown;
  register(name, { title, description, inputSchema: shape }, async (args) =>
    run(() => handler(args as z.infer<z.ZodObject<S>>))
  );
}

export function createServer(): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });

  addTool(
    server,
    "get_next_category",
    "Get next weighted category",
    "Pick the next product category and store using weights from project.config.json. " +
      "Avoids the previous video's category by default and returns the recent 25 product names " +
      "so you do not repeat them. Use this before inventing a product idea.",
    {
      excludeCategoryIds: z.array(z.string()).optional().describe("Category ids to skip for this pick"),
      excludeStoreIds: z.array(z.string()).optional().describe("Store ids to skip for this pick"),
      avoidLastCategory: z
        .boolean()
        .optional()
        .describe("Skip the most recent record's category (default true)"),
    },
    (args) => getNextCategory(args)
  );

  addTool(
    server,
    "get_recent_videos",
    "Get recent videos",
    "Return records from data/videos.json, newest first. Defaults to the last 25 (the dedup window). " +
      "Filter by status 'idea' or 'uploaded'.",
    {
      limit: z.number().int().min(1).max(100).optional().describe("How many records (default 25)"),
      status: z.enum(["idea", "uploaded"]).optional().describe("Filter by record status"),
    },
    (args) => getRecentVideos(args)
  );

  addTool(
    server,
    "record_idea",
    "Record a product idea",
    "Save a new idea to data/videos.json with an auto id (V1, V2, ...), the store URL built from " +
      "project.config.json templates, and the bio CTA code. Rejects duplicates within the last 25 videos. " +
      "This is deterministic persistence: generate the idea and script with your own reasoning first.",
    {
      productName: z.string().min(2).max(140).describe("Short product name, e.g. 'minimal ceramic lamp'"),
      categoryId: z
        .string()
        .optional()
        .describe("Category id from project.config.json (weighted pick if omitted)"),
      storeId: z
        .string()
        .optional()
        .describe("Store id from the category (first allowed store if omitted)"),
      searchQuery: z.string().max(120).optional().describe("Search query for the store URL"),
      notes: z.string().max(1000).optional().describe("Free-form idea notes / script hint"),
      affiliateLink: z.string().optional().describe("Your tracked affiliate link, if you have one"),
      allowDuplicate: z.boolean().optional().describe("Bypass the 25-video dedup check"),
    },
    (args) => recordIdea(args)
  );

  addTool(
    server,
    "upload_short",
    "Upload a YouTube Short",
    "Upload a vertical video file to YouTube Shorts. Builds the title (#Shorts), description " +
      "(bio CTA with the video code + disclosure + optional link) from project.config.json, then marks " +
      "the matching record as uploaded. Requires YT_* OAuth env vars in .env. " +
      "Remember: links in Shorts descriptions are NOT clickable, so the bio code is the CTA.",
    {
      filePath: z.string().min(1).describe("Absolute path to the rendered .mp4/.mov file"),
      recordId: z.string().optional().describe("Record id (e.g. V12) from record_idea"),
      title: z.string().max(200).optional().describe("Optional title override"),
      description: z
        .string()
        .max(4000)
        .optional()
        .describe("Optional description body (disclosure and CTA are added automatically)"),
      tags: z.array(z.string()).optional().describe("Extra tags/hashtags"),
      privacyStatus: z
        .enum(["public", "unlisted", "private"])
        .optional()
        .describe("Override config privacy status"),
      affiliateLink: z.string().optional().describe("Optional link override for the description"),
      bioCode: z
        .string()
        .max(20)
        .optional()
        .describe("CTA code when no recordId is given (default 'BIO')"),
    },
    (args) => uploadShort(args)
  );

  addTool(
    server,
    "sync_youtube_stats",
    "Sync YouTube video stats",
    "Fetch views/likes/comments for uploaded videos in data/videos.json from YouTube Data API v3 " +
      "and save them back to each record. Requires YT_* OAuth env vars.",
    {
      recordIds: z
        .array(z.string())
        .optional()
        .describe("Optional record ids (e.g. ['V1','V2']). Syncs all uploaded videos if omitted."),
    },
    (args) => syncYoutubeStats(args.recordIds)
  );

  addTool(
    server,
    "get_channel_stats",
    "Get YouTube channel stats",
    "Return channel title, handle, subscriber count, total views and video count for the " +
      "authorized YouTube channel. Requires YT_* OAuth env vars.",
    {},
    () => getChannelStats()
  );

  addTool(
    server,
    "sync_bio_page",
    "Sync bio-link page",
    "Upsert a recorded product into the bio-link repo's products.json (newest first, max 100 items), " +
      "commit and push it so the public bio page shows the new code/link. " +
      "Requires BIO_REPO_DIR (and optional BIO_PRODUCTS_FILE, BIO_GIT_REMOTE, BIO_GIT_BRANCH) in .env.",
    {
      recordId: z.string().min(1).describe("Record id (e.g. V12) to publish"),
      image: z.string().optional().describe("Optional image URL for the bio card"),
      title: z.string().max(140).optional().describe("Optional title override"),
      url: z
        .string()
        .optional()
        .describe("Optional URL override (defaults to record affiliateLink or store URL)"),
      maxItems: z
        .number()
        .int()
        .min(1)
        .max(500)
        .optional()
        .describe("Max items kept in products.json (default 100)"),
      dryRun: z.boolean().optional().describe("Validate and report without writing or pushing"),
    },
    (args) => syncBioPage(args)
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
    console.error(`[${SERVER_NAME}] fatal: ${(err as Error).stack ?? err}`);
    process.exit(1);
  });
}
