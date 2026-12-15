/* ==========================================================================
   Middleware: File Upload Validation & Image Binary Inspection
   ========================================================================== */

const crypto = require('crypto');
const multer = require('multer');
const config = require('../config/env');

const ALLOWED_IMAGE_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif'
]);

const REPORT_EXT_MIME_MAP = {
  '.txt': new Set(['text/plain']),
  '.csv': new Set(['text/csv', 'application/csv', 'text/plain', 'application/vnd.ms-excel']),
  '.json': new Set(['application/json', 'text/plain']),
  '.png': new Set(['image/png']),
  '.jpg': new Set(['image/jpeg']),
  '.jpeg': new Set(['image/jpeg']),
  '.webp': new Set(['image/webp'])
};

const storage = multer.memoryStorage();

const imageUpload = multer({
  storage,
  limits: {
    fileSize: config.MAX_UPLOAD_BYTES,
    files: 1
  },
  fileFilter: (req, file, cb) => {
    if (!ALLOWED_IMAGE_MIME.has(file.mimetype)) {
      const err = new Error('Unsupported image format. Allowed: JPG, PNG, WEBP, GIF.');
      err.statusCode = 400;
      return cb(err);
    }
    return cb(null, true);
  }
});

const reportUpload = multer({
  storage,
  limits: {
    fileSize: config.MAX_UPLOAD_BYTES,
    files: 1
  },
  fileFilter: (req, file, cb) => {
    const extMatch = (file.originalname || '').toLowerCase().match(/\.(txt|csv|json|png|jpg|jpeg|webp)$/i);
    const ext = extMatch ? `.${extMatch[1].toLowerCase()}` : '';
    const allowedMimes = ext ? REPORT_EXT_MIME_MAP[ext] : null;
    if (!allowedMimes || !allowedMimes.has(file.mimetype)) {
      const err = new Error('Unsupported report file or mismatched MIME type. Allowed: TXT, CSV, JSON, PNG, JPG, WEBP.');
      err.statusCode = 400;
      return cb(err);
    }
    return cb(null, true);
  }
});

/**
 * Detect actual image format using file header magic bytes (prevents spoofed extensions).
 */
function detectImageSignature(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  // GIF: GIF87a / GIF89a
  const gifSig = buffer.slice(0, 6).toString('ascii');
  if (gifSig === 'GIF87a' || gifSig === 'GIF89a') {
    return 'image/gif';
  }
  // WEBP: RIFF....WEBP
  if (
    buffer.slice(0, 4).toString('ascii') === 'RIFF' &&
    buffer.slice(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

/**
 * Extract pixel dimensions from PNG/GIF/JPEG buffers without native C++ dependencies.
 */
function extractImageDimensions(buffer, mimeType) {
  try {
    if (mimeType === 'image/png' && buffer.length >= 24) {
      return {
        width: buffer.readUInt32BE(16),
        height: buffer.readUInt32BE(20)
      };
    }
    if (mimeType === 'image/gif' && buffer.length >= 10) {
      return {
        width: buffer.readUInt16LE(6),
        height: buffer.readUInt16LE(8)
      };
    }
    if (mimeType === 'image/jpeg') {
      let offset = 2;
      while (offset + 9 < buffer.length) {
        if (buffer[offset] !== 0xff) break;
        const marker = buffer[offset + 1];
        if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
          return {
            height: buffer.readUInt16BE(offset + 5),
            width: buffer.readUInt16BE(offset + 7)
          };
        }
        const segLen = buffer.readUInt16BE(offset + 2);
        if (segLen < 2) break;
        offset += 2 + segLen;
      }
    }
  } catch {
    return { width: null, height: null };
  }
  return { width: null, height: null };
}

/**
 * Validate raw Buffer or base64 image string and return normalized metadata.
 */
function validateAndInspectImageBuffer(buffer, originalName = 'uploaded-image') {
  const detectedMime = detectImageSignature(buffer);
  if (!detectedMime) {
    const err = new Error('Invalid image binary: file signature does not match JPEG, PNG, WEBP, or GIF.');
    err.statusCode = 400;
    throw err;
  }
  if (buffer.length > config.MAX_UPLOAD_BYTES) {
    const err = new Error('Image exceeds maximum allowed size of 10 MB.');
    err.statusCode = 413;
    throw err;
  }

  const dims = extractImageDimensions(buffer, detectedMime);
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

  return {
    mimeType: detectedMime,
    sizeBytes: buffer.length,
    width: dims.width,
    height: dims.height,
    originalName: String(originalName).slice(0, 140),
    sha256
  };
}

/**
 * Verify uploaded text/CSV/JSON report buffers do not contain raw binary null bytes.
 */
function validateTextReportBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return;
  if (buffer.includes(0x00)) {
    const err = new Error('Uploaded report file appears to be binary rather than plain UTF-8 text.');
    err.statusCode = 400;
    throw err;
  }
}

module.exports = {
  imageUpload,
  reportUpload,
  validateAndInspectImageBuffer,
  validateTextReportBuffer
};
