'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

global.window = global.window || {};
require('../js/timetable-ocr.js');

const OCR = window.AttendTimetableOCR;

function word(text, left, top, width, height, confidence) {
  return [5, 1, 1, 1, 1, left + 1, left, top, width, height, confidence || 95, text].join('\t');
}

function makeTsv(entries) {
  return [
    'level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext',
    ...entries.map(entry => word(...entry))
  ].join('\n');
}

function tableTSV() {
  return makeTsv([
    ['Monday', 200, 40, 60, 20],
    ['Tuesday', 400, 40, 65, 20],
    ['09:00', 35, 90, 45, 18],
    ['-', 90, 90, 8, 18],
    ['09:55', 105, 90, 45, 18],
    ['BCS501', 160, 90, 50, 18],
    ['Software', 215, 90, 50, 18],
    ['Engineering', 265, 90, 55, 18],
    ['MA101', 365, 90, 45, 18],
    ['Mathematics', 415, 90, 70, 18]
  ]);
}

function stackedDayTSV() {
  return makeTsv([
    ['Monday', 25, 35, 65, 20],
    ['09:00', 25, 75, 45, 18],
    ['-', 75, 75, 8, 18],
    ['09:55', 90, 75, 45, 18],
    ['BCS501', 150, 75, 50, 18],
    ['Software', 205, 75, 50, 18],
    ['Engineering', 260, 75, 60, 18],
    ['10:00', 25, 110, 45, 18],
    ['-', 75, 110, 8, 18],
    ['10:55', 90, 110, 45, 18],
    ['BCS502', 150, 110, 50, 18],
    ['Computer', 205, 110, 55, 18],
    ['Networks', 265, 110, 55, 18],
    ['Tuesday', 25, 165, 65, 20],
    ['09:00', 25, 205, 45, 18],
    ['-', 75, 205, 8, 18],
    ['09:55', 90, 205, 45, 18],
    ['MA101', 150, 205, 45, 18],
    ['Mathematics', 205, 205, 75, 18]
  ]);
}

function timeColumnTSV() {
  return makeTsv([
    ['DAY', 20, 30, 35, 18],
    ['09:00-09:55', 115, 30, 85, 18],
    ['10:00-10:55', 260, 30, 90, 18],
    ['11:00-11:55', 410, 30, 90, 18],
    ['Monday', 15, 75, 65, 20],
    ['BCS501', 125, 75, 55, 18],
    ['BCS502', 270, 75, 55, 18],
    ['MA101', 420, 75, 45, 18],
    ['Tuesday', 15, 110, 65, 20],
    ['BAI501', 125, 110, 55, 18],
    ['BCS503', 270, 110, 55, 18],
    ['PHY101', 420, 110, 55, 18]
  ]);
}

test('normalizes 24-hour and AM/PM timetable time ranges', () => {
  assert.deepEqual(
    (({ start, end }) => ({ start, end }))(OCR.parseTimeRange('9:00 - 9:55')),
    { start: '09:00', end: '09:55' }
  );
  assert.deepEqual(
    (({ start, end }) => ({ start, end }))(OCR.parseTimeRange('1:05 PM – 2:00 PM')),
    { start: '13:05', end: '14:00' }
  );
  assert.equal(OCR.parseTimeRange('25:00 - 26:00'), null);
});

test('extracts explicit day, time, course code and subject from OCR text', () => {
  const result = OCR.parseRecognition([
    'MONDAY 09:00-09:55 BCS501 Software Engineering',
    'Tuesday 10:00 to 10:55 BCS502 Computer Networks'
  ].join('\n'), '');

  assert.equal(result.rows.length, 2);
  assert.deepEqual(result.rows.map(row => row.day), ['Monday', 'Tuesday']);
  assert.equal(result.rows[0].subjectId, 'BCS501');
  assert.equal(result.rows[0].subjectName, 'Software Engineering');
  assert.equal(result.rows[0].start, '09:00');
  assert.equal(result.rows[1].subjectName, 'Computer Networks');
  assert.equal(result.layout, 'explicit rows');
});

