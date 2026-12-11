import crypto from 'node:crypto';
import express from 'express';
import { hashPassword, verifyPassword } from '../lib/crypto.js';
import {
  AUTH_COOKIE_NAME,
  CSRF_COOKIE_NAME,
  clearAuthCookie,
  setAuthCookie,
  signAuthToken,
} from '../lib/tokens.js';
import { generateCsrfToken, setCsrfCookie } from '../middleware/security.js';
import { buildVerificationEmail } from '../lib/mailer.js';
import { formatUser } from '../db/repositories.js';
import { formatZodError, loginSchema, registerSchema } from '../lib/validation.js';

export function createAuthRouter({
  config,
  repos,
  requireAuth,
  authLimiter,
  registerLimiter,
  mailer,
}) {
  const router = express.Router();

  function isSecureCookie(req) {
    return Boolean(config.isProd || req.secure);
  }

  function issueSessionCookies(req, res, token) {
    const secure = isSecureCookie(req);
    setAuthCookie(res, token, secure);
    const csrfToken = generateCsrfToken();
    setCsrfCookie(res, csrfToken, secure);
  }

  function resolveVerifyUrl(req, rawToken) {
    const baseOrigin = config.publicUrl || `${req.protocol}://${req.get('host')}`;
    return `${baseOrigin}/verify?token=${encodeURIComponent(rawToken)}`;
  }

  async function issueAndSendVerificationEmail(req, userRow) {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
    const nowMs = Date.now();
    const sentAt = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + 24 * 60 * 60 * 1000).toISOString();

    repos.users.setVerificationToken(userRow.id, { tokenHash, expiresAt, sentAt });

    const verifyUrl = resolveVerifyUrl(req, rawToken);
    const mail = buildVerificationEmail({
      name: userRow.name,
      verifyUrl,
      from: config.smtpFrom,
    });
    await mailer.sendMail({
      ...mail,
      to: userRow.email,
    });
  }

  router.get('/csrf', (req, res) => {
    const csrfToken = generateCsrfToken();
    setCsrfCookie(res, csrfToken, isSecureCookie(req));
    return res.status(200).json({ csrfToken });
  });

  router.post('/register', registerLimiter || authLimiter, async (req, res, next) => {
    try {
      const parsed = registerSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: formatZodError(parsed.error),
          code: 'VALIDATION_ERROR',
        });
      }

      const { name, email, password, avatarUrl } = parsed.data;
      const existing = repos.users.findByEmail(email);
      if (existing) {
        return res.status(409).json({
          error: 'An account with this email already exists.',
          code: 'EMAIL_TAKEN',
        });
      }

      const passwordHash = await hashPassword(password);
      const userRow = repos.users.create({
        name,
        email,
        passwordHash,
        avatarUrl: avatarUrl ?? null,
      });

      if (config.isSmtpConfigured && mailer?.isConfigured) {
        try {
          await issueAndSendVerificationEmail(req, userRow);
        } catch (mailErr) {
          console.error(
            `[Cadence Mailer] Failed to send verification email during registration: ${mailErr?.message || 'unknown error'}`
          );
        }
      }

      const user = {
        ...formatUser(userRow),
        isAdmin: config.isAdminEmail(userRow.email),
      };
      const token = signAuthToken(user, config.jwtSecret);
      issueSessionCookies(req, res, token);

      return res.status(201).json({
        user,
        token,
        emailVerificationRequired: config.emailVerificationActive,
      });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/login', authLimiter, async (req, res, next) => {
    try {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: formatZodError(parsed.error),
          code: 'VALIDATION_ERROR',
        });
      }

      const { email, password } = parsed.data;
      const userRow = repos.users.findByEmail(email);

      if (!userRow) {
        // Perform a dummy scrypt check to avoid obvious timing difference on unknown email
        await verifyPassword(
          password,
          'scrypt$16384$8$1$00112233445566778899aabbccddeeff$' + '00'.repeat(64)
        );
        return res.status(401).json({
          error: 'Invalid email or password.',
          code: 'INVALID_CREDENTIALS',
        });
      }

      const valid = await verifyPassword(password, userRow.password_hash);
      if (!valid) {
        return res.status(401).json({
          error: 'Invalid email or password.',
          code: 'INVALID_CREDENTIALS',
        });
      }

      if (userRow.is_banned) {
        clearAuthCookie(res, isSecureCookie(req));
        return res.status(403).json({
          error: 'Your account has been suspended by an administrator.',
          code: 'ACCOUNT_BANNED',
          reason: userRow.ban_reason || null,
        });
      }

      const user = {
        ...formatUser(userRow),
        isAdmin: config.isAdminEmail(userRow.email),
      };
      const token = signAuthToken(user, config.jwtSecret);
      issueSessionCookies(req, res, token);

      return res.status(200).json({
        user,
        token,
        emailVerificationRequired: config.emailVerificationActive,
      });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/me', requireAuth, (req, res) => {
    const hasAuthCookie =
      typeof req.cookies?.[AUTH_COOKIE_NAME] === 'string' &&
      req.cookies[AUTH_COOKIE_NAME].length > 0;
    const hasCsrfCookie =
      typeof req.cookies?.[CSRF_COOKIE_NAME] === 'string' &&
      req.cookies[CSRF_COOKIE_NAME].length > 0;
    if (hasAuthCookie && !hasCsrfCookie) {
      setCsrfCookie(res, generateCsrfToken(), isSecureCookie(req));
    }

    return res.status(200).json({
      user: req.user,
      emailVerificationRequired: config.emailVerificationActive,
    });
  });

  function handleVerifyEmail(rawToken, res) {
    if (typeof rawToken !== 'string' || !rawToken.trim()) {
      return res.status(400).json({
        error: 'Verification token is required.',
        code: 'INVALID_VERIFICATION_TOKEN',
      });
    }

    const tokenHash = crypto
      .createHash('sha256')
      .update(rawToken.trim(), 'utf8')
      .digest('hex');
    const userRow = repos.users.findByVerificationTokenHash(tokenHash);
    if (!userRow) {
      return res.status(400).json({
        error: 'This verification link is invalid or has already been used.',
        code: 'INVALID_VERIFICATION_TOKEN',
      });
    }

    const expiresAtMs = userRow.email_verification_expires_at
      ? Date.parse(userRow.email_verification_expires_at)
      : NaN;
    if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) {
      return res.status(410).json({
        error: 'This verification link has expired. Please request a new verification email.',
        code: 'VERIFICATION_TOKEN_EXPIRED',
      });
    }

    const updatedRow = repos.users.markEmailVerified(userRow.id);
    const user = {
      ...formatUser(updatedRow),
      isAdmin: config.isAdminEmail(updatedRow.email),
    };
    return res.status(200).json({ ok: true, user });
  }

  router.get('/verify', (req, res, next) => {
    try {
      return handleVerifyEmail(req.query?.token, res);
    } catch (err) {
      return next(err);
    }
  });

  router.post('/verify', (req, res, next) => {
    try {
      return handleVerifyEmail(req.body?.token, res);
    } catch (err) {
      return next(err);
    }
  });

  router.post('/resend-verification', requireAuth, async (req, res, next) => {
    try {
      if (req.user.emailVerifiedAt) {
        return res.status(200).json({ ok: true, alreadyVerified: true });
      }
      if (!config.isSmtpConfigured || !mailer?.isConfigured) {
        return res.status(503).json({
          error: 'Email delivery is not configured on this server.',
          code: 'SMTP_NOT_CONFIGURED',
        });
      }

      const userRow = repos.users.findById(req.user.id);
      if (!userRow) {
        return res.status(401).json({ error: 'Account not found.', code: 'UNAUTHORIZED' });
      }

      if (userRow.email_verification_sent_at) {
        const sentAtMs = Date.parse(userRow.email_verification_sent_at);
        if (Number.isFinite(sentAtMs) && Date.now() - sentAtMs < 60_000) {
          return res.status(429).json({
            error: 'Please wait 60 seconds before requesting another verification email.',
            code: 'RATE_LIMITED',
          });
        }
      }

      await issueAndSendVerificationEmail(req, userRow);
      return res.status(200).json({ ok: true });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/logout', (req, res) => {
    clearAuthCookie(res, isSecureCookie(req));
    return res.status(200).json({ ok: true });
  });

  return router;
}
