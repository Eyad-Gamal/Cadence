# Cadence — Encrypted Spatial Video & Collaboration Studio

**Cadence** is a self-hostable, security-first real-time video conferencing and collaboration studio built for teams, creators, and private communities. It combines peer-to-peer 1080p WebRTC video, simultaneous camera + screen sharing, a massive pannable/zoomable collaborative whiteboard, end-to-end encrypted chat, verified file transfers, and Discord-style host moderation in a warm, tactile studio interface.

---

## Highlights

- **1080p HD Peer-to-Peer WebRTC Video**: Full-HD `1920×1080 @ 30fps` capture with graceful fallback (`1080p` / `720p` / `480p` live switcher), up to 4 Mbps maintain-resolution camera streams, 6 Mbps detail-optimized screen sharing, live resolution/FPS telemetry, and authenticated STUN/TURN relay support.
- **Simultaneous Camera + Screen Share & Multi-Feed Stage**: Share your screen without hiding your camera — both feeds stream concurrently. Click any participant's camera, any live screen share, or the whiteboard to spotlight it, or cycle feeds effortlessly with the Quick Stage Switcher (`[` / `]`).
- **`3600 × 2400` Collaborative Whiteboard**: Real-time synced drawing across all screen sizes (normalized coordinates), smooth cursor-anchored zoom (`25%`–`300%`), Hand/Pan tool (`H`, Space+drag, middle-mouse drag), full-stage mode, PNG export, and Host Lock control.
- **Discord-Style Host Moderation**: Waiting room admission queue, one-time Mute Mic & Turn Off Camera, persistent **Server Mute** & **Server Camera Lock** (authoritatively enforced server-side and persisted across reloads/rejoins), Mute All, and End Meeting for Everyone.
- **Defense-in-Depth Security**:
  - Salted `crypto.scrypt` password hashing + `timingSafeEqual` verification for accounts and room passwords.
  - Separate HS256 Auth JWT (`httpOnly`, `SameSite=Lax` cookie + Bearer) and short-lived scoped Room Access Tokens.
  - Client-side **Web Crypto AES-256-GCM E2EE** chat (with visual safety fingerprints) **plus** server-side AES-256-GCM encryption at rest on every stored message.
  - Magic-byte + MIME + extension upload verification blocking spoofed executables/HTML, random UUID storage outside any public web root, and room-authenticated attachment downloads (`Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`).
  - Strict Helmet CSP, explicit CORS allowlist, Zod validation on every REST and Socket.io payload, and brute-force + per-socket rate limiting.

---

## Architecture

```text
├── client/                  # React 19 + TypeScript + Vite + Tailwind + Three.js 3D Studio
├── server/                  # Node 24 + Express + Socket.io + built-in node:sqlite
│   ├── src/config/          # Strict production secret & proxy config
│   ├── src/db/              # Zero-config SQLite + parameterized repositories
│   ├── src/lib/             # scrypt, AES-256-GCM, JWT, magic-byte file validator, Zod
│   ├── src/middleware/      # Auth, scoped room access, Helmet/CSP, CORS, rate limiters
│   ├── src/realtime/        # RoomState + room-isolated WebRTC/whiteboard/moderation Socket.io
│   └── src/routes/          # REST /api/v1 auth, rooms, history, uploads, ice-servers
├── database/schema.sql      # Optional MySQL 8 compatible 5-table schema
├── deploy/                  # Secrets generator, Caddyfile, nginx.conf, systemd unit, deployment guide
├── Dockerfile               # Multi-stage non-root Node 24 Alpine production image
└── docker-compose.prod.yml  # Turnkey Cadence + Caddy auto-HTTPS (+ optional coturn TURN)
```

---

## Local Quick Start

Requires **Node.js 24+** (`node -v`).

```bash
# 1. Install server & client dependencies
npm run install:all

# 2. Run in development mode (Express/Socket.io on :4000, Vite HMR on :5173)
npm run dev
```

Or build and serve the production bundle locally on `http://localhost:4000`:

```bash
npm run build
npm start
```

Run the automated backend & security test suite:

```bash
npm test
```

---

## Launching Publicly on Your Home Server

1. Generate strong cryptographic production secrets and set your domain:
   ```bash
   node deploy/setup-secrets.mjs --domain https://cadence.yourdomain.com --email you@yourdomain.com
   ```
2. Launch with Docker Compose + automatic Let's Encrypt HTTPS via Caddy:
   ```bash
   docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
   ```

See [deploy/DEPLOYMENT_GUIDE.md](deploy/DEPLOYMENT_GUIDE.md) for **Cloudflare Tunnel** (zero port-forwarding), **bare-metal Linux `systemd` + Nginx**, and **TURN relay (`coturn`)** setup.
