// Utilidades estadísticas compartidas por el diario, las señales y el backtest.

// Intervalo de confianza de Wilson (95%) para un porcentaje de aciertos.
// Con pocos datos, el winrate "real" puede estar muy lejos del observado.
function wilson(aciertos, n, z = 1.96) {
  if (!n) return [0, 0]
  const p = aciertos / n
  const den = 1 + (z * z) / n
  const centro = (p + (z * z) / (2 * n)) / den
  const margen = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den
  return [Math.max(0, centro - margen) * 100, Math.min(1, centro + margen) * 100]
}

const r1 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10) / 10)
const r2 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 100) / 100)

/**
 * Resume una lista de resultados en R (neto de comisiones).
 * - expectativaR: lo que se gana en promedio por cada 1R arriesgado
 * - t: expectativa dividida por su error estándar. |t| > 2 ≈ difícil que sea suerte
 * - confiable: hay muestra suficiente (n ≥ 30) y t > 2
 */
function resumirR(rs, minN = 30) {
  const vals = rs.filter((x) => x != null && Number.isFinite(x))
  const n = vals.length
  if (n === 0) return { n: 0, winrate: null, expectativaR: null, profitFactor: null, winrateIC95: [0, 0], t: null, confiable: false }
  const ganadas = vals.filter((x) => x > 0)
  const perdidas = vals.filter((x) => x < 0)
  const suma = vals.reduce((a, b) => a + b, 0)
  const media = suma / n
  const varianza = n > 1 ? vals.reduce((a, b) => a + (b - media) ** 2, 0) / (n - 1) : 0
  const t = varianza > 0 ? media / Math.sqrt(varianza / n) : null
  const brutoG = ganadas.reduce((a, b) => a + b, 0)
  const brutoP = Math.abs(perdidas.reduce((a, b) => a + b, 0))
  const [icMin, icMax] = wilson(ganadas.length, n)
  return {
    n,
    winrate: r1((ganadas.length / n) * 100),
    expectativaR: r2(media),
    sumaR: r2(suma),
    profitFactor: brutoP > 0 ? r2(brutoG / brutoP) : null,
    winrateIC95: [r1(icMin), r1(icMax)],
    t: r2(t),
    confiable: n >= minN && t != null && t > 2,
  }
}

/** Agrupa items por una clave y resume el R de cada grupo. */
function agruparR(items, claveFn, rFn, minN, orden = null) {
  const grupos = {}
  for (const it of items) {
    const k = claveFn(it)
    if (k == null) continue
    ;(grupos[k] = grupos[k] || []).push(rFn(it))
  }
  return Object.fromEntries(
    Object.entries(grupos)
      .sort(([a], [b]) => {
        if (orden) return (orden.indexOf(a) + 1 || 99) - (orden.indexOf(b) + 1 || 99)
        return a < b ? -1 : a > b ? 1 : 0
      })
      .map(([k, v]) => [k, resumirR(v, minN)])
  )
}

// Órdenes naturales para mostrar los grupos
const ORDEN_DIAS = ['lun', 'mar', 'mie', 'jue', 'vie', 'sab', 'dom']
const ORDEN_SESIONES = ['asia', 'londres', 'londres_ny', 'nueva_york', 'fuera']

module.exports = { wilson, resumirR, agruparR, r1, r2, ORDEN_DIAS, ORDEN_SESIONES }
