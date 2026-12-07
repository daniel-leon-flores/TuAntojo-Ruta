/**
 * Módulo: Service Worker (sw.js)
 * Responsable: Integrante 1 – Cache API (estrategias, TTL, FIFO, versionado)
 *              Integrante 3 – evento `sync` (Background Sync) y notificaciones a las pestañas
 * Propósito: Hacer que la app funcione SIN RED. Intercepta las peticiones GET y decide, según el
 *            tipo de recurso, si responde desde la caché o desde la red.
 * Requisitos que cubre: 4.B (App Shell Cache First, catálogos con TTL, imágenes con TTL + FIFO 30,
 *                       historial Network First, limpieza de versiones con Promise.all),
 *                       4.C (postMessage SW ↔ página, evento `sync` con la app cerrada),
 *                       Restricción 3 (rutas relativas ./)
 *
 * RESUMEN DE ESTRATEGIAS (para la defensa)
 * ┌──────────────────────────────┬───────────────────────────────┬───────────────────────┐
 * │ Recurso                      │ Estrategia                    │ Caché                 │
 * ├──────────────────────────────┼───────────────────────────────┼───────────────────────┤
 * │ App Shell (HTML, CSS, JS,    │ Cache First (precaché en      │ ta-shell-v<APP_VER>   │
 * │ vistas, íconos, manifest)    │ install)                      │                       │
 * │ GET /api/establecimientos    │ Cache First + TTL 24 h        │ ta-catalogos-v1       │
 * │ GET /api/productos           │ Cache First + TTL 12 h        │ ta-catalogos-v1       │
 * │ GET /api/imagenes/:sku       │ Cache First + TTL + FIFO 30   │ ta-imagenes-v1        │
 * │ GET /api/visitas, consolidado│ Network First con timeout     │ ta-historial-v1       │
 * │ POST y todo lo que no es GET │ NO se intercepta              │ —                     │
 * └──────────────────────────────┴───────────────────────────────┴───────────────────────┘
 * Todos los valores (TTL, máximo FIFO, timeouts, versiones) están en js/config.js.
 */

// importScripts solo funciona en la evaluación inicial del SW (no dentro de eventos).
// Las rutas son relativas a la ubicación de sw.js → funcionan en el subdirectorio de GitHub Pages.
// Los navegadores comparan byte a byte sw.js Y los scripts importados para detectar una versión
// nueva, así que basta con subir APP_VERSION en config.js para publicar una actualización.
// db-helper.js y sync-core.js los usa el evento `sync` (Integrante 3): el Service Worker lee el
// Outbox de IndexedDB y envía las visitas aunque la app esté cerrada. No usan window ni document.
importScripts('./js/config.js', './js/utilidades.js', './js/db-helper.js', './js/sync-core.js');

const CONFIG = self.CONFIG;
const Util = self.Util;
const SyncCore = self.SyncCore;

// ---------------------------------------------------------------------------
// Nombres de caché (lista blanca para la limpieza de versiones)
// ---------------------------------------------------------------------------
const CACHE_SHELL = CONFIG.CACHES.SHELL;
const CACHE_CATALOGOS = CONFIG.CACHES.CATALOGOS;
const CACHE_IMAGENES = CONFIG.CACHES.IMAGENES;
const CACHE_HISTORIAL = CONFIG.CACHES.HISTORIAL;
const CACHES_VIGENTES = [CACHE_SHELL, CACHE_CATALOGOS, CACHE_IMAGENES, CACHE_HISTORIAL];
const PREFIJO_CACHES = 'ta-'; // solo borramos cachés NUESTRAS (en github.io el origen se comparte con otros repos)

