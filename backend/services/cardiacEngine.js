/* ==========================================================================
   Service: Cardiac Fibrosis Heuristic Risk & Historical Comparison Engine
   NOTE: Transparent clinical-biomarker heuristic model (not a trained ML model).
   ========================================================================== */

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function round(val, decimals = 1) {
  const f = Math.pow(10, decimals);
  return Math.round(val * f) / f;
}

/**
 * Assess cardiac fibrosis risk from clinical parameters, optional image metadata,
 * and compare against the user's historical cardiac assessments.
 */
function assessCardiacFibrosis(rawInput = {}, imageMeta = null, priorCardiacLogs = []) {
  const cvfPct = clamp(Number(rawInput.cvf ?? rawInput.cvfPct) || 8.5, 0.5, 35);
  const ntProBnp = clamp(Number(rawInput.bnp ?? rawInput.ntProBnp) || 350, 10, 20000);
  const lvefPct = clamp(Number(rawInput.lvef ?? rawInput.lvefPct) || 52, 15, 80);
  const age = clamp(parseInt(rawInput.age, 10) || 58, 18, 110);
  const systolicBp = clamp(parseInt(rawInput.systolicBp, 10) || 128, 70, 240);
  const hypertension = ['no', 'yes', 'managed', 'severe', 'uncontrolled'].includes(rawInput.hypertension)
    ? rawInput.hypertension
    : 'managed';
  const diabetes = Boolean(rawInput.diabetes);
  const smokingStatus = ['never', 'former', 'current'].includes(rawInput.smokingStatus)
    ? rawInput.smokingStatus
    : 'never';
  const eOverEPrime = rawInput.eOverEPrime ? clamp(Number(rawInput.eOverEPrime), 4, 40) : null;
  const hsTroponin = rawInput.hsTroponin ? clamp(Number(rawInput.hsTroponin), 0, 1000) : null;

  // Transparent factor-by-factor heuristic point attribution (0–100 composite score)
  const cvfPoints = round(clamp(cvfPct * 2.2, 0, 38), 1);
  const bnpPoints = round(
    clamp(ntProBnp <= 125 ? 2 : Math.log10(ntProBnp / 100) * 14, 0, 24),
    1
  );
  const lvefPoints = round(clamp(lvefPct >= 55 ? 0 : (55 - lvefPct) * 0.9, 0, 24), 1);

  let clinicalPoints = 0;
  if (age >= 65) clinicalPoints += 5;
  else if (age >= 50) clinicalPoints += 2.5;

  if (hypertension === 'severe' || hypertension === 'uncontrolled') clinicalPoints += 6;
  else if (hypertension === 'yes' || hypertension === 'managed') clinicalPoints += 2.5;

  if (systolicBp >= 140) clinicalPoints += 3;
  if (diabetes) clinicalPoints += 3.5;
  if (smokingStatus === 'current') clinicalPoints += 3;
  else if (smokingStatus === 'former') clinicalPoints += 1;
  if (eOverEPrime !== null && eOverEPrime > 14) clinicalPoints += 4;
  if (hsTroponin !== null && hsTroponin > 14) clinicalPoints += 4;
  clinicalPoints = round(clamp(clinicalPoints, 0, 22), 1);

  const compositeScore = Math.round(clamp(cvfPoints + bnpPoints + lvefPoints + clinicalPoints, 2, 99));
  const eventProbPct = Math.round(clamp(compositeScore * 0.62, 3, 88));

  let stage = 'Stage I (Minimal / Low)';
  let riskLevel = 'Low';
  let myocardialStiffness = 'Normal Compliance';
  let remodelingAlert = 'Minimal Structural Stress';

  if (compositeScore >= 75) {
    stage = 'Stage IV (Critical Fibrosis Burden)';
    riskLevel = 'Critical';
    myocardialStiffness = 'Markedly Elevated Diastolic Stiffness';
    remodelingAlert = 'Severe Ventricular Remodeling Risk';
  } else if (compositeScore >= 52) {
    stage = 'Stage III (High Fibrosis Burden)';
    riskLevel = 'High';
    myocardialStiffness = 'Significantly Elevated Stiffness';
    remodelingAlert = 'Progressive Myocardial Remodeling Risk';
  } else if (compositeScore >= 28) {
    stage = 'Stage II (Moderate Fibrosis Burden)';
    riskLevel = 'Moderate';
    myocardialStiffness = 'Mildly Elevated Stiffness';
    remodelingAlert = 'Mild Ventricular Wall Stress';
  }

  const recommendations = [];
  if (riskLevel === 'Critical' || riskLevel === 'High') {
    recommendations.push(
      'Arrange prompt evaluation with a cardiologist for formal echocardiography or late-gadolinium enhancement cardiac MRI review.'
    );
  }
  if (ntProBnp > 300) {
    recommendations.push(
      `NT-proBNP (${ntProBnp} pg/mL) is elevated above standard adult screening thresholds; correlate with symptoms such as dyspnea or ankle swelling.`
    );
  }
  if (lvefPct < 50) {
    recommendations.push(
      `Reduced LVEF (${lvefPct}%) contributes significantly to estimated risk; guideline-directed medical therapy evaluation is warranted.`
    );
  }
  if (hypertension === 'severe' || hypertension === 'uncontrolled' || systolicBp >= 140) {
    recommendations.push(
      'Prioritize blood pressure optimization and home BP logging in consultation with your physician.'
    );
  }
  if (recommendations.length === 0) {
    recommendations.push(
      'Biomarker inputs indicate lower estimated fibrosis burden; maintain regular cardiovascular monitoring and preventive care.'
    );
  }

  // Historical comparison against previous cardiac assessments in MongoDB
  let historicalComparison = {
    hasPriorAssessments: false,
    priorCount: priorCardiacLogs.length,
    trendDirection: 'baseline',
    summary: 'First recorded cardiac fibrosis assessment in your profile.'
  };

  if (Array.isArray(priorCardiacLogs) && priorCardiacLogs.length > 0) {
    const latest = priorCardiacLogs[0];
    const prevScore = latest.cardiacMetrics?.riskScore ?? latest.numericScore ?? null;
    const prevCvf = latest.cardiacMetrics?.cvfPct ?? latest.details?.cvf ?? null;
    const prevLvef = latest.cardiacMetrics?.lvefPct ?? latest.details?.lvef ?? null;

    const scoreDelta = prevScore !== null ? round(compositeScore - prevScore, 1) : null;
    const cvfDelta = prevCvf !== null ? round(cvfPct - prevCvf, 1) : null;
    const lvefDelta = prevLvef !== null ? round(lvefPct - prevLvef, 1) : null;

    let trendDirection = 'stable';
    if (scoreDelta !== null) {
      if (scoreDelta >= 5) trendDirection = 'worsening';
      else if (scoreDelta <= -5) trendDirection = 'improving';
    }

    historicalComparison = {
      hasPriorAssessments: true,
      priorCount: priorCardiacLogs.length,
      previousAssessmentDate: latest.createdAt
        ? new Date(latest.createdAt).toISOString().replace('T', ' ').substring(0, 16)
        : '',
      previousScore: prevScore,
      scoreDelta,
      cvfDelta,
      lvefDelta,
      trendDirection,
      summary:
        scoreDelta === null
          ? `Compared against ${priorCardiacLogs.length} prior cardiac record(s).`
          : scoreDelta > 0
            ? `Composite score increased by +${scoreDelta} pts compared to your prior assessment.`
            : scoreDelta < 0
              ? `Composite score decreased by ${Math.abs(scoreDelta)} pts compared to your prior assessment.`
              : 'Composite score is unchanged from your prior assessment.'
    };
  }

  // Image preprocessing report if a cardiac medical image was attached
  let imageAnalysis = null;
  if (imageMeta) {
    imageAnalysis = {
      preprocessed: true,
      format: imageMeta.mimeType,
      dimensions:
        imageMeta.width && imageMeta.height ? `${imageMeta.width}x${imageMeta.height}px` : 'Unknown',
      sizeKb: round(imageMeta.sizeBytes / 1024, 1),
      sha256Prefix: imageMeta.sha256 ? imageMeta.sha256.slice(0, 12) : null,
      note:
        'Image binary validated and preprocessed for storage/review. No pre-trained cardiac MRI segmentation ML model is bundled; quantitative scoring above uses your clinical biomarker inputs.'
    };
  }

  return {
    inputs: {
      cvfPct,
      ntProBnp,
      lvefPct,
      age,
      systolicBp,
      hypertension,
      diabetes,
      smokingStatus,
      eOverEPrime,
      hsTroponin
    },
    assessment: {
      compositeScore,
      eventProbPct,
      stage,
      riskLevel,
      myocardialStiffness,
      remodelingAlert
    },
    factorBreakdown: {
      cvfPoints,
      bnpPoints,
      lvefPoints,
      clinicalPoints
    },
    historicalComparison,
    imageAnalysis,
    recommendations,
    modelInfo: {
      engine: 'biomarker-heuristic-scoring-v2',
      isTrainedClinicalModel: false,
      disclaimer:
        'Heuristic clinical-factor scoring tool for educational tracking only. No pre-trained clinical ML model or validated survival predictor is deployed; always review results with a cardiologist.'
    }
  };
}

module.exports = {
  assessCardiacFibrosis
};
