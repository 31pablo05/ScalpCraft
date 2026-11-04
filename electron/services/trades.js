const { getDB, FILTROS, TRADE_COLUMNS, CONFIG_DEFAULTS } = require('./db')

const COLUMNAS_TRADE = new Set(TRADE_COLUMNS)

const MODOS = ['demo', 'real']
const ESTRATEGIAS = ['tendencia_cruce', 'rebote_fib']
const DIRECCIONES = ['long', 'short']
const RESULTADOS = ['abierta', 'ganada', 'perdida', 'breakeven']
const MOTIVOS_CIERRE = [
  'target',
  'stop',
  'manual_senal_invalidada',
  'manual_miedo',
  'manual_codicia',
  'breakeven_movido',
  'otro',
]

const JSON_COLUMNS = new Set(['estado_semaforos'])

function fechaArgentina(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
}

function redondear(valor, decimales) {
  const factor = 10 ** decimales
  return Math.round((Number(valor) || 0) * factor) / factor
}

function winrateDe(ganadas, perdidas) {
  const decididas = (ganadas || 0) + (perdidas || 0)
  if (!decididas) return 0
  return redondear((ganadas / decididas) * 100, 1)
}

function normalizarValor(columna, valor) {
  if (valor === undefined) return null
  if (JSON_COLUMNS.has(columna) && valor && typeof valor === 'object') {
    return JSON.stringify(valor)
  }
  return valor
}

function validarTrade(fields, { parcial }) {
  const keys = Object.keys(fields || {})
  const invalidas = keys.filter((key) => !COLUMNAS_TRADE.has(key))
  if (invalidas.length) {
    return `Campos no permitidos: ${invalidas.join(', ')}`
  }

  if (!parcial && !fields.fecha_hora) {
    return 'Falta la fecha de entrada'
  }

  if (fields.modo != null && !MODOS.includes(fields.modo)) {
    return 'El modo tiene que ser demo o real'
  }
  if (fields.estrategia != null && !ESTRATEGIAS.includes(fields.estrategia)) {
    return 'La estrategia tiene que ser tendencia_cruce o rebote_fib'
  }
  if (fields.direccion != null && !DIRECCIONES.includes(fields.direccion)) {
    return 'La dirección tiene que ser long o short'
  }
  if (fields.resultado != null && !RESULTADOS.includes(fields.resultado)) {
    return 'El resultado tiene que ser abierta, ganada, perdida o breakeven'
  }
  if (fields.motivo_cierre != null && !MOTIVOS_CIERRE.includes(fields.motivo_cierre)) {
    return 'El motivo de salida no es válido'
  }
  if (fields.calidad_setup != null) {
    const calidad = Number(fields.calidad_setup)
    if (!Number.isInteger(calidad) || calidad < 1 || calidad > 5) {
      return 'La calidad del setup tiene que ser un entero del 1 al 5'
    }
  }
  if (fields.respeto_reglas != null && ![0, 1].includes(Number(fields.respeto_reglas))) {
    return 'Respeto de reglas tiene que ser sí o no'
  }
  return null
}

function saveTrade(tradeData) {
  const data = {
    fecha_hora: new Date().toISOString(),
    modo: 'demo',
    resultado: 'abierta',
    entro_contra_semaforo: 0,
    fundamental_veto: 0,
    ...tradeData,
  }

  if (!data.sesion_id) {
    data.sesion_id = getOrCreateSesionHoy().id
  }
  if (!data.analisis_claude_id) {
    const reciente = getAnalisisReciente(10)
    if (reciente) data.analisis_claude_id = reciente.id
  }

  const error = validarTrade(data, { parcial: false })
  if (error) throw new Error(error)

  const columnas = TRADE_COLUMNS.filter((columna) => data[columna] !== undefined)
  const placeholders = columnas.map(() => '?').join(', ')
  const valores = columnas.map((columna) => normalizarValor(columna, data[columna]))

  const db = getDB()
  const result = db.prepare(
    `INSERT INTO trades (${columnas.join(', ')}) VALUES (${placeholders})`
  ).run(...valores)

  const id = result.lastInsertRowid
  if (data.analisis_claude_id) {
    db.prepare('UPDATE analisis_claude SET trade_id = ? WHERE id = ? AND trade_id IS NULL')
      .run(id, data.analisis_claude_id)
  }
  vincularTradeASenales(id, data.fecha_hora)
  console.log(`[Trades] Trade ${id} registrado (${data.direccion || 'sin dirección'}, ${data.modo})`)
  return id
}

