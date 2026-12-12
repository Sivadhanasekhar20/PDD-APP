/* ==========================================================================
   Route: /api/chat — AI Healthcare Chatbot & Persistent Conversation History
   ========================================================================== */

const express = require('express');
const ChatMessage = require('../models/ChatMessage');
const DiagnosticLog = require('../models/DiagnosticLog');
const Reminder = require('../models/Reminder');
const { protect } = require('../middleware/auth');
const { generateAssistantReply } = require('../services/chatbotService');

const router = express.Router();

// ── GET /api/chat/history ─────────────────────────────────────
router.get('/history', protect, async (req, res, next) => {
  try {
    const sessionId = String(req.query.sessionId || 'default').trim().slice(0, 64);
    const messages = await ChatMessage.find({
      userId: req.user._id,
      sessionId
    })
      .sort({ createdAt: 1 })
      .limit(100)
      .lean();

    return res.json({ success: true, data: messages });
  } catch (err) {
    return next(err);
  }
});

// ── POST /api/chat/message ────────────────────────────────────
router.post('/message', protect, async (req, res, next) => {
  try {
    const message = String(req.body.message || '').trim();
    const sessionId = String(req.body.sessionId || 'default').trim().slice(0, 64);

    if (!message) {
      return res.status(400).json({ success: false, message: 'Message cannot be empty.' });
    }
    if (message.length > 2000) {
      return res.status(400).json({ success: false, message: 'Message exceeds 2000 character limit.' });
    }

    const [recentLogs, reminders, history] = await Promise.all([
      DiagnosticLog.find({ userId: req.user._id }).sort({ createdAt: -1 }).limit(8).lean(),
      Reminder.find({ userId: req.user._id, status: 'active' }).sort({ dueAt: 1 }).limit(10).lean(),
      ChatMessage.find({ userId: req.user._id, sessionId }).sort({ createdAt: -1 }).limit(10).lean()
    ]);

    const reply = await generateAssistantReply({
      message,
      user: req.user,
      recentLogs,
      reminders,
      history: [...history].reverse()
    });

    const userMsg = await ChatMessage.create({
      userId: req.user._id,
      sessionId,
      role: 'user',
      content: message,
      triageLevel: reply.triageLevel,
      source: 'user'
    });

    const assistantMsg = await ChatMessage.create({
      userId: req.user._id,
      sessionId,
      role: 'assistant',
      content: String(reply.content || '').slice(0, 11800),
      triageLevel: reply.triageLevel,
      source: reply.source,
      referencedLogIds: reply.referencedLogIds || []
    });

    return res.status(201).json({
      success: true,
      data: {
        userMessage: userMsg,
        assistantMessage: assistantMsg
      }
    });
  } catch (err) {
    return next(err);
  }
});

// ── DELETE /api/chat/history ──────────────────────────────────
router.delete('/history', protect, async (req, res, next) => {
  try {
    const sessionId = String(req.query.sessionId || 'default').trim().slice(0, 64);
    await ChatMessage.deleteMany({ userId: req.user._id, sessionId });
    return res.json({ success: true, message: 'Chat history cleared.' });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
