// src/logger.js
const fs   = require('fs');
const path = require('path');

const LOG_DIR   = path.join(__dirname, '../logs');
const CSV_FILE  = path.join(LOG_DIR, 'signals.csv');
const JSON_FILE = path.join(LOG_DIR, 'signals.json');

if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR, { recursive: true });
if (!fs.existsSync(CSV_FILE)) {
  fs.writeFileSync(CSV_FILE,
    'fecha,hora,par,señal,precio_entrada,stop_loss,take_profit,rr,confianza,atr,timeframe,resultado,precio_cierre,pnl_pct\n'
  );
}

const pad = n => String(n).padStart(2, '0');
const fmtDate = ts => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`; };
const fmtTime = ts => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
const fp = (n, dec = 4) => n == null ? '—' : (n >= 1000 ? n.toFixed(2) : n.toFixed(dec));

function logSignal({ symbol, signal, price, stopLoss, takeProfit, confidence, atr, reasons }) {
  const ts   = Date.now();
  const date = fmtDate(ts);
  const time = fmtTime(ts);

  const csvLine = [
    date, time, symbol, signal,
    fp(price), fp(stopLoss), fp(takeProfit),
    '1:2', confidence + '%', fp(atr), '1H/15M/5M',
    'ABIERTA', '', ''
  ].join(',') + '\n';
  fs.appendFileSync(CSV_FILE, csvLine);

  let entries = [];
  if (fs.existsSync(JSON_FILE)) {
    try { entries = JSON.parse(fs.readFileSync(JSON_FILE, 'utf8')); } catch(e) {}
  }
  entries.unshift({ ts, date, time, symbol, signal, price, stopLoss, takeProfit,
    rr: '1:2', confidence, atr: atr || null, reasons: reasons || [],
    result: 'ABIERTA', closePrice: null, pnlPct: null });
  if (entries.length > 500) entries = entries.slice(0, 500);
  fs.writeFileSync(JSON_FILE, JSON.stringify(entries, null, 2));

  console.log(`[LOG] ${date} ${time} | ${signal} ${symbol} | Entry $${fp(price)} | SL $${fp(stopLoss)} | TP $${fp(takeProfit)} | Conf ${confidence}%`);
  return ts;
}

function updateSignalResult(symbol, openTs, result, closePrice, pnlPct) {
  // Update JSON
  if (fs.existsSync(JSON_FILE)) {
    try {
      let entries = JSON.parse(fs.readFileSync(JSON_FILE, 'utf8'));
      const idx = entries.findIndex(e => e.symbol === symbol && e.ts === openTs);
      if (idx !== -1) {
        entries[idx].result     = result;
        entries[idx].closePrice = closePrice;
        entries[idx].pnlPct     = pnlPct;
        fs.writeFileSync(JSON_FILE, JSON.stringify(entries, null, 2));
      }
    } catch(e) {}
  }

  // Rewrite CSV to update result row
  if (fs.existsSync(CSV_FILE)) {
    try {
      const lines = fs.readFileSync(CSV_FILE, 'utf8').split('\n');
      const date  = fmtDate(openTs);
      const time  = fmtTime(openTs);
      const updated = lines.map(line => {
        if (line.startsWith(date) && line.includes(symbol) && line.includes(time)) {
          const cols = line.split(',');
          cols[11] = result;
          cols[12] = fp(closePrice);
          cols[13] = pnlPct != null ? pnlPct.toFixed(3) + '%' : '';
          return cols.join(',');
        }
        return line;
      });
      fs.writeFileSync(CSV_FILE, updated.join('\n'));
    } catch(e) {}
  }

  const emoji = result === 'TP_HIT' ? '✅' : result === 'SL_HIT' ? '❌' : '🔒';
  console.log(`[LOG] ${emoji} CIERRE ${symbol} → ${result} @ $${fp(closePrice)} | PnL: ${pnlPct?.toFixed(3)}%`);
}

function readSignals() {
  if (!fs.existsSync(JSON_FILE)) return [];
  try { return JSON.parse(fs.readFileSync(JSON_FILE, 'utf8')); } catch(e) { return []; }
}

module.exports = { logSignal, updateSignalResult, readSignals, CSV_FILE, JSON_FILE };
