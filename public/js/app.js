// public/js/app.js — SCALP.PRO v2 frontend

// ── Audio ─────────────────────────────────────────────────
let audioCtx = null;
function beep(type) {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.connect(g); g.connect(audioCtx.destination);
    if (type === 'LONG') {
      o.frequency.setValueAtTime(480, audioCtx.currentTime);
      o.frequency.linearRampToValueAtTime(640, audioCtx.currentTime + .12);
    } else {
      o.frequency.setValueAtTime(440, audioCtx.currentTime);
      o.frequency.linearRampToValueAtTime(280, audioCtx.currentTime + .12);
    }
    g.gain.setValueAtTime(.12, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(.001, audioCtx.currentTime + .4);
    o.start(); o.stop(audioCtx.currentTime + .4);
  } catch(e) {}
}

// ── Toast ─────────────────────────────────────────────────
let toastTimer;
function showToast(signal, price, pair) {
  const t = document.getElementById('toast');
  const arrow = signal === 'LONG' ? '▲' : '▼';
  t.textContent = `${arrow} SEÑAL ${signal} — ${pair} @ $${fp(price)}`;
  t.className = `toast show ${signal}`;
  beep(signal);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast'; }, 6000);
}

// ── Format helpers ────────────────────────────────────────
function fp(n) {
  if (n == null) return '—';
  if (n >= 10000) return n.toLocaleString('es-AR', { maximumFractionDigits: 1 });
  if (n >= 100)   return n.toFixed(2);
  if (n >= 1)     return n.toFixed(4);
  return n.toFixed(6);
}
function ft(ts) {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
}

// ── State ─────────────────────────────────────────────────
let currentPair = 'BTCUSDT';
let activeTF    = '5m';
let lastSignal  = null;
let lastData    = null;
let ws          = null;
let charts      = { price: null, rsi: null, macd: null };

// ── Chart config ──────────────────────────────────────────
const cBase = {
  responsive: true, maintainAspectRatio: true, animation: { duration: 250 },
  plugins: {
    legend: { display: false },
    tooltip: {
      backgroundColor: '#0d0d18', borderColor: '#16162a', borderWidth: 1,
      titleColor: '#4a4a6a', bodyColor: '#d8d8ee',
      titleFont: { family: 'IBM Plex Mono', size: 9 },
      bodyFont:  { family: 'IBM Plex Mono', size: 10 },
    }
  },
  scales: {
    x: { ticks: { color: '#4a4a6a', font: { family: 'IBM Plex Mono', size: 8 }, maxTicksLimit: 8 }, grid: { color: '#16162a' } },
    y: { position: 'right', ticks: { color: '#4a4a6a', font: { family: 'IBM Plex Mono', size: 8 }, maxTicksLimit: 5 }, grid: { color: '#16162a' } }
  }
};

function destroyCharts() {
  Object.values(charts).forEach(c => { try { c && c.destroy(); } catch(e){} });
  charts = { price: null, rsi: null, macd: null };
}

// ── Pad array to length with null ────────────────────────
const pad = (arr, len) => {
  if (!arr) return Array(len).fill(null);
  const d = len - arr.length;
  return d > 0 ? [...Array(d).fill(null), ...arr] : arr.slice(-len);
};

