# ==============================================================================
# Cadence — Multi-Stage Production Dockerfile (Node 24 Alpine, Non-Root)
# ==============================================================================

# Stage 1: Build Vite + React + Three.js production bundle
FROM node:24-alpine AS client-builder
WORKDIR /build/client

COPY client/package.json client/package-lock.json* ./
RUN npm ci

COPY client/ ./
RUN npm run build

# Stage 2: Install production-only server dependencies
FROM node:24-alpine AS server-deps
WORKDIR /build/server

COPY server/package.json server/package-lock.json* ./
RUN npm ci --omit=dev

# Stage 3: Minimal non-root runtime image
FROM node:24-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production \
    PORT=4000 \
    TRUST_PROXY=1 \
    DB_PATH=/app/server/data/cadence.db \
    UPLOAD_DIR=/app/server/uploads

COPY --from=server-deps /build/server/node_modules ./server/node_modules
COPY server/package.json ./server/package.json
COPY server/src ./server/src
COPY --from=client-builder /build/client/dist ./client/dist

RUN mkdir -p /app/server/data /app/server/uploads \
    && chown -R node:node /app

USER node

EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/api/v1/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server/src/index.js"]
