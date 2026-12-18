#!/usr/bin/env node
// Backtest de la Estrategia 1 desde la terminal (no hace falta abrir la app).
//
//   npm run backtest                 → últimos 90 días
//   npm run backtest -- --dias 180   → últimos 180 días
//   npm run backtest -- --stop vela  → stop en el extremo de la vela en vez de la EMA 12
//   npm run backtest -- --solo-hot   → solo señales HOT
//   npm run backtest -- --ratio 3    → target 3:1 en vez de 2:1
//   npm run backtest -- --min-stop 0.1 → aceptar stops desde 0.10% (por defecto 0.15%)
//
// Guarda el resultado completo en data/backtests/ (JSON) y lo muestra en pantalla.
// La app lo puede leer desde la pestaña Stats → Backtest.

const fs = require('fs')
const path = require('path')
const { obtenerHistorial, correrBacktest } = require('../electron/services/backtest')
const { ETIQUETAS_SESION } = require('../electron/services/sesiones')

const args = process.argv.slice(2)
const arg = (nombre, def) => {
  const i = args.indexOf(`--${nombre}`)
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : def
}
const dias = Math.min(Math.max(parseInt(arg('dias', '90'), 10) || 90, 15), 730)
const modoStop = arg('stop', 'ema12') === 'vela' ? 'vela' : 'ema12'
const alertas = args.includes('--solo-hot') ? ['HOT'] : ['HOT', 'WARM']
const minStopPct = Math.min(Math.max(parseFloat(arg('min-stop', '0.15')) || 0.15, 0.03), 1)
const ratio = Math.min(Math.max(parseFloat(arg('ratio', '2')) || 2, 1), 5)

const DATA = path.join(__dirname, '..', 'data')

function linea(nombre, v) {
  if (!v || !v.n) return
  const exp = v.expectativaR == null ? '   —  ' : `${v.expectativaR > 0 ? '+' : ''}${v.expectativaR.toFixed(2)}R`
  const marca = v.confiable ? '  ✓ confiable' : v.n < 30 ? '  (pocos datos)' : ''
  console.log(`  ${nombre.padEnd(18)} n=${String(v.n).padStart(4)}  win ${String(v.winrate ?? '—').padStart(5)}%  exp ${exp.padStart(7)}  PF ${String(v.profitFactor ?? '—').padStart(5)}${marca}`)
}

function tabla(titulo, grupo, etiquetas = {}) {
  console.log(`\n${titulo}`)
  for (const [k, v] of Object.entries(grupo || {})) linea(etiquetas[k] || k, v)
}

async function main() {
  console.log(`\nScalpCraft · backtest BTC/USDT 5m · últimos ${dias} días · stop: ${modoStop} · target ${ratio}:1 · stop mín ${minStopPct}% · alertas: ${alertas.join('+')}\n`)
  const progreso = ({ etapa, hecho, total }) => {
    process.stdout.write(`\r  ${etapa.padEnd(18)} ${Math.round((hecho / total) * 100)}%   `)
  }
  const dirCache = path.join(DATA, 'historico')
  const v5 = await obtenerHistorial('5', dias + 2, { dirCache, onProgreso: progreso })
  const v30 = await obtenerHistorial('30', dias + 6, { dirCache, onProgreso: progreso })
  const t0 = Date.now()
  const r = await correrBacktest(v5, v30, { modoStop, alertas, ratio, minStopPct, onProgreso: progreso })
  process.stdout.write(`\r  listo en ${((Date.now() - t0) / 1000).toFixed(0)}s${' '.repeat(30)}\n`)

  const s = r.resumen
  tabla('GENERAL', { 'Todas las señales': s.general })
  tabla('POR ALERTA', s.porAlerta)
  tabla('POR SESIÓN (hora ARG)', s.porSesion, ETIQUETAS_SESION)
  tabla('POR FRANJA DE 2 HORAS (ARG)', s.porBloque)
  tabla('POR DÍA', s.porDia)
  tabla('POR DIRECCIÓN', s.porDireccion)
  tabla('POR ADX', s.porADX)
  tabla('POR VOLATILIDAD (ATR 5m)', s.porATR)
  console.log(`\nSalidas: ${s.porMotivo.target} target · ${s.porMotivo.stop} stop · ${s.porMotivo.tiempo} por tiempo`)
  console.log(`Comisión promedio: ${s.comisionPromedioR}R por operación`)
  if (s.mejoresFranjas.length) console.log(`Mejores franjas: ${s.mejoresFranjas.map((f) => `${f.franja} (${f.expectativaR > 0 ? '+' : ''}${f.expectativaR}R, n=${f.n})`).join(' · ')}`)
  if (s.peoresFranjas.length) console.log(`Peores franjas:  ${s.peoresFranjas.map((f) => `${f.franja} (${f.expectativaR}R, n=${f.n})`).join(' · ')}`)
  console.log('\n' + s.notas.map((n) => `· ${n}`).join('\n'))

  const dir = path.join(DATA, 'backtests')
  fs.mkdirSync(dir, { recursive: true })
  const archivo = path.join(dir, `backtest-${new Date().toISOString().slice(0, 10)}-${dias}d-${modoStop}-${ratio}a1.json`)
  fs.writeFileSync(archivo, JSON.stringify({ creado: new Date().toISOString(), dias, ...r }, null, 1))
  console.log(`\nGuardado en ${path.relative(process.cwd(), archivo)}\n`)
}

main().catch((err) => {
  console.error('\nError en el backtest:', err.message)
  process.exit(1)
})
