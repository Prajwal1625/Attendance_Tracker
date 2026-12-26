const { test, expect } = require('@playwright/test');

async function prepareBrowser(page) {
  // Keep these tests deterministic and independent from external chart/font CDNs.
  await page.route('https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js', route => route.abort());
  await page.addInitScript(() => {
    const NativeDate = Date;
    const fixedNow = new NativeDate('2026-12-18T09:00:00+05:30').getTime();
    class FixedDate extends NativeDate {
      constructor(...args) {
        if (args.length === 0) super(fixedNow);
        else super(...args);
      }
      static now() { return fixedNow; }
    }
    Object.setPrototypeOf(FixedDate, NativeDate);
    window.Date = FixedDate;

    // A tiny Chart.js test double; attendance flows do not depend on chart rendering.
    window.Chart = class TestChart {
      constructor(canvas, config) {
        this.canvas = canvas;
        this.config = config;
      }
      destroy() {}
      update() {}
    };
  });
}

async function launchApp(page) {
  await page.goto('/');
  await expect(page.locator('#onboarding')).toBeVisible();
  await page.locator('#student-name').fill('AttendAI Browser Test');
  await page.locator('#student-institution').fill('Example Autonomous College');
  await page.locator('#student-programme').fill('B.E.');
  await page.locator('#student-branch').fill('Computer Science');
  await page.locator('#student-batch').fill('B1');
  await page.locator('#onboard-next-btn').click();
  await expect(page.locator('#step-2')).toBeVisible();
  await page.locator('#step-2 button[onclick="AttendApp.completeOnboarding()"]').click();
  await expect(page.locator('#app')).toBeVisible();
  await page.locator('#nav-mark').click();
  await expect(page.locator('#mark-list .mark-item').first()).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await prepareBrowser(page);
});

test('Mark Attendance exposes only Present, Absent and Not Held', async ({ page }) => {
  await launchApp(page);

  const firstSession = page.locator('#mark-list .mark-item').first();
  await expect(firstSession.locator('.mark-btn')).toHaveCount(3);
  await expect(firstSession.locator('.mark-btn.present')).toHaveCount(1);
  await expect(firstSession.locator('.mark-btn.absent')).toHaveCount(1);
  await expect(firstSession.locator('.mark-btn.duty[title="Class was not held"]')).toHaveCount(1);

  const pageText = await page.locator('#page-mark').innerText();
  expect(pageText.toLowerCase()).not.toContain('partial attendance');
  expect(pageText.toLowerCase()).not.toContain('late attendance');
});

test('Present, Absent with reason, and Not Held persist as distinct whole-session outcomes', async ({ page }) => {
  await launchApp(page);
  const sessions = page.locator('#mark-list .mark-item');
  await expect(sessions).toHaveCount(await sessions.count());
  expect(await sessions.count()).toBeGreaterThanOrEqual(3);

  await sessions.nth(0).locator('.mark-btn.present').click();
  await expect(sessions.nth(0).locator('.mark-btn.present')).toHaveClass(/active/);

  await sessions.nth(1).locator('.mark-btn.absent').click();
  await expect(page.locator('#absence-modal')).toBeVisible();
  await page.locator('#absence-reason').selectOption('medical');
  await page.locator('#absence-status').selectOption('submitted');
  await page.locator('#absence-proof').check();
  await page.locator('#absence-modal button.btn-primary').click();
  await expect(page.locator('#absence-modal')).toBeHidden();

  await sessions.nth(2).locator('.mark-btn.duty').click();

  const records = await page.evaluate(() => window.AttendDB.getAllAttendance());
  expect(records).toHaveLength(3);
  expect(records.map(r => r.status)).toEqual(['present', 'absent', 'cancelled']);

  const absent = records.find(r => r.status === 'absent');
  expect(absent.absenceReason).toBe('medical');
  expect(absent.exceptionStatus).toBe('submitted');
  expect(absent.proofStatus).toBe('available');

  const calculation = await page.evaluate((rows) => {
    return window.AttendPolicy.calculate(rows, 3, window.AttendPolicy.defaultPolicy());
  }, records);
  expect(calculation.actualConducted).toBe(2);
  expect(calculation.actualAttended).toBe(1);
  expect(calculation.actualPct).toBe(50);
});

