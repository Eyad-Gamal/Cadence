import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import { io as createClient } from 'socket.io-client';
import { createAppServer } from '../src/app.js';
import { hashPassword, verifyPassword, encryptMessage, decryptMessage } from '../src/lib/crypto.js';
import { ROOM_TOKEN_TTL_SECONDS } from '../src/lib/tokens.js';

function waitForEvent(socket, eventName, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(eventName, onEvent);
      reject(new Error(`Timed out waiting for socket event "${eventName}"`));
    }, timeoutMs);
    function onEvent(payload) {
      clearTimeout(timer);
      resolve(payload);
    }
    socket.once(eventName, onEvent);
  });
}

function connectSocket(baseUrl, auth) {
  return new Promise((resolve, reject) => {
    const socket = createClient(baseUrl, {
      auth,
      transports: ['websocket'],
      reconnection: false,
      timeout: 4000,
    });
    const onConnect = () => {
      socket.off('connect_error', onError);
      resolve(socket);
    };
    const onError = (err) => {
      socket.off('connect', onConnect);
      socket.close();
      reject(err);
    };
    socket.once('connect', onConnect);
    socket.once('connect_error', onError);
  });
}

test('Cadence Backend & Security Suite', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-test-'));
  const dbPath = path.join(tempRoot, 'cadence-test.db');
  const uploadDir = path.join(tempRoot, 'uploads');

  const server = createAppServer({
    port: 0,
    nodeEnv: 'test',
    dbPath,
    uploadDir,
    publicUrl: '',
    clientOrigin: 'http://localhost:5173,http://localhost:4000',
    adminEmails: 'elena@cadence.studio',
    jwtSecret: 'test-jwt-secret-with-plenty-of-entropy-0123456789abcdef',
    roomTokenSecret: 'test-room-secret-with-plenty-of-entropy-fedcba9876543210',
    messageEncryptionKey: 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90',
    turnUrls: 'turn:turn.cadence.test:3478,turns:turn.cadence.test:5349',
    turnUsername: 'cadence_turn',
    turnCredential: 'turn-secret-token-xyz',
    turnStaticAuthSecret: '',
    cloudflareTurnKeyId: '',
    cloudflareTurnApiToken: '',
    meteredTurnDomain: '',
    meteredTurnApiKey: '',
    requireEmailVerification: false,
    smtpHost: '',
    smtpUser: '',
    smtpPass: '',
  });

  await new Promise((resolve) => server.httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = server.httpServer.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await server.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  async function api(route, options = {}) {
    const res = await fetch(`${baseUrl}${route}`, options);
    const contentType = res.headers.get('content-type') || '';
    const body = contentType.includes('application/json') ? await res.json() : await res.text();
    return { status: res.status, headers: res.headers, body };
  }

  // Shared state across ordered integration subtests
  let hostUser;
  let hostToken;
  let guestUser;
  let guestToken;
  let intruderToken;
  let roomA;
  let hostRoomAToken;
  let guestRoomAToken;
  let roomB;
  let intruderRoomBToken;

  await t.test('1. Crypto primitives: scrypt password hashing & AES-256-GCM encryption', async () => {
    const h1 = await hashPassword('CorrectHorseBatteryStaple!');
    const h2 = await hashPassword('CorrectHorseBatteryStaple!');
    assert.ok(h1.startsWith('scrypt$16384$8$1$'));
    assert.notEqual(h1, h2, 'Each scrypt hash must use a unique 16-byte random salt');
    assert.equal(await verifyPassword('CorrectHorseBatteryStaple!', h1), true);
    assert.equal(await verifyPassword('WrongPassword!', h1), false);

    const enc1 = encryptMessage('Top secret studio transcript', server.config.messageEncryptionKey);
    const enc2 = encryptMessage('Top secret studio transcript', server.config.messageEncryptionKey);
    assert.notEqual(enc1.ivVector, enc2.ivVector, 'Each AES-GCM encryption must use a fresh 12-byte IV');
    assert.equal(Buffer.from(enc1.ivVector, 'hex').length, 12);
    assert.equal(Buffer.from(enc1.authTag, 'hex').length, 16);
    assert.equal(decryptMessage(enc1, server.config.messageEncryptionKey), 'Top secret studio transcript');

    // Tampered authTag must throw
    assert.throws(() =>
      decryptMessage(
        { ...enc1, authTag: '00'.repeat(16) },
        server.config.messageEncryptionKey
      )
    );
  });

  await t.test('2. Health check, security headers, X-Robots-Tag, and CORS allowlist', async () => {
    const res = await api('/api/v1/health', {
      headers: { Origin: 'http://localhost:5173' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'ok');
    assert.ok(res.body.timestamp);

    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.ok(res.headers.get('permissions-policy')?.includes('camera=(self)'));
    assert.ok(res.headers.get('content-security-policy')?.includes("object-src 'none'"));
    assert.equal(res.headers.get('access-control-allow-origin'), 'http://localhost:5173');

    // Disallowed origin must be rejected with 403
    const badOrigin = await api('/api/v1/health', {
      headers: { Origin: 'https://evil-attacker.example' },
    });
    assert.equal(badOrigin.status, 403);
  });

  await t.test('3. Auth register, login, cookie + Bearer /me, logout, and duplicate email guard', async () => {
    const regHost = await api('/api/v1/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Elena Vance',
        email: 'elena@cadence.studio',
        password: 'StudioPassword#2026',
      }),
    });
    assert.equal(regHost.status, 201);
    assert.equal(regHost.body.user.email, 'elena@cadence.studio');
    assert.equal(regHost.body.user.isAdmin, true);
    assert.ok(regHost.body.token);
    const regCookies = regHost.headers.getSetCookie
      ? regHost.headers.getSetCookie()
      : [regHost.headers.get('set-cookie') || ''];
    const authCookieHeader = regCookies.find((c) => c.startsWith('cadence_auth='));
    const csrfCookieHeader = regCookies.find((c) => c.startsWith('cadence_csrf='));
    assert.ok(authCookieHeader, 'cadence_auth cookie must be issued on register');
    assert.ok(authCookieHeader.includes('HttpOnly'));
    assert.ok(authCookieHeader.includes('SameSite=Lax'));
    assert.ok(authCookieHeader.includes('Max-Age=604800'));
    assert.ok(csrfCookieHeader, 'cadence_csrf cookie must be issued on register');
    assert.ok(csrfCookieHeader.includes('SameSite=Lax'));
    assert.ok(!csrfCookieHeader.includes('HttpOnly'));

    hostUser = regHost.body.user;
    hostToken = regHost.body.token;

    // Duplicate email rejected
    const dup = await api('/api/v1/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Duplicate',
        email: 'elena@cadence.studio',
        password: 'StudioPassword#2026',
      }),
    });
    assert.equal(dup.status, 409);

    // Wrong password rejected
    const badLogin = await api('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'elena@cadence.studio', password: 'WrongPassword!' }),
    });
    assert.equal(badLogin.status, 401);

    // Valid login succeeds and issues cadence_auth + cadence_csrf cookies
    const goodLogin = await api('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'elena@cadence.studio', password: 'StudioPassword#2026' }),
    });
    assert.equal(goodLogin.status, 200);
    assert.ok(goodLogin.body.token);
    const loginCookies = goodLogin.headers.getSetCookie
      ? goodLogin.headers.getSetCookie()
      : [goodLogin.headers.get('set-cookie') || ''];
    const loginAuthCookie = loginCookies.find((c) => c.startsWith('cadence_auth='));
    const loginCsrfCookie = loginCookies.find((c) => c.startsWith('cadence_csrf='));
    assert.ok(loginAuthCookie?.includes('HttpOnly'));
    assert.ok(loginAuthCookie?.includes('SameSite=Lax'));
    assert.ok(loginAuthCookie?.includes('Max-Age=604800'));
    assert.ok(loginCsrfCookie?.includes('SameSite=Lax'));

    // /me works via Bearer token
    const meBearer = await api('/api/v1/auth/me', {
      headers: { Authorization: `Bearer ${hostToken}` },
    });
    assert.equal(meBearer.status, 200);
    assert.equal(meBearer.body.user.id, hostUser.id);

    // /me works via httpOnly cadence_auth cookie
    const cookiePair = authCookieHeader.split(';')[0];
    const meCookie = await api('/api/v1/auth/me', {
      headers: { Cookie: cookiePair },
    });
    assert.equal(meCookie.status, 200);
    assert.equal(meCookie.body.user.id, hostUser.id);

    // Register guest and intruder accounts
    const regGuest = await api('/api/v1/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Marcus Cole',
        email: 'marcus@cadence.studio',
        password: 'GuestPassword#2026',
      }),
    });
    assert.equal(regGuest.status, 201);
    assert.equal(regGuest.body.user.isAdmin, false);
    guestUser = regGuest.body.user;
    guestToken = regGuest.body.token;

    const regIntruder = await api('/api/v1/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Other Room Host',
        email: 'other@cadence.studio',
        password: 'OtherPassword#2026',
      }),
    });
    assert.equal(regIntruder.status, 201);
    intruderToken = regIntruder.body.token;

    // Logout clears both cadence_auth and cadence_csrf cookies
    const logoutRes = await api('/api/v1/auth/logout', { method: 'POST' });
    assert.equal(logoutRes.status, 200);
    assert.equal(logoutRes.body.ok, true);
    const logoutCookies = logoutRes.headers.getSetCookie
      ? logoutRes.headers.getSetCookie()
      : [logoutRes.headers.get('set-cookie') || ''];
    assert.ok(logoutCookies.some((c) => c.startsWith('cadence_auth=;')));
    assert.ok(logoutCookies.some((c) => c.startsWith('cadence_csrf=;')));
  });

  await t.test('4. Room create, public metadata, wrong-password rejection, and waiting-room verify', async () => {
    const createA = await api('/api/v1/rooms/create', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${hostToken}`,
      },
      body: JSON.stringify({
        title: 'Design Architecture Critique',
        password: 'RoomSecret#99',
        waitingRoomEnabled: true,
        whiteboardLocked: false,
      }),
    });
    assert.equal(createA.status, 201);
    assert.match(createA.body.room.roomCode, /^[A-Z]{3}-[A-Z]{3}-[A-Z]{3}$/);
    assert.equal(createA.body.room.hasPassword, true);
    assert.equal(createA.body.room.waitingRoomEnabled, true);
    assert.ok(createA.body.roomToken);
    roomA = createA.body.room;
    hostRoomAToken = createA.body.roomToken;

    // Public room metadata exposes no password hash
    const pub = await api(`/api/v1/rooms/${roomA.roomCode}`);
    assert.equal(pub.status, 200);
    assert.equal(pub.body.room.hasPassword, true);
    assert.equal(pub.body.room.hostName, 'Elena Vance');
    assert.equal(pub.body.room.password_hash, undefined);

    // Wrong password returns 403
    const wrongPw = await api(`/api/v1/rooms/${roomA.roomCode}/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${guestToken}`,
      },
      body: JSON.stringify({ password: 'incorrect' }),
    });
    assert.equal(wrongPw.status, 403);

    // Correct password succeeds with waitingApproval: true
    const goodPw = await api(`/api/v1/rooms/${roomA.roomCode}/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${guestToken}`,
      },
      body: JSON.stringify({ password: 'RoomSecret#99' }),
    });
    assert.equal(goodPw.status, 200);
    assert.equal(goodPw.body.verified, true);
    assert.equal(goodPw.body.role, 'participant');
    assert.equal(goodPw.body.waitingApproval, true);
    assert.ok(goodPw.body.roomToken);
    guestRoomAToken = goodPw.body.roomToken;

    // Unadmitted guest cannot access room history yet
    const blockedHistory = await api(`/api/v1/rooms/${roomA.roomCode}/history`, {
      headers: {
        Authorization: `Bearer ${guestToken}`,
        'x-room-token': guestRoomAToken,
      },
    });
    assert.equal(blockedHistory.status, 403);

    // Create separate Room B for cross-room WebRTC isolation test
    const createB = await api('/api/v1/rooms/create', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${intruderToken}`,
      },
      body: JSON.stringify({ title: 'Isolated Room B' }),
    });
    assert.equal(createB.status, 201);
    roomB = createB.body.room;
    intruderRoomBToken = createB.body.roomToken;
  });

  await t.test('5. Socket.io handshake auth, waiting room admission, WebRTC isolation, whiteboard lock, AES-GCM DB encryption, and host controls', async () => {
    // Missing roomToken must fail handshake
    await assert.rejects(
      () => connectSocket(baseUrl, { token: hostToken }),
      /UNAUTHORIZED/
    );

    const hostSocket = await connectSocket(baseUrl, {
      token: hostToken,
      roomToken: hostRoomAToken,
    });
    const guestSocket = await connectSocket(baseUrl, {
      token: guestToken,
      roomToken: guestRoomAToken,
    });
    const roomBSocket = await connectSocket(baseUrl, {
      token: intruderToken,
      roomToken: intruderRoomBToken,
    });

    t.after(() => {
      hostSocket.close();
      guestSocket.close();
      roomBSocket.close();
    });

    // Host joins Room A with cameraStreamId
    const hostJoinedP = waitForEvent(hostSocket, 'room-joined');
    hostSocket.emit('join-room', {
      roomCode: roomA.roomCode,
      mediaState: {
        audioEnabled: true,
        videoEnabled: true,
        screenSharing: false,
        cameraStreamId: 'host-cam-stream-1',
        screenStreamId: null,
      },
    });
    const hostJoined = await hostJoinedP;
    assert.equal(hostJoined.self.role, 'host');
    assert.equal(hostJoined.self.cameraStreamId, 'host-cam-stream-1');
    assert.equal(hostJoined.self.screenStreamId, null);
    assert.equal(hostJoined.peers.length, 0);

    // Room B host joins Room B
    const bJoinedP = waitForEvent(roomBSocket, 'room-joined');
    roomBSocket.emit('join-room', { roomCode: roomB.roomCode });
    await bJoinedP;

    // Guest tries to join Room A -> placed in waiting room, host gets waiting-list-updated
    const waitingP = waitForEvent(guestSocket, 'waiting-for-host');
    const waitingListP = waitForEvent(hostSocket, 'waiting-list-updated');
    guestSocket.emit('join-room', {
      roomCode: roomA.roomCode,
      mediaState: {
        audioEnabled: true,
        videoEnabled: false,
        screenSharing: false,
        cameraStreamId: 'guest-cam-stream-1',
        screenStreamId: null,
      },
    });
    await waitingP;
    const { waitingList } = await waitingListP;
    assert.equal(waitingList.length, 1);
    assert.equal(waitingList[0].socketId, guestSocket.id);

    // Host admits guest
    const admittedP = waitForEvent(guestSocket, 'host-admitted');
    const guestJoinedP = waitForEvent(guestSocket, 'room-joined');
    const hostSawGuestP = waitForEvent(hostSocket, 'user-connected');
    hostSocket.emit('host-admit-participant', { targetSocketId: guestSocket.id });

    const admittedPayload = await admittedP;
    assert.ok(admittedPayload.roomToken);
    guestRoomAToken = admittedPayload.roomToken;
    const guestJoined = await guestJoinedP;
    assert.equal(guestJoined.peers.length, 1);
    assert.equal(guestJoined.peers[0].socketId, hostSocket.id);
    assert.equal(guestJoined.peers[0].cameraStreamId, 'host-cam-stream-1');
    assert.equal(guestJoined.self.cameraStreamId, 'guest-cam-stream-1');
    const { peer: connectedPeer } = await hostSawGuestP;
    assert.equal(connectedPeer.socketId, guestSocket.id);
    assert.equal(connectedPeer.cameraStreamId, 'guest-cam-stream-1');

    // Valid same-room WebRTC offer + answer succeeds
    const offerReceivedP = waitForEvent(hostSocket, 'webrtc-offer');
    guestSocket.emit('webrtc-offer', {
      targetSocketId: hostSocket.id,
      sdp: { type: 'offer', sdp: 'v=0\r\no=- 12345 2 IN IP4 127.0.0.1\r\n' },
    });
    const offerReceived = await offerReceivedP;
    assert.equal(offerReceived.fromSocketId, guestSocket.id);
    assert.equal(offerReceived.fromUser.cameraStreamId, 'guest-cam-stream-1');

    const answerReceivedP = waitForEvent(guestSocket, 'webrtc-answer');
    hostSocket.emit('webrtc-answer', {
      targetSocketId: guestSocket.id,
      sdp: { type: 'answer', sdp: 'v=0\r\no=- 67890 2 IN IP4 127.0.0.1\r\n' },
    });
    const answerReceived = await answerReceivedP;
    assert.equal(answerReceived.fromSocketId, hostSocket.id);

    // Simultaneous Camera + Screen Share stream IDs broadcast + mid-call renegotiation
    const shareStartP = waitForEvent(guestSocket, 'peer-media-state');
    hostSocket.emit('toggle-media-state', {
      audioEnabled: true,
      videoEnabled: true,
      screenSharing: true,
      cameraStreamId: 'host-cam-stream-1',
      screenStreamId: 'host-screen-stream-2',
    });
    const shareStart = await shareStartP;
    assert.equal(shareStart.socketId, hostSocket.id);
    assert.equal(shareStart.screenSharing, true);
    assert.equal(shareStart.cameraStreamId, 'host-cam-stream-1');
    assert.equal(shareStart.screenStreamId, 'host-screen-stream-2');

    // Mid-call renegotiation offer/answer (addTrack for concurrent screen share)
    const renegOfferP = waitForEvent(guestSocket, 'webrtc-offer');
    hostSocket.emit('webrtc-offer', {
      targetSocketId: guestSocket.id,
      sdp: { type: 'offer', sdp: 'v=0\r\no=- 12345 3 IN IP4 127.0.0.1\r\nm=video 9\r\nm=video 9\r\n' },
    });
    const renegOffer = await renegOfferP;
    assert.equal(renegOffer.fromSocketId, hostSocket.id);
    assert.equal(renegOffer.fromUser.cameraStreamId, 'host-cam-stream-1');
    assert.equal(renegOffer.fromUser.screenStreamId, 'host-screen-stream-2');

    const renegAnswerP = waitForEvent(hostSocket, 'webrtc-answer');
    guestSocket.emit('webrtc-answer', {
      targetSocketId: hostSocket.id,
      sdp: { type: 'answer', sdp: 'v=0\r\no=- 67890 3 IN IP4 127.0.0.1\r\n' },
    });
    const renegAnswer = await renegAnswerP;
    assert.equal(renegAnswer.fromSocketId, guestSocket.id);

    // Stop screen share clears screenStreamId while preserving cameraStreamId + second renegotiation
    const shareStopP = waitForEvent(guestSocket, 'peer-media-state');
    hostSocket.emit('toggle-media-state', {
      audioEnabled: true,
      videoEnabled: true,
      screenSharing: false,
      cameraStreamId: 'host-cam-stream-1',
      screenStreamId: null,
    });
    const shareStop = await shareStopP;
    assert.equal(shareStop.screenSharing, false);
    assert.equal(shareStop.cameraStreamId, 'host-cam-stream-1');
    assert.equal(shareStop.screenStreamId, null);

    const renegStopOfferP = waitForEvent(guestSocket, 'webrtc-offer');
    hostSocket.emit('webrtc-offer', {
      targetSocketId: guestSocket.id,
      sdp: { type: 'offer', sdp: 'v=0\r\no=- 12345 4 IN IP4 127.0.0.1\r\n' },
    });
    const renegStopOffer = await renegStopOfferP;
    assert.equal(renegStopOffer.fromUser.cameraStreamId, 'host-cam-stream-1');
    assert.equal(renegStopOffer.fromUser.screenStreamId, null);

    // Cross-room WebRTC offer (Room B socket targeting Room A host) MUST be blocked!
    let crossRoomLeaked = false;
    hostSocket.once('webrtc-offer', () => {
      crossRoomLeaked = true;
    });
    const crossRoomErrP = waitForEvent(roomBSocket, 'room-error');
    roomBSocket.emit('webrtc-offer', {
      targetSocketId: hostSocket.id,
      sdp: { type: 'offer', sdp: 'v=0\r\nevil-cross-room-offer' },
    });
    const crossRoomErr = await crossRoomErrP;
    assert.equal(crossRoomErr.code, 'FORBIDDEN_PEER');
    assert.equal(crossRoomLeaked, false);

    // Non-host attempting host control MUST be rejected
    const forbiddenHostErrP = waitForEvent(guestSocket, 'room-error');
    guestSocket.emit('host-toggle-whiteboard', { locked: true });
    const forbiddenHostErr = await forbiddenHostErrP;
    assert.equal(forbiddenHostErr.code, 'FORBIDDEN_HOST_ACTION');

    // Host locks whiteboard -> guest draw is blocked, host draw still allowed
    const lockChangedP = waitForEvent(guestSocket, 'whiteboard-lock-changed');
    hostSocket.emit('host-toggle-whiteboard', { locked: true });
    const lockPayload = await lockChangedP;
    assert.equal(lockPayload.locked, true);

    const wbErrP = waitForEvent(guestSocket, 'room-error');
    guestSocket.emit('whiteboard-draw', {
      x0: 0.1,
      y0: 0.1,
      x1: 0.2,
      y1: 0.2,
      color: '#D14D28',
      size: 4,
      tool: 'pen',
      strokeId: 'stroke-guest-blocked',
    });
    const wbErr = await wbErrP;
    assert.equal(wbErr.code, 'WHITEBOARD_LOCKED');

    const hostDrawReceivedP = waitForEvent(guestSocket, 'whiteboard-draw');
    hostSocket.emit('whiteboard-draw', {
      x0: 0.1,
      y0: 0.2,
      x1: 0.5,
      y1: 0.6,
      color: '#1C1917',
      size: 3,
      tool: 'pen',
      strokeId: 'stroke-host-ok',
    });
    const hostDraw = await hostDrawReceivedP;
    assert.equal(hostDraw.strokeId, 'stroke-host-ok');

    // Host mutes guest -> guest receives host-muted-you
    const mutedP = waitForEvent(guestSocket, 'host-muted-you');
    hostSocket.emit('host-mute-participant', { targetSocketId: guestSocket.id });
    const muted = await mutedP;
    assert.equal(muted.byName, 'Elena Vance');

    // Encrypted chat message: stored in DB as AES-256-GCM ciphertext, never plaintext!
    const secretText = 'Quarterly roadmap budget is $4.2M — confidential';
    const chatP = waitForEvent(hostSocket, 'chat-message');
    guestSocket.emit('chat-message', { content: secretText, e2eeClient: false });
    const chatMsg = await chatP;
    assert.equal(chatMsg.content, secretText);

    // Inspect raw SQLite database row directly
    const rawRow = server.db
      .prepare('SELECT encrypted_content, iv_vector, auth_tag, e2ee_client FROM room_messages WHERE id = ?')
      .get(Number(chatMsg.id));
    assert.ok(rawRow);
    assert.ok(!rawRow.encrypted_content.includes(secretText), 'Plaintext must NEVER appear in room_messages');
    assert.equal(Buffer.from(rawRow.iv_vector, 'hex').length, 12);
    assert.equal(Buffer.from(rawRow.auth_tag, 'hex').length, 16);

    // History endpoint decrypts accurately for admitted guest
    const historyRes = await api(`/api/v1/rooms/${roomA.roomCode}/history`, {
      headers: {
        Authorization: `Bearer ${guestToken}`,
        'x-room-token': guestRoomAToken,
      },
    });
    assert.equal(historyRes.status, 200);
    assert.equal(historyRes.body.messages.length, 1);
    assert.equal(historyRes.body.messages[0].content, secretText);
    assert.equal(historyRes.body.whiteboardLocked, true);
  });

  await t.test('5b. Discord-style Host moderation: disable camera, Server Mute/Camera Lock, bypass clamping, rejoin persistence, and Mute All', async () => {
    const hostSocket = await connectSocket(baseUrl, {
      token: hostToken,
      roomToken: hostRoomAToken,
    });
    let guestSocket = await connectSocket(baseUrl, {
      token: guestToken,
      roomToken: guestRoomAToken,
    });

    t.after(() => {
      hostSocket.close();
      guestSocket.close();
    });

    const hostJoinedP = waitForEvent(hostSocket, 'room-joined');
    hostSocket.emit('join-room', {
      roomCode: roomA.roomCode,
      mediaState: { audioEnabled: true, videoEnabled: true, screenSharing: false },
    });
    await hostJoinedP;

    const guestJoinedP = waitForEvent(guestSocket, 'room-joined');
    guestSocket.emit('join-room', {
      roomCode: roomA.roomCode,
      mediaState: { audioEnabled: true, videoEnabled: true, screenSharing: false },
    });
    const guestJoined = await guestJoinedP;
    assert.equal(guestJoined.self.serverMuted, false);
    assert.equal(guestJoined.self.serverCameraDisabled, false);

    // Non-host RBAC checks for every new moderation event
    for (const [evt, payload] of [
      ['host-disable-camera', { targetSocketId: hostSocket.id }],
      ['host-set-server-mute', { targetSocketId: hostSocket.id, muted: true }],
      ['host-set-server-camera', { targetSocketId: hostSocket.id, disabled: true }],
      ['host-mute-all', {}],
    ]) {
      const errP = waitForEvent(guestSocket, 'room-error');
      guestSocket.emit(evt, payload);
      const err = await errP;
      assert.equal(err.code, 'FORBIDDEN_HOST_ACTION', `Non-host must be blocked from ${evt}`);
    }

    // Soft host-disable-camera forces videoEnabled=false
    const camDisabledYouP = waitForEvent(guestSocket, 'host-camera-disabled-you');
    const camStateP = waitForEvent(hostSocket, 'peer-media-state');
    hostSocket.emit('host-disable-camera', { targetSocketId: guestSocket.id });
    const camDisabledYou = await camDisabledYouP;
    const camState = await camStateP;
    assert.equal(camDisabledYou.byName, 'Elena Vance');
    assert.equal(camState.videoEnabled, false);
    assert.equal(camState.serverCameraDisabled, false);

    // Persistent Server Mute + authoritative clamp on bypass attempt
    const srvMuteChangedP = waitForEvent(guestSocket, 'host-server-mute-changed');
    const srvMuteStateP = waitForEvent(hostSocket, 'peer-media-state');
    hostSocket.emit('host-set-server-mute', { targetSocketId: guestSocket.id, muted: true });
    const srvMuteChanged = await srvMuteChangedP;
    const srvMuteState = await srvMuteStateP;
    assert.equal(srvMuteChanged.muted, true);
    assert.equal(srvMuteState.serverMuted, true);
    assert.equal(srvMuteState.audioEnabled, false);

    const bypassMuteErrP = waitForEvent(guestSocket, 'room-error');
    const clampedMuteBroadcastP = waitForEvent(hostSocket, 'peer-media-state');
    guestSocket.emit('toggle-media-state', {
      audioEnabled: true,
      videoEnabled: false,
      screenSharing: false,
    });
    const bypassMuteErr = await bypassMuteErrP;
    const clampedMuteBroadcast = await clampedMuteBroadcastP;
    assert.equal(bypassMuteErr.code, 'SERVER_MUTED');
    assert.equal(clampedMuteBroadcast.audioEnabled, false);
    assert.equal(clampedMuteBroadcast.serverMuted, true);

    // Persistent Server Camera Lock + authoritative clamp on bypass attempt
    const srvCamChangedP = waitForEvent(guestSocket, 'host-server-camera-changed');
    const srvCamStateP = waitForEvent(hostSocket, 'peer-media-state');
    hostSocket.emit('host-set-server-camera', { targetSocketId: guestSocket.id, disabled: true });
    const srvCamChanged = await srvCamChangedP;
    const srvCamState = await srvCamStateP;
    assert.equal(srvCamChanged.disabled, true);
    assert.equal(srvCamState.serverCameraDisabled, true);
    assert.equal(srvCamState.videoEnabled, false);

    const bypassCamErrP = waitForEvent(guestSocket, 'room-error');
    const clampedCamBroadcastP = waitForEvent(hostSocket, 'peer-media-state');
    guestSocket.emit('toggle-media-state', {
      audioEnabled: false,
      videoEnabled: true,
      screenSharing: false,
    });
    const bypassCamErr = await bypassCamErrP;
    const clampedCamBroadcast = await clampedCamBroadcastP;
    assert.equal(bypassCamErr.code, 'SERVER_CAMERA_DISABLED');
    assert.equal(clampedCamBroadcast.videoEnabled, false);
    assert.equal(clampedCamBroadcast.serverCameraDisabled, true);

    // Disconnect & rejoin by same userId MUST preserve Server Mute & Camera Lock!
    const guestDisconnectedP = waitForEvent(hostSocket, 'user-disconnected');
    guestSocket.close();
    await guestDisconnectedP;

    guestSocket = await connectSocket(baseUrl, {
      token: guestToken,
      roomToken: guestRoomAToken,
    });
    const rejoinedP = waitForEvent(guestSocket, 'room-joined');
    const hostSawRejoinP = waitForEvent(hostSocket, 'user-connected');
    guestSocket.emit('join-room', {
      roomCode: roomA.roomCode,
      mediaState: { audioEnabled: true, videoEnabled: true, screenSharing: false },
    });
    const rejoined = await rejoinedP;
    const { peer: rejoinedPeerForHost } = await hostSawRejoinP;
    assert.equal(rejoined.self.serverMuted, true);
    assert.equal(rejoined.self.serverCameraDisabled, true);
    assert.equal(rejoined.self.audioEnabled, false);
    assert.equal(rejoined.self.videoEnabled, false);
    assert.equal(rejoinedPeerForHost.serverMuted, true);
    assert.equal(rejoinedPeerForHost.serverCameraDisabled, true);

    // Host unlocks both -> guest can re-enable audio -> host-mute-all soft-mutes guest only
    const unmuteP = waitForEvent(guestSocket, 'host-server-mute-changed');
    hostSocket.emit('host-set-server-mute', { targetSocketId: guestSocket.id, muted: false });
    assert.equal((await unmuteP).muted, false);

    const uncamP = waitForEvent(guestSocket, 'host-server-camera-changed');
    hostSocket.emit('host-set-server-camera', { targetSocketId: guestSocket.id, disabled: false });
    assert.equal((await uncamP).disabled, false);

    const guestUnmutedStateP = waitForEvent(hostSocket, 'peer-media-state');
    guestSocket.emit('toggle-media-state', {
      audioEnabled: true,
      videoEnabled: true,
      screenSharing: false,
    });
    const guestUnmutedState = await guestUnmutedStateP;
    assert.equal(guestUnmutedState.audioEnabled, true);
    assert.equal(guestUnmutedState.videoEnabled, true);

    let hostWasMuted = false;
    hostSocket.once('host-muted-you', () => {
      hostWasMuted = true;
    });
    const muteAllGuestP = waitForEvent(guestSocket, 'host-muted-you');
    const muteAllStateP = waitForEvent(hostSocket, 'peer-media-state');
    hostSocket.emit('host-mute-all', {});
    const muteAllGuest = await muteAllGuestP;
    const muteAllState = await muteAllStateP;
    assert.equal(muteAllGuest.byName, 'Elena Vance');
    assert.equal(muteAllState.audioEnabled, false);
    assert.equal(hostWasMuted, false);
  });

  await t.test('6. File upload security: magic-byte verification, spoofing rejection, and authenticated attachment download', async () => {
    // 6a. Valid PDF upload succeeds
    const validPdf = Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n');
    const pdfForm = new FormData();
    pdfForm.append('file', new Blob([validPdf], { type: 'application/pdf' }), '../evil/../../spec.pdf');

    const pdfUpload = await fetch(`${baseUrl}/api/v1/rooms/${roomA.roomCode}/upload`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${hostToken}`,
        'x-room-token': hostRoomAToken,
      },
      body: pdfForm,
    });
    assert.equal(pdfUpload.status, 201);
    const pdfJson = await pdfUpload.json();
    assert.equal(pdfJson.file.fileName, 'spec.pdf', 'Path traversal segments must be stripped from display name');
    assert.equal(pdfJson.file.mimeType, 'application/pdf');
    assert.match(pdfJson.file.fileUrl, new RegExp(`^/api/v1/rooms/${roomA.roomCode}/files/\\d+$`));

    // 6b. Valid PNG upload succeeds
    const validPng = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    const pngForm = new FormData();
    pngForm.append('file', new Blob([validPng], { type: 'image/png' }), 'diagram.png');
    const pngUpload = await fetch(`${baseUrl}/api/v1/rooms/${roomA.roomCode}/upload`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${hostToken}`,
        'x-room-token': hostRoomAToken,
      },
      body: pngForm,
    });
    assert.equal(pngUpload.status, 201);

    // 6c. Spoofed Windows PE executable (.exe renamed to .pdf with application/pdf MIME) MUST be rejected!
    const fakeExeAsPdf = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]); // MZ header
    const exeForm = new FormData();
    exeForm.append('file', new Blob([fakeExeAsPdf], { type: 'application/pdf' }), 'malware.pdf');
    const exeUpload = await fetch(`${baseUrl}/api/v1/rooms/${roomA.roomCode}/upload`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${hostToken}`,
        'x-room-token': hostRoomAToken,
      },
      body: exeForm,
    });
    assert.equal(exeUpload.status, 400);
    const exeJson = await exeUpload.json();
    assert.equal(exeJson.code, 'INVALID_FILE_TYPE');

    // 6d. Spoofed HTML/XSS payload disguised as .txt MUST be rejected!
    const htmlAsTxt = Buffer.from('<!DOCTYPE html><html><script>alert(1)</script></html>');
    const htmlForm = new FormData();
    htmlForm.append('file', new Blob([htmlAsTxt], { type: 'text/plain' }), 'notes.txt');
    const htmlUpload = await fetch(`${baseUrl}/api/v1/rooms/${roomA.roomCode}/upload`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${hostToken}`,
        'x-room-token': hostRoomAToken,
      },
      body: htmlForm,
    });
    assert.equal(htmlUpload.status, 400);

    // 6e. Unauthenticated, query-only roomToken, or cross-room download MUST fail
    const unauthDownload = await fetch(`${baseUrl}${pdfJson.file.fileUrl}`);
    assert.equal(unauthDownload.status, 401);

    const queryOnlyDownload = await fetch(
      `${baseUrl}${pdfJson.file.fileUrl}?roomToken=${encodeURIComponent(hostRoomAToken)}`,
      { headers: { Authorization: `Bearer ${hostToken}` } }
    );
    assert.equal(queryOnlyDownload.status, 403);
    const queryOnlyJson = await queryOnlyDownload.json();
    assert.equal(queryOnlyJson.code, 'ROOM_TOKEN_REQUIRED');

    const wrongRoomDownload = await fetch(`${baseUrl}${pdfJson.file.fileUrl}`, {
      headers: {
        Authorization: `Bearer ${intruderToken}`,
        'x-room-token': intruderRoomBToken,
      },
    });
    assert.equal(wrongRoomDownload.status, 403);

    // 6f. Authenticated same-room download via x-room-token header succeeds with Content-Disposition: attachment + nosniff
    const goodDownload = await fetch(`${baseUrl}${pdfJson.file.fileUrl}`, {
      headers: {
        Authorization: `Bearer ${hostToken}`,
        'x-room-token': hostRoomAToken,
      },
    });
    assert.equal(goodDownload.status, 200);
    assert.ok(goodDownload.headers.get('content-disposition')?.startsWith('attachment;'));
    assert.equal(goodDownload.headers.get('x-content-type-options'), 'nosniff');
    const downloadedBuf = Buffer.from(await goodDownload.arrayBuffer());
    assert.deepEqual(downloadedBuf, validPdf);
  });

  await t.test('6b. Authenticated ICE/TURN server endpoint enforces auth + scoped room token', async () => {
    // No auth token -> 401
    const unauth = await api(`/api/v1/rooms/${roomA.roomCode}/ice-servers`);
    assert.equal(unauth.status, 401);

    // Auth without room token -> 403
    const noRoomTok = await api(`/api/v1/rooms/${roomA.roomCode}/ice-servers`, {
      headers: { Authorization: `Bearer ${hostToken}` },
    });
    assert.equal(noRoomTok.status, 403);

    // Mismatched room token (Room B token for Room A) -> 403
    const wrongRoomTok = await api(`/api/v1/rooms/${roomA.roomCode}/ice-servers`, {
      headers: {
        Authorization: `Bearer ${intruderToken}`,
        'x-room-token': intruderRoomBToken,
      },
    });
    assert.equal(wrongRoomTok.status, 403);

    // Valid auth + scoped room token -> 200 with STUN + configured TURN credentials
    const okIce = await api(`/api/v1/rooms/${roomA.roomCode}/ice-servers`, {
      headers: {
        Authorization: `Bearer ${hostToken}`,
        'x-room-token': hostRoomAToken,
      },
    });
    assert.equal(okIce.status, 200);
    assert.equal(okIce.headers.get('cache-control'), 'private, no-store');
    assert.ok(Array.isArray(okIce.body.iceServers));
    assert.equal(okIce.body.iceServers.length, 2);
    assert.ok(okIce.body.iceServers[0].urls.includes('stun:stun.l.google.com:19302'));
    assert.deepEqual(okIce.body.iceServers[1], {
      urls: ['turn:turn.cadence.test:3478', 'turns:turn.cadence.test:5349'],
      username: 'cadence_turn',
      credential: 'turn-secret-token-xyz',
    });
  });

  await t.test('7. Host-only REST end meeting marks room inactive', async () => {
    // Non-host cannot end room
    const guestEnd = await api(`/api/v1/rooms/${roomA.roomCode}/end`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${guestToken}` },
    });
    assert.equal(guestEnd.status, 403);

    // Host ends room
    const hostEnd = await api(`/api/v1/rooms/${roomA.roomCode}/end`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${hostToken}` },
    });
    assert.equal(hostEnd.status, 200);
    assert.equal(hostEnd.body.ok, true);

    const pubAfter = await api(`/api/v1/rooms/${roomA.roomCode}`);
    assert.equal(pubAfter.status, 200);
    assert.equal(pubAfter.body.room.isActive, false);
  });

  await t.test('8. Owner Operations & Telemetry Console (/api/v1/admin/*): strict allowlist, zero-knowledge DB audit, and force-end', async () => {
    // Non-admin user MUST receive 403 across all admin endpoints
    for (const [method, endpoint] of [
      ['GET', '/api/v1/admin/overview'],
      ['GET', '/api/v1/admin/users'],
      ['GET', '/api/v1/admin/rooms'],
      ['GET', '/api/v1/admin/database'],
      ['POST', `/api/v1/admin/rooms/${roomB.roomCode}/force-end`],
    ]) {
      const denied = await api(endpoint, {
        method,
        headers: { Authorization: `Bearer ${guestToken}` },
      });
      assert.equal(denied.status, 403, `Non-admin must get 403 on ${method} ${endpoint}`);
      assert.equal(denied.headers.get('cache-control'), 'private, no-store');
      assert.equal(denied.headers.get('x-robots-tag'), 'noindex, nofollow');
    }

    // Admin gets 200 on /overview with complete telemetry & live stats
    const overview = await api('/api/v1/admin/overview', {
      headers: { Authorization: `Bearer ${hostToken}` },
    });
    assert.equal(overview.status, 200);
    assert.equal(overview.headers.get('cache-control'), 'private, no-store');
    assert.equal(overview.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.ok(overview.body.generatedAt);
    assert.equal(overview.body.counts.users, 3);
    assert.equal(overview.body.counts.rooms, 2);
    assert.equal(overview.body.counts.messages, 1);
    assert.equal(overview.body.counts.files, 2);
    assert.equal(overview.body.traffic.series60m.length, 60);
    assert.equal(overview.body.traffic.series24h.length, 24);
    assert.equal(overview.body.growth.days14.length, 14);
    assert.ok(overview.body.traffic.totalRequests > 0);
    assert.ok(overview.body.traffic.totalSocketEvents > 0);
    assert.ok(overview.body.securityEvents.length > 0);

    // Admin /users NEVER returns password_hash
    const usersRes = await api('/api/v1/admin/users?search=elena&limit=10', {
      headers: { Authorization: `Bearer ${hostToken}` },
    });
    assert.equal(usersRes.status, 200);
    assert.equal(usersRes.body.total, 1);
    assert.equal(usersRes.body.users[0].email, 'elena@cadence.studio');
    assert.equal(usersRes.body.users[0].isAdmin, true);
    assert.equal(usersRes.body.users[0].roomsHosted, 1);
    assert.equal(usersRes.body.users[0].filesUploaded, 2);
    assert.equal(JSON.stringify(usersRes.body).includes('password_hash'), false);
    assert.equal(JSON.stringify(usersRes.body).includes('scrypt$'), false);

    // Admin /rooms lists active & ended rooms cleanly
    const roomsRes = await api('/api/v1/admin/rooms?status=all', {
      headers: { Authorization: `Bearer ${hostToken}` },
    });
    assert.equal(roomsRes.status, 200);
    assert.equal(roomsRes.body.total, 2);

    // Admin /database is strictly zero-knowledge (ZERO plaintext chat content!)
    const dbRes = await api('/api/v1/admin/database', {
      headers: { Authorization: `Bearer ${hostToken}` },
    });
    assert.equal(dbRes.status, 200);
    assert.equal(dbRes.body.tables.length, 5);
    assert.equal(dbRes.body.encryptedMessagesAudit.length, 1);
    assert.equal(dbRes.body.encryptedMessagesAudit[0].hasIv, true);
    assert.equal(dbRes.body.encryptedMessagesAudit[0].hasAuthTag, true);
    assert.ok(dbRes.body.encryptedMessagesAudit[0].cipherBytes > 0);
    assert.equal(
      JSON.stringify(dbRes.body).includes('Quarterly roadmap budget'),
      false,
      'Admin database audit must NEVER decrypt or leak plaintext chat content'
    );
    assert.equal(JSON.stringify(dbRes.body).includes('storage_name'), false);

    // Admin force-end closes live Room B and notifies connected socket
    const roomBSocket = await connectSocket(baseUrl, {
      token: intruderToken,
      roomToken: intruderRoomBToken,
    });
    t.after(() => roomBSocket.close());
    const joinedBP = waitForEvent(roomBSocket, 'room-joined');
    roomBSocket.emit('join-room', { roomCode: roomB.roomCode });
    await joinedBP;

    const endedEvtP = waitForEvent(roomBSocket, 'meeting-ended');
    const forceEndRes = await api(`/api/v1/admin/rooms/${roomB.roomCode}/force-end`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${hostToken}` },
    });
    assert.equal(forceEndRes.status, 200);
    assert.equal(forceEndRes.body.ok, true);
    assert.equal(forceEndRes.body.roomCode, roomB.roomCode);

    const endedEvt = await endedEvtP;
    assert.equal(endedEvt.byName, 'Studio Administrator');

    const roomBPub = await api(`/api/v1/rooms/${roomB.roomCode}`);
    assert.equal(roomBPub.status, 200);
    assert.equal(roomBPub.body.room.isActive, false);
  });
});

async function startIsolatedServer(t, overrides = {}) {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-m4-'));
  const server = createAppServer({
    port: 0,
    nodeEnv: 'test',
    dbPath: path.join(tempRoot, 'cadence.db'),
    uploadDir: path.join(tempRoot, 'uploads'),
    publicUrl: '',
    clientOrigin: 'http://localhost:5173,http://localhost:4000',
    adminEmails: '',
    jwtSecret: '8f3a9c1e5b7d20468f3a9c1e5b7d2046a1b2c3d4e5f60718293a4b5c6d7e8f90',
    roomTokenSecret: '1d4e7f9a2c5b80361d4e7f9a2c5b8036f0e1d2c3b4a5968778695a4b3c2d1e0f',
    messageEncryptionKey: '9c2e5a8b1d4f70369c2e5a8b1d4f70360a1b2c3d4e5f60718293a4b5c6d7e8f9',
    turnUrls: '',
    turnUsername: '',
    turnCredential: '',
    turnStaticAuthSecret: '',
    cloudflareTurnKeyId: '',
    cloudflareTurnApiToken: '',
    meteredTurnDomain: '',
    meteredTurnApiKey: '',
    requireEmailVerification: false,
    smtpHost: '',
    smtpUser: '',
    smtpPass: '',
    ...overrides,
  });

  await new Promise((resolve) => server.httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = server.httpServer.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await server.close();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  async function api(route, options = {}) {
    const res = await fetch(`${baseUrl}${route}`, options);
    const contentType = res.headers.get('content-type') || '';
    const body = contentType.includes('application/json') ? await res.json() : await res.text();
    return { status: res.status, headers: res.headers, body };
  }

  return { server, baseUrl, api };
}

test('Cadence M4 Hardening Suite (Isolated Server Integration Tests)', async (t) => {
  await t.test('9. CSRF protection on state-changing requests (POST, PUT, PATCH, DELETE)', async (t) => {
    const { api } = await startIsolatedServer(t);

    const reg = await api('/api/v1/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'CSRF Tester',
        email: 'csrf@cadence.studio',
        password: 'CsrfPassword#2026',
      }),
    });
    assert.equal(reg.status, 201);
    const cookies = reg.headers.getSetCookie
      ? reg.headers.getSetCookie()
      : [reg.headers.get('set-cookie') || ''];
    const authCookie = cookies.find((c) => c.startsWith('cadence_auth=')).split(';')[0];
    const csrfCookie = cookies.find((c) => c.startsWith('cadence_csrf=')).split(';')[0];
    const csrfToken = csrfCookie.slice('cadence_csrf='.length);
    const cookieHeader = `${authCookie}; ${csrfCookie}`;

    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      // Sec-Fetch-Site: cross-site -> 403 CSRF_FORBIDDEN
      const crossSite = await api('/api/v1/rooms/create', {
        method,
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookieHeader,
          'Sec-Fetch-Site': 'cross-site',
          'x-csrf-token': csrfToken,
        },
        body: JSON.stringify({ title: 'Blocked' }),
      });
      assert.equal(crossSite.status, 403);
      assert.equal(crossSite.body.code, 'CSRF_FORBIDDEN');

      // Disallowed Origin -> 403 (CORS or CSRF)
      const badOrigin = await api('/api/v1/rooms/create', {
        method,
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookieHeader,
          Origin: 'https://attacker.example',
          'x-csrf-token': csrfToken,
        },
        body: JSON.stringify({ title: 'Blocked' }),
      });
      assert.equal(badOrigin.status, 403);

      // Disallowed Referer -> 403 CSRF_FORBIDDEN
      const badReferer = await api('/api/v1/rooms/create', {
        method,
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookieHeader,
          Referer: 'https://attacker.example/exploit',
          'x-csrf-token': csrfToken,
        },
        body: JSON.stringify({ title: 'Blocked' }),
      });
      assert.equal(badReferer.status, 403);
      assert.equal(badReferer.body.code, 'CSRF_FORBIDDEN');

      // Missing x-csrf-token when cadence_csrf cookie is set -> 403 CSRF_FORBIDDEN
      const missingCsrf = await api('/api/v1/rooms/create', {
        method,
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookieHeader,
          Origin: 'http://localhost:5173',
        },
        body: JSON.stringify({ title: 'Blocked' }),
      });
      assert.equal(missingCsrf.status, 403);
      assert.equal(missingCsrf.body.code, 'CSRF_FORBIDDEN');

      // Mismatched x-csrf-token -> 403 CSRF_FORBIDDEN
      const wrongCsrf = await api('/api/v1/rooms/create', {
        method,
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookieHeader,
          Origin: 'http://localhost:5173',
          'x-csrf-token': '0'.repeat(csrfToken.length),
        },
        body: JSON.stringify({ title: 'Blocked' }),
      });
      assert.equal(wrongCsrf.status, 403);
      assert.equal(wrongCsrf.body.code, 'CSRF_FORBIDDEN');
    }

    // Cookie-auth (cadence_auth only) without Origin/Referer/x-csrf-token -> 403 CSRF_FORBIDDEN
    const bareCookieAuth = await api('/api/v1/rooms/create', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: authCookie,
      },
      body: JSON.stringify({ title: 'Blocked' }),
    });
    assert.equal(bareCookieAuth.status, 403);
    assert.equal(bareCookieAuth.body.code, 'CSRF_FORBIDDEN');

    // Valid double-submit + allowed Origin succeeds
    const allowed = await api('/api/v1/rooms/create', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookieHeader,
        Origin: 'http://localhost:5173',
        'x-csrf-token': csrfToken,
      },
      body: JSON.stringify({ title: 'Verified CSRF Room' }),
    });
    assert.equal(allowed.status, 201);
    assert.equal(allowed.body.room.title, 'Verified CSRF Room');
  });

  await t.test('10. Dedicated POST /api/v1/auth/register rate limiter (5 allowed, 6th returns 429 RATE_LIMITED)', async (t) => {
    const { api } = await startIsolatedServer(t);

    for (let i = 1; i <= 5; i += 1) {
      const res = await api('/api/v1/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: `User ${i}`,
          email: `ratelimit${i}@cadence.studio`,
          password: 'RateLimitPass#2026',
        }),
      });
      assert.equal(res.status, 201, `Registration #${i} should succeed`);
    }

    const sixth = await api('/api/v1/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'User 6',
        email: 'ratelimit6@cadence.studio',
        password: 'RateLimitPass#2026',
      }),
    });
    assert.equal(sixth.status, 429);
    assert.equal(sixth.body.code, 'RATE_LIMITED');
  });

  await t.test('11. SMTP-gated email verification (unconfigured non-deadlock vs active verification flow)', async (t) => {
    // 11a. When REQUIRE_EMAIL_VERIFICATION=true but NO SMTP configured, room creation must NOT deadlock
    const unconfigured = await startIsolatedServer(t, {
      requireEmailVerification: true,
      smtpHost: '',
    });
    const unconfReg = await unconfigured.api('/api/v1/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Unconf User',
        email: 'unconf@cadence.studio',
        password: 'VerifyPass#2026',
      }),
    });
    assert.equal(unconfReg.status, 201);
    assert.equal(unconfReg.body.emailVerificationRequired, false);

    const unconfRoom = await unconfigured.api('/api/v1/rooms/create', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${unconfReg.body.token}`,
      },
      body: JSON.stringify({ title: 'No Deadlock Room' }),
    });
    assert.equal(unconfRoom.status, 201);

    // 11b. When REQUIRE_EMAIL_VERIFICATION=true and SMTP mailerTransport is active
    const sentEmails = [];
    const active = await startIsolatedServer(t, {
      requireEmailVerification: true,
      smtpFrom: 'Cadence Studio <noreply@cadence.app>',
      mailerTransport: async (mail) => {
        sentEmails.push(mail);
      },
    });

    const regActive = await active.api('/api/v1/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Clara Jensen',
        email: 'clara@cadence.studio',
        password: 'ClaraPass#2026',
      }),
    });
    assert.equal(regActive.status, 201);
    assert.equal(regActive.body.emailVerificationRequired, true);
    assert.equal(regActive.body.user.emailVerifiedAt, null);
    assert.equal(sentEmails.length, 1);

    const mail = sentEmails[0];
    assert.equal(mail.to, 'clara@cadence.studio');
    assert.equal(mail.from, 'Cadence Studio <noreply@cadence.app>');
    assert.ok(mail.html.includes('Cadence Studio'));
    assert.ok(mail.html.includes('#F6F3EC'));
    assert.ok(mail.html.includes('#D14D28'));
    assert.ok(mail.html.includes('Verify Email Address'));
    assert.ok(mail.text.includes('Verify your email:'));
    const tokenMatch = mail.text.match(/\/verify\?token=([a-f0-9]+)/);
    assert.ok(tokenMatch, 'Verification email must include copyable /verify?token= link');
    const rawToken = tokenMatch[1];

    // Unverified user blocked from creating room -> 403 EMAIL_UNVERIFIED
    const blockedRoom = await active.api('/api/v1/rooms/create', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${regActive.body.token}`,
      },
      body: JSON.stringify({ title: 'Blocked Until Verified' }),
    });
    assert.equal(blockedRoom.status, 403);
    assert.equal(blockedRoom.body.code, 'EMAIL_UNVERIFIED');

    // Resend verification immediately hits 60s cooldown -> 429 RATE_LIMITED
    const resendCooldown = await active.api('/api/v1/auth/resend-verification', {
      method: 'POST',
      headers: { Authorization: `Bearer ${regActive.body.token}` },
    });
    assert.equal(resendCooldown.status, 429);
    assert.equal(resendCooldown.body.code, 'RATE_LIMITED');

    // Verify token once -> 200
    const verifyOk = await active.api('/api/v1/auth/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: rawToken }),
    });
    assert.equal(verifyOk.status, 200);
    assert.equal(verifyOk.body.ok, true);
    assert.ok(verifyOk.body.user.emailVerifiedAt);

    // Reusing the same token fails -> 400 INVALID_VERIFICATION_TOKEN
    const verifyReuse = await active.api('/api/v1/auth/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: rawToken }),
    });
    assert.equal(verifyReuse.status, 400);
    assert.equal(verifyReuse.body.code, 'INVALID_VERIFICATION_TOKEN');

    // Verified user can now create a room -> 201
    const allowedRoom = await active.api('/api/v1/rooms/create', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${regActive.body.token}`,
      },
      body: JSON.stringify({ title: 'Verified Host Room' }),
    });
    assert.equal(allowedRoom.status, 201);

    // Expired token returns 410 VERIFICATION_TOKEN_EXPIRED
    const regExpired = await active.api('/api/v1/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Expired User',
        email: 'expired@cadence.studio',
        password: 'ExpiredPass#2026',
      }),
    });
    assert.equal(regExpired.status, 201);
    const expiredMatch = sentEmails[1].text.match(/\/verify\?token=([a-f0-9]+)/);
    const expiredRawToken = expiredMatch[1];
    active.server.db
      .prepare('UPDATE users SET email_verification_expires_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 60_000).toISOString(), Number(regExpired.body.user.id));

    const expiredRes = await active.api('/api/v1/auth/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: expiredRawToken }),
    });
    assert.equal(expiredRes.status, 410);
    assert.equal(expiredRes.body.code, 'VERIFICATION_TOKEN_EXPIRED');
  });

  await t.test('12. Conditional TURN ICE server responses (STUN-only default, static, ephemeral HMAC-SHA1, Cloudflare, Metered)', async (t) => {
    async function registerAndCreateRoom(inst, email) {
      const reg = await inst.api('/api/v1/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'ICE Host', email, password: 'IcePassword#2026' }),
      });
      const room = await inst.api('/api/v1/rooms/create', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${reg.body.token}`,
        },
        body: JSON.stringify({ title: 'ICE Test Room' }),
      });
      return { user: reg.body.user, token: reg.body.token, roomCode: room.body.room.roomCode, roomToken: room.body.roomToken };
    }

    // 12a. Default (no TURN configured) -> STUN-only (1 entry)
    const stunOnlySrv = await startIsolatedServer(t);
    const stunSession = await registerAndCreateRoom(stunOnlySrv, 'stun@cadence.studio');
    const stunIce = await stunOnlySrv.api(`/api/v1/rooms/${stunSession.roomCode}/ice-servers`, {
      headers: { Authorization: `Bearer ${stunSession.token}`, 'x-room-token': stunSession.roomToken },
    });
    assert.equal(stunIce.status, 200);
    assert.equal(stunIce.body.iceServers.length, 1);
    assert.ok(stunIce.body.iceServers[0].urls.includes('stun:stun.l.google.com:19302'));

    // 12a-bis. Static TURN credentials
    const staticSrv = await startIsolatedServer(t, {
      turnUrls: 'turn:static.cadence.test:3478',
      turnUsername: 'static_user',
      turnCredential: 'static_cred',
    });
    const staticSession = await registerAndCreateRoom(staticSrv, 'static@cadence.studio');
    const staticIce = await staticSrv.api(`/api/v1/rooms/${staticSession.roomCode}/ice-servers`, {
      headers: { Authorization: `Bearer ${staticSession.token}`, 'x-room-token': staticSession.roomToken },
    });
    assert.equal(staticIce.status, 200);
    assert.equal(staticIce.body.iceServers.length, 2);
    assert.deepEqual(staticIce.body.iceServers[1], {
      urls: ['turn:static.cadence.test:3478'],
      username: 'static_user',
      credential: 'static_cred',
    });

    // 12b. Ephemeral HMAC-SHA1 TURN (TURN_STATIC_AUTH_SECRET)
    const hmacSecret = 'ephemeral-turn-hmac-secret-0123456789';
    const hmacSrv = await startIsolatedServer(t, {
      turnUrls: 'turn:relay.cadence.test:3478,turns:relay.cadence.test:5349',
      turnStaticAuthSecret: hmacSecret,
      turnTtlSeconds: 1800,
    });
    const hmacSession = await registerAndCreateRoom(hmacSrv, 'hmac@cadence.studio');
    const hmacIce = await hmacSrv.api(`/api/v1/rooms/${hmacSession.roomCode}/ice-servers`, {
      headers: { Authorization: `Bearer ${hmacSession.token}`, 'x-room-token': hmacSession.roomToken },
    });
    assert.equal(hmacIce.status, 200);
    assert.equal(hmacIce.body.iceServers.length, 2);
    const turnEntry = hmacIce.body.iceServers[1];
    assert.deepEqual(turnEntry.urls, ['turn:relay.cadence.test:3478', 'turns:relay.cadence.test:5349']);
    assert.ok(turnEntry.username.endsWith(`:${hmacSession.user.id}`));
    const expectedCred = crypto
      .createHmac('sha1', hmacSecret)
      .update(turnEntry.username)
      .digest('base64');
    assert.equal(turnEntry.credential, expectedCred);

    // 12c. Mocked Cloudflare Calls TURN & Metered TURN
    const originalFetch = globalThis.fetch;
    t.after(() => {
      globalThis.fetch = originalFetch;
    });
    globalThis.fetch = async (url, init) => {
      const urlStr = String(url);
      if (urlStr.startsWith('https://rtc.live.cloudflare.com/')) {
        return new Response(
          JSON.stringify({
            iceServers: {
              urls: ['stun:stun.cloudflare.com:3478', 'turn:turn.cloudflare.com:3478?transport=udp'],
              username: 'cf-user',
              credential: 'cf-cred',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (urlStr.includes('cadence.metered.live/api/v1/turn/credentials')) {
        return new Response(
          JSON.stringify([
            { urls: 'stun:stun.relay.metered.ca:80' },
            { urls: ['turn:a.relay.metered.ca:80', 'turns:a.relay.metered.ca:443'], username: 'm-user', credential: 'm-cred' },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(url, init);
    };

    const cfSrv = await startIsolatedServer(t, {
      cloudflareTurnKeyId: 'cf-key-id',
      cloudflareTurnApiToken: 'cf-api-token',
    });
    const cfSession = await registerAndCreateRoom(cfSrv, 'cf@cadence.studio');
    const cfIce = await cfSrv.api(`/api/v1/rooms/${cfSession.roomCode}/ice-servers`, {
      headers: { Authorization: `Bearer ${cfSession.token}`, 'x-room-token': cfSession.roomToken },
    });
    assert.equal(cfIce.status, 200);
    assert.equal(cfIce.body.iceServers.length, 2);
    assert.deepEqual(cfIce.body.iceServers[1], {
      urls: ['turn:turn.cloudflare.com:3478?transport=udp'],
      username: 'cf-user',
      credential: 'cf-cred',
    });

    const meteredSrv = await startIsolatedServer(t, {
      meteredTurnDomain: 'cadence.metered.live',
      meteredTurnApiKey: 'metered-key',
    });
    const meteredSession = await registerAndCreateRoom(meteredSrv, 'metered@cadence.studio');
    const meteredIce = await meteredSrv.api(`/api/v1/rooms/${meteredSession.roomCode}/ice-servers`, {
      headers: { Authorization: `Bearer ${meteredSession.token}`, 'x-room-token': meteredSession.roomToken },
    });
    assert.equal(meteredIce.status, 200);
    assert.equal(meteredIce.body.iceServers.length, 2);
    assert.deepEqual(meteredIce.body.iceServers[1], {
      urls: ['turn:a.relay.metered.ca:80', 'turns:a.relay.metered.ca:443'],
      username: 'm-user',
      credential: 'm-cred',
    });

    // 12d. Upstream TURN API failure (HTTP 500 or network throw) falls back safely to Google STUN-only
    globalThis.fetch = async (url, init) => {
      const urlStr = String(url);
      if (urlStr.startsWith('https://rtc.live.cloudflare.com/')) {
        return new Response('Upstream Error', { status: 500 });
      }
      if (urlStr.includes('cadence.metered.live/api/v1/turn/credentials')) {
        throw new Error('Upstream Metered network timeout');
      }
      return originalFetch(url, init);
    };

    const cfFailIce = await cfSrv.api(`/api/v1/rooms/${cfSession.roomCode}/ice-servers`, {
      headers: { Authorization: `Bearer ${cfSession.token}`, 'x-room-token': cfSession.roomToken },
    });
    assert.equal(cfFailIce.status, 200);
    assert.equal(cfFailIce.body.iceServers.length, 1);
    assert.ok(cfFailIce.body.iceServers[0].urls.includes('stun:stun.l.google.com:19302'));

    const meteredFailIce = await meteredSrv.api(`/api/v1/rooms/${meteredSession.roomCode}/ice-servers`, {
      headers: { Authorization: `Bearer ${meteredSession.token}`, 'x-room-token': meteredSession.roomToken },
    });
    assert.equal(meteredFailIce.status, 200);
    assert.equal(meteredFailIce.body.iceServers.length, 1);
    assert.ok(meteredFailIce.body.iceServers[0].urls.includes('stun:stun.l.google.com:19302'));
  });

  await t.test('13. Finite roomToken TTL (4h) & rejection of tokens missing exp claim', async (t) => {
    const { server, baseUrl, api } = await startIsolatedServer(t);
    const reg = await api('/api/v1/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'TTL Host',
        email: 'ttl@cadence.studio',
        password: 'TtlPassword#2026',
      }),
    });
    const roomRes = await api('/api/v1/rooms/create', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${reg.body.token}`,
      },
      body: JSON.stringify({ title: 'TTL Room' }),
    });
    assert.equal(roomRes.status, 201);
    const decoded = jwt.decode(roomRes.body.roomToken);
    assert.equal(typeof decoded.exp, 'number');
    assert.equal(decoded.exp - decoded.iat, ROOM_TOKEN_TTL_SECONDS);

    // Forge a valid-signature room token WITHOUT exp -> MUST be rejected (403 + socket reject)
    const eternalRoomToken = jwt.sign(
      {
        roomCode: roomRes.body.room.roomCode,
        userId: reg.body.user.id,
        role: 'host',
        admitted: true,
        typ: 'room',
      },
      server.config.roomTokenSecret,
      { algorithm: 'HS256' }
    );

    const hist = await api(`/api/v1/rooms/${roomRes.body.room.roomCode}/history`, {
      headers: {
        Authorization: `Bearer ${reg.body.token}`,
        'x-room-token': eternalRoomToken,
      },
    });
    assert.equal(hist.status, 403);
    assert.equal(hist.body.code, 'INVALID_ROOM_TOKEN');

    await assert.rejects(
      () => connectSocket(baseUrl, { token: reg.body.token, roomToken: eternalRoomToken }),
      /UNAUTHORIZED/
    );
  });

  await t.test('14. Helmet CSP (Google Fonts, frame-ancestors none) & HSTS headers', async (t) => {
    const { api } = await startIsolatedServer(t, {
      nodeEnv: 'production',
      publicUrl: 'https://cadence.studio',
    });

    const res = await api('/api/v1/health');
    assert.equal(res.status, 200);
    const csp = res.headers.get('content-security-policy') || '';
    assert.ok(csp.includes("default-src 'self'"));
    assert.ok(csp.includes("script-src 'self'"));
    assert.ok(csp.includes('https://fonts.googleapis.com'));
    assert.ok(csp.includes('https://fonts.gstatic.com'));
    assert.ok(csp.includes("frame-ancestors 'none'"));
    assert.equal(
      res.headers.get('strict-transport-security'),
      'max-age=31536000; includeSubDomains'
    );
  });

  await t.test('15. Friendly English file rejection messages (413 FILE_TOO_LARGE & 400 INVALID_FILE_TYPE)', async (t) => {
    const { baseUrl, api } = await startIsolatedServer(t, {
      maxUploadBytes: 1024 * 1024, // 1 MB limit for fast test
    });
    const reg = await api('/api/v1/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Upload Tester',
        email: 'upload@cadence.studio',
        password: 'UploadPass#2026',
      }),
    });
    const roomRes = await api('/api/v1/rooms/create', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${reg.body.token}`,
      },
      body: JSON.stringify({ title: 'Upload Room' }),
    });
    const roomCode = roomRes.body.room.roomCode;

    // 413 FILE_TOO_LARGE with friendly English message
    const bigBuf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(1024 * 1024 + 512, 0x41)]);
    const bigForm = new FormData();
    bigForm.append('file', new Blob([bigBuf], { type: 'application/pdf' }), 'huge.pdf');
    const bigRes = await fetch(`${baseUrl}/api/v1/rooms/${roomCode}/upload`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${reg.body.token}`,
        'x-room-token': roomRes.body.roomToken,
      },
      body: bigForm,
    });
    assert.equal(bigRes.status, 413);
    const bigJson = await bigRes.json();
    assert.equal(bigJson.code, 'FILE_TOO_LARGE');
    assert.match(bigJson.error, /too large/i);
    assert.match(bigJson.error, /1 MB/);

    // 400 INVALID_FILE_TYPE with friendly English message
    const spoofForm = new FormData();
    spoofForm.append('file', new Blob([Buffer.from('not-a-pdf')], { type: 'application/pdf' }), 'spoof.pdf');
    const spoofRes = await fetch(`${baseUrl}/api/v1/rooms/${roomCode}/upload`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${reg.body.token}`,
        'x-room-token': roomRes.body.roomToken,
      },
      body: spoofForm,
    });
    assert.equal(spoofRes.status, 400);
    const spoofJson = await spoofRes.json();
    assert.equal(spoofJson.code, 'INVALID_FILE_TYPE');
    assert.match(spoofJson.error, /don't match its file extension/i);
    assert.ok(!spoofJson.error.includes('FILE_SIGNATURE_MISMATCH'));
  });

  await t.test('16. Admin Ban/Unban & Delete Account enforcement, live socket kick, and branded emails', async (t) => {
    const sentMails = [];
    const { server, baseUrl, api } = await startIsolatedServer(t, {
      adminEmails: 'admin@cadence.studio',
      mailerTransport: (mail) => {
        sentMails.push(mail);
        return Promise.resolve();
      },
    });

    const regAdmin = await api('/api/v1/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Studio Admin',
        email: 'admin@cadence.studio',
        password: 'AdminPassword#2026',
      }),
    });
    assert.equal(regAdmin.status, 201);
    const adminUser = regAdmin.body.user;
    const adminToken = regAdmin.body.token;

    const regMember = await api('/api/v1/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Jordan Lee',
        email: 'jordan@cadence.studio',
        password: 'MemberPassword#2026',
      }),
    });
    assert.equal(regMember.status, 201);
    const memberUser = regMember.body.user;
    const memberToken = regMember.body.token;
    sentMails.length = 0; // clear registration verification emails

    // Admin cannot ban or delete self
    const selfBan = await api(`/api/v1/admin/users/${adminUser.id}/ban`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ banned: true, reason: 'Oops' }),
    });
    assert.equal(selfBan.status, 400);
    assert.equal(selfBan.body.code, 'CANNOT_MODERATE_ADMIN');

    const selfDel = await api(`/api/v1/admin/users/${adminUser.id}`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ reason: 'Oops' }),
    });
    assert.equal(selfDel.status, 400);
    assert.equal(selfDel.body.code, 'CANNOT_MODERATE_ADMIN');

    // Non-admin blocked from ban & delete
    const memberBanAttempt = await api(`/api/v1/admin/users/${adminUser.id}/ban`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${memberToken}`,
      },
      body: JSON.stringify({ banned: true }),
    });
    assert.equal(memberBanAttempt.status, 403);

    // Member creates a room and joins live via Socket.io
    const roomRes = await api('/api/v1/rooms/create', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${memberToken}`,
      },
      body: JSON.stringify({ title: 'Jordan Live Session' }),
    });
    assert.equal(roomRes.status, 201);
    const memberRoom = roomRes.body.room;
    const memberRoomToken = roomRes.body.roomToken;

    const memberSocket = await connectSocket(baseUrl, {
      token: memberToken,
      roomToken: memberRoomToken,
    });
    t.after(() => memberSocket.close());
    const joinedP = waitForEvent(memberSocket, 'room-joined');
    memberSocket.emit('join-room', { roomCode: memberRoom.roomCode });
    await joinedP;

    // Admin bans Jordan -> live socket receives account-moderated and disconnects; email sent
    const moderatedP = waitForEvent(memberSocket, 'account-moderated');
    const banRes = await api(`/api/v1/admin/users/${memberUser.id}/ban`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ banned: true, reason: 'Repeated spam in room chat' }),
    });
    assert.equal(banRes.status, 200);
    assert.equal(banRes.body.ok, true);
    assert.equal(banRes.body.user.isBanned, true);
    assert.equal(banRes.body.user.banReason, 'Repeated spam in room chat');
    assert.equal(banRes.body.emailSent, true);

    const moderatedEvt = await moderatedP;
    assert.equal(moderatedEvt.action, 'banned');
    assert.equal(moderatedEvt.reason, 'Repeated spam in room chat');
    assert.equal(sentMails.length, 1);
    assert.equal(sentMails[0].to, 'jordan@cadence.studio');
    assert.match(sentMails[0].subject, /suspended/i);
    assert.ok(sentMails[0].html.includes('Repeated spam in room chat'));

    // Banned user blocked from /me, /login, and Socket.io reconnect
    const meBanned = await api('/api/v1/auth/me', {
      headers: { Authorization: `Bearer ${memberToken}` },
    });
    assert.equal(meBanned.status, 403);
    assert.equal(meBanned.body.code, 'ACCOUNT_BANNED');
    assert.equal(meBanned.body.reason, 'Repeated spam in room chat');

    const loginBanned = await api('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'jordan@cadence.studio', password: 'MemberPassword#2026' }),
    });
    assert.equal(loginBanned.status, 403);
    assert.equal(loginBanned.body.code, 'ACCOUNT_BANNED');

    await assert.rejects(
      () => connectSocket(baseUrl, { token: memberToken, roomToken: memberRoomToken }),
      /ACCOUNT_BANNED/
    );

    // Admin users list reflects ban status
    const adminUsersList = await api('/api/v1/admin/users?search=jordan', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminUsersList.status, 200);
    assert.equal(adminUsersList.body.users[0].isBanned, true);
    assert.equal(adminUsersList.body.users[0].banReason, 'Repeated spam in room chat');

    // Admin unbans Jordan -> branded reinstatement email sent & login works again
    const unbanRes = await api(`/api/v1/admin/users/${memberUser.id}/ban`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ banned: false }),
    });
    assert.equal(unbanRes.status, 200);
    assert.equal(unbanRes.body.user.isBanned, false);
    assert.equal(unbanRes.body.emailSent, true);
    assert.equal(sentMails.length, 2);
    assert.match(sentMails[1].subject, /reinstated/i);

    const loginUnbanned = await api('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'jordan@cadence.studio', password: 'MemberPassword#2026' }),
    });
    assert.equal(loginUnbanned.status, 200);

    // Upload a valid PDF in Jordan's room so we verify disk file cleanup on account deletion
    const validPdf = Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n');
    const pdfForm = new FormData();
    pdfForm.append('file', new Blob([validPdf], { type: 'application/pdf' }), 'agenda.pdf');
    const upRes = await fetch(`${baseUrl}/api/v1/rooms/${memberRoom.roomCode}/upload`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${memberToken}`,
        'x-room-token': memberRoomToken,
      },
      body: pdfForm,
    });
    assert.equal(upRes.status, 201);
    const uploadsBefore = fs.readdirSync(server.config.uploadDir);
    assert.equal(uploadsBefore.length, 1);

    // Admin deletes Jordan -> DB rows + uploaded file removed & deletion email sent
    const delRes = await api(`/api/v1/admin/users/${memberUser.id}`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ reason: 'Account closure request fulfilled' }),
    });
    assert.equal(delRes.status, 200);
    assert.equal(delRes.body.ok, true);
    assert.equal(delRes.body.deletedUserId, memberUser.id);
    assert.equal(delRes.body.emailSent, true);
    assert.equal(sentMails.length, 3);
    assert.equal(sentMails[2].to, 'jordan@cadence.studio');
    assert.match(sentMails[2].subject, /removed/i);
    assert.ok(sentMails[2].html.includes('Account closure request fulfilled'));

    assert.equal(fs.readdirSync(server.config.uploadDir).length, 0);
    const meDeleted = await api('/api/v1/auth/me', {
      headers: { Authorization: `Bearer ${memberToken}` },
    });
    assert.equal(meDeleted.status, 401);
  });

  await t.test('17. Branded Email Room Invite endpoint & Anti-Phishing URL validation', async (t) => {
    // 17a. Unconfigured SMTP returns 503 SMTP_NOT_CONFIGURED
    const noSmtp = await startIsolatedServer(t, { smtpHost: '' });
    const regNoSmtp = await noSmtp.api('/api/v1/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Host NoSmtp',
        email: 'nosmtp@cadence.studio',
        password: 'NoSmtpPassword#2026',
      }),
    });
    const roomNoSmtp = await noSmtp.api('/api/v1/rooms/create', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${regNoSmtp.body.token}`,
      },
      body: JSON.stringify({ title: 'No SMTP Room' }),
    });
    const noSmtpRes = await noSmtp.api(
      `/api/v1/rooms/${roomNoSmtp.body.room.roomCode}/invite-email`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${regNoSmtp.body.token}`,
        },
        body: JSON.stringify({
          email: 'guest@example.com',
          inviteUrl: `${noSmtp.baseUrl}/room/${roomNoSmtp.body.room.roomCode}/lobby`,
        }),
      }
    );
    assert.equal(noSmtpRes.status, 503);
    assert.equal(noSmtpRes.body.code, 'SMTP_NOT_CONFIGURED');

    // 17b. Configured SMTP sends branded invite & blocks phishing/wrong-path URLs
    const sentMails = [];
    const { baseUrl, api } = await startIsolatedServer(t, {
      publicUrl: 'https://cadence.yourdomain.com',
      mailerTransport: (mail) => {
        sentMails.push(mail);
        return Promise.resolve();
      },
    });
    const reg = await api('/api/v1/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Elena Vance',
        email: 'elena@cadence.studio',
        password: 'InvitePassword#2026',
      }),
    });
    const token = reg.body.token;
    const created = await api('/api/v1/rooms/create', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ title: 'Quarterly Architecture Sync', password: 'SecretRoomPassword!' }),
    });
    const roomCode = created.body.room.roomCode;
    sentMails.length = 0;

    // Anti-phishing: foreign origin MUST be rejected with 400 INVALID_INVITE_URL
    const phishOrigin = await api(`/api/v1/rooms/${roomCode}/invite-email`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        email: 'victim@example.com',
        inviteUrl: `https://evil-phishing.example/room/${roomCode}/lobby#k=fake`,
      }),
    });
    assert.equal(phishOrigin.status, 400);
    assert.equal(phishOrigin.body.code, 'INVALID_INVITE_URL');

    // Anti-phishing: arbitrary path on valid origin MUST be rejected with 400 INVALID_INVITE_URL
    const badPath = await api(`/api/v1/rooms/${roomCode}/invite-email`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        email: 'victim@example.com',
        inviteUrl: 'https://cadence.yourdomain.com/room/AAA-BBB-CCC/lobby',
      }),
    });
    assert.equal(badPath.status, 400);
    assert.equal(badPath.body.code, 'INVALID_INVITE_URL');

    // Valid invite preserving #k=... fragment succeeds and sends branded email
    const fullInviteUrl = `https://cadence.yourdomain.com/room/${roomCode}/lobby#k=StudioFragmentKey_987654`;
    const okInvite = await api(`/api/v1/rooms/${roomCode}/invite-email`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        email: 'colleague@example.com',
        inviteUrl: fullInviteUrl,
        personalNote: 'Join us in 5 minutes for the walkthrough.',
      }),
    });
    assert.equal(okInvite.status, 200);
    assert.equal(okInvite.body.ok, true);
    assert.equal(okInvite.body.emailSent, true);
    assert.equal(sentMails.length, 1);
    assert.equal(sentMails[0].to, 'colleague@example.com');
    assert.ok(sentMails[0].html.includes(fullInviteUrl), 'Hash #k= fragment must be preserved');
    assert.ok(sentMails[0].text.includes(fullInviteUrl));
    assert.ok(sentMails[0].html.includes('Password Protected'));
    assert.ok(!sentMails[0].html.includes('SecretRoomPassword!'), 'Room password must never leak');
    assert.ok(sentMails[0].html.includes('Join us in 5 minutes for the walkthrough.'));

    // Request-origin invite URL also works cleanly
    const reqOriginInvite = await api(`/api/v1/rooms/${roomCode}/invite-email`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        email: 'colleague2@example.com',
        inviteUrl: `${baseUrl}/join/${roomCode}#k=AltJoinKey`,
      }),
    });
    assert.equal(reqOriginInvite.status, 200);
    assert.equal(sentMails.length, 2);
  });
});
