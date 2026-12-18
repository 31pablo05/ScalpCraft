const { getDB } = require('./db')
const { contextoHorario, bloqueHorario } = require('./sesiones')
const { wilson } = require('./estadistica')

// Columnas que el renderer puede escribir. Todo lo demás se ignora:
// evita SQL armado con nombres de columna arbitrarios que llegan por IPC.
const COLUMNAS_TRADE = new Set([
  'fecha_hora', 'modo', 'estrategia', 'direccion', 'timeframe_entrada', 'timeframe_sesgo',
  'sesgo_ema200', 'cruce_12_21', 'dmi_confirma', 'adx_valor', 'rsi_valor', 'rsi_en_extremo',
  'cierre_confirmado_ema12', 'score_confluencia', 'semaforos_verdes', 'filtros_verdes',
  'estado_semaforos', 'precio_entrada', 'precio_stop', 'precio_target', 'stop_loss',
  'take_profit', 'ratio_rb', 'apalancamiento', 'monto_usdt', 'resultado', 'pnl_usdt',
  'pnl_percent', 'r_multiple', 'comision_usdt', 'precio_salida', 'fundamental_veto',
  'notas', 'motivo_cierre', 'duracion_minutos', 'fecha_hora_cierre', 'sigue_plan', 'captura_path',
  'hora_arg', 'dia_semana', 'sesion', 'atr_pct', 'stop_pct', 'funding_rate', 'open_interest',
  'mfe_r', 'mae_r',
])

const RESULTADOS = new Set(['abierta', 'ganada', 'perdida', 'breakeven'])
const MODOS = new Set(['demo', 'real'])

// Comisión taker de Bybit en perpetuos USDT (0.055% por lado, nivel VIP 0).
// Se aplica sobre el NOCIONAL (margen × apalancamiento), entrada + salida.
const COMISION_TAKER = 0.00055

function filtrarCampos(campos) {
  const limpio = {}
  for (const [k, v] of Object.entries(campos || {})) {
    if (!COLUMNAS_TRADE.has(k) || v === undefined) continue
    // SQLite no guarda objetos: los serializamos (ej. estado_semaforos)
    limpio[k] = v !== null && typeof v === 'object' ? JSON.stringify(v) : v
  }
  if (limpio.resultado && !RESULTADOS.has(limpio.resultado)) {
    throw new Error(`Resultado inválido: ${limpio.resultado}`)
  }
  if (limpio.modo && !MODOS.has(limpio.modo)) {
    throw new Error(`Modo inválido: ${limpio.modo}`)
  }
  return limpio
}

/**
 * Guardar un nuevo trade
 */
function saveTrade(tradeData) {
  const db = getDB()
  const data = filtrarCampos({
    fecha_hora: new Date().toISOString(),
    modo: 'demo',
    resultado: 'abierta',
    ...tradeData,
  })

  const entrada = Number(data.precio_entrada)
  const stop = Number(data.stop_loss)
  if (!(entrada > 0) || !(stop > 0)) {
    throw new Error('Entrada y stop son obligatorios')
  }
  if (data.direccion === 'long' && stop >= entrada) {
    throw new Error('En un LONG el stop tiene que estar por debajo de la entrada')
  }
  if (data.direccion === 'short' && stop <= entrada) {
    throw new Error('En un SHORT el stop tiene que estar por encima de la entrada')
  }

  // Contexto horario calculado acá (no en el renderer) para que sea siempre hora ARG
  const ctx = contextoHorario(data.fecha_hora)
  data.hora_arg = ctx.hora_arg
  data.dia_semana = ctx.dia_semana
  data.sesion = ctx.sesion
  data.stop_pct = Math.round((Math.abs(entrada - stop) / entrada) * 100000) / 1000

  // Mantener sincronizadas las columnas "viejas" del esquema original
  data.precio_stop = data.stop_loss
  if (data.take_profit != null) data.precio_target = data.take_profit
  if (data.filtros_verdes != null) data.semaforos_verdes = data.filtros_verdes

  const cols = Object.keys(data)
  const stmt = db.prepare(
    `INSERT INTO trades (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`
  )
  return stmt.run(...cols.map(c => data[c])).lastInsertRowid
}

