/* ==========================================================================
   GRAVITY AI Healthcare — Runtime Frontend & Deployment Configuration
   ========================================================================== */

(function initGravityConfig(global) {
  'use strict';

  const STORAGE_KEY = 'gravity_api_base';

  function sanitizeApiUrl(raw) {
    if (!raw || typeof raw !== 'string') return '';
    const trimmed = raw.trim().replace(/\/+$/, '');
    if (!/^https?:\/\/.+/i.test(trimmed)) return '';
    return trimmed.endsWith('/api') ? trimmed : `${trimmed}/api`;
  }

  // Production backend URL for GitHub Pages deployments.
  const DEPLOYED_BACKEND_URL = 'https://gravity-ai-healthcare-api.onrender.com/api';

  const params = new URLSearchParams(global.location.search || '');
  const queryApi = sanitizeApiUrl(params.get('apiBase'));
  if (queryApi) {
    try {
      global.localStorage.setItem(STORAGE_KEY, queryApi);
    } catch {}
  }

  let savedApi = '';
  try {
    savedApi = sanitizeApiUrl(global.localStorage.getItem(STORAGE_KEY) || '');
  } catch {}

  const explicitGlobal = sanitizeApiUrl(global.GRAVITY_CONFIG?.API_BASE || '');
  const hostname = global.location.hostname || '';
  const origin = global.location.origin || '';
  const isLocalhost = hostname === 'localhost' || hostname === '127.0.0.1';
  const isGitHubPages = hostname.endsWith('github.io');

  let resolvedApiBase = '';
  if (queryApi) {
    resolvedApiBase = queryApi;
  } else if (explicitGlobal) {
    resolvedApiBase = explicitGlobal;
  } else if (savedApi) {
    resolvedApiBase = savedApi;
  } else if (isLocalhost) {
    resolvedApiBase =
      global.location.port === '5500' || global.location.port === '5501'
        ? 'http://localhost:5000/api'
        : `${origin}/api`;
  } else if (DEPLOYED_BACKEND_URL) {
    resolvedApiBase = sanitizeApiUrl(DEPLOYED_BACKEND_URL);
  } else if (!isGitHubPages && origin.startsWith('http')) {
    resolvedApiBase = `${origin}/api`;
  }

  global.GRAVITY_RUNTIME = {
    getApiBase() {
      return resolvedApiBase;
    },
    setApiBase(nextUrl) {
      const normalized = sanitizeApiUrl(nextUrl);
      if (!normalized) {
        try {
          global.localStorage.removeItem(STORAGE_KEY);
        } catch {}
        resolvedApiBase = isLocalhost
          ? global.location.port === '5500'
            ? 'http://localhost:5000/api'
            : `${origin}/api`
          : sanitizeApiUrl(DEPLOYED_BACKEND_URL);
        return resolvedApiBase;
      }
      resolvedApiBase = normalized;
      try {
        global.localStorage.setItem(STORAGE_KEY, normalized);
      } catch {}
      return resolvedApiBase;
    },
    isGitHubPages,
    isConfigured: Boolean(resolvedApiBase)
  };
})(window);
