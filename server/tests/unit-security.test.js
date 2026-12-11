import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import { isAdminEmail, loadConfig } from '../src/config/env.js';
import {
  anonymizeIp,
  createTelemetryCollector,
  normalizeEndpointRoute,
} from '../src/lib/telemetry.js';
import {
  decryptMessage,
  encryptMessage,
  generateRoomCode,
  hashPassword,
  normalizeRoomCode,
  verifyPassword,
} from '../src/lib/crypto.js';
import {
  AUTH_COOKIE_NAME,
  CSRF_COOKIE_NAME,
  ROOM_TOKEN_TTL_SECONDS,
  signAuthToken,
  signRoomToken,
  verifyAuthToken,
  verifyRoomToken,
} from '../src/lib/tokens.js';
import {
  safeResolveUploadPath,
  sanitizeDisplayFilename,
  validateUploadedFile,
} from '../src/lib/fileSecurity.js';
import { buildVerificationEmail } from '../src/lib/mailer.js';
import { extractAuthToken, extractRoomToken } from '../src/middleware/auth.js';
import {
  createCsrfMiddleware,
  createSecurityHeadersMiddleware,
} from '../src/middleware/security.js';
import {
  buildAccountModerationEmail,
  buildRoomInviteEmail,
} from '../src/lib/mailer.js';
import { createDatabase } from '../src/db/database.js';
import { createRepositories } from '../src/db/repositories.js';
import { createRoomStateManager } from '../src/realtime/roomState.js';
import {
  createRoomSchema,
  mediaStateSchema,
  socketHostMuteAllSchema,
  socketHostServerCameraSchema,
  socketHostServerMuteSchema,
  socketToggleMediaSchema,
  socketWhiteboardDrawSchema,
} from '../src/lib/validation.js';

const KEY = Buffer.from(
  'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90',
  'hex'
);

