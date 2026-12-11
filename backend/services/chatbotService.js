/* ==========================================================================
   Service: AI Health Assistant Chatbot & Red-Flag Emergency Triage
   ========================================================================== */

const { GoogleGenerativeAI } = require('@google/generative-ai');
const config = require('../config/env');

const EMERGENCY_PATTERNS = [
  /chest\s*pain/i,
  /chest\s*(?:pressure|tightness|crushing)/i,
  /shortness\s*of\s*breath|can'?t\s*breathe|difficulty\s*breathing|severe\s*dyspnea/i,
  /fainting|passed\s*out|loss\s*of\s*consciousness|syncope/i,
  /slurred\s*speech|face\s*droop|one[-\s]*sided\s*weakness|stroke/i,
  /uncontrolled\s*bleeding|severe\s*bleeding|won'?t\s*stop\s*bleeding/i,
  /spreading\s*red\s*streaks|high\s*fever.*wound|sepsis|gangrene/i,
  /suicidal|self[-\s]*harm|kill\s*myself/i
];

const CAUTION_PATTERNS = [
  /fever|pus|foul\s*smell|swelling\s*getting\s*worse|palpitations|dizziness|edema|ankle\s*swelling/i,
  /high\s*risk|critical|abnormal/i
];

const GLOSSARY = [
  {
    match: /cvf|collagen\s*volume\s*fraction/i,
    term: 'Collagen Volume Fraction (CVF)',
    explanation:
      'CVF estimates the percentage of heart muscle tissue occupied by collagen fibers (scar/fibrotic tissue). Higher CVF can correlate with increased myocardial stiffness; typically < 5% is lower burden, 5–12% moderate, and > 12% elevated.'
  },
  {
    match: /nt[-\s]?probnp|bnp/i,
    term: 'NT-proBNP',
    explanation:
      'NT-proBNP is a blood hormone fragment released when heart chambers experience increased wall stretch or pressure. Elevated values help clinicians screen for heart strain or fluid overload alongside echocardiography and symptoms.'
  },
  {
    match: /lvef|ejection\s*fraction/i,
    term: 'Left Ventricular Ejection Fraction (LVEF)',
    explanation:
      'LVEF measures the percentage of blood the heart’s main pumping chamber pumps out with each beat. Typical normal adult resting LVEF is roughly 55–70%.'
  },
  {
    match: /hba1c|a1c/i,
    term: 'HbA1c (Glycated Hemoglobin)',
    explanation:
      'HbA1c reflects average blood glucose over roughly 2–3 months. Typical normal screening values are below 5.7%, 5.7–6.4% may indicate prediabetes, and >= 6.5% warrants clinician diabetes evaluation.'
  },
  {
    match: /wvtr|moisture\s*vapor/i,
    term: 'WVTR (Moisture Vapor Transmission Rate)',
    explanation:
      'WVTR indicates how much water vapor passes through a wound dressing per square meter per day (g/m²/day). Balanced WVTR (often ~1500–2300 g/m²/day) prevents wound drying while avoiding fluid pooling.'
  },
  {
    match: /necrosis|necrotic|erythema/i,
    term: 'Necrosis & Erythema',
    explanation:
      'Necrosis refers to non-viable tissue within a wound bed, while erythema refers to redness around the wound margin (which can indicate inflammation or spreading infection if warm/expanding).'
  },
  {
    match: /chitosan|alginate|plasticizer|glycerol|crosslinker/i,
    term: 'Wound Dressing Biopolymer Terms',
    explanation:
      'Chitosan and Sodium Alginate are biocompatible wound dressing matrices (alginate excels at absorbing heavy exudate; chitosan offers inherent antimicrobial support). Glycerol acts as a plasticizer to improve film flexibility, while crosslinkers strengthen structural stability and slow biodegradation.'
  }
];

function detectTriageLevel(message) {
  const text = String(message || '');
  if (EMERGENCY_PATTERNS.some((re) => re.test(text))) {
    return 'emergency';
  }
  if (CAUTION_PATTERNS.some((re) => re.test(text))) {
    return 'caution';
  }
  return 'normal';
}

function buildEmergencyBanner() {
  return (
    'URGENT MEDICAL ATTENTION ADVISED: The symptoms you mentioned can indicate a potentially serious medical emergency. ' +
    'Do not wait for an AI reply or online assessment — call your local emergency number (e.g., 911 / 112 / 108) or go to the nearest emergency department immediately.'
  );
}

function summarizeRecentLogs(logs = []) {
  if (!logs.length) return 'You currently have no saved diagnostic assessments or lab reports in your account.';
  return logs
    .slice(0, 5)
    .map((l, idx) => {
      const dt = l.createdAt ? new Date(l.createdAt).toISOString().substring(0, 10) : '';
      return `${idx + 1}. [${dt}] ${l.title} (${l.type}, Risk: ${l.riskLevel}): ${l.result || l.desc}`;
    })
    .join('\n');
}

