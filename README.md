# SCALP.PRO v2 — MTF Crypto Scalping Terminal

Terminal de scalping con estrategia Multi-Timeframe (1H / 15M / 5M) e integración con BingX Perpetual Futures Demo.

---

## Instalación

```bash
# 1. Descomprimir
unzip scalp-pro-v2.zip && cd scalp-pro-v2

# 2. Instalar dependencias
npm install

# 3. Arrancar
npm start

# Abrir → http://localhost:3000
```

---

## Configurar BingX Demo (primera vez)

### Paso 1 — Crear API Key en BingX
1. Entrá a bingx.com → Perfil → API Management → Create API
2. Permisos: ✅ Read + ✅ Perpetual Futures Trading
3. IP Restrictions: Unrestricted
4. Guardá el API Key y Secret Key (el secret solo se muestra una vez)

### Paso 2 — Configurar en la app
1. Abrí http://localhost:3000
2. Bajá al panel ⚡ BINGX DEMO TRADING
3. Pegá API Key y Secret Key → GUARDAR KEYS
4. BingX se activa automáticamente ✅

### Próximas veces
Las keys quedan en config.json. Al hacer "npm start" BingX arranca activo solo.

---

## Cómo funciona

### Estrategia MTF (3 pasos)
- Paso 1 / 1H  → Tendencia EMA (ALCISTA / BAJISTA / FLAT)
- Paso 2 / 15M → Confirmación MACD + RSI en la misma dirección
- Paso 3 / 5M  → Timing de entrada (score mínimo 4/5 condiciones)

Solo opera cuando los 3 pasos coinciden.

### Pares monitoreados
BTC · ETH · SOL · BNB · ADA · XRP (los 6 en paralelo, 24/7)

### Parámetros de trading
- Apalancamiento: 3x
- USDT por operación: $100
- SL: ATR 15M × 1.5
- TP: ATR 15M × 3.0 (ratio 1:2)

### Una sola operación por par
Cuando hay una posición abierta en un par, ese par queda bloqueado.
Recién se desbloquea cuando el precio toca el SL o el TP.

---

## Archivos importantes
- config.json       → API keys y configuración
- logs/signals.csv  → Historial de señales con resultado (descargable desde la app)
- logs/signals.json → Mismo historial en JSON

---

## Comandos
- npm start      → producción
- npm run dev    → desarrollo con auto-reload

---

## Notas técnicas
- Datos de mercado: Binance API pública (sin key)
- Órdenes: BingX Perpetual Futures Demo (VST)
- Puerto: 3000 (configurable con variable PORT)
- Node.js 18+ requerido
