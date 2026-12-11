/* ==========================================================================
   Model: Appointment — Doctor Consultation Requests & Consent Sharing
   ========================================================================== */

const mongoose = require('mongoose');

const appointmentSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    doctorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Doctor',
      default: null
    },
    doctorName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120
    },
    specialty: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80
    },
    clinicName: {
      type: String,
      trim: true,
      maxlength: 160,
      default: ''
    },
    date: {
      type: String,
      required: true,
      trim: true
    },
    time: {
      type: String,
      required: true,
      trim: true
    },
    consultationType: {
      type: String,
      enum: ['In-Person', 'Teleconsultation'],
      default: 'Teleconsultation'
    },
    reason: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: 'General Consultation'
    },
    status: {
      type: String,
      enum: ['Requested', 'Confirmed', 'Pending', 'Completed', 'Cancelled'],
      default: 'Requested'
    },
    shareMedicalHistory: {
      type: Boolean,
      default: false
    },
    sharedLogIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'DiagnosticLog'
      }
    ],
    consentTimestamp: {
      type: Date,
      default: null
    },
    consultationNotes: {
      type: String,
      trim: true,
      maxlength: 2000,
      default: ''
    }
  },
  {
    timestamps: true
  }
);

appointmentSchema.index({ userId: 1, date: -1, createdAt: -1 });

module.exports = mongoose.model('Appointment', appointmentSchema);
