// src/server.js — Bot EMA 4H con ejecución en BingX
// Estrategia: cruce EMA5/EMA10 en gráfico de 4H
// Entrada: cruce alcista (LONG) o bajista (SHORT)
// SL: ATR × 1.5 + swing combinado
// TP: cruce contrario de EMAs (dinámico)

const express   = require('express');
const http      = require('http');
const WebSocket = require('ws');
const path      = require('path');
const { fetch4HData, getTicker, getKlines }            = require('./binance');
const { analyzeEMA4H, detectCruceContrario, calcEMA }  = require('./indicators');
const { logSignal, updateSignalResult, readSignals }    = require('./logger');
const bingx  = require('./bingx');
const config = require('./config');

const app    = express();
const server = http.createServer(app);
const wss    = new WebSocket.Server({ server });
const PORT   = process.env.PORT || 4000;

app.use(express.static(path.join(__dirname, '../public')));
app.use(express.json());

// ── Pares monitoreados ────────────────────────────────────
const MONITOR_PAIRS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'ADAUSDT', 'XRPUSDT'];

// ── Intervalos ────────────────────────────────────────────
const SCAN_INTERVAL_MS   = 15 * 60 * 1000;  // chequeo cada 15 min
const MAX_HOLD_MS        = 5 * 24 * 60 * 60 * 1000; // 5 días máximo
const SIGNAL_COOLDOWN_MS = 4 * 60 * 60 * 1000;      // cooldown 4H
const MAX_OPEN_POSITIONS = 3;

// ── Estado ───────────────────────────────────────────────
const openPositions  = {};
const lastSignalTime = {};
const scannerState   = {};
const pendingOrders  = new Set();
const history        = {};      // history por symbol para el frontend

// ── WebSocket broadcast ───────────────────────────────────
function broadcast(data) {
  const msg = JSON.stringify(data);
  wss.clients.forEach(c => {
    if (c.readyState === WebSocket.OPEN) c.send(msg);
  });
}

// ── Gestión de posiciones ─────────────────────────────────
function openPosition(symbol, data) {
  openPositions[symbol] = {
    signal:       data.signal,
    entryPrice:   data.price,
    stopLoss:     data.stopLoss,
    atr:          data.atr,
    bingxOrderId: data.bingxOrderId || null,
    ts:           Date.now(),
  };
  console.log(
    `[POS OPEN]  ${symbol} ${data.signal} @ $${data.price} | SL $${data.stopLoss?.toFixed(4)} | ATR $${data.atr?.toFixed(4)}`
  );
}

function checkPositionClose(symbol, currentPrice, analysis) {
  const pos = openPositions[symbol];
  if (!pos) return null;
  const { signal, stopLoss, entryPrice, ts } = pos;

  let result = null;

  // Timeout
  if (Date.now() - ts > MAX_HOLD_MS) result = 'TIMEOUT';

  // SL tocado
  if (!result && stopLoss) {
    if (signal === 'LONG'  && currentPrice <= stopLoss) result = 'SL_HIT';
    if (signal === 'SHORT' && currentPrice >= stopLoss) result = 'SL_HIT';
  }

  // TP = cruce contrario de EMAs en 4H
  if (!result && analysis && detectCruceContrario(analysis, signal)) {
    result = 'TP_HIT';
  }

  if (result) {
    const pnlPct = signal === 'LONG'
      ? ((currentPrice - entryPrice) / entryPrice * 100).toFixed(3)
      : ((entryPrice - currentPrice) / entryPrice * 100).toFixed(3);

    console.log(`[POS CLOSE] ${symbol} ${signal} → ${result} @ $${currentPrice} | PnL: ${pnlPct}%`);
    delete openPositions[symbol];
    lastSignalTime[symbol] = 0;
    updateSignalResult(symbol, ts, result, currentPrice, parseFloat(pnlPct));
    return { result, closePrice: currentPrice, pnlPct: parseFloat(pnlPct) };
  }
  return null;
}

