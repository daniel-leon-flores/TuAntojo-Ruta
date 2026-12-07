/**
 * Módulo: Ayudante de geolocalización (self.Geo)
 * Responsable: Integrante 3 – Background Sync, hardware ético y fallback iOS
 * Propósito: Envolver `navigator.geolocation` en promesas con errores tipificados. Es independiente
 *            de la interfaz del asistente de visita (no toca el DOM): quien lo use decide qué
 *            mostrar. Solo contiene lecturas puntuales (una lectura, o una vigilancia corta para
 *            mejorar la precisión): NUNCA rastrea en segundo plano.
 * Requisitos que cubre: 5.D (API de Geo), RN-02 (precisión <= 50 m y Haversine), RN-01 (errores que
 *                       llevan al Plan B), Restricción 2 (callbacks nativos envueltos en new Promise)
 *
 * DEFENSA (hardware ético): ninguna función de este archivo se ejecuta sola al cargar la página.
 * `solicitar()` y `mejorarPrecision()` solo se invocan desde el manejador de clic del botón
 * "Permitir" de la tarjeta de pre-permiso (js/vistas/pre-permiso.js → js/vistas/visita.js).
 */
(function (raiz) {
  'use strict';

  // Códigos de error tipificados: la vista los traduce a la justificación del Plan B.
  const ERRORES = {
    PERMISO_DENEGADO: 'PERMISO_DENEGADO',
    NO_DISPONIBLE: 'NO_DISPONIBLE',
    TIEMPO_AGOTADO: 'TIEMPO_AGOTADO',
    CANCELADO: 'CANCELADO'
  };

  // Códigos numéricos de GeolocationPositionError (estándar del navegador).
  const CODIGO_NAVEGADOR_PERMISO = 1;
  const CODIGO_NAVEGADOR_NO_DISPONIBLE = 2;
  const CODIGO_NAVEGADOR_TIEMPO = 3;

  // Vigilancia en curso (a lo más una): permite cancelarla al salir de la vista.
  let vigilanciaActiva = null;

  /** ¿Este dispositivo expone la API de geolocalización? (RN-01: justificación `dispositivo_sin_gps`). */
  function disponible() {
    return Boolean(raiz.navigator && raiz.navigator.geolocation);
  }

  /** Crea un Error con el código tipificado y un mensaje entendible para la persona usuaria. */
  function crearError(codigo, mensaje) {
    const error = new Error(mensaje);
    error.codigo = codigo;
    return error;
  }

  /** Traduce el error del navegador (GeolocationPositionError) a uno de nuestros códigos. */
  function traducirError(errorNavegador) {
    const codigoNavegador = errorNavegador && errorNavegador.code;
    if (codigoNavegador === CODIGO_NAVEGADOR_PERMISO) {
      return crearError(ERRORES.PERMISO_DENEGADO, 'Permiso de ubicación denegado.');
    }
    if (codigoNavegador === CODIGO_NAVEGADOR_TIEMPO) {
      return crearError(ERRORES.TIEMPO_AGOTADO, 'No se obtuvo la ubicación a tiempo.');
    }
    if (codigoNavegador === CODIGO_NAVEGADOR_NO_DISPONIBLE) {
      return crearError(ERRORES.NO_DISPONIBLE, 'No hay señal de GPS en este momento.');
    }
    return crearError(ERRORES.NO_DISPONIBLE, 'No se pudo leer la ubicación.');
  }

  /** Convierte el GeolocationPosition del navegador en nuestro objeto simple. */
  function aLectura(posicion) {
    return {
      lat: posicion.coords.latitude,
      lng: posicion.coords.longitude,
      precisionMetros: posicion.coords.accuracy,
      timestamp: posicion.timestamp
    };
  }

  /** Opciones de alta precisión: DEFENSA: maximumAge 0 = nunca reutilizar una lectura vieja. */
  function opcionesGps(tiempoMaximoMs) {
    return { enableHighAccuracy: true, maximumAge: 0, timeout: tiempoMaximoMs };
  }

  /** Tiempo máximo de espera tomado de config.js (se cambia en un solo lugar). */
  function tiempoMaximoPredeterminado() {
    return raiz.CONFIG.GPS_TIMEOUT_MS;
  }

  /**
   * Estado del permiso de ubicación sin pedirlo: 'granted', 'denied', 'prompt' o 'desconocido'
   * (Safari no soporta navigator.permissions para geolocalización en todas sus versiones).
   * @returns {Promise<string>}
   */
  function estadoPermiso() {
    if (!raiz.navigator.permissions || typeof raiz.navigator.permissions.query !== 'function') {
      return Promise.resolve('desconocido');
    }
    return raiz.navigator.permissions.query({ name: 'geolocation' })
      .then(function (estado) { return estado.state; })
      .catch(function () { return 'desconocido'; });
  }

  /**
   * Una lectura puntual de la ubicación.
   * @returns {Promise<{lat:number, lng:number, precisionMetros:number, timestamp:number}>}
   *          rechaza con Error.codigo = PERMISO_DENEGADO | NO_DISPONIBLE | TIEMPO_AGOTADO
   */
  function solicitar() {
    return new Promise(function (resolve, reject) {
      if (!disponible()) {
        reject(crearError(ERRORES.NO_DISPONIBLE, 'Este dispositivo no tiene GPS.'));
        return;
      }
      raiz.navigator.geolocation.getCurrentPosition(
        function (posicion) { resolve(aLectura(posicion)); },
        function (errorNavegador) { reject(traducirError(errorNavegador)); },
        opcionesGps(tiempoMaximoPredeterminado())
      );
    });
  }

  /**
   * Vigila la ubicación unos segundos para obtener mejor precisión (RN-02).
   * Termina en cuanto una lectura alcanza `precisionObjetivoM` o al cumplirse `msMaximo`; en el
   * segundo caso entrega la MEJOR lectura obtenida (la vista decide si sirve o pasa al Plan B).
   * DEFENSA: `clearWatch` está en `terminar()`, que es la ÚNICA salida de la promesa, así la
   * vigilancia se apaga siempre (éxito, error, tiempo agotado o cancelación).
   * @param {number} precisionObjetivoM meta de precisión en metros (ej. CONFIG.PRECISION_MAX_M)
   * @param {number} msMaximo tiempo máximo de vigilancia en milisegundos
   * @returns {Promise<{lat:number, lng:number, precisionMetros:number, timestamp:number}>}
   */
  function mejorarPrecision(precisionObjetivoM, msMaximo) {
    return new Promise(function (resolve, reject) {
      if (!disponible()) {
        reject(crearError(ERRORES.NO_DISPONIBLE, 'Este dispositivo no tiene GPS.'));
        return;
      }
      const limiteMs = msMaximo || tiempoMaximoPredeterminado();
      let mejorLectura = null;
      let ultimoError = null;
      let terminada = false;
      let temporizador = null;
      let idVigilancia = null;

      function terminar(accion) {
        if (terminada) { return; }
        terminada = true;
        clearTimeout(temporizador);
        raiz.navigator.geolocation.clearWatch(idVigilancia);
        vigilanciaActiva = null;
        accion();
      }

      function alRecibirLectura(posicion) {
        const lectura = aLectura(posicion);
        if (!mejorLectura || lectura.precisionMetros < mejorLectura.precisionMetros) {
          mejorLectura = lectura;
        }
        if (lectura.precisionMetros <= precisionObjetivoM) {
          terminar(function () { resolve(lectura); });
        }
      }

      function alFallar(errorNavegador) {
        ultimoError = traducirError(errorNavegador);
        // Un permiso denegado no mejora esperando; los demás errores pueden ser pasajeros.
        if (ultimoError.codigo === ERRORES.PERMISO_DENEGADO) {
          terminar(function () { reject(ultimoError); });
        }
      }

      function alAgotarseElTiempo() {
        terminar(function () {
          if (mejorLectura) {
            resolve(mejorLectura);
          } else {
            reject(ultimoError || crearError(ERRORES.TIEMPO_AGOTADO, 'No se obtuvo la ubicación a tiempo.'));
          }
        });
      }

      vigilanciaActiva = {
        cancelar: function () {
          terminar(function () { reject(crearError(ERRORES.CANCELADO, 'Se canceló la lectura de ubicación.')); });
        }
      };
      temporizador = setTimeout(alAgotarseElTiempo, limiteMs);
      idVigilancia = raiz.navigator.geolocation.watchPosition(alRecibirLectura, alFallar, opcionesGps(limiteMs));
    });
  }

  /** Cancela la vigilancia en curso (al salir de la vista). No hace nada si no hay ninguna. */
  function detener() {
    if (vigilanciaActiva) { vigilanciaActiva.cancelar(); }
  }

  /**
   * Distancia Haversine en metros entre dos puntos { lat, lng }.
   * DEFENSA: la fórmula vive UNA sola vez, en reglas-negocio.js, porque el backend también la usa
   * para recalcular la geocerca; así app y servidor nunca difieren.
   */
  function distanciaMetros(puntoA, puntoB) {
    return raiz.Reglas.distanciaMetros(puntoA, puntoB);
  }

  raiz.Geo = {
    ERRORES: ERRORES,
    disponible: disponible,
    estadoPermiso: estadoPermiso,
    solicitar: solicitar,
    mejorarPrecision: mejorarPrecision,
    detener: detener,
    distanciaMetros: distanciaMetros
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = raiz.Geo;
  }
})(typeof self !== 'undefined' ? self : globalThis);
