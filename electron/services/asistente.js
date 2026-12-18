// El "asistente de operación": traduce el semáforo a instrucciones concretas.
//
//   ENTRAR      → hay señal operable: dirección, entrada, stop, take profit y tamaño
//   ESPERAR     → no hay señal: qué filtros faltan
//   NO OPERAR   → el gestor de riesgo frena el día (meta cumplida, pérdida máxima, racha)
//   EN OPERACIÓN→ hay un trade abierto: cuánto va, cuánto falta al stop y al TP
//   SALIR       → el trade tocó el TP, el stop o se venció el tiempo máximo
//
// Usa EXACTAMENTE las mismas reglas que el backtest (planDeOperacion / maxVelas),
// así lo que medís en el backtest es lo que la app te pide hacer en vivo.
// No depende de Electron ni de la base de datos: se prueba con `npm test`.

const { planDeOperacion, OPCIONES_DEFECTO } = require('./backtest')

const COMISION_TAKER = 0.00055

const RIESGO_DEFECTO = {
  capitalUSDT: 1000,          // saldo de la cuenta (demo)
  riesgoPorTradeUSDT: 1.5,    // lo que perdés si toca el stop (comisiones incluidas)
  apalancamiento: 20,
  metaDiariaUSDT: 3,          // al llegar, la app sugiere cerrar el día
  maxPerdidaDiariaUSDT: 4.5,  // al llegar, NO OPERAR hasta mañana
  maxTradesDia: 5,
  maxPerdidasSeguidas: 2,     // dos stops seguidos = cortar (anti-revancha)
  alertasOperables: ['HOT'],  // solo HOT dispara ENTRAR; WARM queda como aviso
}

const NOMBRES_FILTRO = {
  sesgo: 'Sesgo EMA 200',
  cruce: 'Cruce EMA 12/21',
  dmi: 'DMI / ADX',
  rsi: 'RSI',
  cierre: 'Cierre vs EMA 12',
  estructura: 'Estructura S/R',
}

function normalizarRiesgo(cfg = {}) {
  const out = { ...RIESGO_DEFECTO }
  for (const k of Object.keys(RIESGO_DEFECTO)) {
    if (cfg[k] === undefined || cfg[k] === null || cfg[k] === '') continue
    if (k === 'alertasOperables') {
      const v = (Array.isArray(cfg[k]) ? cfg[k] : [cfg[k]]).filter((a) => a === 'HOT' || a === 'WARM')
      if (v.length) out[k] = v
    } else {
      const n = Number(cfg[k])
      if (Number.isFinite(n) && n > 0) out[k] = n
    }
  }
  out.apalancamiento = Math.min(Math.max(Math.round(out.apalancamiento), 1), 100)
  return out
}

/**
 * Tamaño de posición para que, si toca el stop, pierdas `riesgoUSDT` con comisiones.
 * pérdida = nocional × (distancia del stop % + comisión de entrada y salida)
 */
function calcularTamano({ entrada, stop, riesgoUSDT, apalancamiento, capitalUSDT }) {
  const distancia = Math.abs(entrada - stop) / entrada
  if (!(distancia > 0) || !(riesgoUSDT > 0)) return null
  const nocional = riesgoUSDT / (distancia + 2 * COMISION_TAKER)
  const margen = nocional / apalancamiento
  return {
    nocionalUSDT: redondear(nocional, 2),
    margenUSDT: redondear(margen, 2),
    cantidadBTC: redondear(nocional / entrada, 4), // Bybit acepta pasos de 0.001 BTC
    comisionUSDT: redondear(nocional * 2 * COMISION_TAKER, 3),
    margenSuficiente: capitalUSDT == null ? true : margen <= capitalUSDT,
  }
}

function redondear(n, d) {
  return n == null || !Number.isFinite(n) ? null : Math.round(n * 10 ** d) / 10 ** d
}

/**
 * Estado del día según tus trades cerrados de hoy (hora ARG) y las reglas de riesgo.
 * @param {Array} tradesHoy trades de hoy, cualquier estado, orden cronológico
 */
