import { useState, useEffect } from 'react'

export default function TradeForm({ indicators, semaphore, onTradeSaved }) {
  const [openTrade, setOpenTrade] = useState(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [showCloseModal, setShowCloseModal] = useState(false)
  const [closeResult, setCloseResult] = useState(null)
  const [error, setError] = useState('')

  // Estado del formulario de entrada
  const [formData, setFormData] = useState({
    direccion: 'long',
    estrategia: 'tendencia_cruce',
    timeframe_entrada: '5m',
    timeframe_sesgo: '30m',
    precio_entrada: '',
    precio_stop: '',
    precio_target: '',
    apalancamiento: 20,
    monto_usdt: '',
    notas: ''
  })

  // Estado del formulario de cierre
  const [closeData, setCloseData] = useState({
    pnl_usdt: '',
    notas: ''
  })

  // Cargar trade abierto al montar
  useEffect(() => {
    const loadOpenTrade = async () => {
      try {
        const trade = await window.electronAPI.getOpenTrade()
        if (trade?.error) {
          setError(trade.error)
          setOpenTrade(null)
        } else {
          setOpenTrade(trade)
        }
        setLoading(false)
      } catch (err) {
        console.error('[TradeForm] Error cargando trade abierto:', err)
        setError('No se pudo cargar la operación abierta')
        setLoading(false)
      }
    }

    loadOpenTrade()
  }, [])

  // Pre-rellenar formulario con datos actuales
  useEffect(() => {
    if (!openTrade && indicators) {
      setFormData(prev => ({
        ...prev,
        direccion: indicators.sesgoBias === 'long' ? 'long' : 
                   indicators.sesgoBias === 'short' ? 'short' : 'long',
        precio_entrada: indicators.lastClose?.toFixed(2) || ''
      }))
    }
  }, [indicators, openTrade])

  // Calcular ratio R/B
  const calculateRatio = () => {
    const entrada = parseFloat(formData.precio_entrada)
    const stop = parseFloat(formData.precio_stop)
    const target = parseFloat(formData.precio_target)

    if (!entrada || !stop || !target) return null

    let ratio
    if (formData.direccion === 'long') {
      const riesgo = entrada - stop
      const beneficio = target - entrada
      ratio = riesgo > 0 ? beneficio / riesgo : 0
    } else {
      const riesgo = stop - entrada
      const beneficio = entrada - target
      ratio = riesgo > 0 ? beneficio / riesgo : 0
    }

    return ratio
  }

  // Sugerir take profit automáticamente
  const suggestTakeProfit = () => {
    const entrada = parseFloat(formData.precio_entrada)
    const stop = parseFloat(formData.precio_stop)

    if (!entrada || !stop) return

    let suggestedTP
    if (formData.direccion === 'long') {
      const riesgo = entrada - stop
      suggestedTP = entrada + (riesgo * 2)
    } else {
      const riesgo = stop - entrada
      suggestedTP = entrada - (riesgo * 2)
    }

    setFormData(prev => ({ ...prev, precio_target: suggestedTP.toFixed(2) }))
  }

  // Calcular PnL estimado del trade abierto
  const calculateEstimatedPnL = () => {
    if (!openTrade || !indicators?.lastClose) return 0

    const precioActual = indicators.lastClose
    const precioEntrada = openTrade.precio_entrada
    const apalancamiento = openTrade.apalancamiento || 1

    let pnl
    if (openTrade.direccion === 'long') {
      pnl = (precioActual - precioEntrada) / precioEntrada * 100 * apalancamiento
    } else {
      pnl = (precioEntrada - precioActual) / precioEntrada * 100 * apalancamiento
    }

    return pnl
  }

  // Manejar cambios en el formulario
  const handleChange = (field, value) => {
    setFormData(prev => ({ ...prev, [field]: value }))
  }

  // Guardar nueva entrada
  const handleSaveEntry = async () => {
    if (!formData.precio_entrada || !formData.precio_stop) return

    setSaving(true)
    try {
      const tradeData = {
        modo: 'demo',
        estrategia: formData.estrategia,
        direccion: formData.direccion,
        timeframe_entrada: formData.timeframe_entrada,
        timeframe_sesgo: formData.timeframe_sesgo,
        precio_entrada: parseFloat(formData.precio_entrada),
        precio_stop: parseFloat(formData.precio_stop),
        precio_target: formData.precio_target ? parseFloat(formData.precio_target) : null,
        ratio_rb: ratio,
        apalancamiento: Number(formData.apalancamiento) || 20,
        monto_usdt: formData.monto_usdt ? parseFloat(formData.monto_usdt) : null,
        resultado: 'abierta',
        score_confluencia: semaphore?.score ?? null,
        alerta: semaphore?.alerta || null,
        semaforos_verdes: semaphore?.verdeCount ?? null,
        direccion_semaforo: indicators?.sesgoBias || null,
        estado_semaforos: semaphore?.filtros ? JSON.stringify(semaphore.filtros) : null,
        adx_valor: indicators?.adx ?? null,
        rsi_valor: indicators?.rsi ?? null,
        ema12_valor: indicators?.ema12 ?? null,
        ema21_valor: indicators?.ema21 ?? null,
        sma200_valor: indicators?.ema200 ?? null,
        sesgo_superior: indicators?.sesgoBias || null,
        cierre_confirmado_ema12: indicators?.candleVsEma12 && indicators.candleVsEma12 !== 'none' ? 1 : 0,
        notas_entrada: formData.notas || null
      }

      const result = await window.electronAPI.saveTrade(tradeData)
      
      if (result?.ok) {
        setError('')
        // Limpiar formulario
        setFormData({
          direccion: 'long',
          estrategia: 'tendencia_cruce',
          timeframe_entrada: '5m',
          timeframe_sesgo: '30m',
          precio_entrada: '',
          precio_stop: '',
          precio_target: '',
          apalancamiento: 20,
          monto_usdt: '',
          notas: ''
        })

        // Recargar trade abierto
        const trade = await window.electronAPI.getOpenTrade()
        setOpenTrade(trade)

        if (onTradeSaved) onTradeSaved()
      } else {
        const mensaje = result?.error || 'No se pudo registrar la operación'
        console.error('[TradeForm] Error guardando trade:', mensaje)
        setError(mensaje)
      }
    } catch (err) {
      console.error('[TradeForm] Error guardando trade:', err)
      setError(err.message || 'No se pudo registrar la operación')
    } finally {
      setSaving(false)
    }
  }

  // Iniciar cierre de trade
  const handleStartClose = (resultado) => {
    setCloseResult(resultado)
    const estimatedPnL = calculateEstimatedPnL()
    setCloseData({
      pnl_usdt: estimatedPnL.toFixed(2),
      notas: ''
    })
    setShowCloseModal(true)
  }

  // Confirmar cierre de trade
  const handleConfirmClose = async () => {
    if (!openTrade) return

    setSaving(true)
    try {
      const inicio = new Date(openTrade.fecha_hora).getTime()
      const duracion = Number.isFinite(inicio) ? Math.round((Date.now() - inicio) / 60000) : null
      const result = await window.electronAPI.updateTrade(openTrade.id, {
        resultado: closeResult,
        precio_salida: indicators?.lastClose || openTrade.precio_entrada,
        pnl_usdt: parseFloat(closeData.pnl_usdt) || 0,
        pnl_percent: parseFloat(closeData.pnl_usdt) || 0,
        notas_salida: closeData.notas || null,
        fecha_hora_cierre: new Date().toISOString(),
        duracion_minutos: duracion
      })

      if (result?.ok === false || result?.error) {
        const mensaje = result.error || 'No se pudo cerrar la operación'
        console.error('[TradeForm] Error cerrando trade:', mensaje)
        setError(mensaje)
        return
      }

      setError('')
      setOpenTrade(null)
      setShowCloseModal(false)
      setCloseData({ pnl_usdt: '', notas: '' })
      
      if (onTradeSaved) onTradeSaved()
    } catch (err) {
      console.error('[TradeForm] Error cerrando trade:', err)
      setError(err.message || 'No se pudo cerrar la operación')
    } finally {
      setSaving(false)
    }
  }

  const ratio = calculateRatio()
  const estimatedPnL = openTrade ? calculateEstimatedPnL() : 0

  if (loading) {
    return (
      <div className="bg-slate-900 rounded-lg border border-slate-800 p-4">
        <p className="text-slate-500 text-sm">Cargando...</p>
      </div>
    )
  }

  // Modo B - Trade abierto
  if (openTrade) {
    return (
      <div className="bg-slate-900 rounded-lg border border-slate-800 p-3">
        <h3 className="text-xs uppercase tracking-wider text-slate-400 pb-2 mb-3 border-b border-slate-800">
          Operación Abierta
        </h3>
        {error && <p className="text-red-400 text-xs mb-2">{error}</p>}

        {/* Banner de operación abierta */}
        <div className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-3 mb-3">
          <div className="flex items-center justify-between mb-2">
            <span className="text-amber-400 font-bold text-sm">
              ⚡ {openTrade.direccion?.toUpperCase()} ACTIVO
            </span>
            <span className="text-slate-300 font-mono text-sm">
              ${openTrade.precio_entrada?.toFixed(2)}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div>
              <span className="text-slate-500">Stop:</span>
              <span className="text-red-400 ml-1 font-mono">${openTrade.precio_stop?.toFixed(2)}</span>
            </div>
            <div>
              <span className="text-slate-500">Target:</span>
              <span className="text-emerald-400 ml-1 font-mono">${openTrade.precio_target?.toFixed(2)}</span>
            </div>
          </div>
        </div>

        {/* PnL estimado */}
        <div className="mb-3 p-3 bg-slate-800/50 rounded-lg">
          <div className="text-xs text-slate-400 mb-1">PnL Estimado</div>
          <div className={`text-2xl font-bold font-mono ${estimatedPnL >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
            {estimatedPnL >= 0 ? '+' : ''}{estimatedPnL.toFixed(2)}%
          </div>
        </div>

        {/* Botones de cierre */}
        {!showCloseModal && (
          <div className="grid grid-cols-3 gap-2">
            <button
              onClick={() => handleStartClose('ganada')}
              className="py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md text-sm font-medium transition-colors"
            >
              ✅ Ganada
            </button>
            <button
              onClick={() => handleStartClose('perdida')}
              className="py-2 bg-red-600 hover:bg-red-700 text-white rounded-md text-sm font-medium transition-colors"
            >
              ❌ Perdida
            </button>
            <button
              onClick={() => handleStartClose('breakeven')}
              className="py-2 bg-slate-600 hover:bg-slate-700 text-white rounded-md text-sm font-medium transition-colors"
            >
              ⚖️ BE
            </button>
          </div>
        )}

        {/* Modal de confirmación de cierre */}
        {showCloseModal && (
          <div className="mt-3 p-3 bg-slate-800 rounded-lg border border-slate-700">
            <h4 className="text-sm text-slate-300 font-medium mb-3">
              Cerrar como {closeResult?.toUpperCase()}
            </h4>
            <div className="space-y-2 mb-3">
              <div>
                <label className="text-xs text-slate-400 block mb-1">PnL (USDT)</label>
                <input
                  type="number"
                  step="0.01"
                  value={closeData.pnl_usdt}
                  onChange={(e) => setCloseData(prev => ({ ...prev, pnl_usdt: e.target.value }))}
                  className="w-full px-2 py-1.5 bg-slate-900 border border-slate-700 rounded text-sm text-white focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400 block mb-1">Notas</label>
                <textarea
                  value={closeData.notas}
                  onChange={(e) => setCloseData(prev => ({ ...prev, notas: e.target.value }))}
                  className="w-full px-2 py-1.5 bg-slate-900 border border-slate-700 rounded text-sm text-white focus:outline-none focus:border-emerald-500"
                  rows="2"
                  placeholder="Motivo del cierre..."
                />
              </div>
            </div>
            <div className="flex gap-2">
              <button
                onClick={handleConfirmClose}
                disabled={saving}
                className="flex-1 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-sm font-medium transition-colors disabled:opacity-50"
              >
                {saving ? 'Cerrando...' : 'Confirmar'}
              </button>
              <button
                onClick={() => setShowCloseModal(false)}
                className="px-3 py-1.5 text-slate-400 hover:text-slate-300 text-sm transition-colors"
              >
                Cancelar
              </button>
            </div>
          </div>
        )}
      </div>
    )
  }

  // Modo A - Sin trade abierto (formulario de entrada)
  return (
    <div className="bg-slate-900 rounded-lg border border-slate-800 p-3">
      <h3 className="text-xs uppercase tracking-wider text-slate-400 pb-2 mb-3 border-b border-slate-800">
        Registrar Operación
      </h3>
      {error && <p className="text-red-400 text-xs mb-2">{error}</p>}

      <div className="space-y-3">
        {/* Dirección */}
        <div>
          <label className="text-xs text-slate-400 block mb-1">Dirección</label>
          <div className="flex gap-2">
            <button
              onClick={() => handleChange('direccion', 'long')}
              className={`flex-1 py-1.5 rounded text-sm font-medium transition-colors ${
                formData.direccion === 'long'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-800 text-slate-400 hover:bg-slate-700'
              }`}
            >
              LONG
            </button>
            <button
              onClick={() => handleChange('direccion', 'short')}
              className={`flex-1 py-1.5 rounded text-sm font-medium transition-colors ${
                formData.direccion === 'short'
                  ? 'bg-red-600 text-white'
                  : 'bg-slate-800 text-slate-400 hover:bg-slate-700'
              }`}
            >
              SHORT
            </button>
          </div>
        </div>

        {/* Precios */}
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-xs text-slate-400 block mb-1">Entrada</label>
            <input
              type="number"
              step="0.01"
              value={formData.precio_entrada}
              onChange={(e) => handleChange('precio_entrada', e.target.value)}
              className="w-full px-2 py-1.5 bg-slate-800 border border-slate-700 rounded text-sm text-white focus:outline-none focus:border-emerald-500"
              placeholder="Precio entrada"
            />
          </div>
          <div>
            <label className="text-xs text-slate-400 block mb-1">Stop Loss</label>
            <input
              type="number"
              step="0.01"
              value={formData.precio_stop}
              onChange={(e) => {
                handleChange('precio_stop', e.target.value)
                // Si hay entrada y stop pero no target, sugerir target
                if (formData.precio_entrada && e.target.value && !formData.precio_target) {
                  setTimeout(suggestTakeProfit, 100)
                }
              }}
              className="w-full px-2 py-1.5 bg-slate-800 border border-slate-700 rounded text-sm text-white focus:outline-none focus:border-emerald-500"
              placeholder="Stop"
            />
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-xs text-slate-400">Take Profit</label>
            <button
              onClick={suggestTakeProfit}
              className="text-xs text-emerald-400 hover:text-emerald-300"
            >
              Auto (2:1)
            </button>
          </div>
          <input
            type="number"
            step="0.01"
            value={formData.precio_target}
            onChange={(e) => handleChange('precio_target', e.target.value)}
            className="w-full px-2 py-1.5 bg-slate-800 border border-slate-700 rounded text-sm text-white focus:outline-none focus:border-emerald-500"
            placeholder="Target"
          />
        </div>

        {/* Ratio R/B */}
        {ratio !== null && (
          <div className={`p-2 rounded-lg text-center ${
            ratio >= 2 ? 'bg-emerald-500/10 border border-emerald-500/30' :
            ratio >= 1 ? 'bg-amber-500/10 border border-amber-500/30' :
            'bg-red-500/10 border border-red-500/30'
          }`}>
            <div className={`text-lg font-bold font-mono ${
              ratio >= 2 ? 'text-emerald-400' :
              ratio >= 1 ? 'text-amber-400' :
              'text-red-400'
            }`}>
              Ratio {ratio.toFixed(1)}:1
            </div>
            <div className="text-xs text-slate-500">Riesgo / Beneficio</div>
          </div>
        )}

        {/* Info del semáforo */}
        <div className="p-2 bg-slate-800/50 rounded-lg">
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div>
              <span className="text-slate-500">Score:</span>
              <span className="text-emerald-400 ml-1 font-mono">{semaphore?.score?.toFixed(1) || '—'}</span>
            </div>
            <div>
              <span className="text-slate-500">Verdes:</span>
              <span className="text-emerald-400 ml-1 font-mono">{semaphore?.verdeCount || 0}/6</span>
            </div>
            <div>
              <span className="text-slate-500">ADX:</span>
              <span className="text-slate-400 ml-1 font-mono">{indicators?.adx?.toFixed(1) || '—'}</span>
            </div>
            <div>
              <span className="text-slate-500">RSI:</span>
              <span className="text-slate-400 ml-1 font-mono">{indicators?.rsi?.toFixed(1) || '—'}</span>
            </div>
          </div>
        </div>

        {/* Notas */}
        <div>
          <label className="text-xs text-slate-400 block mb-1">Notas (opcional)</label>
          <textarea
            value={formData.notas}
            onChange={(e) => handleChange('notas', e.target.value)}
            className="w-full px-2 py-1.5 bg-slate-800 border border-slate-700 rounded text-sm text-white focus:outline-none focus:border-emerald-500"
            rows="2"
            placeholder="Razón de la entrada..."
          />
        </div>

        {/* Botón guardar */}
        <button
          onClick={handleSaveEntry}
          disabled={!formData.precio_entrada || !formData.precio_stop || saving}
          className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-700 disabled:text-slate-500 text-white rounded-md text-sm font-medium transition-colors"
        >
          {saving ? '✓ Registrando...' : '📝 Registrar entrada'}
        </button>
      </div>
    </div>
  )
}
