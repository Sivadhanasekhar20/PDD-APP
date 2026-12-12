/* ==========================================================================
   Service: Medical Vision Image Analysis & Honest Fallback Handling
   ========================================================================== */

const config = require('../config/env');
const { validateAndInspectImageBuffer } = require('../middleware/upload');
const { generateGeminiText } = require('./geminiClient');

const PRESET_SIMULATIONS = {
  ulcer: {
    title: 'Sample Educational Reference: Diabetic Foot Ulceration',
    severity: 'Critical (Grade 2 - Sample)',
    severityClass: 'badge-danger',
    riskLevel: 'Critical',
    confidence: 'Sample Reference (Simulated)',
    etiology: 'Neuropathic / Microvascular (Reference Preset)',
    necrosis: '12% estimated (preset illustration)',
    erythema: 'Moderate 2.4 cm margin (preset illustration)',
    recommendations: [
      'Educational sample only: real foot ulcers require immediate offloading and in-person clinician evaluation.',
      'Seek prompt podiatry or wound-care assessment for debridement and dressing selection.'
    ]
  },
  infection: {
    title: 'Sample Educational Reference: Surgical Site Erythema',
    severity: 'High (Sample)',
    severityClass: 'badge-warning',
    riskLevel: 'High',
    confidence: 'Sample Reference (Simulated)',
    etiology: 'Post-operative inflammation / potential infection (Reference Preset)',
    necrosis: '3% estimated (preset illustration)',
    erythema: '4.1 cm margin (preset illustration)',
    recommendations: [
      'Educational sample only: monitor real surgical incisions for warmth, pus, fever, or spreading redness.',
      'Contact the surgical team promptly if infection symptoms develop.'
    ]
  },
  rash: {
    title: 'Sample Educational Reference: Contact Dermatitis',
    severity: 'Moderate (Sample)',
    severityClass: 'badge-warning',
    riskLevel: 'Moderate',
    confidence: 'Sample Reference (Simulated)',
    etiology: 'Allergen / Irritant exposure (Reference Preset)',
    necrosis: '0% (preset illustration)',
    erythema: 'Diffuse patch pattern (preset illustration)',
    recommendations: [
      'Educational sample only: avoid suspected topical irritants and consult a dermatologist for persistent rashes.'
    ]
  },
  lesion: {
    title: 'Sample Educational Reference: Pigmented Skin Lesion',
    severity: 'Monitor ABCDE (Sample)',
    severityClass: 'badge-cyan',
    riskLevel: 'Low',
    confidence: 'Sample Reference (Simulated)',
    etiology: 'Melanocytic nevus illustration (Reference Preset)',
    necrosis: '0% (preset illustration)',
    erythema: 'Localized border (preset illustration)',
    recommendations: [
      'Educational sample only: any changing, asymmetric, or bleeding pigmented lesion requires dermoscopic physician review.'
    ]
  }
};

function parseGeminiJson(text) {
  const cleaned = String(text || '')
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim();
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  const jsonSlice =
    firstBrace >= 0 && lastBrace > firstBrace
      ? cleaned.slice(firstBrace, lastBrace + 1)
      : cleaned;
  return JSON.parse(jsonSlice);
}

/**
 * Inspect image buffer (if uploaded) and analyze via Gemini Vision when configured.
 * Never fabricates trained ML confidence scores when no AI key is active.
 */
