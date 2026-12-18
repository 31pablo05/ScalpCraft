const { app, BrowserWindow, ipcMain, Notification, session, shell } = require('electron')
const path = require('path')
require('dotenv').config()

const fs = require('fs')
const { initDB, getConfig, setConfig } = require('./services/db')
const { initBybit, getKlines, onNewCandle, onTick, stopBybit, isConnected, fetchMercado } = require('./services/bybit')
const { calculateIndicators } = require('./services/indicators')
const { evaluateSemaphore, setSRFilter, getSRFilter } = require('./services/semaphore')
const { saveTrade, updateTrade, closeTrade, getTrades, getStats, getOpenTrade, getTradesHoy, getPesos, updatePeso } = require('./services/trades')
const { construirAsistente, normalizarRiesgo } = require('./services/asistente')
const { analyzeTrade, analyzeStats } = require('./services/claude')
const { registrarSenal, resolverPendientes, vincularTrade, getSenales, getSenalesStats } = require('./services/senales')
const { obtenerHistorial, correrBacktest } = require('./services/backtest')

// Carpeta de datos (historial descargado y resultados de backtests)
function dataDir() {
  return app.isPackaged ? app.getPath('userData') : path.join(__dirname, '..', 'data')
}

function ultimoBacktest() {
  const dir = path.join(dataDir(), 'backtests')
  if (!fs.existsSync(dir)) return null
  const archivos = fs.readdirSync(dir).filter(f => f.endsWith('.json'))
    .map(f => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t)
  if (!archivos.length) return null
  const datos = JSON.parse(fs.readFileSync(path.join(dir, archivos[0].f), 'utf8'))
  delete datos.operaciones // la lista completa es muy grande para la UI
  return { archivo: archivos[0].f, ...datos }
}
let backtestCorriendo = false

// ───── Asistente de operación (ENTRAR / ESPERAR / SALIR) ─────
const estadoMercado = { vela: null, indicators: null, semaphore: null }
let ultimoAsistente = null

function getRiesgo() {
  try { return normalizarRiesgo(getConfig('riesgo', {})) } catch { return normalizarRiesgo({}) }
}

function avisar(titulo, cuerpo) {
  try {
    if (Notification.isSupported()) new Notification({ title: titulo, body: cuerpo }).show()
  } catch (err) {
    console.error('[main] Notificación:', err.message)
  }
}

/** Recalcula la instrucción y la manda a la ventana. Avisa con notificación si cambia a ENTRAR o SALIR. */
function cargarEstadoInicial() {
  if (estadoMercado.vela) return
  const k5 = getKlines('5')
  if (!k5?.length) return
  const indicators = calculateIndicators(k5, getKlines('30'))
  estadoMercado.vela = k5[k5.length - 1]
  estadoMercado.indicators = indicators
  estadoMercado.semaphore = evaluateSemaphore(indicators)
}

function recalcularAsistente(precio = null) {
  cargarEstadoInicial()
  let tradeAbierto = null
  let tradesHoy = []
  try { tradeAbierto = getOpenTrade(); tradesHoy = getTradesHoy() } catch { /* sin DB */ }
  const a = construirAsistente({
    ...estadoMercado,
    tradeAbierto,
    precio: precio ?? estadoMercado.indicators?.lastClose,
    tradesHoy,
    riesgo: getRiesgo(),
    veto: vetoActivo,
  })
  const antes = ultimoAsistente
  ultimoAsistente = a
  const cambio = !antes || antes.accion !== a.accion || antes.tradeId !== a.tradeId || antes.entrada !== a.entrada
  if (cambio && a.accion === 'ENTRAR') {
    avisar(`🔥 ENTRAR ${a.direccion === 'long' ? 'LONG' : 'SHORT'} BTC/USDT`, `Entrada ~${a.entrada} · Stop ${a.stop} · TP ${a.target}`)
  }
  if (cambio && a.accion === 'SALIR') {
    avisar('⚠️ SALIR del trade', a.mensaje)
  }
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('asistente', a)
  return a
}

const diaARG = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' })