function updateTrade(id, fields, opciones = {}) {
  if (!id) return { ok: false, error: 'Falta el id del trade' }

  const keys = Object.keys(fields || {})
  if (keys.length === 0) return { ok: false, error: 'No hay campos para actualizar' }

  const error = validarTrade(fields, { parcial: true })
  if (error) return { ok: false, error }

  const db = getDB()
  const setClause = keys.map((key) => `${key} = ?`).join(', ')
  const values = keys.map((key) => normalizarValor(key, fields[key]))
  const result = db.prepare(`UPDATE trades SET ${setClause} WHERE id = ?`).run(...values, id)

  if (result.changes === 0) {
    return { ok: false, error: 'No se encontró el trade para actualizar' }
  }

  if (!opciones.silencioso) {
    console.log(`[Trades] Trade ${id} actualizado (${keys.join(', ')})`)
  }
  return { ok: true, changes: result.changes }
}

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
  return db.prepare(query).all(...params)
}

function getOpenTrade() {
  const db = getDB()
  return db.prepare(`
    SELECT * FROM trades
    WHERE resultado = 'abierta'
    ORDER BY fecha_hora DESC
    LIMIT 1
  `).get() || null
}

function getStats(modo = 'demo') {
  const db = getDB()
  const cerradas = `modo = ? AND resultado IN ('ganada', 'perdida', 'breakeven')`
  const decididas = `modo = ? AND resultado IN ('ganada', 'perdida')`

  const counts = db.prepare(`
    SELECT
      COUNT(*) AS total,
      SUM(CASE WHEN resultado = 'ganada' THEN 1 ELSE 0 END) AS ganadas,
      SUM(CASE WHEN resultado = 'perdida' THEN 1 ELSE 0 END) AS perdidas,
      SUM(CASE WHEN resultado = 'breakeven' THEN 1 ELSE 0 END) AS breakeven,
      SUM(CASE WHEN resultado = 'abierta' THEN 1 ELSE 0 END) AS abiertas
    FROM trades
    WHERE modo = ?
  `).get(modo)

  const pnl = db.prepare(`
    SELECT
      COALESCE(SUM(pnl_usdt), 0) AS pnlTotal,
      COALESCE(AVG(pnl_usdt), 0) AS pnlPromedio,
      COALESCE(MAX(pnl_usdt), 0) AS mejorTrade,
      COALESCE(MIN(pnl_usdt), 0) AS peorTrade,
      COALESCE(SUM(CASE WHEN pnl_usdt > 0 THEN pnl_usdt ELSE 0 END), 0) AS brutoGanador,
      COALESCE(SUM(CASE WHEN pnl_usdt < 0 THEN pnl_usdt ELSE 0 END), 0) AS brutoPerdedor
    FROM trades
    WHERE ${cerradas}
  `).get(modo)

  const expectativa = db.prepare(`
    SELECT COALESCE(AVG(resultado_r), 0) AS expectativaR
    FROM trades
    WHERE ${cerradas} AND resultado_r IS NOT NULL
  `).get(modo)

  const scores = db.prepare(`
    SELECT
      COALESCE(AVG(CASE WHEN resultado = 'ganada' THEN score_confluencia END), 0) AS avgScoreGanadas,
      COALESCE(AVG(CASE WHEN resultado = 'perdida' THEN score_confluencia END), 0) AS avgScorePerdidas
    FROM trades
    WHERE ${decididas} AND score_confluencia IS NOT NULL
  `).get(modo)

  const cierreData = db.prepare(`
    SELECT
      cierre_confirmado_ema12,
      COUNT(*) AS total,
      SUM(CASE WHEN resultado = 'ganada' THEN 1 ELSE 0 END) AS ganadas
    FROM trades
    WHERE ${decididas}
    GROUP BY cierre_confirmado_ema12
  `).all(modo)

  let cierreConfirmadoWinrate = 0
  let sinCierreWinrate = 0
  cierreData.forEach((row) => {
    const wr = row.total > 0 ? (row.ganadas / row.total) * 100 : 0
    if (row.cierre_confirmado_ema12 === 1) cierreConfirmadoWinrate = wr
    else sinCierreWinrate = wr
  })

  const ordenados = db.prepare(`
    SELECT resultado FROM trades
    WHERE ${cerradas}
    ORDER BY fecha_hora ASC
  `).all(modo)

  let rachaMaxPerdidas = 0
  let rachaActual = 0
  for (const row of ordenados) {
    if (row.resultado === 'perdida') {
      rachaActual += 1
      if (rachaActual > rachaMaxPerdidas) rachaMaxPerdidas = rachaActual
    } else {
      rachaActual = 0
    }
  }

  const horas = db.prepare(`
    SELECT
      hora_arg(fecha_hora) AS hora,
      COUNT(*) AS total,
      SUM(CASE WHEN resultado = 'ganada' THEN 1 ELSE 0 END) AS ganadas,
      SUM(CASE WHEN resultado = 'perdida' THEN 1 ELSE 0 END) AS perdidas
    FROM trades
    WHERE ${cerradas}
    GROUP BY hora
    ORDER BY hora
  `).all(modo)

  const calidades = db.prepare(`
    SELECT
      calidad_setup AS calidad,
      COUNT(*) AS total,
      SUM(CASE WHEN resultado = 'ganada' THEN 1 ELSE 0 END) AS ganadas,
      SUM(CASE WHEN resultado = 'perdida' THEN 1 ELSE 0 END) AS perdidas
    FROM trades
    WHERE ${cerradas}
    GROUP BY calidad_setup
    ORDER BY calidad_setup
  `).all(modo)

  const alertas = db.prepare(`
    SELECT
      alerta,
      COUNT(*) AS total,
      SUM(CASE WHEN resultado = 'ganada' THEN 1 ELSE 0 END) AS ganadas,
      SUM(CASE WHEN resultado = 'perdida' THEN 1 ELSE 0 END) AS perdidas
    FROM trades
    WHERE ${cerradas}
    GROUP BY alerta
    ORDER BY alerta
  `).all(modo)

  const lados = db.prepare(`
    SELECT
      entro_contra_semaforo AS contra,
      SUM(CASE WHEN resultado = 'ganada' THEN 1 ELSE 0 END) AS ganadas,
      SUM(CASE WHEN resultado = 'perdida' THEN 1 ELSE 0 END) AS perdidas,
      COUNT(*) AS total
    FROM trades
    WHERE ${decididas}
    GROUP BY entro_contra_semaforo
  `).all(modo)

  const excursiones = db.prepare(`
    SELECT
      AVG(CASE WHEN resultado = 'ganada' THEN mfe_r END) AS mfeGanadas,
      AVG(CASE WHEN resultado = 'ganada' THEN mae_r END) AS maeGanadas,
      AVG(CASE WHEN resultado = 'perdida' THEN mfe_r END) AS mfePerdidas,
      AVG(CASE WHEN resultado = 'perdida' THEN mae_r END) AS maePerdidas
    FROM trades
    WHERE ${decididas}
  `).get(modo)

  const motivos = db.prepare(`
    SELECT motivo_cierre AS motivo, COUNT(*) AS total
    FROM trades
    WHERE ${cerradas} AND motivo_cierre IS NOT NULL
    GROUP BY motivo_cierre
    ORDER BY total DESC
  `).all(modo)

  const senales = db.prepare(`
    SELECT
      COUNT(*) AS total,
      SUM(CASE WHEN resultado = '+2R' THEN 1 ELSE 0 END) AS aFavor,
      SUM(CASE WHEN resultado = '-1R' THEN 1 ELSE 0 END) AS enContra,
      SUM(CASE WHEN resultado = 'ninguno' THEN 1 ELSE 0 END) AS ninguno
    FROM senales
    WHERE resultado IS NOT NULL
  `).get()

  const ladoDe = (contra) => {
    const row = lados.find((item) => Number(item.contra) === contra) || { ganadas: 0, perdidas: 0, total: 0 }
    return {
      total: row.total || 0,
      ganadas: row.ganadas || 0,
      perdidas: row.perdidas || 0,
      winrate: winrateDe(row.ganadas, row.perdidas),
    }
  }

  const ganadas = counts.ganadas || 0
  const perdidas = counts.perdidas || 0
  const profitFactor = pnl.brutoPerdedor < 0
    ? redondear(pnl.brutoGanador / Math.abs(pnl.brutoPerdedor), 2)
    : null
  const senalesTotal = senales.total || 0

  return {
    total: counts.total || 0,
    cerradas: ganadas + perdidas + (counts.breakeven || 0),
    ganadas,
    perdidas,
    breakeven: counts.breakeven || 0,
    abiertas: counts.abiertas || 0,
    winrate: winrateDe(ganadas, perdidas),
    pnlTotal: redondear(pnl.pnlTotal, 2),
    pnlPromedio: redondear(pnl.pnlPromedio, 2),
    mejorTrade: redondear(pnl.mejorTrade, 2),
    peorTrade: redondear(pnl.peorTrade, 2),
    avgScoreGanadas: redondear(scores.avgScoreGanadas, 1),
    avgScorePerdidas: redondear(scores.avgScorePerdidas, 1),
    cierreConfirmadoWinrate: redondear(cierreConfirmadoWinrate, 1),
    sinCierreWinrate: redondear(sinCierreWinrate, 1),
    expectativaR: redondear(expectativa.expectativaR, 2),
    profitFactor,
    rachaMaxPerdidas,
    winratePorHora: horas.map((row) => ({
      hora: row.hora,
      total: row.total,
      ganadas: row.ganadas || 0,
      winrate: winrateDe(row.ganadas, row.perdidas),
    })),
    winratePorCalidad: calidades.map((row) => ({
      calidad: row.calidad,
      total: row.total,
      ganadas: row.ganadas || 0,
      winrate: winrateDe(row.ganadas, row.perdidas),
    })),
    winratePorAlerta: alertas.map((row) => ({
      alerta: row.alerta,
      total: row.total,
      ganadas: row.ganadas || 0,
      winrate: winrateDe(row.ganadas, row.perdidas),
    })),
    winrateAFavor: ladoDe(0),
    winrateEnContra: ladoDe(1),
    mfePromedioGanadas: redondear(excursiones.mfeGanadas, 2),
    maePromedioGanadas: redondear(excursiones.maeGanadas, 2),
    mfePromedioPerdidas: redondear(excursiones.mfePerdidas, 2),
    maePromedioPerdidas: redondear(excursiones.maePerdidas, 2),
    motivosSalida: motivos.map((row) => ({ motivo: row.motivo, total: row.total })),
    senalesHot: {
      total: senalesTotal,
      aFavor: senales.aFavor || 0,
      enContra: senales.enContra || 0,
      ninguno: senales.ninguno || 0,
      efectividad: senalesTotal > 0
        ? redondear(((senales.aFavor || 0) / senalesTotal) * 100, 1)
        : 0,
    },
  }
}

