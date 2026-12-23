/* ================================================================
   AttendAI — Timetable Data & Session Engine (js/timetable.js)
   Encodes Semester VII Section A timetable + session generators
================================================================ */
'use strict';

window.AttendTimetable = (function() {

  /* ── SEMESTER CONFIG ────────────────────────────────────────── */
  const SEMESTER = {
    start: '2026-07-20',
    end:   '2026-12-20',
    name:  'Semester VII',
    scheme: '2022',
    section: 'A',
    room: 'A306'
  };

  /* ── SUBJECTS ───────────────────────────────────────────────── */
  const SUBJECTS = [
    {
      id: 'BAI701', code: 'BAI701', shortName: 'DL & RL',
      name: 'Deep Learning & Reinforcement Learning',
      credits: 4, type: 'IPCC', ltp: '3:1:2',
      faculty: 'Ms. Tejaswini H',
      color: '#8B5CF6',
      gradient: 'linear-gradient(135deg,#7C3AED,#A78BFA)'
    },
    {
      id: 'BAD702', code: 'BAD702', shortName: 'Stat ML',
      name: 'Statistical Machine Learning for Data Science',
      credits: 4, type: 'IPCC', ltp: '3:1:2',
      faculty: 'Dr. Shrivathsa T V',
      color: '#06B6D4',
      gradient: 'linear-gradient(135deg,#0E7490,#67E8F9)'
    },
    {
      id: 'BAD703', code: 'BAD703', shortName: 'Data Sec',
      name: 'Data Security & Privacy',
      credits: 4, type: 'PCC', ltp: '4:0:0',
      faculty: 'Ms. Shalaka',
      color: '#10B981',
      gradient: 'linear-gradient(135deg,#059669,#6EE7B7)'
    },
    {
      id: 'BAD714B', code: 'BAD714B', shortName: 'Bus. Anal.',
      name: 'Business Analytics',
      credits: 3, type: 'PEC', ltp: '3:1:0',
      faculty: 'Mr. Sarvesh S Rao',
      color: '#F59E0B',
      gradient: 'linear-gradient(135deg,#D97706,#FCD34D)'
    },
    {
      id: 'BAD755X', code: 'BAD755X', shortName: 'OEC',
      name: 'E-waste Management / Non-Traditional Machining',
      credits: 3, type: 'OEC', ltp: '3:0:0',
      faculty: 'Dr. Vignesh Shenoy / Dr. Bharath Bhat',
      color: '#EC4899',
      gradient: 'linear-gradient(135deg,#BE185D,#F9A8D4)'
    },
    {
      id: 'BAD786', code: 'BAD786', shortName: 'Major Proj',
      name: 'Major Project Phase-II',
      credits: 6, type: 'PROJ', ltp: '0:0:12',
      faculty: 'Dr. Shrivathsa T V',
      color: '#EF4444',
      gradient: 'linear-gradient(135deg,#DC2626,#FCA5A5)'
    }
  ];

  /* ── WEEKLY SCHEDULE ─────────────────────────────────────────
     Day: 0=Sun 1=Mon 2=Tue 3=Wed 4=Thu 5=Fri 6=Sat
     sessionType: 'T'=Theory  'L'=Lab  'P'=Project
     batch: null=all | 'B1' | 'B2'
  ──────────────────────────────────────────────────────────── */
  const RAW_SCHEDULE = {
    1: [ // MONDAY
      { subjectId:'BAI701',  start:'09:00', end:'09:55', type:'T', batch:null },
      { subjectId:'BAD703',  start:'09:55', end:'10:50', type:'T', batch:null },
      // TEA BREAK 10:50–11:10
      { subjectId:'BAD714B', start:'11:10', end:'12:05', type:'T', batch:null },
      { subjectId:'BAD702',  start:'12:05', end:'13:00', type:'T', batch:null },
      // LUNCH 13:00–13:55
      { subjectId:'BAD786',  start:'13:55', end:'16:45', type:'P', batch:null },
    ],
    2: [ // TUESDAY
      { subjectId:'BAD755X', start:'09:00', end:'09:55', type:'T', batch:null },
      { subjectId:'BAD714B', start:'09:55', end:'10:50', type:'T', batch:null },
      // TEA BREAK
      { subjectId:'BAD702',  start:'11:10', end:'12:05', type:'T', batch:null },
      { subjectId:'BAD703',  start:'12:05', end:'13:00', type:'T', batch:null },
      // LUNCH
      { subjectId:'BAI701',  start:'13:55', end:'14:50', type:'T', batch:null },
      { subjectId:'BAD786',  start:'15:00', end:'16:45', type:'P', batch:null },
    ],
    3: [ // WEDNESDAY
      { subjectId:'BAI701',  start:'09:00', end:'09:55', type:'T', batch:null  },
      { subjectId:'BAD714B', start:'09:55', end:'10:50', type:'T', batch:null  },
      // TEA BREAK — then BATCH LABS 11:10–13:00
      { subjectId:'BAI701',  start:'11:10', end:'12:05', type:'L', batch:'B1' },
      { subjectId:'BAI701',  start:'12:05', end:'13:00', type:'L', batch:'B1' },
      { subjectId:'BAD702',  start:'11:10', end:'12:05', type:'L', batch:'B2' },
      { subjectId:'BAD702',  start:'12:05', end:'13:00', type:'L', batch:'B2' },
      // LUNCH
      { subjectId:'BAD702',  start:'13:55', end:'14:50', type:'T', batch:null  },
      { subjectId:'BAD786',  start:'15:00', end:'16:45', type:'P', batch:null  },
    ],
    4: [ // THURSDAY
      { subjectId:'BAD702',  start:'09:00', end:'09:55', type:'T', batch:null },
      { subjectId:'BAD703',  start:'09:55', end:'10:50', type:'T', batch:null },
      // TEA BREAK
      { subjectId:'BAD755X', start:'11:10', end:'12:05', type:'T', batch:null },
      { subjectId:'BAI701',  start:'12:05', end:'13:00', type:'T', batch:null },
      // LUNCH
      { subjectId:'BAD786',  start:'13:55', end:'16:45', type:'P', batch:null },
    ],
    5: [ // FRIDAY
      // BATCH LABS 09:00–10:50
      { subjectId:'BAI701',  start:'09:00', end:'09:55', type:'L', batch:'B2' },
      { subjectId:'BAI701',  start:'09:55', end:'10:50', type:'L', batch:'B2' },
      { subjectId:'BAD702',  start:'09:00', end:'09:55', type:'L', batch:'B1' },
      { subjectId:'BAD702',  start:'09:55', end:'10:50', type:'L', batch:'B1' },
      // TEA BREAK
      { subjectId:'BAD755X', start:'11:10', end:'12:05', type:'T', batch:null },
      { subjectId:'BAD714B', start:'12:05', end:'13:00', type:'T', batch:null },
      // LUNCH
      { subjectId:'BAD786',  start:'13:55', end:'16:45', type:'P', batch:null },
    ],
    // Saturday: Regular classes (not fixed) – excluded from automated tracking
  };

  /* Labels for session types */
  const SESSION_TYPE_LABELS = { T:'Theory', L:'Lab', P:'Project' };
  const SESSION_TYPE_SHORT  = { T:'T', L:'L', P:'P' };

  /* Default pre-loaded holidays */
  const DEFAULT_HOLIDAYS = [
    { date:'2026-08-15', name:'Independence Day' },
    { date:'2026-10-02', name:'Gandhi Jayanti' },
    { date:'2026-11-01', name:'Kannada Rajyotsava' },
  ];

  /* State */
  let _currentBatch = 'B1';
  let _holidays     = new Set(DEFAULT_HOLIDAYS.map(h => h.date));
  let _overrides    = new Map();

  /** Replace the in-memory map of saved per-date schedule overrides. */
  function setOverrides(overrides) {
    _overrides = new Map();
    if (!overrides || typeof overrides !== 'object') return;
    Object.entries(overrides).forEach(([dateStr, sessions]) => {
      if (Array.isArray(sessions)) {
        _overrides.set(dateStr, sessions.map(session => ({ ...session })));
      }
    });
  }

  /** Update one date after the user saves a custom schedule. */
  function setDateOverride(dateStr, sessions) {
    if (!Array.isArray(sessions)) {
      throw new TypeError('Schedule override must be an array of sessions.');
    }
    _overrides.set(dateStr, sessions.map(session => ({ ...session })));
  }

  /** Remove one date's override and fall back to the standard timetable. */
  function clearDateOverride(dateStr) {
    _overrides.delete(dateStr);
  }

  /* ── PUBLIC API ──────────────────────────────────────────────── */

  function setBatch(batch) {
    _currentBatch = (batch === 'B2') ? 'B2' : 'B1';
  }

  function getBatch() { return _currentBatch; }

  function setHolidays(holidayList) {
    _holidays = new Set(holidayList.map(h => (typeof h === 'string' ? h : h.date)));
    // Always include defaults
    DEFAULT_HOLIDAYS.forEach(h => _holidays.add(h.date));
  }

  function isHoliday(dateStr) {
    return _holidays.has(dateStr);
  }

  function getSubject(id) {
    return SUBJECTS.find(s => s.id === id) || null;
  }

  /**
   * Get list of sessions scheduled for a given date.
   * Each session: { subjectId, start, end, type, batch, key }
   * Filters by current batch; excludes holidays.
   */
  function getSessionsForDate(date) {
    const dateStr = AttendUtils.dateToStr(date);

    // A saved override takes precedence, including [] for an explicit no-class day.
    // This ensures forecasting, analytics, calendars and attendance marking share
    // the same per-date schedule.
    if (_overrides.has(dateStr)) {
      return _overrides.get(dateStr).map(session => ({
        ...session,
        typeLabel: session.typeLabel || SESSION_TYPE_LABELS[session.type] || session.type
      }));
    }

    const dayOfWeek = date.getDay();
    const rawDay   = RAW_SCHEDULE[dayOfWeek];
    if (!rawDay || isHoliday(dateStr)) return [];

    return rawDay
      .filter(s => s.batch === null || s.batch === _currentBatch)
      .map(s => ({
        subjectId: s.subjectId,
        start:     s.start,
        end:       s.end,
        type:      s.type,
        typeLabel: SESSION_TYPE_LABELS[s.type],
        batch:     s.batch,
        key:       `${s.subjectId}_${s.start}`
      }));
  }

  /**
   * Check whether a stored attendance record still belongs to a session
   * in the active timetable for its date. This prevents removed or cancelled
   * sessions from remaining in attendance totals and visualisations.
   */
  function isSessionScheduled(dateStr, subjectId, sessionKey) {
    if (typeof dateStr !== 'string' ||
        !/^\\d{4}-\\d{2}-\\d{2}$/.test(dateStr) ||
        !subjectId ||
        !sessionKey) return false;

    const date = AttendUtils.strToDate(dateStr);
    if (AttendUtils.dateToStr(date) !== dateStr) return false;

    return getSessionsForDate(date).some(session =>
      session.subjectId === subjectId && session.key === sessionKey
    );
  }

  /**
   * Count sessions for a given subject between two Date objects (inclusive).
   * Returns the count of scheduled (non-holiday) sessions.
   */
  function countSessionsForSubject(subjectId, fromDate, toDate) {
    let count = 0;
    const cur = new Date(fromDate); cur.setHours(0,0,0,0);
    const end = new Date(toDate);   end.setHours(0,0,0,0);
    while (cur <= end) {
      const sessions = getSessionsForDate(cur);
      count += sessions.filter(s => s.subjectId === subjectId).length;
      cur.setDate(cur.getDate() + 1);
    }
    return count;
  }

  /**
   * Get a list of all (date-string, session) pairs for a subject
   * between two dates. Used for detailed history.
   */
  function getSessionListForSubject(subjectId, fromDate, toDate) {
    const result = [];
    const cur = new Date(fromDate); cur.setHours(0,0,0,0);
    const end = new Date(toDate);   end.setHours(0,0,0,0);
    while (cur <= end) {
      const sessions = getSessionsForDate(cur);
      sessions.filter(s => s.subjectId === subjectId).forEach(s => {
        result.push({ date: AttendUtils.dateToStr(cur), dateObj: new Date(cur), ...s });
      });
      cur.setDate(cur.getDate() + 1);
    }
    return result;
  }

  /**
   * Get per-week counts of all subjects.
   * Returns: [{ weekLabel, counts: { subjectId: N } }]
   */
  function getWeeklyScheduleSummary() {
    const dayNames = ['Monday','Tuesday','Wednesday','Thursday','Friday'];
    const daySummary = {};
    [1,2,3,4,5].forEach(d => {
      const dummy = new Date(2026,0,5+d); // Jan 5–9 2026 = Mon–Fri
      const sessions = getSessionsForDate(dummy);
      daySummary[d] = sessions;
    });
    return { daySummary, dayNames };
  }

  /**
   * Get working days (Mon-Fri, non-holiday) between two dates.
   */
  function countWorkingDays(fromDate, toDate) {
    let count = 0;
    const cur = new Date(fromDate); cur.setHours(0,0,0,0);
    const end = new Date(toDate);   end.setHours(0,0,0,0);
    while (cur <= end) {
      const dow = cur.getDay();
      if (dow >= 1 && dow <= 5 && !isHoliday(AttendUtils.dateToStr(cur))) count++;
      cur.setDate(cur.getDate() + 1);
    }
    return count;
  }

  return {
    SEMESTER,
    SUBJECTS,
    DEFAULT_HOLIDAYS,
    SESSION_TYPE_LABELS,
    SESSION_TYPE_SHORT,
    setBatch, getBatch,
    setHolidays, isHoliday,
    setOverrides, setDateOverride, clearDateOverride,
    getSubject,
    getSessionsForDate,
    isSessionScheduled,
    countSessionsForSubject,
    getSessionListForSubject,
    getWeeklyScheduleSummary,
    countWorkingDays
  };
})();
