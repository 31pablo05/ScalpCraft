// Horarios y sesiones de mercado para agrupar trades, señales y backtests.
//
// Todo se expresa en hora de Argentina (UTC-3 fijo, sin horario de verano).
// Las sesiones de Londres y Nueva York SÍ cambian con el horario de verano de
// cada país, por eso se calculan con su zona horaria real y no con horas fijas:
// la apertura de Wall Street es 11:30 ARG en invierno boreal y 10:30 en verano.

const ZONA_ARG = 'America/Argentina/Buenos_Aires'
const DIAS = ['dom', 'lun', 'mar', 'mie', 'jue', 'vie', 'sab']

const formateadores = {}
function partes(fecha, zona) {
  if (!formateadores[zona]) {
    formateadores[zona] = new Intl.DateTimeFormat('en-US', {
      timeZone: zona, hourCycle: 'h23', weekday: 'short', hour: '2-digit', minute: '2-digit',
    })
  }
  const out = {}
  for (const p of formateadores[zona].formatToParts(fecha)) out[p.type] = p.value
  const dia = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(out.weekday)
  return { hora: Number(out.hour), minuto: Number(out.minute), dia }
}

function aFecha(valor) {
  if (valor instanceof Date) return valor
  if (typeof valor === 'number') return new Date(valor < 1e12 ? valor * 1000 : valor) // seg o ms
  return new Date(valor)
}

function minutosLocales(fecha, zona) {
  const p = partes(fecha, zona)
  return p.hora * 60 + p.minuto
}

/**
 * Sesión de mercado de un instante. Orden de prioridad:
 *  - 'londres_ny': solapamiento Londres + Nueva York (la franja de más volumen)
 *  - 'nueva_york': horario de acciones de NY (09:30–16:00 hora de NY)
 *  - 'londres':    08:00–16:30 hora de Londres
 *  - 'asia':       09:00–15:00 hora de Tokio (00:00–06:00 UTC)
 *  - 'fuera':      el resto (cierre de NY hasta Asia, poco volumen)
 */
function sesionDe(valor) {
  const f = aFecha(valor)
  const ny = minutosLocales(f, 'America/New_York')
  const lon = minutosLocales(f, 'Europe/London')
  const tokio = minutosLocales(f, 'Asia/Tokyo')
  const enNY = ny >= 9 * 60 + 30 && ny < 16 * 60
  const enLon = lon >= 8 * 60 && lon < 16 * 60 + 30
  if (enNY && enLon) return 'londres_ny'
  if (enNY) return 'nueva_york'
  if (enLon) return 'londres'
  if (tokio >= 9 * 60 && tokio < 15 * 60) return 'asia'
  return 'fuera'
}

/** Hora (0–23), día de la semana y sesión, todo en hora argentina. */
function contextoHorario(valor) {
  const f = aFecha(valor)
  const p = partes(f, ZONA_ARG)
  return {
    hora_arg: p.hora,
    dia_semana: DIAS[p.dia],
    fin_de_semana: p.dia === 0 || p.dia === 6 ? 1 : 0,
    sesion: sesionDe(f),
  }
}

/** Bloque de 2 horas en ARG ("08-10"): con pocos datos, 24 grupos son puro ruido. */
function bloqueHorario(hora) {
  const desde = Math.floor(hora / 2) * 2
  return `${String(desde).padStart(2, '0')}-${String(desde + 2).padStart(2, '0')}`
}

const ETIQUETAS_SESION = {
  asia: 'Asia',
  londres: 'Londres',
  londres_ny: 'Londres + NY',
  nueva_york: 'Nueva York',
  fuera: 'Fuera de sesión',
}

module.exports = { sesionDe, contextoHorario, bloqueHorario, ETIQUETAS_SESION, DIAS, ZONA_ARG }