// ── Historial de señales (para el panel) ──────────────────
function pushHistory(symbol, entry) {
  if (!history[symbol]) history[symbol] = [];
  const h    = history[symbol];
  const last = h[h.length - 1];
  if (last && last.signal === entry.signal && Date.now() - last.ts < 5 * 60 * 1000) return false;
  h.push(entry);
  if (h.length > 200) h.shift();
  return true;
}

// ── Ejecución en BingX ────────────────────────────────────
async function executeBingXTrade(symbol, analysis) {
  const cfg = config.get();
  if (!cfg.bingx.enabled || !cfg.bingx.apiKey || !cfg.bingx.secretKey) return null;

  try {
    const result = await bingx.placeOrder({
      symbol,
      signal:     analysis.signal,
      entryPrice: analysis.price,
      stopLoss:   analysis.stopLoss,
      takeProfit: null,
      usdtAmount: cfg.trading.usdtPerTrade,
      leverage:   cfg.trading.leverage,
      apiKey:     cfg.bingx.apiKey,
      secretKey:  cfg.bingx.secretKey,
    });
    console.log(`[BingX] ✅ Order placed: ${result.orderId} ${symbol} ${analysis.signal}`);
    broadcast({ type: 'bingx_order', symbol, status: 'OK', order: result });
    return result;
  } catch (e) {
    console.error(`[BingX] ❌ Order failed: ${e.message}`);
    broadcast({ type: 'bingx_order', symbol, status: 'ERROR', error: e.message });
    return null;
  }
}

