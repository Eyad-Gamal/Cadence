import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import cookieParser from 'cookie-parser';
import { loadConfig } from './config/env.js';
import { createDatabase } from './db/database.js';
import { createRepositories } from './db/repositories.js';
import { createRoomStateManager } from './realtime/roomState.js';
import { createSocketServer } from './realtime/socketServer.js';
import { createTelemetryCollector } from './lib/telemetry.js';
import { createMailer } from './lib/mailer.js';
import { createAuthMiddleware } from './middleware/auth.js';
import {
  apiNoIndexMiddleware,
  createCorsMiddleware,
  createCsrfMiddleware,
  createRateLimiters,
  createSecurityHeadersMiddleware,
} from './middleware/security.js';
import { createAuthRouter } from './routes/auth.js';
import { createRoomsRouter } from './routes/rooms.js';
import { createAdminRouter } from './routes/admin.js';

const DEFAULT_SEO_ORIGIN = 'https://cadence.studio';

function injectPublicOrigin(content, publicUrl) {
  if (!publicUrl) return content;
  return content.replaceAll(DEFAULT_SEO_ORIGIN, publicUrl);
}

export function createAppServer(options = {}) {
  const config = loadConfig(options);
  const db = createDatabase(config.dbPath);
  const repos = createRepositories(db, config.messageEncryptionKey);
  const roomState = createRoomStateManager();
  const telemetry = createTelemetryCollector();
  const mailer = createMailer(config, options.mailerTransport);

  // Ensure upload directory exists outside any static web root
  fs.mkdirSync(config.uploadDir, { recursive: true });

  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) {
    app.set('trust proxy', config.trustProxy);
  }

  // Lightweight rolling telemetry middleware
  app.use(telemetry.httpMiddleware());

  // Security headers, CORS, cookie & JSON parsing
  app.use(createSecurityHeadersMiddleware(config));
  app.use(createCorsMiddleware(config.allowedOrigins));
  app.use(cookieParser());
  app.use(express.json({ limit: '256kb' }));

  const limiters = createRateLimiters(options.rateLimits);
  const { requireAuth, requireAdmin, requireRoomAccess } = createAuthMiddleware({
    config,
    repos,
    roomState,
    telemetry,
  });

  // All /api/* endpoints carry X-Robots-Tag: noindex, nofollow and CSRF protection on mutating methods
  app.use(
    '/api',
    apiNoIndexMiddleware,
    limiters.generalApiLimiter,
    createCsrfMiddleware(config.allowedOrigins)
  );

  app.get('/api/v1/health', (_req, res) => {
    return res.status(200).json({
      status: 'ok',
      timestamp: new Date().toISOString(),
    });
  });

  let socketBridge = null;

  app.use(
    '/api/v1/auth',
    createAuthRouter({
      config,
      repos,
      requireAuth,
      authLimiter: limiters.authLimiter,
      registerLimiter: limiters.registerLimiter,
      mailer,
    })
  );

  app.use(
    '/api/v1/rooms',
    createRoomsRouter({
      config,
      repos,
      roomState,
      telemetry,
      mailer,
      requireAuth,
      requireRoomAccess,
      roomVerifyLimiter: limiters.roomVerifyLimiter,
      uploadLimiter: limiters.uploadLimiter,
      inviteLimiter: limiters.inviteLimiter,
      getSocketBridge: () => socketBridge,
    })
  );

  app.use(
    '/api/v1/admin',
    createAdminRouter({
      config,
      db,
      repos,
      roomState,
      telemetry,
      mailer,
      requireAuth,
      requireAdmin,
      getSocketBridge: () => socketBridge,
    })
  );

  // Unknown API routes return clean JSON 404
  app.use('/api', (_req, res) => {
    return res.status(404).json({ error: 'API endpoint not found.', code: 'NOT_FOUND' });
  });

  // Serve built client/dist when present (immutable hashed assets, no-cache HTML, dynamic PUBLIC_URL SEO)
  const indexHtmlPath = path.join(config.clientDistDir, 'index.html');
  if (fs.existsSync(indexHtmlPath)) {
    const robotsPath = path.join(config.clientDistDir, 'robots.txt');
    const sitemapPath = path.join(config.clientDistDir, 'sitemap.xml');
    const assetsDir = path.join(config.clientDistDir, 'assets');

    // Dynamic robots.txt with configured PUBLIC_URL sitemap origin
    if (fs.existsSync(robotsPath)) {
      const robotsText = injectPublicOrigin(
        fs.readFileSync(robotsPath, 'utf8'),
        config.publicUrl
      );
      app.get('/robots.txt', (_req, res) => {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        return res.status(200).send(robotsText);
      });
    }

    // Dynamic sitemap.xml with configured PUBLIC_URL canonical domain
    if (fs.existsSync(sitemapPath)) {
      const sitemapXml = injectPublicOrigin(
        fs.readFileSync(sitemapPath, 'utf8'),
        config.publicUrl
      );
      app.get('/sitemap.xml', (_req, res) => {
        res.setHeader('Content-Type', 'application/xml; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        return res.status(200).send(sitemapXml);
      });
    }

    // Content-hashed Vite bundles get 1-year immutable caching
    if (fs.existsSync(assetsDir)) {
      app.use(
        '/assets',
        express.static(assetsDir, {
          etag: true,
          immutable: true,
          maxAge: '365d',
        })
      );
    }

    // Other static public assets (favicon, og-preview, manifest)
    app.use(
      express.static(config.clientDistDir, {
        index: false,
        etag: true,
        maxAge: config.isProd ? '1h' : 0,
      })
    );

    const renderedIndexHtml = injectPublicOrigin(
      fs.readFileSync(indexHtmlPath, 'utf8'),
      config.publicUrl
    );

    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) {
        return next();
      }
      res.setHeader('Cache-Control', 'no-cache');
      if (
        req.path.startsWith('/room') ||
        req.path.startsWith('/dashboard') ||
        req.path.startsWith('/admin')
      ) {
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      }
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.status(200).send(renderedIndexHtml);
    });
  }

  // Centralized error handler — never leaks stack traces or local filesystem paths
  app.use((err, _req, res, _next) => {
    const status = err.status || err.statusCode || 500;
    if (status === 403 && err.message?.includes('CORS')) {
      return res.status(403).json({ error: 'Origin is not allowed by CORS policy.', code: 'CORS_FORBIDDEN' });
    }
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Malformed JSON payload.', code: 'BAD_JSON' });
    }
    if (status >= 500) {
      if (config.isProd) {
        console.error(`[Cadence Server Error] status=${status} code=${err.code || 'INTERNAL_ERROR'}`);
      } else {
        console.error('[Cadence Server Error]', err);
      }
    }
    return res.status(status).json({
      error: status >= 500 ? 'Internal server error.' : err.message || 'Request error.',
      code: err.code || (status >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR'),
    });
  });

  const httpServer = http.createServer(app);
  socketBridge = createSocketServer({
    httpServer,
    config,
    repos,
    roomState,
    telemetry,
  });

  async function close() {
    await new Promise((resolve) => socketBridge.io.close(() => resolve()));
    if (httpServer.listening) {
      await new Promise((resolve) => httpServer.close(() => resolve()));
    }
    try {
      db.close();
    } catch {
      // ignore already closed
    }
  }

  return {
    app,
    httpServer,
    io: socketBridge.io,
    db,
    repos,
    roomState,
    telemetry,
    config,
    close,
  };
}
