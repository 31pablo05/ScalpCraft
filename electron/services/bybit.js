const https = require('https');
const WebSocket = require('ws');

// Estado interno
let ws = null;
let klines5m = [];
let klines30m = [];
let newCandleCallbacks = [];
let reconnectAttempts = 0;
let reconnectTimer = null;
let heartbeatInterval = null;
const MAX_RECONNECT_ATTEMPTS = 10;
const RECONNECT_DELAY = 5000;
const HEARTBEAT_INTERVAL = 20000;

/**
 * Fetch de velas históricas via REST (usando https nativo)
 */
function fetchKlines(interval, limit = 200) {
  return new Promise((resolve, reject) => {
    const url = `https://api.bybit.com/v5/market/kline?category=linear&symbol=BTCUSDT&interval=${interval}&limit=${limit}`;
    
    https.get(url, (res) => {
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
    }).on('error', (err) => {
      reject(err);
    });
  });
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
    reconnectAttempts = 0; // resetear contador al conectar exitosamente
    
    // Suscribirse a velas de 5 minutos
    const subscribeMsg = {
      op: 'subscribe',
      args: ['kline.5.BTCUSDT']
    };
    ws.send(JSON.stringify(subscribeMsg));
    console.log('[Bybit] Suscrito a kline.5.BTCUSDT');
    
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
        
        // Solo procesar velas confirmadas (cerradas)
        if (candleData.confirm === true) {
          const newCandle = {
            time: parseInt(candleData.start) / 1000, // convertir ms a segundos
            open: parseFloat(candleData.open),
            high: parseFloat(candleData.high),
            low: parseFloat(candleData.low),
            close: parseFloat(candleData.close),
            volume: parseFloat(candleData.volume)
          };
          
          // Agregar al array de 5m y mantener máximo 200 velas
          klines5m.push(newCandle);
          if (klines5m.length > 200) {
            klines5m.shift(); // eliminar la primera (más antigua)
          }
          
          console.log('[Bybit] Vela cerrada 5m:', {
            time: newCandle.time,
            open: newCandle.open,
            high: newCandle.high,
            low: newCandle.low,
            close: newCandle.close
          });
          
          // Notificar a todos los callbacks
          newCandleCallbacks.forEach(callback => {
            try {
              callback(newCandle);
            } catch (err) {
              console.error('[Bybit] Error en callback de vela nueva:', err);
            }
          });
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
  if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
    console.error('[Bybit] Máximo de intentos de reconexión alcanzado');
    return;
  }
  
  if (reconnectTimer) {
    return; // ya hay un intento programado
  }
  
  reconnectAttempts++;
  console.log(`[Bybit] Reconectando... intento ${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS}`);
  
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectWebSocket();
  }, RECONNECT_DELAY);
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
    klines5m = await fetchKlines('5', 200);
    console.log(`[Bybit] ${klines5m.length} velas 5m cargadas OK`);
    
    // Traer velas históricas de 30 minutos
    console.log('[Bybit] Trayendo velas históricas 30m...');
    klines30m = await fetchKlines('30', 200);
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
 * Detener el servicio
 */
function stopBybit() {
  console.log('[Bybit] Deteniendo servicio...');
  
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
  stopBybit,
  isConnected
};