async function analyzeMedicalImage({ imageBuffer, originalName, preset = 'ulcer', clinicalContext = '' }) {
  let imageMeta = null;

  if (imageBuffer && imageBuffer.length > 0) {
    imageMeta = validateAndInspectImageBuffer(imageBuffer, originalName);
  }

  // Case 1: Gemini API key is configured and an image was provided
  if (config.hasGeminiKey() && imageBuffer && imageMeta) {
    try {
      const prompt = [
        'You are a careful medical image triage assistant.',
        'Analyze this uploaded clinical/wound/skin image for educational support ONLY (never claim a definitive diagnosis).',
        clinicalContext ? `Patient-provided context: ${clinicalContext}` : '',
        'Return ONLY valid JSON with keys:',
        '{',
        '  "title": "Short descriptive observation",',
        '  "severity": "Low / Moderate / High / Needs Urgent Review",',
        '  "severityClass": "badge-cyan OR badge-warning OR badge-danger",',
        '  "riskLevel": "Low OR Moderate OR High OR Critical",',
        '  "confidence": "Qualitative visual certainty note (do NOT invent clinical accuracy)",',
        '  "etiology": "Possible visual presentation categories",',
        '  "necrosis": "Visible dark/non-viable tissue observation or Not clearly visible",',
        '  "erythema": "Surrounding redness observation",',
        '  "recommendations": ["Recommendation 1", "Recommendation 2", "When to seek clinician care"]',
        '}'
      ]
        .filter(Boolean)
        .join('\n');

      const aiResult = await generateGeminiText([
        prompt,
        {
          inlineData: {
            data: imageBuffer.toString('base64'),
            mimeType: imageMeta.mimeType
          }
        }
      ]);

      const parsed = parseGeminiJson(aiResult.text);
      return {
        source: 'gemini-vision',
        model: aiResult.model,
        isTrainedClinicalModel: false,
        imageMeta,
        data: {
          title: parsed.title || 'AI Vision Observation',
          severity: parsed.severity || 'Clinical Review Recommended',
          severityClass: parsed.severityClass || 'badge-warning',
          riskLevel: ['Low', 'Moderate', 'High', 'Critical'].includes(parsed.riskLevel)
            ? parsed.riskLevel
            : 'Moderate',
          confidence: parsed.confidence || 'Visual LLM Observation (Not Clinically Validated)',
          etiology: parsed.etiology || 'Requires clinician correlation',
          necrosis: parsed.necrosis || 'Requires clinical inspection',
          erythema: parsed.erythema || 'Requires clinical inspection',
          recommendations: Array.isArray(parsed.recommendations)
            ? parsed.recommendations.slice(0, 5)
            : ['Review visual findings with a qualified healthcare professional.']
        },
        disclaimer:
          'Generated by Gemini Vision for educational decision support; not a validated clinical diagnostic device.'
      };
    } catch (err) {
      console.error('[Vision AI Error]', err.message);
      // Fall through to honest custom-upload inspection without fabricating findings
      return buildCustomFallbackResponse(imageMeta, `Gemini Vision call failed: ${err.message}`);
    }
  }

  // Case 2: Custom image uploaded, but GEMINI_API_KEY is not configured
  if (imageMeta) {
    return buildCustomFallbackResponse(
      imageMeta,
      'No GEMINI_API_KEY configured and no local trained computer-vision ML model is bundled.'
    );
  }

  // Case 3: Educational preset sample inspection (explicitly labeled as simulated reference)
  const sample = PRESET_SIMULATIONS[preset] || PRESET_SIMULATIONS.ulcer;
  return {
    source: 'preset-educational-simulation',
    isTrainedClinicalModel: false,
    imageMeta: null,
    data: { ...sample },
    disclaimer:
      'Simulated educational preset sample. Upload a real image with GEMINI_API_KEY configured for live AI vision observation.'
  };
}

function buildCustomFallbackResponse(imageMeta, reasonNote) {
  const dims =
    imageMeta.width && imageMeta.height
      ? `${imageMeta.width}×${imageMeta.height}px`
      : 'Dimensions unavailable';

  return {
    source: 'image-metadata-only',
    isTrainedClinicalModel: false,
    imageMeta,
    warning: reasonNote,
    data: {
      title: `Uploaded Image Validated (${imageMeta.originalName})`,
      severity: 'Awaiting Clinical / AI Review',
      severityClass: 'badge-cyan',
      riskLevel: 'Informational',
      confidence: 'Not Scored (No Trained CV Model Active)',
      etiology: `${imageMeta.mimeType} • ${dims} • ${(imageMeta.sizeBytes / 1024).toFixed(1)} KB`,
      necrosis: 'Requires GEMINI_API_KEY or clinician inspection',
      erythema: 'Requires GEMINI_API_KEY or clinician inspection',
      recommendations: [
        'Your uploaded image passed binary format validation and was hashed for secure logging.',
        'To enable automated visual lesion observation, configure a valid GEMINI_API_KEY in backend/.env.',
        'Consult a qualified physician or dermatologist for accurate clinical evaluation of any real wound or skin lesion.'
      ]
    },
    disclaimer:
      'Honest inspection mode: this deployment does not include a pre-trained clinical computer-vision model, so no diagnostic confidence score is fabricated.'
  };
}

module.exports = {
  analyzeMedicalImage
};
