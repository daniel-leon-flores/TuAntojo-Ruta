/**
 * Módulo: Núcleo de sincronización del Outbox (self.SyncCore)
 * Responsable: Integrante 2 – Andrea Aquino – Motor de persistencia y patrón Outbox
 * Propósito: Enviar las visitas `pendiente` al backend y actualizar su estatus en IndexedDB.
 *            Módulo COMPARTIDO: lo usa la página y el Service Worker mediante importScripts().
 *            NO registra el evento `sync` ni escucha `online`: eso pertenece al Integrante 3
 *            (sw.js y js/sync-cliente.js), que llaman a estas mismas funciones. La Fase 4 agregó
 *            aquí `procesarOutboxExclusivo` (candado compartido entre página y Service Worker).
 * Requisitos que cubre: 5.C (flujo Outbox: 2xx/duplicado → sincronizado, red/timeout/5xx →
 *                       pendiente con intento, 4xx → error), capas 3 y 4 anti-duplicados,
 *                       RN-07 (no se modifica lo ya sincronizado)
 */
(function (raiz) {
  'use strict';

  const ESTADOS = raiz.DB.ESTADOS_SYNC;
  const STORE_OUTBOX = raiz.DB.STORES.OUTBOX;
  const INDICE_ESTATUS = 'estatusSync';

  /** Lee el cuerpo JSON sin que un cuerpo vacío o inválido rompa la sincronización. */
  function leerCuerpo(respuesta) {
    if (typeof respuesta.json !== 'function') { return Promise.resolve({}); }
    return respuesta.json().catch(function () { return {}; });
  }

  /** Convierte los errores del backend (422) en un mensaje legible para la bitácora. */
  function mensajeDeErrores(datos) {
    if (datos && Array.isArray(datos.errores) && datos.errores.length > 0) {
      return datos.errores.map(function (error) { return error.mensaje || ''; }).join(' ');
    }
    // Los demás errores del backend (JSON inválido, ruta, etc.) son para el desarrollador: el usuario ve un texto general.
    return 'La oficina no aceptó la visita.';
  }

  /** Clasifica la respuesta HTTP en uno de los tres estados del Outbox. */
  function interpretarRespuesta(respuesta) {
    if (respuesta.status >= 500) {
      return Promise.resolve({
        estado: ESTADOS.PENDIENTE,
        mensaje: 'La oficina no pudo recibir la visita por ahora.'
      });
    }
    return leerCuerpo(respuesta).then(function (datos) {
      if (respuesta.ok) {
        // 201 creada o 200 { duplicado: true }: ambas cuentan como éxito (idempotencia del backend).
        return { estado: ESTADOS.SINCRONIZADO, duplicado: Boolean(datos && datos.duplicado) };
      }
      return { estado: ESTADOS.ERROR, mensaje: mensajeDeErrores(datos) };
    });
  }

  /**
   * Borra de la Cache API la copia del catálogo de productos.
   * DEFENSA: al recibir un pedido el servidor descuenta `stockDisponible`, pero el Service Worker guarda
   * GET /api/productos por 12 h (Cache First con TTL). Sin este borrado la app seguiría mostrando el stock
   * de antes aunque ya se hubiera descontado; con él, la siguiente descarga del catálogo va a la red.
   * Nunca rechaza: si no hay Cache API (pruebas en Node) o falla, solo se avisa en consola.
   * @returns {Promise<void>}
   */
  function invalidarCatalogoProductos() {
    if (!raiz.caches || !raiz.CONFIG || !raiz.CONFIG.CACHES) { return Promise.resolve(); }
    return raiz.caches.open(raiz.CONFIG.CACHES.CATALOGOS)
      .then(function (cache) { return cache.delete(raiz.Util.urlApi('productos')); })
      .then(function () { return undefined; })
      .catch(function (error) {
        console.warn('[SYNC] No se pudo invalidar el catálogo de productos:', error.message);
      });
  }

  /** Si el servidor aceptó una visita con pedido, el inventario cambió: se invalida la copia del catálogo. */
  function alAceptarVisita(visita, resultado) {
    if (resultado.estado !== ESTADOS.SINCRONIZADO || !visita.pedido) { return resultado; }
    return invalidarCatalogoProductos().then(function () { return resultado; });
  }

  /**
   * Envía UNA visita al backend. Nunca lanza: siempre devuelve un resultado tipado para que
   * `procesarOutbox` pueda decidir qué estatus guardar.
   * @param {Object} visita documento completo del outbox
   * @returns {Promise<{estado: string, mensaje?: string, duplicado?: boolean}>}
   */
  function enviarVisita(visita) {
    const opciones = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(visita)
    };
    return raiz.Util.fetchConTimeout(raiz.Util.urlApi('visitas'), opciones)
      .then(interpretarRespuesta)
      .then(function (resultado) { return alAceptarVisita(visita, resultado); })
      .catch(function (error) {
        // Caída de red o timeout: NO es error de rechazo, la visita sigue en la cola.
        console.warn('[SYNC] Visita ' + visita.idVisita + ' no enviada:', error.message);
        return { estado: ESTADOS.PENDIENTE, mensaje: 'No hay señal. Se volverá a intentar.' };
      });
  }

  /** Aplica el resultado del envío a los dos stores, en una sola operación de DB. */
  function registrarResultado(idVisita, resultado) {
    if (resultado.estado === ESTADOS.SINCRONIZADO) {
      return raiz.DB.marcarSincronizada(idVisita, new Date().toISOString())
        .then(function () { return 'sincronizadas'; });
    }
    if (resultado.estado === ESTADOS.ERROR) {
      return raiz.DB.marcarError(idVisita, resultado.mensaje)
        .then(function () { return 'errores'; });
    }
    return raiz.DB.registrarIntentoFallido(idVisita, resultado.mensaje)
      .then(function () { return 'pendientes'; });
  }

  /**
   * Procesa UNA visita. DEFENSA: vuelve a leer el registro antes del POST, porque otra pestaña
   * o el Service Worker pudo sincronizarlo mientras tanto (capa 3 contra duplicados).
   * @returns {Promise<string|null>} clave del resumen que incrementar, o null si se omitió
   */
  function procesarUnaVisita(visita) {
    return raiz.DB.obtener(STORE_OUTBOX, visita.idVisita)
      .then(function (actual) {
        if (!actual || actual.estatusSync !== ESTADOS.PENDIENTE) {
          console.info('[SYNC] Visita ' + visita.idVisita + ' omitida: ya no está pendiente.');
          return null;
        }
        return enviarVisita(actual).then(function (resultado) {
          return registrarResultado(actual.idVisita, resultado);
        });
      })
      .catch(function (error) {
        // Un fallo local no debe detener el resto de la cola.
        console.error('[SYNC] Fallo al procesar ' + visita.idVisita + ':', error.message);
        return 'pendientes';
      });
  }

  /**
   * Procesa TODAS las visitas pendientes en secuencia (reduce de promesas), no en paralelo:
   * así no se envía dos veces la misma visita ni se saturan rutas con señal débil.
   * @returns {Promise<{sincronizadas: number, pendientes: number, errores: number}>}
   */
  function procesarOutbox() {
    const resumen = { sincronizadas: 0, pendientes: 0, errores: 0 };
    return raiz.DB.obtenerPorIndice(STORE_OUTBOX, INDICE_ESTATUS, ESTADOS.PENDIENTE)
      .then(function (visitas) {
        return visitas.reduce(function (cadena, visita) {
          return cadena.then(function (acumulado) {
            return procesarUnaVisita(visita).then(function (clave) {
              if (clave && Object.prototype.hasOwnProperty.call(acumulado, clave)) {
                acumulado[clave] += 1;
              }
              return acumulado;
            });
          });
        }, Promise.resolve(resumen));
      })
      .catch(function (error) {
        console.error('[SYNC] No se pudo procesar el outbox:', error.message);
        throw error;
      });
  }

  // ---------------------------------------------------------------------------
  // Capa 2 contra duplicados: candado de exclusión mutua (Fase 4 – Integrante 3)
  // ---------------------------------------------------------------------------

  const NOMBRE_CANDADO = raiz.CONFIG ? raiz.CONFIG.SYNC_TAG : 'sync-visitas';
  let sincronizandoEnEsteContexto = false; // bandera de respaldo cuando no existe navigator.locks

  function hayWebLocks() {
    return typeof raiz.navigator !== 'undefined' && raiz.navigator.locks &&
      typeof raiz.navigator.locks.request === 'function';
  }

  /**
   * Procesa el Outbox garantizando que NADIE más lo procese al mismo tiempo.
   * DEFENSA: `navigator.locks` es compartido por TODAS las pestañas y por el Service Worker del
   * mismo origen, así que el evento `sync` y el botón "Sincronizar ahora" no pueden enviar la misma
   * visita a la vez. Si el navegador no tiene Web Locks (Safari antiguo) se usa una bandera en
   * memoria, que protege al menos dentro de una misma pestaña.
   * @param {{esperar?: boolean}} [opciones] `esperar: true` (Service Worker) espera su turno;
   *        `false` (página, por defecto) se omite si ya hay otro procesando.
   * @returns {Promise<{sincronizadas:number, pendientes:number, errores:number}|null>}
   *          el resumen, o `null` si se omitió porque otro ya estaba procesando
   */
  function procesarOutboxExclusivo(opciones) {
    const esperar = Boolean(opciones && opciones.esperar);

    if (hayWebLocks()) {
      return raiz.navigator.locks.request(NOMBRE_CANDADO, { ifAvailable: !esperar }, function (candado) {
        if (!candado) { return null; }
        return procesarOutbox();
      });
    }

    if (sincronizandoEnEsteContexto) { return Promise.resolve(null); }
    sincronizandoEnEsteContexto = true;
    return procesarOutbox().then(function (resumen) {
      sincronizandoEnEsteContexto = false;
      return resumen;
    }, function (error) {
      sincronizandoEnEsteContexto = false;
      throw error;
    });
  }

  raiz.SyncCore = {
    enviarVisita: enviarVisita,
    procesarOutbox: procesarOutbox,
    procesarOutboxExclusivo: procesarOutboxExclusivo
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = raiz.SyncCore;
  }
})(typeof self !== 'undefined' ? self : globalThis);
