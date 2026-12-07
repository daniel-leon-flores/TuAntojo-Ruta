/**
 * Módulo: Tests de hardware y sincronización (camera-helper, geo-helper, sync-core)
 * Responsable: Integrante 3 – Background Sync, hardware ético y fallback iOS
 * Propósito: Probar sin navegador y sin librerías (solo node:assert y promesas con .then):
 *            - RN-06: tamaño de la foto (ancho máx., sin agrandar) y peso en KB,
 *            - RN-02: vigilancia del GPS (se apaga siempre con clearWatch, entrega la mejor lectura),
 *            - 5.C: el envío del Outbox clasifica 2xx / duplicado / 4xx / red, y el candado impide
 *              que dos procesos envíen la misma visita a la vez (capa 2 contra duplicados).
 *            Se corre con `node tests/hardware-y-sync.test.js` (código 1 si algo falla).
 */
'use strict';

const assert = require('assert');

// Los módulos son clásicos (usan `self`): en Node `self` es globalThis.
globalThis.self = globalThis;
require('../js/config.js');
require('../js/utilidades.js');
require('../js/db-helper.js');
require('../js/reglas-negocio.js');
const Camara = require('../js/camera-helper.js');
const Geo = require('../js/geo-helper.js');

const CONFIG = globalThis.CONFIG;
const ESTADOS = globalThis.DB.ESTADOS_SYNC;

// ---------------------------------------------------------------------------------------------
// Mini ejecutor: cada prueba devuelve una promesa (o nada) y se ejecutan una tras otra.
// ---------------------------------------------------------------------------------------------
const pruebas = [];
let fallos = 0;

function prueba(nombre, funcion) {
  pruebas.push({ nombre: nombre, funcion: funcion });
}

function ejecutar() {
  pruebas.reduce(function (cadena, caso) {
    return cadena.then(function () {
      return Promise.resolve()
        .then(caso.funcion)
        .then(function () { console.log('  ok   ' + caso.nombre); })
        .catch(function (error) {
          fallos += 1;
          console.log('  FALLA ' + caso.nombre + '\n        ' + error.message);
        });
    });
  }, Promise.resolve()).then(function () {
    console.log('\nResultado: ' + (pruebas.length - fallos) + ' ok, ' + fallos + ' falla(s), de ' + pruebas.length + ' casos.');
    process.exit(fallos === 0 ? 0 : 1);
  });
}

// ---------------------------------------------------------------------------------------------
// RN-06 · tamaño y peso de la foto
// ---------------------------------------------------------------------------------------------
prueba('Camara.calcularDimensiones: reduce a 800 px de ancho conservando la proporción', function () {
  assert.deepStrictEqual(Camara.calcularDimensiones(1600, 1200, 800), { anchoPx: 800, altoPx: 600 });
  assert.deepStrictEqual(Camara.calcularDimensiones(4032, 3024, 800), { anchoPx: 800, altoPx: 600 });
});

prueba('Camara.calcularDimensiones: 800 px exactos y fotos pequeñas NO se agrandan', function () {
  assert.deepStrictEqual(Camara.calcularDimensiones(800, 450, 800), { anchoPx: 800, altoPx: 450 });
  assert.deepStrictEqual(Camara.calcularDimensiones(640, 480, 800), { anchoPx: 640, altoPx: 480 });
});

prueba('Camara.calcularDimensiones: 801 px sí se reduce (frontera)', function () {
  assert.strictEqual(Camara.calcularDimensiones(801, 600, 800).anchoPx, 800);
});

prueba('Camara.pesoEnKb: calcula los KB desde el base64 del data URL', function () {
  // 1368 caracteres base64 representan 1026 bytes, es decir 1 KB.
  const dataUrl = 'data:image/jpeg;base64,' + 'A'.repeat(1368);
  assert.strictEqual(Camara.pesoEnKb(dataUrl), 1);
});

prueba('Camara.detener: sin cámara encendida no falla (se puede llamar siempre)', function () {
  Camara.detener();
  assert.strictEqual(Camara.estaActiva(), false);
});

// ---------------------------------------------------------------------------------------------
// RN-02 · vigilancia del GPS
// ---------------------------------------------------------------------------------------------