/**
 * Actualizar un trade existente (solo columnas permitidas)
 */
function updateTrade(id, fields) {
  const db = getDB()
  const data = filtrarCampos(fields)
  const keys = Object.keys(data)
  if (keys.length === 0) {
    return { ok: false, error: 'No hay campos válidos para actualizar' }
  }

  const setClause = keys.map(key => `${key} = ?`).join(', ')
  const result = db.prepare(`UPDATE trades SET ${setClause} WHERE id = ?`)
    .run(...keys.map(k => data[k]), id)

  return { ok: true, changes: result.changes }
}

/**
 * Calcula el resultado de cerrar un trade a un precio dado.
 * - r_multiple: cuántas "R" (riesgo inicial) ganaste o perdiste. Es la métrica que
 *   permite comparar trades de distinto tamaño y medir el edge real.
 * - pnl_usdt: neto de comisiones si se conoce el margen (monto_usdt).
 */
function calcularCierre(trade, precioSalida) {
  const entrada = trade.precio_entrada
  const stop = trade.stop_loss ?? trade.precio_stop
  const signo = trade.direccion === 'short' ? -1 : 1
  const movimiento = (precioSalida - entrada) * signo
  const riesgo = Math.abs(entrada - stop)

  const r_multiple = riesgo > 0 ? movimiento / riesgo : null
  const apalancamiento = trade.apalancamiento || 1
  const pnl_percent = (movimiento / entrada) * 100 * apalancamiento // % sobre el margen

  let pnl_usdt = null
  let comision_usdt = null
  let r_neto = r_multiple
  if (trade.monto_usdt > 0) {
    const nocional = trade.monto_usdt * apalancamiento
    comision_usdt = nocional * COMISION_TAKER * 2
    pnl_usdt = nocional * (movimiento / entrada) - comision_usdt
    // R NETO: el resultado en USDT dividido por lo que arriesgabas al stop.
    // Con stops chicos y 20x, la comisión se come una parte grande de cada R.
    const riesgoUSDT = nocional * (riesgo / entrada)
    if (riesgoUSDT > 0) r_neto = pnl_usdt / riesgoUSDT
  }

  const redondear = (n, d) => (n == null ? null : Math.round(n * 10 ** d) / 10 ** d)
  return {
    r_multiple: redondear(r_neto, 2),
    pnl_percent: redondear(pnl_percent, 2),
    pnl_usdt: redondear(pnl_usdt, 4),
    comision_usdt: redondear(comision_usdt, 4),
  }
}

/**
 * Cerrar un trade: calcula R, PnL y duración en el main process.
 * pnlManual (opcional) pisa el PnL calculado, por ejemplo con el dato exacto de Bybit.
 */
