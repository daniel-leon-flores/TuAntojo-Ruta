# TuAntojo Ruta

PWA **offline-first** de preventa, logística y auditoría de punto de venta para TuAntojo (dulces tradicionales
mexicanos). 100 % JavaScript vanilla, sin `async/await`, publicada en GitHub Pages.

- Sitio: <https://daniel-leon-flores.github.io/TuAntojo-Ruta/>
- Backend REST (Render, plan gratuito: puede tardar en despertar, abrir `/api/salud` antes de la demo): <https://tuantojo-ruta-api.onrender.com>

## Arquitectura

```
Teléfono / laptop (GitHub Pages, HTTPS)
  index.html (App Shell) + vistas en ./views/*.html + app.js (router por hash)
  reglas-negocio.js  RN-01…RN-07 (funciones puras, también las usa el backend)
  geo-helper.js · camera-helper.js · vistas/pre-permiso.js   (hardware ético)
  db-helper.js       IndexedDB: catalogos · outbox_visitas · bitacora_local
  sync-core.js       procesa el Outbox (compartido página + Service Worker)
  sync-cliente.js    cierre de visita, Background Sync o respaldo por 'online'
  sw.js              Cache API (TTL, FIFO), evento sync, postMessage
        │  fetch (CORS, HTTPS)
        ▼
  backend/server.js  Node nativo + paquete pg · PostgreSQL · idempotente por idVisita
```

### IndexedDB (base `tuantojo-ruta`, versión 1)

| Store | keyPath | Índices | Contenido |
|---|---|---|---|
| `catalogos` | `clave` (`establecimiento:T001`, `producto:DUL-001`) | `tipo` | Copia local de tiendas y productos para trabajar sin red |
| `outbox_visitas` | `idVisita` | `estatusSync`, `idTienda`, `fechaCreacion` | Visita completa con foto; es la cola de envío |
| `bitacora_local` | `idVisita` | `estatusSync`, `fecha` | Resumen ligero sin foto (bitácora y panel del día) |

- Estados: `pendiente` (en cola o sin red), `sincronizado` (confirmado por el servidor, **inmutable**) y `error`
  (el servidor respondió 4xx; muestra el motivo). Un fallo de red o un 5xx **no** es `error`.
- Cada operación abre su transacción y **resuelve en `tx.oncomplete`**, no en `request.onsuccess`: así la promesa
  solo se cumple cuando los datos ya están confirmados en disco.
- RN-07: `db-helper` rechaza (`Promise.reject`) editar o eliminar una visita `sincronizado`, aunque se llame
  desde la consola; solo `purgarSincronizadas()` las borra, todas en una transacción. En la pantalla ese botón
  se llama "Borrar historial enviado".

### Estrategias de caché (`sw.js`)

| Recurso | Estrategia | Caché | Detalle |
|---|---|---|---|
| App Shell (HTML, CSS, JS, íconos, manifest) | Cache First con precaché en `install` | `ta-shell-v{APP_VERSION}` | Las navegaciones devuelven `index.html` |
| `GET /api/establecimientos` | Cache First con TTL 24 h | `ta-catalogos-v1` | Cabecera `x-sw-timestamp` |
| `GET /api/productos` | Cache First con TTL 12 h | `ta-catalogos-v1` | Igual |
| `GET /api/imagenes/:sku` | Cache First con TTL 12 h y FIFO de 30 | `ta-imagenes-v1` | Sin red ni copia: imagen genérica |
| `GET /api/visitas*` | Network First con tiempo límite | `ta-historial-v1` | Sin red: última copia o lista vacía |
| `POST` y cualquier no-GET | No se intercepta | — | Nunca se cachea un POST |

- Si el TTL venció y no hay red se sirve la copia vencida y la página recibe `CATALOGO_DESACTUALIZADO`.
- Versionado: en `activate` se borran las cachés que no están en la lista blanca y se llama `clients.claim()`.
- No hay `skipWaiting()` automático: la página detecta el SW en `waiting`, muestra el aviso de nueva versión y,
  si la persona acepta, envía `SKIP_WAITING`; en `controllerchange` recarga una sola vez.
- Todos los umbrales están en [js/config.js](js/config.js) (TTL, FIFO, radio, precisión, calidad de foto…).

### Sincronización

1. Al cerrar la visita se intenta `POST /api/visitas` con tiempo límite. Si responde bien, queda `sincronizado`.
2. Sin red, tiempo agotado o 5xx: queda `pendiente` en el Outbox y se registra `sync-visitas` (Background Sync).
3. El evento `sync` del Service Worker llama a `SyncCore.procesarOutboxExclusivo()`; si quedan pendientes por
   falta de red rechaza la promesa para que el navegador reintente (si es `lastChance` la resuelve).
   Funciona con la pestaña cerrada en Chrome Android.
4. Safari/iOS no tiene `SyncManager`: la página procesa el Outbox al abrir la app, en el evento `online` y en
   `visibilitychange → visible`.

Prevención de envíos duplicados (4 capas):

1. **Una sola ruta por navegador:** con `SyncManager` el evento `online` solo vuelve a registrar la etiqueta;
   sin él, lo procesa la página.
2. **Candado:** `navigator.locks` (compartido entre la página y el Service Worker) o, si no existe, una bandera
   en memoria.
3. **Re-verificación:** antes de cada envío se vuelve a leer el registro y se confirma que siga `pendiente`.
4. **Idempotencia en el backend** por `idVisita`: un reenvío regresa `200 { duplicado: true }` y cuenta como éxito.