// ── Construir respuesta compatible con el frontend ────────
// El frontend espera: { symbol, ticker, mtf, timeframes, history }
// Donde mtf tiene: { signal, direction, confidence, checks, reasons, stopLoss, takeProfit, pivots }
// Y timeframes tiene: { '1h': {...}, '15m': {...}, '5m': {...} }  (usamos 4H como tendencia)
async function buildAnalysisResponse(symbol) {
  const { klines4h, ticker } = await fetch4HData(symbol);
  const analysis = analyzeEMA4H(klines4h);

  // Datos de chart para el timeframe activo (mostramos 4H en lugar de 5M)
  const closes = klines4h.map(k => k.close).slice(-60);
  const highs  = klines4h.map(k => k.high).slice(-60);
  const lows   = klines4h.map(k => k.low).slice(-60);
  const times  = klines4h.map(k => new Date(k.openTime).toLocaleTimeString('es-AR', { hour:'2-digit', minute:'2-digit' })).slice(-60);

  const ema5raw  = calcEMA(closes, 5);
  const ema10raw = calcEMA(closes, 10);
  // Rellenar con nulls al inicio para alinear
  const pad = (arr, len) => [...Array(len - arr.length).fill(null), ...arr];
  const N = closes.length;

  const isLong  = analysis.signal === 'LONG';
  const isShort = analysis.signal === 'SHORT';
  const hasSignal = isLong || isShort;
  const direction = analysis.tendenciaActual === 'LONG' ? 'LONG' : analysis.tendenciaActual === 'SHORT' ? 'SHORT' : null;

  // Calcular precio promedio de pivots básicos (high/low/close de las últimas 3 velas 4H)
  const lastThree = klines4h.slice(-3);
  const pivHigh   = Math.max(...lastThree.map(k => k.high));
  const pivLow    = Math.min(...lastThree.map(k => k.low));
  const pivClose  = lastThree[lastThree.length - 1].close;
  const PP  = (pivHigh + pivLow + pivClose) / 3;
  const pivots = {
    PP,
    R1: 2 * PP - pivLow,
    R2: PP + (pivHigh - pivLow),
    S1: 2 * PP - pivHigh,
    S2: PP - (pivHigh - pivLow),
  };

  // Confidence: base en claridad del cruce y ATR
  let confidence = 0;
  if (hasSignal) {
    confidence = 70;
    // +10 si EMA5 y EMA10 están bien separadas
    const separation = Math.abs(analysis.ema5 - analysis.ema10) / analysis.ema10 * 100;
    if (separation > 0.2) confidence += 10;
    if (separation > 0.5) confidence += 10;
    if (analysis.atrPct > 0.5) confidence += 10; // buena volatilidad
  }

  // checks compatible con el frontend (3 pasos)
  const checks = {
    step1: direction !== null,
    step2: hasSignal,
    step3: hasSignal && confidence >= 70,
  };

  // Reasons
  const reasons = [analysis.reason];
  if (hasSignal) {
    reasons.push(`SL calculado: ATR(${analysis.atr?.toFixed(4)}) × 1.5 + swing | SL: $${analysis.stopLoss?.toFixed(4)} (${analysis.slPct}%)`);
    reasons.push(`TP: cruce contrario de EMA5/EMA10 en 4H (dinámico)`);
    reasons.push(`Swing High: $${analysis.swingHigh?.toFixed(4)} | Swing Low: $${analysis.swingLow?.toFixed(4)}`);
  }
  if (!hasSignal) {
    reasons.push(`Tendencia actual: ${analysis.tendenciaActual}`);
  }

  // Construir objeto timeframes compatible con el frontend
  // Usamos datos de 4H para rellenar los 3 slots (1h, 15m, 5m)
  const tfEntry = {
    emaTrend:        analysis.tendenciaActual === 'LONG' ? 'BULL' : analysis.tendenciaActual === 'SHORT' ? 'BEAR' : 'FLAT',
    rsi:             50, // sin RSI en 4H strategy — neutro
    macdBias:        analysis.tendenciaActual === 'LONG' ? 'BULL' : 'BEAR',
    macdCrossedBull: analysis.signal === 'LONG',
    macdCrossedBear: analysis.signal === 'SHORT',
    bbPos:           'MID',
    atr:             analysis.atr,
    close:           ticker.price,
    // Chart data para el gráfico (se usa para la vista de 5M pero mostramos 4H)
    chartData: {
      labels:   times,
      closes,
      ema9:     pad(ema5raw,  N),   // reutilizamos ema9 slot para EMA5
      ema21:    pad(ema10raw, N),   // reutilizamos ema21 slot para EMA10
      bbUpper:  Array(N).fill(null),
      bbLower:  Array(N).fill(null),
      rsi:      Array(N).fill(50),
      macdHist: Array(N).fill(null),
      macdLine: Array(N).fill(null),
      macdSig:  Array(N).fill(null),
    },
  };

  return {
    symbol,
    ticker,
    mtf: {
      signal:     hasSignal ? analysis.signal : (direction ? 'WAIT' : 'NO_TRADE'),
      direction,
      confidence,
      checks,
      reasons,
      stopLoss:   analysis.stopLoss,
      takeProfit: analysis.stopLoss
        ? (isLong  ? ticker.price + (ticker.price - analysis.stopLoss) * 2
                   : ticker.price - (analysis.stopLoss - ticker.price) * 2)
        : null,
      pivots,
      score5m: hasSignal ? 5 : 0,
      atr: analysis.atr,
      atrPct: analysis.atrPct,
    },
    timeframes: {
      '1h':  { ...tfEntry, chartData: null },
      '15m': { ...tfEntry, chartData: null },
      '5m':  tfEntry,   // el frontend activa 5M por default — aquí ponemos los datos del chart 4H
    },
    history: (history[symbol] || []).map(h => ({
      ...h,
      confidence: h.confidence || 70,
    })),
    openPosition: openPositions[symbol] || null,
    interval: '4H',
    strategy: 'EMA 5/10 crossover en 4H',
  };
}

