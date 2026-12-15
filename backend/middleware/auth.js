/* ==========================================================================
   Middleware: JWT Authentication Guard & Token Versioning
   ========================================================================== */

const jwt = require('jsonwebtoken');
const User = require('../models/User');
const config = require('../config/env');
const { AUTH_COOKIE_NAME, parseCookies } = require('./security');

function extractRequestToken(req) {
  const authHeader = req.headers?.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }
  const cookies = parseCookies(req);
  return cookies[AUTH_COOKIE_NAME] || '';
}

async function resolveAuthenticatedUser(token) {
  if (!token) return { errorStatus: 401, message: 'Authentication required. Please sign in.' };
  const decoded = jwt.verify(token, config.JWT_SECRET);
  const user = await User.findById(decoded.id).select('-passwordHash');
  if (!user) {
    return { errorStatus: 401, message: 'Session invalid. Account not found.' };
  }
  if ((decoded.tv ?? 0) !== (user.tokenVersion ?? 0)) {
    return { errorStatus: 401, message: 'Session has been signed out. Please sign in again.' };
  }
  return { user, decoded };
}

/**
 * Generate a signed JWT bound to the user's current tokenVersion.
 */
function signUserToken(user) {
  return jwt.sign(
    {
      id: String(user._id),
      tv: user.tokenVersion ?? 0
    },
    config.JWT_SECRET,
    {
      expiresIn: config.JWT_EXPIRES_IN
    }
  );
}

/**
 * Express middleware ensuring valid Bearer JWT or HttpOnly cookie with active tokenVersion.
 */
async function protect(req, res, next) {
  try {
    const token = extractRequestToken(req);
    const resolved = await resolveAuthenticatedUser(token);
    if (!resolved.user) {
      return res.status(resolved.errorStatus || 401).json({
        success: false,
        message: resolved.message
      });
    }

    req.user = resolved.user;
    req.tokenPayload = resolved.decoded;
    return next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({
        success: false,
        message: 'Session expired. Please sign in again.'
      });
    }
    return res.status(401).json({
      success: false,
      message: 'Invalid authentication token.'
    });
  }
}

/**
 * Resolve optional active session without returning HTTP 401 on anonymous page boot.
 */
async function resolveOptionalSessionUser(req) {
  try {
    const token = extractRequestToken(req);
    if (!token) return null;
    const resolved = await resolveAuthenticatedUser(token);
    return resolved.user || null;
  } catch {
    return null;
  }
}

module.exports = {
  protect,
  signUserToken,
  resolveOptionalSessionUser
};