test('Database rejects fractional/unsupported statuses and legacy partial/late records count as absent', async ({ page }) => {
  await launchApp(page);

  const writeResult = await page.evaluate(async () => {
    try {
      await window.AttendDB.upsertAttendance('2026-12-17', 'BAI701', 'invalid-session', 'partial');
      return { rejected: false };
    } catch (error) {
      return { rejected: true, message: error.message };
    }
  });
  expect(writeResult.rejected).toBe(true);
  expect(writeResult.message).toContain('Use present, absent, or cancelled');

  const legacy = await page.evaluate(() => {
    return window.AttendPolicy.calculate([
      { status: 'partial', attendanceFraction: 0.5 },
      { status: 'late' }
    ], 2);
  });
  expect(legacy.actualAttended).toBe(0);
  expect(legacy.rawAbsent).toBe(2);
  expect(legacy.actualPct).toBe(0);
});

test('Bulk marking records full Present or Absent outcomes only', async ({ page }) => {
  await launchApp(page);

  await page.evaluate(() => window.AttendApp.bulkMark('present'));
  let records = await page.evaluate(() => window.AttendDB.getAllAttendance());
  expect(records.length).toBeGreaterThan(0);
  expect(records.every(r => r.status === 'present')).toBe(true);

  await page.evaluate(() => window.AttendApp.bulkMark('partial'));
  records = await page.evaluate(() => window.AttendDB.getAllAttendance());
  expect(records.every(r => r.status === 'present')).toBe(true);
});

test('Student cohort matches and activates a saved institution policy profile', async ({ page }) => {
  await launchApp(page);
  await page.locator('#nav-settings').click();

  await page.locator('#s-institution').fill('Example Autonomous University');
  await page.locator('#s-programme').fill('B.E.');
  await page.locator('#s-branch').fill('Computer Science');
  await page.locator('#s-admission-year').fill('2026');
  await page.locator('#s-scheme').fill('2025');
  await page.locator('#page-settings button[onclick="AttendApp.saveProfile()"]').click();

  await page.locator('#page-settings .policy-editor summary').click();
  await page.locator('#policy-institution-name').fill('Example Autonomous University');
  await page.locator('#policy-name').fill('Academic Attendance Regulations');
  await page.locator('#policy-version').fill('2026.1');
  await page.locator('#policy-effective-from').fill('2026-06-01');
  await page.locator('#policy-programme').fill('B.E.');
  await page.locator('#policy-branch').fill('Computer Science');
  await page.locator('#policy-scheme').fill('2025');
  await page.locator('#policy-admission-from').fill('2025');
  await page.locator('#policy-admission-to').fill('2028');
  await page.locator('#policy-official-minimum').fill('90');
  await page.locator('#rule-medical-evidence').check();
  await page.locator('#rule-medical-outcome').selectOption('count_as_attended');
  await page.locator('#page-settings button[onclick="AttendApp.savePolicyProfile()"]').click();

  await expect(page.locator('#policy-active-summary')).toContainText('Example Autonomous University');
  await page.locator('#nav-dashboard').click();
  await expect(page.locator('#greeting-sub')).toContainText('Forecasts use 90%');
  const saved = await page.evaluate(async () => ({
    profiles: await window.AttendDB.getSetting('attendancePolicyProfiles', []),
    activeId: await window.AttendDB.getSetting('activeAttendancePolicyProfileId', null),
    policy: await window.AttendDB.getSetting('attendancePolicy', null)
  }));
  expect(saved.profiles).toHaveLength(1);
  expect(saved.activeId).toBe(saved.profiles[0].id);
  expect(saved.policy.officialMinimum).toBe(90);
  expect(saved.policy.personalTarget).toBe(87);
  expect(saved.policy.institution.verified).toBe(false);
  expect(saved.policy.reasonRules.medical.requiresEvidence).toBe(true);
});


