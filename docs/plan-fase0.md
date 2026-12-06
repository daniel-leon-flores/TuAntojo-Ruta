# Fase 0 — Plan, trazabilidad y decisiones

> Documento de trabajo del equipo. Resume **dónde** se implementa cada requisito del enunciado y
> **qué decidimos** cuando el enunciado no es explícito. Se actualiza al cerrar cada fase.

## 1. Matriz de trazabilidad

### 1.1 Restricciones arquitectónicas

| Requisito | Dónde se cumple | Cómo se verifica |
|---|---|---|
| R1 · 100 % JavaScript vanilla, sin frameworks ni librerías PWA/BD | Todo el repo; IndexedDB con wrapper propio (`js/db-helper.js`), caché con Cache API directa (`sw.js`) | `tools/verificar-restricciones.js` (librerías en `src=`, `require(`, `importScripts(`, scripts externos, dependencias en `package.json`) |
| R2 · Cero `async/await`; solo `new Promise`, `.then`, `.catch`, `Promise.all` | Todo el repo (frontend, `sw.js`, backend, tools, tests) | `tools/verificar-restricciones.js` (palabras clave, `Promise.race/allSettled/any`, `.finally(`) |
| R3 · GitHub Pages, HTTPS, rutas `./` | `index.html`, `manifest.json`, `sw.js`, `js/app.js`, `.nojekyll` | `verificar-restricciones` (rutas absolutas) + `tools/verificar-rutas.js` (cada ruta existe) + `tools/servidor-estatico.js` (simula el subdirectorio `/tuantojo-ruta/`) |

### 1.2 Módulos por integrante

| Integrante | Archivos | Fase |
|---|---|---|
| 1 · App Shell, Cache API, instalabilidad | `index.html`, `css/styles.css`, `manifest.json`, `sw.js`, `js/app.js`, `js/ui.js`, `js/instalacion.js`, `js/vistas/inicio.js`, `js/vistas/almacenamiento.js`, `views/*.html`, `tools/generar-iconos.js`, `tools/verificar-rutas.js` | 1 |
| 2 · IndexedDB + Outbox | `js/db-helper.js` (`self.DB`), `js/sync-core.js` (`self.SyncCore`), `js/catalogos.js`, `js/vistas/bitacora.js`, panel Diagnóstico | 2 |
| 3 · Background Sync + hardware | `sw.js` (evento `sync`, `message`), `js/sync-cliente.js`, `js/geo-helper.js` (`self.Geo`), `js/camera-helper.js` (`self.Camara`), `js/vistas/pre-permiso.js` | 4 |
| 4 · Reglas de negocio + panel | `js/reglas-negocio.js` (`self.Reglas`, UMD), `tests/reglas-negocio.test.js`, `js/vistas/visita.js` (pasos 1, 3, 5), `js/vistas/supervisor.js`, revalidación en `backend/server.js` | 3 |

### 1.3 Entidades

| Entidad | Local | Archivo / función |
|---|---|---|
| `Establecimientos` | Cache API `ta-catalogos-v1` (TTL 24 h) + IndexedDB `catalogos` (`tipo: 'establecimiento'`) | `sw.js` → `cacheFirstConTTL()`; `DB.guardarCatalogo()` |
| `Productos` | Cache API `ta-catalogos-v1` (TTL 12 h) + IndexedDB `catalogos` (`tipo: 'producto'`) | Ídem |
| `Pedidos` | `outbox_visitas` → `visita.pedido` | `Reglas.calcularPedido()`, `DB.encolarVisita()` |
| `ObservacionesAnaquel` | `outbox_visitas` → `visita.observacionesAnaquel` | `Reglas.validarAnaquel()`, `Camara.capturar()` |
| `RegistroVisita` | `outbox_visitas` → `visita.registroVisita` (+ resumen en `bitacora_local`) | `Geo.solicitar()`, `Reglas.evaluarGeocerca()` |

Semilla del servidor: `backend/data/seed.json` (9 tiendas, 40 productos).

### 1.4 Reglas de negocio

