# Guía de prompts para Claude Code — TuAntojo Ruta

## Cómo usar esta guía

1. Crea el repositorio público en GitHub (ej. `tuantojo-ruta`), clónalo y copia **`AGENTS.md` y `CLAUDE.md` en la raíz**.
   `AGENTS.md` contiene todas las reglas; `CLAUDE.md` solo lo importa con la línea `@AGENTS.md`, porque Claude Code
   lee `CLAUDE.md` automáticamente en cada sesión pero no `AGENTS.md`. Así las restricciones (sin `async/await`,
   sin librerías, rutas `./`) se mantienen aunque cada integrante trabaje en su propia computadora o con otro agente.
   Si hay que cambiar una regla, se edita **solo `AGENTS.md`**.
2. Abre Claude Code en la carpeta del repo y pega los prompts **en orden**, uno por fase.
   Al terminar cada fase: prueba lo que reporta, revisa el código y **haz el commit tú mismo**.
3. Recomendación de reparto: cada integrante ejecuta (o al menos revisa línea por línea) la fase de su módulo
   y hace sus commits. Así el historial refleja el trabajo real **y** cada quien llega preparado al interrogatorio
   individual de 90 segundos.
4. Para la Fase 0 usa **modo plan** (Shift+Tab hasta “plan mode”) para revisar el plan antes de que escriba código.

Las fases ya están en orden de dependencias. Fíjate en que la Fase 3 es la del **Integrante 4** y la Fase 4 la del **Integrante 3**:
la lógica de negocio va antes que la sincronización porque el backend y el asistente de visita la reutilizan.

---

## Fase 0 — Análisis, plan y andamiaje (todo el equipo)

```
Lee AGENTS.md completo. Es la especificación y las reglas no negociables de este proyecto.

Primero, SIN escribir código:
1. Haz una matriz de trazabilidad: cada requisito del enunciado (restricciones 1–3, módulos de los
   4 integrantes, 5 entidades, RN-01 a RN-07, secciones 4.A–4.D, entregables y la demo de defensa)
   → archivo(s) y función(es) donde se implementará.
2. Lista las ambigüedades que detectes y la decisión que propones para cada una (además de las que
   ya están en AGENTS.md).
3. Muéstrame el plan por fases y espera mi aprobación.

Después de que apruebe:
- Crea la estructura de carpetas de la sección 2.1, `.nojekyll`, `js/config.js` completo,
  `js/utilidades.js` (uuid v4 con respaldo si no existe crypto.randomUUID, fecha local MX,
  formato de moneda MXN, fetchConTimeout con new Promise + AbortController), y
  `tools/verificar-restricciones.js` según la sección 1.4 (con un pequeño autotest que demuestre
  que detecta un archivo de ejemplo con `await`).
- Crea el backend completo de la sección 7 (server.js sin dependencias, seed.json con ≥ 8 tiendas
  y ≥ 35 productos, README de despliegue). Deja la revalidación de reglas preparada para importar
  `../js/reglas-negocio.js` cuando exista (de momento un stub que acepta todo, marcado con TODO).
- Genera las imágenes de productos (SVG sencillos con el nombre del dulce y un color por categoría)
  y `img/placeholder-producto.svg`.
- Ejecuta el verificador y levanta el backend localmente; prueba cada endpoint con curl
  (incluye el POST duplicado para comprobar la idempotencia) y repórtame los resultados.
```

---

## Fase 1 — Integrante 1: App Shell, manifest, instalabilidad y Cache API

