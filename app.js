/* ==========================================
   Self Care - APPLICATION SCRIPT
   Bulletproof Edition: Full null-checks, try/catch guards,
   safe DOM access, localStorage guards, and fallback defaults.
   ========================================== */

(function () {
  'use strict';

  // ========================================
  // SAFE DOM HELPER
  // ========================================
  const $  = (id) => document.getElementById(id);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  // Safely set innerText (no-op if element missing)
  const setText  = (id, val) => { const el = $(id); if (el) el.innerText  = String(val ?? ''); };
  const setHTML  = (id, val) => { const el = $(id); if (el) el.innerHTML  = String(val ?? ''); };
  const addClass = (id, cls) => { const el = $(id); if (el) el.classList.add(cls); };
  const remClass = (id, cls) => { const el = $(id); if (el) el.classList.remove(cls); };

  // ========================================
  // 1. STATE
  // ========================================
  const DEFAULT_USER = {
    name:  'Siva Dhana Sekhar G',
    email: 'sivadhanasekhar20@gmail.com',
    phone: '+91 98765 43210',
    bio:   'Lead Health Researcher'
  };

  const state = {
    user:         { ...DEFAULT_USER },
    woundRuns:    0,
    cardiacRuns:  0,
    imageRuns:    0,
    history:      [],
    appointments: [],
    activeDoctor: null
  };

  // ========================================
  // 2. SAFE LOCALSTORAGE
  // ========================================
  const lsGet = (key, fallback = null) => {
    try {
      const raw = localStorage.getItem(key);
      return raw !== null ? JSON.parse(raw) : fallback;
    } catch { return fallback; }
  };

  const lsSet = (key, val) => {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
  };

  const lsDel = (key) => {
    try { localStorage.removeItem(key); } catch {}
  };

  // ========================================
  // 3. DOCTORS DATABASE
  // ========================================
  const doctorsData = [
    { id: 1, name: 'Dr. Amit Sharma',   specialty: 'Cardiologist',        rating: '4.9', reviews: '124', location: 'Delhi',     fee: 'Rs. 1,200', experience: '15 Yrs', avatar: '', availability: 'Available Today'    },
    { id: 2, name: 'Dr. Priya Nair',    specialty: 'Dermatologist',        rating: '4.8', reviews: '98',  location: 'Mumbai',    fee: 'Rs. 1,000', experience: '10 Yrs', avatar: '', availability: 'Available Tomorrow'  },
    { id: 3, name: 'Dr. Elena Rostova', specialty: 'Wound Care Specialist', rating: '4.9', reviews: '156', location: 'Bengaluru', fee: 'Rs. 1,500', experience: '18 Yrs', avatar: '', availability: 'Available Today'    },
    { id: 4, name: 'Dr. Rajesh Patel',  specialty: 'General Physician',    rating: '4.6', reviews: '210', location: 'Ahmedabad', fee: 'Rs. 800',   experience: '8 Yrs',  avatar: '', availability: 'Available Today'    },
    { id: 5, name: 'Dr. Vikram Seth',   specialty: 'Oncologist',           rating: '4.9', reviews: '87',  location: 'Chennai',   fee: 'Rs. 1,800', experience: '20 Yrs', avatar: '', availability: 'Available Tomorrow'  },
    { id: 6, name: 'Dr. Sanjay Sen',    specialty: 'Cardiologist',         rating: '4.7', reviews: '142', location: 'Kolkata',   fee: 'Rs. 1,100', experience: '12 Yrs', avatar: '', availability: 'In 2 Days'           }
  ];

  // ========================================
  // 4. PRESET CANVAS DRAWERS
  // ========================================
  const mockImagePresets = {
    ulcer: {
      title: 'Diabetic Foot Ulceration', severity: 'Critical (Grade 2)', severityClass: 'badge-danger',
      confidence: '94.2%', etiology: 'Neuropathic / Microvascular', necrosis: '12% estimated',
      erythema: 'Moderate (2.4 cm margin)', bodyArea: 'foot', duration: 12,
      bbox: { top: '35%', left: '38%', width: '30%', height: '35%' },
      recs: ['Perform offloading of the affected lower extremity immediately.',
             'Debride non-viable necrotic tissue to promote healthy bed granulation.',
             'Consult a certified Wound Care Specialist for advanced silver alginate dressing.'],
      draw: (ctx, w, h) => {
        ctx.fillStyle = '#1e293b';
        ctx.beginPath(); ctx.arc(w/2, h/2-20, 50, 0, Math.PI, true);
        ctx.lineTo(w/2-50, h/2+60); ctx.arc(w/2-10, h/2+60, 40, Math.PI, 0, true);
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = 'rgba(244,63,94,0.4)'; ctx.strokeStyle = '#f43f5e'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(w/2-10, h/2+10, 18, 0, Math.PI*2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#0f172a'; ctx.beginPath(); ctx.arc(w/2-12, h/2+8, 6, 0, Math.PI*2); ctx.fill();
      }
    },
    infection: {
      title: 'Surgical Wound Infection', severity: 'High (Erythematous)', severityClass: 'badge-warning',
      confidence: '88.7%', etiology: 'Surgical Site Pathogen (Staph)', necrosis: '2% estimated',
      erythema: 'Severe (4.1 cm margin)', bodyArea: 'torso', duration: 5,
      bbox: { top: '20%', left: '25%', width: '50%', height: '40%' },
      recs: ['Clean wound with antiseptic solution and apply topical mupirocin.',
             'Obtain wound swab/culture to verify bacterial strain sensitivity.',
             'Consult surgeon or primary physician for oral antibiotic therapy course.'],
      draw: (ctx, w, h) => {
        ctx.fillStyle = '#1e293b'; ctx.fillRect(w/2-80, h/2-80, 160, 160);
        ctx.strokeStyle = '#94a3b8'; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.moveTo(w/2, h/2-50); ctx.lineTo(w/2, h/2+50); ctx.stroke();
        ctx.fillStyle = 'rgba(244,63,94,0.3)';
        ctx.beginPath(); ctx.ellipse(w/2, h/2, 25, 45, 0, 0, Math.PI*2); ctx.fill();
        ctx.strokeStyle = '#64748b'; ctx.lineWidth = 2;
        for (let y = h/2-40; y <= h/2+40; y += 20) {
          ctx.beginPath(); ctx.moveTo(w/2-12, y); ctx.lineTo(w/2+12, y); ctx.stroke();
        }
      }
    },
    rash: {
      title: 'Contact Dermatitis', severity: 'Moderate', severityClass: 'badge-warning',
      confidence: '91.4%', etiology: 'Allergen / Chemical Irritation', necrosis: '0% (Non-necrotic)',
      erythema: 'Diffuse rash patches', bodyArea: 'arm', duration: 2,
      bbox: { top: '15%', left: '30%', width: '40%', height: '65%' },
      recs: ['Identify and eliminate contact with potential allergens (soaps, metals).',
             'Apply hydrocortisone cream (1%) twice daily to alleviate pruritus.',
             'Keep skin hydrated with fragrance-free ceramides/moisturizers.'],
      draw: (ctx, w, h) => {
        ctx.fillStyle = '#1e293b'; ctx.fillRect(w/2-35, h/2-90, 70, 180);
        ctx.fillStyle = 'rgba(239,68,68,0.6)';
        [[w/2-10,h/2-40,5],[w/2+12,h/2-25,8],[w/2-8,h/2,6],[w/2+5,h/2+15,7],
         [w/2-15,h/2+35,9],[w/2+10,h/2-5,5],[w/2-4,h/2+55,6]]
          .forEach(([cx,cy,r]) => { ctx.beginPath(); ctx.arc(cx,cy,r,0,Math.PI*2); ctx.fill(); });
      }
    }
  };

  // ========================================
  // 5. LOCALSTORAGE INIT
  // ========================================
  const initState = () => {
    const savedUser = lsGet('gravity_user');
    if (savedUser && savedUser.name) state.user = { ...DEFAULT_USER, ...savedUser };

    const savedHistory = lsGet('gravity_history', []);
    state.history = Array.isArray(savedHistory) ? savedHistory : [];
    if (state.history.length === 0) {
      state.history = [
        { id:'H1', type:'wound',   title:'Wound Dressing Optimization',    desc:'Polymer: Chitosan | Glycerol: 20% | Crosslinker: 1.5%', result:'Tensile: 18.4 MPa | Degradation: 15 Days',      date:'2026-07-16 14:24' },
        { id:'H2', type:'cardiac', title:'Cardiac Fibrosis Assessment',    desc:'CVF: 8.5% | NT-proBNP: 350 pg/mL | Age: 58',           result:'Event Probability: 28% (Moderate Risk)',           date:'2026-07-15 11:10' }
      ];
      lsSet('gravity_history', state.history);
    }

    const savedAppts = lsGet('gravity_appointments', []);
    state.appointments = Array.isArray(savedAppts) ? savedAppts : [];

    state.woundRuns   = state.history.filter(h => h && h.type === 'wound').length;
    state.cardiacRuns = state.history.filter(h => h && h.type === 'cardiac').length;
    state.imageRuns   = state.history.filter(h => h && h.type === 'image-diagnosis').length;
  };
  initState();

  // ========================================
  // 6. TOAST ENGINE
  // ========================================
  const showToast = (message, type = 'info') => {
    try {
      const container = $('toast-container');
      if (!container) return;
      const toast = document.createElement('div');
      toast.className = `toast ${type}`;
      const icons = { success: '[+]', error: '[!]', info: '[i]' };
      toast.innerHTML = `<span>${icons[type] || '[i]'}</span><div>${message}</div>`;
      container.appendChild(toast);
      setTimeout(() => { try { toast.remove(); } catch {} }, 4000);
    } catch (e) { console.warn('Toast error:', e); }
  };

  // ========================================
  // 7. LIVE CLOCK
  // ========================================
  const updateClock = () => {
    try {
      const el = $('live-datetime');
      if (!el) return;
      const now = new Date();
      const pad = n => String(n).padStart(2, '0');
      el.innerText = `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
    } catch {}
  };
  setInterval(updateClock, 1000);
  updateClock();

  // ========================================
  // 8. VIEW ROUTING
  // ========================================
  const viewMeta = {
    dashboard:       { title: 'Dashboard',                subtitle: 'Welcome to Self Care diagnostic portal.' },
    wound:           { title: 'Wound Dressing Optimizer', subtitle: 'Polymeric film formulation optimization tool.' },
    cardiac:         { title: 'Cardiac Fibrosis Assessment', subtitle: 'Cardiovascular biomarker risk assessment.' },
    'image-diagnosis': { title: 'AI Image Diagnosis',    subtitle: 'Computer vision based clinical identification.' },
    doctors:         { title: 'Doctor Consultancy',       subtitle: 'Book specialized medical consults.' },
    profile:         { title: 'Profile & History',        subtitle: 'Configure account and view analysis history.' }
  };

  const switchView = (targetId) => {
    try {
      $$('.content-view').forEach(v => v.classList.remove('active-view'));
      const section = $(`view-${targetId}`);
      if (section) section.classList.add('active-view');

      $$('.nav-item').forEach(n => {
        if (n.getAttribute('data-target') === targetId) n.classList.add('active');
        else n.classList.remove('active');
      });

      const meta = viewMeta[targetId] || {};
      setText('page-title',    meta.title    || '');
      setText('page-subtitle', meta.subtitle || '');

      if (targetId === 'doctors')   { renderDoctors('all'); }
      else if (targetId === 'profile')   { renderHistoryLog(); }
      else if (targetId === 'dashboard') { updateDashboardData(); }
    } catch (e) { console.warn('switchView error:', e); }
  };

  // Nav item clicks
  $$('.nav-item').forEach(item => {
    item.addEventListener('click', e => {
      e.preventDefault();
      switchView(item.getAttribute('data-target') || 'dashboard');
    });
  });

  // Dashboard module cards & quick-nav buttons
  $$('.trigger-view-nav, .module-card').forEach(el => {
    el.addEventListener('click', e => {
      const btn = e.target.closest('[data-target]');
      if (btn) { e.stopPropagation(); switchView(btn.getAttribute('data-target')); }
    });
  });

  // ========================================
  // 9. AUTH SYSTEM
  // ========================================
  const authView = $('auth-view');
  const appView  = $('app-view');

  const showApp = () => {
    if (authView) authView.classList.remove('active');
    if (appView)  appView.classList.add('active');
    updateProfileUI();
    switchView('dashboard');
  };

  const showAuth = () => {
    if (appView)  appView.classList.remove('active');
    if (authView) authView.classList.add('active');
    const sf = $('signin-form'), su = $('signup-form');
    if (sf) sf.classList.add('active');
    if (su) su.classList.remove('active');
  };

  // Toggle between sign in / sign up
  const toggleToSignup = $('toggle-to-signup');
  const toggleToSignin = $('toggle-to-signin');
  if (toggleToSignup) toggleToSignup.addEventListener('click', e => {
    e.preventDefault();
    const sf=$('signin-form'), su=$('signup-form');
    if (sf) sf.classList.remove('active');
    if (su) su.classList.add('active');
  });
  if (toggleToSignin) toggleToSignin.addEventListener('click', e => {
    e.preventDefault();
    const sf=$('signin-form'), su=$('signup-form');
    if (sf) sf.classList.add('active');
    if (su) su.classList.remove('active');
  });

  // Sign In
  const signinForm = $('signin-form');
  if (signinForm) signinForm.addEventListener('submit', e => {
    e.preventDefault();
    try {
      const email = ($('signin-email') || {}).value || '';
      if (email === DEFAULT_USER.email) {
        state.user = { ...DEFAULT_USER };
      } else {
        state.user.name  = (email.split('@')[0] || 'User').toUpperCase();
        state.user.email = email;
      }
      lsSet('gravity_user', state.user);
      showToast('Signed in as ' + state.user.name, 'success');
      showApp();
    } catch (err) { console.error('Sign in error:', err); showToast('Sign in failed', 'error'); }
  });

  // Sign Up
  const signupForm = $('signup-form');
  if (signupForm) signupForm.addEventListener('submit', e => {
    e.preventDefault();
    try {
      const name  = ($('signup-name')     || {}).value || 'New User';
      const email = ($('signup-email')    || {}).value || '';
      const pass  = ($('signup-password') || {}).value || '';
      if (pass.length < 8) { showToast('Password must be at least 8 characters', 'error'); return; }
      state.user = { name, email, phone: '+91 99999 88888', bio: 'Health Member' };
      lsSet('gravity_user', state.user);
      showToast('Account created! Welcome, ' + name, 'success');
      showApp();
    } catch (err) { console.error('Sign up error:', err); showToast('Sign up failed', 'error'); }
  });

  // Sign Out
  const btnSignout = $('btn-signout-trigger');
  if (btnSignout) btnSignout.addEventListener('click', () => {
    showAuth();
    showToast('Signed out successfully', 'info');
  });

  // Update Profile UI everywhere
  const updateProfileUI = () => {
    try {
      const u = state.user || DEFAULT_USER;
      const name  = u.name  || 'User';
      const email = u.email || '';
      const initial = name.charAt(0).toUpperCase() || 'U';

      setText('sidebar-user-name',  name);
      setText('sidebar-user-email', email);
      setText('welcome-username',   name.split(' ')[0] || name);
      setText('user-avatar-char',   initial);

      const pName  = $('profile-name');
      const pEmail = $('profile-email');
      const pPhone = $('profile-phone');
      const pBio   = $('profile-bio');
      if (pName)  pName.value  = name;
      if (pEmail) pEmail.value = email;
      if (pPhone) pPhone.value = u.phone || '';
      if (pBio)   pBio.value   = u.bio   || '';
    } catch (e) { console.warn('updateProfileUI error:', e); }
  };
  updateProfileUI();

  // Edit Profile
  const profileEditForm = $('profile-edit-form');
  if (profileEditForm) profileEditForm.addEventListener('submit', e => {
    e.preventDefault();
    try {
      state.user.name  = ($('profile-name')  || {}).value || state.user.name;
      state.user.phone = ($('profile-phone') || {}).value || '';
      state.user.bio   = ($('profile-bio')   || {}).value || '';
      lsSet('gravity_user', state.user);
      updateProfileUI();
      showToast('Profile updated successfully', 'success');
    } catch (err) { console.error('Profile update error:', err); showToast('Update failed', 'error'); }
  });

  // ========================================
  // 10. ADD HISTORY HELPER
  // ========================================
  const addHistoryItem = (type, title, desc, result) => {
    try {
      const now = new Date();
      const pad = n => String(n).padStart(2, '0');
      const dateStr = `${now.getFullYear()}-${pad(now.getMonth()+1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
      const log = { id: 'H' + Date.now(), type: type||'', title: title||'', desc: desc||'', result: result||'', date: dateStr };
      state.history.unshift(log);
      lsSet('gravity_history', state.history);
    } catch (e) { console.warn('addHistoryItem error:', e); }
  };

  // ========================================
  // 11. WOUND DRESSING MODULE
  // ========================================
  const bindSlider = (sliderId, displayId, suffix) => {
    const slider = $(sliderId), display = $(displayId);
    if (!slider || !display) return;
    const update = () => { display.innerText = slider.value + (suffix || ''); };
    slider.addEventListener('input', update);
    update();
  };

  bindSlider('wound-plasticizer',  'wound-plasticizer-val',  '%');
  bindSlider('wound-crosslinker',  'wound-crosslinker-val',  '%');
  bindSlider('wound-drug',         'wound-drug-val',         '%');

  const woundForm = $('wound-form');
  if (woundForm) woundForm.addEventListener('submit', e => {
    e.preventDefault();
    try {
      const polymer     = ($('wound-polymer')     || {}).value || 'chitosan';
      const plasticizer = parseFloat(($('wound-plasticizer') || {}).value || 20);
      const crosslinker = parseFloat(($('wound-crosslinker') || {}).value || 1.5);
      const drug        = parseFloat(($('wound-drug')        || {}).value || 2);

      const bases = {
        chitosan: { strength:22, elongation:15, wvtr:1800, degradation:7 },
        alginate:  { strength:14, elongation:25, wvtr:2600, degradation:4 },
        cellulose: { strength:32, elongation:8,  wvtr:1400, degradation:20},
        gelatin:   { strength:18, elongation:12, wvtr:2000, degradation:3 }
      };
      const base = bases[polymer] || bases.chitosan;
      const pR   = plasticizer / 50.0;
      const cR   = crosslinker / 5.0;
      const vary = () => 0.97 + Math.random() * 0.06;

      const strength   = (base.strength   * (1 - pR*0.7) * (1 + cR*1.5) * vary()).toFixed(1);
      const elongation = Math.round(base.elongation * (1 + pR*5.0) * (1 - cR*0.6) * vary());
      const wvtr       = Math.round(base.wvtr       * (1 + pR*0.3) * (1 - cR*0.4) * vary());
      const degradation= Math.round(base.degradation * (1 + cR*4.0) * vary());
      const antibac    = drug === 0 ? '0.0' : (5.0 + drug * 1.9 * vary()).toFixed(1);

      // KPI fields
      setHTML('res-wound-strength',   `${strength} <span class="kpi-unit">MPa</span>`);
      setHTML('res-wound-elongation', `${elongation} <span class="kpi-unit">%</span>`);
      setHTML('res-wound-wvtr',       `${wvtr} <span class="kpi-unit">g/m/d</span>`);
      setHTML('res-wound-antibac',    `${antibac} <span class="kpi-unit">mm</span>`);
      setText('res-wound-degradation', degradation);

      setText('res-wound-strength-desc',   parseFloat(strength)   > 20 ? 'High load-bearing resilience'    : parseFloat(strength)   > 10 ? 'Standard wound compliance'     : 'Fragile mechanical structure');
      setText('res-wound-elongation-desc', elongation > 80  ? 'Highly elastic film'              : elongation > 30  ? 'Medium elasticity profile'          : 'Brittle film (rigid structure)');
      setText('res-wound-wvtr-desc',       wvtr       > 2500? 'Highly breathable (high fluid loss)': wvtr > 1500? 'Ideal moist recovery barrier'        : 'Occlusive (dense dressing)');
      setText('res-wound-antibac-desc',    parseFloat(antibac)>15 ? 'Excellent microbial zone'          : parseFloat(antibac)>5   ? 'Standard antibacterial retardant'  : 'No bioactive resistance');

      // Circular gauge
      const degCircle = $('res-wound-deg-circle');
      if (degCircle) {
        const offset = 251.2 - (251.2 * Math.min(degradation / 80, 1));
        degCircle.style.strokeDashoffset = offset;
      }

      // Radar SVG
      const radar = $('res-wound-radar');
      if (radar) {
        const ns = Math.min((parseFloat(strength) / 40) * 100, 100);
        const ne = Math.min((elongation / 150) * 100, 100);
        const nw = Math.min((wvtr / 3500) * 100, 100);
        const na = Math.min((parseFloat(antibac) / 25) * 100, 100);
        radar.setAttribute('points',
          `${100},${100-(ns*0.8)} ${100+(ne*0.8)},100 ${100},${100+(nw*0.8)} ${100-(na*0.8)},100`);
      }

      // Recommendation
      let rec = 'Balanced standard film suitable for general purpose biocompatible wound linings.';
      if (parseFloat(strength) > 22 && wvtr < 1800) rec = 'High-durability occlusive barrier. Ideal for dry surgical incisions.';
      else if (elongation > 60 && wvtr > 2200)      rec = 'Flexible absorbent matrix. Ideal for pressure ulcers and exudating burns.';
      else if (parseFloat(antibac) > 12)             rec = 'Active curcumin additive produces antibacterial zones. Recommended for infected wounds.';
      setText('res-wound-recommendation', rec);

      // Show results
      addClass('wound-placeholder', 'hidden');
      remClass('wound-result',      'hidden');

      state.woundRuns++;
      addHistoryItem('wound', 'Wound Dressing Optimization',
        `Polymer: ${polymer.toUpperCase()} | Plasticizer: ${plasticizer}% | Crosslinker: ${crosslinker}%`,
        `Tensile: ${strength} MPa | Antibac: ${antibac} mm | Degradation: ${degradation} Days`);
      showToast('AI Simulation completed', 'success');
    } catch (err) { console.error('Wound form error:', err); showToast('Simulation failed. Please check inputs.', 'error'); }
  });

  // ========================================
  // 12. CARDIAC FIBROSIS MODULE
  // ========================================
  const bindSliderCustom = (sliderId, displayId, formatter) => {
    const slider = $(sliderId), display = $(displayId);
    if (!slider || !display) return;
    const update = () => { display.innerText = formatter(slider.value); };
    slider.addEventListener('input', update);
    update();
  };

  bindSliderCustom('card-cvf',      'card-cvf-val',      v => `${v}%`);
  bindSliderCustom('card-ntprobnp', 'card-ntprobnp-val', v => `${v} pg/mL`);
  bindSliderCustom('card-gal3',     'card-gal3-val',     v => `${v}`);
  bindSliderCustom('card-lge',      'card-lge-val',      v => v == -1 ? 'No MRI' : `${v}%`);

  const cardiacForm = $('cardiac-form');
  if (cardiacForm) cardiacForm.addEventListener('submit', e => {
    e.preventDefault();
    try {
      const cvf      = parseFloat(($('card-cvf')      || {}).value || 8.5);
      const ntprobnp = parseFloat(($('card-ntprobnp') || {}).value || 350);
      const gal3     = parseFloat(($('card-gal3')     || {}).value || 12.5);
      const age      = parseInt  (($('card-age')      || {}).value || 58);
      const sbp      = parseInt  (($('card-sbp')      || {}).value || 135);
      const dbp      = parseInt  (($('card-dbp')      || {}).value || 85);
      const lge      = parseInt  (($('card-lge')      || {}).value || -1);

      let score = 0;
      score += (cvf / 30) * 40;
      score += (ntprobnp / 5000) * 20;
      score += (gal3 / 50) * 15;
      score += ((age - 20) / 80) * 10;
      if (sbp > 140 || dbp > 90) score += 10;
      if (lge !== -1) score += (lge / 40) * 20;
      const scoreVal = Math.max(5, Math.min(98, Math.round(score + (Math.random()*8 - 4))));

      let riskLevel = 'Low Risk', riskClass = 'badge-success', metaDesc = '';
      if      (scoreVal < 18) { riskLevel='Low Risk';      riskClass='badge-success'; metaDesc='Normal collagen fractions. Annual cardiovascular screening recommended.'; }
      else if (scoreVal < 45) { riskLevel='Moderate Risk'; riskClass='badge-warning'; metaDesc='Mild to moderate myocardial tissue remodeling. Recommend ACE inhibitors and follow-up scheduling.'; }
      else                    { riskLevel='High Risk';     riskClass='badge-danger';  metaDesc='CRITICAL. Severe fibrotic remodeling detected. Immediate cardiac consult and echocardiography required.'; }

      setText('res-cardiac-probability', `${scoreVal}%`);
      setText('res-cardiac-level',       riskLevel);
      setText('res-cardiac-meta-desc',   metaDesc);
      const lvlEl = $('res-cardiac-level');
      if (lvlEl) lvlEl.className = `risk-level-tag badge ${riskClass}`;

      // Risk circle
      const circle = $('res-cardiac-risk-circle');
      if (circle) circle.style.strokeDashoffset = 263.8 - (263.8 * (scoreVal/100));

      // Survival curve
      const dropRate = scoreVal / 100;
      const mapY = pct => 130 - ((pct / 100) * 110);
      const h0 = mapY(100);
      const h1 = mapY(Math.round(100 - dropRate*12));
      const h2 = mapY(Math.round(100 - dropRate*12 - dropRate*18));
      const h3 = mapY(Math.round(100 - dropRate*12 - dropRate*18 - dropRate*25));
      const h5 = mapY(Math.max(10, Math.round(100 - dropRate*12 - dropRate*18 - dropRate*25 - dropRate*35)));
      const pathD = `M 40 ${h0} L 125 ${h1} L 210 ${h2} L 295 ${h3} L 380 ${h5}`;
      const curve = $('res-cardiac-curve'), area = $('res-cardiac-curve-area');
      if (curve) curve.setAttribute('d', pathD);
      if (area)  area.setAttribute('d',  `${pathD} L 380 130 L 40 130 Z`);

      // Waterfall
      const waterfall = $('res-cardiac-waterfall');
      if (waterfall) {
        let factors = [
          { name:'Collagen Volume (CVF)',  val: Math.round(cvf * 1.8) },
          { name:'NT-proBNP Serum',        val: Math.round((ntprobnp/5000)*45) },
          { name:'Galectin-3 level',       val: Math.round((gal3/50)*35) },
          { name:'Patient Age factor',     val: Math.round(((age-20)/80)*20) }
        ];
        if (lge !== -1) factors.push({ name:'LGE-CMR Scar volume', val: Math.round(lge*2.2) });
        factors.sort((a,b) => b.val - a.val);
        waterfall.innerHTML = '';
        factors.forEach(f => {
          const row = document.createElement('div');
          row.className = 'factor-bar-row';
          row.innerHTML = `
            <span class="factor-name" title="${f.name}">${f.name}</span>
            <div class="factor-bar-outer"><div class="factor-bar-inner" style="width:${Math.min(100,Math.max(5,f.val))}%"></div></div>
            <span class="factor-val">+${f.val}%</span>`;
          waterfall.appendChild(row);
        });
      }

      addClass('cardiac-placeholder', 'hidden');
      remClass('cardiac-result', 'hidden');

      state.cardiacRuns++;
      addHistoryItem('cardiac', 'Cardiac Fibrosis Assessment',
        `CVF: ${cvf}% | NT-proBNP: ${ntprobnp} pg/mL | Age: ${age}`,
        `Event Probability: ${scoreVal}% (${riskLevel})`);
      showToast('Cardiac Risk evaluation completed', 'success');
    } catch (err) { console.error('Cardiac form error:', err); showToast('Evaluation failed. Check inputs.', 'error'); }
  });

  // ========================================
  // 13. AI IMAGE DIAGNOSIS MODULE
  // ========================================
  const imgDropZone      = $('img-drop-zone');
  const imgUploadInput   = $('img-upload-input');
  const dropPlaceholder  = $('drop-zone-placeholder');
  const imgPreviewCont   = $('img-preview-container');
  const imgPreview       = $('img-uploaded-preview');
  const scannerGrid      = $('scanner-grid');
  const btnRunDiagnosis  = $('btn-run-diagnosis');

  const setImagePreview = (src) => {
    try {
      if (imgPreview)      imgPreview.src = src;
      if (dropPlaceholder) dropPlaceholder.classList.add('hidden');
      if (imgPreviewCont)  imgPreviewCont.classList.remove('hidden');
      if (btnRunDiagnosis) btnRunDiagnosis.disabled = false;
    } catch (e) { console.warn('setImagePreview error:', e); }
  };

  const loadFileAsDataURL = (file) => {
    if (!file || !file.type.startsWith('image/')) {
      showToast('Please upload a valid image file.', 'error'); return;
    }
    const reader = new FileReader();
    reader.onerror = () => showToast('Failed to read file.', 'error');
    reader.onload  = (ev) => {
      if (btnRunDiagnosis) btnRunDiagnosis.removeAttribute('data-active-preset');
      setImagePreview(ev.target.result);
      showToast('Image uploaded successfully', 'info');
    };
    reader.readAsDataURL(file);
  };

  // Drag-and-drop
  if (imgDropZone) {
    ['dragenter','dragover'].forEach(ev => {
      imgDropZone.addEventListener(ev, e => { e.preventDefault(); e.stopPropagation(); imgDropZone.style.borderColor='var(--color-violet)'; });
    });
    ['dragleave','dragend'].forEach(ev => {
      imgDropZone.addEventListener(ev, e => { e.preventDefault(); imgDropZone.style.borderColor=''; });
    });
    imgDropZone.addEventListener('drop', e => {
      e.preventDefault(); e.stopPropagation(); imgDropZone.style.borderColor='';
      const files = e.dataTransfer && e.dataTransfer.files;
      if (files && files[0]) loadFileAsDataURL(files[0]);
    });
    imgDropZone.addEventListener('click', () => { if (imgUploadInput) imgUploadInput.click(); });
  }

  if (imgUploadInput) {
    imgUploadInput.addEventListener('change', () => {
      if (imgUploadInput.files && imgUploadInput.files[0]) loadFileAsDataURL(imgUploadInput.files[0]);
      imgUploadInput.value = ''; // reset so same file can be selected again
    });
  }

  // Duration slider
  bindSliderCustom('img-duration', 'img-duration-val', v => `${v} Days`);

  // Quick-test presets
  $$('.btn-preset').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      try {
        const type = btn.getAttribute('data-preset');
        const preset = mockImagePresets[type];
        if (!preset) return;

        const canvas = document.createElement('canvas');
        canvas.width = 300; canvas.height = 300;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = '#111827'; ctx.fillRect(0,0,300,300);
        preset.draw(ctx, 300, 300);

        setImagePreview(canvas.toDataURL('image/png'));

        const ba = $('img-body-area'), dur = $('img-duration'), durVal = $('img-duration-val');
        if (ba)     ba.value = preset.bodyArea;
        if (dur)    dur.value = preset.duration;
        if (durVal) durVal.innerText = `${preset.duration} Days`;
        if (btnRunDiagnosis) btnRunDiagnosis.setAttribute('data-active-preset', type);
        showToast(`Loaded: ${preset.title}`, 'info');
      } catch (err) { console.warn('Preset load error:', err); }
    });
  });

  // Pixel analyzer
  const runPixelAnalysis = (imgEl) => {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 100; canvas.height = 100;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(imgEl, 0, 0, 100, 100);
      const data = ctx.getImageData(0, 0, 100, 100).data;

      let red=0, necrotic=0, exudate=0, skin=0;
      let minX=100,maxX=0,minY=100,maxY=0, hasLesion=false;

      const track = (x,y) => { hasLesion=true; if(x<minX)minX=x; if(x>maxX)maxX=x; if(y<minY)minY=y; if(y>maxY)maxY=y; };

      for (let y=0; y<100; y++) {
        for (let x=0; x<100; x++) {
          const i=(y*100+x)*4, r=data[i], g=data[i+1], b=data[i+2];
          if      (r<55 && g<55 && b<55)                                                  { necrotic++; track(x,y); }
          else if (r>110 && g>110 && b<90 && Math.abs(r-g)<45)                            { exudate++;  track(x,y); }
          else if (r>130 && g<110 && b<110 && (r/(g+1))>1.3 && (r/(b+1))>1.3)           { red++;      track(x,y); }
          else if (r>90  && g>60  && b>40  && r>g && g>b)                                 { skin++; }
        }
      }

      const T=10000;
      const rP=red/T*100, nP=necrotic/T*100, eP=exudate/T*100, sP=skin/T*100;
      const rc = (b) => (b + Math.random()*4).toFixed(1) + '%';
      const calcBbox = () => {
        if (!hasLesion) return { top:'25%', left:'25%', width:'50%', height:'50%' };
        const pad=4;
        return { top:`${Math.max(0,minY-pad)}%`, left:`${Math.max(0,minX-pad)}%`, width:`${Math.min(100,maxX+pad)-Math.max(0,minX-pad)}%`, height:`${Math.min(100,maxY+pad)-Math.max(0,minY-pad)}%` };
      };

      if (nP > 2.5) return {
        title:'Necrotic Ulcerative Lesion', severity:'Critical (Grade 3)', severityClass:'badge-danger',
        confidence:rc(88), etiology:'Ischemic Necrosis / Stage III Pressure Injury',
        necrosis:`${Math.min(95,Math.round(nP*2.8))}% estimated`,
        erythema: rP>2 ? 'Moderate peripheral erythema' : 'Mild peripheral erythema',
        recs:['Obtain immediate surgical referral for debridement evaluation.','Initiate pressure offloading for affected region.','Apply silver alginate dressing and monitor for systemic sepsis.'],
        bbox:calcBbox()
      };
      if (eP > 2.5) return {
        title:'Purulent Exudating Wound', severity:'High (Infected)', severityClass:'badge-warning',
        confidence:rc(85), etiology:'Bacterial Colonization / Biofilm Layer',
        necrosis:'None detected', erythema:`Surrounding erythema (~${(rP>4?3.2:1.5)} cm margin)`,
        recs:['Irrigate wound with sterile saline or prontosan.','Apply polyurethane foam or calcium alginate dressing.','Culture wound swab if purulence increases.'],
        bbox:calcBbox()
      };
      if (rP > 4.5) return {
        title:'Erythematous Site Infection', severity:'High (Erythema)', severityClass:'badge-warning',
        confidence:rc(89), etiology:'Acute Dermatological Inflammation / Cellulitis',
        necrosis:'0%', erythema:`Severe diffuse erythema (~${(rP*0.35).toFixed(1)} cm)`,
        recs:['Outline redness margin with surgical pen to monitor spread.','Cleanse with mild soap/water; apply topical antibiotics.','Consult physician for oral antibiotic therapy evaluation.'],
        bbox:calcBbox()
      };
      if (sP > 18) return {
        title:'Healthy Healing Dermis', severity:'Normal (Healing)', severityClass:'badge-success',
        confidence:rc(93), etiology:'Physiological granulation & re-epithelialization',
        necrosis:'0%', erythema:'None detected',
        recs:['Maintain clean dry dressing to protect from friction.','No clinical interventions required.','Healthy epithelial margins are closing normally.'],
        bbox:{ top:'30%', left:'30%', width:'40%', height:'40%' }
      };
      return {
        title:'Non-Clinical Object Detected', severity:'Unrecognized Scan', severityClass:'badge-secondary',
        confidence:rc(42), etiology:'Insufficient skin/wound color signatures',
        necrosis:'Indeterminate', erythema:'N/A',
        recs:['Upload a close-up, well-lit photo of the patient skin area.','Avoid shadows, reflections, or clothing in frame.','Use one of the Quick Test Presets for demonstration.'],
        bbox:{ top:'15%', left:'15%', width:'70%', height:'70%' }
      };
    } catch (err) {
      console.warn('Pixel analysis error:', err);
      return {
        title:'Analysis Error', severity:'Unknown', severityClass:'badge-secondary',
        confidence:'N/A', etiology:'Internal processing error',
        necrosis:'N/A', erythema:'N/A',
        recs:['Try uploading a different image.','Use one of the Quick Test Presets.'],
        bbox:{ top:'25%', left:'25%', width:'50%', height:'50%' }
      };
    }
  };

  if (btnRunDiagnosis) {
    btnRunDiagnosis.addEventListener('click', () => {
      try {
        const bodyArea = ($('img-body-area') || {}).value;
        if (!bodyArea) { showToast('Please select the body area first', 'error'); return; }
        if (!imgPreview || !imgPreview.src || imgPreview.src === window.location.href) {
          showToast('Please upload an image first', 'error'); return;
        }

        btnRunDiagnosis.disabled = true;
        if (scannerGrid) scannerGrid.classList.add('active');
        showToast('Running computer vision segmentation model...', 'info');

        setTimeout(() => {
          try {
            if (scannerGrid) scannerGrid.classList.remove('active');
            btnRunDiagnosis.disabled = false;

            addClass('image-placeholder', 'hidden');
            remClass('image-result', 'hidden');

            const resDiagnosed = $('res-img-diagnosed');
            if (resDiagnosed) resDiagnosed.src = imgPreview.src;

            // Preset override or real pixel analysis
            const presetKey = btnRunDiagnosis.getAttribute('data-active-preset');
            const dx = (presetKey && mockImagePresets[presetKey]) ? mockImagePresets[presetKey] : runPixelAnalysis(imgPreview);

            const bbox = $('res-img-bbox');
            if (bbox) {
              bbox.style.top    = dx.bbox.top;
              bbox.style.left   = dx.bbox.left;
              bbox.style.width  = dx.bbox.width;
              bbox.style.height = dx.bbox.height;
            }
            setText('res-img-bbox-lbl',   `${dx.title.split(' ')[0]}: ${dx.confidence}`);
            setText('res-img-severity',    dx.severity);
            setText('res-img-condition',   dx.title);
            setText('res-img-confidence',  dx.confidence);
            setText('res-img-etiology',    dx.etiology);
            setText('res-img-necrosis',    dx.necrosis);
            setText('res-img-erythema',    dx.erythema);
            const sevEl = $('res-img-severity');
            if (sevEl) sevEl.className = `badge ${dx.severityClass}`;

            const recsList = $('res-img-recs-list');
            if (recsList) {
              recsList.innerHTML = '';
              (dx.recs || []).forEach(rec => {
                const li = document.createElement('li'); li.innerText = rec; recsList.appendChild(li);
              });
            }

            state.imageRuns++;
            addHistoryItem('image-diagnosis', 'AI Image Diagnosis',
              `Region: ${bodyArea.toUpperCase()} | Image Analyzed`,
              `Condition: ${dx.title} (${dx.confidence} Confidence)`);
            showToast('Image diagnosis completed', 'success');
          } catch (err) { console.error('Diagnosis render error:', err); showToast('Diagnosis failed internally.', 'error'); btnRunDiagnosis.disabled=false; if(scannerGrid)scannerGrid.classList.remove('active'); }
        }, 2500);
      } catch (err) { console.error('Run diagnosis error:', err); showToast('Diagnosis failed.', 'error'); btnRunDiagnosis.disabled=false; }
    });
  }

  // ========================================
  // 14. DOCTOR CONSULTANCY MODULE
  // ========================================
  const renderDoctors = (filter = 'all') => {
    try {
      const container = $('doctors-list-container');
      if (!container) return;
      const docs = filter === 'all' ? doctorsData : doctorsData.filter(d => d.specialty === filter);
      if (!docs.length) { container.innerHTML = '<div class="timeline-empty-message">No specialists found.</div>'; return; }

      container.innerHTML = '';
      docs.forEach(doc => {
        const card = document.createElement('div');
        card.className = 'doctor-card glass-panel';
        card.setAttribute('data-specialty', doc.specialty);
        const initial = doc.name.replace('Dr. ', '').charAt(0);
        card.innerHTML = `
          <div class="card-glow-border"></div>
          <div class="doc-avatar-img">${doc.avatar || initial}</div>
          <h3 class="doc-name">${doc.name}</h3>
          <span class="doc-spec">${doc.specialty}</span>
          <div class="doc-meta-row">
            <div class="doc-meta-item"><svg class="btn-icon star-color"><use href="#icon-star"></use></svg><span>${doc.rating} (${doc.reviews})</span></div>
            <div class="doc-meta-item"><svg class="btn-icon"><use href="#icon-location"></use></svg><span>${doc.location}</span></div>
            <div class="doc-meta-item"><span>Exp: ${doc.experience}</span></div>
          </div>
          <div class="doc-pricing-row">
            <span class="fee-title">Consultation Fee</span>
            <span class="fee-val">${doc.fee}</span>
          </div>
          <button class="btn btn-outline btn-block btn-sm btn-book" data-doc-id="${doc.id}">Book Consultation</button>`;
        container.appendChild(card);
      });

      $$('.btn-book').forEach(btn => {
        btn.addEventListener('click', () => {
          const id = parseInt(btn.getAttribute('data-doc-id'));
          openBookingModal(id);
        });
      });
    } catch (e) { console.warn('renderDoctors error:', e); }
  };

  $$('.btn-filter').forEach(btn => {
    btn.addEventListener('click', () => {
      $$('.btn-filter').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      renderDoctors(btn.getAttribute('data-specialty') || 'all');
    });
  });

  const openBookingModal = (docId) => {
    try {
      const doc = doctorsData.find(d => d.id === docId);
      if (!doc) return;
      state.activeDoctor = doc;
      setText('modal-doc-name',    doc.name);
      setText('modal-doc-specialty', `${doc.specialty} slot booking`);
      setText('modal-doc-details', `${doc.specialty} - ${doc.location} - ${doc.fee}`);
      const today = new Date().toISOString().split('T')[0];
      const bd = $('booking-date');
      if (bd) { bd.setAttribute('min', today); bd.value = today; }
      const modal = $('booking-modal');
      if (modal) modal.classList.add('active');
    } catch (e) { console.warn('openBookingModal error:', e); }
  };

  const closeModal = () => { const m = $('booking-modal'); if (m) m.classList.remove('active'); };
  const btnCloseModal  = $('btn-close-modal');
  if (btnCloseModal) btnCloseModal.addEventListener('click', closeModal);
  const bookingModal = $('booking-modal');
  if (bookingModal) bookingModal.addEventListener('click', e => { if (e.target === bookingModal) closeModal(); });

  const bookingForm = $('booking-confirm-form');
  if (bookingForm) bookingForm.addEventListener('submit', e => {
    e.preventDefault();
    try {
      const doc  = state.activeDoctor;
      if (!doc)  { showToast('No doctor selected.', 'error'); return; }
      const date = ($('booking-date') || {}).value;
      const slotInput = document.querySelector('input[name="booking-slot"]:checked');
      if (!date)      { showToast('Please select a date.', 'error'); return; }
      if (!slotInput) { showToast('Please select a time slot.', 'error'); return; }
      const slot = slotInput.value;

      state.appointments.push({ id:'A'+Date.now(), docName:doc.name, specialty:doc.specialty, location:doc.location, fee:doc.fee, date, time:slot });
      lsSet('gravity_appointments', state.appointments);
      closeModal();
      addHistoryItem('doctors', 'Consultation Booked', `${doc.specialty} | ${doc.name}`, `Date: ${date} at ${slot.split(' ')[0]}`);
      showToast(`Appointment confirmed with ${doc.name}!`, 'success');
      switchView('profile');
    } catch (err) { console.error('Booking form error:', err); showToast('Booking failed.', 'error'); }
  });

  // ========================================
  // 15. PROFILE & HISTORY MODULE
  // ========================================
  const renderHistoryLog = () => {
    try {
      const container = $('history-log-items');
      if (!container) return;
      const query = (($('history-search') || {}).value || '').toLowerCase();

      const matchH = item => item && (
        (item.title  || '').toLowerCase().includes(query) ||
        (item.desc   || '').toLowerCase().includes(query) ||
        (item.result || '').toLowerCase().includes(query)
      );
      const matchA = appt => appt && (
        (appt.docName   || '').toLowerCase().includes(query) ||
        (appt.specialty || '').toLowerCase().includes(query)
      );

      const filtH = state.history.filter(matchH);
      const filtA = state.appointments.filter(matchA);

      if (!filtH.length && !filtA.length) {
        container.innerHTML = '<div class="timeline-empty-message">No records match your search.</div>';
        return;
      }

      container.innerHTML = '';

      filtA.forEach(appt => {
        const card = document.createElement('div');
        card.className = 'history-log-card doctors';
        card.innerHTML = `
          <div class="log-meta-left">
            <div class="log-badge-icon">Doc</div>
            <div class="log-details">
              <span class="log-title">Appointment: ${appt.docName || ''}</span>
              <span class="log-desc">${appt.specialty || ''} booked for ${appt.date || ''} (${(appt.time||'').split(' ')[0]})</span>
            </div>
          </div>
          <div class="log-meta-right">
            <span class="badge badge-success">Booked</span>
            <span class="log-date">${appt.date || ''}</span>
          </div>`;
        container.appendChild(card);
      });

      filtH.forEach(item => {
        const icons = { wound:'Wnd', cardiac:'Crd', 'image-diagnosis':'Img', doctors:'Doc' };
        const card = document.createElement('div');
        card.className = `history-log-card ${item.type || ''}`;
        card.innerHTML = `
          <div class="log-meta-left">
            <div class="log-badge-icon">${icons[item.type] || 'Log'}</div>
            <div class="log-details">
              <span class="log-title">${item.title || ''}</span>
              <span class="log-desc">${item.desc || ''} | <span class="cyan-text">${item.result || ''}</span></span>
            </div>
          </div>
          <div class="log-meta-right">
            <span class="badge badge-secondary">Calculated</span>
            <span class="log-date">${item.date || ''}</span>
          </div>`;
        container.appendChild(card);
      });
    } catch (e) { console.warn('renderHistoryLog error:', e); }
  };

  const historySearch = $('history-search');
  if (historySearch) historySearch.addEventListener('input', renderHistoryLog);

  const btnClearHistory = $('btn-clear-history');
  if (btnClearHistory) btnClearHistory.addEventListener('click', () => {
    if (!confirm('Clear all history and appointments?')) return;
    state.history = []; state.appointments = [];
    state.woundRuns = 0; state.cardiacRuns = 0; state.imageRuns = 0;
    lsDel('gravity_history'); lsDel('gravity_appointments');
    renderHistoryLog();
    showToast('All history cleared', 'info');
  });

  // ========================================
  // 16. DASHBOARD DATA SYNC
  // ========================================
  const updateDashboardData = () => {
    try {
      setText('dash-wound-count',    state.woundRuns);
      setText('dash-cardiac-count',  state.cardiacRuns);
      setText('dash-image-count',    state.imageRuns);
      setText('dash-booking-count',  state.appointments.length);
      setText('stat-total-runs',     state.woundRuns + state.cardiacRuns + state.imageRuns);
      setText('stat-active-consults',state.appointments.length);

      const log = $('dashboard-activity-log');
      if (!log) return;
      const allItems = [
        ...state.appointments.map(a => ({ type:'doctors', title:'Consultation Booked', desc:`With ${a.docName||''} (${a.specialty||''})`, date:a.date||'' })),
        ...state.history
      ];

      if (!allItems.length) {
        log.innerHTML = '<div class="timeline-empty-message">No recent analyses. Get started above!</div>';
        return;
      }

      log.innerHTML = '';
      allItems.slice(0, 4).forEach(item => {
        const icons = { wound:'Wnd', cardiac:'Crd', 'image-diagnosis':'Img', doctors:'Doc' };
        const el = document.createElement('div');
        el.className = `timeline-item ${item.type || ''}`;
        el.innerHTML = `
          <div class="timeline-marker">${icons[item.type] || 'Log'}</div>
          <div class="timeline-content">
            <div class="timeline-item-header">
              <span class="timeline-title">${item.title || ''}</span>
              <span class="timeline-time">${(item.date||'').split(' ')[1] || item.date || ''}</span>
            </div>
            <p class="timeline-desc">${item.desc || ''}</p>
          </div>`;
        log.appendChild(el);
      });
    } catch (e) { console.warn('updateDashboardData error:', e); }
  };
  updateDashboardData();

  // ========================================
  // 17. GLOBAL ERROR BOUNDARY
  // ========================================
  window.addEventListener('error', (e) => {
    console.error('Global error caught:', e.message, e.filename, e.lineno);
    // Silently prevent any unhandled errors from crashing the app
    e.preventDefault();
  });

  window.addEventListener('unhandledrejection', (e) => {
    console.warn('Unhandled promise rejection:', e.reason);
    e.preventDefault();
  });

})();


