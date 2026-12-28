/**
 * Live onboarding verification helpers for AI providers and Telegram.
 * Uses Node.js built-in fetch (zero extra dependencies) with strict timeouts
 * and secret redaction on every error message.
 */
import { redactSecrets } from "../utils/sanitize";

export type AiProviderId = "gemini" | "groq" | "openrouter" | "custom";

export interface AiProviderPreset {
  id: AiProviderId;
  label: string;
  baseUrl: string;
  defaultModel: string;
  envKey: string;
}

export const AI_PROVIDER_PRESETS: Record<AiProviderId, AiProviderPreset> = {
  gemini: {
    id: "gemini",
    label: "Google Gemini (free tier available)",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    defaultModel: "gemini-3.1-flash-lite",
    envKey: "GEMINI_API_KEY_1",
  },
  groq: {
    id: "groq",
    label: "Groq (fast free tier)",
    baseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "llama-3.3-70b-versatile",
    envKey: "GROQ_API_KEY_1",
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter (multi-model & free models)",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "google/gemini-2.0-flash-exp:free",
    envKey: "OPENROUTER_API_KEY_1",
  },
  custom: {
    id: "custom",
    label: "Custom OpenAI-compatible HTTPS endpoint",
    baseUrl: "",
    defaultModel: "",
    envKey: "OPENROUTER_API_KEY_1",
  },
};

export interface AiVerifyResult {
  ok: boolean;
  provider: AiProviderId;
  baseUrl: string;
  model: string;
  latencyMs: number;
  httpStatus?: number;
  reason?: string;
}

export interface TelegramVerifyResult {
  ok: boolean;
  botUsername?: string;
  step: "validate" | "getMe" | "getWebhookInfo" | "getUpdates" | "sendMessage" | "done";
  httpStatus?: number;
  reason?: string;
}

type FetchLike = typeof fetch;

function scrubToken(text: string, secret?: string): string {
  let out = redactSecrets(text);
  if (secret && secret.length > 0) {
    out = out.split(secret).join("<REDACTED>");
  }
  return out.replace(/\s+/g, " ").trim().slice(0, 220);
}

function validateHttpsUrl(raw: string): { ok: boolean; normalized: string; reason?: string } {
  const trimmed = raw.trim().replace(/\/+$/, "");
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, normalized: trimmed, reason: "Invalid URL format (expected https://...)." };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, normalized: trimmed, reason: "Custom base URL must start with https://." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, normalized: trimmed, reason: "Do not embed credentials inside the base URL." };
  }
  return { ok: true, normalized: trimmed };
}

function explainAiHttpStatus(status: number, bodySnippet: string): string {
  if (status === 401 || status === 403) {
    return `HTTP ${status}: Invalid API key or missing permission. ${bodySnippet}`.trim();
  }
  if (status === 402) {
    return `HTTP 402: Credits/billing exhausted on this account. ${bodySnippet}`.trim();
  }
  if (status === 404) {
    return `HTTP 404: Base URL or model name not found. Check both and retry. ${bodySnippet}`.trim();
  }
  if (status === 429) {
    return `HTTP 429: Rate limit or quota exceeded. Try another key or provider. ${bodySnippet}`.trim();
  }
  return `HTTP ${status}: Provider rejected request. ${bodySnippet}`.trim();
}

/**
 * Make a tiny real API call against Gemini or any OpenAI-compatible provider
 * (Groq, OpenRouter, or custom HTTPS URL) to confirm the key, URL, and model work.
 */
export async function verifyAiProvider(
  opts: { provider: AiProviderId; apiKey: string; baseUrl: string; model: string; timeoutMs?: number },
  fetchFn: FetchLike = fetch
): Promise<AiVerifyResult> {
  const start = Date.now();
  const apiKey = opts.apiKey.trim();
  const model = opts.model.trim();
  const urlCheck = validateHttpsUrl(opts.baseUrl);
  if (!apiKey) {
    return {
      ok: false,
      provider: opts.provider,
      baseUrl: urlCheck.normalized,
      model,
      latencyMs: Date.now() - start,
      reason: "API key cannot be empty.",
    };
  }
  if (!urlCheck.ok) {
    return {
      ok: false,
      provider: opts.provider,
      baseUrl: urlCheck.normalized,
      model,
      latencyMs: Date.now() - start,
      reason: urlCheck.reason,
    };
  }
  if (!model) {
    return {
      ok: false,
      provider: opts.provider,
      baseUrl: urlCheck.normalized,
      model,
      latencyMs: Date.now() - start,
      reason: "Model name cannot be empty.",
    };
  }

  const timeoutMs = opts.timeoutMs ?? 15_000;
  try {
    let res: Response;
    if (opts.provider === "gemini") {
      const endpoint = `${urlCheck.normalized}/models/${encodeURIComponent(model)}:generateContent`;
      res = await fetchFn(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: "Reply OK" }] }],
          generationConfig: { maxOutputTokens: 4 },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } else {
      const endpoint = `${urlCheck.normalized}/chat/completions`;
      res = await fetchFn(endpoint, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [{ role: "user", content: "Reply OK" }],
          max_tokens: 4,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    }

    const latencyMs = Date.now() - start;
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      return {
        ok: false,
        provider: opts.provider,
        baseUrl: urlCheck.normalized,
        model,
        latencyMs,
        httpStatus: res.status,
        reason: explainAiHttpStatus(res.status, scrubToken(raw, apiKey)),
      };
    }

    return {
      ok: true,
      provider: opts.provider,
      baseUrl: urlCheck.normalized,
      model,
      latencyMs,
      httpStatus: res.status,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      provider: opts.provider,
      baseUrl: urlCheck.normalized,
      model,
      latencyMs: Date.now() - start,
      reason: `Network error or timeout: ${scrubToken(msg, apiKey)}`,
    };
  }
}

