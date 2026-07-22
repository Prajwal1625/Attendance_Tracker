/* ================================================================
   AttendAI — Utility functions (js/utils.js)
   Date utilities, formatting, helpers
================================================================ */
'use strict';

window.AttendUtils = (function() {

  /** Convert Date to YYYY-MM-DD string */
  function dateToStr(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  /** Convert YYYY-MM-DD string to Date (local time, no timezone shift) */
  function strToDate(str) {
    const [y, m, d] = str.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  /** Format date for display */
  function formatDate(date, style = 'medium') {
    if (!date) return '';
    if (style === 'short') {
      return date.toLocaleDateString('en-IN', { day:'2-digit', month:'short', year:'numeric' });
    }
    if (style === 'medium') {
      return date.toLocaleDateString('en-IN', { weekday:'short', day:'2-digit', month:'short', year:'numeric' });
    }
    if (style === 'full') {
      return date.toLocaleDateString('en-IN', { weekday:'long', day:'numeric', month:'long', year:'numeric' });
    }
    if (style === 'day-month') {
      return date.toLocaleDateString('en-IN', { day:'numeric', month:'short' });
    }
    if (style === 'month-year') {
      return date.toLocaleDateString('en-IN', { month:'long', year:'numeric' });
    }
    if (style === 'weekday') {
      return date.toLocaleDateString('en-IN', { weekday:'long' });
    }
    return date.toLocaleDateString('en-IN');
  }

  /** Get day-of-week name */
  function getDayName(date) {
    return ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'][date.getDay()];
  }

  /** Get short day-of-week name */
  function getShortDayName(date) {
    return ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][date.getDay()];
  }

  /** Days between two dates (absolute) */
  function daysBetween(d1, d2) {
    const t1 = new Date(d1); t1.setHours(0,0,0,0);
    const t2 = new Date(d2); t2.setHours(0,0,0,0);
    return Math.round(Math.abs((t2 - t1) / 86400000));
  }

  /** ISO week number */
  function getWeekNumber(date) {
    const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    const dayNum = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    return Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
  }

  /** Clamp number */
  function clamp(val, min, max) {
    return Math.min(max, Math.max(min, val));
  }

  /** Round to N decimal places */
  function round(val, dec = 1) {
    const factor = Math.pow(10, dec);
    return Math.round(val * factor) / factor;
  }

  /** Get greeting based on time */
  function getGreeting() {
    const hour = new Date().getHours();
    if (hour < 5)  return 'Good night 🌙';
    if (hour < 12) return 'Good morning ☀️';
    if (hour < 17) return 'Good afternoon 🌤';
    if (hour < 21) return 'Good evening 🌆';
    return 'Good night 🌙';
  }

  /** Pad string to fixed length */
  function pad(str, len = 2, ch = '0') {
    return String(str).padStart(len, ch);
  }

  /** Add days to date (returns new Date) */
  function addDays(date, days) {
    const d = new Date(date);
    d.setDate(d.getDate() + days);
    return d;
  }

  /** Get all dates in a month as array of Date objects */
  function getDatesInMonth(year, month) {
    const dates = [];
    const d = new Date(year, month, 1);
    while (d.getMonth() === month) {
      dates.push(new Date(d));
      d.setDate(d.getDate() + 1);
    }
    return dates;
  }

  /** Check if two dates are same day */
  function isSameDay(d1, d2) {
    return d1.getFullYear() === d2.getFullYear() &&
           d1.getMonth() === d2.getMonth() &&
           d1.getDate() === d2.getDate();
  }

  /** Is date today? */
  function isToday(date) {
    return isSameDay(date, new Date());
  }

  /** Is date in the past (before today)? */
  function isPast(date) {
    const today = new Date(); today.setHours(0,0,0,0);
    const d = new Date(date); d.setHours(0,0,0,0);
    return d < today;
  }

  /** Is date in the future (after today)? */
  function isFuture(date) {
    const today = new Date(); today.setHours(0,0,0,0);
    const d = new Date(date); d.setHours(0,0,0,0);
    return d > today;
  }

  /** Format percentage for display */
  function fmtPct(value) {
    if (isNaN(value) || value === null) return '--%';
    return round(value, 1).toFixed(1) + '%';
  }

  /** Get color class based on attendance percentage */
  function pctColorVar(pct, target = 87) {
    if (pct >= target) return 'var(--success)';
    if (pct >= 75)     return 'var(--warning)';
    return 'var(--danger)';
  }

  return {
    dateToStr, strToDate, formatDate, getDayName, getShortDayName,
    daysBetween, getWeekNumber, clamp, round, getGreeting, pad,
    addDays, getDatesInMonth, isSameDay, isToday, isPast, isFuture,
    fmtPct, pctColorVar
  };
})();