function updateOpenTradeExcursion(precio, high, low) {
  const trade = getOpenTrade()
  if (!trade || !Number.isFinite(Number(precio)) || !Number.isFinite(Number(trade.precio_entrada))) {
    return null
  }

  const entrada = Number(trade.precio_entrada)
  const maxPrecio = Math.max(Number(high ?? precio), Number(precio))
  const minPrecio = Math.min(Number(low ?? precio), Number(precio))
  const esShort = trade.direccion === 'short'
  const favorable = esShort ? Math.min(trade.mfe_precio ?? entrada, minPrecio) : Math.max(trade.mfe_precio ?? entrada, maxPrecio)
  const adverso = esShort ? Math.max(trade.mae_precio ?? entrada, maxPrecio) : Math.min(trade.mae_precio ?? entrada, minPrecio)

  let riesgo = null
  if (trade.precio_stop != null) {
    riesgo = esShort ? Number(trade.precio_stop) - entrada : entrada - Number(trade.precio_stop)
  }

  const fields = {
    mfe_precio: favorable,
    mae_precio: adverso,
  }
  if (riesgo && riesgo > 0) {
    fields.mfe_r = esShort ? (entrada - favorable) / riesgo : (favorable - entrada) / riesgo
    fields.mae_r = esShort ? (adverso - entrada) / riesgo : (entrada - adverso) / riesgo
  }

  updateTrade(trade.id, fields, { silencioso: true })
  return { id: trade.id, ...fields }
}

