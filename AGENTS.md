# AGENTS.md — TuAntojo Ruta (PWA de Preventa, Logística y Auditoría de Punto de Venta)

> Este archivo contiene las **reglas permanentes** del proyecto. Léelo completo antes de cualquier tarea
> y vuelve a consultarlo antes de dar por terminada cualquier fase. Si una instrucción de un prompt
> contradice una restricción de la sección 1, **gana la sección 1** y debes avisarlo.

---

## 0. Contexto

TuAntojo distribuye dulces tradicionales mexicanos en tiendas de abarrotes de zonas semirrurales con
cobertura celular intermitente o nula. Construimos una PWA **offline-first** para los preventistas
(levantan pedidos y auditan exhibidores en campo) y un panel para supervisión/almacén.

Problemas que el sistema debe resolver (cada funcionalidad debe poder rastrearse a uno de ellos):
1. Pedidos en libreta → errores de surtido y de precio → **pedido digital con precios calculados por reglas**.
2. Sin evidencia del estado de los exhibidores en comodato → **auditoría fotográfica de anaquel**.
3. Visitas simuladas → **evidencia de presencia por GPS + geocerca**.
4. Almacén sin visibilidad hasta que el vendedor regresa → **sincronización diferida + panel de supervisión con consolidado del día**.

Proyecto escolar de **4 integrantes**. El código se defenderá en vivo, módulo por módulo: debe ser
**legible, comentado en español y fácil de modificar en vivo** (umbrales en un solo archivo de configuración).

---

## 1. 🚫 Restricciones NO negociables

Estas reglas aplican a **todo** el código del repositorio: frontend, `sw.js`, backend, scripts de herramientas y pruebas.

### 1.1 JavaScript 100% vanilla
- Prohibido cualquier framework o librería: React, Angular, Vue, Svelte, jQuery, Workbox, Dexie, PouchDB,
  `idb`, localForage, Chart.js, Bootstrap JS, Tailwind (ni por CDN), etc.
- Prohibidos bundlers/transpiladores: Vite, Webpack, Parcel, Babel, TypeScript.
- **Cero dependencias npm** en el frontend. El backend tiene **una sola excepción autorizada por el equipo: el paquete
  `pg`** (cliente oficial de PostgreSQL), declarado en `backend/package.json`; no se permite ninguna otra dependencia.
  El resto del backend usa solo módulos nativos de Node (`http`, `fs`, `path`, `url`, `crypto`).
- Gráficas del panel: con CSS o SVG hechos a mano.
- Usa **scripts clásicos** (`<script src="..." defer>`), **no** módulos ES (`import`/`export`), para que
  los mismos archivos se puedan cargar en el Service Worker con `importScripts()`. Cada script expone
  un único objeto global con nombre en español (ej. `self.DB`, `self.Geo`, `self.Camara`, `self.Reglas`).

### 1.2 Cero `async` / `await`
- Prohibidas las palabras clave `async` y `await` en **cualquier** archivo (incluye `for await` y el
  atributo HTML `<script async>`; usa `defer`).
- Toda asincronía se construye con `new Promise((resolve, reject) => ...)`, `.then()`, `.catch()` y `Promise.all()`.
- Para estar a salvo en la revisión, **no uses** `Promise.race`, `Promise.allSettled`, `Promise.any` ni `.finally()`:
  - Emula *allSettled* con `Promise.all(lista.map(p => p.then(ok, err)))` mapeando cada resultado.
  - Implementa *timeouts* con `new Promise` + `setTimeout` + `AbortController`.
- Los callbacks nativos de IndexedDB, geolocalización y cámara se **envuelven** en `new Promise`.

### 1.3 Despliegue en GitHub Pages con rutas relativas
- El sitio vive en un subdirectorio (`https://<usuario>.github.io/<repo>/`). **Todas** las rutas deben ser
  relativas con `./` (HTML, CSS, JS, manifest, precaché del SW, `fetch` de vistas, imágenes).
- Nunca rutas que empiecen con `/` ni URLs absolutas al propio sitio.
- `sw.js` y `manifest.json` en la raíz. Registro: `navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' })`.
- Incluir un archivo vacío `.nojekyll` en la raíz.
- Debe funcionar en computadora, Android (Chrome) e iPhone (Safari).

### 1.4 Verificación automática obligatoria
Existe (o debes crear en la Fase 0) `tools/verificar-restricciones.js` (Node, solo `fs` síncrono) que recorre
el repo (excepto `.git/` y `node_modules/`) y **falla con código 1** si encuentra:
- `\basync\b` o `\bawait\b` (en `.js` y `.html`)
- `Promise.race`, `Promise.allSettled`, `Promise.any`, `.finally(`
- `import ` / `export ` de módulos ES en archivos del frontend o `sw.js`
- nombres de librerías prohibidas en `src=`, `require(` o `importScripts(`
- `href="/`, `src="/`, `fetch('/`, `fetch("/` o rutas absolutas al propio dominio
- `type="module"`
- declaraciones con `var` (**prohibido en todo el repo**: usa `const`, o `let` solo si la variable se reasigna; ver 1.5)

