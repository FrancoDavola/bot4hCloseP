// src/config.js — Persistent config (API keys, trading params)
const fs   = require('fs');
const path = require('path');

const CONFIG_FILE = path.join(__dirname, '../config.json');

const DEFAULTS = {
  bingx: {
    apiKey:    '',
    secretKey: '',
    enabled:   false,  // auto-set to true when keys are saved
    demo:      true,
  },
  trading: {
    leverage:    3,
    usdtPerTrade: 100,
    autoTrade:   true,
    pairs: ['BTCUSDT','ETHUSDT','SOLUSDT','BNBUSDT','ADAUSDT','XRPUSDT'],
  },
};

function load() {
  if (!fs.existsSync(CONFIG_FILE)) return JSON.parse(JSON.stringify(DEFAULTS));
  try {
    const saved = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    return {
      bingx:   { ...DEFAULTS.bingx,   ...saved.bingx },
      trading: { ...DEFAULTS.trading, ...saved.trading },
    };
  } catch(e) {
    return JSON.parse(JSON.stringify(DEFAULTS));
  }
}

function save(cfg) {
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2));
}

function get() { return load(); }

function update(partial) {
  const current = load();
  const merged  = {
    bingx:   { ...current.bingx,   ...(partial.bingx   || {}) },
    trading: { ...current.trading, ...(partial.trading  || {}) },
  };
  save(merged);
  return merged;
}

module.exports = { get, update, CONFIG_FILE };
