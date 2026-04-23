#!/usr/bin/env node

/**
 * Backtesting Script - SCALP.PRO V2
 * 
 * Uso:
 *   node scripts/backtest.js BTCUSDT 2024-01-01 2024-01-31
 *   node scripts/backtest.js ETHUSDT 2023-01-01 2023-12-31
 */

const axios = require('axios');
const fs = require('fs');
const path = require('path');
const { analyzeTimeframe, generateMTFSignal } = require('../src/indicators');

// Stats tracker
let stats = {
  totalTrades: 0,
  winTrades: 0,
  lossTrades: 0,
  totalGain: 0,
  totalLoss: 0,
  maxWin: 0,
  maxLoss: 0,
  trades: [],
  dailyResults: {},
};

/**
 * Obtener velas históricas de Binance
 */
async function getHistoricalKlines(symbol, interval, startTime, endTime) {
  const url = 'https://api.binance.com/api/v3/klines';
  
  try {
    const response = await axios.get(url, {
      params: {
        symbol,
        interval,
        startTime,
        endTime,
        limit: 1000,
      },
      timeout: 5000,
    });
    
    return response.data.map(kline => ({
      openTime: parseInt(kline[0]),
      open: parseFloat(kline[1]),
      high: parseFloat(kline[2]),
      low: parseFloat(kline[3]),
      close: parseFloat(kline[4]),
      volume: parseFloat(kline[7]),
    }));
  } catch (e) {
    console.error(`❌ Error obteniendo ${symbol} ${interval}:`, e.message);
    return [];
  }
}

/**
 * Convertir fecha a timestamp
 */
function dateToMs(dateStr) {
  return new Date(dateStr + 'T00:00:00Z').getTime();
}

/**
 * Obtener velas de timeframe específico
 */
function getTimeframeKlines(klines, index, numCandles) {
  return klines.slice(Math.max(0, index - numCandles), index);
}

/**
 * Ejecutar backtest
 */
