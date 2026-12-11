import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_ROOT = path.resolve(__dirname, '..', '..');
const WORKSPACE_ROOT = path.resolve(SERVER_ROOT, '..');

// Load .env from workspace root first, then server/.env if present
dotenv.config({ path: path.join(WORKSPACE_ROOT, '.env') });
dotenv.config({ path: path.join(SERVER_ROOT, '.env') });

const PLACEHOLDER_PATTERNS = [
  /replace[-_ ]?with/i,
  /change[-_ ]?(this|me|in[-_ ]?production)/i,
  /dev[-_ ]?only/i,
  /example/i,
  /placeholder/i,
  /^0123456789abcdef/i,
  /secret[-_ ]?for/i,
];

function isWeakOrPlaceholderSecret(value) {
  if (typeof value !== 'string') return true;
  const trimmed = value.trim();
  if (trimmed.length < 32) return true;
  if (PLACEHOLDER_PATTERNS.some((re) => re.test(trimmed))) return true;
  // Reject trivial low-entropy secrets (e.g., repeated single character)
  const uniqueChars = new Set(trimmed).size;
  if (uniqueChars < 8) return true;
  return false;
}

function parseBoolean(raw, defaultValue = false) {
  if (raw === undefined || raw === null || raw === '') return defaultValue;
  if (typeof raw === 'boolean') return raw;
  const normalized = String(raw).trim().toLowerCase();
  if (normalized === 'true' || normalized === '1' || normalized === 'yes' || normalized === 'on') {
    return true;
  }
  if (normalized === 'false' || normalized === '0' || normalized === 'no' || normalized === 'off') {
    return false;
  }
  return defaultValue;
}

function parsePositiveInt(raw, defaultValue) {
  if (raw === undefined || raw === null || raw === '') return defaultValue;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : defaultValue;
}

function parseTrustProxy(raw, isProd) {
  if (raw === undefined || raw === null || raw === '') {
    return isProd ? 1 : false;
  }
  if (typeof raw === 'boolean') return raw ? 1 : false;
  if (typeof raw === 'number') return raw > 0 ? raw : false;
  const normalized = String(raw).trim().toLowerCase();
  if (normalized === 'false' || normalized === '0' || normalized === 'off' || normalized === 'no') {
    return false;
  }
  if (normalized === 'true' || normalized === 'on' || normalized === 'yes') {
    return 1;
  }
  const asNum = Number(normalized);
  if (Number.isInteger(asNum) && asNum >= 0) {
    return asNum === 0 ? false : asNum;
  }
  return 1;
}

function normalizePublicUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const trimmed = raw.trim().replace(/\/+$/, '');
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('PUBLIC_URL must be a valid http(s) URL (e.g. https://cadence.yourdomain.com).');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('PUBLIC_URL must use http:// or https://.');
  }
  return parsed.origin;
}

