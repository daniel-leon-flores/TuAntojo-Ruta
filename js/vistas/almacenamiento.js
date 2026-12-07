/**
 * Módulo: Controlador de la vista Almacenamiento (self.Vistas.almacenamiento)
 * Responsable: Integrante 1 – Cache API y gestión de cuotas
 * Propósito: Mostrar cuánto espacio usa la app y dar herramientas para liberarlo:
 *   - navigator.storage.estimate(): uso y cuota totales del origen (cachés + IndexedDB + ...).
 *   - navigator.storage.persist(): pide que el navegador no borre los datos (SOLO con un clic).
 *   - Tamaño y número de entradas por caché: se lo pide al SW con postMessage (ESTADO_CACHES);
 *     si todavía no hay SW controlando, lo calcula la página directamente con la Cache API.
 *   - Registros por store de IndexedDB.
 *   - Alerta cuando el uso supera CONFIG.UMBRAL_ALERTA_CUOTA.
 *   - Limpiar la caché de imágenes (postMessage LIMPIAR_IMAGENES).
 * La pantalla usa palabras cotidianas (el nombre real de cada caché/store solo vive en el código).
 * Requisitos que cubre: 4.B (gestión de cuotas/limpieza), 5.B (vista Almacenamiento), 4.C (postMessage)
 */