async function runBacktest(symbol, startDate, endDate) {
  console.log(`\n${'='.repeat(70)}`);
  console.log(`🔍 BACKTESTING: ${symbol}`);
  console.log(`📅 Período: ${startDate} → ${endDate}`);
  console.log(`${'='.repeat(70)}\n`);

  const startMs = dateToMs(startDate);
  const endMs = dateToMs(endDate);

  // 1. Obtener todas las velas de 15 minutos
  console.log('📥 Descargando datos históricos...');
  let allKlines = [];
  
  for (let t = startMs; t < endMs; t += 7 * 24 * 60 * 60 * 1000) {
    const klines = await getHistoricalKlines(
      symbol,
      '15m',
      t,
      Math.min(t + 7 * 24 * 60 * 60 * 1000, endMs)
    );
    
    if (klines.length === 0) break;
    allKlines = allKlines.concat(klines);
    
    const pct = Math.round((allKlines.length / 100) * 10) / 10;
    process.stdout.write(`\r  ✓ Cargadas ${allKlines.length} velas...`);
    await new Promise(r => setTimeout(r, 100)); // Rate limit
  }

  console.log(`\n\n✓ Total: ${allKlines.length} velas de 15M\n`);

  if (allKlines.length < 200) {
    console.error(`❌ Datos insuficientes (necesitás mínimo 200 velas)`);
    return;
  }

  // 2. Simular operaciones
  let openPosition = null;
  let lastSignalTime = null;
  const SIGNAL_COOLDOWN_MS = 2 * 60 * 60 * 1000; // 2 horas
  let progressCounter = 0;

  for (let i = 100; i < allKlines.length; i++) {
    progressCounter++;
    if (progressCounter % 100 === 0) {
      const pct = Math.round((i / allKlines.length) * 100);
      process.stdout.write(`\r  Progreso: ${pct}%`);
    }

    const klines4h = getTimeframeKlines(allKlines, i, 240);   // 4H = 240 × 15min
    const klines1h = getTimeframeKlines(allKlines, i, 60);    // 1H = 60 × 15min
    const klines30m = getTimeframeKlines(allKlines, i, 30);   // 30M = 30 × 15min
    const klines15m = getTimeframeKlines(allKlines, i, 10);   // 10 velas

    if (klines4h.length < 100) continue;

    const currentKline = allKlines[i];
    const currentPrice = currentKline.close;
    const dateKey = new Date(currentKline.openTime).toISOString().split('T')[0];

    // 2a. Check si posición abierta debe cerrarse
    if (openPosition) {
      let closeReason = null;

      if (openPosition.signal === 'LONG') {
        if (currentPrice <= openPosition.stopLoss) {
          closeReason = 'SL_HIT';
        } else if (currentPrice >= openPosition.takeProfit) {
          closeReason = 'TP_HIT';
        }
      } else if (openPosition.signal === 'SHORT') {
        if (currentPrice >= openPosition.stopLoss) {
          closeReason = 'SL_HIT';
        } else if (currentPrice <= openPosition.takeProfit) {
          closeReason = 'TP_HIT';
        }
      }

      // Check timeout (7.5 horas)
      if (!closeReason && (currentKline.openTime - openPosition.openTime) > 7.5 * 60 * 60 * 1000) {
        closeReason = 'TIMEOUT';
      }

      if (closeReason) {
        const pnlPct = openPosition.signal === 'LONG'
          ? ((currentPrice - openPosition.entryPrice) / openPosition.entryPrice) * 100
          : ((openPosition.entryPrice - currentPrice) / openPosition.entryPrice) * 100;

        stats.trades.push({
          date: dateKey,
          entryTime: new Date(openPosition.openTime).toISOString(),
          exitTime: new Date(currentKline.openTime).toISOString(),
          symbol,
          signal: openPosition.signal,
          entryPrice: parseFloat(openPosition.entryPrice.toFixed(2)),
          exitPrice: parseFloat(currentPrice.toFixed(2)),
          pnlPct: parseFloat(pnlPct.toFixed(4)),
          reason: closeReason,
        });

        if (pnlPct > 0) {
          stats.winTrades++;
          stats.totalGain += pnlPct;
          stats.maxWin = Math.max(stats.maxWin, pnlPct);
        } else {
          stats.lossTrades++;
          stats.totalLoss += pnlPct;
          stats.maxLoss = Math.min(stats.maxLoss, pnlPct);
        }

        stats.totalTrades++;
        
        // Track daily results
        if (!stats.dailyResults[dateKey]) {
          stats.dailyResults[dateKey] = { trades: 0, wins: 0, pnl: 0 };
        }
        stats.dailyResults[dateKey].trades++;
        if (pnlPct > 0) stats.dailyResults[dateKey].wins++;
        stats.dailyResults[dateKey].pnl += pnlPct;

        openPosition = null;
        lastSignalTime = currentKline.openTime;
      }
    }

    // 2b. Check para nueva señal
    if (!openPosition) {
      const now = currentKline.openTime;
      const canOpenNew = !lastSignalTime || (now - lastSignalTime) >= SIGNAL_COOLDOWN_MS;

      if (canOpenNew) {
        try {
          const tf4h = analyzeTimeframe(klines4h);
          const tf1h = analyzeTimeframe(klines1h);
          const tf30m = analyzeTimeframe(klines30m);
          const tf15m = analyzeTimeframe(klines15m);

          const signal = generateMTFSignal(tf4h, tf1h, tf30m, tf15m);

          if (signal.signal === 'LONG' || signal.signal === 'SHORT') {
            openPosition = {
              entryPrice: currentPrice,
              stopLoss: signal.stopLoss,
              takeProfit: signal.takeProfit,
              signal: signal.signal,
              openTime: currentKline.openTime,
              confidence: signal.confidence,
            };
          }
        } catch (e) {
          // Silently skip analysis errors
        }
      }
    }
  }

  console.log('\n\n' + '='.repeat(70));
  console.log('📊 RESULTADOS BACKTEST');
  console.log('='.repeat(70));

  const winRate = stats.totalTrades > 0 ? (stats.winTrades / stats.totalTrades * 100) : 0;
  const avgWin = stats.winTrades > 0 ? stats.totalGain / stats.winTrades : 0;
  const avgLoss = stats.lossTrades > 0 ? Math.abs(stats.totalLoss / stats.lossTrades) : 0;
  const profitFactor = stats.lossTrades > 0 
    ? Math.abs(stats.totalGain / stats.totalLoss) 
    : (stats.totalGain > 0 ? 999 : 0);
  const netPnL = stats.totalGain + stats.totalLoss;

  console.log(`\n📈 ESTADÍSTICAS GENERALES`);
  console.log(`├─ Total de trades: ${stats.totalTrades}`);
  console.log(`├─ Trades ganadores: ${stats.winTrades}`);
  console.log(`├─ Trades perdedores: ${stats.lossTrades}`);
  console.log(`└─ Win Rate: ${winRate.toFixed(2)}%`);
  
  console.log(`\n💰 GANANCIAS Y PÉRDIDAS`);
  console.log(`├─ Ganancia total: +${stats.totalGain.toFixed(3)}%`);
  console.log(`├─ Pérdida total: ${stats.totalLoss.toFixed(3)}%`);
  console.log(`├─ Promedio por win: +${avgWin.toFixed(3)}%`);
  console.log(`├─ Promedio por loss: -${avgLoss.toFixed(3)}%`);
  console.log(`├─ Max Win: +${stats.maxWin.toFixed(3)}%`);
  console.log(`├─ Max Loss: ${stats.maxLoss.toFixed(3)}%`);
  console.log(`├─ Profit Factor: ${profitFactor.toFixed(2)}`);
  console.log(`└─ NET PnL: ${netPnL > 0 ? '+' : ''}${netPnL.toFixed(3)}%`);

  // Resultados diarios
  console.log(`\n📅 ANÁLISIS DIARIO (primeros 10 días)`);
  let dayCount = 0;
  for (const [date, dayStats] of Object.entries(stats.dailyResults).sort()) {
    if (dayCount++ >= 10) break;
    const dayWR = dayStats.trades > 0 ? (dayStats.wins / dayStats.trades * 100).toFixed(0) : 0;
    console.log(`   ${date}: ${dayStats.trades} trades | WR ${dayWR}% | PnL ${dayStats.pnl > 0 ? '+' : ''}${dayStats.pnl.toFixed(2)}%`);
  }

  // Guardar resultados
  const filename = `logs/backtest_${symbol}_${startDate.replace(/-/g, '')}_${endDate.replace(/-/g, '')}.json`;
  
  try {
    if (!fs.existsSync('logs')) {
      fs.mkdirSync('logs', { recursive: true });
    }

    fs.writeFileSync(
      filename,
      JSON.stringify({
        symbol,
        period: { start: startDate, end: endDate },
        totalVelas: allKlines.length,
        stats: {
          totalTrades: stats.totalTrades,
          winTrades: stats.winTrades,
          lossTrades: stats.lossTrades,
          winRate: winRate.toFixed(2),
          totalGain: stats.totalGain.toFixed(3),
          totalLoss: stats.totalLoss.toFixed(3),
          avgWin: avgWin.toFixed(3),
          avgLoss: avgLoss.toFixed(3),
          maxWin: stats.maxWin.toFixed(3),
          maxLoss: stats.maxLoss.toFixed(3),
          profitFactor: profitFactor.toFixed(2),
          netPnL: netPnL.toFixed(3),
        },
        trades: stats.trades.slice(0, 500),
        dailyResults: stats.dailyResults,
      }, null, 2)
    );
    
    console.log(`\n✓ Resultados guardados en: ${filename}`);
  } catch (e) {
    console.error(`❌ Error guardando resultados:`, e.message);
  }

  // Análisis de viabilidad
  console.log('\n' + '='.repeat(70));
  console.log('🎯 ANÁLISIS DE VIABILIDAD');
  console.log('='.repeat(70));

  if (winRate < 45) {
    console.log(`\n❌ Win rate ${winRate.toFixed(2)}% es MUY BAJO (necesitas >55%)`);
    console.log(`   Recomendación: Revisa la estrategia antes de operar real`);
  } else if (winRate < 55) {
    console.log(`\n⚠️  Win rate ${winRate.toFixed(2)}% es MARGINAL (necesitas >55%)`);
    console.log(`   Recomendación: Implementa filtros adicionales`);
  } else if (winRate < 60) {
    console.log(`\n✅ Win rate ${winRate.toFixed(2)}% es ACEPTABLE (mínimo viable)`);
    console.log(`   Recomendación: Procede con cautela en demo`);
  } else {
    console.log(`\n✅ Win rate ${winRate.toFixed(2)}% es EXCELENTE`);
    console.log(`   Recomendación: Muy buena probabilidad de éxito`);
  }
  
  if (netPnL < -10) {
    console.log(`\n❌ PnL ${netPnL.toFixed(3)}% NEGATIVO: Estrategia pierde dinero`);
    console.log(`   Acción: NO operes en real`);
  } else if (netPnL < 0) {
    console.log(`\n⚠️  PnL ${netPnL.toFixed(3)}% ligeramente negativo`);
    console.log(`   Acción: Revisar y ajustar parámetros`);
  } else if (netPnL > 20) {
    console.log(`\n✅ PnL ${netPnL.toFixed(3)}% EXCELENTE: Estrategia muy rentable`);
    console.log(`   Acción: Procede con confianza en demo`);
  } else {
    console.log(`\n✅ PnL ${netPnL.toFixed(3)}% POSITIVO: Estrategia rentable`);
    console.log(`   Acción: Procede en demo`);
  }

  if (profitFactor > 2) {
    console.log(`\n✅ Profit Factor ${profitFactor.toFixed(2)} es EXCELENTE (>2 es muy bueno)`);
  } else if (profitFactor > 1.5) {
    console.log(`\n✅ Profit Factor ${profitFactor.toFixed(2)} es BUENO`);
  } else if (profitFactor > 1) {
    console.log(`\n⚠️  Profit Factor ${profitFactor.toFixed(2)} es MARGINAL`);
  }

  console.log('\n' + '='.repeat(70) + '\n');
}

// Main
const [, , symbol, startDate, endDate] = process.argv;

if (!symbol || !startDate || !endDate) {
  console.error('Uso: node scripts/backtest.js BTCUSDT 2024-01-01 2024-01-31');
  process.exit(1);
}

runBacktest(symbol, startDate, endDate).catch(e => {
  console.error('❌ Error en backtest:', e.message);
  process.exit(1);
});
