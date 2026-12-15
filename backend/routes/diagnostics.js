/* ==========================================================================
   Route: /api/diagnostics — Wound Optimization, Cardiac Assessment & Logs
   ========================================================================== */

const express = require('express');
const DiagnosticLog = require('../models/DiagnosticLog');
const { protect } = require('../middleware/auth');
const { imageUpload, validateAndInspectImageBuffer } = require('../middleware/upload');
const { validateObjectIdParam, parseSafeQueryDate, sanitizePlainDetails } = require('../middleware/security');
const { optimizeWoundDressing } = require('../services/woundEngine');
const { assessCardiacFibrosis } = require('../services/cardiacEngine');

const router = express.Router();
router.param('id', validateObjectIdParam('id'));

// ── GET /api/diagnostics ──────────────────────────────────────
router.get('/', protect, async (req, res, next) => {
  try {
    const type = typeof req.query.type === 'string' ? req.query.type.trim() : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const limit = req.query.limit;
    const fromParsed = parseSafeQueryDate(req.query.from, false);
    const toParsed = parseSafeQueryDate(req.query.to, true);

    if (!fromParsed.ok || !toParsed.ok) {
      return res.status(400).json({ success: false, message: 'Invalid date filter parameter.' });
    }

    const query = { userId: req.user._id };

    if (type && ['wound', 'cardiac', 'image-diagnosis', 'lab-report'].includes(type)) {
      query.type = type;
    }

    if (fromParsed.value || toParsed.value) {
      query.createdAt = {};
      if (fromParsed.value) query.createdAt.$gte = fromParsed.value;
      if (toParsed.value) query.createdAt.$lte = toParsed.value;
    }

    if (q) {
      const safeRegex = new RegExp(String(q).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      query.$or = [{ title: safeRegex }, { desc: safeRegex }, { result: safeRegex }];
    }

    const maxLimit = Math.min(Math.max(parseInt(limit, 10) || 100, 1), 200);
    const logs = await DiagnosticLog.find(query)
      .sort({ createdAt: -1 })
      .limit(maxLimit);

    return res.json({
      success: true,
      data: logs.map((l) => l.toClientFormat())
    });
  } catch (err) {
    return next(err);
  }
});

// ── POST /api/diagnostics ─────────────────────────────────────
router.post('/', protect, async (req, res, next) => {
  try {
    const { type, title, desc, result, riskLevel, numericScore, summary, recommendations, details } =
      req.body;

    if (!type || !title) {
      return res.status(400).json({ success: false, message: 'Type and title are required.' });
    }

    const log = await DiagnosticLog.create({
      userId: req.user._id,
      type,
      title: String(title).trim(),
      desc: String(desc || '').trim(),
      result: String(result || '').trim(),
      riskLevel: ['Low', 'Moderate', 'High', 'Critical', 'Informational'].includes(riskLevel)
        ? riskLevel
        : 'Informational',
      numericScore: typeof numericScore === 'number' ? numericScore : null,
      summary: String(summary || '').trim(),
      recommendations: Array.isArray(recommendations) ? recommendations.slice(0, 20).map((r) => String(r).slice(0, 500)) : [],
      details: sanitizePlainDetails(details)
    });

    return res.status(201).json({
      success: true,
      message: 'Diagnostic log saved.',
      data: log.toClientFormat()
    });
  } catch (err) {
    return next(err);
  }
});

// ── POST /api/diagnostics/wound/optimize ──────────────────────
router.post('/wound/optimize', protect, async (req, res, next) => {
  try {
    const optimization = optimizeWoundDressing(req.body || {});
    const shouldSave = req.body.save !== false;

    let savedRecord = null;
    if (shouldSave) {
      const f = optimization.formulation;
      const wp = optimization.woundProfile;
      const log = await DiagnosticLog.create({
        userId: req.user._id,
        type: 'wound',
        title: `Wound Dressing Optimization (${wp.woundTypeLabel})`,
        desc: `${f.polymerLabel} (${f.polymerRatio}%) | Glycerol ${f.plasticizerPct}% | Crosslinker ${f.crosslinkerPct}% | Thickness ${f.thicknessMm} mm | Area ${wp.areaCm2} cm²`,
        result: `Fit ${f.fitScore}/100 | Tensile ${f.tensileStrengthMPa} MPa | Swelling ${f.swellingPct}% | Degrad ${f.biodegradationDays}d`,
        riskLevel: optimization.riskLevel,
        numericScore: f.fitScore,
        summary: `Recommended best fit: ${optimization.recommendedComposition.name} (Fit Score ${optimization.recommendedComposition.fitScore}/100).`,
        recommendations: optimization.recommendations,
        modelInfo: optimization.modelInfo,
        woundMetrics: {
          woundType: wp.woundType,
          lengthCm: wp.lengthCm,
          widthCm: wp.widthCm,
          depthCm: wp.depthCm,
          areaCm2: wp.areaCm2,
          exudateLevel: wp.exudateLevel,
          polymer: f.polymer,
          tensileStrengthMPa: f.tensileStrengthMPa,
          swellingPct: f.swellingPct,
          degradationDays: f.biodegradationDays,
          fitScore: f.fitScore
        },
        details: optimization
      });
      savedRecord = log.toClientFormat();
    }

    return res.status(shouldSave ? 201 : 200).json({
      success: true,
      message: shouldSave ? 'Wound dressing optimization computed and saved.' : 'Optimization computed.',
      data: optimization,
      record: savedRecord
    });
  } catch (err) {
    return next(err);
  }
});

// ── POST /api/diagnostics/cardiac/assess ──────────────────────
router.post('/cardiac/assess', protect, imageUpload.single('cardiacImage'), async (req, res, next) => {
  try {
    let imageMeta = null;
    if (req.file && req.file.buffer) {
      imageMeta = validateAndInspectImageBuffer(req.file.buffer, req.file.originalname);
    }

    const priorCardiacLogs = await DiagnosticLog.find({
      userId: req.user._id,
      type: 'cardiac'
    })
      .sort({ createdAt: -1 })
      .limit(10)
      .lean();

    const body = {
      ...req.body,
      diabetes: req.body.diabetes === true || req.body.diabetes === 'true'
    };

    const result = assessCardiacFibrosis(body, imageMeta, priorCardiacLogs);
    const shouldSave = req.body.save !== false && req.body.save !== 'false';

    let savedRecord = null;
    if (shouldSave) {
      const a = result.assessment;
      const inp = result.inputs;
      const log = await DiagnosticLog.create({
        userId: req.user._id,
        type: 'cardiac',
        title: 'Cardiac Fibrosis Risk Assessment',
        desc: `CVF: ${inp.cvfPct}% | NT-proBNP: ${inp.ntProBnp} pg/mL | LVEF: ${inp.lvefPct}% | Age: ${inp.age}`,
        result: `${a.stage} | Score ${a.compositeScore}/100 | Est. 5-Yr Burden ${a.eventProbPct}%`,
        riskLevel: a.riskLevel,
        numericScore: a.compositeScore,
        summary: result.historicalComparison.summary,
        recommendations: result.recommendations,
        modelInfo: result.modelInfo,
        cardiacMetrics: {
          cvfPct: inp.cvfPct,
          ntProBnp: inp.ntProBnp,
          lvefPct: inp.lvefPct,
          riskScore: a.compositeScore,
          eventProbPct: a.eventProbPct,
          stage: a.stage
        },
        imageMeta: imageMeta || undefined,
        details: result
      });
      savedRecord = log.toClientFormat();
    }

    return res.status(shouldSave ? 201 : 200).json({
      success: true,
      message: shouldSave ? 'Cardiac assessment completed and saved.' : 'Cardiac assessment computed.',
      data: result,
      record: savedRecord
    });
  } catch (err) {
    return next(err);
  }
});

// ── DELETE /api/diagnostics/:id ───────────────────────────────
router.delete('/:id', protect, async (req, res, next) => {
  try {
    const log = await DiagnosticLog.findOneAndDelete({
      _id: req.params.id,
      userId: req.user._id
    });

    if (!log) {
      return res.status(404).json({ success: false, message: 'Diagnostic record not found.' });
    }

    return res.json({ success: true, message: 'Diagnostic log deleted.' });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
