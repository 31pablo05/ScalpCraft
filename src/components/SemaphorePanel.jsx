import { useState, useEffect } from 'react'
import SemaphoreLight from './SemaphoreLight'

export default function SemaphorePanel({ semaphore, onSRFilterChange }) {
  const [srFilterState, setSRFilterState] = useState('gris')

  // Sincronizar estado del filtro S/R si viene en el semaphore
  useEffect(() => {
    if (semaphore?.filtros?.estructura?.estado) {
      setSRFilterState(semaphore.filtros.estructura.estado)
    }
  }, [semaphore])

  // Manejar cambio del filtro S/R
  const handleSRChange = (estado) => {
    setSRFilterState(estado)
    if (onSRFilterChange) {
      onSRFilterChange(estado)
    }
  }

  // Clases del chip de alerta
  const getAlertChipClasses = (alerta) => {
    const baseClasses = "text-xs px-2.5 py-1 rounded-md border font-medium"
    
    switch (alerta) {
      case 'HOT':
        return `${baseClasses} bg-emerald-500/20 text-emerald-400 border-emerald-500/40`
      case 'WARM':
        return `${baseClasses} bg-amber-500/20 text-amber-400 border-amber-500/40`
      default:
        return `${baseClasses} bg-slate-700/50 text-slate-500 border-slate-700`
    }
  }

  // Texto del chip de alerta
  const getAlertText = (alerta) => {
    switch (alerta) {
      case 'HOT':
        return '🔥 HOT'
      case 'WARM':
        return '⚡ WARM'
      default:
        return '❄️ COLD'
    }
  }

  // Si no hay datos, mostrar loading
  if (!semaphore) {
    return (
      <div className="bg-slate-900 rounded-lg border border-slate-800 p-4">
        <h3 className="text-xs uppercase tracking-wider text-slate-400 mb-3">
          Semáforo de Confluencia
        </h3>
        <div className="text-center py-8">
          <div className="w-8 h-8 border-3 border-slate-700 border-t-emerald-500 rounded-full animate-spin mx-auto mb-2"></div>
          <p className="text-slate-500 text-sm">Cargando señales...</p>
        </div>
      </div>
    )
  }

  const { filtros, score, alerta, direccion } = semaphore

  return (
    <div className="bg-slate-900 rounded-lg border border-slate-800 p-3">
      {/* Header con título y alerta */}
      <div className="flex items-center justify-between mb-3 pb-2 border-b border-slate-800">
        <h3 className="text-xs uppercase tracking-wider text-slate-400">
          Semáforo de Confluencia
          <span className={`ml-2 font-bold ${direccion === 'long' ? 'text-emerald-400' : direccion === 'short' ? 'text-red-400' : 'text-slate-500'}`}>
            {direccion ? `· ${direccion.toUpperCase()}` : '· SIN SESGO'}
          </span>
        </h3>
        <span className={getAlertChipClasses(alerta)}>
          {getAlertText(alerta)}
        </span>
      </div>

      {/* Score general */}
      <div className="mb-3 pb-3 border-b border-slate-800">
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-xs text-slate-400">Score de Confluencia</span>
          <span className="text-lg font-mono font-bold text-emerald-400">
            {score.toFixed(1)}%
          </span>
        </div>
        {/* Barra de progreso */}
        <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
          <div
            className={`h-full transition-all duration-500 ${
              score >= 75 ? 'bg-emerald-500' :
              score >= 50 ? 'bg-amber-500' :
              'bg-slate-600'
            }`}
            style={{ width: `${score}%` }}
          />
        </div>
      </div>

      {/* Lista de filtros */}
      <div className="space-y-0">
        {/* Filtro 1: Sesgo EMA 200 */}
        {filtros.sesgo && (
          <>
            <SemaphoreLight
              nombre="Sesgo EMA 200"
              estado={filtros.sesgo.estado}
              label={filtros.sesgo.label}
              valor={filtros.sesgo.valor}
              peso={1.0}
            />
            <div className="border-b border-slate-800/50"></div>
          </>
        )}

        {/* Filtro 2: Cruce 12/21 */}
        {filtros.cruce && (
          <>
            <SemaphoreLight
              nombre="Cruce 12 / 21"
              estado={filtros.cruce.estado}
              label={filtros.cruce.label}
              valor={filtros.cruce.valor}
              peso={1.5}
            />
            <div className="border-b border-slate-800/50"></div>
          </>
        )}

        {/* Filtro 3: DMI / ADX */}
        {filtros.dmi && (
          <>
            <SemaphoreLight
              nombre="DMI / ADX"
              estado={filtros.dmi.estado}
              label={filtros.dmi.label}
              valor={filtros.dmi.valor}
              peso={1.5}
            />
            <div className="border-b border-slate-800/50"></div>
          </>
        )}

        {/* Filtro 4: RSI 14 */}
        {filtros.rsi && (
          <>
            <SemaphoreLight
              nombre="RSI 14"
              estado={filtros.rsi.estado}
              label={filtros.rsi.label}
              valor={filtros.rsi.valor}
              peso={1.0}
            />
            <div className="border-b border-slate-800/50"></div>
          </>
        )}

        {/* Filtro 5: Cierre vs EMA 12 ⭐ (el más importante) */}
        {filtros.cierre && (
          <>
            <SemaphoreLight
              nombre="Cierre vs EMA 12"
              estado={filtros.cierre.estado}
              label={filtros.cierre.label}
              valor={filtros.cierre.valor}
              peso={2.0}
              destacado={true}
            />
            <div className="border-b border-slate-800/50"></div>
          </>
        )}

        {/* Filtro 6: Estructura S/R (manual) */}
        {filtros.estructura && (
          <>
            <SemaphoreLight
              nombre="Estructura S/R"
              estado={filtros.estructura.estado}
              label={filtros.estructura.label}
              valor={filtros.estructura.valor}
              peso={1.5}
            />
            
            {/* Controles manuales para S/R */}
            <div className="px-2 pb-2 mt-1">
              <div className="flex items-center gap-1.5 justify-end">
                <button
                  onClick={() => handleSRChange('verde')}
                  className={`text-xs px-2 py-1 rounded transition-colors ${
                    srFilterState === 'verde'
                      ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40'
                      : 'bg-slate-800 text-slate-500 border border-slate-700 hover:border-emerald-500/30'
                  }`}
                >
                  🟢 OK
                </button>
                <button
                  onClick={() => handleSRChange('amarillo')}
                  className={`text-xs px-2 py-1 rounded transition-colors ${
                    srFilterState === 'amarillo'
                      ? 'bg-amber-500/20 text-amber-400 border border-amber-500/40'
                      : 'bg-slate-800 text-slate-500 border border-slate-700 hover:border-amber-500/30'
                  }`}
                >
                  🟡 Dudoso
                </button>
                <button
                  onClick={() => handleSRChange('rojo')}
                  className={`text-xs px-2 py-1 rounded transition-colors ${
                    srFilterState === 'rojo'
                      ? 'bg-red-500/20 text-red-400 border border-red-500/40'
                      : 'bg-slate-800 text-slate-500 border border-slate-700 hover:border-red-500/30'
                  }`}
                >
                  🔴 No hay nivel
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Resumen de contadores */}
      <div className="mt-3 pt-3 border-t border-slate-800">
        <div className="flex items-center justify-center gap-4 text-xs">
          <div className="flex items-center gap-1">
            <div className="w-2 h-2 rounded-full bg-emerald-400"></div>
            <span className="text-slate-400">{semaphore.verdeCount || 0}</span>
          </div>
          <div className="flex items-center gap-1">
            <div className="w-2 h-2 rounded-full bg-amber-400"></div>
            <span className="text-slate-400">{semaphore.amarilloCount || 0}</span>
          </div>
          <div className="flex items-center gap-1">
            <div className="w-2 h-2 rounded-full bg-red-400"></div>
            <span className="text-slate-400">{semaphore.rojoCount || 0}</span>
          </div>
          <div className="flex items-center gap-1">
            <div className="w-2 h-2 rounded-full bg-slate-600"></div>
            <span className="text-slate-400">{semaphore.grisCount || 0}</span>
          </div>
        </div>
      </div>
    </div>
  )
}