```
Implementa el módulo del Integrante 1 según AGENTS.md secciones 5.A, 5.B y 6.

Entregables:
1. index.html (App Shell) con todas las meta etiquetas de Android e iOS, el contenedor de vistas,
   barra superior (conexión, pendientes, botón instalar) y navegación; css/styles.css mobile-first.
2. Router por hash en js/app.js que carga ./views/*.html con fetch y un selector de rol
   Preventista/Supervisor. Crea las vistas como esqueletos (las llenarán otras fases).
3. manifest.json completo, incluido `id`, ícono maskable y screenshots wide/narrow.
   Genera los PNG con un script Node sin dependencias (tools/generar-iconos.js usando zlib) y
   verifica que las dimensiones reales coincidan con las declaradas.
4. js/instalacion.js: beforeinstallprompt con botón propio (Android/Chrome), appinstalled,
   detección iOS no-standalone con tarjeta “Compartir → Agregar a inicio”.
5. sw.js con: precaché del App Shell (lista explícita; verifica con un script que cada ruta exista),
   Cache First para el shell y navegaciones, Cache First con TTL (x-sw-timestamp) para
   establecimientos (24h) y productos (12h), Cache First + TTL + FIFO de 30 para img/productos,
   Network First con timeout para el historial, nada de interceptar POST, limpieza de versiones en
   activate con Promise.all, flujo de actualización con banner + SKIP_WAITING por postMessage
   (sin skipWaiting automático). Deja preparado `importScripts` y el listener `sync` vacío con TODO
   para la Fase 3.
6. Vista “Almacenamiento”: navigator.storage.estimate(), tamaño y número de entradas por caché,
   botón persist() por clic, alerta de cuota y botón para limpiar la caché de imágenes.

Comenta en sw.js, con lenguaje de defensa: por qué cada estrategia, cómo se calcula el TTL, qué pasa
si el TTL expiró y no hay red, y cómo funciona la expulsión FIFO.

Al final: corre el verificador y dame una lista de pruebas manuales en Chrome DevTools
(Application → Manifest sin advertencias, Service Workers, Cache Storage; Network → Offline;
cómo demostrar el FIFO cargando más de 30 imágenes y cómo demostrar el TTL bajándolo a 1 minuto en config.js).
```

---

## Fase 2 — Integrante 2: IndexedDB + patrón Outbox

```
Implementa el módulo del Integrante 2 según AGENTS.md secciones 3.2, 4 (RN-07) y 5.C.

Entregables:
1. js/db-helper.js (self.DB), cargable en página y en el SW, sin window/document:
   - abrir() singleton con onupgradeneeded (stores catalogos, outbox_visitas, bitacora_local con
     sus índices), onblocked y onversionchange.
   - Cada operación resuelve en tx.oncomplete y rechaza en tx.onerror / tx.onabort.
     Deja un comentario visible "// DEFENSA: aquí se garantiza tx.oncomplete" en el helper genérico.
   - Toda la API de la sección 5.C, incluyendo actualizarVisita/eliminarVisita que rechazan registros
     'sincronizado' (RN-07) y purgarSincronizadas() con cursor sobre el índice en UNA transacción.
   - Manejo de QuotaExceededError con un error legible.
2. Carga de catálogos: al abrir la app con red, GET establecimientos y productos (pasan por el SW),
   guardarCatalogo() en IndexedDB; la UI siempre lee de IndexedDB (así funciona en modo avión).
3. js/sync-core.js (self.SyncCore) con enviarVisita() y procesarOutbox() tal como describe 5.C
   (envío secuencial, re-verificación de 'pendiente' antes de cada POST, 2xx/duplicado → sincronizado,
   red/timeout/5xx → sigue pendiente con intentosSync++, 4xx → error con ultimoError).
   Todavía NO lo conectes al evento sync (eso es la Fase 3).
4. Vista bitácora (#/bitacora): listado por estado, candado en sincronizadas, reintentar/eliminar solo
   en pendiente/error, "Purgar Historial Sincronizado" con modal de confirmación y "Sincronizar ahora".
5. Una página de pruebas temporal o un panel "Diagnóstico" que permita crear una visita de ejemplo y
   ver los tres stores (para que yo pueda verificarlo en DevTools → IndexedDB).

Al final: corre el verificador y explícame, en 6–8 viñetas, el ciclo de vida de una visita en los
stores y por qué RN-07 se cumple también en la capa de datos y no solo en la UI.
```

---

## Fase 3 — Integrante 4: reglas de negocio, pedido y panel

