const Database = require('better-sqlite3')
const fs = require('fs')
const path = require('path')
const { app } = require('electron')

const SCHEMA_VERSION = 2

const FILTROS = ['sesgo', 'cruce', 'dmi', 'rsi', 'cierre', 'estructura']

const PESOS_INICIALES = {
  sesgo: 1,
  cruce: 1.5,
  dmi: 1.5,
  rsi: 1,
  cierre: 2,
  estructura: 1.5,
}

const PESOS_DESCRIPCION = {
  sesgo: 'Sesgo SMA 200 alineado',
  cruce: 'Cruce EMA 12 / EMA 21',
  dmi: 'DMI + ADX',
  rsi: 'RSI 14',
  cierre: 'Cierre confirmado EMA 12',
  estructura: 'Estructura S/R',
}

const PESOS_VIEJOS = {
  sesgo_ema200: 'sesgo',
  cruce_12_21: 'cruce',
  dmi_adx: 'dmi',
  rsi: 'rsi',
  cierre_ema12: 'cierre',
  estructura_sr: 'estructura',
}

const CONFIG_DEFAULTS = {
  timeframe_sesgo: '30',
  umbral_adx: '20',
  horario_inicio: '10',
  horario_fin: '18',
  velas_validez_cruce: '6',
  margen_stop_pct: '0.05',
  forzar_horario: '0',
}

const TRADE_COLUMNS = [
  'sesion_id',
  'modo',
  'estrategia',
  'direccion',
  'timeframe_entrada',
  'timeframe_sesgo',
  'fecha_hora',
  'fecha_hora_cierre',
  'duracion_minutos',
  'precio_entrada',
  'precio_stop',
  'precio_target',
  'precio_salida',
  'ratio_rb',
  'apalancamiento',
  'margen_usdt',
  'monto_usdt',
  'riesgo_usdt',
  'comisiones',
  'resultado',
  'pnl_usdt',
  'pnl_percent',
  'resultado_r',
  'mfe_precio',
  'mae_precio',
  'mfe_r',
  'mae_r',
  'motivo_cierre',
  'score_confluencia',
  'alerta',
  'semaforos_verdes',
  'direccion_semaforo',
  'estado_semaforos',
  'adx_valor',
  'rsi_valor',
  'ema12_valor',
  'ema21_valor',
  'sma200_valor',
  'sesgo_superior',
  'cierre_confirmado_ema12',
  'entro_contra_semaforo',
  'respeto_reglas',
  'calidad_setup',
  'fundamental_veto',
  'notas_entrada',
  'notas_salida',
  'captura_path',
  'analisis_claude_id',
]

let db = null

function getDBPath() {
  if (app.isPackaged) {
    return path.join(app.getPath('userData'), 'scalpcraft.db')
  }
  return path.join(__dirname, '../../data/scalpcraft.db')
}

function initDB() {
  const dbPath = getDBPath()
  fs.mkdirSync(path.dirname(dbPath), { recursive: true })

  db = new Database(dbPath)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  registrarFunciones()

  const version = Number(db.pragma('user_version', { simple: true }) || 0)
  if (version < SCHEMA_VERSION) {
    const hayTrades = tablaExiste('trades')
    if (hayTrades && esEsquemaViejo()) {
      console.log(`[DB] Base versión ${version} detectada. Migrando a versión ${SCHEMA_VERSION}...`)
      crearBackup(dbPath)
      migrarEsquemaViejo()
    } else if (!hayTrades) {
      crearEsquema()
      console.log(`[DB] Esquema nuevo creado. Versión ${SCHEMA_VERSION}.`)
    } else {
      console.log('[DB] Completando tablas que faltan en la base existente.')
      crearTablasAuxiliares()
    }
    asegurarPesos()
    asegurarConfig()
    db.pragma(`user_version = ${SCHEMA_VERSION}`)
    console.log(`[DB] Esquema en versión ${SCHEMA_VERSION}.`)
  } else {
    crearTablasAuxiliares()
    asegurarPesos()
    asegurarConfig()
  }

  asegurarIndices()
  console.log('[DB] Lista en:', dbPath)
  return db
}

function registrarFunciones() {
  db.function('hora_arg', (value) => {
    if (value == null) return null
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return null
    const part = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Argentina/Buenos_Aires',
      hour: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date).find((p) => p.type === 'hour')
    const hour = part ? Number(part.value) : null
    return Number.isFinite(hour) ? hour : null
  })
}

function tablaExiste(nombre) {
  return Boolean(
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(nombre)
  )
}

function columnasDe(tabla) {
  return db.prepare(`PRAGMA table_info(${tabla})`).all().map((col) => col.name)
}

