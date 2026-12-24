/* ================================================================
   AttendAI — Institution & Cohort Policy Profiles
   Student-entered policy copies are always marked unverified until
   checked against the institution's official policy source.
================================================================ */
'use strict';

window.AttendPolicyProfiles = (function () {
  const SCHEMA_VERSION = 1;
  const YEAR_MIN = 2000;
  const YEAR_MAX = 2100;

  function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function clean(value) {
    return typeof value === 'string' ? value.trim() : '';
  }

  function normalize(value) {
    return clean(value).toLocaleLowerCase().replace(/\s+/g, ' ');
  }

  function isISODate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value + 'T00:00:00Z');
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }

  function nullableYear(value) {
    if (value === null || value === undefined || value === '') return null;
    const year = Number(value);
    return Number.isInteger(year) ? year : NaN;
  }

  function toAttendancePolicy(profile, personalTarget) {
    if (!isObject(profile)) throw new TypeError('Policy profile must be an object.');
    return AttendPolicy.normalizePolicy({
      schemaVersion: AttendPolicy.SCHEMA_VERSION,
      policyMode: 'institution',
      institution: {
        name: clean(profile.institutionName),
        policyName: clean(profile.policyName) + (clean(profile.version) ? ' · ' + clean(profile.version) : ''),
        effectiveFrom: clean(profile.effectiveFrom),
        reference: clean(profile.sourceReference),
        verified: false
      },
      cohortScope: {
        programme: clean(profile.programme),
        branch: clean(profile.branch),
        admissionYearStart: nullableYear(profile.admissionYearStart),
        admissionYearEnd: nullableYear(profile.admissionYearEnd),
        scheme: clean(profile.scheme)
      },
      officialMinimum: profile.officialMinimum === null || profile.officialMinimum === undefined || profile.officialMinimum === ''
        ? null : Number(profile.officialMinimum),
      personalTarget: Number.isFinite(personalTarget) ? personalTarget : 87,
      reasonRules: profile.reasonRules
    });
  }

  function validateProfile(profile) {
    const errors = [];
    if (!isObject(profile)) return { valid: false, errors: ['Policy profile must be an object.'] };
    if (profile.schemaVersion !== SCHEMA_VERSION) errors.push('Unsupported policy profile version.');
    if (!clean(profile.id)) errors.push('Policy profile ID is required.');
    if (!clean(profile.institutionName)) errors.push('Institution name is required.');
    if (!clean(profile.policyName)) errors.push('Policy name is required.');
    if (!clean(profile.version)) errors.push('Policy version is required.');
    if (!isISODate(profile.effectiveFrom)) errors.push('Enter a valid policy effective date.');
    if (profile.officialMinimum !== null && profile.officialMinimum !== undefined && profile.officialMinimum !== '') {
      const minimum = Number(profile.officialMinimum);
      if (!Number.isFinite(minimum) || minimum < 0 || minimum > 100) {
        errors.push('Official minimum must be empty or between 0 and 100.');
      }
    }

    const from = nullableYear(profile.admissionYearStart);
    const to = nullableYear(profile.admissionYearEnd);
    if (Number.isNaN(from) || Number.isNaN(to)) {
      errors.push('Admission-year range must contain valid years.');
    } else if ((from === null) !== (to === null)) {
      errors.push('Enter both admission-year boundaries, or leave both blank for all cohorts.');
    } else if (from !== null && (from < YEAR_MIN || to > YEAR_MAX || from > to)) {
      errors.push('Admission-year range must be valid and in ascending order.');
    }

    try {
      toAttendancePolicy(profile, 87);
    } catch (error) {
      errors.push(error && error.validation && Array.isArray(error.validation.errors)
        ? error.validation.errors.join(' ')
        : (error.message || 'Invalid attendance policy rules.'));
    }
    return { valid: errors.length === 0, errors };
  }

  function matchesStudent(profile, student) {
    if (!isObject(profile) || !isObject(student)) return false;
    const institution = normalize(profile.institutionName);
    if (!institution || institution !== normalize(student.institutionName)) return false;

    if (clean(profile.programme) && normalize(profile.programme) !== normalize(student.programme)) return false;
    if (clean(profile.branch) && normalize(profile.branch) !== normalize(student.branch)) return false;
    if (clean(profile.scheme) && normalize(profile.scheme) !== normalize(student.scheme)) return false;

    const from = nullableYear(profile.admissionYearStart);
    const to = nullableYear(profile.admissionYearEnd);
    if (from !== null || to !== null) {
      const admissionYear = nullableYear(student.admissionYear);
      if (!Number.isInteger(admissionYear) || admissionYear < from || admissionYear > to) return false;
    }
    return true;
  }

  function findMatches(profiles, student) {
    return (Array.isArray(profiles) ? profiles : []).filter(profile => matchesStudent(profile, student));
  }

  function describeScope(profile) {
    if (!profile) return 'No cohort scope configured.';
    const parts = [];
    if (clean(profile.programme)) parts.push(clean(profile.programme));
    if (clean(profile.branch)) parts.push(clean(profile.branch));
    if (clean(profile.scheme)) parts.push('Scheme ' + clean(profile.scheme));
    if (parts.length === 0) parts.push('All programmes, branches and schemes');
    const from = nullableYear(profile.admissionYearStart);
    const to = nullableYear(profile.admissionYearEnd);
    if (from !== null && to !== null) parts.push('Admission ' + from + (from === to ? '' : '–' + to));
    else parts.push('All admission years');
    return parts.length ? parts.join(' · ') : 'All programmes, branches and cohorts';
  }

  function sanitizeProfiles(value) {
    if (!Array.isArray(value)) return [];
    return value.filter(profile => validateProfile(profile).valid);
  }

  return {
    SCHEMA_VERSION,
    YEAR_MIN,
    YEAR_MAX,
    validateProfile,
    toAttendancePolicy,
    matchesStudent,
    findMatches,
    describeScope,
    sanitizeProfiles
  };
})();
