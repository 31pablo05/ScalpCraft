const test = require('node:test')
const assert = require('node:assert')
const { calcularTamano, estadoDelDia, evaluarTradeAbierto, construirAsistente, normalizarRiesgo } = require('../electron/services/asistente')

const semHot = (direccion = 'long') => ({
  direccion, alerta: 'HOT', score: 80,
  filtros: { sesgo: { estado: 'verde' }, cruce: { estado: 'verde' }, dmi: { estado: 'verde' }, rsi: { estado: 'verde' }, cierre: { estado: 'verde' }, estructura: { estado: 'gris', label: 'No evaluado' } },
})

test('tamaño: si toca el stop se pierde exactamente el riesgo, comisiones incluidas', () => {
  const t = calcularTamano({ entrada: 100000, stop: 99800, riesgoUSDT: 1.5, apalancamiento: 20, capitalUSDT: 1000 })
  const perdida = t.nocionalUSDT * 0.002 + t.comisionUSDT
  assert.ok(Math.abs(perdida - 1.5) < 0.01, `pérdida=${perdida}`)
  assert.ok(Math.abs(t.margenUSDT - t.nocionalUSDT / 20) < 0.01)
  assert.strictEqual(t.margenSuficiente, true)
})

test('ENTRAR con HOT: precios, tamaño y ganancia neta coherentes', () => {
  const a = construirAsistente({
    semaphore: semHot('long'),
    indicators: { ema12: 99850, lastClose: 100000 },
    vela: { time: 1766000000, open: 99900, high: 100050, low: 99800, close: 100000 },
    tradesHoy: [],
  })
  assert.strictEqual(a.accion, 'ENTRAR')
  assert.ok(a.stop < a.entrada && a.target > a.entrada)
  assert.ok(Math.abs((a.target - a.entrada) - 2 * (a.entrada - a.stop)) < 0.2)
  assert.ok(a.gananciaSiTargetUSDT > 1 && a.gananciaSiTargetUSDT < 3)
})

test('short: stop arriba y TP abajo', () => {
  const a = construirAsistente({
    semaphore: semHot('short'),
    indicators: { ema12: 100150, lastClose: 100000 },
    vela: { time: 1766000000, open: 100100, high: 100200, low: 99950, close: 100000 },
  })
  assert.strictEqual(a.accion, 'ENTRAR')
  assert.ok(a.stop > a.entrada && a.target < a.entrada)
})

test('WARM no dispara ENTRAR salvo que se habilite', () => {
  const sem = { ...semHot(), alerta: 'WARM' }
  const args = { semaphore: sem, indicators: { ema12: 99850, lastClose: 100000 }, vela: { time: 1, open: 99900, high: 100050, low: 99800, close: 100000 } }
  assert.strictEqual(construirAsistente(args).accion, 'ESPERAR')
  assert.strictEqual(construirAsistente({ ...args, riesgo: { alertasOperables: ['HOT', 'WARM'] } }).accion, 'ENTRAR')
})

test('veto y gestor de riesgo frenan las entradas', () => {
  const args = { semaphore: semHot(), indicators: { ema12: 99850, lastClose: 100000 }, vela: { time: 1, open: 99900, high: 100050, low: 99800, close: 100000 } }
  assert.strictEqual(construirAsistente({ ...args, veto: true }).accion, 'NO_OPERAR')
  const dosStops = [{ resultado: 'perdida', pnl_usdt: -1.5 }, { resultado: 'perdida', pnl_usdt: -1.5 }]
  const a = construirAsistente({ ...args, tradesHoy: dosStops })
  assert.strictEqual(a.accion, 'NO_OPERAR')
  assert.match(a.mensaje, /seguidas/)
  const meta = estadoDelDia([{ resultado: 'ganada', pnl_usdt: 2 }, { resultado: 'ganada', pnl_usdt: 1.2 }], { metaDiariaUSDT: 3 })
  assert.strictEqual(meta.bloqueado, true)
  assert.match(meta.razon, /Meta cumplida/)
  assert.strictEqual(estadoDelDia([{ resultado: 'perdida', pnl_usdt: -1 }, { resultado: 'ganada', pnl_usdt: 1.4 }]).bloqueado, false)
})

test('trade abierto: SALIR en TP, en stop y por tiempo', () => {
  const trade = { id: 1, direccion: 'long', precio_entrada: 100000, stop_loss: 99800, take_profit: 100400, fecha_hora: new Date().toISOString() }
  assert.strictEqual(evaluarTradeAbierto(trade, 100100).accion, 'EN_OPERACION')
  assert.strictEqual(evaluarTradeAbierto(trade, 100100).rActual, 0.5)
  assert.strictEqual(evaluarTradeAbierto(trade, 100410).motivo, 'target')
  assert.strictEqual(evaluarTradeAbierto(trade, 99790).motivo, 'stop')
  const viejo = { ...trade, fecha_hora: new Date(Date.now() - 4 * 3600000).toISOString() }
  assert.strictEqual(evaluarTradeAbierto(viejo, 100100).motivo, 'tiempo')
})

test('normalizarRiesgo ignora valores inválidos', () => {
  const c = normalizarRiesgo({ riesgoPorTradeUSDT: '-3', apalancamiento: '500', metaDiariaUSDT: 'abc', alertasOperables: ['XXX'] })
  assert.strictEqual(c.riesgoPorTradeUSDT, 1.5)
  assert.strictEqual(c.apalancamiento, 100)
  assert.strictEqual(c.metaDiariaUSDT, 3)
  assert.deepStrictEqual(c.alertasOperables, ['HOT'])
})