// ── Render charts for active TF ───────────────────────────
function renderCharts(data) {
  if (!data) return;
  destroyCharts();

  const tfData = data.timeframes[activeTF];
  if (!tfData) return;

  const cd    = tfData.chartData;
  const N     = cd.labels.length;
  const lbls  = cd.labels;

  const closes  = cd.closes;
  const ema9    = pad(cd.ema9,  N);
  const ema21   = pad(cd.ema21, N);
  const bbU     = pad(cd.bbUpper, N);
  const bbL     = pad(cd.bbLower, N);
  const rsiArr  = pad(cd.rsi,    N);
  const mHist   = pad(cd.macdHist, N);
  const mLine   = pad(cd.macdLine, N);
  const mSig    = pad(cd.macdSig,  N);

  // Price chart
  charts.price = new Chart(document.getElementById('priceChart'), {
    type: 'line',
    data: {
      labels: lbls,
      datasets: [
        { label:'Precio', data:closes, borderColor:'#e8e8f8', borderWidth:1.5, pointRadius:0, tension:.1, order:1 },
        { label:'EMA9',   data:ema9,   borderColor:'#00e57a', borderWidth:1,   pointRadius:0, tension:.2, order:2 },
        { label:'EMA21',  data:ema21,  borderColor:'#9d7fff', borderWidth:1,   pointRadius:0, tension:.2, order:3 },
        { label:'BB Up',  data:bbU,    borderColor:'rgba(245,196,0,.5)', borderWidth:1, pointRadius:0, tension:.2, borderDash:[4,4], order:4 },
        { label:'BB Lo',  data:bbL,    borderColor:'rgba(245,196,0,.5)', borderWidth:1, pointRadius:0, tension:.2, borderDash:[4,4], fill:'-1', backgroundColor:'rgba(245,196,0,.025)', order:5 },
      ]
    },
    options: { ...cBase, aspectRatio: 3.2 }
  });

  // RSI
  const rsiColor = tfData.rsi < 35 ? '#00e57a' : tfData.rsi > 65 ? '#ff3d5a' : '#f5c400';
  charts.rsi = new Chart(document.getElementById('rsiChart'), {
    type: 'line',
    data: {
      labels: lbls,
      datasets: [{ label:'RSI', data:rsiArr, borderColor:rsiColor, borderWidth:1.4, pointRadius:0, tension:.2 }]
    },
    options: { ...cBase, aspectRatio: 2.4,
      scales: { ...cBase.scales, y: { ...cBase.scales.y, min:0, max:100,
        ticks: { ...cBase.scales.y.ticks, callback: v => [30,50,70].includes(v) ? v : '' }
      }}
    }
  });

  // MACD
  const hColors = mHist.map(v => v == null ? 'transparent' : v >= 0 ? 'rgba(0,229,122,.7)' : 'rgba(255,61,90,.7)');
  charts.macd = new Chart(document.getElementById('macdChart'), {
    type: 'bar',
    data: {
      labels: lbls,
      datasets: [
        { label:'Hist',   data:mHist,  backgroundColor:hColors, borderWidth:0 },
        { label:'MACD',   data:mLine,  borderColor:'#00e57a', borderWidth:1.2, pointRadius:0, type:'line', tension:.2 },
        { label:'Signal', data:mSig,   borderColor:'#ff3d5a', borderWidth:1.2, pointRadius:0, type:'line', tension:.2 },
      ]
    },
    options: { ...cBase, aspectRatio: 2.4 }
  });

  // Update TF labels
  const tfLabel = activeTF.toUpperCase();
  document.getElementById('chartTFLabel').textContent = tfLabel;
  document.getElementById('rsiTFLabel').textContent   = tfLabel;
  document.getElementById('macdTFLabel').textContent  = tfLabel;

  // Chart badges
  const rsiCls  = tfData.rsi < 35 ? 'bull' : tfData.rsi > 65 ? 'bear' : 'flat';
  const macdCls = tfData.macdCrossedBull ? 'cross' : tfData.macdCrossedBear ? 'cross' : tfData.macdBias === 'BULL' ? 'bull' : 'bear';
  setBadge('rsiBadge',  rsiCls,  tfData.rsi.toFixed(1));
  setBadge('macdBadge', macdCls, tfData.macdCrossedBull ? '↑ CRUCE' : tfData.macdCrossedBear ? '↓ CRUCE' : tfData.macdBias === 'BULL' ? 'ALCISTA' : 'BAJISTA');
}

function setBadge(id, cls, txt) {
  const el = document.getElementById(id);
  el.textContent = txt; el.className = 'cbadge ' + cls;
}

// ── Render full analysis ──────────────────────────────────
function renderAnalysis(data) {
  if (!data) return;
  lastData = data;

  const { symbol, ticker, mtf, timeframes, history } = data;

  // Price
  const hero = document.getElementById('priceHero');
  const prev = parseFloat(hero.dataset.p || 0);
  hero.textContent = '$' + fp(ticker.price);
  hero.dataset.p   = ticker.price;
  hero.className   = 'price-hero' + (ticker.price > prev && prev > 0 ? ' up' : ticker.price < prev && prev > 0 ? ' down' : '');
  setTimeout(() => { hero.className = 'price-hero'; }, 500);

  const chg = document.getElementById('priceChg');
  chg.textContent = `${ticker.changePct >= 0 ? '▲ +' : '▼ '}${ticker.changePct.toFixed(2)}% · 24h`;
  chg.className   = 'price-chg ' + (ticker.changePct >= 0 ? 'up' : 'down');

  document.getElementById('ph').textContent   = '$' + fp(ticker.high);
  document.getElementById('pl').textContent   = '$' + fp(ticker.low);
  document.getElementById('pv').textContent   = (ticker.volume / 1e6).toFixed(1) + 'M';
  document.getElementById('patr').textContent = timeframes['15m']?.atr ? fp(timeframes['15m'].atr) : '—';

  // Signal
  const { signal, direction, confidence, checks, reasons, stopLoss, takeProfit, pivots } = mtf;

  const signalHero = document.getElementById('signalHero');
  const signalTxts = {
    LONG:     '▲ LONG — ENTRÁ',
    SHORT:    '▼ SHORT — ENTRÁ',
    WAIT:     '◈ ESPERÁ',
    NO_TRADE: '— SIN OPERACIÓN',
  };
  signalHero.textContent = signalTxts[signal] || signal;
  signalHero.className   = 'signal-hero ' + signal;

  const subTxts = {
    LONG:     `Señal de compra · ${confidence}% confianza`,
    SHORT:    `Señal de venta · ${confidence}% confianza`,
    WAIT:     'Tendencia confirmada pero esperá la entrada en 5M',
    NO_TRADE: 'No hay condiciones favorables ahora',
  };
  document.getElementById('signalSub').textContent = subTxts[signal] || '';

  // Card border
  const card = document.getElementById('signalCard');
  card.className = 'card signal-card ' + (signal === 'LONG' || signal === 'SHORT' ? signal : signal === 'WAIT' ? 'WAIT' : '');

  // Steps
  renderStep('step1', 's1icon', 's1detail', checks.step1, checks.step1 !== null,
    direction ? `EMA cross: ${direction === 'LONG' ? 'ALCISTA ▲' : 'BAJISTA ▼'}` : 'Sin tendencia clara');
  renderStep('step2', 's2icon', 's2detail', checks.step2, checks.step1 === true,
    checks.step2 ? 'MACD + RSI alineados ✓' : checks.step1 ? 'Indicadores 15M en contra' : '—');
  renderStep('step3', 's3icon', 's3detail', checks.step3, checks.step2 === true,
    checks.step3 ? `Score 5M: ${mtf.score5m}/5 ✓` : checks.step2 ? `Score 5M: ${mtf.score5m || 0}/5 — insuficiente` : '—');

  // SL/TP
  const sltpBox = document.getElementById('sltpBox');
  if ((signal === 'LONG' || signal === 'SHORT') && stopLoss && takeProfit) {
    sltpBox.style.display = 'grid';
    document.getElementById('slVal').textContent = '$' + fp(stopLoss);
    document.getElementById('tpVal').textContent = '$' + fp(takeProfit);
  } else {
    sltpBox.style.display = 'none';
  }

  // Confidence
  document.getElementById('confPct').textContent  = confidence + '%';
  const fill = document.getElementById('confFill');
  fill.style.width      = confidence + '%';
  fill.style.background = signal === 'LONG' ? 'var(--green)' : signal === 'SHORT' ? 'var(--red)' : signal === 'WAIT' ? 'var(--yellow)' : 'var(--muted)';

  // Reasons
  document.getElementById('reasons').innerHTML = reasons
    .map(r => `<div>${r}</div>`).join('');

  // TF table
  renderTFTable(timeframes);

  // Pivot points
  if (pivots) {
    document.getElementById('pR2').textContent = '$' + fp(pivots.R2);
    document.getElementById('pR1').textContent = '$' + fp(pivots.R1);
    document.getElementById('pPP').textContent = '$' + fp(pivots.PP);
    document.getElementById('pS1').textContent = '$' + fp(pivots.S1);
    document.getElementById('pS2').textContent = '$' + fp(pivots.S2);
  }

  // History
  renderHistory(history || []);

  // Alert for new actionable signal
  if ((signal === 'LONG' || signal === 'SHORT') && signal !== lastSignal) {
    if (window._showAlert) _showAlert(signal, ticker.price, symbol, mtf.stopLoss, mtf.takeProfit, mtf.confidence);
    else showToast(signal, ticker.price, symbol);
  }
  lastSignal = signal;

  // Charts
  renderCharts(data);
}

