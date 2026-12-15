/* ==========================================================================
   GRAVITY AI Healthcare (Self Care) — Express API Server
   ========================================================================== */

const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');

const config = require('./config/env');
const { connectDB, getDbStatus } = require('./config/db');
const { authLimiter, aiLimiter, apiLimiter } = require('./middleware/rateLimiters');
const { sanitizeRequestInputs, emitSecurityEvent } = require('./middleware/security');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandler');

const FRONTEND_DIR = path.resolve(__dirname, '..');
const ALLOWED_FRONTEND_FILES = new Map([
  ['/', 'index.html'],
  ['/index.html', 'index.html'],
  ['/app.js', 'app.js'],
  ['/styles.css', 'styles.css'],
  ['/config.js', 'config.js'],
  ['/favicon.svg', 'favicon.svg']
]);

function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  // 1. Security Headers & Compression
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
          imgSrc: ["'self'", 'data:', 'blob:'],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          frameAncestors: ["'none'"],
          connectSrc: ["'self'", ...config.CORS_ORIGINS]
        }
      },
      crossOriginResourcePolicy: { policy: 'cross-origin' }
    })
  );
  app.use(compression());

  // 2. CORS Configuration (Same-Origin Requests + Authorized Cross-Origin Hosts)
  app.use(
    cors((req, callback) => {
      const origin = req.headers.origin;
      const baseOpts = {
        credentials: true,
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization']
      };
      if (!origin) return callback(null, { ...baseOpts, origin: true });
      if (origin === 'null') {
        emitSecurityEvent({ event: 'CORS_BLOCKED', req, outcome: 'denied', detail: 'Opaque null origin rejected' });
        const nullErr = new Error('CORS blocked opaque null origin');
        nullErr.statusCode = 403;
        return callback(nullErr);
      }
      const normalized = origin.replace(/\/+$/, '');
      let isSameHostOrigin = false;
      try {
        if (req.headers.host && new URL(normalized).host === req.headers.host) {
          isSameHostOrigin = true;
        }
      } catch {
        isSameHostOrigin = false;
      }
      if (isSameHostOrigin || config.CORS_ORIGINS.includes(normalized)) {
        return callback(null, { ...baseOpts, origin: true });
      }
      emitSecurityEvent({ event: 'CORS_BLOCKED', req, outcome: 'denied', detail: normalized });
      const err = new Error(`CORS blocked origin: ${origin}`);
      err.statusCode = 403;
      return callback(err);
    })
  );

  // 3. Bounded Body Parsers & NoSQL Input Sanitization (10 MB scoped strictly to /api/ai vision base64)
  app.use('/api/ai', express.json({ limit: '10mb' }));
  app.use(express.json({ limit: '256kb' }));
  app.use(express.urlencoded({ extended: false, limit: '256kb' }));
  app.use(sanitizeRequestInputs);

  // 4. Rate Limiting & API Routes
  app.use('/api', apiLimiter);
  app.use('/api/auth/login', authLimiter);
  app.use('/api/auth/signup', authLimiter);
  app.use('/api/ai', aiLimiter);
  app.use('/api/chat', aiLimiter);

  app.use('/api/auth', require('./routes/auth'));
  app.use('/api/profile', require('./routes/profile'));
  app.use('/api/diagnostics', require('./routes/diagnostics'));
  app.use('/api/ai', require('./routes/ai'));
  app.use('/api/reports', require('./routes/reports'));
  app.use('/api/dashboard', require('./routes/dashboard'));
  app.use('/api/doctors', require('./routes/doctors'));
  app.use('/api/appointments', require('./routes/appointments'));
  app.use('/api/reminders', require('./routes/reminders'));
  app.use('/api/chat', require('./routes/chat'));

  // 5. Health Endpoint
  app.get('/api/health', (req, res) => {
    const db = getDbStatus();
    res.json({
      status: 'OK',
      service: 'GRAVITY AI Healthcare API',
      dbState: db.state,
      dbMode: db.mode,
      geminiConfigured: config.hasGeminiKey(),
      timestamp: new Date().toISOString()
    });
  });

  // 6. Explicit Frontend File Serving (NEVER expose backend/ or .env)
  for (const [routePath, filename] of ALLOWED_FRONTEND_FILES.entries()) {
    app.get(routePath, (req, res) => {
      res.sendFile(path.join(FRONTEND_DIR, filename));
    });
  }

  // 7. 404 & Global Error Handling
  app.use('/api', notFoundHandler);
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

async function startServer() {
  await connectDB();
  const app = createApp();
  const server = app.listen(config.PORT, () => {
    console.log(`\nGRAVITY AI Healthcare Server listening on http://localhost:${config.PORT}`);
    console.log(`API Health Check -> http://localhost:${config.PORT}/api/health\n`);
  });
  return server;
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('[Startup Failure]', err.message);
    process.exit(1);
  });
}

module.exports = {
  createApp,
  startServer
};
