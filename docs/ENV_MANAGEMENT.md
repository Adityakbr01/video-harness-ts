# Browser GUI: Importing & Managing All Provider Keys

This project is **GUI-first** so non-technical users can configure everything in the browser with minimal CLI.

## 1. Daily Key Edits — Hermes Dashboard (Always Ready in Browser)

Open **`http://<YOUR_VPS_IP>:9119`** (login details saved on VPS in `~/open-video-harness/data/DASHBOARD_ACCESS.txt`) → click **Keys/Env**:
- View `SET` / `EMPTY` status for every key (`GROQ_API_KEY_1..4`, `GEMINI_API_KEY_1..4`, `OPENROUTER_API_KEY_1..4`, `TELEGRAM_*`, `YT_*`, `AMAZON_*_TAG`, `BIO_*`).
- Edit, reveal, or revoke any individual key directly in the browser.
- Changes take effect immediately in all 15 `open-video-harness` MCP tools (`src/config/env.ts` overrides stale repo values with `~/.hermes/.env`).

## 2. Bulk `.env` Drag & Drop or Single-Provider Multi-Key Import (`0 MB` Idle RAM)

For importing a full `.env` file **or** picking a single provider (**Groq**, **Gemini**, **OpenRouter**, **Telegram**, **YouTube OAuth**, **Amazon**, **Bio Repo**) and pasting 1–4 keys at once — **with zero extra firewall port and `0 MB` RAM when closed**:

1. Launch the on-demand browser GUI on your VPS:
   ```bash
   cd ~/open-video-harness && npm run env-gui
   ```
2. Forward the temporary local port from your computer (no Oracle Cloud rule needed):
   ```powershell
   ssh -L 9122:127.0.0.1:9122 opc@<YOUR_VPS_IP>
   ```
3. Open the one-time URL printed in the terminal (`http://127.0.0.1:9122/?token=...`).
4. Use the 3 browser tabs:
   - **1. Add Provider Keys:** Choose a provider dropdown and paste 1–4 keys.
   - **2. Import Full `.env`:** Drag & drop a `.env` file, tap to browse, or paste → preview key names only (values never echoed) → click **Import All Keys**.
   - **3. Status & Export:** Check `repo` / `hermes` status and download a redacted template or full backup.
5. Click **`Done — Close & Free RAM`** (or leave idle for 10 min) → shuts down cleanly to **`0 MB` RAM**.

---

## Optional CLI (Power Users Only)

### 1-Click Bulk Import on VPS

1. Save your `.env` file on the VPS (e.g. `nano ~/keys.env` → paste → `Ctrl+O`, `Enter`, `Ctrl+X`).
2. Run **one command**:
   ```bash
   cd ~/open-video-harness && npm run import:env -- ~/keys.env && rm -f ~/keys.env
   ```

What it does automatically:
- Imports only allowlisted keys into **BOTH** `~/open-video-harness/.env` **and** `~/.hermes/.env` (`chmod 600`).
- Prints provider key counts (`groq 4/4, gemini 4/4, openrouter 4/4, youtube 3/3, telegram 2/2`).
- Makes every key immediately visible & editable in **Hermes Dashboard (`http://<VPS_IP>:9119`) → Keys/Env** tab!

## Option B — 1-Click Import From Windows / Mac PC → VPS

```powershell
scp path\to\your.env opc@<YOUR_VPS_IP>:~/keys.env
ssh opc@<YOUR_VPS_IP> "cd ~/open-video-harness && npm run import:env -- ~/keys.env && rm -f ~/keys.env"
```

## Option C — Export Backup or Safe Template

```bash
# Full private backup (chmod 600 — never commit!)
cd ~/open-video-harness && npm run export:env -- ~/ovh-backup.env

# Redacted template (blank values — safe to share)
cd ~/open-video-harness && npm run export:env -- ~/ovh-template.env --redacted
```

## Important: Activating True 4-Key Rotation in Hermes

Hermes stores `GROQ_API_KEY_1..4`, `GEMINI_API_KEY_1..4`, and `OPENROUTER_API_KEY_1..4` as custom vars in **Keys/Env**, **but** Hermes's automatic rotation reads its **native credential pool**. After importing, register each key once in Hermes:

```bash
hermes auth add groq         # run once per Groq key (4x)
hermes auth add gemini       # run once per Gemini key (4x)
hermes auth add openrouter   # run once per OpenRouter key (4x)
hermes fallback add          # set cross-provider failover chain (Groq -> OpenRouter -> Gemini)
```

Verify status anytime:

```bash
hermes auth status groq
hermes auth status gemini
hermes auth status openrouter
hermes fallback list
```

## Live Override Behavior

`src/config/env.ts` loads repo `.env` first, then applies non-empty keys from `~/.hermes/.env`, so edits made inside **Hermes Dashboard → Keys/Env** take effect immediately in all 15 `open-video-harness` MCP tools.
