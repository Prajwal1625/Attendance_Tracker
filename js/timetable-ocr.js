/* ================================================================
   AttendAI — Photo-assisted timetable OCR
   OCR runs in the browser. The photo is not sent to an API server.
   Tesseract.js and its English language data are loaded from a CDN.
   Parsed sessions are suggestions only and must be reviewed.
================================================================ */
'use strict';

window.AttendTimetableOCR = (function () {
  const LIBRARY_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/tesseract.min.js';
  const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
  const MAX_IMAGE_EDGE = 2800;
  let _libraryPromise = null;

  const DAY_ALIASES = {
    sun: 'Sunday', sunday: 'Sunday',
    mon: 'Monday', monday: 'Monday',
    tue: 'Tuesday', tues: 'Tuesday', tuesday: 'Tuesday',
    wed: 'Wednesday', wednesday: 'Wednesday',
    thu: 'Thursday', thur: 'Thursday', thurs: 'Thursday', thursday: 'Thursday',
    fri: 'Friday', friday: 'Friday',
    sat: 'Saturday', saturday: 'Saturday'
  };

  function normalizeDay(value) {
    const key = String(value || '').toLowerCase().replace(/[^a-z]/g, '');
    return DAY_ALIASES[key] || null;
  }

  function _parseClock(hourText, minuteText, meridian) {
    let hour = Number(hourText);
    const minute = minuteText === undefined || minuteText === '' ? 0 : Number(minuteText);
    const suffix = String(meridian || '').toLowerCase().replace(/\./g, '');

    if (!Number.isInteger(hour) || !Number.isInteger(minute) || minute < 0 || minute > 59) return null;
    if (suffix === 'am' || suffix === 'pm') {
      if (hour < 1 || hour > 12) return null;
      if (suffix === 'am' && hour === 12) hour = 0;
      if (suffix === 'pm' && hour !== 12) hour += 12;
    } else if (hour < 0 || hour > 23) {
      return null;
    }
    return String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0');
  }

  function parseTimeRange(value) {
    const source = String(value || '').replace(/[‐‑‒–—]/g, '-');
    const match = source.match(/(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?\s*(?:-|to)\s*(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?/i);
    if (!match) return null;

    const startMeridian = match[3] || match[6] || '';
    const endMeridian = match[6] || match[3] || '';
    const start = _parseClock(match[1], match[2], startMeridian);
    const end = _parseClock(match[4], match[5], endMeridian);
    if (!start || !end || end <= start) return null;
    return { start, end, raw: match[0] };
  }

  function _slug(value) {
    return String(value || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 24) || 'SUBJECT';
  }

  function _subjectFromText(value, serial) {
    let text = String(value || '').replace(/[|;•·]/g, ' ').replace(/\s+/g, ' ').trim();
    text = text.replace(/^(?:subject|course|class)\s*[:=-]?\s*/i, '');
    text = text.replace(/\b(?:room|rm)\s*[:#-]?\s*[A-Z0-9-]+\b/ig, ' ').replace(/\s+/g, ' ').trim();
    const codeMatch = text.match(/\b([A-Z]{2,8}[\s-]?\d{2,4}[A-Z]?)\b/i);
    let subjectId = '';
    if (codeMatch) {
      subjectId = codeMatch[1].toUpperCase().replace(/[\s-]+/g, '');
      text = text.replace(codeMatch[0], ' ').replace(/\s+/g, ' ').trim();
    }
    const subjectName = text || (subjectId ? subjectId : '');
    if (!subjectName) return null;
    return {
      subjectId: subjectId || ('OCR-' + _slug(subjectName).slice(0, 24)),
      subjectName,
      shortName: subjectName,
      credits: 0,
      faculty: '',
      subjectType: 'CORE',
      sessionType: /\b(lab|laboratory|practical)\b/i.test(subjectName) ? 'L' :
        (/\b(project)\b/i.test(subjectName) ? 'P' : 'T'),
      batch: ''
    };
  }

  function _cleanLine(line) {
    return String(line || '')
      .replace(/\u00a0/g, ' ')
      .replace(/[|]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function _extractExplicitRows(text) {
    const rows = [];
    const warnings = [];
    const lines = String(text || '').split(/\r?\n/);
    let serial = 1;

    lines.forEach((original, index) => {
      const line = _cleanLine(original);
      if (!line) return;
      const dayMatch = line.match(/\b(Sun(?:day)?|Mon(?:day)?|Tue(?:s(?:day)?)?|Wed(?:nesday)?|Thu(?:r?s?(?:day)?)?|Fri(?:day)?|Sat(?:urday)?)\b/i);
      const time = parseTimeRange(line);
      if (!dayMatch || !time) return;

      const day = normalizeDay(dayMatch[1]);
      let subjectText = line.replace(dayMatch[0], ' ').replace(time.raw, ' ');
      subjectText = subjectText.replace(/^[\s:;,.-]+|[\s:;,.-]+$/g, '');
      const subject = _subjectFromText(subjectText, serial);
      if (!subject) {
        warnings.push('Line ' + (index + 1) + ' has a day and time but no readable subject name.');
        return;
      }
      rows.push({
        day,
        ...subject,
        start: time.start,
        end: time.end,
        confidence: null,
        sourceLine: line
      });
      serial += 1;
    });

    return { rows, warnings, layout: 'explicit rows' };
  }

  function _parseTSV(tsv) {
    if (typeof tsv !== 'string' || !tsv.trim()) return [];
    const lines = tsv.replace(/^\uFEFF/, '').split(/\r?\n/);
    if (lines.length < 2) return [];
    const headers = lines[0].split('\t').map(header => header.trim().toLowerCase());
    const idx = name => headers.indexOf(name);
    const required = ['left', 'top', 'width', 'height', 'conf', 'text'];
    if (required.some(name => idx(name) < 0)) return [];

    const words = [];
    for (let i = 1; i < lines.length; i += 1) {
      const cells = lines[i].split('\t');
      if (cells.length < headers.length) continue;
      const text = String(cells[idx('text')] || '').trim();
      const confidence = Number(cells[idx('conf')]);
      if (!text || !Number.isFinite(confidence) || confidence < 18) continue;
      const left = Number(cells[idx('left')]);
      const top = Number(cells[idx('top')]);
      const width = Number(cells[idx('width')]);
      const height = Number(cells[idx('height')]);
      if (![left, top, width, height].every(Number.isFinite)) continue;
      words.push({
        text,
        confidence,
        left,
        top,
        width,
        height,
        centerX: left + width / 2,
        centerY: top + height / 2
      });
    }
    return words;
  }

  function _clusterWordsByRow(words) {
    if (!words.length) return [];
    const heights = words.map(word => word.height).filter(height => height > 0).sort((a, b) => a - b);
    const medianHeight = heights[Math.floor(heights.length / 2)] || 12;
    const tolerance = Math.max(6, medianHeight * 0.72);
    const sorted = words.slice().sort((a, b) => a.centerY - b.centerY || a.left - b.left);
    const rows = [];

    sorted.forEach(word => {
      let target = rows.length ? rows[rows.length - 1] : null;
      if (!target || Math.abs(target.centerY - word.centerY) > tolerance) {
        target = { centerY: word.centerY, words: [] };
        rows.push(target);
      }
      target.words.push(word);
      target.centerY = target.words.reduce((sum, item) => sum + item.centerY, 0) / target.words.length;
    });

    rows.forEach(row => row.words.sort((a, b) => a.left - b.left));
    return rows;
  }

  function _findTimeRangesInRow(rowWords) {
    const ranges = [];
    const consumed = new Set();

    for (let start = 0; start < rowWords.length; start += 1) {
      if (consumed.has(start)) continue;
      let found = null;
      const last = Math.min(rowWords.length - 1, start + 5);

      for (let end = last; end >= start; end -= 1) {
        const joined = rowWords.slice(start, end + 1).map(word => word.text).join(' ');
        const normalized = joined
          .replace(/[‐‑‒–—]/g, '-')
          .replace(/\s*([:.])\s*/g, '$1')
          .replace(/\s+/g, ' ')
          .trim();
        const parsed = parseTimeRange(normalized);
        if (!parsed) continue;
        const parsedText = parsed.raw
          .replace(/[‐‑‒–—]/g, '-')
          .replace(/\s+/g, ' ')
          .trim();
        if (parsedText.toLowerCase() !== normalized.toLowerCase()) continue;

        const indexes = [];
        for (let index = start; index <= end; index += 1) indexes.push(index);
        const left = rowWords[start].left;
        const rightWord = rowWords[end];
        found = {
          ...parsed,
          wordIndexes: indexes,
          left,
          right: rightWord.left + rightWord.width,
          centerX: (left + rightWord.left + rightWord.width) / 2
        };
        break;
      }

      if (found) {
        ranges.push(found);
        found.wordIndexes.forEach(index => consumed.add(index));
        start = found.wordIndexes[found.wordIndexes.length - 1];
      }
    }
    return ranges.sort((a, b) => a.left - b.left);
  }

  function _subjectFromCellWords(words, excludedIndexes, serial) {
    const text = words
      .filter((word, index) => !excludedIndexes.has(index) && !normalizeDay(word.text))
      .map(word => word.text)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    return _subjectFromText(text, serial);
  }

  function _averageConfidence(words) {
    if (!words.length) return null;
    return Math.round(words.reduce((sum, word) => sum + word.confidence, 0) / words.length);
  }

  function _parseStackedDayRows(tsv) {
    const words = _parseTSV(tsv);
    if (words.length < 6) return { rows: [], warnings: [], layout: 'stacked weekday rows' };
    const visualRows = _clusterWordsByRow(words);
    const output = [];
    let activeDay = null;
    let serial = 1;

    visualRows.forEach(row => {
      const dayHits = row.words.map((word, index) => ({
        day: normalizeDay(word.text),
        index
      })).filter(item => item.day);
      const distinctDays = Array.from(new Set(dayHits.map(item => item.day)));

      // A row containing several weekdays is a column header, not a day section.
      if (distinctDays.length > 1) {
        activeDay = null;
        return;
      }
      if (distinctDays.length === 1) activeDay = distinctDays[0];
      if (!activeDay) return;

      const timeRanges = _findTimeRangesInRow(row.words);
      if (timeRanges.length !== 1) return;

      const excluded = new Set(timeRanges[0].wordIndexes);
      dayHits.forEach(item => excluded.add(item.index));
      const subject = _subjectFromCellWords(row.words, excluded, serial);
      if (!subject) return;

      const subjectWords = row.words.filter((word, index) =>
        !excluded.has(index) && !normalizeDay(word.text)
      );
      output.push({
        day: activeDay,
        ...subject,
        start: timeRanges[0].start,
        end: timeRanges[0].end,
        confidence: _averageConfidence(subjectWords),
        sourceLine: row.words.map(word => word.text).join(' ')
      });
      serial += 1;
    });

    return {
      rows: output,
      warnings: output.length
        ? ['Weekday labels were carried down across following rows where the timetable appears to use merged day cells. Verify each carried weekday.']
        : [],
      layout: 'stacked weekday rows'
    };
  }

  function _parseTimeColumnGrid(tsv) {
    const words = _parseTSV(tsv);
    if (words.length < 8) return { rows: [], warnings: [], layout: 'time-column grid' };
    const visualRows = _clusterWordsByRow(words);
    const headers = visualRows.map(row => ({
      row,
      ranges: _findTimeRangesInRow(row.words)
    })).filter(item => item.ranges.length >= 2)
      .sort((a, b) => b.ranges.length - a.ranges.length || a.row.centerY - b.row.centerY);

    if (!headers.length) return { rows: [], warnings: [], layout: 'time-column grid' };
    const header = headers[0];
    const periods = header.ranges.slice().sort((a, b) => a.centerX - b.centerX);
    const centers = periods.map(period => period.centerX);
    const gaps = centers.slice(1).map((center, index) => center - centers[index]);
    const sortedGaps = gaps.slice().sort((a, b) => a - b);
    const typicalGap = sortedGaps[Math.floor(sortedGaps.length / 2)] || 100;
    const columns = periods.map((period, index) => ({
      ...period,
      minX: index === 0 ? period.centerX - typicalGap / 2 : (centers[index - 1] + period.centerX) / 2,
      maxX: index === periods.length - 1 ? period.centerX + typicalGap / 2 : (period.centerX + centers[index + 1]) / 2
    }));

    const output = [];
    let activeDay = null;
    let serial = 1;

    visualRows.filter(row => row.centerY > header.row.centerY).forEach(row => {
      const dayHits = row.words.map((word, index) => ({
        day: normalizeDay(word.text),
        index
      })).filter(item => item.day);
      const distinctDays = Array.from(new Set(dayHits.map(item => item.day)));
      if (distinctDays.length > 1) {
        activeDay = null;
        return;
      }
      if (distinctDays.length === 1) activeDay = distinctDays[0];
      if (!activeDay || _findTimeRangesInRow(row.words).length) return;

      columns.forEach(column => {
        const cellWords = row.words.filter(word =>
          word.centerX >= column.minX &&
          word.centerX < column.maxX &&
          !normalizeDay(word.text)
        );
        const subject = _subjectFromText(cellWords.map(word => word.text).join(' '), serial);
        if (!subject) return;
        output.push({
          day: activeDay,
          ...subject,
          start: column.start,
          end: column.end,
          confidence: _averageConfidence(cellWords),
          sourceLine: cellWords.map(word => word.text).join(' ')
        });
        serial += 1;
      });
    });

    return {
      rows: output,
      warnings: output.length
        ? ['Time-column layout was inferred from the timetable header. Check every period-to-subject mapping and any merged cells.']
        : [],
      layout: 'time-column grid'
    };
  }

  function _parseGridRows(tsv) {
    const words = _parseTSV(tsv);
    if (words.length < 8) return { rows: [], warnings: [], layout: 'weekday-column grid' };
    const visualRows = _clusterWordsByRow(words);
    const dayHeaderCandidates = visualRows.map(row => {
      const found = new Map();
      row.words.forEach(word => {
        const day = normalizeDay(word.text);
        if (day && !found.has(day)) found.set(day, word.centerX);
      });
      return { row, found };
    }).filter(item => item.found.size >= 2)
      .sort((a, b) => b.found.size - a.found.size);

    if (!dayHeaderCandidates.length) return { rows: [], warnings: [], layout: 'weekday-column grid' };

    const header = dayHeaderCandidates[0];
    const days = Array.from(header.found.entries())
      .map(([day, x]) => ({ day, x }))
      .sort((a, b) => a.x - b.x);
    const boundaries = days.map((item, index) => ({
      ...item,
      minX: index === 0
        ? item.x - (days[index + 1].x - item.x) / 2
        : (days[index - 1].x + item.x) / 2,
      maxX: index === days.length - 1
        ? item.x + (item.x - days[index - 1].x) / 2
        : (item.x + days[index + 1].x) / 2
    }));

    const medianHeight = words.map(word => word.height).sort((a, b) => a - b)[Math.floor(words.length / 2)] || 12;
    const output = [];
    let serial = 1;

    visualRows.filter(row => row.centerY > header.row.centerY + medianHeight).forEach(row => {
      const timeRanges = _findTimeRangesInRow(row.words);
      if (!timeRanges.length) return;
      const time = timeRanges[0];
      const timeWords = new Set(time.wordIndexes);

      boundaries.forEach(boundary => {
        const cellWords = row.words.filter((word, index) =>
          word.centerX >= boundary.minX &&
          word.centerX < boundary.maxX &&
          !timeWords.has(index) &&
          !normalizeDay(word.text)
        );
        const subject = _subjectFromText(cellWords.map(word => word.text).join(' '), serial);
        if (!subject) return;
        output.push({
          day: boundary.day,
          ...subject,
          start: time.start,
          end: time.end,
          confidence: _averageConfidence(cellWords),
          sourceLine: cellWords.map(word => word.text).join(' ')
        });
        serial += 1;
      });
    });

    return {
      rows: output,
      warnings: output.length
        ? ['Weekday-column layout was inferred from word positions. Check every suggested weekday and time.']
        : [],
      layout: 'weekday-column grid'
    };
  }

  function _dedupe(rows) {
    const seen = new Set();
    return rows.filter(row => {
      const key = [row.day, row.subjectId, row.start, row.end, row.batch || ''].join('|').toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function _mergeAdjacentLabSessions(rows) {
    const dayOrder = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    const sorted = rows.slice().sort((a, b) =>
      dayOrder.indexOf(a.day) - dayOrder.indexOf(b.day) ||
      a.start.localeCompare(b.start)
    );
    const merged = [];

    sorted.forEach(row => {
      const previous = merged[merged.length - 1];
      const sameLab = previous &&
        row.sessionType === 'L' &&
        previous.sessionType === 'L' &&
        previous.day === row.day &&
        previous.subjectId === row.subjectId &&
        (previous.batch || '') === (row.batch || '') &&
        previous.end === row.start;

      if (sameLab) {
        previous.end = row.end;
        previous.sourceLine = [previous.sourceLine, row.sourceLine].filter(Boolean).join(' / ');
        if (previous.confidence !== null && row.confidence !== null) {
          previous.confidence = Math.round((previous.confidence + row.confidence) / 2);
        }
      } else {
        merged.push({ ...row });
      }
    });

    return merged;
  }

  function parseRecognition(text, tsv) {
    const candidates = [
      _extractExplicitRows(text),
      _parseTimeColumnGrid(tsv),
      _parseGridRows(tsv),
      _parseStackedDayRows(tsv)
    ];
    const chosen = candidates.reduce((best, candidate) =>
      candidate.rows.length > best.rows.length ? candidate : best
    , candidates[0]);

    const uniqueRows = _dedupe(chosen.rows);
    const rows = _mergeAdjacentLabSessions(uniqueRows);
    const warnings = chosen.warnings.slice();

    if (rows.length < uniqueRows.length) {
      warnings.push('Adjacent periods with the same recognised lab subject were combined into one continuous lab session.');
    }
    if (!rows.length) {
      warnings.push('No complete weekday + time + subject rows were detected. Review the recognised text and add missing classes manually, or try a clearer, straight-on photo.');
    }
    if (rows.some(row => String(row.subjectId).startsWith('OCR-'))) {
      warnings.push('Some subject codes were not recognised. Generated temporary codes are shown; replace them with your college subject codes before applying.');
    }
    if (rows.some(row => row.confidence !== null && row.confidence < 55)) {
      warnings.push('Some extracted words have low OCR confidence. Verify those rows against the original photo.');
    }
    return {
      rows,
      warnings,
      layout: chosen.layout || 'unknown',
      recognisedText: String(text || '').trim()
    };
  }

  function _loadLibrary() {
    if (window.Tesseract && typeof window.Tesseract.createWorker === 'function') {
      return Promise.resolve(window.Tesseract);
    }
    if (_libraryPromise) return _libraryPromise;

    _libraryPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = LIBRARY_URL;
      script.async = true;
      script.onload = () => {
        if (window.Tesseract && typeof window.Tesseract.createWorker === 'function') {
          resolve(window.Tesseract);
        } else {
          reject(new Error('The OCR library loaded, but its worker API was unavailable.'));
        }
      };
      script.onerror = () => reject(new Error('Could not load the OCR engine. Check your internet connection and try again.'));
      document.head.appendChild(script);
    }).catch(error => {
      _libraryPromise = null;
      throw error;
    });
    return _libraryPromise;
  }

  async function _prepareImage(file) {
    if (!file || typeof file !== 'object') throw new Error('Choose a timetable photo first.');
    if (!/^image\/(jpeg|png|webp|bmp)$/i.test(file.type || '')) {
      throw new Error('Use a JPG, PNG, WebP or BMP image.');
    }
    if (file.size > MAX_IMAGE_BYTES) throw new Error('Keep timetable photos under 10 MB.');
    if (typeof createImageBitmap !== 'function') return file;

    const bitmap = await createImageBitmap(file);
    try {
      const longest = Math.max(bitmap.width, bitmap.height);
      const scale = Math.min(1, MAX_IMAGE_EDGE / longest);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('Your browser could not prepare this photo for OCR.');
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      return canvas;
    } finally {
      bitmap.close();
    }
  }

  async function recognizeImage(file, onProgress) {
    const report = typeof onProgress === 'function' ? onProgress : () => {};
    let worker = null;
    try {
      report({ status: 'loading-library', progress: 0, label: 'Loading OCR engine…' });
      const library = await _loadLibrary();
      report({ status: 'preparing-image', progress: 0, label: 'Preparing photo…' });
      const image = await _prepareImage(file);

      worker = await library.createWorker('eng', 1, {
        logger: message => {
          const progress = Number.isFinite(message.progress) ? Math.round(message.progress * 100) : null;
          report({
            status: message.status || 'recognizing',
            progress,
            label: message.status === 'recognizing text'
              ? 'Reading timetable text…'
              : (message.status === 'loading language traineddata'
                ? 'Loading English text model…'
                : (message.status === 'loading tesseract core'
                  ? 'Loading OCR engine core…'
                  : 'Preparing OCR…'))
          });
        }
      });

      const result = await worker.recognize(image, {}, { text: true, tsv: true });
      report({ status: 'complete', progress: 100, label: 'Photo text extraction complete.' });
      return {
        text: result && result.data ? result.data.text || '' : '',
        tsv: result && result.data ? result.data.tsv || '' : ''
      };
    } catch (error) {
      throw new Error('Photo extraction failed: ' + (error && error.message ? error.message : String(error)));
    } finally {
      if (worker) {
        try { await worker.terminate(); } catch (error) { /* worker cleanup is best-effort */ }
      }
    }
  }

  return {
    MAX_IMAGE_BYTES,
    parseTimeRange,
    parseRecognition,
    recognizeImage
  };
})();
