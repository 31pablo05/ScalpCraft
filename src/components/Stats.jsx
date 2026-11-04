import { useState, useEffect } from 'react'

const FILTROS_PESO = [
  ['sesgo', 'Sesgo'],
  ['cruce', 'Cruce 12/21'],
  ['dmi', 'DMI / ADX'],
  ['rsi', 'RSI'],
  ['cierre', 'Cierre EMA 12'],
  ['estructura', 'Estructura S/R'],
]

const MOTIVOS = {
  target: 'Target',
  stop: 'Stop',
  manual_senal_invalidada: 'Señal invalidada',
  manual_miedo: 'Miedo',
  manual_codicia: 'Codicia',
  breakeven_movido: 'Breakeven movido',
  otro: 'Otro',
}

function Card({ children }) {
  return (
    <div className="bg-slate-900 rounded-lg border border-slate-800 p-4">
      {children}
    </div>
  )
}

function tituloAlerta(alerta) {
  if (!alerta) return 'Sin alerta'
  return alerta
}

export default function Stats({ visible }) {
  const [modo, setModo] = useState('demo')
  const [stats, setStats] = useState(null)
  const [trades, setTrades] = useState([])
  const [pesos, setPesos] = useState({})
  const [scoreVivo, setScoreVivo] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [pesoMsg, setPesoMsg] = useState('')
  const [expandedTradeId, setExpandedTradeId] = useState(null)

  useEffect(() => {
    if (visible) loadData()
  }, [visible, modo])

  const loadData = async () => {
    setLoading(true)
    setError('')
    try {
      const [statsData, tradesData, pesosData, semaphore] = await Promise.all([
        window.electronAPI.getStats(modo),
        window.electronAPI.getTrades({ modo, limit: 50 }),
        window.electronAPI.getPesos(),
        window.electronAPI.getSemaphore(),
      ])

      if (statsData?.error) {
        setStats(null)
        setError(statsData.error)
      } else {
        setStats(statsData)
      }

      if (!Array.isArray(tradesData)) {
        setTrades([])
        setError(tradesData?.error || 'No se pudieron cargar los trades')
      } else {
        setTrades(tradesData)
      }

      if (Array.isArray(pesosData)) {
        const map = {}
        pesosData.forEach((row) => { map[row.filtro] = row.peso })
        setPesos(map)
      } else if (pesosData?.error) {
        setError(pesosData.error)
      }

      if (semaphore && !semaphore.error) setScoreVivo(semaphore.score)
    } catch (err) {
      console.error('[Stats] Error cargando datos:', err)
      setError(err.message || 'No se pudieron cargar las estadísticas')
    } finally {
      setLoading(false)
    }
  }

  const guardarPeso = async (filtro, valor) => {
    const peso = Number(valor)
    if (!Number.isFinite(peso) || peso < 0) {
      setPesoMsg('El peso tiene que ser un número mayor o igual a 0')
      return
    }
    try {
      const result = await window.electronAPI.updatePeso(filtro, peso)
      if (!result?.ok) {
        setPesoMsg(result?.error || 'No se pudo guardar el peso')
        return
      }
      setPesos((prev) => ({ ...prev, [filtro]: peso }))
      if (result.semaphore?.score != null) setScoreVivo(result.semaphore.score)
      setPesoMsg('Peso guardado. El semáforo ya usa el valor nuevo.')
    } catch (err) {
      console.error('[Stats] Error guardando peso:', err)
      setPesoMsg(err.message || 'No se pudo guardar el peso')
    }
  }

  if (!visible) return null

  const profitFactor = stats?.profitFactor
  const textoProfit = profitFactor == null
    ? (stats?.ganadas > 0 && stats?.perdidas === 0 ? '∞' : '—')
    : profitFactor.toFixed(2)

  return (
    <div className="h-full overflow-y-auto bg-slate-950 p-4">
      <div className="max-w-6xl mx-auto space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex gap-2">
            <button
              onClick={() => setModo('demo')}
              className={`px-4 py-1.5 rounded text-sm font-medium transition-colors ${
                modo === 'demo' ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-400 hover:bg-slate-700'
              }`}
            >
              Demo
            </button>
            <button
              onClick={() => setModo('real')}
              className={`px-4 py-1.5 rounded text-sm font-medium transition-colors ${
                modo === 'real' ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-400 hover:bg-slate-700'
              }`}
            >
              Real
            </button>
          </div>
          <button
            onClick={loadData}
            disabled={loading}
            className="flex items-center gap-1 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded text-sm transition-colors disabled:opacity-50"
          >
            <span className={loading ? 'animate-spin' : ''}>↻</span>
            Actualizar
          </button>
        </div>

        {error && (
          <div className="text-sm text-red-400 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2">
            {error}
          </div>
        )}

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Card>
            <div className={`text-3xl font-bold mb-1 ${
              stats?.winrate > 60 ? 'text-emerald-400' : stats?.winrate >= 50 ? 'text-amber-400' : 'text-red-400'
            }`}>
              {stats?.winrate?.toFixed(1) || '0.0'}%
            </div>
            <div className="text-xs text-slate-500">Winrate de cerradas ({modo})</div>
          </Card>
          <Card>
            <div className={`text-3xl font-bold mb-1 ${stats?.pnlTotal >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
              {stats?.pnlTotal >= 0 ? '+' : ''}{stats?.pnlTotal?.toFixed(2) || '0.00'}
            </div>
            <div className="text-xs text-slate-500">PnL acumulado (USDT)</div>
          </Card>
          <Card>
            <div className="text-3xl font-bold mb-1 text-slate-300">{stats?.cerradas || 0}</div>
            <div className="text-xs text-slate-500 mb-1">Cerradas de {stats?.total || 0}</div>
            <div className="text-xs text-slate-600">
              {stats?.ganadas || 0} ganadas · {stats?.perdidas || 0} perdidas · {stats?.breakeven || 0} BE
            </div>
          </Card>
          <Card>
            <div className="flex items-baseline gap-2 mb-1">
              <span className="text-lg font-bold text-emerald-400">{stats?.avgScoreGanadas?.toFixed(1) || '0.0'}</span>
              <span className="text-xs text-slate-600">vs</span>
              <span className="text-lg font-bold text-red-400">{stats?.avgScorePerdidas?.toFixed(1) || '0.0'}</span>
            </div>
            <div className="text-xs text-slate-500">Score al entrar</div>
          </Card>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Card>
            <div className={`text-3xl font-bold mb-1 ${stats?.expectativaR >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
              {stats?.expectativaR >= 0 ? '+' : ''}{stats?.expectativaR?.toFixed(2) || '0.00'}R
            </div>
            <div className="text-xs text-slate-500">Expectativa por trade</div>
          </Card>
          <Card>
            <div className="text-3xl font-bold mb-1 text-slate-200">{textoProfit}</div>
            <div className="text-xs text-slate-500">Profit factor</div>
          </Card>
          <Card>
            <div className="text-3xl font-bold mb-1 text-red-400">{stats?.rachaMaxPerdidas || 0}</div>
            <div className="text-xs text-slate-500">Racha máxima de pérdidas</div>
          </Card>
          <Card>
            <div className="text-3xl font-bold mb-1 text-emerald-400">
              {stats?.senalesHot?.efectividad?.toFixed(1) || '0.0'}%
            </div>
            <div className="text-xs text-slate-500">
              Señales HOT a +2R ({stats?.senalesHot?.aFavor || 0}/{stats?.senalesHot?.total || 0})
            </div>
          </Card>
        </div>

        <div className="bg-slate-900 rounded-lg border-2 border-amber-500/30 p-4">
          <h3 className="text-sm font-bold text-amber-400 mb-3">⭐ Impacto del cierre confirmado (EMA 12)</h3>
          <div className="grid grid-cols-2 gap-4">
            <div className="text-center p-3 bg-emerald-500/10 rounded-lg">
              <div className="text-2xl font-bold text-emerald-400">{stats?.cierreConfirmadoWinrate?.toFixed(1) || '0.0'}%</div>
              <div className="text-xs text-slate-400 mt-1">Con cierre</div>
            </div>
            <div className="text-center p-3 bg-slate-800 rounded-lg">
              <div className="text-2xl font-bold text-slate-400">{stats?.sinCierreWinrate?.toFixed(1) || '0.0'}%</div>
              <div className="text-xs text-slate-400 mt-1">Sin cierre</div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <Card>
            <h3 className="text-xs uppercase tracking-wider text-slate-400 mb-3">A favor vs contra el semáforo</h3>
            <div className="grid grid-cols-2 gap-3 text-center">
              <div className="p-3 bg-emerald-500/10 rounded-lg">
                <div className="text-2xl font-bold text-emerald-400">{stats?.winrateAFavor?.winrate?.toFixed(1) || '0.0'}%</div>
                <div className="text-xs text-slate-400 mt-1">A favor ({stats?.winrateAFavor?.total || 0})</div>
              </div>
              <div className="p-3 bg-red-500/10 rounded-lg">
                <div className="text-2xl font-bold text-red-400">{stats?.winrateEnContra?.winrate?.toFixed(1) || '0.0'}%</div>
                <div className="text-xs text-slate-400 mt-1">En contra ({stats?.winrateEnContra?.total || 0})</div>
              </div>
            </div>
          </Card>
          <Card>
            <h3 className="text-xs uppercase tracking-wider text-slate-400 mb-3">MFE y MAE promedio (en R)</h3>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-slate-500">
                  <th className="text-left font-medium pb-2">Resultado</th>
                  <th className="text-right font-medium pb-2">MFE</th>
                  <th className="text-right font-medium pb-2">MAE</th>
                </tr>
              </thead>
              <tbody className="font-mono">
                <tr>
                  <td className="text-emerald-400 py-1">Ganadas</td>
                  <td className="text-right text-slate-200">{stats?.mfePromedioGanadas?.toFixed(2) || '0.00'}</td>
                  <td className="text-right text-slate-200">{stats?.maePromedioGanadas?.toFixed(2) || '0.00'}</td>
                </tr>
                <tr>
                  <td className="text-red-400 py-1">Perdidas</td>
                  <td className="text-right text-slate-200">{stats?.mfePromedioPerdidas?.toFixed(2) || '0.00'}</td>
                  <td className="text-right text-slate-200">{stats?.maePromedioPerdidas?.toFixed(2) || '0.00'}</td>
                </tr>
              </tbody>
            </table>
          </Card>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
          <Card>
            <h3 className="text-xs uppercase tracking-wider text-slate-400 mb-3">Winrate por calidad</h3>
            {(stats?.winratePorCalidad || []).length === 0 ? (
              <p className="text-xs text-slate-500">Sin trades cerrados.</p>
            ) : (
              <table className="w-full text-sm">
                <tbody>
                  {stats.winratePorCalidad.map((row) => (
                    <tr key={row.calidad ?? 'sin'} className="border-b border-slate-800/80">
                      <td className="py-1.5 text-slate-300">{row.calidad ? `${row.calidad}/5` : 'Sin marcar'}</td>
                      <td className="py-1.5 text-right font-mono text-emerald-400">{row.winrate.toFixed(0)}%</td>
                      <td className="py-1.5 text-right text-xs text-slate-500">{row.total}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          <Card>
            <h3 className="text-xs uppercase tracking-wider text-slate-400 mb-3">Winrate por alerta</h3>
            {(stats?.winratePorAlerta || []).length === 0 ? (
              <p className="text-xs text-slate-500">Sin trades cerrados.</p>
            ) : (
              <table className="w-full text-sm">
                <tbody>
                  {stats.winratePorAlerta.map((row) => (
                    <tr key={row.alerta ?? 'sin'} className="border-b border-slate-800/80">
                      <td className="py-1.5 text-slate-300">{tituloAlerta(row.alerta)}</td>
                      <td className="py-1.5 text-right font-mono text-emerald-400">{row.winrate.toFixed(0)}%</td>
                      <td className="py-1.5 text-right text-xs text-slate-500">{row.total}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
          <Card>
            <h3 className="text-xs uppercase tracking-wider text-slate-400 mb-3">Motivos de salida</h3>
            {(stats?.motivosSalida || []).length === 0 ? (
              <p className="text-xs text-slate-500">Todavía no hay motivos cargados.</p>
            ) : (
              <table className="w-full text-sm">
                <tbody>
                  {stats.motivosSalida.map((row) => (
                    <tr key={row.motivo} className="border-b border-slate-800/80">
                      <td className="py-1.5 text-slate-300">{MOTIVOS[row.motivo] || row.motivo}</td>
                      <td className="py-1.5 text-right font-mono text-slate-200">{row.total}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>

        <Card>
          <h3 className="text-xs uppercase tracking-wider text-slate-400 mb-3">
            Rendimiento por hora (Argentina)
          </h3>
          {(stats?.winratePorHora || []).length === 0 ? (
            <p className="text-sm text-slate-500">Todavía no hay trades cerrados para armar las franjas.</p>
          ) : (
            <div className="grid grid-cols-6 md:grid-cols-12 gap-2">
              {stats.winratePorHora.map((data) => (
                <div
                  key={data.hora}
                  className={`p-2 rounded text-center ${
                    data.winrate >= 60 ? 'bg-emerald-500/20 border border-emerald-500/50'
                      : data.winrate >= 50 ? 'bg-amber-500/15 border border-amber-500/40'
                      : 'bg-red-500/15 border border-red-500/40'
                  }`}
                >
                  <div className="text-xs text-slate-400 mb-1">{String(data.hora).padStart(2, '0')}h</div>
                  <div className="text-sm font-bold text-slate-200">{data.winrate.toFixed(0)}%</div>
                  <div className="text-xs text-slate-500">{data.total}</div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card>
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-xs uppercase tracking-wider text-slate-400">Pesos del semáforo</h3>
            {scoreVivo != null && (
              <span className="text-xs font-mono text-emerald-400">Score actual {Number(scoreVivo).toFixed(1)}%</span>
            )}
          </div>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            {FILTROS_PESO.map(([clave, nombre]) => (
              <label key={clave} className="block">
                <span className="text-xs text-slate-400">{nombre}</span>
                <input
                  type="number"
                  min="0"
                  step="0.1"
                  value={pesos[clave] ?? ''}
                  onChange={(e) => setPesos((prev) => ({ ...prev, [clave]: e.target.value }))}
                  onBlur={(e) => guardarPeso(clave, e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur()
                  }}
                  className="mt-1 w-full px-2 py-1.5 bg-slate-800 border border-slate-700 rounded text-sm font-mono text-white focus:outline-none focus:border-emerald-500"
                />
              </label>
            ))}
          </div>
          {pesoMsg && (
            <p className={`text-xs mt-3 ${pesoMsg.startsWith('Peso guardado') ? 'text-emerald-400' : 'text-red-400'}`}>
              {pesoMsg}
            </p>
          )}
        </Card>

        <div className="bg-slate-900 rounded-lg border border-slate-800 p-4">
          <h3 className="text-xs uppercase tracking-wider text-slate-400 mb-3">Historial de operaciones</h3>
          {trades.length === 0 ? (
            <div className="text-center py-8 text-slate-500 text-sm">No hay trades registrados en modo {modo}</div>
          ) : (
            <div className="space-y-1">
              {trades.slice(0, 20).map((trade) => (
                <div key={trade.id}>
                  <div
                    onClick={() => setExpandedTradeId(expandedTradeId === trade.id ? null : trade.id)}
                    className={`p-3 rounded cursor-pointer transition-colors ${
                      trade.resultado === 'abierta'
                        ? 'bg-amber-500/5 border-l-2 border-amber-500'
                        : trade.resultado === 'ganada'
                        ? 'bg-slate-800/50 hover:bg-slate-800 border-l-2 border-emerald-500'
                        : trade.resultado === 'perdida'
                        ? 'bg-slate-800/50 hover:bg-slate-800 border-l-2 border-red-500'
                        : 'bg-slate-800/50 hover:bg-slate-800 border-l-2 border-slate-600'
                    }`}
                  >
                    <div className="flex items-center justify-between text-sm gap-3">
                      <div className="flex items-center gap-3">
                        <span className="text-xs text-slate-500 font-mono">
                          {new Date(trade.fecha_hora).toLocaleString('es-AR', {
                            month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
                          })}
                        </span>
                        <span className={`text-xs font-bold ${trade.direccion === 'long' ? 'text-emerald-400' : 'text-red-400'}`}>
                          {trade.direccion?.toUpperCase()}
                        </span>
                        {trade.resultado === 'abierta' && (
                          <span className="text-xs bg-amber-500 text-black px-2 py-0.5 rounded">EN CURSO</span>
                        )}
                      </div>
                      <div className="flex items-center gap-3">
                        <span className={`text-sm font-mono font-bold ${
                          trade.pnl_usdt > 0 ? 'text-emerald-400' : trade.pnl_usdt < 0 ? 'text-red-400' : 'text-slate-400'
                        }`}>
                          {trade.pnl_usdt != null ? `${trade.pnl_usdt > 0 ? '+' : ''}${Number(trade.pnl_usdt).toFixed(2)}` : '—'}
                        </span>
                        <span className="text-xs text-slate-500">
                          {trade.resultado_r != null ? `${Number(trade.resultado_r).toFixed(2)}R` : `Score ${trade.score_confluencia?.toFixed?.(1) || '—'}`}
                        </span>
                      </div>
                    </div>
                  </div>
                  {expandedTradeId === trade.id && (
                    <div className="mt-1 p-3 bg-slate-800 rounded text-xs space-y-2">
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                        <div><span className="text-slate-500">Entrada:</span><span className="text-slate-300 ml-2 font-mono">${trade.precio_entrada?.toFixed(2)}</span></div>
                        <div><span className="text-slate-500">Stop:</span><span className="text-red-400 ml-2 font-mono">${trade.precio_stop?.toFixed(2)}</span></div>
                        <div><span className="text-slate-500">Target:</span><span className="text-emerald-400 ml-2 font-mono">${trade.precio_target?.toFixed(2)}</span></div>
                        <div><span className="text-slate-500">Salida:</span><span className="text-slate-300 ml-2 font-mono">{trade.precio_salida != null ? `$${trade.precio_salida.toFixed(2)}` : '—'}</span></div>
                      </div>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                        <div><span className="text-slate-500">Verdes:</span><span className="text-slate-300 ml-2">{trade.semaforos_verdes ?? 0}/6</span></div>
                        <div><span className="text-slate-500">Alerta:</span><span className="text-slate-300 ml-2">{trade.alerta || '—'}</span></div>
                        <div><span className="text-slate-500">ADX:</span><span className="text-slate-300 ml-2">{trade.adx_valor?.toFixed?.(1) || '—'}</span></div>
                        <div><span className="text-slate-500">RSI:</span><span className="text-slate-300 ml-2">{trade.rsi_valor?.toFixed?.(1) || '—'}</span></div>
                      </div>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                        <div><span className="text-slate-500">PnL %:</span><span className="text-slate-300 ml-2">{trade.pnl_percent != null ? `${Number(trade.pnl_percent).toFixed(2)}%` : '—'}</span></div>
                        <div><span className="text-slate-500">Calidad:</span><span className="text-slate-300 ml-2">{trade.calidad_setup || '—'}</span></div>
                        <div><span className="text-slate-500">Contra semáforo:</span><span className="text-slate-300 ml-2">{trade.entro_contra_semaforo ? 'Sí' : 'No'}</span></div>
                        <div><span className="text-slate-500">Cierre EMA:</span><span className="text-slate-300 ml-2">{trade.cierre_confirmado_ema12 ? 'Sí' : 'No'}</span></div>
                      </div>
                      {trade.motivo_cierre && (
                        <div><span className="text-slate-500">Motivo: </span><span className="text-slate-300">{MOTIVOS[trade.motivo_cierre] || trade.motivo_cierre}</span></div>
                      )}
                      {trade.notas_entrada && (
                        <div><span className="text-slate-500">Notas de entrada: </span><span className="text-slate-300">{trade.notas_entrada}</span></div>
                      )}
                      {trade.notas_salida && (
                        <div><span className="text-slate-500">Notas de salida: </span><span className="text-slate-300">{trade.notas_salida}</span></div>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
