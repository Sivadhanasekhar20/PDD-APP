/* ==========================================================================
   Model: ChatMessage — Persistent AI Health Assistant Conversations
   ========================================================================== */

const mongoose = require('mongoose');

const chatMessageSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    sessionId: {
      type: String,
      trim: true,
      default: 'default'
    },
    role: {
      type: String,
      enum: ['user', 'assistant'],
      required: true
    },
    content: {
      type: String,
      required: true,
      maxlength: 12000
    },
    triageLevel: {
      type: String,
      enum: ['normal', 'caution', 'emergency'],
      default: 'normal'
    },
    source: {
      type: String,
      enum: ['user', 'gemini', 'clinical-knowledge-engine'],
      default: 'user'
    },
    referencedLogIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'DiagnosticLog'
      }
    ]
  },
  {
    timestamps: true
  }
);

chatMessageSchema.index({ userId: 1, sessionId: 1, createdAt: 1 });

module.exports = mongoose.model('ChatMessage', chatMessageSchema);
