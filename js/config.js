/**
 * Módulo: Configuración global (self.CONFIG)
 * Responsable: Equipo – mantenido por Integrante 1 (Arquitectura base)
 * Propósito: Fuente ÚNICA de constantes y umbrales del sistema. Si en la defensa piden
 *            "cambia el TTL a 1 minuto" o "el radio de la geocerca a 50 m", se cambia AQUÍ.
 *            Se carga en la página (<script defer>), en el Service Worker (importScripts)
 *            y en Node (require). Por eso NO usa window ni document.
 * Requisitos que cubre: RN-02, RN-04 (mínimos), RN-06, 4.B (TTL, FIFO, versionado), 5.B (cuotas)
 */
(function (raiz) {
  'use strict';

  // ¿La página se sirve desde este mismo equipo? (desarrollo local)
  const host = (raiz.location && raiz.location.hostname) || '';
  const esLocal = host === 'localhost' || host === '127.0.0.1';

  // Backend desplegado (Render). Reemplaza por la URL real de tu servicio.
  const URL_BACKEND_DESPLEGADO = 'https://tuantojo-ruta-api.onrender.com';

  // true = al abrir la app en localhost, usar el backend desplegado en lugar de http://localhost:3000.
  // Déjalo en false para trabajar con tu backend local; el sitio publicado ignora este valor.
  const USAR_BACKEND_DESPLEGADO = true;

  // ---------------------------------------------------------------------------
  // Versiones
  // ---------------------------------------------------------------------------
  // APP_VERSION: súbela en CADA despliegue. Cambia el nombre de la caché del App Shell
  // (ta-shell-v<versión>), el navegador detecta un Service Worker nuevo y aparece el banner
  // "Nueva versión disponible".
  const APP_VERSION = '1.2.3';

  // Versión de las cachés de DATOS (catálogos, imágenes, historial). Súbela solo si cambia el
  // formato de lo que se guarda; así los catálogos no se pierden en cada despliegue.
  const VERSION_CACHES_DATOS = 1;

  const CONFIG = {
    APP_VERSION: APP_VERSION,
    VERSION_CACHES_DATOS: VERSION_CACHES_DATOS,

    // Nombres de las cachés (los usan sw.js y la vista Almacenamiento).
    CACHES: {
      SHELL: 'ta-shell-v' + APP_VERSION,
      CATALOGOS: 'ta-catalogos-v' + VERSION_CACHES_DATOS,
      IMAGENES: 'ta-imagenes-v' + VERSION_CACHES_DATOS,
      HISTORIAL: 'ta-historial-v' + VERSION_CACHES_DATOS
    },

    // -------------------------------------------------------------------------
    // Backend REST
    // -------------------------------------------------------------------------
    // Producción: URL HTTPS de tu servicio en Render (sin "/" al final y sin "/api").
    // Local: el backend corre en el puerto 3000 del mismo equipo, salvo que USAR_BACKEND_DESPLEGADO sea true.
    API_BASE: (esLocal && !USAR_BACKEND_DESPLEGADO) ? 'http://' + host + ':3000' : URL_BACKEND_DESPLEGADO,
    FETCH_TIMEOUT_MS: 8000,          // tiempo máximo para POST de visitas y catálogos
    HISTORIAL_TIMEOUT_MS: 5000,      // Network First del historial: si tarda más, se usa la copia

    // -------------------------------------------------------------------------
    // Cache API (sw.js) – Integrante 1
    // -------------------------------------------------------------------------
    TTL_ESTABLECIMIENTOS_MS: 24 * 60 * 60 * 1000,   // 24 h
    TTL_PRODUCTOS_MS: 12 * 60 * 60 * 1000,          // 12 h
    TTL_IMAGENES_MS: 12 * 60 * 60 * 1000,           // 12 h
    MAX_IMAGENES_CACHE: 30,                         // expulsión FIFO
    UMBRAL_ALERTA_CUOTA: 0.8,                       // avisar al superar 80 % de la cuota

    // -------------------------------------------------------------------------
    // IndexedDB y sincronización – Integrantes 2 y 3
    // -------------------------------------------------------------------------
    DB_NOMBRE: 'tuantojo-ruta',
    DB_VERSION: 1,
    SYNC_TAG: 'sync-visitas',

    // -------------------------------------------------------------------------
    // Reglas de negocio – Integrante 4
    // -------------------------------------------------------------------------
    RADIO_GEOCERCA_M: 150,           // RN-02
    PRECISION_MAX_M: 50,             // RN-02
    GPS_TIMEOUT_MS: 20000,
    ANCHO_MAX_FOTO_PX: 800,          // RN-06
    CALIDAD_JPEG: 0.7,               // RN-06
    MONTO_MINIMO_PEDIDO: 100,        // mínimo de compra en MXN
    MIN_CARACTERES_MOTIVO: 10,       // motivo obligatorio cuando la visita queda fuera_rango

    // -------------------------------------------------------------------------
    // Generales
    // -------------------------------------------------------------------------
    ZONA_HORARIA: 'America/Mexico_City',
    ID_PREVENTISTA_PREDETERMINADO: 'P01'
  };

  raiz.CONFIG = CONFIG;

  // En Node (backend y pruebas) también se puede usar con require('../js/config.js').
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = CONFIG;
  }
})(typeof self !== 'undefined' ? self : globalThis);
