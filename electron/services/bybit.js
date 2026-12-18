const https = require('https');
const WebSocket = require('ws');

// Estado interno
let ws = null;
let klines5m = [];
let klines30m = [];
let newCandleCallbacks = [];
let tickCallbacks = [];
let reconnectAttempts = 0;
let reconnectTimer = null;
let heartbeatInterval = null;
let stopped = false;
let lastTickSent = 0;
// Con 200 velas la SMA 200 tenía UN solo valor: no se podía dibujar ni ver su pendiente.
// Bybit permite hasta 1000 velas por pedido.
const MAX_VELAS = 1000;
const RECONNECT_DELAY = 5000;
const MAX_RECONNECT_DELAY = 60000;
const HEARTBEAT_INTERVAL = 20000;
const TICK_THROTTLE_MS = 1000;

/**
 * Fetch de velas históricas via REST (usando https nativo)
 */
function fetchKlines(interval, limit = MAX_VELAS) {
  return new Promise((resolve, reject) => {
    const url = `https://api.bybit.com/v5/market/kline?category=linear&symbol=BTCUSDT&interval=${interval}&limit=${limit}`;
    
    const req = https.get(url, { timeout: 15000 }, (res) => {
      let data = '';
      
      res.on('data', (chunk) => {
        data += chunk;
      });
      
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (parsed.retCode === 0 && parsed.result && parsed.result.list) {
            // Convertir y ordenar velas (Bybit las devuelve de más reciente a más antigua)
            const candles = parsed.result.list
              .map(item => ({
                time: parseInt(item[0]) / 1000, // convertir ms a segundos
                open: parseFloat(item[1]),
                high: parseFloat(item[2]),
                low: parseFloat(item[3]),
                close: parseFloat(item[4]),
                volume: parseFloat(item[5])
              }))
              .reverse(); // invertir para tener orden cronológico (más antigua primero)
            
            resolve(candles);
          } else {
            reject(new Error(`Error en respuesta de Bybit: ${parsed.retMsg || 'desconocido'}`));
          }
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error('Timeout pidiendo velas a Bybit')));
    req.on('error', reject);
  });
}

// ───── Contexto de mercado (funding y open interest) ─────
// Datos "fundamentales" de derivados que Bybit da gratis. Se guardan con cada
// trade y señal para medir, por ejemplo, si con funding muy alto los longs pierden más.
let mercadoCache = { datos: null, ts: 0 };

function fetchMercado() {
  if (mercadoCache.datos && Date.now() - mercadoCache.ts < 60000) {
    return Promise.resolve(mercadoCache.datos);
  }
  return new Promise((resolve) => {
    const url = 'https://api.bybit.com/v5/market/tickers?category=linear&symbol=BTCUSDT';
    const req = https.get(url, { timeout: 10000 }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        try {
          const t = JSON.parse(data)?.result?.list?.[0];
          if (!t) return resolve(mercadoCache.datos);
          const datos = {
            fundingRate: t.fundingRate !== undefined && t.fundingRate !== '' ? parseFloat(t.fundingRate) : null,
            openInterest: t.openInterest ? parseFloat(t.openInterest) : null,
            openInterestValue: t.openInterestValue ? parseFloat(t.openInterestValue) : null,
            nextFundingTime: t.nextFundingTime ? parseInt(t.nextFundingTime) : null,
            volumen24h: t.turnover24h ? parseFloat(t.turnover24h) : null,
          };
          mercadoCache = { datos, ts: Date.now() };
          resolve(datos);
        } catch {
          resolve(mercadoCache.datos);
        }
      });
    });
    // Nunca rompe el flujo: si falla, se sigue sin contexto
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(mercadoCache.datos));
  });
}

/**
 * Agrega o reemplaza una vela (por timestamp) y recorta el buffer.
 * Evita velas duplicadas si Bybit reenvía la misma vela confirmada.
 */
