/* ==========================================================================
   Route: /api/dashboard — Smart Patient Dashboard Aggregations
   ========================================================================== */

const express = require('express');
const DiagnosticLog = require('../models/DiagnosticLog');
const Appointment = require('../models/Appointment');
const Reminder = require('../models/Reminder');
const { protect } = require('../middleware/auth');

const router = express.Router();

function buildPersonalizedRecommendations({ user, logs, reminders, appointments }) {
  const recs = [];

  const latestCardiac = logs.find((l) => l.type === 'cardiac');
  if (latestCardiac) {
    if (latestCardiac.riskLevel === 'High' || latestCardiac.riskLevel === 'Critical') {
      recs.push({
        priority: 'high',
        title: 'Cardiology Follow-Up Recommended',
        detail: `Your most recent cardiac fibrosis assessment (${latestCardiac.result}) indicated ${latestCardiac.riskLevel} burden. Consider scheduling or reviewing it with a cardiologist.`
      });
    } else {
      recs.push({
        priority: 'normal',
        title: 'Maintain Cardiac Tracking Cadence',
        detail: `Latest cardiac score is ${latestCardiac.cardiacMetrics?.riskScore ?? latestCardiac.numericScore ?? 'recorded'}. Continue tracking NT-proBNP and blood pressure periodically.`
      });
    }
  } else {
    recs.push({
      priority: 'normal',
      title: 'Establish a Cardiac Baseline',
      detail: 'Run a Cardiac Fibrosis Assessment to track CVF, NT-proBNP, and LVEF trends over time.'
    });
  }

  const latestWound = logs.find((l) => l.type === 'wound');
  if (latestWound && latestWound.woundMetrics) {
    recs.push({
      priority: latestWound.riskLevel === 'High' ? 'high' : 'normal',
      title: 'Active Wound Care Monitoring',
      detail: `Latest wound formulation (${latestWound.woundMetrics.polymer}) targeted a ${latestWound.woundMetrics.areaCm2} cm² wound bed. Log dressing changes in Health Reminders.`
    });
  }

  const now = new Date();
  const overdueReminders = reminders.filter(
    (r) => r.status === 'active' && new Date(r.dueAt) < now
  );
  if (overdueReminders.length > 0) {
    recs.push({
      priority: 'high',
      title: `${overdueReminders.length} Overdue Health Reminder(s)`,
      detail: `Review "${overdueReminders[0].title}" and mark completed or snooze in Health Reminders.`
    });
  }

  if (!user.allergies || !user.emergencyContact) {
    recs.push({
      priority: 'low',
      title: 'Complete Clinical Safety Profile',
      detail: 'Add allergy history and an emergency contact in your Patient Profile so exported PDF reports are complete.'
    });
  }

  if (appointments.length > 0) {
    const nextAppt = appointments.find((a) => a.status !== 'Cancelled' && a.status !== 'Completed');
    if (nextAppt) {
      recs.push({
        priority: 'normal',
        title: 'Upcoming Consultation Preparation',
        detail: `Upcoming consult with ${nextAppt.doctorName} on ${nextAppt.date} at ${nextAppt.time}. Download your PDF summary beforehand.`
      });
    }
  }

  return recs.slice(0, 5);
}

// ── GET /api/dashboard/summary ────────────────────────────────
router.get('/summary', protect, async (req, res, next) => {
  try {
    const userId = req.user._id;

    const [logs, appointments, reminders] = await Promise.all([
      DiagnosticLog.find({ userId }).sort({ createdAt: -1 }).limit(100).lean(),
      Appointment.find({ userId }).sort({ createdAt: -1 }).limit(50).lean(),
      Reminder.find({ userId }).sort({ dueAt: 1 }).limit(50).lean()
    ]);

    const woundLogs = logs.filter((l) => l.type === 'wound');
    const cardiacLogs = logs.filter((l) => l.type === 'cardiac');
    const visionLogs = logs.filter((l) => l.type === 'image-diagnosis');
    const labLogs = logs.filter((l) => l.type === 'lab-report');
    const activeReminders = reminders.filter((r) => r.status === 'active');
    const activeAppointments = appointments.filter((a) => a.status !== 'Cancelled');

    const woundProgress = [...woundLogs]
      .reverse()
      .slice(-8)
      .map((l) => ({
        date: l.createdAt ? new Date(l.createdAt).toISOString().substring(0, 10) : '',
        areaCm2: l.woundMetrics?.areaCm2 ?? null,
        fitScore: l.woundMetrics?.fitScore ?? l.numericScore ?? null,
        tensileStrengthMPa: l.woundMetrics?.tensileStrengthMPa ?? null,
        polymer: l.woundMetrics?.polymer || 'n/a'
      }));

    const cardiacHistory = [...cardiacLogs]
      .reverse()
      .slice(-8)
      .map((l) => ({
        date: l.createdAt ? new Date(l.createdAt).toISOString().substring(0, 10) : '',
        riskScore: l.cardiacMetrics?.riskScore ?? l.numericScore ?? null,
        cvfPct: l.cardiacMetrics?.cvfPct ?? null,
        lvefPct: l.cardiacMetrics?.lvefPct ?? null,
        ntProBnp: l.cardiacMetrics?.ntProBnp ?? null,
        stage: l.cardiacMetrics?.stage || l.riskLevel
      }));

    const recentReports = logs.slice(0, 6).map((l) => ({
      id: String(l._id),
      type: l.type,
      title: l.title,
      desc: l.desc,
      result: l.result,
      riskLevel: l.riskLevel || 'Informational',
      date: l.createdAt ? new Date(l.createdAt).toISOString().replace('T', ' ').substring(0, 16) : ''
    }));

    const mergedActivities = [
      ...logs.slice(0, 6).map((l) => ({
        kind: 'diagnostic',
        module: l.type,
        title: l.title,
        subtitle: l.result || l.desc,
        timestamp: l.createdAt
      })),
      ...appointments.slice(0, 4).map((a) => ({
        kind: 'appointment',
        module: 'consultation',
        title: `Consultation: ${a.doctorName}`,
        subtitle: `${a.date} ${a.time} • ${a.status}`,
        timestamp: a.createdAt
      })),
      ...reminders.slice(0, 4).map((r) => ({
        kind: 'reminder',
        module: r.category,
        title: `Reminder: ${r.title}`,
        subtitle: `${r.status} • Due ${new Date(r.dueAt).toISOString().substring(0, 16).replace('T', ' ')}`,
        timestamp: r.createdAt
      }))
    ]
      .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
      .slice(0, 8);

    const recommendations = buildPersonalizedRecommendations({
      user: req.user,
      logs,
      reminders,
      appointments
    });

    return res.json({
      success: true,
      data: {
        counts: {
          totalAssessments: logs.length,
          woundCount: woundLogs.length,
          cardiacCount: cardiacLogs.length,
          visionCount: visionLogs.length,
          labReportCount: labLogs.length,
          activeRemindersCount: activeReminders.length,
          upcomingAppointmentsCount: activeAppointments.length
        },
        woundProgress,
        cardiacHistory,
        recentReports,
        upcomingReminders: activeReminders.slice(0, 5),
        upcomingAppointments: activeAppointments.slice(0, 5),
        recentActivities: mergedActivities,
        recommendations
      }
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
