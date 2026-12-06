/**
 * Módulo: Núcleo de sincronización del Outbox (self.SyncCore)
 * Responsable: Integrante 2 – Andrea Aquino – Motor de persistencia y patrón Outbox
 * Propósito: Enviar las visitas `pendiente` al backend y actualizar su estatus en IndexedDB.
 *            Módulo COMPARTIDO: lo usa la página y, en la Fase 4, el Service Worker mediante
 *            importScripts(). NO registra el evento `sync` ni escucha `online`: eso pertenece
 *            al Integrante 3, que llamará a estas mismas funciones.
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
  function mensajeDeErrores(datos, estadoHttp) {
    if (datos && Array.isArray(datos.errores) && datos.errores.length > 0) {
      return datos.errores.map(function (error) {
        return (error.regla ? '[' + error.regla + '] ' : '') + (error.mensaje || '');
      }).join('; ');
    }
    if (datos && datos.error) { return String(datos.error); }
    return 'El servidor rechazó la visita (HTTP ' + estadoHttp + ')';
  }

  /** Clasifica la respuesta HTTP en uno de los tres estados del Outbox. */
  function interpretarRespuesta(respuesta) {
    if (respuesta.status >= 500) {
      return Promise.resolve({
        estado: ESTADOS.PENDIENTE,
        mensaje: 'El servidor no respondió correctamente (HTTP ' + respuesta.status + ')'
      });
    }
    return leerCuerpo(respuesta).then(function (datos) {
      if (respuesta.ok) {
        // 201 creada o 200 { duplicado: true }: ambas cuentan como éxito (idempotencia del backend).
        return { estado: ESTADOS.SINCRONIZADO, duplicado: Boolean(datos && datos.duplicado) };
      }
      return { estado: ESTADOS.ERROR, mensaje: mensajeDeErrores(datos, respuesta.status) };
    });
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
      .catch(function (error) {
        // Caída de red o timeout: NO es error de rechazo, la visita sigue en la cola.
        console.warn('[SYNC] Visita ' + visita.idVisita + ' no enviada:', error.message);
        return { estado: ESTADOS.PENDIENTE, mensaje: error.message };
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

  raiz.SyncCore = {
    enviarVisita: enviarVisita,
    procesarOutbox: procesarOutbox
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = raiz.SyncCore;
  }
})(typeof self !== 'undefined' ? self : globalThis);
