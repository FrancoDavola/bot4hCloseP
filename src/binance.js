// src/binance.js — Fetcher de datos de Binance (sólo 4H para estrategia EMA)
const fetch = require('node-fetch');
const BASE  = 'https://api.binance.com';

function fetchWithTimeout(url, ms = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return fetch(url, { signal: controller.signal })
    .finally(() => clearTimeout(timer));
}

async function getKlines(symbol, interval, limit = 150) {
  const url = `${BASE}/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`;
  const res = await fetchWithTimeout(url);
  if (!res.ok) throw new Error(`Binance klines ${interval} error: ${res.status}`);
  const data = await res.json();
  return data.map(k => ({
    openTime: k[0],
    open:     parseFloat(k[1]),
    high:     parseFloat(k[2]),
    low:      parseFloat(k[3]),
    close:    parseFloat(k[4]),
    volume:   parseFloat(k[5]),
  }));
}

async function getTicker(symbol) {
  const url = `${BASE}/api/v3/ticker/24hr?symbol=${symbol}`;
  const res = await fetchWithTimeout(url);
  if (!res.ok) throw new Error(`Binance ticker error: ${res.status}`);
  const d = await res.json();
  return {
    price:     parseFloat(d.lastPrice),
    changePct: parseFloat(d.priceChangePercent),
    high:      parseFloat(d.highPrice),
    low:       parseFloat(d.lowPrice),
    volume:    parseFloat(d.quoteVolume),
  };
}

// Para la estrategia de 4H solo necesitamos velas de 4H + ticker
async function fetch4HData(symbol) {
  const klines4h = await getKlines(symbol, '4h', 100);
  const ticker   = await getTicker(symbol);
  return { klines4h, ticker };
}

module.exports = { getKlines, getTicker, fetch4HData };
