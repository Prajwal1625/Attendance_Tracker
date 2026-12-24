/* ================================================================
   AttendAI — Timetable CSV / JSON Import Helpers
   Parses into the shared Academic Configuration schema. No writes
   are performed here; the caller must preview and explicitly apply.
================================================================ */
'use strict';

window.AttendTimetableImport = (function () {
  const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const DAY_LOOKUP = new Map();
  DAY_NAMES.forEach((name, index) => {
    DAY_LOOKUP.set(name.toLowerCase(), index);
    DAY_LOOKUP.set(name.slice(0, 3).toLowerCase(), index);
  });

  function parseCSVRows(source) {
    if (typeof source !== 'string' || !source.trim()) {
      throw new Error('The CSV file is empty.');
    }

    const text = source.replace(/^\uFEFF/, '');
    const rows = [];
    let row = [];
    let field = '';
    let quoted = false;

    for (let i = 0; i < text.length; i += 1) {
      const char = text[i];
      if (quoted) {
        if (char === '"') {
          if (text[i + 1] === '"') {
            field += '"';
            i += 1;
          } else {
            quoted = false;
          }
        } else {
          field += char;
        }
      } else if (char === '"' && field.length === 0) {
        quoted = true;
      } else if (char === ',') {
        row.push(field.trim());
        field = '';
      } else if (char === '\n' || char === '\r') {
        if (char === '\r' && text[i + 1] === '\n') i += 1;
        row.push(field.trim());
        field = '';
        if (row.some(value => value !== '')) rows.push(row);
        row = [];
      } else {
        field += char;
      }
    }

    if (quoted) throw new Error('The CSV contains an unclosed quoted field.');
    row.push(field.trim());
    if (row.some(value => value !== '')) rows.push(row);
    if (rows.length < 2) throw new Error('Add a header row and at least one timetable session.');

    const headers = rows[0].map(value => value.trim().toLowerCase().replace(/[\s-]+/g, '_'));
    if (new Set(headers).size !== headers.length) {
      throw new Error('The CSV contains duplicate column headings.');
    }
    return rows.slice(1).map((values, index) => {
      const record = {};
      headers.forEach((header, column) => {
        record[header] = values[column] === undefined ? '' : values[column].trim();
      });
      record.__row = index + 2;
      return record;
    });
  }

  function _first(record, names) {
    for (const name of names) {
      if (record[name] !== undefined && record[name] !== '') return record[name];
    }
    return '';
  }

  function _dayNumber(value, rowNumber) {
    const normalized = String(value || '').trim().toLowerCase();
    if (/^[0-6]$/.test(normalized)) return Number(normalized);
    if (DAY_LOOKUP.has(normalized)) return DAY_LOOKUP.get(normalized);
    throw new Error('Row ' + rowNumber + ': day must be Sunday–Saturday or 0–6.');
  }

  function _sessionType(value, rowNumber) {
    const normalized = String(value || 'T').trim().toUpperCase();
    const aliases = {
      THEORY: 'T', LECTURE: 'T', T: 'T',
      LAB: 'L', LABORATORY: 'L', PRACTICAL: 'L', L: 'L',
      PROJECT: 'P', P: 'P',
      OTHER: 'OTHER'
    };
    if (!aliases[normalized]) {
      throw new Error('Row ' + rowNumber + ': session type must be Theory (T), Lab (L), Project (P), or Other.');
    }
    return aliases[normalized];
  }

  function _subjectType(value) {
    const normalized = String(value || 'CORE').trim().toUpperCase();
    return normalized || 'CORE';
  }

  function _isoDate(value, label) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw new Error(label + ' must use YYYY-MM-DD format.');
    }
    const date = new Date(value + 'T00:00:00Z');
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
      throw new Error(label + ' is not a valid calendar date.');
    }
    return value;
  }

  function parseCSVTimetable(source, metadata) {
    const rows = parseCSVRows(source);
    const meta = metadata || {};
    const profile = meta.profile || {};
    const semester = meta.semester || {};
    const subjects = new Map();
    const weeklySchedule = {};

    rows.forEach(record => {
      const rowNumber = record.__row;
      const day = _dayNumber(_first(record, ['day', 'weekday']), rowNumber);
      const subjectId = _first(record, ['subjectid', 'subject_id', 'subjectcode', 'subject_code', 'code']);
      const subjectName = _first(record, ['subjectname', 'subject_name', 'name']);
      const start = _first(record, ['start', 'starttime', 'start_time']);
      const end = _first(record, ['end', 'endtime', 'end_time']);
      const sessionType = _sessionType(_first(record, ['sessiontype', 'session_type', 'classtype', 'class_type', 'type']), rowNumber);
      const batchValue = _first(record, ['batch', 'section', 'group']);

      if (!subjectId || !subjectName) {
        throw new Error('Row ' + rowNumber + ': subjectId/code and subjectName are required.');
      }
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(start) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(end)) {
        throw new Error('Row ' + rowNumber + ': start and end must use 24-hour HH:MM format.');
      }
      if (end <= start) {
        throw new Error('Row ' + rowNumber + ': end time must be later than start time.');
      }

      const normalizedId = subjectId.trim();
      const existing = subjects.get(normalizedId);
      if (existing && existing.name !== subjectName.trim()) {
        throw new Error('Row ' + rowNumber + ': subject ' + normalizedId + ' has conflicting names.');
      }

      const creditsText = _first(record, ['credits']);
      const credits = creditsText === '' ? 0 : Number(creditsText);
      if (!Number.isFinite(credits) || credits < 0 || credits > 30) {
        throw new Error('Row ' + rowNumber + ': credits must be a number from 0 to 30.');
      }

      if (!existing) {
        subjects.set(normalizedId, {
          id: normalizedId,
          code: normalizedId,
          name: subjectName.trim(),
          shortName: _first(record, ['shortname', 'short_name']) || subjectName.trim(),
          credits,
          faculty: _first(record, ['faculty', 'teacher']),
          type: _subjectType(_first(record, ['subjecttype', 'subject_type'])),
          ltp: ''
        });
      }

      if (!weeklySchedule[day]) weeklySchedule[day] = [];
      weeklySchedule[day].push({
        subjectId: normalizedId,
        start,
        end,
        type: sessionType,
        batch: batchValue ? batchValue.trim() : null
      });
    });

    const config = {
      schemaVersion: 1,
      profile: {
        id: String(profile.id || profile.usn || 'student-profile').trim(),
        name: String(profile.name || '').trim(),
        usn: String(profile.usn || '').trim(),
        institution: String(profile.institution || profile.institutionName || '').trim(),
        university: String(profile.university || '').trim(),
        program: String(profile.program || profile.programme || '').trim(),
        branch: String(profile.branch || '').trim(),
        scheme: String(profile.scheme || '').trim(),
        section: String(profile.section || '').trim(),
        batch: String(profile.batch || '').trim(),
        admissionYear: profile.admissionYear === undefined ? null : profile.admissionYear
      },
      semester: {
        id: String(semester.id || ('semester-' + (semester.number || 1))).trim(),
        number: Number(semester.number || 1),
        name: String(semester.name || ('Semester ' + (semester.number || 1))).trim(),
        academicYear: String(semester.academicYear || '').trim(),
        start: _isoDate(semester.start, 'Semester start date'),
        end: _isoDate(semester.end, 'Semester end date'),
        targetAttendance: Number(semester.targetAttendance === undefined ? 75 : semester.targetAttendance)
      },
      subjects: Array.from(subjects.values()),
      weeklySchedule,
      holidays: Array.isArray(meta.holidays) ? meta.holidays : []
    };

    return window.AttendAcademics.normalizeAcademicConfig(config);
  }

  function _csvEscape(value) {
    const text = String(value === undefined || value === null ? '' : value);
    return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  }

  function _dayName(day) {
    return DAY_NAMES[Number(day)] || 'Monday';
  }

  function exportCSV(config) {
    const normalized = window.AttendAcademics.normalizeAcademicConfig(config);
    const subjects = new Map(normalized.subjects.map(subject => [subject.id, subject]));
    const headers = [
      'day', 'subjectId', 'subjectName', 'shortName', 'credits', 'faculty',
      'subjectType', 'start', 'end', 'sessionType', 'batch'
    ];
    const lines = [headers.join(',')];

    Object.keys(normalized.weeklySchedule).sort((a, b) => Number(a) - Number(b)).forEach(day => {
      normalized.weeklySchedule[day].forEach(session => {
        const subject = subjects.get(session.subjectId);
        if (!subject) return;
        const values = [
          _dayName(day), subject.id, subject.name, subject.shortName || subject.name,
          subject.credits || 0, subject.faculty || '', subject.type || 'CORE',
          session.start, session.end, session.type || 'T', session.batch || ''
        ];
        lines.push(values.map(_csvEscape).join(','));
      });
    });
    return lines.join('\r\n') + '\r\n';
  }

  function rowsToCSV(rows) {
    if (!Array.isArray(rows) || rows.length === 0) {
      throw new Error('Add at least one timetable session row.');
    }
    const headers = [
      'day', 'subjectId', 'subjectName', 'shortName', 'credits', 'faculty',
      'subjectType', 'start', 'end', 'sessionType', 'batch'
    ];
    const lines = [headers.join(',')];
    rows.forEach((row, index) => {
      if (!row || typeof row !== 'object') {
        throw new Error('Manual timetable row ' + (index + 1) + ' is invalid.');
      }
      const values = headers.map(header => _csvEscape(row[header]));
      lines.push(values.join(','));
    });
    return lines.join('\\r\\n') + '\\r\\n';
  }

  function templateCSV() {
    return [
      'day,subjectId,subjectName,shortName,credits,faculty,subjectType,start,end,sessionType,batch',
      'Monday,CS101,Programming Fundamentals,Programming,4,Faculty Name,CORE,09:00,09:55,T,'
    ].join('\r\n') + '\r\n';
  }

  function summarize(config) {
    const normalized = window.AttendAcademics.normalizeAcademicConfig(config);
    const sessionCount = Object.values(normalized.weeklySchedule)
      .reduce((total, sessions) => total + sessions.length, 0);
    return {
      institution: normalized.profile.institution,
      programme: normalized.profile.program,
      branch: normalized.profile.branch,
      semester: normalized.semester.name,
      academicYear: normalized.semester.academicYear,
      subjectCount: normalized.subjects.length,
      sessionCount,
      dayCount: Object.keys(normalized.weeklySchedule).length
    };
  }

  return {
    parseCSVRows,
    parseCSVTimetable,
    exportCSV,
    rowsToCSV,
    templateCSV,
    summarize
  };
})();