/** Navegador falso: entrega las lecturas indicadas y cuenta los clearWatch. */
function instalarGeolocalizacionFalsa(lecturas, errorInicial) {
  const estadoFalso = { clearWatchLlamados: 0 };
  globalThis.navigator = {
    geolocation: {
      watchPosition: function (alExito, alError) {
        setTimeout(function () {
          if (errorInicial) { alError(errorInicial); }
          lecturas.forEach(function (precision) {
            alExito({ coords: { latitude: 18.85, longitude: -99.2, accuracy: precision }, timestamp: Date.now() });
          });
        }, 5);
        return 7;
      },
      clearWatch: function () { estadoFalso.clearWatchLlamados += 1; }
    }
  };
  return estadoFalso;
}

prueba('Geo.mejorarPrecision: termina en cuanto una lectura alcanza la meta y apaga el watch', function () {
  const falso = instalarGeolocalizacionFalsa([80, 40, 10]);
  return Geo.mejorarPrecision(50, 1000).then(function (lectura) {
    assert.strictEqual(lectura.precisionMetros, 40);
    assert.strictEqual(falso.clearWatchLlamados, 1);
  });
});

prueba('Geo.mejorarPrecision: al agotarse el tiempo entrega la MEJOR lectura (> meta) y apaga el watch', function () {
  const falso = instalarGeolocalizacionFalsa([120, 90, 200]);
  return Geo.mejorarPrecision(50, 60).then(function (lectura) {
    assert.strictEqual(lectura.precisionMetros, 90);
    assert.ok(lectura.precisionMetros > 50);
    assert.strictEqual(falso.clearWatchLlamados, 1);
  });
});

prueba('Geo.mejorarPrecision: permiso denegado rechaza con PERMISO_DENEGADO y apaga el watch', function () {
  const falso = instalarGeolocalizacionFalsa([], { code: 1 });
  return Geo.mejorarPrecision(50, 1000).then(function () {
    throw new Error('debía rechazar');
  }, function (error) {
    assert.strictEqual(error.codigo, Geo.ERRORES.PERMISO_DENEGADO);
    assert.strictEqual(falso.clearWatchLlamados, 1);
  });
});

prueba('Geo.mejorarPrecision: sin lecturas ni errores rechaza con TIEMPO_AGOTADO', function () {
  instalarGeolocalizacionFalsa([]);
  return Geo.mejorarPrecision(50, 40).then(function () {
    throw new Error('debía rechazar');
  }, function (error) {
    assert.strictEqual(error.codigo, Geo.ERRORES.TIEMPO_AGOTADO);
  });
});

prueba('Geo.solicitar: traduce los códigos del navegador a errores tipificados', function () {
  const casos = [[1, 'PERMISO_DENEGADO'], [2, 'NO_DISPONIBLE'], [3, 'TIEMPO_AGOTADO']];
  return casos.reduce(function (cadena, caso) {
    return cadena.then(function () {
      globalThis.navigator = { geolocation: { getCurrentPosition: function (ok, fallo) { fallo({ code: caso[0] }); } } };
      return Geo.solicitar().then(function () { throw new Error('debía rechazar'); }, function (error) {
        assert.strictEqual(error.codigo, caso[1]);
      });
    });
  }, Promise.resolve());
});

prueba('Geo.solicitar: dispositivo sin geolocalización → NO_DISPONIBLE', function () {
  globalThis.navigator = {};
  assert.strictEqual(Geo.disponible(), false);
  return Geo.solicitar().then(function () { throw new Error('debía rechazar'); }, function (error) {
    assert.strictEqual(error.codigo, Geo.ERRORES.NO_DISPONIBLE);
  });
});

prueba('Geo.distanciaMetros: usa la misma fórmula que las reglas (150 m al norte ≈ 150)', function () {
  const centro = { lat: 18.8506, lng: -99.2003 };
  const metros = Geo.distanciaMetros(centro, { lat: centro.lat + 150 / 111320, lng: centro.lng });
  assert.ok(Math.abs(metros - 150) < 1, 'distancia: ' + metros);
});

// ---------------------------------------------------------------------------------------------
// 5.C · SyncCore: clasificación de respuestas y candado
// ---------------------------------------------------------------------------------------------

