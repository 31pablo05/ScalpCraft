# Guía de ScalpCraft: instalación, configuración y uso para analizar BTC/USDT

Esta guía acompaña la versión 0.2.0. Explica qué cambió, qué hay que configurar
(spoiler: casi nada externo) y cómo usar las herramientas nuevas para saber
en qué horarios y condiciones la estrategia tiene ventaja.

---

## 1. Qué cambió en esta versión

Incluye todos los arreglos de la auditoría anterior (el diario ahora guarda de verdad,
Claude usa un modelo vigente, el semáforo es coherente con la dirección, panel de ventaja)
y suma lo necesario para **juntar datos y medir probabilidades por horario**:

| Novedad | Para qué sirve |
|---|---|
| **Backtest** sobre meses de historia de Bybit | Re-evalúa el semáforo vela por vela y simula cada señal (entrada, stop en EMA 12, target 2:1, comisiones). Te da miles de casos en minutos en vez de esperar meses de trades manuales. |
| **Señales en vivo** (tabla `senales`) | Cada HOT/WARM que da el semáforo con la app abierta se guarda y se resuelve sola (¿tocó target o stop primero?), la hayas operado o no. |
| **Horarios y sesiones** | Todo se agrupa por franja de 2 h en hora argentina, por sesión (Asia, Londres, Londres+NY, Nueva York, fuera de sesión) y por día. Las sesiones siguen el horario de verano de Londres y NY automáticamente. |
| **Contexto en cada trade** | Hora ARG, sesión, volatilidad (ATR), distancia del stop, funding rate y open interest de Bybit, y MFE/MAE (cuánto fue a favor y en contra antes de cerrar). |
| **Panel "Horarios y probabilidades"** en Stats | Mapa de calor por franja horaria + tablas por sesión, día, ADX, volatilidad, funding, para backtest, señales y tus trades reales. |
| **Claude ve todo eso** | El análisis de estadísticas ahora recibe también las señales y el último backtest. |
| **S/R y veto persisten** | El filtro S/R manual y el veto del día ya no se pierden al reiniciar (el veto vence a medianoche). |
| **Tests** | `npm test` prueba sesiones, simulación, comisiones, diario y señales. |

---

## 2. Instalar los archivos del zip

1. **Cerrá la app** si está abierta.
2. **Hacé una copia de tu base de datos** por las dudas: copiá la carpeta `data/` entera a otro lado.
3. Descomprimí el zip **en la raíz del proyecto** (donde está `package.json`) y aceptá reemplazar.
   El zip **no trae** la carpeta `data/`, así que tu historial no se toca.
4. En una terminal dentro del proyecto:

   ```bash
   npm install
   npm run rebuild-native
   npm run dev
   ```

   `rebuild-native` compila SQLite para Electron. Si alguna vez ves el error
   *"was compiled against a different Node.js version"*, volvé a correrlo.

La base de datos **se migra sola** al abrir: agrega las columnas y tablas nuevas sin borrar nada.

> Alternativa con Git: en vez del zip, podés mergear el Pull Request en GitHub y hacer `git pull`.
> Es lo mismo, pero queda el historial de cambios.

---

## 3. ¿Hay que configurar algo externo?

| Servicio | ¿Hace falta? | Qué hacer |
|---|---|---|
| **Base de datos** | No | Es SQLite local (`data/scalpcraft.db`). No hay servidor, cuenta ni contraseña. Solo hacé backup copiando `data/` de vez en cuando (ideal: una vez por semana a Google Drive o un pendrive). |
| **Bybit (datos de mercado)** | No | Velas, funding y open interest salen de la API **pública**. No hace falta cuenta ni API key. Necesitás internet sin bloqueo a `api.bybit.com` y `stream.bybit.com`. |
| **Bybit (operar en demo)** | Sí, una cuenta | Creá cuenta en bybit.com y usá **Demo Trading** (desde el menú de tu perfil). La app **no** opera sola ni pide API keys de trading: vos ejecutás en Bybit y registrás en la app. Es a propósito: nada de riesgo de órdenes automáticas. |
| **Claude (análisis IA)** | Sí, para la Fase 4 | Creá una API key en console.anthropic.com → *API Keys*. Copiá `.env.example` a `.env` y pegala en `CLAUDE_API_KEY=`. Cargá algo de crédito (con Haiku cada análisis cuesta centavos). |
| **Vercel / hosting** | No | Es una app de escritorio, no se despliega. |

Archivo `.env` mínimo:

```env
CLAUDE_API_KEY=sk-ant-tu-clave
# CLAUDE_MODEL=claude-haiku-5-5   (opcional)
```

El `.env` **nunca** se sube a GitHub (ya está en `.gitignore`).

---

## 4. Cómo empezar a analizar BTC/USDT (plan de trabajo)

