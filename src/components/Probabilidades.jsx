import { useState, useEffect } from 'react'

// Panel "Horarios y probabilidades": junta las tres fuentes de datos para saber
// cuándo y en qué condiciones el semáforo funciona.
//  1. Backtest: meses de historia de Bybit simulados (muestra grande, simulada)
//  2. Señales: cada HOT/WARM real registrado solo y resuelto con las velas (forward test)
//  3. Diario: tus trades reales (la verdad final, pero muestra chica)

const SESIONES = {
  asia: 'Asia',
  londres: 'Londres',
  londres_ny: 'Londres + NY',
  nueva_york: 'Nueva York',
  fuera: 'Fuera de sesión',
}
const DIAS = { lun: 'Lunes', mar: 'Martes', mie: 'Miércoles', jue: 'Jueves', vie: 'Viernes', sab: 'Sábado', dom: 'Domingo' }
const FRANJAS = ['00-02', '02-04', '04-06', '06-08', '08-10', '10-12', '12-14', '14-16', '16-18', '18-20', '20-22', '22-24']

const fmtR = (n) => (n == null ? '—' : `${n > 0 ? '+' : ''}${n.toFixed(2)}R`)
const colorR = (n) => (n == null ? 'text-slate-500' : n > 0 ? 'text-emerald-400' : 'text-red-400')

function TablaGrupos({ titulo, grupos, etiquetas = {}, minN = 30 }) {
  const filas = Object.entries(grupos || {})
  if (!filas.length) return null
  return (
    <div className="bg-slate-900 rounded border border-slate-800 p-2 text-xs">
      <div className="text-[11px] uppercase tracking-wider text-slate-500 mb-1">{titulo}</div>
      {filas.map(([k, v]) => (
        <div key={k} className={`flex justify-between py-0.5 font-mono ${v.n < minN ? 'opacity-50' : ''}`}>
          <span className="text-slate-400 font-sans">
            {etiquetas[k] || k}
            {v.confiable && <span className="ml-1 text-emerald-400" title="30+ operaciones y t > 2">✓</span>}
          </span>
          <span className="text-slate-300">
            n={v.n} · {v.winrate?.toFixed(0) ?? '—'}% · <span className={colorR(v.expectativaR)}>{fmtR(v.expectativaR)}</span>
          </span>
        </div>
      ))}
    </div>
  )
}

// Mapa de calor de las 12 franjas de 2 horas (hora argentina)
function MapaFranjas({ grupos, minN = 30 }) {
  if (!grupos || !Object.keys(grupos).length) return null
  return (
    <div>
      <div className="grid grid-cols-6 lg:grid-cols-12 gap-1">
        {FRANJAS.map((f) => {
          const v = grupos[f]
          const pocos = !v || v.n < minN
          const exp = v?.expectativaR
          const fondo = pocos
            ? 'bg-slate-800/60 border-slate-800'
            : exp > 0.15 ? 'bg-emerald-500/30 border-emerald-500/60'
            : exp > 0 ? 'bg-emerald-500/10 border-emerald-500/30'
            : exp > -0.15 ? 'bg-red-500/10 border-red-500/30'
            : 'bg-red-500/30 border-red-500/60'
          return (
            <div key={f} className={`rounded border p-1.5 text-center ${fondo}`} title={v ? `n=${v.n} · winrate ${v.winrate}% · PF ${v.profitFactor ?? '—'}` : 'sin datos'}>
              <div className="text-[10px] text-slate-400">{f}h</div>
              <div className={`text-xs font-bold font-mono ${pocos ? 'text-slate-500' : colorR(exp)}`}>{v ? fmtR(exp) : '—'}</div>
              <div className="text-[10px] text-slate-500">n={v?.n ?? 0}</div>
            </div>
          )
        })}
      </div>
      <p className="text-[11px] text-slate-500 mt-1">Hora argentina. Gris = menos de {minN} operaciones (todavía es ruido).</p>
    </div>
  )
}

