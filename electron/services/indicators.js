const { EMA, SMA, ADX, RSI, ATR } = require('technicalindicators');

/**
 * Calcula todos los indicadores técnicos para un array de velas
 * @param {Array} candles - Array de velas con { time, open, high, low, close, volume }
 * @returns {Object|null} - Objeto con todos los indicadores o null si no hay suficientes datos
 */
// Cuántas velas hacia atrás cuenta un cruce 12/21 como "reciente"
const VELAS_CRUCE_RECIENTE = 6;

/**
 * Sesgo macro según la SMA 200 de un timeframe (precio arriba = long, abajo = short).
 * Margen de 0.05% para no cambiar de sesgo por ruido pegado a la media.
 */
function sesgoSMA200(candles) {
  if (!candles || candles.length < 200) return { sesgo: null, sma200: null };
  const closes = candles.map(c => c.close);
  const sma = SMA.calculate({ period: 200, values: closes });
  const sma200 = sma[sma.length - 1];
  const close = closes[closes.length - 1];
  const diffPercent = (Math.abs(close - sma200) / sma200) * 100;
  let sesgo = 'neutral';
  if (diffPercent > 0.05) sesgo = close > sma200 ? 'long' : 'short';
  return { sesgo, sma200 };
}

/**
 * @param {Array} candles - velas de 5m CERRADAS
 * @param {Array} [candles30m] - velas de 30m cerradas para el sesgo (estrategia multi-timeframe)
 */
function calculateIndicators(candles, candles30m = null) {
  // Validar entrada
  if (!candles || !Array.isArray(candles) || candles.length < 50) {
    return null;
  }

  try {
    // Extraer arrays de precios
    const closes = candles.map(c => c.close);
    const highs = candles.map(c => c.high);
    const lows = candles.map(c => c.low);
    const lastCandle = candles[candles.length - 1];

    // ========== EMA 12 ==========
    const ema12Array = EMA.calculate({
      period: 12,
      values: closes
    });
    const ema12Current = ema12Array[ema12Array.length - 1];
    const ema12Previous = ema12Array[ema12Array.length - 2];

    // ========== EMA 21 ==========
    const ema21Array = EMA.calculate({
      period: 21,
      values: closes
    });
    const ema21Current = ema21Array[ema21Array.length - 1];
    const ema21Previous = ema21Array[ema21Array.length - 2];

    // ========== SMA 200 (EMA 200 pero simple) ==========
    const sma200Array = SMA.calculate({
      period: 200,
      values: closes
    });
    const ema200 = sma200Array.length > 0 ? sma200Array[sma200Array.length - 1] : null;

    // ========== DMI + ADX ==========
    const adxResults = ADX.calculate({
      high: highs,
      low: lows,
      close: closes,
      period: 14
    });
    const lastADX = adxResults.length > 0 ? adxResults[adxResults.length - 1] : null;
    const pdi = lastADX ? lastADX.pdi : null;
    const mdi = lastADX ? lastADX.mdi : null;
    const adx = lastADX ? lastADX.adx : null;

    // ========== RSI 14 ==========
    const rsiArray = RSI.calculate({
      values: closes,
      period: 14
    });
    const rsi = rsiArray.length > 0 ? Math.round(rsiArray[rsiArray.length - 1] * 100) / 100 : null;

    // ========== ATR 14 (volatilidad) ==========
    // Sirve para comparar el stop con la volatilidad real: un stop más chico que
    // ~1 ATR de 5m suele saltar por ruido. Se guarda en cada trade/señal.
    const atrArray = ATR.calculate({ high: highs, low: lows, close: closes, period: 14 });
    const atr = atrArray.length > 0 ? atrArray[atrArray.length - 1] : null;
    const atrPct = atr != null ? Math.round((atr / lastCandle.close) * 10000) / 100 : null;

    // ========== Estado y antigüedad del cruce 12/21 ==========
    // Antes solo se detectaba el cruce en la vela exacta: el filtro quedaba verde
    // 5 minutos y después rojo aunque la tendencia siguiera. Ahora se sabe de qué lado
    // está la 12 y hace cuántas velas cruzó.
    const off = ema12Array.length - ema21Array.length; // EMA12 arranca antes
    let emaEstado = ema12Current > ema21Current ? 'bull' : ema12Current < ema21Current ? 'bear' : 'flat';
    let velasDesdeCruce = null;
    for (let i = ema21Array.length - 1, n = 0; i > 0 && n <= 50; i--, n++) {
      const ahora = ema12Array[i + off] - ema21Array[i];
      const antes = ema12Array[i - 1 + off] - ema21Array[i - 1];
      if ((ahora > 0) !== (antes > 0)) { velasDesdeCruce = n; break; }
    }
    const separacionAnterior = Math.abs(ema12Previous - ema21Previous);
    const convergiendo = Math.abs(ema12Current - ema21Current) < separacionAnterior;

    // ========== Detección de cruce EMA 12 / EMA 21 ==========
    let crossover = 'none';
    if (ema12Previous && ema21Previous) {
      const wasBelowPrevious = ema12Previous < ema21Previous;
      const isAboveNow = ema12Current > ema21Current;
      const wasAbovePrevious = ema12Previous > ema21Previous;
      const isBelowNow = ema12Current < ema21Current;

      if (wasBelowPrevious && isAboveNow) {
        crossover = 'bull'; // cruce alcista
      } else if (wasAbovePrevious && isBelowNow) {
        crossover = 'bear'; // cruce bajista
      }
    }

    // ========== Sesgo: 30m manda (regla multi-timeframe), 5m confirma ==========
    const sesgo5 = sesgoSMA200(candles);
    const sesgo30 = sesgoSMA200(candles30m);
    const sesgoBias = sesgo30.sesgo ?? sesgo5.sesgo ?? 'neutral';
    const sesgoTimeframe = sesgo30.sesgo ? '30m' : '5m';

    // ========== Vela atravesada por EMA 12 ==========
    let candleVsEma12 = 'none';
    if (ema12Current) {
      const touchedFromBelow = lastCandle.low < ema12Current && lastCandle.close > ema12Current;
      const touchedFromAbove = lastCandle.high > ema12Current && lastCandle.close < ema12Current;

      if (touchedFromBelow) {
        candleVsEma12 = 'above'; // tocó desde abajo y cerró arriba
      } else if (touchedFromAbove) {
        candleVsEma12 = 'below'; // tocó desde arriba y cerró abajo
      }
    }

    // ========== Resultado final ==========
    return {
      ema12: ema12Current,
      ema21: ema21Current,
      ema200: ema200,
      pdi: pdi,
      mdi: mdi,
      adx: adx,
      rsi: rsi,
      atr,
      atrPct,
      crossover: crossover,
      emaEstado,
      velasDesdeCruce,
      cruceReciente: velasDesdeCruce !== null && velasDesdeCruce <= VELAS_CRUCE_RECIENTE,
      convergiendo,
      sesgoBias: sesgoBias,
      sesgoTimeframe,
      sesgo5m: sesgo5.sesgo,
      sesgo30m: sesgo30.sesgo,
      sma200_30m: sesgo30.sma200,
      candleVsEma12: candleVsEma12,
      lastClose: lastCandle.close,
      lastCandle: lastCandle,
      calculatedAt: Date.now()
    };

  } catch (err) {
    console.error('[Indicators] Error calculando indicadores:', err.message);
    return null;
  }
}

module.exports = {
  calculateIndicators
};
