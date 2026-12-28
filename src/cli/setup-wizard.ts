/**
 * Interactive 1-command setup wizard for open-video-harness + Hermes Agent.
 *
 * - Prompts for channel details & API keys (masked input; never echoes secrets).
 * - Preserves existing .env keys and project.config.json values when Enter is pressed.
 * - Configures official Hermes Agent for Telegram-first operation (zero open HTTP ports).
 * - Idempotently registers mcp_servers.open_video_harness in ~/.hermes/config.yaml
 *   (with timestamped backup) and links the native shorts-affiliate skill.
 * - Never touches legacy PM2 processes or unrelated Hermes config keys.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import dotenv from "dotenv";
import { PATHS } from "../config/paths";
import { atomicWriteJson } from "../modules/storage/videos";
import {
  AI_PROVIDER_PRESETS,
  type AiProviderId,
  mergeHermesModelYaml,
  verifyAiProvider,
  verifyTelegramSetup,
} from "./verify-live";

export const ALLOWED_ENV_WRITE_KEYS = new Set([
  "YT_CLIENT_ID",
  "YT_CLIENT_SECRET",
  "YT_REFRESH_TOKEN",
  "BIO_REPO_DIR",
  "BIO_PRODUCTS_FILE",
  "BIO_GIT_REMOTE",
  "BIO_GIT_BRANCH",
  "TELEGRAM_BOT_TOKEN",
  "TELEGRAM_CHAT_ID",
  "OPENROUTER_API_KEY",
  "OPENROUTER_API_KEY_1",
  "OPENROUTER_API_KEY_2",
  "OPENROUTER_API_KEY_3",
  "OPENROUTER_API_KEY_4",
  "GROQ_API_KEY",
  "GROQ_API_KEY_1",
  "GROQ_API_KEY_2",
  "GROQ_API_KEY_3",
  "GROQ_API_KEY_4",
  "GEMINI_API_KEY",
  "GEMINI_API_KEY_1",
  "GEMINI_API_KEY_2",
  "GEMINI_API_KEY_3",
  "GEMINI_API_KEY_4",
  "AMAZON_IN_TAG",
  "AMAZON_US_TAG",
]);

/** Remove an allowlisted key line from a .env file without touching unrelated lines. */
export function deleteEnvKey(envFilePath: string, key: string): boolean {
  if (!ALLOWED_ENV_WRITE_KEYS.has(key) || !fs.existsSync(envFilePath)) return false;
  const lines = fs.readFileSync(envFilePath, "utf8").split(/\r?\n/);
  const filtered = lines.filter((line) => !new RegExp(`^${key}=`).test(line));
  if (filtered.length === lines.length) return false;
  const content = filtered.join("\n").replace(/\n+$/, "") + "\n";
  fs.writeFileSync(envFilePath, content, { encoding: "utf8", mode: 0o600 });
  if (process.platform !== "win32") {
    try {
      fs.chmodSync(envFilePath, 0o600);
    } catch {
      /* ignore */
    }
  }
  return true;
}

/** Merge key updates into a .env file without clobbering unrelated keys or comments. */
export function updateEnvFile(
  envFilePath: string,
  updates: Record<string, string>
): string[] {
  fs.mkdirSync(path.dirname(envFilePath), { recursive: true });
  const lines = fs.existsSync(envFilePath)
    ? fs.readFileSync(envFilePath, "utf8").split(/\r?\n/)
    : [];
  const written: string[] = [];
  const remaining = new Map<string, string>();
  for (const [k, v] of Object.entries(updates)) {
    if (!ALLOWED_ENV_WRITE_KEYS.has(k)) continue;
    const cleaned = String(v).replace(/[\r\n]/g, "").trim();
    if (!cleaned) continue;
    remaining.set(k, cleaned);
  }

  const out = lines.map((line) => {
    const m = /^([A-Z0-9_]+)=/.exec(line);
    if (m && m[1] && remaining.has(m[1])) {
      const key = m[1];
      const val = remaining.get(key) as string;
      remaining.delete(key);
      written.push(key);
      return `${key}=${val}`;
    }
    return line;
  });

  for (const [key, val] of remaining.entries()) {
    out.push(`${key}=${val}`);
    written.push(key);
  }

  const content = out.join("\n").replace(/\n+$/, "") + "\n";
  fs.writeFileSync(envFilePath, content, { encoding: "utf8", mode: 0o600 });
  if (process.platform !== "win32") {
    try {
      fs.chmodSync(envFilePath, 0o600);
    } catch {
      /* ignore */
    }
  }
  return written;
}