function Resumen({ g }) {
  if (!g?.n) return null
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      <span className="text-slate-400">Operaciones: <b className="text-slate-200">{g.n}</b></span>
      <span className="text-slate-400">Winrate: <b className="text-slate-200">{g.winrate}%</b> <span className="text-slate-500">({g.winrateIC95?.[0]}–{g.winrateIC95?.[1]}%)</span></span>
      <span className="text-slate-400">Expectativa: <b className={colorR(g.expectativaR)}>{fmtR(g.expectativaR)}</b></span>
      <span className="text-slate-400">Profit factor: <b className="text-slate-200">{g.profitFactor ?? '—'}</b></span>
      {g.confiable && <span className="text-emerald-400">✓ difícil que sea suerte</span>}
    </div>
  )
}

function Bloque({ titulo, subtitulo, children }) {
  return (
    <div className="bg-slate-900/60 rounded-lg border border-slate-700 p-4 space-y-3">
      <div>
        <h3 className="text-sm font-semibold text-slate-200">{titulo}</h3>
        {subtitulo && <p className="text-xs text-slate-500">{subtitulo}</p>}
      </div>
      {children}
    </div>
  )
}

export default function Probabilidades({ visible, edge }) {
  const [backtest, setBacktest] = useState(null)
  const [senales, setSenales] = useState(null)
  const [dias, setDias] = useState(90)
  const [modoStop, setModoStop] = useState('ema12')
  const [corriendo, setCorriendo] = useState(false)
  const [progreso, setProgreso] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => {
    if (!visible) return
    window.electronAPI.getUltimoBacktest?.().then((b) => b && !b.error && setBacktest(b))
    window.electronAPI.getSenalesStats?.().then((s) => s && !s.error && setSenales(s))
  }, [visible])

  useEffect(() => window.electronAPI.onBacktestProgress?.((_e, p) => setProgreso(p)), [])

  const correr = async () => {
    setCorriendo(true)
    setError(null)
    setProgreso({ etapa: 'arrancando', hecho: 0, total: 1 })
    try {
      const r = await window.electronAPI.runBacktest({ dias, modoStop })
      if (!r?.ok) throw new Error(r?.error || 'El backtest falló')
      setBacktest(r)
    } catch (err) {
      setError(err.message)
    } finally {
      setCorriendo(false)
      setProgreso(null)
    }
  }

  if (!visible) return null
  const b = backtest?.resumen
  const pct = progreso ? Math.round((progreso.hecho / Math.max(progreso.total, 1)) * 100) : 0

  return (
    <div className="space-y-4">
      {/* 1. Backtest */}
      <Bloque
        titulo="Backtest sobre el historial de Bybit"
        subtitulo="Re-evalúa el semáforo vela por vela en meses de historia y simula cada señal (entrada, stop en EMA 12, target 2:1, comisiones). Muestra grande pero simulada: sirve para elegir horarios, no para prometer resultados."
      >
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <select value={dias} onChange={(e) => setDias(Number(e.target.value))} disabled={corriendo}
            className="bg-slate-800 border border-slate-700 rounded px-2 py-1 text-slate-200">
            {[30, 60, 90, 180, 365].map((d) => <option key={d} value={d}>{d} días</option>)}
          </select>
          <select value={modoStop} onChange={(e) => setModoStop(e.target.value)} disabled={corriendo}
            className="bg-slate-800 border border-slate-700 rounded px-2 py-1 text-slate-200">
            <option value="ema12">Stop en EMA 12</option>
            <option value="vela">Stop en extremo de la vela</option>
          </select>
          <button onClick={correr} disabled={corriendo}
            className="px-3 py-1 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-medium">
            {corriendo ? 'Corriendo…' : 'Correr backtest'}
          </button>
          {backtest?.creado && !corriendo && (
            <span className="text-xs text-slate-500">
              Último: {new Date(backtest.creado).toLocaleString('es-AR')} · {backtest.dias} días · stop {backtest.opciones?.modoStop}
            </span>
          )}
        </div>
        {corriendo && progreso && (
          <div>
            <div className="h-1.5 bg-slate-800 rounded-full overflow-hidden">
              <div className="h-full bg-emerald-500 transition-all" style={{ width: `${pct}%` }} />
            </div>
            <p className="text-xs text-slate-500 mt-1">{progreso.etapa} · {pct}% (la primera vez descarga el historial, después usa la caché)</p>
          </div>
        )}
        {error && <p className="text-xs text-red-400">{error}</p>}

        {b?.general?.n > 0 && (
          <>
            <Resumen g={b.general} />
            <MapaFranjas grupos={b.porBloque} />
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-2">
              <TablaGrupos titulo="Por sesión" grupos={b.porSesion} etiquetas={SESIONES} />
              <TablaGrupos titulo="Por alerta" grupos={b.porAlerta} />
              <TablaGrupos titulo="Por día" grupos={b.porDia} etiquetas={DIAS} />
              <TablaGrupos titulo="Por fuerza de tendencia (ADX)" grupos={b.porADX} />
              <TablaGrupos titulo="Por volatilidad (ATR 5m)" grupos={b.porATR} />
              <TablaGrupos titulo="Por dirección" grupos={b.porDireccion} />
            </div>
            <p className="text-xs text-slate-400">
              Salidas: {b.porMotivo?.target} target · {b.porMotivo?.stop} stop · {b.porMotivo?.tiempo} por tiempo.
              La comisión se come en promedio <b className="text-amber-400">{b.comisionPromedioR}R</b> por operación.
            </p>
            <ul className="text-[11px] text-slate-500 list-disc pl-4">
              {b.notas?.map((n) => <li key={n}>{n}</li>)}
            </ul>
          </>
        )}
        {b && !b.general?.n && <p className="text-sm text-slate-400">El backtest no encontró señales en ese período.</p>}
      </Bloque>

      {/* 2. Señales registradas solas */}
      <Bloque
        titulo="Señales en vivo (forward test)"
        subtitulo="Cada HOT/WARM que da el semáforo con la app abierta se guarda y se resuelve solo con las velas siguientes, lo hayas operado o no. Es la prueba más honesta del semáforo."
      >
        {senales?.general?.n > 0 ? (
          <>
            <Resumen g={senales.general} />
            <MapaFranjas grupos={senales.porBloque} minN={20} />
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-2">
              <TablaGrupos titulo="Por sesión" grupos={senales.porSesion} etiquetas={SESIONES} minN={20} />
              <TablaGrupos titulo="Por alerta" grupos={senales.porAlerta} minN={20} />
              <TablaGrupos titulo="Operadas vs no operadas" grupos={senales.operadas} etiquetas={{ operada: 'Las que operaste', no_operada: 'Las que dejaste pasar' }} minN={20} />
              <TablaGrupos titulo="Por funding" grupos={senales.porFunding} etiquetas={{ funding_alto: 'Funding alto', funding_normal: 'Funding normal', funding_negativo: 'Funding negativo' }} minN={20} />
              <TablaGrupos titulo="Con / sin veto" grupos={senales.porVeto} etiquetas={{ con_veto: 'Con veto', sin_veto: 'Sin veto' }} minN={20} />
              <TablaGrupos titulo="Por día" grupos={senales.porDia} etiquetas={DIAS} minN={20} />
            </div>
          </>
        ) : (
          <p className="text-sm text-slate-400">
            Todavía no hay señales resueltas. Dejá la app abierta en tus horarios de trading: cada HOT/WARM se registra solo.
            {senales?.conteo?.pendiente ? ` Hay ${senales.conteo.pendiente} pendiente(s) de resolver.` : ''}
          </p>
        )}
      </Bloque>

      {/* 3. Diario real por horario */}
      {edge?.n > 0 && (
        <Bloque titulo="Tus trades reales por horario" subtitulo="Lo que de verdad pasó con tu operativa. Muestra chica: tomalo como confirmación de lo que dicen el backtest y las señales.">
          <MapaFranjas grupos={edge.porBloque} minN={10} />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
            <TablaGrupos titulo="Por sesión" grupos={edge.porSesion} etiquetas={SESIONES} minN={10} />
            <TablaGrupos titulo="Por día" grupos={edge.porDia} etiquetas={DIAS} minN={10} />
          </div>
          {edge.perdedorasQueFueronAFavor && (
            <p className="text-xs text-slate-400">
              De {edge.perdedorasQueFueronAFavor.n} perdedoras con datos, {edge.perdedorasQueFueronAFavor.llegaron1R} llegaron a ir +1R a favor antes de tocar el stop.
              {edge.perdedorasQueFueronAFavor.llegaron1R / edge.perdedorasQueFueronAFavor.n > 0.3 && ' Conviene probar mover el stop a breakeven al llegar a +1R.'}
            </p>
          )}
        </Bloque>
      )}
    </div>
  )
}
