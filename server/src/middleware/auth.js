import {
  AUTH_COOKIE_NAME,
  clearAuthCookie,
  verifyAuthToken,
  verifyRoomToken,
} from '../lib/tokens.js';
import { formatUser } from '../db/repositories.js';
import { normalizeRoomCode } from '../lib/crypto.js';

export function extractAuthToken(req) {
  if (req.cookies && typeof req.cookies[AUTH_COOKIE_NAME] === 'string' && req.cookies[AUTH_COOKIE_NAME].trim()) {
    return req.cookies[AUTH_COOKIE_NAME].trim();
  }
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  return null;
}

export function extractRoomToken(req) {
  const headerToken = req.headers['x-room-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  return null;
}

export function createAuthMiddleware({ config, repos, roomState, telemetry }) {
  function requireAuth(req, res, next) {
    const token = extractAuthToken(req);
    if (!token) {
      return res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHORIZED' });
    }

    try {
      const payload = verifyAuthToken(token, config.jwtSecret);
      const userId = Number(payload.userId ?? payload.sub);
      const userRow = repos.users.findById(userId);
      if (!userRow) {
        clearAuthCookie(res, Boolean(config.isProd || req.secure));
        return res.status(401).json({ error: 'Account not found.', code: 'UNAUTHORIZED' });
      }
      if (userRow.is_banned) {
        clearAuthCookie(res, Boolean(config.isProd || req.secure));
        return res.status(403).json({
          error: 'Your account has been suspended by an administrator.',
          code: 'ACCOUNT_BANNED',
          reason: userRow.ban_reason || null,
        });
      }
      req.user = {
        ...formatUser(userRow),
        isAdmin: config.isAdminEmail(userRow.email),
      };
      return next();
    } catch {
      return res.status(401).json({ error: 'Invalid or expired authentication token.', code: 'INVALID_TOKEN' });
    }
  }

  function requireAdmin(req, res, next) {
    if (!req.user || !config.isAdminEmail(req.user.email)) {
      if (telemetry) {
        telemetry.recordSecurityEvent({
          code: 'ADMIN_FORBIDDEN',
          target: req.originalUrl || req.url,
          ip: req.ip || req.socket?.remoteAddress || '',
        });
        res.locals._secEventRecorded = true;
      }
      return res.status(403).json({
        error: 'Administrator access required.',
        code: 'ADMIN_FORBIDDEN',
      });
    }
    return next();
  }

  function requireRoomAccess(req, res, next) {
    const rawCode = req.params.code;
    const roomCode = normalizeRoomCode(rawCode);
    const roomToken = extractRoomToken(req);

    if (!roomToken) {
      return res.status(403).json({
        error: 'Scoped room access token is required.',
        code: 'ROOM_TOKEN_REQUIRED',
      });
    }

    let payload;
    try {
      payload = verifyRoomToken(roomToken, config.roomTokenSecret);
    } catch {
      return res.status(403).json({
        error: 'Invalid or expired room access token.',
        code: 'INVALID_ROOM_TOKEN',
      });
    }

    if (
      Number(payload.userId) !== Number(req.user.id) ||
      normalizeRoomCode(payload.roomCode) !== roomCode
    ) {
      return res.status(403).json({
        error: 'Room token does not match this user or room.',
        code: 'ROOM_TOKEN_MISMATCH',
      });
    }

    const roomRow = repos.rooms.findByCode(roomCode);
    if (!roomRow) {
      return res.status(404).json({ error: 'Room not found.', code: 'ROOM_NOT_FOUND' });
    }

    const isHost = Number(roomRow.host_id) === Number(req.user.id);
    const isAdmitted =
      isHost ||
      Boolean(payload.admitted) ||
      roomState.isUserAdmitted(roomCode, req.user.id);

    if (!isAdmitted) {
      return res.status(403).json({
        error: 'Waiting for host admission before accessing room resources.',
        code: 'WAITING_FOR_ADMISSION',
      });
    }

    req.room = roomRow;
    req.roomAccess = {
      roomCode,
      role: isHost ? 'host' : 'participant',
      admitted: true,
    };
    return next();
  }

  return { requireAuth, requireAdmin, requireRoomAccess };
}
