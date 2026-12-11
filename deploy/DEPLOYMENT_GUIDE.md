# Cadence Home-Server & Production Deployment Guide

Cadence is designed to run cleanly on a home server, Raspberry Pi / mini-PC, or cloud VPS with zero external database setup required (built-in Node.js SQLite storage) and automatic HTTPS.

> **Important Browser Requirement (HTTPS):** Modern browsers strictly require **HTTPS** (`https://yourdomain.com`) to allow WebRTC camera, microphone, and screen sharing on any address other than `localhost`. Choose one of the HTTPS deployment paths below before inviting external users.

---

## Option 1 — Docker Compose + Caddy Automatic HTTPS (Recommended)

Best when you own a domain and can forward TCP ports `80` and `443` from your home router to your server.

### 1. Point DNS to your server
Create an `A` (or `AAAA`) DNS record pointing `cadence.yourdomain.com` to your server's public IP (or configure Dynamic DNS if your home ISP rotates IPs).

### 2. Generate production secrets
```bash
node deploy/setup-secrets.mjs --domain https://cadence.yourdomain.com --email you@yourdomain.com
```
This creates `.env.production` (mode `0600`) with cryptographically random `JWT_SECRET`, `ROOM_TOKEN_SECRET`, and `MESSAGE_ENCRYPTION_KEY`, and configures `PUBLIC_URL`, `CLIENT_ORIGIN`, and `CADDY_DOMAIN`.

### 3. Build and launch
```bash
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
```
Caddy automatically obtains and renews a Let's Encrypt TLS certificate. Verify health:
```bash
curl -fsS https://cadence.yourdomain.com/api/v1/health
```

---

## Option 2 — Cloudflare Tunnel (Zero Port Forwarding)

Best for home networks behind CGNAT or when you prefer not to open any ports on your home router.

### 1. Generate secrets and build locally (or run the `cadence` container only)
```bash
node deploy/setup-secrets.mjs --domain https://cadence.yourdomain.com
npm run install:all
npm run build
```

### 2. Run Cadence on `127.0.0.1:4000`
Either start the `cadence` Docker service alone or use `systemd` (Option 3 below).

### 3. Connect Cloudflare Tunnel (`cloudflared`)
1. Install `cloudflared` on your home server and authenticate (`cloudflared tunnel login`).
2. Create a tunnel (`cloudflared tunnel create cadence`) and route DNS (`cloudflared tunnel route dns cadence cadence.yourdomain.com`).
3. Point the tunnel ingress in `~/.cloudflared/config.yml` to `http://127.0.0.1:4000`:
   ```yaml
   tunnel: <YOUR-TUNNEL-ID>
   credentials-file: /root/.cloudflared/<YOUR-TUNNEL-ID>.json

   ingress:
     - hostname: cadence.yourdomain.com
       service: http://127.0.0.1:4000
     - service: http_status:404
   ```
4. Ensure `TRUST_PROXY=1` and `PUBLIC_URL=https://cadence.yourdomain.com` are set in `.env.production`. Cloudflare terminates HTTPS and forwards WebSockets automatically.

---

## Option 3 — Bare-Metal Linux (`systemd` + Nginx or PM2)

Requires **Node.js 24+** (`node -v`).

```bash
# 1. Place repo in /opt/cadence and create a dedicated non-root service user
sudo useradd --system --home /opt/cadence --shell /usr/sbin/nologin cadence
sudo chown -R cadence:cadence /opt/cadence

# 2. Install dependencies, build the frontend, and generate secrets
cd /opt/cadence
npm run install:all
npm run build
node deploy/setup-secrets.mjs --domain https://cadence.yourdomain.com

# 3. Install and start the hardened systemd unit
sudo cp deploy/cadence.service /etc/systemd/system/cadence.service
sudo systemctl daemon-reload
sudo systemctl enable --now cadence
sudo systemctl status cadence
```

Place `deploy/nginx.conf` in `/etc/nginx/sites-available/cadence`, replace `cadence.yourdomain.com`, issue a TLS certificate with `certbot --nginx -d cadence.yourdomain.com`, and reload Nginx.

---

## Enabling Authenticated TURN Relay (For 4G/5G & Strict Corporate Firewalls)

Direct peer-to-peer WebRTC works for ~80–85% of connections using STUN alone. When participants join from symmetric corporate NATs or strict mobile networks, a **TURN relay** guarantees connectivity.

Cadence serves TURN credentials **exclusively** to authenticated, room-verified participants via `GET /api/v1/rooms/:code/ice-servers` (never exposed publicly in the frontend bundle).

### Self-hosted `coturn` (included in `docker-compose.prod.yml`)
1. Generate `.env.production` with `--with-turn`:
   ```bash
   node deploy/setup-secrets.mjs --domain https://cadence.yourdomain.com --with-turn --force
   ```
2. Forward UDP/TCP port `3478`, TCP `5349`, and UDP `49160-49200` to your server.
3. Launch with the `turn` profile:
   ```bash
   docker compose -f docker-compose.prod.yml --env-file .env.production --profile turn up -d --build
   ```

Alternatively, point `TURN_URLS`, `TURN_USERNAME`, and `TURN_CREDENTIAL` in `.env.production` at any managed TURN provider (e.g., Cloudflare Calls TURN, Metered, or Twilio NTS).

---

## Backups, Upgrades & Production Checklist

- **Backups**: Back up `server/data/cadence.db` (or the `cadence_data` Docker volume), `server/uploads` (`cadence_uploads`), and `.env.production` (specifically `MESSAGE_ENCRYPTION_KEY` — rotating it makes historical encrypted messages unreadable).
- **Upgrades**:
  ```bash
  git pull
  docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
  ```
- **Security Checklist**:
  - [ ] `.env.production` generated with `deploy/setup-secrets.mjs` (`JWT_SECRET`, `ROOM_TOKEN_SECRET`, and `MESSAGE_ENCRYPTION_KEY` are unique 64-hex secrets).
  - [ ] `NODE_ENV=production` and `TRUST_PROXY=1` set behind your reverse proxy.
  - [ ] `PUBLIC_URL` and `CLIENT_ORIGIN` match your exact `https://` origin.
  - [ ] `https://yourdomain.com/robots.txt` and `https://yourdomain.com/sitemap.xml` reflect your real domain.
  - [ ] Firewall allows only `80`, `443` (plus `3478`/`5349`/`49160-49200` if self-hosting TURN); port `4000` is NOT exposed directly to the public internet.
