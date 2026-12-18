// Backtester de la Estrategia 1 sobre el historial de Bybit.
//
// Para qué sirve: con trades manuales (2–3 por día) tardás meses en tener una
// muestra que diga algo. Acá se re-evalúa el MISMO semáforo vela por vela sobre
// meses de historia y se simula cada señal con entrada, stop y target 2:1, neto
// de comisiones. Así se ve qué horarios, sesiones y condiciones dan ventaja.
//
// Limitaciones (importantes para no engañarse):
//  - El filtro de Estructura S/R es manual: en el backtest queda en gris. El score
//    máximo posible es 85 (HOT sigue siendo alcanzable con 75).
//  - Si stop y target caen dentro de la misma vela, se asume que tocó el stop
//    (supuesto pesimista: no se sabe el orden dentro de la vela).
//  - Cada señal se simula por separado; dos señales seguidas pueden solaparse.
//  - Sin slippage. Comisión taker 0.055% por lado en entrada y salida.
//
// No depende de Electron: se puede correr con `npm run backtest`.

const https = require('https')
const fs = require('fs')
const path = require('path')
const { EMA } = require('technicalindicators')
const { calculateIndicators } = require('./indicators')
const { evaluateSemaphore } = require('./semaphore')
const { contextoHorario, bloqueHorario } = require('./sesiones')
const { resumirR, agruparR, ORDEN_DIAS, ORDEN_SESIONES } = require('./estadistica')

const COMISION_TAKER = 0.00055
const VENTANA_5M = 260   // velas de 5m que ve el semáforo en cada paso (SMA 200 + margen)
const VENTANA_30M = 220  // velas de 30m para el sesgo

const OPCIONES_DEFECTO = {
  ratio: 2,             // target = 2R
  modoStop: 'ema12',    // 'ema12': stop apenas más allá de la EMA 12 (regla de la estrategia) · 'vela': extremo de la vela
  bufferStopPct: 0.05,  // margen extra del stop, en % del precio
  minStopPct: 0.15,     // stops más chicos se descartan: con 0.08% un TP 2:1 deja solo ~0.26R neto
  maxStopPct: 0.8,      // stops más grandes se descartan: no es scalping
  maxVelas: 36,         // si en 3 horas no tocó nada, se cierra al precio de ese momento
  alertas: ['HOT', 'WARM'],
  comision: COMISION_TAKER,
}

// ───────────────────────── Simulación de una operación ─────────────────────────

/**
 * Calcula stop y target para una señal según la regla de la estrategia.
 * Devuelve null si el stop queda fuera de los límites razonables.
 */
function planDeOperacion({ direccion, entrada, ema12, vela }, opts = {}) {
  const o = { ...OPCIONES_DEFECTO, ...opts }
  const signo = direccion === 'short' ? -1 : 1
  const buffer = entrada * (o.bufferStopPct / 100)
  let base
  if (o.modoStop === 'vela') base = direccion === 'short' ? vela.high : vela.low
  else base = ema12
  const stop = base - signo * buffer
  const riesgo = (entrada - stop) * signo
  if (!(riesgo > 0)) return null
  const stopPct = (riesgo / entrada) * 100
  if (stopPct < o.minStopPct || stopPct > o.maxStopPct) return null
  return { direccion, entrada, stop, target: entrada + signo * riesgo * o.ratio, riesgo, stopPct }
}

/**
 * Recorre las velas posteriores a la entrada y devuelve cómo termina la operación.
 * mfeR / maeR: máxima excursión a favor / en contra, en R (sin comisiones).
 */
