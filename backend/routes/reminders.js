/* ==========================================================================
   Route: /api/reminders — Health, Medication & Wound Care Reminders
   ========================================================================== */

const express = require('express');
const Reminder = require('../models/Reminder');
const { protect } = require('../middleware/auth');
const { validateObjectIdParam } = require('../middleware/security');

const router = express.Router();
router.param('id', validateObjectIdParam('id'));

// ── GET /api/reminders ────────────────────────────────────────
router.get('/', protect, async (req, res, next) => {
  try {
    const { status, category } = req.query;
    const query = { userId: req.user._id };

    if (status && ['active', 'completed', 'snoozed'].includes(status)) {
      query.status = status;
    }
    if (
      category &&
      ['medication', 'appointment', 'follow-up', 'wound-dressing', 'health-activity'].includes(category)
    ) {
      query.category = category;
    }

    const reminders = await Reminder.find(query).sort({ dueAt: 1 }).limit(100).lean();
    return res.json({ success: true, data: reminders });
  } catch (err) {
    return next(err);
  }
});

// ── POST /api/reminders ───────────────────────────────────────
router.post('/', protect, async (req, res, next) => {
  try {
    const { category, title, notes, dueAt, recurrence, priority } = req.body || {};

    if (!category || !title || !dueAt) {
      return res.status(400).json({
        success: false,
        message: 'Category, title, and due date/time are required.'
      });
    }

    const parsedDue = new Date(dueAt);
    if (Number.isNaN(parsedDue.getTime())) {
      return res.status(400).json({ success: false, message: 'Invalid due date format.' });
    }

    const reminder = await Reminder.create({
      userId: req.user._id,
      category,
      title: String(title).trim(),
      notes: String(notes || '').trim(),
      dueAt: parsedDue,
      recurrence: ['once', 'daily', 'weekly'].includes(recurrence) ? recurrence : 'once',
      priority: ['low', 'medium', 'high'].includes(priority) ? priority : 'medium',
      status: 'active'
    });

    return res.status(201).json({
      success: true,
      message: 'Health reminder created.',
      data: reminder
    });
  } catch (err) {
    return next(err);
  }
});

// ── PATCH /api/reminders/:id ──────────────────────────────────
router.patch('/:id', protect, async (req, res, next) => {
  try {
    const existing = await Reminder.findOne({ _id: req.params.id, userId: req.user._id });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Reminder not found.' });
    }

    if (req.body.title !== undefined) existing.title = String(req.body.title).trim();
    if (req.body.notes !== undefined) existing.notes = String(req.body.notes).trim();
    if (req.body.priority !== undefined) existing.priority = req.body.priority;
    if (req.body.recurrence !== undefined) existing.recurrence = req.body.recurrence;
    if (req.body.dueAt !== undefined) {
      const dt = new Date(req.body.dueAt);
      if (Number.isNaN(dt.getTime())) {
        return res.status(400).json({ success: false, message: 'Invalid dueAt date.' });
      }
      existing.dueAt = dt;
    }

    if (req.body.status !== undefined) {
      if (!['active', 'completed', 'snoozed'].includes(req.body.status)) {
        return res.status(400).json({ success: false, message: 'Invalid reminder status.' });
      }
      existing.status = req.body.status;
      if (req.body.status === 'completed') {
        existing.completedAt = new Date();
      } else if (req.body.status === 'snoozed') {
        const mins = parseInt(req.body.snoozeMinutes, 10) || 60;
        existing.dueAt = new Date(Date.now() + mins * 60 * 1000);
        existing.status = 'active';
      } else {
        existing.completedAt = null;
      }
    }

    await existing.save();
    return res.json({
      success: true,
      message: 'Reminder updated.',
      data: existing
    });
  } catch (err) {
    return next(err);
  }
});

// ── DELETE /api/reminders/:id ─────────────────────────────────
router.delete('/:id', protect, async (req, res, next) => {
  try {
    const removed = await Reminder.findOneAndDelete({
      _id: req.params.id,
      userId: req.user._id
    });

    if (!removed) {
      return res.status(404).json({ success: false, message: 'Reminder not found.' });
    }

    return res.json({ success: true, message: 'Reminder deleted.' });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