Ejecuta `node tools/verificar-restricciones.js` **al terminar cada fase** y corrige todo hallazgo antes de reportar.

### 1.5 Código legible y entendible para todo el equipo
Los 4 integrantes deben poder leer, explicar y modificar **cualquier** archivo, no solo el suyo. La legibilidad
tiene la misma prioridad que el funcionamiento: si hay que elegir entre código “ingenioso” y código claro, elige el claro.
- **Nombres descriptivos en español** y coherentes con el enunciado (`totalPedido`, `validarCredito`, `estatusSync`).
  Nada de abreviaturas crípticas (`tp`, `vld`, `x2`) ni variables de una letra, salvo índices de un `for` corto.
- **Funciones cortas y con una sola responsabilidad** (idealmente menos de ~30 líneas). Si una función hace varias
  cosas, divídela en funciones con nombre que expliquen cada paso.
- **Cadenas de promesas planas:** cada `.then()` en su propia línea, que llame a una función con nombre cuando la
  lógica pase de 2–3 líneas. Nada de promesas anidadas dentro de otras cuando se puedan encadenar. Cada cadena termina con `.catch()`.
- **Comentarios en español que explican el porqué**, no lo obvio. Cada función pública lleva JSDoc
  (`@param`, `@returns`, qué regla RN o requisito cubre). Marca con `// DEFENSA:` las líneas que responden
  preguntas probables del interrogatorio.
- **Sin números ni cadenas mágicas:** umbrales en `config.js` y estados/etiquetas en constantes
  (`ESTADOS_SYNC.PENDIENTE`, `TAG_SYNC = 'sync-visitas'`).
- **Estilo uniforme en todo el repo:** 2 espacios de indentación, punto y coma, comillas simples en JS, `const`/`let`
  (nunca `var`), funciones con nombre en lugar de anónimas largas, un archivo por responsabilidad.
- **Sin código muerto ni “trucos”:** nada comentado de versiones anteriores, nada de one-liners comprimidos, ternarios anidados
  ni metaprogramación. Prefiere un `if` claro.
- **Errores con mensajes entendibles** para el usuario (en la UI) y para el desarrollador (en consola, con prefijo del módulo: `[DB]`, `[SW]`, `[SYNC]`, `[GEO]`, `[CAMARA]`).
- Cuando termines un archivo, reléelo como si fueras un compañero que nunca lo ha visto: si alguna parte necesita
  explicación oral para entenderse, simplifícala o coméntala.

### 1.6 Git
- **No ejecutes `git commit`, `git push` ni cambies `user.name`/`user.email`.** Cada integrante hace los commits
  de su propio módulo con su propia cuenta. Al terminar una tarea, sugiere un mensaje de commit y qué archivos incluir.

---

## 2. Arquitectura general

```
┌──────────── Teléfono / Laptop (GitHub Pages, HTTPS) ────────────┐
│ index.html (App Shell)  ── vistas en ./views/*.html             │
│ app.js (router por hash, UI)                                    │
│ ├─ reglas-negocio.js  (RN-01…RN-07, funciones puras)            │
│ ├─ geo-helper.js / camera-helper.js (pre-permiso ético)         │
│ ├─ db-helper.js  ── IndexedDB: catalogos, outbox_visitas,       │
│ │                   bitacora_local                              │
│ ├─ sync-core.js  (procesa el Outbox; compartido con el SW)      │
│ └─ sync-cliente.js (Background Sync / fallback 'online')        │
│ sw.js (Cache API, TTL, FIFO, evento sync, postMessage)          │
└───────────────┬─────────────────────────────────────────────────┘
                │ fetch (CORS, HTTPS)
┌───────────────▼──────────────── Backend REST propio ────────────┐
│ backend/server.js (Node nativo + paquete pg)                    │
│ Persistencia en PostgreSQL; reutiliza js/reglas-negocio.js para │
│ revalidar del lado servidor; idempotente por idVisita           │
└─────────────────────────────────────────────────────────────────┘
```

### 2.1 Estructura de carpetas (objetivo)

