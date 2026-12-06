/**
 * Módulo: Controlador de la vista Almacenamiento (self.Vistas.almacenamiento)
 * Responsable: Integrante 1 – Cache API y gestión de cuotas
 * Propósito: Mostrar cuánto espacio usa la app y dar herramientas para liberarlo:
 *   - navigator.storage.estimate(): uso y cuota totales del origen (cachés + IndexedDB + ...).
 *   - navigator.storage.persist(): pide que el navegador no borre los datos (SOLO con un clic).
 *   - Tamaño y número de entradas por caché: se lo pide al SW con postMessage (ESTADO_CACHES);
 *     si todavía no hay SW controlando, lo calcula la página directamente con la Cache API.
 *   - Registros por store de IndexedDB (cuando exista db-helper.js, Fase 2).
 *   - Alerta cuando el uso supera CONFIG.UMBRAL_ALERTA_CUOTA.
 *   - Limpiar la caché de imágenes (postMessage LIMPIAR_IMAGENES).
 * Requisitos que cubre: 4.B (gestión de cuotas/limpieza), 5.B (vista Almacenamiento), 4.C (postMessage)
 */
(function (raiz) {
  'use strict';

  const STORES = ['catalogos', 'outbox_visitas', 'bitacora_local'];
  let contenedor = null;

  function $(selector) {
    return contenedor ? contenedor.querySelector(selector) : null;
  }

  // ---------------------------------------------------------------------------
  // Cuota
  // ---------------------------------------------------------------------------
  function pintarCuota() {
    const storage = raiz.navigator.storage;
    if (!storage || typeof storage.estimate !== 'function') {
      $('#alm-cuota-texto').textContent = 'Este navegador no informa la cuota de almacenamiento.';
      return Promise.resolve();
    }
    return storage.estimate().then(function (estimacion) {
      if (!contenedor) { return; }
      const uso = estimacion.usage || 0;
      const cuota = estimacion.quota || 0;
      const proporcion = cuota ? uso / cuota : 0;
      const porcentaje = Math.min(100, proporcion * 100);
      const umbral = raiz.CONFIG.UMBRAL_ALERTA_CUOTA;

      $('#alm-cuota-texto').textContent = 'Usado ' + raiz.Util.formatoBytes(uso) + ' de ' +
        raiz.Util.formatoBytes(cuota) + ' (' + porcentaje.toFixed(porcentaje < 1 ? 2 : 1) + ' %)';
      const barra = $('#alm-cuota-barra');
      barra.style.width = Math.max(porcentaje, 1) + '%';
      barra.classList.toggle('aviso', proporcion >= umbral * 0.75 && proporcion < umbral);
      barra.classList.toggle('peligro', proporcion >= umbral);
      barra.parentNode.setAttribute('aria-valuenow', porcentaje.toFixed(0));
      $('#alm-cuota-alerta').hidden = proporcion < umbral;
    });
  }

  // ---------------------------------------------------------------------------
  // Persistencia (solo se solicita con un clic: es un permiso, aplica el principio ético)
  // ---------------------------------------------------------------------------
  function pintarPersistencia() {
    const storage = raiz.navigator.storage;
    const texto = $('#alm-persistencia-texto');
    const boton = $('#alm-btn-persistir');
    if (!storage || typeof storage.persisted !== 'function') {
      texto.textContent = 'Este navegador no permite solicitar almacenamiento persistente.';
      boton.hidden = true;
      return Promise.resolve();
    }
    return storage.persisted().then(function (persistente) {
      if (!contenedor) { return; }
      texto.textContent = persistente ? '✅ Los datos de la app son persistentes.' :
        '⚠️ Los datos pueden borrarse si el dispositivo se queda sin espacio.';
      boton.hidden = persistente || typeof storage.persist !== 'function';
    });
  }

  function solicitarPersistencia() {
    raiz.navigator.storage.persist().then(function (concedido) {
      raiz.UI.toast(concedido ? 'Almacenamiento persistente activado.' :
        'El navegador no lo concedió (suele concederlo al instalar la app o usarla seguido).', concedido ? 'ok' : 'aviso', 5000);
      pintarPersistencia();
    });
  }

  // ---------------------------------------------------------------------------
  // Cachés
  // ---------------------------------------------------------------------------
  function obtenerEstadoCaches() {
    // Preferimos preguntarle al SW (demuestra postMessage página → SW con respuesta).
    return raiz.App.enviarAlSW({ tipo: 'ESTADO_CACHES' })
      .then(function (respuesta) { return { fuente: 'Service Worker (postMessage)', caches: respuesta.caches }; })
      .catch(function () {
        return raiz.Util.describirCaches('ta-').then(function (caches) {
          return { fuente: 'página (Cache API directa: el SW aún no controla esta pestaña)', caches: caches };
        });
      });
  }

  function descripcionCache(nombre) {
    const c = raiz.CONFIG.CACHES;
    if (nombre === c.SHELL) { return 'App Shell (Cache First)'; }
    if (nombre === c.CATALOGOS) { return 'Catálogos (TTL 24 h / 12 h)'; }
    if (nombre === c.IMAGENES) { return 'Imágenes (TTL + FIFO ' + raiz.CONFIG.MAX_IMAGENES_CACHE + ')'; }
    if (nombre === c.HISTORIAL) { return 'Historial (Network First)'; }
    return 'Obsoleta: se borrará al activar el SW';
  }

  function pintarCaches() {
    return obtenerEstadoCaches().then(function (resultado) {
      if (!contenedor) { return; }
      const filas = resultado.caches.map(function (c) {
        return '<tr><td><strong>' + raiz.UI.escaparHtml(c.nombre) + '</strong><br><small>' +
          descripcionCache(c.nombre) + '</small></td><td class="numero">' + c.entradas +
          '</td><td class="numero">' + raiz.Util.formatoBytes(c.bytes) + '</td></tr>';
      });
      $('#alm-tabla-caches').innerHTML = filas.length ? filas.join('') :
        '<tr><td colspan="3">Todavía no hay cachés. Recarga la página con conexión.</td></tr>';
      $('#alm-fuente-caches').textContent = 'Fuente: ' + resultado.fuente;
    });
  }

  function limpiarImagenes() {
    raiz.UI.confirmar({
      titulo: '¿Limpiar caché de imágenes?',
      mensaje: 'Se borrarán las imágenes de productos guardadas. Se volverán a descargar cuando haya conexión; ' +
        'sin conexión se verá la imagen genérica.',
      textoAceptar: 'Limpiar',
      peligro: true
    }).then(function (acepto) {
      if (!acepto) { return; }
      raiz.App.enviarAlSW({ tipo: 'LIMPIAR_IMAGENES' })
        .catch(function () {
          // Sin SW controlando: se borra directamente desde la página.
          return caches.delete(raiz.CONFIG.CACHES.IMAGENES);
        })
        .then(function () {
          raiz.UI.toast('Caché de imágenes limpia.', 'ok');
          refrescar();
        });
    });
  }

  // ---------------------------------------------------------------------------
  // IndexedDB (depende de db-helper.js – Fase 2, Integrante 2)
  // ---------------------------------------------------------------------------
  function pintarStores() {
    const cuerpo = $('#alm-tabla-stores');
    if (!raiz.DB || typeof raiz.DB.contar !== 'function') {
      cuerpo.innerHTML = '<tr><td colspan="2">Disponible cuando exista db-helper.js (Fase 2 – Integrante 2).</td></tr>';
      return Promise.resolve();
    }
    return Promise.all(STORES.map(function (store) {
      return raiz.DB.contar(store).then(function (n) { return n; }, function () { return '—'; });
    })).then(function (conteos) {
      if (!contenedor) { return; }
      cuerpo.innerHTML = STORES.map(function (store, i) {
        return '<tr><td>' + store + '</td><td class="numero">' + conteos[i] + '</td></tr>';
      }).join('');
    });
  }

  // ---------------------------------------------------------------------------
  function refrescar() {
    if (!contenedor) { return Promise.resolve(); } // la vista ya se cerró
    // Las cuatro consultas son independientes: se lanzan en paralelo.
    return Promise.all([pintarCuota(), pintarPersistencia(), pintarCaches(), pintarStores()])
      .catch(function (error) {
        console.error(error);
        raiz.UI.toast('No se pudo leer el almacenamiento: ' + error.message, 'error');
      });
  }

  raiz.Vistas = raiz.Vistas || {};
  raiz.Vistas.almacenamiento = {
    montar: function (elemento) {
      contenedor = elemento;
      $('#alm-btn-actualizar').addEventListener('click', refrescar);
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
