/* ==========================================================================
   Route: /api/auth — Registration, Login, Session Revocation & Password Change
   ========================================================================== */

const express = require('express');
const User = require('../models/User');
const { protect, signUserToken, resolveOptionalSessionUser } = require('../middleware/auth');
const {
  validatePasswordStrength,
  setAuthCookie,
  clearAuthCookie,
  isSameOriginBrowserRequest,
  checkAccountLock,
  recordFailedLogin,
  clearFailedLogin,
  emitSecurityEvent
} = require('../middleware/security');

const router = express.Router();

function buildAuthPayload(req, message, user, token) {
  const payload = {
    success: true,
    message,
    cookieAuth: true,
    user
  };
  if (!isSameOriginBrowserRequest(req)) {
    payload.token = token;
  }
  return payload;
}

// ── POST /api/auth/signup ─────────────────────────────────────
router.post('/signup', async (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');

    if (!name || !email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Name, email, and password are required.'
      });
    }

    const pwdCheck = validatePasswordStrength(password);
    if (!pwdCheck.valid) {
      return res.status(400).json({
        success: false,
        message: pwdCheck.message
      });
    }

    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return res.status(409).json({
        success: false,
        message: 'An account with this email already exists.'
      });
    }

    const user = await User.create({
      name,
      email,
      passwordHash: password,
      lastLoginAt: new Date()
    });

    const token = signUserToken(user);
    setAuthCookie(req, res, token);
    emitSecurityEvent({ event: 'AUTH_SIGNUP', req, userId: user._id, outcome: 'success' });

    return res.status(201).json(buildAuthPayload(req, 'Account created successfully.', user.toJSON(), token));
  } catch (err) {
    return next(err);
  }
});

// ── POST /api/auth/login ──────────────────────────────────────
router.post('/login', async (req, res, next) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Email and password are required.'
      });
    }

    const lock = checkAccountLock(email);
    if (lock.locked) {
      res.setHeader('Retry-After', String(lock.retryAfterSec));
      emitSecurityEvent({ event: 'AUTH_ACCOUNT_LOCKED', req, outcome: 'denied' });
      return res.status(429).json({
        success: false,
        message: `Too many failed login attempts for this account. Try again in ${lock.retryAfterSec}s.`
      });
    }

    const user = await User.findOne({ email }).select('+passwordHash');
    if (!user) {
      recordFailedLogin(email);
      emitSecurityEvent({ event: 'AUTH_LOGIN_FAILED', req, outcome: 'denied', detail: 'unknown_user' });
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password.'
      });
    }

    const isValid = await user.verifyPassword(password);
    if (!isValid) {
      recordFailedLogin(email);
      emitSecurityEvent({ event: 'AUTH_LOGIN_FAILED', req, userId: user._id, outcome: 'denied', detail: 'bad_password' });
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password.'
      });
    }

    clearFailedLogin(email);
    user.lastLoginAt = new Date();
    await user.save();

    const token = signUserToken(user);
    setAuthCookie(req, res, token);
    emitSecurityEvent({ event: 'AUTH_LOGIN_SUCCESS', req, userId: user._id, outcome: 'success' });

    return res.json(buildAuthPayload(req, `Welcome back, ${user.name}!`, user.toJSON(), token));
  } catch (err) {
    return next(err);
  }
});

// ── GET /api/auth/session ─────────────────────────────────────
router.get('/session', async (req, res) => {
  const user = await resolveOptionalSessionUser(req);
  if (!user) {
    return res.json({ success: true, authenticated: false, user: null });
  }
  return res.json({ success: true, authenticated: true, user });
});

// ── GET /api/auth/me ──────────────────────────────────────────
router.get('/me', protect, (req, res) => {
  res.json({ success: true, user: req.user });
});

// ── POST /api/auth/logout ─────────────────────────────────────
router.post('/logout', protect, async (req, res, next) => {
  try {
    await User.findByIdAndUpdate(req.user._id, { $inc: { tokenVersion: 1 } });
    clearAuthCookie(req, res);
    emitSecurityEvent({ event: 'AUTH_LOGOUT', req, userId: req.user._id, outcome: 'success' });
    return res.json({
      success: true,
      message: 'Signed out and invalidated active session tokens.'
    });
  } catch (err) {
    return next(err);
  }
});

// ── POST /api/auth/change-password ────────────────────────────
router.post('/change-password', protect, async (req, res, next) => {
  try {
    const currentPassword = String(req.body.currentPassword || '');
    const newPassword = String(req.body.newPassword || '');

    if (!currentPassword || !newPassword) {
      return res.status(400).json({
        success: false,
        message: 'Current password and new password are required.'
      });
    }

    const pwdCheck = validatePasswordStrength(newPassword);
    if (!pwdCheck.valid) {
      return res.status(400).json({
        success: false,
        message: pwdCheck.message
      });
    }

    const user = await User.findById(req.user._id).select('+passwordHash');
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    const matches = await user.verifyPassword(currentPassword);
    if (!matches) {
      emitSecurityEvent({ event: 'AUTH_PASSWORD_CHANGE_FAILED', req, userId: req.user._id, outcome: 'denied' });
      return res.status(401).json({
        success: false,
        message: 'Current password is incorrect.'
      });
    }

    user.passwordHash = newPassword;
    user.tokenVersion = (user.tokenVersion || 0) + 1;
    await user.save();

    const freshToken = signUserToken(user);
    setAuthCookie(req, res, freshToken);
    emitSecurityEvent({ event: 'AUTH_PASSWORD_CHANGED', req, userId: user._id, outcome: 'success' });
    const payload = {
      success: true,
      cookieAuth: true,
      message: 'Password updated and previous sessions revoked.'
    };
    if (!isSameOriginBrowserRequest(req)) {
      payload.token = freshToken;
    }
    return res.json(payload);
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
