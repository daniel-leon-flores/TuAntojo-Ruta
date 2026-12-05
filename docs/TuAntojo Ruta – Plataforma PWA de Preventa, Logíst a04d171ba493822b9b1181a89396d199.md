# TuAntojo Ruta – Plataforma PWA de Preventa, Logística y Auditoría de Punto de Venta

**Asignatura:** Desarrollo de Aplicaciones Web Progresivas (PWA)

**Modalidad:** Equipo de 4 Integrantes (Desarrollo Integral Offline-First)

**Restricciones Arquitectónicas No Negociables:**

1. **100% JavaScript Vanilla:** Prohibido el uso de frameworks (React, Angular, Vue) y librerías externas para PWA o base de datos (`Workbox`, `Dexie`, `PouchDB`, `idb`).
2. **Cero `async / await`:** Toda la asincronía debe construirse y consumirse mediante `new Promise()`, `.then()`, `.catch()` y `Promise.all()`.
3. **Producción en GitHub Pages:** Despliegue funcional bajo HTTPS con rutas relativas (`./`) verificable tanto en computadora como en dispositivos móviles físicos (Android e iOS).

## 1. Planteamiento del Problema

La empresa **TuAntojo**, dedicada a la distribución de dulces tradicionales mexicanos, ha expandido su red de distribución a cientos de tiendas de abarrotes ubicadas en zonas semirrurales, mercados y colonias con cobertura celular intermitente o nula. El proceso actual presenta cuatro cuellos de botella críticos:

1. **Traspapeleo y errores de surtido:** Los preventistas y repartidores anotan pedidos en libretas físicas, provocando omisiones en los envíos y diferencias de precios.
2. **Falta de control sobre exhibidores:** La empresa entrega exhibidores metálicos en comodato, pero no cuenta con evidencia visual de si las tiendas los mantienen surtidos o los utilizan para productos de la competencia.
3. **Visitas simuladas o fuera de ruta:** La gerencia comercial no tiene certeza de que el preventista haya visitado físicamente el establecimiento registrado.
4. **Inexistencia de visibilidad operativa en oficina:** Al no sincronizarse la información de campo en tiempo real o diferido, el área de almacén no puede consolidar los pedidos del día sino hasta que los vendedores regresan físicamente a la base.

### Alcance Funcional del Sistema (4 Módulos / Responsabilidades)

Para justificar el trabajo colaborativo de **4 integrantes**, el sistema debe cubrir el ciclo operativo completo mediante dos perfiles de vista (o selector de rol operativo en la PWA) y cuatro módulos técnicos integrados:

- **Integrante 1 – Arquitectura Base, Cache API y Instalabilidad:** Diseño del *App Shell*, configuración del `manifest.json` (con soporte Android e iOS), estrategias de caché diferenciadas (`Cache First` con TTL para catálogos e imágenes, `Network First` para historial) y gestión de cuotas/limpieza FIFO.
- **Integrante 2 – Motor de Persistencia (`IndexedDB` + Patrón Outbox):** Construcción del mini-wrapper multi-store (`catalogos`, `outbox_visitas`, `bitacora_local`), cola de sincronización offline y manejo de estados (`pendiente`, `sincronizado`, `error`).
- **Integrante 3 – Sincronización en Segundo Plano y Módulos de Hardware:** Implementación de *Background Sync API* (`sync` en `sw.js`), comunicación bidireccional con `postMessage`, fallback `online` para Safari/iOS, y ensamblado de los módulos reutilizables de **Cámara** (`camera-helper.js`) y **Geolocalización** (`geo-helper.js`) con flujos de Pre-Permiso ético.
- **Integrante 4 – Lógica de Negocio, Cálculo de Pedidos y Panel de Supervisión:** Validación de reglas comerciales (descuentos por volumen, mínimos de compra, control de crédito), bitácora de visitas completadas y tablero resumen de indicadores operativos del día.

## 2. Objetos de Negocio y Estructura de Datos

El sistema debe gestionar cinco entidades principales sincronizadas entre la interfaz local (IndexedDB) y backend ligero (servidor REST propio):

