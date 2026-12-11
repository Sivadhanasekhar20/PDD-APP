/* ==========================================================================
   Live Deployment Verifier — Run against deployed Render backend + Atlas DB
   Usage: node scripts/verifyLiveDeployment.js https://your-backend.onrender.com
   ========================================================================== */

const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const ALLOWED_FRONTEND_ORIGIN = 'https://sivadhanasekhar20.github.io';
const VALID_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function normalizeBaseUrl(raw) {
  const clean = String(raw || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\/.+/i.test(clean)) {
    throw new Error(
      'Provide the deployed backend base URL, e.g.:\n  node scripts/verifyLiveDeployment.js https://your-backend.onrender.com'
    );
  }
  return clean;
}

async function apiCall(baseUrl, path, { method = 'GET', token = '', body = null, formData = null, origin = '' } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (origin) headers.Origin = origin;
  if (body && !formData) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: formData || (body ? JSON.stringify(body) : undefined)
  });

  const contentType = res.headers.get('content-type') || '';
  let data = null;
  if (contentType.includes('application/json')) {
    data = await res.json();
  } else if (contentType.includes('application/pdf')) {
    data = Buffer.from(await res.arrayBuffer());
  } else {
    data = await res.text();
  }
  return { status: res.status, headers: res.headers, data };
}

