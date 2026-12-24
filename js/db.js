/* ================================================================
   AttendAI — IndexedDB Database Layer (js/db.js)
================================================================ */
'use strict';

window.AttendDB = (function() {
  const DB_NAME    = 'AttendAI_v1';
  const DB_VERSION = 1;
  const WRITABLE_ATTENDANCE_STATUSES = new Set(['present', 'absent', 'cancelled']);
  let _db = null;

  /* --- OPEN / UPGRADE ------------------------------------------ */
  async function init() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);

      req.onupgradeneeded = (evt) => {
        const db = evt.target.result;

        /* Settings key-value store */
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' });
        }

        /* Attendance records */
        if (!db.objectStoreNames.contains('attendance')) {
          const store = db.createObjectStore('attendance', {
            keyPath: 'id', autoIncrement: true
          });
          store.createIndex('by_date',       'date',       { unique: false });
          store.createIndex('by_subject',    'subjectId',  { unique: false });
          store.createIndex('by_composite',  ['date','subjectId','sessionKey'], { unique: true });
        }

        /* Holidays */
        if (!db.objectStoreNames.contains('holidays')) {
          db.createObjectStore('holidays', { keyPath: 'date' });
        }
      };

      req.onsuccess = (evt) => { _db = evt.target.result; resolve(); };
      req.onerror   = ()      => reject(req.error);
    });
  }

  /* --- HELPERS -------------------------------------------------- */
  function _tx(stores, mode = 'readonly') {
    return _db.transaction(stores, mode);
  }
  function _store(name, mode = 'readonly') {
    return _tx(name, mode).objectStore(name);
  }
  function _wrap(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror   = () => reject(req.error);
    });
  }
  function _getAll(store) {
    return new Promise((resolve, reject) => {
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror   = () => reject(req.error);
    });
  }

  /* --- SETTINGS ------------------------------------------------- */
  async function getSetting(key, defaultValue = null) {
    const result = await _wrap(_store('settings').get(key));
    return result ? result.value : defaultValue;
  }

  async function setSetting(key, value) {
    const tx    = _tx('settings', 'readwrite');
    const store = tx.objectStore('settings');
    await _wrap(store.put({ key, value }));
  }

  /* --- ATTENDANCE ----------------------------------------------- */
  async function getAllAttendance() {
    return _getAll(_store('attendance'));
  }

  async function getAttendanceByDate(dateStr) {
    return new Promise((resolve, reject) => {
      const store = _store('attendance');
      const idx   = store.index('by_date');
      const req   = idx.getAll(dateStr);
      req.onsuccess = () => resolve(req.result || []);
      req.onerror   = () => reject(req.error);
    });
  }

  async function getAttendanceBySubject(subjectId) {
    return new Promise((resolve, reject) => {
      const store = _store('attendance');
      const idx   = store.index('by_subject');
      const req   = idx.getAll(subjectId);
      req.onsuccess = () => resolve(req.result || []);
      req.onerror   = () => reject(req.error);
    });
  }

  /**
   * Upsert an attendance record.
   * New records accept only binary outcomes plus a non-held session.
   * Medical / official activity are absence reasons, not attendance statuses.
   * Legacy values remain readable for historical compatibility.
   */
  async function upsertAttendance(dateStr, subjectId, sessionKey, status, note = '', metadata = {}) {
    if (!WRITABLE_ATTENDANCE_STATUSES.has(status)) {
      throw new TypeError('Invalid attendance status. Use present, absent, or cancelled.');
    }
    return new Promise((resolve, reject) => {
      const tx    = _tx('attendance', 'readwrite');
      const store = tx.objectStore('attendance');
      const idx   = store.index('by_composite');
      const getReq = idx.get([dateStr, subjectId, sessionKey]);

      getReq.onsuccess = () => {
        const existing = getReq.result;
        const record = {
          ...(metadata && typeof metadata === 'object' ? metadata : {}),
          date: dateStr, subjectId, sessionKey, status, note,
          updatedAt: new Date().toISOString()
        };
        if (existing) {
          record.id = existing.id;
          record.createdAt = existing.createdAt;
        } else {
          record.createdAt = new Date().toISOString();
        }
        const putReq = store.put(record);
        putReq.onsuccess = () => resolve(putReq.result);
        putReq.onerror   = () => reject(putReq.error);
      };
      getReq.onerror = () => reject(getReq.error);
    });
  }

  /** Delete an attendance record by composite key */
  async function deleteAttendance(dateStr, subjectId, sessionKey) {
    return new Promise((resolve, reject) => {
      const tx    = _tx('attendance', 'readwrite');
      const store = tx.objectStore('attendance');
      const idx   = store.index('by_composite');
      const getReq = idx.get([dateStr, subjectId, sessionKey]);
      getReq.onsuccess = () => {
        if (getReq.result) {
          const delReq = store.delete(getReq.result.id);
          delReq.onsuccess = () => resolve();
          delReq.onerror   = () => reject(delReq.error);
        } else { resolve(); }
      };
      getReq.onerror = () => reject(getReq.error);
    });
  }

  /* --- HOLIDAYS ------------------------------------------------- */
  async function getHolidays() {
    return _getAll(_store('holidays'));
  }

  async function addHoliday(dateStr, name) {
    const tx    = _tx('holidays', 'readwrite');
    const store = tx.objectStore('holidays');
    await _wrap(store.put({ date: dateStr, name }));
  }

  async function removeHoliday(dateStr) {
    const tx    = _tx('holidays', 'readwrite');
    const store = tx.objectStore('holidays');
    await _wrap(store.delete(dateStr));
  }

  /* --- DATA MANAGEMENT ----------------------------------------- */
  /** Clear all attendance records only (keep settings + holidays) */
  async function clearAttendance() {
    const tx    = _tx('attendance', 'readwrite');
    const store = tx.objectStore('attendance');
    await _wrap(store.clear());
  }

  /** Delete all databases — wipes everything */
  async function clearAll() {
    return new Promise((resolve, reject) => {
      if (_db) { _db.close(); _db = null; }
      const req = indexedDB.deleteDatabase(DB_NAME);
      req.onsuccess = () => resolve();
      req.onerror   = () => reject(req.error);
    });
  }

  /* --- DAILY SCHEDULE OVERRIDES -------------------------------- */
  /**
   * Get the custom session list for a date, or null if none saved.
   * Sessions are stored in the settings store under key 'override_YYYY-MM-DD'.
   */
  async function getOverride(dateStr) {
    return getSetting('override_' + dateStr, null);
  }

  /** Load all saved daily schedule overrides as a { dateString: sessions } map. */
  async function getAllOverrides() {
    const settings = await _getAll(_store('settings'));
    return settings.reduce((overrides, item) => {
      if (typeof item.key === 'string' &&
          item.key.startsWith('override_') &&
          Array.isArray(item.value)) {
        overrides[item.key.slice('override_'.length)] = item.value;
      }
      return overrides;
    }, {});
  }

  /** Save a custom session list for a date */
  async function setOverride(dateStr, sessions) {
    return setSetting('override_' + dateStr, sessions);
  }

  /** Remove the custom session list for a date (revert to timetable) */
  async function clearOverride(dateStr) {
    return new Promise((resolve, reject) => {
      const tx    = _tx('settings', 'readwrite');
      const store = tx.objectStore('settings');
      const req   = store.delete('override_' + dateStr);
      req.onsuccess = () => resolve();
      req.onerror   = () => reject(req.error);
    });
  }

  /* --- PUBLIC API ---------------------------------------------- */
  return {
    init, getSetting, setSetting,
    getAllAttendance, getAttendanceByDate, getAttendanceBySubject,
    upsertAttendance, deleteAttendance,
    getHolidays, addHoliday, removeHoliday,
    clearAttendance, clearAll,
    getOverride, getAllOverrides, setOverride, clearOverride
  };
})();
