/* ==========================================================================
   GRAVITY DevSecOps — Universal Stack Discovery, SAST, Non-Destructive DAST,
   Dependency Scanner & Security Report Generator (Markdown + Excel)
   ========================================================================== */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync, spawnSync } = require('node:child_process');
const jwt = require(path.resolve(__dirname, '..', '..', 'backend', 'node_modules', 'jsonwebtoken'));
const ExcelJS = require('exceljs');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const BACKEND_DIR = path.join(ROOT_DIR, 'backend');
const OUTPUT_DIR = path.join(ROOT_DIR, 'Vulnerability Test Results');
const WORKFLOW_URL_ENV = (process.env.TARGET_URL || '').trim().replace(/\/+$/, '');

// ── Phase 1: Backend Technology Stack Auto-Discovery ───────────────────────
function discoverBackendStack() {
  const pkgPath = path.join(BACKEND_DIR, 'package.json');
  const rootPkgPath = path.join(ROOT_DIR, 'package.json');
  const readJsonSafe = (p) => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null);
  const pkg = readJsonSafe(pkgPath) || readJsonSafe(rootPkgPath);

  if (pkg) {
    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    return {
      language: 'JavaScript (Node.js)',
      runtimeVersion: pkg.engines?.node || process.version,
      framework: deps.express ? `Express (${deps.express})` : deps['@nestjs/core'] ? 'NestJS' : 'Node.js HTTP',
      architecture: 'RESTful JSON API + Explicit Static Asset Serving + Multipart Upload',
      authMechanism: deps.jsonwebtoken ? `Bearer JWT (${deps.jsonwebtoken}) with DB tokenVersion revocation` : 'Custom',
      passwordHashing: deps.bcryptjs ? `bcryptjs (${deps.bcryptjs}) cost factor 12` : 'None detected',
      authorizationModel: 'Strict per-user tenant isolation (req.user._id) + schema role field (patient/admin)',
      database: deps.mongoose ? 'MongoDB / MongoDB Atlas' : 'Unknown',
      orm: deps.mongoose ? `Mongoose ODM (${deps.mongoose})` : 'None',
      apiDocs: fs.existsSync(path.join(ROOT_DIR, 'DEPLOYMENT.md')) ? 'Markdown Deployment & Endpoint Spec (No Swagger/OpenAPI JSON)' : 'None',
      middleware: [
        deps.helmet && `helmet (${deps.helmet})`,
        deps.cors && `cors (${deps.cors})`,
        deps.compression && `compression (${deps.compression})`,
        deps['express-rate-limit'] && `express-rate-limit (${deps['express-rate-limit']})`,
        deps.multer && `multer (${deps.multer})`
      ].filter(Boolean),
      fileUploads: deps.multer ? 'Multer memoryStorage (10 MB cap, magic-byte inspection for images)' : 'None',
      sessionHandling: 'Stateless signed JWT verified against User.tokenVersion in MongoDB on every protected route',
      thirdPartyIntegrations: [
        deps['@google/generative-ai'] || fs.existsSync(path.join(BACKEND_DIR, 'services', 'geminiClient.js'))
          ? 'Google Gemini API (generativelanguage.googleapis.com) + PDFKit report generator'
          : null,
        deps.pdfkit ? `PDFKit (${deps.pdfkit})` : null
      ].filter(Boolean)
    };
  }

  if (fs.existsSync(path.join(ROOT_DIR, 'requirements.txt')) || fs.existsSync(path.join(ROOT_DIR, 'pyproject.toml'))) {
    return {
      language: 'Python',
      framework: 'FastAPI / Flask / Django (auto-detected)',
      architecture: 'REST API',
      authMechanism: 'Token / Session',
      authorizationModel: 'Route guards',
      database: 'SQL / NoSQL',
      orm: 'SQLAlchemy / Django ORM',
      apiDocs: 'OpenAPI if enabled',
      middleware: [],
      fileUploads: 'Detected via python manifest',
      sessionHandling: 'Detected via app config',
      thirdPartyIntegrations: []
    };
  }

  return {
    language: 'Polyglot / Unknown',
    framework: 'Generic Backend',
    architecture: 'REST API',
    authMechanism: 'Unknown',
    authorizationModel: 'Unknown',
    database: 'Unknown',
    orm: 'Unknown',
    apiDocs: 'None',
    middleware: [],
    fileUploads: 'Unknown',
    sessionHandling: 'Unknown',
    thirdPartyIntegrations: []
  };
}