function simularSalida(plan, velas, opts = {}) {
  const o = { ...OPCIONES_DEFECTO, ...opts }
  const { direccion, entrada, stop, target, riesgo } = plan
  const largo = direccion !== 'short'
  let mfe = 0
  let mae = 0
  const tope = Math.min(velas.length, o.maxVelas)
  for (let i = 0; i < tope; i++) {
    const v = velas[i]
    const aFavor = largo ? v.high - entrada : entrada - v.low
    const enContra = largo ? entrada - v.low : v.high - entrada
    mfe = Math.max(mfe, aFavor / riesgo)
    mae = Math.max(mae, enContra / riesgo)
    const tocaStop = largo ? v.low <= stop : v.high >= stop
    const tocaTarget = largo ? v.high >= target : v.low <= target
    if (tocaStop) return cerrar(plan, stop, 'stop', i + 1, mfe, mae, o)       // pesimista si toca ambos
    if (tocaTarget) return cerrar(plan, target, 'target', i + 1, mfe, mae, o)
  }
  if (tope < o.maxVelas) return { pendiente: true, mfeR: mfe, maeR: mae, velas: tope }
  return cerrar(plan, velas[tope - 1].close, 'tiempo', tope, mfe, mae, o)
}

function cerrar(plan, salida, motivo, velas, mfe, mae, o) {
  const signo = plan.direccion === 'short' ? -1 : 1
  const rBruto = ((salida - plan.entrada) * signo) / plan.riesgo
  // Comisión de entrada + salida expresada en R: con stops chicos pesa muchísimo
  const comisionR = ((plan.entrada + salida) * o.comision) / plan.riesgo
  return {
    pendiente: false,
    salida,
    motivo,
    velas,
    rBruto: Math.round(rBruto * 100) / 100,
    rNeto: Math.round((rBruto - comisionR) * 100) / 100,
    comisionR: Math.round(comisionR * 100) / 100,
    mfeR: Math.round(mfe * 100) / 100,
    maeR: Math.round(mae * 100) / 100,
  }
}

// ───────────────────────── Historial de Bybit ─────────────────────────

function pedirJSON(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { timeout: 20000 }, (res) => {
      let data = ''
      res.on('data', (c) => { data += c })
      res.on('end', () => {
        try { resolve(JSON.parse(data)) } catch (e) { reject(new Error(`Respuesta inválida de Bybit (HTTP ${res.statusCode})`)) }
      })
    })
    req.on('timeout', () => req.destroy(new Error('Timeout pidiendo historial a Bybit')))
    req.on('error', reject)
  })
}

const esperar = (ms) => new Promise((r) => setTimeout(r, ms))

async function pedirTramo(interval, endMs) {
  const url = `https://api.bybit.com/v5/market/kline?category=linear&symbol=BTCUSDT&interval=${interval}&limit=1000&end=${endMs}`
  for (let intento = 1; ; intento++) {
    try {
      const r = await pedirJSON(url)
      if (r.retCode !== 0) throw new Error(r.retMsg || 'error de Bybit')
      return r.result.list.map((it) => ({
        time: Number(it[0]) / 1000,
        open: +it[1], high: +it[2], low: +it[3], close: +it[4], volume: +it[5],
      }))
    } catch (err) {
      if (intento >= 4) throw err
      await esperar(1000 * intento)
    }
  }
}

/**
 * Descarga (o completa desde la caché) las velas de los últimos `dias` días.
 * La caché vive en data/historico/ para no volver a bajar todo cada vez.
 */
async function obtenerHistorial(interval, dias, { dirCache, onProgreso } = {}) {
  const segVela = Number(interval) * 60
  const ahora = Math.floor(Date.now() / 1000)
  const desde = ahora - dias * 86400
  const archivo = dirCache ? path.join(dirCache, `BTCUSDT_${interval}.json`) : null

  const porTiempo = new Map()
  if (archivo && fs.existsSync(archivo)) {
    try { for (const v of JSON.parse(fs.readFileSync(archivo, 'utf8'))) porTiempo.set(v.time, v) } catch { /* caché rota: se rehace */ }
  }
  const tiempos = [...porTiempo.keys()].sort((a, b) => a - b)
  const primero = tiempos[0]
  const ultimo = tiempos[tiempos.length - 1]

  // Tramos que faltan: lo nuevo (después de la caché) y lo viejo (antes de la caché)
  const tramos = []
  if (!tiempos.length) tramos.push([desde, ahora])
  else {
    // Falta al menos una vela cerrada después de la última guardada
    if (ultimo + 2 * segVela <= ahora) tramos.push([ultimo, ahora])
    if (primero - desde > segVela) tramos.push([desde, primero])
  }

  const totalVelas = tramos.reduce((a, [d, h]) => a + (h - d) / segVela, 0)
  let bajadas = 0
  for (const [d, h] of tramos) {
    let end = h * 1000
    while (end / 1000 > d) {
      const lote = await pedirTramo(interval, end)
      if (!lote.length) break
      for (const v of lote) porTiempo.set(v.time, v)
      const masVieja = Math.min(...lote.map((v) => v.time))
      bajadas += lote.length
      onProgreso?.({ etapa: `descargando ${interval}m`, hecho: Math.min(bajadas, totalVelas), total: totalVelas })
      if (masVieja * 1000 >= end) break
      end = masVieja * 1000 - 1
      await esperar(120) // respetar el límite de pedidos de Bybit
    }
  }

  // Solo velas CERRADAS
  const todas = [...porTiempo.values()]
    .filter((v) => v.time + segVela <= ahora)
    .sort((a, b) => a.time - b.time)
  if (archivo) {
    fs.mkdirSync(path.dirname(archivo), { recursive: true })
    fs.writeFileSync(archivo, JSON.stringify(todas))
  }
  return todas.filter((v) => v.time >= desde)
}