/**
 * Verify a Telegram bot token and chat ID live before starting the gateway:
 * 1) getMe (token validity + @username)
 * 2) getWebhookInfo (warn if a webhook blocks polling)
 * 3) getUpdates?timeout=0&limit=1 (catch HTTP 409 Conflict early!)
 * 4) sendMessage (confirm user tapped Start on the bot)
 */
export async function verifyTelegramSetup(
  opts: { botToken: string; chatId: string; testMessage?: string; timeoutMs?: number },
  fetchFn: FetchLike = fetch
): Promise<TelegramVerifyResult> {
  const token = opts.botToken.trim();
  const chatId = opts.chatId.trim();
  if (!/^\d{6,}:[A-Za-z0-9_-]{20,}$/.test(token)) {
    return {
      ok: false,
      step: "validate",
      reason: "Bot token format looks invalid (expected digits:letters from @BotFather).",
    };
  }
  if (!/^-?\d{5,}$/.test(chatId)) {
    return {
      ok: false,
      step: "validate",
      reason: "Chat/User ID must be numeric (get yours from @userinfobot).",
    };
  }

  const base = `https://api.telegram.org/bot${token}`;
  const timeoutMs = opts.timeoutMs ?? 15_000;

  try {
    // 1. getMe
    const meRes = await fetchFn(`${base}/getMe`, { signal: AbortSignal.timeout(timeoutMs) });
    const meJson = (await meRes.json().catch(() => ({}))) as {
      ok?: boolean;
      result?: { username?: string };
      description?: string;
    };
    if (!meRes.ok || !meJson.ok) {
      return {
        ok: false,
        step: "getMe",
        httpStatus: meRes.status,
        reason: `Invalid bot token (${meRes.status}): ${scrubToken(meJson.description || "unauthorized", token)}`,
      };
    }
    const botUsername = meJson.result?.username;

    // 2. getWebhookInfo
    const whRes = await fetchFn(`${base}/getWebhookInfo`, { signal: AbortSignal.timeout(timeoutMs) });
    const whJson = (await whRes.json().catch(() => ({}))) as {
      ok?: boolean;
      result?: { url?: string };
    };
    if (whJson.ok && whJson.result?.url) {
      return {
        ok: false,
        botUsername,
        step: "getWebhookInfo",
        reason:
          "This bot has an active webhook URL configured. Polling cannot work until the webhook is deleted or you create a new bot in @BotFather.",
      };
    }

    // 3. getUpdates conflict check
    const upRes = await fetchFn(`${base}/getUpdates?timeout=0&limit=1`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    const upJson = (await upRes.json().catch(() => ({}))) as {
      ok?: boolean;
      description?: string;
    };
    if (upRes.status === 409) {
      return {
        ok: false,
        botUsername,
        step: "getUpdates",
        httpStatus: 409,
        reason:
          "HTTP 409 Conflict: Another bot process is already polling this token! Stop the other bot or create a fresh dedicated token in @BotFather (/newbot).",
      };
    }
    if (!upRes.ok || !upJson.ok) {
      return {
        ok: false,
        botUsername,
        step: "getUpdates",
        httpStatus: upRes.status,
        reason: `Polling check failed (${upRes.status}): ${scrubToken(upJson.description || "error", token)}`,
      };
    }

    // 4. sendMessage ping
    const text =
      opts.testMessage ||
      `✅ open-video-harness connected! Bot @${botUsername || "bot"} passed live verification.`;
    const sendRes = await fetchFn(`${base}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const sendJson = (await sendRes.json().catch(() => ({}))) as {
      ok?: boolean;
      description?: string;
    };
    if (!sendRes.ok || !sendJson.ok) {
      const hint =
        sendRes.status === 403 || sendRes.status === 400
          ? ` Open https://t.me/${botUsername || "your_bot"} in Telegram, tap Start, then retry!`
          : "";
      return {
        ok: false,
        botUsername,
        step: "sendMessage",
        httpStatus: sendRes.status,
        reason: `Could not send test message (${sendRes.status}): ${scrubToken(sendJson.description || "failed", token)}.${hint}`,
      };
    }

    return { ok: true, botUsername, step: "done", httpStatus: sendRes.status };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      step: "getMe",
      reason: `Telegram API unreachable or timed out: ${scrubToken(msg, token)}`,
    };
  }
}

/**
 * Idempotently set top-level `model:` (default, provider, base_url) in Hermes
 * config.yaml without disturbing mcp_servers, approvals, or other sections.
 */
export function mergeHermesModelYaml(
  existingContent: string,
  opts: { provider: string; model: string; baseUrl: string }
): string {
  const block =
    `model:\n` +
    `  default: "${opts.model.replace(/"/g, '\\"')}"\n` +
    `  provider: "${opts.provider.replace(/"/g, '\\"')}"\n` +
    `  base_url: "${opts.baseUrl.replace(/"/g, '\\"')}"\n`;

  if (!existingContent.trim()) {
    return block;
  }

  const lines = existingContent.split(/\r?\n/);
  const modelIdx = lines.findIndex((l) => /^model:\s*$/.test(l));
  if (modelIdx === -1) {
    return `${block}\n${existingContent.replace(/^\n+/, "")}`;
  }

  let endIdx = lines.length;
  for (let i = modelIdx + 1; i < lines.length; i++) {
    if (/^[a-zA-Z0-9_]+:/.test(lines[i] ?? "")) {
      endIdx = i;
      break;
    }
  }

  const before = lines.slice(0, modelIdx);
  const after = lines.slice(endIdx);
  const blockLines = block.replace(/\n$/, "").split("\n");
  return [...before, ...blockLines, ...after].join("\n").replace(/\n+$/, "") + "\n";
}