```
/
├── index.html                 # App Shell
├── manifest.json
├── sw.js
├── .nojekyll
├── README.md                  # Arquitectura IndexedDB + estrategias de caché (entregable)
├── css/styles.css
├── js/
│   ├── config.js              # TODAS las constantes y umbrales (editable en la defensa)
│   ├── utilidades.js          # uuid, fechas MX, formato de moneda, timeout de fetch
│   ├── db-helper.js           # Integrante 2
│   ├── sync-core.js           # Integrante 2/3 (compartido página + SW)
│   ├── sync-cliente.js        # Integrante 3
│   ├── geo-helper.js          # Integrante 3
│   ├── camera-helper.js       # Integrante 3
│   ├── reglas-negocio.js      # Integrante 4 (UMD: navegador + Node)
│   ├── instalacion.js         # Integrante 1 (beforeinstallprompt / iOS)
│   ├── vistas/                # controladores de cada vista (visita, bitacora, supervisor…)
│   └── app.js                 # arranque, router, registro del SW
├── views/                     # inicio.html, visita.html, bitacora.html, supervisor.html, almacenamiento.html
├── img/
│   ├── icons/                 # icon-192.png, icon-512.png, icon-maskable-512.png, apple-touch-icon.png (180)
│   ├── screenshots/           # wide.png (ej. 1280x720), narrow.png (ej. 720x1280)
│   └── placeholder-producto.svg
├── backend/
│   ├── server.js
│   ├── package.json           # única dependencia: "pg"; "start": "node server.js", "sembrar": "node db/sembrar.js"
│   ├── .env.example           # DATABASE_URL, ORIGENES_PERMITIDOS… (el .env real NO se sube a git)
│   ├── cargar-entorno.js
│   ├── db/                    # conexion.js (pool de pg), repositorio.js, esquema.sql, sembrar.js
│   ├── data/seed.json         # tiendas y productos iniciales
│   ├── data/imagenes/         # ≥ 35 imágenes (se cargan a PostgreSQL; permiten demostrar el FIFO de 30)
│   └── README.md              # PostgreSQL local y despliegue en Render
├── tests/reglas-negocio.test.js   # node + assert, sin librerías
├── tools/verificar-restricciones.js
└── docs/defensa/integrante-{1..4}.md
```

Cabecera obligatoria en cada archivo JS:
```js
/**
 * Módulo: <nombre>
 * Responsable: Integrante N – <rol>
 * Propósito: ...
 * Requisitos que cubre: RN-0X, 4.B, ...
 */
```

### 2.2 `js/config.js` (fuente única de umbrales)
Debe poder cargarse en la página y en el SW (`importScripts`), sin tocar `window` ni `document`:
```js
self.CONFIG = {
  APP_VERSION: '1.0.0',
  API_BASE: (/* localhost */) ? 'http://localhost:3000' : 'https://<BACKEND-HTTPS>',
  RADIO_GEOCERCA_M: 150,          // RN-02
  PRECISION_MAX_M: 50,            // RN-02
  GPS_TIMEOUT_MS: 20000,
  ANCHO_MAX_FOTO_PX: 800,         // RN-06
  CALIDAD_JPEG: 0.7,              // RN-06
  TTL_ESTABLECIMIENTOS_MS: 24 * 60 * 60 * 1000,
  TTL_PRODUCTOS_MS: 12 * 60 * 60 * 1000,
  TTL_IMAGENES_MS: 12 * 60 * 60 * 1000,
  MAX_IMAGENES_CACHE: 30,         // FIFO
  FETCH_TIMEOUT_MS: 8000,
  MONTO_MINIMO_PEDIDO: 100,       // mínimo de compra (MXN)
  MIN_CARACTERES_MOTIVO: 10,
  UMBRAL_ALERTA_CUOTA: 0.8
};
```

---

## 3. Modelo de datos

### 3.1 Entidades (nombres de atributos EXACTOS del enunciado)

| Entidad | Almacenamiento local | Atributos clave |
|---|---|---|
| `Establecimientos` | Cache API (TTL 24h) + IndexedDB `catalogos` | `idTienda`, `nombreTienda`, `propietario`, `direccion`, `latitudRef`, `longitudRef`, `limiteCredito`, `activo` |
| `Productos` | Cache API (TTL 12h) + IndexedDB `catalogos` | `sku`, `nombre`, `categoria`, `precioUnitario`, `precioMayoreo`, `minimoMayoreo`, `imagenUrl`, `stockDisponible` |
| `Pedidos` | IndexedDB `outbox_visitas` | `folioLocal`, `idTienda`, `fechaCreacion`, `items[]` (`sku`, `cantidad`, `precioAplicado`, `subtotal`), `totalPedido`, `metodoPago` (`contado`\|`credito`) |
| `ObservacionesAnaquel` | IndexedDB `outbox_visitas` | `estadoExhibidor` (`optimo`\|`parcial`\|`vacio`\|`invadido`), `comentarios`, `evidenciaFotoBase64`, `requiereMantenimiento` |
| `RegistroVisita` | IndexedDB `outbox_visitas` | `idVisita`, `idTienda`, `coordenadas` (`lat`, `lng`, `precisionMetros`), `validacionGeocerca` (`en_sitio`\|`fuera_rango`\|`manual`), `estatusSync` (`pendiente`\|`sincronizado`) |