// ---------------------------------------------------------------------------
// App Shell: lista EXPLÍCITA de archivos que se precachean en `install`.
// Si falta uno solo, cache.addAll() falla y el SW no se instala → por eso
// `node tools/verificar-rutas.js` comprueba que cada ruta exista y que no falte ningún archivo.
// ---------------------------------------------------------------------------
const ARCHIVOS_APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './css/styles.css',
  './js/config.js',
  './js/utilidades.js',
  './js/ui.js',
  './js/instalacion.js',
  './js/iconos.js',
  // Fase 2 (Integrante 2): se precachean para que la bitácora funcione también sin red.
  './js/db-helper.js',
  './js/sync-core.js',
  './js/catalogos.js',
  './js/reglas-negocio.js',
  './js/historial-servidor.js',
  // Fase 4 (Integrante 3): sincronización en la página, GPS, cámara y tarjeta de pre-permiso.
  './js/sync-cliente.js',
  './js/geo-helper.js',
  './js/camera-helper.js',
  './js/vistas/pre-permiso.js',
  './js/vistas/bitacora.js',
  './js/app.js',
  './js/vistas/inicio.js',
  './js/vistas/almacenamiento.js',
  './js/vistas/visita.js',
  './js/vistas/supervisor.js',
  './views/inicio.html',
  './views/visita.html',
  './views/bitacora.html',
  './views/supervisor.html',
  './views/almacenamiento.html',
  './img/icons/icon-192.png',
  './img/icons/icon-512.png',
  './img/icons/icon-maskable-512.png',
  './img/icons/apple-touch-icon.png',
  './img/placeholder-producto.svg'
];

// URLs absolutas calculadas a partir de la ubicación del SW (nunca escritas a mano con "/").
const URL_INDEX = new URL('./index.html', self.location).href;
const URL_PLACEHOLDER = new URL('./img/placeholder-producto.svg', self.location).href;
const ORIGEN_API = (function () {
  try { return new URL(CONFIG.API_BASE).origin; } catch (e) { return null; }
})();

// ===========================================================================
// INSTALL: precaché del App Shell
// ===========================================================================
self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_SHELL).then(function (cache) {
      // cache: 'reload' obliga a pedir cada archivo a la red, saltándose la caché HTTP del navegador.
      // Sin esto, GitHub Pages (max-age=600) podría entregarnos archivos de la versión ANTERIOR.
      return cache.addAll(ARCHIVOS_APP_SHELL.map(function (ruta) {
        return new Request(ruta, { cache: 'reload' });
      }));
    })
  );
  // NO se llama self.skipWaiting(): si una versión nueva tomara el control a la mitad de una
  // visita, podría romperla. El SW nuevo espera ("waiting") hasta que el usuario acepte el banner.
});

// ===========================================================================
// ACTIVATE: limpieza de cachés de versiones anteriores
// ===========================================================================
self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys()
      .then(function (nombres) {
        const obsoletas = nombres.filter(function (nombre) {
          return nombre.indexOf(PREFIJO_CACHES) === 0 && CACHES_VIGENTES.indexOf(nombre) === -1;
        });
        // Promise.all: se borran todas en paralelo y se espera a que terminen TODAS.
        return Promise.all(obsoletas.map(function (nombre) {
          console.log('[SW] Borrando caché obsoleta:', nombre);
          return caches.delete(nombre);
        }));
      })
      // clients.claim(): el SW activo controla de inmediato las pestañas abiertas
      // (sin esperar a que se recarguen).
      .then(function () { return self.clients.claim(); })
  );
});

