import crypto from 'node:crypto';
import path from 'node:path';

export const ALLOWED_FILE_TYPES = {
  'application/pdf': {
    extensions: ['.pdf'],
    canonicalExt: '.pdf',
    verifyMagic: (buf) =>
      buf.length >= 5 &&
      buf[0] === 0x25 && // %
      buf[1] === 0x50 && // P
      buf[2] === 0x44 && // D
      buf[3] === 0x46 && // F
      buf[4] === 0x2d, // -
  },
  'image/png': {
    extensions: ['.png'],
    canonicalExt: '.png',
    verifyMagic: (buf) =>
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a,
  },
  'image/jpeg': {
    extensions: ['.jpg', '.jpeg'],
    canonicalExt: '.jpg',
    verifyMagic: (buf) =>
      buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff,
  },
  'image/webp': {
    extensions: ['.webp'],
    canonicalExt: '.webp',
    verifyMagic: (buf) =>
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP',
  },
  'text/plain': {
    extensions: ['.txt'],
    canonicalExt: '.txt',
    verifyMagic: (buf) => isSafePlainText(buf),
  },
  'text/csv': {
    extensions: ['.csv'],
    canonicalExt: '.csv',
    verifyMagic: (buf) => isSafePlainText(buf),
  },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': {
    extensions: ['.docx'],
    canonicalExt: '.docx',
    verifyMagic: (buf) => isZipMagic(buf),
  },
  'application/zip': {
    extensions: ['.zip'],
    canonicalExt: '.zip',
    verifyMagic: (buf) => isZipMagic(buf),
  },
  'application/x-zip-compressed': {
    extensions: ['.zip'],
    canonicalExt: '.zip',
    verifyMagic: (buf) => isZipMagic(buf),
  },
};

function isZipMagic(buf) {
  if (buf.length < 4) return false;
  const sig =
    buf[0] === 0x50 &&
    buf[1] === 0x4b &&
    ((buf[2] === 0x03 && buf[3] === 0x04) ||
      (buf[2] === 0x05 && buf[3] === 0x06) ||
      (buf[2] === 0x07 && buf[3] === 0x08));
  return sig;
}

function hasDangerousBinaryHeader(buf) {
  if (buf.length < 2) return false;
  // Windows PE / DOS executable (MZ)
  if (buf[0] === 0x4d && buf[1] === 0x5a) return true;
  // ELF executable (\x7fELF)
  if (
    buf.length >= 4 &&
    buf[0] === 0x7f &&
    buf[1] === 0x45 &&
    buf[2] === 0x4c &&
    buf[3] === 0x46
  ) {
    return true;
  }
  // Mach-O binaries
  if (buf.length >= 4) {
    const hex4 = buf.subarray(0, 4).toString('hex');
    if (
      hex4 === 'feedface' ||
      hex4 === 'feedfacf' ||
      hex4 === 'cefaedfe' ||
      hex4 === 'cffaedfe' ||
      hex4 === 'cafebabe'
    ) {
      return true;
    }
  }
  return false;
}

function isSafePlainText(buf) {
  if (buf.length === 0) return false;
  if (hasDangerousBinaryHeader(buf)) return false;

  // Reject NUL bytes or excessive non-printable control characters (binary spoof)
  for (let i = 0; i < Math.min(buf.length, 8192); i += 1) {
    const b = buf[i];
    if (b === 0x00) return false;
    if (b < 0x09 || (b > 0x0d && b < 0x20 && b !== 0x1b)) {
      return false;
    }
  }

  // Reject HTML / SVG / Script / PHP payloads masquerading as text
  const head = buf.subarray(0, 2048).toString('utf8').trimStart().toLowerCase();
  const forbiddenPatterns = [
    /^<!doctype\s+html/i,
    /^<html[\s>]/i,
    /^<script[\s>]/i,
    /^<svg[\s>]/i,
    /^<\?php/i,
    /<script[\s>]/i,
    /<iframe[\s>]/i,
    /^#!/,
  ];
  for (const pattern of forbiddenPatterns) {
    if (pattern.test(head)) {
      return false;
    }
  }

  return true;
}

/**
 * Validate uploaded buffer against strict MIME whitelist, extension match,
 * dangerous-header blocklist, and magic-byte signature verification.
 */
export function validateUploadedFile({ originalname, mimetype, buffer }) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return {
      ok: false,
      detailCode: 'EMPTY_FILE',
      reason: 'This file appears to be empty. Please choose a valid file to share.',
    };
  }

  const normalizedMime = String(mimetype || '').toLowerCase().trim();
  const spec = ALLOWED_FILE_TYPES[normalizedMime];
  if (!spec) {
    return {
      ok: false,
      detailCode: 'UNSUPPORTED_FILE_TYPE',
      reason:
        "This file format isn't supported. Allowed formats: PDF, PNG, JPEG, WebP, TXT, CSV, DOCX, and ZIP.",
    };
  }

  // Always block executable magic headers regardless of declared MIME
  if (hasDangerousBinaryHeader(buffer)) {
    return {
      ok: false,
      detailCode: 'EXECUTABLE_BLOCKED',
      reason: 'For security, executable or script files cannot be uploaded.',
    };
  }

  const ext = path.extname(String(originalname || '')).toLowerCase();
  if (!spec.extensions.includes(ext)) {
    return {
      ok: false,
      detailCode: 'EXTENSION_MISMATCH',
      reason:
        "This file's contents don't match its file extension. Please check the file and try again.",
    };
  }

  if (!spec.verifyMagic(buffer)) {
    return {
      ok: false,
      detailCode: 'FILE_SIGNATURE_MISMATCH',
      reason:
        "This file's contents don't match its file extension. Please check the file and try again.",
    };
  }

  const canonicalMime =
    normalizedMime === 'application/x-zip-compressed'
      ? 'application/zip'
      : normalizedMime;

  return {
    ok: true,
    mimeType: canonicalMime,
    safeDisplayName: sanitizeDisplayFilename(originalname, spec.canonicalExt),
    storageName: generateStorageName(spec.canonicalExt),
  };
}

/**
 * Strip path segments, control characters, and unsafe filesystem chars from display names.
 */
export function sanitizeDisplayFilename(rawName, fallbackExt = '') {
  const base = path.basename(String(rawName || 'file'));
  let cleaned = base
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\.\.+/g, '.')
    .trim();

  if (!cleaned || cleaned === '.' || cleaned === '..') {
    cleaned = `shared-file${fallbackExt}`;
  }
  if (cleaned.length > 180) {
    const ext = path.extname(cleaned);
    const stem = cleaned.slice(0, 180 - ext.length);
    cleaned = `${stem}${ext}`;
  }
  return cleaned;
}

export function generateStorageName(canonicalExt) {
  const safeExt = /^\.[a-z0-9]{1,8}$/.test(canonicalExt) ? canonicalExt : '';
  return `${crypto.randomUUID()}${safeExt}`;
}

/**
 * Resolve a storageName inside uploadDir and guarantee zero path traversal.
 */
export function safeResolveUploadPath(uploadDir, storageName) {
  if (
    typeof storageName !== 'string' ||
    !/^[0-9a-fA-F-]{36}(\.[a-z0-9]{1,8})?$/.test(storageName)
  ) {
    throw new Error('Invalid storage filename.');
  }
  const root = path.resolve(uploadDir);
  const resolved = path.resolve(root, storageName);
  if (!resolved.startsWith(root + path.sep)) {
    throw new Error('Path traversal detected.');
  }
  return resolved;
}
