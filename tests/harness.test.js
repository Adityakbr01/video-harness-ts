const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { parseProjectConfig } = require("../dist/config/project");
const { hasYouTubeEnv, getYouTubeEnv, getBioSyncEnv, optionalEnvStatus } = require("../dist/config/env");
const { redactSecrets, slugify, normalizeForCompare } = require("../dist/utils/sanitize");
const { buildStoreUrlDetailed, normalizeAffiliateLink } = require("../dist/modules/affiliate/urlBuilder");
const { pickCategory } = require("../dist/modules/affiliate/categories");
const { findDuplicateDetailed, recentVideos } = require("../dist/modules/affiliate/dedup");
const {
  atomicWriteJson,
  assertTransition,
  bumpCounter,
  loadState,
  loadVideos,
  mutateVideos,
  nextVideoId,
  saveState,
  saveVideos,
  withFileLock,
} = require("../dist/modules/storage/videos");
const { validateMediaFile } = require("../dist/modules/youtube/media");
const { classifyGoogleError } = require("../dist/modules/youtube/client");
const { uploadShort, syncYoutubeStats } = require("../dist/modules/youtube/service");
const { syncBioPage, loadBioProducts } = require("../dist/modules/bio-sync/bioSync");
const { evaluateCriticEligibility } = require("../dist/modules/critic/critic");
const { importLegacyVideos } = require("../dist/cli/import-legacy");

const EXAMPLE_CFG = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "project.config.example.json"), "utf8")
);

function makeTempDir(prefix = "ovh-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function sampleVideo(overrides = {}) {
  const now = new Date().toISOString();
  return {
    schemaVersion: 1,
    id: "V1",
    createdAt: now,
    updatedAt: now,
    status: "idea",
    categoryId: "home",
    categoryLabel: "Home Decor & Lighting",
    storeId: "amazon",
    storeLabel: "Amazon",
    productName: "Minimal Ceramic Lamp",
    slug: "minimal-ceramic-lamp",
    searchQuery: "minimal ceramic lamp",
    productUrl: "https://www.amazon.in/s?k=minimal%20ceramic%20lamp",
    linkKind: "search",
    views: 0,
    likes: 0,
    comments: 0,
    statsUnavailable: false,
    ...overrides,
  };
}

describe("Config & env validation", () => {
  it("parses project.config.example.json with safe defaults", () => {
    const cfg = parseProjectConfig(EXAMPLE_CFG);
    assert.equal(cfg.schemaVersion, 1);
    assert.equal(cfg.defaults.privacyStatus, "private");
    assert.equal(cfg.policy.requireExplicitPublicApproval, true);
    assert.equal(cfg.defaults.dedupWindow, 25);
    assert.deepEqual(cfg.critic.windowsDays, [5, 10, 30]);
  });

  it("rejects unknown store reference and all-disabled categories", () => {
    const badStore = structuredClone(EXAMPLE_CFG);
    badStore.categories[0].stores = ["does-not-exist"];
    assert.throws(() => parseProjectConfig(badStore), /unknown store/i);

    const noEnabled = structuredClone(EXAMPLE_CFG);
    noEnabled.categories.forEach((c) => (c.enabled = false));
    assert.throws(() => parseProjectConfig(noEnabled), /enabled category/i);
  });

  it("handles missing optional env vars without crashing and reports counts only", () => {
    assert.equal(hasYouTubeEnv({}), false);
    assert.throws(() => getYouTubeEnv({}), /YT_CLIENT_ID/);
    assert.throws(() => getBioSyncEnv({}), /BIO_REPO_DIR/);
    const counts = optionalEnvStatus({ GROQ_API_KEY_1: "super-secret-value" });
    assert.equal(counts.groq, 1);
    assert.equal(counts.gemini, 0);
  });

  it("redacts secret values from error strings", () => {
    const fakeSecret = "sk-test-secret-9999999999";
    const redacted = redactSecrets(`failed with ${fakeSecret} and Bearer tok123456`, {
      OPENROUTER_API_KEY_1: fakeSecret,
    });
    assert.ok(!redacted.includes(fakeSecret));
    assert.ok(!redacted.includes("tok123456"));
    assert.ok(redacted.includes("[REDACTED:OPENROUTER_API_KEY_1]"));
  });
});

