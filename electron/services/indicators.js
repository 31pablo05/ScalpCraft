const { EMA, SMA, ADX, RSI } = require('technicalindicators');

/**
 * Calcula todos los indicadores técnicos para un array de velas
 * @param {Array} candles - Array de velas con { time, open, high, low, close, volume }
 * @returns {Object|null} - Objeto con todos los indicadores o null si no hay suficientes datos
 */
function calculateIndicators(candles) {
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

    // ========== Posición del precio respecto a EMA 200 ==========
    let sesgoBias = 'neutral';
    if (ema200 !== null) {
      const diff = Math.abs(lastCandle.close - ema200);
      const diffPercent = (diff / ema200) * 100;

      if (diffPercent > 0.05) {
        sesgoBias = lastCandle.close > ema200 ? 'long' : 'short';
      } else {
        sesgoBias = 'neutral';
      }
    }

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
      crossover: crossover,
      sesgoBias: sesgoBias,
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