function renderStep(stepId, iconId, detailId, passed, active, detail) {
  const el   = document.getElementById(stepId);
  const icon = document.getElementById(iconId);
  const det  = document.getElementById(detailId);

  if (!active) {
    el.className   = 'step pending';
    icon.textContent = '○';
  } else if (passed) {
    el.className   = 'step pass';
    icon.textContent = '✓';
  } else if (passed === false) {
    el.className   = 'step fail';
    icon.textContent = '✗';
  } else {
    el.className   = 'step pending';
    icon.textContent = '○';
  }
  det.textContent = detail;
}

function renderTFTable(tfs) {
  const rows = { '1h': 't1h', '15m': 't15m', '5m': 't5m' };
  for (const [tf, prefix] of Object.entries(rows)) {
    const d = tfs[tf];
    if (!d) continue;

    const emaCls  = d.emaTrend === 'BULL' ? 'bull' : d.emaTrend === 'BEAR' ? 'bear' : 'flat';
    const rsiCls  = d.rsi < 35 ? 'bull' : d.rsi > 65 ? 'bear' : 'flat';
    const macdCls = (d.macdCrossedBull || d.macdCrossedBear) ? 'cross' : d.macdBias === 'BULL' ? 'bull' : 'bear';
    const bbCls   = d.bbPos === 'AT_LOWER' ? 'bull' : d.bbPos === 'AT_UPPER' ? 'bear' : 'flat';

    setTFCell(`${prefix}-ema`,  emaCls,  d.emaTrend === 'BULL' ? '▲' : d.emaTrend === 'BEAR' ? '▼' : '—');
    setTFCell(`${prefix}-rsi`,  rsiCls,  d.rsi.toFixed(0));
    setTFCell(`${prefix}-macd`, macdCls, d.macdCrossedBull ? '↑X' : d.macdCrossedBear ? '↓X' : d.macdBias === 'BULL' ? '+' : '−');
    setTFCell(`${prefix}-bb`,   bbCls,   d.bbPos === 'AT_LOWER' ? 'LOW' : d.bbPos === 'AT_UPPER' ? 'UP' : 'MID');
  }
}

function setTFCell(id, cls, txt) {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = txt; el.className = 'tf-cell ' + cls;
}

function renderHistory(history) {
  const list = document.getElementById('histList');
  if (!history.length) { list.innerHTML = '<div class="hist-empty">Sin historial</div>'; return; }
  list.innerHTML = [...history].reverse().slice(0, 40).map(h => `
    <div class="hist-item">
      <span class="hist-time">${ft(h.ts)}</span>
      <span class="hist-sig ${h.signal}">${h.signal}</span>
      <span class="hist-price">$${fp(h.price)}</span>
      <span class="hist-conf">${h.confidence}%</span>
    </div>
  `).join('');
}

// ── TF pill switching ─────────────────────────────────────
document.querySelectorAll('.tf-pill').forEach(pill => {
  pill.addEventListener('click', () => {
    document.querySelectorAll('.tf-pill').forEach(p => p.classList.remove('active'));
    pill.classList.add('active');
    activeTF = pill.dataset.tf;
    renderCharts(lastData);
  });
});

