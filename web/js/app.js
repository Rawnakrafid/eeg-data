(function () {
  'use strict';

  const { BANDS, BlinkDetector, MindWaveSerial, SimulatedMindWave } = window.ThinkGear;
  const $ = id => document.getElementById(id);
  const SIMULATE = new URLSearchParams(location.search).has('simulate');
  const LIVE_POINTS = 120;
  const BAND_LABELS = ['Delta', 'Theta', 'Low α', 'High α', 'Low β', 'High β', 'Low γ', 'High γ'];
  const BAND_COLORS = ['#4e79a7', '#59a14f', '#76b7b2', '#2f8f83', '#edc948', '#f28e2b', '#e15759', '#b07aa1'];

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
    showScreen('appView');
    initCharts();
    loadHistory();
  }

  function resetForSignOut() {
    if (recording) stopRecording(false);
    $('historyBody').innerHTML = '';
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
      plugins: { legend: { labels: { boxWidth: 12, usePointStyle: true } } }
    }, extra || {});
  }

  function initCharts() {
    if (liveChart || !window.Chart) return;
    Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
    Chart.defaults.color = '#5b6472';

    liveChart = new Chart($('liveChart'), {
      type: 'line',
      data: {
        labels: [],
        datasets: [
          { label: 'Attention', data: [], borderColor: '#2563eb', backgroundColor: '#2563eb', pointRadius: 0, tension: 0.25, borderWidth: 2 },
          { label: 'Meditation', data: [], borderColor: '#0d9488', backgroundColor: '#0d9488', pointRadius: 0, tension: 0.25, borderWidth: 2 }
        ]
      },
      options: baseOptions({ scales: { y: { min: 0, max: 100 }, x: { ticks: { maxTicksLimit: 8 } } } })
    });

    bandChart = new Chart($('bandChart'), {
      type: 'bar',
      data: { labels: BAND_LABELS, datasets: [{ label: 'Power', data: BANDS.map(() => 0), backgroundColor: BAND_COLORS, borderRadius: 4 }] },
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
    ctx.strokeStyle = '#e2e6ec';
    ctx.beginPath(); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
    ctx.strokeStyle = '#6d28d9';
    ctx.lineWidth = 1.25;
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
      $('resultTitle').textContent = store.kind === 'cloud' ? 'Saved to your account ✓' : 'Saved in this browser ✓';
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
      const rows = await store.list();
      renderHistory(rows);
      setMsg('historyMsg', '');
    } catch (err) {
      setMsg('historyMsg', 'Could not load recordings: ' + errText(err), 'error');
    } finally {
      historyLoading = false;
    }
  }

  function renderHistory(rows) {
    const body = $('historyBody');
    body.innerHTML = '';
    show('historyEmpty', !rows.length);
    rows.forEach(r => {
      const tr = document.createElement('tr');
      const cells = [
        fmtDate(r.created_at),
        r.subject_name || '—',
        (r.label || '') + (r.source === 'simulator' ? ' (simulator)' : r.source === 'import' ? ' (imported)' : ''),
        r.handedness ? r.handedness[0].toUpperCase() : '—',
        fmtSec(r.duration_seconds),
        r.avg_attention ?? '—',
        r.avg_meditation ?? '—'
      ];
      cells.forEach((v, i) => {
        const td = document.createElement('td');
        td.textContent = v;
        if (i >= 4) td.className = 'num';
        tr.appendChild(td);
      });
      const act = document.createElement('td');
      act.className = 'actions';
      act.append(
        button('View', () => openViewer(r.id)),
        button('CSV', () => downloadOne(r.id)),
        button('Delete', () => deleteOne(r), 'danger')
      );
      tr.appendChild(act);
      body.appendChild(tr);
    });
  }

  function button(text, fn, cls) {
    const b = document.createElement('button');
    b.className = 'btn ghost small' + (cls ? ' ' + cls : '');
    b.textContent = text;
    b.onclick = fn;
    return b;
  }

  $('refreshBtn').onclick = loadHistory;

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
          { label: 'Attention', data: samples.map(s => s.attention), borderColor: '#2563eb', backgroundColor: '#2563eb', pointRadius: 0, tension: 0.25, borderWidth: 2 },
          { label: 'Meditation', data: samples.map(s => s.meditation), borderColor: '#0d9488', backgroundColor: '#0d9488', pointRadius: 0, tension: 0.25, borderWidth: 2 }
        ]
      },
      options: baseOptions({ scales: { y: { min: 0, max: 100 }, x: { title: { display: true, text: 'seconds' }, ticks: { maxTicksLimit: 10 } } } })
    });
    viewBandChart = new Chart($('viewBandChart'), {
      type: 'bar',
      data: { labels: BAND_LABELS, datasets: [{ label: 'Average power', data: BANDS.map(b => Math.max(1, avg(samples, b) || 0)), backgroundColor: BAND_COLORS, borderRadius: 4 }] },
      options: baseOptions({ plugins: { legend: { display: false } }, scales: { y: { type: 'logarithmic', min: 100 } } })
    });
    viewBandsTime = new Chart($('viewBandsTime'), {
      type: 'line',
      data: {
        labels,
        datasets: BANDS.map((b, i) => ({
          label: BAND_LABELS[i], data: samples.map(s => Math.max(1, s[b])),
          borderColor: BAND_COLORS[i], backgroundColor: BAND_COLORS[i], pointRadius: 0, borderWidth: 1.5
        }))
      },
      options: baseOptions({ scales: { y: { type: 'logarithmic', min: 100 }, x: { title: { display: true, text: 'seconds' }, ticks: { maxTicksLimit: 10 } } } })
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