const isDev = !app.isPackaged
let mainWindow = null
let autoAnalysisEnabled = false
let vetoActivo = false
let lastAutoAnalysisTime = 0

// Capturar errores no manejados
process.on('uncaughtException', (error) => {
  console.error('[main] Error no capturado:', error)
})

process.on('unhandledRejection', (reason, promise) => {
  console.error('[main] Promesa rechazada no manejada:', reason)
})

// ───── Seguridad de la ventana ─────
// Content-Security-Policy: la interfaz solo puede cargar código propio. Los datos de
// Bybit y Claude se piden desde el proceso main, nunca desde la ventana.
// En desarrollo hace falta permitir el servidor de Vite (y su script inline de recarga).
function aplicarCSP() {
  const politica = isDev
    ? [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "font-src 'self' data:",
        "connect-src 'self' ws://localhost:5173 http://localhost:5173",
      ]
    : [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "font-src 'self' data:",
        "connect-src 'self'",
      ]
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [politica.join('; ')] },
    })
  })
}

function createWindow() {
  console.log('[main] Creando ventana...')
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
    title: 'ScalpCraft',
    backgroundColor: '#0f172a',
  })

  // La ventana nunca navega fuera de la app: los links se abren en el navegador
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const propia = isDev ? url.startsWith('http://localhost:5173') : url.startsWith('file://')
    if (!propia) {
      event.preventDefault()
      if (url.startsWith('https://')) shell.openExternal(url)
    }
  })
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url)
    return { action: 'deny' }
  })

  mainWindow.on('closed', () => {
    console.log('[main] Ventana cerrada')
  })

  mainWindow.webContents.on('did-fail-load', (event, errorCode, errorDescription) => {
    console.error('[main] Error al cargar:', errorCode, errorDescription)
  })

  mainWindow.webContents.on('did-finish-load', () => {
    console.log('[main] Contenido cargado exitosamente')
  })

  if (isDev) {
    console.log('[main] Cargando URL de desarrollo: http://localhost:5173')
    mainWindow.loadURL('http://localhost:5173')
    mainWindow.webContents.openDevTools({ mode: 'detach' })
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'))
  }
  
  return mainWindow
}

ipcMain.handle('ping', () => 'pong')

ipcMain.handle('get-klines', async (event, interval) => {
  try {
    if (interval !== '5' && interval !== '30') return { error: 'Intervalo no soportado' }
    return getKlines(interval)
  } catch (err) {
    console.error('[main] Error obteniendo klines:', err.message)
    return { error: err.message }
  }
})

ipcMain.handle('get-indicators', async () => {
  try {
    const klines5m = getKlines('5')
    return calculateIndicators(klines5m, getKlines('30'))
  } catch (err) {
    console.error('[main] Error calculando indicadores:', err.message)
    return null
  }
})

ipcMain.handle('get-market-status', async () => {
  try {
    const klines5m = getKlines('5')
    const indicators = calculateIndicators(klines5m, getKlines('30'))
    const last5 = klines5m.slice(-5) // últimas 5 velas
    
    return {
      connected: isConnected(),
      klines5m: last5,
      indicators: indicators,
      klines5mCount: klines5m.length,
      timestamp: Date.now()
    }
  } catch (err) {
    console.error('[main] Error obteniendo estado del mercado:', err.message)
    return {
      connected: false,
      klines5m: [],
      indicators: null,
      klines5mCount: 0,
      timestamp: Date.now()
    }
  }
})

ipcMain.handle('get-semaphore', async () => {
  try {
    const klines5m = getKlines('5')
    const indicators = calculateIndicators(klines5m, getKlines('30'))
    const semaphore = evaluateSemaphore(indicators)
    return semaphore
  } catch (err) {
    console.error('[main] Error evaluando semáforo:', err.message)
    return { error: err.message }
  }
})

