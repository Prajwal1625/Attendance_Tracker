# AttendAI — Smart Attendance Tracker

AttendAI is a browser-based attendance management application designed to help students record attendance, monitor subject-wise percentages, and understand how many future classes they need to attend to meet a configurable target.

## Features

- Institution-agnostic student onboarding with programme, branch, admission year, scheme, semester and optional batch/section.
- Configurable semester, subject catalogue and weekly timetable for different colleges and academic programmes.
- Validated timetable import from CSV or the full AttendAI JSON configuration format, with preview before applying.
- Manual timetable entry using the downloadable CSV template; timetable CSV and full JSON configuration export.
- Daily binary attendance marking: Present (1), Absent (0), or Not Held (excluded from the denominator).
- Bulk attendance marking and editable daily schedule overrides.
- Holiday management and configurable attendance targets.
- Subject-level attendance summaries and shortage-risk alerts.
- Attendance projections based on the current recorded trend and scheduled sessions.
- Analytics dashboard with weekly trends, subject comparisons, and a calendar heatmap.
- Local data persistence using IndexedDB.
- CSV export, dark/light themes, and responsive navigation.

## Technology

- HTML5
- CSS3
- Vanilla JavaScript (modular files)
- IndexedDB
- Chart.js 4.4.0 and Tesseract.js 7.0.0 (loaded from jsDelivr CDN on demand)

## Run locally

The project does not require a build step or package installation.

1. Clone or download this repository.
2. Open a terminal in the project directory.
3. Start a local static server:

   ```bash
   python -m http.server 8000
   ```

4. Open http://localhost:8000 in your browser.

Chart.js is loaded from a CDN on page load. Photo OCR loads the Tesseract.js runtime and English recognition model from CDNs on first use; an internet connection is required for the initial OCR load. The timetable image itself is processed in the browser and is not uploaded to the CDN.

## Data storage and privacy

Attendance records, profile settings, holidays, and schedule overrides are stored in the browser's IndexedDB database. Data is local to the browser profile and device; the current implementation does not provide cloud synchronisation or multi-device backup.

Use **Settings → Export CSV** to export attendance records before clearing browser data or moving to another device.

## About the forecasting

The `js/ai.js` module uses deterministic, rule-based calculations over attendance records and the configured timetable to estimate projected attendance, safe absences, and shortage-risk levels. It does not currently train or run a machine-learning model or connect to an external AI service.

## Project structure

```text
.
├── index.html
├── css/
│   ├── main.css
│   ├── components.css
│   └── animations.css
└── js/
    ├── app.js
    ├── ai.js
    ├── charts.js
    ├── db.js
    ├── academic-config.js
    ├── timetable-import.js
    ├── timetable-ocr.js
    ├── timetable.js
    └── utils.js
```

## Development status

This is an independently developed academic/personal project. The repository documents the current implementation; individual features should be tested in the target browser before being treated as production-ready.

## Generalized academic setup and timetable import

The onboarding flow captures the student's institution, programme, branch, admission year, scheme and optional batch/section, followed by semester number, academic year and date range. The active timetable is loaded from a validated academic configuration rather than being hard-wired to Semester VII.

Supported timetable inputs:
- **CSV:** one row per scheduled class. Download the template from onboarding or **Settings → Academic Setup & Timetable**. Required columns are `day`, `subjectId`, `subjectName`, `start`, `end`; `sessionType` and `batch` are also supported. Optional subject details include short name, credits, faculty and subject type.
- **JSON:** a full AttendAI academic configuration using the versioned schema in `js/academic-config.js`.
- **Manual entry:** use the session builder to add weekday, subject, time, session type and optional batch rows, or paste rows in the CSV template format. All entries are validated before applying.

Every import is parsed and validated before it can change the active timetable. Overlapping sessions are surfaced as warnings. Applying a new configuration does not erase existing attendance records. New records are tagged with the active cohort-scoped semester ID; analysis only uses records tagged for that semester, while legacy untagged records are retained through active semester date-range and session matching. Export a CSV or JSON backup before replacing the timetable.

The bundled Semester VII timetable is retained as a clearly labelled demo/default for compatibility. It is not presented as the official timetable for another institution. Excel `.xlsx` workbooks still need conversion to CSV.

Photo-assisted timetable import uses Tesseract.js 7.0.0 in the browser with its English OCR model and sparse-text page segmentation for timetable layouts. The app loads the OCR engine and model assets from a CDN, but the selected photo is processed in the browser and is not sent to an AI API. It supports JPG, PNG, WebP and BMP photos up to 10 MB. OCR can suggest rows from explicit weekday/time/subject lines, weekday-column grids, time-period columns, and stacked weekday sections where a weekday label appears once for multiple following rows. Time-column grids can infer afternoon clock values from left-to-right period order, expand text that spans consecutive period columns, and split two-course batch-labelled lab cells into separate suggestions. Breaks and common non-class labels such as lunch, leisure, regular classes and value-added activities are excluded from suggestions. Repeated adjacent periods of the same recognised lab subject are combined into one continuous session when their time ranges touch. Suggestions include editable day, subject code/name, start/end time, session type and batch fields. Temporary subject codes are generated when a code cannot be read.