describe("Affiliate URL builder", () => {
  it("renders hyphenated slugs, unicode, query, product_id, and affiliate_tag", () => {
    assert.equal(slugify("Café Décor Lamp — Pro!"), "cafe-decor-lamp-pro");
    const store = {
      label: "Custom",
      urlTemplate: "https://shop.example.com/{{slug}}/p/{{product_id}}?q={{query}}&tag={{affiliate_tag}}",
      linkKind: "exact",
      affiliateTagEnv: "TEST_TAG",
      allowedDomains: ["shop.example.com"],
      requireHttps: true,
    };
    const out = buildStoreUrlDetailed(store, {
      productName: "Café Décor Lamp",
      searchQuery: "warm lamp under 999",
      productId: "SKU 123",
      env: { TEST_TAG: "my-tag-21" },
    });
    assert.equal(
      out.url,
      "https://shop.example.com/cafe-decor-lamp/p/SKU%20123?q=warm%20lamp%20under%20999&tag=my-tag-21"
    );
    assert.equal(out.linkKind, "exact");
  });

  it("rejects unresolved placeholders, http when requireHttps, embedded credentials, and bad domain", () => {
    const store = {
      label: "Custom",
      urlTemplate: "https://shop.example.com/p/{{product_id}}",
      linkKind: "exact",
      allowedDomains: ["shop.example.com"],
      requireHttps: true,
    };
    assert.throws(() => buildStoreUrlDetailed(store, { productName: "Lamp" }), /unresolved placeholder/i);
    assert.throws(() => normalizeAffiliateLink("http://example.com/a"), /https/i);
    assert.throws(() => normalizeAffiliateLink("https://user:pass@example.com/a"), /credentials/i);
    assert.throws(
      () => normalizeAffiliateLink("https://evil.example.org/a", { allowedDomains: ["shop.example.com"] }),
      /allowedDomains/i
    );
  });
});

describe("Weighted category picker & 25-video dedup", () => {
  it("picks deterministically, skips disabled/excluded categories, and errors on empty pool", () => {
    const cfg = parseProjectConfig(EXAMPLE_CFG);
    cfg.categories[0].enabled = false;
    const picked = pickCategory(cfg, { random: () => 0.0 });
    assert.notEqual(picked.category.id, "fashion");

    assert.throws(
      () => pickCategory(cfg, { excludeCategoryIds: cfg.categories.map((c) => c.id) }),
      /No enabled categories left/i
    );
  });

  it("deduplicates by normalized name, slug, word overlap, productId, and canonical URL within window", () => {
    const records = Array.from({ length: 30 }, (_, i) =>
      sampleVideo({
        id: `V${i + 1}`,
        createdAt: new Date(Date.UTC(2026, 0, i + 1)).toISOString(),
        productName: i === 2 ? "Old Vintage Mug" : i === 28 ? "Nordic Ceramic Table Lamp" : `Unique Item ${i}`,
        productId: i === 28 ? "ASIN-LAMP-1" : undefined,
        productUrl: `https://www.amazon.in/dp/item-${i}`,
      })
    );
    const recent = recentVideos(records, 25);
    assert.equal(recent.length, 25);
    assert.equal(findDuplicateDetailed("Old Vintage Mug", recent), undefined); // outside 25-video window
    assert.equal(findDuplicateDetailed("nordic-ceramic-table-lamp", recent)?.reason, "slug");
    assert.equal(findDuplicateDetailed({ productName: "X", productId: "asin-lamp-1" }, recent)?.reason, "product_id");
    assert.equal(
      findDuplicateDetailed({ productName: "Different", productUrl: "https://www.amazon.in/dp/item-28/" }, recent)?.reason,
      "url"
    );
    assert.equal(normalizeForCompare("  Minimal—Lamp!! "), "minimal lamp");
  });
});

