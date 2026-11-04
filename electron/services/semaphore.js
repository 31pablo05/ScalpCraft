const { PESOS_INICIALES } = require('./db')
const { getPesos } = require('./trades')

// Estado manual del filtro de Estructura S/R
let srFilterState = 'gris'

const ALIAS_PESOS = {
  sesgo_ema200: 'sesgo',
  cruce_12_21: 'cruce',
  dmi_adx: 'dmi',
  cierre_ema12: 'cierre',
  estructura_sr: 'estructura',
}

let WEIGHTS = { ...PESOS_INICIALES }

function reloadWeights() {
  try {
    const next = { ...PESOS_INICIALES }
    for (const row of getPesos()) {
      const clave = ALIAS_PESOS[row.filtro] || row.filtro
      if (clave in next && Number.isFinite(Number(row.peso))) {
        next[clave] = Number(row.peso)
      }
    }
    WEIGHTS = next
  } catch (err) {
    console.error('[Semaphore] No se pudieron leer los pesos:', err.message)
  }
  return { ...WEIGHTS }
}

/**
 * Evaluar Filtro 1: Sesgo EMA 200
 */
function evaluateSesgoEMA200(indicators) {
  const { sesgoBias, lastClose, ema200 } = indicators
  
  if (!sesgoBias || !lastClose || !ema200) {
    return { estado: 'gris', label: 'Sin datos', valor: '—' }
  }

  // Calcular diferencia porcentual
  const diff = Math.abs(lastClose - ema200)
  const diffPercent = (diff / ema200) * 100

  if (sesgoBias === 'neutral' || diffPercent < 0.1) {
    return { 
      estado: 'amarillo', 
      label: 'Neutro', 
      valor: 'NEUTRO' 
    }
  }

  // Si hay un sesgo claro (>0.1%)
  return {
    estado: 'verde',
    label: sesgoBias === 'long' ? 'Alcista' : 'Bajista',
    valor: sesgoBias === 'long' ? 'LONG' : 'SHORT'
  }
}

/**
 * Evaluar Filtro 2: Cruce EMA 12 / 21
 */
function evaluateCruceEMA(indicators) {
  const { crossover, ema12, ema21, lastClose } = indicators
  
  if (!ema12 || !ema21 || !lastClose) {
    return { estado: 'gris', label: 'Sin datos', valor: '—' }
  }

  // Si hubo cruce confirmado en la última vela
  if (crossover === 'bull') {
    return { estado: 'verde', label: 'Cruce alcista', valor: '↑ BULL' }
  }
  if (crossover === 'bear') {
    return { estado: 'verde', label: 'Cruce bajista', valor: '↓ BEAR' }
  }

  // Calcular diferencia entre EMAs
  const diff = Math.abs(ema12 - ema21)
  const diffPercent = (diff / lastClose) * 100

  // Si están muy juntas (<0.05%), cruce inminente
  if (diffPercent < 0.05) {
    return { 
      estado: 'amarillo', 
      label: 'Próximo a cruzar', 
      valor: 'INMINENTE' 
    }
  }

  // Si están separadas (>0.05%)
  return { 
    estado: 'rojo', 
    label: 'Sin cruce', 
    valor: 'SEPARADAS' 
  }
}

/**
 * Evaluar Filtro 3: DMI / ADX
 */
function evaluateDMI_ADX(indicators) {
  const { adx, pdi, mdi } = indicators
  
  if (adx === null || adx === undefined || pdi === null || mdi === null) {
    return { estado: 'gris', label: 'Sin datos', valor: '—' }
  }

  // Determinar dirección dominante
  const isBullish = pdi > mdi
  const direction = isBullish ? 'Bull' : 'Bear'

  // ADX fuerte (>=25) con DI en dirección correcta
  if (adx >= 25) {
    return { 
      estado: 'verde', 
      label: `Fuerte ${direction}`, 
      valor: 'FUERTE' 
    }
  }

  // ADX moderado (18-25)
  if (adx >= 18) {
    return { 
      estado: 'amarillo', 
      label: `Moderado ${direction}`, 
      valor: 'MODERADO' 
    }
  }

  // ADX débil (<18)
  return { 
    estado: 'rojo', 
    label: 'Sin tendencia', 
    valor: 'DÉBIL' 
  }
}

/**
 * Evaluar Filtro 4: RSI 14
 */
function evaluateRSI(indicators) {
  const { rsi } = indicators
  
  if (rsi === null || rsi === undefined) {
    return { estado: 'gris', label: 'Sin datos', valor: '—' }
  }

  // Zona extrema peligrosa
  if (rsi >= 75) {
    return { 
      estado: 'rojo', 
      label: 'Sobrecomprado', 
      valor: `${rsi.toFixed(1)}` 
    }
  }
  if (rsi <= 25) {
    return { 
      estado: 'rojo', 
      label: 'Sobrevendido', 
      valor: `${rsi.toFixed(1)}` 
    }
  }

  // Zona de advertencia
  if ((rsi >= 70 && rsi < 75) || (rsi > 25 && rsi <= 30)) {
    return { 
      estado: 'amarillo', 
      label: 'Cerca de extremo', 
      valor: `${rsi.toFixed(1)}` 
    }
  }

  // Zona operativa (40-60 es ideal, pero 30-70 es aceptable)
  return { 
    estado: 'verde', 
    label: 'Zona operativa', 
    valor: `${rsi.toFixed(1)}` 
  }
}

/**
 * Evaluar Filtro 5: Cierre vs EMA 12 ⭐ (regla estrella)
 */