// ===========================================================================
// FETCH: el "enrutador" de estrategias
// ===========================================================================
self.addEventListener('fetch', function (event) {
  const solicitud = event.request;

  // POST, PUT, DELETE...: NO se interceptan. Nunca se cachea un POST; el Outbox de IndexedDB
  // (Integrantes 2 y 3) es quien se encarga de reenviar las visitas.
  if (solicitud.method !== 'GET') { return; }

  const url = new URL(solicitud.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') { return; } // ej. chrome-extension://

  // 1) Navegaciones (abrir la app, recargar, start_url) → index.html desde caché.
  if (solicitud.mode === 'navigate') {
    event.respondWith(respuestaNavegacion(solicitud));
    return;
  }

  // 2) Peticiones al backend REST.
  if (ORIGEN_API && url.origin === ORIGEN_API) {
    if (/\/api\/establecimientos$/.test(url.pathname)) {
      event.respondWith(cacheFirstConTTL(solicitud, CONFIG.TTL_ESTABLECIMIENTOS_MS, 'establecimientos'));
    } else if (/\/api\/productos$/.test(url.pathname)) {
      event.respondWith(cacheFirstConTTL(solicitud, CONFIG.TTL_PRODUCTOS_MS, 'productos'));
    } else if (/\/api\/imagenes\//.test(url.pathname)) {
      // Las imágenes de productos viven en PostgreSQL y las sirve el backend (GET /api/imagenes/:sku).
      event.respondWith(cacheFirstImagen(event));
    } else if (/\/api\/(visitas|consolidado)/.test(url.pathname)) {
      event.respondWith(networkFirst(solicitud));
    }
    // /api/salud y demás: directo a la red, sin caché.
    return;
  }

  // 3) Archivos de nuestro propio sitio (App Shell).
  if (url.origin === self.location.origin) {
    event.respondWith(cacheFirstShell(solicitud));
  }
  // 4) Otros orígenes: no se interceptan.
});

// ===========================================================================
// Estrategia: navegaciones
// ===========================================================================
// La app es de una sola página (router por hash), así que cualquier navegación se responde con
// index.html del App Shell. Por eso abre en modo avión.
function respuestaNavegacion(solicitud) {
  return caches.open(CACHE_SHELL)
    .then(function (cache) { return cache.match(URL_INDEX); })
    .then(function (copia) {
      // Solo la primerísima visita (antes de terminar install) llega a la red.
      return copia || fetch(solicitud);
    })
    .catch(function () { return paginaSinConexion(); });
}

// ===========================================================================
// Estrategia: Cache First (App Shell)
// ===========================================================================
// ¿Por qué Cache First? El shell solo cambia cuando publicamos una versión nueva, y en ese caso
// cambia el nombre de la caché (ta-shell-v<APP_VERSION>). Responder desde caché es instantáneo
// y funciona sin red.
function cacheFirstShell(solicitud) {
  return caches.open(CACHE_SHELL).then(function (cache) {
    return cache.match(solicitud).then(function (copia) {
      if (copia) { return copia; }
      // No estaba precacheado (no debería pasar si verificar-rutas pasa): se pide y se guarda.
      return fetch(solicitud).then(function (respuesta) {
        if (respuesta.ok && respuesta.type === 'basic') {
          cache.put(solicitud, respuesta.clone());
        }
        return respuesta;
      });
    });
  }).catch(function () {
    return new Response('', { status: 504, statusText: 'Sin conexion y sin copia en cache' });
  });
}

// ===========================================================================
// TTL (tiempo de vida) con la cabecera x-sw-timestamp
// ===========================================================================
// La Cache API NO tiene caducidad propia. Para implementar el TTL, al guardar una respuesta
// construimos una COPIA con una cabecera extra `x-sw-timestamp = Date.now()`.
// Al leerla:  edad = Date.now() - x-sw-timestamp
//   - edad < TTL  → la copia está fresca y se usa sin tocar la red.
//   - edad >= TTL → expiró: se intenta la red y se reescribe la copia con una marca nueva.
//   - expiró y NO hay red → se sirve la copia VENCIDA (offline-first: es mejor un catálogo de ayer
//     que ningún catálogo) y se avisa a la página con postMessage CATALOGO_DESACTUALIZADO.
// También se agrega `x-sw-fuente: cache` para que la página sepa que la respuesta viene de caché
// (una respuesta recién descargada no trae esa cabecera).

function marcaDeTiempo(respuesta) {
  return Number(respuesta.headers.get('x-sw-timestamp')) || 0;
}

function haExpirado(respuesta, ttlMs) {
  const guardadaEn = marcaDeTiempo(respuesta);
  return !guardadaEn || (Date.now() - guardadaEn) >= ttlMs;
}

/** Guarda en `cache` una copia de `respuesta` con la marca de tiempo; regresa la respuesta original. */
function guardarConMarcaDeTiempo(cache, solicitud, respuesta) {
  return respuesta.clone().blob()
    .then(function (cuerpo) {
      const cabeceras = new Headers(respuesta.headers);
      cabeceras.set('x-sw-timestamp', String(Date.now()));
      cabeceras.set('x-sw-fuente', 'cache');
      return cache.put(solicitud, new Response(cuerpo, {
        status: respuesta.status,
        statusText: respuesta.statusText,
        headers: cabeceras
      }));
    })
    .catch(function (error) {
      // Ej. QuotaExceededError: no se pudo guardar, pero la respuesta de red sí sirve.
      console.warn('[SW] No se pudo guardar en caché:', error && error.name);
    })
    .then(function () { return respuesta; });
}

// ===========================================================================
// Estrategia: Cache First con TTL (catálogos)
// ===========================================================================
// ¿Por qué? Los catálogos cambian poco (precios, tiendas) y el preventista los necesita en zonas
// sin señal. Se evita descargar el catálogo en cada pantalla, pero se refresca al expirar el TTL.
function cacheFirstConTTL(solicitud, ttlMs, recurso) {
  return caches.open(CACHE_CATALOGOS).then(function (cache) {
    return cache.match(solicitud).then(function (copia) {
      // 1. Copia fresca → caché.
      if (copia && !haExpirado(copia, ttlMs)) {
        return copia;
      }
      // 2. Sin copia o expirada → red (con tiempo límite para no colgarse con señal débil).
      return Util.fetchConTimeout(solicitud, {}, CONFIG.FETCH_TIMEOUT_MS)
        .then(function (respuesta) {
          if (!respuesta.ok) { throw new Error('HTTP ' + respuesta.status); }
          return guardarConMarcaDeTiempo(cache, solicitud, respuesta);
        })
        .catch(function () {
          // 3. Expiró y no hay red → copia vencida + aviso a la UI.
          if (copia) {
            avisarClientes({ tipo: 'CATALOGO_DESACTUALIZADO', recurso: recurso, guardadoEn: marcaDeTiempo(copia) });
            return copia;
          }
          // 4. Nunca se descargó y no hay red.
          return respuestaJson({ error: 'sin_conexion', mensaje: 'No hay copia guardada de ' + recurso }, 503, 'sin-copia');
        });
    });
  });
}

// ===========================================================================
// Estrategia: Cache First con TTL + expulsión FIFO (imágenes de productos)
// ===========================================================================
// ¿Por qué FIFO? Las imágenes son lo que más pesa. Limitar la caché a MAX_IMAGENES_CACHE (30)
// evita llenar la cuota del teléfono. cache.keys() regresa las entradas en ORDEN DE INSERCIÓN,
// así que keys()[0] es la más antigua: First In, First Out.
// Al refrescar una imagen expirada, cache.put() reemplaza la entrada y la coloca al final.
function cacheFirstImagen(event) {
  const solicitud = event.request;
  return caches.open(CACHE_IMAGENES).then(function (cache) {
    return cache.match(solicitud).then(function (copia) {
      if (copia && !haExpirado(copia, CONFIG.TTL_IMAGENES_MS)) {
        return copia;
      }
      // DEFENSA: un <img> pide la imagen en modo "no-cors" y la respuesta sería OPACA (no se puede leer ni
      // guardar con TTL). Se vuelve a pedir en modo "cors": el backend responde con Access-Control-Allow-Origin.
      return fetch(new Request(solicitud.url, { mode: 'cors' }))
        .then(function (respuesta) {
          if (!respuesta.ok) { return copia || imagenPlaceholder(); }
          return guardarConMarcaDeTiempo(cache, solicitud, respuesta).then(function (r) {
            // waitUntil: el navegador mantiene vivo el SW hasta que termine la limpieza.
            event.waitUntil(limitarCacheEnCola(CACHE_IMAGENES, CONFIG.MAX_IMAGENES_CACHE));
            return r;
          });
        })
        .catch(function () {
          // Sin red: la copia (aunque esté vencida) o la imagen genérica precacheada.
          return copia || imagenPlaceholder();
        });
    });
  });
}

/**
 * Expulsión FIFO: mientras haya más de `maximo` entradas, borra la más antigua (keys()[0]).
 * Es recursiva con promesas: borra una, vuelve a contar, y así hasta quedar en el límite.
 */
function limitarCache(nombreCache, maximo) {
  return caches.open(nombreCache).then(function (cache) {
    return cache.keys().then(function (claves) {
      if (claves.length <= maximo) { return claves.length; }
      console.log('[SW] FIFO: expulsando', claves[0].url);
      return cache.delete(claves[0]).then(function () {
        return limitarCache(nombreCache, maximo);
      });
    });
  });
}

// Cola de limpiezas: si cargan 10 imágenes a la vez, las limpiezas se ejecutan una tras otra
// (no en paralelo), para que dos limpiezas no lean la misma lista y borren de más.
let colaLimpieza = Promise.resolve();
function limitarCacheEnCola(nombreCache, maximo) {
  colaLimpieza = colaLimpieza
    .then(function () { return limitarCache(nombreCache, maximo); })
    .catch(function (error) { console.warn('[SW] Error en limpieza FIFO', error); });
  return colaLimpieza;
}

function imagenPlaceholder() {
  return caches.match(URL_PLACEHOLDER).then(function (copia) {
    return copia || new Response(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#EFE7E1"/></svg>',
      { headers: { 'Content-Type': 'image/svg+xml' } }
    );
  });
}

// ===========================================================================
// Estrategia: Network First con timeout (historial del servidor)
// ===========================================================================
// ¿Por qué Network First? El historial y el consolidado cambian a cada rato (otros preventistas
// sincronizan visitas): lo correcto es mostrar lo más nuevo. Si la red falla o tarda más de
// HISTORIAL_TIMEOUT_MS, se usa la última copia guardada; si no hay copia, un JSON vacío con aviso.
// La página puede leer la cabecera `x-sw-fuente`: (sin cabecera) = red, 'cache' = copia, 'sin-copia'.
function networkFirst(solicitud) {
  return caches.open(CACHE_HISTORIAL).then(function (cache) {
    return Util.fetchConTimeout(solicitud, {}, CONFIG.HISTORIAL_TIMEOUT_MS)
      .then(function (respuesta) {
        if (respuesta.status >= 500) { throw new Error('HTTP ' + respuesta.status); }
        if (respuesta.ok) { return guardarConMarcaDeTiempo(cache, solicitud, respuesta); }
        return respuesta; // 4xx: se entrega tal cual y no se guarda
      })
      .catch(function () {
        return cache.match(solicitud).then(function (copia) {
          return copia || respuestaHistorialVacia(new URL(solicitud.url));
        });
      });
  });
}

function respuestaHistorialVacia(url) {
  if (/\/api\/consolidado/.test(url.pathname)) {
    return respuestaJson({ fecha: url.searchParams.get('fecha'), productos: [], sinConexion: true }, 200, 'sin-copia');
  }
  if (/\/api\/visitas\/[^/]+$/.test(url.pathname)) {
    return respuestaJson({ error: 'sin_conexion', mensaje: 'Sin conexión y sin copia de esta visita' }, 503, 'sin-copia');
  }
  return respuestaJson([], 200, 'sin-copia');
}

// ===========================================================================
// Utilidades de respuesta
// ===========================================================================
function respuestaJson(datos, estado, fuente) {
  return new Response(JSON.stringify(datos), {
    status: estado,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'x-sw-fuente': fuente }
  });
}

