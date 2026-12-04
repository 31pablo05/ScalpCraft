const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('electronAPI', {
  ping: () => ipcRenderer.invoke('ping'),
  getKlines: (interval) => ipcRenderer.invoke('get-klines', interval),
  getIndicators: () => ipcRenderer.invoke('get-indicators'),
  getMarketStatus: () => ipcRenderer.invoke('get-market-status'),
  onMarketUpdate: (callback) => ipcRenderer.on('market-update', callback),
  removeMarketUpdateListener: () => ipcRenderer.removeAllListeners('market-update'),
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
  onAutoAnalysis: (callback) => ipcRenderer.on('auto-analysis', callback),
  removeAutoAnalysisListener: () => ipcRenderer.removeAllListeners('auto-analysis'),
  // Los métodos de cada fase se agregan acá
})