ipcMain.handle('set-sr-filter', async (event, estado) => {
  try {
    const result = setSRFilter(estado)
    if (result) {
      try { setConfig('sr_estado', estado) } catch { /* sin DB: solo en memoria */ }
      // El S/R cambia el score: recalcular la instrucción con el estado nuevo
      if (estadoMercado.indicators) estadoMercado.semaphore = evaluateSemaphore(estadoMercado.indicators)
      setImmediate(() => { try { recalcularAsistente() } catch { /* sin datos */ } })
      return { ok: true, estado }
    } else {
      return { ok: false, error: 'Estado inválido' }
    }
  } catch (err) {
    console.error('[main] Error seteando filtro S/R:', err.message)
    return { ok: false, error: err.message }
  }
})

ipcMain.handle('get-sr-filter', async () => {
  try {
    return { estado: getSRFilter() }
  } catch (err) {
    console.error('[main] Error obteniendo filtro S/R:', err.message)
    return { estado: 'gris' }
  }
})

ipcMain.handle('save-trade', async (event, tradeData) => {
  try {
    // Contexto de mercado que el renderer no conoce: volatilidad, funding y open interest
    const ind = calculateIndicators(getKlines('5'), getKlines('30'))
    const mercado = await fetchMercado().catch(() => null)
    const id = saveTrade({
      ...tradeData,
      atr_pct: tradeData.atr_pct ?? ind?.atrPct ?? null,
      funding_rate: mercado?.fundingRate ?? null,
      open_interest: mercado?.openInterest ?? null,
    })
    try { vincularTrade(Number(id), tradeData.direccion) } catch (e) { console.error('[main] vincularTrade:', e.message) }
    recalcularAsistente()
    return { ok: true, id }
  } catch (err) {
    console.error('[main] Error guardando trade:', err.message)
    return { ok: false, error: err.message }
  }
})

ipcMain.handle('update-trade', async (event, { id, fields }) => {
  try {
    const result = updateTrade(id, fields)
    return result
  } catch (err) {
    console.error('[main] Error actualizando trade:', err.message)
    return { error: err.message }
  }
})

ipcMain.handle('close-trade', async (event, { id, datos }) => {
  try {
    const r = closeTrade(id, datos, getKlines('5'))
    recalcularAsistente()
    return r
  } catch (err) {
    console.error('[main] Error cerrando trade:', err.message)
    return { ok: false, error: err.message }
  }
})

ipcMain.handle('get-trades', async (event, filtros) => {
  try {
    return getTrades(filtros)
  } catch (err) {
    console.error('[main] Error obteniendo trades:', err.message)
    return { error: err.message }
  }
})

ipcMain.handle('get-stats', async (event, modo) => {
  try {
    return getStats(modo)
  } catch (err) {
    console.error('[main] Error obteniendo estadísticas:', err.message)
    return { error: err.message }
  }
})

ipcMain.handle('get-open-trade', async () => {
  try {
    return getOpenTrade()
  } catch (err) {
    console.error('[main] Error obteniendo trade abierto:', err.message)
    return null
  }
})

ipcMain.handle('get-pesos', async () => {
  try {
    return getPesos()
  } catch (err) {
    console.error('[main] Error obteniendo pesos:', err.message)
    return { error: err.message }
  }
})

ipcMain.handle('update-peso', async (event, { filtro, peso }) => {
  try {
    updatePeso(filtro, peso)
    return { ok: true }
  } catch (err) {
    console.error('[main] Error actualizando peso:', err.message)
    return { error: err.message }
  }
})

ipcMain.handle('analyze-trade', async (event, args) => {
  console.log('[main] Análisis de Claude solicitado')
  try {
    const klines5m = getKlines('5')
    const indicators = calculateIndicators(klines5m, getKlines('30'))
    const semaphore = evaluateSemaphore(indicators)
    // La captura se toma acá (main process) en vez de aceptar una imagen arbitraria del renderer
    let screenshotBase64 = null
    if (args?.incluirCaptura && mainWindow && !mainWindow.isDestroyed()) {
      const img = await mainWindow.webContents.capturePage()
      screenshotBase64 = img.resize({ width: 1400 }).toPNG().toString('base64')
    }
    const data = {
      indicators,
      semaphore,
      klines: klines5m.slice(-10),
      screenshotBase64,
      vetoActivo,
      preguntaUsuario: typeof args?.preguntaUsuario === 'string' ? args.preguntaUsuario : '',
    }
    
    const resultado = await analyzeTrade(data)
    return resultado
  } catch (err) {
    console.error('[main] Error en análisis de trade:', err.message)
    return { ok: false, error: err.message }
  }
})

