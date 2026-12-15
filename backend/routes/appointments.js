/* ==========================================================================
   Route: /api/appointments — Consultation Requests, Consent & Notes
   ========================================================================== */

const express = require('express');
const mongoose = require('mongoose');
const Appointment = require('../models/Appointment');
const DiagnosticLog = require('../models/DiagnosticLog');
const Doctor = require('../models/Doctor');
const { protect } = require('../middleware/auth');
const { validateObjectIdParam } = require('../middleware/security');

const router = express.Router();
router.param('id', validateObjectIdParam('id'));

// ── GET /api/appointments ─────────────────────────────────────
router.get('/', protect, async (req, res, next) => {
  try {
    const appointments = await Appointment.find({ userId: req.user._id })
      .populate('sharedLogIds', 'title type riskLevel result createdAt')
      .sort({ createdAt: -1 })
      .lean();

    return res.json({ success: true, data: appointments });
  } catch (err) {
    return next(err);
  }
});

// ── POST /api/appointments ────────────────────────────────────
router.post('/', protect, async (req, res, next) => {
  try {
    const {
      doctorId,
      doctorName,
      specialty,
      clinicName,
      date,
      time,
      consultationType,
      reason,
      shareMedicalHistory,
      sharedLogIds,
      consultationNotes
    } = req.body || {};

    let resolvedDoctorName = String(doctorName || '').trim();
    let resolvedSpecialty = String(specialty || '').trim() || 'General Medicine';
    let resolvedClinic = String(clinicName || '').trim();
    let resolvedDoctorId = null;

    if (doctorId) {
      if (!mongoose.isValidObjectId(doctorId)) {
        return res.status(400).json({ success: false, message: 'Invalid doctor identifier.' });
      }
      const doctor = await Doctor.findOne({
        _id: doctorId,
        $or: [{ userId: req.user._id }, { isClinicVerified: true }]
      }).lean();
      if (!doctor) {
        return res.status(404).json({ success: false, message: 'Selected clinician not found.' });
      }
      resolvedDoctorId = doctor._id;
      resolvedDoctorName = doctor.name;
      resolvedSpecialty = doctor.specialty;
      resolvedClinic = doctor.clinicOrHospital || resolvedClinic;
    }

    if (!resolvedDoctorName || !date || !time) {
      return res.status(400).json({
        success: false,
        message: 'Clinician name, preferred date, and preferred time are required.'
      });
    }

    let verifiedLogIds = [];
    const consentGiven = Boolean(shareMedicalHistory);
    if (consentGiven && Array.isArray(sharedLogIds) && sharedLogIds.length > 0) {
      const validIds = sharedLogIds.filter((id) => mongoose.isValidObjectId(id));
      const ownedLogs = validIds.length
        ? await DiagnosticLog.find({
            _id: { $in: validIds },
            userId: req.user._id
          })
            .select('_id')
            .lean()
        : [];
      verifiedLogIds = ownedLogs.map((l) => l._id);
    }

    const appt = await Appointment.create({
      userId: req.user._id,
      doctorId: resolvedDoctorId,
      doctorName: resolvedDoctorName,
      specialty: resolvedSpecialty,
      clinicName: resolvedClinic,
      date: String(date).trim(),
      time: String(time).trim(),
      consultationType:
        consultationType === 'In-Person' ? 'In-Person' : 'Teleconsultation',
      reason: String(reason || '').trim() || 'General Consultation',
      status: 'Requested',
      shareMedicalHistory: consentGiven,
      sharedLogIds: verifiedLogIds,
      consentTimestamp: consentGiven ? new Date() : null,
      consultationNotes: String(consultationNotes || '').trim()
    });

    const populated = await Appointment.findById(appt._id)
      .populate('sharedLogIds', 'title type riskLevel result createdAt')
      .lean();

    return res.status(201).json({
      success: true,
      message: `Consultation request created for ${resolvedDoctorName}.`,
      data: populated
    });
  } catch (err) {
    return next(err);
  }
});

// ── PATCH /api/appointments/:id ───────────────────────────────
router.patch('/:id', protect, async (req, res, next) => {
  try {
    const validStatuses = ['Requested', 'Confirmed', 'Pending', 'Completed', 'Cancelled'];
    const updates = {};

    if (req.body.status !== undefined) {
      if (!validStatuses.includes(req.body.status)) {
        return res.status(400).json({ success: false, message: 'Invalid status value.' });
      }
      updates.status = req.body.status;
    }

    if (req.body.consultationNotes !== undefined) {
      updates.consultationNotes = String(req.body.consultationNotes).trim();
    }

    if (req.body.shareMedicalHistory !== undefined) {
      const consent = Boolean(req.body.shareMedicalHistory);
      updates.shareMedicalHistory = consent;
      updates.consentTimestamp = consent ? new Date() : null;
      if (!consent) {
        updates.sharedLogIds = [];
      } else if (Array.isArray(req.body.sharedLogIds)) {
        const validIds = req.body.sharedLogIds.filter((id) => mongoose.isValidObjectId(id));
        const ownedLogs = validIds.length
          ? await DiagnosticLog.find({
              _id: { $in: validIds },
              userId: req.user._id
            })
              .select('_id')
              .lean()
          : [];
        updates.sharedLogIds = ownedLogs.map((l) => l._id);
      }
    }

    const appt = await Appointment.findOneAndUpdate(
      { _id: req.params.id, userId: req.user._id },
      { $set: updates },
      { returnDocument: 'after', runValidators: true }
    )
      .populate('sharedLogIds', 'title type riskLevel result createdAt')
      .lean();

    if (!appt) {
      return res.status(404).json({ success: false, message: 'Consultation not found.' });
    }

    return res.json({
      success: true,
      message: 'Consultation updated.',
      data: appt
    });
  } catch (err) {
    return next(err);
  }
});

// ── DELETE /api/appointments/:id ──────────────────────────────
router.delete('/:id', protect, async (req, res, next) => {
  try {
    const appt = await Appointment.findOneAndDelete({
      _id: req.params.id,
      userId: req.user._id
    });

    if (!appt) {
      return res.status(404).json({ success: false, message: 'Consultation not found.' });
    }

    return res.json({ success: true, message: 'Consultation cancelled and removed.' });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
