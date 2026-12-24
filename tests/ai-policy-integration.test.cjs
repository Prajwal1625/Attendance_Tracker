'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

global.window = global;

function dateOnly(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return y + '-' + m + '-' + d;
}
function parseDate(value) {
  const parts = value.split('-').map(Number);
  return new Date(parts[0], parts[1] - 1, parts[2]);
}
function addDays(date, days) {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  result.setHours(0, 0, 0, 0);
  return result;
}
function startOfDay(date) {
  const result = new Date(date);
  result.setHours(0, 0, 0, 0);
  return result;
}

const today = startOfDay(new Date());
const semesterStart = dateOnly(addDays(today, -3));
const semesterEnd = dateOnly(addDays(today, 3));

global.AttendUtils = {
  dateToStr: dateOnly,
  strToDate: parseDate,
  addDays,
  round: (value, digits = 0) => {
    const factor = Math.pow(10, digits);
    return Math.round((value + Number.EPSILON) * factor) / factor;
  },
  fmtPct: value => Number(value).toFixed(1) + '%'
};
global.AttendTimetable = {
  SEMESTER: { id: 'semester-test-1', start: semesterStart, end: semesterEnd },
  SUBJECTS: [{ id: 'S1' }],
  countSessionsForSubject: (subjectId, fromDate, toDate) => {
    return toDate <= today ? 4 : 2;
  },
  isSessionScheduled: () => true,
  isRecordInActiveSemester: record => Boolean(record && record.date >= semesterStart && record.date <= semesterEnd && (!record.semesterId || record.semesterId === 'semester-test-1')),
  getSubject: () => ({ name: 'Subject One', code: 'S1' })
};
require('../js/attendance-policy.js');
global.AttendPolicy = window.AttendPolicy;
require('../js/ai.js');

const AttendanceAI = window.AttendAI;
const tomorrow = dateOnly(addDays(today, 1));
const pastDay1 = dateOnly(addDays(today, -2));
const pastDay2 = dateOnly(addDays(today, -1));

test('AI analysis keeps actual and policy-recognized attendance separate', () => {
  const records = [
    { date: pastDay1, subjectId: 'S1', sessionKey: 'S1_1', status: 'present' },
    { date: pastDay2, subjectId: 'S1', sessionKey: 'S1_2', status: 'absent', absenceReason: 'medical', exceptionStatus: 'submitted' },
    { date: dateOnly(addDays(today, -1)), subjectId: 'S1', sessionKey: 'S1_3', status: 'cancelled' }
  ];
  const policy = global.AttendPolicy.defaultPolicy();
  policy.reasonRules.medical.onApproval = 'count_as_attended';
  const result = AttendanceAI.analyzeSubject({ id: 'S1' }, records, 75, policy);
  assert.equal(result.actualPct, 33.33);
  assert.equal(result.currentPct, 33.3);
  assert.equal(result.potentialPct, 66.67);
  assert.equal(result.pendingExceptions, 1);
  assert.equal(result.cancelled, 1);
});

test('future cancelled sessions are removed from the forecast denominator', () => {
  const records = [
    { date: tomorrow, subjectId: 'S1', sessionKey: 'S1_future_cancel', status: 'cancelled' }
  ];
  const result = AttendanceAI.analyzeSubject({ id: 'S1' }, records, 75, global.AttendPolicy.defaultPolicy());
  assert.equal(result.futureCancelled, 1);
  assert.equal(result.futureTotal, 1);
});
