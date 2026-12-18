# Guía de ScalpCraft v0.3: instalación, uso y plan de testeo en Bybit demo

La idea de la app: **vos no decidís cuándo entrar ni cuándo salir.** La app filtra el mercado con la
estrategia, te dice ENTRAR con los precios exactos, vigila el trade y te dice SALIR. Vos ejecutás en
Bybit y registrás. Así se neutralizan las sensaciones.

---

## 1. Qué hay de nuevo en la v0.3

| Novedad | Qué ves en la app |
|---|---|
| **Tarjeta "Qué hacer ahora"** (arriba a la derecha) | Una palabra grande: **ESPERAR**, **ENTRAR LONG/SHORT**, **EN OPERACIÓN**, **SALIR** o **NO OPERAR HOY**, con el motivo. |
| **Plan completo al entrar** | Entrada, stop, take profit, cantidad en BTC, margen, cuánto perdés si toca el stop y cuánto ganás neto si toca el TP. Botón **"Cargar este plan en el registro"** que completa el formulario solo. |
| **Líneas en el gráfico** | Entrada (celeste), STOP (rojo) y TAKE PROFIT (verde). Punteadas mientras es una sugerencia, sólidas cuando el trade está abierto. |
| **Marcas en las velas** | Flechas en cada señal del semáforo (verde = llegó al TP, roja = tocó el stop, amarilla = en curso) y círculos en tus trades. Se prenden y apagan con el botón **◉ Señales**. |
| **Vigilancia del trade abierto** | Cada segundo compara el precio con tu stop y TP. Cuando toca uno, o pasan 3 horas, cambia a **SALIR**. |
| **Avisos** | Notificación de Windows y sonido distinto para ENTRAR (dos tonos agudos) y SALIR (tres tonos graves), aunque la app esté minimizada. |
| **Gestor de riesgo** (botón ⚙ Riesgo) | Riesgo por trade, meta diaria, pérdida máxima, máximo de trades y corte tras pérdidas seguidas. Cuando llegás a un límite, la tarjeta pasa a **NO OPERAR HOY**. |
| **Stop mínimo 0.15%** | Antes aceptaba stops desde 0.08%. Con eso, un TP 2:1 dejaba apenas 0.26R neto por la comisión. Ahora esas señales se dejan pasar. El backtest usa el mismo criterio (`--min-stop` para probar otros). |

Las reglas del asistente son **exactamente las del backtest** (stop junto a la EMA 12, TP 2:1,
cierre a las 3 horas). Lo que mide el backtest es lo que la app te pide hacer.

---

## 2. Instalar el zip

1. Cerrá la app y **copiá la carpeta `data/`** a otro lado (backup del historial).
2. Descomprimí el zip en la raíz del proyecto (donde está `package.json`) y reemplazá todo.
   El zip no trae `data/`, así que tu historial no se toca.
3. En la terminal:

   ```bash
   npm install
   npm run rebuild-native
   npm run dev
   ```

La base de datos se actualiza sola al abrir.

> **Ojo con Git:** en tu último push se volvieron a subir `data/scalpcraft.db-shm` y `data/scalpcraft.db-wal`.
> Son archivos de trabajo de la base de datos y no deberían estar en GitHub. Para sacarlos del repo
> sin borrarlos de tu PC: `git rm --cached data/scalpcraft.db-shm data/scalpcraft.db-wal` y después commit.
> El `.gitignore` ya los excluye para que no vuelvan a entrar.

---

## 3. Configuración externa

| Servicio | ¿Hace falta? | Qué hacer |
|---|---|---|
| Base de datos | No | SQLite local en `data/scalpcraft.db`. Hacé backup copiando `data/` una vez por semana. |
| Datos de Bybit | No | Velas, funding y open interest salen de la API pública. No hace falta API key. |
| Cuenta demo de Bybit | Sí | En bybit.com, desde tu perfil, entrá a **Demo Trading**. Te dan saldo ficticio en USDT. Operás el par real BTCUSDT perpetuo con precios reales. |
| Claude | Sí, para los análisis | API key de console.anthropic.com en el `.env` (`CLAUDE_API_KEY=...`). |

---

## 4. Plan de testeo (paso a paso)

### Paso 0 — Verificar que todo funciona (15 minutos)

- [ ] `npm test`: tienen que pasar los 23 tests. Los de base de datos necesitan `npm rebuild better-sqlite3`. Después corré `npm run rebuild-native` para volver a usar la app.
- [ ] `npm run dev`: abre la app y arriba a la derecha dice **"● Bybit conectado"**.
- [ ] El precio del gráfico se mueve cada segundo y coincide con el de Bybit.
- [ ] La tarjeta "Qué hacer ahora" muestra ESPERAR con "Qué falta".
- [ ] Tocá **⚙ Riesgo**, poné tu saldo demo real y guardá.
- [ ] Cambiá a 30m y volvé a 5m: el gráfico carga en las dos vistas.
- [ ] Activá el veto: la tarjeta pasa a NO OPERAR. Desactivalo.
- [ ] Probá una notificación: registrá a mano un trade de prueba con el stop muy cerca del precio y esperá a que la tarjeta diga SALIR. Después borralo o cerralo.

### Paso 1 — Backtest (hoy mismo)