/** Base de datos falsa en memoria con la misma API que usa SyncCore. */
function instalarBdFalsa(visitas) {
  const llamadas = { sincronizadas: [], errores: [], intentos: [] };
  globalThis.navigator = {}; // sin Web Locks: se prueba la bandera de respaldo
  globalThis.DB.obtenerPorIndice = function () {
    return Promise.resolve(visitas.filter(function (v) { return v.estatusSync === ESTADOS.PENDIENTE; }));
  };
  globalThis.DB.obtener = function (store, id) {
    return Promise.resolve(visitas.filter(function (v) { return v.idVisita === id; })[0] || null);
  };
  globalThis.DB.marcarSincronizada = function (id) {
    llamadas.sincronizadas.push(id);
    visitas.forEach(function (v) { if (v.idVisita === id) { v.estatusSync = ESTADOS.SINCRONIZADO; } });
    return Promise.resolve();
  };
  globalThis.DB.marcarError = function (id, mensaje) {
    llamadas.errores.push({ id: id, mensaje: mensaje });
    visitas.forEach(function (v) { if (v.idVisita === id) { v.estatusSync = ESTADOS.ERROR; } });
    return Promise.resolve();
  };
  globalThis.DB.registrarIntentoFallido = function (id, mensaje) {
    llamadas.intentos.push({ id: id, mensaje: mensaje });
    return Promise.resolve();
  };
  return llamadas;
}

function respuestaFalsa(estado, cuerpo) {
  return { status: estado, ok: estado >= 200 && estado < 300, json: function () { return Promise.resolve(cuerpo || {}); } };
}

function cargarSyncCore() {
  delete require.cache[require.resolve('../js/sync-core.js')];
  return require('../js/sync-core.js');
}

prueba('SyncCore.procesarOutbox: 201 y duplicado cuentan como sincronizadas', function () {
  const visitas = [
    { idVisita: 'A', estatusSync: ESTADOS.PENDIENTE },
    { idVisita: 'B', estatusSync: ESTADOS.PENDIENTE }
  ];
  const llamadas = instalarBdFalsa(visitas);
  let numero = 0;
  globalThis.fetch = function () {
    numero += 1;
    return Promise.resolve(numero === 1 ? respuestaFalsa(201) : respuestaFalsa(200, { duplicado: true }));
  };
  return cargarSyncCore().procesarOutbox().then(function (resumen) {
    assert.deepStrictEqual(resumen, { sincronizadas: 2, pendientes: 0, errores: 0 });
    assert.deepStrictEqual(llamadas.sincronizadas, ['A', 'B']);
  });
});

/** Cache API falsa: anota qué URLs se borran de qué caché. */
function instalarCachesFalso() {
  const borradas = [];
  globalThis.caches = {
    open: function (nombre) {
      return Promise.resolve({
        delete: function (url) { borradas.push({ cache: nombre, url: url }); return Promise.resolve(true); }
      });
    }
  };
  return borradas;
}

prueba('SyncCore: una visita CON pedido aceptada borra la copia de GET /productos (el stock cambió)', function () {
  const borradas = instalarCachesFalso();
  globalThis.fetch = function () { return Promise.resolve(respuestaFalsa(201)); };
  return cargarSyncCore().enviarVisita({ idVisita: 'A', pedido: { items: [] } }).then(function (resultado) {
    delete globalThis.caches;
    assert.strictEqual(resultado.estado, ESTADOS.SINCRONIZADO);
    assert.strictEqual(borradas.length, 1);
    assert.strictEqual(borradas[0].cache, CONFIG.CACHES.CATALOGOS);
    assert.ok(/\/api\/productos$/.test(borradas[0].url));
  });
});

prueba('SyncCore: visita SIN pedido, rechazada (422) o sin red NO toca la caché de productos', function () {
  const borradas = instalarCachesFalso();
  const envios = [
    function () { return Promise.resolve(respuestaFalsa(201)); },
    function () { return Promise.resolve(respuestaFalsa(422, { errores: [{ mensaje: 'Sin stock' }] })); },
    function () { return Promise.reject(new Error('Failed to fetch')); }
  ];
  const visitas = [{ idVisita: 'A', pedido: null }, { idVisita: 'B', pedido: {} }, { idVisita: 'C', pedido: {} }];
  const syncCore = cargarSyncCore();
  return visitas.reduce(function (cadena, visita, indice) {
    return cadena.then(function () {
      globalThis.fetch = envios[indice];
      return syncCore.enviarVisita(visita);
    });
  }, Promise.resolve()).then(function () {
    delete globalThis.caches;
    assert.strictEqual(borradas.length, 0);
  });
});

