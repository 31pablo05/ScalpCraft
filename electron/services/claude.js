// Fase 4 — Integración con la API de Claude
// La CLAUDE_API_KEY se lee desde .env (process.env.CLAUDE_API_KEY)
// Nunca se expone al renderer

const Anthropic = require('@anthropic-ai/sdk')

// claude-3-5-haiku-20241022 fue retirado (feb 2026): toda llamada fallaba.
// Haiku 5.5 es el Haiku actual: más capaz y más barato ($0.10 / $0.50 por millón de tokens).
// Se puede cambiar sin tocar código con CLAUDE_MODEL en el .env.
const MODEL = process.env.CLAUDE_MODEL || 'claude-haiku-5-5'

let client = null

/**
 * Inicializar cliente de Anthropic (una sola vez)
 */
function getClaudeClient() {
  if (client) return client
  const apiKey = process.env.CLAUDE_API_KEY || process.env.ANTHROPIC_API_KEY

  if (!apiKey) {
    throw new Error('CLAUDE_API_KEY no configurada. Verificá el archivo .env')
  }

  client = new Anthropic({ apiKey, maxRetries: 2, timeout: 60_000 })
  return client
}

/**
 * Llama a Claude y devuelve solo el texto. Haiku 5.5 piensa por defecto, así que la
 * respuesta puede empezar con bloques "thinking": hay que leer por tipo, no content[0].
 */
async function pedirTexto({ system, content, effort, maxTokens }) {
  const response = await getClaudeClient().messages.create({
    model: MODEL,
    max_tokens: maxTokens,
    system,
    output_config: { effort },
    messages: [{ role: 'user', content }],
  })

  if (response.stop_reason === 'refusal') {
    throw new Error('Claude no respondió este pedido (refusal). Probá reformular la pregunta.')
  }

  const texto = response.content
    .filter(b => b.type === 'text')
    .map(b => b.text)
    .join('\n')
    .trim()

  if (!texto) {
    throw new Error(response.stop_reason === 'max_tokens'
      ? 'La respuesta se cortó antes de terminar. Probá de nuevo.'
      : 'Claude devolvió una respuesta vacía.')
  }

  const tokensUsados = response.usage.input_tokens + response.usage.output_tokens
  return { texto, tokensUsados, cortada: response.stop_reason === 'max_tokens' }
}

function mensajeDeError(err) {
  if (err instanceof Anthropic.AuthenticationError) return 'API key de Claude inválida. Revisá CLAUDE_API_KEY en el .env'
  if (err instanceof Anthropic.NotFoundError) return `El modelo "${MODEL}" no existe o no está disponible para tu cuenta`
  if (err instanceof Anthropic.RateLimitError) return 'Límite de uso de la API alcanzado. Esperá un minuto.'
  if (err instanceof Anthropic.APIConnectionError) return 'Sin conexión con la API de Claude'
  if (err instanceof Anthropic.APIError) return `Error de la API (${err.status}): ${err.message}`
  return err.message
}

/**
 * Analizar un setup de trading actual
 */
