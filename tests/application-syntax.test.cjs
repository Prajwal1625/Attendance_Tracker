'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const files = [
  'js/academic-config.js',
  'js/timetable-import.js',
  'js/timetable-ocr.js',
  'js/attendance-policy.js',
  'js/policy-profiles.js',
  'js/utils.js',
  'js/db.js',
  'js/timetable.js',
  'js/ai.js',
  'js/charts.js',
  'js/app.js'
];

for (const file of files) {
  test('JavaScript syntax: ' + file, () => {
    const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    assert.doesNotThrow(() => new Function(source));
  });
}