function esEsquemaViejo() {
  const cols = new Set(columnasDe('trades'))
  return cols.has('sesgo_ema200') && !cols.has('margen_usdt')
}

function crearBackup(dbPath) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backupPath = path.join(path.dirname(dbPath), `scalpcraft-backup-${stamp}.db`)
  const sqlPath = backupPath.replace(/\\/g, '/').replace(/'/g, "''")
  db.exec(`VACUUM INTO '${sqlPath}'`)
  console.log('[DB] Copia de seguridad creada:', backupPath)
}

function sqlTrades(nombre) {
  return `
    CREATE TABLE ${nombre} (
      id                      INTEGER PRIMARY KEY AUTOINCREMENT,
      sesion_id               INTEGER,
      modo                    TEXT    NOT NULL DEFAULT 'demo',
      estrategia              TEXT,
      direccion               TEXT,
      timeframe_entrada       TEXT,
      timeframe_sesgo         TEXT,
      fecha_hora              TEXT    NOT NULL,
      fecha_hora_cierre       TEXT,
      duracion_minutos        REAL,
      precio_entrada          REAL,
      precio_stop             REAL,
      precio_target           REAL,
      precio_salida           REAL,
      ratio_rb                REAL,
      apalancamiento          INTEGER,
      margen_usdt             REAL,
      monto_usdt              REAL,
      riesgo_usdt             REAL,
      comisiones              REAL,
      resultado               TEXT    NOT NULL DEFAULT 'abierta',
      pnl_usdt                REAL,
      pnl_percent             REAL,
      resultado_r             REAL,
      mfe_precio              REAL,
      mae_precio              REAL,
      mfe_r                   REAL,
      mae_r                   REAL,
      motivo_cierre           TEXT,
      score_confluencia       REAL,
      alerta                  TEXT,
      semaforos_verdes        INTEGER,
      direccion_semaforo      TEXT,
      estado_semaforos        TEXT,
      adx_valor               REAL,
      rsi_valor               REAL,
      ema12_valor             REAL,
      ema21_valor             REAL,
      sma200_valor            REAL,
      sesgo_superior          TEXT,
      cierre_confirmado_ema12 INTEGER,
      entro_contra_semaforo   INTEGER NOT NULL DEFAULT 0,
      respeto_reglas          INTEGER,
      calidad_setup           INTEGER,
      fundamental_veto        INTEGER NOT NULL DEFAULT 0,
      notas_entrada           TEXT,
      notas_salida            TEXT,
      captura_path            TEXT,
      analisis_claude_id      INTEGER
    );
  `
}

function crearEsquema() {
  db.exec(sqlTrades('trades'))
  crearTablasAuxiliares()
}

function crearTablasAuxiliares() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sesiones (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      fecha        TEXT    NOT NULL UNIQUE,
      hora_inicio  TEXT,
      hora_fin     TEXT,
      veto_activo  INTEGER NOT NULL DEFAULT 0,
      veto_razon   TEXT,
      animo        INTEGER,
      energia      INTEGER,
      notas        TEXT
    );

    CREATE TABLE IF NOT EXISTS senales (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      fecha_hora        TEXT    NOT NULL,
      direccion         TEXT,
      precio            REAL,
      score             REAL,
      estado_filtros    TEXT,
      stop_sugerido     REAL,
      resultado         TEXT,
      evaluado_en       TEXT,
      trade_registrado  INTEGER NOT NULL DEFAULT 0,
      trade_id          INTEGER
    );

    CREATE TABLE IF NOT EXISTS analisis_claude (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      fecha_hora       TEXT    NOT NULL,
      tipo             TEXT    NOT NULL,
      automatico       INTEGER NOT NULL DEFAULT 0,
      veredicto        TEXT,
      texto            TEXT,
      tokens_usados    INTEGER,
      incluyo_captura  INTEGER NOT NULL DEFAULT 0,
      captura_path     TEXT,
      trade_id         INTEGER
    );

    CREATE TABLE IF NOT EXISTS config_pesos (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      filtro      TEXT    NOT NULL UNIQUE,
      peso        REAL    NOT NULL DEFAULT 1.0,
      descripcion TEXT
    );

    CREATE TABLE IF NOT EXISTS config (
      clave TEXT PRIMARY KEY,
      valor TEXT
    );
  `)
}

function asegurarIndices() {
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_trades_fecha ON trades (fecha_hora);
    CREATE INDEX IF NOT EXISTS idx_trades_resultado ON trades (resultado);
    CREATE INDEX IF NOT EXISTS idx_trades_sesion ON trades (sesion_id);
    CREATE INDEX IF NOT EXISTS idx_senales_fecha ON senales (fecha_hora);
    CREATE INDEX IF NOT EXISTS idx_senales_resultado ON senales (resultado);
    CREATE INDEX IF NOT EXISTS idx_analisis_fecha ON analisis_claude (fecha_hora);
  `)
}