// ── Pair selector ─────────────────────────────────────────
document.getElementById('pairSelect').addEventListener('change', e => {
  currentPair = e.target.value;
  lastSignal  = null;
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'subscribe', symbol: currentPair }));
  loadAnalysis();
});

// ── REST load ─────────────────────────────────────────────
async function loadAnalysis() {
  const btn = document.getElementById('refreshBtn');
  const err = document.getElementById('errBanner');
  btn.disabled = true; btn.textContent = '⟳ CARGANDO...';
  err.style.display = 'none';
  try {
    const res = await fetch(`/api/analyze/${currentPair}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data.error) throw new Error(data.error);
    renderAnalysis(data);
  } catch(e) {
    err.textContent = '⚠ ' + e.message; err.style.display = 'block';
  } finally {
    btn.disabled = false; btn.textContent = '↻ ANALIZAR';
  }
}

// ── WebSocket ─────────────────────────────────────────────
function connectWS() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}`);

  ws.onopen = () => {
    setWS('on');
    ws.send(JSON.stringify({ type: 'subscribe', symbol: currentPair }));
  };

  ws.onmessage = e => {
    const msg = JSON.parse(e.data);

    if (msg.type === 'tick') {
      const hero = document.getElementById('priceHero');
      const prev = parseFloat(hero.dataset.p || 0);
      if (prev > 0) {
        hero.className = 'price-hero ' + (msg.price > prev ? 'up' : msg.price < prev ? 'down' : '');
        setTimeout(() => { hero.className = 'price-hero'; }, 300);
      }
      hero.textContent = '$' + fp(msg.price);
      hero.dataset.p   = msg.price;

      const chg = document.getElementById('priceChg');
      chg.textContent = `${msg.changePct >= 0 ? '▲ +' : '▼ '}${msg.changePct.toFixed(2)}% · 24h`;
      chg.className   = 'price-chg ' + (msg.changePct >= 0 ? 'up' : 'down');
    }

    if (msg.type === 'analysis') {
      renderAnalysis(msg);
    }
  };

  ws.onclose = () => { setWS('off'); setTimeout(connectWS, 3000); };
  ws.onerror = ()  => { setWS('err'); };
}

function setWS(state) {
  const dot = document.querySelector('.ws-dot');
  const lbl = document.querySelector('.ws-lbl');
  dot.className = 'ws-dot' + (state === 'on' ? ' on' : state === 'err' ? ' err' : '');
  lbl.className = 'ws-lbl' + (state === 'on' ? ' on' : '');
  lbl.textContent = state === 'on' ? 'LIVE' : state === 'err' ? 'ERROR' : 'RECONECTANDO';
}

// ── Init ──────────────────────────────────────────────────
connectWS();
loadAnalysis();
setInterval(loadAnalysis, 5 * 60 * 1000); // full chart refresh every 5min

// ── Signal Log Panel ─────────────────────────────────────
async function loadLogPanel() {
  const container = document.getElementById('logTableBody');
  if (!container) return;
  try {
    const res = await fetch('/api/log');
    const entries = await res.json();
    if (!entries.length) {
      container.innerHTML = '<tr><td colspan="8" class="log-empty">Sin señales registradas aún</td></tr>';
      return;
    }
    container.innerHTML = entries.slice(0, 100).map(e => `
      <tr class="log-row ${e.signal}">
        <td>${e.date}</td>
        <td>${e.time}</td>
        <td class="log-pair">${e.symbol.replace('USDT','/USDT')}</td>
        <td class="log-sig ${e.signal}">${e.signal === 'LONG' ? '▲ LONG' : '▼ SHORT'}</td>
        <td>$${fp(e.price)}</td>
        <td class="bear">$${fp(e.stopLoss)}</td>
        <td class="bull">$${fp(e.takeProfit)}</td>
        <td class="log-conf">${e.confidence}%</td>
      </tr>
    `).join('');
  } catch(err) {
    container.innerHTML = '<tr><td colspan="8" class="log-empty">Error cargando log</td></tr>';
  }
}

// Toggle log panel visibility
function toggleLog() {
  const panel = document.getElementById('logPanel');
  const btn   = document.getElementById('logBtn');
  const open  = panel.style.display === 'none' || panel.style.display === '';
  panel.style.display = open ? 'block' : 'none';
  btn.textContent = open ? '✕ CERRAR LOG' : '📋 VER LOG';
  if (open) loadLogPanel();
}

// ── Override showToast to also show modal ─────────────────
const _origShowToast = showToast;
// Redefine showToast to show modal too
window._showAlert = function(signal, price, pair, stopLoss, takeProfit, confidence) {
  // Toast (small top-right)
  const t = document.getElementById('toast');
  t.textContent = `${signal === 'LONG' ? '▲' : '▼'} ${signal} — ${pair} @ $${fp(price)}`;
  t.className = `toast show ${signal}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast'; }, 8000);

  // Big modal
  const modal = document.getElementById('alertModal');
  modal.className = `alert-modal ${signal}`;
  document.getElementById('alertModalSignal').textContent = signal === 'LONG' ? '▲  LONG' : '▼  SHORT';
  document.getElementById('alertModalPair').textContent   = pair;
  document.getElementById('alertEntry').textContent = '$' + fp(price);
  document.getElementById('alertSL').textContent    = stopLoss   ? '$' + fp(stopLoss)   : '—';
  document.getElementById('alertTP').textContent    = takeProfit ? '$' + fp(takeProfit) : '—';
  document.getElementById('alertConf').textContent  = `Confianza: ${confidence}%`;
  modal.style.display = 'flex';

  beep(signal);
};

// ── Scanner Panel ─────────────────────────────────────────
const MONITOR_PAIRS = ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','ADAUSDT','XRPUSDT'];

function updateScannerPanel(scanner) {
  if (!scanner) return;
  const now = new Date();
  document.getElementById('scannerTs').textContent =
    `Último scan: ${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}:${String(now.getSeconds()).padStart(2,'0')}`;

  MONITOR_PAIRS.forEach(sym => {
    const el = document.querySelector(`.sp-item[data-sym="${sym}"]`);
    if (!el) return;
    const state = scanner[sym];
    if (!state) { el.className = 'sp-item loading'; return; }

    const sigEl   = el.querySelector('.sp-sig');
    const priceEl = el.querySelector('.sp-price');

    const sigTxt = state.signal === 'LONG' ? '▲ LONG'
      : state.signal === 'SHORT' ? '▼ SHORT'
      : state.signal === 'WAIT'  ? '◈ WAIT'
      : '— —';

    sigEl.textContent   = sigTxt;
    priceEl.textContent = '$' + fp(state.price);

    const isActive = sym === currentPair;
    el.className = `sp-item ${state.signal}${isActive ? ' active' : ''}`;
  });

  // Update active highlight when pair changes
  document.querySelectorAll('.sp-item').forEach(el => {
    if (el.dataset.sym === currentPair) el.classList.add('active');
    else el.classList.remove('active');
  });
}

// Click on scanner pair → switch to it
document.querySelectorAll('.sp-item').forEach(el => {
  el.addEventListener('click', () => {
    const sym = el.dataset.sym;
    if (sym === currentPair) return;
    document.getElementById('pairSelect').value = sym;
    currentPair = sym;
    lastSignal  = null;
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'subscribe', symbol: sym }));
    loadAnalysis();
    updateScannerPanel(window._lastScanner || {});
  });
});

// Handle scanner_update and signal_alert from WebSocket
const _origOnMessage = null;
function handleScannerMessages(msg) {
  if (msg.type === 'scanner_update') {
    window._lastScanner = msg.scanner;
    updateScannerPanel(msg.scanner);
  }

  if (msg.type === 'signal_alert') {
    const sym       = msg.symbol;
    const pair      = sym.replace('USDT', '/USDT');
    const isVisible = sym === currentPair;

    // Always fire modal + sound if signal is from a different pair
    if (!isVisible) {
      // Show alert with a "Switch" button
      showScannerAlert(sym, msg.signal, msg.price, msg.stopLoss, msg.takeProfit, msg.confidence);
    }
    // If it IS the current pair, normal renderAnalysis will handle it
  }
}

function showScannerAlert(symbol, signal, price, stopLoss, takeProfit, confidence) {
  const modal    = document.getElementById('alertModal');
  const inner    = document.getElementById('alertModalInner');
  const pair     = symbol.replace('USDT', '/USDT');

  modal.className = `alert-modal ${signal}`;
  document.getElementById('alertModalSignal').textContent = signal === 'LONG' ? '▲  LONG' : '▼  SHORT';
  document.getElementById('alertModalPair').textContent   = pair;
  document.getElementById('alertEntry').textContent = '$' + fp(price);
  document.getElementById('alertSL').textContent    = stopLoss   ? '$' + fp(stopLoss)   : '—';
  document.getElementById('alertTP').textContent    = takeProfit ? '$' + fp(takeProfit) : '—';
  document.getElementById('alertConf').textContent  = `Confianza: ${confidence}%`;
  modal.style.display = 'flex';

  // Replace close button with two options
  const existingBtn = modal.querySelector('.alert-modal-close');
  if (existingBtn) existingBtn.remove();

  const btnWrap = document.createElement('div');
  btnWrap.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:4px';

  const btnIgnore = document.createElement('button');
  btnIgnore.className = 'alert-modal-close';
  btnIgnore.style.cssText = 'background:transparent;border:1px solid var(--border2);color:var(--muted)';
  btnIgnore.textContent = 'IGNORAR';
  btnIgnore.onclick = () => { modal.style.display = 'none'; btnWrap.remove(); addCloseBtn(); };

  const btnSwitch = document.createElement('button');
  btnSwitch.className = 'alert-modal-close';
  btnSwitch.textContent = `IR A ${pair}`;
  btnSwitch.onclick = () => {
    modal.style.display = 'none';
    btnWrap.remove(); addCloseBtn();
    document.getElementById('pairSelect').value = symbol;
    currentPair = symbol;
    lastSignal  = null;
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'subscribe', symbol }));
    loadAnalysis();
    updateScannerPanel(window._lastScanner || {});
  };

  btnWrap.appendChild(btnIgnore);
  btnWrap.appendChild(btnSwitch);
  inner.appendChild(btnWrap);
  beep(signal);
}

function addCloseBtn() {
  const inner = document.getElementById('alertModalInner');
  const btn   = document.createElement('button');
  btn.className = 'alert-modal-close';
  btn.textContent = 'ENTENDIDO';
  btn.onclick = () => { document.getElementById('alertModal').style.display = 'none'; };
  inner.appendChild(btn);
}

// Patch WebSocket onmessage to intercept scanner messages
const _wsOrigConnect = connectWS;
// Override connectWS to intercept messages
function connectWS() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}`);

  ws.onopen = () => {
    setWS('on');
    ws.send(JSON.stringify({ type: 'subscribe', symbol: currentPair }));
  };

  ws.onmessage = e => {
    const msg = JSON.parse(e.data);

    // Scanner messages — handle regardless of current pair
    if (msg.type === 'scanner_update' || msg.type === 'signal_alert') {
      handleScannerMessages(msg);
      return;
    }

    if (msg.type === 'tick') {
      const hero = document.getElementById('priceHero');
      const prev = parseFloat(hero.dataset.p || 0);
      if (prev > 0) {
        hero.className = 'price-hero ' + (msg.price > prev ? 'up' : msg.price < prev ? 'down' : '');
        setTimeout(() => { hero.className = 'price-hero'; }, 300);
      }
      hero.textContent = '$' + fp(msg.price);
      hero.dataset.p   = msg.price;
      const chg = document.getElementById('priceChg');
      chg.textContent = `${msg.changePct >= 0 ? '▲ +' : '▼ '}${msg.changePct.toFixed(2)}% · 24h`;
      chg.className   = 'price-chg ' + (msg.changePct >= 0 ? 'up' : 'down');
    }

    if (msg.type === 'analysis') {
      renderAnalysis(msg);
    }
  };

  ws.onclose = () => { setWS('off'); setTimeout(connectWS, 3000); };
  ws.onerror = ()  => { setWS('err'); };
}