```
Implementa el módulo del Integrante 4 según AGENTS.md secciones 4 y 6.

Entregables:
1. js/reglas-negocio.js con patrón UMD (self.Reglas en navegador, module.exports en Node), funciones
   puras y sin acceso al DOM:
   calcularPartida (RN-03), calcularPedido (centavos internos), validarCredito (RN-04),
   validarMinimos (mínimo de compra, stock, cantidades), evaluarGeocerca (RN-02, usa Haversine),
   validarEvidenciaPresencia (RN-01, Plan B + código de tienda), validarAnaquel (RN-05),
   validarVisita() central que agrega todos los errores con su código RN.
2. tests/reglas-negocio.test.js con node:assert y SIN librerías: casos límite de cada regla
   (cantidad = minimoMayoreo - 1, = minimoMayoreo; total = limiteCredito y +0.01; distancia 149/150/151 m;
   precisión 50 vs 51 m; vacio/invadido sin foto; Plan B con código inválido, inactivo y de otra tienda;
   tienda inactiva; pedido bajo el mínimo; cantidad > stock).
3. Conecta la revalidación real en backend/server.js (reemplaza el stub de la Fase 0): el servidor
   recalcula precios desde su catálogo e ignora los enviados; responde 422 con errores.
4. Pasos 1, 3 y 5 del asistente de visita en #/visita: selección de tienda, pedido con precio NO editable
   (texto, no input), tipo de precio visible (unitario/mayoreo), total en vivo, opción crédito que se
   deshabilita con explicación cuando se excede el límite, y resumen con checklist RN y botón
   "Cerrar visita" deshabilitado mientras haya errores. Los pasos 2 (GPS) y 4 (cámara) quedan como
   marcadores con datos simulados claramente etiquetados como TEMPORALES.
5. Panel de supervisión #/supervisor con los indicadores del día de la sección 6 (barras en CSS/SVG),
   consolidado por SKU para almacén y fuente de datos visible (local vs servidor + hora).

Al final: corre los tests y el verificador, y muéstrame la salida.
```

---

## Fase 4 — Integrante 3: Background Sync, postMessage, fallback iOS, cámara y GPS

```
Implementa el módulo del Integrante 3 según AGENTS.md secciones 5.C y 5.D.

Entregables:
1. sw.js: importScripts de config, utilidades, db-helper y sync-core; listener 'sync' para la etiqueta
   'sync-visitas' con event.waitUntil, rechazo para reintento cuando quedan pendientes por red,
   manejo de event.lastChance y notificación a TODOS los clientes con postMessage (SYNC_INICIO,
   SYNC_RESULTADO). Listener 'message' para los mensajes de página → SW de la sección 5.C.
2. js/sync-cliente.js: flujo completo al cerrar visita (POST inmediato → si falla, encolar +
   registration.sync.register('sync-visitas')), y las 4 capas anti-condiciones de carrera
   (una sola ruta por navegador, navigator.locks o bandera, re-verificación, idempotencia).
   Fallback sin SyncManager: 'online', arranque de la app y visibilitychange→visible.
   Escucha de navigator.serviceWorker 'message' que refresca contador, bitácora y muestra toast.
3. Componente reutilizable de tarjeta de Pre-Permiso (js/vistas/pre-permiso.js) usado por ambos sensores.
4. js/geo-helper.js y js/camera-helper.js exactamente con la API de 5.D. La cámara: <video autoplay
   playsinline muted>, alternar frontal/trasera con track.stop() de todas las pistas, captura a canvas
   oculto 800 px / JPEG 0.7 mostrando el peso en KB, detener al salir de la vista, en
   visibilitychange→hidden y en pagehide, y respaldo <input type="file" capture="environment">
   que pasa por el mismo canvas.
5. Reemplaza los marcadores TEMPORALES de los pasos 2 y 4 del asistente por el flujo real:
   pre-permiso → GPS → resultado con distancia, precisión y bandera (en_sitio / fuera_rango + motivo /
   manual + Plan B), y pre-permiso → cámara → foto obligatoria si vacio/invadido.
6. Comprueba con búsqueda en el código que NO hay llamadas a getCurrentPosition, watchPosition ni
   getUserMedia fuera de manejadores de clic, y repórtame dónde están.

Al final: corre el verificador y dame el procedimiento de prueba en DevTools
(Application → Background Services → Background Sync para registrar eventos; Service Workers →
botón "Sync" con la etiqueta sync-visitas; Network → Offline; Sensors → Location para simular
coordenadas dentro y fuera de los 150 m).
```

---

## Fase 5 — Integración y ensayo del flujo de la defensa