function closeTrade(id, { precio_salida, pnl_usdt: pnlManual, motivo_cierre, sigue_plan } = {}, velas5m = []) {
  const db = getDB()
  const trade = db.prepare('SELECT * FROM trades WHERE id = ?').get(id)
  if (!trade) throw new Error(`Trade ${id} no existe`)
  if (trade.resultado !== 'abierta') throw new Error(`El trade ${id} ya está cerrado`)

  const salida = Number(precio_salida)
  if (!(salida > 0)) throw new Error('Precio de salida inválido')

  const calc = calcularCierre(trade, salida)
  const hayManual = pnlManual !== undefined && pnlManual !== null && pnlManual !== '' && Number.isFinite(Number(pnlManual))
  const pnl = hayManual ? Number(pnlManual) : calc.pnl_usdt

  // Si el PnL real de Bybit pisa al estimado, el R tiene que salir de ese PnL real
  if (hayManual && trade.monto_usdt > 0) {
    const stop = trade.stop_loss ?? trade.precio_stop
    const riesgoUSDT = trade.monto_usdt * (trade.apalancamiento || 1) *
      (Math.abs(trade.precio_entrada - stop) / trade.precio_entrada)
    if (riesgoUSDT > 0) calc.r_multiple = Math.round((pnl / riesgoUSDT) * 100) / 100
  }

  // El resultado sale de los números, no de un botón: evita registrar como
  // "ganada" algo que en realidad perdió por comisiones.
  const base = pnl ?? calc.r_multiple
  let resultado = 'breakeven'
  if (base != null && Math.abs(calc.r_multiple ?? 0) >= 0.1) {
    resultado = base > 0 ? 'ganada' : 'perdida'
  }

  const cierre = new Date()
  const duracion = (cierre - new Date(trade.fecha_hora)) / 60000
  const excursion = calcularExcursion(trade, velas5m, cierre)

  return updateTrade(id, {
    precio_salida: salida,
    resultado,
    pnl_usdt: pnl,
    pnl_percent: calc.pnl_percent,
    r_multiple: calc.r_multiple,
    comision_usdt: calc.comision_usdt,
    motivo_cierre: motivo_cierre || null,
    sigue_plan: sigue_plan === undefined ? null : (sigue_plan ? 1 : 0),
    fecha_hora_cierre: cierre.toISOString(),
    duracion_minutos: Math.round(duracion * 10) / 10,
    mfe_r: excursion.mfe_r,
    mae_r: excursion.mae_r,
  })
}

/**
 * Máxima excursión a favor (MFE) y en contra (MAE) en R, con las velas de 5m
 * que hubo entre la entrada y la salida. Responde preguntas como "¿mis perdedoras
 * llegaron a ir +1R a favor antes de darse vuelta?" (→ mover a breakeven).
 */
function calcularExcursion(trade, velas5m, cierre) {
  const stop = trade.stop_loss ?? trade.precio_stop
  const riesgo = Math.abs(trade.precio_entrada - stop)
  if (!(riesgo > 0) || !velas5m?.length) return { mfe_r: null, mae_r: null }
  // Solo velas que empiezan en o después de la entrada: la vela donde se entró
  // tiene parte de su rango ANTES de la posición y no se puede separar
  const desde = new Date(trade.fecha_hora).getTime() / 1000
  const hasta = cierre.getTime() / 1000
  const velas = velas5m.filter((v) => v.time >= desde && v.time <= hasta)
  if (!velas.length) return { mfe_r: null, mae_r: null }
  const largo = trade.direccion !== 'short'
  let mfe = 0, mae = 0
  for (const v of velas) {
    mfe = Math.max(mfe, (largo ? v.high - trade.precio_entrada : trade.precio_entrada - v.low) / riesgo)
    mae = Math.max(mae, (largo ? trade.precio_entrada - v.low : v.high - trade.precio_entrada) / riesgo)
  }
  return { mfe_r: Math.round(mfe * 100) / 100, mae_r: Math.round(mae * 100) / 100 }
}

/**
 * Obtener trades con filtros
 */
function getTrades(filtros = {}) {
  const db = getDB()
  
  const { modo, resultado } = filtros || {}
  const limit = Math.min(Math.max(parseInt(filtros?.limit, 10) || 100, 1), 5000)
  const offset = Math.max(parseInt(filtros?.offset, 10) || 0, 0)
  
  let query = 'SELECT * FROM trades WHERE 1=1'
  const params = []

  if (modo) {
    query += ' AND modo = ?'
    params.push(modo)
  }

  if (resultado) {
    query += ' AND resultado = ?'
    params.push(resultado)
  }

  query += ' ORDER BY fecha_hora DESC LIMIT ? OFFSET ?'
  params.push(limit, offset)

  const stmt = db.prepare(query)
  return stmt.all(...params)
}

/**
 * Obtener estadísticas de trades
 */
