/* ==========================================================================
   Route: /api/doctors — Care-Team & Clinic-Configured Clinician Profiles
   ========================================================================== */

const express = require('express');
const Doctor = require('../models/Doctor');
const { protect } = require('../middleware/auth');
const { validateObjectIdParam } = require('../middleware/security');

const router = express.Router();
router.param('id', validateObjectIdParam('id'));

// ── GET /api/doctors ──────────────────────────────────────────
router.get('/', protect, async (req, res, next) => {
  try {
    const specialty = typeof req.query.specialty === 'string' ? req.query.specialty.trim() : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const query = {
      $or: [{ userId: req.user._id }, { isClinicVerified: true }]
    };

    if (specialty && specialty !== 'all') {
      query.specialty = specialty;
    }

    if (q) {
      const regex = new RegExp(String(q).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      query.$and = [
        {
          $or: [
            { name: regex },
            { specialty: regex },
            { clinicOrHospital: regex },
            { city: regex }
          ]
        }
      ];
    }

    const doctors = await Doctor.find(query).sort({ isClinicVerified: -1, createdAt: -1 }).lean();

    return res.json({
      success: true,
      data: doctors
    });
  } catch (err) {
    return next(err);
  }
});

// ── POST /api/doctors — Add Care-Team Specialist ──────────────
router.post('/', protect, async (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim();
    const specialty = String(req.body.specialty || '').trim();

    if (!name || !specialty) {
      return res.status(400).json({
        success: false,
        message: 'Doctor name and specialty are required.'
      });
    }

    const doctor = await Doctor.create({
      userId: req.user._id,
      name,
      specialty,
      clinicOrHospital: String(req.body.clinicOrHospital || '').trim(),
      city: String(req.body.city || '').trim(),
      qualifications: String(req.body.qualifications || '').trim(),
      consultationFee: String(req.body.consultationFee || '').trim(),
      contactInfo: String(req.body.contactInfo || '').trim(),
      bio: String(req.body.bio || '').trim(),
      scheduleNote:
        String(req.body.scheduleNote || '').trim() ||
        'Appointment request subject to direct clinic confirmation',
      isClinicVerified: false
    });

    return res.status(201).json({
      success: true,
      message: `${doctor.name} added to your care team directory.`,
      data: doctor
    });
  } catch (err) {
    return next(err);
  }
});

// ── DELETE /api/doctors/:id ───────────────────────────────────
router.delete('/:id', protect, async (req, res, next) => {
  try {
    const removed = await Doctor.findOneAndDelete({
      _id: req.params.id,
      userId: req.user._id
    });

    if (!removed) {
      return res.status(404).json({
        success: false,
        message: 'Clinician profile not found or cannot be deleted.'
      });
    }

    return res.json({ success: true, message: 'Clinician removed from your care team.' });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
