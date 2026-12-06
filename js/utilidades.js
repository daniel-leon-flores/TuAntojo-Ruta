/**
 * Módulo: Utilidades compartidas (self.Util)
 * Responsable: Equipo – mantenido por Integrante 1 (Arquitectura base)
 * Propósito: Funciones pequeñas que usan varios módulos: identificadores únicos, fechas en la
 *            zona horaria de México, formato de moneda, fetch con tiempo límite y medición de
 *            cachés. Se carga en la página, en el Service Worker (importScripts) y en Node,
 *            por eso NO usa window ni document.
 * Requisitos que cubre: Restricción 2 (asincronía con new Promise), 4.B (timeout del Network First),
 *                       4.C (folios / idVisita), 5.B (tamaño de cachés)
 */
(function (raiz) {
  'use strict';

  function config() {
    return raiz.CONFIG || {};
  }

  function zonaHoraria() {
    return config().ZONA_HORARIA || 'America/Mexico_City';
  }

  // ---------------------------------------------------------------------------
  // Identificadores
  // ---------------------------------------------------------------------------

  /**
   * Genera un UUID versión 4.
   * crypto.randomUUID() solo existe en contextos seguros (HTTPS o localhost) y en navegadores
   * recientes; si no está, se arma a mano con crypto.getRandomValues() y, como último recurso,
   * con Math.random().
   */
  function uuid() {
    const cripto = raiz.crypto;
    if (cripto && typeof cripto.randomUUID === 'function') {
      return cripto.randomUUID();
    }

    const bytes = new Uint8Array(16);
    if (cripto && typeof cripto.getRandomValues === 'function') {
      cripto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < 16; i++) {
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40; // versión 4
    bytes[8] = (bytes[8] & 0x3f) | 0x80; // variante RFC 4122

    let hex = '';
    for (let j = 0; j < 16; j++) {
      hex += (bytes[j] + 0x100).toString(16).slice(1);
    }
    return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' +
      hex.slice(16, 20) + '-' + hex.slice(20);
  }

  // ---------------------------------------------------------------------------
  // Fechas (siempre en la zona horaria de México)
  // ---------------------------------------------------------------------------

  /** Fecha y hora legibles: "05/12/2026, 11:30". */
  function fechaHoraMX(fecha) {
    const f = fecha ? new Date(fecha) : new Date();
    return new Intl.DateTimeFormat('es-MX', {
      timeZone: zonaHoraria(),
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit'
    }).format(f);
  }

  /** Solo la hora: "11:30". */
  function horaMX(fecha) {
    const f = fecha ? new Date(fecha) : new Date();
    return new Intl.DateTimeFormat('es-MX', {
      timeZone: zonaHoraria(), hour: '2-digit', minute: '2-digit'
    }).format(f);
  }

  /**
   * Día en formato AAAA-MM-DD según México (no según UTC).
   * Ejemplo: 2026-12-05T03:00:00Z es todavía 2026-12-04 en México.
   * Se usa para "visitas del día", el consolidado y el folio local.
   */
  function diaMX(fecha) {
    const f = fecha ? new Date(fecha) : new Date();
    // El formato en-CA produce AAAA-MM-DD.
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: zonaHoraria(), year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(f);
  }

  // ---------------------------------------------------------------------------
  // Formatos
  // ---------------------------------------------------------------------------

  /** 1234.5 → "$1,234.50" (pesos mexicanos). */
  function formatoMoneda(monto) {
    return new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' })
      .format(Number(monto) || 0);
  }

  /** 1536 → "1.5 KB". */
  function formatoBytes(bytes) {
    let valor = Number(bytes) || 0;
    const unidades = ['B', 'KB', 'MB', 'GB'];
    let i = 0;
    while (valor >= 1024 && i < unidades.length - 1) {
      valor = valor / 1024;
      i++;
    }
    return (i === 0 ? valor : valor.toFixed(1)) + ' ' + unidades[i];
  }

  // ---------------------------------------------------------------------------
  // Red
  // ---------------------------------------------------------------------------

  /** Construye la URL completa de un endpoint: urlApi('productos') → <API_BASE>/api/productos */
  function urlApi(ruta) {
    const base = String(config().API_BASE || '').replace(/\/+$/, '');
    return base + '/api/' + String(ruta || '').replace(/^\/+/, '');
  }

  /**
   * fetch con tiempo límite.
   * fetch() no tiene timeout propio: si la red "cuelga" (muy común con señal débil), la promesa
   * nunca termina. Aquí se arma con new Promise + setTimeout + AbortController:
   *  - si la respuesta llega antes del límite → resolve(respuesta)
   *  - si se cumple el límite → se aborta la petición y reject(error con codigo 'TIEMPO_AGOTADO')
   *  - si falla la red → reject(error con codigo 'RED')
   * La bandera `terminado` evita resolver/rechazar dos veces.
   */
  function fetchConTimeout(recurso, opciones, ms) {
    const limite = ms || config().FETCH_TIMEOUT_MS || 8000;

    return new Promise(function (resolve, reject) {
      const controlador = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const opcionesFinales = Object.assign({}, opciones || {});
      if (controlador) {
        opcionesFinales.signal = controlador.signal;
      }
      let terminado = false;

      const temporizador = setTimeout(function () {
        if (terminado) { return; }
        terminado = true;
        if (controlador) { controlador.abort(); }
        const error = new Error('La solicitud tardó más de ' + limite + ' ms');
        error.codigo = 'TIEMPO_AGOTADO';
        reject(error);
      }, limite);

      fetch(recurso, opcionesFinales).then(function (respuesta) {
        if (terminado) { return; }
        terminado = true;
        clearTimeout(temporizador);
        resolve(respuesta);
      }, function (error) {
        if (terminado) { return; }
        terminado = true;
        clearTimeout(temporizador);
        error.codigo = error.codigo || 'RED';
        reject(error);
      });
    });
  }

  // ---------------------------------------------------------------------------
  // Cache Storage (la usa la vista Almacenamiento y el Service Worker)
  // ---------------------------------------------------------------------------

  /** Suma el tamaño de cada respuesta guardada en una caché. */
  function medirCache(nombre) {
    return caches.open(nombre).then(function (cache) {
      return cache.keys().then(function (solicitudes) {
        return Promise.all(solicitudes.map(function (solicitud) {
          return cache.match(solicitud).then(function (respuesta) {
            return respuesta ? respuesta.clone().blob().then(function (b) { return b.size; }) : 0;
          });
        })).then(function (tamanos) {
          const total = tamanos.reduce(function (suma, t) { return suma + t; }, 0);
          return { nombre: nombre, entradas: solicitudes.length, bytes: total };
        });
      });
    });
  }

  /**
   * Lista las cachés del origen con su número de entradas y tamaño.
   * @param {string} [prefijo] solo las que empiezan así (ej. 'ta-'). En github.io el origen
   *                           <usuario>.github.io se comparte con los demás repos del usuario.
   */
  function describirCaches(prefijo) {
    if (typeof caches === 'undefined') {
      return Promise.resolve([]);
    }
    return caches.keys().then(function (nombres) {
      const propias = nombres.filter(function (n) { return !prefijo || n.indexOf(prefijo) === 0; });
      return Promise.all(propias.map(medirCache));
    });
  }

  const Util = {
    uuid: uuid,
    fechaHoraMX: fechaHoraMX,
    horaMX: horaMX,
    diaMX: diaMX,
    formatoMoneda: formatoMoneda,
    formatoBytes: formatoBytes,
    urlApi: urlApi,
    fetchConTimeout: fetchConTimeout,
    describirCaches: describirCaches
  };

  raiz.Util = Util;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Util;
  }
})(typeof self !== 'undefined' ? self : globalThis);