function evaluateCierreVsEMA12(indicators) {
  const { candleVsEma12, lastClose, ema12 } = indicators
  
  if (!candleVsEma12 || !lastClose || !ema12) {
    return { estado: 'gris', label: 'Sin datos', valor: '—' }
  }

  // Vela confirmada que tocó y cerró arriba
  if (candleVsEma12 === 'above') {
    return { 
      estado: 'verde', 
      label: '✓ Tocó y cerró arriba', 
      valor: '↑ LONG' 
    }
  }

  // Vela confirmada que tocó y cerró abajo
  if (candleVsEma12 === 'below') {
    return { 
      estado: 'verde', 
      label: '✓ Tocó y cerró abajo', 
      valor: '↓ SHORT' 
    }
  }

  // Verificar si el precio actual está muy cerca de la EMA12 (cruzando ahora)
  const diff = Math.abs(lastClose - ema12)
  const diffPercent = (diff / ema12) * 100

  if (diffPercent < 0.02) {
    return { 
      estado: 'amarillo', 
      label: 'Cruzando EMA12 ahora', 
      valor: 'TOUCH' 
    }
  }

  // No hay contacto con EMA12
  return { 
    estado: 'rojo', 
    label: 'No tocó EMA12', 
    valor: 'NO TOUCH' 
  }
}

/**
 * Evaluar Filtro 6: Estructura S/R (manual)
 */
function evaluateEstructuraSR() {
  const labels = {
    verde: 'Nivel confirmado',
    amarillo: 'Nivel débil',
    rojo: 'Sin nivel',
    gris: 'No evaluado'
  }

  return {
    estado: srFilterState,
    label: labels[srFilterState] || 'No evaluado',
    valor: 'Manual'
  }
}

/**
 * Convertir color a puntos según el peso
 */
function colorToPoints(estado, weight) {
  if (estado === 'verde') return weight * 1.0
  if (estado === 'amarillo') return weight * 0.5
  return 0 // rojo o gris
}

/**
 * Calcular score de confluencia
 */
function calculateScore(filtros) {
  let totalPoints = 0
  let maxPoints = 0

  // Filtro 1: Sesgo EMA 200
  maxPoints += WEIGHTS.sesgo
  totalPoints += colorToPoints(filtros.sesgo.estado, WEIGHTS.sesgo)

  // Filtro 2: Cruce 12/21
  maxPoints += WEIGHTS.cruce
  totalPoints += colorToPoints(filtros.cruce.estado, WEIGHTS.cruce)

  // Filtro 3: DMI/ADX
  maxPoints += WEIGHTS.dmi
  totalPoints += colorToPoints(filtros.dmi.estado, WEIGHTS.dmi)

  // Filtro 4: RSI
  maxPoints += WEIGHTS.rsi
  totalPoints += colorToPoints(filtros.rsi.estado, WEIGHTS.rsi)

  // Filtro 5: Cierre vs EMA12
  maxPoints += WEIGHTS.cierre
  totalPoints += colorToPoints(filtros.cierre.estado, WEIGHTS.cierre)

  // Filtro 6: Estructura S/R
  maxPoints += WEIGHTS.estructura
  totalPoints += colorToPoints(filtros.estructura.estado, WEIGHTS.estructura)

  // Calcular porcentaje
  const score = maxPoints > 0 ? (totalPoints / maxPoints) * 100 : 0
  return Math.round(score * 10) / 10 // redondear a 1 decimal
}

/**
 * Determinar nivel de alerta
 */
function getAlertLevel(score) {
  if (score >= 75) return 'HOT'
  if (score >= 50) return 'WARM'
  return 'COLD'
}

/**
 * Contar filtros por color
 */
function countByColor(filtros) {
  const estados = Object.values(filtros).map(f => f.estado)
  return {
    verdeCount: estados.filter(e => e === 'verde').length,
    amarilloCount: estados.filter(e => e === 'amarillo').length,
    rojoCount: estados.filter(e => e === 'rojo').length,
    grisCount: estados.filter(e => e === 'gris').length
  }
}

/**
 * Función principal: evaluar todos los filtros
 */
function evaluateSemaphore(indicators) {
  if (!indicators) {
    return null
  }

  reloadWeights()

  try {
    // Evaluar cada filtro
    const filtros = {
      sesgo: evaluateSesgoEMA200(indicators),
      cruce: evaluateCruceEMA(indicators),
      dmi: evaluateDMI_ADX(indicators),
      rsi: evaluateRSI(indicators),
      cierre: evaluateCierreVsEMA12(indicators),
      estructura: evaluateEstructuraSR()
    }

    // Calcular score
    const score = calculateScore(filtros)

    // Determinar alerta
    const alerta = getAlertLevel(score)

    // Contar por color
    const counts = countByColor(filtros)

    return {
      filtros,
      score,
      alerta,
      pesos: { ...WEIGHTS },
      verdeCount: counts.verdeCount,
      amarilloCount: counts.amarilloCount,
      rojoCount: counts.rojoCount,
      grisCount: counts.grisCount,
      evaluatedAt: Date.now()
    }
  } catch (err) {
    console.error('[Semaphore] Error evaluando filtros:', err.message)
    return null
  }
}

/**
 * Setear manualmente el filtro de Estructura S/R
 */
function setSRFilter(estado) {
  const validStates = ['verde', 'amarillo', 'rojo', 'gris']
  if (validStates.includes(estado)) {
    srFilterState = estado
    return true
  }
  return false
}

/**
 * Obtener el estado actual del filtro S/R
 */
function getSRFilter() {
  return srFilterState
}

module.exports = {
  evaluateSemaphore,
  setSRFilter,
  getSRFilter,
  reloadWeights,
}
