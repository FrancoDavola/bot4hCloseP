// src/indicators.js — Estrategia EMA 5/10 en gráfico de 4H
// Entrada: cruce de EMA5 sobre EMA10 (o viceversa) en velas de 4H
// TP: cruce contrario de EMAs
// SL: ATR × 1.5 combinado con swing high/low reciente (ATR+swing)

// ── Cálculo de EMA ────────────────────────────────────────
function calcEMA(data, period) {
  if (data.length < period) return [];
  const k = 2 / (period + 1);
  const seed = data.slice(0, period).reduce((a, b) => a + b, 0) / period;
  const ema = [seed];
  for (let i = period; i < data.length; i++) {
    ema.push(data[i] * k + ema[ema.length - 1] * (1 - k));
  }
  return ema;
}

// ── Cálculo de ATR (Average True Range) ──────────────────
function calcATR(highs, lows, closes, period = 14) {
  if (closes.length < period + 1) return null;
  const tr = [];
  for (let i = 1; i < closes.length; i++) {
    tr.push(Math.max(
      highs[i] - lows[i],
      Math.abs(highs[i] - closes[i - 1]),
      Math.abs(lows[i] - closes[i - 1])
    ));
  }
  let atr = tr.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < tr.length; i++) {
    atr = (atr * (period - 1) + tr[i]) / period;
  }
  return atr;
}

// ── Swing high/low reciente (últimas N velas) ─────────────
function calcSwingLevels(highs, lows, lookback = 10) {
  const recentHighs = highs.slice(-lookback);
  const recentLows  = lows.slice(-lookback);
  return {
    swingHigh: Math.max(...recentHighs),
    swingLow:  Math.min(...recentLows),
  };
}

/**
 * Analiza velas de 4H y detecta cruce de EMA5 / EMA10.
 *
 * Señal LONG: EMA5 cruza hacia ARRIBA EMA10
 * Señal SHORT: EMA5 cruza hacia ABAJO EMA10
 *
 * SL = combinado ATR + swing (el más conservador):
 *   LONG:  SL = max(precio - ATR×1.5, swingLow - buffer)
 *   SHORT: SL = min(precio + ATR×1.5, swingHigh + buffer)
 *
 * TP = cruce contrario de EMAs (se detecta en tiempo real)
 *
 * @param {Array} klines  - [{open, high, low, close, volume}, ...]
 * @returns {Object}      - {signal, stopLoss, ema5, ema10, atr, ...}
 */
function analyzeEMA4H(klines) {
  const closes = klines.map(k => k.close);
  const highs  = klines.map(k => k.high);
  const lows   = klines.map(k => k.low);

  const ema5Arr  = calcEMA(closes, 5);
  const ema10Arr = calcEMA(closes, 10);
  const atr      = calcATR(highs, lows, closes, 14);

  if (ema5Arr.length < 2 || ema10Arr.length < 2) {
    return { signal: 'WAIT', reason: 'Datos insuficientes para calcular EMAs' };
  }

  const ema5Actual  = ema5Arr[ema5Arr.length - 1];
  const ema5Prev    = ema5Arr[ema5Arr.length - 2];
  const ema10Actual = ema10Arr[ema10Arr.length - 1];
  const ema10Prev   = ema10Arr[ema10Arr.length - 2];
  const precioActual = closes[closes.length - 1];

  // Detección de cruce
  const cruceAlcista = ema5Prev <= ema10Prev && ema5Actual > ema10Actual;
  const cruceBajista = ema5Prev >= ema10Prev && ema5Actual < ema10Actual;

  // Tendencia actual (útil para monitorear TP)
  const tendenciaActual =
    ema5Actual > ema10Actual ? 'LONG' :
    ema5Actual < ema10Actual ? 'SHORT' : 'NEUTRAL';

  // Swing levels (últimas 10 velas 4H ≈ 40 horas de historia)
  const { swingHigh, swingLow } = calcSwingLevels(highs, lows, 10);
  const buffer = atr ? atr * 0.3 : precioActual * 0.003;

  let signal   = 'WAIT';
  let stopLoss = null;
  let reason   = '';

  if (cruceAlcista) {
    signal = 'LONG';
    // SL: el más cercano al precio entre ATR-based y swing
    const slByATR   = precioActual - atr * 1.5;
    const slBySwing = swingLow - buffer;
    stopLoss = Math.max(slByATR, slBySwing);
    reason = `🟢 EMA5 cruzó ↑ EMA10 en 4H (EMA5: ${ema5Actual.toFixed(4)} | EMA10: ${ema10Actual.toFixed(4)})`;

  } else if (cruceBajista) {
    signal = 'SHORT';
    const slByATR   = precioActual + atr * 1.5;
    const slBySwing = swingHigh + buffer;
    stopLoss = Math.min(slByATR, slBySwing);
    reason = `🔴 EMA5 cruzó ↓ EMA10 en 4H (EMA5: ${ema5Actual.toFixed(4)} | EMA10: ${ema10Actual.toFixed(4)})`;

  } else {
    reason = `Sin cruce | EMA5: ${ema5Actual.toFixed(4)} | EMA10: ${ema10Actual.toFixed(4)} | Tendencia: ${tendenciaActual}`;
  }

  const atrPct = atr ? ((atr / precioActual) * 100).toFixed(3) : '?';
  const slPct  = stopLoss ? Math.abs((stopLoss - precioActual) / precioActual * 100).toFixed(3) : null;

  return {
    signal,
    stopLoss,
    takeProfit:      null,       // TP dinámico = cruce contrario de EMAs
    tendenciaActual,
    price:           precioActual,
    ema5:            ema5Actual,
    ema10:           ema10Actual,
    ema5Prev,
    ema10Prev,
    atr,
    atrPct,
    slPct,
    swingHigh,
    swingLow,
    reason,
    raw: { closes, highs, lows, ema5Arr, ema10Arr },
  };
}

/**
 * Detecta cruce contrario → señal de cierre de posición (TP).
 * Llamar en cada tick para posiciones abiertas.
 *
 * @param {Object} analysis  - resultado actual de analyzeEMA4H
 * @param {string} openSignal - 'LONG' o 'SHORT'
 * @returns {boolean}
 */
function detectCruceContrario(analysis, openSignal) {
  const { ema5, ema10, ema5Prev, ema10Prev } = analysis;
  if (openSignal === 'LONG') {
    // TP para LONG = EMA5 cruza hacia abajo EMA10
    return ema5Prev >= ema10Prev && ema5 < ema10;
  } else if (openSignal === 'SHORT') {
    // TP para SHORT = EMA5 cruza hacia arriba EMA10
    return ema5Prev <= ema10Prev && ema5 > ema10;
  }
  return false;
}

module.exports = { analyzeEMA4H, detectCruceContrario, calcEMA, calcATR, calcSwingLevels };
