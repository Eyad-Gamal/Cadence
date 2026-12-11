import { encryptMessage, decryptMessage } from '../lib/crypto.js';

export function formatUser(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    name: row.name,
    email: row.email,
    avatarUrl: row.avatar_url ?? null,
    emailVerifiedAt: row.email_verified_at ?? null,
    isBanned: Boolean(row.is_banned),
    bannedAt: row.banned_at ?? null,
    banReason: row.ban_reason ?? null,
    createdAt: row.created_at,
  };
}

export function formatRoomSummary(row, participantCount = 0) {
  if (!row) return null;
  return {
    id: String(row.id),
    roomCode: row.room_code,
    title: row.title,
    hostId: String(row.host_id),
    hostName: row.host_name ?? '',
    hasPassword: Boolean(row.password_hash),
    isActive: Boolean(row.is_active),
    waitingRoomEnabled: Boolean(row.waiting_room_enabled),
    whiteboardLocked: Boolean(row.whiteboard_locked),
    participantCount,
    createdAt: row.created_at,
    endedAt: row.ended_at ?? null,
  };
}

export function formatRoomPublicInfo(row, participantCount = 0) {
  if (!row) return null;
  return {
    roomCode: row.room_code,
    title: row.title,
    hostName: row.host_name ?? '',
    hasPassword: Boolean(row.password_hash),
    isActive: Boolean(row.is_active),
    waitingRoomEnabled: Boolean(row.waiting_room_enabled),
    whiteboardLocked: Boolean(row.whiteboard_locked),
    participantCount,
  };
}

export function formatSharedFile(row, roomCode) {
  if (!row) return null;
  return {
    id: String(row.id),
    roomCode: roomCode ?? row.room_code,
    uploaderId: String(row.uploader_id),
    uploaderName: row.uploader_name ?? '',
    fileName: row.file_name,
    fileSize: Number(row.file_size),
    mimeType: row.mime_type,
    fileUrl: row.file_url,
    createdAt: row.created_at,
  };
}