function migrarEsquemaViejo() {
  const cols = new Set(columnasDe('trades'))
  const rows = db.prepare('SELECT * FROM trades').all()

  const migrar = db.transaction(() => {
    db.exec(sqlTrades('trades_v2'))
    const insert = db.prepare(`
      INSERT INTO trades_v2 (
        id, sesion_id, modo, estrategia, direccion, timeframe_entrada, timeframe_sesgo,
        fecha_hora, fecha_hora_cierre, duracion_minutos,
        precio_entrada, precio_stop, precio_target, precio_salida,
        ratio_rb, apalancamiento, margen_usdt, monto_usdt, riesgo_usdt, comisiones,
        resultado, pnl_usdt, pnl_percent, resultado_r,
        mfe_precio, mae_precio, mfe_r, mae_r, motivo_cierre,
        score_confluencia, alerta, semaforos_verdes, direccion_semaforo, estado_semaforos,
        adx_valor, rsi_valor, ema12_valor, ema21_valor, sma200_valor, sesgo_superior,
        cierre_confirmado_ema12, entro_contra_semaforo, respeto_reglas, calidad_setup,
        fundamental_veto, notas_entrada, notas_salida, captura_path, analisis_claude_id
      ) VALUES (
        @id, @sesion_id, @modo, @estrategia, @direccion, @timeframe_entrada, @timeframe_sesgo,
        @fecha_hora, @fecha_hora_cierre, @duracion_minutos,
        @precio_entrada, @precio_stop, @precio_target, @precio_salida,
        @ratio_rb, @apalancamiento, @margen_usdt, @monto_usdt, @riesgo_usdt, @comisiones,
        @resultado, @pnl_usdt, @pnl_percent, @resultado_r,
        @mfe_precio, @mae_precio, @mfe_r, @mae_r, @motivo_cierre,
        @score_confluencia, @alerta, @semaforos_verdes, @direccion_semaforo, @estado_semaforos,
        @adx_valor, @rsi_valor, @ema12_valor, @ema21_valor, @sma200_valor, @sesgo_superior,
        @cierre_confirmado_ema12, @entro_contra_semaforo, @respeto_reglas, @calidad_setup,
        @fundamental_veto, @notas_entrada, @notas_salida, @captura_path, @analisis_claude_id
      )
    `)

    for (const row of rows) {
      insert.run(mapearTradeViejo(row, cols))
    }

    db.exec('DROP TABLE trades')
    db.exec('ALTER TABLE trades_v2 RENAME TO trades')
    crearTablasAuxiliares()
  })

  migrar()
  console.log(`[DB] Trades migrados: ${rows.length}`)
}

function valor(row, cols, nombre) {
  if (!cols.has(nombre)) return null
  return row[nombre] ?? null
}