### Paso 1 — Correr el backtest (hoy)

Desde la app: **Stats → Backtest sobre el historial de Bybit → 180 días → Correr backtest**.
O desde la terminal (no hace falta abrir la app):

```bash
npm run backtest -- --dias 180
npm run backtest -- --dias 180 --solo-hot
npm run backtest -- --dias 180 --stop vela
npm run backtest -- --dias 180 --ratio 3
```

La primera vez descarga el historial (1–3 minutos); después usa la caché en `data/historico/`.
Los resultados quedan en `data/backtests/` y la app muestra el último.

**Cómo leerlo:**
- **Expectativa (R neto)** es lo que importa: cuánto ganás en promedio por cada 1R arriesgado, comisiones incluidas. Positiva = la estrategia gana plata en ese grupo.
- **✓ confiable** = 30+ operaciones y t > 2 (difícil que sea suerte). Un grupo sin ✓ es una pista, no una conclusión.
- **Gris en el mapa de franjas** = menos de 30 casos.
- Mirá la línea **"la comisión se come X R por operación"**. Si es más de ~0.4R, tus stops son demasiado chicos para la comisión: probá `--stop vela` o menos apalancamiento con stops más amplios.

### Paso 2 — Dejar la app abierta en tus horarios (2–4 semanas)

Cada HOT/WARM se registra y se resuelve solo. Esto confirma (o desmiente) el backtest con mercado real
y con tu filtro S/R puesto. En **Stats → Señales en vivo** vas a ver lo mismo que en el backtest, pero real.
Fijate especialmente en **"Las que operaste vs las que dejaste pasar"**: dice si tu criterio suma o resta.

### Paso 3 — Operar en demo solo en las franjas buenas

Cuando una franja tenga ✓ en el backtest **y** expectativa positiva en las señales en vivo, esa es tu ventana.
Registrá cada trade en la app (entrada, stop, target, margen, apalancamiento) y cerralo desde ahí.

### Paso 4 — Pedirle a Claude el análisis

Con 30+ trades o 50+ señales resueltas, usá **Analizar estadísticas**. Claude recibe tus trades,
las señales y el último backtest, y te dice qué horarios y condiciones conviene operar o evitar.

### Criterio para pasar a real (sin cambios)

≥ 50 trades demo en ≥ 4 semanas, expectativa > +0.15R, rango probable del winrate por encima del de
breakeven, profit factor > 1.3 y menos de 10% de trades fuera de plan.

---

## 5. Limitaciones que conviene tener presentes

- El backtest **no evalúa la Estructura S/R** (es manual): el score máximo ahí es 85. Las señales en vivo sí la incluyen.
- Si en una misma vela de 5m se tocan stop y target, se cuenta como **stop** (no se puede saber el orden). Es pesimista a propósito.
- Sin slippage. En momentos de noticias el precio real puede ser peor.
- Resultado pasado no garantiza resultado futuro: el mercado cambia de régimen. Repetí el backtest cada mes.

---

## 6. Lo que falta todavía (por prioridad)

1. **Mergear los cambios** (el Pull Request o el zip). `main` en GitHub sigue con el código viejo sin los arreglos.
2. **Calendario macro automático para el veto**: hoy el veto es manual. Se puede cargar una tabla con las fechas de CPI, FOMC y NFP del mes y que el veto se active solo 30 min antes y después.
3. **Unificar los pesos del semáforo**: los pesos que usa el cálculo están fijos en `electron/services/semaphore.js` (cierre 2.0, cruce 1.5…) y la tabla `config_pesos` de la base no se usa. Recién conviene tocarlos con ~100 trades o con lo que muestre el backtest por filtro.
4. **Niveles S/R automáticos** (máximos/mínimos del día anterior, swings, números redondos) para que el backtest también los evalúe.
5. **Filtro de horario en el semáforo**: cuando el backtest y las señales marquen franjas malas con ✓, sumar un 7º filtro que ponga rojo en esos horarios.
6. **Estrategia 2 (Fibonacci)**: el backtester ya está armado para probar una segunda estrategia con la misma simulación.
7. **Técnico**: subir Electron (la 30 ya no recibe parches de seguridad; requiere probar que better-sqlite3 compile con la versión nueva), agregar Content-Security-Policy a la ventana y backup automático de la base.

---

## 7. Comandos útiles

| Comando | Qué hace |
|---|---|
| `npm run dev` | Abre la app en modo desarrollo |
| `npm run rebuild-native` | Recompila SQLite para Electron (después de `npm install`) |
| `npm run backtest -- --dias 180` | Backtest desde la terminal |
| `npm test` | Corre los tests. Los de base de datos necesitan SQLite compilado para Node (`npm rebuild better-sqlite3`); si no, se saltean solos. Después corré `npm run rebuild-native` para volver a usar la app. |
