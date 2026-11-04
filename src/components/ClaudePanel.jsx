import { useState, useEffect } from 'react'

export default function ClaudePanel({ analisis, loading, onAnalyzeStats }) {
  const [historial, setHistorial] = useState([])
  const [analisisActual, setAnalisisActual] = useState(null)
  const [indiceSeleccionado, setIndiceSeleccionado] = useState(0)
  const [copiado, setCopiado] = useState(false)
  const [loadingStats, setLoadingStats] = useState(false)
  const [analisisStats, setAnalisisStats] = useState(null)
  const [vistaActual, setVistaActual] = useState('trade') // 'trade' o 'stats'

  // Actualizar historial cuando llega un nuevo análisis
  useEffect(() => {
    if (analisis && analisis.ok) {
      setHistorial(prev => {
        const nuevo = [{ ...analisis, timestamp: Date.now() }, ...prev].slice(0, 5)
        return nuevo
      })
      setAnalisisActual(analisis)
      setIndiceSeleccionado(0)
      setVistaActual('trade')
    }
  }, [analisis])

  // Listener de análisis automático
  useEffect(() => {
    const handleAutoAnalysis = (event, resultado) => {
      if (resultado && resultado.ok) {
        const analisisConFlag = { ...resultado, auto: true, timestamp: Date.now() }
        setHistorial(prev => {
          const nuevo = [analisisConFlag, ...prev].slice(0, 5)
          return nuevo
        })
        setAnalisisActual(analisisConFlag)
        setIndiceSeleccionado(0)
        setVistaActual('trade')
      }
    }

    window.electronAPI.onAutoAnalysis(handleAutoAnalysis)

    return () => {
      window.electronAPI.removeAutoAnalysisListener()
    }
  }, [])

  // Copiar al clipboard
  const handleCopiar = async () => {
    const texto = analisisActual?.texto || analisisStats?.texto
    if (!texto) return

    try {
      await navigator.clipboard.writeText(texto)
      setCopiado(true)
      setTimeout(() => setCopiado(false), 2000)
    } catch (err) {
      console.error('[ClaudePanel] Error copiando:', err)
    }
  }

  // Cambiar análisis seleccionado del historial
  const handleSeleccionarHistorial = (index) => {
    setIndiceSeleccionado(index)
    setAnalisisActual(historial[index])
    setVistaActual('trade')
  }

  // Analizar estadísticas
  const handleAnalyzeStats = async () => {
    setLoadingStats(true)
    setVistaActual('stats')

    try {
      const resultado = await window.electronAPI.analyzeStats('')
      setAnalisisStats(resultado)
      if (onAnalyzeStats) onAnalyzeStats(resultado)
    } catch (err) {
      console.error('[ClaudePanel] Error en análisis de stats:', err)
      setAnalisisStats({ ok: false, error: err.message })
    } finally {
      setLoadingStats(false)
    }
  }

  // Renderizar veredicto con color
  const getVeredictoStyle = (veredicto) => {
    if (veredicto?.includes('ENTRAR LONG')) {
      return {
        bg: 'bg-emerald-500/15',
        border: 'border-t-2 border-emerald-500',
        text: 'text-emerald-400'
      }
    } else if (veredicto?.includes('ENTRAR SHORT')) {
      return {
        bg: 'bg-red-500/15',
        border: 'border-t-2 border-red-500',
        text: 'text-red-400'
      }
    } else if (veredicto?.includes('ESPERAR')) {
      return {
        bg: 'bg-amber-500/15',
        border: 'border-t-2 border-amber-500',
        text: 'text-amber-400'
      }
    } else {
      return {
        bg: 'bg-slate-700/30',
        border: 'border-t-2 border-slate-600',
        text: 'text-slate-400'
      }
    }
  }

  // Estado: Sin análisis
  if (!loading && !analisisActual && !analisisStats) {
    return (
      <div className="bg-slate-900 rounded-lg border border-dashed border-slate-700 p-8">
        <div className="text-center space-y-2">
          <div className="text-5xl">🤖</div>
          <div className="text-slate-400 font-medium">Lectura de Claude</div>
          <div className="text-slate-600 text-xs">
            Presioná 'Analizar' cuando el semáforo se caliente
          </div>
        </div>
      </div>
    )
  }

  // Estado: Cargando
  if (loading || loadingStats) {
    return (
      <div className="bg-slate-900 rounded-lg border border-slate-800 p-6">
        <div className="flex items-center justify-center gap-3">
          <div className="flex gap-1">
            <span className="w-2 h-2 bg-slate-500 rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
            <span className="w-2 h-2 bg-slate-500 rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
            <span className="w-2 h-2 bg-slate-500 rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
          </div>
          <span className="text-slate-400 text-sm">
            {loadingStats ? 'Claude está analizando tu performance...' : 'Claude está analizando el setup...'}
          </span>
        </div>
      </div>
    )
  }

  // Seleccionar análisis a mostrar
  const analisisAMostrar = vistaActual === 'stats' ? analisisStats : analisisActual

  if (!analisisAMostrar) return null

  // Manejar error
  if (!analisisAMostrar.ok) {
    return (
      <div className="bg-slate-900 rounded-lg border border-slate-800 p-4">
        <div className="text-red-400 text-sm">
          ❌ Error: {analisisAMostrar.error}
        </div>
      </div>
    )
  }

  const style = vistaActual === 'trade' 
    ? getVeredictoStyle(analisisAMostrar.veredicto)
    : { bg: 'bg-blue-500/15', border: 'border-t-2 border-blue-500', text: 'text-blue-400' }

  return (
    <div className="bg-slate-900 rounded-lg border border-slate-800 overflow-hidden">
      {/* Header con veredicto/título */}
      <div className={`${style.bg} ${style.border} p-3 flex items-center justify-between`}>
        <div className="flex items-center gap-2">
          <span className={`text-lg font-bold ${style.text}`}>
            {vistaActual === 'stats' ? '📊 ANÁLISIS DE PERFORMANCE' : analisisAMostrar.veredicto || 'ANÁLISIS'}
          </span>
          {analisisAMostrar.auto && vistaActual === 'trade' && (
            <span className="text-xs bg-amber-500 text-black px-2 py-0.5 rounded font-bold">
              AUTO
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={handleCopiar}
            className="text-xs text-slate-400 hover:text-slate-300 transition-colors px-2 py-1 rounded hover:bg-slate-700"
          >
            {copiado ? '✓ Copiado' : '📋 Copiar'}
          </button>
          <span className="text-xs text-slate-500">
            {new Date(analisisAMostrar.timestamp).toLocaleTimeString('es-AR', {
              hour: '2-digit',
              minute: '2-digit'
            })}
          </span>
        </div>
      </div>

      {/* Contenido del análisis */}
      <div className="p-4">
        <div className="text-sm text-slate-300 leading-relaxed whitespace-pre-wrap">
          {analisisAMostrar.texto}
        </div>

        {/* Tokens usados */}
        <div className="mt-4 pt-3 border-t border-slate-800 text-xs text-slate-600">
          Tokens usados: {analisisAMostrar.tokensUsados || '—'}
        </div>
      </div>

      {/* Historial de análisis (solo para vista trade) */}
      {vistaActual === 'trade' && historial.length > 1 && (
        <div className="px-4 pb-3 flex items-center gap-2">
          <span className="text-xs text-slate-500">Historial:</span>
          <div className="flex gap-1">
            {historial.map((_, index) => (
              <button
                key={index}
                onClick={() => handleSeleccionarHistorial(index)}
                className={`w-6 h-6 rounded text-xs font-medium transition-colors ${
                  indiceSeleccionado === index
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-700 text-slate-400 hover:bg-slate-600'
                }`}
              >
                {index + 1}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Botón de análisis de stats */}
      <div className="px-4 pb-4">
        <button
          onClick={() => {
            if (vistaActual === 'stats') {
              setVistaActual('trade')
            } else {
              handleAnalyzeStats()
            }
          }}
          disabled={loadingStats}
          className="w-full py-2 text-xs text-slate-400 hover:text-slate-300 border border-slate-700 rounded hover:bg-slate-800 transition-colors disabled:opacity-50"
        >
          {vistaActual === 'stats' ? '🔍 Volver al análisis técnico' : '📊 Analizar mi performance'}
        </button>
      </div>
    </div>
  )
}