test('Generalized onboarding saves student cohort and active semester configuration', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#onboarding')).toBeVisible();
  await page.locator('#student-name').fill('New Student');
  await page.locator('#student-institution').fill('Example Autonomous College');
  await page.locator('#student-programme').fill('B.Tech');
  await page.locator('#student-branch').fill('Information Technology');
  await page.locator('#student-admission-year').fill('2026');
  await page.locator('#student-scheme').fill('2025');
  await page.locator('#student-batch').fill('C');
  await page.locator('#onboard-next-btn').click();
  await expect(page.locator('#step-2')).toBeVisible();
  await page.locator('#onboard-semester-number').fill('2');
  await page.locator('#onboard-semester-name').fill('Semester II');
  await page.locator('#onboard-academic-year').fill('2026-27');
  await page.locator('#onboard-semester-start').fill('2027-01-05');
  await page.locator('#onboard-semester-end').fill('2027-05-30');
  await page.locator('#onboard-use-demo').check();
  await page.locator('#step-2 button[onclick="AttendApp.completeOnboarding()"]').click();
  await expect(page.locator('#app')).toBeVisible();

  const saved = await page.evaluate(async () => ({
    profile: await window.AttendDB.getSetting('profile'),
    academic: await window.AttendDB.getSetting('academicConfig')
  }));
  expect(saved.profile.institutionName).toBe('Example Autonomous College');
  expect(saved.profile.programme).toBe('B.Tech');
  expect(saved.profile.admissionYear).toBe(2026);
  expect(saved.academic.semester.number).toBe(2);
  expect(saved.academic.semester.name).toBe('Semester II');
  expect(saved.academic.profile.batch).toBe('C');
});

test('CSV timetable import is previewed before explicit application and preserves attendance history', async ({ page }) => {
  await launchApp(page);
  const firstSession = page.locator('#mark-list .mark-item').first();
  await firstSession.locator('.mark-btn.present').click();
  const priorRecord = await page.evaluate(async () => (await window.AttendDB.getAllAttendance())[0]);
  expect(priorRecord).toBeTruthy();
  expect(priorRecord.semesterId).toBeTruthy();
  await page.locator('#nav-settings').click();

  const csv = [
    'day,subjectId,subjectName,shortName,credits,faculty,subjectType,start,end,sessionType,batch',
    'Monday,CS101,Programming Fundamentals,Programming,4,Faculty A,CORE,09:00,09:55,T,B1',
    'Wednesday,MA101,Mathematics,Math,3,Faculty B,CORE,10:00,10:55,T,B1'
  ].join('\r\n');
  await page.locator('#academic-import-file').setInputFiles({
    name: 'timetable.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv)
  });

  await page.locator('button[onclick="AttendApp.previewAcademicImport()"]').click();
  await expect(page.locator('#academic-import-preview')).toContainText('2 subjects');
  await expect(page.locator('#academic-import-preview')).toContainText('2 weekly sessions');

  await page.evaluate(() => {
    window.__acceptNextDialog = true;
  });
  page.once('dialog', dialog => dialog.accept());
  await page.locator('button[onclick="AttendApp.applyAcademicImport()"]').click();

  const saved = await page.evaluate(async () => ({
    academic: await window.AttendDB.getSetting('academicConfig'),
    subjects: window.AttendTimetable.SUBJECTS.map(subject => subject.id),
    rows: await window.AttendDB.getAllAttendance()
  }));
  expect(saved.academic.subjects.map(subject => subject.id).sort()).toEqual(['CS101', 'MA101']);
  expect(saved.subjects.sort()).toEqual(['CS101', 'MA101']);
  expect(saved.rows).toHaveLength(1);
  expect(saved.rows[0].id).toBe(priorRecord.id);
  expect(saved.rows[0].status).toBe('present');
  expect(saved.rows[0].semesterId).toBe(priorRecord.semesterId);
});