Mensajes página ↔ Service Worker: `SKIP_WAITING`, `OBTENER_VERSION`, `ESTADO_CACHES`, `LIMPIAR_IMAGENES`
(página → SW) y `SYNC_INICIO`, `SYNC_RESULTADO`, `CATALOGO_DESACTUALIZADO`, `VERSION` (SW → página).

### Hardware ético

- Ningún sensor se enciende al cargar: GPS y cámara solo se invocan dentro del clic en "Permitir" de la tarjeta
  de pre-permiso (qué se pide, para qué, qué no se hace). "Ahora no" lleva a confirmar con una selfie en la tienda
  (ubicación) o explica que con exhibidor vacío o invadido no se puede cerrar sin foto (cámara).
- `Camara.alternar()` y `Camara.detener()` hacen `track.stop()` de **todas** las pistas; la cámara también se apaga al
  cambiar de pantalla, con `visibilitychange → hidden` y con `pagehide`. El `<video>` lleva `autoplay playsinline muted`.
- Toda foto pasa por un `<canvas>` oculto (ancho máximo 800 px, JPEG 0.7) antes de encolarse, también la del
  respaldo `<input type="file" capture>` (RN-06).

### Decisiones donde el enunciado no detalla

- **Precisión peor a 50 m:** se intenta mejorar con `watchPosition` hasta `GPS_TIMEOUT_MS`; si sigue peor se
  guardan las coordenadas, `validacionGeocerca = 'manual'` y se exige la selfie del Plan B con la justificación
  `precision_insuficiente`.
- **Permiso denegado, sin GPS o tiempo agotado:** `manual` con selfie obligatoria (Plan B): foto de la cámara frontal donde se
  vea al preventista y parte de la fachada. Sustituye al código de la tienda, que era un dato público. Pasa por el mismo canvas
  de RN-06 y el listado del servidor no la incluye (`tieneSelfie`); se consulta con `GET /api/visitas/:idVisita`.
- **Fuera de rango:** el motivo se guarda en `motivoFueraRango` (≥ `MIN_CARACTERES_MOTIVO` caracteres), separado de los comentarios del anaquel.
- **Dinero:** se calcula en centavos enteros y se guarda en pesos con 2 decimales.
- **Lenguaje de la interfaz:** la app no muestra términos técnicos; los valores guardados (`en_sitio`, `vacio`…)
  se traducen en `UI.etiqueta()` ([js/ui.js](js/ui.js)).

### Limitaciones conocidas

- iOS/Safari no tiene Background Sync: las visitas pendientes se envían cuando la app está abierta.
- En el plan gratuito de Render el backend se duerme; la primera petición puede tardar o responder 503.

## Documentación

| Documento | Contenido |
|---|---|
| [Enunciado del proyecto](docs/TuAntojo%20Ruta%20%E2%80%93%20Plataforma%20PWA%20de%20Preventa%2C%20Log%C3%ADst%20a04d171ba493822b9b1181a89396d199.md) | Problema, módulos por integrante, entidades, reglas RN-01…RN-07, requisitos técnicos y protocolo de defensa |
| [AGENTS.md](AGENTS.md) | Reglas permanentes del proyecto: restricciones no negociables, arquitectura y modelo de datos (fuente única para cualquier agente de código) |
| [CLAUDE.md](CLAUDE.md) | Puente para Claude Code: solo importa `AGENTS.md` con `@AGENTS.md`; no lleva reglas propias |
| [docs/PROMPTS.md](docs/PROMPTS.md) | Guía de prompts por fase (0 a 7) y reparto de trabajo entre integrantes |
| [docs/plan-fase0.md](docs/plan-fase0.md) | Matriz de trazabilidad requisito → archivo, ambigüedades y decisiones, plan por fases |
| [backend/README.md](backend/README.md) | Endpoints del servidor REST y cómo desplegarlo con HTTPS |

## Correr en local

Requiere Node 20.12 o superior. El frontend no tiene dependencias; el backend necesita `npm install` (solo instala `pg`) y un PostgreSQL: copia `backend/.env.example` a `backend/.env` y pon tu `DATABASE_URL` (ver `backend/README.md`).

```bash
# Terminal 1 – backend REST
cd backend && npm install && npm start   # → http://localhost:3000/api/salud

# Terminal 2 – frontend simulando el subdirectorio de GitHub Pages
node tools/servidor-estatico.js        # → http://localhost:5050/tuantojo-ruta/
```

## Herramientas

| Comando | Para qué |
|---|---|
| `node tools/verificar-restricciones.js` | Falla si hay `async/await`, librerías, módulos ES o rutas absolutas (correr al cerrar cada fase) |
| `node tools/verificar-restricciones.js --autotest` | Demuestra que el verificador sí detecta violaciones |
| `node tools/verificar-rutas.js` | Falla si una ruta del precaché/HTML/manifest no existe o si falta un archivo en el precaché |
| `node tools/generar-iconos.js` | Regenera íconos y capturas PNG del manifest |

## Módulos por integrante

| Integrante | Módulo |
|---|---|
| 1 | App Shell, `manifest.json`, instalabilidad, `sw.js` (Cache API: Cache First, TTL, FIFO, Network First) |
| 2 | IndexedDB (`db-helper.js`) + patrón Outbox |
| 3 | Background Sync, `postMessage`, fallback iOS, cámara y geolocalización |
| 4 | Reglas de negocio, pedido y panel de supervisión |