function paginaSinConexion() {
  return new Response(
    '<!DOCTYPE html><html lang="es-MX"><meta charset="utf-8"><meta name="viewport" content="width=device-width">' +
    '<title>Sin conexión</title><body style="font-family:system-ui;padding:24px;background:#FFF8EF;color:#2B1B12">' +
    '<h1>Sin conexión</h1><p>Abre TuAntojo Ruta una vez con internet para poder usarla sin conexión.</p></body></html>',
    { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
  );
}

// ===========================================================================
// Comunicación SW → página (postMessage a TODAS las pestañas / la PWA abierta)
// ===========================================================================
// includeUncontrolled: también avisa a pestañas que aún no controla este SW.
function avisarClientes(mensaje) {
  return self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clientes) {
    clientes.forEach(function (cliente) { cliente.postMessage(mensaje); });
    return clientes.length;
  });
}

// ===========================================================================
// Comunicación página → SW
// ===========================================================================
// Si la página manda un MessageChannel (App.enviarAlSW), contestamos por ese puerto;
// si no, por event.source.
function responder(event, datos) {
  if (event.ports && event.ports[0]) {
    event.ports[0].postMessage(datos);
  } else if (event.source) {
    event.source.postMessage(datos);
  }
}

self.addEventListener('message', function (event) {
  const datos = event.data || {};

  switch (datos.tipo) {
    case 'SKIP_WAITING':
      // El usuario aceptó el banner "Nueva versión": este SW (en espera) se activa ya.
      self.skipWaiting();
      break;

    case 'OBTENER_VERSION':
      responder(event, { tipo: 'VERSION', version: CONFIG.APP_VERSION, caches: CACHES_VIGENTES });
      break;

    case 'ESTADO_CACHES':
      event.waitUntil(
        Util.describirCaches(PREFIJO_CACHES)
          .then(function (lista) { responder(event, { tipo: 'ESTADO_CACHES', caches: lista }); })
          .catch(function (error) { responder(event, { tipo: 'ERROR', mensaje: String(error && error.message) }); })
      );
      break;

    case 'LIMPIAR_IMAGENES':
      event.waitUntil(
        caches.delete(CACHE_IMAGENES)
          .then(function (borrada) { responder(event, { tipo: 'IMAGENES_LIMPIAS', borrada: borrada }); })
          .catch(function (error) { responder(event, { tipo: 'ERROR', mensaje: String(error && error.message) }); })
      );
      break;

    default:
      break;
  }
});

