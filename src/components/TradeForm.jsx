import { useState, useEffect, useRef } from 'react'

// Comisión taker de Bybit (0.055% por lado sobre el nocional). Igual que en trades.js.
const COMISION_TAKER = 0.00055

const FORM_INICIAL = {
  direccion: 'long',
  estrategia: 'tendencia_cruce',
  timeframe_entrada: '5m',
  timeframe_sesgo: '30m',
  precio_entrada: '',
  stop_loss: '',
  take_profit: '',
  apalancamiento: 20,
  monto_usdt: '',
  cierre_confirmado_ema12: false,
  notas: '',
}

const num = (v) => {
  const n = parseFloat(v)
  return Number.isFinite(n) ? n : null
}

// Riesgo de la operación en USDT si toca el stop (incluye comisiones de entrada y salida)
function calcularRiesgo({ direccion, precio_entrada, stop_loss, take_profit, apalancamiento, monto_usdt }) {
  const entrada = num(precio_entrada)
  const stop = num(stop_loss)
  const target = num(take_profit)
  const margen = num(monto_usdt)
  const lev = num(apalancamiento) || 1
  if (!entrada || !stop) return null

  const signo = direccion === 'short' ? -1 : 1
  const riesgoPrecio = (entrada - stop) * signo // > 0 si el stop está del lado correcto
  if (riesgoPrecio <= 0) return { stopInvalido: true }

  const ratio = target ? ((target - entrada) * signo) / riesgoPrecio : null
  const distanciaStopPct = (riesgoPrecio / entrada) * 100
  const out = { ratio, distanciaStopPct, perdidaMargenPct: distanciaStopPct * lev }

  if (margen) {
    const nocional = margen * lev
    const comision = nocional * COMISION_TAKER * 2
    out.nocional = nocional
    out.comision = comision
    out.perdidaUSDT = nocional * (riesgoPrecio / entrada) + comision
    if (target) out.gananciaUSDT = nocional * (((target - entrada) * signo) / entrada) - comision
    // Cuánto del riesgo se come la comisión: si es alto, el 2:1 real es mucho menor
    out.comisionEnR = comision / (nocional * (riesgoPrecio / entrada))
  }
  return out
}

function resumirSemaforo(semaphore) {
  if (!semaphore?.filtros) return null
  return Object.fromEntries(
    Object.entries(semaphore.filtros).map(([k, f]) => [k, f.estado])
  )
}