// ───────────────────────── Backtest ─────────────────────────

/**
 * Corre el semáforo sobre todo el historial y simula cada señal.
 * @param {Array} velas5m  velas cerradas de 5m, en orden cronológico
 * @param {Array} velas30m velas cerradas de 30m, en orden cronológico
 */
async function correrBacktest(velas5m, velas30m, opts = {}) {
  const o = { ...OPCIONES_DEFECTO, ...opts }
  const operaciones = []
  if (!velas5m || velas5m.length < VENTANA_5M + 10) {
    throw new Error(`Hacen falta al menos ${VENTANA_5M + 10} velas de 5m para el backtest`)
  }

  // Prefiltro barato: HOT exige que la vela haya cruzado la EMA 12, así que en
  // corridas solo-HOT se evalúa el semáforo nada más en esas velas. WARM puede
  // darse sin ese cruce, por eso con WARM incluido se evalúan todas las velas.
  const closes = velas5m.map((v) => v.close)
  const ema12 = EMA.calculate({ period: 12, values: closes })
  const offEma = closes.length - ema12.length

  const soloHot = o.alertas.length === 1 && o.alertas[0] === 'HOT'
  let j30 = 0 // cantidad de velas de 30m ya cerradas en el momento i
  const total = velas5m.length
  for (let i = VENTANA_5M; i < total - 1; i++) {
    if (i % 1000 === 0) {
      o.onProgreso?.({ etapa: 'simulando', hecho: i, total })
      await new Promise((r) => setImmediate(r)) // no congelar la app
    }
    const vela = velas5m[i]
    const e = ema12[i - offEma]
    const cruzo = e != null && ((vela.low < e && vela.close > e) || (vela.high > e && vela.close < e))
    if (soloHot && !cruzo) continue

    const cierre5 = vela.time + 300
    while (j30 < velas30m.length && velas30m[j30].time + 1800 <= cierre5) j30++
    const ventana30 = velas30m.slice(Math.max(0, j30 - VENTANA_30M), j30)
    const ind = calculateIndicators(velas5m.slice(i - VENTANA_5M + 1, i + 1), ventana30.length >= 200 ? ventana30 : null)
    // S/R siempre en gris: la lectura manual de hoy no vale para velas históricas
    const sem = evaluateSemaphore(ind, { srEstado: 'gris' })
    if (!sem || !sem.direccion || !o.alertas.includes(sem.alerta)) continue

    // Entrada al precio de apertura de la vela siguiente (cuando realmente podrías entrar)
    const entrada = velas5m[i + 1].open
    const plan = planDeOperacion({ direccion: sem.direccion, entrada, ema12: ind.ema12, vela }, o)
    if (!plan) continue
    const res = simularSalida(plan, velas5m.slice(i + 1, i + 1 + o.maxVelas), o)
    if (res.pendiente) continue

    const t = velas5m[i + 1].time
    operaciones.push({
      time: t,
      fecha: new Date(t * 1000).toISOString(),
      ...contextoHorario(t),
      direccion: sem.direccion,
      alerta: sem.alerta,
      score: sem.score,
      adx: ind.adx != null ? Math.round(ind.adx * 10) / 10 : null,
      rsi: ind.rsi,
      atrPct: ind.atrPct,
      stopPct: Math.round(plan.stopPct * 1000) / 1000,
      ...res,
    })
  }
  o.onProgreso?.({ etapa: 'listo', hecho: total, total })
  return { operaciones, resumen: resumirBacktest(operaciones, o), opciones: limpiarOpciones(o), velas: total, desde: velas5m[0].time, hasta: velas5m[total - 1].time }
}

