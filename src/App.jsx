import { useEffect, useState, useRef } from 'react'
import Chart from './components/Chart'
import SemaphorePanel from './components/SemaphorePanel'
import ProbabilityMeter from './components/ProbabilityMeter'
import VetoBanner from './components/VetoBanner'
import TradeForm from './components/TradeForm'
import Stats from './components/Stats'
import SenalCard from './components/SenalCard'
import RiesgoConfig from './components/RiesgoConfig'
import AnalyzeButton from './components/AnalyzeButton'
import ClaudePanel from './components/ClaudePanel'

export default function App() {
  const [interval, setInterval] = useState('5')
  const [indicators, setIndicators] = useState(null)
  const [connected, setConnected] = useState(false)
  const [chartHeight, setChartHeight] = useState(window.innerHeight - 48 - 24)
  const [semaphore, setSemaphore] = useState(null)
  const [vetoActivo, setVetoActivo] = useState(false)
  const [vetoRazon, setVetoRazon] = useState('')
  const [vista, setVista] = useState('trading')
  const [toast, setToast] = useState(null)
  const [analisis, setAnalisis] = useState(null)
  const [loadingAnalisis, setLoadingAnalisis] = useState(false)
  const [autoAnalysis, setAutoAnalysis] = useState(false)
  const previousAlertaRef = useRef(null)
  const [asistente, setAsistente] = useState(null)
  const [riesgoAbierto, setRiesgoAbierto] = useState(false)
  const [planCargado, setPlanCargado] = useState(null)
  const accionAnteriorRef = useRef(null)

  useEffect(() => {
    // Cargar indicadores y semáforo iniciales
    const loadInitialData = async () => {
      try {
        // El veto del día sobrevive a un reinicio de la app
        const veto = await window.electronAPI.getVeto?.()
        if (veto?.activo) setVetoActivo(true)

        const indicatorsData = await window.electronAPI.getIndicators()
        setIndicators(indicatorsData)
        
        const semaphoreData = await window.electronAPI.getSemaphore()
        setSemaphore(semaphoreData)
      } catch (err) {
        console.error('[App] Error cargando datos iniciales:', err)
      }
    }

    loadInitialData()

    // Estado de conexión: antes solo se actualizaba al cerrar una vela (cada 5 min),
    // así que al abrir la app decía "Sin conexión" aunque estuviera todo bien.
    let ultimoTick = 0
    const offTick = window.electronAPI.onPriceTick(() => {
      ultimoTick = Date.now()
      setConnected(true)
    })
    window.electronAPI.getMarketStatus().then(s => setConnected(Boolean(s?.connected))).catch(() => {})
    const vigilancia = window.setInterval(() => {
      if (ultimoTick && Date.now() - ultimoTick > 15000) setConnected(false)
    }, 5000)

    // Escuchar actualizaciones en vivo
    const offMarket = window.electronAPI.onMarketUpdate((event, data) => {
      if (data) {
        setIndicators(data.indicators)
        setConnected(data.connected)
        if (data.semaphore) {
          setSemaphore(data.semaphore)
        }
      }
    })

    // Asistente: qué hacer ahora (ENTRAR / ESPERAR / SALIR…)
    window.electronAPI.getAsistente?.().then(a => a && !a.error && setAsistente(a)).catch(() => {})
    const offAsistente = window.electronAPI.onAsistente?.((event, a) => setAsistente(a)) || (() => {})

    // Escuchar análisis automático
    const offAuto = window.electronAPI.onAutoAnalysis((event, resultado) => {
      if (resultado && resultado.ok) {
        setAnalisis({ ...resultado, esAuto: true })
      }
    })

    // Actualizar altura del chart en resize
    const handleResize = () => {
      setChartHeight(window.innerHeight - 48 - 24)
    }
    window.addEventListener('resize', handleResize)

    // Cleanup
    return () => {
      offMarket()
      offAsistente()
      offAuto()
      offTick()
      window.clearInterval(vigilancia)
      window.removeEventListener('resize', handleResize)
    }
  }, [])

  // Formatear números
  const formatNumber = (num, decimals = 1) => {
    if (num === null || num === undefined) return '—'
    return num.toFixed(decimals)
  }

  // Determinar color del ADX
  const getAdxColor = (adx) => {
    if (adx === null || adx === undefined) return 'text-slate-400'
    if (adx > 25) return 'text-emerald-400'
    if (adx >= 20) return 'text-amber-400'
    return 'text-red-400'
  }

  // Determinar color del RSI
  const getRsiColor = (rsi) => {
    if (rsi === null || rsi === undefined) return 'text-slate-400'
    if (rsi >= 40 && rsi <= 60) return 'text-emerald-400'
    if (rsi < 30 || rsi > 70) return 'text-red-400'
    return 'text-amber-400'
  }

  // Handler para cambio del filtro S/R
  const handleSRFilterChange = async (estado) => {
    try {
      await window.electronAPI.setSRFilter(estado)
      // Refrescar el semáforo
      const updated = await window.electronAPI.getSemaphore()
      setSemaphore(updated)
    } catch (err) {
      console.error('[App] Error actualizando filtro S/R:', err)
    }
  }

  // Handler para veto
  const handleVetoToggle = (nuevoEstado, razon = '') => {
    setVetoActivo(nuevoEstado)
    window.electronAPI.setVeto?.(nuevoEstado)
    if (nuevoEstado) {
      setVetoRazon(razon)
    }
  }

  // Handler para trade guardado
  const handleTradeSaved = () => {
    showToast('✓ Operación registrada')
  }

  // Handler para análisis de stats
  const handleAnalyzeStats = async (resultado) => {
    // El resultado ya viene de ClaudePanel, solo lo mostramos en toast
    if (resultado?.ok) {
      showToast('✓ Análisis de performance completado')
    }
  }

  // Handler para toggle de auto-análisis
  const handleAutoAnalysisToggle = async () => {
    const nuevoEstado = !autoAnalysis
    setAutoAnalysis(nuevoEstado)
    try {
      await window.electronAPI.setAutoAnalysis(nuevoEstado)
      showToast(nuevoEstado ? '🤖 Auto-análisis activado' : 'Auto-análisis desactivado')
    } catch (err) {
      console.error('[App] Error cambiando auto-análisis:', err)
    }
  }

  // Mostrar toast de notificación
  const showToast = (msg) => {
    setToast(msg)
    setTimeout(() => setToast(null), 2000)
  }

  // Sonido distinto para ENTRAR (dos tonos agudos) y SALIR (tres tonos graves)
  useEffect(() => {
    const accion = asistente?.accion
    if (accion && accion !== accionAnteriorRef.current && (accion === 'ENTRAR' || accion === 'SALIR')) {
      try {
        const ctx = new AudioContext()
        const tonos = accion === 'ENTRAR' ? [880, 1175] : [440, 330, 440]
        tonos.forEach((f, i) => {
          const osc = ctx.createOscillator()
          const gain = ctx.createGain()
          osc.connect(gain)
          gain.connect(ctx.destination)
          osc.frequency.value = f
          const t = ctx.currentTime + i * 0.25
          gain.gain.setValueAtTime(0.12, t)
          gain.gain.exponentialRampToValueAtTime(0.001, t + 0.2)
          osc.start(t)
          osc.stop(t + 0.2)
        })
      } catch (err) {
        console.error('[App] Error reproduciendo aviso:', err)
      }
    }
    accionAnteriorRef.current = accion
  }, [asistente?.accion])

  // Beep cuando el score llega a HOT
  useEffect(() => {
    if (semaphore?.alerta === 'HOT' && previousAlertaRef.current !== 'HOT' && !vetoActivo) {
      // Reproducir beep
      try {
        const ctx = new AudioContext()
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.connect(gain)
        gain.connect(ctx.destination)
        osc.frequency.value = 800
        gain.gain.setValueAtTime(0.1, ctx.currentTime)
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.2)
        osc.start(ctx.currentTime)
        osc.stop(ctx.currentTime + 0.2)
      } catch (err) {
        console.error('[App] Error reproduciendo alerta:', err)
      }
    }
    previousAlertaRef.current = semaphore?.alerta
  }, [semaphore?.alerta])

  return (
    <div className="h-screen w-screen overflow-hidden bg-slate-950 text-slate-100">
      {/* Header */}
      <header className="h-12 bg-slate-900 border-b border-slate-800 px-4 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="font-mono font-bold text-lg text-emerald-400">ScalpCraft</span>
          <span className="text-slate-600">·</span>
          <span className="text-slate-400 text-sm">BTC/USDT · Scalping Assistant</span>
        </div>
        
        <div className="flex items-center gap-3">
          {/* Navegación entre vistas */}
          <div className="flex items-center gap-1">
            <button
              onClick={() => setVista('trading')}
              className={`rounded-md px-4 py-1.5 text-sm font-medium transition-colors ${
                vista === 'trading'
                  ? 'bg-emerald-500 text-white'
                  : 'bg-slate-800 text-slate-400 hover:bg-slate-700'
              }`}
            >
              📈 Trading
            </button>
            <button
              onClick={() => setVista('stats')}
              className={`rounded-md px-4 py-1.5 text-sm font-medium transition-colors ${
                vista === 'stats'
                  ? 'bg-emerald-500 text-white'
                  : 'bg-slate-800 text-slate-400 hover:bg-slate-700'
              }`}
            >
              📊 Stats
            </button>
          </div>

          {/* Selector de timeframe (solo visible en vista trading) */}
          {vista === 'trading' && (
            <div className="flex items-center gap-1">
              <button
                onClick={() => setInterval('5')}
                className={`rounded-md px-3 py-1 text-sm font-mono font-medium transition-colors ${
                  interval === '5'
                    ? 'bg-emerald-500 text-white'
                    : 'bg-slate-700 text-slate-300 hover:bg-slate-600'
                }`}
              >
                5m
              </button>
              <button
                onClick={() => setInterval('30')}
                className={`rounded-md px-3 py-1 text-sm font-mono font-medium transition-colors ${
                  interval === '30'
                    ? 'bg-emerald-500 text-white'
                    : 'bg-slate-700 text-slate-300 hover:bg-slate-600'
                }`}
              >
                30m
              </button>
            </div>
          )}

          {/* Toggle AUTO (solo visible en vista trading) */}
          {vista === 'trading' && (
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-400">AUTO</span>
              <button
                onClick={handleAutoAnalysisToggle}
                className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                  autoAnalysis ? 'bg-emerald-500' : 'bg-slate-600'
                }`}
              >
                <span
                  className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${
                    autoAnalysis ? 'translate-x-5' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          )}
        </div>
      </header>

      {/* Badge de auto-análisis activo */}
      {autoAnalysis && vista === 'trading' && (
        <div className="bg-emerald-500/10 border-b border-emerald-500/30 px-4 py-1.5">
          <div className="flex items-center justify-center gap-2">
            <span className="text-xs text-emerald-400 font-medium animate-pulse">
              🤖 Auto-análisis activo
            </span>
          </div>
        </div>
      )}

      {/* Contenido principal */}
      <div className="flex h-[calc(100vh-48px)]">
        {/* Vista Stats */}
        {vista === 'stats' && (
          <div className="flex-1 overflow-auto">
            <Stats visible={true} />
          </div>
        )}

        {/* Vista Trading */}
        {vista === 'trading' && (
          <>
            {/* Columna izquierda - Gráfico (70%) */}
            <div className="w-[70%] bg-slate-950 p-3">
              <Chart interval={interval} height={chartHeight} asistente={asistente} />
            </div>

            {/* Columna derecha - Paneles (30%) */}
            <div className="w-[30%] bg-slate-900/40 border-l border-slate-800 overflow-y-auto p-3 pb-4 flex flex-col gap-2 custom-scrollbar">
              <style>{`
                .custom-scrollbar::-webkit-scrollbar {
                  width: 6px;
                }
                .custom-scrollbar::-webkit-scrollbar-track {
                  background: #0f172a;
                }
                .custom-scrollbar::-webkit-scrollbar-thumb {
                  background: #334155;
                  border-radius: 3px;
                }
                .custom-scrollbar::-webkit-scrollbar-thumb:hover {
                  background: #475569;
                }
              `}</style>
          
          {/* Sección 0 - Qué hacer ahora */}
          <SenalCard
            asistente={asistente}
            onUsarPlan={(plan) => setPlanCargado({ ...plan, nonce: Date.now() })}
            onConfigurar={() => setRiesgoAbierto(true)}
          />

          {/* Sección 1 - VetoBanner */}
          <VetoBanner
            activo={vetoActivo}
            razon={vetoRazon}
            onToggle={handleVetoToggle}
          />

          {/* Sección 2 - ProbabilityMeter */}
          <div className={vetoActivo ? 'opacity-30 grayscale pointer-events-none' : ''}>
            <ProbabilityMeter
              score={semaphore?.score ?? 0}
              alerta={semaphore?.alerta ?? 'COLD'}
              verdesCount={semaphore?.verdeCount ?? 0}
              amarilloCount={semaphore?.amarilloCount ?? 0}
            />
          </div>

          <div className="border-t border-slate-800/50 my-1" />

          {/* Sección 3 - SemaphorePanel */}
          <div className={vetoActivo ? 'opacity-30 grayscale pointer-events-none' : ''}>
            <SemaphorePanel
              semaphore={semaphore}
              onSRFilterChange={handleSRFilterChange}
            />
          </div>

          <div className="border-t border-slate-800/50 my-1" />

          {/* Sección 4 - Claude AI */}
          <AnalyzeButton
            semaphore={semaphore}
            onAnalysisStart={() => setLoadingAnalisis(true)}
            onAnalysisComplete={(res) => {
              setAnalisis(res)
              setLoadingAnalisis(false)
            }}
            disabled={!indicators || loadingAnalisis}
          />
          
          <ClaudePanel
            analisis={analisis}
            loading={loadingAnalisis}
            onAnalyzeStats={handleAnalyzeStats}
          />

          <div className="border-t border-slate-800/50 my-1" />

          {/* Sección 5 - TradeForm */}
          <TradeForm
            indicators={indicators}
            semaphore={semaphore}
            vetoActivo={vetoActivo}
            planCargado={planCargado}
            onTradeSaved={handleTradeSaved}
          />

          <div className="border-t border-slate-800/50 my-1" />
          
          {/* Sección 6 - Indicadores técnicos */}
          <div className="bg-slate-900/60 rounded-lg border border-slate-800 p-3">
            <h3 className="text-xs uppercase tracking-wider text-slate-400 pb-2 mb-2 border-b border-slate-800">
              Indicadores
            </h3>
            
            <div className="space-y-1">
              {/* EMA 12 */}
              <div className="flex justify-between items-center py-1">
                <span className="text-xs text-slate-400">EMA 12</span>
                <span className="font-mono text-sm text-blue-400">
                  {formatNumber(indicators?.ema12)}
                </span>
              </div>

              {/* EMA 21 */}
              <div className="flex justify-between items-center py-1">
                <span className="text-xs text-slate-400">EMA 21</span>
                <span className="font-mono text-sm text-amber-400">
                  {formatNumber(indicators?.ema21)}
                </span>
              </div>

              {/* EMA 200 */}
              <div className="flex justify-between items-center py-1">
                <span className="text-xs text-slate-400">EMA 200</span>
                <span className="font-mono text-sm text-red-400">
                  {formatNumber(indicators?.ema200)}
                </span>
              </div>

              {/* Divider */}
              <div className="border-t border-slate-800 my-2"></div>

              {/* ADX */}
              <div className="flex justify-between items-center py-1">
                <span className="text-xs text-slate-400">ADX</span>
                <div className="flex items-center gap-2">
                  <span className={`font-mono text-sm ${getAdxColor(indicators?.adx)}`}>
                    {formatNumber(indicators?.adx)}
                  </span>
                  {indicators?.adx > 25 && (
                    <span className="text-[10px] px-1.5 py-0.5 bg-emerald-500/20 text-emerald-400 rounded border border-emerald-500/40">
                      TENDENCIA
                    </span>
                  )}
                </div>
              </div>

              {/* +DI */}
              <div className="flex justify-between items-center py-1">
                <span className="text-xs text-slate-400">+DI</span>
                <span className="font-mono text-sm text-emerald-400">
                  {formatNumber(indicators?.pdi)}
                </span>
              </div>

              {/* -DI */}
              <div className="flex justify-between items-center py-1">
                <span className="text-xs text-slate-400">-DI</span>
                <span className="font-mono text-sm text-red-400">
                  {formatNumber(indicators?.mdi)}
                </span>
              </div>

              {/* Divider */}
              <div className="border-t border-slate-800 my-2"></div>

              {/* RSI 14 */}
              <div className="py-1">
                <div className="flex justify-between items-center mb-1">
                  <span className="text-xs text-slate-400">RSI 14</span>
                  <span className={`font-mono text-sm ${getRsiColor(indicators?.rsi)}`}>
                    {formatNumber(indicators?.rsi)}
                  </span>
                </div>
                {/* Barra de progreso RSI */}
                <div className="relative h-1 bg-slate-700 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${
                      indicators?.rsi < 30 || indicators?.rsi > 70
                        ? 'bg-red-400'
                        : 'bg-emerald-400'
                    }`}
                    style={{ width: `${indicators?.rsi || 0}%` }}
                  ></div>
                  {/* Marcas de zonas 30 y 70 */}
                  <div className="absolute top-0 left-[30%] w-px h-full bg-slate-500/50"></div>
                  <div className="absolute top-0 left-[70%] w-px h-full bg-slate-500/50"></div>
                </div>
              </div>

              {/* Divider */}
              <div className="border-t border-slate-800 my-2"></div>

              {/* Cruce EMA 12/21 */}
              <div className="bg-slate-800/50 rounded-md px-2 py-1.5">
                <div className="flex justify-between items-center">
                  <span className="text-xs text-slate-400">Cruce 12/21</span>
                  <div>
                    {indicators?.crossover === 'bull' && (
                      <span className="text-xs px-2 py-1 bg-emerald-500/20 text-emerald-400 rounded border border-emerald-500/40">
                        ↑ Alcista
                      </span>
                    )}
                    {indicators?.crossover === 'bear' && (
                      <span className="text-xs px-2 py-1 bg-red-500/20 text-red-400 rounded border border-red-500/40">
                        ↓ Bajista
                      </span>
                    )}
                    {(!indicators?.crossover || indicators.crossover === 'none') && (
                      <span className="text-xs text-slate-500">— Sin cruce</span>
                    )}
                  </div>
                </div>
              </div>

              {/* Sesgo EMA 200 */}
              <div className="bg-slate-800/50 rounded-md px-2 py-1.5">
                <div className="flex justify-between items-center">
                  <span className="text-xs text-slate-400">Sesgo EMA 200</span>
                  <div>
                    {indicators?.sesgoBias === 'long' && (
                      <span className="text-xs px-2 py-1 bg-emerald-500/20 text-emerald-400 rounded border border-emerald-500/40">
                        ▲ LONG
                      </span>
                    )}
                    {indicators?.sesgoBias === 'short' && (
                      <span className="text-xs px-2 py-1 bg-red-500/20 text-red-400 rounded border border-red-500/40">
                        ▼ SHORT
                      </span>
                    )}
                    {(!indicators?.sesgoBias || indicators.sesgoBias === 'neutral') && (
                      <span className="text-xs text-slate-500">— Neutro</span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Estado de conexión */}
          <div className="mt-auto">
            <div
              className={`text-center py-2 px-3 rounded-lg text-xs ${
                connected
                  ? 'bg-emerald-500/10 border border-emerald-500/30 text-emerald-400'
                  : 'bg-red-500/10 border border-red-500/30 text-red-400'
              }`}
            >
              {connected ? '● Bybit conectado' : '○ Sin conexión'}
            </div>
          </div>
            </div>
          </>
        )}
      </div>

      <RiesgoConfig abierto={riesgoAbierto} onCerrar={() => setRiesgoAbierto(false)} />

      {/* Toast de notificaciones */}
      {toast && (
        <div className="fixed bottom-4 right-4 bg-emerald-600 text-white px-4 py-2 rounded-lg text-sm z-50 shadow-lg">
          {toast}
        </div>
      )}

    </div>
  )
}
