import jwt from 'jsonwebtoken';

export const AUTH_COOKIE_NAME = 'cadence_auth';
export const CSRF_COOKIE_NAME = 'cadence_csrf';
const AUTH_TOKEN_TTL = '7d';
export const ROOM_TOKEN_TTL_SECONDS = 4 * 60 * 60;

export function signAuthToken(user, secret) {
  return jwt.sign(
    {
      sub: String(user.id),
      userId: user.id,
      email: user.email,
      name: user.name,
      typ: 'auth',
    },
    secret,
    {
      algorithm: 'HS256',
      expiresIn: AUTH_TOKEN_TTL,
    }
  );
}

export function verifyAuthToken(token, secret) {
  const payload = jwt.verify(token, secret, { algorithms: ['HS256'] });
  if (!payload || typeof payload !== 'object' || payload.typ !== 'auth') {
    throw new Error('Invalid auth token type');
  }
  return payload;
}

export function signRoomToken({ roomCode, userId, role, admitted }, secret) {
  return jwt.sign(
    {
      roomCode,
      userId,
      role,
      admitted: Boolean(admitted),
      typ: 'room',
    },
    secret,
    {
      algorithm: 'HS256',
      expiresIn: ROOM_TOKEN_TTL_SECONDS,
    }
  );
}

export function verifyRoomToken(token, secret) {
  const payload = jwt.verify(token, secret, { algorithms: ['HS256'] });
  if (
    !payload ||
    typeof payload !== 'object' ||
    payload.typ !== 'room' ||
    typeof payload.exp !== 'number' ||
    !Number.isFinite(payload.exp)
  ) {
    throw new Error('Invalid or non-expiring room token');
  }
  return payload;
}

export function setAuthCookie(res, token, secure) {
  res.cookie(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: Boolean(secure),
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

export function clearAuthCookie(res, secure) {
  res.clearCookie(AUTH_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: Boolean(secure),
    path: '/',
  });
  res.clearCookie(CSRF_COOKIE_NAME, {
    httpOnly: false,
    sameSite: 'lax',
    secure: Boolean(secure),
    path: '/',
  });
}