// ── Position Banner ───────────────────────────────────────
function updatePositionBanner(symbol, position) {
  const banner = document.getElementById('posBanner');
  if (!position || symbol !== currentPair) {
    // Check if any pair has open position to show
    if (!position) { banner.style.display = 'none'; return; }
  }
  if (symbol !== currentPair) return;

  banner.style.display = 'flex';
  banner.className = `pos-banner ${position.signal}`;
  document.getElementById('posBannerSig').textContent  = position.signal === 'LONG' ? '▲ LONG' : '▼ SHORT';
  document.getElementById('posBannerPair').textContent = symbol.replace('USDT', '/USDT');
  document.getElementById('posEntry').textContent = '$' + fp(position.entryPrice);
  document.getElementById('posSL').textContent    = '$' + fp(position.stopLoss);
  document.getElementById('posTP').textContent    = '$' + fp(position.takeProfit);
  document.getElementById('posPnl').textContent   = '—';
}

function updatePositionPnl(currentPrice) {
  const banner = document.getElementById('posBanner');
  if (banner.style.display === 'none') return;
  const entry = parseFloat(document.getElementById('posEntry').textContent.replace('$',''));
  const sig   = document.getElementById('posBannerSig').textContent;
  if (!entry || !currentPrice) return;
  const pnl = sig.includes('LONG')
    ? ((currentPrice - entry) / entry * 100)
    : ((entry - currentPrice) / entry * 100);
  const el = document.getElementById('posPnl');
  el.textContent = (pnl >= 0 ? '+' : '') + pnl.toFixed(3) + '%';
  el.className   = pnl >= 0 ? 'pos-v profit' : 'pos-v loss';
}

