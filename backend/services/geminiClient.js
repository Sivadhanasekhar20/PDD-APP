/* ==========================================================================
   Service: Shared Gemini API Client with Model Discovery & Fallback
   ========================================================================== */

const config = require('../config/env');

const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com';
const CACHE_TTL_MS = 30 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 15000;

const STATIC_FLASH_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-2.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-2.5-flash',
  'gemini-2.0-flash',
  'gemini-flash-latest'
];

let cachedWorkingTarget = null;
let cachedDiscovery = { expiresAt: 0, targets: [] };

function normalizeParts(input) {
  const list = Array.isArray(input) ? input : [input];
  return list
    .filter((item) => item !== undefined && item !== null && item !== '')
    .map((item) => {
      if (typeof item === 'string') {
        return { text: item };
      }
      if (item && typeof item === 'object' && item.inlineData) {
        return { inlineData: item.inlineData };
      }
      if (item && typeof item === 'object' && typeof item.text === 'string') {
        return { text: item.text };
      }
      return { text: String(item) };
    });
}

function scoreDiscoveredModel(modelId) {
  const lower = String(modelId || '').toLowerCase();
  if (/embedding|aqa|imagen|veo|tts|audio|live|robotics|computer-use|image/.test(lower)) {
    return -1000;
  }
  let score = 0;
  if (lower.includes('flash')) score += 100;
  if (lower.includes('3.5') || lower.includes('3.8') || lower.includes('3.')) score += 50;
  else if (lower.includes('2.5')) score += 40;
  else if (lower.includes('2.0')) score += 25;
  if (lower.includes('lite')) score += 10;
  if (lower.includes('preview') || lower.includes('exp') || lower.includes('thinking')) {
    score -= 20;
  }
  return score;
}

function rankDiscoveredModels(rawModels = [], apiVersion = 'v1beta') {
  return (rawModels || [])
    .filter(
      (m) =>
        m &&
        typeof m.name === 'string' &&
        Array.isArray(m.supportedGenerationMethods) &&
        m.supportedGenerationMethods.includes('generateContent')
    )
    .map((m) => {
      const model = m.name.replace(/^models\//, '');
      return {
        version: apiVersion,
        model,
        score: scoreDiscoveredModel(model)
      };
    })
    .filter((entry) => entry.score >= 0)
    .sort((a, b) => b.score - a.score)
    .map(({ version, model }) => ({ version, model }));
}

async function discoverAvailableModels(apiKey) {
  if (cachedDiscovery.expiresAt > Date.now() && cachedDiscovery.targets.length > 0) {
    return cachedDiscovery.targets;
  }

  const discovered = [];
  for (const version of ['v1beta', 'v1']) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(`${GEMINI_BASE_URL}/${version}/models?pageSize=100`, {
        method: 'GET',
        headers: { 'x-goog-api-key': apiKey },
        signal: controller.signal
      });
      if (!res.ok) continue;
      const body = await res.json();
      discovered.push(...rankDiscoveredModels(body.models || [], version));
    } catch {
      // Ignore individual discovery failures and continue checking fallback versions
    } finally {
      clearTimeout(timer);
    }
  }

  const deduped = [];
  const seen = new Set();
  for (const target of discovered) {
    const key = `${target.version}:${target.model}`;
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(target);
    }
  }

  if (deduped.length > 0) {
    cachedDiscovery = {
      expiresAt: Date.now() + CACHE_TTL_MS,
      targets: deduped.slice(0, 8)
    };
  }
  return deduped.slice(0, 8);
}

function buildInitialTargets(configuredModel) {
  const list = [];
  if (cachedWorkingTarget && cachedWorkingTarget.expiresAt > Date.now()) {
    list.push({ version: cachedWorkingTarget.version, model: cachedWorkingTarget.model });
  }

  const cfg = String(configuredModel || '').trim().replace(/^models\//, '');
  if (cfg && !/^gemini-1\./i.test(cfg)) {
    list.push({ version: 'v1beta', model: cfg });
    list.push({ version: 'v1', model: cfg });
  }

  for (const m of STATIC_FLASH_MODELS) {
    list.push({ version: 'v1beta', model: m });
  }

  const deduped = [];
  const seen = new Set();
  for (const item of list) {
    const key = `${item.version}:${item.model}`;
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(item);
    }
  }
  return deduped;
}

async function invokeGenerateContent(target, parts, apiKey) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const url = `${GEMINI_BASE_URL}/${target.version}/models/${encodeURIComponent(
      target.model
    )}:generateContent`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts }]
      }),
      signal: controller.signal
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data?.error?.message || `HTTP ${res.status}`;
      return { ok: false, status: res.status, errorMessage: msg };
    }

    const candidateParts = data?.candidates?.[0]?.content?.parts || [];
    const text = candidateParts
      .map((p) => (typeof p?.text === 'string' ? p.text : ''))
      .join('')
      .trim();

    if (!text) {
      return { ok: false, status: 502, errorMessage: 'Gemini returned an empty response.' };
    }

    return { ok: true, status: 200, text };
  } catch (err) {
    const isAbort = err && err.name === 'AbortError';
    return {
      ok: false,
      status: isAbort ? 504 : 502,
      errorMessage: isAbort ? 'Gemini request timed out.' : err?.message || 'Gemini fetch failed.'
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Execute a Gemini generateContent request with automatic fallback across active Flash models.
 * Returns { text, model, apiVersion }.
 */
async function generateGeminiText(inputParts) {
  if (!config.hasGeminiKey()) {
    throw new Error('GEMINI_API_KEY is not configured.');
  }

  const apiKey = config.GEMINI_API_KEY;
  const parts = normalizeParts(inputParts);
  const initialTargets = buildInitialTargets(config.GEMINI_MODEL);
  const triedKeys = new Set();
  let lastError = 'Gemini API call failed.';
  let shouldDiscover = false;

  for (const target of initialTargets) {
    const key = `${target.version}:${target.model}`;
    triedKeys.add(key);
    const result = await invokeGenerateContent(target, parts, apiKey);
    if (result.ok) {
      cachedWorkingTarget = {
        version: target.version,
        model: target.model,
        expiresAt: Date.now() + CACHE_TTL_MS
      };
      return { text: result.text, model: target.model, apiVersion: target.version };
    }

    lastError = result.errorMessage;
    if (result.status === 401 || result.status === 403) {
      throw new Error(lastError);
    }
    if (
      result.status === 404 ||
      result.status === 400 ||
      result.status === 429 ||
      result.status >= 500
    ) {
      if (
        cachedWorkingTarget &&
        cachedWorkingTarget.version === target.version &&
        cachedWorkingTarget.model === target.model
      ) {
        cachedWorkingTarget = null;
      }
      shouldDiscover = true;
    }
  }

  if (shouldDiscover) {
    const discoveredTargets = await discoverAvailableModels(apiKey);
    for (const target of discoveredTargets) {
      const key = `${target.version}:${target.model}`;
      if (triedKeys.has(key)) continue;
      triedKeys.add(key);

      const result = await invokeGenerateContent(target, parts, apiKey);
      if (result.ok) {
        cachedWorkingTarget = {
          version: target.version,
          model: target.model,
          expiresAt: Date.now() + CACHE_TTL_MS
        };
        return { text: result.text, model: target.model, apiVersion: target.version };
      }
      lastError = result.errorMessage;
    }
  }

  throw new Error(lastError);
}

module.exports = {
  generateGeminiText,
  normalizeParts,
  rankDiscoveredModels,
  buildInitialTargets
};
