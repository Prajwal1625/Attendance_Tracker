/* ================================================================
   AttendAI — Charts (js/charts.js)
   Chart.js wrappers for all visualizations
================================================================ */
'use strict';

window.AttendCharts = (function() {

  /* Stored chart instances to destroy before re-render */
  const _instances = {};

  /* Detect current theme */
  function _isDark() {
    return document.documentElement.getAttribute('data-theme') !== 'light';
  }

  /* Theme-aware colors */
  function _colors() {
    const dark = _isDark();
    return {
      text:    dark ? '#94A3B8' : '#6B7280',
      grid:    dark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.07)',
      bg:      dark ? '#161630' : '#FFFFFF',
      tooltip: dark ? '#0B0B1F' : '#FFFFFF',
    };
  }

  /* Gradient helper for a canvas context */
  function _linearGradient(ctx, canvas, colorTop, colorBot) {
    const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
    grad.addColorStop(0, colorTop);
    grad.addColorStop(1, colorBot);
    return grad;
  }

  /* Destroy a chart instance if it exists */
  function _destroy(id) {
    if (_instances[id]) { _instances[id].destroy(); delete _instances[id]; }
  }

  /* ── OVERALL RING CHART ─────────────────────────────────────── */
  function drawRingChart(canvasId, pct, target) {
    _destroy(canvasId);
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const clr = _colors();
    const pctVal = Math.max(0, Math.min(100, pct || 0));
    const subjectColor = pctVal >= target ? '#10B981' : pctVal >= 75 ? '#F59E0B' : '#EF4444';

    _instances[canvasId] = new Chart(canvas, {
      type: 'doughnut',
      data: {
        datasets: [{
          data: [pctVal, 100 - pctVal],
          backgroundColor: [subjectColor, _isDark() ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.07)'],
          borderWidth: 0,
          borderRadius: 6,
        }]
      },
      options: {
        cutout: '75%',
        responsive: false,
        animation: { duration: 1200, easing: 'easeOutQuart' },
        plugins: { legend:{ display:false }, tooltip:{ enabled:false } }
      },
      plugins: [{
        id: 'centerText',
        beforeDraw(chart) {
          const { width, height, ctx } = chart;
          ctx.save();
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = 'white';
          ctx.font = `700 ${width * 0.16}px Outfit, sans-serif`;
          ctx.fillText(pct !== null ? pctVal.toFixed(1) + '%' : '--', width/2, height/2 - 8);
          ctx.fillStyle = 'rgba(255,255,255,0.55)';
          ctx.font = `500 ${width * 0.09}px Inter, sans-serif`;
          ctx.fillText('Overall', width/2, height/2 + 14);
          ctx.restore();
        }
      }]
    });
  }

  /* ── MINI RING FOR SUBJECT CARD ─────────────────────────────── */
  function drawMiniRing(canvasId, pct, color, target) {
    _destroy(canvasId);
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const pctVal = Math.max(0, Math.min(100, pct || 0));

    _instances[canvasId] = new Chart(canvas, {
      type: 'doughnut',
      data: {
        datasets: [{
          data: [pctVal, 100 - pctVal],
          backgroundColor: [color, _isDark() ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)'],
          borderWidth: 0, borderRadius: 4,
        }]
      },
      options: {
        cutout: '72%', responsive:false,
        animation: { duration:900, easing:'easeOutQuart' },
        plugins: { legend:{display:false}, tooltip:{enabled:false} }
      }
    });
  }

  /* ── WEEKLY TREND CHART ─────────────────────────────────────── */
  function drawTrendChart(canvasId, allRecords, target) {
    _destroy(canvasId);
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;

    const clr = _colors();
    const subjects = AttendTimetable.SUBJECTS;
    const validRecords = allRecords.filter(r =>
      AttendTimetable.isSessionScheduled(r.date, r.subjectId, r.sessionKey)
    );
    const semStart = AttendUtils.strToDate(AttendTimetable.SEMESTER.start);
    const today    = new Date(); today.setHours(0,0,0,0);

    // Build week buckets from semStart to today
    const weeks = [];
    const cur = new Date(semStart);
    // align to Monday
    cur.setDate(cur.getDate() - (cur.getDay() === 0 ? 6 : cur.getDay() - 1));
    let idx = 0;
    while (cur <= today && idx < 25) {
      const weekStart = new Date(cur);
      const weekEnd   = new Date(cur); weekEnd.setDate(cur.getDate() + 6);
      weeks.push({
        label: `Wk ${idx+1}`,
        start: new Date(weekStart),
        end:   weekEnd < today ? weekEnd : today
      });
      cur.setDate(cur.getDate() + 7);
      idx++;
    }

    if (weeks.length === 0) {
      _showEmpty(canvas, 'Not enough data yet');
      return;
    }

    // For each week and each subject, compute cumulative % up to week end
    const datasets = subjects.map(sub => {
      const data = weeks.map(wk => {
        const pastEnd = wk.end;
        const pastTotal = AttendTimetable.countSessionsForSubject(sub.id, semStart, pastEnd);
        const subjectRecords = validRecords.filter(r =>
          r.subjectId === sub.id &&
          r.date >= AttendUtils.dateToStr(semStart) &&
          r.date <= AttendUtils.dateToStr(pastEnd) &&
          AttendTimetable.isSessionScheduled(r.date, r.subjectId, r.sessionKey)
        );
        const summary = AttendPolicy.calculate(subjectRecords, pastTotal, AttendPolicy.defaultPolicy());
        return summary.actualPct;
      });
      return {
        label: sub.shortName,
        data,
        borderColor: sub.color,
        backgroundColor: sub.color + '22',
        borderWidth: 2.5,
        pointRadius: 3,
        pointHoverRadius: 6,
        tension: 0.4,
        fill: false,
        spanGaps: true
      };
    });

    // Target line
    datasets.push({
      label: `Target (${target}%)`,
      data: weeks.map(() => target),
      borderColor: 'rgba(255,255,255,0.3)',
      borderDash: [6, 4],
      borderWidth: 1.5,
      pointRadius: 0,
      tension: 0,
      fill: false
    });

    _instances[canvasId] = new Chart(canvas, {
      type: 'line',
      data: { labels: weeks.map(w => w.label), datasets },
      options: {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode:'index', intersect:false },
        animation: { duration:800 },
        scales: {
          x: {
            ticks: { color:clr.text, font:{ size:11 } },
            grid:  { color:clr.grid }
          },
          y: {
            min: 0, max: 105,
            ticks: { color:clr.text, font:{size:11}, callback: v => v + '%' },
            grid:  { color:clr.grid }
          }
        },
        plugins: {
          legend: {
            labels: { color:clr.text, font:{size:11}, boxWidth:14,
              filter: (item) => item.datasetIndex < subjects.length // hide target from legend? No, keep it
            }
          },
          tooltip: {
            backgroundColor: clr.tooltip,
            titleColor: _isDark() ? '#F1F5F9' : '#0F172A',
            bodyColor:  clr.text,
            borderColor: _isDark() ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)',
            borderWidth: 1,
            callbacks: {
              label: (ctx) => ` ${ctx.dataset.label}: ${ctx.parsed.y !== null ? ctx.parsed.y.toFixed(1) + '%' : 'N/A'}`
            }
          }
        }
      }
    });
  }

  /* ── SUBJECT COMPARISON CHART ───────────────────────────────── */
  function drawComparisonChart(canvasId, analyses, target) {
    _destroy(canvasId);
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;

    const clr      = _colors();
    const subjects  = AttendTimetable.SUBJECTS;
    const labels    = subjects.map(s => s.shortName);
    const values    = subjects.map(s => {
      const a = analyses.find(x => x.subjectId === s.id);
      return a && a.currentPct !== null ? a.currentPct : 0;
    });
    const colors    = subjects.map(s => {
      const a = analyses.find(x => x.subjectId === s.id);
      const p = a && a.currentPct !== null ? a.currentPct : 0;
      return p >= target ? '#10B981' : p >= 75 ? '#F59E0B' : '#EF4444';
    });

    _instances[canvasId] = new Chart(canvas, {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            label: 'Attendance %',
            data: values,
            backgroundColor: colors.map(c => c + 'CC'),
            borderColor: colors,
            borderWidth: 2,
            borderRadius: 8,
            borderSkipped: false
          },
          {
            label: `Target ${target}%`,
            data: subjects.map(() => target),
            type: 'line',
            borderColor: 'rgba(255,255,255,0.4)',
            borderWidth: 2,
            borderDash: [8,4],
            pointRadius: 0,
            fill: false
          }
        ]
      },
      options: {
        responsive:true, maintainAspectRatio:false,
        animation: { duration:900 },
        scales: {
          x: { ticks:{color:clr.text, font:{size:11}}, grid:{color:clr.grid} },
          y: {
            min:0, max:110,
            ticks:{ color:clr.text, font:{size:11}, callback: v=>v+'%' },
            grid:{ color:clr.grid }
          }
        },
        plugins: {
          legend:{ labels:{color:clr.text, font:{size:11}, boxWidth:14} },
          tooltip:{
            backgroundColor:clr.tooltip,
            titleColor:_isDark()?'#F1F5F9':'#0F172A',
            bodyColor:clr.text,
            callbacks:{
              label:(ctx) => ` ${ctx.dataset.label}: ${ctx.parsed.y.toFixed(1)}%`
            }
          }
        }
      }
    });
  }

  /* ── CALENDAR HEATMAP ───────────────────────────────────────── */
  function drawCalendarHeatmap(containerId, allRecords, target) {
    const container = document.getElementById(containerId);
    if (!container) return;

    const semStart = AttendUtils.strToDate(AttendTimetable.SEMESTER.start);
    const semEnd   = AttendUtils.strToDate(AttendTimetable.SEMESTER.end);
    const today    = new Date(); today.setHours(0,0,0,0);

    // Ignore attendance records for sessions removed from the active timetable.
    const validRecords = allRecords.filter(r =>
      AttendTimetable.isSessionScheduled(r.date, r.subjectId, r.sessionKey)
    );

    // Group valid records by date
    const recordsByDate = {};
    validRecords.forEach(r => {
      if (!recordsByDate[r.date]) recordsByDate[r.date] = [];
      recordsByDate[r.date].push(r);
    });

    // Build months between semStart and min(today, semEnd)
    const displayEnd = today < semEnd ? today : semEnd;
    const months = [];
    const m = new Date(semStart.getFullYear(), semStart.getMonth(), 1);
    while (m <= displayEnd) {
      months.push(new Date(m));
      m.setMonth(m.getMonth() + 1);
    }

    const dayLabels = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];

    let html = '';
    months.forEach(monthStart => {
      const year  = monthStart.getFullYear();
      const month = monthStart.getMonth();
      const title = monthStart.toLocaleDateString('en-IN', { month:'long', year:'numeric' });
      const datesInMonth = AttendUtils.getDatesInMonth(year, month);

      html += `<div class="cal-month">
        <div class="cal-month-title">${title}</div>
        <div class="cal-week-labels">${dayLabels.map(d=>`<div class="cal-day-label">${d}</div>`).join('')}</div>
        <div class="cal-grid">`;

      // Padding cells before first day
      const firstDow = datesInMonth[0].getDay();
      const padBefore = firstDow === 0 ? 6 : firstDow - 1; // Mon=0
      for (let i = 0; i < padBefore; i++) html += '<div class="cal-cell empty"></div>';

      datesInMonth.forEach(d => {
        if (d < semStart || d > semEnd) {
          html += '<div class="cal-cell empty"></div>';
          return;
        }
        const dateStr  = AttendUtils.dateToStr(d);
        const isFuture = d > today;
        const isToday  = AttendUtils.isToday(d);
        const sessions = AttendTimetable.getSessionsForDate(d);
        const records  = recordsByDate[dateStr] || [];

        let cellClass = 'cal-cell';
        let tooltip   = '';

        if (isFuture) {
          cellClass += ' future';
          tooltip = AttendUtils.formatDate(d, 'day-month') + ' (upcoming)';
        } else if (sessions.length === 0) {
          cellClass += ' no-class';
          tooltip = AttendUtils.formatDate(d, 'day-month') + ' — No classes';
        } else {
          const sessionRecords = records.filter(r =>
            sessions.some(session => session.key === r.sessionKey && session.subjectId === r.subjectId)
          );
          const cancelled = sessionRecords.filter(r => r.status === 'cancelled').length;
          const conducted = Math.max(0, sessions.length - cancelled);
          const marked = sessionRecords.length;
          const partialCredit = AttendPolicy.defaultPolicy().partialAttendanceCredit;
          const attended = sessionRecords.reduce((sum, r) => {
            if (AttendAI.COUNTED_AS_PRESENT.has(r.status)) return sum + 1;
            if (r.status === 'partial') {
              const fraction = Number.isFinite(r.attendanceFraction) ? r.attendanceFraction : partialCredit;
              return sum + Math.max(0, Math.min(1, fraction));
            }
            return sum;
          }, 0);
          if (conducted === 0) {
            cellClass += ' no-class';
            tooltip = `${AttendUtils.formatDate(d,'day-month')} — All scheduled classes cancelled`;
          } else if (marked === 0) {
            cellClass += ' unmarked';
            tooltip = `${AttendUtils.formatDate(d,'day-month')} — ${sessions.length} classes (not marked)`;
          } else if (attended >= conducted) {
            cellClass += ' all-present';
            tooltip = `${AttendUtils.formatDate(d,'day-month')} — All ${conducted} conducted classes attended ✓`;
          } else if (attended === 0) {
            cellClass += ' all-absent';
            tooltip = `${AttendUtils.formatDate(d,'day-month')} — No conducted classes attended ✗`;
          } else {
            cellClass += ' partial';
            tooltip = `${AttendUtils.formatDate(d,'day-month')} — ${attended.toFixed(1)}/${conducted} attendance credit`;
          }
          cellClass += ' has-classes';
        }

        if (isToday) cellClass += ' today-cell';
        html += `<div class="${cellClass}" title="${tooltip}"></div>`;
      });

      html += '</div></div>'; // close cal-grid and cal-month
    });

    // Legend
    html += `<div class="cal-legend">
      <div class="cal-legend-item"><div class="cal-legend-dot" style="background:var(--success)"></div> All Present</div>
      <div class="cal-legend-item"><div class="cal-legend-dot" style="background:var(--warning)"></div> Partial</div>
      <div class="cal-legend-item"><div class="cal-legend-dot" style="background:var(--danger)"></div> All Absent</div>
      <div class="cal-legend-item"><div class="cal-legend-dot" style="background:var(--bg-2); border:1px solid var(--border-s)"></div> Not Marked</div>
      <div class="cal-legend-item"><div class="cal-legend-dot" style="background:var(--bg-1)"></div> No Class</div>
    </div>`;

    container.innerHTML = html;
  }

  function _showEmpty(canvas, msg) {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = _isDark() ? '#8A90B8' : '#6B7280';
    ctx.font = '14px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(msg, canvas.width/2, canvas.height/2);
  }

  /** Destroy all chart instances (call on theme change) */
  function destroyAll() {
    Object.keys(_instances).forEach(id => {
      _instances[id].destroy();
      delete _instances[id];
    });
  }

  return {
    drawRingChart,
    drawMiniRing,
    drawTrendChart,
    drawComparisonChart,
    drawCalendarHeatmap,
    destroyAll
  };
})();