function upsertCandle(arr, candle) {
  const last = arr[arr.length - 1];
  if (last && last.time === candle.time) {
    arr[arr.length - 1] = candle;
  } else if (!last || candle.time > last.time) {
    arr.push(candle);
    if (arr.length > MAX_VELAS) arr.shift();
  } else {
    // Vela más vieja que la última (ej. backfill que llega después de una vela en vivo):
    // se inserta en su lugar por timestamp para no dejar huecos en los indicadores.
    let i = arr.length - 1;
    while (i >= 0 && arr[i].time > candle.time) i--;
    if (i >= 0 && arr[i].time === candle.time) arr[i] = candle;
    else arr.splice(i + 1, 0, candle);
    if (arr.length > MAX_VELAS) arr.shift();
  }
}

function parseWsCandle(c) {
  return {
    time: parseInt(c.start) / 1000,
    open: parseFloat(c.open),
    high: parseFloat(c.high),
    low: parseFloat(c.low),
    close: parseFloat(c.close),
    volume: parseFloat(c.volume)
  };
}

/**
 * Al reconectar puede haber velas perdidas: se rellenan por REST.
 */
async function backfill() {
  try {
    const [v5, v30] = await Promise.all([fetchKlines('5', 200), fetchKlines('30', 50)]);
    // La última vela del REST todavía está abierta: no la usamos para indicadores
    v5.slice(0, -1).forEach(c => upsertCandle(klines5m, c));
    v30.slice(0, -1).forEach(c => upsertCandle(klines30m, c));
    console.log('[Bybit] Backfill OK tras reconexión');
  } catch (err) {
    console.error('[Bybit] Error en backfill:', err.message);
  }
}

/**
 * Conectar al WebSocket de Bybit
 */
function connectWebSocket() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }
  
  console.log('[Bybit] Conectando WebSocket...');
  
  ws = new WebSocket('wss://stream.bybit.com/v5/public/linear');
  
  ws.on('open', () => {
    console.log('[Bybit] WebSocket conectado');
    if (reconnectAttempts > 0) backfill();
    reconnectAttempts = 0; // resetear contador al conectar exitosamente

    // 5m para entradas + 30m para el sesgo (antes el 30m nunca se actualizaba)
    ws.send(JSON.stringify({ op: 'subscribe', args: ['kline.5.BTCUSDT', 'kline.30.BTCUSDT'] }));
    console.log('[Bybit] Suscrito a kline.5 y kline.30 BTCUSDT');
    
    // Iniciar heartbeat
    startHeartbeat();
  });
  
  ws.on('message', (data) => {
    try {
      const msg = JSON.parse(data.toString());
      
      // Ignorar mensajes de pong
      if (msg.op === 'pong') {
        return;
      }
      
      // Procesar velas
      if (msg.topic && msg.topic.startsWith('kline') && msg.data && msg.data.length > 0) {
        const candleData = msg.data[0];
        const candle = parseWsCandle(candleData);

        if (msg.topic === 'kline.30.BTCUSDT') {
          if (candleData.confirm === true) upsertCandle(klines30m, candle);
          return;
        }

        if (candleData.confirm === true) {
          // Solo las velas CERRADAS entran en los indicadores (regla del cierre confirmado)
          upsertCandle(klines5m, candle);
          newCandleCallbacks.forEach(callback => {
            try {
              callback(candle);
            } catch (err) {
              console.error('[Bybit] Error en callback de vela nueva:', err);
            }
          });
        } else {
          // Vela en formación: solo para mostrar el precio en vivo (máx. 1 por segundo)
          const now = Date.now();
          if (now - lastTickSent >= TICK_THROTTLE_MS) {
            lastTickSent = now;
            tickCallbacks.forEach(cb => {
              try { cb(candle); } catch (err) { console.error('[Bybit] Error en tick:', err); }
            });
          }
        }
      }
    } catch (err) {
      console.error('[Bybit] Error procesando mensaje WebSocket:', err);
    }
  });
  
  ws.on('close', () => {
    console.log('[Bybit] WebSocket cerrado');
    stopHeartbeat();
    attemptReconnect();
  });
  
  ws.on('error', (err) => {
    console.error('[Bybit] Error en WebSocket:', err.message);
    stopHeartbeat();
  });
}

