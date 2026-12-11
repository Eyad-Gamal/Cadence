# Deploying Cadence to `scorpio-server`

Tailored Docker deployment kit for Ubuntu home server **`scorpio-server`** (`/srv/apps/cadence`), engineered for UFW safety, low memory footprint (`512m` limit, `1.5` CPUs), and existing `proxy` Caddy network integration.

> **Important Browser Requirement — HTTPS for WebRTC:**
> Modern browsers strictly require a **secure HTTPS context** (`https://...`) to grant camera, microphone, and screen-sharing permissions. Accessing a raw LAN HTTP address (`http://192.168.1.5`) will only run in observer mode.
>
> For full HD video & public marketing, expose Cadence over HTTPS using one of:
> 1. **Tailscale Funnel** (`https://scorpio-server.tail7c581d.ts.net`) — zero port forwarding, instant HTTPS.
> 2. **Custom Domain + Caddy Automatic HTTPS** (recommended for public launch & SEO).
> 3. **Cloudflare Tunnel** (`cloudflared`) — zero port forwarding on your custom domain.

---

## 1. One-Command Deploy from Windows

From the repository root on your Windows machine:

```powershell
# Default: Tailscale IP 100.119.226.28 + Tailscale Funnel URL
.\deploy\scorpio-server\deploy-to-scorpio.ps1

# Or deploy directly for a custom marketing domain:
.\deploy\scorpio-server\deploy-to-scorpio.ps1 -PublicUrl "https://cadence.yourdomain.com"
```

What the script does automatically:
- Creates a clean `.tar.gz` archive (excluding `node_modules`, `client/dist`, `.git`, local DB/uploads, and `.env*`).
- Uploads via `scp` and unpacks to `/srv/apps/cadence/`.
- Installs `deploy/scorpio-server/docker-compose.yml` to `/srv/apps/cadence/docker-compose.yml`.
- Generates strong 64-hex cryptographic secrets into `/srv/apps/cadence/.env.production` (mode `0600`) on first deploy — preserving existing secrets on future redeploys so encrypted chat history stays readable.
- Builds and starts the non-root `cadence` container bound **exclusively to `127.0.0.1:4000`** (preventing Docker's `iptables` UFW bypass) and connected to the external `proxy` Docker network.
- Verifies `http://127.0.0.1:4000/api/v1/health`.

---

## 2. Expose Over HTTPS

### Option A — Instant Public HTTPS via Tailscale Funnel
```bash
ssh eyad-gamal@100.119.226.28 "sudo tailscale funnel --bg 4000"
```
Cadence is immediately live with valid HTTPS at `https://scorpio-server.tail7c581d.ts.net`.

### Option B — Custom Domain via Existing Caddy Proxy (`/srv/apps/proxy/Caddyfile`)
Add this block to `/srv/apps/proxy/Caddyfile` (Caddy reaches `cadence:4000` over the shared `proxy` Docker network and handles WebSocket upgrades + Let's Encrypt automatically):

```caddyfile
cadence.yourdomain.com {
    encode zstd gzip

    request_body {
        max_size 12MB
    }

    header {
        Strict-Transport-Security "max-age=31536000; includeSubDomains; preload"
        -Server
    }

    reverse_proxy cadence:4000
}
```

Reload Caddy:
```bash
ssh eyad-gamal@100.119.226.28 "cd /srv/apps/proxy && docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile"
```

If you change domains later, update `PUBLIC_URL` and `CLIENT_ORIGIN` in `/srv/apps/cadence/.env.production` and restart:
```bash
ssh eyad-gamal@100.119.226.28 "cd /srv/apps/cadence && docker compose up -d"
```

### Option C — Cloudflare Tunnel (Custom Domain, Zero Port Forwarding)
Point your Cloudflare Tunnel ingress rule to `http://127.0.0.1:4000` and set `PUBLIC_URL=https://cadence.yourdomain.com` + `CLIENT_ORIGIN=https://cadence.yourdomain.com` in `/srv/apps/cadence/.env.production`.

---

## 3. Add to Server Dashboard (`services.json`)

```json
{
  "name": "Cadence",
  "description": "Encrypted Spatial Video & Collaboration Studio",
  "url": "https://scorpio-server.tail7c581d.ts.net",
  "icon": "video"
}
```

---

## 4. Operations & Backups

- **Logs**: `ssh eyad-gamal@100.119.226.28 "docker logs -f --tail 100 cadence"`
- **Health**: `ssh eyad-gamal@100.119.226.28 "curl -fsS http://127.0.0.1:4000/api/v1/health"`
- **Backups**: Back up `/srv/apps/cadence/data/cadence.db`, `/srv/apps/cadence/uploads/`, and `/srv/apps/cadence/.env.production`.

---

## 5. Optional WebRTC TURN Relay Configuration

By default, `GET /api/v1/rooms/:code/ice-servers` returns Google STUN servers (`stun:stun.l.google.com:19302`, `stun:stun1.l.google.com:19302`). Because `scorpio-server` runs behind Tailscale without a dedicated public IPv4 or open UDP relay ports, **do not** run self-hosted `coturn` unless you have a public IP and open UDP/TCP ports (`3478`, `5349`, `49160-49200`).

Cadence supports four conditional TURN modes in `/srv/apps/cadence/.env.production` (served **only** to authenticated, admitted room participants):

1. **Managed Cloudflare Calls TURN** (recommended behind Tailscale/CGNAT):
   - `CLOUDFLARE_TURN_KEY_ID`
   - `CLOUDFLARE_TURN_API_TOKEN`
   - `TURN_TTL_SECONDS` (optional, default `3600`)
2. **Managed Metered TURN**:
   - `METERED_TURN_DOMAIN` (e.g., `yourapp.metered.live`)
   - `METERED_TURN_API_KEY`
3. **Ephemeral HMAC-SHA1 TURN REST** (with `coturn` `use-auth-secret`):
   - `TURN_URLS` (comma-separated `turn:` / `turns:` URLs)
   - `TURN_STATIC_AUTH_SECRET`
   - `TURN_TTL_SECONDS` (optional, default `3600`)
4. **Static TURN Credentials**:
   - `TURN_URLS`
   - `TURN_USERNAME`
   - `TURN_CREDENTIAL`

An optional hardened `coturn` template is provided at `deploy/scorpio-server/turnserver.conf` strictly for deployments with a dedicated public IP and open UDP ports.

---

## 6. Optional SMTP & Email Verification

Email verification is **SMTP-gated** so users are never locked out when SMTP is not configured. Room creation (`POST /api/v1/rooms/create`) enforces `403 EMAIL_UNVERIFIED` **only** when both `REQUIRE_EMAIL_VERIFICATION=true` AND an SMTP host is configured:

- `REQUIRE_EMAIL_VERIFICATION=true` (default `false`)
- `SMTP_HOST` (e.g., `smtp.resend.com` or `smtp.mailgun.org`)
- `SMTP_PORT` (default `587`; `465` enables direct SMTPS TLS)
- `SMTP_SECURE` (`true` for port `465`, `false` for `STARTTLS` on `587`)
- `SMTP_USER`
- `SMTP_PASS`
- `SMTP_FROM` (default `Cadence Studio <noreply@cadence.app>`)

After updating `/srv/apps/cadence/.env.production`, recreate the container:
```bash
ssh eyad-gamal@100.119.226.28 "cd /srv/apps/cadence && docker compose up -d"
```