function deriveEncryptionKey(raw) {
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

export function isAdminEmail(email, adminEmails) {
  if (typeof email !== 'string' || !Array.isArray(adminEmails) || adminEmails.length === 0) {
    return false;
  }
  return adminEmails.includes(email.trim().toLowerCase());
}

export function loadConfig(overrides = {}) {
  const nodeEnv = overrides.nodeEnv ?? process.env.NODE_ENV ?? 'development';
  const isProd = nodeEnv === 'production';

  const port = Number(overrides.port ?? process.env.PORT ?? 4000);
  const trustProxy = parseTrustProxy(overrides.trustProxy ?? process.env.TRUST_PROXY, isProd);
  const publicUrl = normalizePublicUrl(overrides.publicUrl ?? process.env.PUBLIC_URL ?? '');

  const rawOrigins =
    overrides.clientOrigin ??
    process.env.CLIENT_ORIGIN ??
    (publicUrl || 'http://localhost:5173,http://localhost:4000');
  const originSet = new Set(
    rawOrigins
      .split(',')
      .map((o) => o.trim().replace(/\/+$/, ''))
      .filter(Boolean)
  );
  if (publicUrl) {
    originSet.add(publicUrl);
  }
  const allowedOrigins = Array.from(originSet);

  const jwtSecret =
    overrides.jwtSecret ??
    process.env.JWT_SECRET ??
    (isProd ? '' : 'cadence-dev-only-jwt-secret-change-in-production-64chars');

  const roomTokenSecret =
    overrides.roomTokenSecret ??
    process.env.ROOM_TOKEN_SECRET ??
    (isProd ? '' : 'cadence-dev-only-room-secret-change-in-production-64chars');

  const rawMsgKey =
    overrides.messageEncryptionKey ??
    process.env.MESSAGE_ENCRYPTION_KEY ??
    (isProd ? '' : 'cadence-dev-only-aes-256-gcm-key-change-in-production');

  if (isProd) {
    if (isWeakOrPlaceholderSecret(jwtSecret)) {
      throw new Error(
        'Production startup aborted: JWT_SECRET must be set to a strong random secret (32+ chars, non-placeholder). Run `npm run setup:secrets`.'
      );
    }
    if (isWeakOrPlaceholderSecret(roomTokenSecret)) {
      throw new Error(
        'Production startup aborted: ROOM_TOKEN_SECRET must be set to a strong random secret (32+ chars, non-placeholder). Run `npm run setup:secrets`.'
      );
    }
    if (jwtSecret === roomTokenSecret) {
      throw new Error(
        'Production startup aborted: JWT_SECRET and ROOM_TOKEN_SECRET must be distinct secrets.'
      );
    }
    if (isWeakOrPlaceholderSecret(rawMsgKey)) {
      throw new Error(
        'Production startup aborted: MESSAGE_ENCRYPTION_KEY must be set to a strong 32-byte/64-hex random key (non-placeholder). Run `npm run setup:secrets`.'
      );
    }
  }

  const rawTurnUrls = overrides.turnUrls ?? process.env.TURN_URLS ?? '';
  const turnUrls = (Array.isArray(rawTurnUrls) ? rawTurnUrls : String(rawTurnUrls).split(','))
    .map((u) => String(u).trim())
    .filter((u) => /^(turns?|stuns?):/i.test(u));
  const turnUsername = String(overrides.turnUsername ?? process.env.TURN_USERNAME ?? '').trim();
  const turnCredential = String(overrides.turnCredential ?? process.env.TURN_CREDENTIAL ?? '').trim();
  const turnStaticAuthSecret = String(
    overrides.turnStaticAuthSecret ?? process.env.TURN_STATIC_AUTH_SECRET ?? ''
  ).trim();
  const turnTtlSeconds = parsePositiveInt(
    overrides.turnTtlSeconds ?? process.env.TURN_TTL_SECONDS,
    3600
  );
  const cloudflareTurnKeyId = String(
    overrides.cloudflareTurnKeyId ?? process.env.CLOUDFLARE_TURN_KEY_ID ?? ''
  ).trim();
  const cloudflareTurnApiToken = String(
    overrides.cloudflareTurnApiToken ?? process.env.CLOUDFLARE_TURN_API_TOKEN ?? ''
  ).trim();
  const meteredTurnDomain = String(
    overrides.meteredTurnDomain ?? process.env.METERED_TURN_DOMAIN ?? ''
  ).trim();
  const meteredTurnApiKey = String(
    overrides.meteredTurnApiKey ?? process.env.METERED_TURN_API_KEY ?? ''
  ).trim();

  const requireEmailVerification = parseBoolean(
    overrides.requireEmailVerification ?? process.env.REQUIRE_EMAIL_VERIFICATION,
    false
  );
  const smtpHost = String(overrides.smtpHost ?? process.env.SMTP_HOST ?? '').trim();
  const smtpPort = parsePositiveInt(overrides.smtpPort ?? process.env.SMTP_PORT, 587);
  const smtpSecure = parseBoolean(
    overrides.smtpSecure ?? process.env.SMTP_SECURE,
    smtpPort === 465
  );
  const smtpUser = String(overrides.smtpUser ?? process.env.SMTP_USER ?? '').trim();
  const smtpPass = String(overrides.smtpPass ?? process.env.SMTP_PASS ?? '').trim();
  const smtpFrom =
    String(
      overrides.smtpFrom ?? process.env.SMTP_FROM ?? 'Cadence Studio <noreply@cadence.app>'
    ).trim() || 'Cadence Studio <noreply@cadence.app>';
  const isSmtpConfigured = Boolean(smtpHost) || Boolean(overrides.mailerTransport);
  const emailVerificationActive = Boolean(requireEmailVerification && isSmtpConfigured);

  const dbPath =
    overrides.dbPath ??
    (process.env.DB_PATH
      ? path.resolve(WORKSPACE_ROOT, process.env.DB_PATH)
      : path.join(SERVER_ROOT, 'data', 'cadence.db'));

  const uploadDir =
    overrides.uploadDir ??
    (process.env.UPLOAD_DIR
      ? path.resolve(WORKSPACE_ROOT, process.env.UPLOAD_DIR)
      : path.join(SERVER_ROOT, 'uploads'));

  const clientDistDir =
    overrides.clientDistDir ?? path.join(WORKSPACE_ROOT, 'client', 'dist');

  const maxUploadBytes = Number(
    overrides.maxUploadBytes ?? process.env.MAX_UPLOAD_BYTES ?? 10 * 1024 * 1024
  );

  const rawAdminEmails = overrides.adminEmails ?? process.env.ADMIN_EMAILS ?? '';
  const adminEmails = Array.from(
    new Set(
      (Array.isArray(rawAdminEmails) ? rawAdminEmails : String(rawAdminEmails).split(','))
        .map((e) => String(e).trim().toLowerCase())
        .filter(Boolean)
    )
  );

  return {
    nodeEnv,
    isProd,
    port,
    trustProxy,
    publicUrl,
    allowedOrigins,
    adminEmails,
    isAdminEmail: (email) => isAdminEmail(email, adminEmails),
    jwtSecret,
    roomTokenSecret,
    messageEncryptionKey: deriveEncryptionKey(rawMsgKey),
    turnUrls,
    turnUsername,
    turnCredential,
    turnStaticAuthSecret,
    turnTtlSeconds,
    cloudflareTurnKeyId,
    cloudflareTurnApiToken,
    meteredTurnDomain,
    meteredTurnApiKey,
    requireEmailVerification,
    smtpHost,
    smtpPort,
    smtpSecure,
    smtpUser,
    smtpPass,
    smtpFrom,
    isSmtpConfigured,
    emailVerificationActive,
    dbPath,
    uploadDir,
    clientDistDir,
    maxUploadBytes,
    serverRoot: SERVER_ROOT,
    workspaceRoot: WORKSPACE_ROOT,
  };
}
