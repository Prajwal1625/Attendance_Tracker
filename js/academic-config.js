/* ================================================================
   AttendAI — Academic Configuration Model
   A validated, institution-agnostic model for student schedules.
   This module is intentionally independent of the UI and storage.
================================================================ */
'use strict';

window.AttendAcademics = (function () {
  const SCHEMA_VERSION = 1;
  const SESSION_TYPES = new Set(['T', 'L', 'P', 'OTHER']);

  function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function isNonEmptyString(value) {
    return typeof value === 'string' && value.trim().length > 0;
  }

  function isISODate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value + 'T00:00:00Z');
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }

  function timeToMinutes(value) {
    if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return null;
    const parts = value.split(':').map(Number);
    return parts[0] * 60 + parts[1];
  }

  function validateAcademicConfig(config) {
    const errors = [];
    const warnings = [];

    if (!isObject(config)) {
      return { valid: false, errors: ['Configuration must be an object.'], warnings };
    }

    if (config.schemaVersion !== SCHEMA_VERSION) {
      errors.push('Unsupported configuration schema version.');
    }

    const profile = config.profile;
    if (!isObject(profile)) {
      errors.push('Student profile is required.');
    } else {
      ['id', 'name', 'institution', 'program', 'branch'].forEach((field) => {
        if (!isNonEmptyString(profile[field])) {
          errors.push('Profile field "' + field + '" is required.');
        }
      });
      if (profile.usn !== undefined && typeof profile.usn !== 'string') {
        errors.push('USN / roll number must be text.');
      }
    }

    const semester = config.semester;
    if (!isObject(semester)) {
      errors.push('Semester configuration is required.');
    } else {
      if (!Number.isInteger(semester.number) || semester.number < 1 || semester.number > 8) {
        errors.push('Semester number must be an integer from 1 to 8.');
      }
      if (!isNonEmptyString(semester.id)) errors.push('Semester ID is required.');
      if (!isNonEmptyString(semester.academicYear)) errors.push('Academic year is required.');
      if (!isISODate(semester.start)) errors.push('Semester start must be a valid YYYY-MM-DD date.');
      if (!isISODate(semester.end)) errors.push('Semester end must be a valid YYYY-MM-DD date.');
      if (isISODate(semester.start) && isISODate(semester.end) && semester.start >= semester.end) {
        errors.push('Semester end date must be after the start date.');
      }
      if (semester.targetAttendance !== undefined &&
          (!Number.isFinite(semester.targetAttendance) ||
           semester.targetAttendance < 50 || semester.targetAttendance > 100)) {
        errors.push('Attendance target must be between 50 and 100.');
      }
    }

    if (!Array.isArray(config.subjects) || config.subjects.length === 0) {
      errors.push('Add at least one subject before saving the timetable.');
    }

    const subjectIds = new Set();
    if (Array.isArray(config.subjects)) {
      config.subjects.forEach((subject, index) => {
        if (!isObject(subject)) {
          errors.push('Subject at position ' + (index + 1) + ' must be an object.');
          return;
        }
        if (!isNonEmptyString(subject.id)) {
          errors.push('Subject at position ' + (index + 1) + ' needs an ID or subject code.');
        } else if (subjectIds.has(subject.id.trim())) {
          errors.push('Duplicate subject ID: ' + subject.id.trim() + '.');
        } else {
          subjectIds.add(subject.id.trim());
        }
        if (!isNonEmptyString(subject.name)) {
          errors.push('Subject "' + (subject.id || (index + 1)) + '" needs a name.');
        }
        if (subject.credits !== undefined &&
            (!Number.isFinite(subject.credits) || subject.credits < 0 || subject.credits > 30)) {
          errors.push('Credits for subject "' + (subject.id || (index + 1)) + '" must be between 0 and 30.');
        }
      });
    }

    const weeklySchedule = config.weeklySchedule;
    const timetableBatches = new Set();
    if (!isObject(weeklySchedule)) {
      errors.push('Weekly timetable must be an object keyed by weekday (0–6).');
    } else {
      Object.keys(weeklySchedule).forEach((dayKey) => {
        if (!/^[0-6]$/.test(dayKey)) {
          errors.push('Invalid weekday "' + dayKey + '". Use 0 for Sunday through 6 for Saturday.');
          return;
        }
        const sessions = weeklySchedule[dayKey];
        if (!Array.isArray(sessions)) {
          errors.push('Timetable for weekday ' + dayKey + ' must be a list of sessions.');
          return;
        }

        const validSessions = [];
        sessions.forEach((session, index) => {
          const label = 'Weekday ' + dayKey + ', session ' + (index + 1);
          if (!isObject(session)) {
            errors.push(label + ' must be an object.');
            return;
          }
          if (!isNonEmptyString(session.subjectId) || !subjectIds.has(session.subjectId)) {
            errors.push(label + ' references an unknown subject.');
          }
          const start = timeToMinutes(session.start);
          const end = timeToMinutes(session.end);
          if (start === null || end === null) {
            errors.push(label + ' must use valid 24-hour start and end times (HH:MM).');
          } else if (end <= start) {
            errors.push(label + ' must end after it starts.');
          }
          if (!SESSION_TYPES.has(session.type)) {
            errors.push(label + ' has an unsupported session type.');
          }
          if (session.batch !== undefined && session.batch !== null && !isNonEmptyString(session.batch)) {
            errors.push(label + ' batch must be text or null.');
          }
          if (isNonEmptyString(session.batch)) timetableBatches.add(session.batch.trim().toLowerCase());
          if (start !== null && end !== null && end > start) {
            validSessions.push({
              start,
              end,
              batch: session.batch === undefined ? null : session.batch,
              label
            });
          }
        });

        validSessions.sort((a, b) => a.start - b.start);
        for (let i = 0; i < validSessions.length; i += 1) {
          for (let j = i + 1; j < validSessions.length; j += 1) {
            const first = validSessions[i];
            const second = validSessions[j];
            if (second.start >= first.end) break;
            const sameGroup = first.batch === null || second.batch === null || first.batch === second.batch;
            if (sameGroup) {
              warnings.push(first.label + ' overlaps ' + second.label + '. Check the timetable or batch assignment.');
            }
          }
        }
      });
    }

    if (timetableBatches.size > 0 && isObject(profile)) {
      if (!isNonEmptyString(profile.batch)) {
        warnings.push('The timetable contains batch-specific sessions but no student batch/section is selected. All batches will be included until a batch is selected.');
      } else if (!timetableBatches.has(profile.batch.trim().toLowerCase())) {
        warnings.push('The student batch/section does not match any batch label in the timetable. Check the batch value before recording attendance.');
      }
    }

    if (config.holidays !== undefined) {
      if (!Array.isArray(config.holidays)) {
        errors.push('Holidays must be a list.');
      } else {
        config.holidays.forEach((holiday, index) => {
          if (!isObject(holiday) || !isISODate(holiday.date)) {
            errors.push('Holiday at position ' + (index + 1) + ' needs a valid YYYY-MM-DD date.');
          }
          if (isObject(holiday) && holiday.name !== undefined && typeof holiday.name !== 'string') {
            errors.push('Holiday name at position ' + (index + 1) + ' must be text.');
          }
        });
      }
    }

    return { valid: errors.length === 0, errors, warnings };
  }

  function normalizeAcademicConfig(config) {
    const result = validateAcademicConfig(config);
    if (!result.valid) {
      const error = new Error('Invalid academic configuration: ' + result.errors.join(' '));
      error.validation = result;
      throw error;
    }

    const normalized = JSON.parse(JSON.stringify(config));
    normalized.profile.id = normalized.profile.id.trim();
    normalized.profile.name = normalized.profile.name.trim();
    normalized.profile.institution = normalized.profile.institution.trim();
    normalized.profile.program = normalized.profile.program.trim();
    normalized.profile.branch = normalized.profile.branch.trim();
    normalized.semester.targetAttendance =
      normalized.semester.targetAttendance === undefined ? 75 : normalized.semester.targetAttendance;

    normalized.subjects = normalized.subjects.map((subject) => ({
      credits: 0,
      type: 'CORE',
      faculty: '',
      shortName: subject.name.trim(),
      ...subject,
      id: subject.id.trim(),
      name: subject.name.trim()
    }));

    normalized.weeklySchedule = Object.fromEntries(
      Object.entries(normalized.weeklySchedule).map(([day, sessions]) => [
        day,
        sessions.map((session) => ({
          batch: null,
          ...session,
          key: session.key || (session.subjectId + '_' + session.start)
        })).sort((a, b) => a.start.localeCompare(b.start))
      ])
    );
    normalized.holidays = Array.isArray(normalized.holidays) ? normalized.holidays : [];
    return normalized;
  }

  function parseAcademicConfig(jsonText) {
    let parsed;
    try {
      parsed = JSON.parse(jsonText);
    } catch (error) {
      const wrapped = new Error('The selected file is not valid JSON.');
      wrapped.cause = error;
      throw wrapped;
    }
    return normalizeAcademicConfig(parsed);
  }

  function exportAcademicConfig(config) {
    const normalized = normalizeAcademicConfig(config);
    return JSON.stringify(normalized, null, 2);
  }

  function createConfigTemplate() {
    return {
      schemaVersion: SCHEMA_VERSION,
      profile: {
        id: '',
        name: '',
        usn: '',
        institution: '',
        university: '',
        program: 'B.E.',
        branch: '',
        scheme: '',
        section: '',
        batch: ''
      },
      semester: {
        id: '',
        number: 1,
        name: 'Semester I',
        academicYear: '',
        start: '',
        end: '',
        targetAttendance: 75
      },
      subjects: [],
      weeklySchedule: {},
      holidays: []
    };
  }

  return {
    SCHEMA_VERSION,
    SESSION_TYPES: Array.from(SESSION_TYPES),
    validateAcademicConfig,
    normalizeAcademicConfig,
    parseAcademicConfig,
    exportAcademicConfig,
    createConfigTemplate
  };
})();
