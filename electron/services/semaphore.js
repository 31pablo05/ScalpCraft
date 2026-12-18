// Estado manual del filtro de Estructura S/R
let srFilterState = 'gris'

// Pesos de cada filtro para el score
const WEIGHTS = {
  sesgo: 1.0,
  cruce: 1.5,
  dmi: 1.5,
  rsi: 1.0,
  cierre: 2.0,
  estructura: 1.5
}

// Umbrales (ver PROYECTO-SCALPCRAFT.md, sección 2.8)
const ADX_MIN = 20         // ADX > 20 = hay tendencia real
const ADX_CASI = 17        // ADX subiendo hacia 20 = amarillo
const RSI_EXTREMO = 75
const RSI_CERCA = 70

// IMPORTANTE: todos los filtros se evalúan A FAVOR de una dirección.
// Antes cada filtro era independiente de la dirección: un cruce BAJISTA o un
// DMI bajista ponían verde aunque el sesgo fuera LONG, y el score podía marcar
// HOT con señales que se contradecían entre sí.

/**
 * Filtro 1: Sesgo EMA 200 (filtro maestro, sale del 30m si hay datos)
 */
function evaluateSesgoEMA200(ind, dir) {
  if (!ind.sesgoBias) return { estado: 'gris', label: 'Sin datos', valor: '—' }
  if (!dir) return { estado: 'amarillo', label: `Neutro (${ind.sesgoTimeframe})`, valor: 'NEUTRO' }

  // 30m y 5m del mismo lado = alineados. Si el 5m todavía está del otro lado, amarillo.
  const alineado = !ind.sesgo5m || ind.sesgo5m === dir
  return {
    estado: alineado ? 'verde' : 'amarillo',
    label: `${dir === 'long' ? 'Alcista' : 'Bajista'} ${ind.sesgoTimeframe}${alineado ? '' : ' · 5m en contra'}`,
    valor: dir === 'long' ? 'LONG' : 'SHORT'
  }
}

/**
 * Filtro 2: Cruce EMA 12 / 21 a favor de la dirección
 */
function evaluateCruceEMA(ind, dir) {
  const { ema12, ema21, emaEstado, velasDesdeCruce, cruceReciente, convergiendo, lastClose } = ind
  if (!ema12 || !ema21 || !dir) return { estado: 'gris', label: 'Sin dirección', valor: '—' }

  const aFavor = (dir === 'long' && emaEstado === 'bull') || (dir === 'short' && emaEstado === 'bear')
  const hace = velasDesdeCruce === null ? '' : ` (hace ${velasDesdeCruce} velas)`

  if (aFavor && cruceReciente) return { estado: 'verde', label: `Cruce a favor${hace}`, valor: dir === 'long' ? '↑ BULL' : '↓ BEAR' }
  if (aFavor) return { estado: 'amarillo', label: `A favor pero viejo${hace}`, valor: 'TARDE' }

  // En contra: si se están juntando, el cruce a favor puede estar cerca
  const diffPercent = (Math.abs(ema12 - ema21) / lastClose) * 100
  if (convergiendo && diffPercent < 0.05) return { estado: 'amarillo', label: 'Cruce a favor inminente', valor: 'INMINENTE' }
  return { estado: 'rojo', label: 'Medias en contra', valor: 'EN CONTRA' }
}

/**
 * Filtro 3: DMI / ADX a favor de la dirección
 */
function evaluateDMI_ADX(ind, dir) {
  const { adx, pdi, mdi } = ind
  if (adx == null || pdi == null || mdi == null || !dir) return { estado: 'gris', label: 'Sin dirección', valor: '—' }

  const diAFavor = dir === 'long' ? pdi > mdi : mdi > pdi
  const fuerza = `ADX ${adx.toFixed(0)}`

  if (!diAFavor) return { estado: 'rojo', label: `DI en contra · ${fuerza}`, valor: 'EN CONTRA' }
  if (adx >= ADX_MIN) return { estado: 'verde', label: `DI a favor · ${fuerza}`, valor: 'FUERTE' }
  if (adx >= ADX_CASI) return { estado: 'amarillo', label: `DI a favor · ${fuerza} subiendo`, valor: 'MODERADO' }
  return { estado: 'rojo', label: `Sin tendencia · ${fuerza}`, valor: 'DÉBIL' }
}