| **Entidad** | **Almacenamiento Local** | **Atributos Clave** |
| --- | --- | --- |
| **`Establecimientos`** | Cache API (TTL 24h) + IndexedDB | `idTienda`, `nombreTienda`, `propietario`, `direccion`, `latitudRef`, `longitudRef`, `limiteCredito`, `activo` |
| **`Productos`** | Cache API (TTL 12h) + IndexedDB | `sku`, `nombre`, `categoria`, `precioUnitario`, `precioMayoreo`, `minimoMayoreo`, `imagenUrl`, `stockDisponible` |
| **`Pedidos`** | IndexedDB (`outbox_visitas`) | `folioLocal`, `idTienda`, `fechaCreacion`, `items[]` (`sku`, `cantidad`, `precioAplicado`, `subtotal`), `totalPedido`, `metodoPago` (`contado` | `credito`) |
| **`ObservacionesAnaquel`** | IndexedDB (`outbox_visitas`) | `estadoExhibidor` (`optimo` | `parcial` | `vacio` | `invadido`), `comentarios`, `evidenciaFotoBase64` (comprimida), `requiereMantenimiento`    |
| **`RegistroVisita`** | IndexedDB (`outbox_visitas`) | `idVisita`, `idTienda`, `coordenadas` (`lat`, `lng`, `precisionMetros`), `validacionGeocerca` (`en_sitio` | `fuera_rango` | `manual`), `estatusSync` (`pendiente` | `sincronizado`) |

## 3. Reglas de Negocio Obligatorias

La aplicación no debe limitarse a guardar formularios vacíos; debe hacer cumplir estas **7 reglas de negocio** antes de permitir el cierre de una visita en campo:

1. **RN-01 (Bloqueo de Visita sin Evidencia de Presencia):** Ningún pedido o reporte de anaquel puede guardarse si no cuenta con un registro de ubicación (`geo-helper.js`) o, en su defecto (por rechazo de permiso o falla de GPS), una justificación explícita seleccionada en el *Plan B manual* junto con un código de tienda válido.
2. **RN-02 (Validación de Proximidad / Geocerca):** Al obtener coordenadas GPS con precisión (`accuracy <= 50m`), el sistema calculará la distancia entre el preventista y las coordenadas registradas de la tienda (`latitudRef`, `longitudRef`). Si la distancia supera los **150 metros**, el sistema marcará la visita automáticamente con la bandera `fuera_rango` y exigirá un motivo obligatorio en comentarios.
3. **RN-03 (Cálculo Automático de Precios por Volumen):** Por cada producto agregado al pedido, si `cantidad >= minimoMayoreo`, el sistema aplicará automáticamente el `precioMayoreo`; de lo contrario, aplicará el `precioUnitario`. El usuario no puede editar manualmente los precios unitarios.
4. **RN-04 (Control de Límite de Crédito):** Si el preventista selecciona `metodoPago: 'credito'`, el sistema validará que `totalPedido <= establecimiento.limiteCredito`. Si excede el límite autorizado, el sistema bloqueará la opción de crédito y obligará a cambiar el pago a `'contado'` o reducir partidas.
5. **RN-05 (Auditoría Fotográfica Obligatoria de Anaquel):** Si en el módulo de `ObservacionesAnaquel` el preventista selecciona el estado `'vacio'` o `'invadido'` (por productos de la competencia), el sistema exigirá capturar obligatoriamente una fotografía mediante `camera-helper.js` antes de permitir cerrar la visita.
6. **RN-06 (Optimización de Imágenes Offline):** Para evitar saturar la cuota de almacenamiento de IndexedDB, toda fotografía capturada desde la cámara debe redimensionarse mediante un elemento `<canvas>` oculto a un ancho máximo de **800 px** y exportarse en formato JPEG (`calidad: 0.7`) antes de encolarse en el Outbox.
7. **RN-07 (Inmutabilidad de Registros Sincronizados):** Una vez que una visita en IndexedDB cambia de estado `'pendiente'` a `'sincronizado'`, no puede ser editada ni eliminada individualmente; solo podrá limpiarse de la bandeja mediante la acción global *"Purgar Historial Sincronizado"*.

## 4. Requisitos Técnicos de Arquitectura PWA

### A. Instalabilidad y Multiplataforma (`manifest.json` e `index.html`)

