/**
 * Client-Side End-to-End Encryption (E2EE) Engine for Cadence
 * Uses the native Web Crypto API:
 *   - PBKDF2 (SHA-256, 120,000 iterations) to derive a non-extractable 256-bit AES-GCM key
 *     from the room code, invite URL hash fragment key (#k=...), and/or optional shared passphrase.
 *   - AES-256-GCM with a cryptographically random 12-byte (96-bit) IV per message.
 *   - Deterministic SHA-256 visual safety fingerprint (20,000 iterations) for out-of-band peer verification.
 */

export type E2EEKeySource = 'fragment+passphrase' | 'fragment' | 'passphrase' | 'fallback';

export interface E2EEKeyBundle {
  key: CryptoKey;
  fingerprint: string;
  hasCustomPassphrase: boolean;
  hasFragmentKey: boolean;
  isWeakFallback: boolean;
  keySource: E2EEKeySource;
  algorithm: 'AES-256-GCM';
}

export interface EncryptedPayload {
  ciphertext: string;
  iv: string;
}

export interface DecryptedResult {
  ok: boolean;
  plaintext: string;
}

const PBKDF2_ITERATIONS = 120_000;
const FRAGMENT_KEY_PREFIX = 'cadence_room_fkey_';
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function isWebCryptoAvailable(): boolean {
  return (
    typeof globalThis !== 'undefined' &&
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.subtle !== 'undefined'
  );
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function formatFingerprint(hashBytes: Uint8Array): string {
  const hexPairs: string[] = [];
  for (let i = 0; i < 8; i += 1) {
    hexPairs.push(hashBytes[i].toString(16).padStart(2, '0').toUpperCase());
  }
  return [
    hexPairs.slice(0, 2).join(''),
    hexPairs.slice(2, 4).join(''),
    hexPairs.slice(4, 6).join(''),
    hexPairs.slice(6, 8).join(''),
  ].join(' · ');
}

/**
 * Generates a 256-bit (32-byte) base64url-encoded room key carried exclusively in URL hash (#k=...).
 */
export function generateRoomFragmentKey(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

/**
 * Safely parses `#k=...` from a URL hash string.
 */
export function extractFragmentKeyFromHash(hash: string): string {
  if (!hash || typeof hash !== 'string') return '';
  const cleaned = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!cleaned) return '';
  try {
    const params = new URLSearchParams(cleaned);
    const value = params.get('k');
    return value ? value.trim() : '';
  } catch {
    return '';
  }
}

export function saveRoomFragmentKey(roomCode: string, key: string): void {
  const normalized = roomCode.trim().toUpperCase();
  const trimmedKey = key.trim();
  if (!normalized || !trimmedKey) return;
  try {
    sessionStorage.setItem(`${FRAGMENT_KEY_PREFIX}${normalized}`, trimmedKey);
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export function getRoomFragmentKey(roomCode: string): string {
  const normalized = roomCode.trim().toUpperCase();
  if (!normalized) return '';
  try {
    return sessionStorage.getItem(`${FRAGMENT_KEY_PREFIX}${normalized}`)?.trim() || '';
  } catch {
    return '';
  }
}

export function clearRoomFragmentKey(roomCode: string): void {
  const normalized = roomCode.trim().toUpperCase();
  if (!normalized) return;
  try {
    sessionStorage.removeItem(`${FRAGMENT_KEY_PREFIX}${normalized}`);
  } catch {
    // Ignore storage errors
  }
}

export function buildRoomInviteUrl(
  origin: string,
  roomCode: string,
  fragmentKey?: string
): string {
  const normalized = roomCode.trim().toUpperCase();
  const cleanOrigin = origin.replace(/\/+$/, '');
  const base = `${cleanOrigin}/room/${encodeURIComponent(normalized)}/lobby`;
  const trimmedKey = fragmentKey?.trim();
  return trimmedKey ? `${base}#k=${encodeURIComponent(trimmedKey)}` : base;
}

/**
 * Derives a room-scoped AES-256-GCM CryptoKey and a human-verifiable visual fingerprint.
 */
export async function deriveRoomKey(
  roomCode: string,
  passphrase = '',
  fragmentKey = ''
): Promise<E2EEKeyBundle | null> {
  if (!isWebCryptoAvailable()) {
    return null;
  }

  const normalizedCode = roomCode.trim().toUpperCase();
  const trimmedPass = passphrase.trim();
  const trimmedFragment = fragmentKey.trim();

  let secretMaterial: string;
  let keySource: E2EEKeySource;

  if (trimmedFragment && trimmedPass) {
    secretMaterial = `${normalizedCode}::k=${trimmedFragment}::p=${trimmedPass}`;
    keySource = 'fragment+passphrase';
  } else if (trimmedFragment) {
    secretMaterial = `${normalizedCode}::k=${trimmedFragment}`;
    keySource = 'fragment';
  } else if (trimmedPass) {
    secretMaterial = `${normalizedCode}::${trimmedPass}`;
    keySource = 'passphrase';
  } else {
    secretMaterial = `${normalizedCode}::cadence-default-room-key`;
    keySource = 'fallback';
  }

  const saltBytes = encoder.encode(`cadence-e2ee-v1::${normalizedCode}`);

  const baseKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secretMaterial),
    { name: 'PBKDF2' },
    false,
    ['deriveKey', 'deriveBits']
  );

  const key = await crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );

  // Derive separate verification bits using a domain-separated salt so the AES key stays non-extractable
  const fpSalt = encoder.encode(`cadence-fingerprint-v1::${normalizedCode}`);
  const fpBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: fpSalt,
      iterations: 20_000,
      hash: 'SHA-256',
    },
    baseKey,
    256
  );
  const fpHash = await crypto.subtle.digest('SHA-256', fpBits);
  const fingerprint = formatFingerprint(new Uint8Array(fpHash));

  return {
    key,
    fingerprint,
    hasCustomPassphrase: trimmedPass.length > 0,
    hasFragmentKey: trimmedFragment.length > 0,
    isWeakFallback: keySource === 'fallback',
    keySource,
    algorithm: 'AES-256-GCM',
  };
}