function estadoDelDia(tradesHoy = [], cfgEntrada = {}) {
  const cfg = normalizarRiesgo(cfgEntrada)
  const cerrados = tradesHoy.filter((t) => t.resultado && t.resultado !== 'abierta')
  const pnl = cerrados.reduce((a, t) => a + (Number(t.pnl_usdt) || 0), 0)
  let seguidas = 0
  for (const t of cerrados) seguidas = t.resultado === 'perdida' ? seguidas + 1 : 0

  let bloqueado = false
  let razon = null
  if (pnl <= -cfg.maxPerdidaDiariaUSDT) { bloqueado = true; razon = `Llegaste a la pérdida máxima del día (${redondear(pnl, 2)} USDT). Mañana se sigue.` }
  else if (seguidas >= cfg.maxPerdidasSeguidas) { bloqueado = true; razon = `${seguidas} pérdidas seguidas. Cortá por hoy: es cuando más se opera por revancha.` }
  else if (cerrados.length >= cfg.maxTradesDia) { bloqueado = true; razon = `Ya hiciste ${cerrados.length} trades hoy (máximo ${cfg.maxTradesDia}).` }
  else if (pnl >= cfg.metaDiariaUSDT) { bloqueado = true; razon = `¡Meta cumplida! +${redondear(pnl, 2)} USDT. Cerrá por hoy y protegé la ganancia.` }

  return {
    pnlHoyUSDT: redondear(pnl, 2),
    tradesHoy: cerrados.length,
    perdidasSeguidas: seguidas,
    metaDiariaUSDT: cfg.metaDiariaUSDT,
    maxPerdidaDiariaUSDT: cfg.maxPerdidaDiariaUSDT,
    progresoMeta: redondear(Math.max(0, Math.min(1, pnl / cfg.metaDiariaUSDT)), 2),
    bloqueado,
    razon,
  }
}

/**
 * Qué hacer con un trade abierto al precio actual.
 * Mismas reglas que el backtest: TP, stop o tiempo máximo (maxVelas × 5 min).
 */
function evaluarTradeAbierto(trade, precio, ahoraMs = Date.now()) {
  if (!trade || !(precio > 0)) return null
  const entrada = trade.precio_entrada
  const stop = trade.stop_loss ?? trade.precio_stop
  const target = trade.take_profit ?? trade.precio_target
  const largo = trade.direccion !== 'short'
  const signo = largo ? 1 : -1
  const riesgo = Math.abs(entrada - stop)
  const rActual = riesgo > 0 ? ((precio - entrada) * signo) / riesgo : null
  const minutos = (ahoraMs - new Date(trade.fecha_hora).getTime()) / 60000
  const maxMin = OPCIONES_DEFECTO.maxVelas * 5

  let accion = 'EN_OPERACION'
  let motivo = null
  let mensaje = 'Dejá correr el trade. No muevas el stop ni el take profit.'
  if (stop && (largo ? precio <= stop : precio >= stop)) {
    accion = 'SALIR'; motivo = 'stop'; mensaje = 'Tocó el STOP. Cerrá la posición y registrá la salida. Es parte del plan.'
  } else if (target && (largo ? precio >= target : precio <= target)) {
    accion = 'SALIR'; motivo = 'target'; mensaje = '¡Tocó el TAKE PROFIT! Cerrá la posición y registrá la salida.'
  } else if (minutos >= maxMin) {
    accion = 'SALIR'; motivo = 'tiempo'; mensaje = `Pasaron ${Math.round(minutos)} min sin tocar stop ni TP. El plan dice cerrar a mercado.`
  }

  return {
    accion,
    motivo,
    mensaje,
    direccion: trade.direccion,
    entrada,
    stop,
    target,
    precio,
    rActual: redondear(rActual, 2),
    distanciaStopPct: stop ? redondear((Math.abs(precio - stop) / precio) * 100, 3) : null,
    distanciaTargetPct: target ? redondear((Math.abs(target - precio) / precio) * 100, 3) : null,
    minutosAbierto: Math.round(minutos),
    minutosRestantes: Math.max(0, Math.round(maxMin - minutos)),
  }
}

