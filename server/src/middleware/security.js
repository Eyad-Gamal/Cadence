import crypto from 'node:crypto';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { AUTH_COOKIE_NAME, CSRF_COOKIE_NAME } from '../lib/tokens.js';

export { CSRF_COOKIE_NAME };

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function generateCsrfToken() {
  return crypto.randomBytes(32).toString('hex');
}

export function setCsrfCookie(res, token, secure) {
  res.cookie(CSRF_COOKIE_NAME, token, {
    httpOnly: false,
    sameSite: 'lax',
    secure: Boolean(secure),
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

export function createCsrfMiddleware(allowedOrigins = []) {
  const baseAllowedSet = new Set(
    (Array.isArray(allowedOrigins) ? allowedOrigins : []).filter(Boolean)
  );

  return function csrfMiddleware(req, res, next) {
    if (!MUTATING_METHODS.has(req.method.toUpperCase())) {
      return next();
    }

    const secFetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
    if (secFetchSite === 'cross-site') {
      return res.status(403).json({
        error: 'Cross-site request blocked by CSRF policy.',
        code: 'CSRF_FORBIDDEN',
      });
    }

    const allowedSet = new Set(baseAllowedSet);
    const host = req.get('host');
    if (host) {
      try {
        allowedSet.add(new URL(`${req.protocol}://${host}`).origin);
      } catch {
        // ignore malformed host header
      }
    }

    const rawOrigin = req.headers.origin;
    const rawReferer = req.headers.referer;

    if (typeof rawOrigin === 'string') {
      let parsedOrigin = null;
      try {
        parsedOrigin = new URL(rawOrigin).origin;
      } catch {
        parsedOrigin = null;
      }
      if (!parsedOrigin || !allowedSet.has(parsedOrigin)) {
        return res.status(403).json({
          error: 'Cross-site request blocked by CSRF policy.',
          code: 'CSRF_FORBIDDEN',
        });
      }
    } else if (typeof rawReferer === 'string') {
      let parsedReferer = null;
      try {
        parsedReferer = new URL(rawReferer).origin;
      } catch {
        parsedReferer = null;
      }
      if (!parsedReferer || !allowedSet.has(parsedReferer)) {
        return res.status(403).json({
          error: 'Cross-site request blocked by CSRF policy.',
          code: 'CSRF_FORBIDDEN',
        });
      }
    }

    const csrfCookie = req.cookies?.[CSRF_COOKIE_NAME];
    const hasCsrfCookie = typeof csrfCookie === 'string' && csrfCookie.length > 0;
    let hasValidDoubleSubmit = false;

    if (hasCsrfCookie) {
      const headerVal = req.headers['x-csrf-token'];
      if (typeof headerVal !== 'string' || !headerVal.trim()) {
        return res.status(403).json({
          error: 'Missing CSRF token.',
          code: 'CSRF_FORBIDDEN',
        });
      }
      const bufHeader = Buffer.from(headerVal.trim(), 'utf8');
      const bufCookie = Buffer.from(csrfCookie, 'utf8');
      if (bufHeader.length !== bufCookie.length || !crypto.timingSafeEqual(bufHeader, bufCookie)) {
        return res.status(403).json({
          error: 'Invalid CSRF token.',
          code: 'CSRF_FORBIDDEN',
        });
      }
      hasValidDoubleSubmit = true;
    }

    const hasAuthCookie =
      typeof req.cookies?.[AUTH_COOKIE_NAME] === 'string' &&
      req.cookies[AUTH_COOKIE_NAME].length > 0;

    if (hasAuthCookie && !rawOrigin && !rawReferer && !hasValidDoubleSubmit) {
      return res.status(403).json({
        error: 'CSRF verification required for cookie-authenticated requests.',
        code: 'CSRF_FORBIDDEN',
      });
    }

    return next();
  };
}

export function createSecurityHeadersMiddleware(config = {}) {
  const isProd = Boolean(config.isProd ?? process.env.NODE_ENV === 'production');
  const connectSrc = isProd
    ? ["'self'", 'wss:', 'https:']
    : ["'self'", 'ws:', 'wss:', 'http:', 'https:'];

  const helmetMiddleware = helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:', 'blob:'],
        mediaSrc: ["'self'", 'blob:', 'mediastream:'],
        connectSrc,
        workerSrc: ["'self'", 'blob:'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
    hsts: {
      maxAge: 31536000,
      includeSubDomains: true,
    },
    frameguard: { action: 'deny' },
    noSniff: true,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'same-site' },
  });

  return [
    helmetMiddleware,
    (_req, res, next) => {
      res.setHeader(
        'Permissions-Policy',
        'camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=(), usb=()'
      );
      next();
    },
  ];
}

export function createCorsMiddleware(allowedOrigins) {
  const originSet = new Set(allowedOrigins);

  return cors({
    origin(origin, callback) {
      // Allow non-browser / same-origin requests with no Origin header
      if (!origin) {
        return callback(null, true);
      }
      if (originSet.has(origin)) {
        return callback(null, true);
      }
      const err = new Error(`Origin "${origin}" is not allowed by CORS policy.`);
      err.status = 403;
      return callback(err, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-room-token', 'x-csrf-token'],
    exposedHeaders: ['Content-Disposition'],
  });
}

export function apiNoIndexMiddleware(_req, res, next) {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  next();
}

export function createRateLimiters(overrides = {}) {
  const standardHandler = (_req, res) => {
    res.status(429).json({
      error: 'Too many requests. Please pause briefly and try again.',
      code: 'RATE_LIMITED',
    });
  };

  const authLimiter = rateLimit({
    windowMs: overrides.authWindowMs ?? 15 * 60 * 1000,
    max: overrides.authMax ?? 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: standardHandler,
  });

  const registerLimiter = rateLimit({
    windowMs: overrides.registerWindowMs ?? 60 * 60 * 1000,
    max: overrides.registerMax ?? 5,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({
        error: 'Too many accounts created from this IP address. Please try again in an hour.',
        code: 'RATE_LIMITED',
      });
    },
  });

  const roomVerifyLimiter = rateLimit({
    windowMs: overrides.verifyWindowMs ?? 15 * 60 * 1000,
    max: overrides.verifyMax ?? 25,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: standardHandler,
  });

  const uploadLimiter = rateLimit({
    windowMs: overrides.uploadWindowMs ?? 15 * 60 * 1000,
    max: overrides.uploadMax ?? 40,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: standardHandler,
  });

  const inviteLimiter = rateLimit({
    windowMs: overrides.inviteWindowMs ?? 15 * 60 * 1000,
    max: overrides.inviteMax ?? 15,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: (req) => (req.user?.id ? `invite:user:${req.user.id}` : `invite:ip:${req.ip}`),
    handler: (_req, res) => {
      res.status(429).json({
        error: 'Too many room invitations sent recently. Please wait a few minutes and try again.',
        code: 'RATE_LIMITED',
      });
    },
  });

  const generalApiLimiter = rateLimit({
    windowMs: overrides.apiWindowMs ?? 15 * 60 * 1000,
    max: overrides.apiMax ?? 400,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: standardHandler,
  });

  return {
    authLimiter,
    registerLimiter,
    roomVerifyLimiter,
    uploadLimiter,
    inviteLimiter,
    generalApiLimiter,
  };
}
