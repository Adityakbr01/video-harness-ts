const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const { createEnvGuiServer, mapProviderKeys, parseBulkEnv } = require("../dist/cli/env-gui");

function req(port, reqPath, opts = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request(
      { hostname: "127.0.0.1", port, path: reqPath, method: opts.method || "GET", headers: opts.headers || {} },
      (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
      }
    );
    r.on("error", reject);
    if (opts.body) r.write(opts.body);
    r.end();
  });
}

describe("On-demand env-gui (0 MB idle RAM)", () => {
  it("maps single provider slots and allowlists bulk .env imports", () => {
    assert.deepEqual(mapProviderKeys("groq", ["k1", "", "k3"]), {
      GROQ_API_KEY_1: "k1",
      GROQ_API_KEY_3: "k3",
    });
    assert.throws(() => mapProviderKeys("invalid", ["x"]), /Unknown provider/);
    const parsed = parseBulkEnv("OPENROUTER_API_KEY_2=ok2\nOTHER=skip\nGEMINI_API_KEY_1=\n");
    assert.deepEqual(parsed.validKeys, ["OPENROUTER_API_KEY_2"]);
    assert.deepEqual(parsed.ignoredKeys.sort(), ["GEMINI_API_KEY_1", "OTHER"]);
  });

  it("enforces one-time token, saves provider + bulk keys to both .env files, and never echoes secrets", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ovh-envgui-"));
    const repoEnv = path.join(dir, "repo.env");
    const hermesEnv = path.join(dir, "hermes.env");
    let closed = false;
    const { server, token } = createEnvGuiServer({
      repoEnvFile: repoEnv,
      hermesEnvFile: hermesEnv,
      onShutdown: () => { closed = true; },
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const port = server.address().port;

    try {
      const unauth = await req(port, "/api/status");
      assert.equal(unauth.status, 401);

      const prov = await req(port, "/api/provider-save", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-EnvGui-Token": token },
        body: JSON.stringify({ provider: "groq", values: ["g-secret-1", "g-secret-2"] }),
      });
      assert.equal(prov.status, 200);
      assert.ok(!prov.body.includes("g-secret-1"));
      assert.ok(fs.readFileSync(repoEnv, "utf8").includes("GROQ_API_KEY_1=g-secret-1"));
      assert.ok(fs.readFileSync(hermesEnv, "utf8").includes("GROQ_API_KEY_2=g-secret-2"));

      const bulk = await req(port, "/api/import", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-EnvGui-Token": token },
        body: JSON.stringify({ content: "YT_CLIENT_ID=yt-secret-id\nBAD=1\n" }),
      });
      assert.equal(bulk.status, 200);
      assert.ok(!bulk.body.includes("yt-secret-id"));

      const exp = await req(port, `/api/export?redacted=1&token=${token}`);
      assert.equal(exp.status, 200);
      assert.ok(exp.body.includes("GROQ_API_KEY_1="));
      assert.ok(!exp.body.includes("g-secret-1"));

      const shut = await req(port, "/api/shutdown", {
        method: "POST",
        headers: { "X-EnvGui-Token": token },
      });
      assert.equal(shut.status, 200);
      await new Promise((r) => setTimeout(r, 250));
      assert.equal(closed, true);
    } finally {
      server.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
