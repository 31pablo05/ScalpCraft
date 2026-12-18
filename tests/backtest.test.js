const test = require('node:test')
const assert = require('node:assert')
const { planDeOperacion, simularSalida, correrBacktest } = require('../electron/services/backtest')
const { resumirR } = require('../electron/services/estadistica')

// Caminata aleatoria con tendencia por tramos, reproducible
function sinteticas(n, seedInicial = 42) {
  let seed = seedInicial
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  const v5 = []
  let p = 90000
  const t0 = Date.parse('2026-09-01T00:00:00Z') / 1000
  for (let i = 0; i < n; i++) {
    const o = p
    const c = o + Math.sin(i / 400) * 8 + (rnd() - 0.5) * 120
    v5.push({ time: t0 + i * 300, open: o, high: Math.max(o, c) + rnd() * 60, low: Math.min(o, c) - rnd() * 60, close: c, volume: 1 })
    p = c
  }
  return v5
}

function a30m(v5) {
  const v30 = []
  for (let i = 0; i + 6 <= v5.length; i += 6) {
    const g = v5.slice(i, i + 6)
    v30.push({ time: g[0].time, open: g[0].open, high: Math.max(...g.map((x) => x.high)), low: Math.min(...g.map((x) => x.low)), close: g[5].close, volume: 6 })
  }
  return v30
}

const vela = (o, h, l, c, time = 0) => ({ time, open: o, high: h, low: l, close: c, volume: 1 })

test('plan long: stop apenas debajo de la EMA 12 y target a 2R', () => {
  const p = planDeOperacion({ direccion: 'long', entrada: 100000, ema12: 99850, vela: vela(99800, 100050, 99800, 100000) })
  assert.ok(p.stop < 99850)
  assert.strictEqual(Math.round(p.target - p.entrada), Math.round(2 * (p.entrada - p.stop)))
})

test('plan descarta stops demasiado chicos (la comisión se come la R)', () => {
  const p = planDeOperacion({ direccion: 'long', entrada: 100000, ema12: 99999, vela: vela(0, 0, 0, 0) }, { bufferStopPct: 0 })
  assert.strictEqual(p, null)
})

test('simulación: target, stop y caso pesimista cuando toca ambos en la misma vela', () => {
  const plan = { direccion: 'long', entrada: 100, stop: 99, target: 102, riesgo: 1 }
  const sinComision = { comision: 0 }
  assert.strictEqual(simularSalida(plan, [vela(100, 102.5, 99.5, 102)], sinComision).motivo, 'target')
  assert.strictEqual(simularSalida(plan, [vela(100, 100.5, 98.5, 99)], sinComision).motivo, 'stop')
  const ambos = simularSalida(plan, [vela(100, 103, 98, 100)], sinComision)
  assert.strictEqual(ambos.motivo, 'stop')
  assert.strictEqual(ambos.rNeto, -1)
})

test('simulación short y comisión descontada en R', () => {
  const plan = { direccion: 'short', entrada: 100000, stop: 100200, target: 99600, riesgo: 200 }
  const r = simularSalida(plan, [vela(100000, 100050, 99500, 99550)])
  assert.strictEqual(r.motivo, 'target')
  assert.strictEqual(r.rBruto, 2)
  // 0.055% x 2 lados sobre ~100k = ~110 USDT por BTC = 0.55R con 200 de riesgo
  assert.ok(Math.abs(r.comisionR - 0.55) < 0.01, `comisionR=${r.comisionR}`)
  assert.ok(Math.abs(r.rNeto - 1.45) < 0.01)
})

test('sin velas suficientes la operación queda pendiente', () => {
  const plan = { direccion: 'long', entrada: 100, stop: 99, target: 102, riesgo: 1 }
  assert.strictEqual(simularSalida(plan, [vela(100, 100.5, 99.5, 100)]).pendiente, true)
})

test('resumirR: expectativa, profit factor y confiabilidad', () => {
  const r = resumirR([1.45, -1.55, 1.45, 1.45, -1.55])
  assert.strictEqual(r.n, 5)
  assert.strictEqual(r.winrate, 60)
  assert.strictEqual(r.expectativaR, 0.25)
  assert.strictEqual(r.confiable, false) // muestra chica
})

test('el backtest ignora el S/R manual de hoy y cuenta WARM sin cruce de EMA 12', async () => {
  const { setSRFilter } = require('../electron/services/semaphore')
  const v5 = sinteticas(3000)
  const v30 = a30m(v5)
  const base = await correrBacktest(v5, v30)
  setSRFilter('verde')
  try {
    const conSR = await correrBacktest(v5, v30)
    assert.strictEqual(conSR.operaciones.length, base.operaciones.length)
    assert.deepStrictEqual(conSR.resumen.general, base.resumen.general)
  } finally {
    setSRFilter('gris')
  }
  const hot = await correrBacktest(v5, v30, { alertas: ['HOT'] })
  assert.ok(base.resumen.porAlerta.WARM?.n > 0, 'debería haber WARM')
  assert.strictEqual(hot.operaciones.length, base.resumen.porAlerta.HOT?.n ?? 0)
})

test('backtest completo sobre velas sintéticas', async () => {
  const v5 = sinteticas(6000)
  const v30 = a30m(v5)
  const r = await correrBacktest(v5, v30)
  assert.ok(r.operaciones.length > 0, 'debería encontrar señales')
  const s = r.resumen
  assert.strictEqual(s.general.n, r.operaciones.length)
  const sumaSesiones = Object.values(s.porSesion).reduce((a, g) => a + g.n, 0)
  assert.strictEqual(sumaSesiones, s.general.n)
  for (const op of r.operaciones) {
    assert.ok(['HOT', 'WARM'].includes(op.alerta))
    assert.ok(['target', 'stop', 'tiempo'].includes(op.motivo))
    assert.ok(op.hora_arg >= 0 && op.hora_arg < 24)
  }
})
