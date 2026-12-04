const { getDB } = require('./db')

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
  if (trade.monto_usdt > 0) {
    const nocional = trade.monto_usdt * apalancamiento
    comision_usdt = nocional * COMISION_TAKER * 2
    pnl_usdt = nocional * (movimiento / entrada) - comision_usdt
  }

  const redondear = (n, d) => (n == null ? null : Math.round(n * 10 ** d) / 10 ** d)
  return {
    r_multiple: redondear(r_multiple, 2),
    pnl_percent: redondear(pnl_percent, 2),
    pnl_usdt: redondear(pnl_usdt, 4),
    comision_usdt: redondear(comision_usdt, 4),
  }
}

/**
 * Cerrar un trade: calcula R, PnL y duración en el main process.
 * pnlManual (opcional) pisa el PnL calculado, por ejemplo con el dato exacto de Bybit.
 */
function closeTrade(id, { precio_salida, pnl_usdt: pnlManual, motivo_cierre, sigue_plan } = {}) {
  const db = getDB()
  const trade = db.prepare('SELECT * FROM trades WHERE id = ?').get(id)
  if (!trade) throw new Error(`Trade ${id} no existe`)
  if (trade.resultado !== 'abierta') throw new Error(`El trade ${id} ya está cerrado`)

  const salida = Number(precio_salida)
  if (!(salida > 0)) throw new Error('Precio de salida inválido')

  const calc = calcularCierre(trade, salida)
  const pnl = pnlManual !== undefined && pnlManual !== null && pnlManual !== ''
    ? Number(pnlManual)
    : calc.pnl_usdt

  // El resultado sale de los números, no de un botón: evita registrar como
  // "ganada" algo que en realidad perdió por comisiones.
  const base = pnl ?? calc.r_multiple
  let resultado = 'breakeven'
  if (base != null && Math.abs(calc.r_multiple ?? 0) >= 0.1) {
    resultado = base > 0 ? 'ganada' : 'perdida'
  }

  const cierre = new Date()
  const duracion = (cierre - new Date(trade.fecha_hora)) / 60000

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
  })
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
    sinCierreWinrate: Math.round(sinCierreWinrate * 10) / 10
  }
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
  getOpenTrade,
  getPesos,
  updatePeso
}