ipcMain.handle('analyze-stats', async (event, args) => {
  console.log('[main] Análisis de estadísticas solicitado')
  try {
    const stats = getStats('demo')
    const trades = getTrades({ limit: 30, modo: 'demo' })
    let senales = null, backtest = null
    try { senales = getSenalesStats() } catch { /* sin señales todavía */ }
    try { backtest = ultimoBacktest() } catch { /* sin backtest todavía */ }
    const data = {
      stats,
      trades,
      senales,
      backtest,
      pregunta: args.pregunta || ''
    }
    
    const resultado = await analyzeStats(data)
    return resultado
  } catch (err) {
    console.error('[main] Error en análisis de estadísticas:', err.message)
    return { ok: false, error: err.message }
  }
})

ipcMain.handle('set-veto', async (event, activo) => {
  vetoActivo = Boolean(activo)
  setImmediate(() => { try { recalcularAsistente() } catch { /* sin datos todavía */ } })
  // El veto es "del día": se guarda con la fecha argentina y vence a medianoche
  try { setConfig('veto', { activo: vetoActivo, dia: diaARG() }) } catch { /* sin DB: solo en memoria */ }
  return { ok: true }
})

ipcMain.handle('get-veto', async () => ({ activo: vetoActivo }))

ipcMain.handle('get-asistente', async () => {
  try { return recalcularAsistente() } catch (err) { return { error: err.message } }
})

ipcMain.handle('get-riesgo', async () => getRiesgo())

ipcMain.handle('set-riesgo', async (event, cfg) => {
  try {
    const limpio = normalizarRiesgo(cfg)
    setConfig('riesgo', limpio)
    recalcularAsistente()
    return { ok: true, riesgo: limpio }
  } catch (err) {
    return { ok: false, error: err.message }
  }
})

ipcMain.handle('get-mercado', async () => fetchMercado().catch(() => null))

// ───── Señales registradas automáticamente ─────
ipcMain.handle('get-senales', async (event, filtros) => {
  try { return getSenales(filtros) } catch (err) { return { error: err.message } }
})

ipcMain.handle('get-senales-stats', async () => {
  try { return getSenalesStats() } catch (err) { return { error: err.message } }
})

// ───── Backtest sobre el historial de Bybit ─────
ipcMain.handle('get-ultimo-backtest', async () => {
  try { return ultimoBacktest() } catch (err) { return { error: err.message } }
})

ipcMain.handle('run-backtest', async (event, opciones = {}) => {
  if (backtestCorriendo) return { ok: false, error: 'Ya hay un backtest corriendo' }
  backtestCorriendo = true
  const dias = Math.min(Math.max(parseInt(opciones.dias, 10) || 90, 15), 365)
  const modoStop = opciones.modoStop === 'vela' ? 'vela' : 'ema12'
  const progreso = (p) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('backtest-progress', p)
  }
  try {
    const dirCache = path.join(dataDir(), 'historico')
    const v5 = await obtenerHistorial('5', dias + 2, { dirCache, onProgreso: progreso })
    const v30 = await obtenerHistorial('30', dias + 6, { dirCache, onProgreso: progreso })
    const r = await correrBacktest(v5, v30, { modoStop, onProgreso: progreso })
    const dir = path.join(dataDir(), 'backtests')
    fs.mkdirSync(dir, { recursive: true })
    const archivo = `backtest-${new Date().toISOString().slice(0, 10)}-${dias}d-${modoStop}.json`
    fs.writeFileSync(path.join(dir, archivo), JSON.stringify({ creado: new Date().toISOString(), dias, ...r }))
    const { operaciones, ...sinOps } = r
    return { ok: true, archivo, dias, ...sinOps }
  } catch (err) {
    console.error('[main] Error en backtest:', err.message)
    return { ok: false, error: err.message }
  } finally {
    backtestCorriendo = false
  }
})

