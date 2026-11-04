const { getDB } = require('./db')

/**
 * Guardar un nuevo trade
 */
function saveTrade(tradeData) {
  const db = getDB()
  
  // Valores por defecto
  const data = {
    fecha_hora: tradeData.fecha_hora || new Date().toISOString(),
    modo: tradeData.modo || 'demo',
    direccion: tradeData.direccion || null,
    precio_entrada: tradeData.precio_entrada || null,
    precio_salida: tradeData.precio_salida || null,
    stop_loss: tradeData.stop_loss || null,
    take_profit: tradeData.take_profit || null,
    pnl_usdt: tradeData.pnl_usdt || null,
    pnl_percent: tradeData.pnl_percent || null,
    resultado: tradeData.resultado || 'abierta',
    score_confluencia: tradeData.score_confluencia || null,
    filtros_verdes: tradeData.filtros_verdes || null,
    cierre_confirmado_ema12: tradeData.cierre_confirmado_ema12 || 0,
    motivo_cierre: tradeData.motivo_cierre || null,
    duracion_minutos: tradeData.duracion_minutos || null,
    notas: tradeData.notas || null
  }

  const stmt = db.prepare(`
    INSERT INTO trades (
      fecha_hora, modo, direccion, precio_entrada, precio_salida,
      stop_loss, take_profit, pnl_usdt, pnl_percent, resultado,
      score_confluencia, filtros_verdes, cierre_confirmado_ema12,
      motivo_cierre, duracion_minutos, notas
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

  const result = stmt.run(
    data.fecha_hora,
    data.modo,
    data.direccion,
    data.precio_entrada,
    data.precio_salida,
    data.stop_loss,
    data.take_profit,
    data.pnl_usdt,
    data.pnl_percent,
    data.resultado,
    data.score_confluencia,
    data.filtros_verdes,
    data.cierre_confirmado_ema12,
    data.motivo_cierre,
    data.duracion_minutos,
    data.notas
  )

  return result.lastInsertRowid
}

/**
 * Actualizar un trade existente
 */
function updateTrade(id, fields) {
  const db = getDB()
  
  // Construir SET dinámicamente
  const keys = Object.keys(fields)
  if (keys.length === 0) {
    return { ok: false, error: 'No hay campos para actualizar' }
  }

  const setClause = keys.map(key => `${key} = ?`).join(', ')
  const values = keys.map(key => fields[key])

  const stmt = db.prepare(`
    UPDATE trades SET ${setClause} WHERE id = ?
  `)

  const result = stmt.run(...values, id)

  return { ok: true, changes: result.changes }
}

/**
 * Obtener trades con filtros
 */
function getTrades(filtros = {}) {
  const db = getDB()
  
  const { modo, limit = 100, offset = 0, resultado } = filtros
  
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
  getTrades,
  getStats,
  getOpenTrade,
  getPesos,
  updatePeso
}
