/* ==========================================================================
   Model: Reminder — Medication, Wound Care & Follow-Up Health Reminders
   ========================================================================== */

const mongoose = require('mongoose');

const reminderSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    category: {
      type: String,
      enum: ['medication', 'appointment', 'follow-up', 'wound-dressing', 'health-activity'],
      required: true
    },
    title: {
      type: String,
      required: [true, 'Reminder title is required'],
      trim: true,
      maxlength: 160
    },
    notes: {
      type: String,
      trim: true,
      maxlength: 600,
      default: ''
    },
    dueAt: {
      type: Date,
      required: [true, 'Due date and time are required']
    },
    recurrence: {
      type: String,
      enum: ['once', 'daily', 'weekly'],
      default: 'once'
    },
    priority: {
      type: String,
      enum: ['low', 'medium', 'high'],
      default: 'medium'
    },
    status: {
      type: String,
      enum: ['active', 'completed', 'snoozed'],
      default: 'active'
    },
    completedAt: {
      type: Date,
      default: null
    }
  },
  {
    timestamps: true
  }
);

reminderSchema.index({ userId: 1, status: 1, dueAt: 1 });

module.exports = mongoose.model('Reminder', reminderSchema);
