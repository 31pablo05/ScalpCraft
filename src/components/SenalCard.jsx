import { useState, useEffect } from 'react'

// Tarjeta principal: lo que la app te dice que hagas AHORA, en una palabra y con precios.
// Va arriba de todo en la columna derecha.

const fmt = (n, d = 1) => (n == null ? '—' : Number(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }))

const ESTILOS = {
  ENTRAR: 'bg-emerald-500/15 border-emerald-500 text-emerald-300',
  SALIR: 'bg-red-500/20 border-red-500 text-red-300 animate-pulse',
  EN_OPERACION: 'bg-sky-500/10 border-sky-500/60 text-sky-300',
  NO_OPERAR: 'bg-slate-800 border-slate-600 text-slate-300',
  ESPERAR: 'bg-slate-900 border-slate-700 text-slate-300',
}

function titulo(a) {
  const lado = a.direccion === 'short' ? 'SHORT ↓' : 'LONG ↑'
  switch (a.accion) {
    case 'ENTRAR': return `ENTRAR ${lado}`
    case 'SALIR': return a.motivo === 'target' ? 'SALIR · TAKE PROFIT ✓' : a.motivo === 'stop' ? 'SALIR · STOP' : 'SALIR · TIEMPO'
    case 'EN_OPERACION': return `EN OPERACIÓN ${lado}`
    case 'NO_OPERAR': return 'NO OPERAR HOY'
    default: return 'ESPERAR'
  }
}

function Fila({ label, valor, color = 'text-slate-200' }) {
  return (
    <div className="flex justify-between text-sm">
      <span className="text-slate-400">{label}</span>
      <span className={`font-mono font-semibold ${color}`}>{valor}</span>
    </div>
  )
}

function Dia({ dia }) {
  if (!dia) return null
  const pct = Math.round((dia.progresoMeta || 0) * 100)
  return (
    <div className="mt-2 pt-2 border-t border-slate-700/60">
      <div className="flex justify-between text-xs text-slate-400">
        <span>Hoy: <b className={dia.pnlHoyUSDT >= 0 ? 'text-emerald-400' : 'text-red-400'}>{dia.pnlHoyUSDT >= 0 ? '+' : ''}{fmt(dia.pnlHoyUSDT, 2)} USDT</b> · {dia.tradesHoy} trades</span>
        <span>Meta {fmt(dia.metaDiariaUSDT, 0)} USDT</span>
      </div>
      <div className="h-1.5 bg-slate-800 rounded-full overflow-hidden mt-1">
        <div className="h-full bg-emerald-500" style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

export default function SenalCard({ asistente: a, onUsarPlan, onConfigurar }) {
  const [verFaltan, setVerFaltan] = useState(false)
  const [, forzar] = useState(0)

  // Refrescar el contador de validez cada 15 s
  useEffect(() => {
    const t = setInterval(() => forzar((x) => x + 1), 15000)
    return () => clearInterval(t)
  }, [])

  if (!a) {
    return <div className="rounded-lg border border-slate-800 p-3 text-sm text-slate-500">Cargando asistente…</div>
  }

  const minValida = a.validaHasta ? Math.max(0, Math.round((a.validaHasta - Date.now()) / 60000)) : null

  return (
    <div className={`rounded-lg border-2 p-3 ${ESTILOS[a.accion] || ESTILOS.ESPERAR}`}>
      <div className="flex items-center justify-between">
        <div className="text-lg font-bold tracking-wide">{titulo(a)}</div>
        <button onClick={onConfigurar} className="text-xs text-slate-400 hover:text-slate-200" title="Configurar riesgo y meta diaria">⚙ Riesgo</button>
      </div>
      <p className="text-sm mt-1 text-slate-200">{a.mensaje}</p>

      {a.accion === 'ENTRAR' && (
        <div className="mt-2 space-y-1">
          <Fila label="Entrada (aprox.)" valor={fmt(a.entrada)} color="text-sky-300" />
          <Fila label={`Stop (−${fmt(a.stopPct, 2)}%)`} valor={fmt(a.stop)} color="text-red-400" />
          <Fila label="Take profit (2:1)" valor={fmt(a.target)} color="text-emerald-400" />
          {a.tamano && (
            <>
              <div className="border-t border-slate-700/60 my-1" />
              <Fila label="Cantidad" valor={`${a.tamano.cantidadBTC} BTC`} />
              <Fila label={`Margen a ${a.riesgo?.apalancamiento}x`} valor={`${fmt(a.tamano.margenUSDT, 2)} USDT`} />
              <Fila label="Si toca el stop" valor={`−${fmt(a.perdidaSiStopUSDT, 2)} USDT`} color="text-red-400" />
              <Fila label="Si toca el TP (neto)" valor={`+${fmt(a.gananciaSiTargetUSDT, 2)} USDT`} color="text-emerald-400" />
              {!a.tamano.margenSuficiente && <p className="text-xs text-amber-400">El margen supera tu capital configurado.</p>}
            </>
          )}
          {minValida != null && <p className="text-[11px] text-slate-400">Vale hasta el cierre de la próxima vela (~{minValida} min). Si el precio se fue lejos de la entrada, dejala pasar.</p>}
          <button onClick={() => onUsarPlan?.(a)} className="w-full mt-1 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold">
            Cargar este plan en el registro
          </button>
        </div>
      )}

      {(a.accion === 'EN_OPERACION' || a.accion === 'SALIR') && (
        <div className="mt-2 space-y-1">
          <Fila label="Va" valor={a.rActual == null ? '—' : `${a.rActual > 0 ? '+' : ''}${fmt(a.rActual, 2)}R`} color={a.rActual >= 0 ? 'text-emerald-400' : 'text-red-400'} />
          <Fila label="Precio" valor={fmt(a.precio)} />
          <Fila label={`Stop (a ${fmt(a.distanciaStopPct, 2)}%)`} valor={fmt(a.stop)} color="text-red-400" />
          <Fila label={`Take profit (a ${fmt(a.distanciaTargetPct, 2)}%)`} valor={fmt(a.target)} color="text-emerald-400" />
          <Fila label="Tiempo" valor={`${a.minutosAbierto} min · quedan ${a.minutosRestantes}`} />
          {a.accion === 'SALIR' && <p className="text-xs text-red-300">Cerrá en Bybit y después tocá “Cerrar trade” en el registro de abajo.</p>}
        </div>
      )}

      {(a.accion === 'ESPERAR' || a.accion === 'NO_OPERAR') && a.faltan?.length > 0 && (
        <div className="mt-2">
          <button onClick={() => setVerFaltan((v) => !v)} className="text-xs text-slate-400 hover:text-slate-200">
            {verFaltan ? '▾' : '▸'} Qué falta ({a.faltan.length} filtros sin verde)
          </button>
          {verFaltan && (
            <ul className="mt-1 space-y-0.5">
              {a.faltan.map((f) => (
                <li key={f.filtro} className="text-xs flex justify-between">
                  <span className="text-slate-400">{f.filtro}</span>
                  <span className={f.estado === 'amarillo' ? 'text-amber-400' : f.estado === 'rojo' ? 'text-red-400' : 'text-slate-500'}>{f.detalle}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <Dia dia={a.dia} />
    </div>
  )
}