```
Revisa la integración completa y simula el guion de la defensa paso a paso, leyendo el código
(no supongas):

1. Primera carga con red: precaché, catálogos en IndexedDB, imágenes en caché.
2. Instalación (Android con botón propio; iOS con instrucciones).
3. Modo avión: abrir la app instalada, que cargue shell, vistas, catálogo e imágenes sin red.
4. Visita completa: GPS (o Plan B si no hay señal en interiores), pedido con mayoreo y crédito
   bloqueado por límite, foto de anaquel con pre-permiso, cierre → guardado 'pendiente'.
5. Cerrar la PWA, quitar modo avión → evento sync con la app cerrada (Android) → el servidor
   recibe la visita → el panel del supervisor en la laptop la muestra.
6. Mismo escenario en iPhone (fallback al reabrir la app).

Para cada paso: dime qué archivo/función interviene, qué podría fallar y corrígelo. Revisa
especialmente: rutas relativas bajo un subdirectorio de GitHub Pages, que cada archivo del precaché
exista, que un TTL vencido sin red sirva la copia vieja, que no haya doble envío entre sync y online,
que la cámara se libere siempre, CORS entre GitHub Pages y el backend, y el tamaño del cuerpo con foto.
```

---

## Fase 6 — Auditoría final contra el enunciado, README y despliegue

```
Haz una auditoría final estricta:
1. Tabla de cumplimiento requisito por requisito del enunciado (sección 1.x, RN-01..RN-07, 4.A–4.D,
   entregables) con estado ✅/⚠️/❌ y archivo:línea como evidencia. Corrige todo lo que no sea ✅
   o explícame por qué no se puede.
2. Corre verificar-restricciones, los tests y un chequeo de que cada ruta referenciada en HTML,
   manifest y precaché existe (sin 404).
3. Escribe README.md (entregable): descripción, arquitectura (diagrama en texto), arquitectura de
   IndexedDB (stores, keyPath, índices, estados, ciclo de vida, RN-07), estrategias de caché (tabla con
   TTL, FIFO, versionado), sincronización (Background Sync, fallback iOS, prevención de duplicados),
   hardware ético, decisiones de diseño ante ambigüedades, cómo correr local, URL de producción,
   reparto de módulos por integrante y limitaciones conocidas (p. ej. iOS no tiene Background Sync).
4. Guíame para desplegar: backend en un servicio con HTTPS, actualizar API_BASE en config.js y el
   origen permitido en CORS, subir APP_VERSION, activar GitHub Pages (rama main, carpeta raíz) y
   validar en Chrome DevTools → Application que no haya advertencias.
```

---

## Fase 7 — Material para el interrogatorio individual

```
Crea docs/defensa/integrante-1.md … integrante-4.md. Para cada módulo:
- Mapa del código: archivo → función → qué requisito cumple (con número de línea).
- Explicación en 5 viñetas que se pueda decir en 90 segundos.
- 8 preguntas probables con respuesta corta y la línea de código que la respalda. Incluye las del
  enunciado: dónde se garantiza tx.oncomplete, cómo funciona la expiración TTL, por qué playsinline
  en iOS, cómo se evita duplicar envíos entre sync y online.
- 4 modificaciones en vivo probables y exactamente qué cambiar (ej. TTL a 1 minuto, FIFO a 5
  imágenes, radio de geocerca a 50 m, calidad JPEG a 0.5, agregar un estado de exhibidor) y cómo
  demostrar el efecto.
- 3 diagnósticos en vivo (ej. "la visita no se sincroniza", "el catálogo no aparece offline",
  "la cámara sigue encendida") con los pasos en DevTools.
```

---

## Prompts de apoyo (cuando algo falle)

**Revisión de restricciones**
```
Ejecuta node tools/verificar-restricciones.js y además revisa manualmente todo el repo buscando
asincronía disfrazada o librerías externas. Lista cualquier hallazgo y corrígelo.
```

**Depurar sincronización**
```
La visita se queda en 'pendiente' después de recuperar la red. Traza el camino completo
(sync-cliente → registro del sync → evento sync en sw.js → SyncCore → fetch → actualización en
IndexedDB → postMessage) y dime en qué punto se corta. Agrega logs temporales con prefijo [SYNC]
y dime cómo leerlos en chrome://inspect para el Service Worker.
```

**Depurar offline**
```
En modo avión la app muestra error en <vista/recurso>. Revisa si está en el precaché, si la ruta es
relativa, si el SW controla la página (navigator.serviceWorker.controller) y si la estrategia de esa
ruta tiene respaldo sin red.
```