```bash
npm run backtest -- --dias 180
npm run backtest -- --dias 180 --solo-hot
npm run backtest -- --dias 180 --stop vela
npm run backtest -- --dias 180 --ratio 3
```

También desde la app: **Stats → Correr backtest**. Anotá:
- La **expectativa general** (R neto). Si es negativa con HOT, **no operes todavía**: hay que ajustar la estrategia primero, no la ejecución.
- Las **franjas con ✓** y expectativa positiva: esos son tus horarios.
- Cuánta R se come la comisión por operación.

### Paso 2 — Semana 1 y 2: observar sin operar

Dejá la app abierta en tus franjas buenas. **No operes**: mirá cómo aparecen las señales y si
llegan al TP o al stop. Las flechas del gráfico y **Stats → Señales en vivo** lo registran solo.
El objetivo es que las señales en vivo confirmen lo que dijo el backtest.

### Paso 3 — Semana 3 en adelante: operar en demo

Solo cuando la tarjeta diga **ENTRAR**:

1. Tocá **"Cargar este plan en el registro"**.
2. En Bybit demo, abrí una orden **a mercado** con la **cantidad en BTC** que dice la tarjeta y el apalancamiento configurado.
3. En la misma orden, cargá **Take Profit** y **Stop Loss** con los precios de la tarjeta. Así Bybit cierra solo aunque no estés mirando.
4. Ajustá en el formulario la entrada al precio real que te dio Bybit y tocá **Registrar entrada**.
5. No toques nada más. Cuando la tarjeta diga **SALIR** (o Bybit cierre por TP o SL), registrá la salida con el PnL real de Bybit.
6. Si la tarjeta dice **NO OPERAR HOY**, cerrá la app. Es parte de la estrategia.

### Paso 4 — Revisión semanal

Los domingos: **Stats → Analizar estadísticas** con Claude. Revisá expectativa, franjas y si
seguiste el plan. **No cambies reglas a mitad de semana.**

### Criterio para pasar a real

≥ 50 trades demo en ≥ 4 semanas, expectativa > +0.15R, rango del winrate por encima del de
breakeven, profit factor > 1.3 y menos de 10% de trades fuera de plan.

---

## 5. Sobre la meta de 2–4 USDT por día (cuentas honestas)

- El tamaño se calcula para que un stop te cueste exactamente el **riesgo por trade** (1.5 USDT por defecto), comisiones incluidas.
- Por la comisión, un TP 2:1 **no deja 2× el riesgo**. Con stop a 0.20% deja ~1.4 USDT netos; con stop a 0.40%, ~2 USDT.
- Con 3 trades por día y una expectativa de +0.2R, el promedio es ~0.9 USDT/día. Para 3 USDT/día hace falta **más riesgo por trade o más ventaja**, no más trades.
- Por eso el orden es: primero el backtest y las señales demuestran ventaja, **después** se sube el riesgo por trade de a poco.
- Recomendación: riesgo por trade de **0.5–1% del capital**. Con 300 USDT, eso es 1.5–3 USDT por trade.

---

## 6. Lo que falta todavía (por prioridad)

1. **Conectar la cuenta demo de Bybit por API** (Bybit tiene un servicio de [Demo Trading](https://bybit-exchange.github.io/docs/v5/demo) con API propia). Con una API key de la cuenta demo, la app podría abrir la orden con TP y SL en un clic y registrar sola la entrada y la salida con el PnL exacto. Se eliminan los errores de tipeo y el registro manual. Es el próximo paso que recomiendo.
2. **Calendario macro para el veto automático** (CPI, FOMC, NFP): que el veto se active solo 30 minutos antes y después de cada dato.
3. **Unificar los pesos del semáforo**: los pesos fijos están en `semaphore.js` y la tabla `config_pesos` no se usa.
4. **Niveles S/R automáticos** (máximos y mínimos del día anterior, swings, números redondos), para que el backtest también los mida.
5. **Filtro de horario en el semáforo**: cuando haya franjas malas con ✓, que se pongan en rojo solas.
6. **Mover el stop a breakeven en +1R**, como regla opcional que se prueba primero en el backtest.
7. **Estrategia 2 (Fibonacci)** con el mismo backtester.
8. **Técnico**: subir Electron 30 (ya no recibe parches de seguridad), Content-Security-Policy y backup automático de la base.

---

## 7. Limitaciones

- El backtest no evalúa la Estructura S/R (es manual). Las señales en vivo sí la incluyen.
- Si stop y TP caen en la misma vela, se cuenta como stop (pesimista). No se simula slippage.
- La vigilancia del trade usa el precio de Bybit cada segundo. Si la app está cerrada no vigila: por eso el TP y el SL se cargan **en Bybit**.
- Resultado pasado no garantiza resultado futuro. Repetí el backtest cada mes.

---

## 8. Comandos

| Comando | Qué hace |
|---|---|
| `npm run dev` | Abre la app |
| `npm run rebuild-native` | Recompila SQLite para Electron (después de `npm install`) |
| `npm run backtest -- --dias 180` | Backtest desde la terminal (`--solo-hot`, `--stop vela`, `--ratio 3`, `--min-stop 0.1`) |
| `npm test` | Corre los tests |
