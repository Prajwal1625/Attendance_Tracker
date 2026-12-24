'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

global.window = global.window || {};
require('../js/attendance-policy.js');
global.AttendPolicy = window.AttendPolicy;
require('../js/policy-profiles.js');

const Profiles = window.AttendPolicyProfiles;

function validProfile(overrides = {}) {
  return {
    schemaVersion: 1,
    id: 'policy-test-v1',
    institutionName: 'Example Autonomous University',
    policyName: 'Academic Attendance Regulations',
    version: '2026.1',
    effectiveFrom: '2026-06-01',
    sourceReference: 'https://example.edu/regulations',
    programme: 'B.E.',
    branch: 'Computer Science',
    scheme: '2025',
    admissionYearStart: 2025,
    admissionYearEnd: 2028,
    officialMinimum: 85,
    reasonRules: window.AttendPolicy.defaultPolicy().reasonRules,
    ...overrides
  };
}

test('validates a versioned institution and cohort policy profile', () => {
  const result = Profiles.validateProfile(validProfile());
  assert.equal(result.valid, true);
  assert.deepEqual(result.errors, []);
});

test('requires an institution, policy name, version, effective date and valid cohort range', () => {
  const profile = validProfile({
    institutionName: '',
    policyName: '',
    version: '',
    effectiveFrom: '2026-02-31',
    admissionYearStart: 2028,
    admissionYearEnd: 2025
  });
  const result = Profiles.validateProfile(profile);
  assert.equal(result.valid, false);
  assert.ok(result.errors.length >= 5);
});

test('rejects a nonnumeric or out-of-range official minimum', () => {
  assert.equal(Profiles.validateProfile(validProfile({ officialMinimum: 150 })).valid, false);
  assert.equal(Profiles.validateProfile(validProfile({ officialMinimum: 'eighty' })).valid, false);
});

test('matches only the configured institution, programme, branch, scheme and admission cohort', () => {
  const profile = validProfile();
  const matchingStudent = {
    institutionName: 'Example Autonomous University',
    programme: 'B.E.',
    branch: 'Computer Science',
    scheme: '2025',
    admissionYear: 2026
  };
  assert.equal(Profiles.matchesStudent(profile, matchingStudent), true);
  assert.equal(Profiles.matchesStudent(profile, { ...matchingStudent, branch: 'Information Science' }), false);
  assert.equal(Profiles.matchesStudent(profile, { ...matchingStudent, admissionYear: 2024 }), false);
  assert.equal(Profiles.matchesStudent(profile, { ...matchingStudent, institutionName: 'Other College' }), false);
});

test('blank programme, branch, scheme and admission years mean all cohorts in that institution', () => {
  const profile = validProfile({
    programme: '',
    branch: '',
    scheme: '',
    admissionYearStart: null,
    admissionYearEnd: null
  });
  assert.equal(Profiles.matchesStudent(profile, {
    institutionName: 'Example Autonomous University',
    programme: 'B.Tech.',
    branch: 'AI & DS',
    scheme: '2022',
    admissionYear: 2021
  }), true);
  assert.match(Profiles.describeScope(profile), /All admission years/);
});

test('converts a saved profile into an institution policy without claiming verification', () => {
  const policy = Profiles.toAttendancePolicy(validProfile(), 90);
  assert.equal(policy.policyMode, 'institution');
  assert.equal(policy.institution.verified, false);
  assert.equal(policy.officialMinimum, 85);
  assert.equal(policy.personalTarget, 90);
  assert.equal(policy.institution.name, 'Example Autonomous University');
});

test('findMatches returns every policy matching the student cohort', () => {
  const profiles = [
    validProfile({ id: 'cs-2025' }),
    validProfile({ id: 'it-2025', branch: 'Information Technology' }),
    validProfile({ id: 'all-2025', branch: '', admissionYearStart: null, admissionYearEnd: null })
  ];
  const matches = Profiles.findMatches(profiles, {
    institutionName: 'Example Autonomous University',
    programme: 'B.E.',
    branch: 'Computer Science',
    scheme: '2025',
    admissionYear: 2026
  });
  assert.deepEqual(matches.map(profile => profile.id), ['cs-2025', 'all-2025']);
});
