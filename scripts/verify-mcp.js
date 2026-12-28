// End-to-end stdio smoke test for the MCP server (zero external deps).
// Verifies initialize, tools/list (all 15 tools), tools/call, invalid args,
// zero stdout pollution, and clean shutdown.
// Usage: node scripts/verify-mcp.js
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const EXPECTED_TOOLS = [
  "get_project_status",
  "get_next_category",
  "get_recent_videos",
  "check_duplicate",
  "build_affiliate_url",
  "record_idea",
  "get_video",
  "validate_media",
  "upload_short",
  "sync_youtube_stats",
  "get_channel_stats",
  "list_channel_videos",
  "sync_bio_page",
  "get_pending_operations",
  "reconcile_operation",
  "get_critic_eligibility",
  "manage_env_keys",
  "manage_project_config",
];

// Use an isolated temp root with the example config so tests never touch real data or .env.
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ovh-mcp-smoke-"));
const repoRoot = path.resolve(__dirname, "..");
fs.copyFileSync(
  path.join(repoRoot, "project.config.example.json"),
  path.join(tmpRoot, "project.config.json")
);
fs.mkdirSync(path.join(tmpRoot, "data"), { recursive: true });
fs.writeFileSync(path.join(tmpRoot, "data", "videos.json"), "[]\n", "utf8");

const serverPath = path.join(repoRoot, "dist", "mcp", "server.js");
const child = spawn(process.execPath, [serverPath], {
  stdio: ["pipe", "pipe", "pipe"],
  env: {
    PATH: process.env.PATH,
    HOME: tmpRoot,
    HERMES_HOME: path.join(tmpRoot, ".hermes"),
    OPEN_VIDEO_HARNESS_ROOT: tmpRoot,
    PROJECT_CONFIG: path.join(tmpRoot, "project.config.json"),
  },
});

let buffer = "";
let stderr = "";
let nonJsonLines = [];

function cleanup(exitCode) {
  try {
    child.kill();
  } catch {}
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  } catch {}
  process.exit(exitCode);
}

function send(msg) {
  child.stdin.write(JSON.stringify(msg) + "\n");
}

const timer = setTimeout(() => {
  console.error("Timed out waiting for MCP verification steps");
  console.error("stderr:", stderr);
  cleanup(1);
}, 15000);

child.stderr.on("data", (d) => {
  stderr += d.toString();
});

const seenIds = new Set();

child.stdout.on("data", (d) => {
  buffer += d.toString();
  const lines = buffer.split("\n");
  buffer = lines.pop() ?? "";
  for (const line of lines) {
    if (!line.trim()) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      nonJsonLines.push(line);
      continue;
    }
    if (seenIds.has(msg.id)) continue;
    seenIds.add(msg.id);

    if (msg.id === 1) {
      if (!msg.result?.protocolVersion) {
        console.error("Missing protocolVersion in initialize response");
        cleanup(1);
      }
      send({ jsonrpc: "2.0", method: "notifications/initialized" });
      send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    } else if (msg.id === 2) {
      const names = (msg.result?.tools || []).map((t) => t.name);
      const missing = EXPECTED_TOOLS.filter((t) => !names.includes(t));
      if (missing.length > 0 || names.length !== EXPECTED_TOOLS.length) {
        console.error(`Tool mismatch. got (${names.length}): ${names.join(", ")}, missing: ${missing.join(", ")}`);
        cleanup(1);
      }
      send({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "get_project_status", arguments: {} },
      });
    } else if (msg.id === 3) {
      const body = JSON.parse(msg.result?.content?.[0]?.text || "{}");
      if (body.capabilities?.youtubeOAuthConfigured !== false) {
        console.error("Expected missing optional YT env to report false cleanly");
        cleanup(1);
      }
      send({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: {
          name: "build_affiliate_url",
          arguments: { storeId: "unknown_store", productName: "lamp" },
        },
      });
    } else if (msg.id === 4) {
      if (!msg.result?.isError) {
        console.error("Expected structured error for unknown storeId");
        cleanup(1);
      }
      const errBody = JSON.parse(msg.result?.content?.[0]?.text || "{}");
      if (errBody.errorCode !== "CONFIG_INVALID") {
        console.error("Expected CONFIG_INVALID errorCode, got:", errBody);
        cleanup(1);
      }
      send({
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: { name: "manage_env_keys", arguments: { action: "list" } },
      });
    } else if (msg.id === 5) {
      const envBody = JSON.parse(msg.result?.content?.[0]?.text || "{}");
      if (envBody.action !== "list" || envBody.groups?.groq?.count !== "0/4") {
        console.error("Unexpected manage_env_keys list response:", envBody);
        cleanup(1);
      }
      send({
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: { name: "manage_project_config", arguments: { action: "view" } },
      });
    } else if (msg.id === 6) {
      const cfgBody = JSON.parse(msg.result?.content?.[0]?.text || "{}");
      if (cfgBody.action !== "view" || !Array.isArray(cfgBody.categories)) {
        console.error("Unexpected manage_project_config view response:", cfgBody);
        cleanup(1);
      }
      clearTimeout(timer);
      if (nonJsonLines.length > 0) {
        console.error("STDOUT pollution detected:", nonJsonLines);
        cleanup(1);
      }
      console.log(
        `MCP smoke PASS: ${EXPECTED_TOOLS.length} tools listed, status/env/config calls ok, error handling ok, 0 stdout pollution.`
      );
      cleanup(0);
    }
  }
});

send({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "verify-mcp", version: "1.0.0" },
  },
});
