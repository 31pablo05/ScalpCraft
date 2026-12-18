import { useEffect, useRef, useState } from 'react'
import { createChart, CandlestickSeries, LineSeries, createSeriesMarkers, LineStyle } from 'lightweight-charts'

export default function Chart({ interval = '5', height = 420, asistente = null }) {
  const chartContainerRef = useRef(null)
  const chartRef = useRef(null)
  const candleSeriesRef = useRef(null)
  const ema12SeriesRef = useRef(null)
  const ema21SeriesRef = useRef(null)
  const ema200SeriesRef = useRef(null)
  const resizeObserverRef = useRef(null)
  const markersRef = useRef(null)
  const priceLinesRef = useRef([])
  const preciosLineasRef = useRef([]) // para que la escala incluya stop y TP aunque estén lejos
  const [mostrarSenales, setMostrarSenales] = useState(true)

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [currentPrice, setCurrentPrice] = useState(null)
  const [previousPrice, setPreviousPrice] = useState(null)
  const [connected, setConnected] = useState(false)
  const [emaValues, setEmaValues] = useState({ ema12: null, ema21: null, ema200: null })

  // Calcular EMA exponencial
  const calculateEMA = (candles, period) => {
    if (!candles || candles.length < period) return []
    
    const k = 2 / (period + 1)
    const emaData = []
    
    // Primera EMA es la SMA de los primeros 'period' valores
    let sum = 0
    for (let i = 0; i < period; i++) {
      sum += candles[i].close
    }
    let ema = sum / period
    emaData.push({ time: candles[period - 1].time, value: ema })
    
    // Calcular EMA para el resto
    for (let i = period; i < candles.length; i++) {
      ema = candles[i].close * k + ema * (1 - k)
      emaData.push({ time: candles[i].time, value: ema })
    }
    
    return emaData
  }

  // Calcular SMA simple (para EMA 200)
  const calculateSMA = (candles, period) => {
    if (!candles || candles.length < period) return []
    
    const smaData = []
    
    for (let i = period - 1; i < candles.length; i++) {
      let sum = 0
      for (let j = 0; j < period; j++) {
        sum += candles[i - j].close
      }
      const sma = sum / period
      smaData.push({ time: candles[i].time, value: sma })
    }
    
    return smaData
  }

  // Cargar datos históricos
  const loadHistoricalData = async (silencioso = false) => {
    if (!silencioso) setLoading(true)
    setError(null)

    try {
      const klines = await window.electronAPI.getKlines(interval)
      
      if (!klines || klines.length === 0 || klines.error) {
        throw new Error('No hay datos disponibles')
      }

      // Preparar datos para el gráfico
      const candleData = klines.map(k => ({
        time: k.time,
        open: k.open,
        high: k.high,
        low: k.low,
        close: k.close
      }))

      // Calcular EMAs
      const ema12Data = calculateEMA(klines, 12)
      const ema21Data = calculateEMA(klines, 21)
      const ema200Data = calculateSMA(klines, 200)

      // Limpiar datos: eliminar duplicados (última ocurrencia) y ordenar
      const cleanData = (data) => {
        const uniqueMap = new Map()
        data.forEach(item => uniqueMap.set(item.time, item))
        return Array.from(uniqueMap.values()).sort((a, b) => a.time - b.time)
      }

      // Actualizar series
      if (candleSeriesRef.current) {
        const cleanedCandleData = cleanData(candleData)
        candleSeriesRef.current.setData(cleanedCandleData)
      }
      if (ema12SeriesRef.current && ema12Data.length > 0) {
        const cleanedEma12Data = cleanData(ema12Data)
        ema12SeriesRef.current.setData(cleanedEma12Data)
      }
      if (ema21SeriesRef.current && ema21Data.length > 0) {
        const cleanedEma21Data = cleanData(ema21Data)
        ema21SeriesRef.current.setData(cleanedEma21Data)
      }
      if (ema200SeriesRef.current && ema200Data.length > 0) {
        const cleanedEma200Data = cleanData(ema200Data)
        ema200SeriesRef.current.setData(cleanedEma200Data)
      }

      // Ajustar vista
      if (chartRef.current) {
        chartRef.current.timeScale().fitContent()
      }

      // Actualizar precio y EMAs actuales
      const lastCandle = klines[klines.length - 1]
      const prevCandle = klines[klines.length - 2]
      
      setCurrentPrice(lastCandle.close)
      setPreviousPrice(prevCandle?.close || lastCandle.close)
      
      setEmaValues({
        ema12: ema12Data.length > 0 ? ema12Data[ema12Data.length - 1].value : null,
        ema21: ema21Data.length > 0 ? ema21Data[ema21Data.length - 1].value : null,
        ema200: ema200Data.length > 0 ? ema200Data[ema200Data.length - 1].value : null
      })

      // Verificar estado de conexión
      const status = await window.electronAPI.getMarketStatus()
      setConnected(status.connected)

      setLoading(false)
    } catch (err) {
      console.error('[Chart] Error cargando datos:', err)
      setError(err.message || 'Error al cargar datos')
      setLoading(false)
    }
  }

  // Inicializar chart
  useEffect(() => {
    if (!chartContainerRef.current) return

    // Crear chart
    const chart = createChart(chartContainerRef.current, {
      layout: {
        background: { color: '#0f172a' },
        textColor: '#94a3b8',
      },
      grid: {
        vertLines: { color: '#1e293b' },
        horzLines: { color: '#1e293b' },
      },
      crosshair: {
        mode: 1,
      },
      rightPriceScale: {
        borderColor: '#334155',
      },
      timeScale: {
        borderColor: '#334155',
        timeVisible: true,
        secondsVisible: false,
      },
      width: chartContainerRef.current.clientWidth,
      height: height,
    })

    chartRef.current = chart

    // Crear serie de velas
    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#10b981',
      borderUpColor: '#10b981',
      wickUpColor: '#10b981',
      downColor: '#ef4444',
      borderDownColor: '#ef4444',
      wickDownColor: '#ef4444',
      autoscaleInfoProvider: (original) => {
        const res = original()
        const extra = preciosLineasRef.current
        if (!res || !res.priceRange || !extra.length) return res
        return {
          ...res,
          priceRange: {
            minValue: Math.min(res.priceRange.minValue, ...extra),
            maxValue: Math.max(res.priceRange.maxValue, ...extra),
          },
        }
      },
    })
    candleSeriesRef.current = candleSeries
    markersRef.current = createSeriesMarkers(candleSeries, [])
    priceLinesRef.current = []

    // Crear series de EMAs
    const ema12Series = chart.addSeries(LineSeries, {
      color: '#60a5fa',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    })
    ema12SeriesRef.current = ema12Series

    const ema21Series = chart.addSeries(LineSeries, {
      color: '#f59e0b',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    })
    ema21SeriesRef.current = ema21Series

    const ema200Series = chart.addSeries(LineSeries, {
      color: '#ef4444',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
    })
    ema200SeriesRef.current = ema200Series

    // Configurar ResizeObserver
    resizeObserverRef.current = new ResizeObserver(entries => {
      if (entries.length === 0 || !chartRef.current) return
      const { width, height: containerHeight } = entries[0].contentRect
      chartRef.current.applyOptions({ 
        width: width,
        height: containerHeight 
      })
    })

    resizeObserverRef.current.observe(chartContainerRef.current)

    // Cargar datos históricos
    loadHistoricalData()

    // Actualizaciones en vivo: los datos que llegan son de 5m, así que en la vista
    // de 30m no se aplican (antes se mezclaban velas de 5m en el gráfico de 30m).
    const esVivo = interval === '5'

    const actualizarPrecio = (precio) => {
      setCurrentPrice(prev => {
        setPreviousPrice(prev)
        return precio
      })
    }

    const offTick = window.electronAPI.onPriceTick((event, candle) => {
      setConnected(true)
      if (!candle) return
      // El precio es el mismo en cualquier vista; la vela de 5m solo se dibuja en 5m
      if (!esVivo) { actualizarPrecio(candle.close); return }
      if (!candleSeriesRef.current) return
      candleSeriesRef.current.update(candle)
      actualizarPrecio(candle.close)
    })

    const offMarket = window.electronAPI.onMarketUpdate((event, data) => {
      if (!data) return
      const { candle, indicators, connected: isConnected } = data
      setConnected(isConnected !== undefined ? isConnected : true)
      if (!candle) return
      // En 30m no se mezclan velas de 5m: se recarga la serie de 30m (incluye las ya cerradas)
      if (!esVivo) { loadHistoricalData(true); return }

      if (candleSeriesRef.current) {
        candleSeriesRef.current.update({
          time: candle.time, open: candle.open, high: candle.high, low: candle.low, close: candle.close
        })
        actualizarPrecio(candle.close)
      }

      if (indicators) {
        if (indicators.ema12 && ema12SeriesRef.current) {
          ema12SeriesRef.current.update({ time: candle.time, value: indicators.ema12 })
        }
        if (indicators.ema21 && ema21SeriesRef.current) {
          ema21SeriesRef.current.update({ time: candle.time, value: indicators.ema21 })
        }
        if (indicators.ema200 && ema200SeriesRef.current) {
          ema200SeriesRef.current.update({ time: candle.time, value: indicators.ema200 })
        }
        setEmaValues({ ema12: indicators.ema12, ema21: indicators.ema21, ema200: indicators.ema200 })
      }
    })

    // Cleanup
    return () => {
      offTick()
      offMarket()
      if (resizeObserverRef.current) {
        resizeObserverRef.current.disconnect()
      }
      if (chartRef.current) {
        chartRef.current.remove()
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interval]) // el alto lo maneja el ResizeObserver: no hace falta recrear el gráfico

  // ───── Líneas de entrada, stop y take profit ─────
  // Punteadas = plan sugerido (ENTRAR). Sólidas = trade abierto.
  useEffect(() => {
    const serie = candleSeriesRef.current
    if (!serie) return
    priceLinesRef.current.forEach(l => { try { serie.removePriceLine(l) } catch { /* serie recreada */ } })
    priceLinesRef.current = []
    preciosLineasRef.current = []
    const a = asistente
    if (!a || !['ENTRAR', 'EN_OPERACION', 'SALIR'].includes(a.accion)) return
    const estilo = a.accion === 'ENTRAR' ? LineStyle.Dashed : LineStyle.Solid
    const lineas = [
      { price: a.entrada, color: '#38bdf8', title: a.accion === 'ENTRAR' ? `ENTRAR ${a.direccion === 'short' ? 'SHORT' : 'LONG'}` : 'Entrada' },
      { price: a.stop, color: '#ef4444', title: 'STOP' },
      { price: a.target, color: '#10b981', title: 'TAKE PROFIT' },
    ]
    for (const l of lineas) {
      if (!(l.price > 0)) continue
      preciosLineasRef.current.push(l.price)
      priceLinesRef.current.push(serie.createPriceLine({
        price: l.price, color: l.color, lineWidth: 2, lineStyle: estilo, axisLabelVisible: true, title: l.title,
      }))
    }
  }, [asistente?.accion, asistente?.entrada, asistente?.stop, asistente?.target, interval])

  // ───── Marcas de señales y trades en las velas ─────
  // Flecha = señal del semáforo (verde: llegó al TP, roja: tocó el stop, amarilla: en curso).
  // Círculo azul = trade tuyo.
  useEffect(() => {
    let cancelado = false
    const cargar = async () => {
      if (!markersRef.current) return
      if (!mostrarSenales) { markersRef.current.setMarkers([]); return }
      try {
        const paso = interval === '30' ? 1800 : 300
        const alinear = (t) => Math.floor(t / paso) * paso
        const [senales, trades] = await Promise.all([
          window.electronAPI.getSenales?.({ limit: 300 }) ?? [],
          window.electronAPI.getTrades?.({ limit: 100 }) ?? [],
        ])
        const marcas = []
        for (const s of Array.isArray(senales) ? senales : []) {
          if (s.estado === 'descartada') continue
          const color = s.estado === 'target' ? '#10b981' : s.estado === 'stop' ? '#ef4444' : s.estado === 'pendiente' ? '#facc15' : '#94a3b8'
          const largo = s.direccion === 'long'
          marcas.push({
            time: alinear(s.vela_time),
            position: largo ? 'belowBar' : 'aboveBar',
            shape: largo ? 'arrowUp' : 'arrowDown',
            color,
            text: s.alerta === 'HOT' ? 'HOT' : 'w',
          })
        }
        for (const t of Array.isArray(trades) ? trades : []) {
          const ts = Math.floor(new Date(t.fecha_hora).getTime() / 1000)
          marcas.push({
            time: alinear(ts),
            position: t.direccion === 'short' ? 'aboveBar' : 'belowBar',
            shape: 'circle',
            color: '#38bdf8',
            text: t.resultado === 'ganada' ? 'E ✓' : t.resultado === 'perdida' ? 'E ✗' : 'E',
          })
        }
        marcas.sort((a, b) => a.time - b.time)
        if (!cancelado && markersRef.current) markersRef.current.setMarkers(marcas)
      } catch (err) {
        console.error('[Chart] Error cargando marcas:', err)
      }
    }
    cargar()
    return () => { cancelado = true }
  }, [interval, mostrarSenales, asistente?.accion, asistente?.tradeId, asistente?.dia?.tradesHoy, Math.floor((asistente?.generadoEn || 0) / 300000)])

  // Formatear precio
  const formatPrice = (price) => {
    if (price === null || price === undefined) return '—'
    return price.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })
  }

  // Determinar color del precio
  const priceColor = currentPrice && previousPrice
    ? currentPrice > previousPrice 
      ? 'text-emerald-400' 
      : currentPrice < previousPrice 
        ? 'text-red-400' 
        : 'text-slate-300'
    : 'text-slate-300'

  // Formatear interval para mostrar
  const intervalDisplay = interval === '5' ? '5m' : interval === '30' ? '30m' : interval

  return (
    <div className="flex flex-col bg-slate-900 rounded-lg overflow-hidden border border-slate-800">
      {/* Barra superior de info */}
      <div className="flex items-center justify-between px-4 py-2 bg-slate-900 border-b border-slate-800">
        <div className="flex items-center gap-3 text-sm">
          <span className="font-semibold text-white">BTC/USDT PERP</span>
          <span className="text-slate-500">·</span>
          <span className="text-emerald-400 font-medium">{intervalDisplay}</span>
          <span className="text-slate-600">|</span>
          <span className={`text-2xl font-mono font-bold ${priceColor}`}>
            {formatPrice(currentPrice)}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setMostrarSenales(v => !v)}
            className={`text-xs px-2 py-0.5 rounded border ${mostrarSenales ? 'border-emerald-600 text-emerald-400' : 'border-slate-700 text-slate-500'}`}
            title="Flechas: señales del semáforo (verde TP, rojo stop, amarillo en curso). Círculos: tus trades."
          >
            {mostrarSenales ? '◉ Señales' : '○ Señales'}
          </button>
          <div className={`w-2 h-2 rounded-full ${connected ? 'bg-emerald-500 animate-pulse' : 'bg-red-500'}`}></div>
          <span className="text-xs text-slate-400">
            {connected ? 'En vivo' : 'Sin datos'}
          </span>
        </div>
      </div>

      {/* Área del gráfico */}
      <div className="relative" style={{ height: `${height}px` }}>
        {loading && (
          <div className="absolute inset-0 flex items-center justify-center bg-slate-950/80 z-10">
            <div className="text-center">
              <div className="w-12 h-12 border-4 border-slate-700 border-t-emerald-500 rounded-full animate-spin mx-auto mb-3"></div>
              <p className="text-slate-400">Conectando con Bybit...</p>
            </div>
          </div>
        )}

        {error && (
          <div className="absolute inset-0 flex items-center justify-center bg-slate-950/80 z-10">
            <div className="text-center bg-red-900/20 border border-red-800 rounded-lg p-6 max-w-md">
              <p className="text-red-400 mb-4">{error}</p>
              <p className="text-slate-400 text-sm mb-4">Sin datos de mercado. Verificá tu conexión.</p>
              <button
                onClick={loadHistoricalData}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg transition-colors"
              >
                Reintentar
              </button>
            </div>
          </div>
        )}

        <div ref={chartContainerRef} className="w-full h-full" />
      </div>

      {/* Barra inferior con valores de EMA */}
      <div className="flex items-center gap-4 px-4 py-2 bg-slate-900/50 text-xs font-mono border-t border-slate-800">
        <div className="flex items-center gap-2">
          <span className="text-slate-500">EMA 12:</span>
          <span className="text-blue-400">{formatPrice(emaValues.ema12)}</span>
        </div>
        <span className="text-slate-700">|</span>
        <div className="flex items-center gap-2">
          <span className="text-slate-500">EMA 21:</span>
          <span className="text-amber-400">{formatPrice(emaValues.ema21)}</span>
        </div>
        <span className="text-slate-700">|</span>
        <div className="flex items-center gap-2">
          <span className="text-slate-500">EMA 200:</span>
          <span className="text-red-400">{formatPrice(emaValues.ema200)}</span>
        </div>
      </div>
    </div>
  )
}
