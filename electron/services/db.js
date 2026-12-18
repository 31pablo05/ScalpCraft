const Database = require('better-sqlite3')
const path = require('path')
const { app } = require('electron')

let db = null

function getDBPath() {
  if (app.isPackaged) {
    return path.join(app.getPath('userData'), 'scalpcraft.db')
  }
  // En dev: carpeta data/ dentro del proyecto
  return path.join(__dirname, '../../data/scalpcraft.db')
}

function initDB() {
  const dbPath = getDBPath()
  db = new Database(dbPath)
  db.pragma('journal_mode = WAL')
  createTables()
  console.log('[DB] Lista en:', dbPath)
  return db
}

function createTables() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS trades (
      id                      INTEGER PRIMARY KEY AUTOINCREMENT,
      fecha_hora              TEXT    NOT NULL,
      modo                    TEXT    NOT NULL DEFAULT 'demo',
      estrategia              TEXT,
      direccion               TEXT,
      timeframe_entrada       TEXT,
      timeframe_sesgo         TEXT,
      sesgo_ema200            TEXT,
      cruce_12_21             INTEGER,
      dmi_confirma            INTEGER,
      adx_valor               REAL,
      rsi_valor               REAL,
      rsi_en_extremo          INTEGER,
      cierre_confirmado_ema12 INTEGER,
      score_confluencia       REAL,
      semaforos_verdes        INTEGER,
      estado_semaforos        TEXT,
      precio_entrada          REAL,
      precio_stop             REAL,
      precio_target           REAL,
      ratio_rb                REAL,
      apalancamiento          INTEGER,
      monto_usdt              REAL,
      resultado               TEXT    DEFAULT 'abierta',
      pnl_usdt                REAL,
      fundamental_veto        INTEGER DEFAULT 0,
      notas                   TEXT,
      captura_path            TEXT
    );

    -- Cada señal HOT/WARM del semáforo, la hayas operado o no. Se resuelve sola
    -- (target, stop o tiempo) mirando las velas siguientes: es el "forward test".
    CREATE TABLE IF NOT EXISTS senales (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      vela_time      INTEGER NOT NULL UNIQUE,  -- inicio de la vela de 5m que dio la señal (seg)
      fecha_hora     TEXT    NOT NULL,
      hora_arg       INTEGER,
      dia_semana     TEXT,
      sesion         TEXT,
      direccion      TEXT    NOT NULL,
      alerta         TEXT    NOT NULL,
      score          REAL,
      estado_semaforos TEXT,
      adx            REAL,
      rsi            REAL,
      atr_pct        REAL,
      funding_rate   REAL,
      open_interest  REAL,
      veto           INTEGER DEFAULT 0,
      sr_estado      TEXT,
      precio_entrada REAL,
      precio_stop    REAL,
      precio_target  REAL,
      stop_pct       REAL,
      estado         TEXT    NOT NULL DEFAULT 'pendiente', -- pendiente | target | stop | tiempo | descartada
      r_neto         REAL,
      mfe_r          REAL,
      mae_r          REAL,
      velas_hasta_salida INTEGER,
      trade_id       INTEGER,                  -- si la operaste, el id del trade
      resuelta_en    TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_senales_estado ON senales (estado);

    -- Preferencias que antes se perdían al cerrar la app (S/R manual, veto)
    CREATE TABLE IF NOT EXISTS config (
      clave TEXT PRIMARY KEY,
      valor TEXT
    );

    CREATE TABLE IF NOT EXISTS config_pesos (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      filtro      TEXT    NOT NULL UNIQUE,
      peso        REAL    NOT NULL DEFAULT 1.0,
      descripcion TEXT
    );
  `)

  migrateTrades()

  const { cnt } = db.prepare('SELECT COUNT(*) as cnt FROM config_pesos').get()
  if (cnt === 0) {
    const insert = db.prepare(
      'INSERT INTO config_pesos (filtro, peso, descripcion) VALUES (?, ?, ?)'
    )
    ;[
      ['sesgo_ema200',  1.0, 'Sesgo macro EMA 200'],
      ['cruce_12_21',   1.0, 'Cruce EMA 12 / EMA 21'],
      ['dmi_adx',       1.0, 'DMI + ADX'],
      ['rsi',           1.0, 'RSI 14 — filtro de exceso'],
      ['cierre_ema12',  1.0, 'Cierre de vela confirmado EMA 12'],
      ['estructura_sr', 1.0, 'Estructura S/R + ratio 2:1'],
    ].forEach(row => insert.run(...row))
    console.log('[DB] Pesos iniciales cargados.')
  }
}

// Columnas que el renderer y trades.js usan pero que no estaban en el CREATE TABLE
// original. Sin ellas, saveTrade() fallaba con "table trades has no column named ...".
// Se agregan con ALTER TABLE para no perder el historial de una DB ya creada.
const EXTRA_TRADE_COLUMNS = {
  precio_salida:     'REAL',
  stop_loss:         'REAL',
  take_profit:       'REAL',
  pnl_percent:       'REAL',
  r_multiple:        'REAL',    // resultado medido en "R" (múltiplos del riesgo inicial)
  comision_usdt:     'REAL',
  filtros_verdes:    'INTEGER',
  motivo_cierre:     'TEXT',
  duracion_minutos:  'REAL',
  fecha_hora_cierre: 'TEXT',
  sigue_plan:        'INTEGER', // 1 = respeté todas las reglas, 0 = me salí del plan
  // Contexto para encontrar los mejores horarios y condiciones
  hora_arg:          'INTEGER', // 0–23, hora argentina de la entrada
  dia_semana:        'TEXT',
  sesion:            'TEXT',    // asia | londres | londres_ny | nueva_york | fuera
  atr_pct:           'REAL',    // volatilidad (ATR 14 de 5m en % del precio)
  stop_pct:          'REAL',    // distancia del stop en % del precio
  funding_rate:      'REAL',    // funding de Bybit al entrar
  open_interest:     'REAL',    // open interest (BTC) al entrar
  mfe_r:             'REAL',    // lo máximo que fue a favor, en R
  mae_r:             'REAL',    // lo máximo que fue en contra, en R
}

function migrateTrades() {
  const existentes = new Set(db.prepare('PRAGMA table_info(trades)').all().map(c => c.name))
  for (const [col, tipo] of Object.entries(EXTRA_TRADE_COLUMNS)) {
    if (!existentes.has(col)) {
      db.exec(`ALTER TABLE trades ADD COLUMN ${col} ${tipo}`)
      console.log(`[DB] Migración: columna trades.${col} agregada`)
    }
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_trades_modo_fecha ON trades (modo, fecha_hora)')
}

function getConfig(clave, defecto = null) {
  const fila = getDB().prepare('SELECT valor FROM config WHERE clave = ?').get(clave)
  if (!fila) return defecto
  try { return JSON.parse(fila.valor) } catch { return fila.valor }
}

function setConfig(clave, valor) {
  getDB().prepare('INSERT INTO config (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor')
    .run(clave, JSON.stringify(valor))
}

function getDB() {
  if (!db) throw new Error('DB no inicializada. Llamá a initDB() primero.')
  return db
}

module.exports = { initDB, getDB, getConfig, setConfig }
