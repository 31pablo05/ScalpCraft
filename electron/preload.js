const { contextBridge, ipcRenderer } = require('electron')

function subscribe(channel, callback) {
  const handler = (event, data) => callback(event, data)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

contextBridge.exposeInMainWorld('electronAPI', {
  ping: () => ipcRenderer.invoke('ping'),
  getKlines: (interval) => ipcRenderer.invoke('get-klines', interval),
  getIndicators: () => ipcRenderer.invoke('get-indicators'),
  getMarketStatus: () => ipcRenderer.invoke('get-market-status'),
  // Cada on* devuelve su propia función para desuscribirse. Antes se usaba
  // removeAllListeners: cuando el gráfico se re-montaba (al cambiar de 5m a 30m o
  // redimensionar la ventana) borraba también el listener de App y el semáforo se congelaba.
  onMarketUpdate: (callback) => subscribe('market-update', callback),
  onPriceTick: (callback) => subscribe('price-tick', callback),
  getSemaphore: () => ipcRenderer.invoke('get-semaphore'),
  setSRFilter: (estado) => ipcRenderer.invoke('set-sr-filter', estado),
  getSRFilter: () => ipcRenderer.invoke('get-sr-filter'),
  saveTrade: (data) => ipcRenderer.invoke('save-trade', data),
  updateTrade: (id, fields) => ipcRenderer.invoke('update-trade', { id, fields }),
  closeTrade: (id, datos) => ipcRenderer.invoke('close-trade', { id, datos }),
  getTrades: (filtros) => ipcRenderer.invoke('get-trades', filtros),
  getStats: (modo) => ipcRenderer.invoke('get-stats', modo),
  getOpenTrade: () => ipcRenderer.invoke('get-open-trade'),
  getPesos: () => ipcRenderer.invoke('get-pesos'),
  updatePeso: (filtro, peso) => ipcRenderer.invoke('update-peso', { filtro, peso }),
  analyzeTrade: (pregunta, incluirCaptura = false) => ipcRenderer.invoke('analyze-trade', { preguntaUsuario: pregunta, incluirCaptura }),
  setVeto: (activo) => ipcRenderer.invoke('set-veto', activo),
  analyzeStats: (pregunta) => ipcRenderer.invoke('analyze-stats', { pregunta }),
  setAutoAnalysis: (enabled) => ipcRenderer.invoke('set-auto-analysis', enabled),
  onAutoAnalysis: (callback) => subscribe('auto-analysis', callback),
  getVeto: () => ipcRenderer.invoke('get-veto'),
  // Asistente: ENTRAR / ESPERAR / NO_OPERAR / EN_OPERACION / SALIR
  getAsistente: () => ipcRenderer.invoke('get-asistente'),
  onAsistente: (callback) => subscribe('asistente', callback),
  getRiesgo: () => ipcRenderer.invoke('get-riesgo'),
  setRiesgo: (cfg) => ipcRenderer.invoke('set-riesgo', cfg),
  getMercado: () => ipcRenderer.invoke('get-mercado'),
  // Señales registradas solas (forward test) y backtest sobre historial
  getSenales: (filtros) => ipcRenderer.invoke('get-senales', filtros),
  getSenalesStats: () => ipcRenderer.invoke('get-senales-stats'),
  runBacktest: (opciones) => ipcRenderer.invoke('run-backtest', opciones),
  getUltimoBacktest: () => ipcRenderer.invoke('get-ultimo-backtest'),
  onBacktestProgress: (callback) => subscribe('backtest-progress', callback),
  // Los métodos de cada fase se agregan acá
})