async function analyzeTrade(data) {
  console.log('[Claude] Iniciando análisis de trade...')
  
  try {
    const { indicators, semaphore, klines, screenshotBase64, preguntaUsuario, vetoActivo } = data
    
    // Construir el system prompt
    const systemPrompt = `Sos el asistente de trading de ScalpCraft. Analizás setups de scalping en BTC/USDT perpetuo en Bybit.

La estrategia que seguimos:
- Operamos en 5m para entradas, 30m/1h para sesgo.
- EMA 200 define el sesgo macro (precio arriba = solo long, abajo = solo short).
- Cruce EMA 12/21 es el gatillo principal.
- DMI + ADX > 25 confirma que hay tendencia real (sin esto el cruce miente).
- RSI 14 filtra extremos: no entramos con RSI > 75 ni < 25.
- La regla ESTRELLA: esperamos que una vela toque la EMA 12 y cierre confirmada del lado correcto. Eso es el disparo exacto.
- Stop justo más allá del EMA 12. Target en el siguiente S/R con ratio mínimo 2:1.

- Comisiones: con 20x, la comisión de entrada+salida (~0.11% del nocional) puede comerse una parte grande del riesgo cuando el stop está muy cerca. Si el stop queda a menos de ~0.25% del precio, advertilo.
- Si hay VETO activo (noticias / fuera de horario), el veredicto es NO OPERAR, sin excepciones.
- Nunca entres en contra del sesgo de la EMA 200.

Tu rol: dar UNA lectura clara, honesta y corta del setup actual. Tu trabajo principal es FRENAR entradas malas: ante la duda, ESPERAR. Decir si vale la pena entrar, esperar o no operar. Ser directo, sin vueltas. Si las condiciones no están, decirlo sin rodeos. No inventar señales que no existen en los datos.

Formato de respuesta:
1. VEREDICTO: [ENTRAR LONG / ENTRAR SHORT / ESPERAR / NO OPERAR]
2. RAZÓN PRINCIPAL (1-2 frases)
3. QUÉ FALTA O QUÉ PREOCUPA (si aplica, máximo 2 puntos)
4. NIVELES SUGERIDOS: Entrada: X | Stop: X | Target: X | Ratio: X:1`

    // Determinar label del ADX
    let adxLabel = 'sin tendencia'
    if (indicators?.adx > 25) adxLabel = 'tendencia fuerte'
    else if (indicators?.adx >= 20) adxLabel = 'tendencia débil'

    // Construir tabla de velas
    let velasTexto = ''
    if (klines && klines.length > 0) {
      const ultimas5 = klines.slice(-5)
      velasTexto = ultimas5.map(k => {
        const fecha = new Date(k.time * 1000).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })
        return `${fecha} | O: ${k.open.toFixed(2)} | H: ${k.high.toFixed(2)} | L: ${k.low.toFixed(2)} | C: ${k.close.toFixed(2)}`
      }).join('\n')
    }

    // Construir lista de filtros
    let filtrosTexto = ''
    if (semaphore?.filtros) {
      // Antes se interpolaba el objeto entero y a Claude le llegaba "[object Object]"
      const f = (x) => x ? `${x.estado} (${x.label})` : 'gris'
      const filtrosList = [
        `- Sesgo EMA 200: ${f(semaphore.filtros.sesgo)}`,
        `- Cruce EMA 12/21: ${f(semaphore.filtros.cruce)}`,
        `- DMI / ADX: ${f(semaphore.filtros.dmi)}`,
        `- RSI 14: ${f(semaphore.filtros.rsi)}`,
        `- Cierre vs EMA 12: ${f(semaphore.filtros.cierre)}`,
        `- Estructura S/R: ${f(semaphore.filtros.estructura)}`,
      ]
      filtrosTexto = filtrosList.join('\n')
    }

    // Construir el mensaje del usuario
    let userMessage = `ESTADO ACTUAL DEL MERCADO:
Precio: $${indicators?.lastClose?.toFixed(2) || '—'}
EMA 12: ${indicators?.ema12?.toFixed(2) || '—'} | EMA 21: ${indicators?.ema21?.toFixed(2) || '—'} | EMA 200: ${indicators?.ema200?.toFixed(2) || '—'}
Sesgo EMA 200: ${indicators?.sesgoBias || 'neutral'}
Cruce 12/21: ${indicators?.crossover || 'none'}
DMI: +DI=${indicators?.pdi?.toFixed(1) || '—'} / -DI=${indicators?.mdi?.toFixed(1) || '—'} / ADX=${indicators?.adx?.toFixed(1) || '—'} (${adxLabel})
RSI 14: ${indicators?.rsi?.toFixed(1) || '—'}
Vela vs EMA 12: ${indicators?.candleVsEma12 || 'none'}

SEMÁFORO DE CONFLUENCIA:
Score: ${semaphore?.score?.toFixed(1) || '0'}% (${semaphore?.alerta || 'COLD'})
Filtros verdes: ${semaphore?.verdeCount || 0}/6
${semaphore?.direccion ? `Dirección evaluada: ${semaphore.direccion.toUpperCase()}\n` : ''}${filtrosTexto}
VETO ACTIVO: ${vetoActivo ? 'SÍ' : 'no'}

ÚLTIMAS 5 VELAS (5m):
${velasTexto || 'No hay datos de velas disponibles'}
`

    if (preguntaUsuario) {
      userMessage += `\n\nEL TRADER PREGUNTA: ${String(preguntaUsuario).slice(0, 500)}`
    }

    // Preparar contenido del mensaje
    const messageContent = []
    
    // Si hay screenshot, agregarlo primero
    if (screenshotBase64) {
      messageContent.push({
        type: 'image',
        source: {
          type: 'base64',
          media_type: 'image/png',
          data: screenshotBase64
        }
      })
    }
    
    // Agregar texto
    messageContent.push({
      type: 'text',
      text: userMessage
    })

    const { texto: respuestaTexto, tokensUsados } = await pedirTexto({
      system: systemPrompt,
      content: messageContent,
      effort: 'low', // lectura rápida: la vela de 5m no espera
      maxTokens: 2000,
    })

    console.log(`[Claude] Análisis completado (${MODEL}). Tokens usados: ${tokensUsados}`)

    // Extraer veredicto de la respuesta
    let veredicto = 'NO OPERAR'
    const lines = respuestaTexto.split('\n')
    for (const raw of lines) {
      const line = raw.replace(/[*_#]/g, '').toUpperCase() // tolera markdown (**VEREDICTO:**)
      if (line.includes('VEREDICTO')) {
        if (line.includes('ENTRAR LONG')) veredicto = 'ENTRAR LONG'
        else if (line.includes('ENTRAR SHORT')) veredicto = 'ENTRAR SHORT'
        else if (line.includes('ESPERAR')) veredicto = 'ESPERAR'
        else veredicto = 'NO OPERAR'
        break
      }
    }

    return {
      ok: true,
      veredicto,
      texto: respuestaTexto,
      tokensUsados,
      timestamp: Date.now()
    }

  } catch (err) {
    console.error('[Claude] Error en análisis de trade:', err.message)
    return {
      ok: false,
      error: mensajeDeError(err)
    }
  }
}