- Configuración completa de `manifest.json` con `display: "standalone"`, `start_url: "./index.html"`, `scope: "./"` e iconos físicos PNG de `192x192` y `512x512`.
- Captura del evento `beforeinstallprompt` en Android/Chrome para mostrar un botón de instalación propio en la interfaz.
- Detección de entorno iOS (`Safari`) para desplegar instrucciones visuales de instalación manual (*Compartir $\rightarrow$ Agregar a inicio*), inclusión de `<link rel="apple-touch-icon">` y atributos `autoplay playsinline muted` en la etiqueta `<video>`.

### B. Estrategias de Caché y Resiliencia (`sw.js`)

- **App Shell (`Cache First`):** Precaché de todas las vistas, hojas de estilo, iconos y módulos JS (`db-helper.js`, `geo-helper.js`, `camera-helper.js`, `app.js`).
- **Catálogos e Imágenes de Productos (`Cache First` con TTL y FIFO):** Almacenamiento dinámico con estampado de tiempo (`x-sw-timestamp`). Si el catálogo supera su tiempo de vida (TTL), se refresca desde red; la caché de imágenes debe mantener un límite máximo de **30 elementos** aplicando expulsión FIFO.
- **Control de Versiones:** Limpieza automática de cachés obsoletas durante el evento `activate` utilizando `Promise.all()`.

### C. Persistencia Transaccional y Sincronización (`IndexedDB` + `Background Sync`)

- **Mini-Wrapper Propio:** Uso obligatorio de promesas explícitas (`new Promise`) manejando correctamente `onupgradeneeded`, `tx.oncomplete` y `tx.onerror`.
- **Flujo Outbox Completo:** Al finalizar una visita en campo, la app intenta enviarla por `POST`. Si hay internet, la guarda en bitácora como `'sincronizado'`; si falla la red, la encola en IndexedDB como `'pendiente'` y registra la etiqueta `'sync-visitas'` en `SyncManager`.
- **Sincronización en Segundo Plano y Fallback:** El evento `sync` en `sw.js` debe procesar los pendientes incluso con la pestaña cerrada y notificar a la UI mediante `postMessage`. En navegadores sin `SyncManager` (Safari/iOS), debe activarse el respaldo controlado mediante `window.addEventListener('online')` sin provocar condiciones de carrera.

### D. Hardware Ético y Reutilizable (`camera-helper.js` y `geo-helper.js`)

- Ningún sensor puede encenderse al cargar la página.
- Ambos módulos deben implementar tarjetas de **Pre-Permiso UX** explicando al usuario por qué se requiere su ubicación o cámara antes de lanzar el cuadro nativo del sistema operativo.
- Liberación explícita de recursos (`track.stop()` al apagar o alternar cámara).

## 5. Entregables del Equipo y Protocolo de Defensa Final

### Entregables Obligatorios

1. **Repositorio Público en GitHub:** Código fuente ordenado por módulos, historial de commits que evidencie la participación equitativa de los **4 integrantes** y archivo `README.md` documentando la arquitectura de IndexedDB y las estrategias de caché.
2. **Despliegue Vivo en GitHub Pages:** URL pública HTTPS 100% funcional sin errores 404 ni advertencias en el panel *Application* de Chrome DevTools.

### Dinámica de Evaluación Presencial (Defensa en Equipo e Individual)

La evaluación se realizará en vivo conectando la laptop del equipo al proyector y probando simultáneamente la PWA instalada en un **teléfono móvil (Android o iPhone)**:

1. **Demostración de Flujo Completo (5 minutos – Todo el equipo):**
    - Instalación de la PWA en el teléfono móvil.
    - Activación de **Modo Avión** físico en el teléfono.
    - Ejecución de una visita completa aplicando las reglas de negocio: validación GPS, levantamiento de pedido con cálculo de mayoreo/crédito, captura de foto de anaquel con pre-permiso y guardado offline en IndexedDB.
    - Cierre total de la PWA, desactivación del Modo Avión y demostración de la sincronización automática en segundo plano.
2. **Interrogatorio Técnico Individual (90 segundos por integrante):**
    - Cada integrante defenderá el módulo bajo su responsabilidad y responderá una pregunta de modificación o diagnóstico en vivo sobre el código fuente (por ejemplo: explicar dónde se garantiza `tx.oncomplete`, cómo funciona la expiración TTL, por qué se usa `playsinline` en iOS o cómo se evita duplicar envíos entre `sync` y `online`).