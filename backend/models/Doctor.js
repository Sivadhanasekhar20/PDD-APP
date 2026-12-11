/* ==========================================================================
   Model: Doctor — Clinic-Configured & Patient Care-Team Specialists
   ========================================================================== */

const mongoose = require('mongoose');

const doctorSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true
    },
    name: {
      type: String,
      required: [true, 'Clinician name is required'],
      trim: true,
      maxlength: 120
    },
    specialty: {
      type: String,
      required: [true, 'Specialty is required'],
      trim: true,
      maxlength: 80
    },
    clinicOrHospital: {
      type: String,
      trim: true,
      maxlength: 160,
      default: ''
    },
    city: {
      type: String,
      trim: true,
      maxlength: 80,
      default: ''
    },
    qualifications: {
      type: String,
      trim: true,
      maxlength: 160,
      default: ''
    },
    consultationFee: {
      type: String,
      trim: true,
      maxlength: 60,
      default: ''
    },
    contactInfo: {
      type: String,
      trim: true,
      maxlength: 160,
      default: ''
    },
    bio: {
      type: String,
      trim: true,
      maxlength: 500,
      default: ''
    },
    consultationModes: {
      type: [String],
      default: ['In-Person', 'Teleconsultation']
    },
    scheduleNote: {
      type: String,
      trim: true,
      maxlength: 160,
      default: 'Appointment request subject to clinic confirmation'
    },
    isClinicVerified: {
      type: Boolean,
      default: false
    }
  },
  {
    timestamps: true
  }
);

doctorSchema.index({ userId: 1, specialty: 1, createdAt: -1 });

module.exports = mongoose.model('Doctor', doctorSchema);