| Regla | Lógica pura | UI | Servidor |
|---|---|---|---|
| RN-01 Evidencia de presencia | `Reglas.validarEvidenciaPresencia()` | Paso 2 del asistente (pre-permiso GPS / Plan B) | `server.js` → `revalidarVisita()` |
| RN-02 Geocerca 150 m, precisión ≤ 50 m | `Reglas.evaluarGeocerca()` + `Geo.distanciaMetros()` (Haversine) | Paso 2 (distancia, precisión, bandera, motivo) | Ídem |
| RN-03 Precio por volumen | `Reglas.calcularPartida()` | Paso 3 (precio como texto, tipo de precio visible) | Recalcula desde su catálogo |
| RN-04 Límite de crédito | `Reglas.validarCredito()` | Paso 3 (opción crédito deshabilitada con explicación) | Ídem |
| RN-05 Foto obligatoria | `Reglas.validarAnaquel()` | Paso 4 (cámara con pre-permiso) | Ídem |
| RN-06 Canvas 800 px / JPEG 0.7 | `Camara.capturar()` / `Camara.procesarArchivo()` | Paso 4 (peso en KB) | Límite de cuerpo 6 MB |
| RN-07 Inmutabilidad | `DB.actualizarVisita()` / `DB.eliminarVisita()` rechazan; `DB.purgarSincronizadas()` | Bitácora (candado, “Purgar Historial Sincronizado”) | Idempotencia por `idVisita` |

### 1.5 Requisitos técnicos 4.A – 4.D

| Requisito | Archivo → función |
|---|---|
| 4.A `manifest.json` standalone, `./`, PNG 192/512 | `manifest.json`, `tools/generar-iconos.js` |
| 4.A `beforeinstallprompt` + botón propio | `js/instalacion.js` → `alAnunciarInstalacion()`, `instalar()` |
| 4.A iOS: instrucciones, `apple-touch-icon`, `<video autoplay playsinline muted>` | `js/instalacion.js` → `esIOS()`, `mostrarInstruccionesIOS()`; `index.html`; `views/visita.html` (Fase 4) |
| 4.B App Shell Cache First | `sw.js` → `install` (`ARCHIVOS_APP_SHELL`), `cacheFirstShell()`, `respuestaNavegacion()` |
| 4.B Catálogos Cache First + TTL (`x-sw-timestamp`) | `sw.js` → `cacheFirstConTTL()`, `guardarConMarcaDeTiempo()`, `haExpirado()` |
| 4.B Imágenes TTL + FIFO 30 | `sw.js` → `cacheFirstImagen()`, `limitarCache()` |
| 4.B Historial Network First | `sw.js` → `networkFirst()` |
| 4.B Limpieza de versiones con `Promise.all` | `sw.js` → `activate` |
| 4.C Wrapper con `onupgradeneeded`, `tx.oncomplete`, `tx.onerror` | `js/db-helper.js` (Fase 2) |
| 4.C Outbox + `sync-visitas` | `js/sync-cliente.js`, `js/sync-core.js` (Fases 2 y 4) |
| 4.C Evento `sync` + `postMessage` + fallback `online` | `sw.js` (listener `sync`, `notificarClientes`), `js/sync-cliente.js` (Fase 4) |
| 4.D Sin sensores al cargar, pre-permiso, `track.stop()` | `js/vistas/pre-permiso.js`, `js/geo-helper.js`, `js/camera-helper.js` (Fase 4) |

### 1.6 Entregables y defensa

| Entregable | Dónde |
|---|---|
| Repo público con commits de los 4 | Cada integrante hace commit de su fase (ver [PROMPTS.md](PROMPTS.md)) |
| `README.md` (arquitectura IndexedDB + caché) | Fase 6 |
| GitHub Pages sin 404 ni advertencias | `tools/verificar-rutas.js` + DevTools → Application |
| Demo: instalar, modo avión, visita, cerrar, sync | Fase 5 (ensayo) |
| Interrogatorio individual | `docs/defensa/integrante-{1..4}.md` (Fase 7) |

## 2. Ambigüedades detectadas y decisión propuesta

(Se suman a las ya documentadas en `AGENTS.md`.)

1. **Perfiles sin autenticación.** El enunciado pide dos perfiles, no login. → Selector de rol guardado en
   `localStorage` (`ta-rol`); el `idPreventista` viene de `CONFIG.ID_PREVENTISTA_PREDETERMINADO` (editable después).
