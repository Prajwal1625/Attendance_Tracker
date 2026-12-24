'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

global.window = global.window || {};
require('../js/academic-config.js');

const Academics = window.AttendAcademics;

function validConfig() {
  return {
    schemaVersion: 1,
    profile: {
      id: 'student-1',
      name: 'A Student',
      institution: 'Example Institute',
      university: 'Example University',
      program: 'B.E.',
      branch: 'Computer Science'
    },
    semester: {
      id: '2026-sem-1',
      number: 1,
      name: 'Semester I',
      academicYear: '2026-27',
      start: '2026-07-01',
      end: '2026-12-01',
      targetAttendance: 75
    },
    subjects: [
      { id: 'CS101', name: 'Programming Fundamentals', credits: 4 },
      { id: 'MA101', name: 'Mathematics', credits: 4 }
    ],
    weeklySchedule: {
      1: [
        { subjectId: 'CS101', start: '09:00', end: '09:55', type: 'T', batch: null },
        { subjectId: 'MA101', start: '10:00', end: '10:55', type: 'T', batch: null }
      ],
      3: [
        { subjectId: 'CS101', start: '11:00', end: '12:50', type: 'L', batch: 'A' },
        { subjectId: 'CS101', start: '11:00', end: '12:50', type: 'L', batch: 'B' }
      ]
    },
    holidays: [{ date: '2026-08-15', name: 'Holiday' }]
  };
}

test('accepts a valid general academic configuration', () => {
  const result = Academics.validateAcademicConfig(validConfig());
  assert.equal(result.valid, true);
  assert.deepEqual(result.errors, []);
});

test('rejects a semester outside the supported range', () => {
  const config = validConfig();
  config.semester.number = 9;
  const result = Academics.validateAcademicConfig(config);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((message) => message.includes('from 1 to 8')));
});

test('rejects duplicate subject IDs', () => {
  const config = validConfig();
  config.subjects.push({ id: 'CS101', name: 'Duplicate' });
  const result = Academics.validateAcademicConfig(config);
  assert.ok(result.errors.some((message) => message.includes('Duplicate subject ID')));
});

test('rejects timetable sessions that reference missing subjects', () => {
  const config = validConfig();
  config.weeklySchedule[2] = [
    { subjectId: 'UNKNOWN', start: '09:00', end: '10:00', type: 'T' }
  ];
  const result = Academics.validateAcademicConfig(config);
  assert.ok(result.errors.some((message) => message.includes('unknown subject')));
});

test('warns about overlapping sessions in the same batch', () => {
  const config = validConfig();
  config.weeklySchedule[1].push({
    subjectId: 'MA101', start: '09:30', end: '10:15', type: 'T', batch: null
  });
  const result = Academics.validateAcademicConfig(config);
  assert.equal(result.valid, true);
  assert.ok(result.warnings.some((message) => message.includes('overlaps')));
});

test('does not warn for simultaneous sessions assigned to different batches', () => {
  const config = validConfig();
  const result = Academics.validateAcademicConfig(config);
  assert.equal(result.warnings.some((message) => message.includes('overlaps')), false);
});

test('normalizes defaults and creates stable session keys', () => {
  const normalized = Academics.normalizeAcademicConfig(validConfig());
  assert.equal(normalized.semester.targetAttendance, 75);
  assert.equal(normalized.subjects[0].shortName, 'Programming Fundamentals');
  assert.equal(normalized.weeklySchedule['1'][0].key, 'CS101_09:00');
});

test('round-trips an exported configuration', () => {
  const config = validConfig();
  const json = Academics.exportAcademicConfig(config);
  const parsed = Academics.parseAcademicConfig(json);
  assert.equal(parsed.profile.id, config.profile.id);
  assert.equal(parsed.subjects.length, 2);
});

test('rejects malformed JSON', () => {
  assert.throws(() => Academics.parseAcademicConfig('{invalid'), /not valid JSON/);
});

test('rejects invalid calendar dates', () => {
  const config = validConfig();
  config.semester.start = '2026-02-30';
  const result = Academics.validateAcademicConfig(config);
  assert.ok(result.errors.some((message) => message.includes('valid YYYY-MM-DD')));
});