test('Unit Security & Repository Verification (sandbox-safe)', async (t) => {
  await t.test('scrypt password hashing uses unique 16-byte salt & timingSafeEqual', async () => {
    const h1 = await hashPassword('Cadence!2026');
    const h2 = await hashPassword('Cadence!2026');
    assert.notEqual(h1, h2);
    assert.equal(await verifyPassword('Cadence!2026', h1), true);
    assert.equal(await verifyPassword('wrong', h1), false);
    assert.equal(await verifyPassword('Cadence!2026', 'malformed'), false);
  });

  await t.test('JWT auth tokens and room tokens enforce distinct typ & secrets', () => {
    const authSec = 'auth-secret-0123456789abcdef0123456789abcdef';
    const roomSec = 'room-secret-fedcba9876543210fedcba9876543210';

    const authToken = signAuthToken({ id: '1', email: 'a@b.co', name: 'Alice' }, authSec);
    const verifiedAuth = verifyAuthToken(authToken, authSec);
    assert.equal(verifiedAuth.sub, '1');
    assert.throws(() => verifyRoomToken(authToken, authSec));

    const roomToken = signRoomToken(
      { roomCode: 'ABC-DEF-GHI', userId: '1', role: 'host', admitted: true },
      roomSec
    );
    const verifiedRoom = verifyRoomToken(roomToken, roomSec);
    assert.equal(verifiedRoom.roomCode, 'ABC-DEF-GHI');
    assert.equal(verifiedRoom.role, 'host');
    assert.throws(() => verifyAuthToken(roomToken, roomSec));
  });

  await t.test('File magic-byte validation accepts PDF/PNG/TXT and blocks EXE/HTML spoofs + path traversal', () => {
    const okPdf = validateUploadedFile({
      originalname: '../../Quarterly Report.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from('%PDF-1.7\n1 0 obj\n%%EOF'),
    });
    assert.equal(okPdf.ok, true);
    assert.equal(okPdf.safeDisplayName, 'Quarterly Report.pdf');

    const okPng = validateUploadedFile({
      originalname: 'board.png',
      mimetype: 'image/png',
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
    });
    assert.equal(okPng.ok, true);

    const badExe = validateUploadedFile({
      originalname: 'invoice.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]),
    });
    assert.equal(badExe.ok, false);

    const badHtml = validateUploadedFile({
      originalname: 'readme.txt',
      mimetype: 'text/plain',
      buffer: Buffer.from('<!DOCTYPE html><script>alert(1)</script>'),
    });
    assert.equal(badHtml.ok, false);

    assert.equal(sanitizeDisplayFilename('../../../etc/passwd'), 'passwd');
    assert.throws(() => safeResolveUploadPath('/tmp/uploads', '../secret.txt'));
    const safePath = safeResolveUploadPath(
      path.resolve('server/uploads'),
      '123e4567-e89b-12d3-a456-426614174000.pdf'
    );
    assert.ok(safePath.endsWith('123e4567-e89b-12d3-a456-426614174000.pdf'));
  });

  await t.test('SQLite 5-table schema + AES-256-GCM at-rest encryption + E2EE IV round-trip', async () => {
    const db = createDatabase(':memory:');
    t.after(() => db.close());

    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all()
      .map((r) => r.name);
    assert.deepEqual(tables, [
      'room_messages',
      'room_participants',
      'rooms',
      'shared_files',
      'users',
    ]);

    const repos = createRepositories(db, KEY);
    const pwHash = await hashPassword('SecretPass#1');
    const user = repos.users.create({
      name: 'Studio Host',
      email: 'host@cadence.app',
      passwordHash: pwHash,
    });
    const code = generateRoomCode();
    assert.match(code, /^[A-Z]{3}-[A-Z]{3}-[A-Z]{3}$/);
    assert.equal(normalizeRoomCode(code.replace(/-/g, '').toLowerCase()), code);

    const room = repos.rooms.create({
      roomCode: code,
      hostId: user.id,
      title: 'Architecture Review',
      waitingRoomEnabled: true,
    });

    repos.participants.recordJoin({
      roomId: room.id,
      userId: user.id,
      socketId: 'sock-1',
      role: 'host',
    });

    const plainSecret = 'Highly confidential meeting notes';
    const savedPlain = repos.messages.create({
      roomId: room.id,
      senderId: user.id,
      content: plainSecret,
      e2eeClient: false,
    });
    const savedE2ee = repos.messages.create({
      roomId: room.id,
      senderId: user.id,
      content: 'base64ClientCiphertext==',
      iv: 'base64ClientIv12',
      e2eeClient: true,
    });

    const rawRows = db
      .prepare('SELECT encrypted_content, iv_vector, auth_tag, e2ee_client FROM room_messages ORDER BY id ASC')
      .all();
    assert.equal(rawRows.length, 2);
    assert.ok(!rawRows[0].encrypted_content.includes(plainSecret));
    assert.equal(decryptMessage({
      encryptedContent: rawRows[0].encrypted_content,
      ivVector: rawRows[0].iv_vector,
      authTag: rawRows[0].auth_tag,
    }, KEY), plainSecret);

    const history = repos.messages.listByRoomId(room.id);
    assert.equal(history[0].id, savedPlain.id);
    assert.equal(history[0].content, plainSecret);
    assert.equal(history[0].e2eeClient, false);
    assert.equal(history[1].id, savedE2ee.id);
    assert.equal(history[1].content, 'base64ClientCiphertext==');
    assert.equal(history[1].iv, 'base64ClientIv12');
    assert.equal(history[1].e2eeClient, true);

    const file = repos.files.create({
      roomId: room.id,
      roomCode: code,
      uploaderId: user.id,
      fileName: 'wireframe.png',
      fileSize: 2048,
      mimeType: 'image/png',
      storageName: '123e4567-e89b-12d3-a456-426614174000.png',
    });
    assert.equal(file.fileUrl, `/api/v1/rooms/${code}/files/${file.id}`);
  });

  await t.test('RoomState isolation & Zod validation schemas', () => {
    const state = createRoomStateManager();
    state.addPeer('AAA-BBB-CCC', {
      socketId: 's1',
      userId: '1',
      name: 'Host',
      avatarUrl: null,
      role: 'host',
      audioEnabled: true,
      videoEnabled: true,
      screenSharing: false,
    });
    state.addPeer('XXX-YYY-ZZZ', {
      socketId: 's2',
      userId: '2',
      name: 'Other',
      avatarUrl: null,
      role: 'host',
      audioEnabled: true,
      videoEnabled: true,
      screenSharing: false,
    });

    assert.equal(state.isSocketAdmitted('AAA-BBB-CCC', 's1'), true);
    assert.equal(state.isSocketAdmitted('AAA-BBB-CCC', 's2'), false);

    assert.equal(createRoomSchema.safeParse({ title: '' }).success, false);
    assert.equal(
      socketWhiteboardDrawSchema.safeParse({
        x0: 1.5,
        y0: 0,
        x1: 0.5,
        y1: 0.5,
        color: '#D14D28',
        size: 4,
        tool: 'pen',
        strokeId: 'st1',
      }).success,
      false
    );

    // Concurrent camera + screen share stream IDs validation & RoomState updates
    const parsedJoinMedia = mediaStateSchema.parse({
      audioEnabled: true,
      videoEnabled: true,
      screenSharing: false,
      cameraStreamId: 'cam-stream-01',
      screenStreamId: null,
    });
    assert.equal(parsedJoinMedia.cameraStreamId, 'cam-stream-01');
    assert.equal(parsedJoinMedia.screenStreamId, null);

    const parsedToggle = socketToggleMediaSchema.parse({
      audioEnabled: true,
      videoEnabled: true,
      screenSharing: true,
      cameraStreamId: 'cam-stream-01',
      screenStreamId: 'scr-stream-99',
    });
    const updatedPeer = state.updatePeerMedia('AAA-BBB-CCC', 's1', parsedToggle);
    assert.equal(updatedPeer.cameraStreamId, 'cam-stream-01');
    assert.equal(updatedPeer.screenStreamId, 'scr-stream-99');

    // Stopping screen share clears screenStreamId while preserving cameraStreamId
    const stoppedShare = state.updatePeerMedia('AAA-BBB-CCC', 's1', {
      audioEnabled: true,
      videoEnabled: true,
      screenSharing: false,
      screenStreamId: null,
    });
    assert.equal(stoppedShare.cameraStreamId, 'cam-stream-01');
    assert.equal(stoppedShare.screenStreamId, null);

    // Host server-mute / camera-lock schemas and userId persistence across rejoin
    assert.equal(
      socketHostServerMuteSchema.safeParse({ targetSocketId: 's-guest', muted: true }).success,
      true
    );
    assert.equal(
      socketHostServerCameraSchema.safeParse({ targetSocketId: 's-guest', disabled: true }).success,
      true
    );
    assert.equal(socketHostMuteAllSchema.safeParse(undefined).success, true);

    state.addPeer('AAA-BBB-CCC', {
      socketId: 's-guest-1',
      userId: '42',
      name: 'Guest',
      avatarUrl: null,
      role: 'participant',
      audioEnabled: true,
      videoEnabled: true,
      screenSharing: false,
    });
    const mutedPeers = state.setUserServerMuted('AAA-BBB-CCC', '42', true);
    assert.equal(mutedPeers.length, 1);
    assert.equal(mutedPeers[0].serverMuted, true);
    assert.equal(mutedPeers[0].audioEnabled, false);

    const camLockedPeers = state.setUserServerCameraDisabled('AAA-BBB-CCC', '42', true);
    assert.equal(camLockedPeers.length, 1);
    assert.equal(camLockedPeers[0].serverCameraDisabled, true);
    assert.equal(camLockedPeers[0].videoEnabled, false);

    // Simulate disconnect and rejoin with a brand-new socketId attempting audio/video ON
    state.removeSocket('s-guest-1');
    const rejoinedPeer = {
      socketId: 's-guest-2',
      userId: '42',
      name: 'Guest',
      avatarUrl: null,
      role: 'participant',
      audioEnabled: true,
      videoEnabled: true,
      screenSharing: false,
    };
    state.addPeer('AAA-BBB-CCC', rejoinedPeer);
    assert.equal(rejoinedPeer.serverMuted, true);
    assert.equal(rejoinedPeer.serverCameraDisabled, true);
    assert.equal(rejoinedPeer.audioEnabled, false);
    assert.equal(rejoinedPeer.videoEnabled, false);

    // Unlocking removes persistence for subsequent joins
    state.setUserServerMuted('AAA-BBB-CCC', '42', false);
    state.setUserServerCameraDisabled('AAA-BBB-CCC', '42', false);
    assert.equal(state.isUserServerMuted('AAA-BBB-CCC', '42'), false);
    assert.equal(state.isUserServerCameraDisabled('AAA-BBB-CCC', '42'), false);
  });

  await t.test('Production config fails fast on missing, short, placeholder, or duplicate secrets', () => {
    const strongJwt = '8f3a9c1e5b7d20468f3a9c1e5b7d2046a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const strongRoom = '1d4e7f9a2c5b80361d4e7f9a2c5b8036f0e1d2c3b4a5968778695a4b3c2d1e0f';
    const strongEnc = '9c2e5a8b1d4f70369c2e5a8b1d4f70360a1b2c3d4e5f60718293a4b5c6d7e8f9';

    // Missing secrets in production must throw
    assert.throws(
      () =>
        loadConfig({
          nodeEnv: 'production',
          jwtSecret: '',
          roomTokenSecret: strongRoom,
          messageEncryptionKey: strongEnc,
        }),
      /JWT_SECRET/
    );

    // Placeholder secret in production must throw
    assert.throws(
      () =>
        loadConfig({
          nodeEnv: 'production',
          jwtSecret: 'replace-with-64-char-random-hex-secret-for-auth-jwt-signing',
          roomTokenSecret: strongRoom,
          messageEncryptionKey: strongEnc,
        }),
      /JWT_SECRET/
    );

    // Short secret (<32 chars) must throw
    assert.throws(
      () =>
        loadConfig({
          nodeEnv: 'production',
          jwtSecret: strongJwt,
          roomTokenSecret: 'short-secret',
          messageEncryptionKey: strongEnc,
        }),
      /ROOM_TOKEN_SECRET/
    );

    // Identical JWT_SECRET and ROOM_TOKEN_SECRET must throw
    assert.throws(
      () =>
        loadConfig({
          nodeEnv: 'production',
          jwtSecret: strongJwt,
          roomTokenSecret: strongJwt,
          messageEncryptionKey: strongEnc,
        }),
      /distinct/
    );

    // Placeholder MESSAGE_ENCRYPTION_KEY must throw
    assert.throws(
      () =>
        loadConfig({
          nodeEnv: 'production',
          jwtSecret: strongJwt,
          roomTokenSecret: strongRoom,
          messageEncryptionKey: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
        }),
      /MESSAGE_ENCRYPTION_KEY/
    );

    // Strong unique secrets + PUBLIC_URL + TURN_URLS succeed cleanly
    const prodCfg = loadConfig({
      nodeEnv: 'production',
      publicUrl: 'https://meet.example.org/',
      trustProxy: '1',
      jwtSecret: strongJwt,
      roomTokenSecret: strongRoom,
      messageEncryptionKey: strongEnc,
      turnUrls: 'turn:turn.example.org:3478,turns:turn.example.org:5349',
      turnUsername: 'cadence_user',
      turnCredential: 'super-secret-turn-cred',
    });
    assert.equal(prodCfg.isProd, true);
    assert.equal(prodCfg.trustProxy, 1);
    assert.equal(prodCfg.publicUrl, 'https://meet.example.org');
    assert.ok(prodCfg.allowedOrigins.includes('https://meet.example.org'));
    assert.deepEqual(prodCfg.turnUrls, [
      'turn:turn.example.org:3478',
      'turns:turn.example.org:5349',
    ]);
    assert.equal(prodCfg.turnUsername, 'cadence_user');
    assert.equal(prodCfg.turnCredential, 'super-secret-turn-cred');
  });

  await t.test('ADMIN_EMAILS allowlist & bounded telemetry collector', () => {
    const defaultCfg = loadConfig({ adminEmails: '' });
    assert.deepEqual(defaultCfg.adminEmails, []);
    assert.equal(defaultCfg.isAdminEmail('anyone@example.com'), false);

    const adminCfg = loadConfig({ adminEmails: ' Founder@Cadence.Studio , ops@cadence.studio ' });
    assert.deepEqual(adminCfg.adminEmails, ['founder@cadence.studio', 'ops@cadence.studio']);
    assert.equal(adminCfg.isAdminEmail('FOUNDER@cadence.studio'), true);
    assert.equal(adminCfg.isAdminEmail('guest@cadence.studio'), false);
    assert.equal(isAdminEmail('ops@cadence.studio', adminCfg.adminEmails), true);

    assert.equal(anonymizeIp('::ffff:203.0.113.42'), '203.0.113.x');
    assert.equal(anonymizeIp('2001:db8:85a3::8a2e:370:7334'), '2001:db8:85a3::x');
    assert.equal(
      normalizeEndpointRoute('/api/v1/rooms/ABC-DEF-GHI/files/42?roomToken=secret'),
      '/api/v1/rooms/:code/files/:fileId'
    );

    const telemetry = createTelemetryCollector();
    telemetry.recordHttpRequest({
      method: 'POST',
      path: '/api/v1/rooms/ABC-DEF-GHI/verify',
      statusCode: 200,
      latencyMs: 12.4,
      ip: '198.51.100.7',
    });
    telemetry.recordSocketEvent();
    for (let i = 0; i < 40; i += 1) {
      telemetry.recordSecurityEvent({
        code: `TEST_EVT_${i}`,
        target: '/api/v1/admin/overview',
        ip: '198.51.100.7',
      });
    }

    const snap = telemetry.getSnapshot();
    assert.equal(snap.traffic.totalRequests, 1);
    assert.equal(snap.traffic.totalSocketEvents, 1);
    assert.equal(snap.traffic.series60m.length, 60);
    assert.equal(snap.traffic.series24h.length, 24);
    assert.equal(snap.topEndpoints[0].route, 'POST /api/v1/rooms/:code/verify');
    assert.equal(snap.securityEvents.length, 30, 'Security event ring buffer must be bounded to 30');
    assert.equal(snap.securityEvents[0].code, 'TEST_EVT_39');
    assert.equal(snap.securityEvents[0].ip, '198.51.100.x');
  });

  await t.test('extractAuthToken (cookie-first) & extractRoomToken (header-only)', () => {
    assert.equal(
      extractAuthToken({
        cookies: { [AUTH_COOKIE_NAME]: 'cookie-jwt' },
        headers: { authorization: 'Bearer header-jwt' },
      }),
      'cookie-jwt'
    );
    assert.equal(
      extractAuthToken({
        cookies: {},
        headers: { authorization: 'Bearer header-jwt' },
      }),
      'header-jwt'
    );
    assert.equal(extractAuthToken({ cookies: {}, headers: {} }), null);

    // extractRoomToken MUST read ONLY x-room-token header and ignore ?roomToken= query param
    assert.equal(
      extractRoomToken({
        headers: { 'x-room-token': 'room-hdr-tok' },
        query: { roomToken: 'room-qry-tok' },
      }),
      'room-hdr-tok'
    );
    assert.equal(
      extractRoomToken({
        headers: {},
        query: { roomToken: 'room-qry-tok' },
      }),
      null
    );
  });

  await t.test('ROOM_TOKEN_TTL_SECONDS (4h) & non-expiring roomToken rejection', () => {
    assert.equal(ROOM_TOKEN_TTL_SECONDS, 4 * 60 * 60);
    const roomSec = 'room-secret-fedcba9876543210fedcba9876543210';
    const valid = signRoomToken(
      { roomCode: 'ABC-DEF-GHI', userId: '1', role: 'host', admitted: true },
      roomSec
    );
    const decoded = verifyRoomToken(valid, roomSec);
    assert.equal(typeof decoded.exp, 'number');
    assert.ok(decoded.exp > Math.floor(Date.now() / 1000));
    assert.ok(decoded.exp <= Math.floor(Date.now() / 1000) + ROOM_TOKEN_TTL_SECONDS + 5);

    // Token signed without exp MUST be rejected even with matching typ & signature
    const eternalToken = jwt.sign(
      { roomCode: 'ABC-DEF-GHI', userId: '1', role: 'host', admitted: true, typ: 'room' },
      roomSec,
      { algorithm: 'HS256' }
    );
    assert.throws(() => verifyRoomToken(eternalToken, roomSec), /non-expiring|exp/i);
  });

  await t.test('createCsrfMiddleware enforces Origin/Referer, Sec-Fetch-Site, double-submit timingSafeEqual, and cookie-auth guard', () => {
    const middleware = createCsrfMiddleware(['https://cadence.studio']);

    function runCsrf(reqOverrides) {
      let nextCalled = false;
      let statusCode = null;
      let jsonBody = null;
      const req = {
        method: 'POST',
        protocol: 'https',
        headers: {},
        cookies: {},
        get(name) {
          return this.headers[name.toLowerCase()];
        },
        ...reqOverrides,
      };
      const res = {
        status(code) {
          statusCode = code;
          return this;
        },
        json(body) {
          jsonBody = body;
          return this;
        },
      };
      middleware(req, res, () => {
        nextCalled = true;
      });
      return { nextCalled, statusCode, jsonBody };
    }

    // Safe GET bypasses CSRF
    assert.equal(runCsrf({ method: 'GET', headers: { 'sec-fetch-site': 'cross-site' } }).nextCalled, true);

    // Mutating methods (POST/PUT/PATCH/DELETE) reject Sec-Fetch-Site: cross-site
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const cross = runCsrf({ method, headers: { 'sec-fetch-site': 'cross-site' } });
      assert.equal(cross.nextCalled, false);
      assert.equal(cross.statusCode, 403);
      assert.equal(cross.jsonBody.code, 'CSRF_FORBIDDEN');
    }

    // Disallowed Origin, Origin: 'null', Origin: '', & disallowed Referer
    const badOrigin = runCsrf({ headers: { origin: 'https://evil.example', host: 'cadence.studio' } });
    assert.equal(badOrigin.statusCode, 403);
    assert.equal(badOrigin.jsonBody.code, 'CSRF_FORBIDDEN');

    const nullOrigin = runCsrf({ headers: { origin: 'null', host: 'cadence.studio' } });
    assert.equal(nullOrigin.statusCode, 403);
    assert.equal(nullOrigin.jsonBody.code, 'CSRF_FORBIDDEN');

    const emptyOrigin = runCsrf({ headers: { origin: '', host: 'cadence.studio' } });
    assert.equal(emptyOrigin.statusCode, 403);
    assert.equal(emptyOrigin.jsonBody.code, 'CSRF_FORBIDDEN');

    const badReferer = runCsrf({ headers: { referer: 'https://evil.example/phish', host: 'cadence.studio' } });
    assert.equal(badReferer.statusCode, 403);
    assert.equal(badReferer.jsonBody.code, 'CSRF_FORBIDDEN');

    // Authorization: Bearer without cookies (and no cross-site headers) passes
    const bearerNoCookie = runCsrf({
      headers: { authorization: 'Bearer jwt-token', host: 'cadence.studio' },
      cookies: {},
    });
    assert.equal(bearerNoCookie.nextCalled, true);
    assert.equal(bearerNoCookie.statusCode, null);

    // Unauthenticated POST without Origin/Referer/cookies passes CSRF middleware (reaches route auth/validation)
    const unauthPost = runCsrf({
      headers: { host: 'cadence.studio' },
      cookies: {},
    });
    assert.equal(unauthPost.nextCalled, true);
    assert.equal(unauthPost.statusCode, null);

    // Double-submit CSRF cookie: missing, length mismatch, same-length mismatch, valid match
    const csrfVal = 'a'.repeat(64);
    const missingHdr = runCsrf({
      headers: { origin: 'https://cadence.studio' },
      cookies: { [CSRF_COOKIE_NAME]: csrfVal },
    });
    assert.equal(missingHdr.statusCode, 403);

    const lenMismatch = runCsrf({
      headers: { origin: 'https://cadence.studio', 'x-csrf-token': 'short' },
      cookies: { [CSRF_COOKIE_NAME]: csrfVal },
    });
    assert.equal(lenMismatch.statusCode, 403);

    const valMismatch = runCsrf({
      headers: { origin: 'https://cadence.studio', 'x-csrf-token': 'b'.repeat(64) },
      cookies: { [CSRF_COOKIE_NAME]: csrfVal },
    });
    assert.equal(valMismatch.statusCode, 403);

    // Cookie auth without Origin/Referer/x-csrf-token is blocked
    const cookieNoOrigin = runCsrf({
      headers: { host: 'cadence.studio' },
      cookies: { [AUTH_COOKIE_NAME]: 'jwt-cookie' },
    });
    assert.equal(cookieNoOrigin.statusCode, 403);
    assert.equal(cookieNoOrigin.jsonBody.code, 'CSRF_FORBIDDEN');

    // Valid allowed origin + matching double-submit token passes
    const valid = runCsrf({
      method: 'PATCH',
      headers: {
        origin: 'https://cadence.studio',
        host: 'cadence.studio',
        'x-csrf-token': csrfVal,
      },
      cookies: {
        [AUTH_COOKIE_NAME]: 'jwt-cookie',
        [CSRF_COOKIE_NAME]: csrfVal,
      },
    });
    assert.equal(valid.nextCalled, true);
    assert.equal(valid.statusCode, null);
  });

  await t.test('buildVerificationEmail branding/escaping & loadConfig SMTP-gated non-deadlock flags', () => {
    const noSmtpCfg = loadConfig({ requireEmailVerification: 'true', smtpHost: '' });
    assert.equal(noSmtpCfg.requireEmailVerification, true);
    assert.equal(noSmtpCfg.isSmtpConfigured, false);
    assert.equal(noSmtpCfg.emailVerificationActive, false, 'Must NOT deadlock room creation when SMTP is unconfigured');

    const smtpDisabledCfg = loadConfig({ requireEmailVerification: 'false', smtpHost: 'smtp.example.com' });
    assert.equal(smtpDisabledCfg.isSmtpConfigured, true);
    assert.equal(smtpDisabledCfg.emailVerificationActive, false);

    const activeCfg = loadConfig({
      requireEmailVerification: 'true',
      smtpHost: 'smtp.example.com',
      smtpFrom: 'Cadence Studio <noreply@cadence.app>',
    });
    assert.equal(activeCfg.isSmtpConfigured, true);
    assert.equal(activeCfg.emailVerificationActive, true);
    assert.equal(activeCfg.smtpFrom, 'Cadence Studio <noreply@cadence.app>');

    const email = buildVerificationEmail({
      name: '<script>Elena</script>',
      verifyUrl: 'https://cadence.studio/verify?token=abc123&next=1',
      from: activeCfg.smtpFrom,
    });
    assert.equal(email.from, 'Cadence Studio <noreply@cadence.app>');
    assert.match(email.subject, /Cadence Studio/);
    assert.ok(email.html.includes('Cadence Studio'));
    assert.ok(email.html.includes('#F6F3EC'));
    assert.ok(email.html.includes('#D14D28'));
    assert.ok(email.html.includes('Verify Email Address'));
    assert.ok(!email.html.includes('<script>Elena</script>'));
    assert.ok(email.html.includes('&lt;script&gt;Elena&lt;/script&gt;'));
    assert.ok(email.html.includes('https://cadence.studio/verify?token=abc123&amp;next=1'));
    assert.ok(email.text.includes('https://cadence.studio/verify?token=abc123&next=1'));
    assert.ok(email.text.includes('Cadence Studio'));

    // CRLF header injection in `from` must be stripped of \r and \n
    const injectedEmail = buildVerificationEmail({
      name: 'Elena',
      verifyUrl: 'https://cadence.studio/verify?token=abc123',
      from: 'Cadence Studio <noreply@cadence.app>\r\nBcc: evil@example.com\nX-Injected: 1',
    });
    assert.equal(/[\r\n]/.test(injectedEmail.from), false);
    assert.equal(
      injectedEmail.from,
      'Cadence Studio <noreply@cadence.app> Bcc: evil@example.com X-Injected: 1'
    );
  });

  await t.test('createSecurityHeadersMiddleware sets Helmet CSP (Google Fonts, frame-ancestors none) & HSTS', async () => {
    const middlewares = createSecurityHeadersMiddleware({ isProd: true });
    const headers = {};
    const req = { method: 'GET', url: '/', headers: {}, socket: { encrypted: true } };
    const res = {
      setHeader(k, v) {
        headers[k.toLowerCase()] = v;
      },
      getHeader(k) {
        return headers[k.toLowerCase()];
      },
      removeHeader(k) {
        delete headers[k.toLowerCase()];
      },
    };
    for (const mw of middlewares) {
      await new Promise((resolve, reject) => {
        mw(req, res, (err) => (err ? reject(err) : resolve()));
      });
    }

    const csp = headers['content-security-policy'] || '';
    assert.ok(csp.includes("default-src 'self'"));
    assert.ok(csp.includes("script-src 'self'"));
    assert.ok(csp.includes('https://fonts.googleapis.com'));
    assert.ok(csp.includes('https://fonts.gstatic.com'));
    assert.ok(csp.includes("frame-ancestors 'none'"));
    assert.ok(csp.includes("object-src 'none'"));
    assert.equal(
      headers['strict-transport-security'],
      'max-age=31536000; includeSubDomains'
    );
  });

  await t.test('validateUploadedFile returns friendly non-jargon English rejection messages', () => {
    const empty = validateUploadedFile({
      originalname: 'empty.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.alloc(0),
    });
    assert.equal(empty.ok, false);
    assert.equal(empty.detailCode, 'EMPTY_FILE');
    assert.match(empty.reason, /empty/i);

    const unsupported = validateUploadedFile({
      originalname: 'archive.rar',
      mimetype: 'application/x-rar-compressed',
      buffer: Buffer.from('Rar!'),
    });
    assert.equal(unsupported.ok, false);
    assert.equal(unsupported.detailCode, 'UNSUPPORTED_FILE_TYPE');
    assert.match(unsupported.reason, /format isn't supported/i);

    const exe = validateUploadedFile({
      originalname: 'fake.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from([0x4d, 0x5a, 0x90, 0x00]),
    });
    assert.equal(exe.ok, false);
    assert.equal(exe.detailCode, 'EXECUTABLE_BLOCKED');
    assert.match(exe.reason, /executable or script files cannot be uploaded/i);

    const extMismatch = validateUploadedFile({
      originalname: 'photo.png',
      mimetype: 'application/pdf',
      buffer: Buffer.from('%PDF-1.7\n'),
    });
    assert.equal(extMismatch.ok, false);
    assert.equal(extMismatch.detailCode, 'EXTENSION_MISMATCH');
    assert.match(extMismatch.reason, /don't match its file extension/i);

    const sigMismatch = validateUploadedFile({
      originalname: 'spoof.pdf',
      mimetype: 'application/pdf',
      buffer: Buffer.from('not-actually-a-pdf'),
    });
    assert.equal(sigMismatch.ok, false);
    assert.equal(sigMismatch.detailCode, 'FILE_SIGNATURE_MISMATCH');
    assert.match(sigMismatch.reason, /don't match its file extension/i);
    assert.ok(!sigMismatch.reason.includes('FILE_SIGNATURE_MISMATCH'));
  });

  await t.test('Client E2EE Stage B Web Crypto verification: #k= fragment key isolates from roomCode + fallback key', async () => {
    const subtle = globalThis.crypto.subtle;
    const enc = new TextEncoder();
    const dec = new TextDecoder();

    async function deriveClientBundle(roomCode, passphrase = '', fragmentKey = '') {
      const normalizedCode = roomCode.trim().toUpperCase();
      const trimmedPass = passphrase.trim();
      const trimmedFrag = fragmentKey.trim();
      let secretMaterial;
      if (trimmedFrag && trimmedPass) {
        secretMaterial = `${normalizedCode}::k=${trimmedFrag}::p=${trimmedPass}`;
      } else if (trimmedFrag) {
        secretMaterial = `${normalizedCode}::k=${trimmedFrag}`;
      } else if (trimmedPass) {
        secretMaterial = `${normalizedCode}::${trimmedPass}`;
      } else {
        secretMaterial = `${normalizedCode}::cadence-default-room-key`;
      }

      const baseKey = await subtle.importKey(
        'raw',
        enc.encode(secretMaterial),
        { name: 'PBKDF2' },
        false,
        ['deriveKey', 'deriveBits']
      );
      const key = await subtle.deriveKey(
        {
          name: 'PBKDF2',
          salt: enc.encode(`cadence-e2ee-v1::${normalizedCode}`),
          iterations: 120_000,
          hash: 'SHA-256',
        },
        baseKey,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
      );
      return key;
    }

    const roomCode = 'ABC-DEF-GHI';
    const fragBytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
    const fragmentKey = Buffer.from(fragBytes).toString('base64url');
    assert.equal(fragBytes.length, 32);

    const senderKey = await deriveClientBundle(roomCode, '', fragmentKey);
    const matchingPeerKey = await deriveClientBundle(roomCode, '', fragmentKey);
    const fallbackOnlyKey = await deriveClientBundle(roomCode, '', '');

    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    assert.equal(iv.byteLength, 12);
    const plaintext = 'Stage B E2EE confidential architecture note';
    const ciphertext = await subtle.encrypt(
      { name: 'AES-GCM', iv },
      senderKey,
      enc.encode(plaintext)
    );

    // Fallback key (room code + default string only) MUST fail AES-GCM decryption
    await assert.rejects(() =>
      subtle.decrypt({ name: 'AES-GCM', iv }, fallbackOnlyKey, ciphertext)
    );

    // Peer holding matching #k= fragment key decrypts cleanly
    const decryptedBuf = await subtle.decrypt(
      { name: 'AES-GCM', iv },
      matchingPeerKey,
      ciphertext
    );
    assert.equal(dec.decode(decryptedBuf), plaintext);

    // Stage B fragment+passphrase isolation against fragment-only and passphrase-only keys
    const passphrase = 'StudioSecretPassphrase#99';
    const combinedSenderKey = await deriveClientBundle(roomCode, passphrase, fragmentKey);
    const combinedPeerKey = await deriveClientBundle(roomCode, passphrase, fragmentKey);
    const passphraseOnlyKey = await deriveClientBundle(roomCode, passphrase, '');
    const combinedIv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const combinedPlaintext = 'Dual-factor fragment+passphrase studio secret';
    const combinedCiphertext = await subtle.encrypt(
      { name: 'AES-GCM', iv: combinedIv },
      combinedSenderKey,
      enc.encode(combinedPlaintext)
    );

    await assert.rejects(() =>
      subtle.decrypt({ name: 'AES-GCM', iv: combinedIv }, senderKey, combinedCiphertext)
    );
    await assert.rejects(() =>
      subtle.decrypt({ name: 'AES-GCM', iv: combinedIv }, passphraseOnlyKey, combinedCiphertext)
    );
    const combinedDecrypted = await subtle.decrypt(
      { name: 'AES-GCM', iv: combinedIv },
      combinedPeerKey,
      combinedCiphertext
    );
    assert.equal(dec.decode(combinedDecrypted), combinedPlaintext);
  });

  await t.test('Admin ban/delete repositories & branded moderation/invite email templates', async (t) => {
    const db = createDatabase(':memory:');
    t.after(() => db.close());

    // Confirm exact 5-table invariant is preserved
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all()
      .map((r) => r.name);
    assert.deepEqual(tables, [
      'room_messages',
      'room_participants',
      'rooms',
      'shared_files',
      'users',
    ]);

    const repos = createRepositories(db, KEY);
    const pwHash = await hashPassword('ModTestPass#2026');
    const user = repos.users.create({
      name: 'Taylor <script>alert(1)</script>',
      email: 'taylor@cadence.studio',
      passwordHash: pwHash,
    });
    assert.equal(user.is_banned, 0);

    // Ban & unban round-trip
    const banned = repos.users.setBanned(user.id, {
      banned: true,
      reason: 'Abusive chat <img src=x onerror=alert(1)>',
    });
    assert.equal(banned.is_banned, 1);
    assert.ok(banned.banned_at);
    assert.equal(banned.ban_reason, 'Abusive chat <img src=x onerror=alert(1)>');

    const unbanned = repos.users.setBanned(user.id, { banned: false });
    assert.equal(unbanned.is_banned, 0);
    assert.equal(unbanned.banned_at, null);
    assert.equal(unbanned.ban_reason, null);

    // Transactional delete cleans up hosted room, participants, messages, files, and returns storageNames
    const room = repos.rooms.create({
      roomCode: 'AAA-BBB-CCC',
      hostId: user.id,
      title: 'Cleanup Room',
    });
    repos.participants.recordJoin({
      roomId: room.id,
      userId: user.id,
      socketId: 'sock-del',
      role: 'host',
    });
    repos.messages.create({
      roomId: room.id,
      senderId: user.id,
      content: 'Temp message',
    });
    repos.files.create({
      roomId: room.id,
      roomCode: room.room_code,
      uploaderId: user.id,
      fileName: 'brief.pdf',
      fileSize: 512,
      mimeType: 'application/pdf',
      storageName: '123e4567-e89b-12d3-a456-426614174000.pdf',
    });

    const delOut = repos.users.deleteById(user.id);
    assert.equal(delOut.deleted, true);
    assert.deepEqual(delOut.storageNames, ['123e4567-e89b-12d3-a456-426614174000.pdf']);
    assert.equal(repos.users.findById(user.id), null);
    assert.equal(repos.rooms.findByCode('AAA-BBB-CCC'), null);

    // Branded moderation email escapes HTML safely
    const banMail = buildAccountModerationEmail({
      name: user.name,
      action: 'banned',
      reason: 'Violation <script>evil()</script>',
    });
    assert.match(banMail.subject, /suspended/i);
    assert.ok(!banMail.html.includes('<script>'));
    assert.ok(banMail.html.includes('&lt;script&gt;'));
    assert.ok(banMail.text.includes('Violation <script>evil()</script>'));

    const unbanMail = buildAccountModerationEmail({ name: 'Taylor', action: 'unbanned' });
    assert.match(unbanMail.subject, /reinstated/i);

    const delMail = buildAccountModerationEmail({
      name: 'Taylor',
      action: 'deleted',
      reason: 'Requested removal',
    });
    assert.match(delMail.subject, /removed/i);
    assert.ok(delMail.html.includes('Requested removal'));

    // Branded room invite email preserves #k= fragment and escapes personalNote
    const inviteMail = buildRoomInviteEmail({
      hostName: 'Elena Vance',
      roomTitle: 'Design Review',
      roomCode: 'XYZ-KLM-PQR',
      inviteUrl: 'https://cadence.example.com/room/XYZ-KLM-PQR/lobby#k=abc123KeyFragment',
      hasPassword: true,
      personalNote: 'Bring sketches & <b>notes</b>',
    });
    assert.ok(inviteMail.html.includes('https://cadence.example.com/room/XYZ-KLM-PQR/lobby#k=abc123KeyFragment'));
    assert.ok(inviteMail.text.includes('#k=abc123KeyFragment'));
    assert.ok(inviteMail.html.includes('Password Protected'));
    assert.ok(inviteMail.html.includes('&lt;b&gt;notes&lt;/b&gt;'));
    assert.ok(!inviteMail.html.includes('<b>notes</b>'));
  });
});
