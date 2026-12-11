import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { z } from 'zod';
import { formatUser } from '../db/repositories.js';
import { safeResolveUploadPath } from '../lib/fileSecurity.js';
import { buildAccountModerationEmail } from '../lib/mailer.js';
import {
  adminBanUserSchema,
  adminDeleteUserSchema,
  adminUserIdParamSchema,
  formatZodError,
  roomCodeParamSchema,
} from '../lib/validation.js';

const adminUsersQuerySchema = z.object({
  search: z.string().trim().max(120).optional().default(''),
  limit: z.coerce.number().int().min(1).max(100).optional().default(50),
  offset: z.coerce.number().int().min(0).max(100_000).optional().default(0),
});

const adminRoomsQuerySchema = z.object({
  status: z.enum(['all', 'active', 'ended']).optional().default('all'),
  search: z.string().trim().max(120).optional().default(''),
  limit: z.coerce.number().int().min(1).max(100).optional().default(50),
});

function measureStorage(dbPath, uploadDir) {
  let dbBytes = 0;
  if (dbPath && dbPath !== ':memory:') {
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        const st = fs.statSync(`${dbPath}${suffix}`);
        if (st.isFile()) dbBytes += st.size;
      } catch {
        // file not present
      }
    }
  }

  let uploadsBytes = 0;
  let uploadsCount = 0;
  if (uploadDir) {
    try {
      const entries = fs.readdirSync(uploadDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        try {
          const st = fs.statSync(path.join(uploadDir, entry.name));
          uploadsBytes += st.size;
          uploadsCount += 1;
        } catch {
          // skip unreadable file
        }
      }
    } catch {
      // uploadDir does not exist yet
    }
  }

  return { dbBytes, uploadsBytes, uploadsCount };
}

function buildLast14DaysGrowth(db) {
  const days = [];
  const signupMap = new Map();
  const roomMap = new Map();

  const signupRows = db
    .prepare(`
      SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS cnt
      FROM users
      WHERE created_at >= datetime('now', '-14 days')
      GROUP BY day
    `)
    .all();
  for (const r of signupRows) signupMap.set(r.day, Number(r.cnt));

  const roomRows = db
    .prepare(`
      SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS cnt
      FROM rooms
      WHERE created_at >= datetime('now', '-14 days')
      GROUP BY day
    `)
    .all();
  for (const r of roomRows) roomMap.set(r.day, Number(r.cnt));

  const now = new Date();
  for (let i = 13; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
    const isoDate = d.toISOString().slice(0, 10);
    days.push({
      date: isoDate,
      signups: signupMap.get(isoDate) || 0,
      rooms: roomMap.get(isoDate) || 0,
    });
  }
  return days;
}

