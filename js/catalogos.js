/**
 * Módulo: Catálogos locales (self.Catalogos)
 * Responsable: Integrante 2 – Andrea Aquino – Motor de persistencia y patrón Outbox
 * Propósito: Descargar establecimientos y productos (las peticiones pasan por el Service Worker,
 *            que aplica TTL) y copiarlos a IndexedDB. La UI lee SIEMPRE de IndexedDB, así el
 *            catálogo sigue disponible en modo avión aunque el TTL de la caché haya vencido.
 *            Las llamadas se hacen al abrir la app con red y al recuperar la conexión.
 * Se carga en la página (<script defer>); NO se importa en el Service Worker.
 * Requisitos que cubre: 3.1 (Establecimientos y Productos), Fase 2 · entregable 2,
 *                       decisión 2 de docs/plan-fase0.md (Cache API + IndexedDB)
 */
(function (raiz) {
  'use strict';

  const TIPO_ESTABLECIMIENTO = 'establecimiento';
  const TIPO_PRODUCTO = 'producto';
  const RECURSO_ESTABLECIMIENTOS = 'establecimientos';
  const RECURSO_PRODUCTOS = 'productos';

  // Evita dos descargas simultáneas: al arrancar y al recibir 'online' puede coincidir.
  let promesaCarga = null;

  /** GET a la API con tiempo límite; el SW decide si sirve caché con TTL o red. */
  function descargar(recurso) {
    const url = raiz.Util.urlApi(recurso);
    const opciones = { headers: { Accept: 'application/json' } };
    return raiz.Util.fetchConTimeout(url, opciones)
      .then(function (respuesta) {
        if (!respuesta.ok) {
          throw new Error('HTTP ' + respuesta.status + ' al cargar ' + recurso);
        }
        return respuesta.json();
      });
  }

  /**
   * Descarga ambos catálogos y los guarda en IndexedDB.
   * @returns {Promise<{establecimientos: number, productos: number}>} registros guardados por tipo
   */
  function cargar() {
    if (promesaCarga) { return promesaCarga; }

    promesaCarga = Promise.all([
      descargar(RECURSO_ESTABLECIMIENTOS)
        .then(function (lista) { return raiz.DB.guardarCatalogo(TIPO_ESTABLECIMIENTO, lista); }),
      descargar(RECURSO_PRODUCTOS)
        .then(function (lista) { return raiz.DB.guardarCatalogo(TIPO_PRODUCTO, lista); })
    ]).then(function (conteos) {
      promesaCarga = null;
      return { establecimientos: conteos[0], productos: conteos[1] };
    }, function (error) {
      promesaCarga = null;
      console.error('[CATALOGOS] No se pudo actualizar el catálogo:', error.message);
      throw error;
    });
    return promesaCarga;
  }

  /** Devuelve los objetos `datos` de un tipo, sin los envoltorios de IndexedDB. */
  function obtenerPorTipo(tipo) {
    return raiz.DB.obtenerPorIndice(raiz.DB.STORES.CATALOGOS, 'tipo', tipo)
      .then(function (registros) {
        return registros.map(function (registro) { return registro.datos; });
      });
  }

  /**
   * @returns {Promise<Array<Object>>} todas las tiendas guardadas (incluye las inactivas)
   */
  function obtenerEstablecimientos() {
    return obtenerPorTipo(TIPO_ESTABLECIMIENTO);
  }

  /** @returns {Promise<Array<Object>>} todos los productos guardados */
  function obtenerProductos() {
    return obtenerPorTipo(TIPO_PRODUCTO);
  }

  /** @param {string} idTienda @returns {Promise<Object|null>} la tienda o null */
  function obtenerEstablecimiento(idTienda) {
    return raiz.DB.obtener(raiz.DB.STORES.CATALOGOS, TIPO_ESTABLECIMIENTO + ':' + idTienda)
      .then(function (registro) { return registro ? registro.datos : null; });
  }

  /** @param {string} sku @returns {Promise<Object|null>} el producto o null */
  function obtenerProducto(sku) {
    return raiz.DB.obtener(raiz.DB.STORES.CATALOGOS, TIPO_PRODUCTO + ':' + sku)
      .then(function (registro) { return registro ? registro.datos : null; });
  }

  /**
   * Ningún sensor se enciende aquí: solo se pide red, y solo si el navegador dice estar en línea.
   * Si arranca sin red, los catálogos ya guardados se usan tal cual (offline-first).
   */
  function iniciar() {
    if (typeof document === 'undefined' || typeof raiz.addEventListener !== 'function') {
      return;
    }
    function alHaberRed() {
      if (raiz.navigator.onLine === false) { return; }
      cargar().catch(function (error) {
        console.warn('[CATALOGOS] Carga automática pendiente:', error.message);
      });
    }
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', alHaberRed);
    } else {
      alHaberRed();
    }
    raiz.addEventListener('online', alHaberRed);
    // DEFENSA: en la PRIMERA visita la petición de arriba sale antes de que el Service Worker controle
    // la página, así que no pasa por la caché con TTL. Cuando el SW toma el control se vuelve a pedir
    // el catálogo, ahora sí a través de él, y queda guardado en la Cache API (TTL 24 h / 12 h).
    if (raiz.navigator.serviceWorker) {
      raiz.navigator.serviceWorker.addEventListener('controllerchange', alHaberRed);
    }
  }

  raiz.Catalogos = {
    cargar: cargar,
    obtenerEstablecimientos: obtenerEstablecimientos,
    obtenerProductos: obtenerProductos,
    obtenerEstablecimiento: obtenerEstablecimiento,
    obtenerProducto: obtenerProducto
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = raiz.Catalogos;
  }

  iniciar();
})(typeof self !== 'undefined' ? self : globalThis);
