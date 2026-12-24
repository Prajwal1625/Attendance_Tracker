'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

global.window = global.window || {};
require('../js/attendance-policy.js');
const Policy = window.AttendPolicy;

test('default policy is flexible and does not hard-code a university minimum', () => {
  const policy = Policy.defaultPolicy();
  assert.equal(policy.officialMinimum, null);
  assert.equal(policy.policyMode, 'unconfigured');
  assert.equal(Policy.validatePolicy(policy).valid, true);
});

test('actual attendance excludes cancelled sessions from the denominator', () => {
  const result = Policy.calculate([
    { status: 'present' },
    { status: 'absent', absenceReason: 'personal' },
    { status: 'cancelled' }
  ], 3);
  assert.equal(result.actualConducted, 2);
  assert.equal(result.actualAttended, 1);
  assert.equal(result.actualPct, 50);
});

test('legacy medical and duty entries keep their previous credited treatment', () => {
  const result = Policy.calculate([
    { status: 'present' },
    { status: 'medical' },
    { status: 'duty' }
  ], 3);
  assert.equal(result.actualAttended, 3);
  assert.equal(result.actualPct, 100);
});

test('new medical absences are not automatically credited', () => {
  const result = Policy.calculate([
    { status: 'present' },
    { status: 'absent', absenceReason: 'medical', exceptionStatus: 'not_submitted' }
  ], 2);
  assert.equal(result.actualAttended, 1);
  assert.equal(result.recognizedAttended, 1);
  assert.equal(result.actualPct, 50);
  assert.equal(result.pendingExceptions, 0);
});

test('approved exception can count as attended when institution policy says so', () => {
  const policy = Policy.defaultPolicy();
  policy.policyMode = 'institution';
  policy.reasonRules.medical.onApproval = 'count_as_attended';
  const result = Policy.calculate([
    { status: 'present' },
    { status: 'absent', absenceReason: 'medical', exceptionStatus: 'approved' }
  ], 2, policy);
  assert.equal(result.actualPct, 50);
  assert.equal(result.recognizedPct, 100);
  assert.equal(result.approvedCredit, 1);
});

test('approved exception can be excluded from denominator when policy says so', () => {
  const policy = Policy.defaultPolicy();
  policy.reasonRules.official_activity.onApproval = 'exclude_from_denominator';
  const result = Policy.calculate([
    { status: 'present' },
    { status: 'absent', absenceReason: 'official_activity', exceptionStatus: 'approved' }
  ], 2, policy);
  assert.equal(result.actualPct, 50);
  assert.equal(result.recognizedPct, 100);
  assert.equal(result.approvedExcluded, 1);
});

test('condonation-only approval is tracked without changing the percentage', () => {
  const policy = Policy.defaultPolicy();
  policy.reasonRules.medical.onApproval = 'condonation_only';
  const result = Policy.calculate([
    { status: 'present' },
    { status: 'absent', absenceReason: 'medical', exceptionStatus: 'approved' }
  ], 2, policy);
  assert.equal(result.recognizedPct, 50);
  assert.equal(result.approvedCondonationOnly, 1);
});

test('pending request gives a potential scenario only when policy mapping is known', () => {
  const policy = Policy.defaultPolicy();
  policy.reasonRules.medical.onApproval = 'count_as_attended';
  const result = Policy.calculate([
    { status: 'present' },
    { status: 'absent', absenceReason: 'medical', exceptionStatus: 'submitted' }
  ], 2, policy);
  assert.equal(result.actualPct, 50);
  assert.equal(result.potentialPct, 100);
  assert.equal(result.potentialAvailable, true);
});

test('unmapped pending requests never promise a potential attendance percentage', () => {
  const result = Policy.calculate([
    { status: 'present' },
    { status: 'absent', absenceReason: 'medical', exceptionStatus: 'under_review' }
  ], 2);
  assert.equal(result.potentialPct, null);
  assert.equal(result.potentialNeedsInstitutionPolicy, true);
});

test('rejects invalid percentage and unknown adjustment mode', () => {
  const policy = Policy.defaultPolicy();
  policy.personalTarget = 120;
  policy.reasonRules.medical.onApproval = 'automatic_credit';
  assert.equal(Policy.validatePolicy(policy).valid, false);
});

test('ignores non-attendance statuses without granting credit', () => {
  const result = Policy.calculate([
    { status: 'present' },
    { status: 'excused' },
    { status: 'unknown' }
  ], 3);
  assert.equal(result.actualAttended, 1);
  assert.equal(result.actualConducted, 3);
});

test('approved exception requiring institution policy is flagged without automatic credit', () => {
  const result = Policy.calculate([
    { status: 'present' },
    { status: 'absent', absenceReason: 'medical', exceptionStatus: 'approved' }
  ], 2);
  assert.equal(result.actualPct, 50);
  assert.equal(result.recognizedPct, 50);
  assert.equal(result.approvedNeedsInstitutionPolicy, true);
});

test('rejected exception does not enter pending or adjusted attendance', () => {
  const policy = Policy.defaultPolicy();
  policy.reasonRules.medical.onApproval = 'count_as_attended';
  const result = Policy.calculate([
    { status: 'present' },
    { status: 'absent', absenceReason: 'medical', exceptionStatus: 'rejected' }
  ], 2, policy);
  assert.equal(result.pendingExceptions, 0);
  assert.equal(result.recognizedPct, 50);
  assert.equal(result.potentialPct, null);
});

test('evidence availability alone never grants attendance credit', () => {
  const result = Policy.calculate([
    { status: 'present' },
    { status: 'absent', absenceReason: 'medical', proofStatus: 'available', exceptionStatus: 'not_submitted' }
  ], 2);
  assert.equal(result.actualPct, 50);
  assert.equal(result.recognizedPct, 50);
});

test('late is not a separate attendance credit; the faculty outcome must be binary', () => {
  const result = Policy.calculate([
    { status: 'late' },
    { status: 'present' }
  ], 2);
  assert.equal(result.actualAttended, 1);
  assert.equal(result.actualConducted, 2);
  assert.equal(result.actualPct, 50);
});

test('legacy partial and late statuses become full absences, never fractional credit', () => {
  const result = Policy.calculate([
    { status: 'partial', attendanceFraction: 0.5 },
    { status: 'late' }
  ], 2);
  assert.equal(result.actualAttended, 0);
  assert.equal(result.rawAbsent, 2);
  assert.equal(result.actualPct, 0);
});

test('a class outcome contributes either one attended session or zero', () => {
  const result = Policy.calculate([
    { status: 'present' },
    { status: 'absent', absenceReason: 'medical', exceptionStatus: 'not_submitted' }
  ], 2);
  assert.equal(result.actualAttended, 1);
  assert.equal(result.actualConducted, 2);
  assert.equal(result.actualPct, 50);
});