test('Invalid timetable CSV is rejected without changing the active timetable', async ({ page }) => {
  await launchApp(page);
  await page.locator('#nav-settings').click();
  const before = await page.evaluate(async () => (await window.AttendDB.getSetting('academicConfig')).subjects.map(subject => subject.id));
  const csv = [
    'day,subjectId,subjectName,start,end,sessionType',
    'Funday,CS101,Programming Fundamentals,09:00,09:55,T'
  ].join('\n');
  await page.locator('#academic-import-file').setInputFiles({
    name: 'invalid.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv)
  });
  await page.locator('button[onclick="AttendApp.previewAcademicImport()"]').click();
  await expect(page.locator('#academic-import-preview')).toContainText('day must be Sunday');
  const after = await page.evaluate(async () => (await window.AttendDB.getSetting('academicConfig')).subjects.map(subject => subject.id));
  expect(after).toEqual(before);
});


test('Manual timetable builder creates validated sessions during onboarding', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#onboarding')).toBeVisible();
  await page.locator('#student-name').fill('Manual Builder Student');
  await page.locator('#student-institution').fill('Example Autonomous College');
  await page.locator('#student-programme').fill('B.E.');
  await page.locator('#student-branch').fill('Information Technology');
  await page.locator('#student-batch').fill('A');
  await page.locator('#onboard-next-btn').click();

  await page.locator('#onboard-semester-number').fill('1');
  await page.locator('#onboard-semester-name').fill('Semester I');
  await page.locator('#onboard-academic-year').fill('2026-27');
  await page.locator('#onboard-semester-start').fill('2026-07-01');
  await page.locator('#onboard-semester-end').fill('2026-12-20');
  await page.locator('#onboard-use-demo').uncheck();

  const addSession = async (day, start, end) => {
    await page.locator('#onboard-manual-day').selectOption(day);
    await page.locator('#onboard-manual-subject-id').fill('IT101');
    await page.locator('#onboard-manual-subject-name').fill('Programming Fundamentals');
    await page.locator('#onboard-manual-short-name').fill('Programming');
    await page.locator('#onboard-manual-credits').fill('4');
    await page.locator('#onboard-manual-start').fill(start);
    await page.locator('#onboard-manual-end').fill(end);
    await page.locator('#onboard-manual-session-type').selectOption('T');
    await page.locator('#onboard-manual-batch').fill('A');
    await page.locator('#step-2 button[onclick*="addManualTimetableRow"]').click();
  };

  await addSession('Monday', '09:00', '09:55');
  await addSession('Wednesday', '11:00', '11:55');
  await expect(page.locator('#onboard-manual-rows')).toContainText('2.');
  await page.locator('button[onclick="AttendApp.previewOnboardingTimetable()"]').click();
  await expect(page.locator('#onboard-import-preview')).toContainText('1 subjects');
  await expect(page.locator('#onboard-import-preview')).toContainText('2 weekly sessions');
  await page.locator('#step-2 button[onclick="AttendApp.completeOnboarding()"]').click();
  await expect(page.locator('#app')).toBeVisible();

  const config = await page.evaluate(async () => window.AttendDB.getSetting('academicConfig'));
  expect(config.subjects).toHaveLength(1);
  expect(config.subjects[0].id).toBe('IT101');
  expect(Object.values(config.weeklySchedule).reduce((total, rows) => total + rows.length, 0)).toBe(2);
});