Los atributos listados son los mínimos; se permiten campos adicionales documentados (ej. `motivoFueraRango`, `planB`, `tipoPrecio`).

### 3.2 IndexedDB — base `tuantojo-ruta`, versión 1

| Store | keyPath | Índices | Contenido |
|---|---|---|---|
| `catalogos` | `clave` | `tipo` | `{ clave: 'establecimiento:T001' \| 'producto:DUL-001', tipo: 'establecimiento' \| 'producto', datos: {...}, actualizadoEn }` |
| `outbox_visitas` | `idVisita` | `estatusSync`, `idTienda`, `fechaCreacion` | Documento completo de visita (abajo), incluida la foto |
| `bitacora_local` | `idVisita` | `estatusSync`, `fecha` | Resumen ligero **sin foto** de cada visita cerrada (para bitácora y panel del día) |

Estados de sincronización: `pendiente` (en cola / falló la red), `sincronizado` (confirmado por el servidor,
**inmutable**), `error` (el servidor la **rechazó** con 4xx; muestra el motivo y permite reintentar o eliminar).
Un fallo de red o 5xx **no** es `error`: la visita sigue `pendiente`.

Documento de visita en `outbox_visitas`:
```json
{
  "idVisita": "uuid-v4",
  "idTienda": "T001",
  "idPreventista": "P01",
  "fechaCreacion": "2026-12-05T17:30:00.000Z",
  "estatusSync": "pendiente",
  "intentosSync": 0,
  "ultimoError": null,
  "sincronizadoEn": null,
  "registroVisita": {
    "idVisita": "uuid-v4",
    "idTienda": "T001",
    "coordenadas": { "lat": 18.85, "lng": -99.2, "precisionMetros": 12 },
    "distanciaMetros": 87,
    "validacionGeocerca": "en_sitio",
    "motivoFueraRango": null,
    "planB": null,
    "estatusSync": "pendiente"
  },
  "pedido": {
    "folioLocal": "TA-P01-20261205-0003",
    "idTienda": "T001",
    "fechaCreacion": "...",
    "items": [ { "sku": "DUL-001", "cantidad": 24, "tipoPrecio": "mayoreo", "precioAplicado": 4.5, "subtotal": 108 } ],
    "totalPedido": 108,
    "metodoPago": "contado"
  },
  "observacionesAnaquel": {
    "estadoExhibidor": "invadido",
    "comentarios": "Exhibidor con producto de la competencia",
    "evidenciaFotoBase64": "data:image/jpeg;base64,...",
    "requiereMantenimiento": true
  }
}
```
- `planB` cuando no hay GPS: `{ "justificacion": "permiso_denegado" | "sin_senal_gps" | "tiempo_agotado" | "precision_insuficiente" | "dispositivo_sin_gps", "selfieBase64": "data:image/jpeg;base64,..." }` y `coordenadas: null` (o las coordenadas imprecisas si las hubo).
- `pedido` puede ser `null` (visita sin venta); `observacionesAnaquel` es **obligatoria** en toda visita.
- Dinero: calcula internamente en **centavos enteros** y guarda en pesos con 2 decimales (evita errores de flotante).

---

## 4. Reglas de negocio (se validan ANTES de permitir “Cerrar visita”)

Implementa todas como **funciones puras** en `js/reglas-negocio.js` (patrón UMD: `self.Reglas` en navegador y
`module.exports` en Node) y un validador central `Reglas.validarVisita(visita, tienda, productosPorSku)` que regresa
`{ valida: boolean, errores: [{ regla: 'RN-0X', campo, mensaje }] }`. La UI muestra la lista de errores junto al botón
deshabilitado de “Cerrar visita”. El backend **reutiliza** este mismo archivo para revalidar.

