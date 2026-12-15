/* ==========================================================================
   Route: /api/ai — AI Vision Diagnostic Scan (Upload & Base64 Compatible)
   ========================================================================== */

const express = require('express');
const config = require('../config/env');
const DiagnosticLog = require('../models/DiagnosticLog');
const { protect } = require('../middleware/auth');
const { imageUpload } = require('../middleware/upload');
const { sanitizePlainDetails } = require('../middleware/security');
const { analyzeMedicalImage } = require('../services/imageService');

const router = express.Router();

// ── POST /api/ai/vision-scan ──────────────────────────────────
router.post('/vision-scan', protect, imageUpload.single('image'), async (req, res, next) => {
  try {
    const { imageBase64, preset = 'ulcer', clinicalContext = '', autoSave } = req.body || {};

    let imageBuffer = req.file?.buffer || null;
    let originalName = req.file?.originalname || 'uploaded-scan.png';

    if (!imageBuffer && imageBase64) {
      const cleaned = String(imageBase64).replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
      if (cleaned.length > Math.ceil((config.MAX_UPLOAD_BYTES * 4) / 3) + 128) {
        return res.status(413).json({ success: false, message: 'Encoded image exceeds 10 MB limit.' });
      }
      imageBuffer = Buffer.from(cleaned, 'base64');
      originalName = 'canvas-or-base64-upload';
    }

    const analysis = await analyzeMedicalImage({
      imageBuffer,
      originalName,
      preset,
      clinicalContext
    });

    let savedRecord = null;
    if (autoSave === true || autoSave === 'true') {
      const d = analysis.data;
      const safeClamp = (val, max) => String(val || '').trim().slice(0, max);
      const log = await DiagnosticLog.create({
        userId: req.user._id,
        type: 'image-diagnosis',
        title: safeClamp(d.title || 'AI Vision Diagnostic Scan', 180),
        desc: safeClamp(`${analysis.source} | ${d.etiology || preset}`, 1000),
        result: safeClamp(`${d.severity} | ${d.confidence}`, 1000),
        riskLevel: ['Low', 'Moderate', 'High', 'Critical', 'Informational'].includes(d.riskLevel)
          ? d.riskLevel
          : 'Informational',
        summary: safeClamp(analysis.disclaimer, 11800),
        recommendations: d.recommendations || [],
        modelInfo: {
          engine: analysis.source,
          isTrainedClinicalModel: false,
          disclaimer: analysis.disclaimer
        },
        imageMeta: analysis.imageMeta || undefined,
        details: sanitizePlainDetails(d)
      });
      savedRecord = log.toClientFormat();
    }

    return res.json({
      success: true,
      source: analysis.source,
      model: analysis.model || null,
      isTrainedClinicalModel: analysis.isTrainedClinicalModel,
      warning: analysis.warning || null,
      disclaimer: analysis.disclaimer,
      imageMeta: analysis.imageMeta,
      data: analysis.data,
      record: savedRecord
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
