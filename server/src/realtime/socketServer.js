import { Server } from 'socket.io';
import { AUTH_COOKIE_NAME, signRoomToken, verifyAuthToken, verifyRoomToken } from '../lib/tokens.js';
import { formatRoomSummary, formatUser } from '../db/repositories.js';
import { normalizeRoomCode } from '../lib/crypto.js';
import {
  formatZodError,
  socketChatMessageSchema,
  socketHostMuteAllSchema,
  socketHostServerCameraSchema,
  socketHostServerMuteSchema,
  socketJoinRoomSchema,
  socketTargetSchema,
  socketToggleMediaSchema,
  socketToggleWhiteboardSchema,
  socketWebrtcAnswerSchema,
  socketWebrtcIceSchema,
  socketWebrtcOfferSchema,
  socketWhiteboardDrawSchema,
  socketWhiteboardUndoSchema,
} from '../lib/validation.js';

function parseCookieHeader(cookieHeader) {
  const cookies = {};
  if (typeof cookieHeader !== 'string') return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(val);
      } catch {
        cookies[key] = val;
      }
    }
  }
  return cookies;
}

function createSocketThrottle() {
  const buckets = new Map();
  return function allow(bucketKey, limit, windowMs) {
    const now = Date.now();
    let timestamps = buckets.get(bucketKey);
    if (!timestamps) {
      timestamps = [];
      buckets.set(bucketKey, timestamps);
    }
    while (timestamps.length > 0 && now - timestamps[0] > windowMs) {
      timestamps.shift();
    }
    if (timestamps.length >= limit) {
      return false;
    }
    timestamps.push(now);
    return true;
  };
}

export function roomChannel(roomCode) {
  return `room:${roomCode}`;
}

export function waitingChannel(roomCode) {
  return `waiting:${roomCode}`;
}