function getStats(modo = 'demo') {
  const db = getDB()

  // Conteos básicos
  const countsStmt = db.prepare(`
    SELECT 
      COUNT(*) as total,
      SUM(CASE WHEN resultado = 'ganada' THEN 1 ELSE 0 END) as ganadas,
      SUM(CASE WHEN resultado = 'perdida' THEN 1 ELSE 0 END) as perdidas,
      SUM(CASE WHEN resultado = 'breakeven' THEN 1 ELSE 0 END) as breakeven,
      SUM(CASE WHEN resultado = 'abierta' THEN 1 ELSE 0 END) as abiertas
    FROM trades
    WHERE modo = ?
  `)
  const counts = countsStmt.get(modo)

  // PnL
  const pnlStmt = db.prepare(`
    SELECT 
      COALESCE(SUM(pnl_usdt), 0) as pnlTotal,
      COALESCE(AVG(CASE WHEN resultado != 'abierta' THEN pnl_usdt END), 0) as pnlPromedio,
      COALESCE(MAX(pnl_usdt), 0) as mejorTrade,
      COALESCE(MIN(pnl_usdt), 0) as peorTrade
    FROM trades
    WHERE modo = ? AND pnl_usdt IS NOT NULL
  `)
  const pnl = pnlStmt.get(modo)

  // Scores
  const scoresStmt = db.prepare(`
    SELECT 
      COALESCE(AVG(CASE WHEN resultado = 'ganada' THEN score_confluencia END), 0) as avgScoreGanadas,
      COALESCE(AVG(CASE WHEN resultado = 'perdida' THEN score_confluencia END), 0) as avgScorePerdidas
    FROM trades
    WHERE modo = ? AND score_confluencia IS NOT NULL
  `)
  const scores = scoresStmt.get(modo)

  // Winrate por cierre confirmado
  const cierreStmt = db.prepare(`
    SELECT 
      cierre_confirmado_ema12,
      COUNT(*) as total,
      SUM(CASE WHEN resultado = 'ganada' THEN 1 ELSE 0 END) as ganadas
    FROM trades
    WHERE modo = ? AND resultado IN ('ganada', 'perdida')
    GROUP BY cierre_confirmado_ema12
  `)
  const cierreData = cierreStmt.all(modo)
  
  let cierreConfirmadoWinrate = 0
  let sinCierreWinrate = 0

  cierreData.forEach(row => {
    const wr = row.total > 0 ? (row.ganadas / row.total) * 100 : 0
    if (row.cierre_confirmado_ema12 === 1) {
      cierreConfirmadoWinrate = wr
    } else {
      sinCierreWinrate = wr
    }
  })

  // Calcular winrate general
  const totalCerradas = (counts.ganadas || 0) + (counts.perdidas || 0)
  const winrate = totalCerradas > 0 ? ((counts.ganadas || 0) / totalCerradas) * 100 : 0

  return {
    total: counts.total || 0,
    ganadas: counts.ganadas || 0,
    perdidas: counts.perdidas || 0,
    breakeven: counts.breakeven || 0,
    abiertas: counts.abiertas || 0,
    winrate: Math.round(winrate * 10) / 10,
    pnlTotal: Math.round(pnl.pnlTotal * 100) / 100,
    pnlPromedio: Math.round(pnl.pnlPromedio * 100) / 100,
    mejorTrade: Math.round(pnl.mejorTrade * 100) / 100,
    peorTrade: Math.round(pnl.peorTrade * 100) / 100,
    avgScoreGanadas: Math.round(scores.avgScoreGanadas * 10) / 10,
    avgScorePerdidas: Math.round(scores.avgScorePerdidas * 10) / 10,
    cierreConfirmadoWinrate: Math.round(cierreConfirmadoWinrate * 10) / 10,
    sinCierreWinrate: Math.round(sinCierreWinrate * 10) / 10,
    edge: getEdgeStats(modo)
  }
}