| Regla | Comportamiento exigido | Dónde |
|---|---|---|
| **RN-01** Bloqueo sin evidencia de presencia | No se guarda pedido ni reporte de anaquel sin `coordenadas` válidas **o** un Plan B manual con justificación seleccionada **y** una selfie (foto de la cámara frontal donde se vea al preventista y parte de la fachada del negocio) en una tienda del catálogo con `activo: true`. | reglas + vista visita |
| **RN-02** Geocerca | Si `precisionMetros <= 50`: distancia Haversine a (`latitudRef`, `longitudRef`). `> 150 m` → `validacionGeocerca = 'fuera_rango'` automáticamente y motivo obligatorio (≥ `MIN_CARACTERES_MOTIVO`) en `motivoFueraRango`. `<= 150 m` → `en_sitio`. | reglas + geo |
| **RN-03** Precio por volumen | `cantidad >= minimoMayoreo` → `precioMayoreo`; si no → `precioUnitario`. El precio **no es editable** (se muestra como texto, nunca como input) y se **recalcula al guardar** desde el catálogo, sin confiar en el DOM. | reglas + vista pedido |
| **RN-04** Límite de crédito | Con `metodoPago = 'credito'`, exigir `totalPedido <= limiteCredito`. Si se excede: deshabilitar la opción crédito con mensaje explicativo, y si ya estaba seleccionada, bloquear el cierre hasta cambiar a `contado` o reducir partidas. Se reevalúa en cada cambio de cantidades. | reglas + vista pedido |
| **RN-05** Foto obligatoria | `estadoExhibidor` `vacio` o `invadido` → foto obligatoria vía `camera-helper.js` antes de cerrar. | reglas + vista anaquel |
| **RN-06** Optimización de imagen | Toda foto pasa por un `<canvas>` oculto: ancho máx. 800 px (conserva la proporción, no agranda) y `toDataURL('image/jpeg', 0.7)` **antes** de encolarse. Aplica también al respaldo `<input type="file">`. Muestra el peso final en KB. | camera-helper |
| **RN-07** Inmutabilidad | Visita `sincronizado` no se edita ni se elimina individualmente: la UI no muestra esos botones **y** `db-helper` rechaza la operación (`Promise.reject`) aunque se llame desde la consola. Solo se limpia con la acción global **“Purgar Historial Sincronizado”** (borra todos los `sincronizado` de `outbox_visitas` en una sola transacción, con confirmación). | db-helper + bitácora |

Reglas adicionales del Integrante 4 (“mínimos de compra, control de crédito”):
- Si hay pedido: al menos 1 partida, cantidades enteras > 0, `cantidad <= stockDisponible`, `totalPedido >= MONTO_MINIMO_PEDIDO`.
- No se puede iniciar visita en una tienda con `activo: false`.

Decisiones para casos que el enunciado no detalla (documentarlas en el README):
- **Precisión > 50 m:** se intenta mejorar con `watchPosition` hasta `GPS_TIMEOUT_MS`. Si sigue > 50 m, se guardan las coordenadas, `validacionGeocerca = 'manual'` y se exige Plan B con justificación `precision_insuficiente` + selfie.
- **Permiso denegado / sin GPS / timeout:** `validacionGeocerca = 'manual'` + Plan B obligatorio.

---

## 5. Requisitos técnicos PWA

### 5.A Instalabilidad (Integrante 1)
- `manifest.json`: `name`, `short_name`, `description`, `lang: "es-MX"`, `id: "./"`, `start_url: "./index.html"`,
  `scope: "./"`, `display: "standalone"`, `orientation: "portrait"`, `theme_color`, `background_color`,
  íconos PNG **reales** de 192×192 y 512×512 (`purpose: "any"`) + 512×512 `purpose: "maskable"`, y `screenshots`
  con `form_factor: "wide"` y `"narrow"` (evitan advertencias en DevTools → Application). El tamaño declarado debe
  coincidir **exactamente** con los píxeles del archivo.
- Íconos generados con un script Node sin dependencias (`zlib`) o reemplazables por el logo del equipo.
- `index.html`: `<meta name="viewport">`, `theme-color`, `<link rel="manifest" href="./manifest.json">`,
  `<link rel="apple-touch-icon" href="./img/icons/apple-touch-icon.png">` (180×180),
  `apple-mobile-web-app-capable`, `mobile-web-app-capable`, `apple-mobile-web-app-status-bar-style`, `apple-mobile-web-app-title`.
- Android/Chrome: capturar `beforeinstallprompt` (`preventDefault`, guardar evento), mostrar botón propio “Instalar app”,
  llamar `prompt()` y leer `userChoice` con `.then`; ocultar el botón en `appinstalled` o si ya corre en `standalone`.
- iOS: detectar iPhone/iPad **por características, nunca por `userAgent`/`platform`** (`'standalone' in navigator`
  y sin `'onbeforeinstallprompt' in window`; cubre iPadOS sin trucos) que **no** esté en standalone
  (`navigator.standalone` / `matchMedia('(display-mode: standalone)')`) y mostrar tarjeta visual
  “Compartir → Agregar a pantalla de inicio”.
- La etiqueta `<video>` de la cámara lleva `autoplay playsinline muted` (sin `playsinline` iOS abre el video a pantalla completa).

### 5.B Estrategias de caché en `sw.js` (Integrante 1)