function getPesos() {
  const db = getDB()
  return db.prepare('SELECT * FROM config_pesos ORDER BY filtro').all()
}

function updatePeso(filtro, nuevoPeso) {
  if (!FILTROS.includes(filtro)) {
    return { ok: false, error: `Filtro desconocido: ${filtro}` }
  }
  const peso = Number(nuevoPeso)
  if (!Number.isFinite(peso) || peso < 0) {
    return { ok: false, error: 'El peso tiene que ser un número mayor o igual a 0' }
  }

  const db = getDB()
  const result = db.prepare('UPDATE config_pesos SET peso = ? WHERE filtro = ?').run(peso, filtro)
  if (result.changes === 0) {
    return { ok: false, error: `No existe el filtro ${filtro}` }
  }
  console.log(`[Trades] Peso de ${filtro} actualizado a ${peso}`)
  return { ok: true, changes: result.changes }
}

function getOrCreateSesionHoy() {
  const db = getDB()
  const fecha = fechaArgentina()
  let sesion = db.prepare('SELECT * FROM sesiones WHERE fecha = ?').get(fecha)
  if (!sesion) {
    const info = db.prepare(`
      INSERT INTO sesiones (fecha, hora_inicio, veto_activo)
      VALUES (?, ?, 0)
    `).run(fecha, new Date().toISOString())
    sesion = db.prepare('SELECT * FROM sesiones WHERE id = ?').get(info.lastInsertRowid)
    console.log('[Trades] Sesión del día creada:', fecha)
  }
  return sesion
}