// ── Close toast ───────────────────────────────────────────
let closeToastTimer;
function showCloseToast(symbol, result, closePrice, pnlPct) {
  let el = document.getElementById('closeToast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'closeToast';
    document.body.appendChild(el);
  }
  const pair  = symbol.replace('USDT','/USDT');
  const emoji = result === 'TP_HIT' ? '✅' : '❌';
  const label = result === 'TP_HIT' ? 'TAKE PROFIT ALCANZADO' : 'STOP LOSS ALCANZADO';
  el.innerHTML = `<strong>${emoji} ${label}</strong><br>${pair} cerrado @ $${fp(closePrice)}<br>PnL: ${pnlPct >= 0 ? '+' : ''}${pnlPct?.toFixed(3)}% · Nueva señal habilitada`;
  el.className = `close-toast show ${result}`;

  // Sound for close
  beep(result === 'TP_HIT' ? 'LONG' : 'SHORT');
  clearTimeout(closeToastTimer);
  closeToastTimer = setTimeout(() => { el.className = `close-toast ${result}`; }, 7000);

  // Hide position banner for this pair
  if (symbol === currentPair) {
    document.getElementById('posBanner').style.display = 'none';
  }
}

// ── Update scanner panel with lock indicators ─────────────
const _origUpdateScannerPanel = updateScannerPanel;
function updateScannerPanel(scanner) {
  if (!scanner) return;
  const now = new Date();
  document.getElementById('scannerTs').textContent =
    `Último scan: ${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}:${String(now.getSeconds()).padStart(2,'0')}`;

  MONITOR_PAIRS.forEach(sym => {
    const el = document.querySelector(`.sp-item[data-sym="${sym}"]`);
    if (!el) return;
    const state = scanner[sym];
    if (!state) { el.className = 'sp-item loading'; return; }

    const sigEl   = el.querySelector('.sp-sig');
    const priceEl = el.querySelector('.sp-price');
    const hasOpen = !!state.openPosition;

    // Show signal or lock icon
    const sigTxt = hasOpen
      ? (state.openPosition.signal === 'LONG' ? '🔒 LONG' : '🔒 SHORT')
      : state.signal === 'LONG'  ? '▲ LONG'
      : state.signal === 'SHORT' ? '▼ SHORT'
      : state.signal === 'WAIT'  ? '◈ WAIT'
      : '— —';

    sigEl.textContent   = sigTxt;
    priceEl.textContent = '$' + fp(state.price);

    const cls = hasOpen
      ? (state.openPosition.signal === 'LONG' ? 'LONG' : 'SHORT')
      : state.signal;
    const isActive = sym === currentPair;
    el.className = `sp-item ${cls}${isActive ? ' active' : ''}`;
  });

  // Update open position banner for current pair
  const curState = scanner[currentPair];
  if (curState?.openPosition) {
    updatePositionBanner(currentPair, curState.openPosition);
  } else if (document.getElementById('posBanner').style.display !== 'none') {
    // Only hide if it was showing for this pair
    const sig = document.getElementById('posBannerPair').textContent;
    if (sig === currentPair.replace('USDT','/USDT')) {
      document.getElementById('posBanner').style.display = 'none';
    }
  }
}

