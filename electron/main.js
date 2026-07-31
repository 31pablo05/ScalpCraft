const { app, BrowserWindow, ipcMain } = require('electron')
const path = require('path')
require('dotenv').config()

const { initDB } = require('./services/db')

const isDev = !app.isPackaged

// Capturar errores no manejados
process.on('uncaughtException', (error) => {
  console.error('[main] Error no capturado:', error)
})

process.on('unhandledRejection', (reason, promise) => {
  console.error('[main] Promesa rechazada no manejada:', reason)
})

function createWindow() {
  console.log('[main] Creando ventana...')
  const win = new BrowserWindow({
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

  win.on('closed', () => {
    console.log('[main] Ventana cerrada')
  })

  win.webContents.on('did-fail-load', (event, errorCode, errorDescription) => {
    console.error('[main] Error al cargar:', errorCode, errorDescription)
  })

  win.webContents.on('did-finish-load', () => {
    console.log('[main] Contenido cargado exitosamente')
  })

  if (isDev) {
    console.log('[main] Cargando URL de desarrollo: http://localhost:5173')
    win.loadURL('http://localhost:5173')
    win.webContents.openDevTools({ mode: 'detach' })
  } else {
    win.loadFile(path.join(__dirname, '../dist/index.html'))
  }
  
  return win
}

ipcMain.handle('ping', () => 'pong')

app.whenReady().then(() => {
  console.log('[main] App lista, inicializando...')
  
  try {
    initDB()
    console.log('[main] DB inicializada correctamente')
  } catch (err) {
    console.error('[main] Error al inicializar la DB:', err.message)
    console.error('[main] Stack:', err.stack)
    console.error('[main] Solución: corré  npm run rebuild-native')
    // No salir, continuar sin DB si es necesario
  }

  createWindow()
  console.log('[main] createWindow() ejecutado')

  app.on('activate', () => {
    console.log('[main] Evento activate')
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  console.log('[main] Todas las ventanas cerradas')
  if (process.platform !== 'darwin') {
    console.log('[main] Cerrando aplicación')
    app.quit()
  }
})
})