export function createAdminRouter({
  config,
  db,
  repos,
  roomState,
  telemetry,
  mailer,
  requireAuth,
  requireAdmin,
  getSocketBridge,
}) {
  const router = express.Router();

  // Strict admin security headers & auth/allowlist enforcement on every /api/v1/admin/* route
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    next();
  });
  router.use(requireAuth, requireAdmin);

  // GET /api/v1/admin/overview
  router.get('/overview', (_req, res, next) => {
    try {
      const mem = process.memoryUsage();
      const storage = measureStorage(config.dbPath, config.uploadDir);
      const liveStats = roomState.getLiveStats();
      const bridge = getSocketBridge();
      const connectedSockets = bridge?.io ? bridge.io.engine.clientsCount : 0;

      const userCount = Number(db.prepare('SELECT COUNT(*) AS c FROM users').get().c);
      const roomCount = Number(db.prepare('SELECT COUNT(*) AS c FROM rooms').get().c);
      const activeRoomDbCount = Number(
        db.prepare('SELECT COUNT(*) AS c FROM rooms WHERE is_active = 1').get().c
      );
      const participantCount = Number(
        db.prepare('SELECT COUNT(*) AS c FROM room_participants').get().c
      );
      const messageCount = Number(db.prepare('SELECT COUNT(*) AS c FROM room_messages').get().c);
      const fileCount = Number(db.prepare('SELECT COUNT(*) AS c FROM shared_files').get().c);

      const snapshot = telemetry.getSnapshot();
      const days14 = buildLast14DaysGrowth(db);

      return res.status(200).json({
        generatedAt: new Date().toISOString(),
        system: {
          uptimeSeconds: Math.floor(process.uptime()),
          nodeVersion: process.version,
          env: config.nodeEnv,
          memory: {
            rssBytes: mem.rss,
            heapUsedBytes: mem.heapUsed,
            heapTotalBytes: mem.heapTotal,
          },
          storage,
        },
        live: {
          connectedSockets,
          activeRooms: liveStats.activeRooms,
          liveParticipants: liveStats.liveParticipants,
          liveScreenShares: liveStats.liveScreenShares,
          waitingParticipants: liveStats.waitingParticipants,
        },
        counts: {
          users: userCount,
          rooms: roomCount,
          activeRooms: activeRoomDbCount,
          participants: participantCount,
          messages: messageCount,
          files: fileCount,
        },
        traffic: snapshot.traffic,
        growth: { days14 },
        topEndpoints: snapshot.topEndpoints,
        securityEvents: snapshot.securityEvents,
      });
    } catch (err) {
      return next(err);
    }
  });

  // GET /api/v1/admin/users?search=&limit=50&offset=0
  router.get('/users', (req, res, next) => {
    try {
      const parsed = adminUsersQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return res.status(400).json({
          error: formatZodError(parsed.error),
          code: 'VALIDATION_ERROR',
        });
      }

      const { search, limit, offset } = parsed.data;
      const likeTerm = `%${search.toLowerCase()}%`;
      const hasSearch = search.length > 0;

      const totalRow = hasSearch
        ? db
            .prepare(
              'SELECT COUNT(*) AS c FROM users WHERE LOWER(name) LIKE ? OR LOWER(email) LIKE ?'
            )
            .get(likeTerm, likeTerm)
        : db.prepare('SELECT COUNT(*) AS c FROM users').get();

      // Strictly excludes password_hash from SELECT
      const rows = hasSearch
        ? db
            .prepare(`
              SELECT
                u.id,
                u.name,
                u.email,
                u.is_banned,
                u.banned_at,
                u.ban_reason,
                u.created_at,
                (SELECT COUNT(*) FROM rooms r WHERE r.host_id = u.id) AS rooms_hosted,
                (SELECT COUNT(*) FROM room_participants rp WHERE rp.user_id = u.id) AS sessions_joined,
                (SELECT COUNT(*) FROM shared_files sf WHERE sf.uploader_id = u.id) AS files_uploaded
              FROM users u
              WHERE LOWER(u.name) LIKE ? OR LOWER(u.email) LIKE ?
              ORDER BY u.created_at DESC
              LIMIT ? OFFSET ?
            `)
            .all(likeTerm, likeTerm, limit, offset)
        : db
            .prepare(`
              SELECT
                u.id,
                u.name,
                u.email,
                u.is_banned,
                u.banned_at,
                u.ban_reason,
                u.created_at,
                (SELECT COUNT(*) FROM rooms r WHERE r.host_id = u.id) AS rooms_hosted,
                (SELECT COUNT(*) FROM room_participants rp WHERE rp.user_id = u.id) AS sessions_joined,
                (SELECT COUNT(*) FROM shared_files sf WHERE sf.uploader_id = u.id) AS files_uploaded
              FROM users u
              ORDER BY u.created_at DESC
              LIMIT ? OFFSET ?
            `)
            .all(limit, offset);

      const users = rows.map((row) => ({
        id: String(row.id),
        name: row.name,
        email: row.email,
        createdAt: row.created_at,
        isAdmin: config.isAdminEmail(row.email),
        isBanned: Boolean(row.is_banned),
        bannedAt: row.banned_at ?? null,
        banReason: row.ban_reason ?? null,
        roomsHosted: Number(row.rooms_hosted),
        sessionsJoined: Number(row.sessions_joined),
        filesUploaded: Number(row.files_uploaded),
      }));

      return res.status(200).json({
        total: Number(totalRow.c),
        users,
      });
    } catch (err) {
      return next(err);
    }
  });

  // POST /api/v1/admin/users/:id/ban
  router.post('/users/:id/ban', async (req, res, next) => {
    try {
      const paramParsed = adminUserIdParamSchema.safeParse(req.params);
      if (!paramParsed.success) {
        return res.status(400).json({
          error: formatZodError(paramParsed.error),
          code: 'VALIDATION_ERROR',
        });
      }

      const bodyParsed = adminBanUserSchema.safeParse(req.body);
      if (!bodyParsed.success) {
        return res.status(400).json({
          error: formatZodError(bodyParsed.error),
          code: 'VALIDATION_ERROR',
        });
      }

      const targetId = paramParsed.data.id;
      const targetRow = repos.users.findById(targetId);
      if (!targetRow) {
        return res.status(404).json({ error: 'User account not found.', code: 'USER_NOT_FOUND' });
      }

      if (
        Number(targetRow.id) === Number(req.user.id) ||
        config.isAdminEmail(targetRow.email)
      ) {
        return res.status(400).json({
          error: 'Administrator accounts cannot be suspended.',
          code: 'CANNOT_MODERATE_ADMIN',
        });
      }

      const { banned, reason } = bodyParsed.data;
      const cleanReason = reason && reason.trim() ? reason.trim() : null;
      const updatedRow = repos.users.setBanned(targetRow.id, {
        banned,
        reason: cleanReason,
      });

      if (banned) {
        const bridge = getSocketBridge();
        bridge?.disconnectUser?.(targetRow.id, cleanReason, 'banned');
      }

      if (telemetry) {
        telemetry.recordSecurityEvent({
          code: banned ? 'ADMIN_USER_BANNED' : 'ADMIN_USER_UNBANNED',
          target: `/api/v1/admin/users/${targetRow.id}/ban`,
          ip: req.ip || req.socket?.remoteAddress || '',
        });
        res.locals._secEventRecorded = true;
      }

      let emailSent = false;
      if (mailer?.isConfigured) {
        try {
          const mail = buildAccountModerationEmail({
            name: updatedRow.name,
            action: banned ? 'banned' : 'unbanned',
            reason: cleanReason,
            from: config.smtpFrom,
          });
          await mailer.sendMail({
            ...mail,
            to: updatedRow.email,
          });
          emailSent = true;
        } catch (mailErr) {
          console.error(
            `[Cadence Mailer] Failed to send moderation email: ${mailErr?.message || 'unknown error'}`
          );
        }
      }

      return res.status(200).json({
        ok: true,
        user: {
          ...formatUser(updatedRow),
          isAdmin: config.isAdminEmail(updatedRow.email),
        },
        emailSent,
      });
    } catch (err) {
      return next(err);
    }
  });

  // DELETE /api/v1/admin/users/:id
  router.delete('/users/:id', async (req, res, next) => {
    try {
      const paramParsed = adminUserIdParamSchema.safeParse(req.params);
      if (!paramParsed.success) {
        return res.status(400).json({
          error: formatZodError(paramParsed.error),
          code: 'VALIDATION_ERROR',
        });
      }

      const bodyParsed = adminDeleteUserSchema.safeParse(req.body ?? {});
      if (!bodyParsed.success) {
        return res.status(400).json({
          error: formatZodError(bodyParsed.error),
          code: 'VALIDATION_ERROR',
        });
      }

      const targetId = paramParsed.data.id;
      const targetRow = repos.users.findById(targetId);
      if (!targetRow) {
        return res.status(404).json({ error: 'User account not found.', code: 'USER_NOT_FOUND' });
      }

      if (
        Number(targetRow.id) === Number(req.user.id) ||
        config.isAdminEmail(targetRow.email)
      ) {
        return res.status(400).json({
          error: 'Administrator accounts cannot be deleted.',
          code: 'CANNOT_MODERATE_ADMIN',
        });
      }

      const { reason } = bodyParsed.data;
      const cleanReason = reason && reason.trim() ? reason.trim() : null;
      const captured = {
        id: String(targetRow.id),
        name: targetRow.name,
        email: targetRow.email,
      };

      const bridge = getSocketBridge();
      const activeHostedRooms = repos.rooms.listActiveByHost(targetRow.id);
      for (const roomRow of activeHostedRooms) {
        if (bridge?.endRoomSession) {
          bridge.endRoomSession(
            roomRow,
            'Studio Administrator',
            'Room closed because the host account was removed.'
          );
        } else {
          roomState.clearRoom(roomRow.room_code);
        }
      }
      bridge?.disconnectUser?.(targetRow.id, cleanReason, 'deleted');

      const { storageNames } = repos.users.deleteById(targetRow.id);
      for (const storageName of storageNames) {
        try {
          const diskPath = safeResolveUploadPath(config.uploadDir, storageName);
          await fs.promises.unlink(diskPath);
        } catch {
          // Ignore missing or already-removed upload files
        }
      }

      if (telemetry) {
        telemetry.recordSecurityEvent({
          code: 'ADMIN_USER_DELETED',
          target: `/api/v1/admin/users/${captured.id}`,
          ip: req.ip || req.socket?.remoteAddress || '',
        });
        res.locals._secEventRecorded = true;
      }

      let emailSent = false;
      if (mailer?.isConfigured) {
        try {
          const mail = buildAccountModerationEmail({
            name: captured.name,
            action: 'deleted',
            reason: cleanReason,
            from: config.smtpFrom,
          });
          await mailer.sendMail({
            ...mail,
            to: captured.email,
          });
          emailSent = true;
        } catch (mailErr) {
          console.error(
            `[Cadence Mailer] Failed to send deletion notification email: ${mailErr?.message || 'unknown error'}`
          );
        }
      }

      return res.status(200).json({
        ok: true,
        deletedUserId: captured.id,
        emailSent,
      });
    } catch (err) {
      return next(err);
    }
  });

  // GET /api/v1/admin/rooms?status=all|active|ended&search=&limit=50
  router.get('/rooms', (req, res, next) => {
    try {
      const parsed = adminRoomsQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return res.status(400).json({
          error: formatZodError(parsed.error),
          code: 'VALIDATION_ERROR',
        });
      }

      const { status, search, limit } = parsed.data;
      const whereClauses = [];
      const params = [];

      if (status === 'active') {
        whereClauses.push('r.is_active = 1');
      } else if (status === 'ended') {
        whereClauses.push('r.is_active = 0');
      }

      if (search.length > 0) {
        const likeTerm = `%${search.toLowerCase()}%`;
        whereClauses.push(
          '(LOWER(r.room_code) LIKE ? OR LOWER(r.title) LIKE ? OR LOWER(u.name) LIKE ? OR LOWER(u.email) LIKE ?)'
        );
        params.push(likeTerm, likeTerm, likeTerm, likeTerm);
      }

      const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

      const totalRow = db
        .prepare(`
          SELECT COUNT(*) AS c
          FROM rooms r
          JOIN users u ON u.id = r.host_id
          ${whereSql}
        `)
        .get(...params);

      const rows = db
        .prepare(`
          SELECT
            r.id,
            r.room_code,
            r.title,
            u.name AS host_name,
            u.email AS host_email,
            r.is_active,
            CASE WHEN r.password_hash IS NOT NULL AND LENGTH(r.password_hash) > 0 THEN 1 ELSE 0 END AS has_password,
            r.waiting_room_enabled,
            r.whiteboard_locked,
            r.created_at,
            r.ended_at,
            (SELECT COUNT(*) FROM room_participants rp WHERE rp.room_id = r.id) AS total_participants,
            (SELECT COUNT(*) FROM room_messages rm WHERE rm.room_id = r.id) AS message_count,
            (SELECT COUNT(*) FROM shared_files sf WHERE sf.room_id = r.id) AS file_count
          FROM rooms r
          JOIN users u ON u.id = r.host_id
          ${whereSql}
          ORDER BY r.is_active DESC, r.created_at DESC
          LIMIT ?
        `)
        .all(...params, limit);

      const rooms = rows.map((row) => {
        const live = roomState.getRoomLiveMetrics(row.room_code);
        return {
          id: String(row.id),
          roomCode: row.room_code,
          title: row.title,
          hostName: row.host_name,
          hostEmail: row.host_email,
          isActive: Boolean(row.is_active),
          hasPassword: Boolean(row.has_password),
          waitingRoomEnabled: Boolean(row.waiting_room_enabled),
          whiteboardLocked: Boolean(row.whiteboard_locked),
          liveParticipants: live.liveParticipants,
          liveScreenShares: live.liveScreenShares,
          totalParticipants: Number(row.total_participants),
          messageCount: Number(row.message_count),
          fileCount: Number(row.file_count),
          createdAt: row.created_at,
          endedAt: row.ended_at ?? null,
        };
      });

      return res.status(200).json({
        total: Number(totalRow.c),
        rooms,
      });
    } catch (err) {
      return next(err);
    }
  });

  // POST /api/v1/admin/rooms/:code/force-end
  router.post('/rooms/:code/force-end', (req, res, next) => {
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

      const bridge = getSocketBridge();
      if (bridge?.endRoomSession) {
        bridge.endRoomSession(
          roomRow,
          'Studio Administrator',
          'Room closed by studio administrator.'
        );
      } else {
        repos.rooms.endRoom(roomRow.id);
        roomState.clearRoom(roomRow.room_code);
      }

      return res.status(200).json({ ok: true, roomCode: roomRow.room_code });
    } catch (err) {
      return next(err);
    }
  });

  // GET /api/v1/admin/database — Zero-Knowledge encryption & storage audit (NO plaintext decryption!)
  router.get('/database', (_req, res, next) => {
    try {
      const tableNames = [
        'users',
        'rooms',
        'room_participants',
        'room_messages',
        'shared_files',
      ];
      const tables = tableNames.map((name) => ({
        name,
        rowCount: Number(db.prepare(`SELECT COUNT(*) AS c FROM ${name}`).get().c),
      }));

      // Strictly metadata & ciphertext byte length — NEVER selects or decrypts message body
      const msgRows = db
        .prepare(`
          SELECT
            m.id,
            r.room_code,
            u.name AS sender_name,
            m.e2ee_client,
            CASE WHEN LENGTH(m.iv_vector) >= 24 THEN 1 ELSE 0 END AS has_iv,
            CASE WHEN LENGTH(m.auth_tag) >= 32 THEN 1 ELSE 0 END AS has_auth_tag,
            LENGTH(m.encrypted_content) AS cipher_bytes,
            m.created_at
          FROM room_messages m
          JOIN rooms r ON r.id = m.room_id
          JOIN users u ON u.id = m.sender_id
          ORDER BY m.id DESC
          LIMIT 50
        `)
        .all();

      const encryptedMessagesAudit = msgRows.map((row) => ({
        id: String(row.id),
        roomCode: row.room_code,
        senderName: row.sender_name,
        e2eeClient: Boolean(row.e2ee_client),
        hasIv: Boolean(row.has_iv),
        hasAuthTag: Boolean(row.has_auth_tag),
        cipherBytes: Number(row.cipher_bytes),
        createdAt: row.created_at,
      }));

      const fileRows = db
        .prepare(`
          SELECT
            f.id,
            r.room_code,
            u.name AS uploader_name,
            f.file_name,
            f.file_size,
            f.mime_type,
            f.created_at
          FROM shared_files f
          JOIN rooms r ON r.id = f.room_id
          JOIN users u ON u.id = f.uploader_id
          ORDER BY f.id DESC
          LIMIT 50
        `)
        .all();

      const files = fileRows.map((row) => ({
        id: String(row.id),
        roomCode: row.room_code,
        uploaderName: row.uploader_name,
        fileName: row.file_name,
        fileSize: Number(row.file_size),
        mimeType: row.mime_type,
        createdAt: row.created_at,
      }));

      return res.status(200).json({
        tables,
        encryptedMessagesAudit,
        files,
      });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
