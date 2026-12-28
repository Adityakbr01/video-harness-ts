const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  deleteEnvKey,
  exportEnvFile,
  importEnvFile,
  mergeHermesConfigYaml,
  registerHermesLocal,
  syncEnvKeysToHermes,
  updateEnvFile,
} = require("../dist/cli/setup-wizard");

function makeTempDir(prefix = "ovh-wiz-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

describe("Setup wizard (.env & Hermes config merge)", () => {
  it("merges allowed keys into .env without clobbering existing lines or comments", () => {
    const dir = makeTempDir();
    const envFile = path.join(dir, ".env");
    fs.writeFileSync(envFile, "# keep me\nEXISTING=1\nYT_CLIENT_ID=old\n", "utf8");
    const written = updateEnvFile(envFile, {
      YT_CLIENT_ID: "new-id",
      GROQ_API_KEY_1: "fake-g1",
      DISALLOWED_KEY: "nope",
    });
    assert.deepEqual(written.sort(), ["GROQ_API_KEY_1", "YT_CLIENT_ID"]);
    const saved = fs.readFileSync(envFile, "utf8");
    assert.ok(saved.includes("# keep me"));
    assert.ok(saved.includes("EXISTING=1"));
    assert.ok(saved.includes("YT_CLIENT_ID=new-id"));
    assert.ok(!saved.includes("DISALLOWED_KEY"));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("merges mcp_servers.open_video_harness idempotently without losing other servers or keys", () => {
    const initial =
      "model:\n  default: test\n\nmcp_servers:\n  other_tool:\n    command: npx\n    args: [\"-y\", \"other\"]\n\napprovals:\n  mode: smart\n";
    const once = mergeHermesConfigYaml(initial, "/opt/ovh/dist/mcp/server.js", "/opt/ovh");
    const twice = mergeHermesConfigYaml(once, "/opt/ovh/dist/mcp/server.js", "/opt/ovh");
    assert.equal(once, twice);
    assert.ok(twice.includes("other_tool:"));
    assert.ok(twice.includes("open_video_harness:"));
    assert.ok(twice.includes("mode: smart"));
    assert.equal((twice.match(/open_video_harness:/g) || []).length, 1);
  });

  it("creates backup and links skill inside an isolated Hermes home", () => {
    const dir = makeTempDir();
    const hermesHome = path.join(dir, ".hermes");
    fs.mkdirSync(hermesHome, { recursive: true });
    fs.writeFileSync(path.join(hermesHome, "config.yaml"), "approvals:\n  mode: manual\n", "utf8");
    const res = registerHermesLocal(hermesHome, path.join(__dirname, ".."));
    assert.ok(res.backupPath && fs.existsSync(res.backupPath));
    assert.ok(fs.lstatSync(res.skillPath));
    const yaml = fs.readFileSync(res.configPath, "utf8");
    assert.ok(yaml.includes("mode: manual"));
    assert.ok(yaml.includes("open_video_harness:"));
    // Idempotent second call must not crash
    assert.doesNotThrow(() => registerHermesLocal(hermesHome, path.join(__dirname, "..")));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("syncs allowed repo .env keys into Hermes .env without echoing values or touching unrelated keys", () => {
    const dir = makeTempDir();
    const srcEnv = path.join(dir, "repo.env");
    const dstEnv = path.join(dir, "hermes.env");
    fs.writeFileSync(
      srcEnv,
      "GROQ_API_KEY_1=fake-g1\nGEMINI_API_KEY_1=fake-gm1\nOPENROUTER_API_KEY_1=fake-or1\nYT_CLIENT_ID=fake-yt\nAMAZON_IN_TAG=\nUNRELATED=skip\n",
      "utf8"
    );
    fs.writeFileSync(dstEnv, "KEEP_ME=yes\n", "utf8");
    const keys = syncEnvKeysToHermes(srcEnv, dstEnv);
    assert.deepEqual(keys.sort(), ["GEMINI_API_KEY_1", "GROQ_API_KEY_1", "OPENROUTER_API_KEY_1", "YT_CLIENT_ID"]);
    const out = fs.readFileSync(dstEnv, "utf8");
    assert.ok(out.includes("KEEP_ME=yes"));
    assert.ok(out.includes("GROQ_API_KEY_1=fake-g1"));
    assert.ok(!out.includes("UNRELATED="));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("supports 1-click .env import and redacted/full export with allowlist", () => {
    const dir = makeTempDir();
    const importSrc = path.join(dir, "import.env");
    const targetEnv = path.join(dir, "target.env");
    const hermesEnv = path.join(dir, "hermes.env");
    const expRedacted = path.join(dir, "template.env");
    const expFull = path.join(dir, "backup.env");

    fs.writeFileSync(
      importSrc,
      "GROQ_API_KEY_1=fake-g1\nYT_CLIENT_ID=fake-yt\nIGNORED=nope\n",
      "utf8"
    );
    const imp = importEnvFile(importSrc, targetEnv, hermesEnv);
    assert.deepEqual(imp.targetKeys.sort(), ["GROQ_API_KEY_1", "YT_CLIENT_ID"]);
    assert.deepEqual(imp.hermesKeys.sort(), ["GROQ_API_KEY_1", "YT_CLIENT_ID"]);

    const redKeys = exportEnvFile(targetEnv, expRedacted, { redacted: true });
    assert.equal(redKeys.length, 2);
    assert.ok(!fs.readFileSync(expRedacted, "utf8").includes("fake-g1"));

    exportEnvFile(targetEnv, expFull, { redacted: false });
    assert.ok(fs.readFileSync(expFull, "utf8").includes("GROQ_API_KEY_1=fake-g1"));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("deletes allowlisted keys cleanly without affecting unrelated lines", () => {
    const dir = makeTempDir();
    const envFile = path.join(dir, ".env");
    fs.writeFileSync(envFile, "# header\nKEEP_ME=yes\nGROQ_API_KEY_1=fake-g1\nAMAZON_IN_TAG=tag-21\n", "utf8");
    assert.equal(deleteEnvKey(envFile, "NOT_ALLOWED"), false);
    assert.equal(deleteEnvKey(envFile, "GROQ_API_KEY_1"), true);
    assert.equal(deleteEnvKey(envFile, "GROQ_API_KEY_1"), false);
    const out = fs.readFileSync(envFile, "utf8");
    assert.ok(out.includes("# header"));
    assert.ok(out.includes("KEEP_ME=yes"));
    assert.ok(out.includes("AMAZON_IN_TAG=tag-21"));
    assert.ok(!out.includes("GROQ_API_KEY_1="));
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
