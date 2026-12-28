/**
 * Zero-idle-RAM, on-demand `.env` & multi-provider Key Manager GUI.
 *
 * - Pure `node:http`, zero extra npm dependencies, zero background daemon.
 * - Starts only when run (`npm run env-gui`), protects access with a one-time
 *   random token, and shuts itself down cleanly on "Done — Free RAM" or after
 *   10 minutes of inactivity (0 MB idle RAM on a 1 GB VPS).
 * - Supports:
 *   1. Pick a single provider (Groq, Gemini, OpenRouter, Telegram, YouTube, Amazon, Bio Repo)
 *      and paste 1 key per line (auto-mapped to _1.._4).
 *   2. Drag-and-drop / browse / paste a full `.env` file with live name-only preview.
 *   3. 1-click redacted template or full backup export.
 *   4. Writes strictly allowlisted keys (chmod 600) to both repo `.env` and `~/.hermes/.env`.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { PATHS } from "../config/paths";
import { exportEnvFile, updateEnvFile } from "./setup-wizard";

const IDLE_TIMEOUT_MS = 10 * 60_000;

const PROVIDER_KEY_MAP: Record<string, readonly string[]> = {
  groq: ["GROQ_API_KEY_1", "GROQ_API_KEY_2", "GROQ_API_KEY_3", "GROQ_API_KEY_4"],
  gemini: ["GEMINI_API_KEY_1", "GEMINI_API_KEY_2", "GEMINI_API_KEY_3", "GEMINI_API_KEY_4"],
  openrouter: [
    "OPENROUTER_API_KEY_1",
    "OPENROUTER_API_KEY_2",
    "OPENROUTER_API_KEY_3",
    "OPENROUTER_API_KEY_4",
  ],
  telegram: ["TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID"],
  youtube: ["YT_CLIENT_ID", "YT_CLIENT_SECRET", "YT_REFRESH_TOKEN"],
  amazon: ["AMAZON_IN_TAG", "AMAZON_US_TAG"],
  bio: ["BIO_REPO_DIR", "BIO_PRODUCTS_FILE", "BIO_GIT_REMOTE", "BIO_GIT_BRANCH"],
};

const ALL_ALLOWED_KEYS = Object.values(PROVIDER_KEY_MAP).flat();
const ALLOWED_SET = new Set<string>(ALL_ALLOWED_KEYS);

export function parseBulkEnv(content: string): {
  valid: Record<string, string>;
  validKeys: string[];
  ignoredKeys: string[];
} {
  const valid: Record<string, string> = {};
  const ignoredKeys: string[] = [];
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (!m || !m[1]) continue;
    const key = m[1];
    const val = (m[2] ?? "").trim().replace(/^["']|["']$/g, "");
    if (!ALLOWED_SET.has(key) || !val) {
      ignoredKeys.push(key);
      continue;
    }
    valid[key] = val;
  }
  return { valid, validKeys: Object.keys(valid), ignoredKeys };
}

export function mapProviderKeys(
  provider: string,
  values: string[]
): Record<string, string> {
  const slotKeys = PROVIDER_KEY_MAP[provider.trim().toLowerCase()];
  if (!slotKeys) {
    throw new Error(`Unknown provider "${provider}".`);
  }
  const updates: Record<string, string> = {};
  values.forEach((raw, idx) => {
    const key = slotKeys[idx];
    const val = raw.trim();
    if (key && val) updates[key] = val;
  });
  return updates;
}

function readSetKeys(filePath: string): Set<string> {
  const set = new Set<string>();
  if (!fs.existsSync(filePath)) return set;
  for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (m && m[1] && (m[2] ?? "").trim().length > 0) set.add(m[1]);
  }
  return set;
}

function renderHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>open-video-harness — .env &amp; Provider Importer</title>
<style>
  :root {
    --bg:#0b0e14; --panel:#121722; --panel2:#182030; --border:#25304a;
    --text:#e8eef8; --muted:#8c9ab5; --accent:#5b8cff; --ok:#2fd69f; --warn:#f5b74c;
  }
  * { box-sizing:border-box; }
  body { margin:0; font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif; background:var(--bg); color:var(--text); }
  header {
    display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap;
    padding:14px 20px; background:var(--panel); border-bottom:1px solid var(--border);
  }
  h1 { font-size:16px; margin:0; }
  .sub { font-size:12px; color:var(--muted); }
  main { max-width:860px; margin:0 auto; padding:18px; }
  .tabs { display:flex; gap:8px; flex-wrap:wrap; margin-bottom:14px; }
  .tabs button {
    background:var(--panel); color:var(--muted); border:1px solid var(--border);
    padding:9px 14px; border-radius:10px; font-weight:600; cursor:pointer;
  }
  .tabs button.active { background:var(--accent); color:#fff; border-color:var(--accent); }
  .sec { display:none; } .sec.active { display:block; }
  .card { background:var(--panel); border:1px solid var(--border); border-radius:14px; padding:18px; margin-bottom:14px; }
  .card h2 { margin:0 0 8px; font-size:13px; color:var(--muted); text-transform:uppercase; letter-spacing:.5px; }
  label { display:block; font-size:12px; color:var(--muted); margin:10px 0 4px; }
  select, input, textarea {
    width:100%; background:var(--bg); color:var(--text); border:1px solid var(--border);
    border-radius:10px; padding:10px 12px; font-size:14px; font-family:inherit;
  }
  .btn {
    background:var(--accent); color:#fff; border:0; border-radius:10px;
    padding:10px 15px; font-size:13px; font-weight:600; cursor:pointer;
  }
  .btn.sec { background:var(--panel2); color:var(--text); border:1px solid var(--border); }
  .btn.warn { background:#3a2b10; color:var(--warn); border:1px solid rgba(245,183,76,.4); }
  .row { display:flex; gap:10px; flex-wrap:wrap; align-items:center; margin-top:12px; }
  .dz {
    border:2px dashed var(--border); border-radius:14px; padding:26px 16px; text-align:center;
    cursor:pointer; background:rgba(9,12,18,.5);
  }
  .dz.over { border-color:var(--accent); background:rgba(91,140,255,.1); }
  .pill {
    display:inline-block; padding:3px 9px; border-radius:99px; font-size:11px; font-weight:600;
    margin:2px 4px 2px 0; border:1px solid var(--border); background:var(--panel2); color:var(--muted);
  }
  .pill.ok { color:var(--ok); border-color:rgba(47,214,159,.4); background:rgba(47,214,159,.08); }
  .pill.warn { color:var(--warn); border-color:rgba(245,183,76,.4); background:rgba(245,183,76,.08); }
  .krow { display:flex; justify-content:space-between; padding:7px 0; border-bottom:1px solid var(--border); font-size:12px; font-family:ui-monospace,monospace; }
  .krow:last-child { border:0; }
  .toast {
    position:fixed; right:18px; bottom:18px; left:18px; max-width:420px; margin-left:auto;
    background:var(--panel2); border:1px solid var(--ok); border-radius:12px; padding:12px 14px;
    font-size:13px; display:none;
  }
  .toast.bad { border-color:#f06565; }
  .muted { font-size:12px; color:var(--muted); }
</style>
</head>
<body>
<header>
  <div>
    <h1>open-video-harness — .env &amp; Provider Importer</h1>
    <div class="sub">On-demand tool (auto-closes after 10 min idle · 0 MB idle RAM)</div>
  </div>
  <button class="btn warn" onclick="closeGui()">Done — Close &amp; Free RAM</button>
</header>
<main>
  <div class="tabs">
    <button class="active" data-tab="provider">1. Add Provider Keys</button>
    <button data-tab="import">2. Import Full .env</button>
    <button data-tab="status">3. Status &amp; Export</button>
  </div>

  <section id="tab-provider" class="sec active">
    <div class="card">
      <h2>Choose Provider &amp; Paste Keys (1 Key Per Line)</h2>
      <label for="provSel">Provider</label>
      <select id="provSel" onchange="renderSlots()">
        <option value="groq">Groq (4-key pool: GROQ_API_KEY_1..4)</option>
        <option value="gemini">Gemini (4-key pool: GEMINI_API_KEY_1..4)</option>
        <option value="openrouter">OpenRouter (4-key pool: OPENROUTER_API_KEY_1..4)</option>
        <option value="telegram">Telegram (Bot Token + Chat ID)</option>
        <option value="youtube">YouTube OAuth (Client ID + Secret + Refresh Token)</option>
        <option value="amazon">Amazon Affiliate Tags (IN + US)</option>
        <option value="bio">Bio-Link Repo (DIR, File, Remote, Branch)</option>
      </select>
      <div id="slotInputs"></div>
      <div class="row">
        <button class="btn" onclick="saveProvider()">Save Provider Keys</button>
      </div>
      <p class="muted" style="margin-top:10px">Blank inputs keep existing values. Saved with <code>chmod 600</code> to both repo <code>.env</code> and <code>~/.hermes/.env</code>.</p>
    </div>
  </section>

  <section id="tab-import" class="sec">
    <div class="card">
      <h2>Drag &amp; Drop, Browse, or Paste Full .env</h2>
      <div id="dz" class="dz" onclick="document.getElementById('fileIn').click()">
        <div style="font-size:15px;font-weight:600">Drop .env file here or tap to select</div>
        <div class="muted" style="margin-top:4px">Values are never echoed back — only key names are previewed.</div>
        <input id="fileIn" type="file" accept=".env,text/plain,*" style="display:none" />
      </div>
      <label for="pasteIn">Or paste your .env content here</label>
      <textarea id="pasteIn" rows="6" placeholder="GROQ_API_KEY_1=...&#10;GROQ_API_KEY_2=...&#10;YT_CLIENT_ID=..."></textarea>
      <div class="row">
        <button class="btn sec" onclick="previewBulk()">Preview Keys</button>
        <button class="btn" id="applyBtn" onclick="applyBulk()" disabled>Import All Keys</button>
      </div>
      <div id="bulkPrev" style="margin-top:10px"></div>
    </div>
  </section>

  <section id="tab-status" class="sec">
    <div class="card">
      <h2>1-Click Export</h2>
      <div class="row">
        <button class="btn sec" onclick="dl(true)">Download Redacted Template</button>
        <button class="btn warn" onclick="dl(false)">Download Full Backup (.env)</button>
      </div>
    </div>
    <div class="card">
      <h2>Configured Key Status (Values Never Shown)</h2>
      <div id="statusList">Loading...</div>
    </div>
  </section>
</main>
<div id="toast" class="toast"></div>
<script>
  const SLOTS = {
    groq: ["GROQ_API_KEY_1","GROQ_API_KEY_2","GROQ_API_KEY_3","GROQ_API_KEY_4"],
    gemini: ["GEMINI_API_KEY_1","GEMINI_API_KEY_2","GEMINI_API_KEY_3","GEMINI_API_KEY_4"],
    openrouter: ["OPENROUTER_API_KEY_1","OPENROUTER_API_KEY_2","OPENROUTER_API_KEY_3","OPENROUTER_API_KEY_4"],
    telegram: ["TELEGRAM_BOT_TOKEN","TELEGRAM_CHAT_ID"],
    youtube: ["YT_CLIENT_ID","YT_CLIENT_SECRET","YT_REFRESH_TOKEN"],
    amazon: ["AMAZON_IN_TAG","AMAZON_US_TAG"],
    bio: ["BIO_REPO_DIR","BIO_PRODUCTS_FILE","BIO_GIT_REMOTE","BIO_GIT_BRANCH"]
  };
  const TOKEN = new URLSearchParams(location.search).get("token") || "";
  if (TOKEN) { sessionStorage.setItem("envgui_tok", TOKEN); history.replaceState({}, "", location.pathname); }
  const getTok = () => sessionStorage.getItem("envgui_tok") || "";
  const $ = (id) => document.getElementById(id);
  function toast(msg, ok = true) {
    const t = $("toast"); t.textContent = msg; t.className = "toast" + (ok ? "" : " bad");
    t.style.display = "block"; clearTimeout(window.__t); window.__t = setTimeout(() => t.style.display = "none", 4000);
  }
  async function api(url, opts = {}) {
    const headers = Object.assign({ "Content-Type": "application/json", "X-EnvGui-Token": getTok() }, opts.headers || {});
    const res = await fetch(url, Object.assign({}, opts, { headers }));
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || ("HTTP " + res.status));
    return data;
  }
  function renderSlots() {
    const p = $("provSel").value;
    $("slotInputs").innerHTML = (SLOTS[p] || []).map((k, i) =>
      '<label>' + k + '</label><input id="slot_' + i + '" type="' + (k.includes("DIR") || k.includes("FILE") || k.includes("REMOTE") || k.includes("BRANCH") || k.includes("CHAT_ID") ? "text" : "password") + '" autocomplete="off" placeholder="leave blank to keep existing" />'
    ).join("");
  }
  async function saveProvider() {
    const p = $("provSel").value;
    const vals = (SLOTS[p] || []).map((_, i) => ($("slot_" + i)?.value || "").trim());
    if (!vals.some(Boolean)) return toast("Enter at least one value", false);
    try {
      const r = await api("/api/provider-save", { method: "POST", body: JSON.stringify({ provider: p, values: vals }) });
      (SLOTS[p] || []).forEach((_, i) => { if ($("slot_" + i)) $("slot_" + i).value = ""; });
      toast("Saved " + r.savedKeys.length + " key(s) for " + p + "!");
      loadStatus();
    } catch (e) { toast(e.message, false); }
  }
  let bulkText = "";
  async function previewBulk() {
    bulkText = $("pasteIn").value || bulkText;
    if (!bulkText.trim()) return toast("Drop a .env file or paste text first", false);
    try {
      const r = await api("/api/preview", { method: "POST", body: JSON.stringify({ content: bulkText }) });
      $("bulkPrev").innerHTML = '<div class="muted">Valid: <b>' + r.validKeys.length + '</b> · Skipped: <b>' + r.ignoredKeys.length + '</b></div>' +
        r.validKeys.map((k) => '<span class="pill ok">' + k + '</span>').join("") +
        r.ignoredKeys.map((k) => '<span class="pill warn">skip:' + k + '</span>').join("");
      $("applyBtn").disabled = r.validKeys.length === 0;
    } catch (e) { toast(e.message, false); }
  }
  async function applyBulk() {
    try {
      const r = await api("/api/import", { method: "POST", body: JSON.stringify({ content: bulkText }) });
      $("pasteIn").value = ""; bulkText = ""; $("applyBtn").disabled = true;
      $("bulkPrev").innerHTML = '<span class="pill ok">Saved ' + r.savedKeys.length + ' key(s) to repo .env &amp; ~/.hermes/.env (chmod 600)</span>';
      toast("Imported " + r.savedKeys.length + " key(s)!");
      loadStatus();
    } catch (e) { toast(e.message, false); }
  }
  async function loadStatus() {
    const r = await api("/api/status");
    $("statusList").innerHTML = r.keys.map((k) =>
      '<div class="krow"><span>' + k.key + '</span><span>' +
      (k.repoSet ? '<span class="pill ok">repo</span>' : '<span class="pill warn">repo empty</span>') +
      (k.hermesSet ? '<span class="pill ok">hermes</span>' : '<span class="pill">hermes empty</span>') +
      '</span></div>'
    ).join("");
  }
  function dl(redacted) {
    window.location.href = "/api/export?redacted=" + (redacted ? "1" : "0") + "&token=" + encodeURIComponent(getTok());
  }
  async function closeGui() {
    await api("/api/shutdown", { method: "POST", body: "{}" }).catch(() => {});
    document.body.innerHTML = '<div style="max-width:460px;margin:20vh auto;text-align:center;font-family:system-ui;color:#e8eef8"><h2>Closed — 0 MB RAM used!</h2><p style="color:#8c9ab5">All saved keys are active in repo <code>.env</code> and <code>~/.hermes/.env</code>. You can close this tab.</p></div>';
  }
  const dz = $("dz"), fi = $("fileIn");
  ["dragenter","dragover"].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add("over"); }));
  ["dragleave","drop"].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove("over"); }));
  dz.addEventListener("drop", (e) => { const f = e.dataTransfer?.files?.[0]; if (f) f.text().then((t) => { bulkText = t; $("pasteIn").value = t; previewBulk(); }); });
  fi.addEventListener("change", () => { const f = fi.files?.[0]; if (f) f.text().then((t) => { bulkText = t; $("pasteIn").value = t; previewBulk(); }); });
  document.querySelectorAll(".tabs button").forEach((b) => b.addEventListener("click", () => {
    document.querySelectorAll(".tabs button").forEach((x) => x.classList.remove("active"));
    document.querySelectorAll(".sec").forEach((x) => x.classList.remove("active"));
    b.classList.add("active");
    $("tab-" + b.dataset.tab).classList.add("active");
  }));
  renderSlots();
  loadStatus().catch((e) => toast(e.message, false));
</script>
</body>
</html>`;
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > 128 * 1024) { req.destroy(); reject(new Error("Payload too large")); return; }
      chunks.push(c);
    });
    req.on("end", () => {
      const s = Buffer.concat(chunks).toString("utf8").trim();
      try { resolve(s ? JSON.parse(s) : {}); } catch { reject(new Error("Invalid JSON")); }
    });
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.end(JSON.stringify(data));
}

export interface EnvGuiOptions {
  token?: string;
  repoEnvFile?: string;
  hermesEnvFile?: string;
  onShutdown?: () => void;
}

export function createEnvGuiServer(opts: EnvGuiOptions = {}) {
  const token = opts.token ?? crypto.randomBytes(18).toString("hex");
  const repoEnvFile = opts.repoEnvFile ?? PATHS.envFile;
  const hermesHome = process.env.HERMES_HOME || path.join(os.homedir(), ".hermes");
  const hermesEnvFile = opts.hermesEnvFile ?? path.join(hermesHome, ".env");

  function checkToken(req: IncomingMessage, url: URL): boolean {
    const provided = String(req.headers["x-envgui-token"] ?? url.searchParams.get("token") ?? "");
    const a = Buffer.from(provided);
    const b = Buffer.from(token);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  let idleTimer: NodeJS.Timeout | undefined;
  const bumpIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    if (opts.onShutdown) {
      idleTimer = setTimeout(() => opts.onShutdown?.(), IDLE_TIMEOUT_MS);
      idleTimer.unref();
    }
  };
  bumpIdle();

  const server = http.createServer(async (req, res) => {
    try {
      bumpIdle();
      const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
      const p = url.pathname;
      const m = req.method ?? "GET";

      if (m === "GET" && p === "/") {
        res.statusCode = 200;
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("X-Frame-Options", "DENY");
        res.end(renderHtml());
        return;
      }

      if (!checkToken(req, url)) {
        sendJson(res, 401, { message: "Invalid or missing one-time token." });
        return;
      }

      if (m === "GET" && p === "/api/status") {
        const r = readSetKeys(repoEnvFile);
        const h = readSetKeys(hermesEnvFile);
        sendJson(res, 200, {
          keys: ALL_ALLOWED_KEYS.map((key) => ({ key, repoSet: r.has(key), hermesSet: h.has(key) })),
        });
        return;
      }

      if (m === "POST" && p === "/api/preview") {
        const body = await readJson(req);
        const parsed = parseBulkEnv(String(body.content ?? ""));
        sendJson(res, 200, { validKeys: parsed.validKeys, ignoredKeys: parsed.ignoredKeys });
        return;
      }

      if (m === "POST" && p === "/api/import") {
        const body = await readJson(req);
        const parsed = parseBulkEnv(String(body.content ?? ""));
        if (parsed.validKeys.length === 0) {
          sendJson(res, 400, { message: "No valid allowlisted keys found." });
          return;
        }
        const savedKeys = updateEnvFile(repoEnvFile, parsed.valid);
        updateEnvFile(hermesEnvFile, parsed.valid);
        sendJson(res, 200, { ok: true, savedKeys });
        return;
      }

      if (m === "POST" && p === "/api/provider-save") {
        const body = await readJson(req);
        const values = Array.isArray(body.values) ? body.values.map(String) : [];
        const updates = mapProviderKeys(String(body.provider ?? ""), values);
        if (Object.keys(updates).length === 0) {
          sendJson(res, 400, { message: "No values entered." });
          return;
        }
        const savedKeys = updateEnvFile(repoEnvFile, updates);
        updateEnvFile(hermesEnvFile, updates);
        sendJson(res, 200, { ok: true, savedKeys });
        return;
      }

      if (m === "GET" && p === "/api/export") {
        const redacted = url.searchParams.get("redacted") === "1";
        const tmp = path.join(os.tmpdir(), `ovh-envgui-${process.pid}-${Date.now()}.env`);
        try {
          exportEnvFile(repoEnvFile, tmp, { redacted });
          const text = fs.readFileSync(tmp, "utf8");
          res.statusCode = 200;
          res.setHeader("Content-Type", "text/plain; charset=utf-8");
          res.setHeader(
            "Content-Disposition",
            `attachment; filename="${redacted ? "open-video-harness.template.env" : "open-video-harness.backup.env"}"`
          );
          res.end(text);
        } finally {
          try { fs.unlinkSync(tmp); } catch { /* ignore */ }
        }
        return;
      }

      if (m === "POST" && p === "/api/shutdown") {
        sendJson(res, 200, { ok: true });
        setTimeout(() => opts.onShutdown?.(), 150);
        return;
      }

      sendJson(res, 404, { message: "Not found" });
    } catch (err) {
      sendJson(res, 400, { message: err instanceof Error ? err.message : String(err) });
    }
  });

  return { server, token };
}

function main(): void {
  const args = new Set(process.argv.slice(2));
  const isPublic = args.has("--public");
  const host = isPublic ? "0.0.0.0" : (process.env.ENV_GUI_HOST ?? "127.0.0.1");
  const port = Number(process.env.ENV_GUI_PORT ?? "9122");
  let serverRef: http.Server | undefined;
  const { server, token } = createEnvGuiServer({
    onShutdown: () => {
      console.log("[env-gui] Shutting down cleanly (0 MB RAM left running).");
      serverRef?.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 500).unref();
    },
  });
  serverRef = server;
  server.listen(port, host, () => {
    const shownHost = host === "0.0.0.0" ? "<YOUR_VPS_IP>" : host;
    console.log("================================================================");
    console.log("  ON-DEMAND .ENV & PROVIDER IMPORTER GUI (0 MB idle RAM!)");
    console.log(`  Open: http://${shownHost}:${port}/?token=${token}`);
    console.log("  Auto-closes after 10 min idle or when you click 'Done'.");
    console.log("================================================================");
  });
}

if (require.main === module) {
  main();
}
