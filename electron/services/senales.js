// Registro automático de señales (forward test).
//
// Cada vez que se cierra una vela de 5m y el semáforo da HOT o WARM con dirección,
// se guarda la señal con su contexto (hora, sesión, filtros, volatilidad, funding).
// Después, con las velas siguientes, se resuelve sola: ¿tocó primero el target 2:1
// o el stop? Así se miden TODAS las señales, también las que no operaste, y se
// junta muestra mucho más rápido que con trades manuales.

const { getDB } = require('./db')
const { planDeOperacion, simularSalida, OPCIONES_DEFECTO } = require('./backtest')
const { contextoHorario, bloqueHorario } = require('./sesiones')
const { resumirR, agruparR, ORDEN_DIAS, ORDEN_SESIONES } = require('./estadistica')

const ALERTAS_REGISTRADAS = new Set(['HOT', 'WARM'])

function resumirFiltros(sem) {
  if (!sem?.filtros) return null
  return JSON.stringify(Object.fromEntries(Object.entries(sem.filtros).map(([k, f]) => [k, f.estado])))
}

/**
 * Guarda la señal de una vela recién cerrada (si corresponde). Idempotente por vela.
 * @returns {number|null} id de la señal o null si no había señal
 */
function registrarSenal({ vela, indicators, semaphore, mercado = {}, veto = false, srEstado = null }) {
  if (!vela || !semaphore?.direccion || !ALERTAS_REGISTRADAS.has(semaphore.alerta)) return null
  const db = getDB()
  if (db.prepare('SELECT id FROM senales WHERE vela_time = ?').get(vela.time)) return null

  // La entrada real sería en la apertura de la próxima vela ≈ cierre de esta
  const entrada = vela.close
  const plan = planDeOperacion({ direccion: semaphore.direccion, entrada, ema12: indicators?.ema12, vela })
  const momento = (vela.time + 300) * 1000
  const fila = {
    vela_time: vela.time,
    fecha_hora: new Date(momento).toISOString(),
    ...contextoHorario(momento),
    direccion: semaphore.direccion,
    alerta: semaphore.alerta,
    score: semaphore.score,
    estado_semaforos: resumirFiltros(semaphore),
    adx: indicators?.adx ?? null,
    rsi: indicators?.rsi ?? null,
    atr_pct: indicators?.atrPct ?? null,
    funding_rate: mercado.fundingRate ?? null,
    open_interest: mercado.openInterest ?? null,
    veto: veto ? 1 : 0,
    sr_estado: srEstado,
    precio_entrada: entrada,
    precio_stop: plan?.stop ?? null,
    precio_target: plan?.target ?? null,
    stop_pct: plan ? Math.round(plan.stopPct * 1000) / 1000 : null,
    // Sin plan válido (stop demasiado chico o grande) queda registrada pero no cuenta
    estado: plan ? 'pendiente' : 'descartada',
  }
  delete fila.fin_de_semana
  const cols = Object.keys(fila)
  const res = db.prepare(`INSERT INTO senales (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
    .run(...cols.map((c) => fila[c]))
  return Number(res.lastInsertRowid)
}

/**
 * Resuelve las señales pendientes con las velas cerradas disponibles.
 * @param {Array} velas5m velas cerradas de 5m (orden cronológico)
 */
function resolverPendientes(velas5m) {
  if (!velas5m?.length) return 0
  const db = getDB()
  const pendientes = db.prepare("SELECT * FROM senales WHERE estado = 'pendiente'").all()
  const primera = velas5m[0].time
  const upd = db.prepare(`UPDATE senales SET estado = ?, r_neto = ?, mfe_r = ?, mae_r = ?,
    velas_hasta_salida = ?, resuelta_en = ? WHERE id = ?`)
  let resueltas = 0
  for (const s of pendientes) {
    // Si la app estuvo cerrada y ya no hay velas de ese momento, no se puede resolver
    if (s.vela_time < primera) {
      upd.run('descartada', null, null, null, null, new Date().toISOString(), s.id)
      continue
    }
    const siguientes = velas5m.filter((v) => v.time > s.vela_time)
    const plan = {
      direccion: s.direccion,
      entrada: s.precio_entrada,
      stop: s.precio_stop,
      target: s.precio_target,
      riesgo: Math.abs(s.precio_entrada - s.precio_stop),
    }
    const r = simularSalida(plan, siguientes, OPCIONES_DEFECTO)
    if (r.pendiente) continue
    upd.run(r.motivo, r.rNeto, r.mfeR, r.maeR, r.velas, new Date().toISOString(), s.id)
    resueltas++
  }
  return resueltas
}

/** Marca la señal más reciente (misma dirección, últimos 15 min) como operada. */
function vincularTrade(tradeId, direccion, fechaISO) {
  const t = Math.floor(new Date(fechaISO || Date.now()).getTime() / 1000)
  const db = getDB()
  const s = db.prepare(`SELECT id FROM senales WHERE direccion = ? AND trade_id IS NULL
    AND vela_time BETWEEN ? AND ? ORDER BY vela_time DESC LIMIT 1`).get(direccion, t - 1200, t)
  if (s) db.prepare('UPDATE senales SET trade_id = ? WHERE id = ?').run(tradeId, s.id)
  return s?.id ?? null
}

function getSenales({ limit = 100 } = {}) {
  const n = Math.min(Math.max(parseInt(limit, 10) || 100, 1), 2000)
  return getDB().prepare('SELECT * FROM senales ORDER BY vela_time DESC LIMIT ?').all(n)
}

/** Estadísticas de las señales resueltas: dónde y cuándo funciona el semáforo. */
function getSenalesStats() {
  const db = getDB()
  const resueltas = db.prepare("SELECT * FROM senales WHERE estado IN ('target', 'stop', 'tiempo') AND r_neto IS NOT NULL").all()
  const conteo = db.prepare('SELECT estado, COUNT(*) AS n FROM senales GROUP BY estado').all()
  const R = (s) => s.r_neto
  const minN = 20
  return {
    conteo: Object.fromEntries(conteo.map((c) => [c.estado, c.n])),
    general: resumirR(resueltas.map(R), minN),
    porAlerta: agruparR(resueltas, (s) => s.alerta, R, minN),
    porSesion: agruparR(resueltas, (s) => s.sesion, R, minN, ORDEN_SESIONES),
    porBloque: agruparR(resueltas, (s) => (s.hora_arg == null ? null : bloqueHorario(s.hora_arg)), R, minN),
    porDia: agruparR(resueltas, (s) => s.dia_semana, R, minN, ORDEN_DIAS),
    porDireccion: agruparR(resueltas, (s) => s.direccion, R, minN),
    porVeto: agruparR(resueltas, (s) => (s.veto ? 'con_veto' : 'sin_veto'), R, minN),
    porFunding: agruparR(resueltas, (s) => (s.funding_rate == null ? null : s.funding_rate > 0.0001 ? 'funding_alto' : s.funding_rate < 0 ? 'funding_negativo' : 'funding_normal'), R, minN),
    operadas: agruparR(resueltas, (s) => (s.trade_id ? 'operada' : 'no_operada'), R, minN),
  }
}

module.exports = { registrarSenal, resolverPendientes, vincularTrade, getSenales, getSenalesStats }
