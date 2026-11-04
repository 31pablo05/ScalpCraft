import { useState } from 'react'

export default function VetoBanner({ activo = false, razon = '', onToggle }) {
  const [mostrarInput, setMostrarInput] = useState(false)
  const [razonInput, setRazonInput] = useState('Análisis fundamental desfavorable')

  // Manejar activación del veto
  const handleActivar = () => {
    setMostrarInput(true)
  }

  // Confirmar activación con razón
  const handleConfirmar = () => {
    if (onToggle) {
      onToggle(true, razonInput)
    }
    setMostrarInput(false)
  }

  // Cancelar activación
  const handleCancelar = () => {
    setMostrarInput(false)
    setRazonInput('Análisis fundamental desfavorable')
  }

  // Manejar desactivación
  const handleDesactivar = () => {
    if (onToggle) {
      onToggle(false, '')
    }
  }

  // Si está activo, mostrar el banner grande
  if (activo) {
    return (
      <div className="bg-slate-800 rounded-lg border border-slate-700 p-4 shadow-lg">
        <div className="flex items-start gap-3">
          {/* Ícono */}
          <div className="text-4xl shrink-0">🚫</div>
          
          {/* Contenido */}
          <div className="flex-1">
            <h3 className="text-lg font-bold text-slate-300 mb-1">
              MODO VETO ACTIVO
            </h3>
            <p className="text-sm text-slate-400 mb-2">
              <span className="mr-1">⚠️</span>
              {razon}
            </p>
            <p className="text-xs text-slate-500 leading-relaxed mb-3">
              Ninguna confluencia te debería tentar hoy. Cerrá la app o usala solo para practicar.
            </p>
            
            {/* Botón desactivar */}
            <button
              onClick={handleDesactivar}
              className="text-xs px-3 py-1.5 bg-red-500/20 text-red-400 border border-red-500/40 rounded-md hover:bg-red-500/30 transition-colors"
            >
              Desactivar veto
            </button>
          </div>
        </div>
      </div>
    )
  }

  // Si está mostrando el input para activar
  if (mostrarInput) {
    return (
      <div className="bg-slate-900 rounded-lg border border-slate-700 p-3">
        <div className="mb-2">
          <label className="text-xs text-slate-400 block mb-1">
            Razón del veto:
          </label>
          <input
            type="text"
            value={razonInput}
            onChange={(e) => setRazonInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                handleConfirmar()
              } else if (e.key === 'Escape') {
                handleCancelar()
              }
            }}
            className="w-full px-2 py-1.5 bg-slate-800 border border-slate-700 rounded text-sm text-slate-300 focus:outline-none focus:border-slate-600"
            placeholder="Ej: Noticia macro hoy"
            autoFocus
          />
        </div>
        <div className="flex gap-2">
          <button
            onClick={handleConfirmar}
            className="flex-1 text-xs px-3 py-1.5 bg-slate-700 text-slate-300 rounded hover:bg-slate-600 transition-colors"
          >
            Aplicar
          </button>
          <button
            onClick={handleCancelar}
            className="text-xs px-3 py-1.5 text-slate-500 hover:text-slate-400 transition-colors"
          >
            Cancelar
          </button>
        </div>
      </div>
    )
  }

  // Estado inactivo - botón pequeño discreto
  return (
    <button
      onClick={handleActivar}
      className="w-full text-xs text-slate-500 border border-dashed border-slate-700 rounded-lg px-3 py-2 hover:border-slate-600 hover:text-slate-400 transition-colors"
    >
      🚫 Activar Veto del Día
    </button>
  )
}