// ── Cerrar posición en BingX cuando el bot detecta cierre ─
async function executeBingXClose(symbol, pos) {
  const cfg = config.get();
  if (!cfg.bingx.enabled || !cfg.bingx.apiKey || !cfg.bingx.secretKey) return;
  try {
    const quantity = bingx.calcQuantity(symbol, cfg.trading.usdtPerTrade, pos.entryPrice, cfg.trading.leverage);
    await bingx.closePosition(symbol, pos.signal, quantity, cfg.bingx.apiKey, cfg.bingx.secretKey);
    console.log(`[BingX] ✅ Posición ${symbol} ${pos.signal} cerrada en exchange`);
    broadcast({ type: 'bingx_close', symbol, signal: pos.signal });
  } catch (e) {
    // Si BingX responde que no hay posición abierta, no es un error real
    if (e.message.includes('101400') || e.message.includes('no position')) {
      console.log(`[BingX] ℹ️ ${symbol} ${pos.signal} ya estaba cerrada en exchange`);
    } else {
      console.error(`[BingX] ❌ Error cerrando ${symbol} ${pos.signal}: ${e.message}`);
    }
  }
}

// ── Análisis para el scanner ──────────────────────────────
async function runAnalysis(symbol) {
  try {
    const { klines4h, ticker } = await fetch4HData(symbol);
    const analysis = analyzeEMA4H(klines4h);
    analysis.price = ticker.price;

    // Capturar posición ANTES de checkPositionClose (que la elimina del estado local)
    const posBeforeClose  = openPositions[symbol] ? { ...openPositions[symbol] } : null;
    const closeResult     = checkPositionClose(symbol, ticker.price, analysis);

    // Si el bot decidió cerrar, enviar la orden de cierre a BingX
    if (closeResult && posBeforeClose) {
      await executeBingXClose(symbol, posBeforeClose);
    }

    const hasOpenPosition = !!openPositions[symbol];

    const now        = Date.now();
    const lastSig    = lastSignalTime[symbol] || 0;
    const cooldownOk = (now - lastSig) >= SIGNAL_COOLDOWN_MS;
    const totalOpen  = Object.keys(openPositions).length;
    const maxPosOk   = totalOpen < MAX_OPEN_POSITIONS;
    const hasSignal  = analysis.signal === 'LONG' || analysis.signal === 'SHORT';

    if (hasSignal && !hasOpenPosition && cooldownOk && maxPosOk && !pendingOrders.has(symbol)) {
      lastSignalTime[symbol] = now;

      const newEntry = {
        signal:    analysis.signal,
        price:     ticker.price,
        stopLoss:  analysis.stopLoss,
        confidence: 70,
        atr:       analysis.atr,
        reason:    analysis.reason,
        ts:        now,
      };
      const isNew = pushHistory(symbol, newEntry);
      if (isNew) logSignal(symbol, newEntry);

      pendingOrders.add(symbol);
      executeBingXTrade(symbol, analysis).then(order => {
        pendingOrders.delete(symbol);
        openPosition(symbol, { ...analysis, bingxOrderId: order?.orderId });
        broadcast({ type: 'new_signal', symbol, ...newEntry, bingxOrder: order });
      }).catch(err => {
        pendingOrders.delete(symbol);
        console.error(`[PendingOrder] Error en ${symbol}:`, err.message);
      });
    }

    scannerState[symbol] = {
      signal:    analysis.signal,
      price:     ticker.price,
      ema5:      analysis.ema5,
      ema10:     analysis.ema10,
      tendencia: analysis.tendenciaActual,
      reason:    analysis.reason,
      openPos:   openPositions[symbol] || null,
      lastClose: closeResult,
      ts:        now,
    };

    broadcast({ type: 'scanner_update', symbol, state: scannerState[symbol] });
    console.log(
      `[${new Date().toLocaleTimeString('es-AR')}] ${symbol} | ${analysis.reason}` +
      (openPositions[symbol] ? ` | [ABIERTO ${openPositions[symbol].signal}]` : '')
    );

  } catch (err) {
    console.error(`[runAnalysis] Error en ${symbol}:`, err.message);
  }
}

async function runScanner() {
  console.log(`\n🔍 Escaneando ${MONITOR_PAIRS.length} pares en 4H...`);
  for (const symbol of MONITOR_PAIRS) {
    await runAnalysis(symbol);
    await new Promise(r => setTimeout(r, 1500));
  }
}

