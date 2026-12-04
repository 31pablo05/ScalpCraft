import { useState, useEffect } from 'react'

export default function Stats({ visible }) {
  const [modo, setModo] = useState('demo')
  const [stats, setStats] = useState(null)
  const [trades, setTrades] = useState([])
  const [loading, setLoading] = useState(false)
  const [expandedTradeId, setExpandedTradeId] = useState(null)

  // Cargar datos cuando el componente se hace visible
  useEffect(() => {
    if (visible) {
      loadData()
    }
  }, [visible, modo])

  const loadData = async () => {
    setLoading(true)
    try {
      const [statsData, tradesData] = await Promise.all([
        window.electronAPI.getStats(modo),
        window.electronAPI.getTrades({ modo, limit: 50 })
      ])
      
      setStats(statsData)
      setTrades(tradesData)
    } catch (err) {
      console.error('[Stats] Error cargando datos:', err)
    } finally {
      setLoading(false)
    }
  }

  // Analizar trades por horario
  const analyzeByHour = () => {
    if (!trades || trades.length < 10) return null

    const hourStats = {}
    
    trades.forEach(trade => {
      if (trade.resultado === 'abierta') return
      
      const hour = new Date(trade.fecha_hora).getHours()
      if (!hourStats[hour]) {
        hourStats[hour] = { total: 0, ganadas: 0 }
      }
      
      hourStats[hour].total++
      if (trade.resultado === 'ganada') {
        hourStats[hour].ganadas++
      }
    })

    // Calcular winrate por hora
    const hourData = Object.keys(hourStats).map(hour => ({
      hour: parseInt(hour),
      winrate: (hourStats[hour].ganadas / hourStats[hour].total) * 100,
      total: hourStats[hour].total
    })).sort((a, b) => b.winrate - a.winrate)

    return hourData
  }

  if (!visible) return null

  const hourData = analyzeByHour()

  return (
    <div className="h-full overflow-y-auto bg-slate-950 p-4">
      <div className="max-w-6xl mx-auto space-y-4">
        {/* Header con toggle demo/real y botón actualizar */}
        <div className="flex items-center justify-between">
          <div className="flex gap-2">
            <button
              onClick={() => setModo('demo')}
              className={`px-4 py-1.5 rounded text-sm font-medium transition-colors ${
                modo === 'demo'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-800 text-slate-400 hover:bg-slate-700'
              }`}
            >
              Demo
            </button>
            <button
              onClick={() => setModo('real')}
              className={`px-4 py-1.5 rounded text-sm font-medium transition-colors ${
                modo === 'real'
                  ? 'bg-emerald-600 text-white'
                  : 'bg-slate-800 text-slate-400 hover:bg-slate-700'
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

        {/* Sección 0 - ¿Hay ventaja? (edge) */}
        {!loading && stats?.edge && <EdgePanel edge={stats.edge} />}

        {/* Sección 1 - Métricas principales */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {/* Winrate */}
          <div className="bg-slate-900 rounded-lg border border-slate-800 p-4">
            {loading ? (
              <div className="space-y-2">
                <div className="h-8 bg-slate-800 rounded animate-pulse" />
                <div className="h-4 bg-slate-800 rounded animate-pulse w-2/3" />
              </div>
            ) : (
              <>
                <div className={`text-3xl font-bold mb-1 ${
                  stats?.winrate > 60 ? 'text-emerald-400' :
                  stats?.winrate >= 50 ? 'text-amber-400' :
                  'text-red-400'
                }`}>
                  {stats?.winrate?.toFixed(1) || '0.0'}%
                </div>
                <div className="text-xs text-slate-500">Winrate ({modo})</div>
              </>
            )}
          </div>

          {/* PnL Total */}
          <div className="bg-slate-900 rounded-lg border border-slate-800 p-4">
            {loading ? (
              <div className="space-y-2">
                <div className="h-8 bg-slate-800 rounded animate-pulse" />
                <div className="h-4 bg-slate-800 rounded animate-pulse w-2/3" />
              </div>
            ) : (
              <>
                <div className={`text-3xl font-bold mb-1 ${
                  stats?.pnlTotal >= 0 ? 'text-emerald-400' : 'text-red-400'
                }`}>
                  {stats?.pnlTotal >= 0 ? '+' : ''}{stats?.pnlTotal?.toFixed(2) || '0.00'}
                </div>
                <div className="text-xs text-slate-500">PnL Acumulado (USDT)</div>
              </>
            )}
          </div>

          {/* Trades totales */}
          <div className="bg-slate-900 rounded-lg border border-slate-800 p-4">
            {loading ? (
              <div className="space-y-2">
                <div className="h-8 bg-slate-800 rounded animate-pulse" />
                <div className="h-4 bg-slate-800 rounded animate-pulse w-2/3" />
              </div>
            ) : (
              <>
                <div className="text-3xl font-bold mb-1 text-slate-300">
                  {stats?.total || 0}
                </div>
                <div className="text-xs text-slate-500 mb-1">Operaciones registradas</div>
                <div className="text-xs text-slate-600">
                  {stats?.ganadas || 0} ganadas · {stats?.perdidas || 0} perdidas · {stats?.breakeven || 0} BE
                </div>
              </>
            )}
          </div>

          {/* Score promedio */}
          <div className="bg-slate-900 rounded-lg border border-slate-800 p-4">
            {loading ? (
              <div className="space-y-2">
                <div className="h-8 bg-slate-800 rounded animate-pulse" />
                <div className="h-4 bg-slate-800 rounded animate-pulse w-2/3" />
              </div>
            ) : (
              <>
                <div className="flex items-baseline gap-2 mb-1">
                  <span className="text-lg font-bold text-emerald-400">
                    {stats?.avgScoreGanadas?.toFixed(1) || '0.0'}
                  </span>
                  <span className="text-xs text-slate-600">vs</span>
                  <span className="text-lg font-bold text-red-400">
                    {stats?.avgScorePerdidas?.toFixed(1) || '0.0'}
                  </span>
                </div>
                <div className="text-xs text-slate-500 mb-1">Score al entrar</div>
                {(stats?.avgScoreGanadas - stats?.avgScorePerdidas) > 10 && (
                  <div className="text-xs text-emerald-500">Mayor score = mejor resultado ✓</div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Sección 2 - Impacto del cierre confirmado */}
        <div className="bg-slate-900 rounded-lg border-2 border-amber-500/30 p-4">
          <h3 className="text-sm font-bold text-amber-400 mb-3">
            ⭐ Impacto del Cierre Confirmado (EMA 12)
          </h3>
          
          {loading ? (
            <div className="space-y-2">
              <div className="h-12 bg-slate-800 rounded animate-pulse" />
              <div className="h-4 bg-slate-800 rounded animate-pulse w-3/4" />
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-4 mb-3">
                <div className="text-center p-3 bg-emerald-500/10 rounded-lg">
                  <div className="text-2xl font-bold text-emerald-400">
                    {stats?.cierreConfirmadoWinrate?.toFixed(1) || '0.0'}%
                  </div>
                  <div className="text-xs text-slate-400 mt-1">CON cierre</div>
                </div>
                <div className="text-center p-3 bg-slate-800 rounded-lg">
                  <div className="text-2xl font-bold text-slate-400">
                    {stats?.sinCierreWinrate?.toFixed(1) || '0.0'}%
                  </div>
                  <div className="text-xs text-slate-400 mt-1">SIN cierre</div>
                </div>
              </div>

              {(() => {
                const conCierre = trades.filter(t => t.cierre_confirmado_ema12 === 1 && t.resultado !== 'abierta').length
                const sinCierre = trades.filter(t => t.cierre_confirmado_ema12 === 0 && t.resultado !== 'abierta').length
                const diferencia = Math.abs(stats?.cierreConfirmadoWinrate - stats?.sinCierreWinrate)

                if (conCierre < 5 || sinCierre < 5) {
                  return (
                    <div className="text-sm text-slate-400 text-center p-2 bg-slate-800/50 rounded">
                      Necesitás más trades para este análisis (mínimo 5 en cada categoría).
                      <br />
                      <span className="text-xs text-slate-500">
                        Actualmente: {conCierre} con cierre, {sinCierre} sin cierre
                      </span>
                    </div>
                  )
                }

                if (diferencia > 10) {
                  return (
                    <div className="text-sm text-emerald-400 text-center p-2 bg-emerald-500/10 rounded border border-emerald-500/20">
                      Esperar el cierre te da +{diferencia.toFixed(1)}pp de winrate. Vale la pena.
                    </div>
                  )
                }

                return (
                  <div className="text-sm text-slate-400 text-center p-2 bg-slate-800/50 rounded">
                    Por ahora no hay diferencia significativa. Seguí recolectando datos.
                  </div>
                )
              })()}
            </>
          )}
        </div>

        {/* Sección 3 - Historial de trades */}
        <div className="bg-slate-900 rounded-lg border border-slate-800 p-4">
          <h3 className="text-xs uppercase tracking-wider text-slate-400 mb-3">
            Historial de Operaciones (últimas 20)
          </h3>
          
          {loading ? (
            <div className="space-y-2">
              {[...Array(5)].map((_, i) => (
                <div key={i} className="h-12 bg-slate-800 rounded animate-pulse" />
              ))}
            </div>
          ) : trades.length === 0 ? (
            <div className="text-center py-8 text-slate-500 text-sm">
              No hay trades registrados en modo {modo}
            </div>
          ) : (
            <div className="space-y-1">
              {trades.slice(0, 20).map(trade => (
                <div key={trade.id} className="group">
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
                    <div className="flex items-center justify-between text-sm">
                      <div className="flex items-center gap-3">
                        <span className="text-xs text-slate-500 font-mono">
                          {new Date(trade.fecha_hora).toLocaleString('es-AR', {
                            month: '2-digit',
                            day: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit'
                          })}
                        </span>
                        <span className={`text-xs font-bold ${
                          trade.direccion === 'long' ? 'text-emerald-400' : 'text-red-400'
                        }`}>
                          {trade.direccion?.toUpperCase()}
                        </span>
                        {trade.resultado === 'abierta' && (
                          <span className="text-xs bg-amber-500 text-black px-2 py-0.5 rounded animate-pulse">
                            EN CURSO
                          </span>
                        )}
                      </div>
                      
                      <div className="flex items-center gap-4">
                        <span className={`text-sm font-mono font-bold ${
                          trade.pnl_usdt > 0 ? 'text-emerald-400' :
                          trade.pnl_usdt < 0 ? 'text-red-400' :
                          'text-slate-400'
                        }`}>
                          {trade.pnl_usdt !== null ? (
                            trade.pnl_usdt > 0 ? `+${trade.pnl_usdt.toFixed(2)}` : trade.pnl_usdt.toFixed(2)
                          ) : '—'}
                        </span>
                        <span className="text-xs text-slate-500">
                          Score: {trade.score_confluencia?.toFixed(1) || '—'}
                        </span>
                        {trade.cierre_confirmado_ema12 === 1 && (
                          <span className="text-xs text-emerald-500">✓ Cierre</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Detalles expandidos */}
                  {expandedTradeId === trade.id && (
                    <div className="mt-1 p-3 bg-slate-800 rounded text-xs space-y-2">
                      <div className="grid grid-cols-3 gap-3">
                        <div>
                          <span className="text-slate-500">Entrada:</span>
                          <span className="text-slate-300 ml-2 font-mono">
                            ${trade.precio_entrada?.toFixed(2)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500">Stop:</span>
                          <span className="text-red-400 ml-2 font-mono">
                            ${trade.stop_loss?.toFixed(2)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500">Target:</span>
                          <span className="text-emerald-400 ml-2 font-mono">
                            ${trade.take_profit?.toFixed(2)}
                          </span>
                        </div>
                      </div>
                      
                      <div className="grid grid-cols-3 gap-3">
                        <div>
                          <span className="text-slate-500">Verdes:</span>
                          <span className="text-slate-300 ml-2">{trade.filtros_verdes || 0}/6</span>
                        </div>
                        <div>
                          <span className="text-slate-500">ADX:</span>
                          <span className="text-slate-300 ml-2">{(trade.adx_valor ?? trade.adx_entrada)?.toFixed(1) || '—'}</span>
                        </div>
                        <div>
                          <span className="text-slate-500">RSI:</span>
                          <span className="text-slate-300 ml-2">{(trade.rsi_valor ?? trade.rsi_entrada)?.toFixed(1) || '—'}</span>
                        </div>
                      </div>

                      {trade.notas && (
                        <div className="pt-2 border-t border-slate-700">
                          <span className="text-slate-500">Notas: </span>
                          <span className="text-slate-300">{trade.notas}</span>
                        </div>
                      )}

                      {trade.motivo_cierre && (
                        <div className="pt-2 border-t border-slate-700">
                          <span className="text-slate-500">Motivo cierre: </span>
                          <span className="text-slate-300">{trade.motivo_cierre}</span>
                        </div>
                      )}

                      {trade.precio_salida && (
                        <div>
                          <span className="text-slate-500">Salida:</span>
                          <span className="text-slate-300 ml-2 font-mono">
                            ${trade.precio_salida?.toFixed(2)}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Sección 4 - Análisis por horario */}
        {hourData && hourData.length > 0 ? (
          <div className="bg-slate-900 rounded-lg border border-slate-800 p-4">
            <h3 className="text-xs uppercase tracking-wider text-slate-400 mb-3">
              Rendimiento por Hora (UTC-3)
            </h3>
            
            <div className="grid grid-cols-6 md:grid-cols-12 gap-2">
              {hourData.map((data, index) => {
                const isTopHour = index < 3
                const isWorstHour = index >= hourData.length - 3
                
                return (
                  <div
                    key={data.hour}
                    className={`p-2 rounded text-center ${
                      isTopHour ? 'bg-emerald-500/20 border border-emerald-500/50' :
                      isWorstHour ? 'bg-red-500/20 border border-red-500/50' :
                      'bg-slate-800'
                    }`}
                  >
                    <div className="text-xs text-slate-400 mb-1">
                      {String(data.hour).padStart(2, '0')}h
                    </div>
                    <div className={`text-sm font-bold ${
                      isTopHour ? 'text-emerald-400' :
                      isWorstHour ? 'text-red-400' :
                      'text-slate-300'
                    }`}>
                      {data.winrate.toFixed(0)}%
                    </div>
                    <div className="text-xs text-slate-600">
                      {data.total}
                    </div>
                  </div>
                )
              })}
            </div>
            
            <div className="mt-3 text-xs text-slate-500 text-center">
              Basado en hora local ARG (UTC-3)
            </div>
          </div>
        ) : !loading && trades.length >= 10 && (
          <div className="bg-slate-900 rounded-lg border border-slate-800 p-4">
            <div className="text-sm text-slate-500 text-center">
              Aún no hay suficientes datos distribuidos por horario.
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

const ETIQUETAS = {
  siguio_plan: 'Siguió el plan', fuera_de_plan: 'Fuera del plan',
  espero_cierre: 'Esperó el cierre', se_adelanto: 'Se adelantó',
  con_veto: 'Con veto', sin_veto: 'Sin veto',
  long: 'Long', short: 'Short', HOT: 'Score HOT', WARM: 'Score WARM', COLD: 'Score COLD',
}

function Metrica({ titulo, valor, ayuda, color = 'text-slate-200' }) {
  return (
    <div className="bg-slate-900 rounded-lg border border-slate-800 p-3">
      <div className={`text-xl font-bold font-mono ${color}`}>{valor}</div>
      <div className="text-xs text-slate-400">{titulo}</div>
      {ayuda && <div className="text-[11px] text-slate-500 mt-1">{ayuda}</div>}
    </div>
  )
}

function EdgePanel({ edge }) {
  const fmt = (n, d = 2, suf = '') => (n == null ? '—' : `${n > 0 && suf !== '%' ? '+' : ''}${n.toFixed(d)}${suf}`)
  const colorSigno = (n) => (n == null ? 'text-slate-400' : n > 0 ? 'text-emerald-400' : 'text-red-400')
  const grupos = ['porPlan', 'porCierreConfirmado', 'porScore', 'porDireccion', 'porVeto']
  const progreso = Math.min(edge.n / 30, 1) * 100

  return (
    <div className="bg-slate-900/60 rounded-lg border border-slate-700 p-4 space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-slate-200">¿La estrategia tiene ventaja?</h3>
        <span className="text-xs text-slate-500">{edge.n} trades cerrados</span>
      </div>
      <div className="h-1.5 bg-slate-800 rounded-full overflow-hidden">
        <div className="h-full bg-emerald-500" style={{ width: `${progreso}%` }} />
      </div>
      <p className="text-sm text-slate-300">{edge.veredicto}</p>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Metrica titulo="Expectativa por trade (R neto)" valor={fmt(edge.expectativaR, 2, 'R')}
          color={colorSigno(edge.expectativaR)} ayuda="Lo que ganás en promedio por cada 1R arriesgado, comisiones incluidas" />
        <Metrica titulo="Expectativa por trade (USDT)" valor={fmt(edge.expectativaUSDT)} color={colorSigno(edge.expectativaUSDT)} />
        <Metrica titulo="Profit factor" valor={edge.profitFactor == null ? '—' : edge.profitFactor.toFixed(2)}
          color={edge.profitFactor == null ? 'text-slate-400' : edge.profitFactor > 1 ? 'text-emerald-400' : 'text-red-400'}
          ayuda="Ganado ÷ perdido. Mayor a 1 = gana plata" />
        <Metrica titulo="Winrate (rango probable 95%)"
          valor={`${edge.winrateIC95[0].toFixed(0)}–${edge.winrateIC95[1].toFixed(0)}%`}
          ayuda={edge.winrateBreakeven != null ? `Necesitás más de ${edge.winrateBreakeven.toFixed(0)}% para no perder` : null} />
        <Metrica titulo="Drawdown máximo" valor={edge.maxDrawdownUSDT == null ? '—' : `−${edge.maxDrawdownUSDT.toFixed(2)}`} color="text-red-400" />
        <Metrica titulo="Peor racha perdedora" valor={edge.peorRachaPerdedora} />
        <Metrica titulo="Comisiones pagadas" valor={edge.comisionesUSDT == null ? '—' : edge.comisionesUSDT.toFixed(2)} color="text-amber-400" />
        <Metrica titulo="Ganancia / pérdida promedio" valor={`${edge.promGanancia?.toFixed(2) ?? '—'} / ${edge.promPerdida?.toFixed(2) ?? '—'}`} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-2">
        {grupos.map(g => {
          const entradas = Object.entries(edge[g] || {})
          if (entradas.length === 0) return null
          return (
            <div key={g} className="bg-slate-900 rounded border border-slate-800 p-2 text-xs">
              {entradas.map(([k, v]) => (
                <div key={k} className="flex justify-between py-0.5 font-mono">
                  <span className="text-slate-400 font-sans">{ETIQUETAS[k] || k}</span>
                  <span className="text-slate-300">
                    n={v.n} · {v.winrate?.toFixed(0) ?? '—'}% · <span className={colorSigno(v.expectativaR)}>{fmt(v.expectativaR, 2, 'R')}</span>
                  </span>
                </div>
              ))}
            </div>
          )
        })}
      </div>
      <p className="text-[11px] text-slate-500">
        Con menos de ~20 trades por grupo, las diferencias entre grupos son mayormente ruido.
      </p>
    </div>
  )
}