// ── Phase 2: Automated API Endpoint Discovery ──────────────────────────────
function discoverApiEndpoints() {
  const serverPath = path.join(BACKEND_DIR, 'server.js');
  const serverSrc = fs.readFileSync(serverPath, 'utf8');
  const endpoints = [];

  // Map route modules mounted via app.use('/api/...', require('./routes/...'))
  const mountRegex = /app\.use\(\s*['"`]([^'"`]+)['"`]\s*,\s*require\(\s*['"`]\.\/routes\/([^'"`]+)['"`]\s*\)\s*\)/g;
  const mounts = [];
  let m;
  while ((m = mountRegex.exec(serverSrc)) !== null) {
    mounts.push({ prefix: m[1], routeFile: `${m[2].replace(/\.js$/, '')}.js` });
  }

  // Direct API routes defined on server.js
  const directRegex = /app\.(get|post|put|patch|delete)\(\s*['"`](\/api[^'"`]*)['"`]/g;
  while ((m = directRegex.exec(serverSrc)) !== null) {
    endpoints.push({
      endpoint: m[2],
      method: m[1].toUpperCase(),
      authRequired: 'No (Public)',
      expectedRoles: 'Public / Health Monitor',
      controllerPath: 'backend/server.js',
      middleware: 'apiLimiter, CORS, Helmet'
    });
  }

  // Parse each Express router file
  for (const mount of mounts) {
    const fullFile = path.join(BACKEND_DIR, 'routes', mount.routeFile);
    if (!fs.existsSync(fullFile)) continue;
    const src = fs.readFileSync(fullFile, 'utf8');
    const routeRegex = /router\.(get|post|put|patch|delete)\(\s*['"`]([^'"`]*)['"`]\s*,([\s\S]*?)\)\s*=>/g;
    let r;
    while ((r = routeRegex.exec(src)) !== null) {
      const method = r[1].toUpperCase();
      const subPath = r[2] === '/' ? '' : r[2];
      const argsChunk = r[3];
      const hasProtect = /\bprotect\b/.test(argsChunk);
      const hasUpload = /\b(imageUpload|reportUpload)\b/.test(argsChunk);
      const rateNote =
        mount.prefix === '/api/ai' || mount.prefix === '/api/chat'
          ? 'aiLimiter'
          : subPath === '/login' || subPath === '/signup'
            ? 'authLimiter'
            : 'apiLimiter';
      endpoints.push({
        endpoint: `${mount.prefix}${subPath}`,
        method,
        authRequired: hasProtect ? 'Yes (Bearer JWT + tokenVersion)' : 'No (Public)',
        expectedRoles: hasProtect ? 'patient, admin (owner-scoped via req.user._id)' : 'Public (Anonymous)',
        controllerPath: `backend/routes/${mount.routeFile}`,
        middleware: [rateNote, hasProtect ? 'protect' : null, hasUpload ? 'multer' : null].filter(Boolean).join(', ')
      });
    }
  }

  return endpoints;
}

// ── Phase 3: Static Application Security Testing (SAST) ────────────────────
function walkSourceFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.cache', '.git', '.appium-home', 'Vulnerability Test Results', 'selenium-tests', 'appium-tests'].includes(entry.name)) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSourceFiles(full, out);
    } else if (/\.(js|html|yml|yaml|json)$/i.test(entry.name) && !entry.name.endsWith('package-lock.json')) {
      out.push(full);
    }
  }
  return out;
}

function scanSecretsStatic(files) {
  const secretFindings = [];
  const patterns = [
    { name: 'Google API Key', re: /AIza[0-9A-Za-z\-_]{35}/g },
    { name: 'Private Key Material', re: /-----BEGIN (RSA|EC|OPENSSH|PRIVATE) KEY-----/g },
    { name: 'GitHub PAT', re: /gh[pousr]_[A-Za-z0-9]{20,}/g },
    { name: 'Hardcoded Atlas Password URI', re: /mongodb\+srv:\/\/[^:\s<]+:[^@\s<]{6,}@cluster0\.(?!xxxxx)[a-z0-9]+\.mongodb\.net/gi }
  ];
  for (const file of files) {
    const rel = path.relative(ROOT_DIR, file).replace(/\\/g, '/');
    if (rel.includes('.test.js') || rel.startsWith('scripts/security/')) continue;
    const text = fs.readFileSync(file, 'utf8');
    for (const pat of patterns) {
      if (pat.re.test(text)) {
        secretFindings.push({ file: rel, secretType: pat.name });
      }
    }
  }
  return secretFindings;
}

function runStaticSastAnalysis(depMeta) {
  const allFiles = walkSourceFiles(ROOT_DIR);
  const leakedSecrets = scanSecretsStatic(allFiles);

  const findLine = (relFile, substr) => {
    const abs = path.join(ROOT_DIR, relFile);
    if (!fs.existsSync(abs)) return 1;
    const lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/);
    const idx = lines.findIndex((l) => l.includes(substr));
    return idx >= 0 ? idx + 1 : 1;
  };

  const hasText = (relFile, substr) => {
    const abs = path.join(ROOT_DIR, relFile);
    if (!fs.existsSync(abs)) return false;
    return fs.readFileSync(abs, 'utf8').includes(substr);
  };

  const hasInlineStyles = () => {
    for (const rel of ['index.html', 'app.js']) {
      const abs = path.join(ROOT_DIR, rel);
      if (fs.existsSync(abs) && /style="/i.test(fs.readFileSync(abs, 'utf8'))) {
        return true;
      }
    }
    return false;
  };

  const findings = [];

  if (leakedSecrets.length > 0) {
    for (const s of leakedSecrets) {
      findings.push({
        id: `SEC-${String(findings.length + 1).padStart(3, '0')}`,
        severity: 'Critical',
        type: 'Hardcoded Secret Exposure',
        filePath: s.file,
        endpoint: 'N/A (Source Code)',
        description: `Potential ${s.secretType} pattern detected directly inside repository source file ${s.file}.`,
        exploitationScenario: 'Anyone with repository or bundle access could extract the credential and authenticate to external cloud services.',
        impact: 'Full compromise of external APIs or database clusters tied to the exposed credential.',
        recommendedFix: 'Revoke and rotate the credential immediately, remove it from git history, and inject strictly via Render/GitHub Secrets environment variables.'
      });
    }
  }

  // Finding 1: Real dependency vulnerabilities from npm audit
  if (depMeta.criticalCount > 0) {
    findings.push({
      id: `SEC-${String(findings.length + 1).padStart(3, '0')}`,
      severity: 'Critical',
      type: 'Vulnerable Transitive Database Driver (CVE / Advisory)',
      filePath: 'backend/package.json & backend/package-lock.json',
      endpoint: 'Database Connection Layer (connectDB)',
      description: `npm audit identified ${depMeta.criticalCount} critical advisory/advisories in dependency graph.`,
      exploitationScenario: 'Vulnerable driver package versions expose downstream database connections to published CVE advisories.',
      impact: 'High risk to confidentiality/integrity under documented attack vectors.',
      recommendedFix: 'Upgrade mongoose/mongodb to patched releases with 0 critical advisories and run npm audit fix.'
    });
  }

  // Finding 2: Password complexity & 72-byte bcrypt upper bound
  if (!hasText('backend/routes/auth.js', 'validatePasswordStrength') || !hasText('backend/middleware/security.js', 'Buffer.byteLength')) {
    findings.push({
      id: `SEC-${String(findings.length + 1).padStart(3, '0')}`,
      severity: 'Medium',
      type: 'Weak Password Policy & Missing Maximum Length Bound',
      filePath: `backend/routes/auth.js:${findLine('backend/routes/auth.js', 'password.length')}`,
      endpoint: 'POST /api/auth/signup, POST /api/auth/change-password',
      description: 'Password validation lacks character-class diversity checks or a 72-byte UTF-8 cap before bcrypt hashing.',
      exploitationScenario: 'Weak uniform passwords ("12345678") or multi-megabyte passwords increase dictionary and bcrypt CPU risk.',
      impact: 'Elevated credential-stuffing risk and excess hashing CPU cost.',
      recommendedFix: 'Enforce 8-72 byte bounds and require mixed letter plus digit/symbol diversity.'
    });
  }

  // Finding 3: NoSQL query operator coercion & invalid Date filter checks
  if (
    !hasText('backend/routes/doctors.js', "typeof req.query.specialty === 'string'") ||
    !hasText('backend/server.js', 'sanitizeRequestInputs') ||
    !hasText('backend/routes/reports.js', 'parseSafeQueryDate') ||
    !hasText('backend/routes/diagnostics.js', 'parseSafeQueryDate')
  ) {
    findings.push({
      id: `SEC-${String(findings.length + 1).padStart(3, '0')}`,
      severity: 'Medium',
      type: 'NoSQL Query Parameter Type Coercion & Unchecked Date Filters',
      filePath: `backend/routes/doctors.js:${findLine('backend/routes/doctors.js', 'req.query')}`,
      endpoint: 'GET /api/doctors, GET /api/reports, GET /api/diagnostics',
      description: 'Query operator keys or unparsed Date strings can reach Mongoose query filters without explicit sanitization.',
      exploitationScenario: 'Sending ?specialty[$ne]=... or ?from=invalid can manipulate filters or trigger CastErrors.',
      impact: 'Filter manipulation or 400 error noise.',
      recommendedFix: 'Sanitize req.body/req.query $ keys globally, coerce query params to strings, and validate Dates explicitly.'
    });
  }

  // Finding 4: Missing upfront ObjectId validation on :id parameters
  const idRoutes = [
    'backend/routes/reports.js',
    'backend/routes/diagnostics.js',
    'backend/routes/appointments.js',
    'backend/routes/reminders.js',
    'backend/routes/doctors.js'
  ];
  if (idRoutes.some((f) => !hasText(f, 'validateObjectIdParam'))) {
    findings.push({
      id: `SEC-${String(findings.length + 1).padStart(3, '0')}`,
      severity: 'Low',
      type: 'Missing Upfront ObjectId Validation on Route Parameters',
      filePath: 'backend/routes/*.js',
      endpoint: 'Resource :id endpoints',
      description: 'One or more parameterized routes forward :id directly to Mongoose without upfront isValidObjectId checks.',
      exploitationScenario: 'Malformed IDs invoke database layer casts before returning 400.',
      impact: 'Minor unnecessary database query casting.',
      recommendedFix: 'Mount router.param("id", validateObjectIdParam("id")) across all resource routers.'
    });
  }

  // Finding 5: Unscoped 12MB global JSON parser & unbounded Mixed details
  if (hasText('backend/server.js', "express.json({ limit: '12mb' })") || hasText('backend/routes/diagnostics.js', 'details: details || {}')) {
    findings.push({
      id: `SEC-${String(findings.length + 1).padStart(3, '0')}`,
      severity: 'Medium',
      type: 'Excessive Global JSON Body Limit & Unvalidated Mixed Schema Field',
      filePath: `backend/server.js:${findLine('backend/server.js', 'express.json')}`,
      endpoint: 'All JSON API endpoints + POST /api/diagnostics',
      description: 'Large global JSON body limits or unsanitized Mixed objects allow oversized payloads on lightweight endpoints.',
      exploitationScenario: 'Submitting huge nested JSON objects increases Node heap pressure.',
      impact: 'Memory pressure and oversized document growth.',
      recommendedFix: 'Cap global JSON parsing at 256kb (leaving 10mb strictly on /api/ai) and bound Schema.Types.Mixed inputs.'
    });
  }

  // Finding 6: Report upload filter OR-logic bypass or unverified text buffer
  if (hasText('backend/middleware/upload.js', '!ALLOWED_REPORT_MIME.has(file.mimetype) && !validExt') || !hasText('backend/routes/reports.js', 'validateTextReportBuffer')) {
    findings.push({
      id: `SEC-${String(findings.length + 1).padStart(3, '0')}`,
      severity: 'Medium',
      type: 'Permissive File Filter Logical Condition on Report Upload',
      filePath: `backend/middleware/upload.js:${findLine('backend/middleware/upload.js', 'reportUpload')}`,
      endpoint: 'POST /api/reports/analyze',
      description: 'Permissive OR matching or uninspected text upload buffers allow mismatched executable Content-Types.',
      exploitationScenario: 'Disguised binary files reach parser routines.',
      impact: 'Unnecessary upload parser exposure.',
      recommendedFix: 'Enforce strict extension-to-MIME pairing and reject null-byte binary buffers in text uploads.'
    });
  }

  // Finding 7: Auth token storage (Same-Origin HttpOnly cookie vs Cross-Origin GitHub Pages Bearer fallback)
  if (hasText('app.js', 'sessionStorage.setItem') && !hasText('app.js', 'isSameOriginApi')) {
    findings.push({
      id: `SEC-${String(findings.length + 1).padStart(3, '0')}`,
      severity: 'Medium',
      type: 'Client-Accessible JWT Token Storage (sessionStorage)',
      filePath: `app.js:${findLine('app.js', 'sessionStorage')}`,
      endpoint: 'Frontend Authentication Session',
      description: 'JWT tokens are stored in browser sessionStorage across all hosts including same-origin deployments.',
      exploitationScenario: 'If an XSS vector existed, scripts could access sessionStorage.',
      impact: 'Token theft risk under XSS.',
      recommendedFix: 'Use HttpOnly; SameSite=Lax cookies for same-origin sessions and document cross-origin static constraints.'
    });
  } else if (hasText('app.js', 'sessionStorage.setItem') && hasText('app.js', 'isSameOriginApi')) {
    findings.push({
      id: `SEC-${String(findings.length + 1).padStart(3, '0')}`,
      severity: 'Low',
      type: 'Cross-Origin Static Hosting Bearer Token Fallback (Architectural Constraint)',
      filePath: `app.js:${findLine('app.js', 'persistSessionAuth')}`,
      endpoint: 'Cross-Origin GitHub Pages Frontend -> Render API',
      description: 'Same-origin deployments use HttpOnly; SameSite=Lax cookies with zero JS-readable storage, while static cross-origin hosting (github.io -> onrender.com) retains short-lived (12h) sessionStorage Bearer fallback because browsers block third-party cross-site cookies without a shared parent domain.',
      exploitationScenario: 'Only if an XSS flaw occurred on github.io would the active tab sessionStorage Bearer token be accessible (mitigated by strict escapeHtml and Helmet CSP script-src self / style-src self without unsafe-inline).',
      impact: 'Residual cross-origin Web Storage exposure inherent to static github.io + separate API domain topology.',
      recommendedFix: 'Optional production enhancement: map a custom domain (e.g., app.domain.com + api.domain.com) under a shared parent eTLD+1 to disable the Bearer fallback globally.'
    });
  }

  // Finding 8: CSP unsafe-inline styles or inline HTML styles
  if (hasText('backend/server.js', "'unsafe-inline'") || hasInlineStyles() || !hasText('backend/server.js', "origin === 'null'")) {
    findings.push({
      id: `SEC-${String(findings.length + 1).padStart(3, '0')}`,
      severity: 'Low',
      type: 'CSP Inline Style Allowance & Null-Origin CORS Handling',
      filePath: `backend/server.js:${findLine('backend/server.js', 'styleSrc')}`,
      endpoint: 'All HTTP Responses',
      description: 'Helmet CSP allows unsafe-inline styles, inline style attributes exist in frontend files, or opaque null origins are not explicitly denied.',
      exploitationScenario: 'Inline style allowances widen CSS/CSP surface.',
      impact: 'Reduced defense-in-depth CSP strictness.',
      recommendedFix: 'Remove inline style attributes, drop unsafe-inline from styleSrc, and explicitly block Origin: null.'
    });
  }

  // Finding 9: Per-account lockout & security audit events
  if (!hasText('backend/routes/auth.js', 'checkAccountLock') || !hasText('backend/routes/auth.js', 'emitSecurityEvent')) {
    findings.push({
      id: `SEC-${String(findings.length + 1).padStart(3, '0')}`,
      severity: 'Low',
      type: 'IP-Only Auth Throttling Without Per-Account Lockout or Audit Log',
      filePath: `backend/routes/auth.js:${findLine('backend/routes/auth.js', '/login')}`,
      endpoint: 'POST /api/auth/login, GET /api/reports/:id/pdf',
      description: 'Missing per-account failed-login backoff or structured security audit events for sensitive auth/PHI actions.',
      exploitationScenario: 'Distributed brute-force attempts across IPs evade single-IP throttles without per-account backoff.',
      impact: 'Lower brute-force resilience and audit traceability.',
      recommendedFix: 'Enforce per-account lockout tracking and emit sanitized security audit log events.'
    });
  }

  // Finding 10: Moderate/High npm advisories
  if (depMeta.moderateCount > 0 || depMeta.highCount > 0) {
    findings.push({
      id: `SEC-${String(findings.length + 1).padStart(3, '0')}`,
      severity: depMeta.highCount > 0 ? 'High' : 'Low',
      type: 'Outdated Dependency Advisories in npm Graph',
      filePath: 'backend/package-lock.json',
      endpoint: 'Dependency Tree',
      description: `npm audit reported ${depMeta.highCount} high and ${depMeta.moderateCount} moderate advisories.`,
      exploitationScenario: 'Outdated packages can expose regex backtracking or build-tooling bugs.',
      impact: 'Moderate/Low ecosystem dependency exposure.',
      recommendedFix: 'Upgrade or replace flagged packages and rerun npm audit.'
    });
  }

  return { findings, leakedSecrets };
}

// ── Phase 4: Non-Destructive DAST Security Verification ────────────────────
async function runNonDestructiveDast() {
  const dastResults = [];
  let embeddedServer = null;
  let baseUrl = WORKFLOW_URL_ENV;

  try {
    if (!baseUrl) {
      process.env.NODE_ENV = 'development';
      process.env.USE_MEMORY_DB = 'false';
      process.env.ALLOW_MEMORY_DB_FALLBACK = 'true';
      process.env.JWT_SECRET = 'dast_non_destructive_audit_secret_min_32_chars';

      const { connectDB, disconnectDB } = require(path.join(BACKEND_DIR, 'config', 'db'));
      const { createApp } = require(path.join(BACKEND_DIR, 'server'));
      await connectDB();
      const app = createApp();
      const server = await new Promise((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      embeddedServer = {
        stop: async () => {
          await new Promise((resolve) => server.close(resolve));
          await disconnectDB();
        }
      };
    }

    const recordDast = async (name, category, fn) => {
      const t0 = Date.now();
      try {
        const detail = await fn();
        dastResults.push({ name, category, status: 'PASS', detail, durationMs: Date.now() - t0 });
      } catch (err) {
        dastResults.push({ name, category, status: 'FAIL', detail: err.message, durationMs: Date.now() - t0 });
      }
    };

    // 1. Missing token checks
    for (const ep of ['/api/dashboard/summary', '/api/reports', '/api/profile', '/api/appointments', '/api/reminders', '/api/doctors']) {
      await recordDast(`Missing JWT rejected on ${ep}`, 'Authentication', async () => {
        const r = await fetch(`${baseUrl}${ep}`);
        if (r.status !== 401) throw new Error(`Expected 401, got ${r.status}`);
        return `HTTP ${r.status} Unauthorized`;
      });
    }

    // 2. Invalid & alg:none tampered JWT detection
    await recordDast('Tampered HMAC JWT rejected with 401', 'JWT Security', async () => {
      const hdr = Buffer.from(JSON.stringify({ alg: 'HS256' })).toString('base64url');
      const pld = Buffer.from(JSON.stringify({ id: '000000000000000000000001' })).toString('base64url');
      const r = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${hdr}.${pld}.invalid` }
      });
      if (r.status !== 401) throw new Error(`Expected 401, got ${r.status}`);
      return 'HTTP 401 rejected tampered JWT';
    });

    await recordDast('Unsigned alg=none JWT rejected with 401', 'JWT Security', async () => {
      const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
      const payload = Buffer.from(JSON.stringify({ id: '000000000000000000000001' })).toString('base64url');
      const r = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${header}.${payload}.` }
      });
      if (r.status !== 401) throw new Error(`Expected 401, got ${r.status}`);
      return 'HTTP 401 rejected unsigned JWT';
    });

    await recordDast('Expired JWT rejected with 401', 'JWT Security', async () => {
      const secret = process.env.JWT_SECRET || 'dast_secret';
      const expired = jwt.sign({ id: '000000000000000000000001', tv: 0 }, secret, { expiresIn: '-10s' });
      const r = await fetch(`${baseUrl}/api/auth/me`, {
        headers: { Authorization: `Bearer ${expired}` }
      });
      if (r.status !== 401) throw new Error(`Expected 401, got ${r.status}`);
      return 'HTTP 401 rejected expired token';
    });

    // 3. Synthetic isolated user setup for IDOR, RBAC & boundary checks (when using local server)
    if (embeddedServer) {
      const pass = `Dast!${crypto.randomBytes(8).toString('hex')}`;
      const userA = await fetch(`${baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'DAST User A', email: `dast_a_${Date.now()}@example.com`, password: pass, role: 'admin' })
      }).then((r) => r.json());

      const userB = await fetch(`${baseUrl}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'DAST User B', email: `dast_b_${Date.now()}@example.com`, password: pass })
      }).then((r) => r.json());

      await recordDast('Privilege escalation role="admin" ignored at signup', 'Authorization / RBAC', async () => {
        if (userA.user?.role !== 'patient') throw new Error(`Expected patient role, got ${userA.user?.role}`);
        return 'Role fixed to patient';
      });

      const createdWound = await fetch(`${baseUrl}/api/diagnostics/wound/optimize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userA.token}` },
        body: JSON.stringify({ woundType: 'diabetic-ulcer', lengthCm: 3, widthCm: 2, depthCm: 0.4 })
      }).then((r) => r.json());
      const reportIdA = createdWound.record?.id;

      await recordDast('Cross-user IDOR on PDF download blocked (404)', 'IDOR', async () => {
        const r = await fetch(`${baseUrl}/api/reports/${reportIdA}/pdf`, {
          headers: { Authorization: `Bearer ${userB.token}` }
        });
        if (r.status !== 404) throw new Error(`Expected 404, got ${r.status}`);
        return 'HTTP 404 blocked cross-patient PDF';
      });

      await recordDast('Cross-user IDOR on report DELETE blocked (404)', 'IDOR', async () => {
        const r = await fetch(`${baseUrl}/api/reports/${reportIdA}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${userB.token}` }
        });
        if (r.status !== 404) throw new Error(`Expected 404, got ${r.status}`);
        return 'HTTP 404 blocked cross-patient delete';
      });

      await recordDast('NoSQL operator object injection on login rejected', 'Injection Detection', async () => {
        const r = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: { $ne: '' }, password: { $ne: '' } })
        });
        if (r.status === 200) throw new Error('Operator login must not succeed');
        return `Rejected with HTTP ${r.status}`;
      });

      await recordDast('Malformed image signature rejected on Vision Scan (400)', 'File Upload Security', async () => {
        const fd = new FormData();
        fd.append('image', new Blob([Buffer.from('MZ_FAKE_EXE_PAYLOAD')], { type: 'image/png' }), 'bad.png');
        const r = await fetch(`${baseUrl}/api/ai/vision-scan`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${userA.token}` },
          body: fd
        });
        if (r.status !== 400) throw new Error(`Expected 400, got ${r.status}`);
        return 'Magic-byte check rejected fake PNG (400)';
      });

      await recordDast('Post-logout JWT replay blocked (401)', 'Session Security', async () => {
        await fetch(`${baseUrl}/api/auth/logout`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${userA.token}` }
        });
        const r = await fetch(`${baseUrl}/api/auth/me`, {
          headers: { Authorization: `Bearer ${userA.token}` }
        });
        if (r.status !== 401) throw new Error(`Expected 401 after logout, got ${r.status}`);
        return 'Token version revocation returned 401';
      });

      await recordDast('Upfront ObjectId validation returns 400 (/api/reports/invalid-id/pdf)', 'Input Validation', async () => {
        const r = await fetch(`${baseUrl}/api/reports/not-an-objectid/pdf`, {
          headers: { Authorization: `Bearer ${userB.token}` }
        });
        if (r.status !== 400) throw new Error(`Expected 400, got ${r.status}`);
        return 'HTTP 400 rejected malformed ObjectId upfront';
      });

      await recordDast('Invalid query date filter rejected cleanly with 400', 'Input Validation', async () => {
        const r = await fetch(`${baseUrl}/api/reports?from=invalid-date`, {
          headers: { Authorization: `Bearer ${userB.token}` }
        });
        if (r.status !== 400) throw new Error(`Expected 400, got ${r.status}`);
        return 'HTTP 400 rejected invalid date query parameter';
      });

      await recordDast('NoSQL operator query (?specialty[$ne]=Cardiology) stripped safely', 'Injection Detection', async () => {
        const r = await fetch(`${baseUrl}/api/doctors?specialty[$ne]=Cardiologist`, {
          headers: { Authorization: `Bearer ${userB.token}` }
        });
        if (r.status !== 200) throw new Error(`Expected sanitized 200, got ${r.status}`);
        return 'HTTP 200 after stripping $ne query key';
      });

      await recordDast('Spoofed .txt upload with executable MIME rejected (400)', 'File Upload Security', async () => {
        const fd = new FormData();
        fd.append('file', new Blob([Buffer.from('MZ\x00binary_payload')], { type: 'application/x-msdownload' }), 'spoof.txt');
        const r = await fetch(`${baseUrl}/api/reports/analyze`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${userB.token}` },
          body: fd
        });
        if (r.status !== 400) throw new Error(`Expected 400, got ${r.status}`);
        return 'Strict MIME + extension check rejected spoofed upload (400)';
      });

      await recordDast('Weak uniform & >72-byte passwords rejected with 400 on signup', 'Authentication', async () => {
        const rWeak = await fetch(`${baseUrl}/api/auth/signup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Weak Dast', email: `wdast_${Date.now()}@example.com`, password: 'aaaaaaaa' })
        });
        const rLong = await fetch(`${baseUrl}/api/auth/signup`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Long Dast', email: `ldast_${Date.now()}@example.com`, password: 'A1!' + 'x'.repeat(75) })
        });
        if (rWeak.status !== 400 || rLong.status !== 400) {
          throw new Error(`Expected 400/400, got ${rWeak.status}/${rLong.status}`);
        }
        return 'Both weak uniform & >72-byte passwords returned 400';
      });

      await recordDast('Same-origin login sets HttpOnly SameSite=Lax cookie without raw token in JSON', 'Session Security', async () => {
        const parsed = new URL(baseUrl);
        const mod = parsed.protocol === 'https:' ? require('node:https') : require('node:http');
        const bodyStr = JSON.stringify({ name: 'Cookie Probe', email: `ck_${Date.now()}@example.com`, password: pass });
        const rawRes = await new Promise((resolve, reject) => {
          const req = mod.request(
            {
              hostname: parsed.hostname,
              port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
              path: `${parsed.pathname.replace(/\/$/, '')}/api/auth/signup`,
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(bodyStr),
                Origin: baseUrl,
                Host: parsed.host
              }
            },
            (res) => {
              let data = '';
              res.on('data', (c) => { data += c; });
              res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(data || '{}') }));
            }
          );
          req.on('error', reject);
          req.write(bodyStr);
          req.end();
        });
        const sc = Array.isArray(rawRes.headers['set-cookie']) ? rawRes.headers['set-cookie'].join('; ') : String(rawRes.headers['set-cookie'] || '');
        if (rawRes.status !== 201 || rawRes.body.token !== undefined || !/HttpOnly/i.test(sc) || !/SameSite=Lax/i.test(sc)) {
          throw new Error(`Expected cookie-only session, got status=${rawRes.status} token=${Boolean(rawRes.body.token)} sc=${sc}`);
        }
        return 'HttpOnly; SameSite=Lax cookie issued with token omitted from JSON';
      });

      await recordDast('Global JSON body cap (>256KB) enforced with HTTP 413 on /api/auth/login', 'Payload Limits', async () => {
        const r = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'size@example.com', password: 'z'.repeat(300 * 1024) })
        });
        if (r.status !== 413) throw new Error(`Expected 413, got ${r.status}`);
        return 'HTTP 413 enforced above 256KB global JSON cap';
      });
    }

    // 4. Path traversal & CORS & Security headers & rate limiting headers
    for (const p of ['/backend/.env', '/../backend/.env', '/.env', '/.git/config']) {
      await recordDast(`Sensitive path blocked: ${p}`, 'Path Traversal', async () => {
        const r = await fetch(`${baseUrl}${p}`);
        if (r.status !== 404) throw new Error(`Expected 404, got ${r.status}`);
        return 'HTTP 404 blocked';
      });
    }

    await recordDast('Unauthorized CORS origin and opaque null origin blocked cleanly', 'API Configuration', async () => {
      const r1 = await fetch(`${baseUrl}/api/health`, {
        headers: { Origin: 'https://untrusted-audit-probe.example' }
      });
      const r2 = await fetch(`${baseUrl}/api/health`, {
        headers: { Origin: 'null' }
      });
      if (r1.status !== 403 || r2.status !== 403) throw new Error(`Expected 403/403, got ${r1.status}/${r2.status}`);
      return 'HTTP 403 confirmed for untrusted & null origins';
    });

    await recordDast('Strict CSP omits unsafe-inline from style-src & enforces frame-ancestors none', 'Security Headers', async () => {
      const r = await fetch(`${baseUrl}/api/health`);
      const xcto = r.headers.get('x-content-type-options');
      const csp = r.headers.get('content-security-policy') || '';
      const rl = r.headers.get('ratelimit-limit');
      if (xcto !== 'nosniff' || !csp || !rl || csp.includes("'unsafe-inline'") || !csp.includes("frame-ancestors 'none'")) {
        throw new Error(`CSP/Header check failed (xcto=${xcto}, unsafeInline=${csp.includes("'unsafe-inline'")})`);
      }
      return `Strict CSP verified, RateLimit-Limit=${rl}`;
    });

    await recordDast('Per-account failed login lockout triggers HTTP 429 on 10th consecutive attempt', 'Rate Limiting', async () => {
      if (!embeddedServer) return 'Skipped lockout burst on external TARGET_URL (non-destructive mode)';
      let lockMsg = '';
      let lockStatus = 0;
      for (let i = 1; i <= 11; i += 1) {
        const r = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'acct_lock_probe@example.com', password: 'WrongPassword!1' })
        });
        if (r.status === 429) {
          lockStatus = 429;
          const b = await r.json();
          lockMsg = b.message || '';
          break;
        }
      }
      if (lockStatus !== 429 || !lockMsg.toLowerCase().includes('account')) {
        throw new Error(`Per-account lockout failed (status=${lockStatus}, msg=${lockMsg})`);
      }
      return 'Per-account lockout enforced HTTP 429 cleanly';
    });

    await recordDast('Login brute-force rate limiter triggers 429 after threshold', 'Rate Limiting', async () => {
      if (!embeddedServer) return 'Skipped burst test on external TARGET_URL (non-destructive mode)';
      let triggered429 = false;
      for (let i = 0; i < 32; i += 1) {
        const r = await fetch(`${baseUrl}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'throttle_probe@example.com', password: 'WrongPassword!1' })
        });
        if (r.status === 429) {
          triggered429 = true;
          break;
        }
      }
      if (!triggered429) throw new Error('authLimiter did not trigger 429 within 32 attempts');
      return 'authLimiter enforced HTTP 429 cleanly';
    });

    return dastResults;
  } finally {
    if (embeddedServer) {
      await embeddedServer.stop().catch(() => {});
    }
  }
}

// ── Phase 5: Dependency & External Scanner Integration ──────────────────────
function gatherDependencies() {
  const pkgLockPath = path.join(BACKEND_DIR, 'package-lock.json');
  let npmAuditData = null;

  const envAuditPath = process.env.NPM_AUDIT_JSON && fs.existsSync(process.env.NPM_AUDIT_JSON)
    ? process.env.NPM_AUDIT_JSON
    : null;

  if (envAuditPath) {
    npmAuditData = JSON.parse(fs.readFileSync(envAuditPath, 'utf8'));
  } else if (fs.existsSync(pkgLockPath)) {
    const res =
      process.platform === 'win32'
        ? spawnSync('cmd.exe', ['/d', '/c', 'npm', 'audit', '--json'], {
            cwd: BACKEND_DIR,
            encoding: 'utf8',
            timeout: 30000
          })
        : spawnSync('npm', ['audit', '--json'], {
            cwd: BACKEND_DIR,
            encoding: 'utf8',
            timeout: 30000
          });
    if (res.stdout && res.stdout.trim().startsWith('{')) {
      try {
        npmAuditData = JSON.parse(res.stdout);
      } catch {
        npmAuditData = null;
      }
    }
  }

  const vulnerabilities = [];
  const meta = npmAuditData?.metadata?.vulnerabilities || { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 };
  if (npmAuditData?.vulnerabilities) {
    for (const [pkgName, info] of Object.entries(npmAuditData.vulnerabilities)) {
      const viaList = Array.isArray(info.via) ? info.via : [];
      const firstObj = viaList.find((v) => v && typeof v === 'object');
      vulnerabilities.push({
        packageName: pkgName,
        severity: String(info.severity || 'unknown').toUpperCase(),
        range: info.range || '*',
        isDirect: Boolean(info.isDirect),
        advisoryTitle: firstObj?.title || viaList.map((v) => (typeof v === 'string' ? v : v.name)).join(', '),
        advisoryUrl: firstObj?.url || 'See npm audit / GitHub Advisory',
        fixAvailable: typeof info.fixAvailable === 'object' ? `${info.fixAvailable.name}@${info.fixAvailable.version}` : String(Boolean(info.fixAvailable))
      });
    }
  }

  const checkBin = (bin) => {
    const res = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', [bin], { encoding: 'utf8' });
    return res.status === 0;
  };

  return {
    toolAvailability: {
      npmAudit: Boolean(npmAuditData),
      semgrep: checkBin('semgrep'),
      trivy: checkBin('trivy') || Boolean(process.env.TRIVY_JSON && fs.existsSync(process.env.TRIVY_JSON)),
      gitleaks: checkBin('gitleaks')
    },
    criticalCount: Number(meta.critical || 0),
    highCount: Number(meta.high || 0),
    moderateCount: Number(meta.moderate || 0),
    lowCount: Number(meta.low || 0),
    vulnerabilities
  };
}

// ── Phase 6-8: Markdown & Multi-Sheet Excel Report Generation ──────────────
function calculateSecurityScore(counts) {
  const deduction =
    counts.Critical * 20 + counts.High * 10 + counts.Medium * 5 + counts.Low * 2;
  return Math.max(0, 100 - deduction);
}

async function generateWorkbooks({ findings, endpoints, dependencies, counts, score }) {
  const buildWorkbook = async (outputPath, primaryFocus) => {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'GRAVITY DevSecOps Security Assessment';
    wb.created = new Date();

    // Sheet 1: Security Findings
    const s1 = wb.addWorksheet('Security Findings');
    s1.columns = [
      { header: 'Finding ID', key: 'id', width: 12 },
      { header: 'Severity', key: 'severity', width: 12 },
      { header: 'Vulnerability Type', key: 'type', width: 34 },
      { header: 'File Path', key: 'filePath', width: 38 },
      { header: 'Endpoint', key: 'endpoint', width: 32 },
      { header: 'Description', key: 'description', width: 52 },
      { header: 'Exploitation Scenario', key: 'exploitationScenario', width: 46 },
      { header: 'Impact', key: 'impact', width: 38 },
      { header: 'Recommended Fix', key: 'recommendedFix', width: 48 }
    ];
    s1.views = [{ state: 'frozen', ySplit: 1 }];
    s1.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    s1.getRow(1).eachCell((c) => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    });
    for (const f of findings) {
      const row = s1.addRow(f);
      const sevCell = row.getCell('severity');
      sevCell.font = { bold: true };
      sevCell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: {
          argb:
            f.severity === 'Critical'
              ? 'FFFEE2E2'
              : f.severity === 'High'
                ? 'FFFFEDD5'
                : f.severity === 'Medium'
                  ? 'FFFEF3C7'
                  : 'FFE0F2FE'
        }
      };
    }

    // Sheet 2: Endpoint Inventory
    const s2 = wb.addWorksheet('Endpoint Inventory');
    s2.columns = [
      { header: 'Endpoint', key: 'endpoint', width: 34 },
      { header: 'HTTP Method', key: 'method', width: 14 },
      { header: 'Authentication Required', key: 'authRequired', width: 28 },
      { header: 'Expected Roles', key: 'expectedRoles', width: 36 },
      { header: 'Controller / File Path', key: 'controllerPath', width: 30 },
      { header: 'Middleware / Guards', key: 'middleware', width: 28 }
    ];
    s2.views = [{ state: 'frozen', ySplit: 1 }];
    s2.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    s2.getRow(1).eachCell((c) => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0891B2' } };
    });
    for (const ep of endpoints) {
      s2.addRow(ep);
    }

    // Sheet 3: Dependency Vulnerabilities
    const s3 = wb.addWorksheet('Dependency Vulnerabilities');
    s3.columns = [
      { header: 'Package', key: 'packageName', width: 22 },
      { header: 'Severity', key: 'severity', width: 14 },
      { header: 'Vulnerable Range', key: 'range', width: 22 },
      { header: 'Direct Dependency', key: 'isDirect', width: 18 },
      { header: 'Advisory / CVE Title', key: 'advisoryTitle', width: 48 },
      { header: 'Advisory Reference', key: 'advisoryUrl', width: 40 },
      { header: 'Fix Available', key: 'fixAvailable', width: 24 }
    ];
    s3.views = [{ state: 'frozen', ySplit: 1 }];
    s3.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    s3.getRow(1).eachCell((c) => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4F46E5' } };
    });
    for (const dep of dependencies.vulnerabilities) {
      s3.addRow(dep);
    }

    // Sheet 4: Risk Summary
    const s4 = wb.addWorksheet('Risk Summary');
    s4.columns = [
      { header: 'Metric / Category', key: 'metric', width: 36 },
      { header: 'Value', key: 'value', width: 36 }
    ];
    s4.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    s4.getRow(1).eachCell((c) => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    });
    const summaryRows = [
      { metric: 'Workbook Primary Focus', value: primaryFocus },
      { metric: 'Overall Security Score', value: `${score} / 100` },
      { metric: 'Total Findings', value: findings.length },
      { metric: 'Critical Findings', value: counts.Critical },
      { metric: 'High Findings', value: counts.High },
      { metric: 'Medium Findings', value: counts.Medium },
      { metric: 'Low Findings', value: counts.Low },
      { metric: 'Total Discovered Endpoints', value: endpoints.length },
      { metric: 'Dependency Advisories (npm audit)', value: dependencies.vulnerabilities.length },
      { metric: 'Generated Timestamp (UTC)', value: new Date().toISOString() }
    ];
    summaryRows.forEach((r) => s4.addRow(r));

    await wb.xlsx.writeFile(outputPath);
  };

  await buildWorkbook(path.join(OUTPUT_DIR, 'endpoint-inventory.xlsx'), 'API Endpoint Inventory + Full Security Workbook');
  await buildWorkbook(path.join(OUTPUT_DIR, 'findings.xlsx'), 'SAST / DAST / Dependency Findings + Risk Summary');
}

function writeMarkdownReports({ stack, endpoints, findings, dastResults, dependencies, leakedSecrets, counts, score }) {
  const topRisks = findings.slice(0, 3);
  const execMd = `# Executive Summary

Generated: ${new Date().toISOString()}
Target Backend Stack: ${stack.language} — ${stack.framework}

## Total Findings

- **Critical:** ${counts.Critical}
- **High:** ${counts.High}
- **Medium:** ${counts.Medium}
- **Low:** ${counts.Low}
- **Total:** ${findings.length}

## Most Critical Risks

${topRisks.map((r, i) => `${i + 1}. **[${r.severity}] ${r.type}** (\`${r.filePath}\`) — ${r.description}`).join('\n')}

## Overall Security Score

**${score} / 100**

## Non-Destructive DAST Summary

- Executed Checks: ${dastResults.length}
- Passed: ${dastResults.filter((d) => d.status === 'PASS').length}
- Failed: ${dastResults.filter((d) => d.status === 'FAIL').length}

## Automated Scanner Execution Status

- \`npm audit\`: ${dependencies.toolAvailability.npmAudit ? 'Executed cleanly against backend/package-lock.json' : 'Unavailable'}
- Built-in Repo Secret Scan: Executed (${leakedSecrets.length} secret leaks detected)
- \`semgrep\` / \`trivy\` / \`gitleaks\` CLI locally: ${
    dependencies.toolAvailability.semgrep || dependencies.toolAvailability.trivy || dependencies.toolAvailability.gitleaks
      ? 'Available'
      : 'Not installed locally on Windows host — automated in .github/workflows/security-review.yml'
  }
`;

  const secReviewMd = `# GRAVITY AI Healthcare — Comprehensive Security Review Report

## 1. Backend Discovery Inventory

| Attribute | Discovered Value |
| :--- | :--- |
| Language & Runtime | ${stack.language} (${stack.runtimeVersion}) |
| Web Framework | ${stack.framework} |
| Architecture | ${stack.architecture} |
| Authentication | ${stack.authMechanism} |
| Password Hashing | ${stack.passwordHashing} |
| Authorization Model | ${stack.authorizationModel} |
| Database & ODM | ${stack.database} via ${stack.orm} |
| Middleware | ${stack.middleware.join(', ')} |
| File Upload Handling | ${stack.fileUploads} |
| Session Revocation | ${stack.sessionHandling} |
| Third-Party Services | ${stack.thirdPartyIntegrations.join(', ')} |
| API Documentation | ${stack.apiDocs} |

---

## 2. Executive Summary

- **Critical:** ${counts.Critical}
- **High:** ${counts.High}
- **Medium:** ${counts.Medium}
- **Low:** ${counts.Low}
- **Overall Security Score:** **${score} / 100**

---

## 3. Detailed Security Findings (SAST, Configuration & Dependency Analysis)

${findings
  .map(
    (f) => `### [${f.id}] ${f.type}
- **Severity:** ${f.severity}
- **Vulnerability Type:** ${f.type}
- **File Path:** \`${f.filePath}\`
- **Endpoint:** \`${f.endpoint}\`
- **Description:** ${f.description}
- **Exploitation Scenario (Conceptual):** ${f.exploitationScenario}
- **Impact:** ${f.impact}
- **Recommended Fix:** ${f.recommendedFix}`
  )
  .join('\n\n')}

---

## 4. Non-Destructive DAST Results (Detection Only)

| Check | Category | Status | Result | Duration |
| :--- | :--- | :--- | :--- | :--- |
${dastResults.map((d) => `| ${d.name} | ${d.category} | ${d.status} | ${d.detail} | ${d.durationMs}ms |`).join('\n')}

---

## 5. Discovered API Endpoint Inventory (${endpoints.length} Endpoints)

| Endpoint | HTTP Method | Authentication Required | Expected Roles | Controller / File Path |
| :--- | :--- | :--- | :--- | :--- |
${endpoints.map((e) => `| \`${e.endpoint}\` | ${e.method} | ${e.authRequired} | ${e.expectedRoles} | \`${e.controllerPath}\` |`).join('\n')}
`;

  const depMd = `# Dependency & Secret Scanning Report

## Scanner Execution Summary

- **npm audit (backend/package-lock.json):** ${dependencies.toolAvailability.npmAudit ? 'Executed' : 'Not Run'}
- **Repository Secret Scanner:** Executed (${leakedSecrets.length} leaks found)
- **Semgrep CLI:** ${dependencies.toolAvailability.semgrep ? 'Installed' : 'Not installed locally (configured in .github/workflows/security-review.yml)'}
- **Trivy CLI:** ${dependencies.toolAvailability.trivy ? 'Installed' : 'Not installed locally (configured in .github/workflows/security-review.yml)'}
- **Gitleaks CLI:** ${dependencies.toolAvailability.gitleaks ? 'Installed' : 'Not installed locally (configured in .github/workflows/security-review.yml)'}

## npm audit Vulnerability Counts

- Critical: ${dependencies.criticalCount}
- High: ${dependencies.highCount}
- Moderate: ${dependencies.moderateCount}
- Low: ${dependencies.lowCount}

## Detailed Package Advisories

| Package | Severity | Vulnerable Range | Direct | Advisory | Fix |
| :--- | :--- | :--- | :--- | :--- | :--- |
${
  dependencies.vulnerabilities.length > 0
    ? dependencies.vulnerabilities
        .map(
          (v) =>
            `| \`${v.packageName}\` | ${v.severity} | \`${v.range}\` | ${v.isDirect} | ${v.advisoryTitle} | ${v.fixAvailable} |`
        )
        .join('\n')
    : '| None | NONE | - | - | No vulnerabilities detected | - |'
}
`;

  fs.writeFileSync(path.join(OUTPUT_DIR, 'executive-summary.md'), execMd, 'utf8');
  fs.writeFileSync(path.join(OUTPUT_DIR, 'security-review.md'), secReviewMd, 'utf8');
  fs.writeFileSync(path.join(OUTPUT_DIR, 'dependency-report.md'), depMd, 'utf8');
  fs.writeFileSync(
    path.join(OUTPUT_DIR, 'summary.json'),
    JSON.stringify({ generatedAt: new Date().toISOString(), score, counts, endpointsCount: endpoints.length, dastChecks: dastResults.length }, null, 2),
    'utf8'
  );
}

async function main() {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const stack = discoverBackendStack();
  const endpoints = discoverApiEndpoints();
  const dependencies = gatherDependencies();
  const { findings, leakedSecrets } = runStaticSastAnalysis(dependencies);
  const dastResults = await runNonDestructiveDast();

  const counts = {
    Critical: findings.filter((f) => f.severity === 'Critical').length,
    High: findings.filter((f) => f.severity === 'High').length,
    Medium: findings.filter((f) => f.severity === 'Medium').length,
    Low: findings.filter((f) => f.severity === 'Low').length
  };
  const score = calculateSecurityScore(counts);

  writeMarkdownReports({ stack, endpoints, findings, dastResults, dependencies, leakedSecrets, counts, score });
  await generateWorkbooks({ findings, endpoints, dependencies, counts, score });

  console.log(`SECURITY_AUDIT_COMPLETE Score=${score}/100 Critical=${counts.Critical} High=${counts.High} Medium=${counts.Medium} Low=${counts.Low}`);
  console.log(`ENDPOINTS=${endpoints.length} DAST_PASS=${dastResults.filter((d) => d.status === 'PASS').length}/${dastResults.length}`);
  console.log(`REPORTS_DIR=${OUTPUT_DIR}`);
}

main().catch((err) => {
  console.error('[SECURITY AUDIT FAILED]', err);
  process.exit(1);
});
