/**
 * Módulo: Ayudante de cámara (self.Camara)
 * Responsable: Integrante 3 – Background Sync, hardware ético y fallback iOS
 * Propósito: Encender la cámara en un <video>, alternar frontal/trasera, capturar una foto
 *            optimizada (canvas oculto) y APAGAR la cámara en cuanto deja de usarse. Es independiente
 *            de la interfaz del asistente: recibe el elemento <video> y devuelve promesas.
 * Requisitos que cubre: 5.D (API de Camara), RN-06 (ancho máx. 800 px y JPEG 0.7 antes de encolar,
 *                       también con el respaldo <input type="file">), 4.A (video con playsinline en iOS)
 *
 * DEFENSA (hardware ético): `iniciar()` solo se invoca desde el clic del botón "Permitir" de la
 * tarjeta de pre-permiso. La cámara se detiene al capturar, al salir de la vista (`desmontar`),
 * en `visibilitychange → hidden` y en `pagehide` (listeners al final de este archivo).
 */
(function (raiz) {
  'use strict';

  const MODO_TRASERA = 'environment';
  const MODO_FRONTAL = 'user';
  const TIPO_IMAGEN = 'image/jpeg';
  const BYTES_POR_KB = 1024;
  const PROPORCION_BASE64 = 3 / 4; // cada 4 caracteres base64 representan 3 bytes

  const ERRORES = {
    PERMISO_DENEGADO: 'PERMISO_DENEGADO',
    NO_DISPONIBLE: 'NO_DISPONIBLE',
    EN_USO: 'EN_USO'
  };

  // Estado interno: una sola cámara activa a la vez.
  let flujoActivo = null;     // MediaStream en uso
  let elementoVideo = null;   // <video> donde se muestra
  let modoActual = MODO_TRASERA;
  let numeroInicio = 0;       // descarta un getUserMedia que llega tarde (usuario ya salió)

  function crearError(codigo, mensaje) {
    const error = new Error(mensaje);
    error.codigo = codigo;
    return error;
  }

  /** Traduce los errores de getUserMedia (DOMException.name) a nuestros códigos. */
  function traducirError(error) {
    const nombre = error && error.name;
    if (nombre === 'NotAllowedError' || nombre === 'SecurityError' || nombre === 'PermissionDeniedError') {
      return crearError(ERRORES.PERMISO_DENEGADO, 'Permiso de cámara denegado.');
    }
    if (nombre === 'NotReadableError' || nombre === 'TrackStartError') {
      return crearError(ERRORES.EN_USO, 'La cámara está siendo usada por otra aplicación.');
    }
    return crearError(ERRORES.NO_DISPONIBLE, 'No se encontró una cámara disponible.');
  }

  /** ¿El navegador permite abrir la cámara con getUserMedia? */
  function disponible() {
    return Boolean(raiz.navigator && raiz.navigator.mediaDevices &&
      typeof raiz.navigator.mediaDevices.getUserMedia === 'function');
  }

  /** ¿Hay una cámara encendida en este momento? */
  function estaActiva() {
    return flujoActivo !== null;
  }

  /** Estado del permiso de cámara sin pedirlo: 'granted' | 'denied' | 'prompt' | 'desconocido'. */
  function estadoPermiso() {
    if (!raiz.navigator.permissions || typeof raiz.navigator.permissions.query !== 'function') {
      return Promise.resolve('desconocido');
    }
    return raiz.navigator.permissions.query({ name: 'camera' })
      .then(function (estado) { return estado.state; })
      .catch(function () { return 'desconocido'; }); // Safari lanza error con 'camera'
  }

  // ---------------------------------------------------------------------------
  // Encender y apagar
  // ---------------------------------------------------------------------------

  /**
   * Apaga la cámara: `track.stop()` de TODAS las pistas y desconecta el <video>.
   * DEFENSA: solo quitar el srcObject NO apaga la cámara; el LED sigue encendido hasta que cada
   * pista se detiene con stop(). Por eso recorremos `getTracks()`.
   */
  function detener() {
    numeroInicio += 1; // si un getUserMedia sigue pendiente, su resultado se descartará
    if (flujoActivo) {
      flujoActivo.getTracks().forEach(function (pista) { pista.stop(); });
      flujoActivo = null;
      console.info('[CAMARA] Cámara detenida.');
    }
    if (elementoVideo) {
      elementoVideo.pause();
      elementoVideo.srcObject = null;
    }
  }

  /** Restricciones de video: cámara pedida (ideal, no obligatoria) y resolución moderada. */
  function restriccionesDeVideo(modo) {
    return { audio: false, video: { facingMode: { ideal: modo }, width: { ideal: 1280 } } };
  }

  /** Conecta el flujo al <video>. `muted` + `playsinline` hacen que iOS lo reproduzca en la página. */
  function mostrarEnVideo(video, flujo) {
    video.setAttribute('playsinline', '');
    video.setAttribute('autoplay', '');
    video.muted = true; // el atributo HTML solo no basta en algunas versiones de Safari
    video.srcObject = flujo;
    return video.play().catch(function () { /* autoplay ya lo reproduce; no es un fallo */ });
  }

  /**
   * Enciende la cámara y la muestra en `videoEl`.
   * @param {HTMLVideoElement} videoEl elemento <video autoplay playsinline muted>
   * @param {string} [facingMode] 'environment' (trasera, por defecto) o 'user' (frontal)
   * @returns {Promise<MediaStream>} rechaza con Error.codigo = PERMISO_DENEGADO | NO_DISPONIBLE | EN_USO
   */
  function iniciar(videoEl, facingMode) {
    if (!disponible()) {
      return Promise.reject(crearError(ERRORES.NO_DISPONIBLE, 'Este navegador no permite usar la cámara.'));
    }
    detener(); // nunca dos cámaras a la vez
    const miInicio = numeroInicio;
    elementoVideo = videoEl;
    modoActual = facingMode || MODO_TRASERA;

    return raiz.navigator.mediaDevices.getUserMedia(restriccionesDeVideo(modoActual))
      .then(function (flujo) {
        if (miInicio !== numeroInicio) {
          // La persona salió de la vista mientras se pedía el permiso: se apaga de inmediato.
          flujo.getTracks().forEach(function (pista) { pista.stop(); });
          throw crearError(ERRORES.NO_DISPONIBLE, 'Se canceló el encendido de la cámara.');
        }
        flujoActivo = flujo;
        return mostrarEnVideo(videoEl, flujo).then(function () { return flujo; });
      }, function (error) {
        throw traducirError(error);
      });
  }

  /**
   * Cambia entre cámara trasera y frontal.
   * DEFENSA: `iniciar()` llama primero a `detener()`, que hace stop() de todas las pistas antes de
   * pedir la otra cámara; en teléfonos de pocos recursos abrir dos a la vez falla.
   * @returns {Promise<MediaStream>}
   */
  function alternar() {
    if (!elementoVideo) {
      return Promise.reject(crearError(ERRORES.NO_DISPONIBLE, 'Primero enciende la cámara.'));
    }
    const nuevoModo = modoActual === MODO_TRASERA ? MODO_FRONTAL : MODO_TRASERA;
    return iniciar(elementoVideo, nuevoModo);
  }

  // ---------------------------------------------------------------------------
  // Captura y optimización (RN-06)
  // ---------------------------------------------------------------------------

  /**
   * Calcula el tamaño final de la foto: ancho máximo `anchoMaxPx`, misma proporción, sin agrandar.
   * Función pura (se prueba en Node).
   * @returns {{anchoPx: number, altoPx: number}}
   */
  function calcularDimensiones(anchoOriginalPx, altoOriginalPx, anchoMaxPx) {
    if (anchoOriginalPx <= anchoMaxPx) {
      return { anchoPx: anchoOriginalPx, altoPx: altoOriginalPx };
    }
    const escala = anchoMaxPx / anchoOriginalPx;
    return { anchoPx: anchoMaxPx, altoPx: Math.round(altoOriginalPx * escala) };
  }

  /** Peso aproximado en KB de un data URL (calculado desde su parte base64). */
  function pesoEnKb(dataUrl) {
    const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
    return Math.round((base64.length * PROPORCION_BASE64 / BYTES_POR_KB) * 10) / 10;
  }

  /**
   * Dibuja la imagen en un <canvas> OCULTO (nunca se agrega a la página) y la exporta como JPEG.
   * DEFENSA RN-06: ancho máx. CONFIG.ANCHO_MAX_FOTO_PX y calidad CONFIG.CALIDAD_JPEG, ambos
   * editables en js/config.js. Es la ÚNICA ruta de salida de una foto: la usan la cámara en vivo
   * y el respaldo <input type="file">.
   * @param {CanvasImageSource} fuente <video> o <img> ya cargado
   * @param {number} anchoOriginalPx ancho real de la fuente
   * @param {number} altoOriginalPx alto real de la fuente
   * @returns {{dataUrl: string, anchoPx: number, altoPx: number, pesoKb: number}}
   */
  function optimizarEnCanvas(fuente, anchoOriginalPx, altoOriginalPx) {
    if (!anchoOriginalPx || !altoOriginalPx) {
      throw new Error('[CAMARA] La imagen todavía no tiene tamaño; espera a que cargue.');
    }
    const medidas = calcularDimensiones(anchoOriginalPx, altoOriginalPx, raiz.CONFIG.ANCHO_MAX_FOTO_PX);
    const lienzo = document.createElement('canvas');
    lienzo.width = medidas.anchoPx;
    lienzo.height = medidas.altoPx;
    lienzo.getContext('2d').drawImage(fuente, 0, 0, medidas.anchoPx, medidas.altoPx);
    const dataUrl = lienzo.toDataURL(TIPO_IMAGEN, raiz.CONFIG.CALIDAD_JPEG);
    return { dataUrl: dataUrl, anchoPx: medidas.anchoPx, altoPx: medidas.altoPx, pesoKb: pesoEnKb(dataUrl) };
  }

  /**
   * Toma una foto del <video> en vivo, ya optimizada.
   * @returns {Promise<{dataUrl: string, anchoPx: number, altoPx: number, pesoKb: number}>}
   */
  function capturar() {
    return new Promise(function (resolve, reject) {
      if (!elementoVideo || !flujoActivo) {
        reject(new Error('[CAMARA] La cámara no está encendida.'));
        return;
      }
      resolve(optimizarEnCanvas(elementoVideo, elementoVideo.videoWidth, elementoVideo.videoHeight));
    });
  }

  /**
   * Respaldo sin cámara en vivo: procesa el archivo del <input type="file" capture="environment">
   * por el MISMO canvas, así cumple RN-06 igual que la cámara.
   * @param {File} archivo imagen elegida o tomada con la app de cámara del sistema
   * @returns {Promise<{dataUrl: string, anchoPx: number, altoPx: number, pesoKb: number}>}
   */
  function procesarArchivo(archivo) {
    return new Promise(function (resolve, reject) {
      if (!archivo || archivo.type.indexOf('image/') !== 0) {
        reject(new Error('Elige un archivo de imagen.'));
        return;
      }
      const direccionTemporal = URL.createObjectURL(archivo);
      const imagen = new Image();
      imagen.onload = function () {
        let resultado = null;
        let falla = null;
        try {
          resultado = optimizarEnCanvas(imagen, imagen.naturalWidth, imagen.naturalHeight);
        } catch (error) {
          falla = error;
        }
        URL.revokeObjectURL(direccionTemporal); // libera la memoria del archivo temporal
        if (falla) { reject(falla); } else { resolve(resultado); }
      };
      imagen.onerror = function () {
        URL.revokeObjectURL(direccionTemporal);
        reject(new Error('No se pudo leer la imagen elegida.'));
      };
      imagen.src = direccionTemporal;
    });
  }

  raiz.Camara = {
    ERRORES: ERRORES,
    MODO_TRASERA: MODO_TRASERA,
    MODO_FRONTAL: MODO_FRONTAL,
    disponible: disponible,
    estadoPermiso: estadoPermiso,
    estaActiva: estaActiva,
    iniciar: iniciar,
    alternar: alternar,
    capturar: capturar,
    procesarArchivo: procesarArchivo,
    detener: detener,
    calcularDimensiones: calcularDimensiones,
    pesoEnKb: pesoEnKb
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = raiz.Camara;
  }

  // DEFENSA: la cámara se apaga sola si la app pasa a segundo plano o se cierra la pestaña.
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden' && estaActiva()) { detener(); }
    });
    raiz.addEventListener('pagehide', function () {
      if (estaActiva()) { detener(); }
    });
  }
})(typeof self !== 'undefined' ? self : globalThis);
