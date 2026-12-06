/**
 * Módulo: Controlador de la vista Bitácora (self.Vistas.bitacora)
 * Responsable: Integrante 2 – Andrea Aquino – Motor de persistencia y patrón Outbox
 * Propósito: Mostrar el resumen ligero de `bitacora_local`, permitir reintentar o eliminar visitas
 *            NO sincronizadas, purgar el historial sincronizado (RN-07 en la UI) y ofrecer un panel
 *            Diagnóstico temporal para crear una visita de ejemplo y contar los tres stores.
 * Requisitos que cubre: 5.C (bitácora del Outbox), RN-07 (candado en sincronizadas),
 *                       Fase 2 · entregables 4 y 5
 */
(function (raiz) {
  'use strict';

  const ESTADOS = raiz.DB.ESTADOS_SYNC;
  const STORES = Object.keys(raiz.DB.STORES).map(function (clave) { return raiz.DB.STORES[clave]; });
  const FILTRO_TODOS = 'todos';

  let contenedor = null;
  let cancelarSuscripcion = null;
  let resumenesVisibles = [];

  function $(selector) {
    return contenedor ? contenedor.querySelector(selector) : null;
  }

  // ---------------------------------------------------------------------------
  // Pintado de la lista
  // ---------------------------------------------------------------------------

  /** Etiqueta visual del estatus. La 🔒 hace visible RN-07 sin necesidad de leer el código. */
  function etiquetaEstado(estatus) {
    if (estatus === ESTADOS.SINCRONIZADO) { return '<span class="chip chip-ok">🔒 sincronizado</span>'; }
    if (estatus === ESTADOS.ERROR) { return '<span class="chip chip-error">error</span>'; }
    return '<span class="chip chip-aviso">pendiente</span>';
  }

  /** Botones de acción: jamás se generan para una visita sincronizada. */
  function botonesDeAccion(resumen) {
    if (resumen.estatusSync === ESTADOS.SINCRONIZADO) {
      return '<p class="vista-subtitulo">Inmutable (RN-07): no se puede editar ni borrar individualmente.</p>';
    }
    return '<div class="acciones">' +
      '<button class="boton boton-secundario" type="button" data-accion="reintentar" data-id="' +
        raiz.UI.escaparHtml(resumen.idVisita) + '">↻ Reintentar</button>' +
      '<button class="boton boton-peligro" type="button" data-accion="eliminar" data-id="' +
        raiz.UI.escaparHtml(resumen.idVisita) + '">🗑 Eliminar</button></div>';
  }

  /** Arma una tarjeta a partir del resumen SIN foto que guarda `DB.encolarVisita`. */
  function tarjetaVisita(resumen) {
    const partes = [
      '<article class="tarjeta">',
      '<h3>' + raiz.UI.escaparHtml(resumen.nombreTienda || resumen.idTienda) + ' · ' +
        etiquetaEstado(resumen.estatusSync) + '</h3>',
      '<dl class="lista-datos">',
      '<dt>Fecha</dt><dd>' + raiz.UI.escaparHtml(raiz.Util.fechaHoraMX(resumen.fecha)) + '</dd>',
      '<dt>Tienda</dt><dd>' + raiz.UI.escaparHtml(resumen.idTienda) + '</dd>',
      '<dt>Total del pedido</dt><dd>' + raiz.Util.formatoMoneda(resumen.totalPedido) + '</dd>',
      '<dt>Pago</dt><dd>' + raiz.UI.escaparHtml(resumen.metodoPago || 'sin pedido') + '</dd>',
      '<dt>Ubicación</dt><dd>' + raiz.UI.escaparHtml(resumen.validacionGeocerca || '—') + '</dd>',
      '<dt>Anaquel</dt><dd>' + raiz.UI.escaparHtml(resumen.estadoExhibidor || '—') +
        (resumen.tieneFoto ? ' 📷' : '') + '</dd>'
    ];
    if (resumen.ultimoError) {
      partes.push('<dt>Motivo</dt><dd>' + raiz.UI.escaparHtml(resumen.ultimoError) + '</dd>');
    }
    partes.push('</dl>', botonesDeAccion(resumen), '</article>');
    return partes.join('');
  }

  function contarPorEstado(resumenes, estatus) {
    return resumenes.filter(function (resumen) { return resumen.estatusSync === estatus; }).length;
  }

  /** Vuelve a pintar con el filtro actual; lo llaman `refrescar()` y el <select>. */
  function pintar(resumenes) {
    if (!contenedor) { return; }
    resumenesVisibles = resumenes;
    const filtro = $('#bit-filtro').value;
    const ordenados = resumenes.slice().sort(function (a, b) {
      return String(b.fecha || '').localeCompare(String(a.fecha || ''));
    });
    const filtrados = filtro === FILTRO_TODOS ? ordenados : ordenados.filter(function (r) {
      return r.estatusSync === filtro;
    });

    $('#bit-num-pendientes').textContent = contarPorEstado(resumenes, ESTADOS.PENDIENTE) + ' pendiente(s)';
    $('#bit-num-sincronizadas').textContent = contarPorEstado(resumenes, ESTADOS.SINCRONIZADO) + ' sincronizada(s)';
    $('#bit-num-errores').textContent = contarPorEstado(resumenes, ESTADOS.ERROR) + ' con error';

    $('#bit-lista').innerHTML = filtrados.length
      ? filtrados.map(tarjetaVisita).join('')
      : '<p class="alerta alerta-info">No hay visitas con este filtro en este dispositivo.</p>';
  }

  /** Conteos de los tres stores para el panel Diagnóstico. */
  function pintarConteosStores() {
    return Promise.all(STORES.map(function (store) {
      return raiz.DB.contar(store).then(function (n) { return n; }, function () { return '—'; });
    })).then(function (conteos) {
      if (!contenedor) { return; }
      $('#bit-stores').innerHTML = STORES.map(function (store, indice) {
        return '<tr><td>' + store + '</td><td class="numero">' + conteos[indice] + '</td></tr>';
      }).join('');
    });
  }

  /** Lee la bitácora local (nunca el servidor) y actualiza el contador de la barra superior. */
  function refrescar() {
    if (!contenedor) { return Promise.resolve(); }
    return raiz.DB.obtenerTodos(raiz.DB.STORES.BITACORA)
      .then(function (resumenes) {
        if (contenedor) { pintar(resumenes); }
        return raiz.App.refrescarPendientes();
      })
      .then(pintarConteosStores)
      .catch(function (error) {
        console.error('[BITACORA] No se pudo leer la bitácora:', error.message);
        if (contenedor) {
          $('#bit-lista').innerHTML = '<p class="alerta alerta-error">No se pudo leer la bitácora: ' +
            raiz.UI.escaparHtml(error.message) + '</p>';
        }
      });
  }

  // ---------------------------------------------------------------------------
  // Acciones
  // ---------------------------------------------------------------------------

  function sincronizarAhora() {
    return raiz.SyncCore.procesarOutbox()
      .then(function (resumen) {
        raiz.UI.toast('Sincronización: ' + resumen.sincronizadas + ' confirmada(s), ' +
          resumen.pendientes + ' pendiente(s), ' + resumen.errores + ' con error.',
          resumen.errores > 0 ? 'aviso' : 'ok');
        return refrescar();
      })
      .catch(function (error) {
        console.error('[BITACORA] Error al sincronizar:', error.message);
        raiz.UI.toast('No se pudo sincronizar: ' + error.message, 'error');
      });
  }

  /** Un registro en `error` vuelve a la cola antes de intentar el envío. */
  function reintentar(idVisita) {
    return raiz.DB.actualizarVisita(idVisita, { estatusSync: ESTADOS.PENDIENTE, ultimoError: null })
      .then(function () {
        raiz.UI.toast('Visita ' + idVisita + ' vuelta a la cola de sincronización.', 'info');
        return sincronizarAhora();
      })
      .catch(function (error) {
        raiz.UI.toast('No se pudo reintentar: ' + error.message, 'error');
      });
  }

  function eliminar(idVisita) {
    return raiz.UI.confirmar({
      titulo: '¿Eliminar esta visita?',
      mensaje: 'Se borrará de este dispositivo (outbox y bitácora). No afecta lo que ya recibió el servidor.',
      textoAceptar: 'Eliminar',
      peligro: true
    }).then(function (acepto) {
      if (!acepto) { return null; }
      return raiz.DB.eliminarVisita(idVisita)
        .then(function () {
          raiz.UI.toast('Visita eliminada de este dispositivo.', 'ok');
          return refrescar();
        })
        .catch(function (error) {
          raiz.UI.toast('No se pudo eliminar: ' + error.message, 'error');
        });
    }).catch(function (error) {
      console.error('[BITACORA] Error en la confirmación:', error.message);
    });
  }

  function purgar() {
    return raiz.UI.confirmar({
      titulo: '¿Purgar Historial Sincronizado?',
      mensaje: 'Se borrarán TODAS las visitas ya sincronizadas de este dispositivo. Las pendientes y ' +
        'las que tienen error no se tocan. Esta acción no se puede deshacer.',
      textoAceptar: 'Purgar',
      peligro: true
    }).then(function (acepto) {
      if (!acepto) { return null; }
      return raiz.DB.purgarSincronizadas()
        .then(function (cantidad) {
          raiz.UI.toast(cantidad + ' visita(s) sincronizada(s) purgada(s).', 'ok');
          return refrescar();
        })
        .catch(function (error) {
          raiz.UI.toast('No se pudo purgar: ' + error.message, 'error');
        });
    }).catch(function (error) {
      console.error('[BITACORA] Error en la confirmación:', error.message);
    });
  }

  // ---------------------------------------------------------------------------
  // Panel Diagnóstico (temporal, Fase 2)
  // ---------------------------------------------------------------------------

  /** Datos ilustrativos: el panel solo llena los stores, NO valida las reglas de negocio. */
  function visitaDeEjemplo() {
    const idVisita = raiz.Util.uuid();
    const ahora = new Date().toISOString();
    return {
      idVisita: idVisita,
      idTienda: 'T001',
      nombreTienda: 'Tienda Demo (ejemplo Fase 2)',
      idPreventista: raiz.App.obtenerIdPreventista(),
      fechaCreacion: ahora,
      registroVisita: {
        idVisita: idVisita,
        idTienda: 'T001',
        coordenadas: { lat: 18.8506, lng: -99.2003, precisionMetros: 12 },
        distanciaMetros: 25,
        validacionGeocerca: 'en_sitio',
        motivoFueraRango: null,
        planB: null
      },
      pedido: {
        folioLocal: 'TA-EJEMPLO-' + idVisita.slice(0, 8),
        idTienda: 'T001',
        fechaCreacion: ahora,
        items: [{ sku: 'DUL-001', cantidad: 24, tipoPrecio: 'mayoreo', precioAplicado: 6.5, subtotal: 156 }],
        totalPedido: 156,
        metodoPago: 'contado'
      },
      observacionesAnaquel: {
        estadoExhibidor: 'optimo',
        comentarios: 'Visita de prueba del panel Diagnóstico (Fase 2).',
        evidenciaFotoBase64: null,
        requiereMantenimiento: false
      }
    };
  }

  function crearEjemplo() {
    const visita = visitaDeEjemplo();
    return raiz.DB.encolarVisita(visita)
      .then(function () {
        $('#bit-salida').textContent = 'Visita de ejemplo encolada: ' + visita.idVisita + '\n' +
          'Estatus: pendiente (NO se envió al servidor).\n' +
          'Revisa outbox_visitas (contenido completo) y bitacora_local (resumen sin foto).';
        raiz.UI.toast('Visita de ejemplo encolada para diagnóstico.', 'ok');
        return refrescar();
      })
      .catch(function (error) {
        $('#bit-salida').textContent = 'Error: ' + error.message;
        raiz.UI.toast('No se pudo crear el ejemplo: ' + error.message, 'error');
      });
  }

  function alClicLista(evento) {
    const boton = evento.target.closest('button[data-accion]');
    if (!boton || !contenedor) { return; }
    const idVisita = boton.getAttribute('data-id');
    if (boton.getAttribute('data-accion') === 'reintentar') {
      reintentar(idVisita);
    } else {
      eliminar(idVisita);
    }
  }

  // ---------------------------------------------------------------------------
  // Ciclo de vida de la vista
  // ---------------------------------------------------------------------------

  raiz.Vistas = raiz.Vistas || {};
  raiz.Vistas.bitacora = {
    montar: function (elemento) {
      contenedor = elemento;
      $('#bit-btn-actualizar').addEventListener('click', refrescar);
      $('#bit-btn-sincronizar').addEventListener('click', sincronizarAhora);
      $('#bit-btn-purgar').addEventListener('click', purgar);
      $('#bit-btn-ejemplo').addEventListener('click', crearEjemplo);
      $('#bit-btn-conteos').addEventListener('click', pintarConteosStores);
      $('#bit-filtro').addEventListener('change', function () { pintar(resumenesVisibles); });
      $('#bit-lista').addEventListener('click', alClicLista);

      // El SW avisa (Fase 4); la bitácora solo se refresca, no registra ni envía nada.
      cancelarSuscripcion = raiz.App.suscribir('SYNC_RESULTADO', refrescar);
      refrescar();
    },
    desmontar: function () {
      if (cancelarSuscripcion) { cancelarSuscripcion(); }
      cancelarSuscripcion = null;
      resumenesVisibles = [];
      contenedor = null;
    }
  };
})(self);
