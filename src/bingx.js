// src/bingx.js — BingX Perpetual Futures API
// Demo (VST): https://open-api-vst.bingx.com  — símbolo BTC-VST
// Real:       https://open-api.bingx.com       — símbolo BTC-USDT

const crypto = require('crypto');
const fetch  = require('node-fetch');

const BASE_DEMO = 'https://open-api-vst.bingx.com';
const BASE_REAL = 'https://open-api.bingx.com';

// Binance symbol → BingX symbol
// Both demo and real use -USDT symbols
// The demo account just settles in VST but symbol names stay -USDT
function toBingXSymbol(binanceSymbol, demo = true) {
  const base = binanceSymbol.replace('USDT', '');
  return `${base}-USDT`;
}

// Min quantity decimals per asset
const QTY_PRECISION = {
  'BTC': 3, 'ETH': 2, 'SOL': 1,
  'BNB': 2, 'ADA': 0, 'XRP': 0,
};
const PRICE_PRECISION = {
  'BTC': 1, 'ETH': 2, 'SOL': 3,
  'BNB': 2, 'ADA': 4, 'XRP': 4,
};

function getBase(symbol) { return symbol.replace('USDT','').replace('-VST','').replace('-USDT',''); }
function roundTo(n, d)   { return Math.round(n * 10**d) / 10**d; }

// ── HMAC-SHA256 signing ───────────────────────────────────
function sign(str, secret) {
  return crypto.createHmac('sha256', secret).update(str).digest('hex');
}

function buildQS(params) {
  // IMPORTANTE: NO usar encodeURIComponent aquí — BingX firma sobre el querystring sin encode
  // Los valores JSON (stopLoss/takeProfit) se pasan tal cual para la firma
  return Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
}

function buildEncodedBody(params) {
  // Para el POST body, SÍ hay que URL-encodear los valores JSON
  return Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
}

