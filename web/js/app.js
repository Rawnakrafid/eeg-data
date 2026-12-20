(function () {
  'use strict';

  const { BANDS, BlinkDetector, MindWaveSerial, SimulatedMindWave } = window.ThinkGear;
  const $ = id => document.getElementById(id);
  const SIMULATE = new URLSearchParams(location.search).has('simulate');
  const LIVE_POINTS = 120;
  const BAND_LABELS = ['Delta', 'Theta', 'Low α', 'High α', 'Low β', 'High β', 'Low γ', 'High γ'];
  const BAND_COLORS = ['#6366f1', '#8b5cf6', '#0ea5e9', '#14b8a6', '#22c55e', '#eab308', '#f97316', '#ec4899'];
  const ATT_COLOR = '#6366f1';
  const MED_COLOR = '#14b8a6';
  const GAUGE_LEN = 2 * Math.PI * 50;

  function setGauge(id, value) {
    const v = Math.max(0, Math.min(100, +value || 0));
    $(id).style.strokeDashoffset = GAUGE_LEN * (1 - v / 100);
  }
  function lineDataset(label, data, color) {
    return {
      label, data, borderColor: color, pointRadius: 0, tension: 0.35, borderWidth: 2.5, fill: true,
      backgroundColor: ctx => {
        const { chart } = ctx;
        if (!chart.chartArea) return color + '22';
        const g = chart.ctx.createLinearGradient(0, chart.chartArea.top, 0, chart.chartArea.bottom);
        g.addColorStop(0, color + '33');
        g.addColorStop(1, color + '00');
        return g;
      }
    };
  }

  let store = null;
  let user = null;

  /* ====================== helpers ====================== */
  function show(el, on) { (typeof el === 'string' ? $(el) : el).hidden = !on; }
  function setMsg(el, text, kind) {
    const e = $(el);
    e.textContent = text || '';
    e.className = 'form-msg' + (kind ? ' ' + kind : '');
  }
  function fmtDate(iso) {
    const d = new Date(iso);
    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) + ' ' +
      d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  }
  function fmtSec(s) {
    s = Math.round(s || 0);
    return s >= 60 ? Math.floor(s / 60) + ' min ' + (s % 60) + ' s' : s + ' s';
  }
  function avg(arr, key) {
    const v = arr.filter(s => !s.poorSignal || s.poorSignal < 200).map(s => s[key]);
    return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length * 10) / 10 : null;
  }
  function errText(e) { return (e && (e.message || e.error_description)) || String(e); }

  /* ====================== screens ====================== */
  function showScreen(name) {
    ['loadingView', 'authView', 'newPasswordView', 'appView'].forEach(v => show(v, v === name));
    show('account', name === 'appView' && user && !user.local);
  }

  async function start() {
    try {
      store = window.EEGStore.createStore();
    } catch (e) {
      $('loadingView').innerHTML = '';
      const p = document.createElement('p');
      p.className = 'form-msg error';
      p.textContent = errText(e);
      $('loadingView').appendChild(p);
      return;
    }
    show('localBanner', store.kind === 'local');
    show('simBanner', SIMULATE);

    store.onAuthChange((event, u) => {
      if (event === 'PASSWORD_RECOVERY') { showScreen('newPasswordView'); return; }
      if (event === 'SIGNED_IN' && u && (!user || user.id !== u.id)) { user = u; enterApp(); }
      if (event === 'SIGNED_OUT') { user = null; resetForSignOut(); showScreen('authView'); }
    });

    user = await store.getUser();
    if (user) enterApp(); else showScreen('authView');
  }

  function enterApp() {
    if ($('newPasswordView').hidden === false) return; // finishing password reset first
    $('userEmail').textContent = user.email || '';
    $('userAvatar').textContent = (user.email || '?').trim().charAt(0).toUpperCase();
    showScreen('appView');
    initCharts();
    loadHistory();
  }

  function resetForSignOut() {
    if (recording) stopRecording(false);
    $('historyBody').innerHTML = '';
    allRows = [];
    selected.clear();
    show('viewer', false);
    show('resultBox', false);
  }

  /* ====================== auth ====================== */
  let authMode = 'signin';
  function setAuthMode(mode) {
    authMode = mode;
    const t = { signin: 'Sign in', signup: 'Create account', reset: 'Reset password' }[mode];
    $('authTitle').textContent = t;
    $('authSubmit').textContent = mode === 'reset' ? 'Send reset link' : t;
    $('authSubtitle').textContent = mode === 'reset'
      ? 'We will email you a link to choose a new password.'
      : 'Your recordings are private to your account.';
    show('passwordRow', mode !== 'reset');
    $('authPassword').autocomplete = mode === 'signup' ? 'new-password' : 'current-password';
    show('toSignUp', mode !== 'signup');
    show('toSignIn', mode !== 'signin');
    show('toReset', mode === 'signin');
    setMsg('authMsg', '');
  }
  $('toSignUp').onclick = e => { e.preventDefault(); setAuthMode('signup'); };
  $('toSignIn').onclick = e => { e.preventDefault(); setAuthMode('signin'); };
  $('toReset').onclick = e => { e.preventDefault(); setAuthMode('reset'); };

  $('authForm').onsubmit = async e => {
    e.preventDefault();
    const email = $('authEmail').value.trim();
    const password = $('authPassword').value;
    if (!email) return setMsg('authMsg', 'Enter your email.', 'error');
    if (authMode !== 'reset' && password.length < 6) return setMsg('authMsg', 'Password must be at least 6 characters.', 'error');
    $('authSubmit').disabled = true;
    setMsg('authMsg', 'Please wait…');
    try {
      if (authMode === 'signin') {
        await store.signIn(email, password);
        setMsg('authMsg', '');
      } else if (authMode === 'signup') {
        const r = await store.signUp(email, password);
        if (r.needsConfirmation) setMsg('authMsg', 'Account created. Check your email and click the confirmation link, then sign in.', 'ok');
      } else {
        await store.resetPassword(email);
        setMsg('authMsg', 'If that email has an account, a reset link is on its way.', 'ok');
      }
    } catch (err) {
      setMsg('authMsg', errText(err), 'error');
    } finally {
      $('authSubmit').disabled = false;
    }
  };

  $('newPasswordForm').onsubmit = async e => {
    e.preventDefault();
    const pw = $('newPassword').value;
    if (pw.length < 6) return setMsg('newPasswordMsg', 'Password must be at least 6 characters.', 'error');
    try {
      await store.updatePassword(pw);
      setMsg('newPasswordMsg', 'Password updated.', 'ok');
      user = await store.getUser();
      show('newPasswordView', false);
      enterApp();
    } catch (err) {
      setMsg('newPasswordMsg', errText(err), 'error');
    }
  };

  $('signOutBtn').onclick = () => {
    if (recording && !confirm('A recording is in progress. Sign out and lose it?')) return;
    store.signOut();
  };

  /* ====================== tabs ====================== */
  document.querySelectorAll('.tab').forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll('.tab').forEach(b => {
        const on = b === btn;
        b.classList.toggle('active', on);
        b.setAttribute('aria-selected', on);
        show('tab-' + b.dataset.tab, on);
      });
      if (btn.dataset.tab === 'history') loadHistory();
    };
  });

  /* ====================== charts ====================== */
  let liveChart, bandChart, viewChart, viewBandChart, viewBandsTime;

  function baseOptions(extra) {
    return Object.assign({
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { align: 'end', labels: { boxWidth: 8, boxHeight: 8, usePointStyle: true, pointStyle: 'circle', padding: 14 } },
        tooltip: { backgroundColor: '#1e2235', padding: 10, cornerRadius: 10, boxPadding: 4, usePointStyle: true }
      }
    }, extra || {});
  }

  function initCharts() {
    if (liveChart || !window.Chart) return;
    Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
    Chart.defaults.font.size = 11.5;
    Chart.defaults.color = '#7a8099';
    Chart.defaults.borderColor = '#eef0f7';
    Chart.defaults.scale.grid.drawTicks = false;
    Chart.defaults.scale.border.display = false;
    Chart.defaults.scale.ticks.padding = 8;

    liveChart = new Chart($('liveChart'), {
      type: 'line',
      data: {
        labels: [],
        datasets: [lineDataset('Attention', [], ATT_COLOR), lineDataset('Meditation', [], MED_COLOR)]
      },
      options: baseOptions({ scales: { y: { min: 0, max: 100 }, x: { grid: { display: false }, ticks: { maxTicksLimit: 8 } } } })
    });

    bandChart = new Chart($('bandChart'), {
      type: 'bar',
      data: { labels: BAND_LABELS, datasets: [{ label: 'Power', data: BANDS.map(() => 0), backgroundColor: BAND_COLORS, borderRadius: 8, borderSkipped: false, maxBarThickness: 38 }] },
      options: baseOptions({ plugins: { legend: { display: false } }, scales: { y: { type: 'logarithmic', min: 100 } } })
    });
  }

  /* ====================== headset ====================== */
  let device = null;
  let connected = false;
  const live = { poorSignal: null, attention: 0, meditation: 0, eegPower: null };
  let pendingBlink = 0;
  let packetsSeen = 0;
  const blink = new BlinkDetector(strength => {
    pendingBlink = Math.max(pendingBlink, strength);
    $('blinkVal').textContent = strength;
  });

  if (!SIMULATE && !MindWaveSerial.isSupported()) {
    show('unsupported', true);
    $('connectBtn').disabled = true;
  }

  function setConnStatus(text, kind) {
    const el = $('connStatus');
    el.textContent = text;
    el.className = 'status-pill' + (kind ? ' ' + kind : '');
  }

  function onDeviceStatus(status, err) {
    if (status === 'connected') {
      connected = true;
      packetsSeen = 0;
      setConnStatus('Connected — waiting for data…', 'wait');
      show('connectBtn', false);
      show('disconnectBtn', true);
      show('signalBox', true);
      updateStartButton();
    } else if (status === 'disconnected' || status === 'error') {
      const wasRecording = !!recording;
      connected = false;
      setConnStatus(status === 'error' ? 'Connection lost' : 'Not connected', status === 'error' ? 'bad' : '');
      show('connectBtn', true);
      show('disconnectBtn', false);
      show('signalBox', false);
      updateStartButton();
      if (wasRecording) finishRecording('The headset disconnected, so the recording stopped early.');
      if (err) console.warn(err);
    }
  }

  $('connectBtn').onclick = async () => {
    try {
      $('connectBtn').disabled = true;
      device = SIMULATE ? new SimulatedMindWave(onPacket, onDeviceStatus) : new MindWaveSerial(onPacket, onDeviceStatus);
      await device.connect();
    } catch (err) {
      device = null;
      if (err && err.name === 'NotFoundError') {
        setConnStatus('No device chosen', '');
      } else {
        setConnStatus('Could not connect', 'bad');
        alert('Could not connect to the headset:\n\n' + errText(err) +
          '\n\nCheck that it is switched on, paired in Bluetooth settings, and not open in another program (such as ThinkGear Connector).');
      }
    } finally {
      $('connectBtn').disabled = false;
    }
  };

  $('disconnectBtn').onclick = async () => {
    if (recording && !confirm('A recording is in progress. Disconnect and stop it?')) return;
    if (device) await device.disconnect();
    device = null;
  };

  function onPacket(p) {
    if (p.raw !== undefined) {
      pushRaw(p.raw);
      blink.push(p.raw);
    }
    if (p.blinkStrength !== undefined) {
      pendingBlink = Math.max(pendingBlink, p.blinkStrength);
      $('blinkVal').textContent = p.blinkStrength;
    }
    if (p.poorSignal !== undefined) {
      live.poorSignal = p.poorSignal;
      updateSignal();
    }
    if (p.eegPower) live.eegPower = p.eegPower;
    if (p.attention !== undefined) live.attention = p.attention;
    if (p.meditation !== undefined) live.meditation = p.meditation;
    if (p.eegPower || p.attention !== undefined || p.meditation !== undefined) onSecond();
  }

  function updateSignal() {
    const q = live.poorSignal;
    const pct = Math.max(0, 100 - q / 2); // 0 = perfect, 200 = off head
    $('signalBar').style.width = pct + '%';
    let text, kind;
    if (q === 0) { text = 'Good'; kind = 'good'; }
    else if (q < 50) { text = 'Fair'; kind = 'fair'; }
    else if (q < 200) { text = 'Poor — adjust the ear clip and forehead sensor'; kind = 'poor'; }
    else { text = 'No contact — the headset is not on someone\'s head'; kind = 'poor'; }
    $('signalText').textContent = text;
    $('signalBar').className = kind;
    setConnStatus(q >= 200 ? 'Connected — no skin contact' : 'Connected', q >= 200 ? 'wait' : 'good');
  }

  /* One row per second, when the headset sends attention / meditation / band powers. */
  function onSecond() {
    packetsSeen++;
    $('attVal').textContent = live.attention;
    $('medVal').textContent = live.meditation;
    setGauge('attGauge', live.attention);
    setGauge('medGauge', live.meditation);

    if (liveChart) {
      const label = new Date().toLocaleTimeString(undefined, { minute: '2-digit', second: '2-digit' });
      liveChart.data.labels.push(label);
      liveChart.data.datasets[0].data.push(live.attention);
      liveChart.data.datasets[1].data.push(live.meditation);
      if (liveChart.data.labels.length > LIVE_POINTS) {
        liveChart.data.labels.shift();
        liveChart.data.datasets.forEach(d => d.data.shift());
      }
      liveChart.update('none');
      if (live.eegPower) {
        bandChart.data.datasets[0].data = BANDS.map(b => Math.max(1, live.eegPower[b]));
        bandChart.update('none');
      }
    }

    if (recording) {
      const s = {
        time: Math.round((performance.now() - recording.t0)) / 1000,
        poorSignal: live.poorSignal || 0,
        attention: live.attention,
        meditation: live.meditation,
        blinkStrength: pendingBlink
      };
      BANDS.forEach(b => { s[b] = live.eegPower ? live.eegPower[b] : 0; });
      recording.samples.push(s);
      $('rowsVal').textContent = recording.samples.length;
    }
    pendingBlink = 0;
  }

  /* ---- raw waveform ---- */
  const RAW_LEN = 1024; // 2 seconds
  const rawBuf = new Int16Array(RAW_LEN);
  let rawPos = 0, rawDirty = false;
  function pushRaw(v) {
    rawBuf[rawPos] = Math.max(-32768, Math.min(32767, v));
    rawPos = (rawPos + 1) % RAW_LEN;
    rawDirty = true;
  }
  function drawRaw() {
    requestAnimationFrame(drawRaw);
    if (!rawDirty) return;
    rawDirty = false;
    const c = $('rawCanvas');
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth, h = c.clientHeight;
    if (!w) return;
    if (c.width !== w * dpr) { c.width = w * dpr; c.height = h * dpr; }
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = '#e4e2fb';
    ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
    ctx.setLineDash([]);
    const grad = ctx.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, '#a5b4fc');
    grad.addColorStop(1, '#4f46e5');
    ctx.strokeStyle = grad;
    ctx.lineWidth = 1.5;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    const scale = h / 2 / 1000; // +-1000 units full height
    for (let i = 0; i < RAW_LEN; i++) {
      const v = rawBuf[(rawPos + i) % RAW_LEN];
      const x = i / (RAW_LEN - 1) * w;
      const y = h / 2 - Math.max(-1000, Math.min(1000, v)) * scale;
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
    ctx.stroke();
  }
  requestAnimationFrame(drawRaw);

  /* ====================== recording ====================== */
  let recording = null;
  let lastResult = null;

  function updateStartButton() {
    const can = connected && !recording;
    $('startBtn').disabled = !can;
    $('recHint').textContent = recording ? 'Recording…' : connected ? 'Ready.' : 'Connect the headset first.';
  }

  $('startBtn').onclick = () => {
    const form = $('recordForm');
    if (!form.reportValidity()) return;
    const duration = parseFloat($('duration').value);
    if (!(duration >= 5 && duration <= 3600)) return alert('Duration must be between 5 and 3600 seconds.');
    if (live.poorSignal >= 200 && !confirm('The headset is not touching skin (no contact). Start anyway?')) return;
    if (!packetsSeen && !confirm('No data has arrived from the headset yet. Start anyway?')) return;

    recording = {
      t0: performance.now(),
      duration,
      samples: [],
      meta: {
        subject_name: $('subjectName').value.trim(),
        handedness: $('handedness').value,
        label: $('recLabel').value.trim(),
        notes: $('recNotes').value.trim()
      }
    };
    pendingBlink = 0;
    $('rowsVal').textContent = '0';
    show('resultBox', false);
    show('progressBox', true);
    show('stopBtn', true);
    toggleForm(false);
    updateStartButton();
    recording.timer = setInterval(tickRecording, 200);
    tickRecording();
  };

  $('stopBtn').onclick = () => finishRecording();

  function tickRecording() {
    if (!recording) return;
    const el = (performance.now() - recording.t0) / 1000;
    const pct = Math.min(100, el / recording.duration * 100);
    $('progressFill').style.width = pct + '%';
    $('progressText').textContent = Math.floor(el) + ' / ' + recording.duration + ' s';
    if (el >= recording.duration) finishRecording();
  }

  function toggleForm(on) {
    $('recordForm').querySelectorAll('input,select').forEach(i => { i.disabled = !on; });
  }

  function stopRecording() {
    if (!recording) return null;
    clearInterval(recording.timer);
    const r = recording;
    recording = null;
    show('progressBox', false);
    show('stopBtn', false);
    toggleForm(true);
    updateStartButton();
    return r;
  }

  async function finishRecording(warning) {
    const r = stopRecording();
    if (!r) return;
    const seconds = Math.round((performance.now() - r.t0) / 100) / 10;
    const samples = r.samples;
    const poor = samples.filter(s => s.poorSignal > 0).length;
    const rec = Object.assign({}, r.meta, {
      duration_seconds: seconds,
      sample_count: samples.length,
      avg_attention: avg(samples, 'attention'),
      avg_meditation: avg(samples, 'meditation'),
      source: SIMULATE ? 'simulator' : 'headset',
      samples
    });
    lastResult = { rec, saved: false };

    show('resultBox', true);
    $('resultTitle').textContent = 'Recording finished';
    let summary = samples.length + ' rows over ' + fmtSec(seconds) + '. ';
    if (warning) summary += warning + ' ';
    if (poor) summary += poor + ' row(s) had poor signal. ';
    $('resultSummary').textContent = summary;

    if (!samples.length) {
      $('resultSummary').textContent = summary + 'No data was received, so nothing was saved.';
      show('resultRetryBtn', false);
      return;
    }
    await saveResult();
  }

  async function saveResult() {
    if (!lastResult || lastResult.saved) return;
    show('resultRetryBtn', false);
    $('resultTitle').textContent = 'Saving…';
    try {
      await store.insert(lastResult.rec);
      lastResult.saved = true;
      $('resultTitle').textContent = store.kind === 'cloud' ? 'Saved to your account' : 'Saved in this browser';
      loadHistory();
    } catch (err) {
      $('resultTitle').textContent = 'Not saved yet';
      $('resultSummary').textContent += ' Save failed: ' + errText(err) + ' — download the CSV so you don\'t lose it.';
      show('resultRetryBtn', true);
    }
  }
  $('resultRetryBtn').onclick = saveResult;
  $('resultCsvBtn').onclick = () => {
    if (!lastResult) return;
    const r = lastResult.rec;
    EEGCsv.download(EEGCsv.safeFileName(r.label || r.subject_name) + '.csv', EEGCsv.toCsv([r]));
  };

  window.addEventListener('beforeunload', e => {
    if (recording || (lastResult && !lastResult.saved && lastResult.rec.samples.length)) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  /* ====================== history ====================== */
  let historyLoading = false;
  async function loadHistory() {
    if (historyLoading || !store) return;
    historyLoading = true;
    setMsg('historyMsg', 'Loading…');
    try {
      allRows = await store.list();
      const ids = new Set(allRows.map(r => r.id));
      [...selected].forEach(id => { if (!ids.has(id)) selected.delete(id); });
      renderHistory();
      setMsg('historyMsg', '');
    } catch (err) {
      setMsg('historyMsg', 'Could not load recordings: ' + errText(err), 'error');
    } finally {
      historyLoading = false;
    }
  }

  let allRows = [];
  const selected = new Set();

  /* Rows that match the search box, in the chosen order. */
  function visibleRows() {
    const q = $('searchInput').value.trim().toLowerCase();
    const rows = !q ? allRows.slice() : allRows.filter(r =>
      [r.subject_name, r.label, r.notes, r.handedness, r.source, fmtDate(r.created_at)]
        .some(v => v && String(v).toLowerCase().includes(q)));
    const num = v => (v === null || v === undefined ? -1 : +v);
    const sorts = {
      new: (a, b) => b.created_at.localeCompare(a.created_at),
      old: (a, b) => a.created_at.localeCompare(b.created_at),
      name: (a, b) => (a.subject_name || '').localeCompare(b.subject_name || '', undefined, { sensitivity: 'base' }) || b.created_at.localeCompare(a.created_at),
      att: (a, b) => num(b.avg_attention) - num(a.avg_attention),
      med: (a, b) => num(b.avg_meditation) - num(a.avg_meditation)
    };
    return rows.sort(sorts[$('sortSelect').value] || sorts.new);
  }

  function renderHistory() {
    const rows = visibleRows();
    const body = $('historyBody');
    body.innerHTML = '';
    show('historyEmpty', !allRows.length);
    show('noMatches', allRows.length > 0 && !rows.length);
    const n = allRows.length;
    $('historyCount').textContent = n ? (rows.length === n ? n + ' recording' + (n === 1 ? '' : 's') : rows.length + ' of ' + n + ' shown') : '';

    rows.forEach(r => {
      const tr = document.createElement('tr');
      if (selected.has(r.id)) tr.classList.add('selected');

      const tdCheck = document.createElement('td');
      tdCheck.className = 'check';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = selected.has(r.id);
      cb.setAttribute('aria-label', 'Select recording of ' + (r.subject_name || 'unknown'));
      cb.onchange = () => {
        if (cb.checked) selected.add(r.id); else selected.delete(r.id);
        tr.classList.toggle('selected', cb.checked);
        updateSelectionUI();
      };
      tdCheck.appendChild(cb);
      tr.appendChild(tdCheck);

      tr.appendChild(td(fmtDate(r.created_at), 'muted'));
      tr.appendChild(td(r.subject_name || '—', 'person'));

      const tdLabel = td(r.label || '');
      if (r.source === 'simulator') tdLabel.appendChild(tag('simulator', 'sim'));
      if (r.source === 'import') tdLabel.appendChild(tag('imported', 'import'));
      tr.appendChild(tdLabel);

      const tdHand = document.createElement('td');
      if (r.handedness) {
        const h = document.createElement('span');
        h.className = 'hand';
        h.title = r.handedness + '-handed';
        h.textContent = r.handedness[0].toUpperCase();
        tdHand.appendChild(h);
      } else tdHand.textContent = '—';
      tr.appendChild(tdHand);

      tr.appendChild(td(fmtSec(r.duration_seconds), 'num'));
      tr.appendChild(scoreCell(r.avg_attention, 'att'));
      tr.appendChild(scoreCell(r.avg_meditation, 'med'));

      const act = document.createElement('td');
      act.className = 'actions';
      act.append(
        button('View', () => openViewer(r.id), '', 'i-eye'),
        button('CSV', () => downloadOne(r.id), '', 'i-download'),
        button('', () => deleteOne(r), 'danger icon-only', 'i-trash', 'Delete')
      );
      tr.appendChild(act);
      body.appendChild(tr);
    });
    updateSelectionUI();
  }

  function td(text, cls) {
    const el = document.createElement('td');
    el.textContent = text;
    if (cls) el.className = cls;
    return el;
  }
  function tag(text, cls) {
    const el = document.createElement('span');
    el.className = 'tag ' + cls;
    el.textContent = text;
    return el;
  }
  function scoreCell(v, cls) {
    const el = document.createElement('td');
    el.className = 'num';
    if (v === null || v === undefined) { el.textContent = '—'; return el; }
    const s = document.createElement('span');
    s.className = 'score ' + cls;
    s.textContent = v;
    el.appendChild(s);
    return el;
  }
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'ic');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#' + name);
    svg.appendChild(use);
    return svg;
  }
  function button(text, fn, cls, iconName, title) {
    const b = document.createElement('button');
    b.className = 'btn ghost small' + (cls ? ' ' + cls : '');
    if (iconName) b.appendChild(icon(iconName));
    if (text) b.appendChild(document.createTextNode(text));
    if (title) { b.title = title; b.setAttribute('aria-label', title); }
    b.onclick = fn;
    return b;
  }

  function updateSelectionUI() {
    const shown = visibleRows();
    const shownSelected = shown.filter(r => selected.has(r.id)).length;
    const all = $('selectAll');
    all.checked = shown.length > 0 && shownSelected === shown.length;
    all.indeterminate = shownSelected > 0 && shownSelected < shown.length;
    const btn = $('dlSelectedBtn');
    btn.disabled = selected.size === 0;
    btn.lastChild.textContent = selected.size ? 'Download selected (' + selected.size + ')' : 'Download selected';
    $('dlAllBtn').disabled = allRows.length === 0;
  }

  $('selectAll').onchange = e => {
    visibleRows().forEach(r => { if (e.target.checked) selected.add(r.id); else selected.delete(r.id); });
    renderHistory();
  };
  $('searchInput').oninput = renderHistory;
  $('sortSelect').onchange = renderHistory;
  $('refreshBtn').onclick = loadHistory;

  /* ---- bulk download: one CSV with every chosen recording ---- */
  async function downloadMany(rows, nameHint) {
    if (!rows.length) return;
    const btns = [$('dlSelectedBtn'), $('dlAllBtn')];
    btns.forEach(b => { b.disabled = true; });
    try {
      setMsg('historyMsg', 'Preparing ' + rows.length + ' recording(s)…');
      const recs = await store.getMany(rows.map(r => r.id), (done, total) =>
        setMsg('historyMsg', 'Preparing… ' + done + ' / ' + total));
      const day = new Date().toISOString().slice(0, 10);
      EEGCsv.download(EEGCsv.safeFileName('eeg-' + nameHint + '-' + day) + '.csv', EEGCsv.toCsv(recs));
      const rowsTotal = recs.reduce((a, r) => a + (r.samples || []).length, 0);
      setMsg('historyMsg', 'Downloaded ' + recs.length + ' recording(s), ' + rowsTotal + ' rows, as one CSV file.', 'ok');
    } catch (err) {
      setMsg('historyMsg', 'Download failed: ' + errText(err), 'error');
    } finally {
      btns.forEach(b => { b.disabled = false; });
      updateSelectionUI();
    }
  }
  $('dlSelectedBtn').onclick = () => {
    // keep the on-screen order for the chosen recordings
    const order = visibleRows().filter(r => selected.has(r.id));
    const hidden = allRows.filter(r => selected.has(r.id) && !order.includes(r));
    downloadMany(order.concat(hidden), 'selected');
  };
  $('dlAllBtn').onclick = () => downloadMany(allRows.slice(), 'all');

  async function downloadOne(id) {
    try {
      const r = await store.get(id);
      EEGCsv.download(EEGCsv.safeFileName(r.label || r.subject_name) + '.csv', EEGCsv.toCsv([r]));
    } catch (err) {
      setMsg('historyMsg', 'Download failed: ' + errText(err), 'error');
    }
  }

  async function deleteOne(r) {
    if (!confirm('Delete the recording of "' + (r.subject_name || 'unknown') + '" from ' + fmtDate(r.created_at) + '?\n\nThis cannot be undone.')) return;
    try {
      await store.remove(r.id);
      if (viewing === r.id) show('viewer', false);
      loadHistory();
    } catch (err) {
      setMsg('historyMsg', 'Delete failed: ' + errText(err), 'error');
    }
  }

  /* ---- viewer ---- */
  let viewing = null;
  let viewingRec = null;

  async function openViewer(id) {
    try {
      setMsg('historyMsg', 'Opening…');
      const r = await store.get(id);
      setMsg('historyMsg', '');
      viewing = id;
      viewingRec = r;
      show('viewer', true);
      $('viewerTitle').textContent = (r.subject_name || 'Unknown') + (r.label ? ' — ' + r.label : '');
      $('viewerMeta').textContent = [
        fmtDate(r.created_at),
        fmtSec(r.duration_seconds),
        (r.samples || []).length + ' rows',
        r.handedness ? r.handedness + '-handed' : null,
        r.notes || null
      ].filter(Boolean).join(' · ');
      drawViewer(r.samples || []);
      $('viewer').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      setMsg('historyMsg', 'Could not open recording: ' + errText(err), 'error');
    }
  }

  function drawViewer(samples) {
    [viewChart, viewBandChart, viewBandsTime].forEach(c => c && c.destroy());
    const labels = samples.map(s => (+s.time).toFixed(1));
    viewChart = new Chart($('viewChart'), {
      type: 'line',
      data: {
        labels,
        datasets: [
          lineDataset('Attention', samples.map(s => s.attention), ATT_COLOR),
          lineDataset('Meditation', samples.map(s => s.meditation), MED_COLOR)
        ]
      },
      options: baseOptions({ scales: { y: { min: 0, max: 100 }, x: { grid: { display: false }, title: { display: true, text: 'seconds' }, ticks: { maxTicksLimit: 10 } } } })
    });
    viewBandChart = new Chart($('viewBandChart'), {
      type: 'bar',
      data: { labels: BAND_LABELS, datasets: [{ label: 'Average power', data: BANDS.map(b => Math.max(1, avg(samples, b) || 0)), backgroundColor: BAND_COLORS, borderRadius: 8, borderSkipped: false, maxBarThickness: 38 }] },
      options: baseOptions({ plugins: { legend: { display: false } }, scales: { y: { type: 'logarithmic', min: 100 } } })
    });
    viewBandsTime = new Chart($('viewBandsTime'), {
      type: 'line',
      data: {
        labels,
        datasets: BANDS.map((b, i) => ({
          label: BAND_LABELS[i], data: samples.map(s => Math.max(1, s[b])),
          borderColor: BAND_COLORS[i], backgroundColor: BAND_COLORS[i], pointRadius: 0, borderWidth: 1.75, tension: 0.3
        }))
      },
      options: baseOptions({ scales: { y: { type: 'logarithmic', min: 100 }, x: { grid: { display: false }, title: { display: true, text: 'seconds' }, ticks: { maxTicksLimit: 10 } } } })
    });
  }

  $('viewerCloseBtn').onclick = () => { show('viewer', false); viewing = null; };
  $('viewerCsvBtn').onclick = () => {
    if (!viewingRec) return;
    EEGCsv.download(EEGCsv.safeFileName(viewingRec.label || viewingRec.subject_name) + '.csv', EEGCsv.toCsv([viewingRec]));
  };

  /* ---- import ---- */
  $('importInput').onchange = async e => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    let added = 0;
    const problems = [];
    for (const f of files) {
      try {
        const base = f.name.replace(/\.csv$/i, '');
        const recs = EEGCsv.parseCsv(await f.text());
        for (let i = 0; i < recs.length; i++) {
          const r = recs[i];
          // Names in old files are sometimes junk (e.g. a pasted command line); fall back to the file name.
          const nameOk = r.subject_name && r.subject_name.length <= 60 && !/[\\/:]/.test(r.subject_name);
          const s = r.samples;
          await store.insert({
            subject_name: nameOk ? r.subject_name : base,
            handedness: r.handedness,
            label: recs.length > 1 ? base + ' #' + (i + 1) : base,
            notes: 'Imported from ' + f.name,
            duration_seconds: s.length ? Math.round(s[s.length - 1].time * 10) / 10 : 0,
            sample_count: s.length,
            avg_attention: avg(s, 'attention'),
            avg_meditation: avg(s, 'meditation'),
            source: 'import',
            samples: s
          });
          added++;
        }
      } catch (err) {
        problems.push(f.name + ': ' + errText(err));
      }
    }
    setMsg('historyMsg',
      'Imported ' + added + ' recording(s).' + (problems.length ? ' Problems — ' + problems.join('; ') : ''),
      problems.length ? 'error' : 'ok');
    loadHistory();
  };

  start();
})();
