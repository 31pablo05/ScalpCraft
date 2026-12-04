import { useState } from 'react'

export default function AnalyzeButton({ semaphore, onAnalysisStart, onAnalysisComplete, disabled }) {
  const [pregunta, setPregunta] = useState('')
  const [loading, setLoading] = useState(false)
  const [incluirCaptura, setIncluirCaptura] = useState(false)

  const isHot = semaphore?.score >= 75

  const handleAnalyze = async () => {
    if (loading || disabled) return

    setLoading(true)
    if (onAnalysisStart) onAnalysisStart()

    try {
      const resultado = await window.electronAPI.analyzeTrade(pregunta, incluirCaptura)
      if (onAnalysisComplete) onAnalysisComplete(resultado)
    } catch (err) {
      console.error('[AnalyzeButton] Error en análisis:', err)
      if (onAnalysisComplete) {
        onAnalysisComplete({ ok: false, error: err.message })
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="space-y-2">
      {/* Botón principal */}
      <button
        onClick={handleAnalyze}
        disabled={disabled || loading}
        className={`w-full py-3 px-4 rounded-lg font-medium text-sm transition-all duration-300 ${
          loading
            ? 'bg-slate-600 text-slate-400 cursor-wait'
            : disabled
            ? 'bg-slate-800 text-slate-600 cursor-not-allowed'
            : isHot
            ? 'bg-emerald-600 text-white animate-pulse-glow'
            : 'bg-slate-700 text-slate-300 hover:bg-slate-600'
        }`}
        style={
          isHot && !loading && !disabled
            ? {
                boxShadow: '0 0 20px rgba(52, 211, 153, 0.5)',
                animation: 'glow 1.5s ease-in-out infinite'
              }
            : {}
        }
      >
        {loading ? (
          <span className="flex items-center justify-center gap-2">
            <span className="inline-block w-4 h-4 border-2 border-slate-400 border-t-transparent rounded-full animate-spin" />
            ⏳ Consultando Claude...
          </span>
        ) : disabled ? (
          '❌ Sin datos para analizar'
        ) : isHot ? (
          '🔥 ¡Analizar Setup HOT!'
        ) : (
          '🔍 Analizar con Claude'
        )}
      </button>

      {/* Campo de pregunta opcional */}
      {!disabled && (
        <input
          type="text"
          value={pregunta}
          onChange={(e) => setPregunta(e.target.value)}
          placeholder="Pregunta opcional a Claude... (ej: ¿entro ahora o espero?)"
          disabled={loading}
          className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded text-xs text-slate-300 placeholder-slate-600 focus:outline-none focus:border-emerald-500 disabled:opacity-50"
        />
      )}

      {!disabled && (
        <label className="flex items-center gap-2 text-xs text-slate-400">
          <input type="checkbox" checked={incluirCaptura} disabled={loading}
            onChange={(e) => setIncluirCaptura(e.target.checked)} />
          Incluir captura del gráfico (Claude la lee con visión)
        </label>
      )}

      <style>{`
        @keyframes glow {
          0%, 100% {
            box-shadow: 0 0 20px rgba(52, 211, 153, 0.5);
          }
          50% {
            box-shadow: 0 0 30px rgba(52, 211, 153, 0.8);
          }
        }
      `}</style>
    </div>
  )
}