function resumenGrupo(trades) {
  const n = trades.length
  const conR = trades.filter(t => t.r_multiple != null)
  const ganadas = trades.filter(t => t.resultado === 'ganada').length
  const sumaR = conR.reduce((a, t) => a + t.r_multiple, 0)
  return {
    n,
    winrate: n ? Math.round((ganadas / n) * 1000) / 10 : null,
    expectativaR: conR.length ? Math.round((sumaR / conR.length) * 100) / 100 : null,
  }
}

/**
 * Métricas para saber si la estrategia tiene ventaja (edge) de verdad.
 * El winrate solo no dice nada: un 60% de aciertos con ganancias chicas y
 * pérdidas grandes pierde plata. Lo que importa es la expectativa por trade.
 */
function getEdgeStats(modo = 'demo') {
  const db = getDB()
  const cerrados = db.prepare(`
    SELECT * FROM trades
    WHERE modo = ? AND resultado IN ('ganada', 'perdida', 'breakeven')
    ORDER BY COALESCE(fecha_hora_cierre, fecha_hora) ASC
  `).all(modo)

  const n = cerrados.length
  const ganadas = cerrados.filter(t => t.resultado === 'ganada')
  const perdidas = cerrados.filter(t => t.resultado === 'perdida')
  const conPnl = cerrados.filter(t => t.pnl_usdt != null)
  const conR = cerrados.filter(t => t.r_multiple != null)

  const sum = (arr, k) => arr.reduce((a, t) => a + (t[k] || 0), 0)
  const brutoGanado = sum(conPnl.filter(t => t.pnl_usdt > 0), 'pnl_usdt')
  const brutoPerdido = Math.abs(sum(conPnl.filter(t => t.pnl_usdt < 0), 'pnl_usdt'))
  const promGanancia = ganadas.length ? sum(ganadas, 'pnl_usdt') / ganadas.length : 0
  const promPerdida = perdidas.length ? Math.abs(sum(perdidas, 'pnl_usdt')) / perdidas.length : 0

  // R se guarda neto de comisiones cuando se conoce el margen
  // Curva de capital, drawdown máximo y racha perdedora
  let equity = 0, pico = 0, maxDD = 0, racha = 0, peorRacha = 0
  for (const t of conPnl) {
    equity += t.pnl_usdt
    pico = Math.max(pico, equity)
    maxDD = Math.max(maxDD, pico - equity)
  }
  for (const t of cerrados) {
    racha = t.resultado === 'perdida' ? racha + 1 : 0
    peorRacha = Math.max(peorRacha, racha)
  }

  const decididos = ganadas.length + perdidas.length
  const [icMin, icMax] = wilson(ganadas.length, decididos)
  const winrateBreakeven = promGanancia + promPerdida > 0
    ? (promPerdida / (promGanancia + promPerdida)) * 100
    : null

  const agrupar = (fn) => {
    const grupos = {}
    for (const t of cerrados) {
      const k = fn(t)
      if (k == null) continue
      ;(grupos[k] = grupos[k] || []).push(t)
    }
    return Object.fromEntries(Object.entries(grupos).map(([k, v]) => [k, resumenGrupo(v)]))
  }

  const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100)
  const expectativaR = conR.length ? sum(conR, 'r_multiple') / conR.length : null

  let veredicto
  if (n < 30) veredicto = `Muestra chica (${n}/30 trades): todavía no se puede saber si hay ventaja.`
  else if (expectativaR != null && expectativaR > 0 && icMin > (winrateBreakeven ?? 100)) veredicto = 'Hay señales de ventaja: el winrate mínimo probable supera el necesario para no perder.'
  else if (expectativaR != null && expectativaR <= 0) veredicto = 'Sin ventaja: la expectativa por trade es cero o negativa. No pasar a real.'
  else veredicto = 'Resultado positivo pero dentro del margen de suerte. Seguir en demo y juntar más trades.'

  return {
    n,
    expectativaR: r2(expectativaR),
    expectativaUSDT: conPnl.length ? r2(sum(conPnl, 'pnl_usdt') / conPnl.length) : null,
    profitFactor: brutoPerdido > 0 ? r2(brutoGanado / brutoPerdido) : null,
    promGanancia: r2(promGanancia),
    promPerdida: r2(promPerdida),
    winrateBreakeven: winrateBreakeven == null ? null : Math.round(winrateBreakeven * 10) / 10,
    winrateIC95: [Math.round(icMin * 10) / 10, Math.round(icMax * 10) / 10],
    maxDrawdownUSDT: r2(maxDD),
    peorRachaPerdedora: peorRacha,
    comisionesUSDT: r2(sum(cerrados, 'comision_usdt')),
    porPlan: agrupar(t => (t.sigue_plan == null ? null : t.sigue_plan ? 'siguio_plan' : 'fuera_de_plan')),
    porCierreConfirmado: agrupar(t => (t.cierre_confirmado_ema12 ? 'espero_cierre' : 'se_adelanto')),
    porVeto: agrupar(t => (t.fundamental_veto ? 'con_veto' : 'sin_veto')),
    porDireccion: agrupar(t => t.direccion),
    porScore: agrupar(t => (t.score_confluencia == null ? null : t.score_confluencia >= 75 ? 'HOT' : t.score_confluencia >= 50 ? 'WARM' : 'COLD')),
    // Horarios: la hora se calcula desde fecha_hora para que también cuente los trades viejos
    porSesion: agrupar(t => contextoHorario(t.fecha_hora).sesion),
    porBloque: agrupar(t => bloqueHorario(contextoHorario(t.fecha_hora).hora_arg)),
    porHora: agrupar(t => String(contextoHorario(t.fecha_hora).hora_arg).padStart(2, '0')),
    porDia: agrupar(t => contextoHorario(t.fecha_hora).dia_semana),
    // ¿Las perdedoras llegaron a ir a favor? Si sí, conviene mover el stop a breakeven antes
    perdedorasQueFueronAFavor: (() => {
      const conMfe = perdidas.filter(t => t.mfe_r != null)
      if (!conMfe.length) return null
      return { n: conMfe.length, llegaron1R: conMfe.filter(t => t.mfe_r >= 1).length }
    })(),
    veredicto,
  }
}

