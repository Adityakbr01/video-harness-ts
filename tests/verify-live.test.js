const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
  mergeHermesModelYaml,
  verifyAiProvider,
  verifyTelegramSetup,
} = require("../dist/cli/verify-live");

function mockResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => (typeof body === "string" ? JSON.parse(body) : body),
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
  };
}

describe("Live onboarding verification (mocked fetch)", () => {
  it("verifies Gemini and OpenAI-compatible providers (Groq/OpenRouter/Custom) and rejects bad URLs", async () => {
    const geminiOk = await verifyAiProvider(
      {
        provider: "gemini",
        apiKey: "fake-gemini-key",
        baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        model: "gemini-3.1-flash-lite",
      },
      async (url, init) => {
        assert.ok(url.includes(":generateContent"));
        assert.equal(init.headers["x-goog-api-key"], "fake-gemini-key");
        return mockResponse(200, { candidates: [] });
      }
    );
    assert.equal(geminiOk.ok, true);

    const customOk = await verifyAiProvider(
      {
        provider: "custom",
        apiKey: "fake-custom-key",
        baseUrl: "https://api.example.com/v1/",
        model: "my-model",
      },
      async (url, init) => {
        assert.equal(url, "https://api.example.com/v1/chat/completions");
        assert.equal(init.headers.authorization, "Bearer fake-custom-key");
        return mockResponse(200, { choices: [] });
      }
    );
    assert.equal(customOk.ok, true);

    const badUrl = await verifyAiProvider({
      provider: "custom",
      apiKey: "fake-key",
      baseUrl: "http://insecure.example.com/v1",
      model: "x",
    });
    assert.equal(badUrl.ok, false);
    assert.ok(badUrl.reason.includes("https://"));
  });

  it("explains AI HTTP failures and redacts API keys", async () => {
    const secret = "fake-secret-value-12345";
    const res401 = await verifyAiProvider(
      {
        provider: "groq",
        apiKey: secret,
        baseUrl: "https://api.groq.com/openai/v1",
        model: "llama-3.3-70b-versatile",
      },
      async () => mockResponse(401, `bad key ${secret}`)
    );
    assert.equal(res401.ok, false);
    assert.equal(res401.httpStatus, 401);
    assert.ok(!res401.reason.includes(secret));
    assert.ok(res401.reason.includes("Invalid API key"));
  });

  it("passes 4-step Telegram check and catches 409 Conflict / 403 tap Start without leaking token", async () => {
    const token = "123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef";
    const okRes = await verifyTelegramSetup(
      { botToken: token, chatId: "5827184818" },
      async (url) => {
        if (url.endsWith("/getMe")) return mockResponse(200, { ok: true, result: { username: "my_test_bot" } });
        if (url.endsWith("/getWebhookInfo")) return mockResponse(200, { ok: true, result: { url: "" } });
        if (url.includes("/getUpdates")) return mockResponse(200, { ok: true, result: [] });
        if (url.endsWith("/sendMessage")) return mockResponse(200, { ok: true, result: {} });
        throw new Error(`unexpected URL: ${url}`);
      }
    );
    assert.equal(okRes.ok, true);
    assert.equal(okRes.botUsername, "my_test_bot");

    const conflictRes = await verifyTelegramSetup(
      { botToken: token, chatId: "5827184818" },
      async (url) => {
        if (url.endsWith("/getMe")) return mockResponse(200, { ok: true, result: { username: "my_test_bot" } });
        if (url.endsWith("/getWebhookInfo")) return mockResponse(200, { ok: true, result: { url: "" } });
        if (url.includes("/getUpdates")) return mockResponse(409, { ok: false, description: "Conflict" });
        return mockResponse(200, { ok: true });
      }
    );
    assert.equal(conflictRes.ok, false);
    assert.equal(conflictRes.httpStatus, 409);
    assert.ok(!conflictRes.reason.includes(token));

    const startRes = await verifyTelegramSetup(
      { botToken: token, chatId: "5827184818" },
      async (url) => {
        if (url.endsWith("/getMe")) return mockResponse(200, { ok: true, result: { username: "my_test_bot" } });
        if (url.endsWith("/getWebhookInfo")) return mockResponse(200, { ok: true, result: { url: "" } });
        if (url.includes("/getUpdates")) return mockResponse(200, { ok: true, result: [] });
        return mockResponse(403, { ok: false, description: "Forbidden" });
      }
    );
    assert.equal(startRes.ok, false);
    assert.equal(startRes.step, "sendMessage");
    assert.ok(startRes.reason.includes("tap Start"));
  });

  it("merges model block in Hermes config.yaml idempotently", () => {
    const initial =
      "model:\n  default: old\n  provider: old\n\nmcp_servers:\n  open_video_harness:\n    command: node\n\napprovals:\n  mode: smart\n";
    const once = mergeHermesModelYaml(initial, {
      provider: "gemini",
      model: "gemini-3.1-flash-lite",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    });
    const twice = mergeHermesModelYaml(once, {
      provider: "gemini",
      model: "gemini-3.1-flash-lite",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    });
    assert.equal(once, twice);
    assert.ok(twice.includes('provider: "gemini"'));
    assert.ok(twice.includes('default: "gemini-3.1-flash-lite"'));
    assert.ok(twice.includes("open_video_harness:"));
    assert.ok(twice.includes("mode: smart"));
  });
});
