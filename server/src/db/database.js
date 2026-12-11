import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SQLITE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  avatar_url TEXT DEFAULT NULL,
  email_verified_at TEXT DEFAULT NULL,
  email_verification_token_hash TEXT DEFAULT NULL,
  email_verification_expires_at TEXT DEFAULT NULL,
  email_verification_sent_at TEXT DEFAULT NULL,
  is_banned INTEGER NOT NULL DEFAULT 0,
  banned_at TEXT DEFAULT NULL,
  ban_reason TEXT DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS rooms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_code TEXT NOT NULL UNIQUE,
  host_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  password_hash TEXT DEFAULT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  waiting_room_enabled INTEGER NOT NULL DEFAULT 0,
  whiteboard_locked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ended_at TEXT DEFAULT NULL,
  FOREIGN KEY (host_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS room_participants (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  socket_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'participant' CHECK (role IN ('host', 'participant')),
  joined_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  left_at TEXT DEFAULT NULL,
  FOREIGN KEY (room_id) REFERENCES rooms (id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS room_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id INTEGER NOT NULL,
  sender_id INTEGER NOT NULL,
  encrypted_content TEXT NOT NULL,
  iv_vector TEXT NOT NULL,
  auth_tag TEXT NOT NULL,
  e2ee_client INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (room_id) REFERENCES rooms (id) ON DELETE CASCADE,
  FOREIGN KEY (sender_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS shared_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id INTEGER NOT NULL,
  uploader_id INTEGER NOT NULL,
  file_name TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  mime_type TEXT NOT NULL,
  file_url TEXT NOT NULL,
  storage_name TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (room_id) REFERENCES rooms (id) ON DELETE CASCADE,
  FOREIGN KEY (uploader_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_rooms_host_id ON rooms (host_id);
CREATE INDEX IF NOT EXISTS idx_rooms_active_created ON rooms (is_active, created_at);
CREATE INDEX IF NOT EXISTS idx_participants_room_id ON room_participants (room_id);
CREATE INDEX IF NOT EXISTS idx_participants_user_id ON room_participants (user_id);
CREATE INDEX IF NOT EXISTS idx_participants_socket_id ON room_participants (socket_id);
CREATE INDEX IF NOT EXISTS idx_messages_room_created ON room_messages (room_id, created_at);
CREATE INDEX IF NOT EXISTS idx_shared_files_room_created ON shared_files (room_id, created_at);
`;

export function createDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    const dir = path.dirname(dbPath);
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec(SQLITE_SCHEMA_SQL);

  // Idempotent migration for existing databases missing email verification columns
  const userColumns = new Set(
    db
      .prepare('PRAGMA table_info(users)')
      .all()
      .map((col) => col.name)
  );
  const missingUserColumns = [
    ['email_verified_at', 'TEXT DEFAULT NULL'],
    ['email_verification_token_hash', 'TEXT DEFAULT NULL'],
    ['email_verification_expires_at', 'TEXT DEFAULT NULL'],
    ['email_verification_sent_at', 'TEXT DEFAULT NULL'],
    ['is_banned', 'INTEGER NOT NULL DEFAULT 0'],
    ['banned_at', 'TEXT DEFAULT NULL'],
    ['ban_reason', 'TEXT DEFAULT NULL'],
  ];
  for (const [colName, colDef] of missingUserColumns) {
    if (!userColumns.has(colName)) {
      db.exec(`ALTER TABLE users ADD COLUMN ${colName} ${colDef};`);
    }
  }

  return db;
}
