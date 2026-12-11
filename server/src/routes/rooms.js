import crypto from 'node:crypto';
import fs from 'node:fs';
import express from 'express';
import multer from 'multer';
import { generateRoomCode, hashPassword, verifyPassword } from '../lib/crypto.js';
import { signRoomToken } from '../lib/tokens.js';
import { safeResolveUploadPath, validateUploadedFile } from '../lib/fileSecurity.js';
import { buildRoomInviteEmail } from '../lib/mailer.js';
import {
  formatRoomPublicInfo,
  formatRoomSummary,
} from '../db/repositories.js';
import {
  createRoomSchema,
  formatZodError,
  inviteEmailSchema,
  roomCodeParamSchema,
  roomFileParamsSchema,
  verifyRoomSchema,
} from '../lib/validation.js';
import { roomChannel } from '../realtime/socketServer.js';

function encodeContentDispositionFilename(name) {
  const asciiFallback = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const utf8Encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${utf8Encoded}`;
}

function normalizeTurnEntries(raw) {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? [raw] : [];
  const entries = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const rawUrls = Array.isArray(item.urls)
      ? item.urls
      : typeof item.urls === 'string'
        ? [item.urls]
        : [];
    const turnOnly = Array.from(
      new Set(
        rawUrls
          .map((u) => String(u).trim())
          .filter((u) => /^turns?:/i.test(u))
      )
    );
    if (turnOnly.length === 0) continue;
    const entry = { urls: turnOnly };
    if (typeof item.username === 'string' && item.username) {
      entry.username = item.username;
    }
    if (typeof item.credential === 'string' && item.credential) {
      entry.credential = item.credential;
    }
    entries.push(entry);
  }
  return entries;
}

export function createRoomsRouter({
  config,
  repos,
  roomState,
  telemetry,
  mailer,
  requireAuth,
  requireRoomAccess,
  roomVerifyLimiter,
  uploadLimiter,
  inviteLimiter,
  getSocketBridge,
}) {
  const router = express.Router();

  // Memory storage so we validate magic bytes BEFORE touching disk
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: config.maxUploadBytes,
      files: 1,
    },
  });

  function allocateUniqueRoomCode() {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const code = generateRoomCode();
      if (!repos.rooms.findByCode(code)) return code;
    }
    throw new Error('Unable to allocate unique room code.');
  }

  // POST /api/v1/rooms/create (auth)
  router.post('/create', requireAuth, async (req, res, next) => {
    try {
      if (config.emailVerificationActive && !req.user.emailVerifiedAt) {
        return res.status(403).json({
          error: 'Please verify your email address before creating a studio room.',
          code: 'EMAIL_UNVERIFIED',
        });
      }

      const parsed = createRoomSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: formatZodError(parsed.error),
          code: 'VALIDATION_ERROR',
        });
      }

      const { title, password, waitingRoomEnabled, whiteboardLocked } = parsed.data;
      const roomCode = allocateUniqueRoomCode();
      const passwordHash = password ? await hashPassword(password) : null;

      const roomRow = repos.rooms.create({
        roomCode,
        hostId: req.user.id,
        title,
        passwordHash,
        waitingRoomEnabled,
        whiteboardLocked,
      });

      const room = formatRoomSummary(roomRow, 0);
      const roomToken = signRoomToken(
        {
          roomCode: room.roomCode,
          userId: req.user.id,
          role: 'host',
          admitted: true,
        },
        config.roomTokenSecret
      );

      return res.status(201).json({ room, roomToken });
    } catch (err) {
      return next(err);
    }
  });

  // GET /api/v1/rooms (auth)
  router.get('/', requireAuth, (req, res, next) => {
    try {
      const rows = repos.rooms.listForUser(req.user.id);
      const rooms = rows.map((row) =>
        formatRoomSummary(row, roomState.getParticipantCount(row.room_code))
      );
      return res.status(200).json({ rooms });
    } catch (err) {
      return next(err);
    }
  });

  // GET /api/v1/rooms/:code (public metadata for pre-join lobby)
  router.get('/:code', (req, res) => {
    const parsed = roomCodeParamSchema.safeParse(req.params);
    if (!parsed.success) {
      return res.status(400).json({
        error: formatZodError(parsed.error),
        code: 'INVALID_ROOM_CODE',
      });
    }

    const roomRow = repos.rooms.findByCode(parsed.data.code);
    if (!roomRow) {
      return res.status(404).json({ error: 'Room not found.', code: 'ROOM_NOT_FOUND' });
    }

    const count = roomState.getParticipantCount(roomRow.room_code);
    return res.status(200).json({
      room: formatRoomPublicInfo(roomRow, count),
    });
  });

  // POST /api/v1/rooms/:code/verify (auth)
  router.post('/:code/verify', roomVerifyLimiter, requireAuth, async (req, res, next) => {
    try {
      const paramParsed = roomCodeParamSchema.safeParse(req.params);
      if (!paramParsed.success) {
        return res.status(400).json({
          error: formatZodError(paramParsed.error),
          code: 'INVALID_ROOM_CODE',
        });
      }

      const bodyParsed = verifyRoomSchema.safeParse(req.body ?? {});
      if (!bodyParsed.success) {
        return res.status(400).json({
          error: formatZodError(bodyParsed.error),
          code: 'VALIDATION_ERROR',
        });
      }

      const roomRow = repos.rooms.findByCode(paramParsed.data.code);
      if (!roomRow) {
        return res.status(404).json({ error: 'Room not found.', code: 'ROOM_NOT_FOUND' });
      }
      if (!roomRow.is_active) {
        return res.status(410).json({ error: 'This meeting has already ended.', code: 'ROOM_ENDED' });
      }

      const isHost = Number(roomRow.host_id) === Number(req.user.id);

      // Host bypasses password check; participants must match room password if set
      if (!isHost && roomRow.password_hash) {
        const providedPassword = bodyParsed.data.password || '';
        const valid = await verifyPassword(providedPassword, roomRow.password_hash);
        if (!valid) {
          return res.status(403).json({
            error: 'Incorrect room password.',
            code: 'WRONG_ROOM_PASSWORD',
          });
        }
      }

      const role = isHost ? 'host' : 'participant';
      const alreadyAdmitted = roomState.isUserAdmitted(roomRow.room_code, req.user.id);
      const waitingApproval =
        !isHost && Boolean(roomRow.waiting_room_enabled) && !alreadyAdmitted;

      const roomToken = signRoomToken(
        {
          roomCode: roomRow.room_code,
          userId: req.user.id,
          role,
          admitted: !waitingApproval,
        },
        config.roomTokenSecret
      );

      const count = roomState.getParticipantCount(roomRow.room_code);
      return res.status(200).json({
        verified: true,
        room: formatRoomSummary(roomRow, count),
        role,
        roomToken,
        waitingApproval,
      });
    } catch (err) {
      return next(err);
    }
  });

  // POST /api/v1/rooms/:code/upload (auth + x-room-token)
  router.post(
    '/:code/upload',
    uploadLimiter,
    requireAuth,
    (req, res, next) => {
      const parsed = roomCodeParamSchema.safeParse(req.params);
      if (!parsed.success) {
        return res.status(400).json({
          error: formatZodError(parsed.error),
          code: 'INVALID_ROOM_CODE',
        });
      }
      req.params.code = parsed.data.code;
      return next();
    },
    requireRoomAccess,
    (req, res, next) => {
      upload.single('file')(req, res, (err) => {
        if (err) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            const limitMb = Math.round(config.maxUploadBytes / (1024 * 1024));
            return res.status(413).json({
              error: `This file is too large. Please upload a file smaller than ${limitMb} MB.`,
              code: 'FILE_TOO_LARGE',
            });
          }
          return res.status(400).json({
            error: err.message || 'We could not upload this file. Please try again.',
            code: 'UPLOAD_ERROR',
          });
        }
        return next();
      });
    },
    async (req, res, next) => {
      try {
        if (!req.room.is_active) {
          return res.status(410).json({ error: 'Cannot upload to an ended room.', code: 'ROOM_ENDED' });
        }

        if (!req.file) {
          return res.status(400).json({
            error: 'Please select a file to upload.',
            code: 'FILE_REQUIRED',
          });
        }

        const validation = validateUploadedFile({
          originalname: req.file.originalname,
          mimetype: req.file.mimetype,
          buffer: req.file.buffer,
        });

        if (!validation.ok) {
          if (telemetry) {
            telemetry.recordSecurityEvent({
              code: 'FILE_SPOOF_BLOCKED',
              target: req.originalUrl || req.url,
              ip: req.ip || req.socket?.remoteAddress || '',
            });
            res.locals._secEventRecorded = true;
          }
          return res.status(400).json({
            error: validation.reason,
            code: 'INVALID_FILE_TYPE',
            ...(validation.detailCode ? { detailCode: validation.detailCode } : {}),
          });
        }

        await fs.promises.mkdir(config.uploadDir, { recursive: true });
        const diskPath = safeResolveUploadPath(config.uploadDir, validation.storageName);
        await fs.promises.writeFile(diskPath, req.file.buffer, { flag: 'wx' });

        const fileRecord = repos.files.create({
          roomId: req.room.id,
          roomCode: req.room.room_code,
          uploaderId: req.user.id,
          fileName: validation.safeDisplayName,
          fileSize: req.file.buffer.length,
          mimeType: validation.mimeType,
          storageName: validation.storageName,
        });

        const bridge = getSocketBridge();
        if (bridge?.io) {
          bridge.io.to(roomChannel(req.room.room_code)).emit('file-shared', fileRecord);
        }

        return res.status(201).json({ file: fileRecord });
      } catch (err) {
        return next(err);
      }
    }
  );

  // GET /api/v1/rooms/:code/files/:fileId (auth via cookie/header + x-room-token header)
  router.get(
    '/:code/files/:fileId',
    requireAuth,
    (req, res, next) => {
      const parsed = roomFileParamsSchema.safeParse(req.params);
      if (!parsed.success) {
        return res.status(400).json({
          error: formatZodError(parsed.error),
          code: 'VALIDATION_ERROR',
        });
      }
      req.params.code = parsed.data.code;
      req.validatedFileId = parsed.data.fileId;
      return next();
    },
    requireRoomAccess,
    (req, res, next) => {
      try {
        const fileRow = repos.files.findByIdAndRoom(req.validatedFileId, req.room.id);
        if (!fileRow) {
          return res.status(404).json({ error: 'Shared file not found.', code: 'FILE_NOT_FOUND' });
        }

        const diskPath = safeResolveUploadPath(config.uploadDir, fileRow.storage_name);
        if (!fs.existsSync(diskPath)) {
          return res.status(404).json({ error: 'File payload missing from storage.', code: 'FILE_MISSING' });
        }

        res.setHeader('Content-Type', fileRow.mime_type);
        res.setHeader('Content-Disposition', encodeContentDispositionFilename(fileRow.file_name));
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, no-store');

        const stream = fs.createReadStream(diskPath);
        stream.on('error', (err) => next(err));
        return stream.pipe(res);
      } catch (err) {
        return next(err);
      }
    }
  );

  // GET /api/v1/rooms/:code/ice-servers (auth + x-room-token)
  // Serves STUN + configured TURN relay credentials ONLY to authenticated, admitted room participants
  router.get(
    '/:code/ice-servers',
    requireAuth,
    (req, res, next) => {
      const parsed = roomCodeParamSchema.safeParse(req.params);
      if (!parsed.success) {
        return res.status(400).json({
          error: formatZodError(parsed.error),
          code: 'INVALID_ROOM_CODE',
        });
      }
      req.params.code = parsed.data.code;
      return next();
    },
    requireRoomAccess,
    async (req, res) => {
      const iceServers = [
        {
          urls: [
            'stun:stun.l.google.com:19302',
            'stun:stun1.l.google.com:19302',
          ],
        },
      ];

      // Mode A: Static TURN credentials
      if (config.turnUrls?.length > 0 && config.turnUsername && config.turnCredential) {
        iceServers.push({
          urls: config.turnUrls,
          username: config.turnUsername,
          credential: config.turnCredential,
        });
      }
      // Mode B: Ephemeral HMAC-SHA1 TURN REST credentials (coturn use-auth-secret)
      else if (config.turnUrls?.length > 0 && config.turnStaticAuthSecret) {
        const ttl = config.turnTtlSeconds || 3600;
        const expiry = Math.floor(Date.now() / 1000) + ttl;
        const username = `${expiry}:${req.user.id}`;
        const credential = crypto
          .createHmac('sha1', config.turnStaticAuthSecret)
          .update(username)
          .digest('base64');
        iceServers.push({
          urls: config.turnUrls,
          username,
          credential,
        });
      }
      // Mode C: Cloudflare Calls TURN API
      else if (config.cloudflareTurnKeyId && config.cloudflareTurnApiToken) {
        try {
          const ttl = config.turnTtlSeconds || 3600;
          const cfRes = await fetch(
            `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(config.cloudflareTurnKeyId)}/credentials/generate`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${config.cloudflareTurnApiToken}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ ttl }),
              signal: AbortSignal.timeout(3000),
            }
          );
          if (cfRes.ok) {
            const data = await cfRes.json();
            iceServers.push(...normalizeTurnEntries(data?.iceServers));
          }
        } catch {
          // Safe fallback to Google STUN only on upstream timeout/error
        }
      }
      // Mode D: Metered TURN API
      else if (config.meteredTurnDomain && config.meteredTurnApiKey) {
        try {
          const domain = config.meteredTurnDomain
            .replace(/^https?:\/\//i, '')
            .replace(/\/+$/, '');
          const meteredRes = await fetch(
            `https://${domain}/api/v1/turn/credentials?apiKey=${encodeURIComponent(config.meteredTurnApiKey)}`,
            {
              signal: AbortSignal.timeout(3000),
            }
          );
          if (meteredRes.ok) {
            const data = await meteredRes.json();
            iceServers.push(...normalizeTurnEntries(data));
          }
        } catch {
          // Safe fallback to Google STUN only on upstream timeout/error
        }
      }
      // Fallback: TURN_URLS configured without username/secret (keep existing behavior if only urls provided)
      else if (config.turnUrls?.length > 0) {
        const turnEntry = { urls: config.turnUrls };
        if (config.turnUsername) turnEntry.username = config.turnUsername;
        if (config.turnCredential) turnEntry.credential = config.turnCredential;
        iceServers.push(turnEntry);
      }

      res.setHeader('Cache-Control', 'private, no-store');
      return res.status(200).json({ iceServers });
    }
  );

  // GET /api/v1/rooms/:code/history (auth + x-room-token)
  router.get(
    '/:code/history',
    requireAuth,
    (req, res, next) => {
      const parsed = roomCodeParamSchema.safeParse(req.params);
      if (!parsed.success) {
        return res.status(400).json({
          error: formatZodError(parsed.error),
          code: 'INVALID_ROOM_CODE',
        });
      }
      req.params.code = parsed.data.code;
      return next();
    },
    requireRoomAccess,
    (req, res, next) => {
      try {
        const messages = repos.messages.listByRoomId(req.room.id);
        const files = repos.files.listByRoomId(req.room.id, req.room.room_code);
        const liveState = roomState.get(req.room.room_code);
        const whiteboardLocked = liveState
          ? liveState.whiteboardLocked
          : Boolean(req.room.whiteboard_locked);

        return res.status(200).json({
          messages,
          files,
          whiteboardLocked,
        });
      } catch (err) {
        return next(err);
      }
    }
  );

  // POST /api/v1/rooms/:code/invite-email (auth, CSRF-protected, dedicated invite rate limit)
  router.post(
    '/:code/invite-email',
    requireAuth,
    ...(inviteLimiter ? [inviteLimiter] : []),
    async (req, res, next) => {
      try {
        const paramParsed = roomCodeParamSchema.safeParse(req.params);
        if (!paramParsed.success) {
          return res.status(400).json({
            error: formatZodError(paramParsed.error),
            code: 'INVALID_ROOM_CODE',
          });
        }

        const bodyParsed = inviteEmailSchema.safeParse(req.body);
        if (!bodyParsed.success) {
          return res.status(400).json({
            error: formatZodError(bodyParsed.error),
            code: 'VALIDATION_ERROR',
          });
        }

        const roomRow = repos.rooms.findByCode(paramParsed.data.code);
        if (!roomRow) {
          return res.status(404).json({ error: 'Room not found.', code: 'ROOM_NOT_FOUND' });
        }
        if (!roomRow.is_active) {
          return res.status(410).json({
            error: 'Cannot send invitations for a meeting that has already ended.',
            code: 'ROOM_ENDED',
          });
        }

        // Anti-phishing validation: inviteUrl must point to THIS studio origin AND THIS exact room path
        let parsedUrl;
        try {
          parsedUrl = new URL(bodyParsed.data.inviteUrl);
        } catch {
          return res.status(400).json({
            error: 'Invite link must be a valid URL for this room.',
            code: 'INVALID_INVITE_URL',
          });
        }

        const allowedOriginSet = new Set(config.allowedOrigins || []);
        if (config.publicUrl) allowedOriginSet.add(config.publicUrl);
        const host = req.get('host');
        if (host) {
          try {
            allowedOriginSet.add(new URL(`${req.protocol}://${host}`).origin);
          } catch {
            // ignore malformed host header
          }
        }

        const isAllowedProtocol =
          parsedUrl.protocol === 'http:' || parsedUrl.protocol === 'https:';
        const isAllowedOrigin = allowedOriginSet.has(parsedUrl.origin);
        const normalizedPath = parsedUrl.pathname.replace(/\/+$/, '');
        const expectedLobbyPath = `/room/${roomRow.room_code}/lobby`;
        const expectedJoinPath = `/join/${roomRow.room_code}`;
        const isAllowedPath =
          normalizedPath.toUpperCase() === expectedLobbyPath.toUpperCase() ||
          normalizedPath.toUpperCase() === expectedJoinPath.toUpperCase();

        if (!isAllowedProtocol || !isAllowedOrigin || !isAllowedPath) {
          if (telemetry) {
            telemetry.recordSecurityEvent({
              code: 'INVALID_INVITE_URL',
              target: `/api/v1/rooms/${roomRow.room_code}/invite-email`,
              ip: req.ip || req.socket?.remoteAddress || '',
            });
            res.locals._secEventRecorded = true;
          }
          return res.status(400).json({
            error: 'Invite link must belong to this Cadence Studio instance and match this room.',
            code: 'INVALID_INVITE_URL',
          });
        }

        if (!mailer?.isConfigured) {
          return res.status(503).json({
            error: 'Email delivery is not configured on this server.',
            code: 'SMTP_NOT_CONFIGURED',
          });
        }

        // Preserve any #k=... client E2EE key fragment intact
        const safeInviteUrl = `${parsedUrl.origin}${normalizedPath}${parsedUrl.hash || ''}`;
        const mail = buildRoomInviteEmail({
          hostName: req.user.name,
          roomTitle: roomRow.title,
          roomCode: roomRow.room_code,
          inviteUrl: safeInviteUrl,
          hasPassword: Boolean(roomRow.password_hash),
          personalNote: bodyParsed.data.personalNote || null,
          from: config.smtpFrom,
        });

        await mailer.sendMail({
          ...mail,
          to: bodyParsed.data.email,
        });

        return res.status(200).json({ ok: true, emailSent: true });
      } catch (err) {
        return next(err);
      }
    }
  );

  // POST /api/v1/rooms/:code/end (auth, host only)
  router.post('/:code/end', requireAuth, (req, res, next) => {
    try {
      const parsed = roomCodeParamSchema.safeParse(req.params);
      if (!parsed.success) {
        return res.status(400).json({
          error: formatZodError(parsed.error),
          code: 'INVALID_ROOM_CODE',
        });
      }

      const roomRow = repos.rooms.findByCode(parsed.data.code);
      if (!roomRow) {
        return res.status(404).json({ error: 'Room not found.', code: 'ROOM_NOT_FOUND' });
      }

      if (Number(roomRow.host_id) !== Number(req.user.id)) {
        return res.status(403).json({
          error: 'Only the room host can end the meeting.',
          code: 'FORBIDDEN_HOST_ACTION',
        });
      }

      const bridge = getSocketBridge();
      if (bridge?.endRoomSession) {
        bridge.endRoomSession(roomRow, req.user.name, 'The host ended the meeting.');
      } else {
        repos.rooms.endRoom(roomRow.id);
        roomState.clearRoom(roomRow.room_code);
      }

      return res.status(200).json({ ok: true });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
