/* ==========================================================================
   Service: Medical Report Analyzer & Biomarker Reference Parser
   ========================================================================== */

const { GoogleGenerativeAI } = require('@google/generative-ai');
const config = require('../config/env');

const LAB_MARKERS = [
  {
    key: 'hemoglobin',
    label: 'Hemoglobin (Hb)',
    regex: /(?:hemoglobin|haemoglobin|\bhb\b|\bhgb\b)\s*[:=\-]?\s*(\d+(?:\.\d+)?)\s*(g\/dl|g\/dL)?/i,
    unit: 'g/dL',
    low: 12.0,
    high: 17.5,
    meaning: 'Oxygen-carrying protein in red blood cells.'
  },
  {
    key: 'wbc',
    label: 'White Blood Cells (WBC)',
    regex: /(?:wbc|white\s*blood\s*cells?|leukocytes?)\s*[:=\-]?\s*(\d+(?:\.\d+)?)/i,
    unit: '×10³/µL',
    low: 4.0,
    high: 11.0,
    meaning: 'Immune cells; elevations may occur with infection or inflammation.'
  },
  {
    key: 'platelets',
    label: 'Platelets',
    regex: /(?:platelets?|\bplt\b)\s*[:=\-]?\s*(\d+(?:\.\d+)?)/i,
    unit: '×10³/µL',
    low: 150,
    high: 450,
    meaning: 'Blood cells that help with normal clotting.'
  },
  {
    key: 'glucose',
    label: 'Blood Glucose',
    regex: /(?:fasting\s*)?(?:blood\s*)?(?:glucose|sugar)\s*[:=\-]?\s*(\d+(?:\.\d+)?)\s*(mg\/dl)?/i,
    unit: 'mg/dL',
    low: 70,
    high: 100,
    meaning: 'Blood sugar level; fasting values >= 126 mg/dL warrant medical diabetes review.'
  },
  {
    key: 'hba1c',
    label: 'HbA1c',
    regex: /(?:hba1c|a1c|glycated\s*hemoglobin)\s*[:=\-]?\s*(\d+(?:\.\d+)?)\s*%?/i,
    unit: '%',
    low: 4.0,
    high: 5.6,
    meaning: 'Reflects ~2–3 month average blood glucose; >= 6.5% is typically in diabetic range.'
  },
  {
    key: 'ntprobnp',
    label: 'NT-proBNP',
    regex: /(?:nt[-\s]?probnp|bnp)\s*[:=\-]?\s*(\d+(?:\.\d+)?)\s*(pg\/ml)?/i,
    unit: 'pg/mL',
    low: 0,
    high: 125,
    meaning: 'Cardiac wall-stress biomarker used in heart failure and fibrosis screening.'
  },
  {
    key: 'troponin',
    label: 'Cardiac Troponin',
    regex: /(?:hs[-\s]?troponin|troponin(?:\s*[it])?)\s*[:=\-]?\s*(\d+(?:\.\d+)?)/i,
    unit: 'ng/L',
    low: 0,
    high: 14,
    meaning: 'Myocardial injury marker; elevated levels with chest symptoms require urgent care.'
  },
  {
    key: 'creatinine',
    label: 'Serum Creatinine',
    regex: /(?:creatinine)\s*[:=\-]?\s*(\d+(?:\.\d+)?)\s*(mg\/dl)?/i,
    unit: 'mg/dL',
    low: 0.6,
    high: 1.3,
    meaning: 'Kidney filtration waste product evaluated alongside eGFR.'
  },
  {
    key: 'egfr',
    label: 'eGFR',
    regex: /(?:egfr)\s*[:=\-]?\s*(\d+(?:\.\d+)?)/i,
    unit: 'mL/min/1.73m²',
    low: 60,
    high: 140,
    meaning: 'Estimated kidney glomerular filtration rate.'
  },
  {
    key: 'ldl',
    label: 'LDL Cholesterol',
    regex: /(?:ldl(?:\s*cholesterol)?)\s*[:=\-]?\s*(\d+(?:\.\d+)?)/i,
    unit: 'mg/dL',
    low: 0,
    high: 100,
    meaning: 'Low-density lipoprotein cholesterol; higher levels increase cardiovascular plaque risk.'
  },
  {
    key: 'hdl',
    label: 'HDL Cholesterol',
    regex: /(?:hdl(?:\s*cholesterol)?)\s*[:=\-]?\s*(\d+(?:\.\d+)?)/i,
    unit: 'mg/dL',
    low: 40,
    high: 120,
    meaning: 'High-density lipoprotein cholesterol.'
  },
  {
    key: 'crp',
    label: 'C-Reactive Protein (CRP)',
    regex: /(?:hs[-\s]?crp|c[-\s]?reactive\s*protein|\bcrp\b)\s*[:=\-]?\s*(\d+(?:\.\d+)?)/i,
    unit: 'mg/L',
    low: 0,
    high: 5.0,
    meaning: 'General systemic inflammation marker.'
  },
  {
    key: 'tsh',
    label: 'TSH',
    regex: /(?:\btsh\b|thyroid\s*stimulating\s*hormone)\s*[:=\-]?\s*(\d+(?:\.\d+)?)/i,
    unit: 'mIU/L',
    low: 0.4,
    high: 4.5,
    meaning: 'Pituitary hormone regulating thyroid gland activity.'
  },
  {
    key: 'spo2',
    label: 'Oxygen Saturation (SpO2)',
    regex: /(?:spo2|oxygen\s*saturation)\s*[:=\-]?\s*(\d+(?:\.\d+)?)\s*%?/i,
    unit: '%',
    low: 95,
    high: 100,
    meaning: 'Percentage of hemoglobin saturated with oxygen.'
  }
];