function ask(rl: readline.Interface, prompt: string, fallback = ""): Promise<string> {
  const suffix = fallback ? ` [${fallback}]` : "";
  return new Promise((resolve) => {
    rl.question(`${prompt}${suffix}: `, (ans) => resolve(ans.trim() || fallback));
  });
}

function askSecret(prompt: string, isSet: boolean): Promise<string> {
  return new Promise((resolve) => {
    const hint = isSet ? " (already set — Enter to keep)" : " (Enter to skip)";
    process.stdout.write(`${prompt}${hint}: `);
    if (!process.stdin.isTTY) {
      resolve("");
      process.stdout.write("\n");
      return;
    }
    const stdin = process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    const onData = (ch: string) => {
      if (ch === "\r" || ch === "\n") {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.removeListener("data", onData);
        process.stdout.write("\n");
        resolve(value.trim());
      } else if (ch === "\u0003") {
        process.stdout.write("\n");
        process.exit(130);
      } else if (ch === "\u007f" || ch === "\b") {
        value = value.slice(0, -1);
      } else {
        value += ch;
      }
    };
    stdin.on("data", onData);
  });
}

/**
 * Idempotently insert or replace `mcp_servers.open_video_harness` in a Hermes
 * config.yaml without disturbing any other top-level keys or MCP servers.
 */
export function mergeHermesConfigYaml(
  existingContent: string,
  serverScriptAbs: string,
  rootAbs: string
): string {
  const normServer = serverScriptAbs.replace(/\\/g, "/");
  const normRoot = rootAbs.replace(/\\/g, "/");
  const entry =
    `  open_video_harness:\n` +
    `    command: node\n` +
    `    args:\n` +
    `      - "${normServer}"\n` +
    `    env:\n` +
    `      OPEN_VIDEO_HARNESS_ROOT: "${normRoot}"\n`;

  if (!existingContent.trim()) {
    return `mcp_servers:\n${entry}\napprovals:\n  mode: smart\n`;
  }

  const lines = existingContent.split(/\r?\n/);
  const mcpIdx = lines.findIndex((l) => /^mcp_servers:\s*$/.test(l));
  if (mcpIdx === -1) {
    return `${existingContent.replace(/\s*$/, "")}\n\nmcp_servers:\n${entry}`;
  }

  let endIdx = lines.length;
  for (let i = mcpIdx + 1; i < lines.length; i++) {
    if (/^[a-zA-Z0-9_]+:/.test(lines[i] ?? "")) {
      endIdx = i;
      break;
    }
  }

  const filtered: string[] = [];
  let skipping = false;
  for (let i = mcpIdx + 1; i < endIdx; i++) {
    const line = lines[i] ?? "";
    if (/^  open_video_harness:\s*$/.test(line)) {
      skipping = true;
      continue;
    }
    if (skipping) {
      if (/^  [a-zA-Z0-9_-]+:/.test(line)) {
        skipping = false;
      } else {
        continue;
      }
    }
    filtered.push(line);
  }

  const before = lines.slice(0, mcpIdx + 1);
  const after = lines.slice(endIdx);
  const entryLines = entry.replace(/\n$/, "").split("\n");
  return [...before, ...entryLines, ...filtered, ...after].join("\n").replace(/\n+$/, "") + "\n";
}

function readEnvPresence(envPath: string): Record<string, boolean> {
  const map: Record<string, boolean> = {};
  if (!fs.existsSync(envPath)) return map;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (m && m[1]) map[m[1]] = (m[2] ?? "").trim().length > 0;
  }
  return map;
}