// ===========================================================================
// Background Sync (Integrante 3)
// ===========================================================================
// DEFENSA: cuando la página guarda una visita sin red, registra la etiqueta 'sync-visitas'
// (js/sync-cliente.js → registration.sync.register). El navegador dispara este evento CUANDO
// VUELVE LA RED, aunque la PWA esté cerrada (Chrome en Android). Aquí no hay página: el SW lee el
// Outbox de IndexedDB con SyncCore y envía cada visita.
//
// Reintentos: si la promesa de event.waitUntil() se RECHAZA, el navegador reintenta más tarde
// con espera exponencial. Por eso, si quedan visitas pendientes por falta de red, lanzamos un
// error. En el último intento (event.lastChance) se resuelve: ya no habrá más reintentos y las
// visitas se enviarán con el fallback de la página (al abrir la app o al volver la red).
self.addEventListener('sync', function (event) {
  if (event.tag !== CONFIG.SYNC_TAG) { return; }
  console.log('[SW] Evento sync "' + event.tag + '" (último intento: ' + Boolean(event.lastChance) + ')');
  event.waitUntil(sincronizarEnSegundoPlano(Boolean(event.lastChance)));
});

/** Resumen vacío para cuando otro proceso ya estaba sincronizando y esta ejecución se omitió. */
const RESUMEN_VACIO = { sincronizadas: 0, pendientes: 0, errores: 0 };

function sincronizarEnSegundoPlano(esUltimoIntento) {
  return avisarClientes({ tipo: 'SYNC_INICIO' })
    // esperar: true → si la página está sincronizando, el SW espera su turno (candado compartido).
    .then(function () { return SyncCore.procesarOutboxExclusivo({ esperar: true }); })
    .then(function (resumen) {
      const resultado = resumen || RESUMEN_VACIO;
      return avisarClientes(Object.assign({ tipo: 'SYNC_RESULTADO', origen: 'service-worker' }, resultado))
        .then(function () { return resultado; });
    })
    .then(function (resultado) {
      if (resultado.pendientes > 0 && !esUltimoIntento) {
        throw new Error('[SW] Quedan ' + resultado.pendientes + ' visita(s) pendientes: se reintentará.');
      }
    });
}
