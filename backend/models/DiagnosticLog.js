/* ==========================================================================
   Model: DiagnosticLog — Assessments, Scans & Analyzed Medical Reports
   ========================================================================== */

const mongoose = require('mongoose');

const diagnosticLogSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    type: {
      type: String,
      enum: ['wound', 'cardiac', 'image-diagnosis', 'lab-report'],
      required: true
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 180
    },
    desc: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: ''
    },
    result: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: ''
    },
    riskLevel: {
      type: String,
      enum: ['Low', 'Moderate', 'High', 'Critical', 'Informational'],
      default: 'Informational'
    },
    numericScore: {
      type: Number,
      default: null
    },
    summary: {
      type: String,
      trim: true,
      maxlength: 12000,
      default: ''
    },
    recommendations: {
      type: [String],
      default: []
    },
    modelInfo: {
      engine: { type: String, default: 'deterministic-parametric-v1' },
      isTrainedClinicalModel: { type: Boolean, default: false },
      disclaimer: {
        type: String,
        default:
          'Educational and decision-support computation only; not a clinically validated diagnosis.'
      }
    },
    woundMetrics: {
      woundType: String,
      lengthCm: Number,
      widthCm: Number,
      depthCm: Number,
      areaCm2: Number,
      exudateLevel: String,
      polymer: String,
      tensileStrengthMPa: Number,
      swellingPct: Number,
      degradationDays: Number,
      fitScore: Number
    },
    cardiacMetrics: {
      cvfPct: Number,
      ntProBnp: Number,
      lvefPct: Number,
      riskScore: Number,
      eventProbPct: Number,
      stage: String
    },
    imageMeta: {
      originalName: String,
      mimeType: String,
      sizeBytes: Number,
      width: Number,
      height: Number,
      sha256: String
    },
    details: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    }
  },
  {
    timestamps: true
  }
);

diagnosticLogSchema.index({ userId: 1, createdAt: -1 });
diagnosticLogSchema.index({ userId: 1, type: 1, createdAt: -1 });

diagnosticLogSchema.methods.toClientFormat = function toClientFormat() {
  return {
    id: String(this._id),
    type: this.type,
    title: this.title,
    desc: this.desc,
    result: this.result,
    riskLevel: this.riskLevel,
    numericScore: this.numericScore,
    summary: this.summary,
    recommendations: this.recommendations || [],
    modelInfo: this.modelInfo || null,
    woundMetrics: this.woundMetrics || null,
    cardiacMetrics: this.cardiacMetrics || null,
    imageMeta: this.imageMeta || null,
    details: this.details || {},
    date: this.createdAt ? this.createdAt.toISOString().replace('T', ' ').substring(0, 16) : '',
    createdAt: this.createdAt
  };
};

module.exports = mongoose.model('DiagnosticLog', diagnosticLogSchema);