function pathEntryExists(p: string): boolean {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

export function registerHermesLocal(hermesHome: string, repoRoot: string): {
  configPath: string;
  skillPath: string;
  backupPath?: string;
} {
  fs.mkdirSync(hermesHome, { recursive: true });
  const configPath = path.join(hermesHome, "config.yaml");
  const existing = fs.existsSync(configPath) ? fs.readFileSync(configPath, "utf8") : "";
  let backupPath: string | undefined;
  if (fs.existsSync(configPath)) {
    backupPath = `${configPath}.bak.${Date.now()}`;
    fs.copyFileSync(configPath, backupPath);
  }
  const merged = mergeHermesConfigYaml(
    existing,
    path.join(repoRoot, "dist", "mcp", "server.js"),
    repoRoot
  );
  fs.writeFileSync(configPath, merged, { encoding: "utf8", mode: 0o600 });

  const skillsDir = path.join(hermesHome, "skills");
  fs.mkdirSync(skillsDir, { recursive: true });
  const srcSkill = path.join(repoRoot, "hermes", "skills", "shorts-affiliate");
  const skillPath = path.join(skillsDir, "shorts-affiliate");
  if (!pathEntryExists(skillPath)) {
    try {
      fs.symlinkSync(srcSkill, skillPath, process.platform === "win32" ? "junction" : "dir");
    } catch {
      fs.cpSync(srcSkill, skillPath, { recursive: true });
    }
  }
  return { configPath, skillPath, backupPath };
}

/**
 * Copy allowed env keys from repo .env directly into ~/.hermes/.env on disk so
 * the Hermes Telegram Gateway and MCP server share one synchronized env store.
 * Never logs, prints, or returns secret values — returns key names only.
 */
export function syncEnvKeysToHermes(
  sourceEnvFile: string,
  hermesEnvFile: string,
  opts: { includeBlank?: boolean } = {}
): string[] {
  if (!fs.existsSync(sourceEnvFile)) return [];
  const updates: Record<string, string> = {};
  const lines = fs.readFileSync(sourceEnvFile, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (!m || !m[1] || !ALLOWED_ENV_WRITE_KEYS.has(m[1])) continue;
    const val = (m[2] ?? "").trim();
    if (val.length > 0) {
      updates[m[1]] = val;
    } else if (opts.includeBlank) {
      updates[m[1]] = "";
    }
  }
  return updateEnvFile(hermesEnvFile, updates);
}

/**
 * 1-click import of an existing .env file into repo .env (and optionally ~/.hermes/.env).
 * Only allowed keys are imported; blank values are skipped; never prints secret values.
 */
export function importEnvFile(
  importPath: string,
  targetEnvFile: string,
  hermesEnvFile?: string
): { targetKeys: string[]; hermesKeys: string[] } {
  const absImport = path.resolve(importPath);
  if (!fs.existsSync(absImport)) {
    throw new Error(`Import .env file not found: ${absImport}`);
  }
  const parsed: Record<string, string> = {};
  for (const line of fs.readFileSync(absImport, "utf8").split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (!m || !m[1] || !ALLOWED_ENV_WRITE_KEYS.has(m[1])) continue;
    const rawVal = (m[2] ?? "").trim().replace(/^["']|["']$/g, "");
    if (rawVal.length > 0) parsed[m[1]] = rawVal;
  }
  const targetKeys = updateEnvFile(targetEnvFile, parsed);
  const hermesKeys = hermesEnvFile ? updateEnvFile(hermesEnvFile, parsed) : [];
  return { targetKeys, hermesKeys };
}

/**
 * 1-click export of allowed .env keys to a backup file (chmod 600).
 * Set redacted=true to emit key names with blank values (safe template share).
 */
export function exportEnvFile(
  sourceEnvFile: string,
  outputPath: string,
  opts: { redacted?: boolean } = {}
): string[] {
  if (!fs.existsSync(sourceEnvFile)) {
    throw new Error(`Source .env file not found: ${sourceEnvFile}`);
  }
  const absOut = path.resolve(outputPath);
  fs.mkdirSync(path.dirname(absOut), { recursive: true });
  const linesOut: string[] = [
    opts.redacted
      ? "# open-video-harness redacted .env template (safe to share)"
      : "# open-video-harness .env backup (KEEP PRIVATE — chmod 600)",
  ];
  const keys: string[] = [];
  for (const line of fs.readFileSync(sourceEnvFile, "utf8").split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (!m || !m[1] || !ALLOWED_ENV_WRITE_KEYS.has(m[1])) continue;
    keys.push(m[1]);
    linesOut.push(opts.redacted ? `${m[1]}=` : `${m[1]}=${(m[2] ?? "").trim()}`);
  }
  fs.writeFileSync(absOut, linesOut.join("\n") + "\n", { encoding: "utf8", mode: 0o600 });
  if (process.platform !== "win32") {
    try {
      fs.chmodSync(absOut, 0o600);
    } catch {
      /* ignore */
    }
  }
  return keys;
}

function getArgValue(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : undefined;
}

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const nonInteractive = args.has("--non-interactive") || !process.stdin.isTTY;
  const skipHermes = args.has("--skip-hermes");
  const syncHermesEnv = args.has("--sync-hermes-env");
  const onlyAi = args.has("--only-ai");
  const onlyTelegram = args.has("--only-telegram");
  const root = PATHS.root;
  const envPath = PATHS.envFile;
  const configPath = PATHS.projectConfig;
  const exampleConfigPath = path.join(root, "project.config.example.json");
  const hermesHome = process.env.HERMES_HOME || path.join(os.homedir(), ".hermes");
  const hermesEnvPath = path.join(hermesHome, ".env");

  // One-shot CLI flags for 1-click import/export/sync
  const importEnvArg = getArgValue("--import-env");
  if (importEnvArg) {
    const res = importEnvFile(importEnvArg, envPath, skipHermes ? undefined : hermesEnvPath);
    const all = new Set([...res.targetKeys, ...res.hermesKeys]);
    const count = (prefix: string) => [...all].filter((k) => k.startsWith(prefix)).length;
    console.log(
      `[ok] Imported ${res.targetKeys.length} key(s) into ${envPath}` +
        (res.hermesKeys.length ? ` and ${res.hermesKeys.length} key(s) into ${hermesEnvPath}` : "") +
        " (values hidden, chmod 600)."
    );
    console.log(
      `     Providers: groq ${count("GROQ_API_KEY_")}/4, gemini ${count("GEMINI_API_KEY_")}/4, ` +
        `openrouter ${count("OPENROUTER_API_KEY_")}/4, youtube ${count("YT_")}/3, telegram ${count("TELEGRAM_")}/2`
    );
    console.log("     To enable 4-key rotation in Hermes, run: hermes auth add groq | gemini | openrouter");
    return;
  }
  const exportEnvArg = getArgValue("--export-env");
  if (exportEnvArg) {
    const redacted = args.has("--redacted");
    const keys = exportEnvFile(envPath, exportEnvArg, { redacted });
    console.log(`[ok] Exported ${keys.length} key(s) to ${path.resolve(exportEnvArg)} (redacted=${redacted}, chmod 600).`);
    return;
  }
  if (syncHermesEnv && nonInteractive) {
    const synced = syncEnvKeysToHermes(envPath, hermesEnvPath);
    console.log(`[ok] Synced ${synced.length} key(s) to ${hermesEnvPath} (values hidden, chmod 600).`);
    return;
  }

  fs.mkdirSync(PATHS.dataDir, { recursive: true });
  fs.mkdirSync(PATHS.tmpDir, { recursive: true });
  fs.mkdirSync(PATHS.mediaDir, { recursive: true });
  if (!fs.existsSync(PATHS.videosFile)) {
    fs.writeFileSync(PATHS.videosFile, "[]\n", "utf8");
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log("\n=== open-video-harness 1-Click Setup Wizard ===");

    // 1. Channel config
    const baseCfg = fs.existsSync(configPath)
      ? JSON.parse(fs.readFileSync(configPath, "utf8"))
      : JSON.parse(fs.readFileSync(exampleConfigPath, "utf8"));

    if (!nonInteractive && !onlyAi && !onlyTelegram) {
      const editCfg =
        !fs.existsSync(configPath) ||
        (await ask(rl, "Update project.config.json channel settings? (y/N)", "n")).toLowerCase() === "y";
      if (editCfg) {
        baseCfg.channel.name = await ask(rl, "Channel name", baseCfg.channel.name);
        baseCfg.channel.handle = await ask(rl, "Channel handle", baseCfg.channel.handle);
        baseCfg.channel.niche = await ask(rl, "Channel niche", baseCfg.channel.niche);
        baseCfg.channel.bioUrl = await ask(rl, "Bio-link page URL", baseCfg.channel.bioUrl ?? "https://example.com");
        const priv = await ask(
          rl,
          "Default upload privacy (private/unlisted/public)",
          baseCfg.defaults.privacyStatus ?? "private"
        );
        if (["private", "unlisted", "public"].includes(priv)) {
          baseCfg.defaults.privacyStatus = priv;
        }
        const hermesVideoCache = path.join(os.homedir(), ".hermes", "cache", "videos");
        const dirs = new Set<string>(baseCfg.media?.allowedDirs ?? []);
        dirs.add(hermesVideoCache);
        baseCfg.media = { ...(baseCfg.media ?? {}), allowedDirs: [...dirs] };
      }
    }
    if (!fs.existsSync(configPath) || (!nonInteractive && !onlyAi && !onlyTelegram)) {
      atomicWriteJson(configPath, baseCfg, { backup: true });
      console.log("[ok] Saved project.config.json");
    }

    // 2. Environment keys & live retry-loop verification
    const present = readEnvPresence(envPath);
    const readEnvValues = (p: string): Record<string, string> =>
      fs.existsSync(p) ? dotenv.parse(fs.readFileSync(p)) : {};
    const existingVals = { ...readEnvValues(envPath), ...readEnvValues(hermesEnvPath) };
    let verifiedBotUsername: string | undefined;

    if (!nonInteractive) {
      // Step 4-6: Live-verified AI provider loop (saves ONLY after real API call passes)
      if (!onlyTelegram) {
        console.log("\n--- Step 1/2: AI Model Setup (live-verified before saving) ---");
        console.log("Choose a provider (Ctrl+C anytime to exit):");
        console.log("  1) gemini      — Google Gemini (free tier)");
        console.log("  2) groq        — Groq (fast free tier)");
        console.log("  3) openrouter  — OpenRouter (multi-model / free models)");
        console.log("  4) custom      — Custom OpenAI-compatible HTTPS URL");

        const choiceMap: Record<string, AiProviderId> = {
          "1": "gemini",
          gemini: "gemini",
          "2": "groq",
          groq: "groq",
          "3": "openrouter",
          openrouter: "openrouter",
          "4": "custom",
          custom: "custom",
        };

        while (true) {
          const rawChoice = (await ask(rl, "Provider (1-4)", "1")).toLowerCase();
          const provider: AiProviderId = choiceMap[rawChoice] ?? "gemini";
          const preset = AI_PROVIDER_PRESETS[provider];
          const baseUrl =
            provider === "custom"
              ? await ask(rl, "Base URL (HTTPS)", preset.baseUrl)
              : preset.baseUrl;
          const model =
            provider === "custom"
              ? await ask(rl, "Model name", preset.defaultModel)
              : preset.defaultModel;
          const savedKey = existingVals[preset.envKey] ?? "";

          if (provider !== "custom") {
            console.log(`Using built-in endpoint for ${provider}: ${baseUrl} (model: ${model})`);
          }

          rl.pause();
          const typedKey = await askSecret(`${preset.envKey}`, Boolean(savedKey));
          rl.resume();
          const apiKey = typedKey || savedKey;

          console.log(`Testing ${provider} (${model})...`);
          const res = await verifyAiProvider({ provider, apiKey, baseUrl, model });
          if (!res.ok) {
            console.log(`[FAIL] ${res.reason}`);
            console.log("Not saved. Please check your key (or choose 4/custom) and try again.\n");
            continue;
          }

          console.log(`[PASS] ${provider} / ${model} responded in ${res.latencyMs}ms!`);
          const keyUpdates: Record<string, string> = { [preset.envKey]: apiKey };
          // Also write canonical Hermes env key (without _1) so Hermes resolves credentials immediately.
          if (provider === "gemini") keyUpdates["GEMINI_API_KEY"] = apiKey;
          else if (provider === "groq") keyUpdates["GROQ_API_KEY"] = apiKey;
          else if (provider === "openrouter") keyUpdates["OPENROUTER_API_KEY"] = apiKey;
          updateEnvFile(envPath, keyUpdates);
          if (!skipHermes) {
            updateEnvFile(hermesEnvPath, keyUpdates);
            const cfgPath = path.join(hermesHome, "config.yaml");
            const existingYaml = fs.existsSync(cfgPath) ? fs.readFileSync(cfgPath, "utf8") : "";
            const nextYaml = mergeHermesModelYaml(existingYaml, {
              provider,
              model: res.model,
              baseUrl: res.baseUrl,
            });
            fs.mkdirSync(hermesHome, { recursive: true });
            fs.writeFileSync(cfgPath, nextYaml, { encoding: "utf8", mode: 0o600 });
          }
          console.log(`[ok] Saved ${preset.envKey} (chmod 600) & active model config.`);
          break;
        }
      }

      // Step 7-10: Live-verified Telegram setup loop
      if (!onlyAi) {
        console.log("\n--- Step 2/2: Telegram Bot Setup (live-verified before saving) ---");
        console.log("  1. Open Telegram → search @BotFather → send /newbot → copy Bot Token");
        console.log("  2. Open Telegram → search @userinfobot → tap Start → copy numeric Id");
        console.log("  3. Open your NEW bot in Telegram and tap Start so we can send a test ping!\n");

        while (true) {
          const savedToken = existingVals["TELEGRAM_BOT_TOKEN"] ?? "";
          const savedChat = existingVals["TELEGRAM_CHAT_ID"] ?? "";

          rl.pause();
          const typedToken = await askSecret("TELEGRAM_BOT_TOKEN", Boolean(savedToken));
          rl.resume();
          let botToken = typedToken || savedToken;
          if (typedToken && savedToken && typedToken !== savedToken) {
            const okOverwrite =
              (await ask(rl, "WARNING: TELEGRAM_BOT_TOKEN is already set. Overwrite it? (y/N)", "n")).toLowerCase() === "y";
            if (!okOverwrite) {
              console.log("Kept existing TELEGRAM_BOT_TOKEN.");
              botToken = savedToken;
            }
          }
          const typedChat = await ask(rl, "TELEGRAM_CHAT_ID", savedChat);
          let chatId = typedChat;
          if (savedChat && typedChat !== savedChat) {
            const okChat =
              (await ask(rl, "WARNING: TELEGRAM_CHAT_ID is already set. Overwrite it? (y/N)", "n")).toLowerCase() === "y";
            if (!okChat) {
              console.log("Kept existing TELEGRAM_CHAT_ID.");
              chatId = savedChat;
            }
          }

          console.log("Verifying Telegram token, polling conflicts & sending test ping...");
          const tg = await verifyTelegramSetup({ botToken, chatId });
          if (!tg.ok) {
            console.log(`[FAIL at ${tg.step}] ${tg.reason}`);
            console.log("Not saved. Fix the issue above and try again.\n");
            continue;
          }

          verifiedBotUsername = tg.botUsername;
          console.log(`[PASS] Connected to @${tg.botUsername} and sent test message to ${chatId}!`);
          const tgUpdates: Record<string, string> = {
            TELEGRAM_BOT_TOKEN: botToken,
            TELEGRAM_CHAT_ID: chatId,
          };
          updateEnvFile(envPath, tgUpdates);
          if (!skipHermes) {
            updateEnvFile(hermesEnvPath, tgUpdates);
          }
          console.log("[ok] Saved Telegram credentials (chmod 600).");
          break;
        }
      }

      // Optional extra keys (YouTube / Bio-Link)
      if (!onlyAi && !onlyTelegram) {
        const doExtra =
          (await ask(rl, "\nAdd optional YouTube OAuth / Bio-Link keys now? (y/N)", "n")).toLowerCase() === "y";
        if (doExtra) {
          rl.pause();
          const extras: Record<string, string> = {};
          for (const k of ["YT_CLIENT_ID", "YT_CLIENT_SECRET", "YT_REFRESH_TOKEN", "BIO_REPO_DIR"]) {
            const val = await askSecret(k, Boolean(present[k]));
            if (val) extras[k] = val;
          }
          rl.resume();
          if (Object.keys(extras).length > 0) {
            updateEnvFile(envPath, extras);
            if (!skipHermes) updateEnvFile(hermesEnvPath, extras);
            console.log(`[ok] Updated ${Object.keys(extras).length} optional key(s) (chmod 600).`);
          }
        }
      }
    } else if (!fs.existsSync(envPath)) {
      fs.copyFileSync(path.join(root, ".env.example"), envPath);
      console.log("[ok] Created .env from .env.example");
    }

    // 3. Auto-register Hermes MCP server & skill (Telegram-first, no web dashboard)
    if (!skipHermes && !onlyAi && !onlyTelegram) {
      const res = registerHermesLocal(hermesHome, root);
      console.log(`[ok] Hermes MCP registered in ${res.configPath}`);
      if (res.backupPath) console.log(`[ok] Backed up previous Hermes config to ${res.backupPath}`);
      console.log(`[ok] Hermes skill ready at ${res.skillPath}`);

      if (syncHermesEnv && fs.existsSync(envPath)) {
        const syncedKeys = syncEnvKeysToHermes(envPath, hermesEnvPath);
        console.log(
          `[ok] Synced ${syncedKeys.length} key(s) into ${hermesEnvPath} (values hidden, chmod 600).`
        );
      }
    }

    console.log("\n=== Ready! Telegram-First Mode (Zero Open HTTP Ports) ===");
    if (verifiedBotUsername) {
      console.log(`  Open bot: https://t.me/${verifiedBotUsername}`);
    }
    console.log("  Commands: see docs/TELEGRAM_COMMANDS.md");
    console.log("  Status:   hermes gateway status");
    console.log("  Logs:     tail -n 50 ~/.hermes/logs/gateway.log");
    console.log("  Re-run:   npm run setup -- --only-ai  |  --only-telegram");
  } finally {
    rl.close();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error("Setup wizard failed:", (err as Error).message);
    process.exit(1);
  });
}