/**
 * Encrypts a UTF-8 message string with AES-256-GCM and a fresh 12-byte random IV.
 */
export async function encryptMessage(
  key: CryptoKey,
  plaintext: string
): Promise<EncryptedPayload> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = encoder.encode(plaintext);

  const encryptedBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoded
  );

  return {
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuffer)),
    iv: bytesToBase64(iv),
  };
}

/**
 * Decrypts a base64 AES-256-GCM ciphertext using the provided base64 IV.
 * Never throws on key mismatch or malformed payloads; returns a structured fallback.
 */
export async function decryptMessage(
  key: CryptoKey,
  ciphertextBase64: string,
  ivBase64: string
): Promise<DecryptedResult> {
  try {
    const iv = base64ToBytes(ivBase64);
    const ciphertext = base64ToBytes(ciphertextBase64);

    if (iv.byteLength !== 12 || ciphertext.byteLength === 0) {
      return {
        ok: false,
        plaintext: 'Encrypted message (invalid cipher frame)',
      };
    }

    const decryptedBuffer = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      ciphertext as BufferSource
    );

    return {
      ok: true,
      plaintext: decoder.decode(decryptedBuffer),
    };
  } catch {
    return {
      ok: false,
      plaintext: 'Locked message — join with the invite link or matching E2EE passphrase to decrypt',
    };
  }
}

/**
 * Session storage helpers for carrying verified room credentials and lobby preferences
 * cleanly from LobbyPage -> RoomPage without leaking secrets into URLs.
 */
export interface RoomSessionState {
  roomToken: string;
  role: 'host' | 'participant';
  waitingApproval?: boolean;
  audioEnabled: boolean;
  videoEnabled: boolean;
  videoQuality?: '1080p' | '720p' | '480p';
  audioDeviceId?: string;
  videoDeviceId?: string;
  speakerDeviceId?: string;
  e2eePassphrase?: string;
}

const SESSION_PREFIX = 'cadence_room_session_';

export function saveRoomSession(roomCode: string, state: RoomSessionState): void {
  try {
    const key = `${SESSION_PREFIX}${roomCode.trim().toUpperCase()}`;
    sessionStorage.setItem(key, JSON.stringify(state));
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export function getRoomSession(roomCode: string): RoomSessionState | null {
  try {
    const key = `${SESSION_PREFIX}${roomCode.trim().toUpperCase()}`;
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<RoomSessionState>;
    if (!parsed || typeof parsed.roomToken !== 'string') return null;
    const quality =
      parsed.videoQuality === '1080p' ||
      parsed.videoQuality === '720p' ||
      parsed.videoQuality === '480p'
        ? parsed.videoQuality
        : '1080p';
    return {
      roomToken: parsed.roomToken,
      role: parsed.role === 'host' ? 'host' : 'participant',
      waitingApproval: Boolean(parsed.waitingApproval),
      audioEnabled: parsed.audioEnabled ?? true,
      videoEnabled: parsed.videoEnabled ?? true,
      videoQuality: quality,
      audioDeviceId: parsed.audioDeviceId,
      videoDeviceId: parsed.videoDeviceId,
      speakerDeviceId: parsed.speakerDeviceId,
      e2eePassphrase: parsed.e2eePassphrase ?? '',
    };
  } catch {
    return null;
  }
}

export function clearRoomSession(roomCode: string): void {
  try {
    const key = `${SESSION_PREFIX}${roomCode.trim().toUpperCase()}`;
    sessionStorage.removeItem(key);
  } catch {
    // Ignore
  }
}
