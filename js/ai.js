/* ================================================================
   AttendAI — AI Analysis Engine (js/ai.js)
   Attendance prediction, alert generation, insight text
================================================================ */
'use strict';

window.AttendAI = (function() {

  /**
   * Legacy statuses retained for records created by earlier AttendAI versions.
   * New absence reasons and approvals are evaluated by AttendPolicy instead.
   */
  const COUNTED_AS_PRESENT = new Set(['present', 'medical', 'duty']);

  /**
   * Analyze attendance for a single subject.
   * @param {Object}   subject     – subject object from SUBJECTS
   * @param {Array}    allRecords  – all attendance records from DB
   * @param {number}   target      – target percentage (e.g. 87)
   * @returns {Object} analysis
   */
  function analyzeSubject(subject, allRecords, target, policy) {
    const id = subject.id;
    const today = new Date(); today.setHours(0,0,0,0);
    const semStart = AttendUtils.strToDate(AttendTimetable.SEMESTER.start);
    const semEnd   = AttendUtils.strToDate(AttendTimetable.SEMESTER.end);

    // Split the semester into elapsed and future date ranges. Clamp both
    // ranges to the configured semester so pre-semester dates are not counted.
    const pastEnd = today < semEnd ? today : semEnd;
    const futureStart = today < semStart ? semStart : AttendUtils.addDays(today, 1);

    const scheduledPast = pastEnd >= semStart
      ? AttendTimetable.countSessionsForSubject(id, semStart, pastEnd)
      : 0;
    const futureTotal = futureStart <= semEnd
      ? AttendTimetable.countSessionsForSubject(id, futureStart, semEnd)
      : 0;

    // Filter records for this subject
    const semStartStr = AttendTimetable.SEMESTER.start;
    const pastEndStr = AttendUtils.dateToStr(pastEnd);
    const subjectRecords = allRecords.filter(r =>
      AttendTimetable.isRecordInActiveSemester(r) &&
      r.subjectId === id &&
      r.date >= semStartStr &&
      r.date <= pastEndStr &&
      AttendTimetable.isSessionScheduled(r.date, r.subjectId, r.sessionKey)
    );

    const attendance = AttendPolicy.calculate(subjectRecords, scheduledPast, policy);
    const pastTotal = attendance.recognizedDenominator;
    const effectiveAttended = attendance.recognizedAttended;
    const currentPct = attendance.recognizedPct;
    const actualPct = attendance.actualPct;
    const absent = attendance.rawAbsent;
    const medical = attendance.rawMedical;
    const duty = attendance.rawOfficial;

    const futureCancelled = allRecords.filter(r =>
      AttendTimetable.isRecordInActiveSemester(r) &&
      r.subjectId === id &&
      r.status === 'cancelled' &&
      r.date >= AttendUtils.dateToStr(futureStart) &&
      r.date <= AttendTimetable.SEMESTER.end &&
      AttendTimetable.isSessionScheduled(r.date, r.subjectId, r.sessionKey)
    ).length;
    const adjustedFutureTotal = Math.max(0, futureTotal - futureCancelled);
    const grandTotal = pastTotal + adjustedFutureTotal;

    // Minimum sessions needed at semester end to reach target
    const minNeeded = Math.ceil(grandTotal * (target / 100));

    // Additional sessions still needed
    const additionalNeeded = Math.max(0, minNeeded - effectiveAttended);

    // Safe misses = future sessions we can skip and still reach target
    const safeMisses = Math.max(0, adjustedFutureTotal - additionalNeeded);

    // Best possible % if we attend every remaining class
    const bestPossible = grandTotal > 0
      ? ((effectiveAttended + adjustedFutureTotal) / grandTotal) * 100
      : 0;

    // Projected % if current trend continues
    const trendRate = pastTotal > 0 ? effectiveAttended / pastTotal : 1;
    const projectedAttended = effectiveAttended + Math.round(adjustedFutureTotal * trendRate);
    const projectedPct = grandTotal > 0 ? (projectedAttended / grandTotal) * 100 : 0;

    // Alert level. Do not mark a student critical before any semester
    // sessions have elapsed; the insight panel will explain that tracking
    // has not started yet.
    let alertLevel = 'safe';
    const pct = currentPct === null ? 0 : currentPct;
    if (currentPct === null) {
      alertLevel = grandTotal > 0 ? 'warning' : 'safe';
    } else if (safeMisses === 0 && pct < target) {
      alertLevel = 'critical';
    } else if (safeMisses <= 2 || pct < target) {
      alertLevel = 'warning';
    }

    return {
      subjectId: id,
      currentPct: currentPct !== null ? AttendUtils.round(currentPct, 1) : null,
      actualPct,
      actualAttended: attendance.actualAttended,
      effectiveAttended,
      rawAbsent: absent,
      rawMedical: medical,
      rawDuty: duty,
      cancelled: attendance.cancelled,
      actualConducted: attendance.actualConducted,
      approvedExceptions: attendance.approvedExceptions,
      approvedCondonationOnly: attendance.approvedCondonationOnly,
      pendingExceptions: attendance.pendingExceptions,
      potentialPct: attendance.potentialPct,
      potentialAvailable: attendance.potentialAvailable,
      potentialNeedsInstitutionPolicy: attendance.potentialNeedsInstitutionPolicy,
      approvedNeedsInstitutionPolicy: attendance.approvedNeedsInstitutionPolicy,
      pastTotal,
      futureTotal: adjustedFutureTotal,
      futureCancelled,
      grandTotal,
      minNeeded,
      additionalNeeded,
      safeMisses,
      bestPossible: AttendUtils.round(bestPossible, 1),
      projectedPct:  AttendUtils.round(projectedPct, 1),
      canReachTarget: bestPossible >= target,
      alertLevel
    };
  }

  /** Analyze all subjects. Returns array of analysis objects. */
  function analyzeAll(allRecords, target, policy) {
    return AttendTimetable.SUBJECTS.map(s => analyzeSubject(s, allRecords, target, policy));
  }

  /**
   * Generate human-readable insight text for a subject analysis.
   */
  function getInsightText(analysis, target) {
    const { currentPct, safeMisses, additionalNeeded, alertLevel,
            pastTotal, futureTotal, canReachTarget, grandTotal } = analysis;

    if (grandTotal === 0) return { icon:'📅', text:'No classes scheduled in the configured semester.', cls:'insight-safe' };

    if (currentPct === null) {
      const text = pastTotal === 0
        ? 'Semester attendance tracking has not started yet. Your schedule is ready.'
        : 'No attendance has been marked yet. Start marking classes to see your insights.';
      return { icon:'📋', text, cls:'insight-warning' };
    }

    if (!canReachTarget) {
      return {
        icon: '❌',
        text: `Cannot reach ${target}% even by attending ALL remaining classes. Current: ${AttendUtils.fmtPct(currentPct)}`,
        cls: 'insight-critical'
      };
    }

    if (alertLevel === 'critical') {
      return {
        icon: '🚨',
        text: `CRITICAL: You must attend every remaining class (${additionalNeeded} more needed). Current: ${AttendUtils.fmtPct(currentPct)}`,
        cls: 'insight-critical'
      };
    }

    if (alertLevel === 'warning') {
      const txt = safeMisses <= 2
        ? `⚠️ Careful! You can only miss ${safeMisses} more class${safeMisses !== 1 ? 'es' : ''} this semester.`
        : `You need ${additionalNeeded} more class${additionalNeeded !== 1 ? 'es' : ''} to reach ${target}%.`;
      return { icon:'⚠️', text:txt, cls:'insight-warning' };
    }

    // Safe
    return {
      icon: '✅',
      text: `On track! You can safely miss up to ${safeMisses} more class${safeMisses !== 1 ? 'es' : ''} this semester.`,
      cls: 'insight-safe'
    };
  }

  /**
   * Build the list of AI alert messages for the notification panel.
   */
  function buildAlertMessages(analyses, target) {
    const msgs = [];
    analyses.forEach(a => {
      const sub = AttendTimetable.getSubject(a.subjectId);
      if (!sub) return;
      const insight = getInsightText(a, target);
      if (a.alertLevel === 'critical') {
        msgs.push({
          level: 'critical',
          subjectName: sub.name,
          subjectCode: sub.code,
          icon: '🚨',
          message: insight.text
        });
      } else if (a.alertLevel === 'warning') {
        msgs.push({
          level: 'warning',
          subjectName: sub.name,
          subjectCode: sub.code,
          icon: '⚠️',
          message: insight.text
        });
      }
    });
    return msgs;
  }

  /**
   * Generate the "weekly need" reminder — how many classes must be attended
   * this week to stay on track, for each subject.
   */
  function getWeeklyTarget(subjectId, allRecords, target, policy) {
    const today = new Date(); today.setHours(0,0,0,0);
    // Monday of current week
    const monday = new Date(today);
    monday.setDate(today.getDate() - (today.getDay() === 0 ? 6 : today.getDay() - 1));
    // Friday
    const friday = new Date(monday); friday.setDate(monday.getDate() + 4);

    const weekSessions = AttendTimetable.countSessionsForSubject(subjectId, monday, friday);
    const weekRecords = allRecords.filter(r =>
      AttendTimetable.isRecordInActiveSemester(r) &&
      r.subjectId === subjectId &&
      r.date >= AttendUtils.dateToStr(monday) &&
      r.date <= AttendUtils.dateToStr(friday) &&
      AttendTimetable.isSessionScheduled(r.date, r.subjectId, r.sessionKey)
    );
    const weekSummary = AttendPolicy.calculate(weekRecords, weekSessions, policy);
    const weekAttended = weekSummary.recognizedAttended;

    return {
      weekSessions: weekSummary.recognizedDenominator,
      weekAttended,
      weekRemaining: Math.max(0, weekSummary.recognizedDenominator - weekAttended)
    };
  }

  /**
   * Compute overall stats across all subjects.
   */
  function getOverallStats(analyses) {
    const totalAttended = analyses.reduce((s,a) => s + a.effectiveAttended, 0);
    const totalActualAttended = analyses.reduce((s,a) => s + (a.actualAttended || 0), 0);
    const totalAbsent = analyses.reduce((s,a) => s + a.rawAbsent, 0);
    const totalScheduled = analyses.reduce((s,a) => s + a.pastTotal, 0);
    const totalActualConducted = analyses.reduce((s,a) => s + (a.actualConducted || 0), 0);
    const totalFuture = analyses.reduce((s,a) => s + a.futureTotal, 0);
    const totalPendingExceptions = analyses.reduce((s,a) => s + (a.pendingExceptions || 0), 0);
    const overallPct = totalScheduled > 0 ? (totalAttended / totalScheduled) * 100 : 0;
    const overallActualPct = totalActualConducted > 0
      ? (totalActualAttended / totalActualConducted) * 100 : 0;

    return {
      overallPct: AttendUtils.round(overallPct, 1),
      overallActualPct: AttendUtils.round(overallActualPct, 1),
      totalAttended,
      totalActualAttended,
      totalAbsent,
      totalPendingExceptions,
      totalScheduled,
      totalFuture
    };
  }

  return {
    analyzeSubject,
    analyzeAll,
    getInsightText,
    buildAlertMessages,
    getWeeklyTarget,
    getOverallStats,
    COUNTED_AS_PRESENT
  };
})();
