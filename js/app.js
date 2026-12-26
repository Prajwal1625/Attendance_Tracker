/* ================================================================
   AttendAI — Main Application Controller (js/app.js)
================================================================ */
'use strict';

window.AttendApp = (function() {
  // A class has a binary attendance outcome. 'cancelled' means no class was held.
  const SESSION_OUTCOMES = new Set(['present', 'absent', 'cancelled']);
  const BULK_MARK_OUTCOMES = new Set(['present', 'absent']);

  /* ── STATE ─────────────────────────────────────────────────── */
  let _state = {
    profile:          null,   // student identity and cohort fields
    academicConfig:   null,
    pendingAcademicConfig: null,
    pendingAcademicConfigSource: null,
    onboardManualRows: [],
    settingsManualRows: [],
    onboardOcrRows: [],
    settingsOcrRows: [],
    onboardOcrWarnings: [],
    settingsOcrWarnings: [],
    onboardOcrRawText: '',
    settingsOcrRawText: '',
    onboardOcrPreviewUrl: null,
    settingsOcrPreviewUrl: null,
    target:           87,     // Personal planning target; not an institution rule
    policy:           null,
    policyProfiles:   [],
    activePolicyProfileId: null,
    absenceDraft:     null,
    theme:            'dark',
    allRecords:       [],
    holidays:         [],
    currentPage:      'dashboard',
    markDate:         new Date(),
    analyses:         [],
    initialized:      false,
    overrideSessions: [],     // working copy inside the edit-day modal
    overrideDate:     null    // date string being edited in modal
  };

  function _getPlanningTarget() {
    const personal = Number.isFinite(Number(_state.target)) ? Number(_state.target) : 0;
    const configuredMinimum = _state.policy && Number.isFinite(Number(_state.policy.officialMinimum))
      ? Number(_state.policy.officialMinimum) : 0;
    return Math.max(personal, configuredMinimum);
  }

  function _getPlanningTargetDescription() {
    const official = _state.policy ? _state.policy.officialMinimum : null;
    if (official === null || official === undefined) {
      return 'Personal planning target: ' + _state.target + '%.';
    }
    return 'Personal target: ' + _state.target + '% · Official minimum configured: ' +
      official + '% · Forecasts use ' + _getPlanningTarget() + '%.';
  }

  /* ── INIT ───────────────────────────────────────────────────── */
  async function init() {
    try {
      _setLoad('Opening database…', 15);
      await AttendDB.init();

      _setLoad('Loading profile…', 35);
      _state.profile  = await AttendDB.getSetting('profile');
      _state.target   = await AttendDB.getSetting('target', 87);

      const savedAcademicConfig = await AttendDB.getSetting('academicConfig', null);
      if (savedAcademicConfig) {
        try {
          _state.academicConfig = AttendAcademics.normalizeAcademicConfig(savedAcademicConfig);
        } catch (configError) {
          console.warn('[AttendAI] Saved academic configuration is invalid; using the bundled demo timetable.', configError);
          _state.academicConfig = AttendTimetable.getAcademicConfig(_state.profile || {});
          await AttendDB.setSetting('academicConfig', _state.academicConfig);
        }
      } else {
        _state.academicConfig = AttendTimetable.getAcademicConfig(_state.profile || {});
        if (_state.profile && _state.profile.name) {
          await AttendDB.setSetting('academicConfig', _state.academicConfig);
        }
      }
      AttendTimetable.setAcademicConfig(_state.academicConfig);
      _state.policyProfiles = AttendPolicyProfiles.sanitizeProfiles(
        await AttendDB.getSetting('attendancePolicyProfiles', [])
      );
      _state.activePolicyProfileId = await AttendDB.getSetting('activeAttendancePolicyProfileId', null);
      const savedPolicy = await AttendDB.getSetting('attendancePolicy', AttendPolicy.defaultPolicy());
      const activePolicyProfile = _state.policyProfiles.find(profile => profile.id === _state.activePolicyProfileId);
      if (activePolicyProfile && AttendPolicyProfiles.matchesStudent(activePolicyProfile, _state.profile || {})) {
        _state.policy = AttendPolicyProfiles.toAttendancePolicy(activePolicyProfile, _state.target);
      } else if (_state.activePolicyProfileId) {
        // Never keep applying a previously selected policy after the student cohort changes.
        _state.activePolicyProfileId = null;
        _state.policy = AttendPolicy.defaultPolicy();
        await AttendDB.setSetting('activeAttendancePolicyProfileId', null);
        await AttendDB.setSetting('attendancePolicy', _state.policy);
      } else {
        _state.policy = AttendPolicy.normalizePolicy(savedPolicy);
      }
      _state.theme    = await AttendDB.getSetting('theme', 'dark');

      _setLoad('Loading attendance data…', 55);
      _state.allRecords = await AttendDB.getAllAttendance();

      _setLoad('Loading holidays…', 70);
      _state.holidays = await AttendDB.getHolidays();
      AttendTimetable.setHolidays(_state.holidays);
      const savedOverrides = await AttendDB.getAllOverrides();
      AttendTimetable.setOverrides(savedOverrides);

      _setLoad('Preparing AI engine…', 85);
      AttendTimetable.setBatch(_state.profile && _state.profile.batch ? _state.profile.batch : _state.academicConfig.profile.batch);

      _setLoad('Ready!', 100);
      await _delay(450);

      // Apply saved theme
      _applyTheme(_state.theme, false);

      // Fade out loading screen
      const ls = document.getElementById('loading-screen');
      ls.style.opacity = '0';
      ls.style.pointerEvents = 'none';
      setTimeout(() => { ls.style.display = 'none'; }, 400);

      if (!_state.profile || !_state.profile.name) {
        _showOnboarding();
      } else {
        _showApp();
      }
    } catch (err) {
      _setLoad('Error: ' + err.message, 100);
      console.error('[AttendAI] Init error:', err);
    }
  }

  function _setLoad(text, pct) {
    const s = document.getElementById('loading-status');
    const f = document.getElementById('loading-fill');
    if (s) s.textContent = text;
    if (f) f.style.width = pct + '%';
  }

  /* ── ONBOARDING ─────────────────────────────────────────────── */
  function _showOnboarding() {
    const el = document.getElementById('onboarding');
    if (el) el.classList.remove('hidden');
    _renderSubjectChips();
  }

  function _renderSubjectChips() {
    const el = document.getElementById('subject-chips');
    if (!el) return;
    el.innerHTML = AttendTimetable.SUBJECTS.map(s =>
      `<span class="chip" style="background:${s.color}22;color:${s.color};border:1px solid ${s.color}44">${s.shortName}</span>`
    ).join('');
  }

  function _getOnboardingProfile() {
    const name = document.getElementById('student-name').value.trim();
    const usn = document.getElementById('student-usn').value.trim();
    const institutionName = document.getElementById('student-institution').value.trim();
    const programme = document.getElementById('student-programme').value.trim();
    const branch = document.getElementById('student-branch').value.trim();
    const admissionYearText = document.getElementById('student-admission-year').value.trim();
    const admissionYear = admissionYearText === '' ? null : Number(admissionYearText);
    const scheme = document.getElementById('student-scheme').value.trim();
    const batch = document.getElementById('student-batch').value.trim();

    if (!name) throw new Error('Please enter your full name.');
    if (!institutionName || !programme || !branch) {
      throw new Error('Enter your institution, programme, and branch to set up your academic profile.');
    }
    if (admissionYear !== null && (!Number.isInteger(admissionYear) || admissionYear < 2000 || admissionYear > 2100)) {
      throw new Error('Admission year must be a valid year from 2000 to 2100.');
    }
    return { name, usn, batch, institutionName, programme, branch, admissionYear, scheme };
  }

  function _makeSemesterId(number, academicYear, profile) {
    const student = profile || _state.profile || {};
    const scopeParts = [
      student.institutionName || student.institution,
      student.programme || student.program,
      student.branch,
      student.admissionYear,
      student.scheme
    ].filter(value => value !== undefined && value !== null && String(value).trim() !== '');
    const scope = scopeParts.join('-').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 72) || 'student';
    const year = String(academicYear || '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    return 'semester-' + number + '-' + year + '-' + scope;
  }

  function _getOnboardingSemester() {
    const number = Number(document.getElementById('onboard-semester-number').value);
    const name = document.getElementById('onboard-semester-name').value.trim();
    const academicYear = document.getElementById('onboard-academic-year').value.trim();
    const start = document.getElementById('onboard-semester-start').value;
    const end = document.getElementById('onboard-semester-end').value;
    const targetAttendance = Number(document.getElementById('onboard-target').value || 87);
    if (!Number.isInteger(number) || number < 1 || number > 8) throw new Error('Semester number must be from 1 to 8.');
    if (!name || !academicYear || !start || !end) throw new Error('Complete the semester name, academic year, and date range.');
    if (end <= start) throw new Error('Semester end date must be after the start date.');
    if (!Number.isFinite(targetAttendance) || targetAttendance < 50 || targetAttendance > 100) {
      throw new Error('Personal planning target must be between 50 and 100%.');
    }
    return {
      id: _makeSemesterId(number, academicYear, _getOnboardingProfile()),
      number,
      name,
      academicYear,
      start,
      end,
      targetAttendance
    };
  }

  function nextOnboardStep() {
    try {
      _getOnboardingProfile();
      document.getElementById('step-1').classList.add('hidden');
      document.getElementById('step-2').classList.remove('hidden');
      _renderSubjectChips();
      const defaultSemester = AttendTimetable.SEMESTER;
      const semesterName = document.getElementById('onboard-semester-name');
      if (semesterName && !semesterName.dataset.initialized) {
        semesterName.value = defaultSemester.name || 'Semester I';
        document.getElementById('onboard-semester-number').value = defaultSemester.number || 7;
        document.getElementById('onboard-academic-year').value = defaultSemester.academicYear || '2026-27';
        document.getElementById('onboard-semester-start').value = defaultSemester.start;
        document.getElementById('onboard-semester-end').value = defaultSemester.end;
        semesterName.dataset.initialized = 'true';
      }
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  function prevOnboardStep() {
    document.getElementById('step-2').classList.add('hidden');
    document.getElementById('step-1').classList.remove('hidden');
  }

  async function _readSelectedFile(inputId) {
    const input = document.getElementById(inputId);
    const file = input && input.files && input.files[0];
    if (!file) return null;
    if (file.size > 2 * 1024 * 1024) throw new Error('Please keep timetable files under 2 MB.');
    return { name: file.name, text: await file.text() };
  }

  function _manualRowsFor(scope) {
    return scope === 'settings' ? _state.settingsManualRows : _state.onboardManualRows;
  }

  function _renderManualRows(scope) {
    const prefix = scope === 'settings' ? 'settings' : 'onboard';
    const container = document.getElementById(prefix + '-manual-rows');
    if (!container) return;
    const rows = _manualRowsFor(scope);
    if (!rows.length) {
      container.textContent = 'No manually added sessions yet.';
      return;
    }
    container.innerHTML = rows.map((row, index) =>
      '<div class="manual-row-chip"><span><strong>' + (index + 1) + '. ' +
      _escapeHTML(row.day) + ' · ' + _escapeHTML(row.subjectId) + '</strong>' +
      '<small>' + _escapeHTML(row.subjectName) + ' · ' + _escapeHTML(row.start) + '–' +
      _escapeHTML(row.end) + ' · ' + _escapeHTML(row.sessionType) +
      (row.batch ? ' · ' + _escapeHTML(row.batch) : '') + '</small></span></div>'
    ).join('');
  }

  function addManualTimetableRow(scope) {
    const prefix = scope === 'settings' ? 'settings' : 'onboard';
    const field = name => document.getElementById(prefix + '-manual-' + name);
    try {
      const subjectId = field('subject-id').value.trim();
      const subjectName = field('subject-name').value.trim();
      const start = field('start').value;
      const end = field('end').value;
      const creditsText = field('credits').value.trim();
      const credits = creditsText === '' ? 0 : Number(creditsText);
      if (!subjectId || !subjectName) throw new Error('Enter both subject code and subject name.');
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(start) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(end) || end <= start) {
        throw new Error('Enter valid 24-hour start and end times; end must be later.');
      }
      if (!Number.isFinite(credits) || credits < 0 || credits > 30) {
        throw new Error('Credits must be a number from 0 to 30.');
      }
      const row = {
        day: field('day').value,
        subjectId,
        subjectName,
        shortName: field('short-name').value.trim(),
        credits,
        faculty: field('faculty').value.trim(),
        subjectType: field('subject-type').value,
        start,
        end,
        sessionType: field('session-type').value,
        batch: field('batch').value.trim()
      };
      if (!row.day) throw new Error('Choose a weekday.');
      _manualRowsFor(scope).push(row);
      field('subject-id').value = '';
      field('subject-name').value = '';
      field('short-name').value = '';
      field('start').value = '';
      field('end').value = '';
      _renderManualRows(scope);
      toast('Session added. Add the remaining slots, then validate the timetable.', 'success');
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  function clearManualTimetableRows(scope) {
    const prefix = scope === 'settings' ? 'settings' : 'onboard';
    _manualRowsFor(scope).length = 0;
    _renderManualRows(scope);
    const preview = document.getElementById(prefix === 'settings' ? 'academic-import-preview' : 'onboard-import-preview');
    if (preview) preview.classList.add('hidden');
  }

  function _manualRowsCSV(scope) {
    const rows = _manualRowsFor(scope);
    return rows.length ? AttendTimetableImport.rowsToCSV(rows) : '';
  }

  function _ocrRowsFor(scope) {
    return scope === 'settings' ? _state.settingsOcrRows : _state.onboardOcrRows;
  }

  function _ocrWarningsFor(scope) {
    return scope === 'settings' ? _state.settingsOcrWarnings : _state.onboardOcrWarnings;
  }

  function _ocrRawTextFor(scope) {
    return scope === 'settings' ? _state.settingsOcrRawText : _state.onboardOcrRawText;
  }

  function _setOcrState(scope, rows, warnings, rawText) {
    // Every fresh OCR suggestion starts unchecked. Students must compare each
    // row with the source timetable before it can enter the import workflow.
    const reviewRows = rows.map(row => ({ ...row, manuallyReviewed: false }));
    if (scope === 'settings') {
      _state.settingsOcrRows = reviewRows;
      _state.settingsOcrWarnings = warnings;
      _state.settingsOcrRawText = rawText;
    } else {
      _state.onboardOcrRows = reviewRows;
      _state.onboardOcrWarnings = warnings;
      _state.onboardOcrRawText = rawText;
    }
  }

  function _renderOcrReview(scope) {
    const prefix = scope === 'settings' ? 'settings' : 'onboard';
    const container = document.getElementById(prefix + '-photo-review');
    if (!container) return;
    const rows = _ocrRowsFor(scope);
    const warnings = _ocrWarningsFor(scope);
    const rawText = _ocrRawTextFor(scope);
    const dayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    const dayOptions = dayNames.map(day => '<option value="' + day + '">' + day + '</option>').join('');
    const typeOptions = [
      ['T', 'Theory'], ['L', 'Lab / Practical'], ['P', 'Project'], ['OTHER', 'Other']
    ].map(([value, label]) => '<option value="' + value + '">' + label + '</option>').join('');
    const reviewedCount = rows.filter(row => row.manuallyReviewed === true).length;
    const unreviewedCount = rows.length - reviewedCount;

    const rowsMarkup = rows.map((row, index) => {
      const field = (key, label, value, type) =>
        '<label class="ocr-field"><span>' + label + '</span><input type="' + (type || 'text') +
        '" value="' + _escapeHTML(value) + '" onchange="AttendApp.updateOcrCandidate(\'' +
        scope + '\',' + index + ',\'' + key + '\',this.value)"></label>';
      return '<div class="ocr-candidate-row">' +
        '<div class="ocr-candidate-heading"><strong>Suggestion ' + (index + 1) + '</strong>' +
        '<span>' + (row.confidence === null || row.confidence === undefined ? 'Text match' : 'OCR confidence ' + row.confidence + '%') + '</span>' +
        '<button type="button" class="ocr-remove-btn" onclick="AttendApp.removeOcrCandidate(\'' + scope + '\',' + index + ')">Remove</button></div>' +
        '<div class="ocr-candidate-fields">' +
          '<label class="ocr-field"><span>Day</span><select onchange="AttendApp.updateOcrCandidate(\'' + scope + '\',' + index + ',\'day\',this.value)">' +
            dayOptions.replace('value="' + _escapeHTML(row.day) + '"', 'value="' + _escapeHTML(row.day) + '" selected') + '</select></label>' +
          field('subjectId', 'Subject code', row.subjectId || '') +
          field('subjectName', 'Subject name', row.subjectName || '') +
          field('start', 'Start', row.start || '', 'time') +
          field('end', 'End', row.end || '', 'time') +
          '<label class="ocr-field"><span>Session type</span><select onchange="AttendApp.updateOcrCandidate(\'' + scope + '\',' + index + ',\'sessionType\',this.value)">' +
            typeOptions.replace('value="' + _escapeHTML(row.sessionType || 'T') + '"', 'value="' + _escapeHTML(row.sessionType || 'T') + '" selected') + '</select></label>' +
          field('batch', 'Batch / section', row.batch || '') +
        '</div>' +
        (row.sourceLine ? '<p class="ocr-source-line">Read as: ' + _escapeHTML(row.sourceLine) + '</p>' : '') +
        '<label class="ocr-manual-review"><input class="ocr-review-checkbox" type="checkbox" ' +
          (row.manuallyReviewed === true ? 'checked ' : '') +
          'onchange="AttendApp.markOcrCandidateReviewed(\'' + scope + '\',' + index + ',this.checked)">' +
          '<span>I compared this row with the original timetable and verified it.</span></label>' +
      '</div>';
    }).join('');

    const warningsMarkup = warnings.length
      ? '<ul class="ocr-warning-list">' + warnings.map(warning => '<li>' + _escapeHTML(warning) + '</li>').join('') + '</ul>'
      : '<p class="import-valid-note">No parser warnings.</p>';
    const rawMarkup = rawText
      ? '<details class="ocr-raw-details"><summary>View recognised text</summary><textarea readonly rows="6">' + _escapeHTML(rawText) + '</textarea></details>'
      : '';

    container.innerHTML =
      '<div class="ocr-review-panel">' +
        '<div class="ocr-review-header"><strong>Review extracted timetable rows</strong><span>' +
          reviewedCount + ' / ' + rows.length + ' rows checked</span></div>' +
        warningsMarkup +
        (rowsMarkup || '<p class="import-limit-note">No complete class rows were identified. You can still use the recognised text below and add rows manually.</p>') +
        '<p class="ocr-review-requirement">' +
          (unreviewedCount ? 'Compare every suggestion with the original timetable and check each confirmation box (' + unreviewedCount + ' remaining).' : 'Every extracted row has been explicitly reviewed.') +
        '</p>' +
        '<div class="import-actions">' +
          '<button type="button" class="btn-ghost" onclick="AttendApp.addOcrCandidate(\'' + scope + '\')">Add blank suggestion</button>' +
          '<button type="button" class="btn-primary" onclick="AttendApp.useOcrCandidates(\'' + scope + '\')" ' +
            (rows.length && unreviewedCount === 0 ? '' : 'disabled') +
            '>Use reviewed rows in timetable setup</button>' +
        '</div>' +
        rawMarkup +
      '</div>';
    container.classList.remove('hidden');
  }

  function updateOcrCandidate(scope, index, field, value) {
    const allowed = new Set(['day', 'subjectId', 'subjectName', 'start', 'end', 'sessionType', 'batch']);
    const rows = _ocrRowsFor(scope);
    if (!allowed.has(field) || !rows[index]) return;
    rows[index][field] = String(value || '').trim();
    // Any edit invalidates the earlier acknowledgement for this row.
    rows[index].manuallyReviewed = false;
    _renderOcrReview(scope);
  }

  function markOcrCandidateReviewed(scope, index, checked) {
    const rows = _ocrRowsFor(scope);
    if (!rows[index]) return;
    rows[index].manuallyReviewed = checked === true;
    _renderOcrReview(scope);
  }

  function removeOcrCandidate(scope, index) {
    _ocrRowsFor(scope).splice(index, 1);
    _renderOcrReview(scope);
  }

  function addOcrCandidate(scope) {
    _ocrRowsFor(scope).push({
      day: 'Monday',
      subjectId: '',
      subjectName: '',
      shortName: '',
      credits: 0,
      faculty: '',
      subjectType: 'CORE',
      start: '',
      end: '',
      sessionType: 'T',
      batch: '',
      confidence: null,
      sourceLine: '',
      manuallyReviewed: false
    });
    _renderOcrReview(scope);
  }

  function useOcrCandidates(scope) {
    const candidates = _ocrRowsFor(scope);
    if (!candidates.length) {
      toast('There are no photo suggestions to add.', 'warning');
      return false;
    }
    if (candidates.some(row => row.manuallyReviewed !== true)) {
      toast('Review every photo suggestion against the original timetable before importing.', 'warning');
      _renderOcrReview(scope);
      return false;
    }
    const manualRows = _manualRowsFor(scope);
    if (manualRows.length && !window.confirm('Replace the existing manual timetable rows with these photo suggestions?')) return;

    const rows = candidates.map(row => ({
      day: row.day,
      subjectId: row.subjectId,
      subjectName: row.subjectName,
      shortName: row.subjectName || row.shortName || '',
      credits: 0,
      faculty: '',
      subjectType: row.subjectType || 'CORE',
      start: row.start,
      end: row.end,
      sessionType: row.sessionType || 'T',
      batch: row.batch || (_state.profile && _state.profile.batch) || ''
    }));
    manualRows.splice(0, manualRows.length, ...rows);
    _renderManualRows(scope);

    const prefix = scope === 'settings' ? 'settings' : 'onboard';
    const fileInput = document.getElementById(prefix === 'settings' ? 'academic-import-file' : 'onboard-timetable-file');
    const csvInput = document.getElementById(prefix === 'settings' ? 'academic-manual-csv' : 'onboard-timetable-csv');
    if (fileInput) fileInput.value = '';
    if (csvInput) csvInput.value = '';
    const demo = document.getElementById('onboard-use-demo');
    if (demo) demo.checked = false;
    toast(rows.length + ' photo suggestions added to the manual timetable. Correct missing values, then validate.', 'success');
  }

  function resetPhotoOcr(scope) {
    const prefix = scope === 'settings' ? 'settings' : 'onboard';
    const fileInput = document.getElementById(prefix + '-timetable-image');
    const status = document.getElementById(prefix + '-photo-status');
    const preview = document.getElementById(prefix + '-photo-preview');
    const review = document.getElementById(prefix + '-photo-review');
    const urlKey = scope === 'settings' ? 'settingsOcrPreviewUrl' : 'onboardOcrPreviewUrl';

    _setOcrState(scope, [], [], '');
    if (_state[urlKey]) {
      URL.revokeObjectURL(_state[urlKey]);
      _state[urlKey] = null;
    }
    if (preview) {
      preview.removeAttribute('src');
      preview.classList.add('hidden');
    }
    if (review) {
      review.innerHTML = '';
      review.classList.add('hidden');
    }

    const file = fileInput && fileInput.files && fileInput.files[0];
    if (!file) {
      if (status) status.textContent = 'Choose a timetable photo to begin.';
      return;
    }
    if (file.size > AttendTimetableOCR.MAX_IMAGE_BYTES || !/^image\/(jpeg|png|webp|bmp)$/i.test(file.type || '')) {
      if (status) status.textContent = 'Choose a JPG, PNG, WebP or BMP photo under 10 MB.';
      return;
    }

    _state[urlKey] = URL.createObjectURL(file);
    if (preview) {
      preview.src = _state[urlKey];
      preview.classList.remove('hidden');
    }
    if (status) status.textContent = 'New photo selected. Run extraction to create fresh suggestions.';
  }

  async function extractTimetableFromPhoto(scope) {
    const prefix = scope === 'settings' ? 'settings' : 'onboard';
    const fileInput = document.getElementById(prefix + '-timetable-image');
    const status = document.getElementById(prefix + '-photo-status');
    const preview = document.getElementById(prefix + '-photo-preview');
    const button = document.getElementById(prefix + '-photo-run');
    const file = fileInput && fileInput.files && fileInput.files[0];
    if (!file) {
      toast('Choose a timetable photo first.', 'warning');
      return false;
    }

    if (button) button.disabled = true;
    if (status) status.textContent = 'Starting photo extraction…';
    try {
      const urlKey = scope === 'settings' ? 'settingsOcrPreviewUrl' : 'onboardOcrPreviewUrl';
      if (!_state[urlKey]) {
        _state[urlKey] = URL.createObjectURL(file);
        if (preview) {
          preview.src = _state[urlKey];
          preview.classList.remove('hidden');
        }
      }

      const result = await AttendTimetableOCR.recognizeImage(file, progress => {
        if (status) status.textContent = progress.label +
          (progress.progress === null || progress.progress === undefined ? '' : ' ' + progress.progress + '%');
      });
      const parsed = AttendTimetableOCR.parseRecognition(result.text, result.tsv);
      _setOcrState(scope, parsed.rows, parsed.warnings, parsed.recognisedText);
      _renderOcrReview(scope);
      if (status) status.textContent = parsed.rows.length
        ? 'Found ' + parsed.rows.length + ' possible class rows. Review each one before importing.'
        : 'Text extracted, but no complete class rows were detected. Review the text or add rows manually.';
      toast(parsed.rows.length
        ? 'Photo text extracted. Verify the suggested rows against the original timetable.'
        : 'Text extracted. Some rows need manual timetable entry.', parsed.rows.length ? 'success' : 'warning');
      return parsed.rows.length > 0;
    } catch (error) {
      if (status) status.textContent = error.message;
      toast(error.message, 'error');
      return false;
    } finally {
      if (button) button.disabled = false;
    }
  }

  function _mergeStudentIntoAcademicConfig(config, profile) {
    const copy = JSON.parse(JSON.stringify(config));
    copy.semester.id = _makeSemesterId(copy.semester.number, copy.semester.academicYear, profile);
    copy.profile = {
      ...copy.profile,
      id: profile.usn || copy.profile.id || 'student-profile',
      name: profile.name,
      usn: profile.usn || '',
      institution: profile.institutionName,
      program: profile.programme,
      branch: profile.branch,
      scheme: profile.scheme || '',
      batch: profile.batch || '',
      admissionYear: profile.admissionYear
    };
    return AttendAcademics.normalizeAcademicConfig(copy);
  }

  function _renderAcademicPreview(elementId, config, warnings) {
    const el = document.getElementById(elementId);
    if (!el) return;
    const summary = AttendTimetableImport.summarize(config);
    const warningMarkup = (warnings || []).length
      ? '<ul class="import-warning-list">' + warnings.map(item => '<li>' + _escapeHTML(item) + '</li>').join('') + '</ul>'
      : '<p class="import-valid-note">No timetable overlap warnings detected.</p>';
    el.innerHTML =
      '<div class="import-preview-card">' +
        '<strong>' + _escapeHTML(summary.semester) + ' · ' + _escapeHTML(summary.academicYear) + '</strong>' +
        '<span>' + _escapeHTML(summary.institution) + ' · ' + _escapeHTML(summary.programme) + ' · ' + _escapeHTML(summary.branch) + '</span>' +
        '<span>' + summary.subjectCount + ' subjects · ' + summary.sessionCount + ' weekly sessions · ' + summary.dayCount + ' teaching days</span>' +
        warningMarkup +
      '</div>';
    el.classList.remove('hidden');
  }

  async function previewOnboardingTimetable() {
    try {
      const profile = _getOnboardingProfile();
      const semester = _getOnboardingSemester();
      const selectedFile = await _readSelectedFile('onboard-timetable-file');
      const pastedCSV = document.getElementById('onboard-timetable-csv').value.trim();
      const manualCSV = pastedCSV || _manualRowsCSV('onboarding');
      let config;
      let source = 'demo';

      if (selectedFile) {
        if (/\.json$/i.test(selectedFile.name)) {
          source = 'json';
          config = AttendAcademics.parseAcademicConfig(selectedFile.text);
          config = _mergeStudentIntoAcademicConfig(config, profile);
        } else if (/\.csv$/i.test(selectedFile.name) || /\.txt$/i.test(selectedFile.name)) {
          source = 'csv';
          config = AttendTimetableImport.parseCSVTimetable(selectedFile.text, { profile, semester });
        } else {
          throw new Error('Choose a .csv or .json timetable file.');
        }
      } else if (manualCSV) {
        source = pastedCSV ? 'csv' : 'manual';
        config = AttendTimetableImport.parseCSVTimetable(manualCSV, { profile, semester });
      } else {
        const demoToggle = document.getElementById('onboard-use-demo');
        if (!demoToggle || !demoToggle.checked) throw new Error('Choose a timetable CSV/JSON file, paste timetable rows, or select the demo timetable.');
        config = AttendTimetable.getAcademicConfig(profile);
        config = _mergeStudentIntoAcademicConfig(config, profile);
        config.semester = { ...config.semester, ...semester };
        config = AttendAcademics.normalizeAcademicConfig(config);
      }

      const validation = AttendAcademics.validateAcademicConfig(config);
      if (!validation.valid) throw new Error(validation.errors.join(' '));
      _state.pendingAcademicConfig = config;
      _state.pendingAcademicConfigSource = source;
      _renderAcademicPreview('onboard-import-preview', config, validation.warnings);
      toast('Timetable validated. Review the preview before launching AttendAI.', 'success');
      return true;
    } catch (error) {
      _state.pendingAcademicConfig = null;
      _state.pendingAcademicConfigSource = null;
      const preview = document.getElementById('onboard-import-preview');
      if (preview) {
        preview.textContent = error.message;
        preview.classList.remove('hidden');
      }
      toast(error.message, 'error');
      return false;
    }
  }

  async function _commitAcademicConfig(config) {
    const normalized = AttendAcademics.normalizeAcademicConfig(config);
    AttendTimetable.setAcademicConfig(normalized);
    AttendTimetable.setBatch(_state.profile && _state.profile.batch ? _state.profile.batch : normalized.profile.batch);
    await AttendDB.setSetting('academicConfig', normalized);
    _state.academicConfig = normalized;
    AttendTimetable.setHolidays(_state.holidays || []);
    _updateSidebarStudent();
    _updateSemesterProgress();
    _state.allRecords = await AttendDB.getAllAttendance();
    _state.analyses = AttendAI.analyzeAll(_state.allRecords, _getPlanningTarget(), _state.policy);
    await loadDashboard();
    loadTimetable();
    return normalized;
  }

  async function completeOnboarding() {
    let profile;
    try {
      profile = _getOnboardingProfile();
      if (!(await previewOnboardingTimetable())) return;
      const semester = _getOnboardingSemester();
      let config = _state.pendingAcademicConfig;
      config = _mergeStudentIntoAcademicConfig(config, profile);
      if (_state.pendingAcademicConfigSource !== 'json') {
        config.semester = { ...config.semester, ...semester };
      }
      config = AttendAcademics.normalizeAcademicConfig(config);

      await AttendDB.setSetting('profile', profile);
      await AttendDB.setSetting('target', semester.targetAttendance);
      await AttendDB.setSetting('theme', 'dark');
      _state.profile = profile;
      _state.target = semester.targetAttendance;

      const matchingPolicies = AttendPolicyProfiles.findMatches(_state.policyProfiles, profile);
      if (matchingPolicies.length === 1) {
        await _activatePolicyProfile(matchingPolicies[0]);
      } else {
        const activePolicy = _state.policyProfiles.find(item => item.id === _state.activePolicyProfileId);
        if (activePolicy && !AttendPolicyProfiles.matchesStudent(activePolicy, profile)) {
          await _deactivatePolicyProfile();
        }
      }

      if (_state.policy) {
        _state.policy.personalTarget = _state.target;
        await AttendDB.setSetting('attendancePolicy', _state.policy);
      }
      _state.academicConfig = config;
      await _commitAcademicConfig(config);

      document.getElementById('onboarding').classList.add('hidden');
      _showApp();
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  /* ── APP BOOTSTRAP ─────────────────────────────────────────── */
  function _showApp() {
    const app = document.getElementById('app');
    app.classList.remove('hidden');
    _setupEventListeners();
    _updateSidebarStudent();
    _updateSemesterProgress();
    _updateHeaderDate();
    navigate('dashboard');
    _state.initialized = true;
  }

  function _setupEventListeners() {
    // Sidebar nav + bottom nav
    document.querySelectorAll('.nav-item[data-page], .bnav-item[data-page]').forEach(el => {
      el.addEventListener('click', e => {
        e.preventDefault();
        navigate(el.dataset.page);
      });
    });

    // Hamburger
    document.getElementById('hamburger-btn').addEventListener('click', _openSidebar);

    // Sidebar overlay + close btn
    document.getElementById('sidebar-overlay').addEventListener('click', _closeSidebar);
    document.getElementById('sidebar-close').addEventListener('click',   _closeSidebar);

    // Theme toggle (header)
    document.getElementById('theme-btn').addEventListener('click', _toggleTheme);

    // Dark mode toggle in settings
    document.getElementById('dark-toggle').addEventListener('change', e => {
      _applyTheme(e.target.checked ? 'dark' : 'light', true);
    });

    // Notification panel
    document.getElementById('notif-btn').addEventListener('click', () => toggleNotifPanel(true));
  }

  /* ── NAVIGATION ─────────────────────────────────────────────── */
  function navigate(page) {
    document.querySelectorAll('.page').forEach(p => {
      p.classList.remove('active');
      p.classList.add('hidden');
    });
    const target = document.getElementById('page-' + page);
    if (target) { target.classList.remove('hidden'); target.classList.add('active'); }

    document.querySelectorAll('.nav-item, .bnav-item').forEach(el => {
      el.classList.toggle('active', el.dataset.page === page);
    });

    const titles = {
      dashboard:'Dashboard', mark:'Mark Attendance', subjects:'Subjects',
      analytics:'Analytics', timetable:'Timetable', settings:'Settings'
    };
    const subs = {
      dashboard:'Track your academic progress',
      mark:'Record daily class attendance',
      subjects:'Subject-wise breakdown',
      analytics:'Trends & insights',
      timetable:(AttendTimetable.SEMESTER.name || 'Semester') + ' schedule',
      settings:'Preferences & data'
    };
    document.getElementById('page-heading').textContent = titles[page] || page;
    document.getElementById('page-sub').textContent     = subs[page]  || '';

    _closeSidebar();
    _state.currentPage = page;

    switch(page) {
      case 'dashboard':  loadDashboard();  break;
      case 'mark':       loadMarkPage();   break;
      case 'subjects':   loadSubjects();   break;
      case 'analytics':  loadAnalytics();  break;
      case 'timetable':  loadTimetable();  break;
      case 'settings':   loadSettings();   break;
    }
  }

  /* ── SIDEBAR ────────────────────────────────────────────────── */
  function _openSidebar()  {
    document.getElementById('sidebar').classList.add('open');
    document.getElementById('sidebar-overlay').classList.add('active');
  }
  function _closeSidebar() {
    document.getElementById('sidebar').classList.remove('open');
    document.getElementById('sidebar-overlay').classList.remove('active');
  }

  /* ── THEME ──────────────────────────────────────────────────── */
  function _toggleTheme() {
    const newTheme = _state.theme === 'dark' ? 'light' : 'dark';
    _applyTheme(newTheme, true);
  }
  function _applyTheme(theme, save = false) {
    _state.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    document.getElementById('theme-btn').textContent = theme === 'dark' ? '🌙' : '☀️';
    const tog = document.getElementById('dark-toggle');
    if (tog) tog.checked = theme === 'dark';
    AttendCharts.destroyAll();
    if (save) AttendDB.setSetting('theme', theme);
    // Re-render page charts after theme change
    if (_state.initialized) {
      if (_state.currentPage === 'analytics') loadAnalytics();
    }
  }

  /* ── HEADER & SIDEBAR INFO ──────────────────────────────────── */
  function _updateHeaderDate() {
    const el = document.getElementById('header-date-chip');
    if (el) el.textContent = AttendUtils.formatDate(new Date(), 'medium');
  }
  function _updateSidebarStudent() {
    const p  = _state.profile || {};
    const av = document.getElementById('student-avatar');
    const nm = document.getElementById('student-name-display');
    const mt = document.getElementById('student-meta');
    const ltr = (p.name || 'S')[0].toUpperCase();
    if (av) av.textContent = ltr;
    if (nm) nm.textContent = p.name || 'Student';
    const semesterName = AttendTimetable.SEMESTER.name || 'Semester';
    const batchLabel = p.batch ? 'Batch ' + p.batch + ' · ' : '';
    if (mt) mt.textContent = batchLabel + semesterName;
  }
  function _updateSemesterProgress() {
    const start = AttendUtils.strToDate(AttendTimetable.SEMESTER.start);
    const end   = AttendUtils.strToDate(AttendTimetable.SEMESTER.end);
    const now   = new Date();
    const pct   = AttendUtils.clamp(((now - start) / (end - start)) * 100, 0, 100);
    const semester = AttendTimetable.SEMESTER;
    document.title = 'AttendAI — Smart Attendance Tracker · ' + (semester.name || 'Semester');
    const comparisonMeta = document.getElementById('comparison-meta');
    if (comparisonMeta) comparisonMeta.textContent = 'Current semester · ' + _getPlanningTarget() + '% planning threshold shown';
    const calendarMeta = document.getElementById('calendar-period-meta');
    if (calendarMeta) calendarMeta.textContent = (semester.name || 'Semester') + ' · ' +
      semester.start + ' to ' + semester.end;
    const fill  = document.getElementById('sem-fill');
    const pctEl = document.getElementById('sem-pct');
    if (fill)  fill.style.width = pct.toFixed(1) + '%';
    if (pctEl) pctEl.textContent = pct.toFixed(0) + '%';
    const dates = document.getElementById('sem-dates');
    if (dates) {
      const startLabel = start.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
      const endLabel = end.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
      dates.textContent = startLabel + ' → ' + endLabel;
    }
  }

  /* ── DASHBOARD ──────────────────────────────────────────────── */
  async function loadDashboard() {
    _state.allRecords = await AttendDB.getAllAttendance();
    _state.analyses   = AttendAI.analyzeAll(_state.allRecords, _getPlanningTarget(), _state.policy);

    // Greeting
    const p = _state.profile || {};
    document.getElementById('page-heading').textContent = `Hi, ${p.name || 'Student'}! 👋`;
    document.getElementById('page-sub').textContent     = AttendUtils.getGreeting();
    const greetingSub = document.getElementById('greeting-sub');
    if (greetingSub) greetingSub.textContent = _getPlanningTargetDescription();

    // Overall stats
    const overall = AttendAI.getOverallStats(_state.analyses);
    document.getElementById('qs-attended').textContent  = overall.totalAttended;
    document.getElementById('qs-absent').textContent    = overall.totalAbsent;
    document.getElementById('qs-remaining').textContent = overall.totalFuture;

    // Ring chart
    AttendCharts.drawRingChart(
      'overall-ring-chart',
      overall.overallPct,
      _getPlanningTarget()
    );
    document.getElementById('overall-pct-text').textContent = AttendUtils.fmtPct(overall.overallPct);
    const actualText = document.getElementById('overall-actual-text');
    if (actualText) actualText.textContent = 'Actual: ' + AttendUtils.fmtPct(overall.overallActualPct);

    // AI Alert banner
    _renderAlertBanner(_state.analyses);

    // Subject cards
    _renderSubjectCards(_state.analyses);

    // Today's schedule
    const today = new Date(); today.setHours(0,0,0,0);
    const todayStr  = AttendUtils.dateToStr(today);
    const sessions  = AttendTimetable.getSessionsForDate(today);
    const dayRecs   = _state.allRecords.filter(r => r.date === todayStr);

    document.getElementById('today-label').textContent = AttendUtils.formatDate(today, 'full');
    _renderTodayList(sessions, dayRecs, todayStr);
  }

  function _renderAlertBanner(analyses) {
    const banner    = document.getElementById('ai-alert-banner');
    const criticals = analyses.filter(a => a.alertLevel === 'critical');
    const warnings  = analyses.filter(a => a.alertLevel === 'warning');

    if (criticals.length > 0) {
      const names = criticals.map(a => AttendTimetable.getSubject(a.subjectId)?.shortName).join(', ');
      banner.className = 'ai-banner critical';
      banner.innerHTML = `<div class="banner-icon">🚨</div>
        <div class="banner-content">
          <strong>CRITICAL — Attend every class!</strong>
          <p>${names}: You cannot miss any more classes this semester.</p>
        </div>`;
      banner.classList.remove('hidden');
    } else if (warnings.length > 0) {
      const names = warnings.map(a => AttendTimetable.getSubject(a.subjectId)?.shortName).join(', ');
      banner.className = 'ai-banner warning';
      banner.innerHTML = `<div class="banner-icon">⚠️</div>
        <div class="banner-content">
          <strong>Warning — Attendance dropping!</strong>
          <p>${names}: Very few missed classes allowed. Stay focused.</p>
        </div>`;
      banner.classList.remove('hidden');
    } else if (analyses.length > 0) {
      banner.className = 'ai-banner safe';
      banner.innerHTML = `<div class="banner-icon">✅</div>
        <div class="banner-content">
          <strong>All subjects on track!</strong>
          <p>Keep it up — you are on track for the ${_getPlanningTarget()}% planning threshold.</p>
        </div>`;
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }
  }

  function _renderSubjectCards(analyses) {
    const grid = document.getElementById('subject-grid');
    if (!grid) return;

    grid.innerHTML = analyses.map(analysis => {
      const sub = AttendTimetable.getSubject(analysis.subjectId);
      if (!sub) return '';
      const pct    = analysis.currentPct;
      const pctVal = pct !== null ? pct : 0;
      const color  = AttendUtils.pctColorVar(pctVal, _getPlanningTarget());
      const alertIcon = analysis.alertLevel === 'critical' ? '🚨'
                      : analysis.alertLevel === 'warning'  ? '⚠️' : '✅';
      let statusHtml = '';
      if (analysis.alertLevel === 'critical') {
        statusHtml = `<span class="status-critical">🚨 Must attend all!</span>`;
      } else if (analysis.alertLevel === 'warning') {
        statusHtml = `<span class="status-warning">⚠️ ${analysis.safeMisses} miss${analysis.safeMisses!==1?'es':''} left</span>`;
      } else {
        statusHtml = `<span class="status-safe">✅ ${analysis.safeMisses} safe miss${analysis.safeMisses!==1?'es':''}</span>`;
      }

      const barWidth = Math.min(100, pctVal).toFixed(1);
      const targetLeft = Math.min(99, _getPlanningTarget());

      return `<div class="subject-card" style="--subject-color:${sub.color}">
        <div class="sc-header">
          <span class="sc-code" style="background:${sub.color}22;color:${sub.color}">${sub.code}</span>
          <span class="sc-alert">${alertIcon}</span>
        </div>
        <div class="sc-name">${sub.name}</div>
        <div class="sc-pct" style="color:${color}">${pct !== null ? pct.toFixed(1)+'%' : '--%'}</div>
        <div class="sc-actual">Actual: ${analysis.actualPct !== null ? analysis.actualPct.toFixed(1)+'%' : '--%'}</div>
        ${analysis.potentialAvailable && analysis.potentialPct !== null ? `<div class="sc-exception-note">Potential if approved: ${analysis.potentialPct.toFixed(1)}% — not guaranteed</div>` : ''}
        ${analysis.pendingExceptions > 0 && analysis.potentialNeedsInstitutionPolicy ? `<div class="sc-exception-note">${analysis.pendingExceptions} exception request(s) awaiting institution policy review</div>` : ''}
        ${analysis.pendingExceptions > 0 && !analysis.potentialNeedsInstitutionPolicy && !analysis.potentialAvailable ? `<div class="sc-exception-note">${analysis.pendingExceptions} exception request(s) pending review</div>` : ''}
        ${analysis.approvedNeedsInstitutionPolicy ? `<div class="sc-exception-note">Approved exception recorded; institution policy mapping is needed</div>` : ''}
        <div class="sc-bar">
          <div class="sc-bar-fill" style="width:${barWidth}%;background:${color}"></div>
          <div class="sc-bar-target" style="left:${targetLeft}%"></div>
        </div>
        <div class="sc-stats">
          <span>${analysis.effectiveAttended}/${analysis.pastTotal} classes</span>
          ${statusHtml}
        </div>
        <div class="sc-footer">
          <span class="sc-faculty">👨‍🏫 ${sub.faculty}</span>
        </div>
      </div>`;
    }).join('');
  }

  function _renderTodayList(sessions, dayRecs, dateStr) {
    const el = document.getElementById('today-list');
    if (!el) return;

    if (sessions.length === 0) {
      el.innerHTML = `<div class="no-classes">🎉 No classes today — rest and recharge!</div>`;
      return;
    }

    el.innerHTML = sessions.map(s => {
      const sub = AttendTimetable.getSubject(s.subjectId);
      if (!sub) return '';
      const rec = dayRecs.find(r => r.sessionKey === s.key);
      const status = rec ? rec.status : null;

      const isP = status === 'present' || status === 'medical' || status === 'duty';
      const isA = status === 'absent';
      const isD = status === 'cancelled';

      return `<div class="today-class">
        <div class="tc-time-col">
          <div class="tc-time">${s.start}</div>
          <div class="tc-type-badge tc-type-${s.type}">${s.type === 'T' ? 'Theory' : s.type === 'L' ? 'Lab' : 'Project'}</div>
        </div>
        <div class="tc-dot" style="background:${sub.color}"></div>
        <div class="tc-info">
          <span class="tc-subject">${sub.shortName}</span>
          <span class="tc-full">${sub.name}</span>
        </div>
        <div class="tc-quick-mark">
          <button class="qm-btn ${isP?'p-active':''}" title="Present"
            onclick="AttendApp.quickMark('${dateStr}','${s.subjectId}','${s.key}','present')">✓</button>
          <button class="qm-btn ${isA?'a-active':''}" title="Absent — add a reason"
            onclick="AttendApp.quickMark('${dateStr}','${s.subjectId}','${s.key}','absent')">✗</button>
          <button class="qm-btn ${isD?'d-active':''}" title="Class was not held"
            onclick="AttendApp.quickMark('${dateStr}','${s.subjectId}','${s.key}','cancelled')">×</button>
        </div>
      </div>`;
    }).join('');
  }

  async function quickMark(dateStr, subjectId, sessionKey, status) {
    if (!SESSION_OUTCOMES.has(status)) {
      toast('Choose Present, Absent, or Not Held.', 'warning');
      return;
    }
    if (status === 'absent') {
      openAbsenceModal(dateStr, subjectId, sessionKey);
      return;
    }
    await AttendDB.upsertAttendance(dateStr, subjectId, sessionKey, status, '', { semesterId: AttendTimetable.SEMESTER.id });
    _state.allRecords = await AttendDB.getAllAttendance();
    const today = new Date(); today.setHours(0,0,0,0);
    const todayStr = AttendUtils.dateToStr(today);
    if (dateStr === todayStr) {
      const sessions = AttendTimetable.getSessionsForDate(today);
      const dayRecs  = _state.allRecords.filter(r => r.date === todayStr);
      _renderTodayList(sessions, dayRecs, todayStr);
    }
    _state.analyses = AttendAI.analyzeAll(_state.allRecords, _getPlanningTarget(), _state.policy);
    _renderAlertBanner(_state.analyses);
    _renderSubjectCards(_state.analyses);
    _updateNotifPanel();
    const statusLabels = {
      present:'✅ Present',
      cancelled:'× Class marked as not held'
    };
    toast(statusLabels[status] || 'Attendance updated', 'success');
  }

  /* ── MARK ATTENDANCE PAGE ───────────────────────────────────── */
  function loadMarkPage() {
    _state.markDate.setHours(0,0,0,0);
    _renderMarkPage();
  }

  async function _renderMarkPage() {
    const date    = _state.markDate;
    const dateStr = AttendUtils.dateToStr(date);
    document.getElementById('mark-date-text').textContent = AttendUtils.formatDate(date, 'full');

    // Check for daily schedule override first.
    // override === null  → no override, use timetable
    // override === []    → explicit "no classes" day (event/placement/function)
    // override === [...]  → custom session list
    const override    = await AttendDB.getOverride(dateStr);
    const isExplicitNoClass = Array.isArray(override) && override.length === 0;
    const hasCustomSessions = Array.isArray(override) && override.length > 0;
    const hasOverride       = isExplicitNoClass || hasCustomSessions;
    const sessions          = hasCustomSessions
      ? override
      : (isExplicitNoClass ? [] : AttendTimetable.getSessionsForDate(date));
    const dayRecs     = _state.allRecords.filter(r => r.date === dateStr);
    const el          = document.getElementById('mark-list');
    if (!el) return;

    // Show/hide the override indicator badge
    const badge = document.getElementById('override-badge');
    if (badge) badge.classList.toggle('hidden', !hasOverride);

    if (sessions.length === 0) {
      let msg;
      if (isExplicitNoClass) {
        msg = '🚫 Classes suspended for this day (Event / Placement / Function).';
      } else if (AttendTimetable.isHoliday(dateStr)) {
        msg = '🎊 Holiday! No classes.';
      } else if (date.getDay() === 0 || date.getDay() === 6) {
        msg = '📅 Weekend — no classes.';
      } else {
        msg = '🎉 No classes scheduled. Tap ✏️ Edit Classes to add sessions.';
      }
      el.innerHTML = `<div class="empty-state"><p>${msg}</p>${isExplicitNoClass ? `<button class="btn-xs mt-sm" onclick="AttendApp.resetToTimetableFromPage()">↩️ Undo — Restore Timetable</button>` : ''}</div>`;
      return;
    }

    el.innerHTML = sessions.map(s => {
      const sub  = AttendTimetable.getSubject(s.subjectId);
      if (!sub) return '';
      const rec  = dayRecs.find(r => r.sessionKey === s.key);
      const status = rec ? rec.status : null;
      const safeKey = s.key.replace(/[^a-zA-Z0-9]/g, '_');
      const activeClass = st => {
        if (st === 'present' && ['present', 'medical', 'duty'].includes(status)) return 'active';
        return status === st ? 'active' : '';
      };

      return `<div class="mark-item" id="mi_${safeKey}">
        <div class="mi-color" style="background:${sub.color}"></div>
        <div class="mi-info">
          <div class="mi-time">${s.start} – ${s.end}</div>
          <div class="mi-subject">${sub.name}</div>
          <div class="mi-code">${sub.code} · ${s.type === 'T' ? 'Theory' : s.type === 'L' ? 'Lab' : 'Project'}</div>
        </div>
        <div class="mi-buttons">
          <button class="mark-btn present ${activeClass('present')}" title="Present"
            onclick="AttendApp.markSession('${dateStr}','${s.subjectId}','${s.key}','present')">P</button>
          <button class="mark-btn absent ${activeClass('absent')}" title="Absent — add a reason"
            onclick="AttendApp.markSession('${dateStr}','${s.subjectId}','${s.key}','absent')">A</button>
          <button class="mark-btn duty ${activeClass('cancelled')}" title="Class was not held"
            onclick="AttendApp.markSession('${dateStr}','${s.subjectId}','${s.key}','cancelled')">×</button>
        </div>
      </div>`;
    }).join('');
  }

  function openAbsenceModal(dateStr, subjectId, sessionKey) {
    _state.absenceDraft = { dateStr, subjectId, sessionKey };
    const modal = document.getElementById('absence-modal');
    const subject = AttendTimetable.getSubject(subjectId);
    const heading = document.getElementById('absence-modal-heading');
    if (heading) heading.textContent = 'Record absence' + (subject ? ' — ' + subject.name : '');
    const reason = document.getElementById('absence-reason');
    const note = document.getElementById('absence-note');
    const proof = document.getElementById('absence-proof');
    const exceptionStatus = document.getElementById('absence-status');
    if (reason) reason.value = 'medical';
    if (note) note.value = '';
    if (proof) proof.checked = false;
    if (exceptionStatus) exceptionStatus.value = 'not_submitted';
    if (modal) modal.classList.remove('hidden');
  }

  function closeAbsenceModal() {
    const modal = document.getElementById('absence-modal');
    if (modal) modal.classList.add('hidden');
    _state.absenceDraft = null;
  }

  async function saveAbsenceDetails() {
    const draft = _state.absenceDraft;
    if (!draft) return;
    const reason = document.getElementById('absence-reason').value;
    const note = document.getElementById('absence-note').value.trim();
    const proofAvailable = document.getElementById('absence-proof').checked;
    const exceptionStatus = document.getElementById('absence-status').value;

    await AttendDB.upsertAttendance(
      draft.dateStr, draft.subjectId, draft.sessionKey, 'absent', note,
      {
        semesterId: AttendTimetable.SEMESTER.id,
        absenceReason: reason,
        absenceNote: note,
        proofStatus: proofAvailable ? 'available' : 'not_provided',
        exceptionStatus,
        exceptionStatusSource: 'self_recorded',
        exceptionRecordedAt: new Date().toISOString()
      }
    );
    closeAbsenceModal();
    _state.allRecords = await AttendDB.getAllAttendance();
    await _renderMarkPage();
    const today = new Date(); today.setHours(0,0,0,0);
    const todayStr = AttendUtils.dateToStr(today);
    if (draft.dateStr === todayStr) {
      const sessions = AttendTimetable.getSessionsForDate(today);
      const dayRecs = _state.allRecords.filter(r => r.date === todayStr);
      _renderTodayList(sessions, dayRecs, todayStr);
    }
    _state.analyses = AttendAI.analyzeAll(_state.allRecords, _getPlanningTarget(), _state.policy);
    _renderAlertBanner(_state.analyses);
    _renderSubjectCards(_state.analyses);
    _updateNotifPanel();
    toast('Absence reason saved. It has not been institution-approved.', 'info');
  }

  async function markSession(dateStr, subjectId, sessionKey, status) {
    if (!SESSION_OUTCOMES.has(status)) {
      toast('Choose Present, Absent, or Not Held.', 'warning');
      return;
    }
    if (status === 'absent') {
      openAbsenceModal(dateStr, subjectId, sessionKey);
      return;
    }
    await AttendDB.upsertAttendance(dateStr, subjectId, sessionKey, status, '', { semesterId: AttendTimetable.SEMESTER.id });
    _state.allRecords = await AttendDB.getAllAttendance();
    await _renderMarkPage();
    _state.analyses = AttendAI.analyzeAll(_state.allRecords, _getPlanningTarget(), _state.policy);
    _renderAlertBanner(_state.analyses);
    _renderSubjectCards(_state.analyses);
    _updateNotifPanel();
    if (status === 'cancelled') {
      toast('Class marked as not held and removed from the attendance denominator.', 'info');
    } else {
      toast('Attendance updated.', 'success');
    }
  }

  async function bulkMark(status) {
    if (!BULK_MARK_OUTCOMES.has(status)) {
      toast('Bulk marking supports Present or Absent only.', 'warning');
      return;
    }
    const dateStr  = AttendUtils.dateToStr(_state.markDate);
    // Use override sessions if active, otherwise fall back to timetable
    const override  = await AttendDB.getOverride(dateStr);
    const sessions = Array.isArray(override)
      ? override
      : AttendTimetable.getSessionsForDate(_state.markDate);
    for (const s of sessions) {
      await AttendDB.upsertAttendance(dateStr, s.subjectId, s.key, status, '', { semesterId: AttendTimetable.SEMESTER.id });
    }
    _state.allRecords = await AttendDB.getAllAttendance();
    await _renderMarkPage();
    toast(status === 'present' ? '✅ All marked Present!' : '❌ All marked Absent', status === 'present' ? 'success' : 'warning');
  }

  function changeDate(delta) {
    _state.markDate = AttendUtils.addDays(_state.markDate, delta);
    _renderMarkPage();
  }

  function goToToday() {
    _state.markDate = new Date(); _state.markDate.setHours(0,0,0,0);
    _renderMarkPage();
  }

  /* ── SUBJECTS PAGE ──────────────────────────────────────────── */
  async function loadSubjects() {
    _state.allRecords = await AttendDB.getAllAttendance();
    _state.analyses   = AttendAI.analyzeAll(_state.allRecords, _getPlanningTarget(), _state.policy);

    const el = document.getElementById('subjects-container');
    if (!el) return;

    el.innerHTML = AttendTimetable.SUBJECTS.map(sub => {
      const a     = _state.analyses.find(x => x.subjectId === sub.id);
      if (!a) return '';
      const pct   = a.currentPct;
      const pctVal = pct !== null ? pct : 0;
      const color  = AttendUtils.pctColorVar(pctVal, _getPlanningTarget());
      const insight = AttendAI.getInsightText(a, _getPlanningTarget());
      const barW    = Math.min(100, pctVal).toFixed(1);

      return `<div class="subject-detail-card" style="border-left:4px solid ${sub.color}">
        <div class="sdc-header">
          <div>
            <span class="sdc-code" style="color:${sub.color}">${sub.code}</span>
            <div class="sdc-name">${sub.name}</div>
            <span class="sdc-type">${sub.type} · ${sub.credits} Credits · L:T:P ${sub.ltp}</span>
          </div>
          <div class="sdc-pct" style="color:${color}">${pct !== null ? pct.toFixed(1)+'%' : '--%'}</div>
          <div class="sc-actual">Actual: ${a.actualPct !== null ? a.actualPct.toFixed(1)+'%' : '--%'}</div>
        </div>
        <div class="sdc-progress">
          <div class="sdc-bar">
            <div class="sdc-fill" style="width:${barW}%;background:linear-gradient(90deg,${sub.color},${color})"></div>
            <div class="sdc-target" style="left:${_getPlanningTarget()}%"></div>
          </div>
        </div>
        <div class="sdc-grid">
          <div class="sdc-stat">
            <span class="sdc-stat-val" style="color:var(--success)">${a.effectiveAttended}</span>
            <span class="sdc-stat-lbl">Attended</span>
          </div>
          <div class="sdc-stat">
            <span class="sdc-stat-val" style="color:var(--danger)">${a.rawAbsent}</span>
            <span class="sdc-stat-lbl">Absent</span>
          </div>
          <div class="sdc-stat">
            <span class="sdc-stat-val" style="color:var(--warning)">${a.rawMedical + a.rawDuty}</span>
            <span class="sdc-stat-lbl">Leave</span>
          </div>
          <div class="sdc-stat">
            <span class="sdc-stat-val">${a.pastTotal}</span>
            <span class="sdc-stat-lbl">Scheduled</span>
          </div>
        </div>
        <div class="sdc-insight ${insight.cls}">
          <span class="sdc-insight-icon">${insight.icon}</span>
          <span>${insight.text}</span>
        </div>
        <div class="sdc-footer">
          <div class="sdc-faculty">👨‍🏫 ${sub.faculty}</div>
        </div>
      </div>`;
    }).join('');
  }

  /* ── ANALYTICS ──────────────────────────────────────────────── */
  async function loadAnalytics() {
    _state.allRecords = await AttendDB.getAllAttendance();
    _state.analyses   = AttendAI.analyzeAll(_state.allRecords, _getPlanningTarget(), _state.policy);

    // Small delay to ensure canvas is in DOM
    await _delay(50);
    AttendCharts.drawTrendChart('trend-chart',      _state.allRecords, _getPlanningTarget());
    AttendCharts.drawComparisonChart('comparison-chart', _state.analyses, _getPlanningTarget());
    AttendCharts.drawCalendarHeatmap('calendar-heatmap', _state.allRecords, _getPlanningTarget());
  }

  /* ── TIMETABLE PAGE ─────────────────────────────────────────── */
  function loadTimetable() {
    const el = document.getElementById('timetable-container');
    if (!el) return;

    const batch = _state.profile ? _state.profile.batch : '';
    const dayNums = [1, 2, 3, 4, 5, 6, 0];
    const dayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    const semester = AttendTimetable.SEMESTER;

    let html = '<div class="tt-legend">' +
      '<h3>📅 ' + _escapeHTML(semester.name || 'Semester Timetable') +
      (semester.section ? ' · Section ' + _escapeHTML(semester.section) : '') +
      (batch ? ' · Batch ' + _escapeHTML(batch) : '') + '</h3>' +
      '<div class="tt-subj-chips">' +
      AttendTimetable.SUBJECTS.map(s =>
        '<span class="chip" style="background:' + s.color + '22;color:' + s.color + ';border:1px solid ' + s.color + '44">' +
        _escapeHTML(s.code) + ': ' + _escapeHTML(s.shortName) + '</span>'
      ).join('') +
    '</div></div><div class="tt-days-grid">';

    /* Render all seven weekdays from a known Monday so imported day keys are reliable. */
    dayNums.forEach((dn, i) => {
      const sessions = AttendTimetable.getSessionsForDay(dn);

      const typeColors = { T: 'rgba(124,58,237,0.15)', L: 'rgba(6,182,212,0.15)', P: 'rgba(245,158,11,0.15)', OTHER: 'rgba(100,116,139,0.15)' };
      const typeBorderColors = { T: '#7C3AED', L: '#06B6D4', P: '#F59E0B', OTHER: '#64748B' };

      html += `<div class="tt-day-card">
        <div class="tt-day-header">
          <span class="tt-day-name">${dayNames[i]}</span>
          <span class="tt-class-count">${sessions.length} class${sessions.length!==1?'es':''}</span>
        </div>
        <div class="tt-sessions">`;

      if (sessions.length === 0) {
        html += '<div style="padding:12px;color:var(--t3);font-size:0.85rem">No classes</div>';
      } else {
        sessions.forEach(s => {
          const sub = AttendTimetable.getSubject(s.subjectId);
          if (!sub) return;
          const typeLabel = AttendTimetable.SESSION_TYPE_LABELS[s.type];
          const batchNote = s.batch ? ` (${s.batch})` : '';
          html += `<div class="tt-session" style="border-left-color:${sub.color};background:${typeColors[s.type] || 'rgba(100,116,139,0.15)'}">
            <div class="tt-session-time">${_escapeHTML(s.start)} – ${_escapeHTML(s.end)}</div>
            <div class="tt-session-info">
              <div class="tt-session-subj">${_escapeHTML(sub.name)}</div>
              <div class="tt-session-detail">${_escapeHTML(sub.code)}${_escapeHTML(batchNote)}</div>
            </div>
            <span class="tt-session-type" style="background:${(typeBorderColors[s.type] || '#64748B')}33;color:${typeBorderColors[s.type] || '#64748B'}">${_escapeHTML(typeLabel || s.type)}</span>
          </div>`;
        });
      }

      html += '</div></div>'; // close tt-sessions and tt-day-card
    });

    html += '</div>'; // close tt-days-grid
    el.innerHTML = html;
  }

  /* ── SETTINGS PAGE ──────────────────────────────────────────── */
  async function loadSettings() {
    const p      = _state.profile || {};
    const target = _state.target;
    const theme  = _state.theme;

    const sn = document.getElementById('s-name');  if (sn) sn.value = p.name || '';
    const su = document.getElementById('s-usn');   if (su) su.value = p.usn  || '';
    const si = document.getElementById('s-institution'); if (si) si.value = p.institutionName || '';
    const sp = document.getElementById('s-programme'); if (sp) sp.value = p.programme || '';
    const sbn = document.getElementById('s-branch'); if (sbn) sbn.value = p.branch || '';
    const say = document.getElementById('s-admission-year'); if (say) say.value = p.admissionYear || '';
    const ssc = document.getElementById('s-scheme'); if (ssc) ssc.value = p.scheme || '';
    const sb = document.getElementById('s-batch'); if (sb) sb.value = p.batch || '';
    const st = document.getElementById('s-target');if (st) st.value = target;
    const dt = document.getElementById('dark-toggle'); if (dt) dt.checked = theme === 'dark';
    const ac = _state.academicConfig || AttendTimetable.getAcademicConfig(p);
    const semNum = document.getElementById('s-semester-number'); if (semNum) semNum.value = ac.semester.number;
    const semName = document.getElementById('s-semester-name'); if (semName) semName.value = ac.semester.name;
    const semYear = document.getElementById('s-academic-year'); if (semYear) semYear.value = ac.semester.academicYear;
    const semStart = document.getElementById('s-semester-start'); if (semStart) semStart.value = ac.semester.start;
    const semEnd = document.getElementById('s-semester-end'); if (semEnd) semEnd.value = ac.semester.end;
    const semSummary = document.getElementById('active-academic-summary');
    if (semSummary) {
      const summary = AttendTimetableImport.summarize(ac);
      semSummary.textContent = summary.semester + ' · ' + summary.academicYear + ' · ' +
        summary.subjectCount + ' subjects · ' + summary.sessionCount + ' weekly sessions';
    }

    // Load holidays and institution policy profiles
    _state.holidays = await AttendDB.getHolidays();
    _renderHolidayList();
    _state.policyProfiles = AttendPolicyProfiles.sanitizeProfiles(
      await AttendDB.getSetting('attendancePolicyProfiles', _state.policyProfiles)
    );
    _renderPolicyProfiles();
  }

  function _escapeHTML(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, char => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]);
  }

  function _renderPolicyProfiles() {
    const select = document.getElementById('policy-profile-select');
    const list = document.getElementById('policy-profile-list');
    const summary = document.getElementById('policy-active-summary');
    if (!select || !list || !summary) return;

    const previous = _state.activePolicyProfileId || select.value;
    select.innerHTML = '<option value="">Choose a saved policy profile…</option>' +
      _state.policyProfiles.map(profile => {
        const label = profile.institutionName + ' · ' + profile.policyName + ' v' + profile.version;
        return '<option value="' + _escapeHTML(profile.id) + '">' + _escapeHTML(label) + '</option>';
      }).join('');
    if (_state.policyProfiles.some(profile => profile.id === previous)) select.value = previous;

    const active = _state.policyProfiles.find(profile => profile.id === _state.activePolicyProfileId);
    if (active) {
      summary.innerHTML = '<strong>Active:</strong> ' + _escapeHTML(active.institutionName) +
        ' · ' + _escapeHTML(active.policyName) + ' v' + _escapeHTML(active.version) +
        '<br><span>Scope: ' + _escapeHTML(AttendPolicyProfiles.describeScope(active)) +
        ' · Official minimum: ' + (active.officialMinimum === null || active.officialMinimum === undefined ? 'Not specified' : _escapeHTML(active.officialMinimum + '%')) +
        ' · Student-entered / unverified copy</span>';
    } else {
      summary.textContent = 'No institution policy profile is active. Actual attendance will still be tracked normally; no exception adjustment is assumed.';
    }

    if (_state.policyProfiles.length === 0) {
      list.innerHTML = '<p class="toggle-desc">No saved policy profiles yet.</p>';
    } else {
      list.innerHTML = _state.policyProfiles.slice().reverse().map(profile => {
        const isActive = profile.id === _state.activePolicyProfileId;
        return '<div class="policy-profile-item' + (isActive ? ' is-active' : '') + '">' +
          '<div><strong>' + _escapeHTML(profile.institutionName) + ' · ' +
          _escapeHTML(profile.policyName) + ' v' + _escapeHTML(profile.version) + '</strong>' +
          '<span>' + _escapeHTML(AttendPolicyProfiles.describeScope(profile)) +
          ' · Effective ' + _escapeHTML(profile.effectiveFrom) + ' · Not verified</span></div>' +
          (isActive ? '<b>Active</b>' : '') + '</div>';
      }).join('');
    }
  }

  async function _deactivatePolicyProfile() {
    _state.activePolicyProfileId = null;
    _state.policy = AttendPolicy.defaultPolicy();
    await AttendDB.setSetting('activeAttendancePolicyProfileId', null);
    await AttendDB.setSetting('attendancePolicy', _state.policy);
    _state.analyses = AttendAI.analyzeAll(_state.allRecords, _getPlanningTarget(), _state.policy);
    _renderAlertBanner(_state.analyses);
    _renderSubjectCards(_state.analyses);
    _updateNotifPanel();
    _renderPolicyProfiles();
  }

  async function _activatePolicyProfile(profile) {
    const validation = AttendPolicyProfiles.validateProfile(profile);
    if (!validation.valid) {
      toast(validation.errors.join(' '), 'error');
      return false;
    }
    if (!AttendPolicyProfiles.matchesStudent(profile, _state.profile || {})) {
      toast('This policy does not match your saved institution and admission cohort. Update your Student Profile first.', 'warning');
      return false;
    }

    _state.activePolicyProfileId = profile.id;
    _state.policy = AttendPolicyProfiles.toAttendancePolicy(profile, _state.target);
    await AttendDB.setSetting('activeAttendancePolicyProfileId', profile.id);
    await AttendDB.setSetting('attendancePolicy', _state.policy);
    _state.analyses = AttendAI.analyzeAll(_state.allRecords, _getPlanningTarget(), _state.policy);
    _renderAlertBanner(_state.analyses);
    _renderSubjectCards(_state.analyses);
    _updateNotifPanel();
    _renderPolicyProfiles();
    return true;
  }

  async function applySelectedPolicyProfile() {
    const selectedId = document.getElementById('policy-profile-select').value;
    const profile = _state.policyProfiles.find(item => item.id === selectedId);
    if (!profile) {
      toast('Choose a saved policy profile first.', 'warning');
      return;
    }
    if (await _activatePolicyProfile(profile)) {
      toast('Institution policy profile applied. Its source has not been independently verified.', 'success');
    }
  }

  function _readPolicyReasonRules() {
    const rules = {};
    Object.keys(AttendPolicy.REASONS).forEach(reason => {
      rules[reason] = {
        eligibleForReview: document.getElementById('rule-' + reason + '-eligible').checked,
        requiresEvidence: document.getElementById('rule-' + reason + '-evidence').checked,
        onApproval: document.getElementById('rule-' + reason + '-outcome').value
      };
    });
    return rules;
  }

  async function savePolicyProfile() {
    const parseYear = id => {
      const value = document.getElementById(id).value.trim();
      return value === '' ? null : Number(value);
    };
    const minimumRaw = document.getElementById('policy-official-minimum').value.trim();
    const profile = {
      schemaVersion: AttendPolicyProfiles.SCHEMA_VERSION,
      id: 'policy-' + Date.now().toString(36),
      institutionName: document.getElementById('policy-institution-name').value.trim(),
      policyName: document.getElementById('policy-name').value.trim(),
      version: document.getElementById('policy-version').value.trim(),
      effectiveFrom: document.getElementById('policy-effective-from').value,
      sourceReference: document.getElementById('policy-source-reference').value.trim(),
      programme: document.getElementById('policy-programme').value.trim(),
      branch: document.getElementById('policy-branch').value.trim(),
      scheme: document.getElementById('policy-scheme').value.trim(),
      admissionYearStart: parseYear('policy-admission-from'),
      admissionYearEnd: parseYear('policy-admission-to'),
      officialMinimum: minimumRaw === '' ? null : Number(minimumRaw),
      reasonRules: _readPolicyReasonRules(),
      createdAt: new Date().toISOString(),
      verified: false
    };

    const validation = AttendPolicyProfiles.validateProfile(profile);
    if (!validation.valid) {
      toast(validation.errors.join(' '), 'error');
      return;
    }
    const profiles = _state.policyProfiles.concat(profile);
    _state.policyProfiles = profiles;
    await AttendDB.setSetting('attendancePolicyProfiles', profiles);
    _renderPolicyProfiles();

    const matches = AttendPolicyProfiles.findMatches(profiles, _state.profile || {});
    if (matches.length === 1) {
      await _activatePolicyProfile(matches[0]);
      toast('Policy profile saved and applied to your matching cohort. It remains unverified.', 'success');
    } else if (matches.length > 1) {
      toast('Policy profile saved. Multiple profiles match your cohort; choose the correct version manually.', 'info');
    } else {
      toast('Policy profile saved. It does not match the current Student Profile, so it was not applied.', 'info');
    }
  }

  function _renderHolidayList() {
    const el = document.getElementById('holiday-list');
    if (!el) return;
    const all = [...AttendTimetable.DEFAULT_HOLIDAYS, ..._state.holidays];
    // Deduplicate
    const seen = new Set();
    const unique = all.filter(h => { if (seen.has(h.date)) return false; seen.add(h.date); return true; });
    if (unique.length === 0) { el.innerHTML = '<p style="color:var(--t3);font-size:0.85rem">No holidays added yet.</p>'; return; }
    el.innerHTML = unique.map(h => {
      const d = AttendUtils.strToDate(h.date);
      const isDefault = AttendTimetable.DEFAULT_HOLIDAYS.some(x => x.date === h.date);
      const safeHolidayName = String(h.name || '').replace(/[&<>"']/g, char => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
      })[char]);
      return `<div class="holiday-item">
        <div class="holiday-item-left">
          <span class="holiday-date">${AttendUtils.formatDate(d,'day-month')}</span>
          <span class="holiday-name">${safeHolidayName}</span>
        </div>
        ${!isDefault ? `<button class="holiday-del" onclick="AttendApp.removeHoliday('${h.date}')" title="Remove">✕</button>` : '<span style="color:var(--t3);font-size:0.72rem">Built-in</span>'}
      </div>`;
    }).join('');
  }

  async function saveProfile() {
    const name  = document.getElementById('s-name').value.trim();
    const usn   = document.getElementById('s-usn').value.trim();
    const batch = document.getElementById('s-batch').value;
    const institutionName = document.getElementById('s-institution').value.trim();
    const programme = document.getElementById('s-programme').value.trim();
    const branch = document.getElementById('s-branch').value.trim();
    const admissionYearRaw = document.getElementById('s-admission-year').value.trim();
    const scheme = document.getElementById('s-scheme').value.trim();
    const admissionYear = admissionYearRaw === '' ? null : Number(admissionYearRaw);
    if (!name) { toast('Name cannot be empty', 'error'); return; }
    if (admissionYear !== null && (!Number.isInteger(admissionYear) || admissionYear < 2000 || admissionYear > 2100)) {
      toast('Enter a valid admission year (2000–2100).', 'error');
      return;
    }
    const profile = { name, usn, batch, institutionName, programme, branch, admissionYear, scheme };
    await AttendDB.setSetting('profile', profile);
    _state.profile = profile;
    AttendTimetable.setBatch(batch);
    if (_state.academicConfig) {
      const updatedConfig = JSON.parse(JSON.stringify(_state.academicConfig));
      updatedConfig.profile.name = name;
      updatedConfig.profile.usn = usn;
      updatedConfig.profile.institution = institutionName || updatedConfig.profile.institution;
      updatedConfig.profile.program = programme || updatedConfig.profile.program;
      updatedConfig.profile.branch = branch || updatedConfig.profile.branch;
      updatedConfig.profile.admissionYear = admissionYear;
      updatedConfig.profile.scheme = scheme;
      updatedConfig.profile.batch = batch || '';
      updatedConfig.semester.id = _makeSemesterId(updatedConfig.semester.number, updatedConfig.semester.academicYear, profile);
      _state.academicConfig = AttendAcademics.normalizeAcademicConfig(updatedConfig);
      await AttendDB.setSetting('academicConfig', _state.academicConfig);
      AttendTimetable.setAcademicConfig(_state.academicConfig);
      AttendTimetable.setBatch(batch);
    }
    _updateSidebarStudent();
    await loadDashboard();
    loadTimetable();

    const matches = AttendPolicyProfiles.findMatches(_state.policyProfiles, profile);
    if (matches.length === 1) {
      await _activatePolicyProfile(matches[0]);
      toast('Profile saved and matching institution policy applied.', 'success');
    } else if (matches.length > 1) {
      const active = _state.policyProfiles.find(item => item.id === _state.activePolicyProfileId);
      if (!active || !AttendPolicyProfiles.matchesStudent(active, profile)) {
        await _deactivatePolicyProfile();
      }
      _renderPolicyProfiles();
      toast('Profile saved. More than one policy matches; select the correct version in Settings.', 'warning');
    } else {
      const active = _state.policyProfiles.find(item => item.id === _state.activePolicyProfileId);
      if (active && !AttendPolicyProfiles.matchesStudent(active, profile)) {
        await _deactivatePolicyProfile();
      }
      _renderPolicyProfiles();
      toast('Profile saved. No saved policy matches this cohort; actual attendance tracking remains active.', 'info');
    }
  }

  async function saveAcademicSemester() {
    try {
      const current = _state.academicConfig || AttendTimetable.getAcademicConfig(_state.profile || {});
      const number = Number(document.getElementById('s-semester-number').value);
      const name = document.getElementById('s-semester-name').value.trim();
      const academicYear = document.getElementById('s-academic-year').value.trim();
      const start = document.getElementById('s-semester-start').value;
      const end = document.getElementById('s-semester-end').value;
      if (!Number.isInteger(number) || number < 1 || number > 8) throw new Error('Semester number must be from 1 to 8.');
      if (!name || !academicYear || !start || !end || end <= start) throw new Error('Enter a valid semester name, academic year, and date range.');
      const updated = JSON.parse(JSON.stringify(current));
      updated.semester.number = number;
      updated.semester.name = name;
      updated.semester.id = _makeSemesterId(number, academicYear, _state.profile || {});
      updated.semester.academicYear = academicYear;
      updated.semester.start = start;
      updated.semester.end = end;
      await _commitAcademicConfig(updated);
      await loadSettings();
      toast('Semester details saved.', 'success');
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  async function previewAcademicImport() {
    try {
      const selectedFile = await _readSelectedFile('academic-import-file');
      const pastedCSV = document.getElementById('academic-manual-csv').value.trim();
      const manualCSV = pastedCSV || _manualRowsCSV('settings');
      if (!selectedFile && !manualCSV) throw new Error('Choose a CSV/JSON file, paste timetable rows, or add sessions manually.');

      let config;
      if (selectedFile && /\.json$/i.test(selectedFile.name)) {
        config = AttendAcademics.parseAcademicConfig(selectedFile.text);
      } else if (selectedFile && (/\.csv$/i.test(selectedFile.name) || /\.txt$/i.test(selectedFile.name))) {
        const active = _state.academicConfig || AttendTimetable.getAcademicConfig(_state.profile || {});
        config = AttendTimetableImport.parseCSVTimetable(selectedFile.text, {
          profile: _state.profile || {},
          semester: active.semester,
          holidays: active.holidays
        });
      } else if (manualCSV) {
        source = pastedCSV ? 'csv' : 'manual';
        const active = _state.academicConfig || AttendTimetable.getAcademicConfig(_state.profile || {});
        config = AttendTimetableImport.parseCSVTimetable(manualCSV, {
          profile: _state.profile || {},
          semester: active.semester,
          holidays: active.holidays
        });
      } else {
        throw new Error('Choose a .csv or .json timetable file.');
      }

      if (_state.profile) config = _mergeStudentIntoAcademicConfig(config, _state.profile);
      const validation = AttendAcademics.validateAcademicConfig(config);
      if (!validation.valid) throw new Error(validation.errors.join(' '));
      _state.pendingAcademicConfig = config;
      _renderAcademicPreview('academic-import-preview', config, validation.warnings);
      toast('Import validated. Review the preview, then apply it explicitly.', 'success');
      return true;
    } catch (error) {
      _state.pendingAcademicConfig = null;
      const preview = document.getElementById('academic-import-preview');
      if (preview) {
        preview.textContent = error.message;
        preview.classList.remove('hidden');
      }
      toast(error.message, 'error');
      return false;
    }
  }

  async function applyAcademicImport() {
    if (!_state.pendingAcademicConfig) {
      toast('Validate an import before applying it.', 'error');
      return;
    }
    const summary = AttendTimetableImport.summarize(_state.pendingAcademicConfig);
    const confirmed = window.confirm(
      'Replace the active timetable with ' + summary.semester + '? Attendance records are not deleted, ' +
      'but records that no longer match this timetable will not be included in current calculations. Export your data first if needed.'
    );
    if (!confirmed) return;
    try {
      await _commitAcademicConfig(_state.pendingAcademicConfig);
      _state.pendingAcademicConfig = null;
      _state.pendingAcademicConfigSource = null;
      _state.settingsManualRows.length = 0;
      _renderManualRows('settings');
      await loadSettings();
      toast('Academic configuration applied. Existing attendance records were preserved.', 'success');
    } catch (error) {
      toast('Could not apply timetable: ' + error.message, 'error');
    }
  }

  function downloadTextFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  function downloadTimetableTemplate() {
    downloadTextFile('attendai-timetable-template.csv', AttendTimetableImport.templateCSV(), 'text/csv;charset=utf-8');
  }

  function exportAcademicJSON() {
    const config = _state.academicConfig || AttendTimetable.getAcademicConfig(_state.profile || {});
    const json = AttendAcademics.exportAcademicConfig(config);
    downloadTextFile('attendai-academic-configuration.json', json, 'application/json;charset=utf-8');
  }

  function exportTimetableCSV() {
    const config = _state.academicConfig || AttendTimetable.getAcademicConfig(_state.profile || {});
    downloadTextFile('attendai-timetable.csv', AttendTimetableImport.exportCSV(config), 'text/csv;charset=utf-8');
  }

  async function saveTarget() {
    const t = parseInt(document.getElementById('s-target').value, 10);
    if (isNaN(t) || t < 0 || t > 100) { toast('Enter a valid percentage (0–100)', 'error'); return; }
    _state.target = t;
    _state.policy.personalTarget = t;
    await AttendDB.setSetting('target', t);
    await AttendDB.setSetting('attendancePolicy', _state.policy);
    _state.analyses = AttendAI.analyzeAll(_state.allRecords, _getPlanningTarget(), _state.policy);
    _renderAlertBanner(_state.analyses);
    _renderSubjectCards(_state.analyses);
    _updateNotifPanel();
    const targetDescription = document.getElementById('greeting-sub');
    if (targetDescription) targetDescription.textContent = _getPlanningTargetDescription();
    toast('🎯 Personal target updated to ' + t + '%. Forecasts use the higher configured threshold.', 'success');
  }

  async function addHoliday() {
    const dateStr = document.getElementById('holiday-date').value;
    const name    = document.getElementById('holiday-name').value.trim();
    if (!dateStr) { toast('Select a date', 'error'); return; }
    if (!name)    { toast('Enter holiday name', 'error'); return; }
    await AttendDB.addHoliday(dateStr, name);
    _state.holidays = await AttendDB.getHolidays();
    AttendTimetable.setHolidays([...AttendTimetable.DEFAULT_HOLIDAYS, ..._state.holidays]);
    _renderHolidayList();
    document.getElementById('holiday-date').value = '';
    document.getElementById('holiday-name').value = '';
    toast('🎊 Holiday added!', 'success');
  }

  async function removeHoliday(dateStr) {
    await AttendDB.removeHoliday(dateStr);
    _state.holidays = await AttendDB.getHolidays();
    AttendTimetable.setHolidays([...AttendTimetable.DEFAULT_HOLIDAYS, ..._state.holidays]);
    _renderHolidayList();
    toast('Holiday removed', 'info');
  }

  async function exportCSV() {
    _state.allRecords = await AttendDB.getAllAttendance();

    // Quote and escape every CSV field so commas, quotes, and line breaks in
    // user-entered values do not corrupt the exported file.
    const csvCell = value => {
      const text = String(value ?? '');
      return '"' + text.replace(/"/g, '""') + '"';
    };
    const rows = [[
      'Date', 'Subject Code', 'Subject Name', 'Session Key', 'Session Type', 'Status',
      'Absence Reason', 'Absence Note', 'Proof Status', 'Exception Status'
    ]];

    _state.allRecords.forEach(r => {
      const sub = AttendTimetable.getSubject(r.subjectId);
      const session = AttendTimetable.getSessionsForDate(AttendUtils.strToDate(r.date))
        .find(s => s.subjectId === r.subjectId && s.key === r.sessionKey);
      const sType = session
        ? (AttendTimetable.SESSION_TYPE_LABELS[session.type] || session.type)
        : '';
      rows.push([
        r.date,
        r.subjectId,
        sub ? sub.name : r.subjectId,
        r.sessionKey,
        sType,
        r.status,
        r.absenceReason || '',
        r.absenceNote || r.note || '',
        r.proofStatus || '',
        r.exceptionStatus || ''
      ]);
    });

    const csv = rows.map(row => row.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob(['\uFEFF', csv], { type:'text/csv;charset=utf-8;' });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href = url; a.download = `attendance_SemVII_${AttendUtils.dateToStr(new Date())}.csv`;
    document.body.appendChild(a); a.click();
    document.body.removeChild(a); URL.revokeObjectURL(url);
    toast('📥 Exported successfully!', 'success');
  }

  async function resetData() {
    if (!confirm('⚠️ This will DELETE all your attendance records.\n\nAre you absolutely sure?')) return;
    if (!confirm('Last chance! All data will be lost permanently.')) return;
    await AttendDB.clearAll();
    toast('Data cleared. Reloading…', 'warning');
    setTimeout(() => location.reload(), 1200);
  }

  /* ── NOTIFICATIONS ──────────────────────────────────────────── */
  function toggleNotifPanel(open) {
    const panel    = document.getElementById('notif-panel');
    const overlay  = document.getElementById('notif-overlay');
    const shouldOpen = open !== undefined ? open : panel.classList.contains('hidden');
    panel.classList.toggle('hidden', !shouldOpen);
    overlay.classList.toggle('hidden', !shouldOpen);
    if (shouldOpen) _updateNotifPanel();
  }

  function _updateNotifPanel() {
    const el = document.getElementById('notif-items');
    if (!el) return;

    const alerts = AttendAI.buildAlertMessages(_state.analyses, _getPlanningTarget());

    if (alerts.length === 0) {
      el.innerHTML = `<div class="notif-item safe">
        <span class="ni-icon">✅</span>
        <div><strong>All good!</strong><p>All subjects are on track for ${_getPlanningTarget()}%+</p></div>
      </div>`;
    } else {
      el.innerHTML = alerts.map(a => `
        <div class="notif-item ${a.level}">
          <span class="ni-icon">${a.icon}</span>
          <div>
            <strong>${a.subjectCode} — ${a.subjectName}</strong>
            <p>${a.message}</p>
          </div>
        </div>`).join('');
    }

    const badge = document.getElementById('notif-badge');
    if (badge) badge.classList.toggle('hidden', alerts.length === 0);
  }

  /* ── TOAST ──────────────────────────────────────────────────── */
  function toast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    const el = document.createElement('div');
    el.className = `toast toast-${type}`;
    el.textContent = message;
    container.appendChild(el);
    requestAnimationFrame(() => { requestAnimationFrame(() => el.classList.add('show')); });
    setTimeout(() => {
      el.classList.remove('show');
      setTimeout(() => el.remove(), 350);
    }, 3000);
  }

  /* ── DAILY SCHEDULE OVERRIDE MODAL ─────────────────────────── */

  /** Open the edit-day modal for the given date string */
  async function openOverrideModal() {
    const dateStr = AttendUtils.dateToStr(_state.markDate);
    _state.overrideDate = dateStr;

    // Load existing override:
    //   null → no override → prefill with timetable
    //   []   → explicit no-classes → start with empty list
    //   [...] → custom sessions → load them
    const saved    = await AttendDB.getOverride(dateStr);
    const base     = (Array.isArray(saved) && saved.length > 0)
      ? saved
      : (Array.isArray(saved) && saved.length === 0)
        ? []   // explicit no-class day — keep empty
        : AttendTimetable.getSessionsForDate(_state.markDate);

    // Deep-clone so we don't mutate timetable objects
    _state.overrideSessions = base.map(s => ({ ...s }));

    // Populate subject dropdown
    const sel = document.getElementById('ov-subject');
    if (sel) {
      sel.innerHTML = AttendTimetable.SUBJECTS.map(sub =>
        `<option value="${sub.id}">${sub.code} — ${sub.shortName}</option>`
      ).join('');
    }

    document.getElementById('ov-modal-date').textContent =
      AttendUtils.formatDate(_state.markDate, 'full');
    _renderOverrideList();

    document.getElementById('override-modal').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeOverrideModal() {
    document.getElementById('override-modal').classList.add('hidden');
    document.body.style.overflow = '';
  }

  /** Re-render the session list inside the modal */
  function _renderOverrideList() {
    const el = document.getElementById('ov-session-list');
    if (!el) return;

    if (_state.overrideSessions.length === 0) {
      el.innerHTML = '<p class="ov-empty">No sessions added yet.</p>';
      return;
    }

    el.innerHTML = _state.overrideSessions.map((s, idx) => {
      const sub  = AttendTimetable.getSubject(s.subjectId);
      const name = sub ? sub.shortName : s.subjectId;
      const typeLabel = AttendTimetable.SESSION_TYPE_LABELS[s.type] || s.type;
      const color = sub ? sub.color : 'var(--primary)';
      return `<div class="ov-session-row">
        <div class="ov-session-dot" style="background:${color}"></div>
        <div class="ov-session-info">
          <strong>${name}</strong>
          <span>${s.start} – ${s.end} &middot; ${typeLabel}</span>
        </div>
        <button class="ov-del-btn" onclick="AttendApp.removeOverrideRow(${idx})" title="Remove">✕</button>
      </div>`;
    }).join('');
  }

  /** Add a session row from the form inputs inside the modal */
  function addOverrideRow() {
    const subjectId = document.getElementById('ov-subject').value;
    const start     = document.getElementById('ov-start').value;
    const end       = document.getElementById('ov-end').value;
    const type      = document.getElementById('ov-type').value;

    if (!subjectId || !start || !end) {
      toast('Fill in subject, start time and end time', 'error');
      return;
    }
    if (start >= end) {
      toast('End time must be after start time', 'error');
      return;
    }

    const key = `${subjectId}_${start}`;
    _state.overrideSessions.push({ subjectId, start, end, type, batch: null, key });
    // Sort by start time
    _state.overrideSessions.sort((a, b) => a.start.localeCompare(b.start));
    _renderOverrideList();
  }

  /** Remove a session row by index */
  function removeOverrideRow(idx) {
    _state.overrideSessions.splice(idx, 1);
    _renderOverrideList();
  }

  /** Save the custom session list to DB */
  async function saveOverride() {
    const dateStr = _state.overrideDate;
    if (!dateStr) return;

    if (_state.overrideSessions.length === 0) {
      // Save an explicit empty array = "no classes this day" (not a revert!)
      await AttendDB.setOverride(dateStr, []);
      AttendTimetable.setDateOverride(dateStr, []);
      toast('🚫 Day marked as No Classes — won\'t affect your attendance %', 'warning');
    } else {
      await AttendDB.setOverride(dateStr, _state.overrideSessions);
      AttendTimetable.setDateOverride(dateStr, _state.overrideSessions);
      toast(`✅ ${_state.overrideSessions.length} session${_state.overrideSessions.length !== 1 ? 's' : ''} saved for this day`, 'success');
    }

    closeOverrideModal();
    await _renderMarkPage();
  }

  /**
   * One-tap: mark a whole day as suspended (placement, event, function).
   * Saves [] explicitly — no classes, no attendance impact.
   */
  async function markNoClasses() {
    const dateStr = _state.overrideDate;
    if (!dateStr) return;
    await AttendDB.setOverride(dateStr, []);
    AttendTimetable.setDateOverride(dateStr, []);
    toast('🚫 Day marked as No Classes!', 'warning');
    closeOverrideModal();
    await _renderMarkPage();
  }

  /** Revert to the standard timetable for this date (called from modal) */
  async function resetToTimetable() {
    if (!confirm('Remove custom schedule and revert to timetable for this day?')) return;
    const dateStr = _state.overrideDate;
    await AttendDB.clearOverride(dateStr);
    AttendTimetable.clearDateOverride(dateStr);
    toast('↩️ Reverted to timetable', 'info');
    closeOverrideModal();
    await _renderMarkPage();
  }

  /** Revert to timetable directly from the mark page (the Undo button on empty state) */
  async function resetToTimetableFromPage() {
    const dateStr = AttendUtils.dateToStr(_state.markDate);
    await AttendDB.clearOverride(dateStr);
    AttendTimetable.clearDateOverride(dateStr);
    toast('↩️ Timetable restored', 'info');
    await _renderMarkPage();
  }

  /* ── HELPERS ────────────────────────────────────────────────── */
  function _delay(ms) { return new Promise(r => setTimeout(r, ms)); }

  /* ── PUBLIC API ─────────────────────────────────────────────── */
  return {
    init,
    navigate,
    nextOnboardStep,
    prevOnboardStep,
    completeOnboarding,
    previewOnboardingTimetable,
    previewAcademicImport,
    extractTimetableFromPhoto,
    resetPhotoOcr,
    updateOcrCandidate,
    markOcrCandidateReviewed,
    removeOcrCandidate,
    addOcrCandidate,
    useOcrCandidates,
    addManualTimetableRow,
    clearManualTimetableRows,
    applyAcademicImport,
    saveAcademicSemester,
    downloadTimetableTemplate,
    exportAcademicJSON,
    exportTimetableCSV,
    loadDashboard,
    loadMarkPage,
    loadSubjects,
    loadAnalytics,
    loadTimetable,
    loadSettings,
    quickMark,
    markSession,
    openAbsenceModal,
    closeAbsenceModal,
    saveAbsenceDetails,
    bulkMark,
    changeDate,
    goToToday,
    saveProfile,
    saveTarget,
    savePolicyProfile,
    applySelectedPolicyProfile,
    addHoliday,
    removeHoliday,
    exportCSV,
    resetData,
    toggleNotifPanel,
    toast,
    // Override modal
    openOverrideModal,
    closeOverrideModal,
    addOverrideRow,
    removeOverrideRow,
    saveOverride,
    markNoClasses,
    resetToTimetable,
    resetToTimetableFromPage
  };
})();

/* ── BOOT ───────────────────────────────────────────────────────── */
document.addEventListener('DOMContentLoaded', () => AttendApp.init());