| Recurso | Estrategia | Caché | Detalles |
|---|---|---|---|
| App Shell: `./`, `index.html`, `views/*.html`, CSS, todos los JS (`db-helper.js`, `geo-helper.js`, `camera-helper.js`, `app.js`, etc.), íconos, placeholder, manifest | **Cache First** (precaché en `install` con `cache.addAll`) | `ta-shell-v{APP_VERSION}` | Navegaciones (`request.mode === 'navigate'`) → `index.html` en caché |
| `GET {API}/establecimientos` | **Cache First con TTL 24h** | `ta-catalogos-v{N}` | Copia con cabecera `x-sw-timestamp` |
| `GET {API}/productos` | **Cache First con TTL 12h** | `ta-catalogos-v{N}` | Ídem |
| `GET {API}/imagenes/:sku` (imágenes de productos, servidas por el backend desde PostgreSQL) | **Cache First con TTL + FIFO máx. 30** | `ta-imagenes-v{N}` | Tras cada `put`, `limitarCache()` borra `keys()[0]` mientras haya > 30. El SW las pide con `mode: 'cors'` (una petición `no-cors` daría una respuesta opaca). Si falla la red y no hay copia → placeholder |
| `GET {API}/visitas*` (historial) | **Network First** con timeout | `ta-historial-v{N}` | Sin red → última copia; sin copia → JSON vacío con aviso |
| `POST` y cualquier no-GET | **Sin interceptar** | — | Nunca cachear POST |

- **TTL:** al guardar, construir `new Response(body, { status, statusText, headers })` con `x-sw-timestamp = Date.now()`.
  Al leer: si `Date.now() - timestamp < TTL` → caché; si expiró → red y se reescribe; **si expiró y no hay red → se sirve la copia vencida** (offline-first) y se avisa a la UI por `postMessage` (`CATALOGO_DESACTUALIZADO`).
- **Versionado:** en `activate`, borrar con `Promise.all(keys.filter(no está en la lista blanca).map(caches.delete))` y luego `clients.claim()`.
- **Actualización:** **no** hacer `skipWaiting()` automático (rompería una visita en curso). La página detecta el SW en `waiting`, muestra banner “Nueva versión disponible” y al aceptar envía `postMessage({ tipo: 'SKIP_WAITING' })`; en `controllerchange` recarga una sola vez.
- **Cuotas:** vista “Almacenamiento” con `navigator.storage.estimate()` (uso/cuota, tamaño por caché y número de registros por store), botón para `navigator.storage.persist()` (solo por clic) y aviso cuando el uso supere `UMBRAL_ALERTA_CUOTA`, sugiriendo purgar. Manejar `QuotaExceededError` en IndexedDB con mensaje claro.
- El SW carga con `importScripts('./js/config.js', './js/utilidades.js', './js/db-helper.js', './js/sync-core.js')`; esos archivos no deben usar `window`/`document`.

### 5.C Persistencia y sincronización (Integrantes 2 y 3)

**Mini-wrapper `db-helper.js` (`self.DB`)**
- `DB.abrir()` → `new Promise` con `indexedDB.open`; crear stores e índices en `onupgradeneeded`; manejar `onblocked`; en `db.onversionchange` cerrar la conexión. Conexión reutilizada (singleton en promesa).
- Cada operación abre su transacción y **resuelve en `tx.oncomplete`** (no en `request.onsuccess`); rechaza en `tx.onerror` y `tx.onabort`. Comenta claramente este punto: es pregunta de defensa.
- API mínima: `poner(store, obj)`, `obtener(store, clave)`, `obtenerTodos(store)`, `obtenerPorIndice(store, indice, valor)`, `eliminar(store, clave)`, `contar(store, indice?, valor?)`, `guardarCatalogo(tipo, lista)` (una sola transacción), `encolarVisita(visita)`, `marcarSincronizada(idVisita, fecha)`, `marcarError(idVisita, mensaje)`, `actualizarVisita(...)`/`eliminarVisita(...)` (rechazan si `sincronizado` — RN-07), `purgarSincronizadas()` (cursor sobre el índice `estatusSync` en una transacción).

**Flujo Outbox (`sync-core.js` + `sync-cliente.js`)**
1. Al cerrar la visita (todas las RN válidas) se intenta `POST {API}/visitas` con timeout.
2. Éxito (2xx o “duplicado”) → se guarda en `bitacora_local` como `sincronizado` (y en `outbox_visitas` como `sincronizado`, para que el historial y RN-07 sean coherentes).
3. Fallo de red/timeout/5xx → se guarda en `outbox_visitas` como `pendiente`, se agrega a `bitacora_local` como `pendiente` y se registra `registration.sync.register('sync-visitas')` si existe `SyncManager`.
4. 4xx → `error` con `ultimoError`.

