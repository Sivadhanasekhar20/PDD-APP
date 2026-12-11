/* ==========================================================================
   Model: User — Patient Account, Clinical Profile & Session Security
   ========================================================================== */

const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Name is required'],
      trim: true,
      minlength: [2, 'Name must be at least 2 characters'],
      maxlength: [120, 'Name cannot exceed 120 characters']
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^\S+@\S+\.\S+$/, 'Please enter a valid email address']
    },
    passwordHash: {
      type: String,
      required: [true, 'Password is required'],
      minlength: 8,
      select: false
    },
    phone: {
      type: String,
      trim: true,
      maxlength: [32, 'Phone number is too long'],
      default: ''
    },
    bio: {
      type: String,
      trim: true,
      maxlength: [600, 'Medical bio cannot exceed 600 characters'],
      default: ''
    },
    age: {
      type: Number,
      min: [0, 'Age cannot be negative'],
      max: [130, 'Age seems invalid'],
      default: null
    },
    biologicalSex: {
      type: String,
      enum: ['Unspecified', 'Female', 'Male', 'Other'],
      default: 'Unspecified'
    },
    bloodGroup: {
      type: String,
      enum: ['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'],
      default: ''
    },
    allergies: {
      type: String,
      trim: true,
      maxlength: [400, 'Allergies note cannot exceed 400 characters'],
      default: ''
    },
    chronicConditions: {
      type: String,
      trim: true,
      maxlength: [500, 'Conditions note cannot exceed 500 characters'],
      default: ''
    },
    emergencyContact: {
      type: String,
      trim: true,
      maxlength: [160, 'Emergency contact note cannot exceed 160 characters'],
      default: ''
    },
    role: {
      type: String,
      enum: ['patient', 'admin'],
      default: 'patient'
    },
    tokenVersion: {
      type: Number,
      default: 0
    },
    lastLoginAt: {
      type: Date,
      default: null
    }
  },
  {
    timestamps: true
  }
);

userSchema.pre('save', async function hashPasswordIfModified(next) {
  if (!this.isModified('passwordHash')) return next();
  this.passwordHash = await bcrypt.hash(this.passwordHash, 12);
  next();
});

userSchema.methods.verifyPassword = function verifyPassword(candidatePassword) {
  return bcrypt.compare(candidatePassword, this.passwordHash);
};

userSchema.methods.toJSON = function sanitizeUserJson() {
  const obj = this.toObject();
  delete obj.passwordHash;
  delete obj.__v;
  return obj;
};

module.exports = mongoose.model('User', userSchema);
