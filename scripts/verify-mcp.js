// Quick stdio smoke test for the MCP server (no external deps).
// Usage: node scripts/verify-mcp.js
const { spawn } = require("node:child_process");
const path = require("node:path");

const serverPath = path.join(__dirname, "..", "dist", "mcp", "server.js");
const child = spawn(process.execPath, [serverPath], { stdio: ["pipe", "pipe", "pipe"] });

let buffer = "";
let stderr = "";
child.stdout.on("data", (d) => {
  buffer += d.toString();
});
child.stderr.on("data", (d) => {
  stderr += d.toString();
});
child.on("exit", (code, signal) => {
  console.error(`server exited code=${code} signal=${signal}`);
  console.error(stderr);
});

function send(msg) {
  child.stdin.write(JSON.stringify(msg) + "\n");
}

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

const timer = setTimeout(() => {
  console.error("Timed out waiting for tools/list");
  console.error("stdout:", buffer);
  console.error("stderr:", stderr);
  child.kill();
  process.exit(1);
}, 15000);

child.stdout.on("data", () => {
  const lines = buffer.split("\n").filter(Boolean);
  for (const line of lines) {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }
    if (msg.id === 1) {
      send({ jsonrpc: "2.0", method: "notifications/initialized" });
      send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    } else if (msg.id === 2) {
      clearTimeout(timer);
      const names = (msg.result?.tools || []).map((t) => t.name);
      console.log("MCP server ready. Tools (" + names.length + "): " + names.join(", "));
      child.kill();
      process.exit(names.length === 7 ? 0 : 1);
    }
  }
});