/**
 * Intentar reconexión automática
 */
function attemptReconnect() {
  // Antes se rendía a los 10 intentos y la app quedaba muerta hasta reiniciarla.
  // Ahora reintenta siempre, con espera creciente (5s, 10s, 20s... máx. 60s).
  if (stopped || reconnectTimer) return;

  reconnectAttempts++;
  const delay = Math.min(RECONNECT_DELAY * 2 ** (reconnectAttempts - 1), MAX_RECONNECT_DELAY);
  console.log(`[Bybit] Reconectando en ${delay / 1000}s (intento ${reconnectAttempts})`);

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectWebSocket();
  }, delay);
}

/**
 * Iniciar heartbeat (ping cada 20 segundos)
 */
function startHeartbeat() {
  stopHeartbeat(); // limpiar cualquier heartbeat previo
  
  heartbeatInterval = setInterval(() => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ op: 'ping' }));
    }
  }, HEARTBEAT_INTERVAL);
}

/**
 * Detener heartbeat
 */
function stopHeartbeat() {
  if (heartbeatInterval) {
    clearInterval(heartbeatInterval);
    heartbeatInterval = null;
  }
}

/**
 * Inicializar el servicio de Bybit
 */
async function initBybit() {
  try {
    // Traer velas históricas de 5 minutos
    console.log('[Bybit] Trayendo velas históricas 5m...');
    stopped = false;
    // La última vela del REST está en formación: se descarta para que los indicadores
    // trabajen solo con velas cerradas (igual que el WebSocket).
    klines5m = (await fetchKlines('5')).slice(0, -1);
    console.log(`[Bybit] ${klines5m.length} velas 5m cargadas OK`);
    
    // Traer velas históricas de 30 minutos
    console.log('[Bybit] Trayendo velas históricas 30m...');
    klines30m = (await fetchKlines('30')).slice(0, -1);
    console.log(`[Bybit] ${klines30m.length} velas 30m cargadas OK`);
    
    // Conectar WebSocket
    connectWebSocket();
    
    return true;
  } catch (err) {
    console.error('[Bybit] Error inicializando:', err);
    throw err;
  }
}

/**
 * Obtener velas históricas
 */
function getKlines(interval) {
  if (interval === '5') {
    return [...klines5m]; // retornar copia
  } else if (interval === '30') {
    return [...klines30m]; // retornar copia
  } else {
    throw new Error(`Intervalo no soportado: ${interval}`);
  }
}

/**
 * Registrar callback para nuevas velas
 */
function onNewCandle(callback) {
  if (typeof callback === 'function') {
    newCandleCallbacks.push(callback);
  }
}

/**
 * Registrar callback para el precio en vivo (vela en formación)
 */
function onTick(callback) {
  if (typeof callback === 'function') tickCallbacks.push(callback);
}

/**
 * Detener el servicio
 */
function stopBybit() {
  console.log('[Bybit] Deteniendo servicio...');
  stopped = true;
  
  // Limpiar timers
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  stopHeartbeat();
  
  // Cerrar WebSocket
  if (ws) {
    ws.close();
    ws = null;
  }
  
  // Limpiar estado
  reconnectAttempts = 0;
  newCandleCallbacks = [];
  tickCallbacks = [];
  
  console.log('[Bybit] Servicio detenido');
}

/**
 * Verificar si el WebSocket está conectado
 */
function isConnected() {
  return ws !== null && ws.readyState === WebSocket.OPEN;
}

module.exports = {
  initBybit,
  getKlines,
  onNewCandle,
  onTick,
  stopBybit,
  isConnected,
  fetchMercado
};