/**
 * Arma la instrucción principal para mostrar en la app.
 */
function construirAsistente({ semaphore, indicators, vela, tradeAbierto, precio, tradesHoy, riesgo, veto }) {
  const cfg = normalizarRiesgo(riesgo)
  const dia = estadoDelDia(tradesHoy, cfg)
  const base = { dia, riesgo: cfg, generadoEn: Date.now() }

  if (tradeAbierto) {
    return { ...base, ...evaluarTradeAbierto(tradeAbierto, precio || indicators?.lastClose), tradeId: tradeAbierto.id }
  }

  const faltan = semaphore?.filtros
    ? Object.entries(semaphore.filtros).filter(([, f]) => f.estado !== 'verde').map(([k, f]) => ({ filtro: NOMBRES_FILTRO[k] || k, estado: f.estado, detalle: f.label }))
    : []

  if (veto) return { ...base, accion: 'NO_OPERAR', mensaje: 'Veto del día activo (noticia o evento). Hoy no se opera.', faltan }
  if (dia.bloqueado) return { ...base, accion: 'NO_OPERAR', mensaje: dia.razon, faltan }

  const dir = semaphore?.direccion
  const operable = dir && cfg.alertasOperables.includes(semaphore.alerta)
  if (!operable) {
    const mensaje = !dir
      ? 'Sin sesgo claro (precio pegado a la EMA 200). No se opera.'
      : semaphore.alerta === 'WARM'
        ? `Se está armando un ${dir.toUpperCase()}. Esperá el cierre de vela que lo confirme.`
        : 'Sin señal. Esperá: no forzar entradas también es la estrategia.'
    return { ...base, accion: 'ESPERAR', direccion: dir || null, alerta: semaphore?.alerta || 'COLD', score: semaphore?.score ?? null, mensaje, faltan }
  }

  const entrada = vela?.close ?? indicators?.lastClose
  const plan = planDeOperacion({ direccion: dir, entrada, ema12: indicators?.ema12, vela: vela || indicators?.lastCandle || {} })
  if (!plan) {
    return { ...base, accion: 'ESPERAR', direccion: dir, alerta: semaphore.alerta, score: semaphore.score, faltan,
      mensaje: 'Hay señal pero el stop queda demasiado cerca o demasiado lejos de la EMA 12: la comisión no lo justifica. Se deja pasar.' }
  }
  const tamano = calcularTamano({ entrada, stop: plan.stop, riesgoUSDT: cfg.riesgoPorTradeUSDT, apalancamiento: cfg.apalancamiento, capitalUSDT: cfg.capitalUSDT })
  const gananciaNeta = tamano ? tamano.nocionalUSDT * (Math.abs(plan.target - entrada) / entrada) - tamano.comisionUSDT : null
  return {
    ...base,
    accion: 'ENTRAR',
    direccion: dir,
    alerta: semaphore.alerta,
    score: semaphore.score,
    entrada: redondear(entrada, 1),
    stop: redondear(plan.stop, 1),
    target: redondear(plan.target, 1),
    stopPct: redondear(plan.stopPct, 3),
    tamano,
    perdidaSiStopUSDT: cfg.riesgoPorTradeUSDT,
    gananciaSiTargetUSDT: redondear(gananciaNeta, 2),
    validaHasta: vela ? (vela.time + 600) * 1000 : null, // vale hasta el cierre de la vela siguiente
    mensaje: `Entrá ${dir === 'long' ? 'LONG' : 'SHORT'} a mercado. Poné el stop y el take profit apenas entres.`,
    faltan,
  }
}

module.exports = { RIESGO_DEFECTO, normalizarRiesgo, calcularTamano, estadoDelDia, evaluarTradeAbierto, construirAsistente }