function updateSesion(id, fields) {
  const permitidos = ['hora_inicio', 'hora_fin', 'veto_activo', 'veto_razon', 'animo', 'energia', 'notas']
  const keys = Object.keys(fields || {}).filter((key) => permitidos.includes(key))
  if (!id || keys.length === 0) return { ok: false, error: 'No hay datos de sesión para guardar' }

  const db = getDB()
  const setClause = keys.map((key) => `${key} = ?`).join(', ')
  const values = keys.map((key) => fields[key])
  const result = db.prepare(`UPDATE sesiones SET ${setClause} WHERE id = ?`).run(...values, id)
  return { ok: result.changes > 0, changes: result.changes }
}

function cerrarSesionHoy() {
  const sesion = getOrCreateSesionHoy()
  return updateSesion(sesion.id, { hora_fin: new Date().toISOString() })
}

function getAnalisisReciente(minutos = 10) {
  const db = getDB()
  return db.prepare(`
    SELECT * FROM analisis_claude
    WHERE tipo = 'setup'
      AND datetime(fecha_hora) >= datetime('now', ?)
    ORDER BY fecha_hora DESC
    LIMIT 1
  `).get(`-${Number(minutos) || 10} minutes`) || null
}

function saveAnalisis(data) {
  const db = getDB()
  const info = db.prepare(`
    INSERT INTO analisis_claude (
      fecha_hora, tipo, automatico, veredicto, texto, tokens_usados,
      incluyo_captura, captura_path, trade_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    data.fecha_hora || new Date().toISOString(),
    data.tipo,
    data.automatico ? 1 : 0,
    data.veredicto || null,
    data.texto || null,
    data.tokens_usados ?? null,
    data.incluyo_captura ? 1 : 0,
    data.captura_path || null,
    data.trade_id ?? null
  )
  console.log(`[Trades] Análisis de Claude guardado (${data.tipo}, id ${info.lastInsertRowid})`)
  return info.lastInsertRowid
}

function saveSenal(data) {
  const db = getDB()
  const info = db.prepare(`
    INSERT INTO senales (
      fecha_hora, direccion, precio, score, estado_filtros, stop_sugerido
    ) VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    data.fecha_hora || new Date().toISOString(),
    data.direccion || null,
    data.precio ?? null,
    data.score ?? null,
    data.estado_filtros && typeof data.estado_filtros === 'object'
      ? JSON.stringify(data.estado_filtros)
      : (data.estado_filtros || null),
    data.stop_sugerido ?? null
  )
  console.log(`[Trades] Señal HOT guardada (id ${info.lastInsertRowid}, ${data.direccion || 'sin dirección'})`)
  return info.lastInsertRowid
}