**Procesamiento (`SyncCore.procesarOutbox()`, misma función para SW y página)**
- Lee los `pendiente`, los envía en secuencia (`reduce` de promesas), antes de cada envío **vuelve a leer** el registro y confirma que siga `pendiente`.
- Actualiza estados y regresa un resumen `{ sincronizadas, pendientes, errores }`.

**Evento `sync` en `sw.js`**
- `event.tag === 'sync-visitas'` → `event.waitUntil(SyncCore.procesarOutbox().then(notificarClientes))`.
- Si quedan pendientes por falta de red, la promesa se **rechaza** para que el navegador reintente; si `event.lastChance`, se resuelve y quedan para el fallback.
- Funciona con la pestaña/PWA cerrada (Chrome Android).
- `notificarClientes`: `clients.matchAll({ type: 'window', includeUncontrolled: true })` → `postMessage({ tipo: 'SYNC_RESULTADO', ...resumen })`.

**Comunicación bidireccional con `postMessage`**
- Página → SW: `SKIP_WAITING`, `OBTENER_VERSION`, `ESTADO_CACHES`, `LIMPIAR_IMAGENES`.
- SW → página: `SYNC_INICIO`, `SYNC_RESULTADO`, `CATALOGO_DESACTUALIZADO`, `VERSION`.
- La UI actualiza contador de pendientes, bitácora y un *toast* al recibir `SYNC_RESULTADO`.

**Fallback Safari/iOS (sin `SyncManager`) y prevención de condiciones de carrera** — 4 capas, documentadas en el README:
1. **Una sola ruta por navegador:** si existe `SyncManager`, el evento `online` solo vuelve a registrar `sync-visitas` (no procesa desde la página). Sin `SyncManager`, `online`, el arranque de la app y `visibilitychange → visible` llaman a `SyncCore.procesarOutbox()` desde la página.
2. **Candado:** `navigator.locks.request('sync-visitas', { ifAvailable: true }, ...)` cuando exista; si no, bandera en memoria `sincronizando`.
3. **Re-verificación por registro** antes de enviar (sigue `pendiente`).
4. **Idempotencia en el backend** por `idVisita`: un reenvío regresa `200 { duplicado: true }` y se trata como éxito.

### 5.D Hardware ético y reutilizable (Integrante 3)
- **Ningún sensor se enciende al cargar la página.** `getCurrentPosition`/`watchPosition`/`getUserMedia` solo se invocan dentro de un manejador de clic del botón “Permitir” de la tarjeta de pre-permiso.
- **Tarjeta de Pre-Permiso** (componente reutilizable): ícono, qué se pide, **para qué** (“comprobar que estás en la tienda” / “evidencia del exhibidor”), qué **no** se hace (no se rastrea en segundo plano, la foto solo se guarda en esta visita), botones “Permitir” y “Ahora no”. “Ahora no” lleva al Plan B (geo) o explica que con `vacio`/`invadido` no podrá cerrar la visita (cámara).
- Si `navigator.permissions` reporta `denied`, explicar cómo reactivarlo desde ajustes y ofrecer el Plan B.
- `geo-helper.js` (`self.Geo`): `solicitar()` → `Promise<{lat,lng,precisionMetros,timestamp}>` (`enableHighAccuracy: true`, `maximumAge: 0`), `mejorarPrecision(objetivo, msMax)` con `watchPosition` y `clearWatch` garantizado, `distanciaMetros(a, b)` (Haversine), errores tipificados (`PERMISO_DENEGADO`, `NO_DISPONIBLE`, `TIEMPO_AGOTADO`).
- `camera-helper.js` (`self.Camara`): `iniciar(videoEl, facingMode)`, `alternar()` (hace `track.stop()` de **todas** las pistas antes de pedir la otra cámara), `capturar()` → canvas oculto → JPEG 800 px / 0.7 (RN-06), `detener()`; detener también al cambiar de vista, en `visibilitychange → hidden` y en `pagehide`. Respaldo `<input type="file" accept="image/*" capture="environment">` procesado por el mismo canvas.
- Ambos módulos son independientes de la UI de visitas (reciben elementos/callbacks), para que sean reutilizables.

---

## 6. Interfaz