/**
 * Trades de hoy en hora argentina (para el gestor de riesgo diario)
 */
function getTradesHoy() {
  const dia = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' })
  const desde = new Date(`${dia}T00:00:00-03:00`).toISOString()
  return getDB().prepare('SELECT * FROM trades WHERE fecha_hora >= ? ORDER BY COALESCE(fecha_hora_cierre, fecha_hora) ASC').all(desde)
}

/**
 * Obtener el trade abierto actual
 */
function getOpenTrade() {
  const db = getDB()
  
  const stmt = db.prepare(`
    SELECT * FROM trades 
    WHERE resultado = 'abierta' 
    ORDER BY fecha_hora DESC 
    LIMIT 1
  `)

  return stmt.get() || null
}

/**
 * Obtener configuración de pesos
 */
function getPesos() {
  const db = getDB()
  
  const stmt = db.prepare('SELECT * FROM config_pesos ORDER BY filtro')
  return stmt.all()
}

/**
 * Actualizar peso de un filtro
 */
function updatePeso(filtro, nuevoPeso) {
  const db = getDB()
  
  const stmt = db.prepare('UPDATE config_pesos SET peso = ? WHERE filtro = ?')
  const result = stmt.run(nuevoPeso, filtro)

  return { ok: true, changes: result.changes }
}

module.exports = {
  saveTrade,
  updateTrade,
  closeTrade,
  calcularCierre,
  getTrades,
  getStats,
  getEdgeStats,
  getOpenTrade,
  getTradesHoy,
  getPesos,
  updatePeso
}