function generateDeterministicReply(message, user, recentLogs, reminders) {
  const lower = message.toLowerCase();
  const sections = [];
  const referencedLogIds = [];

  // Match glossary definitions
  const matchedTerms = GLOSSARY.filter((g) => g.match.test(message));
  if (matchedTerms.length > 0) {
    sections.push(
      matchedTerms.map((t) => `**${t.term}**: ${t.explanation}`).join('\n\n')
    );
  }

  // Match user asking about their own saved reports / wound / cardiac results
  const asksOwnRecords =
    /\b(my|latest|recent|report|result|assessment|wound|cardiac|fibrosis|history|score|summary|lab)\b/i.test(
      lower
    );

  if (asksOwnRecords && recentLogs.length > 0) {
    let targetLogs = recentLogs;
    if (/wound|dressing/i.test(lower)) {
      targetLogs = recentLogs.filter((l) => l.type === 'wound' || l.type === 'image-diagnosis');
    } else if (/cardiac|heart|fibrosis/i.test(lower)) {
      targetLogs = recentLogs.filter((l) => l.type === 'cardiac');
    } else if (/lab|report|blood/i.test(lower)) {
      targetLogs = recentLogs.filter((l) => l.type === 'lab-report');
    }

    const chosen = (targetLogs.length > 0 ? targetLogs : recentLogs).slice(0, 2);
    chosen.forEach((l) => referencedLogIds.push(l._id));

    const logExplain = chosen
      .map((l) => {
        const recText =
          Array.isArray(l.recommendations) && l.recommendations.length > 0
            ? ` Next step noted: ${l.recommendations[0]}`
            : '';
        return `• **${l.title}** (${l.riskLevel || 'Informational'}): ${l.result || l.desc}.${recText}`;
      })
      .join('\n');

    sections.push(`Based on your saved records in GRAVITY:\n${logExplain}`);
  } else if (asksOwnRecords && recentLogs.length === 0) {
    sections.push(
      'You do not have any saved wound, cardiac, vision, or lab report assessments yet. Once you run an assessment or analyze a medical report, I can help explain those saved values in plain language.'
    );
  }

  // Reminders mention if asked
  if (/reminder|medication|schedule|dressing change/i.test(lower)) {
    const active = (reminders || []).filter((r) => r.status === 'active');
    if (active.length > 0) {
      sections.push(
        `You currently have ${active.length} active reminder(s), starting with "${active[0].title}" (${active[0].category}).`
      );
    } else {
      sections.push(
        'You have no active reminders scheduled right now. You can add medication, appointment, or wound-dressing change reminders in the Health Reminders tab.'
      );
    }
  }

  // Wellness / general guidance fallback if nothing specific matched
  if (sections.length === 0) {
    sections.push(
      `Hello${user?.name ? `, ${user.name.split(' ')[0]}` : ''}. I can help explain medical terminology (such as CVF, NT-proBNP, LVEF, HbA1c, or WVTR), summarize your saved wound/cardiac/lab reports, and provide general wellness education.\n\n` +
        'For general preventive wellness: track blood pressure and blood glucose regularly if advised by your doctor, keep wounds clean and inspected for redness or drainage, maintain balanced nutrition and hydration, and share your PDF health reports during physician consultations.'
    );
  }

  sections.push(
    '_Note: Responses from the offline clinical knowledge engine are educational only and are not a medical diagnosis._'
  );

  return {
    content: sections.join('\n\n'),
    referencedLogIds
  };
}

/**
 * Generate an intelligent assistant reply with emergency triage, patient DB context,
 * and optional Gemini AI augmentation.
 */
async function generateAssistantReply({ message, user, recentLogs = [], reminders = [], history = [] }) {
  const triageLevel = detectTriageLevel(message);

  if (triageLevel === 'emergency') {
    return {
      content:
        `${buildEmergencyBanner()}\n\n` +
        'If someone is with you, ask them to help you contact emergency services right away. If you are experiencing chest pain, trouble breathing, severe bleeding, or signs of stroke or severe wound infection, seek immediate in-person emergency care rather than waiting for online advice.',
      triageLevel: 'emergency',
      source: 'clinical-knowledge-engine',
      referencedLogIds: []
    };
  }

  if (config.hasGeminiKey()) {
    try {
      const genAI = new GoogleGenerativeAI(config.GEMINI_API_KEY);
      const model = genAI.getGenerativeModel({ model: config.GEMINI_MODEL });

      const recentContext = summarizeRecentLogs(recentLogs);
      const recentChat = history
        .slice(-6)
        .map((m) => `${m.role === 'user' ? 'Patient' : 'Assistant'}: ${m.content}`)
        .join('\n');

      const prompt = [
        'You are GRAVITY AI Health Assistant, an empathetic, accurate, non-diagnostic healthcare education assistant.',
        'Strict Rules:',
        '1. Never claim to make a confirmed medical diagnosis or prescribe medications.',
        '2. Explain medical terminology and the patient’s saved assessment metrics clearly in plain language.',
        '3. Recommend consulting a qualified clinician for abnormal values, persistent symptoms, or treatment decisions.',
        '4. Highlight urgent warning signs if symptoms could become serious.',
        '',
        `Patient Profile Summary: Age=${user?.age ?? 'N/A'}, Biological Sex=${user?.biologicalSex || 'Unspecified'}, Conditions=${user?.chronicConditions || 'None listed'}, Allergies=${user?.allergies || 'None listed'}`,
        `Patient Recent Saved Records:\n${recentContext}`,
        recentChat ? `Recent Conversation:\n${recentChat}` : '',
        `Patient Question: ${message}`
      ]
        .filter(Boolean)
        .join('\n');

      const result = await model.generateContent(prompt);
      let text = result.response.text().trim();
      if (triageLevel === 'caution') {
        text = `CAUTION — Clinical Review Recommended:\n${text}`;
      }

      return {
        content: text,
        triageLevel,
        source: 'gemini',
        referencedLogIds: recentLogs.slice(0, 3).map((l) => l._id)
      };
    } catch (err) {
      console.error('[Chatbot Gemini Error]', err.message);
    }
  }

  const fallback = generateDeterministicReply(message, user, recentLogs, reminders);
  const content =
    triageLevel === 'caution'
      ? `CAUTION — Please consider timely medical review if symptoms persist or worsen.\n\n${fallback.content}`
      : fallback.content;

  return {
    content,
    triageLevel,
    source: 'clinical-knowledge-engine',
    referencedLogIds: fallback.referencedLogIds
  };
}

module.exports = {
  generateAssistantReply,
  detectTriageLevel
};
