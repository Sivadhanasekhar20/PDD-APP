/* ==========================================================================
   Route: /api/profile — View & Update Patient Clinical Profile
   ========================================================================== */

const express = require('express');
const User = require('../models/User');
const { protect } = require('../middleware/auth');

const router = express.Router();

// ── GET /api/profile ──────────────────────────────────────────
router.get('/', protect, async (req, res, next) => {
  try {
    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }
    return res.json({ success: true, user });
  } catch (err) {
    return next(err);
  }
});

// ── PUT /api/profile ──────────────────────────────────────────
router.put('/', protect, async (req, res, next) => {
  try {
    const updateFields = {};
    const stringFields = [
      'name',
      'phone',
      'bio',
      'biologicalSex',
      'bloodGroup',
      'allergies',
      'chronicConditions',
      'emergencyContact'
    ];

    for (const key of stringFields) {
      if (req.body[key] !== undefined) {
        updateFields[key] = String(req.body[key]).trim();
      }
    }

    if (req.body.age !== undefined) {
      if (req.body.age === '' || req.body.age === null) {
        updateFields.age = null;
      } else {
        const parsedAge = Number(req.body.age);
        if (Number.isNaN(parsedAge) || parsedAge < 0 || parsedAge > 130) {
          return res.status(400).json({
            success: false,
            message: 'Age must be a valid number between 0 and 130.'
          });
        }
        updateFields.age = Math.round(parsedAge);
      }
    }

    const updatedUser = await User.findByIdAndUpdate(
      req.user._id,
      { $set: updateFields },
      { returnDocument: 'after', runValidators: true }
    );

    return res.json({
      success: true,
      message: 'Profile updated successfully.',
      user: updatedUser
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