function limpiarOpciones(o) {
  const { onProgreso, ...resto } = o
  return resto
}

const bucketADX = (a) => (a == null ? null : a < 20 ? '<20' : a < 25 ? '20-25' : a < 35 ? '25-35' : '35+')
const bucketATR = (a) => (a == null ? null : a < 0.1 ? '<0.10%' : a < 0.2 ? '0.10-0.20%' : a < 0.35 ? '0.20-0.35%' : '0.35%+')

/** Arma todas las tablas: general, por alerta, sesión, hora, día, dirección, ADX y ATR. */
function resumirBacktest(ops, o = OPCIONES_DEFECTO) {
  const R = (x) => x.rNeto
  const minN = 30
  const resumen = {
    general: resumirR(ops.map(R), minN),
    porAlerta: agruparR(ops, (x) => x.alerta, R, minN),
    porSesion: agruparR(ops, (x) => x.sesion, R, minN, ORDEN_SESIONES),
    porHora: agruparR(ops, (x) => String(x.hora_arg).padStart(2, '0'), R, minN),
    porBloque: agruparR(ops, (x) => bloqueHorario(x.hora_arg), R, minN),
    porDia: agruparR(ops, (x) => x.dia_semana, R, minN, ORDEN_DIAS),
    porDireccion: agruparR(ops, (x) => x.direccion, R, minN),
    porADX: agruparR(ops, (x) => bucketADX(x.adx), R, minN, ['<20', '20-25', '25-35', '35+']),
    porATR: agruparR(ops, (x) => bucketATR(x.atrPct), R, minN, ['<0.10%', '0.10-0.20%', '0.20-0.35%', '0.35%+']),
    porMotivo: Object.fromEntries(['target', 'stop', 'tiempo'].map((m) => [m, ops.filter((x) => x.motivo === m).length])),
  }
  // Solo HOT, que es lo que la estrategia dice operar
  const hot = ops.filter((x) => x.alerta === 'HOT')
  resumen.hotPorSesion = agruparR(hot, (x) => x.sesion, R, minN, ORDEN_SESIONES)
  resumen.hotPorBloque = agruparR(hot, (x) => bloqueHorario(x.hora_arg), R, minN)

  // Franjas destacadas: con muestra suficiente, ordenadas por expectativa
  const franjas = Object.entries(resumen.porBloque).filter(([, v]) => v.n >= minN)
  resumen.mejoresFranjas = franjas.filter(([, v]) => v.expectativaR > 0).sort((a, b) => b[1].expectativaR - a[1].expectativaR).slice(0, 3).map(([k, v]) => ({ franja: k, ...v }))
  resumen.peoresFranjas = franjas.filter(([, v]) => v.expectativaR < 0).sort((a, b) => a[1].expectativaR - b[1].expectativaR).slice(0, 3).map(([k, v]) => ({ franja: k, ...v }))
  resumen.comisionPromedioR = ops.length ? Math.round((ops.reduce((a, x) => a + x.comisionR, 0) / ops.length) * 100) / 100 : null
  resumen.notas = [
    'R neto = resultado en múltiplos del riesgo, ya descontada la comisión (taker 0.055% por lado).',
    'Estructura S/R no se evalúa en el backtest (es manual): el score máximo es 85.',
    'Si stop y target caen en la misma vela se cuenta como stop (pesimista).',
    `Un grupo se marca "confiable" con ${minN}+ operaciones y t > 2 (difícil que sea suerte).`,
  ]
  return resumen
}

module.exports = {
  OPCIONES_DEFECTO,
  planDeOperacion,
  simularSalida,
  obtenerHistorial,
  correrBacktest,
  resumirBacktest,
}
