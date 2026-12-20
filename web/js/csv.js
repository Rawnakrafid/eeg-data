/*
 * CSV export / import in the same column layout as the original mindwave.py
 * (Name,time,attention,...,blinkStrength,LTYRTY) plus a poorSignal column.
 */
(function (global) {
  'use strict';

  const BANDS = global.ThinkGear.BANDS;
  const COLUMNS = ['Name', 'time', 'attention', 'meditation', ...BANDS, 'blinkStrength', 'LTYRTY', 'poorSignal'];

  function cell(v) {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function toCsv(recordings) {
    const lines = [COLUMNS.join(',')];
    recordings.forEach(rec => {
      const hand = rec.handedness === 'left' ? 'l' : rec.handedness === 'right' ? 'r' : '';
      (rec.samples || []).forEach(s => {
        lines.push([
          rec.subject_name, s.time, s.attention, s.meditation,
          ...BANDS.map(b => s[b]), s.blinkStrength, hand, s.poorSignal
        ].map(cell).join(','));
      });
    });
    return lines.join('\r\n') + '\r\n';
  }

  function download(filename, text) {
    const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function safeFileName(s) {
    return (s || 'recording').replace(/[^\w\-. ]+/g, '_').trim().slice(0, 80) || 'recording';
  }

  /* Minimal RFC-4180 parser. */
  function parseRows(text) {
    const rows = [];
    let row = [], field = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; } else q = false;
        } else field += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(field); rows.push(row); row = []; field = '';
      } else field += c;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows.filter(r => r.length > 1 || (r[0] || '').trim() !== '');
  }

  /*
   * Returns a list of { subject_name, handedness, samples } objects.
   * mindwave.py appends each new run to the same file, so a new recording
   * starts wherever the time column goes back down.
   */
  function parseCsv(text) {
    const rows = parseRows(text.replace(/^﻿/, ''));
    if (rows.length < 2) throw new Error('The file has no data rows.');
    const header = rows[0].map(h => h.trim());
    const col = name => header.findIndex(h => h.toLowerCase() === name.toLowerCase());
    const required = ['time', 'attention', 'meditation', ...BANDS];
    const missing = required.filter(n => col(n) < 0);
    if (missing.length) throw new Error('Missing column(s): ' + missing.join(', '));

    const idx = {};
    COLUMNS.forEach(n => { idx[n] = col(n); });
    const num = (r, n) => {
      if (idx[n] < 0) return 0;
      const v = parseFloat(r[idx[n]]);
      return Number.isFinite(v) ? v : 0;
    };

    const recordings = [];
    let cur = null, lastTime = Infinity;
    rows.slice(1).forEach(r => {
      const t = num(r, 'time');
      if (!cur || t < lastTime) {
        const hand = idx.LTYRTY >= 0 ? String(r[idx.LTYRTY] || '').trim().toLowerCase() : '';
        cur = {
          subject_name: idx.Name >= 0 ? String(r[idx.Name] || '').trim() : '',
          handedness: hand.startsWith('l') ? 'left' : hand.startsWith('r') ? 'right' : '',
          samples: []
        };
        recordings.push(cur);
      }
      lastTime = t;
      const s = { time: t, poorSignal: num(r, 'poorSignal'), attention: num(r, 'attention'), meditation: num(r, 'meditation'), blinkStrength: num(r, 'blinkStrength') };
      BANDS.forEach(b => { s[b] = num(r, b); });
      cur.samples.push(s);
    });
    return recordings;
  }

  global.EEGCsv = { toCsv, parseCsv, download, safeFileName };
})(window);