// ── API REST ──────────────────────────────────────────────

// Endpoint principal — compatible con el frontend existente
app.get('/api/analyze/:symbol', async (req, res) => {
  try {
    const symbol = req.params.symbol.toUpperCase();
    const data   = await buildAnalysisResponse(symbol);
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Log de señales
app.get('/api/log', (req, res) => {
  res.json(readSignals());
});

// Config GET
app.get('/api/config', (req, res) => {
  res.json(config.get());
});

// Config POST (guardar keys de BingX, parámetros)
app.post('/api/config', (req, res) => {
  try {
    config.update(req.body);
    res.json({ ok: true, config: config.get() });
  } catch (e) {
    res.status(400).json({ ok: false, error: e.message });
  }
});

// Test conexión BingX
app.post('/api/bingx/test', async (req, res) => {
  const cfg = config.get();
  if (!cfg.bingx.apiKey || !cfg.bingx.secretKey) {
    return res.json({ ok: false, error: 'No hay keys configuradas' });
  }
  try {
    const balance = await bingx.getDemoBalance(cfg.bingx.apiKey, cfg.bingx.secretKey);
    res.json({ ok: true, balance });
  } catch (e) {
    res.json({ ok: false, error: e.message });
  }
});

// Balance BingX
app.get('/api/bingx/balance', async (req, res) => {
  const cfg = config.get();
  try {
    const balance = await bingx.getDemoBalance(cfg.bingx.apiKey, cfg.bingx.secretKey);
    res.json({ ok: true, balance });
  } catch (e) {
    res.json({ ok: false, error: e.message });
  }
});

// Sync posiciones BingX
app.post('/api/bingx/sync', (req, res) => {
  res.json({ ok: true, openPositions });
});

// Estado general del scanner
app.get('/api/state', (req, res) => {
  res.json({ scanner: scannerState, openPositions, history, config: config.get() });
});

// Escaneo manual
app.post('/api/scan', async (req, res) => {
  res.json({ ok: true, message: 'Escaneo iniciado' });
  runScanner();
});

// ── WebSocket ─────────────────────────────────────────────
wss.on('connection', ws => {
  console.log('[WS] Cliente conectado');
  ws.send(JSON.stringify({
    type:          'init',
    scanner:       scannerState,
    openPositions,
    config:        config.get(),
    monitorPairs:  MONITOR_PAIRS,
    interval:      '4h',
    strategy:      'EMA 5/10 crossover en 4H',
  }));

  ws.on('message', async raw => {
    try {
      const msg = JSON.parse(raw);
      // El frontend manda { type: 'subscribe', symbol } al cambiar de par
      // Enviamos un análisis inmediato para ese par
      if (msg.type === 'subscribe' && msg.symbol) {
        const data = await buildAnalysisResponse(msg.symbol.toUpperCase());
        ws.send(JSON.stringify({ type: 'analysis', ...data }));

        // Además enviamos tick con precio actual
        ws.send(JSON.stringify({
          type:       'tick',
          symbol:     msg.symbol,
          price:      data.ticker.price,
          changePct:  data.ticker.changePct,
        }));
      }
    } catch (e) {
      console.error('[WS message error]', e.message);
    }
  });
});

// ── Inicio ────────────────────────────────────────────────
server.listen(PORT, async () => {
  console.log(`\n🤖 Bot EMA 4H iniciado`);
  console.log(`📊 Estrategia: cruce EMA5/EMA10 en gráfico de 4H`);
  console.log(`💰 SL: ATR×1.5 + swing | TP: cruce contrario`);
  console.log(`🌐 Panel: http://localhost:${PORT}`);
  console.log(`⏱️  Chequeo cada ${SCAN_INTERVAL_MS / 60000} minutos\n`);

  await runScanner();
  setInterval(runScanner, SCAN_INTERVAL_MS);
});
