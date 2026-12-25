'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

global.window = global.window || {};
require('../js/timetable-ocr.js');

const OCR = window.AttendTimetableOCR;

function word(text, left, top, width, height, confidence) {
  return [5, 1, 1, 1, 1, left + 1, left, top, width, height, confidence || 95, text].join('\t');
}

function tableTSV() {
  return [
    'level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext',
    word('Monday', 200, 40, 60, 20),
    word('Tuesday', 400, 40, 65, 20),
    word('09:00', 35, 90, 45, 18),
    word('-', 90, 90, 8, 18),
    word('09:55', 105, 90, 45, 18),
    word('BCS501', 160, 90, 50, 18),
    word('Software', 215, 90, 50, 18),
    word('Engineering', 265, 90, 55, 18),
    word('MA101', 365, 90, 45, 18),
    word('Mathematics', 415, 90, 70, 18)
  ].join('\n');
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
  assert.ok(result.warnings.some(warning => warning.includes('word positions')));
});

test('generates the same temporary subject code for repeated subject names', () => {
  const result = OCR.parseRecognition([
    'Monday 09:00-09:55 Database Systems',
    'Wednesday 10:00-10:55 Database Systems'
  ].join('\\n'), '');
  assert.equal(result.rows.length, 2);
  assert.equal(result.rows[0].subjectId, result.rows[1].subjectId);
});

test('reports when OCR text does not contain complete class rows', () => {
  const result = OCR.parseRecognition('MONDAY\nBCS501 Software Engineering\n09:00', '');
  assert.equal(result.rows.length, 0);
  assert.ok(result.warnings.some(warning => warning.includes('No complete weekday')));
});
