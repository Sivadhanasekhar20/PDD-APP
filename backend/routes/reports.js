/* ==========================================================================
   Route: /api/reports — Medical Report Analyzer, Search & PDF Export
   ========================================================================== */

const express = require('express');
const DiagnosticLog = require('../models/DiagnosticLog');
const Appointment = require('../models/Appointment');
const Reminder = require('../models/Reminder');
const { protect } = require('../middleware/auth');
const { reportUpload, validateAndInspectImageBuffer } = require('../middleware/upload');
const { analyzeMedicalReport } = require('../services/reportParser');
const {
  generateDiagnosticPdfBuffer,
  generateHealthSummaryPdfBuffer
} = require('../services/pdfService');

const router = express.Router();

// ── GET /api/reports — Filter & Search Patient Reports ────────
router.get('/', protect, async (req, res, next) => {
  try {
    const { type, q, from, to, riskLevel } = req.query;
    const query = { userId: req.user._id };

    if (type && type !== 'all') {
      query.type = type;
    }
    if (riskLevel && riskLevel !== 'all') {
      query.riskLevel = riskLevel;
    }
    if (from || to) {
      query.createdAt = {};
      if (from) query.createdAt.$gte = new Date(from);
      if (to) {
        const end = new Date(to);
        end.setHours(23, 59, 59, 999);
        query.createdAt.$lte = end;
      }
    }
    if (q && String(q).trim()) {
      const regex = new RegExp(String(q).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      query.$or = [{ title: regex }, { desc: regex }, { result: regex }, { summary: regex }];
    }

    const logs = await DiagnosticLog.find(query).sort({ createdAt: -1 }).limit(150);

    return res.json({
      success: true,
      data: logs.map((l) => l.toClientFormat())
    });
  } catch (err) {
    return next(err);
  }
});

// ── POST /api/reports/analyze — Analyze & Archive Lab/Medical Report
router.post('/analyze', protect, reportUpload.single('file'), async (req, res, next) => {
  try {
    const text = String(req.body.text || '').trim();
    const customTitle = String(req.body.title || '').trim();
    const file = req.file || null;

    if (!text && !file) {
      return res.status(400).json({
        success: false,
        message: 'Provide report text or upload a report file (TXT, CSV, JSON, PNG, JPG, WEBP).'
      });
    }

    let imageMeta = null;
    let mimeType = file?.mimetype || 'text/plain';
    if (file && mimeType.startsWith('image/')) {
      imageMeta = validateAndInspectImageBuffer(file.buffer, file.originalname);
      mimeType = imageMeta.mimeType;
    }

    const analysis = await analyzeMedicalReport({
      text,
      fileBuffer: file?.buffer || null,
      fileName: customTitle || file?.originalname || 'Medical Report',
      mimeType
    });

    const safeClamp = (val, max) => String(val || '').trim().slice(0, max);
    const resultText =
      analysis.extractedMarkerCount > 0
        ? `${analysis.extractedMarkerCount} markers (${analysis.flaggedCount} outside typical range)`
        : 'Archived report summary';

    const log = await DiagnosticLog.create({
      userId: req.user._id,
      type: 'lab-report',
      title: safeClamp(customTitle || analysis.title, 180),
      desc: safeClamp(`${analysis.extractedMarkerCount} marker(s) parsed | ${analysis.flaggedCount} flagged`, 1000),
      result: safeClamp(resultText, 1000),
      riskLevel: analysis.riskLevel,
      numericScore: analysis.extractedMarkerCount,
      summary: safeClamp(analysis.summary, 11800),
      recommendations: analysis.recommendations,
      modelInfo: {
        engine: analysis.source,
        isTrainedClinicalModel: false,
        disclaimer: analysis.disclaimer
      },
      imageMeta: imageMeta || undefined,
      details: analysis
    });

    return res.status(201).json({
      success: true,
      message: 'Medical report analyzed and saved.',
      data: analysis,
      record: log.toClientFormat()
    });
  } catch (err) {
    return next(err);
  }
});

// ── GET /api/reports/summary/pdf — Export Full Health Summary PDF
router.get('/summary/pdf', protect, async (req, res, next) => {
  try {
    const [logs, appointments, reminders] = await Promise.all([
      DiagnosticLog.find({ userId: req.user._id }).sort({ createdAt: -1 }).limit(50).lean(),
      Appointment.find({ userId: req.user._id }).sort({ createdAt: -1 }).limit(30).lean(),
      Reminder.find({ userId: req.user._id }).sort({ dueAt: 1 }).limit(30).lean()
    ]);

    const pdfBuffer = await generateHealthSummaryPdfBuffer(req.user, logs, appointments, reminders);
    const safeName = (req.user.name || 'Patient').replace(/[^a-zA-Z0-9_-]+/g, '_');

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="GRAVITY_HealthSummary_${safeName}.pdf"`);
    return res.send(pdfBuffer);
  } catch (err) {
    return next(err);
  }
});

// ── GET /api/reports/:id/pdf — Download Individual PDF Report
router.get('/:id/pdf', protect, async (req, res, next) => {
  try {
    const log = await DiagnosticLog.findOne({
      _id: req.params.id,
      userId: req.user._id
    }).lean();

    if (!log) {
      return res.status(404).json({ success: false, message: 'Medical report not found.' });
    }

    const pdfBuffer = await generateDiagnosticPdfBuffer(req.user, log);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="GRAVITY_Report_${log._id}.pdf"`);
    return res.send(pdfBuffer);
  } catch (err) {
    return next(err);
  }
});

// ── DELETE /api/reports/:id — Delete Report ───────────────────
router.delete('/:id', protect, async (req, res, next) => {
  try {
    const deleted = await DiagnosticLog.findOneAndDelete({
      _id: req.params.id,
      userId: req.user._id
    });

    if (!deleted) {
      return res.status(404).json({ success: false, message: 'Report not found.' });
    }

    return res.json({ success: true, message: 'Medical report deleted.' });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
