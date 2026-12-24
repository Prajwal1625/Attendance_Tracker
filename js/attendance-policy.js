/* ================================================================
   AttendAI — Flexible Attendance Policy Engine
   Keeps actual attendance, approved adjustments and planning
   scenarios separate. No university rule is hard-coded here.
================================================================ */
'use strict';

window.AttendPolicy = (function () {
  const SCHEMA_VERSION = 1;
  const APPROVAL_ADJUSTMENTS = new Set([
    'institution_decides',
    'count_as_attended',
    'exclude_from_denominator',
    'condonation_only',
    'no_adjustment'
  ]);
  const PENDING_STATES = new Set(['submitted', 'under_review']);

  const REASONS = {
    medical: 'Medical reason',
    official_activity: 'NSS / NCC / sports / official activity',
    emergency: 'Emergency / unavoidable reason',
    personal: 'Personal reason',
    other: 'Other'
  };

  function defaultPolicy() {
    return {
      schemaVersion: SCHEMA_VERSION,
      policyMode: 'unconfigured',
      institution: {
        name: '',
        policyName: '',
        effectiveFrom: '',
        reference: '',
        verified: false
      },
      officialMinimum: null,
      personalTarget: 87,
      partialAttendanceCredit: 0.5,
      reasonRules: {
        medical: { eligibleForReview: true, requiresEvidence: false, onApproval: 'institution_decides' },
        official_activity: { eligibleForReview: true, requiresEvidence: false, onApproval: 'institution_decides' },
        emergency: { eligibleForReview: true, requiresEvidence: false, onApproval: 'institution_decides' },
        personal: { eligibleForReview: false, requiresEvidence: false, onApproval: 'no_adjustment' },
        other: { eligibleForReview: true, requiresEvidence: false, onApproval: 'institution_decides' }
      }
    };
  }

  function validatePolicy(policy) {
    const errors = [];
    if (!policy || typeof policy !== 'object' || Array.isArray(policy)) {
      return { valid: false, errors: ['Policy must be an object.'] };
    }
    if (policy.schemaVersion !== SCHEMA_VERSION) errors.push('Unsupported policy schema version.');
    if (!['unconfigured', 'institution', 'personal'].includes(policy.policyMode)) {
      errors.push('Policy mode must be unconfigured, institution or personal.');
    }
    if (policy.officialMinimum !== null && policy.officialMinimum !== undefined &&
        (!Number.isFinite(policy.officialMinimum) || policy.officialMinimum < 0 || policy.officialMinimum > 100)) {
      errors.push('Official minimum must be empty or between 0 and 100.');
    }
    if (!Number.isFinite(policy.personalTarget) || policy.personalTarget < 0 || policy.personalTarget > 100) {
      errors.push('Personal planning target must be between 0 and 100.');
    }
    if (!Number.isFinite(policy.partialAttendanceCredit) ||
        policy.partialAttendanceCredit < 0 || policy.partialAttendanceCredit > 1) {
      errors.push('Partial attendance credit must be between 0 and 1.');
    }
    if (!policy.reasonRules || typeof policy.reasonRules !== 'object' || Array.isArray(policy.reasonRules)) {
      errors.push('Reason rules are required.');
    } else {
      Object.keys(REASONS).forEach((reason) => {
        const rule = policy.reasonRules[reason];
        if (!rule || typeof rule !== 'object') {
          errors.push('Missing policy rule for ' + reason + '.');
          return;
        }
        if (typeof rule.eligibleForReview !== 'boolean') {
          errors.push('Review eligibility for ' + reason + ' must be true or false.');
        }
        if (typeof rule.requiresEvidence !== 'boolean') {
          errors.push('Evidence requirement for ' + reason + ' must be true or false.');
        }
        if (!APPROVAL_ADJUSTMENTS.has(rule.onApproval)) {
          errors.push('Unsupported approval adjustment for ' + reason + '.');
        }
      });
    }
    return { valid: errors.length === 0, errors };
  }

  function normalizePolicy(policy) {
    const base = defaultPolicy();
    const merged = {
      ...base,
      ...(policy || {}),
      institution: { ...base.institution, ...((policy && policy.institution) || {}) },
      reasonRules: { ...base.reasonRules, ...((policy && policy.reasonRules) || {}) }
    };
    Object.keys(REASONS).forEach((reason) => {
      merged.reasonRules[reason] = {
        ...base.reasonRules[reason],
        ...((policy && policy.reasonRules && policy.reasonRules[reason]) || {})
      };
    });
    const result = validatePolicy(merged);
    if (!result.valid) {
      const error = new Error('Invalid attendance policy: ' + result.errors.join(' '));
      error.validation = result;
      throw error;
    }
    return merged;
  }

  function getRule(policy, reason) {
    const key = Object.prototype.hasOwnProperty.call(REASONS, reason) ? reason : 'other';
    return policy.reasonRules[key];
  }

  function addAdjustment(state, mode) {
    if (mode === 'count_as_attended') state.credit += 1;
    else if (mode === 'exclude_from_denominator') state.excluded += 1;
    else if (mode === 'condonation_only') state.condonation += 1;
    else if (mode === 'institution_decides') state.unknown = true;
  }

  /**
   * Calculate a subject's attendance from session records.
   * scheduledPast includes past timetable sessions, including those
   * explicitly marked cancelled. Unmarked scheduled sessions remain in
   * the denominator as not-yet-recorded/absent for planning purposes.
   */
  function calculate(records, scheduledPast, policyInput) {
    const policy = normalizePolicy(policyInput || defaultPolicy());
    const sessions = Array.isArray(records) ? records : [];
    const scheduled = Math.max(0, Number.isFinite(scheduledPast) ? scheduledPast : 0);

    let actualAttended = 0;
    let cancelled = 0;
    let rawAbsent = 0;
    let rawMedical = 0;
    let rawOfficial = 0;
    let partialSessions = 0;
    let approvedExceptions = 0;
    let pendingExceptions = 0;

    const approved = { credit: 0, excluded: 0, condonation: 0, unknown: false };
    const potential = { credit: 0, excluded: 0, condonation: 0, unknown: false };

    sessions.forEach((record) => {
      if (!record || typeof record !== 'object') return;
      if (record.status === 'cancelled') {
        cancelled += 1;
        return;
      }
      if (record.status === 'present') {
        actualAttended += 1;
        return;
      }
      // Preserve the legacy app's historical Medical/Duty treatment.
      if (record.status === 'medical') {
        actualAttended += 1;
        rawMedical += 1;
        return;
      }
      if (record.status === 'duty') {
        actualAttended += 1;
        rawOfficial += 1;
        return;
      }
      if (record.status === 'partial') {
        const fraction = Number.isFinite(record.attendanceFraction)
          ? Math.max(0, Math.min(1, record.attendanceFraction))
          : policy.partialAttendanceCredit;
        actualAttended += fraction;
        partialSessions += 1;
        return;
      }
      if (record.status !== 'absent') return;

      rawAbsent += 1;
      const reason = record.absenceReason || 'other';
      if (reason === 'medical') rawMedical += 1;
      if (reason === 'official_activity') rawOfficial += 1;

      const rule = getRule(policy, reason);
      const exceptionStatus = record.exceptionStatus || 'not_submitted';

      if (exceptionStatus === 'approved') {
        approvedExceptions += 1;
        addAdjustment(approved, rule.onApproval);
      } else if (PENDING_STATES.has(exceptionStatus) && rule.eligibleForReview) {
        pendingExceptions += 1;
        addAdjustment(potential, rule.onApproval);
      }
    });

    const actualConducted = Math.max(0, scheduled - cancelled);
    const actualPct = actualConducted > 0
      ? (actualAttended / actualConducted) * 100
      : null;

    const recognizedDenominator = Math.max(0, actualConducted - approved.excluded);
    const recognizedAttended = actualAttended + approved.credit;
    const recognizedPct = recognizedDenominator > 0
      ? (recognizedAttended / recognizedDenominator) * 100
      : null;

    let potentialPct = null;
    let potentialAvailable = false;
    if (pendingExceptions > 0 && !potential.unknown) {
      const potentialDenominator = Math.max(0, recognizedDenominator - potential.excluded);
      const potentialAttended = recognizedAttended + potential.credit;
      potentialPct = potentialDenominator > 0
        ? (potentialAttended / potentialDenominator) * 100
        : null;
      potentialAvailable = true;
    }

    return {
      scheduledPast: scheduled,
      cancelled,
      actualConducted,
      actualAttended,
      actualPct: actualPct === null ? null : round(actualPct, 2),
      recognizedDenominator,
      recognizedAttended,
      recognizedPct: recognizedPct === null ? null : round(recognizedPct, 2),
      approvedCredit: approved.credit,
      approvedExcluded: approved.excluded,
      approvedCondonationOnly: approved.condonation,
      approvedExceptions,
      pendingExceptions,
      potentialPct: potentialPct === null ? null : round(potentialPct, 2),
      potentialAvailable,
      potentialNeedsInstitutionPolicy: potential.unknown,
      approvedNeedsInstitutionPolicy: approved.unknown,
      rawAbsent,
      rawMedical,
      rawOfficial,
      partialSessions
    };
  }

  function round(value, digits) {
    const factor = Math.pow(10, digits || 0);
    return Math.round((value + Number.EPSILON) * factor) / factor;
  }

  return {
    SCHEMA_VERSION,
    REASONS,
    APPROVAL_ADJUSTMENTS: Array.from(APPROVAL_ADJUSTMENTS),
    defaultPolicy,
    validatePolicy,
    normalizePolicy,
    calculate
  };
})();