ipcMain.handle('set-auto-analysis', async (event, enabled) => {
  autoAnalysisEnabled = Boolean(enabled)
  console.log(`[main] Análisis automático ${enabled ? 'activado' : 'desactivado'}`)
  return { ok: true }
})

app.whenReady().then(async () => {
  console.log('[main] App lista, inicializando...')
  
  try {
    initDB()
    console.log('[main] DB inicializada correctamente')
    // Restaurar lo que antes se perdía al cerrar la app
    setSRFilter(getConfig('sr_estado', 'gris'))
    const veto = getConfig('veto', null)
    vetoActivo = Boolean(veto?.activo && veto.dia === diaARG())
  } catch (err) {
    console.error('[main] Error al inicializar la DB:', err.message)
    console.error('[main] Stack:', err.stack)
    console.error('[main] Solución: corré  npm run rebuild-native')
    // No salir, continuar sin DB si es necesario
  }

  try {
    await initBybit()
    console.log('[main] Bybit inicializado')
  } catch (err) {
    console.error('[main] Error iniciando Bybit:', err.message)
    // No salir — la app puede correr sin datos de mercado temporalmente
  }

  onTick((candle) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('price-tick', candle)
    }
    // Con un trade abierto, vigilar stop / TP en cada tick (máx. 1 por segundo)
    if (ultimoAsistente?.tradeId) {
      try { recalcularAsistente(candle.close) } catch (err) { console.error('[main] Asistente en tick:', err.message) }
    }
  })

  onNewCandle(async (candle) => {
    const klines5m = getKlines('5')
    const indicators = calculateIndicators(klines5m, getKlines('30'))
    const semaphore = evaluateSemaphore(indicators)
    Object.assign(estadoMercado, { vela: candle, indicators, semaphore })

    // Forward test: registrar la señal de esta vela y resolver las anteriores
    try {
      resolverPendientes(klines5m)
      if (semaphore?.direccion && (semaphore.alerta === 'HOT' || semaphore.alerta === 'WARM')) {
        const mercado = await fetchMercado().catch(() => null)
        registrarSenal({ vela: candle, indicators, semaphore, mercado: mercado || {}, veto: vetoActivo, srEstado: getSRFilter() })
      }
    } catch (err) {
      console.error('[main] Error registrando señales:', err.message)
    }
    
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('market-update', {
        candle,
        indicators,
        semaphore,
        connected: isConnected(),
      })
      try { recalcularAsistente(candle.close) } catch (err) { console.error('[main] Asistente:', err.message) }
      
      // Análisis automático cuando está HOT
      // Con veto activo no se gasta API ni se tienta al trader
      if (autoAnalysisEnabled && !vetoActivo && semaphore?.alerta === 'HOT') {
        const now = Date.now()
        const fiveMinutes = 5 * 60 * 1000
        
        // Throttle: no más de una vez cada 5 minutos
        if (now - lastAutoAnalysisTime > fiveMinutes) {
          console.log('[main] Disparando análisis automático (HOT detectado)')
          lastAutoAnalysisTime = now
          
          try {
            const data = {
              indicators,
              semaphore,
              klines: klines5m.slice(-10),
              screenshotBase64: null,
              vetoActivo,
              preguntaUsuario: '',
            }
            
            const resultado = await analyzeTrade(data)
            mainWindow.webContents.send('auto-analysis', resultado)
          } catch (err) {
            console.error('[main] Error en análisis automático:', err.message)
          }
        }
      }
    }
  })

  aplicarCSP()
  createWindow()
  console.log('[main] createWindow() ejecutado')

  app.on('activate', () => {
    console.log('[main] Evento activate')
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  console.log('[main] Todas las ventanas cerradas')
  stopBybit()
  if (process.platform !== 'darwin') {
    console.log('[main] Cerrando aplicación')
    app.quit()
  }
})
