/* ==========================================================================
   Service: Parametric Wound Dressing Optimization Engine
   NOTE: Deterministic materials-engineering estimation model (not a trained ML model).
   ========================================================================== */

const POLYMER_PROFILES = {
  chitosan: {
    label: 'Chitosan Matrix',
    baseTensile: 19.5,
    baseElongation: 42,
    baseSwelling: 210,
    baseWvtr: 1750,
    baseDegradDays: 14,
    inherentAntibac: 55
  },
  alginate: {
    label: 'Sodium Alginate Matrix',
    baseTensile: 13.8,
    baseElongation: 58,
    baseSwelling: 330,
    baseWvtr: 2250,
    baseDegradDays: 10,
    inherentAntibac: 20
  },
  collagen: {
    label: 'Collagen Bio-Matrix',
    baseTensile: 15.5,
    baseElongation: 48,
    baseSwelling: 270,
    baseWvtr: 1950,
    baseDegradDays: 9,
    inherentAntibac: 18
  },
  cellulose: {
    label: 'Bacterial Cellulose',
    baseTensile: 27.0,
    baseElongation: 30,
    baseSwelling: 165,
    baseWvtr: 1450,
    baseDegradDays: 21,
    inherentAntibac: 15
  },
  'chitosan-alginate': {
    label: 'Chitosan-Alginate Polyelectrolyte Blend',
    baseTensile: 18.2,
    baseElongation: 54,
    baseSwelling: 285,
    baseWvtr: 2050,
    baseDegradDays: 13,
    inherentAntibac: 46
  }
};

const ADDITIVE_PROFILES = {
  silver: { label: 'Silver Nanoparticles (AgNPs)', antibacBoost: 42, drugReleaseNote: 'Sustained broad-spectrum antimicrobial ion release' },
  honey: { label: 'Medical-Grade Manuka Honey', antibacBoost: 32, drugReleaseNote: 'Osmotic moist-bed support & mild antimicrobial activity' },
  curcumin: { label: 'Curcumin Bio-Extract', antibacBoost: 26, drugReleaseNote: 'Anti-inflammatory antioxidant release profile' },
  none: { label: 'Pure Unloaded Matrix', antibacBoost: 0, drugReleaseNote: 'Passive moisture and physical barrier protection only' }
};

const WOUND_PROFILES = {
  'diabetic-ulcer': { label: 'Diabetic Foot Ulcer', idealSwelling: [220, 340], idealTensile: 16, idealWvtr: [1700, 2300], idealDegrad: [10, 18] },
  'surgical-incision': { label: 'Surgical Incision', idealSwelling: [150, 240], idealTensile: 18, idealWvtr: [1500, 2100], idealDegrad: [7, 14] },
  'pressure-injury': { label: 'Pressure Injury / Ulcer', idealSwelling: [240, 360], idealTensile: 15, idealWvtr: [1800, 2400], idealDegrad: [10, 18] },
  'venous-ulcer': { label: 'Venous Leg Ulcer', idealSwelling: [260, 380], idealTensile: 14, idealWvtr: [1900, 2500], idealDegrad: [9, 16] },
  'partial-burn': { label: 'Partial-Thickness Burn', idealSwelling: [200, 310], idealTensile: 12, idealWvtr: [1800, 2400], idealDegrad: [7, 14] },
  abrasion: { label: 'Superficial Abrasion', idealSwelling: [140, 240], idealTensile: 12, idealWvtr: [1400, 2000], idealDegrad: [5, 10] }
};

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function round(val, decimals = 1) {
  const factor = Math.pow(10, decimals);
  return Math.round(val * factor) / factor;
}

