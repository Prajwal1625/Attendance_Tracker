'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

global.window = global.window || {};
require('../js/academic-config.js');
require('../js/timetable-import.js');

const Importer = window.AttendTimetableImport;

function metadata() {
  return {
    profile: {
      id: 'student-1',
      name: 'A Student',
      institutionName: 'Example Autonomous College',
      programme: 'B.E.',
      branch: 'Computer Science',
      batch: 'A',
      scheme: '2025'
    },
    semester: {
      id: 'sem-1-2026-27',
      number: 1,
      name: 'Semester I',
      academicYear: '2026-27',
      start: '2026-07-01',
      end: '2026-12-20',
      targetAttendance: 87
    }
  };
}

const sampleCSV = [
  'day,subjectId,subjectName,shortName,credits,faculty,subjectType,start,end,sessionType,batch',
  'Monday,CS101,"Programming, Fundamentals",Programming,4,Dr A,CORE,09:00,09:55,T,A',
  'Wednesday,CS101,"Programming, Fundamentals",Programming,4,Dr A,CORE,11:00,12:50,L,A',
  'Tuesday,MA101,Mathematics,Math,3,,CORE,10:00,10:55,T,A'
].join('\r\n');

test('parses quoted CSV values containing commas and preserves rows', () => {
  const rows = Importer.parseCSVRows(sampleCSV);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].subjectname, 'Programming, Fundamentals');
  assert.equal(rows[1].sessiontype, 'L');
});

test('builds a validated academic configuration from timetable CSV', () => {
  const config = Importer.parseCSVTimetable(sampleCSV, metadata());
  assert.equal(config.profile.institution, 'Example Autonomous College');
  assert.equal(config.semester.number, 1);
  assert.equal(config.subjects.length, 2);
  assert.equal(config.weeklySchedule['1'].length, 1);
  assert.equal(config.weeklySchedule['3'][0].type, 'L');
  assert.equal(config.weeklySchedule['3'][0].batch, 'A');
  assert.equal(window.AttendAcademics.validateAcademicConfig(config).valid, true);
});

test('rejects CSV rows with invalid weekday or clock time', () => {
  const invalidDay = sampleCSV.replace('Monday,CS101', 'Funday,CS101');
  assert.throws(() => Importer.parseCSVTimetable(invalidDay, metadata()), /day must be Sunday/);
  const invalidTime = sampleCSV.replace('09:00,09:55', '25:00,09:55');
  assert.throws(() => Importer.parseCSVTimetable(invalidTime, metadata()), /24-hour HH:MM/);
});

test('rejects subject codes that have conflicting names', () => {
  const conflict = sampleCSV + '\r\nThursday,CS101,Another Name,Other,4,,CORE,13:00,13:55,T,A';
  assert.throws(() => Importer.parseCSVTimetable(conflict, metadata()), /conflicting names/);
});

test('exports and re-imports timetable CSV without changing scheduled sessions', () => {
  const config = Importer.parseCSVTimetable(sampleCSV, metadata());
  const exported = Importer.exportCSV(config);
  const imported = Importer.parseCSVTimetable(exported, metadata());
  const count = value => Object.values(value.weeklySchedule).reduce((sum, sessions) => sum + sessions.length, 0);
  assert.equal(count(imported), count(config));
  assert.deepEqual(imported.subjects.map(subject => subject.id).sort(), ['CS101', 'MA101']);
});

test('manual timetable rows are serialized and can be parsed through the same CSV pipeline', () => {
  const rows = [
    {
      day: 'Monday',
      subjectId: 'CS101',
      subjectName: 'Programming, Fundamentals',
      shortName: 'Programming',
      credits: 4,
      faculty: 'Dr A',
      subjectType: 'CORE',
      start: '09:00',
      end: '09:55',
      sessionType: 'T',
      batch: 'A'
    },
    {
      day: 'Wednesday',
      subjectId: 'CS101',
      subjectName: 'Programming, Fundamentals',
      shortName: 'Programming',
      credits: 4,
      faculty: 'Dr A',
      subjectType: 'CORE',
      start: '11:00',
      end: '11:55',
      sessionType: 'T',
      batch: 'A'
    }
  ];
  const csv = Importer.rowsToCSV(rows);
  assert.equal(csv.split(/\r?\n/).filter(Boolean).length, 3);
  const config = Importer.parseCSVTimetable(csv, metadata());
  assert.equal(Object.values(config.weeklySchedule).reduce((sum, day) => sum + day.length, 0), 2);
  assert.equal(config.subjects[0].name, 'Programming, Fundamentals');
});

test('template contains the documented import columns', () => {
  const template = Importer.templateCSV().split('\r\n')[0];
  assert.match(template, /day,subjectId,subjectName/);
  assert.match(template, /start,end,sessionType,batch/);
});