test('creates a temporary editable code when OCR cannot read a subject code', () => {
  const result = OCR.parseRecognition('Wednesday 11:00-11:55 Database Systems', '');
  assert.equal(result.rows.length, 1);
  assert.match(result.rows[0].subjectId, /^OCR-/);
  assert.equal(result.rows[0].subjectName, 'Database Systems');
  assert.ok(result.warnings.some(warning => warning.includes('temporary codes')));
});

test('reconstructs a simple weekday-column timetable from OCR word positions', () => {
  const result = OCR.parseRecognition('', tableTSV());
  assert.equal(result.rows.length, 2);
  assert.deepEqual(result.rows.map(row => row.day), ['Monday', 'Tuesday']);
  assert.equal(result.rows[0].subjectId, 'BCS501');
  assert.equal(result.rows[0].subjectName, 'Software Engineering');
  assert.equal(result.rows[1].subjectId, 'MA101');
  assert.equal(result.rows[1].subjectName, 'Mathematics');
  assert.ok(result.warnings.some(warning => warning.toLowerCase().includes('weekday-column')));
});

test('carries a merged weekday label down subsequent time-and-subject rows', () => {
  const result = OCR.parseRecognition('', stackedDayTSV());
  assert.equal(result.rows.length, 3);
  assert.deepEqual(result.rows.map(row => row.day), ['Monday', 'Monday', 'Tuesday']);
  assert.deepEqual(result.rows.map(row => row.subjectId), ['BCS501', 'BCS502', 'MA101']);
  assert.ok(result.warnings.some(warning => warning.includes('carried down')));
});

test('reconstructs timetables with time periods in columns and weekdays in rows', () => {
  const result = OCR.parseRecognition('', timeColumnTSV());
  assert.equal(result.rows.length, 6);
  assert.deepEqual(result.rows.map(row => row.day), [
    'Monday', 'Monday', 'Monday', 'Tuesday', 'Tuesday', 'Tuesday'
  ]);
  assert.deepEqual(result.rows.slice(0, 3).map(row => [row.start, row.end]), [
    ['09:00', '09:55'], ['10:00', '10:55'], ['11:00', '11:55']
  ]);
  assert.deepEqual(result.rows.map(row => row.subjectId), [
    'BCS501', 'BCS502', 'MA101', 'BAI501', 'BCS503', 'PHY101'
  ]);
  assert.ok(result.warnings.some(warning => warning.includes('Time-column')));
});

test('combines adjacent periods of the same lab into one continuous session', () => {
  const result = OCR.parseRecognition([
    'Monday 09:00-09:55 BCSL501 Physics Lab',
    'Monday 09:55-10:50 BCSL501 Physics Lab'
  ].join('\n'), '');
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].start, '09:00');
  assert.equal(result.rows[0].end, '10:50');
  assert.ok(result.warnings.some(warning => warning.includes('combined')));
});

test('does not combine adjacent periods when the subject is not a lab', () => {
  const result = OCR.parseRecognition([
    'Monday 09:00-09:55 BCS501 Software Engineering',
    'Monday 09:55-10:50 BCS501 Software Engineering'
  ].join('\n'), '');
  assert.equal(result.rows.length, 2);
});

test('generates the same temporary subject code for repeated subject names', () => {
  const result = OCR.parseRecognition([
    'Monday 09:00-09:55 Database Systems',
    'Wednesday 10:00-10:55 Database Systems'
  ].join('\n'), '');
  assert.equal(result.rows.length, 2);
  assert.equal(result.rows[0].subjectId, result.rows[1].subjectId);
});

test('reports when OCR text does not contain complete class rows', () => {
  const result = OCR.parseRecognition('MONDAY\nBCS501 Software Engineering\n09:00', '');
  assert.equal(result.rows.length, 0);
  assert.ok(result.warnings.some(warning => warning.includes('No complete weekday')));
});