Photo OCR is **not a generative-AI timetable understanding service**. It remains heuristic and can misread text, times, abbreviations, multi-column or merged cells, handwriting, rotated or blurry photos, and unusual layouts. It is English-only in this iteration. The recognised text and candidate rows are shown for student review. Each OCR suggestion starts unchecked and must be explicitly acknowledged by checking its own review box after comparison with the original photo. Editing a row clears that row's review acknowledgement; the import hand-off is blocked until every remaining suggestion is checked. The application enforces this gate in code, so calling the hand-off action directly cannot bypass it. Only then can reviewed suggestions enter the normal timetable preview/validation/apply flow. Students should compare every suggested row against the original image.

Academic configurations and attendance data are stored locally in IndexedDB. Cloud synchronisation and institution-managed timetable publishing are not included.

## Developer tests

The academic configuration validator uses Node.js's built-in test runner and requires no package installation:

```bash
node --test tests/academic-config.test.cjs tests/timetable-config.test.cjs tests/timetable-import.test.cjs tests/timetable-ocr.test.cjs
```

GitHub Actions runs the unit and syntax tests plus Chromium end-to-end tests on pushes and pull requests. Photo OCR parser fixtures run without downloading OCR models; browser tests mock the OCR worker to verify the review and import flow.

## Flexible attendance and institution policies

The attendance policy engine is institution-agnostic and does not hard-code VTU or any universal condonation limit. It keeps these concepts separate:

- **Actual attendance:** each conducted class is binary — Present (1) or Absent (0). Sessions marked as not held are excluded from the denominator. Late arrival or early departure follows the outcome recorded by the faculty.
- **Policy-recognized attendance:** applies an institutional adjustment only when the configured policy defines that adjustment and the exception has been marked approved.
- **Potential adjustment:** a what-if estimate for submitted / under-review exceptions only when the policy explicitly defines how approval would affect the calculation. If the institution's rule is unknown, AttendAI does not invent a percentage.
- **Personal planning target:** a student-selected target used for safe-absence and recovery estimates; it is not represented as the institution's official minimum.

New absence records can store a reason, an indication that proof is available, and a self-recorded submission/review status. These statuses are not institution-verified. Existing legacy `medical` and `duty` entries retain their previous credited treatment for backward compatibility.

Supporting documents are not uploaded in this version. Secure private storage and an institution verification workflow are required before sensitive medical documents are accepted.

### Binary session outcomes

Each conducted class is recorded as exactly one of:

- **Present (1):** the student was allowed and recorded as attending.
- **Absent (0):** the student did not attend or was not allowed to attend. Medical, NSS, NCC, sports, emergency and other reasons are metadata attached to this absence; they are not separate attendance statuses.
- **Not Held:** the class did not take place and is excluded from the conducted-session denominator.

Late arrival or leaving early is not a separate attendance value. The faculty's decision is recorded as Present or Absent. New database writes reject fractional or unsupported attendance statuses. Legacy `partial` and `late` records, if present, are treated as full absences; historical `medical` and `duty` records retain their older full-credit interpretation for backward compatibility.


## Institution and cohort policy profiles

Students can record their institution, programme, branch, admission year and scheme in **Settings → Profile**. Policy profiles can be saved by institution, policy/version, effective date and cohort scope (programme, branch, scheme, and admission-year range). The app applies a saved profile only when its scope matches the student's saved profile; ambiguous or mismatched profiles are not auto-applied.

Each profile contains an optional official attendance minimum and reason-specific exception rules for medical reasons, official activities, emergencies, personal reasons and other cases. Policy profiles are saved locally in IndexedDB. A student-entered profile is labelled **unverified**; an optional source URL is a reference supplied by the student, not an independent verification. Use the official college regulation for the applicable admission cohort before relying on any adjustment. Creating a policy profile does not change the binary session outcome: a conducted class remains Present (1) or Absent (0), and an approved exception is handled separately by the configured policy engine.

Policy profiles are versioned by saving a new profile for each updated regulation. The current student app stores a locally selected active profile; institutional publication, authenticated approvals, cloud sharing and secure document uploads are future work.


When an active policy profile provides an official minimum, AttendAI uses the higher of that minimum and the student's personal planning target for safe-absence and recovery forecasts. The two values remain separate in settings and saved policy data. The configured minimum is displayed as an unverified, student-entered policy copy until it is checked against the official regulation; it is not represented as an institution-confirmed result.