/**
 * Analizar estadísticas y performance del trader
 */
async function analyzeStats(statsData) {
  console.log('[Claude] Iniciando análisis de estadísticas...')
  
  try {
    const { stats, trades, pregunta, senales, backtest } = statsData

    // System prompt para análisis de performance
    const systemPrompt = `Sos el asistente de análisis de performance de ScalpCraft. Revisás el historial de trades del trader y encontrás patrones, debilidades y oportunidades de mejora.

Tu objetivo: identificar QUÉ está funcionando y QUÉ no, y sugerir UN cambio concreto y testeable a la estrategia. No más de uno a la vez.

Basate SOLO en los datos. No inventes patrones que no estén en los números.
Si hay pocos datos (menos de 30 trades), decirlo honestamente y pedir más antes de sacar conclusiones.
La métrica que manda es la EXPECTATIVA neta por trade (en R y en USDT), no el winrate.
Las diferencias entre grupos con menos de ~20 trades cada uno son ruido: no las presentes como patrones.

Formato:
1. DIAGNÓSTICO: [qué dicen los números]
2. PUNTO DÉBIL PRINCIPAL: [la cosa más importante a mejorar]
3. SUGERENCIA CONCRETA: [UN cambio específico a probar en demo]
4. CÓMO MEDIRLO: [qué métrica va a mostrar si el cambio funcionó]`

    // Construir resumen de estadísticas
    let userMessage = `ESTADÍSTICAS GENERALES:
Total de trades: ${stats?.total || 0}
Ganadas: ${stats?.ganadas || 0} | Perdidas: ${stats?.perdidas || 0} | Breakeven: ${stats?.breakeven || 0}
Winrate: ${stats?.winrate?.toFixed(1) || '0'}%
PnL Total: ${stats?.pnlTotal?.toFixed(2) || '0'} USDT
PnL Promedio por trade: ${stats?.pnlPromedio?.toFixed(2) || '0'} USDT
Mejor trade: +${stats?.mejorTrade?.toFixed(2) || '0'} USDT
Peor trade: ${stats?.peorTrade?.toFixed(2) || '0'} USDT

ANÁLISIS DE CONFLUENCIA:
Score promedio en trades ganadas: ${stats?.avgScoreGanadas?.toFixed(1) || '0'}%
Score promedio en trades perdidas: ${stats?.avgScorePerdidas?.toFixed(1) || '0'}%
Diferencia: ${((stats?.avgScoreGanadas || 0) - (stats?.avgScorePerdidas || 0)).toFixed(1)} puntos

IMPACTO DEL CIERRE CONFIRMADO (EMA 12):
Winrate CON cierre confirmado: ${stats?.cierreConfirmadoWinrate?.toFixed(1) || '0'}%
Winrate SIN cierre confirmado: ${stats?.sinCierreWinrate?.toFixed(1) || '0'}%
Diferencia: ${((stats?.cierreConfirmadoWinrate || 0) - (stats?.sinCierreWinrate || 0)).toFixed(1)} puntos
`

    const e = stats?.edge
    if (e) {
      userMessage += `
VENTAJA (EDGE), comisiones incluidas:
Trades cerrados: ${e.n}
Expectativa por trade: ${e.expectativaR ?? '—'}R | ${e.expectativaUSDT ?? '—'} USDT
Profit factor: ${e.profitFactor ?? '—'}
Winrate rango 95%: ${e.winrateIC95?.join('–')}% | Winrate necesario para no perder: ${e.winrateBreakeven ?? '—'}%
Drawdown máx: ${e.maxDrawdownUSDT ?? '—'} USDT | Peor racha: ${e.peorRachaPerdedora} | Comisiones: ${e.comisionesUSDT ?? '—'} USDT
Por plan: ${JSON.stringify(e.porPlan)}
Por cierre confirmado: ${JSON.stringify(e.porCierreConfirmado)}
Por score: ${JSON.stringify(e.porScore)}
Por sesión: ${JSON.stringify(e.porSesion)}
Por franja de 2 horas (ARG): ${JSON.stringify(e.porBloque)}
Por día: ${JSON.stringify(e.porDia)}
`
    }

    // Señales registradas automáticamente (incluye las que no operó): muestra más grande
    if (senales?.general?.n) {
      userMessage += `
SEÑALES DEL SEMÁFORO RESUELTAS SOLAS (forward test, R neto, target 2:1):
General: ${JSON.stringify(senales.general)}
Por alerta: ${JSON.stringify(senales.porAlerta)}
Por sesión: ${JSON.stringify(senales.porSesion)}
Por franja (ARG): ${JSON.stringify(senales.porBloque)}
Operadas vs no operadas: ${JSON.stringify(senales.operadas)}
`
    }

    // Último backtest sobre historial (muestra grande pero simulada)
    if (backtest?.resumen) {
      const b = backtest.resumen
      userMessage += `
ÚLTIMO BACKTEST (${backtest.dias} días de historia, simulado, sin S/R):
General: ${JSON.stringify(b.general)}
Por alerta: ${JSON.stringify(b.porAlerta)}
Por sesión: ${JSON.stringify(b.porSesion)}
Por franja (ARG): ${JSON.stringify(b.porBloque)}
Por ADX: ${JSON.stringify(b.porADX)}
`
    }

    // Agregar detalle de los últimos trades
    if (trades && trades.length > 0) {
      userMessage += `\n\nÚLTIMOS ${Math.min(trades.length, 30)} TRADES (contexto completo):\n`
      
      const ultimosTrades = trades.slice(0, 30)
      ultimosTrades.forEach((trade, idx) => {
        const fecha = new Date(trade.fecha_hora).toLocaleDateString('es-AR')
        userMessage += `\n${idx + 1}. ${fecha} | ${trade.direccion?.toUpperCase() || '—'} | Resultado: ${trade.resultado || '—'}`
        userMessage += `\n   Entrada: $${trade.precio_entrada?.toFixed(2) || '—'} | Stop: $${trade.stop_loss?.toFixed(2) || '—'} | Target: $${trade.take_profit?.toFixed(2) || '—'}`
        userMessage += `\n   PnL: ${trade.pnl_usdt?.toFixed(2) ?? '—'} USDT | R: ${trade.r_multiple?.toFixed(2) ?? '—'} | Score: ${trade.score_confluencia?.toFixed(1) || '—'}% | Cierre confirmado: ${trade.cierre_confirmado_ema12 ? 'SÍ' : 'NO'} | Siguió el plan: ${trade.sigue_plan == null ? '—' : trade.sigue_plan ? 'SÍ' : 'NO'}`
        if (trade.motivo_cierre) userMessage += ` | Cierre: ${trade.motivo_cierre}`
        if (trade.notas) {
          userMessage += `\n   Notas: ${trade.notas}`
        }
      })
    }

    if (pregunta) {
      userMessage += `\n\n\nPREGUNTA ESPECÍFICA DEL TRADER:\n${pregunta}`
    }

    const { texto: respuestaTexto, tokensUsados } = await pedirTexto({
      system: systemPrompt,
      content: userMessage,
      effort: 'medium',
      maxTokens: 4000,
    })

    console.log(`[Claude] Análisis de stats completado (${MODEL}). Tokens usados: ${tokensUsados}`)

    // Extraer secciones de la respuesta
    let diagnostico = ''
    let sugerencia = ''
    
    const lines = respuestaTexto.split('\n')
    let currentSection = ''
    
    for (const line of lines) {
      if (line.includes('DIAGNÓSTICO:')) {
        currentSection = 'diagnostico'
        diagnostico = line.replace(/.*DIAGNÓSTICO:\s*/, '')
      } else if (line.includes('SUGERENCIA CONCRETA:')) {
        currentSection = 'sugerencia'
        sugerencia = line.replace(/.*SUGERENCIA CONCRETA:\s*/, '')
      } else if (currentSection === 'diagnostico' && line.trim() && !line.includes('PUNTO DÉBIL')) {
        diagnostico += ' ' + line.trim()
      } else if (currentSection === 'sugerencia' && line.trim() && !line.includes('CÓMO MEDIRLO')) {
        sugerencia += ' ' + line.trim()
      }
    }

    return {
      ok: true,
      diagnostico: diagnostico.trim(),
      sugerencia: sugerencia.trim(),
      texto: respuestaTexto,
      tokensUsados,
      timestamp: Date.now()
    }

  } catch (err) {
    console.error('[Claude] Error en análisis de stats:', err.message)
    return {
      ok: false,
      error: mensajeDeError(err)
    }
  }
}

module.exports = {
  analyzeTrade,
  analyzeStats
}
