// Prueba los servicios que usan SQLite, fuera de Electron (con un mock de 'electron').
// Requiere better-sqlite3 compilado para Node: `npm rebuild better-sqlite3`
// (después, para volver a usar la app: `npm run rebuild-native`).
const test = require('node:test')
const assert = require('node:assert')
const Module = require('module')
const fs = require('fs')
const os = require('os')
const path = require('path')

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'scalpcraft-'))
const cargarOriginal = Module._load
Module._load = function (req, ...rest) {
  if (req === 'electron') return { app: { isPackaged: true, getPath: () => tmp } }
  return cargarOriginal.call(this, req, ...rest)
}

let db
try {
  db = require('../electron/services/db')
  db.initDB()
} catch (err) {
  test('SQLite disponible', { skip: `better-sqlite3 no compilado para Node (${err.message.split('\n')[0]})` }, () => {})
  db = null
}

if (db) {
  const trades = require('../electron/services/trades')
  const senales = require('../electron/services/senales')

  test('guardar trade agrega hora ARG, sesión y distancia del stop', () => {
    const id = trades.saveTrade({ direccion: 'long', precio_entrada: 100000, stop_loss: 99800, monto_usdt: 10, apalancamiento: 20, fecha_hora: '2026-12-18T14:35:00Z' })
    const t = db.getDB().prepare('SELECT * FROM trades WHERE id = ?').get(id)
    assert.strictEqual(t.hora_arg, 11)
    assert.strictEqual(t.sesion, 'londres_ny')
    assert.strictEqual(t.stop_pct, 0.2)
  })

  test('cerrar trade calcula MFE/MAE con las velas', () => {
    const id = trades.saveTrade({ direccion: 'long', precio_entrada: 100000, stop_loss: 99800, monto_usdt: 10, apalancamiento: 20, fecha_hora: new Date(Date.now() - 20 * 60000).toISOString() })
    const ahora = Math.floor(Date.now() / 1000)
    const velas = [
      // Vela anterior a la entrada: su máximo NO cuenta como excursión del trade
      { time: ahora - 1500, open: 100000, high: 101000, low: 99000, close: 100000 },
      { time: ahora - 900, open: 100000, high: 100250, low: 99950, close: 100100 },
      { time: ahora - 600, open: 100100, high: 100150, low: 99900, close: 99950 },
    ]
    trades.closeTrade(id, { precio_salida: 99950 }, velas)
    const t = db.getDB().prepare('SELECT * FROM trades WHERE id = ?').get(id)
    assert.strictEqual(t.mfe_r, 1.25)
    assert.strictEqual(t.mae_r, 0.5)
    const edge = trades.getEdgeStats('demo')
    assert.ok(edge.porSesion && edge.porBloque && edge.porDia)
  })

  test('señal HOT se registra una sola vez por vela y se resuelve sola', () => {
    const t0 = Date.parse('2026-12-18T14:25:00Z') / 1000
    const vela = { time: t0, open: 99900, high: 100050, low: 99850, close: 100000 }
    const semaphore = { direccion: 'long', alerta: 'HOT', score: 80, filtros: { sesgo: { estado: 'verde' } } }
    const indicators = { ema12: 99900, adx: 27, rsi: 58, atrPct: 0.15 }
    const id = senales.registrarSenal({ vela, indicators, semaphore, mercado: { fundingRate: 0.0001 } })
    assert.ok(id)
    assert.strictEqual(senales.registrarSenal({ vela, indicators, semaphore }), null)
    const s = db.getDB().prepare('SELECT * FROM senales WHERE id = ?').get(id)
    assert.strictEqual(s.estado, 'pendiente')
    assert.strictEqual(s.sesion, 'londres_ny')
    // La vela siguiente sube hasta el target
    const resueltas = senales.resolverPendientes([vela, { time: t0 + 300, open: 100000, high: s.precio_target + 10, low: 99990, close: s.precio_target }])
    assert.strictEqual(resueltas, 1)
    const fin = db.getDB().prepare('SELECT * FROM senales WHERE id = ?').get(id)
    assert.strictEqual(fin.estado, 'target')
    assert.ok(fin.r_neto > 0 && fin.r_neto < 2)
    const st = senales.getSenalesStats()
    assert.strictEqual(st.general.n, 1)
  })

  test('config persiste valores', () => {
    db.setConfig('sr_estado', 'verde')
    assert.strictEqual(db.getConfig('sr_estado'), 'verde')
    db.setConfig('veto', { activo: true, dia: '2026-12-18' })
    assert.deepStrictEqual(db.getConfig('veto'), { activo: true, dia: '2026-12-18' })
  })
}