/**
 * Filtro 4: RSI 14 — solo importa el extremo del lado al que vas a entrar
 */
function evaluateRSI(ind, dir) {
  const { rsi } = ind
  if (rsi == null) return { estado: 'gris', label: 'Sin datos', valor: '—' }
  const v = rsi.toFixed(1)
  // Distancia al extremo "peligroso" para esta dirección
  const nivel = dir === 'short' ? 100 - rsi : rsi
  if (!dir) {
    if (rsi >= RSI_EXTREMO || rsi <= 100 - RSI_EXTREMO) return { estado: 'rojo', label: 'En extremo', valor: v }
    return { estado: 'verde', label: 'Zona operativa', valor: v }
  }
  if (nivel >= RSI_EXTREMO) return { estado: 'rojo', label: dir === 'long' ? 'Sobrecomprado: tarde para long' : 'Sobrevendido: tarde para short', valor: v }
  if (nivel >= RSI_CERCA) return { estado: 'amarillo', label: 'Cerca del extremo', valor: v }
  return { estado: 'verde', label: 'Zona operativa', valor: v }
}

/**
 * Filtro 5: Cierre vs EMA 12 ⭐ — la última vela CERRADA cruzó la EMA 12 y cerró a favor
 */
function evaluateCierreVsEMA12(ind, dir) {
  const { candleVsEma12, lastClose, ema12 } = ind
  if (!lastClose || !ema12 || !dir) return { estado: 'gris', label: 'Sin dirección', valor: '—' }

  const esperado = dir === 'long' ? 'above' : 'below'
  if (candleVsEma12 === esperado) {
    return { estado: 'verde', label: `✓ Cerró ${dir === 'long' ? 'arriba' : 'abajo'} de la EMA 12`, valor: dir === 'long' ? '↑ LONG' : '↓ SHORT' }
  }
  if (candleVsEma12 !== 'none') {
    return { estado: 'rojo', label: 'Cerró del lado contrario', valor: 'EN CONTRA' }
  }
  const diffPercent = (Math.abs(lastClose - ema12) / ema12) * 100
  if (diffPercent < 0.05) return { estado: 'amarillo', label: 'Precio pegado a la EMA 12', valor: 'TOUCH' }
  return { estado: 'rojo', label: 'No tocó EMA 12', valor: 'NO TOUCH' }
}

/**
 * Evaluar Filtro 6: Estructura S/R (manual)
 */
function evaluateEstructuraSR(estado = srFilterState) {
  const labels = {
    verde: 'Nivel confirmado',
    amarillo: 'Nivel débil',
    rojo: 'Sin nivel',
    gris: 'No evaluado'
  }

  return {
    estado,
    label: labels[estado] || 'No evaluado',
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
/**
 * @param {Object} indicators
 * @param {Object} [opciones] srEstado: fuerza el estado del filtro S/R (el backtest usa 'gris'
 *   para no mezclar la lectura manual de hoy con velas históricas)
 */
function evaluateSemaphore(indicators, opciones = {}) {
  if (!indicators) {
    return null
  }

  try {
    // Evaluar cada filtro
    // La dirección sale del sesgo (filtro maestro). Sin sesgo claro no se opera.
    const direccion = indicators.sesgoBias === 'long' || indicators.sesgoBias === 'short'
      ? indicators.sesgoBias
      : null

    const filtros = {
      sesgo: evaluateSesgoEMA200(indicators, direccion),
      cruce: evaluateCruceEMA(indicators, direccion),
      dmi: evaluateDMI_ADX(indicators, direccion),
      rsi: evaluateRSI(indicators, direccion),
      cierre: evaluateCierreVsEMA12(indicators, direccion),
      estructura: evaluateEstructuraSR(opciones.srEstado ?? srFilterState)
    }

    const score = calculateScore(filtros)

    // HOT exige el filtro maestro en verde y la regla estrella (cierre EMA 12) en verde.
    // Sin dirección nunca pasa de COLD.
    let alerta = direccion ? getAlertLevel(score) : 'COLD'
    if (alerta === 'HOT' && (filtros.sesgo.estado !== 'verde' || filtros.cierre.estado !== 'verde')) {
      alerta = 'WARM'
    }

    // Contar por color
    const counts = countByColor(filtros)

    return {
      filtros,
      direccion,
      score,
      alerta,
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
  getSRFilter
}