- Español (México), mobile-first, botones grandes para uso en campo, alto contraste, identidad “dulce mexicano” (paleta propia en variables CSS).
- **Selector de rol** al inicio: *Preventista* / *Supervisor* (guardado localmente; se puede cambiar).
- Barra superior: estado de conexión (en línea / sin conexión), contador de visitas pendientes, botón de instalar (cuando aplique).
- Router por hash: `#/inicio`, `#/visita`, `#/bitacora`, `#/supervisor`, `#/almacenamiento`. Las vistas son archivos en `./views/` cargados con `fetch` (precacheados).
- **Asistente de visita (preventista):** 1) elegir tienda (buscador, oculta inactivas o las marca) → 2) evidencia de presencia (pre-permiso GPS, resultado con distancia y bandera, o Plan B) → 3) pedido opcional (catálogo con imagen, cantidad, precio aplicado y tipo de precio visibles, total, método de pago con RN-04 en vivo) → 4) anaquel (estado, comentarios, foto con pre-permiso, mantenimiento) → 5) resumen con checklist de RN-01…RN-06 y botón “Cerrar visita”.
- **Bitácora:** lista por estado (`pendiente`/`sincronizado`/`error`), candado en las sincronizadas, reintentar/eliminar solo en no sincronizadas, botón “Purgar Historial Sincronizado”, botón “Sincronizar ahora”.
- **Panel de supervisión (indicadores del día, zona horaria America/Mexico_City):** visitas completadas, en sitio / fuera de rango / manual, monto total vendido, contado vs. crédito, distribución de estados de exhibidor, exhibidores que requieren mantenimiento (con miniatura de foto), pendientes de sincronizar, y **consolidado de pedidos por SKU para almacén**. Datos locales (IndexedDB) + datos del servidor (Network First) cuando hay red, indicando claramente la fuente y la hora de actualización.
- Sin `alert()`/`confirm()` nativos: usar modal y *toasts* propios.
- Sin errores en consola en el flujo normal.

---

## 7. Backend REST propio (`backend/`)

- Node nativo (`http`), solo la dependencia `pg`, sin `async/await`, puerto `process.env.PORT || 3000`.
- CORS: `Access-Control-Allow-Origin` para el origen de GitHub Pages y `http://localhost:*`; responder `OPTIONS`.
- Límite de cuerpo ~6 MB (fotos en base64). Respuestas JSON.
- Persistencia en **PostgreSQL** (variable `DATABASE_URL`) mediante el paquete `pg` (pool de conexiones en `db/conexion.js`, usado con `.then()`, sin `async/await`). Tablas en `db/esquema.sql`; datos iniciales en `data/seed.json` + `data/imagenes/`, cargados por `db/sembrar.js` (idempotente; el servidor siembra solo si las tablas están vacías o con `SEMBRAR_AL_ARRANCAR=true`). Las imágenes de productos se guardan en la base (`bytea`).
- Endpoints:
  - `GET /api/salud`
  - `GET /api/establecimientos`
  - `GET /api/productos` (cada producto trae `imagenUrl` absoluta hacia `/api/imagenes/:sku`)
  - `GET /api/imagenes/:sku`
  - `POST /api/visitas` → revalida con `reglas-negocio.js` (recalcula precios; ignora los precios enviados), `201` creado, `200 { duplicado: true }` si el `idVisita` ya existe (garantizado por la llave primaria), `422 { errores }` si viola reglas.
  - `GET /api/visitas?fecha=YYYY-MM-DD` (sin fotos) y `GET /api/visitas/:idVisita` (con foto)
  - `GET /api/consolidado?fecha=YYYY-MM-DD` → suma de cantidades por SKU
- Semilla: ~8 establecimientos en Morelos con límites de crédito variados (uno bajo, ~$300, para demostrar RN-04; uno `activo: false`), **una “Tienda Demo Aula”** cuyas coordenadas el equipo reemplazará por las del salón de la defensa, y **≥ 35 productos** de dulces tradicionales (alegrías, cocadas, jamoncillos, tamarindos, obleas, palanquetas, mazapanes, glorias, borrachitos, muéganos, ates, pepitorias…) con `minimoMayoreo` realistas y su imagen en `data/imagenes/`.
- `backend/README.md`: cómo correrlo localmente con PostgreSQL y desplegarlo en Render con HTTPS (la página en HTTPS no puede llamar a un backend `http://`). Advertir que en planes gratuitos el servicio puede “dormirse” y que hay que despertarlo antes de la demo con `/api/salud`.

---

## 8. Definición de “terminado” (aplica a cada fase)

1. `node tools/verificar-restricciones.js` sin hallazgos.
2. El código nuevo cumple la sección 1.5 (legibilidad): nombres claros, funciones cortas, JSDoc y comentarios del porqué.
3. `node tests/reglas-negocio.test.js` pasa (cuando exista).
4. Sin errores en consola; sin 404 (revisa que cada ruta del precaché exista).
5. Explica en tu reporte: qué archivos creaste/modificaste, qué requisito del enunciado cubre cada uno, cómo probarlo manualmente (pasos en DevTools: Application → Service Workers / Cache Storage / IndexedDB / Background Services → Background Sync; Network → Offline) y un mensaje de commit sugerido.
6. Si algo del enunciado no se pudo cumplir o es ambiguo, **dilo explícitamente**; no lo ocultes ni lo “simules”.
