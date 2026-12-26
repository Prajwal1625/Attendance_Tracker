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

function realCollegeTimeColumnTSV() {
  return makeTsv([
    ['DAY/TIME', 71, 70, 55, 14],
    ['9.00-9.55', 158, 68, 63, 9],
    ['9.55-10.50', 248, 68, 64, 9],
    ['11.10-12.05', 395, 68, 71, 9],
    ['12.05-1.00', 513, 68, 64, 9],
    ['100-155', 603, 68, 56, 9],
    ['1552.50', 675, 68, 56, 9],
    ['2.50-3.00', 744, 68, 56, 9],
    ['3,003.55', 831, 68, 56, 9],
    ['3,554.45', 939, 68, 56, 9],
    ['verre', 74, 98, 42, 10],
    ['BAI701(B1)/', 149, 98, 70, 10],
    ['BAD702(B2)', 225, 98, 70, 10],
    ['LAB', 300, 98, 30, 10],
    ['BAD714B', 402, 98, 62, 10],
    ['BAD702', 521, 98, 45, 10],
    ['BAD703', 680, 98, 48, 10],
    ['BAD786', 887, 98, 46, 9],
    ['TUESDAY', 74, 122, 62, 10],
    ['BAD755X', 162, 122, 65, 10],
    ['BAD714B', 253, 122, 62, 10],
    ['BAI701', 409, 122, 54, 10],
    ['BAD703', 521, 122, 48, 10],
    ['BAD702', 680, 122, 48, 10],
    ['BAD786', 887, 122, 46, 9],
    ['WEDNESDAY', 63, 146, 84, 10],
    ['BAI701', 170, 146, 55, 10],
    ['BAD714B', 253, 146, 62, 10],
    ['BAD703', 407, 146, 50, 10],
    ['BAD702', 521, 146, 48, 10],
    ['LUNCH', 610, 146, 46, 10],
    ['BAD786', 680, 146, 48, 10],
    ['LEISURE', 748, 146, 52, 10],
    ['BAD786', 887, 146, 46, 9],
    ['SATURDAY', 69, 220, 60, 10],
    ['REGULAR', 174, 220, 55, 10],
    ['CLASSES#*', 233, 220, 63, 10],
    ['MMM', 526, 220, 28, 10],
    ['VALUE', 737, 220, 38, 10],
    ['ADDED', 780, 220, 41, 10],
    ['COURSE/ACTIVITIES', 826, 220, 180, 10],
    ['Sl.', 70, 280, 20, 10],
    ['No.', 93, 280, 23, 10],
    ['Course', 134, 280, 40, 10],
    ['Code', 179, 280, 32, 10],
    ['Course', 326, 280, 40, 10],
    ['Name', 372, 280, 34, 10],
    ['BAI701', 141, 312, 49, 10],
    ['Deep', 232, 312, 35, 10]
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
  assert.deepEqual(
    (({ start, end }) => ({ start, end }))(OCR.parseTimeRange('12.05-1.00')),
    { start: '12:05', end: '13:00' }
  );
  assert.deepEqual(
    (({ start, end }) => ({ start, end }))(OCR.parseTimeRange('100-155')),
    { start: '01:00', end: '01:55' }
  );
  assert.deepEqual(
    (({ start, end }) => ({ start, end }))(OCR.parseTimeRange('3,003.55')),
    { start: '03:00', end: '03:55' }
  );
  assert.deepEqual(
    (({ start, end }) => ({ start, end }))(OCR.parseTimeRange('1552.50')),
    { start: '01:55', end: '02:50' }
  );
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


test('handles a real college grid with afternoon periods, merged cells, batch labs and breaks', () => {
  const result = OCR.parseRecognition('', realCollegeTimeColumnTSV());
  assert.equal(result.layout, 'time-column grid');

  const monday = result.rows.filter(row => row.day === 'Monday');
  assert.deepEqual(
    monday.map(row => [row.subjectId, row.batch || '', row.start, row.end, row.sessionType]),
    [
      ['BAI701', 'B1', '09:00', '10:50', 'L'],
      ['BAD702', 'B2', '09:00', '10:50', 'L'],
      ['BAD714B', '', '11:10', '12:05', 'T'],
      ['BAD702', '', '12:05', '13:00', 'T'],
      ['BAD703', '', '13:55', '14:50', 'T'],
      ['BAD786', '', '15:00', '16:45', 'T']
    ]
  );
  assert.ok(result.rows.some(row => row.day === 'Tuesday' && row.start === '13:55' && row.end === '14:50'));
  assert.ok(!result.rows.some(row => /LUNCH|LEISURE|REGULAR|ACTIVITIES|COURSE/i.test(row.subjectName)));
  assert.ok(!result.rows.some(row => row.day === 'Saturday' && row.subjectId === 'BAI701'));
  assert.ok(result.warnings.some(warning => warning.includes('Monday was inferred')));
  assert.ok(result.warnings.some(warning => warning.includes('merged-cell')));
  assert.ok(result.warnings.some(warning => warning.includes('batch suggestions')));
});

test('reports when OCR text does not contain complete class rows', () => {
  const result = OCR.parseRecognition('MONDAY\nBCS501 Software Engineering\n09:00', '');
  assert.equal(result.rows.length, 0);
  assert.ok(result.warnings.some(warning => warning.includes('No complete weekday')));
});