export default function TradeForm({ indicators, semaphore, vetoActivo = false, planCargado = null, onTradeSaved }) {
  const [openTrade, setOpenTrade] = useState(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [showCloseModal, setShowCloseModal] = useState(false)
  const [formData, setFormData] = useState(FORM_INICIAL)
  const [closeData, setCloseData] = useState({ precio_salida: '', pnl_usdt: '', motivo: 'target', sigue_plan: true, notas: '' })
  const prellenado = useRef(false)
  const targetManual = useRef(false) // true cuando el usuario escribió el target a mano

  useEffect(() => {
    window.electronAPI.getOpenTrade()
      .then(setOpenTrade)
      .catch(err => console.error('[TradeForm] Error cargando trade abierto:', err))
      .finally(() => setLoading(false))
  }, [])

  // Pre-rellenar UNA sola vez (antes se pisaba lo que escribías en cada vela nueva)
  useEffect(() => {
    if (openTrade || !indicators || prellenado.current) return
    prellenado.current = true
    setFormData(prev => ({
      ...prev,
      direccion: indicators.sesgoBias === 'short' ? 'short' : 'long',
      precio_entrada: prev.precio_entrada || indicators.lastClose?.toFixed(1) || '',
    }))
  }, [indicators, openTrade])

  // "Cargar este plan" desde la tarjeta de señal: completa todo el formulario
  useEffect(() => {
    if (!planCargado || openTrade) return
    prellenado.current = true
    targetManual.current = true
    setError(null)
    setFormData(prev => ({
      ...prev,
      direccion: planCargado.direccion,
      precio_entrada: planCargado.entrada != null ? String(planCargado.entrada) : prev.precio_entrada,
      stop_loss: planCargado.stop != null ? String(planCargado.stop) : prev.stop_loss,
      take_profit: planCargado.target != null ? String(planCargado.target) : prev.take_profit,
      apalancamiento: planCargado.riesgo?.apalancamiento != null ? String(planCargado.riesgo.apalancamiento) : prev.apalancamiento,
      monto_usdt: planCargado.tamano?.margenUSDT != null ? String(planCargado.tamano.margenUSDT) : prev.monto_usdt,
      cierre_confirmado_ema12: true,
    }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planCargado?.nonce])

  const handleChange = (field, value) => {
    setError(null)
    setFormData(prev => ({ ...prev, [field]: value }))
  }

  const sugerirTarget = (datos = formData) => {
    const entrada = num(datos.precio_entrada)
    const stop = num(datos.stop_loss)
    if (!entrada || !stop) return
    const tp = entrada + (entrada - stop) * 2
    setFormData(prev => ({ ...prev, take_profit: tp.toFixed(1) }))
  }

  const usarPrecioActual = () => {
    if (indicators?.lastClose) handleChange('precio_entrada', indicators.lastClose.toFixed(1))
  }

  const riesgo = calcularRiesgo(formData)

  const handleSaveEntry = async () => {
    if (riesgo?.stopInvalido) {
      setError('El stop está del lado equivocado de la entrada.')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const tradeData = {
        modo: 'demo',
        estrategia: formData.estrategia,
        direccion: formData.direccion,
        timeframe_entrada: formData.timeframe_entrada,
        timeframe_sesgo: formData.timeframe_sesgo,
        precio_entrada: num(formData.precio_entrada),
        stop_loss: num(formData.stop_loss),
        take_profit: num(formData.take_profit),
        ratio_rb: riesgo?.ratio != null ? Math.round(riesgo.ratio * 100) / 100 : null,
        apalancamiento: parseInt(formData.apalancamiento, 10) || null,
        monto_usdt: num(formData.monto_usdt),
        // Foto del contexto al entrar: es lo que después permite medir qué confluencias ganan
        score_confluencia: semaphore?.score ?? null,
        filtros_verdes: semaphore?.verdeCount ?? null,
        estado_semaforos: resumirSemaforo(semaphore),
        sesgo_ema200: indicators?.sesgoBias
          ? (indicators.sesgoBias === 'neutral' ? 'neutro'
            : indicators.sesgoBias === formData.direccion ? 'a_favor' : 'en_contra')
          : null,
        adx_valor: indicators?.adx ?? null,
        rsi_valor: indicators?.rsi ?? null,
        rsi_en_extremo: indicators?.rsi != null ? (indicators.rsi >= 75 || indicators.rsi <= 25 ? 1 : 0) : null,
        // Lo marca VOS: ¿esperaste el cierre de la vela o te adelantaste?
        cierre_confirmado_ema12: formData.cierre_confirmado_ema12 ? 1 : 0,
        fundamental_veto: vetoActivo ? 1 : 0,
        notas: formData.notas || null,
      }

      const result = await window.electronAPI.saveTrade(tradeData)
      if (!result?.ok) throw new Error(result?.error || 'No se pudo guardar')

      setFormData(FORM_INICIAL)
      prellenado.current = false
      targetManual.current = false
      setOpenTrade(await window.electronAPI.getOpenTrade())
      onTradeSaved?.()
    } catch (err) {
      console.error('[TradeForm] Error guardando trade:', err)
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  // ---- Trade abierto ----
  const precioActual = indicators?.lastClose
  const previewCierre = (() => {
    if (!openTrade) return null
    const salida = num(closeData.precio_salida) ?? precioActual
    if (!salida) return null
    const stop = openTrade.stop_loss ?? openTrade.precio_stop
    const signo = openTrade.direccion === 'short' ? -1 : 1
    const mov = (salida - openTrade.precio_entrada) * signo
    const r = Math.abs(openTrade.precio_entrada - stop) > 0 ? mov / Math.abs(openTrade.precio_entrada - stop) : null
    let pnl = null
    if (openTrade.monto_usdt > 0) {
      const nocional = openTrade.monto_usdt * (openTrade.apalancamiento || 1)
      pnl = nocional * (mov / openTrade.precio_entrada) - nocional * COMISION_TAKER * 2
    }
    return { r, pnl }
  })()

  const abrirCierre = () => {
    setCloseData({ precio_salida: precioActual?.toFixed(1) || '', pnl_usdt: '', motivo: 'target', sigue_plan: true, notas: '' })
    setError(null)
    setShowCloseModal(true)
  }

  const handleConfirmClose = async () => {
    if (!openTrade) return
    setSaving(true)
    setError(null)
    try {
      const motivo = closeData.notas ? `${closeData.motivo}: ${closeData.notas}` : closeData.motivo
      const res = await window.electronAPI.closeTrade(openTrade.id, {
        precio_salida: num(closeData.precio_salida),
        pnl_usdt: closeData.pnl_usdt === '' ? undefined : num(closeData.pnl_usdt),
        motivo_cierre: motivo,
        sigue_plan: closeData.sigue_plan,
      })
      if (!res?.ok) throw new Error(res?.error || 'No se pudo cerrar')
      setOpenTrade(null)
      setShowCloseModal(false)
      onTradeSaved?.()
    } catch (err) {
      console.error('[TradeForm] Error cerrando trade:', err)
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  const inputCls = 'w-full px-2 py-1.5 bg-slate-800 border border-slate-700 rounded text-sm text-white focus:outline-none focus:border-emerald-500'
  const fmt = (n, d = 2) => (n == null ? '—' : n.toFixed(d))

  if (loading) {
    return (
      <div className="bg-slate-900 rounded-lg border border-slate-800 p-4">
        <p className="text-slate-500 text-sm">Cargando...</p>
      </div>
    )
  }

  if (openTrade) {
    const stop = openTrade.stop_loss ?? openTrade.precio_stop
    const target = openTrade.take_profit ?? openTrade.precio_target
    return (
      <div className="bg-slate-900 rounded-lg border border-slate-800 p-3">
        <h3 className="text-xs uppercase tracking-wider text-slate-400 pb-2 mb-3 border-b border-slate-800">
          Operación Abierta
        </h3>

        <div className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-3 mb-3">
          <div className="flex items-center justify-between mb-2">
            <span className="text-amber-400 font-bold text-sm">
              ⚡ {openTrade.direccion?.toUpperCase()} ACTIVO
            </span>
            <span className="text-slate-300 font-mono text-sm">${fmt(openTrade.precio_entrada, 1)}</span>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div>
              <span className="text-slate-500">Stop:</span>
              <span className="text-red-400 ml-1 font-mono">${fmt(stop, 1)}</span>
            </div>
            <div>
              <span className="text-slate-500">Target:</span>
              <span className="text-emerald-400 ml-1 font-mono">${fmt(target, 1)}</span>
            </div>
          </div>
        </div>

        <div className="mb-3 p-3 bg-slate-800/50 rounded-lg grid grid-cols-2 gap-2">
          <div>
            <div className="text-xs text-slate-400 mb-1">Ahora (R bruto)</div>
            <div className={`text-xl font-bold font-mono ${(previewCierre?.r ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
              {previewCierre?.r != null ? `${previewCierre.r >= 0 ? '+' : ''}${previewCierre.r.toFixed(2)}R` : '—'}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-400 mb-1">PnL neto est.</div>
            <div className={`text-xl font-bold font-mono ${(previewCierre?.pnl ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
              {previewCierre?.pnl != null ? `${previewCierre.pnl >= 0 ? '+' : ''}${previewCierre.pnl.toFixed(2)}` : '—'}
            </div>
          </div>
        </div>

        {!showCloseModal && (
          <button
            onClick={abrirCierre}
            className="w-full py-2 bg-slate-700 hover:bg-slate-600 text-white rounded-md text-sm font-medium transition-colors"
          >
            Cerrar operación
          </button>
        )}

        {showCloseModal && (
          <div className="mt-3 p-3 bg-slate-800 rounded-lg border border-slate-700 space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs text-slate-400 block mb-1">Precio de salida</label>
                <input type="number" step="0.1" value={closeData.precio_salida}
                  onChange={(e) => setCloseData(p => ({ ...p, precio_salida: e.target.value }))}
                  className={inputCls} />
              </div>
              <div>
                <label className="text-xs text-slate-400 block mb-1">PnL real Bybit (opc.)</label>
                <input type="number" step="0.01" value={closeData.pnl_usdt}
                  onChange={(e) => setCloseData(p => ({ ...p, pnl_usdt: e.target.value }))}
                  className={inputCls} placeholder="auto" />
              </div>
            </div>
            <div>
              <label className="text-xs text-slate-400 block mb-1">¿Por qué cerró?</label>
              <select value={closeData.motivo}
                onChange={(e) => setCloseData(p => ({ ...p, motivo: e.target.value }))}
                className={inputCls}>
                <option value="target">Tocó el target</option>
                <option value="stop">Tocó el stop</option>
                <option value="breakeven">Stop movido a breakeven</option>
                <option value="manual_plan">Cierre manual según el plan</option>
                <option value="manual_emocion">Cierre manual por miedo/ansiedad</option>
              </select>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input type="checkbox" checked={closeData.sigue_plan}
                onChange={(e) => setCloseData(p => ({ ...p, sigue_plan: e.target.checked }))} />
              Respeté todas las reglas en este trade
            </label>
            <textarea value={closeData.notas}
              onChange={(e) => setCloseData(p => ({ ...p, notas: e.target.value }))}
              className={inputCls} rows="2" placeholder="Notas (opcional)" />
            <p className="text-[11px] text-slate-500">
              El resultado (ganada / perdida / BE) se calcula solo con los números, comisiones incluidas.
            </p>
            {error && <p className="text-xs text-red-400">{error}</p>}
            <div className="flex gap-2">
              <button onClick={handleConfirmClose} disabled={saving}
                className="flex-1 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-sm font-medium transition-colors disabled:opacity-50">
                {saving ? 'Cerrando...' : 'Confirmar cierre'}
              </button>
              <button onClick={() => setShowCloseModal(false)}
                className="px-3 py-1.5 text-slate-400 hover:text-slate-300 text-sm transition-colors">
                Cancelar
              </button>
            </div>
          </div>
        )}
      </div>
    )
  }

  // ---- Formulario de entrada ----
  return (
    <div className="bg-slate-900 rounded-lg border border-slate-800 p-3">
      <h3 className="text-xs uppercase tracking-wider text-slate-400 pb-2 mb-3 border-b border-slate-800">
        Registrar Operación
      </h3>

      <div className="space-y-3">
        <div className="flex gap-2">
          {['long', 'short'].map(dir => (
            <button key={dir} onClick={() => handleChange('direccion', dir)}
              className={`flex-1 py-1.5 rounded text-sm font-medium transition-colors ${
                formData.direccion === dir
                  ? (dir === 'long' ? 'bg-emerald-600 text-white' : 'bg-red-600 text-white')
                  : 'bg-slate-800 text-slate-400 hover:bg-slate-700'
              }`}>
              {dir.toUpperCase()}
            </button>
          ))}
        </div>

        {indicators?.sesgoBias && indicators.sesgoBias !== 'neutral' && indicators.sesgoBias !== formData.direccion && (
          <p className="text-xs text-amber-400">⚠ Vas en contra del sesgo ({indicators.sesgoBias.toUpperCase()}). La regla dice no operar.</p>
        )}

        <select value={formData.estrategia} onChange={(e) => handleChange('estrategia', e.target.value)} className={inputCls}>
          <option value="tendencia_cruce">Estrategia 1 — Tendencia + cruce</option>
          <option value="rebote_fib">Estrategia 2 — Rebote Fibonacci</option>
        </select>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs text-slate-400">Entrada</label>
              <button onClick={usarPrecioActual} className="text-[11px] text-emerald-400 hover:text-emerald-300">actual</button>
            </div>
            <input type="number" step="0.1" value={formData.precio_entrada}
              onChange={(e) => handleChange('precio_entrada', e.target.value)} className={inputCls} />
          </div>
          <div>
            <label className="text-xs text-slate-400 block mb-1">Stop Loss</label>
            <input type="number" step="0.1" value={formData.stop_loss}
              onChange={(e) => {
                const next = { ...formData, stop_loss: e.target.value }
                handleChange('stop_loss', e.target.value)
                // Se recalcula con cada dígito mientras no hayas tocado el target a mano
                if (!targetManual.current) sugerirTarget(next)
              }}
              className={inputCls} />
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-xs text-slate-400">Take Profit</label>
            <button onClick={() => { targetManual.current = false; sugerirTarget() }} className="text-xs text-emerald-400 hover:text-emerald-300">Auto (2:1)</button>
          </div>
          <input type="number" step="0.1" value={formData.take_profit}
            onChange={(e) => {
              targetManual.current = e.target.value !== ''
              handleChange('take_profit', e.target.value)
            }} className={inputCls} />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="text-xs text-slate-400 block mb-1">Margen (USDT)</label>
            <input type="number" step="1" value={formData.monto_usdt}
              onChange={(e) => handleChange('monto_usdt', e.target.value)} className={inputCls} placeholder="ej. 10" />
          </div>
          <div>
            <label className="text-xs text-slate-400 block mb-1">Apalancamiento</label>
            <input type="number" step="1" min="1" max="100" value={formData.apalancamiento}
              onChange={(e) => handleChange('apalancamiento', e.target.value)} className={inputCls} />
          </div>
        </div>

        {riesgo?.stopInvalido && (
          <p className="text-xs text-red-400">El stop está del lado equivocado de la entrada.</p>
        )}

        {riesgo && !riesgo.stopInvalido && (
          <div className="p-2 rounded-lg bg-slate-800/60 border border-slate-700 text-xs space-y-1 font-mono">
            {riesgo.ratio != null && (
              <div className={riesgo.ratio >= 2 ? 'text-emerald-400' : riesgo.ratio >= 1 ? 'text-amber-400' : 'text-red-400'}>
                Ratio bruto {riesgo.ratio.toFixed(2)}:1
              </div>
            )}
            <div className="text-slate-400">
              Stop a {riesgo.distanciaStopPct.toFixed(2)}% → {riesgo.perdidaMargenPct.toFixed(1)}% del margen
            </div>
            {riesgo.perdidaUSDT != null && (
              <>
                <div className="text-red-400">Si toca el stop: −{riesgo.perdidaUSDT.toFixed(2)} USDT</div>
                {riesgo.gananciaUSDT != null && (
                  <div className="text-emerald-400">Si toca el target: +{riesgo.gananciaUSDT.toFixed(2)} USDT</div>
                )}
                <div className={riesgo.comisionEnR > 0.25 ? 'text-amber-400' : 'text-slate-500'}>
                  Comisiones: {riesgo.comision.toFixed(2)} USDT ({(riesgo.comisionEnR * 100).toFixed(0)}% de tu riesgo)
                </div>
              </>
            )}
          </div>
        )}

        <label className="flex items-center gap-2 text-xs text-slate-300">
          <input type="checkbox" checked={formData.cierre_confirmado_ema12}
            onChange={(e) => handleChange('cierre_confirmado_ema12', e.target.checked)} />
          Esperé el cierre confirmado de la vela (regla EMA 12)
        </label>

        <div className="p-2 bg-slate-800/50 rounded-lg grid grid-cols-2 gap-2 text-xs">
          <div><span className="text-slate-500">Score:</span><span className="text-emerald-400 ml-1 font-mono">{semaphore?.score?.toFixed(1) ?? '—'}</span></div>
          <div><span className="text-slate-500">Verdes:</span><span className="text-emerald-400 ml-1 font-mono">{semaphore?.verdeCount ?? 0}/6</span></div>
          <div><span className="text-slate-500">ADX:</span><span className="text-slate-400 ml-1 font-mono">{indicators?.adx?.toFixed(1) ?? '—'}</span></div>
          <div><span className="text-slate-500">RSI:</span><span className="text-slate-400 ml-1 font-mono">{indicators?.rsi?.toFixed(1) ?? '—'}</span></div>
        </div>

        <textarea value={formData.notas} onChange={(e) => handleChange('notas', e.target.value)}
          className={inputCls} rows="2" placeholder="Razón de la entrada..." />

        {vetoActivo && <p className="text-xs text-amber-400">Hay veto activo: este trade queda marcado como “operado con veto”.</p>}
        {error && <p className="text-xs text-red-400">{error}</p>}

        <button onClick={handleSaveEntry}
          disabled={!formData.precio_entrada || !formData.stop_loss || saving || riesgo?.stopInvalido}
          className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-700 disabled:text-slate-500 text-white rounded-md text-sm font-medium transition-colors">
          {saving ? 'Registrando...' : '📝 Registrar entrada'}
        </button>
      </div>
    </div>
  )
}
