/* ==========================================================================
   Config: Environment Variables & Security Defaults
   ========================================================================== */

const path = require('path');
const crypto = require('crypto');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '..', '.env') });

const NODE_ENV = process.env.NODE_ENV || 'development';
const IS_PROD = NODE_ENV === 'production';
const DEFAULT_INSECURE_SECRET = 'selfcare_super_secret_jwt_key_2026_change_this';
const AUTHORIZED_PROD_ORIGIN = 'https://sivadhanasekhar20.github.io';

function resolveJwtSecret() {
  const raw = (process.env.JWT_SECRET || '').trim();
  if (!raw || raw === DEFAULT_INSECURE_SECRET || raw.length < 16) {
    if (IS_PROD) {
      throw new Error(
        'FATAL: JWT_SECRET must be set to a strong random secret (>= 16 chars) in production.'
      );
    }
    if (raw === DEFAULT_INSECURE_SECRET) {
      console.warn(
        '[SECURITY WARNING] Using placeholder JWT_SECRET in non-production mode. Replace JWT_SECRET before deploying.'
      );
      return raw;
    }
    const ephemeral = crypto.randomBytes(32).toString('hex');
    console.warn(
      '[SECURITY WARNING] JWT_SECRET not set; generated ephemeral dev secret for this process.'
    );
    return ephemeral;
  }
  return raw;
}

function normalizeOrigin(raw) {
  const trimmed = String(raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.origin;
  } catch {
    return '';
  }
}

function parseCorsOrigins(isProdEnv = IS_PROD) {
  const envOrigins = (process.env.CORS_ORIGINS || '')
    .split(',')
    .map(normalizeOrigin)
    .filter(Boolean);

  const clientOrigin = normalizeOrigin(process.env.CLIENT_URL || '');

  if (isProdEnv) {
    const prodSet = new Set(envOrigins);
    if (clientOrigin) prodSet.add(clientOrigin);
    if (prodSet.size === 0) {
      prodSet.add(AUTHORIZED_PROD_ORIGIN);
    }
    return Array.from(prodSet);
  }

  const devDefaults = [
    AUTHORIZED_PROD_ORIGIN,
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://localhost:5000',
    'http://127.0.0.1:5000',
    'http://localhost:5500',
    'http://127.0.0.1:5500'
  ];

  const combined = new Set([...devDefaults, ...envOrigins]);
  if (clientOrigin) combined.add(clientOrigin);
  return Array.from(combined);
}

function hasPlaceholderUri(uri) {
  if (!uri) return true;
  const val = String(uri);
  return (
    val.includes('<username>') ||
    val.includes('<password>') ||
    val.includes('<db_user>') ||
    val.includes('<db_password>') ||
    val.includes('<cluster-host>') ||
    val.includes('<cluster>') ||
    val.includes('cluster0.xxxxx')
  );
}

function hasGeminiKey() {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  return Boolean(key && key !== 'your_gemini_api_key_here');
}

module.exports = {
  NODE_ENV,
  IS_PROD,
  PORT: parseInt(process.env.PORT || '5000', 10),
  JWT_SECRET: resolveJwtSecret(),
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '12h',
  MONGODB_URI: (process.env.MONGODB_URI || '').trim(),
  USE_MEMORY_DB: process.env.USE_MEMORY_DB === 'true',
  ALLOW_MEMORY_DB_FALLBACK: process.env.ALLOW_MEMORY_DB_FALLBACK !== 'false' && !IS_PROD,
  CORS_ORIGINS: parseCorsOrigins(),
  GEMINI_API_KEY: (process.env.GEMINI_API_KEY || '').trim(),
  GEMINI_MODEL: (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim(),
  MAX_UPLOAD_BYTES: 10 * 1024 * 1024,
  hasPlaceholderUri,
  hasGeminiKey,
  parseCorsOrigins,
  normalizeOrigin
};