// ── Handle position_closed message ───────────────────────
function handlePositionClosed(msg) {
  showCloseToast(msg.symbol, msg.result, msg.closePrice, msg.pnlPct);
  // Refresh log panel if open
  const panel = document.getElementById('logPanel');
  if (panel && panel.style.display !== 'none') loadLogPanel();
}

// ── Patch WS onmessage to handle new message types ───────
// This extends the connectWS already defined to also handle
// open_position and position_closed
const _prevConnectWS = connectWS;
function connectWS() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}`);

  ws.onopen = () => {
    setWS('on');
    ws.send(JSON.stringify({ type: 'subscribe', symbol: currentPair }));
  };

  ws.onmessage = e => {
    const msg = JSON.parse(e.data);

    if (msg.type === 'scanner_update' || msg.type === 'signal_alert') {
      handleScannerMessages(msg);
      return;
    }

    if (msg.type === 'open_position') {
      updatePositionBanner(msg.symbol, msg.position);
      return;
    }

    if (msg.type === 'position_closed') {
      handlePositionClosed(msg);
      return;
    }

    if (msg.type === 'tick') {
      const hero = document.getElementById('priceHero');
      const prev = parseFloat(hero.dataset.p || 0);
      const price = msg.price;
      if (prev > 0) {
        hero.className = 'price-hero ' + (price > prev ? 'up' : price < prev ? 'down' : '');
        setTimeout(() => { hero.className = 'price-hero'; }, 300);
      }
      hero.textContent = '$' + fp(price);
      hero.dataset.p   = price;
      const chg = document.getElementById('priceChg');
      chg.textContent = `${msg.changePct >= 0 ? '▲ +' : '▼ '}${msg.changePct.toFixed(2)}% · 24h`;
      chg.className   = 'price-chg ' + (msg.changePct >= 0 ? 'up' : 'down');
      // Update P&L in real time
      updatePositionPnl(price);
      return;
    }

    if (msg.type === 'bingx_status' || msg.type === 'bingx_order') {
      handleBingXMessage(msg);
      return;
    }

    if (msg.type === 'analysis') {
      renderAnalysis(msg);
      // Show position banner if open position returned
      if (msg.openPosition) updatePositionBanner(msg.symbol, msg.openPosition);
      else if (msg.symbol === currentPair) document.getElementById('posBanner').style.display = 'none';
    }
  };

  ws.onclose = () => { setWS('off'); setTimeout(connectWS, 3000); };
  ws.onerror = ()  => { setWS('err'); };
}

// ── BingX Panel ───────────────────────────────────────────
async function saveBingXKeys() {
  const apiKey    = document.getElementById('bxApiKey').value.trim();
  const secretKey = document.getElementById('bxSecretKey').value.trim();
  if (!apiKey || !secretKey) { showBxResult('Completá ambas keys', false); return; }

  try {
    const res  = await fetch('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bingx: { apiKey, secretKey } }),
    });
    const data = await res.json();
    document.getElementById('bxApiKey').value    = '';
    document.getElementById('bxSecretKey').value = '';
    showBxResult('✅ Keys guardadas — BingX activado automáticamente', true);
    // Auto-enable UI
    updateBingXStatus(true, true);
    // Test connection and load balance
    setTimeout(testBingXConnection, 500);
  } catch(e) { showBxResult('Error guardando: ' + e.message, false); }
}

async function testBingXConnection() {
  const btn = document.getElementById('bxTestBtn');
  btn.disabled = true; btn.textContent = 'Probando...';
  try {
    const res  = await fetch('/api/bingx/test', { method: 'POST' });
    const data = await res.json();
    if (data.ok) {
      const bal = data.balance;
      const avail = bal?.balance?.availableMargin || bal?.availableMargin || '—';
      showBxResult(`✅ Conexión exitosa · Balance disponible: ${avail} VST`, true);
      document.getElementById('bingxBalanceSection').style.display = 'block';
      loadBingXBalance();
    } else {
      showBxResult('❌ ' + (data.error || 'Error desconocido'), false);
    }
  } catch(e) { showBxResult('❌ ' + e.message, false); }
  finally { btn.disabled = false; btn.textContent = '🔌 PROBAR CONEXIÓN'; }
}

async function loadBingXBalance() {
  try {
    const res  = await fetch('/api/bingx/balance');
    const data = await res.json();
    if (data.error) return;
    // BingX balance — support multiple response structures
    // v3: { balance: { balance, availableMargin, unrealizedProfit, ... } }
    // v2: { balance, availableMargin, ... } directly
    // Also handles array wrapping
    let b = data;
    if (data.balance && typeof data.balance === 'object') b = data.balance;
    if (Array.isArray(b)) b = b[0] || {};

    const avail  = parseFloat(b.availableMargin  || b.available    || b.availableFunds || 0);
    const total  = parseFloat(b.balance          || b.totalBalance || b.equity        || 0);
    const unreal = parseFloat(b.unrealizedProfit || b.unrealizedPnl || b.unrealisedPnl || 0);

    document.getElementById('balAvailable').textContent = avail.toFixed(2) + ' VST';
    document.getElementById('balTotal').textContent     = total.toFixed(2) + ' VST';
    const unrealEl = document.getElementById('balUnreal');
    unrealEl.textContent = (unreal >= 0 ? '+' : '') + unreal.toFixed(2) + ' VST';
    unrealEl.style.color = unreal >= 0 ? 'var(--green)' : 'var(--red)';
    document.getElementById('bingxBalanceSection').style.display = 'block';
  } catch(e) {}
}

function showBxResult(msg, ok) {
  const el = document.getElementById('bxTestResult');
  el.textContent  = msg;
  el.className    = 'bx-test-result ' + (ok ? 'ok' : 'error');
  el.style.display = 'block';
  setTimeout(() => { el.style.display = 'none'; }, 8000);
}


function updateBingXStatus(enabled, hasKeys) {
  const dot   = document.getElementById('bingxStatusDot');
  const lbl   = document.getElementById('bingxStatusLbl');
  const panel = document.querySelector('.bingx-panel');

  if (enabled && hasKeys) {
    dot.className   = 'bingx-status on';
    lbl.textContent = 'ACTIVO'; lbl.className = 'bingx-status-lbl on';
    panel.classList.add('connected');
    loadBingXBalance();
  } else if (hasKeys && !enabled) {
    dot.className   = 'bingx-status error';
    lbl.textContent = 'SIN KEYS'; lbl.className = 'bingx-status-lbl';
    panel.classList.remove('connected');
  } else {
    dot.className   = 'bingx-status';
    lbl.textContent = 'INACTIVO'; lbl.className = 'bingx-status-lbl';
    panel.classList.remove('connected');
  }
}

// BingX order toast
let bxOrderToastTimer;
function showBxOrderToast(ok, msg) {
  let el = document.getElementById('bxOrderToast');
  if (!el) { el = document.createElement('div'); el.id = 'bxOrderToast'; document.body.appendChild(el); }
  el.textContent = msg;
  el.className   = `bx-order-toast show ${ok ? 'ok' : 'error'}`;
  clearTimeout(bxOrderToastTimer);
  bxOrderToastTimer = setTimeout(() => { el.className = `bx-order-toast ${ok ? 'ok' : 'error'}`; }, 7000);
}

// Handle bingx messages from WS
function handleBingXMessage(msg) {
  if (msg.type === 'bingx_status') {
    updateBingXStatus(msg.enabled, msg.hasKeys);
  }
  if (msg.type === 'bingx_order') {
    if (msg.status === 'OK') {
      const o = msg.order;
      showBxOrderToast(true,
        `⚡ ORDEN EJECUTADA en BingX\n${msg.symbol.replace('USDT','/USDT')} · Qty: ${o.quantity}\nSL: $${o.slPrice} · TP: $${o.tpPrice}`
      );
    } else {
      showBxOrderToast(false, `❌ Error BingX: ${msg.error}`);
    }
  }
}

// Load initial config
async function loadBingXConfig() {
  try {
    const res  = await fetch('/api/config');
    const data = await res.json();
    updateBingXStatus(data.bingx.enabled, data.hasKeys);
    if (data.trading) {
      document.getElementById('bxLeverage').textContent = data.trading.leverage + 'x';
      document.getElementById('bxUsdt').textContent     = '$' + data.trading.usdtPerTrade;
    }
  } catch(e) {}
}

// Init BingX panel on load
loadBingXConfig();

// ── Sync BingX positions ──────────────────────────────────
async function syncBingXPositions() {
  const btn = document.getElementById('bxSyncBtn');
  if (btn) { btn.disabled = true; btn.textContent = '⟳ Sincronizando...'; }
  try {
    const res  = await fetch('/api/bingx/sync', { method: 'POST' });
    const data = await res.json();
    if (data.ok) {
      const count = Object.keys(data.positions || {}).length;
      showBxResult(
        count > 0
          ? `✅ ${count} posición(es) sincronizada(s): ${Object.keys(data.positions).map(s => s.replace('USDT','')).join(', ')}`
          : '✅ Sin posiciones abiertas en BingX',
        true
      );
      // Reload analysis to update banners
      loadAnalysis();
    } else {
      showBxResult('❌ ' + (data.error || 'Error al sincronizar'), false);
    }
  } catch(e) {
    showBxResult('❌ ' + e.message, false);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '⟳ SINCRONIZAR POSICIONES'; }
  }
}