test('Photo timetable OCR creates editable suggestions and requires review before onboarding', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#onboarding')).toBeVisible();
  await page.locator('#student-name').fill('Photo OCR Student');
  await page.locator('#student-institution').fill('Example Autonomous College');
  await page.locator('#student-programme').fill('B.E.');
  await page.locator('#student-branch').fill('Computer Science');
  await page.locator('#student-batch').fill('A');
  await page.locator('#onboard-next-btn').click();

  await page.locator('#onboard-semester-number').fill('1');
  await page.locator('#onboard-semester-name').fill('Semester I');
  await page.locator('#onboard-academic-year').fill('2026-27');
  await page.locator('#onboard-semester-start').fill('2026-07-01');
  await page.locator('#onboard-semester-end').fill('2026-12-20');
  await page.locator('#onboard-use-demo').uncheck();

  await page.evaluate(() => {
    // The OCR API is mocked in this browser test; the upload path still validates image MIME/size.
    window.createImageBitmap = undefined;
    window.Tesseract = {
      createWorker: async () => ({
        recognize: async () => ({
          data: {
            text: 'Monday 09:00-09:55 BCS501 Software Engineering\nTuesday 10:00-10:55 BCS502 Computer Networks',
            tsv: ''
          }
        }),
        terminate: async () => {}
      })
    };
  });
  const tinyPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aG2sAAAAASUVORK5CYII=',
    'base64'
  );
  await page.locator('#onboard-timetable-image').setInputFiles({
    name: 'timetable.png',
    mimeType: 'image/png',
    buffer: tinyPng
  });
  await page.locator('#onboard-photo-run').click();
  await expect(page.locator('#onboard-photo-status')).toContainText('Found 2 possible class rows');
  await expect(page.locator('#onboard-photo-review')).toContainText('Software Engineering');
  await expect(page.locator('#onboard-photo-review')).toContainText('Computer Networks');

  const codeInput = page.locator('#onboard-photo-review .ocr-candidate-row').first().locator('input').first();
  await codeInput.fill('CS501');
  await codeInput.blur();

  const reviewChecks = page.locator('#onboard-photo-review .ocr-review-checkbox');
  const useReviewedButton = page.locator('#onboard-photo-review button[onclick*="useOcrCandidates"]');
  await expect(reviewChecks).toHaveCount(2);
  await expect(useReviewedButton).toBeDisabled();

  // Direct calls must not bypass the per-row review gate.
  await page.evaluate(() => window.AttendApp.useOcrCandidates('onboarding'));
  await expect(page.locator('#onboard-manual-rows')).toContainText('No manually added sessions yet.');

  await reviewChecks.nth(0).check();
  await expect(useReviewedButton).toBeDisabled();
  await reviewChecks.nth(1).check();
  await expect(useReviewedButton).toBeEnabled();

  // Editing a checked suggestion invalidates its acknowledgement.
  const secondSubjectName = page.locator('#onboard-photo-review .ocr-candidate-row').nth(1).locator('input').nth(1);
  await secondSubjectName.fill('Computer Networks Verified');
  await secondSubjectName.blur();
  await expect(useReviewedButton).toBeDisabled();
  await reviewChecks.nth(1).check();
  await expect(useReviewedButton).toBeEnabled();

  await useReviewedButton.click();
  await expect(page.locator('#onboard-manual-rows')).toContainText('CS501');
  await page.locator('button[onclick="AttendApp.previewOnboardingTimetable()"]').click();
  await expect(page.locator('#onboard-import-preview')).toContainText('2 subjects');
  await expect(page.locator('#onboard-import-preview')).toContainText('2 weekly sessions');

  await page.locator('#step-2 button[onclick="AttendApp.completeOnboarding()"]').click();
  await expect(page.locator('#app')).toBeVisible();
  const saved = await page.evaluate(async () => window.AttendDB.getSetting('academicConfig'));
  expect(saved.subjects.map(subject => subject.id).sort()).toEqual(['BCS502', 'CS501']);
});