function evaluateCandidate(spec, woundSpec, exudateLevel, infectionRisk) {
  const profile = POLYMER_PROFILES[spec.polymer] || POLYMER_PROFILES.chitosan;
  const additive = ADDITIVE_PROFILES[spec.additive] || ADDITIVE_PROFILES.none;

  const ratioFactor = 0.8 + (clamp(spec.polymerRatio, 30, 100) / 100) * 0.25;
  const thicknessFactor = 0.72 + clamp(spec.thicknessMm, 0.2, 4.0) * 0.22;

  const tensileStrengthMPa = round(
    clamp(
      profile.baseTensile *
        ratioFactor *
        (1 + spec.crosslinkerPct * 0.24) *
        (1 - spec.plasticizerPct * 0.012) *
        (0.88 + spec.thicknessMm * 0.08),
      3.5,
      48
    ),
    1
  );

  const elongationPct = round(
    clamp(
      profile.baseElongation *
        (1 + spec.plasticizerPct * 0.028) *
        (1 - spec.crosslinkerPct * 0.11),
      10,
      190
    ),
    1
  );

  const swellingPct = Math.round(
    clamp(
      (profile.baseSwelling + spec.plasticizerPct * 2.8 - spec.crosslinkerPct * 28) *
        (1 + (spec.thicknessMm - 1.0) * 0.07),
      75,
      480
    )
  );

  const wvtrGmd = Math.round(
    clamp(
      profile.baseWvtr * (1 + spec.plasticizerPct * 0.005) / (0.85 + spec.thicknessMm * 0.14),
      650,
      3400
    )
  );

  const biodegradationDays = Math.round(
    clamp(
      profile.baseDegradDays *
        (1 + spec.crosslinkerPct * 0.28) *
        (1 - spec.plasticizerPct * 0.006) *
        thicknessFactor,
      3,
      42
    )
  );

  const antimicrobialIndex = Math.round(
    clamp(profile.inherentAntibac + additive.antibacBoost + (spec.polymer === 'chitosan' ? 5 : 0), 5, 98)
  );

  // Score how well this candidate matches wound requirements
  let fitScore = 100;
  const targetExudateOffset = exudateLevel === 'high' ? 45 : exudateLevel === 'low' ? -40 : 0;
  const idealSwellMid = (woundSpec.idealSwelling[0] + woundSpec.idealSwelling[1]) / 2 + targetExudateOffset;
  fitScore -= Math.min(30, Math.abs(swellingPct - idealSwellMid) * 0.14);

  if (tensileStrengthMPa < woundSpec.idealTensile) {
    fitScore -= Math.min(20, (woundSpec.idealTensile - tensileStrengthMPa) * 1.6);
  }
  const idealWvtrMid = (woundSpec.idealWvtr[0] + woundSpec.idealWvtr[1]) / 2;
  fitScore -= Math.min(18, Math.abs(wvtrGmd - idealWvtrMid) * 0.015);

  if (infectionRisk === 'high' && antimicrobialIndex < 70) {
    fitScore -= 18;
  } else if (infectionRisk === 'moderate' && antimicrobialIndex < 45) {
    fitScore -= 10;
  }

  return {
    name: `${profile.label} + ${additive.label}`,
    polymer: spec.polymer,
    polymerLabel: profile.label,
    polymerRatio: spec.polymerRatio,
    plasticizerPct: spec.plasticizerPct,
    crosslinkerPct: spec.crosslinkerPct,
    thicknessMm: spec.thicknessMm,
    additive: spec.additive,
    additiveLabel: additive.label,
    tensileStrengthMPa,
    elongationPct,
    swellingPct,
    wvtrGmd,
    biodegradationDays,
    antimicrobialIndex,
    drugReleaseNote: additive.drugReleaseNote,
    fitScore: Math.round(clamp(fitScore, 15, 99))
  };
}

/**
 * Run parametric wound dressing optimization and compare candidate blends.
 */