function parseDeterministicMarkers(rawText) {
  const text = String(rawText || '').trim();
  const findings = [];

  for (const marker of LAB_MARKERS) {
    const match = text.match(marker.regex);
    if (!match) continue;
    const value = parseFloat(match[1]);
    if (Number.isNaN(value)) continue;

    let status = 'Within Typical Range';
    if (value < marker.low) status = 'Below Typical Range';
    else if (value > marker.high) status = 'Above Typical Range';

    findings.push({
      key: marker.key,
      marker: marker.label,
      value,
      unit: marker.unit,
      referenceRange: `${marker.low} – ${marker.high} ${marker.unit}`,
      status,
      explanation: marker.meaning
    });
  }

  return findings;
}

/**
 * Analyze uploaded or pasted medical report text/JSON/CSV (plus optional Gemini insight).
 */
async function analyzeMedicalReport({ text = '', fileBuffer = null, fileName = 'Report', mimeType = 'text/plain' }) {
  let extractedText = String(text || '').trim();

  if (fileBuffer && fileBuffer.length > 0 && !mimeType.startsWith('image/')) {
    const fileStr = fileBuffer.toString('utf8').trim();
    if (mimeType === 'application/json' || fileName.toLowerCase().endsWith('.json')) {
      try {
        const parsedJson = JSON.parse(fileStr);
        extractedText = [extractedText, JSON.stringify(parsedJson, null, 2)].filter(Boolean).join('\n');
      } catch {
        extractedText = [extractedText, fileStr].filter(Boolean).join('\n');
      }
    } else {
      extractedText = [extractedText, fileStr].filter(Boolean).join('\n');
    }
  }

  const findings = parseDeterministicMarkers(extractedText);
  const flaggedCount = findings.filter((f) => f.status !== 'Within Typical Range').length;

  let aiNarrative = null;
  let source = 'deterministic-lab-parser';

  if (config.hasGeminiKey() && (extractedText.length > 0 || (fileBuffer && mimeType.startsWith('image/')))) {
    try {
      const genAI = new GoogleGenerativeAI(config.GEMINI_API_KEY);
      const model = genAI.getGenerativeModel({ model: config.GEMINI_MODEL });
      const parts = [
        'Explain the following medical report values in clear, patient-friendly language. Do NOT provide a definitive diagnosis; remind the patient to review results with their clinician. Highlight any abnormal values briefly.\n\n' +
          (extractedText ? `Report Text:\n${extractedText.slice(0, 6000)}` : 'See attached report image.')
      ];
      if (fileBuffer && mimeType.startsWith('image/')) {
        parts.push({
          inlineData: {
            data: fileBuffer.toString('base64'),
            mimeType
          }
        });
      }
      const res = await model.generateContent(parts);
      aiNarrative = res.response.text().trim();
      source = 'gemini-and-lab-parser';
    } catch (err) {
      console.error('[Report Analyzer Gemini Error]', err.message);
    }
  }

  let summary = '';
  if (aiNarrative) {
    summary = aiNarrative;
  } else if (findings.length > 0) {
    summary = `Extracted ${findings.length} recognized lab parameter(s) (${flaggedCount} outside standard adult screening bounds). Reference ranges vary by laboratory method — confirm all values with your clinician.`;
  } else if (fileBuffer && mimeType.startsWith('image/')) {
    summary =
      'Report image uploaded and archived. Configure GEMINI_API_KEY to enable automated OCR extraction from scanned report images, or paste key lab text values alongside the upload.';
  } else {
    summary =
      'Report saved, but no standard numeric lab markers (e.g., Hemoglobin, WBC, Glucose, HbA1c, NT-proBNP, Creatinine, LDL, CRP) matched deterministic patterns.';
  }

  const riskLevel =
    flaggedCount >= 3 ? 'High' : flaggedCount >= 1 ? 'Moderate' : 'Informational';

  const recommendations = findings
    .filter((f) => f.status !== 'Within Typical Range')
    .map(
      (f) =>
        `${f.marker} (${f.value} ${f.unit}) is ${f.status.toLowerCase()} (typical ${f.referenceRange}) — discuss with your physician.`
    );

  if (recommendations.length === 0) {
    recommendations.push(
      'All parsed screening values appear within general reference intervals. Always interpret lab results alongside your laboratory’s printed ranges and clinical history.'
    );
  }

  return {
    title: fileName && fileName !== 'Report' ? `Medical Report: ${fileName}` : 'Analyzed Medical Report',
    source,
    extractedMarkerCount: findings.length,
    flaggedCount,
    riskLevel,
    findings,
    summary,
    recommendations,
    rawSnippet: extractedText.slice(0, 1500),
    disclaimer:
      'Automated report parsing uses general adult screening intervals for educational understanding only. Laboratory-specific reference ranges and clinician interpretation take precedence.'
  };
}

module.exports = {
  analyzeMedicalReport,
  parseDeterministicMarkers
};
