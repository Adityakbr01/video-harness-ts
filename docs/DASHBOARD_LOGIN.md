# Hermes Dashboard Login, Password Backup & Troubleshooting

`setup.sh --start-dashboard` launches the official **Hermes Agent Web Dashboard** on port `9119` (`hermes-dashboard.service`) behind Basic Auth.

## Where to Find Your URL, Username & Password on the VPS

Login to your VPS via SSH and read the saved backup file (`chmod 600`, gitignored):

```bash
cat ~/open-video-harness/data/DASHBOARD_ACCESS.txt
```

That file contains:
- Exact browser URL (`http://<YOUR_VPS_IP>:9119`)
- Username (`admin`)
- Password (or note if scrypt-hashed in `~/.hermes/config.yaml`)
- Reset & service management commands
- SSH tunnel fallback command

## How to Change or Reset Your Password Anytime

Preferred (stores an **scrypt hash** in `~/.hermes/config.yaml`, no plaintext at rest):

```bash
hermes dashboard password --username admin
sudo systemctl restart hermes-dashboard
```

If `HERMES_DASHBOARD_BASIC_AUTH_PASSWORD` is present in `~/.hermes/.env`, it overrides `config.yaml` — remove or update that line too, then restart `hermes-dashboard`.

## Why `admin` / `admin` Is NOT Enabled by Default

- A public `0.0.0.0:9119` dashboard with `admin`/`admin` exposes every API key in **Keys/Env** to automated scanners.
- Upstream Hermes Agent does not include a forced first-login password reset screen.
- Instead, `setup.sh --start-dashboard` lets you pick your own password (or auto-generates a strong one), saves it to `~/open-video-harness/data/DASHBOARD_ACCESS.txt` (`chmod 600`), and prints it in a summary box at the end of setup.

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `Invalid username or password` (HTTP `401`) | Trailing space on paste or wrong credentials | Check `cat ~/open-video-harness/data/DASHBOARD_ACCESS.txt`, or reset via `hermes dashboard password` + `sudo systemctl restart hermes-dashboard` |
| Page hangs / times out | Oracle Cloud firewall blocks port `9119` | Follow [ORACLE_CLOUD_SETUP.md](ORACLE_CLOUD_SETUP.md) |
| `Too many attempts` (HTTP `429`) | Repeated failed logins | Wait 1 minute and retry |
| Stale cookie / loop | Old browser session | Open Incognito or hard-refresh (`Ctrl+Shift+R`) |
| Service stopped | Manual stop or crash | `sudo systemctl status hermes-dashboard` / `sudo systemctl restart hermes-dashboard` |

## Optional: SSH Tunnel or Custom HTTPS Domain

- **SSH tunnel (no open port required):**
  ```bash
  ssh -L 9119:127.0.0.1:9119 <user>@<YOUR_VPS_IP>
  ```
  Open `http://127.0.0.1:9119`.
- **Custom domain + HTTPS:** Point a DNS `A` record to your VPS IP and put Caddy/Nginx with TLS in front of `http://127.0.0.1:9119`.

## Hermes v1.1+ Note

On 1 GB RAM VPS hosts, `setup.sh` uses the prebuilt `hermes dashboard --skip-build` bundle (`hermes_cli/web_dist`) instead of `hermes webapp --build-only`, keeping RAM usage safe. Stop it when idle (`sudo systemctl stop hermes-dashboard`) to free ~110–160 MB RAM while keeping Telegram/cron running.