prueba('SyncCore.procesarOutbox: 422 → error con motivo; 503 y caída de red → siguen pendientes', function () {
  const visitas = [
    { idVisita: 'A', estatusSync: ESTADOS.PENDIENTE },
    { idVisita: 'B', estatusSync: ESTADOS.PENDIENTE },
    { idVisita: 'C', estatusSync: ESTADOS.PENDIENTE }
  ];
  const llamadas = instalarBdFalsa(visitas);
  const respuestas = [
    function () { return Promise.resolve(respuestaFalsa(422, { errores: [{ regla: 'RN-04', mensaje: 'Crédito excedido' }] })); },
    function () { return Promise.resolve(respuestaFalsa(503)); },
    function () { return Promise.reject(new Error('Failed to fetch')); }
  ];
  let turno = 0;
  globalThis.fetch = function () { return respuestas[turno++](); };
  return cargarSyncCore().procesarOutbox().then(function (resumen) {
    assert.deepStrictEqual(resumen, { sincronizadas: 0, pendientes: 2, errores: 1 });
    assert.ok(/Crédito excedido/.test(llamadas.errores[0].mensaje));
    assert.strictEqual(llamadas.intentos.length, 2);
  });
});

prueba('SyncCore.procesarOutbox: re-verifica y omite una visita que ya no está pendiente (capa 3)', function () {
  const visitas = [{ idVisita: 'A', estatusSync: ESTADOS.PENDIENTE }];
  instalarBdFalsa(visitas);
  const listaOriginal = globalThis.DB.obtenerPorIndice;
  // La lista inicial la ve pendiente, pero otro proceso la sincroniza antes del envío.
  globalThis.DB.obtenerPorIndice = function () {
    return listaOriginal().then(function (lista) {
      visitas[0].estatusSync = ESTADOS.SINCRONIZADO;
      return lista;
    });
  };
  let posts = 0;
  globalThis.fetch = function () { posts += 1; return Promise.resolve(respuestaFalsa(201)); };
  return cargarSyncCore().procesarOutbox().then(function (resumen) {
    assert.strictEqual(posts, 0);
    assert.deepStrictEqual(resumen, { sincronizadas: 0, pendientes: 0, errores: 0 });
  });
});

prueba('SyncCore.procesarOutboxExclusivo: dos llamadas a la vez → una se omite y hay UN solo POST (capa 2)', function () {
  const visitas = [{ idVisita: 'A', estatusSync: ESTADOS.PENDIENTE }];
  instalarBdFalsa(visitas);
  let posts = 0;
  globalThis.fetch = function () {
    posts += 1;
    return new Promise(function (resolve) { setTimeout(function () { resolve(respuestaFalsa(201)); }, 30); });
  };
  const SyncCore = cargarSyncCore();
  return Promise.all([
    SyncCore.procesarOutboxExclusivo({ esperar: false }),
    SyncCore.procesarOutboxExclusivo({ esperar: false })
  ]).then(function (resultados) {
    const omitidas = resultados.filter(function (r) { return r === null; }).length;
    assert.strictEqual(omitidas, 1);
    assert.strictEqual(posts, 1);
  });
});

prueba('SyncCore.procesarOutboxExclusivo: con navigator.locks usa el candado y se omite si está ocupado', function () {
  const visitas = [{ idVisita: 'A', estatusSync: ESTADOS.PENDIENTE }];
  instalarBdFalsa(visitas);
  const opcionesRecibidas = [];
  globalThis.navigator = {
    locks: {
      request: function (nombre, opciones, tarea) {
        opcionesRecibidas.push({ nombre: nombre, ifAvailable: opciones.ifAvailable });
        return Promise.resolve(tarea(null)); // candado NO disponible
      }
    }
  };
  let posts = 0;
  globalThis.fetch = function () { posts += 1; return Promise.resolve(respuestaFalsa(201)); };
  return cargarSyncCore().procesarOutboxExclusivo({ esperar: false }).then(function (resultado) {
    assert.strictEqual(resultado, null);
    assert.strictEqual(posts, 0);
    assert.strictEqual(opcionesRecibidas[0].nombre, CONFIG.SYNC_TAG);
    assert.strictEqual(opcionesRecibidas[0].ifAvailable, true);
  });
});

prueba('SyncCore.procesarOutboxExclusivo: el Service Worker (esperar: true) espera su turno', function () {
  instalarBdFalsa([]);
  const opcionesRecibidas = [];
  globalThis.navigator = {
    locks: {
      request: function (nombre, opciones, tarea) {
        opcionesRecibidas.push(opciones);
        return Promise.resolve(tarea({ name: nombre }));
      }
    }
  };
  return cargarSyncCore().procesarOutboxExclusivo({ esperar: true }).then(function (resumen) {
    assert.deepStrictEqual(resumen, { sincronizadas: 0, pendientes: 0, errores: 0 });
    assert.strictEqual(opcionesRecibidas[0].ifAvailable, false);
  });
});

ejecutar();
