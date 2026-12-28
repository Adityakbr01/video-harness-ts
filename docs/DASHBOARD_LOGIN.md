# Hermes Dashboard Login, Password & Troubleshooting

`setup.sh --start-dashboard` launches the official **Hermes Agent Web Dashboard** on port `9119` behind Basic Auth (`hermes-dashboard.service`).

## Why `admin` / `admin` Is NOT Enabled by Default

- Exposing a known default like `admin` / `admin` on `0.0.0.0:9119` lets automated scanners log in and read every API key inside the **Keys/Env** tab.
- Upstream **Hermes Agent** does **not** include a forced "change password on first login" gate (adding one would require forking Hermes core).
- Instead, `setup.sh --start-dashboard` either lets you **choose your own password interactively** during setup or generates a **strong random password** and prints it clearly in a summary box at the end.

## Where to Find Your Current Credentials

On the VPS:

```bash
grep '^HERMES_DASHBOARD_BASIC_AUTH_' ~/.hermes/.env
```

*(Or check the summary box printed when `./setup.sh --start-dashboard` finished.)*

## How to Change / Reset Your Password Anytime

Preferred (stores an **scrypt hash** in `~/.hermes/config.yaml`, no plaintext at rest):

```bash
hermes dashboard password --username admin
sudo systemctl restart hermes-dashboard
```

If `HERMES_DASHBOARD_BASIC_AUTH_PASSWORD` is present in `~/.hermes/.env`, it overrides `config.yaml` — remove or update that line too, then restart `hermes-dashboard`:

```bash
sudo systemctl restart hermes-dashboard
```

## Troubleshooting Login Failures

| Symptom | Cause | Fix |
| --- | --- | --- |
| `Invalid username or password` (HTTP `401`) | Trailing space on paste, wrong username, or tried `admin`/`admin` | Re-type `admin` and password with no trailing space, or reset via `hermes dashboard password` + restart service |
| Page hangs / times out | Cloud firewall blocks port `9119` | Follow [ORACLE_CLOUD_SETUP.md](ORACLE_CLOUD_SETUP.md) |
| `Too many attempts` (HTTP `429`) | Repeated failed login attempts | Wait a minute and retry |
| Stale session / redirect loop | Old browser cookie | Open an **Incognito** window or hard-refresh (`Ctrl+Shift+R`) |
| Service stopped | Crash or manual stop | `sudo systemctl status hermes-dashboard` / `sudo systemctl restart hermes-dashboard` |

## Optional: Private SSH Tunnel or HTTPS Domain

- **SSH tunnel (no open port required):**
  ```bash
  ssh -L 9119:127.0.0.1:9119 <user>@<YOUR_VPS_IP>
  ```
  Then open `http://127.0.0.1:9119`.
- **Custom domain + HTTPS (recommended for long-term public access):** Point a DNS `A` record at your VPS IP and put Caddy or Nginx with automatic TLS in front of `http://127.0.0.1:9119`.

## Hermes v1.1+ Note (`dashboard` vs `webapp`)

Hermes v1.1+ marks `hermes dashboard` deprecated in favor of `hermes webapp` (port `9120`), which requires building `apps/desktop/dist-webapp`. On low-RAM (1 GB) VPS hosts, `setup.sh` uses the prebuilt `hermes dashboard --skip-build` bundle (`hermes_cli/web_dist`) for instant startup and minimal memory usage.
