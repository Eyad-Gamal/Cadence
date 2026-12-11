-- =============================================================================
-- Cadence — Encrypted Spatial Video & Collaboration Studio (MySQL 8 Schema)
-- 5-table relational schema matching the built-in node:sqlite schema in server/src/db
-- =============================================================================

CREATE DATABASE IF NOT EXISTS cadence
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE cadence;

-- 1. Users table
CREATE TABLE IF NOT EXISTS users (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(255) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  avatar_url VARCHAR(512) NULL DEFAULT NULL,
  email_verified_at DATETIME(3) NULL DEFAULT NULL,
  email_verification_token_hash VARCHAR(128) NULL DEFAULT NULL,
  email_verification_expires_at DATETIME(3) NULL DEFAULT NULL,
  email_verification_sent_at DATETIME(3) NULL DEFAULT NULL,
  is_banned TINYINT(1) NOT NULL DEFAULT 0,
  banned_at DATETIME(3) NULL DEFAULT NULL,
  ban_reason VARCHAR(300) NULL DEFAULT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Rooms table
CREATE TABLE IF NOT EXISTS rooms (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  room_code VARCHAR(32) NOT NULL,
  host_id BIGINT UNSIGNED NOT NULL,
  title VARCHAR(160) NOT NULL,
  password_hash VARCHAR(255) NULL DEFAULT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  waiting_room_enabled TINYINT(1) NOT NULL DEFAULT 0,
  whiteboard_locked TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  ended_at DATETIME(3) NULL DEFAULT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_rooms_room_code (room_code),
  KEY idx_rooms_host_id (host_id),
  KEY idx_rooms_active_created (is_active, created_at),
  CONSTRAINT fk_rooms_host
    FOREIGN KEY (host_id) REFERENCES users (id)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Room Participants table
CREATE TABLE IF NOT EXISTS room_participants (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  room_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  socket_id VARCHAR(128) NOT NULL,
  role ENUM('host', 'participant') NOT NULL DEFAULT 'participant',
  joined_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  left_at DATETIME(3) NULL DEFAULT NULL,
  PRIMARY KEY (id),
  KEY idx_participants_room_id (room_id),
  KEY idx_participants_user_id (user_id),
  KEY idx_participants_socket_id (socket_id),
  CONSTRAINT fk_participants_room
    FOREIGN KEY (room_id) REFERENCES rooms (id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_participants_user
    FOREIGN KEY (user_id) REFERENCES users (id)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Room Messages table (AES-256-GCM encrypted at rest)
CREATE TABLE IF NOT EXISTS room_messages (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  room_id BIGINT UNSIGNED NOT NULL,
  sender_id BIGINT UNSIGNED NOT NULL,
  encrypted_content MEDIUMTEXT NOT NULL,
  iv_vector VARCHAR(64) NOT NULL,
  auth_tag VARCHAR(64) NOT NULL,
  e2ee_client TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_messages_room_created (room_id, created_at),
  KEY idx_messages_sender_id (sender_id),
  CONSTRAINT fk_messages_room
    FOREIGN KEY (room_id) REFERENCES rooms (id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_messages_sender
    FOREIGN KEY (sender_id) REFERENCES users (id)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Shared Files table (uploads stored outside web root with UUID storage_name)
CREATE TABLE IF NOT EXISTS shared_files (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  room_id BIGINT UNSIGNED NOT NULL,
  uploader_id BIGINT UNSIGNED NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  file_size INT UNSIGNED NOT NULL,
  mime_type VARCHAR(128) NOT NULL,
  file_url VARCHAR(512) NOT NULL,
  storage_name VARCHAR(255) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_shared_files_storage_name (storage_name),
  KEY idx_shared_files_room_created (room_id, created_at),
  KEY idx_shared_files_uploader_id (uploader_id),
  CONSTRAINT fk_shared_files_room
    FOREIGN KEY (room_id) REFERENCES rooms (id)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_shared_files_uploader
    FOREIGN KEY (uploader_id) REFERENCES users (id)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