function optimizeWoundDressing(rawInput = {}) {
  const woundType = WOUND_PROFILES[rawInput.woundType] ? rawInput.woundType : 'diabetic-ulcer';
  const woundSpec = WOUND_PROFILES[woundType];

  const lengthCm = clamp(Number(rawInput.lengthCm) || 3.5, 0.2, 40);
  const widthCm = clamp(Number(rawInput.widthCm) || 2.5, 0.2, 40);
  const depthCm = clamp(Number(rawInput.depthCm) || 0.4, 0.05, 10);
  const exudateLevel = ['low', 'moderate', 'high'].includes(rawInput.exudateLevel)
    ? rawInput.exudateLevel
    : 'moderate';
  const infectionRisk = ['low', 'moderate', 'high'].includes(rawInput.infectionRisk)
    ? rawInput.infectionRisk
    : 'moderate';

  const polymer = POLYMER_PROFILES[rawInput.polymer] ? rawInput.polymer : 'chitosan';
  const polymerRatio = clamp(Number(rawInput.polymerRatio) || 75, 30, 100);
  const plasticizerPct = clamp(Number(rawInput.plasticizerPct ?? rawInput.glycerol) || 20, 5, 45);
  const crosslinkerPct = clamp(Number(rawInput.crosslinkerPct ?? rawInput.crosslinker) || 1.5, 0.2, 4.0);
  const thicknessMm = clamp(Number(rawInput.thicknessMm) || 1.2, 0.2, 4.0);
  const additive = ADDITIVE_PROFILES[rawInput.additive] ? rawInput.additive : 'silver';

  const areaCm2 = round(lengthCm * widthCm * 0.785, 2); // elliptical wound bed approximation
  const volumeCm3 = round(areaCm2 * depthCm, 2);

  const userSpec = {
    polymer,
    polymerRatio,
    plasticizerPct,
    crosslinkerPct,
    thicknessMm,
    additive
  };
  const current = evaluateCandidate(userSpec, woundSpec, exudateLevel, infectionRisk);

  // Evaluate 3 benchmark candidate combinations tailored to the wound exudate/infection profile
  const recommendedAdditive = infectionRisk === 'low' ? (additive === 'none' ? 'honey' : additive) : 'silver';
  const candidateSpecs = [
    {
      polymer: exudateLevel === 'high' ? 'alginate' : 'chitosan-alginate',
      polymerRatio: 70,
      plasticizerPct: 22,
      crosslinkerPct: 1.4,
      thicknessMm: exudateLevel === 'high' ? 1.8 : 1.3,
      additive: recommendedAdditive
    },
    {
      polymer: 'collagen',
      polymerRatio: 80,
      plasticizerPct: 18,
      crosslinkerPct: 1.6,
      thicknessMm: 1.2,
      additive: infectionRisk === 'high' ? 'silver' : 'honey'
    },
    {
      polymer: 'cellulose',
      polymerRatio: 85,
      plasticizerPct: 25,
      crosslinkerPct: 1.2,
      thicknessMm: 1.0,
      additive: infectionRisk === 'high' ? 'silver' : 'curcumin'
    }
  ];

  const comparisons = [
    { label: 'Selected Formulation', isCurrent: true, ...current },
    ...candidateSpecs.map((spec, idx) => ({
      label: `Candidate ${String.fromCharCode(65 + idx)}`,
      isCurrent: false,
      ...evaluateCandidate(spec, woundSpec, exudateLevel, infectionRisk)
    }))
  ];

  const bestCandidate = [...comparisons].sort((a, b) => b.fitScore - a.fitScore)[0];

  const recommendations = [];
  if (exudateLevel === 'high' && current.swellingPct < 240) {
    recommendations.push(
      `Increase hydrophilicity (e.g., Sodium Alginate or Chitosan-Alginate blend with ~22% glycerol) to handle high exudate absorption.`
    );
  }
  if (current.tensileStrengthMPa < 10) {
    recommendations.push(
      `Tensile strength (${current.tensileStrengthMPa} MPa) is relatively fragile; increase crosslinker ratio slightly or film thickness to >= 1.2 mm.`
    );
  }
  if (current.elongationPct < 35) {
    recommendations.push(
      `Film elasticity (${current.elongationPct}%) is rigid; raising glycerol plasticizer to 20–25% improves conformability over joints.`
    );
  }
  if (infectionRisk === 'high' && current.antimicrobialIndex < 75) {
    recommendations.push(
      `High infection risk detected: pairing a Chitosan base with Silver Nanoparticles or medical-grade Manuka Honey provides stronger antimicrobial barrier support.`
    );
  }
  if (depthCm >= 1.0) {
    recommendations.push(
      `Deep wound cavity (${depthCm} cm): ensure primary cavity contact/packing and clinician review before applying occlusive sheet dressings.`
    );
  }
  if (recommendations.length === 0) {
    recommendations.push(
      `Current ${current.polymerLabel} formulation is balanced for ${woundSpec.label.toLowerCase()} mechanical compliance and moist healing.`
    );
  }

  const riskLevel =
    infectionRisk === 'high' || depthCm >= 1.5
      ? 'High'
      : exudateLevel === 'high' || current.fitScore < 65
        ? 'Moderate'
        : 'Low';

  return {
    woundProfile: {
      woundType,
      woundTypeLabel: woundSpec.label,
      lengthCm,
      widthCm,
      depthCm,
      areaCm2,
      volumeCm3,
      exudateLevel,
      infectionRisk
    },
    formulation: current,
    recommendedComposition: bestCandidate,
    comparisons,
    riskLevel,
    recommendations,
    modelInfo: {
      engine: 'parametric-biopolymer-simulator-v2',
      isTrainedClinicalModel: false,
      disclaimer:
        'Deterministic materials-science parametric model for formulation exploration only. No pre-trained clinical ML model is used; confirm wound dressing choices with a qualified healthcare provider.'
    }
  };
}

module.exports = {
  optimizeWoundDressing,
  POLYMER_PROFILES,
  WOUND_PROFILES
};