async function runVerification() {
  const baseUrl = normalizeBaseUrl(process.argv[2] || process.env.TARGET_URL);
  const stamp = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const emailA = `verify_${stamp}_a@example.com`;
  const emailB = `verify_${stamp}_b@example.com`;
  const passwordA = `Grv!${crypto.randomBytes(8).toString('hex')}`;
  const newPasswordA = `Grv2!${crypto.randomBytes(8).toString('hex')}`;
  const passwordB = `GrvB!${crypto.randomBytes(8).toString('hex')}`;

  console.log(`Verifying live GRAVITY backend: ${baseUrl}`);

  // 1. Health & MongoDB Atlas check
  const health = await apiCall(baseUrl, '/api/health', { origin: ALLOWED_FRONTEND_ORIGIN });
  assert.equal(health.status, 200, 'Health check failed');
  assert.equal(health.data.status, 'OK');
  assert.equal(health.data.dbState, 'connected', 'Database is not connected');
  assert.equal(
    health.headers.get('access-control-allow-origin'),
    ALLOWED_FRONTEND_ORIGIN,
    'CORS did not allow authorized GitHub Pages origin'
  );
  console.log(`[PASS] /api/health (${health.data.dbMode}, CORS OK)`);

  // 2. Blocked CORS & .env secret protection
  const badCors = await apiCall(baseUrl, '/api/health', { origin: 'https://unauthorized-site.example' });
  assert.equal(badCors.status, 403, 'Disallowed CORS origin was not rejected');
  const envCheck = await apiCall(baseUrl, '/backend/.env');
  assert.equal(envCheck.status, 404, 'backend/.env should return 404');
  console.log('[PASS] Strict CORS blocking & .env protection');

  // 3. Signup, Login, Duplicate rejection
  const signupA = await apiCall(baseUrl, '/api/auth/signup', {
    method: 'POST',
    body: { name: 'Live Verify A', email: emailA, password: passwordA }
  });
  assert.equal(signupA.status, 201);
  let tokenA = signupA.data.token;
  assert.ok(tokenA);

  const loginA = await apiCall(baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email: emailA, password: passwordA }
  });
  assert.equal(loginA.status, 200);
  tokenA = loginA.data.token;

  const signupB = await apiCall(baseUrl, '/api/auth/signup', {
    method: 'POST',
    body: { name: 'Live Verify B', email: emailB, password: passwordB }
  });
  assert.equal(signupB.status, 201);
  const tokenB = signupB.data.token;
  console.log('[PASS] Auth signup & login on live DB');

  const createdReportIds = [];
  let createdDoctorId = '';
  let createdApptId = '';
  let createdReminderId = '';

  try {
    // 4. Wound Optimization
    const wound = await apiCall(baseUrl, '/api/diagnostics/wound/optimize', {
      method: 'POST',
      token: tokenA,
      body: { woundType: 'diabetic-ulcer', lengthCm: 3.5, widthCm: 2.5, depthCm: 0.4, exudateLevel: 'moderate', infectionRisk: 'moderate', polymer: 'chitosan' }
    });
    assert.equal(wound.status, 201);
    createdReportIds.push(wound.data.record.id);

    // 5. Cardiac Fibrosis + Image Upload
    const pngBlob = new Blob([Buffer.from(VALID_PNG_BASE64, 'base64')], { type: 'image/png' });
    const cardiacFd = new FormData();
    cardiacFd.append('age', '55');
    cardiacFd.append('cvf', '9.0');
    cardiacFd.append('bnp', '320');
    cardiacFd.append('lvef', '52');
    cardiacFd.append('cardiacImage', pngBlob, 'cmr-check.png');
    const cardiac = await apiCall(baseUrl, '/api/diagnostics/cardiac/assess', {
      method: 'POST',
      token: tokenA,
      formData: cardiacFd
    });
    assert.equal(cardiac.status, 201);
    assert.equal(cardiac.data.data.imageAnalysis.preprocessed, true);
    createdReportIds.push(cardiac.data.record.id);

    // 6. Vision Scan Image Upload
    const visionFd = new FormData();
    visionFd.append('autoSave', 'true');
    visionFd.append('image', pngBlob, 'vision-check.png');
    const vision = await apiCall(baseUrl, '/api/ai/vision-scan', {
      method: 'POST',
      token: tokenA,
      formData: visionFd
    });
    assert.equal(vision.status, 200);
    createdReportIds.push(vision.data.record.id);

    // 7. Report Analyzer & PDF
    const reportFd = new FormData();
    reportFd.append('title', 'Live Lab Verification');
    reportFd.append('text', 'Hemoglobin: 13.8 g/dL, HbA1c: 5.9%, NT-proBNP: 180 pg/mL');
    const lab = await apiCall(baseUrl, '/api/reports/analyze', {
      method: 'POST',
      token: tokenA,
      formData: reportFd
    });
    assert.equal(lab.status, 201);
    createdReportIds.push(lab.data.record.id);

    const pdf = await apiCall(baseUrl, `/api/reports/${createdReportIds[0]}/pdf`, { token: tokenA });
    assert.equal(pdf.status, 200);
    assert.equal(pdf.data.slice(0, 5).toString('ascii'), '%PDF-');
    console.log('[PASS] Wound, Cardiac, Image Upload, Lab Analyzer & PDF Generation');

    // 8. Chatbot & Emergency Triage
    const chat = await apiCall(baseUrl, '/api/chat/message', {
      method: 'POST',
      token: tokenA,
      body: { message: 'I have severe chest pain' }
    });
    assert.equal(chat.status, 201);
    assert.equal(chat.data.data.assistantMessage.triageLevel, 'emergency');

    // 9. Doctor Consultation & Reminders
    const doc = await apiCall(baseUrl, '/api/doctors', {
      method: 'POST',
      token: tokenA,
      body: { name: 'Dr. Live Verify', specialty: 'Cardiologist' }
    });
    assert.equal(doc.status, 201);
    createdDoctorId = doc.data.data._id;

    const appt = await apiCall(baseUrl, '/api/appointments', {
      method: 'POST',
      token: tokenA,
      body: {
        doctorId: createdDoctorId,
        date: '2026-12-25',
        time: '11:00',
        reason: 'Live verification consult',
        shareMedicalHistory: true,
        sharedLogIds: [createdReportIds[1]]
      }
    });
    assert.equal(appt.status, 201);
    createdApptId = appt.data.data._id;

    const rem = await apiCall(baseUrl, '/api/reminders', {
      method: 'POST',
      token: tokenA,
      body: {
        category: 'medication',
        title: 'Live verify reminder',
        dueAt: new Date(Date.now() + 3600000).toISOString()
      }
    });
    assert.equal(rem.status, 201);
    createdReminderId = rem.data.data._id;
    console.log('[PASS] Chatbot, Doctors, Consent Consultations & Reminders');

    // 10. Patient Isolation Check (User B vs User A)
    const stealReport = await apiCall(baseUrl, `/api/reports/${createdReportIds[0]}/pdf`, { token: tokenB });
    assert.equal(stealReport.status, 404, 'Patient isolation failed for PDF download');
    const listB = await apiCall(baseUrl, '/api/reports', { token: tokenB });
    assert.equal(listB.data.data.length, 0);
    console.log('[PASS] Patient data isolation verified');

    // 11. Password Change & Logout Token Revocation
    const pwdChange = await apiCall(baseUrl, '/api/auth/change-password', {
      method: 'POST',
      token: tokenA,
      body: { currentPassword: passwordA, newPassword: newPasswordA }
    });
    assert.equal(pwdChange.status, 200);
    const oldTokenCheck = await apiCall(baseUrl, '/api/auth/me', { token: tokenA });
    assert.equal(oldTokenCheck.status, 401);
    tokenA = pwdChange.data.token;

    // Clean up test records before logout
    for (const rid of createdReportIds) {
      await apiCall(baseUrl, `/api/reports/${rid}`, { method: 'DELETE', token: tokenA });
    }
    if (createdApptId) await apiCall(baseUrl, `/api/appointments/${createdApptId}`, { method: 'DELETE', token: tokenA });
    if (createdDoctorId) await apiCall(baseUrl, `/api/doctors/${createdDoctorId}`, { method: 'DELETE', token: tokenA });
    if (createdReminderId) await apiCall(baseUrl, `/api/reminders/${createdReminderId}`, { method: 'DELETE', token: tokenA });
    await apiCall(baseUrl, '/api/chat/history', { method: 'DELETE', token: tokenA });

    const logoutA = await apiCall(baseUrl, '/api/auth/logout', { method: 'POST', token: tokenA });
    assert.equal(logoutA.status, 200);
    const afterLogout = await apiCall(baseUrl, '/api/auth/me', { token: tokenA });
    assert.equal(afterLogout.status, 401);
    await apiCall(baseUrl, '/api/auth/logout', { method: 'POST', token: tokenB });
    console.log('[PASS] Password change, session revocation, cleanup & logout');
  } catch (err) {
    console.error('[FAILED]', err);
    process.exitCode = 1;
  }
}

runVerification().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
