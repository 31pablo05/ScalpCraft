import { useState, useEffect } from 'react'

// Configuración del gestor de riesgo: cuánto arriesgar por trade y cuándo cortar el día.

const CAMPOS = [
  { k: 'capitalUSDT', label: 'Capital de la cuenta (USDT)', ayuda: 'Saldo de tu cuenta demo de Bybit' },
  { k: 'riesgoPorTradeUSDT', label: 'Riesgo por trade (USDT)', ayuda: 'Lo que perdés si toca el stop, con comisiones. Recomendado: 0.5–1% del capital' },
  { k: 'apalancamiento', label: 'Apalancamiento', ayuda: 'Solo cambia el margen. El riesgo lo define el stop y el tamaño' },
  { k: 'metaDiariaUSDT', label: 'Meta diaria (USDT)', ayuda: 'Al llegar, la app sugiere cerrar el día' },
  { k: 'maxPerdidaDiariaUSDT', label: 'Pérdida máxima diaria (USDT)', ayuda: 'Al llegar, NO OPERAR hasta mañana' },
  { k: 'maxTradesDia', label: 'Máximo de trades por día', ayuda: 'Más trades = más comisión y más cansancio' },
  { k: 'maxPerdidasSeguidas', label: 'Cortar tras N pérdidas seguidas', ayuda: 'Evita operar por revancha' },
]

// Ganancia neta de un TP 2:1 cuando la pérdida al stop (con comisiones) es `riesgo`
const ganancia = (riesgo, dist) => {
  const r = Number(riesgo) || 0
  const com = 2 * 0.00055
  return ((r * (2 * dist - com)) / (dist + com)).toFixed(2)
}

export default function RiesgoConfig({ abierto, onCerrar }) {
  const [cfg, setCfg] = useState(null)
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    if (abierto) window.electronAPI.getRiesgo?.().then(setCfg)
  }, [abierto])

  if (!abierto) return null

  const guardar = async () => {
    setGuardando(true)
    setError(null)
    const r = await window.electronAPI.setRiesgo(cfg)
    setGuardando(false)
    if (r?.ok) onCerrar?.()
    else setError(r?.error || 'No se pudo guardar')
  }

  return (
    <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center" onClick={onCerrar}>
      <div className="bg-slate-900 border border-slate-700 rounded-lg p-4 w-[440px] max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-sm font-semibold text-slate-200 mb-3">Gestor de riesgo</h3>
        {!cfg ? <p className="text-sm text-slate-400">Cargando…</p> : (
          <div className="space-y-2">
            {CAMPOS.map((c) => (
              <div key={c.k}>
                <label className="text-xs text-slate-300 block">{c.label}</label>
                <input type="number" step="0.1" value={cfg[c.k] ?? ''}
                  onChange={(e) => setCfg({ ...cfg, [c.k]: e.target.value })}
                  className="w-full bg-slate-800 border border-slate-700 rounded px-2 py-1 text-sm text-slate-100 font-mono" />
                <p className="text-[11px] text-slate-500">{c.ayuda}</p>
              </div>
            ))}
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input type="checkbox" checked={cfg.alertasOperables?.includes('WARM')}
                onChange={(e) => setCfg({ ...cfg, alertasOperables: e.target.checked ? ['HOT', 'WARM'] : ['HOT'] })} />
              Avisar ENTRAR también con WARM (más señales, menos filtradas; solo si el backtest lo justifica)
            </label>
            <p className="text-[11px] text-slate-400 bg-slate-800/60 rounded p-2">
              Como el riesgo ya incluye la comisión, un TP 2:1 NO deja 2× el riesgo: con stop a 0.20% deja
              ~{ganancia(cfg.riesgoPorTradeUSDT, 0.002)} USDT y con stop a 0.40% ~{ganancia(cfg.riesgoPorTradeUSDT, 0.004)} USDT.
              Stops muy chicos (menos de 0.15%) casi no dejan ganancia: la app los descarta.
            </p>
            {error && <p className="text-xs text-red-400">{error}</p>}
            <div className="flex justify-end gap-2 pt-1">
              <button onClick={onCerrar} className="px-3 py-1 rounded bg-slate-800 text-slate-300 text-sm">Cancelar</button>
              <button onClick={guardar} disabled={guardando} className="px-3 py-1 rounded bg-emerald-600 text-white text-sm font-medium disabled:opacity-50">
                {guardando ? 'Guardando…' : 'Guardar'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