async function request(method, path, params, apiKey, secretKey, demo = true) {
  const BASE      = demo ? BASE_DEMO : BASE_REAL;
  const timestamp = Date.now();
  const allParams = { ...params, timestamp };
  const qs        = buildQS(allParams);           // sin encode — para la firma
  const sig       = sign(qs, secretKey);
  const fullQS    = `${qs}&signature=${sig}`;     // sin encode — para GET y firma

  const url     = method === 'GET' ? `${BASE}${path}?${fullQS}` : `${BASE}${path}`;
  const options = {
    method,
    headers: { 'X-BX-APIKEY': apiKey, 'Content-Type': 'application/x-www-form-urlencoded' },
  };
  // POST body: URL-encodear los valores para que el JSON llegue bien formateado
  if (method === 'POST') options.body = buildEncodedBody({ ...allParams, signature: sig });

  // Timeout after 10s
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  let res;
  try {
    res = await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();

  let data;
  try { data = JSON.parse(text); }
  catch(e) { throw new Error(`BingX respuesta no-JSON: ${text.slice(0,200)}`); }

  if (data.code !== 0) throw new Error(`BingX error ${data.code}: ${data.msg}`);
  return data.data;
}

// ── Get demo balance ──────────────────────────────────────
async function getDemoBalance(apiKey, secretKey) {
  // Try v3 first (newer), fall back to v2
  try {
    const data = await request('GET', '/openApi/swap/v3/user/balance', {}, apiKey, secretKey, true);
    return data;
  } catch(e) {
    console.warn('[BingX] v3 balance failed, trying v2:', e.message);
    const data = await request('GET', '/openApi/swap/v2/user/balance', {}, apiKey, secretKey, true);
    return data;
  }
}

// ── Set leverage ──────────────────────────────────────────
async function setLeverage(symbol, leverage, apiKey, secretKey, demo = true) {
  const bxSym = toBingXSymbol(symbol, demo);
  for (const side of ['LONG', 'SHORT']) {
    await request('POST', '/openApi/swap/v2/trade/leverage', {
      symbol: bxSym, side, leverage,
    }, apiKey, secretKey, demo).catch(e => {
      // Ignore "already set" errors
      if (!e.message.includes('80012')) console.warn(`[BingX leverage ${side}]`, e.message);
    });
  }
}

// ── Calculate quantity ────────────────────────────────────
function calcQuantity(symbol, usdtAmount, entryPrice, leverage) {
  const base = getBase(symbol);
  const dec  = QTY_PRECISION[base] ?? 2;
  return roundTo((usdtAmount * leverage) / entryPrice, dec);
}

// ── Place market order with SL + TP ──────────────────────
async function placeOrder({ symbol, signal, entryPrice, stopLoss, takeProfit,
                             usdtAmount, leverage, apiKey, secretKey, demo = true }) {
  const bxSymbol     = toBingXSymbol(symbol, demo);
  const base         = getBase(symbol);
  const priceDec     = PRICE_PRECISION[base] ?? 2;
  const positionSide = signal === 'LONG' ? 'LONG'  : 'SHORT';
  const side         = signal === 'LONG' ? 'BUY'   : 'SELL';
  const closeSide    = signal === 'LONG' ? 'SELL'  : 'BUY';

  // 1. Set leverage
  await setLeverage(symbol, leverage, apiKey, secretKey, demo);

  // 2. Calcular quantity
  const quantity = calcQuantity(symbol, usdtAmount, entryPrice, leverage);
  if (quantity <= 0) throw new Error(`Quantity = 0 — revisá el monto USDT (${usdtAmount})`);

  const slPrice = roundTo(stopLoss,   priceDec);
  const tpPrice = roundTo(takeProfit, priceDec);

  console.log(`[BingX] ${demo?'DEMO':'REAL'} ${signal} ${bxSymbol} qty=${quantity} SL=${slPrice} TP=${tpPrice}`);

  // 3. Market order (sin SL/TP embebido — se setean después via stopOrder)
  const order = await request('POST', '/openApi/swap/v2/trade/order', {
    symbol: bxSymbol, side, positionSide, type: 'MARKET', quantity,
  }, apiKey, secretKey, demo);

  // Esperar 1s para que la posición quede abierta en BingX antes de setear SL/TP
  await new Promise(r => setTimeout(r, 1000));

  // 4. Setear SL + TP via endpoint dedicado v3 → genera "Position TP/SL" en la UI
  let slTpSet = false;
  try {
    await request('POST', '/openApi/swap/v3/trade/stopOrder', {
      symbol:     bxSymbol,
      positionSide,
      stopLoss:   JSON.stringify({ type: 'STOP_MARKET',        stopPrice: String(slPrice), workingType: 'MARK_PRICE', price: String(slPrice) }),
      takeProfit: JSON.stringify({ type: 'TAKE_PROFIT_MARKET', stopPrice: String(tpPrice), workingType: 'MARK_PRICE', price: String(tpPrice) }),
    }, apiKey, secretKey, demo);
    console.log(`[BingX] ✅ Position TP/SL seteados via v3 stopOrder`);
    slTpSet = true;
  } catch(e) {
    console.warn('[BingX v3 stopOrder failed]', e.message);
  }

  // Fallback: órdenes separadas con quantity explícita (closePosition:'true' no funciona en demo)
  if (!slTpSet) {
    try {
      await request('POST', '/openApi/swap/v2/trade/order', {
        symbol: bxSymbol, side: closeSide, positionSide,
        type: 'STOP_MARKET', stopPrice: slPrice.toString(),
        quantity, workingType: 'MARK_PRICE',
      }, apiKey, secretKey, demo).catch(e2 => console.warn('[BingX SL fallback]', e2.message));

      await request('POST', '/openApi/swap/v2/trade/order', {
        symbol: bxSymbol, side: closeSide, positionSide,
        type: 'TAKE_PROFIT_MARKET', stopPrice: tpPrice.toString(),
        quantity, workingType: 'MARK_PRICE',
      }, apiKey, secretKey, demo).catch(e2 => console.warn('[BingX TP fallback]', e2.message));

      console.log(`[BingX] ✅ SL/TP seteados via órdenes separadas (fallback)`);
    } catch(e) {
      console.warn('[BingX SL/TP fallback failed]', e.message);
    }
  }

  return {
    orderId:  order?.order?.orderId || order?.orderId || 'ok',
    symbol:   bxSymbol,
    side:     positionSide,
    quantity, slPrice, tpPrice,
  };
}


// ── Get positions ─────────────────────────────────────────
async function getPositions(symbol, apiKey, secretKey, demo = true) {
  return request('GET', '/openApi/swap/v2/user/positions',
    { symbol: toBingXSymbol(symbol, demo) }, apiKey, secretKey, demo);
}

// ── Close position ────────────────────────────────────────
async function closePosition(symbol, positionSide, quantity, apiKey, secretKey, demo = true) {
  return request('POST', '/openApi/swap/v2/trade/order', {
    symbol:        toBingXSymbol(symbol, demo),
    side:          positionSide === 'LONG' ? 'SELL' : 'BUY',
    positionSide,
    type:          'MARKET',
    quantity,
    closePosition: 'true',
  }, apiKey, secretKey, demo);
}

module.exports = {
  getDemoBalance, setLeverage, placeOrder,
  getPositions, closePosition, calcQuantity, toBingXSymbol,
};