export function createRepositories(db, encryptionKey) {
  const users = {
    create({ name, email, passwordHash, avatarUrl = null }) {
      const now = new Date().toISOString();
      const stmt = db.prepare(`
        INSERT INTO users (name, email, password_hash, avatar_url, created_at)
        VALUES (?, ?, ?, ?, ?)
      `);
      const result = stmt.run(name, email, passwordHash, avatarUrl, now);
      return users.findById(Number(result.lastInsertRowid));
    },

    findById(id) {
      const row = db
        .prepare(
          'SELECT id, name, email, password_hash, avatar_url, email_verified_at, email_verification_sent_at, is_banned, banned_at, ban_reason, created_at FROM users WHERE id = ?'
        )
        .get(Number(id));
      return row || null;
    },

    findByEmail(email) {
      const row = db
        .prepare(
          'SELECT id, name, email, password_hash, avatar_url, email_verified_at, email_verification_sent_at, is_banned, banned_at, ban_reason, created_at FROM users WHERE email = ?'
        )
        .get(email);
      return row || null;
    },

    setBanned(userId, { banned, reason = null }) {
      const uid = Number(userId);
      if (banned) {
        const now = new Date().toISOString();
        const cleanReason = typeof reason === 'string' && reason.trim() ? reason.trim().slice(0, 300) : null;
        db.prepare(
          'UPDATE users SET is_banned = 1, banned_at = ?, ban_reason = ? WHERE id = ?'
        ).run(now, cleanReason, uid);
      } else {
        db.prepare(
          'UPDATE users SET is_banned = 0, banned_at = NULL, ban_reason = NULL WHERE id = ?'
        ).run(uid);
      }
      return users.findById(uid);
    },

    deleteById(userId) {
      const uid = Number(userId);
      const hostedRooms = db
        .prepare('SELECT id, room_code FROM rooms WHERE host_id = ?')
        .all(uid);
      const hostedRoomIds = hostedRooms.map((r) => Number(r.id));

      const fileRows = db
        .prepare(`
          SELECT DISTINCT sf.storage_name
          FROM shared_files sf
          LEFT JOIN rooms r ON r.id = sf.room_id
          WHERE sf.uploader_id = ? OR r.host_id = ?
        `)
        .all(uid, uid);
      const storageNames = fileRows
        .map((r) => r.storage_name)
        .filter((s) => typeof s === 'string' && s.length > 0);

      db.exec('BEGIN');
      try {
        for (const rid of hostedRoomIds) {
          db.prepare('DELETE FROM shared_files WHERE room_id = ?').run(rid);
          db.prepare('DELETE FROM room_messages WHERE room_id = ?').run(rid);
          db.prepare('DELETE FROM room_participants WHERE room_id = ?').run(rid);
        }
        db.prepare('DELETE FROM shared_files WHERE uploader_id = ?').run(uid);
        db.prepare('DELETE FROM room_messages WHERE sender_id = ?').run(uid);
        db.prepare('DELETE FROM room_participants WHERE user_id = ?').run(uid);
        db.prepare('DELETE FROM rooms WHERE host_id = ?').run(uid);
        const delResult = db.prepare('DELETE FROM users WHERE id = ?').run(uid);
        db.exec('COMMIT');
        return {
          deleted: Number(delResult.changes) > 0,
          storageNames,
          hostedRoomCodes: hostedRooms.map((r) => r.room_code),
        };
      } catch (err) {
        try {
          db.exec('ROLLBACK');
        } catch {
          // ignore rollback error
        }
        throw err;
      }
    },

    setVerificationToken(userId, { tokenHash, expiresAt, sentAt }) {
      db.prepare(
        `UPDATE users
         SET email_verification_token_hash = ?,
             email_verification_expires_at = ?,
             email_verification_sent_at = ?
         WHERE id = ?`
      ).run(tokenHash, expiresAt, sentAt, Number(userId));
    },

    findByVerificationTokenHash(tokenHash) {
      const row = db
        .prepare(
          `SELECT id, name, email, avatar_url, email_verified_at, email_verification_expires_at, email_verification_sent_at, is_banned, banned_at, ban_reason, created_at
           FROM users
           WHERE email_verification_token_hash = ?`
        )
        .get(tokenHash);
      return row || null;
    },

    markEmailVerified(userId, verifiedAt = new Date().toISOString()) {
      db.prepare(
        `UPDATE users
         SET email_verified_at = ?,
             email_verification_token_hash = NULL,
             email_verification_expires_at = NULL
         WHERE id = ?`
      ).run(verifiedAt, Number(userId));
      return users.findById(userId);
    },
  };

  const rooms = {
    create({ roomCode, hostId, title, passwordHash = null, waitingRoomEnabled = false, whiteboardLocked = false }) {
      const now = new Date().toISOString();
      const stmt = db.prepare(`
        INSERT INTO rooms (room_code, host_id, title, password_hash, is_active, waiting_room_enabled, whiteboard_locked, created_at)
        VALUES (?, ?, ?, ?, 1, ?, ?, ?)
      `);
      const result = stmt.run(
        roomCode,
        Number(hostId),
        title,
        passwordHash,
        waitingRoomEnabled ? 1 : 0,
        whiteboardLocked ? 1 : 0,
        now
      );
      return rooms.findById(Number(result.lastInsertRowid));
    },

    findById(id) {
      const row = db
        .prepare(`
          SELECT r.*, u.name AS host_name
          FROM rooms r
          JOIN users u ON u.id = r.host_id
          WHERE r.id = ?
        `)
        .get(id);
      return row || null;
    },

    findByCode(roomCode) {
      const row = db
        .prepare(`
          SELECT r.*, u.name AS host_name
          FROM rooms r
          JOIN users u ON u.id = r.host_id
          WHERE r.room_code = ?
        `)
        .get(roomCode);
      return row || null;
    },

    listForUser(userId) {
      const uid = Number(userId);
      return db
        .prepare(`
          SELECT DISTINCT r.*, u.name AS host_name
          FROM rooms r
          JOIN users u ON u.id = r.host_id
          LEFT JOIN room_participants rp ON rp.room_id = r.id
          WHERE r.host_id = ? OR rp.user_id = ?
          ORDER BY r.is_active DESC, r.created_at DESC
          LIMIT 50
        `)
        .all(uid, uid);
    },

    setWhiteboardLocked(roomId, locked) {
      db.prepare('UPDATE rooms SET whiteboard_locked = ? WHERE id = ?').run(locked ? 1 : 0, roomId);
    },

    listActiveByHost(hostId) {
      return db
        .prepare(`
          SELECT r.*, u.name AS host_name
          FROM rooms r
          JOIN users u ON u.id = r.host_id
          WHERE r.host_id = ? AND r.is_active = 1
        `)
        .all(Number(hostId));
    },

    endRoom(roomId) {
      const now = new Date().toISOString();
      db.prepare('UPDATE rooms SET is_active = 0, ended_at = ? WHERE id = ?').run(now, roomId);
      db.prepare('UPDATE room_participants SET left_at = ? WHERE room_id = ? AND left_at IS NULL').run(now, roomId);
    },
  };

  const participants = {
    recordJoin({ roomId, userId, socketId, role }) {
      const now = new Date().toISOString();
      const result = db
        .prepare(`
          INSERT INTO room_participants (room_id, user_id, socket_id, role, joined_at)
          VALUES (?, ?, ?, ?, ?)
        `)
        .run(Number(roomId), Number(userId), socketId, role, now);
      return Number(result.lastInsertRowid);
    },

    recordLeaveBySocket(socketId) {
      const now = new Date().toISOString();
      db.prepare('UPDATE room_participants SET left_at = ? WHERE socket_id = ? AND left_at IS NULL').run(
        now,
        socketId
      );
    },
  };

  const messages = {
    create({ roomId, senderId, content, iv = null, e2eeClient = false }) {
      const now = new Date().toISOString();
      // Defense-in-depth: encrypt at rest with server AES-256-GCM for EVERY row.
      // When e2eeClient is true, wrap { content, iv } so client IV round-trips cleanly.
      const payloadToEncrypt = e2eeClient
        ? JSON.stringify({ content, iv: iv ?? null })
        : content;
      const { encryptedContent, ivVector, authTag } = encryptMessage(
        payloadToEncrypt,
        encryptionKey
      );

      const result = db
        .prepare(`
          INSERT INTO room_messages (room_id, sender_id, encrypted_content, iv_vector, auth_tag, e2ee_client, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          Number(roomId),
          Number(senderId),
          encryptedContent,
          ivVector,
          authTag,
          e2eeClient ? 1 : 0,
          now
        );

      const id = Number(result.lastInsertRowid);
      const sender = users.findById(senderId);

      return {
        id: String(id),
        senderId: String(senderId),
        senderName: sender ? sender.name : 'Unknown',
        content,
        iv: e2eeClient ? iv ?? null : undefined,
        e2eeClient: Boolean(e2eeClient),
        createdAt: now,
      };
    },

    listByRoomId(roomId, limit = 200) {
      const rows = db
        .prepare(`
          SELECT m.*, u.name AS sender_name
          FROM room_messages m
          JOIN users u ON u.id = m.sender_id
          WHERE m.room_id = ?
          ORDER BY m.id ASC
          LIMIT ?
        `)
        .all(roomId, limit);

      return rows.map((row) => {
        const decrypted = decryptMessage(
          {
            encryptedContent: row.encrypted_content,
            ivVector: row.iv_vector,
            authTag: row.auth_tag,
          },
          encryptionKey
        );

        const isE2ee = Boolean(row.e2ee_client);
        let content = decrypted;
        let iv;

        if (isE2ee) {
          try {
            const parsed = JSON.parse(decrypted);
            content = parsed.content;
            iv = parsed.iv ?? undefined;
          } catch {
            content = decrypted;
          }
        }

        const msg = {
          id: String(row.id),
          senderId: String(row.sender_id),
          senderName: row.sender_name,
          content,
          e2eeClient: isE2ee,
          createdAt: row.created_at,
        };
        if (iv !== undefined) {
          msg.iv = iv;
        }
        return msg;
      });
    },
  };

  const files = {
    create({ roomId, roomCode, uploaderId, fileName, fileSize, mimeType, storageName }) {
      const now = new Date().toISOString();
      const insertStmt = db.prepare(`
        INSERT INTO shared_files (room_id, uploader_id, file_name, file_size, mime_type, file_url, storage_name, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const result = insertStmt.run(
        Number(roomId),
        Number(uploaderId),
        fileName,
        fileSize,
        mimeType,
        'pending',
        storageName,
        now
      );
      const id = Number(result.lastInsertRowid);
      const fileUrl = `/api/v1/rooms/${roomCode}/files/${id}`;
      db.prepare('UPDATE shared_files SET file_url = ? WHERE id = ?').run(fileUrl, id);

      const row = files.findByIdAndRoom(id, roomId);
      return formatSharedFile(row, roomCode);
    },

    findByIdAndRoom(fileId, roomId) {
      const row = db
        .prepare(`
          SELECT f.*, u.name AS uploader_name, r.room_code
          FROM shared_files f
          JOIN users u ON u.id = f.uploader_id
          JOIN rooms r ON r.id = f.room_id
          WHERE f.id = ? AND f.room_id = ?
        `)
        .get(Number(fileId), Number(roomId));
      return row || null;
    },

    listByRoomId(roomId, roomCode) {
      const rows = db
        .prepare(`
          SELECT f.*, u.name AS uploader_name
          FROM shared_files f
          JOIN users u ON u.id = f.uploader_id
          WHERE f.room_id = ?
          ORDER BY f.id ASC
          LIMIT 200
        `)
        .all(roomId);
      return rows.map((row) => formatSharedFile(row, roomCode));
    },
  };

  return { users, rooms, participants, messages, files };
}
