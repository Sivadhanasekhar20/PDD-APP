/* ==========================================================================
   Middleware & Helpers: Input Sanitization, Password Policy, Auth Cookies,
   Per-Account Lockout & Structured Security Audit Logging
   ========================================================================== */

const mongoose = require('mongoose');
const config = require('../config/env');

const AUTH_COOKIE_NAME = 'gravity_session';
const MAX_ACCOUNT_FAILURES = 10;
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000;
const LOCKOUT_DURATION_MS = 5 * 60 * 1000;

const failedLoginMap = new Map();

function sanitizeKeyValue(value, depth = 0) {
  if (depth > 6 || value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeKeyValue(item, depth + 1));
  }
  if (typeof value === 'object' && !(value instanceof Date) && !Buffer.isBuffer(value)) {
    const clean = {};
    for (const [k, v] of Object.entries(value)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      if (k.startsWith('$') || k.includes('.')) continue;
      clean[k] = sanitizeKeyValue(v, depth + 1);
    }
    return clean;
  }
  return value;
}

/**
 * Strip MongoDB $ operators and prototype-pollution keys from req.body and req.query.
 */
function sanitizeRequestInputs(req, res, next) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    req.body = sanitizeKeyValue(req.body);
  }
  if (req.query && typeof req.query === 'object') {
    req.query = sanitizeKeyValue(req.query);
  }
  return next();
}

/**
 * Validate MongoDB ObjectId route parameters before hitting database queries.
 */
function validateObjectIdParam(paramName = 'id') {
  return (req, res, next) => {
    const val = req.params[paramName];
    if (!mongoose.isValidObjectId(val)) {
      return res.status(400).json({
        success: false,
        message: `Invalid identifier format for "${paramName}".`
      });
    }
    return next();
  };
}

/**
 * Parse optional query date parameter safely without Invalid Date propagation.
 */
function parseSafeQueryDate(raw, endOfDay = false) {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: null };
  if (typeof raw !== 'string') return { ok: false, value: null };
  const dt = new Date(raw.trim());
  if (Number.isNaN(dt.getTime())) return { ok: false, value: null };
  if (endOfDay) dt.setHours(23, 59, 59, 999);
  return { ok: true, value: dt };
}

/**
 * Bound arbitrary diagnostic details objects before storing in MongoDB.
 */
function sanitizePlainDetails(raw, depth = 0) {
  if (raw === null || raw === undefined) return {};
  if (typeof raw === 'string') return raw.trim().slice(0, 2000);
  if (typeof raw === 'number' || typeof raw === 'boolean') return raw;
  if (depth >= 3) return '[Truncated]';
  if (Array.isArray(raw)) {
    return raw.slice(0, 40).map((item) => sanitizePlainDetails(item, depth + 1));
  }
  if (typeof raw === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(raw).slice(0, 40)) {
      if (!k || k.startsWith('$') || k.includes('.') || k === '__proto__' || k === 'constructor' || k === 'prototype') {
        continue;
      }
      out[String(k).slice(0, 64)] = sanitizePlainDetails(v, depth + 1);
    }
    return out;
  }
  return String(raw).slice(0, 200);
}

/**
 * Enforce password length (8..72 UTF-8 bytes) and character diversity.
 */
function validatePasswordStrength(password) {
  const pwd = String(password || '');
  if (pwd.length < 8) {
    return { valid: false, message: 'Password must be at least 8 characters long.' };
  }
  if (Buffer.byteLength(pwd, 'utf8') > 72) {
    return { valid: false, message: 'Password must not exceed 72 bytes.' };
  }
  if (!/[A-Za-z]/.test(pwd) || !/[\d\W_]/.test(pwd)) {
    return {
      valid: false,
      message: 'Password must include at least one letter and one number or symbol.'
    };
  }
  return { valid: true, message: '' };
}

function parseCookies(req) {
  const header = req?.headers?.cookie;
  const out = {};
  if (!header || typeof header !== 'string') return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function buildAuthCookieOptions(req) {
  const forwardedProto = String(req?.headers?.['x-forwarded-proto'] || '').toLowerCase();
  const isHttps = Boolean(req?.secure || forwardedProto === 'https');
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: Boolean(config.IS_PROD || isHttps),
    path: '/',
    maxAge: 12 * 60 * 60 * 1000
  };
}

function setAuthCookie(req, res, token) {
  res.cookie(AUTH_COOKIE_NAME, token, buildAuthCookieOptions(req));
}

function clearAuthCookie(req, res) {
  const opts = buildAuthCookieOptions(req);
  delete opts.maxAge;
  res.clearCookie(AUTH_COOKIE_NAME, opts);
}

function isSameOriginBrowserRequest(req) {
  const origin = req?.headers?.origin;
  const host = req?.headers?.host;
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

function checkAccountLock(email) {
  const key = String(email || '').trim().toLowerCase();
  if (!key) return { locked: false, retryAfterSec: 0 };
  const entry = failedLoginMap.get(key);
  if (!entry) return { locked: false, retryAfterSec: 0 };
  const now = Date.now();
  if (entry.lockedUntil && entry.lockedUntil > now) {
    return {
      locked: true,
      retryAfterSec: Math.ceil((entry.lockedUntil - now) / 1000)
    };
  }
  if (now - entry.firstAttemptAt > LOCKOUT_WINDOW_MS) {
    failedLoginMap.delete(key);
  }
  return { locked: false, retryAfterSec: 0 };
}

function recordFailedLogin(email) {
  const key = String(email || '').trim().toLowerCase();
  if (!key) return;
  const now = Date.now();
  const existing = failedLoginMap.get(key);
  if (!existing || now - existing.firstAttemptAt > LOCKOUT_WINDOW_MS) {
    failedLoginMap.set(key, { count: 1, firstAttemptAt: now, lockedUntil: 0 });
    return;
  }
  existing.count += 1;
  if (existing.count >= MAX_ACCOUNT_FAILURES) {
    existing.lockedUntil = now + LOCKOUT_DURATION_MS;
  }
  if (failedLoginMap.size > 5000) {
    const oldestKey = failedLoginMap.keys().next().value;
    if (oldestKey) failedLoginMap.delete(oldestKey);
  }
}

function clearFailedLogin(email) {
  const key = String(email || '').trim().toLowerCase();
  if (key) failedLoginMap.delete(key);
}

/**
 * Emit structured security audit logs without secrets, passwords, JWTs, or PHI.
 */
function emitSecurityEvent({ event, req, userId = null, outcome = 'info', detail = '' }) {
  if (config.NODE_ENV === 'test' && process.env.SECURITY_AUDIT_LOGS !== 'true') {
    return;
  }
  const payload = {
    ts: new Date().toISOString(),
    event,
    outcome,
    userId: userId ? String(userId) : null,
    ip: req?.ip || null,
    method: req?.method || null,
    path: req?.originalUrl ? String(req.originalUrl).split('?')[0] : null,
    detail: detail ? String(detail).slice(0, 140) : undefined
  };
  console.info(`[SECURITY_AUDIT] ${JSON.stringify(payload)}`);
}

module.exports = {
  AUTH_COOKIE_NAME,
  sanitizeRequestInputs,
  validateObjectIdParam,
  parseSafeQueryDate,
  sanitizePlainDetails,
  validatePasswordStrength,
  parseCookies,
  setAuthCookie,
  clearAuthCookie,
  isSameOriginBrowserRequest,
  checkAccountLock,
  recordFailedLogin,
  clearFailedLogin,
  emitSecurityEvent
};