describe("Atomic storage, locking, backups & monotonic IDs", () => {
  it("writes atomically with backup, detects corruption, recovers stale locks, and preserves monotonic IDs", () => {
    const dir = makeTempDir();
    const videosFile = path.join(dir, "videos.json");
    const stateFile = path.join(dir, "state.json");
    const lockFile = path.join(dir, ".videos.json.lock");

    saveVideos([sampleVideo({ id: "V1" })], videosFile);
    saveVideos([sampleVideo({ id: "V1" }), sampleVideo({ id: "V2" })], videosFile);
    assert.ok(fs.existsSync(`${videosFile}.bak`));
    assert.equal(loadVideos(videosFile).length, 2);

    // Monotonic counter survives removal
    const st = bumpCounter(loadState(stateFile), "V9", "V");
    saveState(st, stateFile);
    assert.equal(nextVideoId([sampleVideo({ id: "V2" })], "V", loadState(stateFile)), "V10");

    // Stale lock recovery
    fs.writeFileSync(lockFile, "stale", "utf8");
    const oldTime = new Date(Date.now() - 60_000);
    fs.utimesSync(lockFile, oldTime, oldTime);
    const res = withFileLock(lockFile, () => "recovered", { staleMs: 5_000, timeoutMs: 2_000 });
    assert.equal(res, "recovered");

    // Corruption detection (never silently returns [])
    fs.writeFileSync(videosFile, "{not-json", "utf8");
    assert.throws(() => loadVideos(videosFile), /not valid JSON/i);

    // Lifecycle transitions
    assert.doesNotThrow(() => assertTransition("idea", "upload_in_progress"));
    assert.throws(() => assertTransition("published", "idea"), /Invalid video lifecycle transition/);

    // Atomic json write check
    const extra = path.join(dir, "extra.json");
    atomicWriteJson(extra, { ok: true });
    assert.deepEqual(JSON.parse(fs.readFileSync(extra, "utf8")), { ok: true });

    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("serializes mutateVideos cleanly across updates", () => {
    const dir = makeTempDir();
    const videosFile = path.join(dir, "videos.json");
    for (let i = 1; i <= 5; i++) {
      mutateVideos(
        (curr, state) => {
          const id = nextVideoId(curr, "V", state);
          return {
            videos: [...curr, sampleVideo({ id, productName: `Product ${i}` })],
            state: bumpCounter(state, id, "V"),
            result: id,
          };
        },
        videosFile
      );
    }
    const ids = loadVideos(videosFile).map((v) => v.id);
    assert.deepEqual(ids, ["V1", "V2", "V3", "V4", "V5"]);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("Media validation & YouTube upload safety (mocked)", () => {
  it("blocks files outside allowedDirs, bad extensions, and enforces approval + unknown outcome", async () => {
    const dir = makeTempDir();
    const mediaDir = path.join(dir, "media");
    fs.mkdirSync(mediaDir, { recursive: true });
    const goodClip = path.join(mediaDir, "clip.mp4");
    fs.writeFileSync(goodClip, Buffer.from("fake-mp4-content-for-hash"));
    const outsideClip = path.join(dir, "outside.mp4");
    fs.writeFileSync(outsideClip, Buffer.from("outside"));
    const badExt = path.join(mediaDir, "note.txt");
    fs.writeFileSync(badExt, "hello");

    const cfg = parseProjectConfig(EXAMPLE_CFG);
    cfg.media.allowedDirs = [mediaDir];

    await assert.rejects(() => validateMediaFile(outsideClip, cfg), /outside permitted/i);
    await assert.rejects(() => validateMediaFile(badExt, cfg), /Unsupported video extension/i);
    const probe = await validateMediaFile(goodClip, cfg);
    assert.equal(probe.sha256.length, 64);

    const videosFile = path.join(dir, "videos.json");
    saveVideos([sampleVideo({ id: "V1" })], videosFile);

    // Public upload blocked without confirmPublicUpload
    await assert.rejects(
      () =>
        uploadShort(
          { filePath: goodClip, recordId: "V1", privacyStatus: "public" },
          {
            loadConfig: () => cfg,
            videosFile,
            clientFactory: () => ({ videos: { insert: async () => ({ data: { id: "yt1" } }) } }),
          }
        ),
      (err) => err.code === "APPROVAL_REQUIRED"
    );

    // Ambiguous network error marks upload_outcome_unknown
    await assert.rejects(
      () =>
        uploadShort(
          { filePath: goodClip, recordId: "V1", privacyStatus: "private" },
          {
            loadConfig: () => cfg,
            videosFile,
            clientFactory: () => ({
              videos: {
                insert: async () => {
                  const e = new Error("socket hang up");
                  e.code = "ECONNRESET";
                  throw e;
                },
              },
            }),
          }
        ),
      (err) => err.code === "UPLOAD_OUTCOME_UNKNOWN"
    );
    assert.equal(loadVideos(videosFile)[0].status, "upload_outcome_unknown");

    // Refuses blind retry while upload_outcome_unknown
    await assert.rejects(
      () =>
        uploadShort(
          { filePath: goodClip, recordId: "V1", privacyStatus: "private" },
          {
            loadConfig: () => cfg,
            videosFile,
            clientFactory: () => ({ videos: { insert: async () => ({ data: { id: "yt2" } }) } }),
          }
        ),
      (err) => err.code === "UPLOAD_OUTCOME_UNKNOWN"
    );

    // Error classification checks
    assert.equal(classifyGoogleError({ response: { status: 401, data: { error: { errors: [{ reason: "authError" }] } } } }).kind, "auth");
    assert.equal(classifyGoogleError({ response: { status: 403, data: { error: { errors: [{ reason: "quotaExceeded" }] } } } }).kind, "quota");

    // Stats unavailable vs zero
    saveVideos([sampleVideo({ id: "V2", status: "uploaded", youtubeId: "abc", uploadedAt: new Date().toISOString() })], videosFile);
    const syncRes = await syncYoutubeStats(undefined, {
      videosFile,
      clientFactory: () => ({ videos: { list: async () => ({ data: { items: [] } }) } }),
    });
    assert.deepEqual(syncRes.notFound, ["V2"]);
    assert.equal(loadVideos(videosFile)[0].statsUnavailable, true);

    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("Bio-link sync (local bare git remote)", () => {
  it("supports dry-run, local commit + push, idempotency, and bio_pending on push failure", () => {
    const dir = makeTempDir();
    const remoteDir = path.join(dir, "remote.git");
    const repoDir = path.join(dir, "bio-repo");
    const videosFile = path.join(dir, "videos.json");

    execFileSync("git", ["init", "--bare", remoteDir], { stdio: "ignore" });
    execFileSync("git", ["init", "-b", "main", repoDir], { stdio: "ignore" });
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repoDir });
    execFileSync("git", ["config", "user.name", "Test User"], { cwd: repoDir });
    execFileSync("git", ["remote", "add", "origin", remoteDir], { cwd: repoDir });

    saveVideos([sampleVideo({ id: "V1", status: "uploaded", youtubeId: "yt123" })], videosFile);

    const bioEnv = {
      BIO_REPO_DIR: repoDir,
      BIO_PRODUCTS_FILE: "products.json",
      BIO_GIT_REMOTE: "origin",
      BIO_GIT_BRANCH: "main",
      BIO_COMMIT_PREFIX: "chore(bio): upsert",
    };

    const dry = syncBioPage({ recordId: "V1", dryRun: true }, { bioEnv, videosFile, skipConfigLoad: true });
    assert.equal(dry.dryRun, true);
    assert.equal(dry.committed, false);

    const live = syncBioPage({ recordId: "V1" }, { bioEnv, videosFile, skipConfigLoad: true });
    assert.equal(live.committed, true);
    assert.equal(live.pushed, true);
    assert.equal(loadBioProducts(path.join(repoDir, "products.json"))[0].code, "V1");
    assert.equal(loadVideos(videosFile)[0].status, "published");

    // Push failure -> persists bio_pending & returns BIO_SYNC_PENDING
    assert.throws(
      () =>
        syncBioPage(
          { recordId: "V1", title: "Updated Lamp" },
          { bioEnv: { ...bioEnv, BIO_GIT_REMOTE: "nonexistent-remote" }, videosFile, skipConfigLoad: true }
        ),
      (err) => err.code === "BIO_SYNC_PENDING"
    );
    assert.equal(loadVideos(videosFile)[0].status, "bio_pending");

    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("Critic 5d/10d/30d guard & legacy import", () => {
  it("blocks edits until observation window, thresholds, and cooldown are satisfied", () => {
    const cfg = parseProjectConfig(EXAMPLE_CFG);
    const now = new Date("2026-12-28T00:00:00Z");
    const recentVideosList = Array.from({ length: 5 }, (_, i) =>
      sampleVideo({
        id: `V${i + 1}`,
        status: "uploaded",
        uploadedAt: new Date(now.getTime() - (i + 1) * 86_400_000).toISOString(),
        lastSyncedAt: now.toISOString(),
        views: 100 * (i + 1),
      })
    );

    const blocked = evaluateCriticEligibility(cfg, recentVideosList, { schemaVersion: 1, counters: {} }, now);
    assert.equal(blocked.windows[0].windowDays, 5);
    assert.equal(blocked.windows[0].eligible, true); // 5d window met
    assert.equal(blocked.windows[1].eligible, false); // 10d window not met

    const cooled = evaluateCriticEligibility(
      cfg,
      recentVideosList,
      { schemaVersion: 1, counters: {}, lastCriticChangeAt: new Date(now.getTime() - 3_600_000).toISOString() },
      now
    );
    assert.equal(cooled.cooldownActive, true);
    assert.equal(cooled.anyEligible, false);
  });

  it("imports legacy records read-only, preserves IDs/stats, and skips duplicates", () => {
    const dir = makeTempDir();
    const legacyFile = path.join(dir, "legacy.json");
    const targetFile = path.join(dir, "videos.json");
    fs.writeFileSync(
      legacyFile,
      JSON.stringify([
        { id: "#V9", productName: "Desk Lamp", category: "Home", store: "Amazon", url: "https://example.com/lamp", youtubeId: "yt9", views: 420 },
        { id: "#V9", productName: "Desk Lamp", url: "https://example.com/lamp" },
        { productName: "Broken Row" },
      ])
    );

    const dry = importLegacyVideos(legacyFile, { dryRun: true, targetFile });
    assert.equal(dry.imported, 1);
    assert.equal(dry.skippedDuplicates, 1);
    assert.equal(dry.incompatible.length, 1);
    assert.equal(fs.existsSync(targetFile), false);

    const real = importLegacyVideos(legacyFile, { targetFile });
    assert.equal(real.imported, 1);
    const saved = loadVideos(targetFile);
    assert.equal(saved[0].id, "V9");
    assert.equal(saved[0].views, 420);
    assert.equal(nextVideoId(saved, "V", loadState(path.join(dir, "state.json"))), "V10");

    fs.rmSync(dir, { recursive: true, force: true });
  });
});