export function createSocketServer({ httpServer, config, repos, roomState, telemetry }) {
  const allowedOriginSet = new Set(config.allowedOrigins);

  const io = new Server(httpServer, {
    cors: {
      origin(origin, callback) {
        if (!origin || allowedOriginSet.has(origin)) {
          return callback(null, true);
        }
        return callback(new Error('Socket.io origin rejected by CORS policy.'));
      },
      credentials: true,
    },
    maxHttpBufferSize: 1e6, // 1MB ceiling per signaling/chat frame
  });

  // Handshake authentication middleware: verifies BOTH user JWT and scoped roomToken
  io.use((socket, next) => {
    try {
      const auth = socket.handshake.auth || {};
      const cookies = parseCookieHeader(socket.handshake.headers?.cookie);
      const rawUserToken = cookies[AUTH_COOKIE_NAME] || auth.token;
      const rawRoomToken = auth.roomToken;

      if (!rawUserToken || !rawRoomToken) {
        telemetry?.recordSecurityEvent({
          code: 'SOCKET_UNAUTHORIZED',
          target: 'socket.handshake',
          ip: socket.handshake.address,
        });
        return next(new Error('UNAUTHORIZED: Both user token and room token are required.'));
      }

      const userPayload = verifyAuthToken(rawUserToken, config.jwtSecret);
      const roomPayload = verifyRoomToken(rawRoomToken, config.roomTokenSecret);

      const userId = Number(userPayload.userId ?? userPayload.sub);
      if (Number(roomPayload.userId) !== userId) {
        telemetry?.recordSecurityEvent({
          code: 'SOCKET_FORBIDDEN',
          target: 'socket.handshake',
          ip: socket.handshake.address,
        });
        return next(new Error('FORBIDDEN: Room token does not belong to authenticated user.'));
      }

      const userRow = repos.users.findById(userId);
      if (!userRow) {
        telemetry?.recordSecurityEvent({
          code: 'SOCKET_UNAUTHORIZED',
          target: 'socket.handshake',
          ip: socket.handshake.address,
        });
        return next(new Error('UNAUTHORIZED: Account no longer exists.'));
      }
      if (userRow.is_banned) {
        telemetry?.recordSecurityEvent({
          code: 'SOCKET_ACCOUNT_BANNED',
          target: 'socket.handshake',
          ip: socket.handshake.address,
        });
        return next(new Error('ACCOUNT_BANNED: Your account has been suspended by an administrator.'));
      }

      socket.data.user = formatUser(userRow);
      socket.data.roomCode = normalizeRoomCode(roomPayload.roomCode);
      socket.data.tokenRole = roomPayload.role;
      socket.data.admittedFromToken = Boolean(roomPayload.admitted);

      return next();
    } catch {
      telemetry?.recordSecurityEvent({
        code: 'SOCKET_UNAUTHORIZED',
        target: 'socket.handshake',
        ip: socket.handshake.address,
      });
      return next(new Error('UNAUTHORIZED: Invalid or expired credentials.'));
    }
  });

  const SECURITY_ERROR_CODES = new Set([
    'FORBIDDEN_HOST_ACTION',
    'FORBIDDEN_PEER',
    'RATE_LIMITED',
    'ROOM_TOKEN_MISMATCH',
    'SERVER_MUTED',
    'SERVER_CAMERA_DISABLED',
    'WHITEBOARD_LOCKED',
  ]);

  function emitError(socket, code, message) {
    if (telemetry && SECURITY_ERROR_CODES.has(code)) {
      telemetry.recordSecurityEvent({
        code,
        target: `socket:${socket.data?.roomCode || 'unknown'}`,
        ip: socket.handshake?.address || '',
      });
    }
    socket.emit('room-error', { code, message });
  }

  function buildPeerMediaStatePayload(peer) {
    return {
      socketId: peer.socketId,
      audioEnabled: Boolean(peer.audioEnabled),
      videoEnabled: Boolean(peer.videoEnabled),
      screenSharing: Boolean(peer.screenSharing),
      cameraStreamId: peer.cameraStreamId ?? null,
      screenStreamId: peer.screenStreamId ?? null,
      serverMuted: Boolean(peer.serverMuted),
      serverCameraDisabled: Boolean(peer.serverCameraDisabled),
    };
  }

  function notifyHostsWaitingList(roomCode) {
    const waitingList = roomState.getWaitingList(roomCode);
    for (const hostSocketId of roomState.getHostSocketIds(roomCode)) {
      io.to(hostSocketId).emit('waiting-list-updated', { waitingList });
    }
  }

  function endRoomSession(roomRow, byName, reason = 'Host ended the meeting.') {
    const roomCode = roomRow.room_code;
    repos.rooms.endRoom(roomRow.id);

    io.to(roomChannel(roomCode)).emit('meeting-ended', { byName, reason });
    io.to(waitingChannel(roomCode)).emit('meeting-ended', { byName, reason });

    io.in(roomChannel(roomCode)).socketsLeave(roomChannel(roomCode));
    io.in(waitingChannel(roomCode)).socketsLeave(waitingChannel(roomCode));
    roomState.clearRoom(roomCode);
  }

  function requireAdmittedPeer(socket) {
    const roomCode = socket.data.roomCode;
    const peer = roomState.getPeer(roomCode, socket.id);
    if (!peer) {
      emitError(socket, 'NOT_IN_ROOM', 'You must be admitted to the room before performing this action.');
      return null;
    }
    return { roomCode, peer };
  }

  function requireHostPeer(socket) {
    const ctx = requireAdmittedPeer(socket);
    if (!ctx) return null;
    const roomRow = repos.rooms.findByCode(ctx.roomCode);
    if (!roomRow || Number(roomRow.host_id) !== Number(socket.data.user.id) || ctx.peer.role !== 'host') {
      emitError(socket, 'FORBIDDEN_HOST_ACTION', 'Only the room host can perform this action.');
      return null;
    }
    return { ...ctx, roomRow };
  }

  io.on('connection', (socket) => {
    const allow = createSocketThrottle();

    if (telemetry) {
      socket.onAny(() => {
        telemetry.recordSocketEvent();
      });
    }

    socket.on('join-room', (rawPayload) => {
      if (!allow('join', 10, 10_000)) {
        return emitError(socket, 'RATE_LIMITED', 'Too many join attempts.');
      }
      const parsed = socketJoinRoomSchema.safeParse(rawPayload);
      if (!parsed.success) {
        return emitError(socket, 'VALIDATION_ERROR', formatZodError(parsed.error));
      }

      const { roomCode, mediaState } = parsed.data;
      if (roomCode !== socket.data.roomCode) {
        return emitError(socket, 'ROOM_TOKEN_MISMATCH', 'Room token is not valid for this room.');
      }

      const roomRow = repos.rooms.findByCode(roomCode);
      if (!roomRow) {
        return emitError(socket, 'ROOM_NOT_FOUND', 'Room does not exist.');
      }
      if (!roomRow.is_active) {
        return emitError(socket, 'ROOM_ENDED', 'This meeting has already ended.');
      }

      const user = socket.data.user;
      const role = Number(roomRow.host_id) === Number(user.id) ? 'host' : 'participant';
      const initialMedia = {
        audioEnabled: mediaState?.audioEnabled ?? true,
        videoEnabled: mediaState?.videoEnabled ?? true,
        screenSharing: mediaState?.screenSharing ?? false,
        cameraStreamId: mediaState?.cameraStreamId ?? null,
        screenStreamId: mediaState?.screenStreamId ?? null,
      };

      const state = roomState.getOrCreate(roomCode, Boolean(roomRow.whiteboard_locked));
      state.whiteboardLocked = Boolean(roomRow.whiteboard_locked);

      const mustWait =
        Boolean(roomRow.waiting_room_enabled) &&
        role !== 'host' &&
        !socket.data.admittedFromToken &&
        !roomState.isUserAdmitted(roomCode, user.id);

      if (mustWait) {
        roomState.addWaiting(
          roomCode,
          {
            socketId: socket.id,
            userId: user.id,
            name: user.name,
            avatarUrl: user.avatarUrl,
            mediaState: initialMedia,
            requestedAt: new Date().toISOString(),
          },
          state.whiteboardLocked
        );
        socket.join(waitingChannel(roomCode));
        socket.emit('waiting-for-host', {
          roomCode,
          title: roomRow.title,
          roomTitle: roomRow.title,
          message: 'Waiting for the host to admit you to the room.',
        });
        notifyHostsWaitingList(roomCode);
        return;
      }

      const peer = {
        socketId: socket.id,
        userId: user.id,
        name: user.name,
        avatarUrl: user.avatarUrl,
        role,
        audioEnabled: initialMedia.audioEnabled,
        videoEnabled: initialMedia.videoEnabled,
        screenSharing: initialMedia.screenSharing,
        cameraStreamId: initialMedia.cameraStreamId,
        screenStreamId: initialMedia.screenStreamId,
        serverMuted: false,
        serverCameraDisabled: false,
      };

      roomState.addPeer(roomCode, peer, state.whiteboardLocked);
      repos.participants.recordJoin({
        roomId: roomRow.id,
        userId: user.id,
        socketId: socket.id,
        role,
      });

      socket.join(roomChannel(roomCode));

      const otherPeers = roomState.getOtherPeers(roomCode, socket.id);
      const count = roomState.getParticipantCount(roomCode);

      socket.emit('room-joined', {
        room: formatRoomSummary(roomRow, count),
        self: peer,
        peers: otherPeers,
        waitingList: role === 'host' ? roomState.getWaitingList(roomCode) : [],
        whiteboardStrokes: state.whiteboardStrokes,
        whiteboardLocked: state.whiteboardLocked,
      });

      socket.to(roomChannel(roomCode)).emit('user-connected', { peer });
    });

    // --- WebRTC Signaling (Strictly Room-Isolated) ---
    socket.on('webrtc-offer', (rawPayload) => {
      if (!allow('webrtc', 180, 10_000)) {
        return emitError(socket, 'RATE_LIMITED', 'Signaling rate limit exceeded.');
      }
      const ctx = requireAdmittedPeer(socket);
      if (!ctx) return;

      const parsed = socketWebrtcOfferSchema.safeParse(rawPayload);
      if (!parsed.success) {
        return emitError(socket, 'VALIDATION_ERROR', formatZodError(parsed.error));
      }

      const { targetSocketId, sdp } = parsed.data;
      if (
        targetSocketId === socket.id ||
        !roomState.isSocketAdmitted(ctx.roomCode, targetSocketId)
      ) {
        return emitError(
          socket,
          'FORBIDDEN_PEER',
          'Cannot relay WebRTC offer to a peer outside your admitted room.'
        );
      }

      io.to(targetSocketId).emit('webrtc-offer', {
        fromSocketId: socket.id,
        fromUser: {
          socketId: socket.id,
          userId: ctx.peer.userId,
          id: ctx.peer.userId,
          name: ctx.peer.name,
          avatarUrl: ctx.peer.avatarUrl,
          role: ctx.peer.role,
          audioEnabled: ctx.peer.audioEnabled,
          videoEnabled: ctx.peer.videoEnabled,
          screenSharing: ctx.peer.screenSharing,
          cameraStreamId: ctx.peer.cameraStreamId ?? null,
          screenStreamId: ctx.peer.screenStreamId ?? null,
          serverMuted: Boolean(ctx.peer.serverMuted),
          serverCameraDisabled: Boolean(ctx.peer.serverCameraDisabled),
        },
        sdp,
      });
    });

    socket.on('webrtc-answer', (rawPayload) => {
      if (!allow('webrtc', 180, 10_000)) {
        return emitError(socket, 'RATE_LIMITED', 'Signaling rate limit exceeded.');
      }
      const ctx = requireAdmittedPeer(socket);
      if (!ctx) return;

      const parsed = socketWebrtcAnswerSchema.safeParse(rawPayload);
      if (!parsed.success) {
        return emitError(socket, 'VALIDATION_ERROR', formatZodError(parsed.error));
      }

      const { targetSocketId, sdp } = parsed.data;
      if (
        targetSocketId === socket.id ||
        !roomState.isSocketAdmitted(ctx.roomCode, targetSocketId)
      ) {
        return emitError(
          socket,
          'FORBIDDEN_PEER',
          'Cannot relay WebRTC answer to a peer outside your admitted room.'
        );
      }

      io.to(targetSocketId).emit('webrtc-answer', {
        fromSocketId: socket.id,
        sdp,
      });
    });

    socket.on('webrtc-ice-candidate', (rawPayload) => {
      if (!allow('ice', 300, 10_000)) {
        return emitError(socket, 'RATE_LIMITED', 'ICE candidate rate limit exceeded.');
      }
      const ctx = requireAdmittedPeer(socket);
      if (!ctx) return;

      const parsed = socketWebrtcIceSchema.safeParse(rawPayload);
      if (!parsed.success) {
        return emitError(socket, 'VALIDATION_ERROR', formatZodError(parsed.error));
      }

      const { targetSocketId, candidate } = parsed.data;
      if (
        targetSocketId === socket.id ||
        !roomState.isSocketAdmitted(ctx.roomCode, targetSocketId)
      ) {
        return emitError(
          socket,
          'FORBIDDEN_PEER',
          'Cannot relay ICE candidate to a peer outside your admitted room.'
        );
      }

      io.to(targetSocketId).emit('webrtc-ice-candidate', {
        fromSocketId: socket.id,
        candidate,
      });
    });

    // --- Media State Toggle (with authoritative Server Mute / Camera Lock enforcement) ---
    socket.on('toggle-media-state', (rawPayload) => {
      if (!allow('media', 40, 10_000)) {
        return emitError(socket, 'RATE_LIMITED', 'Media toggle rate limit exceeded.');
      }
      const ctx = requireAdmittedPeer(socket);
      if (!ctx) return;

      const parsed = socketToggleMediaSchema.safeParse(rawPayload);
      if (!parsed.success) {
        return emitError(socket, 'VALIDATION_ERROR', formatZodError(parsed.error));
      }

      let audioEnabled = parsed.data.audioEnabled;
      let videoEnabled = parsed.data.videoEnabled;
      let clamped = false;

      if (ctx.peer.serverMuted && audioEnabled) {
        audioEnabled = false;
        clamped = true;
        emitError(socket, 'SERVER_MUTED', 'You are Server Muted by the host.');
      }

      if (ctx.peer.serverCameraDisabled && videoEnabled) {
        videoEnabled = false;
        clamped = true;
        emitError(socket, 'SERVER_CAMERA_DISABLED', 'Your camera is locked by the host.');
      }

      const updated = roomState.updatePeerMedia(ctx.roomCode, socket.id, {
        ...parsed.data,
        audioEnabled,
        videoEnabled,
      });
      if (!updated) return;

      const payload = buildPeerMediaStatePayload(updated);
      socket.to(roomChannel(ctx.roomCode)).emit('peer-media-state', payload);
      if (clamped) {
        socket.emit('peer-media-state', payload);
      }
    });

    // --- Collaborative Whiteboard ---
    socket.on('whiteboard-draw', (rawPayload) => {
      if (!allow('whiteboard', 360, 5_000)) {
        return emitError(socket, 'RATE_LIMITED', 'Whiteboard draw rate limit exceeded.');
      }
      const ctx = requireAdmittedPeer(socket);
      if (!ctx) return;

      const state = roomState.get(ctx.roomCode);
      if (state?.whiteboardLocked && ctx.peer.role !== 'host') {
        return emitError(
          socket,
          'WHITEBOARD_LOCKED',
          'Whiteboard is locked by the host.'
        );
      }

      const parsed = socketWhiteboardDrawSchema.safeParse(rawPayload);
      if (!parsed.success) {
        return emitError(socket, 'VALIDATION_ERROR', formatZodError(parsed.error));
      }

      const stroke = {
        ...parsed.data,
        userId: socket.data.user.id,
      };
      roomState.addStroke(ctx.roomCode, stroke);
      socket.to(roomChannel(ctx.roomCode)).emit('whiteboard-draw', stroke);
    });

    socket.on('whiteboard-clear', () => {
      if (!allow('whiteboard-admin', 20, 10_000)) {
        return emitError(socket, 'RATE_LIMITED', 'Too many whiteboard clear requests.');
      }
      const ctx = requireAdmittedPeer(socket);
      if (!ctx) return;

      const state = roomState.get(ctx.roomCode);
      if (state?.whiteboardLocked && ctx.peer.role !== 'host') {
        return emitError(
          socket,
          'WHITEBOARD_LOCKED',
          'Whiteboard is locked by the host.'
        );
      }

      roomState.clearStrokes(ctx.roomCode);
      io.to(roomChannel(ctx.roomCode)).emit('whiteboard-clear');
    });

    socket.on('whiteboard-undo', (rawPayload) => {
      if (!allow('whiteboard-admin', 30, 10_000)) {
        return emitError(socket, 'RATE_LIMITED', 'Too many undo requests.');
      }
      const ctx = requireAdmittedPeer(socket);
      if (!ctx) return;

      const state = roomState.get(ctx.roomCode);
      if (state?.whiteboardLocked && ctx.peer.role !== 'host') {
        return emitError(
          socket,
          'WHITEBOARD_LOCKED',
          'Whiteboard is locked by the host.'
        );
      }

      const parsed = socketWhiteboardUndoSchema.safeParse(rawPayload ?? {});
      if (!parsed.success) {
        return emitError(socket, 'VALIDATION_ERROR', formatZodError(parsed.error));
      }

      const strokes = roomState.undoStroke(ctx.roomCode, {
        strokeId: parsed.data.strokeId,
        userId: socket.data.user.id,
        isHost: ctx.peer.role === 'host',
      });
      io.to(roomChannel(ctx.roomCode)).emit('whiteboard-undo', { strokes });
    });

    // --- Encrypted Chat Message (AES-256-GCM at rest + optional client E2EE) ---
    socket.on('chat-message', (rawPayload) => {
      if (!allow('chat', 25, 10_000)) {
        return emitError(socket, 'RATE_LIMITED', 'Chat rate limit exceeded.');
      }
      const ctx = requireAdmittedPeer(socket);
      if (!ctx) return;

      const parsed = socketChatMessageSchema.safeParse(rawPayload);
      if (!parsed.success) {
        return emitError(socket, 'VALIDATION_ERROR', formatZodError(parsed.error));
      }

      const roomRow = repos.rooms.findByCode(ctx.roomCode);
      if (!roomRow || !roomRow.is_active) {
        return emitError(socket, 'ROOM_ENDED', 'Cannot send messages to an ended room.');
      }

      const saved = repos.messages.create({
        roomId: roomRow.id,
        senderId: socket.data.user.id,
        content: parsed.data.content,
        iv: parsed.data.iv ?? null,
        e2eeClient: parsed.data.e2eeClient,
      });

      io.to(roomChannel(ctx.roomCode)).emit('chat-message', saved);
    });

    // --- Host Controls (RBAC: host only) ---
    socket.on('host-admit-participant', (rawPayload) => {
      if (!allow('host', 40, 10_000)) {
        return emitError(socket, 'RATE_LIMITED', 'Host action rate limit exceeded.');
      }
      const ctx = requireHostPeer(socket);
      if (!ctx) return;

      const parsed = socketTargetSchema.safeParse(rawPayload);
      if (!parsed.success) {
        return emitError(socket, 'VALIDATION_ERROR', formatZodError(parsed.error));
      }

      const { targetSocketId } = parsed.data;
      const waitingEntry = roomState.removeWaiting(ctx.roomCode, targetSocketId);
      if (!waitingEntry) {
        return emitError(socket, 'WAITING_PEER_NOT_FOUND', 'Participant is no longer in the waiting room.');
      }

      const targetSocket = io.sockets.sockets.get(targetSocketId);
      if (!targetSocket) {
        notifyHostsWaitingList(ctx.roomCode);
        return;
      }

      const state = roomState.getOrCreate(ctx.roomCode, Boolean(ctx.roomRow.whiteboard_locked));
      const newPeer = {
        socketId: targetSocketId,
        userId: waitingEntry.userId,
        name: waitingEntry.name,
        avatarUrl: waitingEntry.avatarUrl ?? null,
        role: 'participant',
        audioEnabled: waitingEntry.mediaState?.audioEnabled ?? true,
        videoEnabled: waitingEntry.mediaState?.videoEnabled ?? true,
        screenSharing: waitingEntry.mediaState?.screenSharing ?? false,
        cameraStreamId: waitingEntry.mediaState?.cameraStreamId ?? null,
        screenStreamId: waitingEntry.mediaState?.screenStreamId ?? null,
        serverMuted: false,
        serverCameraDisabled: false,
      };

      roomState.addPeer(ctx.roomCode, newPeer, state.whiteboardLocked);
      repos.participants.recordJoin({
        roomId: ctx.roomRow.id,
        userId: newPeer.userId,
        socketId: targetSocketId,
        role: 'participant',
      });

      targetSocket.leave(waitingChannel(ctx.roomCode));
      targetSocket.join(roomChannel(ctx.roomCode));
      targetSocket.data.admittedFromToken = true;

      const admittedRoomToken = signRoomToken(
        {
          roomCode: ctx.roomCode,
          userId: newPeer.userId,
          role: 'participant',
          admitted: true,
        },
        config.roomTokenSecret
      );

      const otherPeers = roomState.getOtherPeers(ctx.roomCode, targetSocketId);
      const count = roomState.getParticipantCount(ctx.roomCode);

      targetSocket.emit('host-admitted', {
        roomCode: ctx.roomCode,
        roomToken: admittedRoomToken,
      });

      targetSocket.emit('room-joined', {
        room: formatRoomSummary(ctx.roomRow, count),
        self: newPeer,
        peers: otherPeers,
        waitingList: [],
        whiteboardStrokes: state.whiteboardStrokes,
        whiteboardLocked: state.whiteboardLocked,
      });

      targetSocket.to(roomChannel(ctx.roomCode)).emit('user-connected', { peer: newPeer });
      notifyHostsWaitingList(ctx.roomCode);
    });

    socket.on('host-reject-participant', (rawPayload) => {
      if (!allow('host', 40, 10_000)) {
        return emitError(socket, 'RATE_LIMITED', 'Host action rate limit exceeded.');
      }
      const ctx = requireHostPeer(socket);
      if (!ctx) return;

      const parsed = socketTargetSchema.safeParse(rawPayload);
      if (!parsed.success) {
        return emitError(socket, 'VALIDATION_ERROR', formatZodError(parsed.error));
      }

      const { targetSocketId } = parsed.data;
      const waitingEntry = roomState.removeWaiting(ctx.roomCode, targetSocketId);
      if (!waitingEntry) {
        return emitError(socket, 'WAITING_PEER_NOT_FOUND', 'Participant is not in the waiting room.');
      }

      const targetSocket = io.sockets.sockets.get(targetSocketId);
      if (targetSocket) {
        targetSocket.emit('host-rejected', {
          roomCode: ctx.roomCode,
          reason: 'The host declined your request to join.',
        });
        targetSocket.leave(waitingChannel(ctx.roomCode));
      }
      notifyHostsWaitingList(ctx.roomCode);
    });

    socket.on('host-mute-participant', (rawPayload) => {
      if (!allow('host', 40, 10_000)) {
        return emitError(socket, 'RATE_LIMITED', 'Host action rate limit exceeded.');
      }
      const ctx = requireHostPeer(socket);
      if (!ctx) return;

      const parsed = socketTargetSchema.safeParse(rawPayload);
      if (!parsed.success) {
        return emitError(socket, 'VALIDATION_ERROR', formatZodError(parsed.error));
      }

      const { targetSocketId } = parsed.data;
      const targetPeer = roomState.getPeer(ctx.roomCode, targetSocketId);
      if (!targetPeer) {
        return emitError(socket, 'PEER_NOT_FOUND', 'Target participant is not in this room.');
      }
      if (targetPeer.role === 'host') {
        return emitError(socket, 'CANNOT_MODERATE_HOST', 'Cannot moderate the room host.');
      }

      targetPeer.audioEnabled = false;
      io.to(targetSocketId).emit('host-muted-you', { byName: ctx.peer.name });
      io.to(roomChannel(ctx.roomCode)).emit('peer-media-state', buildPeerMediaStatePayload(targetPeer));
    });

    socket.on('host-disable-camera', (rawPayload) => {
      if (!allow('host', 40, 10_000)) {
        return emitError(socket, 'RATE_LIMITED', 'Host action rate limit exceeded.');
      }
      const ctx = requireHostPeer(socket);
      if (!ctx) return;

      const parsed = socketTargetSchema.safeParse(rawPayload);
      if (!parsed.success) {
        return emitError(socket, 'VALIDATION_ERROR', formatZodError(parsed.error));
      }

      const { targetSocketId } = parsed.data;
      const targetPeer = roomState.getPeer(ctx.roomCode, targetSocketId);
      if (!targetPeer) {
        return emitError(socket, 'PEER_NOT_FOUND', 'Target participant is not in this room.');
      }
      if (targetPeer.role === 'host') {
        return emitError(socket, 'CANNOT_MODERATE_HOST', 'Cannot moderate the room host.');
      }

      targetPeer.videoEnabled = false;
      io.to(targetSocketId).emit('host-camera-disabled-you', { byName: ctx.peer.name });
      io.to(roomChannel(ctx.roomCode)).emit('peer-media-state', buildPeerMediaStatePayload(targetPeer));
    });

    socket.on('host-set-server-mute', (rawPayload) => {
      if (!allow('host', 40, 10_000)) {
        return emitError(socket, 'RATE_LIMITED', 'Host action rate limit exceeded.');
      }
      const ctx = requireHostPeer(socket);
      if (!ctx) return;

      const parsed = socketHostServerMuteSchema.safeParse(rawPayload);
      if (!parsed.success) {
        return emitError(socket, 'VALIDATION_ERROR', formatZodError(parsed.error));
      }

      const { targetSocketId, muted } = parsed.data;
      const targetPeer = roomState.getPeer(ctx.roomCode, targetSocketId);
      if (!targetPeer) {
        return emitError(socket, 'PEER_NOT_FOUND', 'Target participant is not in this room.');
      }
      if (targetPeer.role === 'host') {
        return emitError(socket, 'CANNOT_MODERATE_HOST', 'Cannot server-mute the room host.');
      }

      const affectedPeers = roomState.setUserServerMuted(ctx.roomCode, targetPeer.userId, muted);
      for (const peer of affectedPeers) {
        io.to(peer.socketId).emit('host-server-mute-changed', {
          muted,
          byName: ctx.peer.name,
        });
        io.to(roomChannel(ctx.roomCode)).emit('peer-media-state', buildPeerMediaStatePayload(peer));
      }
    });

    socket.on('host-set-server-camera', (rawPayload) => {
      if (!allow('host', 40, 10_000)) {
        return emitError(socket, 'RATE_LIMITED', 'Host action rate limit exceeded.');
      }
      const ctx = requireHostPeer(socket);
      if (!ctx) return;

      const parsed = socketHostServerCameraSchema.safeParse(rawPayload);
      if (!parsed.success) {
        return emitError(socket, 'VALIDATION_ERROR', formatZodError(parsed.error));
      }

      const { targetSocketId, disabled } = parsed.data;
      const targetPeer = roomState.getPeer(ctx.roomCode, targetSocketId);
      if (!targetPeer) {
        return emitError(socket, 'PEER_NOT_FOUND', 'Target participant is not in this room.');
      }
      if (targetPeer.role === 'host') {
        return emitError(socket, 'CANNOT_MODERATE_HOST', 'Cannot lock the room host camera.');
      }

      const affectedPeers = roomState.setUserServerCameraDisabled(
        ctx.roomCode,
        targetPeer.userId,
        disabled
      );
      for (const peer of affectedPeers) {
        io.to(peer.socketId).emit('host-server-camera-changed', {
          disabled,
          byName: ctx.peer.name,
        });
        io.to(roomChannel(ctx.roomCode)).emit('peer-media-state', buildPeerMediaStatePayload(peer));
      }
    });

    socket.on('host-mute-all', (rawPayload) => {
      if (!allow('host', 20, 10_000)) {
        return emitError(socket, 'RATE_LIMITED', 'Host action rate limit exceeded.');
      }
      const ctx = requireHostPeer(socket);
      if (!ctx) return;

      const parsed = socketHostMuteAllSchema.safeParse(rawPayload ?? {});
      if (!parsed.success) {
        return emitError(socket, 'VALIDATION_ERROR', formatZodError(parsed.error));
      }

      const nonHostPeers = roomState.getNonHostPeers(ctx.roomCode);
      for (const peer of nonHostPeers) {
        peer.audioEnabled = false;
        io.to(peer.socketId).emit('host-muted-you', { byName: ctx.peer.name });
        io.to(roomChannel(ctx.roomCode)).emit('peer-media-state', buildPeerMediaStatePayload(peer));
      }
    });

    socket.on('host-toggle-whiteboard', (rawPayload) => {
      if (!allow('host', 40, 10_000)) {
        return emitError(socket, 'RATE_LIMITED', 'Host action rate limit exceeded.');
      }
      const ctx = requireHostPeer(socket);
      if (!ctx) return;

      const parsed = socketToggleWhiteboardSchema.safeParse(rawPayload);
      if (!parsed.success) {
        return emitError(socket, 'VALIDATION_ERROR', formatZodError(parsed.error));
      }

      const { locked } = parsed.data;
      repos.rooms.setWhiteboardLocked(ctx.roomRow.id, locked);
      roomState.setWhiteboardLocked(ctx.roomCode, locked);
      io.to(roomChannel(ctx.roomCode)).emit('whiteboard-lock-changed', { locked });
    });

    socket.on('host-end-meeting', () => {
      if (!allow('host', 10, 10_000)) {
        return emitError(socket, 'RATE_LIMITED', 'Host action rate limit exceeded.');
      }
      const ctx = requireHostPeer(socket);
      if (!ctx) return;

      endRoomSession(ctx.roomRow, ctx.peer.name, 'The host ended the meeting.');
    });

    socket.on('disconnect', () => {
      const removed = roomState.removeSocket(socket.id);
      if (!removed) return;

      if (removed.peer) {
        repos.participants.recordLeaveBySocket(socket.id);
        io.to(roomChannel(removed.roomCode)).emit('user-disconnected', {
          socketId: socket.id,
          userId: removed.peer.userId,
        });
      }
      if (removed.waiting) {
        notifyHostsWaitingList(removed.roomCode);
      }
    });
  });

  function disconnectUser(userId, reason = null, action = 'banned') {
    const targetUid = Number(userId);
    let disconnectedCount = 0;
    for (const sock of io.sockets.sockets.values()) {
      if (Number(sock.data?.user?.id) === targetUid) {
        disconnectedCount += 1;
        try {
          sock.emit('account-moderated', {
            action: action === 'deleted' ? 'deleted' : 'banned',
            reason: typeof reason === 'string' && reason.trim() ? reason.trim() : null,
          });
        } catch {
          // ignore emit error on closing socket
        }
        setTimeout(() => {
          try {
            sock.disconnect(true);
          } catch {
            // ignore already closed
          }
        }, 40);
      }
    }
    return disconnectedCount;
  }

  return { io, endRoomSession, disconnectUser };
}
