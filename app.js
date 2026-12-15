/* ==========================================================================
   GRAVITY AI Healthcare (Self Care) — Frontend Application Engine
   ========================================================================== */

(function initGravityApp() {
  'use strict';

  // ==========================================
  // 1. DOM, SANITIZATION & API HELPERS
  // ==========================================
  const $ = (id) => document.getElementById(id);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));
  const setText = (id, val) => {
    const el = $(id);
    if (el) el.textContent = String(val ?? '');
  };

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatSafeChatHtml(str) {
    const escaped = escapeHtml(str);
    return escaped
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|\s)_([^_]+)_/g, '$1<em>$2</em>');
  }

  function formatDateTimeLocal(date) {
    const p = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}T${p(date.getHours())}:${p(date.getMinutes())}`;
  }

  const TOKEN_KEY = 'gravity_auth_token';
  const getToken = () => sessionStorage.getItem(TOKEN_KEY);
  const setToken = (t) => sessionStorage.setItem(TOKEN_KEY, t);
  const clearToken = () => sessionStorage.removeItem(TOKEN_KEY);

  function getApiBase() {
    return window.GRAVITY_RUNTIME?.getApiBase?.() || '';
  }

  function isSameOriginApi() {
    const base = getApiBase();
    if (!base) return true;
    try {
      return new URL(base, window.location.origin).origin === window.location.origin;
    } catch {
      return false;
    }
  }

  function persistSessionAuth(data) {
    if (!isSameOriginApi() && data?.token) {
      setToken(data.token);
    } else {
      clearToken();
    }
  }

  function showToast(message, type = 'info') {
    const container = $('toast-container');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    const icon = type === 'success' ? '✓' : type === 'error' ? '!' : 'i';
    toast.innerHTML = `<span class="toast-icon">${icon}</span><div>${escapeHtml(message)}</div>`;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 4200);
  }

  async function withButtonLock(btn, busyText, fn) {
    if (!btn) return fn();
    if (btn.disabled) return null;
    const prevHtml = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = busyText;
    try {
      return await fn();
    } finally {
      btn.disabled = false;
      btn.innerHTML = prevHtml;
    }
  }

  function handleUnauthorized() {
    delete document.body.dataset.sessionReady;
    clearToken();
    state.user = null;
    $('auth-view')?.classList.add('active');
    $('signin-form')?.classList.add('active');
    $('signup-form')?.classList.remove('active');
  }

  async function apiRequest(endpoint, method = 'GET', body = null, isFormData = false) {
    const base = getApiBase();
    if (!base) {
      updateApiConnectionUI(false, 'API URL Not Configured');
      return {
        ok: false,
        status: 0,
        data: { success: false, message: 'Backend API endpoint is not configured for this host.' }
      };
    }

    const headers = {};
    if (!isFormData) {
      headers['Content-Type'] = 'application/json';
    }
    const token = getToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const config = { method, headers, credentials: 'include' };
    if (body) {
      config.body = isFormData ? body : JSON.stringify(body);
    }

    try {
      const res = await fetch(`${base}${endpoint}`, config);
      let data = {};
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        data = await res.json();
      } else {
        data = { success: res.ok, message: await res.text() };
      }

      const isWrongCurrentPassword =
        endpoint === '/auth/change-password' &&
        String(data?.message || '').toLowerCase().includes('current password');
      if (
        res.status === 401 &&
        endpoint !== '/auth/login' &&
        endpoint !== '/auth/signup' &&
        !isWrongCurrentPassword
      ) {
        handleUnauthorized();
      }
      updateApiConnectionUI(true, 'API Connected');
      return { ok: res.ok, status: res.status, data };
    } catch (err) {
      updateApiConnectionUI(false, 'Backend Offline');
      return {
        ok: false,
        status: 0,
        data: {
          success: false,
          message: 'Unable to reach backend API server. Verify server status or API settings.'
        }
      };
    }
  }

  async function downloadPdfEndpoint(endpoint, fallbackFilename) {
    const base = getApiBase();
    const token = getToken();
    if (!base || (!token && !isSameOriginApi())) {
      showToast('Sign in with a connected backend to export PDF reports.', 'error');
      return;
    }

    try {
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      const res = await fetch(`${base}${endpoint}`, {
        headers,
        credentials: 'include'
      });
      if (!res.ok) {
        let msg = 'Failed to generate PDF report.';
        try {
          const errJson = await res.json();
          msg = errJson.message || msg;
        } catch {}
        showToast(msg, 'error');
        return;
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fallbackFilename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast('PDF medical report downloaded.', 'success');
    } catch {
      showToast('Network error downloading PDF report.', 'error');
    }
  }

  // Client-side image compression for upload performance (max 1280px, JPEG/PNG)
  function compressImageFile(file, maxDim = 1280, quality = 0.85) {
    return new Promise((resolve) => {
      if (!file || !file.type.startsWith('image/') || file.size < 250 * 1024) {
        resolve(file);
        return;
      }
      const reader = new FileReader();
      reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => {
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          const outMime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
          canvas.toBlob(
            (blob) => {
              if (!blob || blob.size >= file.size) {
                resolve(file);
                return;
              }
              resolve(new File([blob], file.name, { type: outMime }));
            },
            outMime,
            quality
          );
        };
        img.onerror = () => resolve(file);
        img.src = ev.target.result;
      };
      reader.onerror = () => resolve(file);
      reader.readAsDataURL(file);
    });
  }

  // ==========================================
  // 2. STATE & API HEALTH CHECK
  // ==========================================
  const state = {
    user: null,
    dashboard: null,
    reports: [],
    doctors: [],
    appointments: [],
    reminders: [],
    chatHistory: [],
    activePreset: 'ulcer',
    customImageObj: null,
    customImageFile: null,
    cardiacImageFile: null,
    lastWoundResult: null,
    lastWoundRecordId: null,
    lastCardiacResult: null,
    lastCardiacRecordId: null,
    lastVisionRecordId: null,
    selectedDoctor: null,
    confirmCallback: null
  };

  function updateApiConnectionUI(connected, label) {
    const pill = $('btn-open-api-config');
    const txt = $('api-status-text');
    const banner = $('api-connection-banner');
    if (pill) {
      pill.classList.toggle('online', connected);
      pill.classList.toggle('offline', !connected);
    }
    if (txt) txt.textContent = label || (connected ? 'API Connected' : 'API Offline');
    if (banner) {
      banner.classList.toggle('hidden', Boolean(getApiBase()) && connected);
    }
  }

  async function checkBackendHealth(retries = 2) {
    const base = getApiBase();
    if (!base) {
      updateApiConnectionUI(false, 'Configure API URL');
      return false;
    }
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      try {
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), 12000) : null;
        const res = await fetch(`${base}/health`, controller ? { signal: controller.signal } : {});
        if (timer) clearTimeout(timer);
        if (res.ok) {
          updateApiConnectionUI(true, 'API Connected');
          return true;
        }
        if (attempt < retries && (res.status === 502 || res.status === 503 || res.status === 504)) {
          updateApiConnectionUI(false, 'Waking Server...');
          await new Promise((r) => setTimeout(r, 4000));
          continue;
        }
        updateApiConnectionUI(false, 'API Unavailable');
        return false;
      } catch {
        if (attempt < retries) {
          updateApiConnectionUI(false, 'Waking Server...');
          await new Promise((r) => setTimeout(r, 4000));
          continue;
        }
        updateApiConnectionUI(false, 'API Offline');
        return false;
      }
    }
    return false;
  }

  // ==========================================
  // 3. CLOCK & CONFIRMATION MODAL
  // ==========================================
  function updateClock() {
    const el = $('live-datetime');
    if (!el) return;
    const now = new Date();
    const p = (n) => String(n).padStart(2, '0');
    el.textContent = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}:${p(now.getMinutes())}:${p(now.getSeconds())}`;
  }
  setInterval(updateClock, 1000);
  updateClock();

  function openConfirmModal({ title, message, proceedLabel = 'Delete', onConfirm }) {
    setText('confirm-modal-title', title || 'Confirm Action');
    setText('confirm-modal-message', message || 'Are you sure?');
    const proceedBtn = $('btn-confirm-proceed');
    if (proceedBtn) proceedBtn.textContent = proceedLabel;
    state.confirmCallback = onConfirm;
    $('confirm-modal')?.classList.add('active');
  }

  function closeConfirmModal() {
    state.confirmCallback = null;
    $('confirm-modal')?.classList.remove('active');
  }

  $('btn-confirm-close')?.addEventListener('click', closeConfirmModal);
  $('btn-confirm-cancel')?.addEventListener('click', closeConfirmModal);
  $('btn-confirm-proceed')?.addEventListener('click', async () => {
    const fn = state.confirmCallback;
    closeConfirmModal();
    if (typeof fn === 'function') await fn();
  });

  // API Settings Modal
  function openApiConfigModal() {
    const input = $('api-base-input');
    if (input) input.value = getApiBase();
    $('api-config-modal')?.classList.add('active');
  }
  $('btn-open-api-config')?.addEventListener('click', openApiConfigModal);
  $('btn-open-api-config-auth')?.addEventListener('click', openApiConfigModal);
  $('btn-auth-api-settings')?.addEventListener('click', openApiConfigModal);
  $('btn-api-modal-close')?.addEventListener('click', () => $('api-config-modal')?.classList.remove('active'));
  $('btn-api-reset')?.addEventListener('click', async () => {
    window.GRAVITY_RUNTIME?.setApiBase('');
    $('api-config-modal')?.classList.remove('active');
    await checkBackendHealth();
    showToast('Reset backend API URL to environment default.', 'info');
  });
  $('api-config-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const val = ($('api-base-input')?.value || '').trim();
    if (!/^https?:\/\/.+/i.test(val)) {
      showToast('Enter a valid http:// or https:// backend URL.', 'error');
      return;
    }
    const saved = window.GRAVITY_RUNTIME?.setApiBase(val);
    if (!saved) {
      showToast('Enter a valid http:// or https:// backend URL.', 'error');
      return;
    }
    const ok = await checkBackendHealth();
    $('api-config-modal')?.classList.remove('active');
    showToast(ok ? `Connected to ${saved}` : `Saved ${saved}, but health check failed.`, ok ? 'success' : 'error');
  });

  // ==========================================
  // 4. USER UI & VIEW NAVIGATION
  // ==========================================
  const viewMeta = {
    dashboard: {
      title: 'Smart Patient Dashboard',
      subtitle: 'Live clinical tracking, wound care optimization & cardiac risk insights.'
    },
    wound: {
      title: 'Advanced Wound Care Optimizer',
      subtitle: 'Wound geometry, polymer ratios, mechanical strength & formulation comparison.'
    },
    cardiac: {
      title: 'Cardiac Fibrosis Assessment',
      subtitle: 'Clinical biomarkers, risk attribution & historical trajectory comparison.'
    },
    'image-diagnosis': {
      title: 'AI Vision Diagnostic Scanner',
      subtitle: 'Validated clinical image upload & Gemini AI observation when configured.'
    },
    chatbot: {
      title: 'AI Health Assistant',
      subtitle: 'Medical terminology explanations, report context & emergency symptom triage.'
    },
    reports: {
      title: 'Medical Report Analyzer & Archive',
      subtitle: 'Analyze lab panels, search records by date/module & download PDF reports.'
    },
    doctors: {
      title: 'Doctor Consultation & Care Team',
      subtitle: 'Manage physician contacts and submit consent-controlled consultation requests.'
    },
    appointments: {
      title: 'My Consultations',
      subtitle: 'Review appointment statuses, shared medical reports & consultation notes.'
    },
    reminders: {
      title: 'Health Reminders',
      subtitle: 'Schedule medications, dressing changes, follow-ups & wellness reminders.'
    },
    profile: {
      title: 'Profile & Account Security',
      subtitle: 'Manage clinical background details, password security & health exports.'
    }
  };

  function updateUserUI() {
    if (!state.user) return;
    const name = state.user.name || 'Patient';
    const initials = name
      .split(/\s+/)
      .filter(Boolean)
      .map((n) => n[0])
      .join('')
      .substring(0, 2)
      .toUpperCase() || 'PT';

    setText('sidebar-user-name', name);
    setText('sidebar-user-email', state.user.email || '');
    setText('sidebar-user-avatar', initials);
    setText('profile-name-display', name);
    setText('profile-email-display', state.user.email || '');
    setText('profile-avatar-display', initials);

    if ($('prof-input-name')) $('prof-input-name').value = state.user.name || '';
    if ($('prof-input-phone')) $('prof-input-phone').value = state.user.phone || '';
    if ($('prof-input-age')) $('prof-input-age').value = state.user.age ?? '';
    if ($('prof-input-sex')) $('prof-input-sex').value = state.user.biologicalSex || 'Unspecified';
    if ($('prof-input-blood')) $('prof-input-blood').value = state.user.bloodGroup || '';
    if ($('prof-input-allergies')) $('prof-input-allergies').value = state.user.allergies || '';
    if ($('prof-input-emergency')) $('prof-input-emergency').value = state.user.emergencyContact || '';
    if ($('prof-input-conditions')) $('prof-input-conditions').value = state.user.chronicConditions || '';
    if ($('prof-input-bio')) $('prof-input-bio').value = state.user.bio || '';
  }

  function updateNavBadges() {
    setText('reports-count-badge', String(state.reports.length));
    setText(
      'appt-count-badge',
      String(state.appointments.filter((a) => a.status !== 'Cancelled').length)
    );
    setText(
      'reminder-count-badge',
      String(state.reminders.filter((r) => r.status === 'active').length)
    );
  }

  function closeMobileSidebar() {
    $('sidebar')?.classList.remove('mobile-open');
    $('sidebar-backdrop')?.classList.remove('active');
  }

  function switchView(targetId) {
    $$('.content-view').forEach((v) => v.classList.remove('active-view'));
    const section = $(`view-${targetId}`);
    if (section) section.classList.add('active-view');

    $$('.nav-item').forEach((n) => {
      n.classList.toggle('active', n.getAttribute('data-target') === targetId);
    });

    const meta = viewMeta[targetId] || {};
    setText('page-title', meta.title || 'GRAVITY AI');
    setText('page-subtitle', meta.subtitle || '');

    closeMobileSidebar();

    if (targetId === 'dashboard') refreshDashboard();
    else if (targetId === 'wound') drawWoundComparisonChart();
    else if (targetId === 'cardiac') drawCardiacGauge();
    else if (targetId === 'image-diagnosis') drawVisionCanvas();
    else if (targetId === 'chatbot') loadChatHistory();
    else if (targetId === 'reports') loadReports();
    else if (targetId === 'doctors') loadDoctors();
    else if (targetId === 'appointments') loadAppointments();
    else if (targetId === 'reminders') loadReminders();
  }

  $$('.nav-item').forEach((item) => {
    item.addEventListener('click', (e) => {
      e.preventDefault();
      switchView(item.getAttribute('data-target') || 'dashboard');
    });
  });

  document.addEventListener('click', (e) => {
    const trigger = e.target.closest('.trigger-view-nav');
    if (trigger && trigger.getAttribute('data-target')) {
      e.preventDefault();
      switchView(trigger.getAttribute('data-target'));
    }
  });

  $('mobile-menu-btn')?.addEventListener('click', () => {
    const isOpen = $('sidebar')?.classList.toggle('mobile-open');
    $('sidebar-backdrop')?.classList.toggle('active', Boolean(isOpen));
  });
  $('sidebar-backdrop')?.addEventListener('click', closeMobileSidebar);
  $('mobile-chat-shortcut')?.addEventListener('click', () => switchView('chatbot'));

  // ==========================================
  // 5. AUTHENTICATION FLOW
  // ==========================================
  $('toggle-to-signup')?.addEventListener('click', (e) => {
    e.preventDefault();
    $('signin-form')?.classList.remove('active');
    $('signup-form')?.classList.add('active');
  });

  $('toggle-to-signin')?.addEventListener('click', (e) => {
    e.preventDefault();
    $('signup-form')?.classList.remove('active');
    $('signin-form')?.classList.add('active');
  });

  async function bootstrapSession() {
    delete document.body.dataset.sessionReady;
    $('auth-view')?.classList.remove('active');
    await Promise.all([
      loadProfile(),
      refreshDashboard(),
      loadReports(),
      loadAppointments(),
      loadReminders()
    ]);
    switchView('dashboard');
    document.body.dataset.sessionReady = 'true';
  }

  $('signin-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('signin-email')?.value.trim() || '';
    const password = $('signin-password')?.value || '';
    if (!email || !password) {
      showToast('Please enter both email address and password.', 'error');
      return;
    }

    const btn = e.target.querySelector('button[type="submit"]');
    await withButtonLock(btn, 'Signing in...', async () => {
      const res = await apiRequest('/auth/login', 'POST', { email, password });
      if (res.ok && (res.data.cookieAuth || res.data.token)) {
        persistSessionAuth(res.data);
        state.user = res.data.user;
        updateUserUI();
        showToast(res.data.message || 'Signed in successfully.', 'success');
        await bootstrapSession();
      } else {
        showToast(res.data.message || 'Invalid credentials.', 'error');
      }
    });
  });

  $('signup-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('signup-name')?.value.trim() || '';
    const email = $('signup-email')?.value.trim() || '';
    const password = $('signup-password')?.value || '';
    if (name.length < 2) {
      showToast('Full name must be at least 2 characters.', 'error');
      return;
    }
    if (password.length < 8) {
      showToast('Password must be at least 8 characters.', 'error');
      return;
    }

    const btn = e.target.querySelector('button[type="submit"]');
    await withButtonLock(btn, 'Creating Account...', async () => {
      const res = await apiRequest('/auth/signup', 'POST', { name, email, password });
      if (res.ok && (res.data.cookieAuth || res.data.token)) {
        persistSessionAuth(res.data);
        state.user = res.data.user;
        updateUserUI();
        showToast(res.data.message || 'Account created.', 'success');
        await bootstrapSession();
      } else {
        showToast(res.data.message || 'Registration failed.', 'error');
      }
    });
  });

  $('btn-signout')?.addEventListener('click', async () => {
    await apiRequest('/auth/logout', 'POST');
    handleUnauthorized();
    state.reports = [];
    state.appointments = [];
    state.reminders = [];
    state.chatHistory = [];
    updateNavBadges();
    showToast('Signed out securely.', 'info');
  });

  // ==========================================
  // 6. SMART PATIENT DASHBOARD
  // ==========================================
  async function loadProfile() {
    const res = await apiRequest('/profile');
    if (res.ok && res.data.user) {
      state.user = res.data.user;
      updateUserUI();
    }
  }

  async function refreshDashboard() {
    const res = await apiRequest('/dashboard/summary');
    if (!res.ok || !res.data.data) return;

    const d = res.data.data;
    state.dashboard = d;

    setText('dash-stat-total', String(d.counts?.totalAssessments ?? 0));
    setText('dash-stat-wound', String(d.counts?.woundCount ?? 0));
    setText('dash-stat-cardiac', String(d.counts?.cardiacCount ?? 0));
    setText('dash-stat-reminders', String(d.counts?.activeRemindersCount ?? 0));

    renderDashboardRecommendations(d.recommendations || []);
    renderDashboardRecent(d.recentReports || []);
    renderDashboardReminders(d.upcomingReminders || []);
    drawDashboardWoundChart(d.woundProgress || []);
    drawDashboardCardiacChart(d.cardiacHistory || []);
  }

  function renderDashboardRecommendations(recs) {
    const el = $('dash-recommendations-list');
    if (!el) return;
    if (!recs.length) {
      el.innerHTML = '<p class="text-muted text-sm">Run assessments to unlock personalized guidance.</p>';
      return;
    }
    el.innerHTML = recs
      .map(
        (r) => `
      <div class="rec-card priority-${escapeHtml(r.priority || 'normal')}">
        <div>
          <h4 class="text-sm">${escapeHtml(r.title)}</h4>
          <p class="text-xs text-muted mt-xs">${escapeHtml(r.detail)}</p>
        </div>
      </div>`
      )
      .join('');
  }

  function renderDashboardRecent(items) {
    const el = $('dash-recent-list');
    if (!el) return;
    if (!items.length) {
      el.innerHTML = '<p class="text-muted text-center py-md">No diagnostic runs recorded yet. Launch a module above to get started.</p>';
      return;
    }
    el.innerHTML = items
      .slice(0, 5)
      .map(
        (item) => `
      <div class="action-tile my-sm cursor-default">
        <div class="tile-icon ${item.type === 'wound' ? 'icon-cyan' : item.type === 'cardiac' ? 'icon-purple' : 'icon-pink'}">
          <svg><use href="#icon-${item.type === 'wound' ? 'wound' : item.type === 'cardiac' ? 'heart' : item.type === 'lab-report' ? 'reports' : 'image'}"></use></svg>
        </div>
        <div class="tile-content">
          <h4>${escapeHtml(item.title)}</h4>
          <p class="text-xs">${escapeHtml(item.result || item.desc)}</p>
        </div>
        <span class="badge ${riskBadgeClass(item.riskLevel)}">${escapeHtml(item.riskLevel || 'Info')}</span>
      </div>`
      )
      .join('');
  }

  function renderDashboardReminders(items) {
    const el = $('dash-reminders-list');
    if (!el) return;
    if (!items.length) {
      el.innerHTML = '<p class="text-muted text-center py-md">No active reminders scheduled.</p>';
      return;
    }
    el.innerHTML = items
      .slice(0, 4)
      .map((r) => {
        const dueStr = new Date(r.dueAt).toLocaleString();
        return `
      <div class="reminder-row">
        <div>
          <h4 class="text-sm">${escapeHtml(r.title)}</h4>
          <p class="text-xs text-muted">${escapeHtml(r.category)} &bull; Due ${escapeHtml(dueStr)}</p>
        </div>
        <button type="button" class="btn btn-outline btn-xs btn-dash-complete-rem" data-id="${escapeHtml(r._id)}">Done</button>
      </div>`;
      })
      .join('');

    $$('.btn-dash-complete-rem').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        const res = await apiRequest(`/reminders/${id}`, 'PATCH', { status: 'completed' });
        if (res.ok) {
          showToast('Reminder marked completed.', 'success');
          await Promise.all([refreshDashboard(), loadReminders()]);
        }
      });
    });
  }

  function drawEmptyCanvasState(ctx, w, h, title) {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(148, 163, 184, 0.7)';
    ctx.font = '13px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(title, w / 2, h / 2);
  }

  function drawDashboardWoundChart(points) {
    const canvas = $('canvas-dash-wound');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    if (!points.length) {
      drawEmptyCanvasState(ctx, w, h, 'No wound care records saved yet.');
      return;
    }

    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    for (let y = 35; y < h - 35; y += 38) {
      ctx.beginPath();
      ctx.moveTo(45, y);
      ctx.lineTo(w - 20, y);
      ctx.stroke();
    }

    const fitScores = points.map((p) => Number(p.fitScore ?? 70));
    const areas = points.map((p) => Number(p.areaCm2 ?? 5));
    const maxArea = Math.max(10, ...areas);
    const stepX = points.length > 1 ? (w - 90) / (points.length - 1) : 0;

    // Fit Score line (cyan)
    ctx.beginPath();
    points.forEach((p, i) => {
      const x = points.length === 1 ? w / 2 : 50 + i * stepX;
      const y = h - 40 - (fitScores[i] / 100) * (h - 80);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = '#06b6d4';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Area points (emerald)
    ctx.beginPath();
    points.forEach((p, i) => {
      const x = points.length === 1 ? w / 2 : 50 + i * stepX;
      const y = h - 40 - (areas[i] / maxArea) * (h - 80);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.font = '10px Inter, sans-serif';
    ctx.textAlign = 'center';
    points.forEach((p, i) => {
      const x = points.length === 1 ? w / 2 : 50 + i * stepX;
      ctx.fillStyle = '#94a3b8';
      ctx.fillText((p.date || '').slice(5), x, h - 14);
      const fy = h - 40 - (fitScores[i] / 100) * (h - 80);
      ctx.fillStyle = '#06b6d4';
      ctx.beginPath();
      ctx.arc(x, fy, 4, 0, Math.PI * 2);
      ctx.fill();
    });

    ctx.textAlign = 'left';
    ctx.fillStyle = '#06b6d4';
    ctx.fillText('— Fit Score (/100)', 50, 20);
    ctx.fillStyle = '#10b981';
    ctx.fillText('-- Wound Area (cm²)', 185, 20);
  }

  function drawDashboardCardiacChart(points) {
    const canvas = $('canvas-dash-cardiac');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    if (!points.length) {
      drawEmptyCanvasState(ctx, w, h, 'No cardiac assessments saved yet.');
      return;
    }

    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    for (let y = 35; y < h - 35; y += 38) {
      ctx.beginPath();
      ctx.moveTo(45, y);
      ctx.lineTo(w - 20, y);
      ctx.stroke();
    }

    const stepX = points.length > 1 ? (w - 90) / (points.length - 1) : 0;

    // Composite risk score line (purple)
    ctx.beginPath();
    points.forEach((p, i) => {
      const x = points.length === 1 ? w / 2 : 50 + i * stepX;
      const val = Number(p.riskScore ?? 30);
      const y = h - 40 - (val / 100) * (h - 80);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = '#8b5cf6';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // LVEF line (pink)
    ctx.beginPath();
    points.forEach((p, i) => {
      const x = points.length === 1 ? w / 2 : 50 + i * stepX;
      const val = Number(p.lvefPct ?? 55);
      const y = h - 40 - (val / 100) * (h - 80);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = '#ec4899';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.font = '10px Inter, sans-serif';
    ctx.textAlign = 'center';
    points.forEach((p, i) => {
      const x = points.length === 1 ? w / 2 : 50 + i * stepX;
      ctx.fillStyle = '#94a3b8';
      ctx.fillText((p.date || '').slice(5), x, h - 14);
      const ry = h - 40 - (Number(p.riskScore ?? 30) / 100) * (h - 80);
      ctx.fillStyle = '#8b5cf6';
      ctx.beginPath();
      ctx.arc(x, ry, 4, 0, Math.PI * 2);
      ctx.fill();
    });

    ctx.textAlign = 'left';
    ctx.fillStyle = '#8b5cf6';
    ctx.fillText('— Composite Risk (/100)', 50, 20);
    ctx.fillStyle = '#ec4899';
    ctx.fillText('-- LVEF (%)', 220, 20);
  }

  function riskBadgeClass(riskLevel) {
    if (riskLevel === 'Critical' || riskLevel === 'High') return 'badge-danger';
    if (riskLevel === 'Moderate') return 'badge-warning';
    if (riskLevel === 'Low') return 'badge-emerald';
    return 'badge-cyan';
  }

  // ==========================================
  // 7. ADVANCED WOUND CARE MODULE
  // ==========================================
  const woundRangeBindings = [
    ['wound-polymer-ratio', 'val-polymer-ratio', '%'],
    ['wound-glycerol', 'val-glycerol', '%'],
    ['wound-crosslinker', 'val-crosslinker', '%'],
    ['wound-thickness', 'val-thickness', ' mm']
  ];
  woundRangeBindings.forEach(([inputId, labelId, suffix]) => {
    $(inputId)?.addEventListener('input', (e) => {
      setText(labelId, `${e.target.value}${suffix}`);
    });
  });

  $('wound-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('btn-wound-submit');
    const payload = {
      woundType: $('wound-type')?.value,
      exudateLevel: $('wound-exudate')?.value,
      lengthCm: parseFloat($('wound-length')?.value || 3.5),
      widthCm: parseFloat($('wound-width')?.value || 2.5),
      depthCm: parseFloat($('wound-depth')?.value || 0.4),
      polymer: $('wound-polymer')?.value,
      infectionRisk: $('wound-infection-risk')?.value,
      polymerRatio: parseFloat($('wound-polymer-ratio')?.value || 75),
      plasticizerPct: parseFloat($('wound-glycerol')?.value || 20),
      crosslinkerPct: parseFloat($('wound-crosslinker')?.value || 1.5),
      thicknessMm: parseFloat($('wound-thickness')?.value || 1.2),
      additive: $('wound-additive')?.value
    };

    await withButtonLock(btn, 'Optimizing...', async () => {
      const res = await apiRequest('/diagnostics/wound/optimize', 'POST', payload);
      if (!res.ok || !res.data.data) {
        showToast(res.data.message || 'Failed to compute optimization.', 'error');
        return;
      }

      const d = res.data.data;
      state.lastWoundResult = d;
      state.lastWoundRecordId = res.data.record?.id || null;

      const f = d.formulation;
      setText('res-wound-tensile', `${f.tensileStrengthMPa} MPa`);
      setText('res-wound-elongation', `${f.elongationPct}%`);
      setText('res-wound-swelling', `${f.swellingPct}%`);
      setText('res-wound-degrad', `${f.biodegradationDays} Days`);
      setText('res-wound-wvtr', `${f.wvtrGmd} g/m²/d`);
      setText('res-wound-fit', `${f.fitScore} / 100`);

      const badge = $('wound-status-badge');
      if (badge) {
        badge.textContent = `${d.riskLevel} Complexity`;
        badge.className = `badge ${riskBadgeClass(d.riskLevel)}`;
      }

      setText(
        'res-wound-best-combo',
        `Top Recommended Blend: ${d.recommendedComposition.name} (Fit Score ${d.recommendedComposition.fitScore}/100, Swelling ${d.recommendedComposition.swellingPct}%, Degradation ${d.recommendedComposition.biodegradationDays}d)`
      );

      const recEl = $('res-wound-recommendation');
      if (recEl) {
        recEl.innerHTML = (d.recommendations || []).map((r) => `<p>&bull; ${escapeHtml(r)}</p>`).join('');
      }
      if (d.modelInfo?.disclaimer) {
        setText('wound-model-disclaimer', d.modelInfo.disclaimer);
      }

      $('btn-wound-pdf')?.classList.toggle('hidden', !state.lastWoundRecordId);
      renderWoundComparisonTable(d.comparisons || []);
      drawWoundComparisonChart();
      showToast('Wound formulation optimized and saved.', 'success');
      await loadReports();
    });
  });

  $('btn-wound-pdf')?.addEventListener('click', () => {
    if (state.lastWoundRecordId) {
      downloadPdfEndpoint(`/reports/${state.lastWoundRecordId}/pdf`, 'GRAVITY_Wound_Report.pdf');
    }
  });

  function renderWoundComparisonTable(rows) {
    const el = $('wound-comparison-table');
    if (!el || !rows.length) return;
    el.innerHTML = `
      <table class="history-table">
        <thead>
          <tr>
            <th>Blend</th>
            <th>Tensile</th>
            <th>Swelling</th>
            <th>Degrad.</th>
            <th>Fit</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map(
              (r) => `
            <tr>
              <td><strong>${escapeHtml(r.label)}</strong><div class="text-xs text-muted">${escapeHtml(r.polymerLabel)}</div></td>
              <td>${r.tensileStrengthMPa} MPa</td>
              <td>${r.swellingPct}%</td>
              <td>${r.biodegradationDays} d</td>
              <td><span class="badge ${r.isCurrent ? 'badge-cyan' : 'badge-emerald'}">${r.fitScore}/100</span></td>
            </tr>`
            )
            .join('')}
        </tbody>
      </table>`;
  }

  function drawWoundComparisonChart() {
    const canvas = $('canvas-wound-sim');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const comparisons = state.lastWoundResult?.comparisons;

    if (!comparisons || !comparisons.length) {
      drawEmptyCanvasState(ctx, w, h, 'Submit wound parameters to visualize multi-blend comparison.');
      return;
    }

    ctx.clearRect(0, 0, w, h);
    ctx.font = '11px Inter, sans-serif';
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'left';
    ctx.fillText('Formulation Fit Score (/100) vs Tensile (MPa) Across Candidate Blends', 24, 22);

    const groupWidth = (w - 60) / comparisons.length;
    comparisons.forEach((c, idx) => {
      const gx = 35 + idx * groupWidth;
      const barW = Math.min(34, groupWidth * 0.34);

      const fitH = (c.fitScore / 100) * (h - 90);
      ctx.fillStyle = c.isCurrent ? '#06b6d4' : '#10b981';
      ctx.fillRect(gx, h - 42 - fitH, barW, fitH);

      const tensileNorm = Math.min(100, (c.tensileStrengthMPa / 40) * 100);
      const tenH = (tensileNorm / 100) * (h - 90);
      ctx.fillStyle = '#8b5cf6';
      ctx.fillRect(gx + barW + 6, h - 42 - tenH, barW, tenH);

      ctx.fillStyle = '#f8fafc';
      ctx.font = '10px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(c.fitScore), gx + barW / 2, h - 46 - fitH);
      ctx.fillText(`${c.tensileStrengthMPa}`, gx + barW + 6 + barW / 2, h - 46 - tenH);
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(c.label.replace('Formulation', 'Yours'), gx + barW, h - 18);
    });

    ctx.textAlign = 'right';
    ctx.fillStyle = '#06b6d4';
    ctx.fillText('■ Fit Score', w - 110, 22);
    ctx.fillStyle = '#8b5cf6';
    ctx.fillText('■ Tensile', w - 24, 22);
  }

  // ==========================================
  // 8. ADVANCED CARDIAC FIBROSIS ASSESSMENT
  // ==========================================
  $('cardiac-cvf')?.addEventListener('input', (e) => setText('val-cvf', `${e.target.value}%`));
  $('cardiac-lvef')?.addEventListener('input', (e) => setText('val-lvef', `${e.target.value}%`));
  $('cardiac-image-input')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0] || null;
    state.cardiacImageFile = file;
    setText(
      'cardiac-image-status',
      file ? `Attached: ${file.name} (${(file.size / 1024).toFixed(1)} KB)` : 'No image attached.'
    );
  });

  $('cardiac-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('btn-cardiac-submit');

    await withButtonLock(btn, 'Assessing...', async () => {
      const formData = new FormData();
      formData.append('age', $('cardiac-age')?.value || '58');
      formData.append('biologicalSex', $('cardiac-sex')?.value || 'Unspecified');
      formData.append('systolicBp', $('cardiac-sbp')?.value || '132');
      formData.append('cvf', $('cardiac-cvf')?.value || '8.5');
      formData.append('bnp', $('cardiac-bnp')?.value || '350');
      if ($('cardiac-troponin')?.value) formData.append('hsTroponin', $('cardiac-troponin').value);
      formData.append('lvef', $('cardiac-lvef')?.value || '52');
      formData.append('hypertension', $('cardiac-htn')?.value || 'managed');
      formData.append('smokingStatus', $('cardiac-smoking')?.value || 'never');
      formData.append('diabetes', String(Boolean($('cardiac-diabetes')?.checked)));

      if (state.cardiacImageFile) {
        const compressed = await compressImageFile(state.cardiacImageFile);
        formData.append('cardiacImage', compressed);
      }

      const res = await apiRequest('/diagnostics/cardiac/assess', 'POST', formData, true);
      if (!res.ok || !res.data.data) {
        showToast(res.data.message || 'Cardiac assessment failed.', 'error');
        return;
      }

      const d = res.data.data;
      state.lastCardiacResult = d;
      state.lastCardiacRecordId = res.data.record?.id || null;

      const a = d.assessment;
      const badge = $('cardiac-risk-badge');
      if (badge) {
        badge.textContent = `${a.riskLevel} Risk`;
        badge.className = `badge ${riskBadgeClass(a.riskLevel)}`;
      }
      setText('res-cardiac-stage', a.stage);
      setText('res-cardiac-score', `${a.compositeScore} / 100 (Est. ${a.eventProbPct}%)`);
      setText('res-cardiac-stiff', a.myocardialStiffness);
      setText('res-cardiac-remodel', a.remodelingAlert);
      setText('res-cardiac-history', d.historicalComparison?.summary || '');
      setText(
        'res-cardiac-image-note',
        d.imageAnalysis
          ? `Image Preprocessed (${d.imageAnalysis.format}, ${d.imageAnalysis.dimensions}): ${d.imageAnalysis.note}`
          : ''
      );

      const advEl = $('res-cardiac-advice');
      if (advEl) {
        advEl.innerHTML = (d.recommendations || []).map((r) => `<p>&bull; ${escapeHtml(r)}</p>`).join('');
      }

      $('btn-cardiac-pdf')?.classList.toggle('hidden', !state.lastCardiacRecordId);
      drawCardiacGauge();
      showToast('Cardiac fibrosis assessment completed and saved.', 'success');
      await loadReports();
    });
  });

  $('btn-cardiac-pdf')?.addEventListener('click', () => {
    if (state.lastCardiacRecordId) {
      downloadPdfEndpoint(`/reports/${state.lastCardiacRecordId}/pdf`, 'GRAVITY_Cardiac_Report.pdf');
    }
  });

  function drawCardiacGauge() {
    const canvas = $('canvas-cardiac-gauge');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const score = state.lastCardiacResult?.assessment?.compositeScore ?? 35;
    const fb = state.lastCardiacResult?.factorBreakdown || {
      cvfPoints: 18,
      bnpPoints: 8,
      lvefPoints: 3,
      clinicalPoints: 6
    };

    // Left semicircular gauge
    const cx = w * 0.27;
    const cy = h * 0.68;
    const radius = 74;

    ctx.lineWidth = 14;
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.beginPath();
    ctx.arc(cx, cy, radius, Math.PI, 0, false);
    ctx.stroke();

    const grad = ctx.createLinearGradient(cx - radius, cy, cx + radius, cy);
    grad.addColorStop(0, '#10b981');
    grad.addColorStop(0.5, '#f59e0b');
    grad.addColorStop(1, '#f43f5e');
    ctx.strokeStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, Math.PI, Math.PI + (score / 100) * Math.PI, false);
    ctx.stroke();

    const angle = Math.PI + (score / 100) * Math.PI;
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(angle) * (radius - 12), cy + Math.sin(angle) * (radius - 12));
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 16px Outfit, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`Score: ${score}/100`, cx, cy + 28);

    // Right factor attribution horizontal bars
    const rx = w * 0.54;
    ctx.textAlign = 'left';
    ctx.font = '12px Outfit, sans-serif';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('Heuristic Factor Attribution (Points)', rx, 32);

    const factors = [
      ['CVF %', fb.cvfPoints, 38, '#06b6d4'],
      ['NT-proBNP', fb.bnpPoints, 24, '#8b5cf6'],
      ['LVEF %', fb.lvefPoints, 24, '#ec4899'],
      ['Clinical Hx', fb.clinicalPoints, 22, '#f59e0b']
    ];
    factors.forEach(([label, pts, maxPts, color], idx) => {
      const y = 58 + idx * 42;
      ctx.fillStyle = '#e2e8f0';
      ctx.font = '11px Inter, sans-serif';
      ctx.fillText(`${label}: ${pts} pts`, rx, y);
      ctx.fillStyle = 'rgba(255,255,255,0.07)';
      ctx.fillRect(rx, y + 7, w - rx - 24, 10);
      ctx.fillStyle = color;
      ctx.fillRect(rx, y + 7, Math.min(1, pts / maxPts) * (w - rx - 24), 10);
    });
  }

  // ==========================================
  // 9. AI VISION SCANNER (FIXED UPLOAD + REAL API)
  // ==========================================
  const visionPresets = {
    ulcer: {
      bbox: { x: 0.38, y: 0.4, w: 0.24, h: 0.35 },
      draw: (ctx, w, h) => {
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#334155';
        ctx.beginPath();
        ctx.arc(w / 2, h / 2 - 20, 70, 0, Math.PI, true);
        ctx.lineTo(w / 2 - 70, h / 2 + 80);
        ctx.arc(w / 2 - 20, h / 2 + 80, 50, Math.PI, 0, true);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = 'rgba(244,63,94,0.45)';
        ctx.strokeStyle = '#f43f5e';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(w / 2 - 20, h / 2 + 20, 26, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    },
    infection: {
      bbox: { x: 0.36, y: 0.2, w: 0.28, h: 0.6 },
      draw: (ctx, w, h) => {
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#334155';
        ctx.fillRect(w / 2 - 110, h / 2 - 90, 220, 180);
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(w / 2, h / 2 - 60);
        ctx.lineTo(w / 2, h / 2 + 60);
        ctx.stroke();
        ctx.fillStyle = 'rgba(245,158,11,0.35)';
        ctx.beginPath();
        ctx.ellipse(w / 2, h / 2, 40, 70, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    },
    rash: {
      bbox: { x: 0.35, y: 0.18, w: 0.3, h: 0.65 },
      draw: (ctx, w, h) => {
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#334155';
        ctx.fillRect(w / 2 - 50, h / 2 - 110, 100, 220);
        ctx.fillStyle = 'rgba(239,68,68,0.55)';
        [
          [w / 2 - 15, h / 2 - 50, 8],
          [w / 2 + 15, h / 2 - 30, 12],
          [w / 2 - 10, h / 2, 9],
          [w / 2 + 8, h / 2 + 20, 10]
        ].forEach(([cx, cy, r]) => {
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.fill();
        });
      }
    },
    lesion: {
      bbox: { x: 0.4, y: 0.35, w: 0.2, h: 0.3 },
      draw: (ctx, w, h) => {
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#334155';
        ctx.beginPath();
        ctx.arc(w / 2, h / 2, 90, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#0f172a';
        ctx.strokeStyle = '#3b82f6';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(w / 2 - 5, h / 2 - 5, 25, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
  };

  $$('.preset-buttons button').forEach((btn) => {
    btn.addEventListener('click', () => {
      $$('.preset-buttons button').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.activePreset = btn.getAttribute('data-preset') || 'ulcer';
      state.customImageObj = null;
      state.customImageFile = null;
      setText('drop-zone-label', 'Click or Drag & Drop Clinical Image');
      setText('drop-zone-sub', 'Supports JPG, PNG, WEBP, GIF (auto-compressed, Max 10MB)');
      drawVisionCanvas();
    });
  });

  const dropZone = $('drop-zone');
  const imageFileInput = $('image-file-input');

  dropZone?.addEventListener('click', () => imageFileInput?.click());
  dropZone?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      imageFileInput?.click();
    }
  });
  dropZone?.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone.classList.add('dragover');
  });
  dropZone?.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
  dropZone?.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('dragover');
    if (e.dataTransfer.files[0]) handleCustomVisionImage(e.dataTransfer.files[0]);
  });
  imageFileInput?.addEventListener('change', (e) => {
    if (e.target.files[0]) handleCustomVisionImage(e.target.files[0]);
  });

  async function handleCustomVisionImage(file) {
    const compressed = await compressImageFile(file);
    state.customImageFile = compressed;
    const reader = new FileReader();
    reader.onload = (evt) => {
      const img = new Image();
      img.onload = () => {
        state.customImageObj = img;
        drawVisionCanvas();
        setText('drop-zone-label', `Image Ready: ${file.name}`);
        setText('drop-zone-sub', `Size: ${(compressed.size / 1024).toFixed(1)} KB — click to replace`);
        showToast('Clinical image loaded and optimized for upload.', 'info');
      };
      img.src = evt.target.result;
    };
    reader.readAsDataURL(compressed);
  }

  $('toggle-heatmap')?.addEventListener('change', drawVisionCanvas);
  $('toggle-bbox')?.addEventListener('change', drawVisionCanvas);

  function drawVisionCanvas() {
    const canvas = $('canvas-image-scan');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    if (state.customImageObj) {
      ctx.drawImage(state.customImageObj, 0, 0, w, h);
    } else {
      visionPresets[state.activePreset]?.draw(ctx, w, h);
    }

    if ($('toggle-heatmap')?.checked) {
      const hGrad = ctx.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, 95);
      hGrad.addColorStop(0, 'rgba(239,68,68,0.35)');
      hGrad.addColorStop(0.5, 'rgba(245,158,11,0.2)');
      hGrad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = hGrad;
      ctx.fillRect(0, 0, w, h);
    }

    if ($('toggle-bbox')?.checked && !state.customImageObj) {
      const bbox = visionPresets[state.activePreset]?.bbox;
      if (bbox) {
        const bx = bbox.x * w;
        const by = bbox.y * h;
        const bbw = bbox.w * w;
        const bbh = bbox.h * h;
        ctx.strokeStyle = '#06b6d4';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 6]);
        ctx.strokeRect(bx, by, bbw, bbh);
        ctx.setLineDash([]);
        ctx.fillStyle = '#06b6d4';
        ctx.font = '10px Inter, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText('SAMPLE_ROI', bx, by - 6);
      }
    }
  }

  $('btn-run-scan')?.addEventListener('click', async () => {
    const btn = $('btn-run-scan');
    const laser = $('laser-sweep');
    const badge = $('scan-status-badge');

    await withButtonLock(btn, 'Analyzing...', async () => {
      laser?.classList.remove('hidden');
      if (badge) {
        badge.textContent = 'Analyzing...';
        badge.className = 'badge badge-warning';
      }

      let res;
      const contextNote = $('vision-context')?.value.trim() || '';
      if (state.customImageFile) {
        const fd = new FormData();
        fd.append('image', state.customImageFile);
        fd.append('preset', state.activePreset);
        fd.append('clinicalContext', contextNote);
        fd.append('autoSave', 'true');
        res = await apiRequest('/ai/vision-scan', 'POST', fd, true);
      } else {
        res = await apiRequest('/ai/vision-scan', 'POST', {
          preset: state.activePreset,
          clinicalContext: contextNote,
          autoSave: true
        });
      }

      laser?.classList.add('hidden');
      if (!res.ok || !res.data.data) {
        if (badge) {
          badge.textContent = 'Error';
          badge.className = 'badge badge-danger';
        }
        showToast(res.data.message || 'Vision scan failed.', 'error');
        return;
      }

      const d = res.data.data;
      state.lastVisionRecordId = res.data.record?.id || null;
      setText('img-res-title', d.title);
      setText('img-res-confidence', d.confidence);
      const sevEl = $('img-res-severity');
      if (sevEl) {
        sevEl.textContent = d.severity;
        sevEl.className = `badge ${d.severityClass || 'badge-cyan'}`;
      }
      setText('img-res-etiology', d.etiology);
      setText('img-res-necrosis', d.necrosis);
      setText('img-res-erythema', d.erythema);
      setText('img-res-disclaimer', res.data.disclaimer || '');

      const recsEl = $('img-res-recs');
      if (recsEl) {
        recsEl.innerHTML = (d.recommendations || []).map((r) => `<p>&bull; ${escapeHtml(r)}</p>`).join('');
      }

      if (badge) {
        badge.textContent =
          res.data.source === 'gemini-vision'
            ? 'Gemini AI Scan'
            : res.data.source === 'image-metadata-only'
              ? 'Image Validated'
              : 'Sample Simulation';
        badge.className = 'badge badge-emerald';
      }

      $('btn-vision-pdf')?.classList.toggle('hidden', !state.lastVisionRecordId);
      showToast('Vision scan logged to Medical Reports.', 'success');
      await loadReports();
    });
  });

  $('btn-vision-pdf')?.addEventListener('click', () => {
    if (state.lastVisionRecordId) {
      downloadPdfEndpoint(`/reports/${state.lastVisionRecordId}/pdf`, 'GRAVITY_Vision_Report.pdf');
    }
  });

  // ==========================================
  // 10. AI HEALTHCARE CHATBOT
  // ==========================================
  async function loadChatHistory() {
    const res = await apiRequest('/chat/history');
    if (res.ok) {
      state.chatHistory = res.data.data || [];
      renderChatMessages();
    }
  }

  function renderChatMessages() {
    const container = $('chat-messages');
    const emergencyBanner = $('chat-emergency-banner');
    if (!container) return;

    const latestEmergency = [...state.chatHistory].reverse().find((m) => m.triageLevel === 'emergency');
    if (emergencyBanner) {
      if (latestEmergency) {
        emergencyBanner.textContent =
          'URGENT GUIDANCE TRIGGERED: Potentially serious symptoms were detected in your chat. Seek immediate emergency medical care or call emergency services.';
        emergencyBanner.classList.remove('hidden');
      } else {
        emergencyBanner.classList.add('hidden');
      }
    }

    if (!state.chatHistory.length) {
      container.innerHTML = `
        <div class="chat-bubble assistant">
          Hello! I am your GRAVITY AI Health Assistant. Ask me to explain medical terminology (CVF, NT-proBNP, LVEF, WVTR, HbA1c), review your saved wound/cardiac/lab reports, or share general wellness tips.
          <span class="chat-meta">Educational Support • Not a Medical Diagnosis</span>
        </div>`;
      return;
    }

    container.innerHTML = state.chatHistory
      .map((m) => {
        const cls = `chat-bubble ${m.role === 'user' ? 'user' : 'assistant'} ${m.triageLevel === 'emergency' ? 'emergency' : ''}`;
        const timeStr = m.createdAt ? new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
        const srcTag = m.role === 'assistant' ? `${m.source} • ` : '';
        return `
          <div class="${cls}">
            <div>${formatSafeChatHtml(m.content)}</div>
            <span class="chat-meta">${escapeHtml(srcTag)}${escapeHtml(timeStr)}</span>
          </div>`;
      })
      .join('');

    container.scrollTop = container.scrollHeight;
  }

  async function sendChatMessage(text) {
    const input = $('chat-input');
    const btn = $('btn-chat-send');
    const clean = String(text || '').trim();
    if (!clean) return;

    await withButtonLock(btn, 'Sending...', async () => {
      const res = await apiRequest('/chat/message', 'POST', { message: clean });
      if (res.ok && res.data.data) {
        state.chatHistory.push(res.data.data.userMessage, res.data.data.assistantMessage);
        if (input) input.value = '';
        renderChatMessages();
      } else {
        showToast(res.data.message || 'Failed to send message.', 'error');
      }
    });
  }

  $('chat-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    await sendChatMessage($('chat-input')?.value);
  });

  $$('.chat-quick-prompt').forEach((btn) => {
    btn.addEventListener('click', () => {
      const prompt = btn.getAttribute('data-prompt');
      if (prompt) sendChatMessage(prompt);
    });
  });

  $('btn-clear-chat')?.addEventListener('click', () => {
    openConfirmModal({
      title: 'Clear Conversation History',
      message: 'This will permanently delete your saved assistant chat messages.',
      proceedLabel: 'Clear Chat',
      onConfirm: async () => {
        const res = await apiRequest('/chat/history', 'DELETE');
        if (res.ok) {
          state.chatHistory = [];
          renderChatMessages();
          showToast('Chat history cleared.', 'info');
        }
      }
    });
  });

  // ==========================================
  // 11. MEDICAL REPORT ANALYZER & MANAGEMENT
  // ==========================================
  async function loadReports() {
    const q = encodeURIComponent($('report-search')?.value.trim() || '');
    const type = encodeURIComponent($('report-filter-module')?.value || 'all');
    const from = encodeURIComponent($('report-date-from')?.value || '');
    const to = encodeURIComponent($('report-date-to')?.value || '');

    const res = await apiRequest(`/reports?type=${type}&q=${q}&from=${from}&to=${to}`);
    if (res.ok) {
      state.reports = res.data.data || [];
      updateNavBadges();
      renderReportsTable();
    }
  }

  ['report-search', 'report-filter-module', 'report-date-from', 'report-date-to'].forEach((id) => {
    $(id)?.addEventListener(id === 'report-search' ? 'input' : 'change', loadReports);
  });

  $('report-analyze-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('btn-analyze-report');
    const title = $('report-title-input')?.value.trim() || '';
    const text = $('report-text-input')?.value.trim() || '';
    const file = $('report-file-input')?.files?.[0] || null;

    if (!text && !file) {
      showToast('Paste report text or select a report file to analyze.', 'error');
      return;
    }

    await withButtonLock(btn, 'Analyzing...', async () => {
      const fd = new FormData();
      if (title) fd.append('title', title);
      if (text) fd.append('text', text);
      if (file) {
        const finalFile = file.type.startsWith('image/') ? await compressImageFile(file) : file;
        fd.append('file', finalFile);
      }

      const res = await apiRequest('/reports/analyze', 'POST', fd, true);
      if (!res.ok || !res.data.data) {
        showToast(res.data.message || 'Report analysis failed.', 'error');
        return;
      }

      const analysis = res.data.data;
      const previewEl = $('report-analysis-preview');
      if (previewEl) {
        previewEl.classList.remove('hidden');
        const markersHtml = (analysis.findings || [])
          .map(
            (f) => `
          <div class="text-xs my-sm">
            <strong>${escapeHtml(f.marker)}:</strong> ${escapeHtml(f.value)} ${escapeHtml(f.unit)}
            <span class="badge ${f.status === 'Within Typical Range' ? 'badge-emerald' : 'badge-warning'}">${escapeHtml(f.status)}</span>
            <div class="text-muted">${escapeHtml(f.explanation)} (Typical: ${escapeHtml(f.referenceRange)})</div>
          </div>`
          )
          .join('');
        previewEl.innerHTML = `
          <div class="results-box glass-panel p-md">
            <h4 class="text-sm mb-xs">${escapeHtml(analysis.title)}</h4>
            <p class="text-xs text-muted mb-xs">${escapeHtml(analysis.summary)}</p>
            ${markersHtml}
            <p class="model-disclaimer mt-xs">${escapeHtml(analysis.disclaimer)}</p>
          </div>`;
      }

      $('report-analyze-form')?.reset();
      showToast('Medical report analyzed and archived.', 'success');
      await loadReports();
    });
  });

  function renderReportsTable() {
    const container = $('reports-table-container');
    if (!container) return;

    if (!state.reports.length) {
      container.innerHTML =
        '<p class="text-muted text-center py-md">No diagnostic or lab reports match your filter.</p>';
      return;
    }

    container.innerHTML = `
      <table class="history-table">
        <thead>
          <tr>
            <th>Date</th>
            <th>Module</th>
            <th>Assessment &amp; Summary</th>
            <th>Risk</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          ${state.reports
            .map(
              (r) => `
            <tr>
              <td class="text-xs text-muted">${escapeHtml(r.date)}</td>
              <td><span class="badge badge-cyan">${escapeHtml(r.type)}</span></td>
              <td>
                <div><strong>${escapeHtml(r.title)}</strong></div>
                <div class="text-xs text-muted">${escapeHtml(r.result || r.desc)}</div>
              </td>
              <td><span class="badge ${riskBadgeClass(r.riskLevel)}">${escapeHtml(r.riskLevel || 'Info')}</span></td>
              <td>
                <div class="flex-between gap-xs">
                  <button type="button" class="btn btn-outline btn-xs btn-dl-report-pdf" data-id="${escapeHtml(r.id)}">PDF</button>
                  <button type="button" class="btn btn-danger btn-xs btn-del-report" data-id="${escapeHtml(r.id)}">Delete</button>
                </div>
              </td>
            </tr>`
            )
            .join('')}
        </tbody>
      </table>`;

    $$('.btn-dl-report-pdf').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        downloadPdfEndpoint(`/reports/${id}/pdf`, `GRAVITY_Report_${id}.pdf`);
      });
    });

    $$('.btn-del-report').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        openConfirmModal({
          title: 'Delete Medical Report',
          message: 'Are you sure you want to permanently remove this report from your records?',
          proceedLabel: 'Delete Report',
          onConfirm: async () => {
            const res = await apiRequest(`/reports/${id}`, 'DELETE');
            if (res.ok) {
              showToast('Report deleted.', 'info');
              await Promise.all([loadReports(), refreshDashboard()]);
            } else {
              showToast(res.data.message || 'Could not delete report.', 'error');
            }
          }
        });
      });
    });
  }

  $('btn-download-summary-pdf')?.addEventListener('click', () => {
    downloadPdfEndpoint('/reports/summary/pdf', 'GRAVITY_Patient_Health_Summary.pdf');
  });

  // ==========================================
  // 12. DOCTOR CONSULTATION & CARE TEAM
  // ==========================================
  async function loadDoctors() {
    const q = encodeURIComponent($('doctor-search')?.value.trim() || '');
    const res = await apiRequest(`/doctors?q=${q}`);
    if (res.ok) {
      state.doctors = res.data.data || [];
      renderDoctorsGrid();
    }
  }

  $('doctor-search')?.addEventListener('input', loadDoctors);

  $('add-doctor-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type="submit"]');
    const payload = {
      name: $('doc-name')?.value.trim(),
      specialty: $('doc-specialty')?.value,
      clinicOrHospital: $('doc-clinic')?.value.trim(),
      city: $('doc-city')?.value.trim(),
      consultationFee: $('doc-fee')?.value.trim(),
      scheduleNote: $('doc-schedule-note')?.value.trim()
    };

    await withButtonLock(btn, 'Saving...', async () => {
      const res = await apiRequest('/doctors', 'POST', payload);
      if (res.ok) {
        $('add-doctor-form')?.reset();
        showToast(res.data.message || 'Clinician saved.', 'success');
        await loadDoctors();
      } else {
        showToast(res.data.message || 'Could not add clinician.', 'error');
      }
    });
  });

  function renderDoctorsGrid() {
    const grid = $('doctors-grid');
    if (!grid) return;

    if (!state.doctors.length) {
      grid.innerHTML = `
        <div class="col-span-2 text-center py-md">
          <p class="text-muted text-sm mb-sm">No clinicians configured in your care team yet. Add your real physician on the left or submit a direct consultation request.</p>
          <button type="button" id="btn-empty-direct-consult" class="btn btn-outline btn-sm">Request Direct Consultation</button>
        </div>`;
      $('btn-empty-direct-consult')?.addEventListener('click', () => openBookingModal(null));
      return;
    }

    grid.innerHTML = state.doctors
      .map((d) => {
        const initials = (d.name || 'DR')
          .replace(/^Dr\.?\s+/i, '')
          .split(/\s+/)
          .map((n) => n[0])
          .join('')
          .substring(0, 2)
          .toUpperCase();
        return `
        <div class="card glass-panel doctor-card">
          <div class="flex-between mb-sm">
            <div class="doctor-avatar-circle">${escapeHtml(initials)}</div>
            <span class="badge ${d.isClinicVerified ? 'badge-emerald' : 'badge-cyan'}">${d.isClinicVerified ? 'Clinic Verified' : 'Saved Care Team'}</span>
          </div>
          <h4 class="mb-xs">${escapeHtml(d.name)}</h4>
          <p class="text-xs text-cyan mb-xs">${escapeHtml(d.specialty)}${d.clinicOrHospital ? ` &bull; ${escapeHtml(d.clinicOrHospital)}` : ''}</p>
          <p class="text-xs text-muted mb-sm">${escapeHtml(d.city || 'Location unspecified')}${d.consultationFee ? ` | Fee: ${escapeHtml(d.consultationFee)}` : ''}</p>
          <p class="text-xs text-muted mb-sm">${escapeHtml(d.scheduleNote || '')}</p>
          <div class="flex-between gap-xs mt-auto pt-sm card-actions-bar">
            <button type="button" class="btn btn-primary btn-sm btn-book-doctor" data-id="${escapeHtml(d._id)}">Request Consult</button>
            ${
              d.isClinicVerified
                ? ''
                : `<button type="button" class="btn btn-outline btn-xs btn-del-doctor" data-id="${escapeHtml(d._id)}">Remove</button>`
            }
          </div>
        </div>`;
      })
      .join('');

    $$('.btn-book-doctor').forEach((btn) => {
      btn.addEventListener('click', () => {
        const doc = state.doctors.find((item) => item._id === btn.getAttribute('data-id'));
        openBookingModal(doc || null);
      });
    });

    $$('.btn-del-doctor').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        openConfirmModal({
          title: 'Remove Clinician',
          message: 'Remove this clinician contact from your saved care team?',
          proceedLabel: 'Remove',
          onConfirm: async () => {
            const res = await apiRequest(`/doctors/${id}`, 'DELETE');
            if (res.ok) {
              showToast('Clinician removed.', 'info');
              await loadDoctors();
            }
          }
        });
      });
    });
  }

  $('btn-direct-consult')?.addEventListener('click', () => openBookingModal(null));

  function openBookingModal(doctor) {
    state.selectedDoctor = doctor;
    const infoEl = $('modal-doctor-info');
    const directFields = $('direct-doctor-fields');
    if (doctor) {
      directFields?.classList.add('hidden');
      if (infoEl) {
        infoEl.classList.remove('hidden');
        infoEl.innerHTML = `
          <div>
            <h4>${escapeHtml(doctor.name)}</h4>
            <p class="text-xs text-cyan">${escapeHtml(doctor.specialty)}${doctor.clinicOrHospital ? ` &bull; ${escapeHtml(doctor.clinicOrHospital)}` : ''}</p>
          </div>`;
      }
    } else {
      infoEl?.classList.add('hidden');
      directFields?.classList.remove('hidden');
    }

    const tomorrow = new Date(Date.now() + 86400000).toISOString().substring(0, 10);
    if ($('appt-date') && !$('appt-date').value) $('appt-date').value = tomorrow;

    // Populate consent log checkboxes from user's real reports
    const logsList = $('appt-share-logs-list');
    if (logsList) {
      if (!state.reports.length) {
        logsList.innerHTML = '<p class="text-xs text-muted">No saved diagnostic reports available to attach.</p>';
      } else {
        logsList.innerHTML = state.reports
          .slice(0, 10)
          .map(
            (r) => `
          <label class="checkbox-label text-xs">
            <input type="checkbox" class="appt-log-checkbox" value="${escapeHtml(r.id)}">
            <span>${escapeHtml(r.date.slice(0, 10))} &bull; ${escapeHtml(r.title)} (${escapeHtml(r.riskLevel)})</span>
          </label>`
          )
          .join('');
      }
    }

    $('booking-modal')?.classList.add('active');
  }

  $('appt-consent-share')?.addEventListener('change', (e) => {
    $('appt-share-logs-list')?.classList.toggle('hidden', !e.target.checked);
  });

  $('btn-close-modal')?.addEventListener('click', () => $('booking-modal')?.classList.remove('active'));

  $('booking-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type="submit"]');
    const consent = Boolean($('appt-consent-share')?.checked);
    const sharedLogIds = consent
      ? $$('.appt-log-checkbox:checked').map((cb) => cb.value)
      : [];

    const payload = {
      doctorId: state.selectedDoctor?._id || null,
      doctorName: state.selectedDoctor?.name || $('appt-doctor-name')?.value.trim(),
      specialty: state.selectedDoctor?.specialty || $('appt-doctor-specialty')?.value.trim() || 'General Medicine',
      date: $('appt-date')?.value,
      time: $('appt-time')?.value,
      consultationType: $('appt-mode')?.value || 'Teleconsultation',
      reason: $('appt-reason')?.value.trim(),
      shareMedicalHistory: consent,
      sharedLogIds,
      consultationNotes: $('appt-notes')?.value.trim() || ''
    };

    if (!payload.doctorName) {
      showToast('Please enter a clinician name.', 'error');
      return;
    }

    await withButtonLock(btn, 'Submitting...', async () => {
      const res = await apiRequest('/appointments', 'POST', payload);
      if (res.ok) {
        $('booking-modal')?.classList.remove('active');
        $('booking-form')?.reset();
        $('appt-share-logs-list')?.classList.add('hidden');
        showToast(res.data.message || 'Consultation request submitted.', 'success');
        await loadAppointments();
        switchView('appointments');
      } else {
        showToast(res.data.message || 'Failed to submit consultation.', 'error');
      }
    });
  });

  // ==========================================
  // 13. MY CONSULTATIONS VIEW
  // ==========================================
  async function loadAppointments() {
    const res = await apiRequest('/appointments');
    if (res.ok) {
      state.appointments = res.data.data || [];
      updateNavBadges();
      renderAppointmentsView();
    }
  }

  function renderAppointmentsView() {
    const container = $('appointments-list-container');
    if (!container) return;

    if (!state.appointments.length) {
      container.innerHTML =
        '<p class="text-muted text-center py-md">No consultation requests booked yet.</p>';
      return;
    }

    container.innerHTML = state.appointments
      .map((a) => {
        const sharedCount = Array.isArray(a.sharedLogIds) ? a.sharedLogIds.length : 0;
        const statusCls =
          a.status === 'Confirmed'
            ? 'badge-emerald'
            : a.status === 'Completed'
              ? 'badge-cyan'
              : a.status === 'Cancelled'
                ? 'badge-danger'
                : 'badge-warning';
        return `
        <div class="appointment-row">
          <div class="flex-1">
            <h4>${escapeHtml(a.doctorName)} <span class="badge ${statusCls}">${escapeHtml(a.status)}</span></h4>
            <p class="text-xs text-cyan">${escapeHtml(a.specialty)} &bull; ${escapeHtml(a.consultationType || 'Teleconsultation')}</p>
            <p class="text-xs text-muted mt-xs">${escapeHtml(a.date)} at ${escapeHtml(a.time)} &bull; Reason: ${escapeHtml(a.reason)}</p>
            <p class="text-xs text-muted mt-xs">History Shared (Consent): ${a.shareMedicalHistory ? `Yes (${sharedCount} report(s))` : 'No'}</p>
            ${a.consultationNotes ? `<p class="text-xs mt-xs">Notes: ${escapeHtml(a.consultationNotes)}</p>` : ''}
          </div>
          <div class="flex-between gap-xs">
            <button type="button" class="btn btn-outline btn-xs btn-note-appt" data-id="${escapeHtml(a._id)}">Add Note</button>
            <button type="button" class="btn btn-danger btn-xs btn-cancel-appt" data-id="${escapeHtml(a._id)}">Cancel</button>
          </div>
        </div>`;
      })
      .join('');

    $$('.btn-note-appt').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        const appt = state.appointments.find((x) => x._id === id);
        const note = window.prompt('Update consultation notes:', appt?.consultationNotes || '');
        if (note === null) return;
        const res = await apiRequest(`/appointments/${id}`, 'PATCH', { consultationNotes: note });
        if (res.ok) {
          showToast('Consultation notes saved.', 'success');
          await loadAppointments();
        }
      });
    });

    $$('.btn-cancel-appt').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        openConfirmModal({
          title: 'Cancel Consultation',
          message: 'Remove this consultation request from your schedule?',
          proceedLabel: 'Cancel Request',
          onConfirm: async () => {
            const res = await apiRequest(`/appointments/${id}`, 'DELETE');
            if (res.ok) {
              showToast('Consultation cancelled.', 'info');
              await loadAppointments();
            }
          }
        });
      });
    });
  }

  // ==========================================
  // 14. HEALTH REMINDERS VIEW
  // ==========================================
  if ($('rem-due') && !$('rem-due').value) {
    $('rem-due').value = formatDateTimeLocal(new Date(Date.now() + 3600000));
  }

  async function loadReminders() {
    const status = encodeURIComponent($('rem-filter-status')?.value || 'all');
    const category = encodeURIComponent($('rem-filter-category')?.value || 'all');
    const res = await apiRequest(`/reminders?status=${status}&category=${category}`);
    if (res.ok) {
      state.reminders = res.data.data || [];
      updateNavBadges();
      renderRemindersList();
    }
  }

  $('rem-filter-status')?.addEventListener('change', loadReminders);
  $('rem-filter-category')?.addEventListener('change', loadReminders);

  $('reminder-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type="submit"]');
    const payload = {
      category: $('rem-category')?.value,
      title: $('rem-title')?.value.trim(),
      dueAt: $('rem-due')?.value,
      priority: $('rem-priority')?.value,
      recurrence: $('rem-recurrence')?.value,
      notes: $('rem-notes')?.value.trim()
    };

    await withButtonLock(btn, 'Adding...', async () => {
      const res = await apiRequest('/reminders', 'POST', payload);
      if (res.ok) {
        $('reminder-form')?.reset();
        $('rem-due').value = formatDateTimeLocal(new Date(Date.now() + 3600000));
        showToast('Health reminder scheduled.', 'success');
        await Promise.all([loadReminders(), refreshDashboard()]);
      } else {
        showToast(res.data.message || 'Could not create reminder.', 'error');
      }
    });
  });

  function renderRemindersList() {
    const container = $('reminders-list-container');
    if (!container) return;
    if (!state.reminders.length) {
      container.innerHTML =
        '<p class="text-muted text-center py-md">No health reminders match your filter.</p>';
      return;
    }

    container.innerHTML = state.reminders
      .map((r) => {
        const dueStr = new Date(r.dueAt).toLocaleString();
        const isDone = r.status === 'completed';
        return `
        <div class="reminder-row ${isDone ? 'completed' : ''}">
          <div>
            <h4>${escapeHtml(r.title)} <span class="badge badge-purple">${escapeHtml(r.category)}</span></h4>
            <p class="text-xs text-muted">Due: ${escapeHtml(dueStr)} &bull; Priority: ${escapeHtml(r.priority)} &bull; ${escapeHtml(r.recurrence)}</p>
            ${r.notes ? `<p class="text-xs text-cyan mt-xs">${escapeHtml(r.notes)}</p>` : ''}
          </div>
          <div class="flex-between gap-xs">
            ${
              isDone
                ? `<span class="badge badge-emerald">Completed</span>`
                : `<button type="button" class="btn btn-emerald btn-xs btn-rem-done" data-id="${escapeHtml(r._id)}">Complete</button>
                   <button type="button" class="btn btn-outline btn-xs btn-rem-snooze" data-id="${escapeHtml(r._id)}">+1h</button>`
            }
            <button type="button" class="btn btn-danger btn-xs btn-rem-del" data-id="${escapeHtml(r._id)}">Delete</button>
          </div>
        </div>`;
      })
      .join('');

    $$('.btn-rem-done').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const res = await apiRequest(`/reminders/${btn.getAttribute('data-id')}`, 'PATCH', {
          status: 'completed'
        });
        if (res.ok) {
          showToast('Reminder completed.', 'success');
          await Promise.all([loadReminders(), refreshDashboard()]);
        }
      });
    });

    $$('.btn-rem-snooze').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const res = await apiRequest(`/reminders/${btn.getAttribute('data-id')}`, 'PATCH', {
          status: 'snoozed',
          snoozeMinutes: 60
        });
        if (res.ok) {
          showToast('Snoozed reminder by 1 hour.', 'info');
          await loadReminders();
        }
      });
    });

    $$('.btn-rem-del').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        openConfirmModal({
          title: 'Delete Reminder',
          message: 'Delete this health reminder?',
          proceedLabel: 'Delete',
          onConfirm: async () => {
            const res = await apiRequest(`/reminders/${id}`, 'DELETE');
            if (res.ok) {
              showToast('Reminder deleted.', 'info');
              await Promise.all([loadReminders(), refreshDashboard()]);
            }
          }
        });
      });
    });
  }

  // ==========================================
  // 15. PROFILE, SECURITY & EXPORTS
  // ==========================================
  $('profile-edit-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type="submit"]');
    const payload = {
      name: $('prof-input-name')?.value.trim(),
      phone: $('prof-input-phone')?.value.trim(),
      age: $('prof-input-age')?.value,
      biologicalSex: $('prof-input-sex')?.value,
      bloodGroup: $('prof-input-blood')?.value,
      allergies: $('prof-input-allergies')?.value.trim(),
      emergencyContact: $('prof-input-emergency')?.value.trim(),
      chronicConditions: $('prof-input-conditions')?.value.trim(),
      bio: $('prof-input-bio')?.value.trim()
    };

    await withButtonLock(btn, 'Saving...', async () => {
      const res = await apiRequest('/profile', 'PUT', payload);
      if (res.ok && res.data.user) {
        state.user = res.data.user;
        updateUserUI();
        showToast('Clinical profile updated.', 'success');
      } else {
        showToast(res.data.message || 'Profile update failed.', 'error');
      }
    });
  });

  $('password-change-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type="submit"]');
    const currentPassword = $('pwd-current')?.value || '';
    const newPassword = $('pwd-new')?.value || '';
    if (newPassword.length < 8) {
      showToast('New password must be at least 8 characters.', 'error');
      return;
    }

    await withButtonLock(btn, 'Updating...', async () => {
      const res = await apiRequest('/auth/change-password', 'POST', {
        currentPassword,
        newPassword
      });
      if (res.ok && (res.data.cookieAuth || res.data.token)) {
        persistSessionAuth(res.data);
        $('password-change-form')?.reset();
        showToast('Password updated & older sessions revoked.', 'success');
      } else {
        showToast(res.data.message || 'Failed to change password.', 'error');
      }
    });
  });

  $('btn-export-pdf-profile')?.addEventListener('click', () => {
    downloadPdfEndpoint('/reports/summary/pdf', 'GRAVITY_Patient_Health_Summary.pdf');
  });

  $('btn-export-records')?.addEventListener('click', () => {
    const exportData = {
      patient: state.user,
      reports: state.reports,
      appointments: state.appointments,
      reminders: state.reminders,
      exportedAt: new Date().toISOString()
    };
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(exportData, null, 2));
    const a = document.createElement('a');
    a.setAttribute('href', dataStr);
    a.setAttribute(
      'download',
      `GRAVITY_HealthSummary_${(state.user?.name || 'Patient').replace(/\s+/g, '_')}.json`
    );
    document.body.appendChild(a);
    a.click();
    a.remove();
    showToast('JSON Health Summary exported.', 'success');
  });

  // ==========================================
  // 16. INITIALIZATION
  // ==========================================
  (async function startup() {
    await checkBackendHealth();
    if (getToken()) {
      const res = await apiRequest('/auth/me');
      if (res.ok && res.data.user) {
        state.user = res.data.user;
        updateUserUI();
        await bootstrapSession();
        return;
      }
      clearToken();
    } else if (isSameOriginApi()) {
      const res = await apiRequest('/auth/session');
      if (res.ok && res.data.authenticated && res.data.user) {
        state.user = res.data.user;
        updateUserUI();
        await bootstrapSession();
        return;
      }
    }
    $('auth-view')?.classList.add('active');
  })();
})();