function mapearTradeViejo(row, cols) {
  const estado = valor(row, cols, 'estado_semaforos') || JSON.stringify({
    sesgo_ema200: valor(row, cols, 'sesgo_ema200'),
    cruce_12_21: valor(row, cols, 'cruce_12_21'),
    dmi_confirma: valor(row, cols, 'dmi_confirma'),
    rsi_en_extremo: valor(row, cols, 'rsi_en_extremo'),
  })

  const semaforos = valor(row, cols, 'semaforos_verdes')
  const filtrosVerdes = valor(row, cols, 'filtros_verdes')

  return {
    id: row.id,
    sesion_id: valor(row, cols, 'sesion_id'),
    modo: row.modo || 'demo',
    estrategia: valor(row, cols, 'estrategia'),
    direccion: valor(row, cols, 'direccion'),
    timeframe_entrada: valor(row, cols, 'timeframe_entrada'),
    timeframe_sesgo: valor(row, cols, 'timeframe_sesgo'),
    fecha_hora: row.fecha_hora || new Date().toISOString(),
    fecha_hora_cierre: valor(row, cols, 'fecha_hora_cierre'),
    duracion_minutos: valor(row, cols, 'duracion_minutos'),
    precio_entrada: valor(row, cols, 'precio_entrada'),
    precio_stop: valor(row, cols, 'precio_stop') ?? valor(row, cols, 'stop_loss'),
    precio_target: valor(row, cols, 'precio_target') ?? valor(row, cols, 'take_profit'),
    precio_salida: valor(row, cols, 'precio_salida'),
    ratio_rb: valor(row, cols, 'ratio_rb'),
    apalancamiento: valor(row, cols, 'apalancamiento'),
    margen_usdt: valor(row, cols, 'margen_usdt'),
    monto_usdt: valor(row, cols, 'monto_usdt'),
    riesgo_usdt: valor(row, cols, 'riesgo_usdt'),
    comisiones: valor(row, cols, 'comisiones'),
    resultado: row.resultado || 'abierta',
    pnl_usdt: valor(row, cols, 'pnl_usdt'),
    pnl_percent: valor(row, cols, 'pnl_percent'),
    resultado_r: valor(row, cols, 'resultado_r'),
    mfe_precio: valor(row, cols, 'mfe_precio'),
    mae_precio: valor(row, cols, 'mae_precio'),
    mfe_r: valor(row, cols, 'mfe_r'),
    mae_r: valor(row, cols, 'mae_r'),
    motivo_cierre: valor(row, cols, 'motivo_cierre'),
    score_confluencia: valor(row, cols, 'score_confluencia'),
    alerta: valor(row, cols, 'alerta'),
    semaforos_verdes: semaforos ?? filtrosVerdes,
    direccion_semaforo: valor(row, cols, 'direccion_semaforo'),
    estado_semaforos: estado,
    adx_valor: valor(row, cols, 'adx_valor'),
    rsi_valor: valor(row, cols, 'rsi_valor'),
    ema12_valor: valor(row, cols, 'ema12_valor'),
    ema21_valor: valor(row, cols, 'ema21_valor'),
    sma200_valor: valor(row, cols, 'sma200_valor'),
    sesgo_superior: valor(row, cols, 'sesgo_superior') ?? valor(row, cols, 'sesgo_ema200'),
    cierre_confirmado_ema12: valor(row, cols, 'cierre_confirmado_ema12'),
    entro_contra_semaforo: valor(row, cols, 'entro_contra_semaforo') ?? 0,
    respeto_reglas: valor(row, cols, 'respeto_reglas'),
    calidad_setup: valor(row, cols, 'calidad_setup'),
    fundamental_veto: valor(row, cols, 'fundamental_veto') ?? 0,
    notas_entrada: valor(row, cols, 'notas_entrada') ?? valor(row, cols, 'notas'),
    notas_salida: valor(row, cols, 'notas_salida'),
    captura_path: valor(row, cols, 'captura_path'),
    analisis_claude_id: valor(row, cols, 'analisis_claude_id'),
  }
}

function asegurarPesos() {
  const rows = db.prepare('SELECT filtro, peso FROM config_pesos').all()
  const byKey = {}
  for (const row of rows) byKey[row.filtro] = row.peso

  const tieneClaveVieja = Object.keys(PESOS_VIEJOS).some((clave) => clave in byKey && PESOS_VIEJOS[clave] !== clave)
  const tieneClavesNuevas = FILTROS.every((filtro) => filtro in byKey)
  if (tieneClavesNuevas && !tieneClaveVieja) return

  const nuncaSeEditaron = rows.length > 0 && rows.every((row) => Math.abs(Number(row.peso) - 1) < 1e-9)
  const mapeados = {}
  for (const [filtro, peso] of Object.entries(byKey)) {
    const clave = PESOS_VIEJOS[filtro] || filtro
    if (FILTROS.includes(clave)) mapeados[clave] = Number(peso)
  }

  const reemplazar = db.transaction(() => {
    db.prepare('DELETE FROM config_pesos').run()
    const insert = db.prepare(
      'INSERT INTO config_pesos (filtro, peso, descripcion) VALUES (?, ?, ?)'
    )
    for (const filtro of FILTROS) {
      const peso = rows.length === 0 || nuncaSeEditaron || mapeados[filtro] == null
        ? PESOS_INICIALES[filtro]
        : mapeados[filtro]
      insert.run(filtro, peso, PESOS_DESCRIPCION[filtro])
    }
  })
  reemplazar()

  if (rows.length === 0) {
    console.log('[DB] Pesos iniciales cargados.')
  } else if (nuncaSeEditaron) {
    console.log('[DB] Pesos convertidos a las claves del semáforo (seguían todos en 1.0).')
  } else {
    console.log('[DB] Pesos convertidos conservando los valores editados.')
  }
}

function asegurarConfig() {
  const insert = db.prepare(
    'INSERT INTO config (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO NOTHING'
  )
  const sembrar = db.transaction(() => {
    for (const [clave, valor] of Object.entries(CONFIG_DEFAULTS)) {
      insert.run(clave, valor)
    }
  })
  sembrar()
}

function getDB() {
  if (!db) throw new Error('DB no inicializada. Llamá a initDB() primero.')
  return db
}

module.exports = {
  SCHEMA_VERSION,
  FILTROS,
  PESOS_INICIALES,
  CONFIG_DEFAULTS,
  TRADE_COLUMNS,
  initDB,
  getDB,
}
