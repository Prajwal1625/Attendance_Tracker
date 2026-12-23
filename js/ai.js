/* ================================================================
   AttendAI — AI Analysis Engine (js/ai.js)
   Attendance prediction, alert generation, insight text
================================================================ */
'use strict';

window.AttendAI = (function() {

  /**
   * Statuses that count as "attended" in the eyes of VTU rules.
   * Medical Leave and Duty Leave (with proper documentation) are
   * counted as attended in most colleges.
   */
  const COUNTED_AS_PRESENT = new Set(['present', 'medical', 'duty']);

  /**
   * Analyze attendance for a single subject.
   * @param {Object}   subject     – subject object from SUBJECTS
   * @param {Array}    allRecords  – all attendance records from DB
   * @param {number}   target      – target percentage (e.g. 87)
   * @returns {Object} analysis
   */
  function analyzeSubject(subject, allRecords, target) {
    const id = subject.id;
    const today = new Date(); today.setHours(0,0,0,0);
    const semStart = AttendUtils.strToDate(AttendTimetable.SEMESTER.start);
    const semEnd   = AttendUtils.strToDate(AttendTimetable.SEMESTER.end);

    // Split the semester into elapsed and future date ranges. Clamp both
    // ranges to the configured semester so pre-semester dates are not counted.
    const pastEnd = today < semEnd ? today : semEnd;
    const futureStart = today < semStart ? semStart : AttendUtils.addDays(today, 1);

    const pastTotal = pastEnd >= semStart
      ? AttendTimetable.countSessionsForSubject(id, semStart, pastEnd)
      : 0;
    const futureTotal = futureStart <= semEnd
      ? AttendTimetable.countSessionsForSubject(id, futureStart, semEnd)
      : 0;
    const grandTotal = pastTotal + futureTotal;

    // Filter records for this subject
    const semStartStr = AttendTimetable.SEMESTER.start;
    const pastEndStr = AttendUtils.dateToStr(pastEnd);
    const subjectRecords = allRecords.filter(r =>
      r.subjectId === id &&
      r.date >= semStartStr &&
      r.date <= pastEndStr &&
      AttendTimetable.isSessionScheduled(r.date, r.subjectId, r.sessionKey)
    );

    let attended = 0, absent = 0, medical = 0, duty = 0;
    subjectRecords.forEach(r => {
      if (r.status === 'present') attended++;
      else if (r.status === 'absent')  absent++;
      else if (r.status === 'medical') { medical++; attended++; }
      else if (r.status === 'duty')    { duty++;    attended++; }
    });
    // Total effective attended (present + medical + duty)
    const effectiveAttended = attended; // already accumulated above

    // Current percentage (of past sessions)
    const currentPct = pastTotal > 0 ? (effectiveAttended / pastTotal) * 100 : null;

    // Minimum sessions needed at semester end to reach target
    const minNeeded = Math.ceil(grandTotal * (target / 100));

    // Additional sessions still needed
    const additionalNeeded = Math.max(0, minNeeded - effectiveAttended);

    // Safe misses = future sessions we can skip and still reach target
    const safeMisses = Math.max(0, futureTotal - additionalNeeded);

    // Best possible % if we attend every remaining class
    const bestPossible = grandTotal > 0
      ? ((effectiveAttended + futureTotal) / grandTotal) * 100
      : 0;

    // Projected % if current trend continues
    const trendRate = pastTotal > 0 ? effectiveAttended / pastTotal : 1;
    const projectedAttended = effectiveAttended + Math.round(futureTotal * trendRate);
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
      effectiveAttended,
      rawAbsent: absent,
      rawMedical: medical,
      rawDuty: duty,
      pastTotal,
      futureTotal,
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
  function analyzeAll(allRecords, target) {
    return AttendTimetable.SUBJECTS.map(s => analyzeSubject(s, allRecords, target));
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
  function getWeeklyTarget(subjectId, allRecords, target) {
    const today = new Date(); today.setHours(0,0,0,0);
    // Monday of current week
    const monday = new Date(today);
    monday.setDate(today.getDate() - (today.getDay() === 0 ? 6 : today.getDay() - 1));
    // Friday
    const friday = new Date(monday); friday.setDate(monday.getDate() + 4);

    const weekSessions = AttendTimetable.countSessionsForSubject(subjectId, monday, friday);
    const weekAttended = allRecords.filter(r =>
      r.subjectId === subjectId &&
      COUNTED_AS_PRESENT.has(r.status) &&
      r.date >= AttendUtils.dateToStr(monday) &&
      r.date <= AttendUtils.dateToStr(friday) &&
      AttendTimetable.isSessionScheduled(r.date, r.subjectId, r.sessionKey)
    ).length;

    return { weekSessions, weekAttended, weekRemaining: weekSessions - weekAttended };
  }

  /**
   * Compute overall stats across all subjects.
   */
  function getOverallStats(analyses) {
    const totalAttended  = analyses.reduce((s,a) => s + a.effectiveAttended, 0);
    const totalAbsent    = analyses.reduce((s,a) => s + a.rawAbsent, 0);
    const totalScheduled = analyses.reduce((s,a) => s + a.pastTotal, 0);
    const totalFuture    = analyses.reduce((s,a) => s + a.futureTotal, 0);
    const overallPct     = totalScheduled > 0 ? (totalAttended / totalScheduled) * 100 : 0;

    return {
      overallPct: AttendUtils.round(overallPct, 1),
      totalAttended,
      totalAbsent,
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