(function (raiz) {
  'use strict';

  // Nombre interno del store -> texto que ve la persona usuaria.
  const NOMBRES_STORES = {
    catalogos: 'Tiendas y productos',
    outbox_visitas: 'Visitas completas (con fotos)',
    bitacora_local: 'Resumen de visitas'
  };
  const STORES = Object.keys(NOMBRES_STORES);
  let contenedor = null;

  function $(selector) {
    return contenedor ? contenedor.querySelector(selector) : null;
  }

  // ---------------------------------------------------------------------------
  // Espacio total
  // ---------------------------------------------------------------------------
  function pintarCuota() {
    const storage = raiz.navigator.storage;
    if (!storage || typeof storage.estimate !== 'function') {
      $('#alm-cuota-texto').textContent = 'Este teléfono no informa cuánto espacio queda.';
      return Promise.resolve();
    }
    return storage.estimate().then(function (estimacion) {
      if (!contenedor) { return; }
      const uso = estimacion.usage || 0;
      const cuota = estimacion.quota || 0;
      const proporcion = cuota ? uso / cuota : 0;
      const porcentaje = Math.min(100, proporcion * 100);
      const umbral = raiz.CONFIG.UMBRAL_ALERTA_CUOTA;

      $('#alm-cuota-texto').textContent = 'La app usa ' + raiz.Util.formatoBytes(uso) + ' de ' +
        raiz.Util.formatoBytes(cuota) + ' disponibles (' + porcentaje.toFixed(porcentaje < 1 ? 2 : 1) + ' %)';
      const barra = $('#alm-cuota-barra');
      barra.style.width = Math.max(porcentaje, 1) + '%';
      barra.classList.toggle('aviso', proporcion >= umbral * 0.75 && proporcion < umbral);
      barra.classList.toggle('peligro', proporcion >= umbral);
      barra.parentNode.setAttribute('aria-valuenow', porcentaje.toFixed(0));
      $('#alm-cuota-alerta').hidden = proporcion < umbral;
    });
  }

  // ---------------------------------------------------------------------------
  // Protección de datos (solo se solicita con un clic: es un permiso, aplica el principio ético)
  // ---------------------------------------------------------------------------
  function pintarPersistencia() {
    const storage = raiz.navigator.storage;
    const texto = $('#alm-persistencia-texto');
    const boton = $('#alm-btn-persistir');
    if (!storage || typeof storage.persisted !== 'function') {
      texto.textContent = 'Este teléfono no permite proteger los datos de la app.';
      boton.hidden = true;
      return Promise.resolve();
    }
    return storage.persisted().then(function (protegido) {
      if (!contenedor) { return; }
      texto.innerHTML = protegido
        ? raiz.Iconos.html('correcto') + ' Tus datos están protegidos: el teléfono no los borrará solo.'
        : raiz.Iconos.html('aviso') + ' Si al teléfono le falta espacio, podría borrar los datos de la app.';
      boton.hidden = protegido || typeof storage.persist !== 'function';
    });
  }

  function solicitarPersistencia() {
    raiz.navigator.storage.persist().then(function (concedido) {
      if (!concedido) {
        raiz.UI.toast('El teléfono no lo permitió por ahora. Prueba después de usar la app unos días.', 'aviso', 5000);
      }
      pintarPersistencia();
    });
  }

  // ---------------------------------------------------------------------------
  // Contenido guardado por el Service Worker (cachés)
  // ---------------------------------------------------------------------------
  function obtenerEstadoCaches() {
    // Preferimos preguntarle al SW (demuestra postMessage página → SW con respuesta).
    return raiz.App.enviarAlSW({ tipo: 'ESTADO_CACHES' })
      .then(function (respuesta) { return respuesta.caches; })
      .catch(function () { return raiz.Util.describirCaches('ta-'); });
  }

  function descripcionCache(nombre) {
    const c = raiz.CONFIG.CACHES;
    if (nombre === c.SHELL) { return 'Pantallas de la app'; }
    if (nombre === c.CATALOGOS) { return 'Lista de tiendas y productos'; }
    if (nombre === c.IMAGENES) { return 'Fotos de productos'; }
    if (nombre === c.HISTORIAL) { return 'Visitas del día'; }
    return 'Versión anterior de la app';
  }

  function pintarCaches() {
    return obtenerEstadoCaches().then(function (caches) {
      if (!contenedor) { return; }
      const filas = caches.map(function (cache) {
        return '<tr><td>' + descripcionCache(cache.nombre) + '</td><td class="numero">' + cache.entradas +
          '</td><td class="numero">' + raiz.Util.formatoBytes(cache.bytes) + '</td></tr>';
      });
      $('#alm-tabla-caches').innerHTML = filas.length ? filas.join('') :
        '<tr><td colspan="3">Todavía no hay nada guardado. Abre la app una vez con internet.</td></tr>';
    });
  }

  function limpiarImagenes() {
    raiz.UI.confirmar({
      titulo: '¿Borrar las fotos de productos?',
      mensaje: 'Se volverán a descargar cuando haya internet. Mientras tanto verás una imagen genérica.',
      textoAceptar: 'Borrar',
      peligro: true
    }).then(function (acepto) {
      if (!acepto) { return; }
      raiz.App.enviarAlSW({ tipo: 'LIMPIAR_IMAGENES' })
        .catch(function () {
          // Sin SW controlando: se borra directamente desde la página.
          return caches.delete(raiz.CONFIG.CACHES.IMAGENES);
        })
        .then(refrescar);
    });
  }

  // ---------------------------------------------------------------------------
  // Información guardada en la base de datos del teléfono (IndexedDB)
  // ---------------------------------------------------------------------------
  function pintarStores() {
    const cuerpo = $('#alm-tabla-stores');
    return Promise.all(STORES.map(function (store) {
      return raiz.DB.contar(store).then(function (cantidad) { return cantidad; }, function () { return '—'; });
    })).then(function (conteos) {
      if (!contenedor) { return; }
      cuerpo.innerHTML = STORES.map(function (store, indice) {
        return '<tr><td>' + NOMBRES_STORES[store] + '</td><td class="numero">' + conteos[indice] + '</td></tr>';
      }).join('');
    });
  }

  // ---------------------------------------------------------------------------
  function refrescar() {
    if (!contenedor) { return Promise.resolve(); } // la vista ya se cerró
    // Las cuatro consultas son independientes: se lanzan en paralelo.
    return Promise.all([pintarCuota(), pintarPersistencia(), pintarCaches(), pintarStores()])
      .catch(function (error) {
        console.error('[ALMACENAMIENTO] No se pudo leer el espacio:', error);
      });
  }

  raiz.Vistas = raiz.Vistas || {};
  raiz.Vistas.almacenamiento = {
    montar: function (elemento) {
      contenedor = elemento;
      $('#alm-btn-persistir').addEventListener('click', solicitarPersistencia);
      $('#alm-btn-limpiar-imagenes').addEventListener('click', limpiarImagenes);
      refrescar();
    },
    desmontar: function () {
      // Las promesas que terminen después revisan `contenedor` y no tocan una vista que ya no existe.
      contenedor = null;
    }
  };
})(self);
