'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

global.window = global.window || {};
require('../js/academic-config.js');
global.AttendAcademics = window.AttendAcademics;
require('../js/utils.js');
global.AttendUtils = window.AttendUtils;
require('../js/timetable.js');

const Timetable = window.AttendTimetable;

function config() {
  return {
    schemaVersion: 1,
    profile: {
      id: 'student-1',
      name: 'A Student',
      institution: 'Example College',
      program: 'B.Tech',
      branch: 'Information Technology',
      batch: 'A'
    },
    semester: {
      id: 'sem-2-2026',
      number: 2,
      name: 'Semester II',
      academicYear: '2026-27',
      start: '2026-07-01',
      end: '2026-12-20',
      targetAttendance: 87
    },
    subjects: [
      { id: 'IT201', name: 'Data Structures', shortName: 'DS', credits: 4 },
      { id: 'IT202', name: 'Database Systems', shortName: 'DBMS', credits: 4 }
    ],
    weeklySchedule: {
      1: [
        { subjectId: 'IT201', start: '09:00', end: '09:55', type: 'T', batch: 'A' },
        { subjectId: 'IT202', start: '09:00', end: '09:55', type: 'T', batch: 'B' }
      ],
      3: [
        { subjectId: 'IT202', start: '11:00', end: '12:50', type: 'L', batch: null }
      ]
    },
    holidays: []
  };
}

test('active timetable can be replaced by an institution-specific academic configuration', () => {
  const saved = Timetable.setAcademicConfig(config());
  assert.equal(Timetable.SEMESTER.name, 'Semester II');
  assert.deepEqual(Timetable.SUBJECTS.map(subject => subject.id), ['IT201', 'IT202']);
  assert.equal(saved.profile.institution, 'Example College');
});

test('batch selection filters parallel cohort sessions from the active schedule', () => {
  Timetable.setAcademicConfig(config());
  Timetable.setBatch('A');
  const monday = new Date(2026, 6, 6);
  const sessions = Timetable.getSessionsForDate(monday);
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].subjectId, 'IT201');

  Timetable.setBatch('B');
  const batchB = Timetable.getSessionsForDate(monday);
  assert.equal(batchB.length, 1);
  assert.equal(batchB[0].subjectId, 'IT202');
});

test('weekly timetable pattern remains visible when a particular date has an override', () => {
  Timetable.setAcademicConfig(config());
  Timetable.setBatch('A');
  Timetable.setDateOverride('2026-07-06', []);
  assert.equal(Timetable.getSessionsForDate(new Date(2026, 6, 6)).length, 0);
  assert.equal(Timetable.getSessionsForDay(1).length, 1);
});

test('attendance record semester IDs isolate otherwise overlapping semester dates', () => {
  Timetable.setAcademicConfig(config());
  const activeId = Timetable.SEMESTER.id;
  assert.equal(Timetable.isRecordInActiveSemester({
    date: '2026-08-01',
    semesterId: activeId
  }), true);
  assert.equal(Timetable.isRecordInActiveSemester({
    date: '2026-08-01',
    semesterId: 'semester-from-another-cohort'
  }), false);
  assert.equal(Timetable.isRecordInActiveSemester({
    date: '2026-08-01'
  }), true);
  assert.equal(Timetable.isRecordInActiveSemester({
    date: '2027-01-01'
  }), false);
});

test('exports the currently active dynamic timetable as a reusable academic configuration', () => {
  Timetable.setAcademicConfig(config());
  const exported = Timetable.getAcademicConfig({ name: 'Updated Student', batch: 'A' });
  assert.equal(exported.profile.name, 'Updated Student');
  assert.equal(exported.semester.name, 'Semester II');
  assert.equal(exported.weeklySchedule['3'][0].subjectId, 'IT202');
});