2. **“Cache API + IndexedDB” para catálogos.** → El SW guarda la *respuesta HTTP* con TTL; la app copia los datos a
   IndexedDB y **la UI siempre lee de IndexedDB**. Así el catálogo funciona offline aunque el TTL haya expirado.
3. **TTL de imágenes.** El enunciado no da valor. → 12 h (`TTL_IMAGENES_MS`), igual que productos.
4. **40 productos vs FIFO de 30.** → Es intencional para poder demostrar la expulsión. Offline, las imágenes
   expulsadas se reemplazan por `img/placeholder-producto.svg` (precacheado).
5. **Imágenes en SVG.** → Son ligeras y se generan con `tools/generar-imagenes-productos.js`; la estrategia de caché
   no depende del formato. Se pueden reemplazar por fotos reales con el mismo nombre de archivo.
6. **Qué es “historial” (Network First).** → `GET /api/visitas*` y `GET /api/consolidado*` del servidor. La bitácora
   local no pasa por el SW: lee IndexedDB.
7. **Catálogo vencido sin red.** → Se sirve la copia vencida (offline-first) y el SW avisa con
   `CATALOGO_DESACTUALIZADO`; nunca se deja al preventista sin catálogo.
8. **Precaché.** → Solo App Shell (HTML, CSS, JS, vistas, íconos, manifest, placeholder). No se precachean imágenes de
   productos (son dinámicas con FIFO) ni capturas de pantalla del manifest.
9. **Catálogo del servidor.** → `server.js` lee los catálogos de `seed.json` en cada arranque; `db.json` solo guarda
   visitas. Para la defensa basta editar las coordenadas de “Tienda Demo Aula” en `seed.json` y reiniciar.
10. **Persistencia del backend en la nube.** Los planes gratuitos tienen disco efímero. → Aceptable para la demo;
    `DATA_DIR` permite apuntar a un disco persistente si el servicio lo ofrece.
11. **Fechas.** → Se guardan en ISO (UTC); “visitas del día” y el consolidado se agrupan por día en
    `America/Mexico_City`.
12. **Folio local.** → `TA-<idPreventista>-<AAAAMMDD>-<consecutivo de 4 dígitos del día en el dispositivo>`.
13. **Visitas `pendiente`.** → Una vez cerrada, una visita no se edita en la UI (solo reintentar o eliminar). La capa de
    datos permite actualizar metadatos de sincronización de las `pendiente`/`error` y rechaza todo sobre `sincronizado`.
14. **API_BASE.** → Se decide por `hostname`: `localhost`/`127.0.0.1` → `http://<host>:3000`; cualquier otro → URL HTTPS
    de producción (se configura en la Fase 6).
15. **Desarrollo local fiel a GitHub Pages.** → `tools/servidor-estatico.js` sirve el repo en
    `http://localhost:5050/tuantojo-ruta/`, de modo que una ruta absoluta (`/js/...`) falla en local igual que en producción.
16. **iOS sin Background Sync.** → En iPhone la sincronización ocurre al **reabrir** la app (`online`, arranque o
    `visibilitychange`). Se documenta como limitación conocida y se demuestra así en la defensa.
17. **Actualizaciones del SW.** → Sin `skipWaiting()` automático: banner “Nueva versión disponible”. El precaché usa
    `cache: 'reload'` para no guardar archivos viejos de la caché HTTP de GitHub Pages (`max-age=600`).

## 3. Plan por fases

| Fase | Responsable | Resultado verificable |
|---|---|---|
| 0 | Equipo | Estructura, `config.js`, `utilidades.js`, verificador con autotest, backend + seed, imágenes SVG |
| 1 | Integrante 1 | App Shell instalable, router, manifest sin advertencias, SW con 4 estrategias, vista Almacenamiento |
| 2 | Integrante 2 | `db-helper.js`, catálogos en IndexedDB, `sync-core.js`, bitácora, panel Diagnóstico |
| 3 | Integrante 4 | `reglas-negocio.js` + tests, revalidación en backend, asistente (pasos 1, 3, 5), panel supervisor |
| 4 | Integrante 3 | Evento `sync`, `sync-cliente.js`, pre-permiso, GPS, cámara, pasos 2 y 4 del asistente |
| 5 | Equipo | Ensayo del guion de la defensa |
| 6 | Equipo | Auditoría, README, despliegue |
| 7 | Cada integrante | Guía de defensa individual |