function vincularTradeASenales(tradeId, fechaHora) {
  const db = getDB()
  const senales = db.prepare(`
    SELECT id FROM senales
    WHERE trade_registrado = 0
      AND datetime(fecha_hora) <= datetime(?)
      AND datetime(fecha_hora) >= datetime(?, '-10 minutes')
  `).all(fechaHora, fechaHora)

  const update = db.prepare('UPDATE senales SET trade_registrado = 1, trade_id = ? WHERE id = ?')
  for (const senal of senales) update.run(tradeId, senal.id)
}

function evaluarSenalesPendientes(klines5m) {
  if (!Array.isArray(klines5m) || klines5m.length === 0) return []

  const db = getDB()
  const pendientes = db.prepare(`SELECT * FROM senales WHERE resultado IS NULL`).all()
  const actualizadas = []
  const ultima = klines5m[klines5m.length - 1]

  for (const senal of pendientes) {
    const inicio = new Date(senal.fecha_hora).getTime()
    if (Number.isNaN(inicio)) continue
    const limite = inicio + 60 * 60 * 1000
    const cubreVentana = (ultima.time * 1000) + (5 * 60 * 1000) >= limite
    if (!cubreVentana) continue

    const trade = db.prepare(`
      SELECT id FROM trades
      WHERE datetime(fecha_hora) >= datetime(?)
        AND datetime(fecha_hora) <= datetime(?, '+10 minutes')
      ORDER BY fecha_hora ASC
      LIMIT 1
    `).get(senal.fecha_hora, senal.fecha_hora)

    const resultado = resolverResultadoSenal(senal, klines5m, inicio, limite)
    db.prepare(`
      UPDATE senales
      SET resultado = ?, evaluado_en = ?, trade_registrado = ?, trade_id = COALESCE(trade_id, ?)
      WHERE id = ?
    `).run(
      resultado,
      new Date().toISOString(),
      trade ? 1 : senal.trade_registrado,
      trade ? trade.id : null,
      senal.id
    )
    actualizadas.push({ id: senal.id, resultado })
    console.log(`[Trades] Señal ${senal.id} evaluada: ${resultado}`)
  }

  return actualizadas
}

function resolverResultadoSenal(senal, klines, inicio, limite) {
  const entrada = Number(senal.precio)
  const stop = Number(senal.stop_sugerido)
  if (!Number.isFinite(entrada) || !Number.isFinite(stop)) return 'ninguno'

  const esShort = senal.direccion === 'short'
  const riesgo = esShort ? stop - entrada : entrada - stop
  if (!(riesgo > 0)) return 'ninguno'

  const target = esShort ? entrada - (riesgo * 2) : entrada + (riesgo * 2)
  const velas = klines.filter((vela) => {
    const start = vela.time * 1000
    const end = start + (5 * 60 * 1000)
    return end > inicio && start < limite
  })

  for (const vela of velas) {
    const tocoStop = esShort ? vela.high >= stop : vela.low <= stop
    const tocoTarget = esShort ? vela.low <= target : vela.high >= target
    if (tocoStop && tocoTarget) return '-1R'
    if (tocoTarget) return '+2R'
    if (tocoStop) return '-1R'
  }
  return 'ninguno'
}

function getConfig() {
  const db = getDB()
  const rows = db.prepare('SELECT clave, valor FROM config').all()
  const map = {}
  for (const row of rows) map[row.clave] = row.valor
  return map
}

function setConfig(clave, valor) {
  if (!Object.prototype.hasOwnProperty.call(CONFIG_DEFAULTS, clave)) {
    return { ok: false, error: `Ajuste desconocido: ${clave}` }
  }
  const db = getDB()
  db.prepare(`
    INSERT INTO config (clave, valor) VALUES (?, ?)
    ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor
  `).run(clave, valor == null ? null : String(valor))
  console.log(`[DB] Config ${clave} = ${valor}`)
  return { ok: true }
}

module.exports = {
  MOTIVOS_CIERRE,
  ESTRATEGIAS,
  fechaArgentina,
  saveTrade,
  updateTrade,
  getTrades,
  getStats,
  getOpenTrade,
  updateOpenTradeExcursion,
  getPesos,
  updatePeso,
  getOrCreateSesionHoy,
  updateSesion,
  cerrarSesionHoy,
  getAnalisisReciente,
  saveAnalisis,
  saveSenal,
  evaluarSenalesPendientes,
  getConfig,
  setConfig,
}
