/* ==========================================================================
   Automated Integration Tests — GRAVITY AI Healthcare API & Security
   ========================================================================== */

process.env.NODE_ENV = 'test';
process.env.USE_MEMORY_DB = 'true';
process.env.JWT_SECRET = 'test_suite_strong_jwt_secret_key_for_verification_12345';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');

const { connectDB, disconnectDB } = require('../config/db');
const { createApp } = require('../server');

// Minimal valid 1x1 PNG buffer
const VALID_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const VALID_PNG_BUFFER = Buffer.from(VALID_PNG_BASE64, 'base64');

describe('GRAVITY AI Healthcare End-to-End API Suite', () => {
  let app;
  let tokenA = '';
  let tokenB = '';
  let woundReportId = '';
  let cardiacReportId = '';
  let labReportId = '';
  let doctorId = '';
  let appointmentId = '';
  let reminderId = '';

  before(async () => {
    await connectDB();
    app = createApp();
  });

  after(async () => {
    await disconnectDB();
  });

  it('serves frontend safely and blocks access to backend/.env', async () => {
    const rootRes = await request(app).get('/');
    assert.equal(rootRes.status, 200);
    assert.match(rootRes.text, /GRAVITY/i);

    const cfgRes = await request(app).get('/config.js');
    assert.equal(cfgRes.status, 200);

    const envRes = await request(app).get('/backend/.env');
    assert.equal(envRes.status, 404);

    const srvRes = await request(app).get('/backend/server.js');
    assert.equal(srvRes.status, 404);
  });

  it('reports healthy API and connected database, and enforces CORS', async () => {
    const health = await request(app)
      .get('/api/health')
      .set('Origin', 'https://sivadhanasekhar20.github.io');
    assert.equal(health.status, 200);
    assert.equal(health.body.status, 'OK');
    assert.equal(health.body.dbState, 'connected');
    assert.equal(
      health.headers['access-control-allow-origin'],
      'https://sivadhanasekhar20.github.io'
    );

    const blockedCors = await request(app)
      .get('/api/health')
      .set('Origin', 'https://untrusted-domain.example');
    assert.equal(blockedCors.status, 403);
  });

  it('registers users, hashes passwords, rejects duplicates, and logs in', async () => {
    const resA = await request(app).post('/api/auth/signup').send({
      name: 'Patient Alpha',
      email: 'alpha@example.com',
      password: 'Password123!'
    });
    assert.equal(resA.status, 201);
    assert.ok(resA.body.token);
    assert.equal(resA.body.user.passwordHash, undefined);
    tokenA = resA.body.token;

    const dupRes = await request(app).post('/api/auth/signup').send({
      name: 'Patient Alpha Duplicate',
      email: 'alpha@example.com',
      password: 'Password123!'
    });
    assert.equal(dupRes.status, 409);

    const badPwd = await request(app).post('/api/auth/signup').send({
      name: 'Short Pass',
      email: 'short@example.com',
      password: '123'
    });
    assert.equal(badPwd.status, 400);

    const loginFail = await request(app).post('/api/auth/login').send({
      email: 'alpha@example.com',
      password: 'WrongPassword!'
    });
    assert.equal(loginFail.status, 401);

    const resB = await request(app).post('/api/auth/signup').send({
      name: 'Patient Beta',
      email: 'beta@example.com',
      password: 'Password456!'
    });
    assert.equal(resB.status, 201);
    tokenB = resB.body.token;
  });

  it('runs advanced wound dressing optimization and persists record', async () => {
    const res = await request(app)
      .post('/api/diagnostics/wound/optimize')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        woundType: 'diabetic-ulcer',
        lengthCm: 4.0,
        widthCm: 3.0,
        depthCm: 0.5,
        exudateLevel: 'high',
        infectionRisk: 'high',
        polymer: 'chitosan-alginate',
        polymerRatio: 70,
        plasticizerPct: 22,
        crosslinkerPct: 1.5,
        thicknessMm: 1.5,
        additive: 'silver'
      });

    assert.equal(res.status, 201);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.modelInfo.isTrainedClinicalModel, false);
    assert.ok(res.body.data.comparisons.length >= 4);
    assert.ok(res.body.data.formulation.tensileStrengthMPa > 0);
    assert.ok(res.body.record.id);
    woundReportId = res.body.record.id;
  });

  it('runs cardiac fibrosis assessment with image validation and historical comparison', async () => {
    const first = await request(app)
      .post('/api/diagnostics/cardiac/assess')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        age: 56,
        biologicalSex: 'Female',
        systolicBp: 124,
        cvf: 6.5,
        bnp: 210,
        lvef: 58,
        hypertension: 'managed',
        diabetes: false
      });

    assert.equal(first.status, 201);
    assert.equal(first.body.data.historicalComparison.hasPriorAssessments, false);

    // Second run with valid PNG image attachment and elevated biomarkers
    const second = await request(app)
      .post('/api/diagnostics/cardiac/assess')
      .set('Authorization', `Bearer ${tokenA}`)
      .field('age', '58')
      .field('cvf', '12.5')
      .field('bnp', '680')
      .field('lvef', '44')
      .field('hypertension', 'uncontrolled')
      .attach('cardiacImage', VALID_PNG_BUFFER, {
        filename: 'cmr-sample.png',
        contentType: 'image/png'
      });

    assert.equal(second.status, 201);
    assert.equal(second.body.data.historicalComparison.hasPriorAssessments, true);
    assert.equal(second.body.data.historicalComparison.trendDirection, 'worsening');
    assert.equal(second.body.data.imageAnalysis.preprocessed, true);
    assert.equal(second.body.data.imageAnalysis.dimensions, '1x1px');
    cardiacReportId = second.body.record.id;

    // Reject spoofed image bytes
    const spoofed = await request(app)
      .post('/api/diagnostics/cardiac/assess')
      .set('Authorization', `Bearer ${tokenA}`)
      .field('cvf', '8')
      .attach('cardiacImage', Buffer.from('not-a-real-png-binary'), {
        filename: 'fake.png',
        contentType: 'image/png'
      });
    assert.equal(spoofed.status, 400);
  });

  it('validates vision image uploads honestly without fabricating ML scores', async () => {
    const res = await request(app)
      .post('/api/ai/vision-scan')
      .set('Authorization', `Bearer ${tokenA}`)
      .field('autoSave', 'true')
      .attach('image', VALID_PNG_BUFFER, {
        filename: 'wound-photo.png',
        contentType: 'image/png'
      });

    assert.equal(res.status, 200);
    assert.equal(res.body.isTrainedClinicalModel, false);
    assert.equal(res.body.imageMeta.width, 1);
    assert.ok(res.body.record.id);
  });

  it('analyzes medical lab reports, filters archive, and generates real PDFs', async () => {
    const analyze = await request(app)
      .post('/api/reports/analyze')
      .set('Authorization', `Bearer ${tokenA}`)
      .field('title', 'Comprehensive Panel')
      .field(
        'text',
        'Hemoglobin: 10.9 g/dL, HbA1c: 7.1%, Fasting Glucose: 138 mg/dL, NT-proBNP: 390 pg/mL, CRP: 3.1 mg/L'
      );

    assert.equal(analyze.status, 201);
    assert.equal(analyze.body.data.extractedMarkerCount, 5);
    assert.equal(analyze.body.data.flaggedCount, 4);
    labReportId = analyze.body.record.id;

    const search = await request(app)
      .get('/api/reports?type=lab-report&q=Comprehensive')
      .set('Authorization', `Bearer ${tokenA}`);
    assert.equal(search.status, 200);
    assert.equal(search.body.data.length, 1);

    const pdfRes = await request(app)
      .get(`/api/reports/${cardiacReportId}/pdf`)
      .set('Authorization', `Bearer ${tokenA}`);
    assert.equal(pdfRes.status, 200);
    assert.match(pdfRes.headers['content-type'], /application\/pdf/);
    assert.equal(pdfRes.body.slice(0, 5).toString('ascii'), '%PDF-');

    const summaryPdf = await request(app)
      .get('/api/reports/summary/pdf')
      .set('Authorization', `Bearer ${tokenA}`);
    assert.equal(summaryPdf.status, 200);
    assert.equal(summaryPdf.body.slice(0, 5).toString('ascii'), '%PDF-');

    const DiagnosticLog = require('../models/DiagnosticLog');
    const longLog = await DiagnosticLog.create({
      userId: (await DiagnosticLog.findById(labReportId)).userId,
      type: 'lab-report',
      title: 'Long Gemini Narrative Test',
      summary: 'A'.repeat(3500)
    });
    assert.equal(longLog.summary.length, 3500);
    await DiagnosticLog.deleteOne({ _id: longLog._id });
  });

  it('enforces strict user record isolation (Patient B cannot access Patient A records)', async () => {
    const listB = await request(app)
      .get('/api/reports')
      .set('Authorization', `Bearer ${tokenB}`);
    assert.equal(listB.status, 200);
    assert.equal(listB.body.data.length, 0);

    const pdfSteal = await request(app)
      .get(`/api/reports/${woundReportId}/pdf`)
      .set('Authorization', `Bearer ${tokenB}`);
    assert.equal(pdfSteal.status, 404);

    const delSteal = await request(app)
      .delete(`/api/reports/${labReportId}`)
      .set('Authorization', `Bearer ${tokenB}`);
    assert.equal(delSteal.status, 404);
  });

  it('supports AI chatbot terminology explanation, DB context, and emergency triage', async () => {
    const normalMsg = await request(app)
      .post('/api/chat/message')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ message: 'Explain CVF and my latest cardiac fibrosis results' });
    assert.equal(normalMsg.status, 201);
    assert.equal(normalMsg.body.data.assistantMessage.triageLevel, 'normal');
    assert.match(normalMsg.body.data.assistantMessage.content, /Collagen Volume Fraction/i);

    const emergencyMsg = await request(app)
      .post('/api/chat/message')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ message: 'I have severe chest pain and shortness of breath' });
    assert.equal(emergencyMsg.status, 201);
    assert.equal(emergencyMsg.body.data.assistantMessage.triageLevel, 'emergency');
    assert.match(emergencyMsg.body.data.assistantMessage.content, /URGENT MEDICAL ATTENTION/i);

    const hist = await request(app)
      .get('/api/chat/history')
      .set('Authorization', `Bearer ${tokenA}`);
    assert.equal(hist.status, 200);
    assert.equal(hist.body.data.length, 4);
  });

  it('manages care-team doctors, consent-controlled consultations, and reminders', async () => {
    const docRes = await request(app)
      .post('/api/doctors')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        name: 'Dr. Jordan Lee',
        specialty: 'Cardiologist',
        clinicOrHospital: 'Metro Heart Clinic',
        city: 'Austin'
      });
    assert.equal(docRes.status, 201);
    doctorId = docRes.body.data._id;

    const apptRes = await request(app)
      .post('/api/appointments')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        doctorId,
        date: '2026-12-20',
        time: '10:30',
        consultationType: 'Teleconsultation',
        reason: 'Review cardiac assessment',
        shareMedicalHistory: true,
        sharedLogIds: [cardiacReportId]
      });
    assert.equal(apptRes.status, 201);
    assert.equal(apptRes.body.data.shareMedicalHistory, true);
    assert.equal(apptRes.body.data.sharedLogIds.length, 1);
    appointmentId = apptRes.body.data._id;

    const patchAppt = await request(app)
      .patch(`/api/appointments/${appointmentId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ consultationNotes: 'Bring recent ECG printout' });
    assert.equal(patchAppt.status, 200);
    assert.equal(patchAppt.body.data.consultationNotes, 'Bring recent ECG printout');

    const remRes = await request(app)
      .post('/api/reminders')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        category: 'wound-dressing',
        title: 'Change silver dressing',
        dueAt: new Date(Date.now() + 3600000).toISOString(),
        priority: 'high'
      });
    assert.equal(remRes.status, 201);
    reminderId = remRes.body.data._id;

    const doneRem = await request(app)
      .patch(`/api/reminders/${reminderId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ status: 'completed' });
    assert.equal(doneRem.status, 200);
    assert.equal(doneRem.body.data.status, 'completed');
  });

  it('aggregates live dashboard summary and updates profile & session revocation', async () => {
    const dash = await request(app)
      .get('/api/dashboard/summary')
      .set('Authorization', `Bearer ${tokenA}`);
    assert.equal(dash.status, 200);
    assert.ok(dash.body.data.counts.totalAssessments >= 4);
    assert.ok(dash.body.data.woundProgress.length >= 1);
    assert.ok(dash.body.data.cardiacHistory.length >= 2);
    assert.ok(dash.body.data.recommendations.length >= 1);

    const prof = await request(app)
      .put('/api/profile')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        name: 'Patient Alpha Updated',
        age: 58,
        bloodGroup: 'O+',
        allergies: 'Penicillin'
      });
    assert.equal(prof.status, 200);
    assert.equal(prof.body.user.bloodGroup, 'O+');

    // Change password revokes old tokenA
    const pwdChange = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        currentPassword: 'Password123!',
        newPassword: 'NewStrongPassword789!'
      });
    assert.equal(pwdChange.status, 200);
    const newToken = pwdChange.body.token;

    const oldSessionCheck = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${tokenA}`);
    assert.equal(oldSessionCheck.status, 401);

    const newSessionCheck = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${newToken}`);
    assert.equal(newSessionCheck.status, 200);

    // Logout revokes newToken
    const logout = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${newToken}`);
    assert.equal(logout.status, 200);

    const afterLogout = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${newToken}`);
    assert.equal(afterLogout.status, 401);
  });

  it('enforces strict production CORS origin parsing without localhost', () => {
    const envCfg = require('../config/env');
    const prevClient = process.env.CLIENT_URL;
    const prevCors = process.env.CORS_ORIGINS;
    try {
      process.env.CLIENT_URL = 'https://sivadhanasekhar20.github.io/PDD-APP/';
      process.env.CORS_ORIGINS = 'https://sivadhanasekhar20.github.io/PDD-APP/';
      const prodOrigins = envCfg.parseCorsOrigins(true);
      assert.deepEqual(prodOrigins, ['https://sivadhanasekhar20.github.io']);
      assert.equal(prodOrigins.some((o) => o.includes('localhost')), false);
      assert.equal(envCfg.hasPlaceholderUri('mongodb+srv://<username>:<password>@x'), true);
      assert.equal(envCfg.hasPlaceholderUri('mongodb+srv://<db_user>:<db_password>@cluster0.abcde.mongodb.net/'), true);
      assert.equal(
        envCfg.hasPlaceholderUri('mongodb+srv://appuser:realpass@cluster0.abcde.mongodb.net/gravity'),
        false
      );

      const dbCfg = require('../config/db');
      assert.equal(
        dbCfg.sanitizeMongoUri('"mongodb+srv://appuser:My@Pass/1?2@cluster0.abcde.mongodb.net/gravity_health?retryWrites=true"'),
        'mongodb+srv://appuser:My%40Pass%2F1%3F2@cluster0.abcde.mongodb.net/gravity_health?retryWrites=true'
      );
      assert.equal(
        dbCfg.sanitizeMongoUri('mongodb+srv://appuser:My%40Pass@cluster0.abcde.mongodb.net/gravity_health'),
        'mongodb+srv://appuser:My%40Pass@cluster0.abcde.mongodb.net/gravity_health'
      );
      assert.equal(dbCfg.extractUriDbName('mongodb+srv://u:p@cluster0.abcde.mongodb.net/?appName=Cluster0'), '');
      assert.equal(dbCfg.extractUriDbName('mongodb+srv://u:p@cluster0.abcde.mongodb.net/gravity_health'), 'gravity_health');
      const diag = dbCfg.describeMongoUriShape('mongodb+srv://u:p@secret123@cluster0.abcde.mongodb.net/gravity_health');
      assert.equal(diag.includes('secret123'), false);
      assert.equal(diag.includes('cluster0.abcde'), false);

      const gemini = require('../services/geminiClient');
      assert.deepEqual(gemini.normalizeParts(['hello']), [{ text: 'hello' }]);
      const ranked = gemini.rankDiscoveredModels(
        [
          { name: 'models/gemini-1.5-pro', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-2.5-flash-tts', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] }
        ],
        'v1beta'
      );
      assert.equal(ranked[0].model, 'gemini-3.5-flash-lite');
      assert.equal(ranked.some((r) => r.model.includes('tts')), false);
      const initial = gemini.buildInitialTargets('gemini-1.5-flash');
      assert.equal(initial[0].model, 'gemini-3.5-flash-lite');
    } finally {
      if (prevClient === undefined) delete process.env.CLIENT_URL;
      else process.env.CLIENT_URL = prevClient;
      if (prevCors === undefined) delete process.env.CORS_ORIGINS;
      else process.env.CORS_ORIGINS = prevCors;
    }
  });

  it('enforces remediated security controls across auth, validation, CSP, uploads, and cookies', async () => {
    // 1. Weak uniform & oversized >72-byte passwords rejected (SEC-002)
    const weakSignup = await request(app)
      .post('/api/auth/signup')
      .send({ name: 'Weak Pass', email: 'weak_sec@example.com', password: 'aaaaaaaa' });
    assert.equal(weakSignup.status, 400);

    const longSignup = await request(app)
      .post('/api/auth/signup')
      .send({ name: 'Long Pass', email: 'long_sec@example.com', password: 'A1!' + 'x'.repeat(75) });
    assert.equal(longSignup.status, 400);

    // 2. Register clean security probe user and inspect headers + same-origin HttpOnly cookie (SEC-007 / SEC-008)
    const probeEmail = 'sec_verify_probe@example.com';
    const probePass = 'SecVerify!2026';
    const secUser = await request(app)
      .post('/api/auth/signup')
      .set('Host', '127.0.0.1:5000')
      .set('Origin', 'http://127.0.0.1:5000')
      .send({ name: 'Security Probe', email: probeEmail, password: probePass });
    assert.equal(secUser.status, 201);
    assert.equal(secUser.body.cookieAuth, true);
    assert.equal(secUser.body.token, undefined);

    const setCookieHeader = (secUser.headers['set-cookie'] || []).join('; ');
    assert.match(setCookieHeader, /gravity_session=/);
    assert.match(setCookieHeader, /HttpOnly/i);
    assert.match(setCookieHeader, /SameSite=Lax/i);

    const csp = secUser.headers['content-security-policy'] || '';
    assert.equal(csp.includes("'unsafe-inline'"), false);
    assert.match(csp, /frame-ancestors 'none'/);

    const sessionCookie = (secUser.headers['set-cookie'] || [])[0].split(';')[0];

    // 3. Upfront ObjectId validation (400) & invalid date query parameter (400) (SEC-003 / SEC-004)
    const badId = await request(app)
      .get('/api/reports/not-an-objectid/pdf')
      .set('Cookie', sessionCookie);
    assert.equal(badId.status, 400);

    const badDate = await request(app)
      .get('/api/reports?from=not-a-valid-date')
      .set('Cookie', sessionCookie);
    assert.equal(badDate.status, 400);

    // NoSQL $ne operator query safely stripped instead of throwing CastError (SEC-003)
    const docProbe = await request(app)
      .get('/api/doctors?specialty[$ne]=Cardiologist')
      .set('Cookie', sessionCookie);
    assert.equal(docProbe.status, 200);

    // 4. Global JSON body size limit capped at 256kb & strict spoofed .txt MIME check (SEC-005 / SEC-006)
    const bigPayload = await request(app)
      .post('/api/auth/login')
      .send({ email: probeEmail, password: 'x'.repeat(300 * 1024) });
    assert.equal(bigPayload.status, 413);

    const spoofReport = await request(app)
      .post('/api/reports/analyze')
      .set('Cookie', sessionCookie)
      .attach('file', Buffer.from('MZ\x00binary'), {
        filename: 'spoof.txt',
        contentType: 'application/x-msdownload'
      });
    assert.equal(spoofReport.status, 400);

    // 5. Opaque null origin rejected by CORS (SEC-008) & per-account lockout triggers 429 on 10th fail (SEC-009)
    const nullCors = await request(app).get('/api/health').set('Origin', 'null');
    assert.equal(nullCors.status, 403);

    let lockedStatus = 0;
    for (let attempt = 1; attempt <= 11; attempt += 1) {
      const r = await request(app)
        .post('/api/auth/login')
        .send({ email: 'lock_target@example.com', password: 'WrongPassword!1' });
      lockedStatus = r.status;
    }
    assert.equal(lockedStatus, 429);
  });
});
