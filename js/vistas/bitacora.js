/**
 * Módulo: Controlador de la vista Bitácora (self.Vistas.bitacora)
 * Responsable: Integrante 2 – Andrea Aquino – Motor de persistencia y patrón Outbox
 * Propósito: Mostrar el resumen ligero de `bitacora_local` MÁS las visitas que el servidor ya recibió de
 *            cualquier dispositivo (no hay sesiones: todos ven todo), permitir reintentar o eliminar visitas
 *            NO sincronizadas y purgar el historial sincronizado (RN-07 en la UI).
 *            Todos los textos están en lenguaje cotidiano: la persona usuaria no ve términos técnicos.
 * Requisitos que cubre: 5.C (bitácora del Outbox), RN-07 (candado en sincronizadas), Problema 4,
 *                       Problema 2 y RN-05 (ver la foto del exhibidor de cada visita), RN-01 (ver la selfie del Plan B)
 */
(function (raiz) {
  'use strict';

  const ESTADOS = raiz.DB.ESTADOS_SYNC;
  const FILTRO_TODOS = 'todos';
  // Valores de `data-accion` de los botones de cada tarjeta.
  const ACCIONES = { REINTENTAR: 'reintentar', ELIMINAR: 'eliminar', VER_FOTO: 'ver-foto', VER_SELFIE: 'ver-selfie' };

  // Las dos imágenes que se pueden ver en cada tarjeta. Ambas funcionan igual (se piden solo al pulsar el botón);
  // solo cambian los textos, el ícono y de dónde se saca la imagen de la visita completa.
  const IMAGEN_EXHIBIDOR = {
    accion: ACCIONES.VER_FOTO, icono: 'imagen', nombre: 'la foto',
    textoVer: ' Ver foto del exhibidor', textoOcultar: ' Ocultar foto del exhibidor',
    textoAlternativo: 'Foto del exhibidor de ',
    existeEn: function (resumen) { return resumen.tieneFoto; },
    extraerDe: function (visita) { return imagenValida(visita && visita.observacionesAnaquel, 'evidenciaFotoBase64'); }
  };
  const IMAGEN_SELFIE = {
    accion: ACCIONES.VER_SELFIE, icono: 'camara', nombre: 'la selfie',
    textoVer: ' Ver selfie', textoOcultar: ' Ocultar selfie',
    textoAlternativo: 'Selfie del preventista en ',
    existeEn: function (resumen) { return resumen.tieneSelfie; },
    extraerDe: function (visita) {
      return imagenValida(visita && visita.registroVisita && visita.registroVisita.planB, 'selfieBase64');
    }
  };
  const IMAGENES = [IMAGEN_EXHIBIDOR, IMAGEN_SELFIE];

  let contenedor = null;
  let cancelarSuscripcion = null;
  let resumenesVisibles = [];
  let resumenesLocales = [];
  let resumenesServidor = [];

  function $(selector) {
    return contenedor ? contenedor.querySelector(selector) : null;
  }

  // ---------------------------------------------------------------------------
  // Pintado de la lista
  // ---------------------------------------------------------------------------

  /** Etiqueta visual del estatus. El candado hace visible RN-07 sin necesidad de leer el código. */
  function etiquetaEstado(estatus) {
    if (estatus === ESTADOS.SINCRONIZADO) {
      return '<span class="chip chip-ok">' + raiz.Iconos.html('candado', { tamano: 14 }) + ' enviada</span>';
    }
    if (estatus === ESTADOS.ERROR) { return '<span class="chip chip-error">con problema</span>'; }
    return '<span class="chip chip-aviso">por enviar</span>';
  }

  /** Botones de acción: jamás se generan para una visita sincronizada (RN-07). */
  function botonesDeAccion(resumen) {
    if (resumen.estatusSync === ESTADOS.SINCRONIZADO) { return ''; }
    return '<div class="acciones">' +
      '<button class="boton boton-secundario" type="button" data-accion="' + ACCIONES.REINTENTAR + '" data-id="' +
        raiz.UI.escaparHtml(resumen.idVisita) + '">' + raiz.Iconos.html('reintentar') + ' Intentar de nuevo</button>' +
      '<button class="boton boton-peligro" type="button" data-accion="' + ACCIONES.ELIMINAR + '" data-id="' +
        raiz.UI.escaparHtml(resumen.idVisita) + '">' + raiz.Iconos.html('eliminar') + ' Eliminar</button></div>';
  }

  /** Texto del botón según si la imagen está abierta o cerrada. */
  function textoBotonFoto(abierta, imagen) {
    return raiz.Iconos.html(imagen.icono) + (abierta ? imagen.textoOcultar : imagen.textoVer);
  }

  /** Devuelve la imagen (data URL) que está en `objeto[campo]`; null si no hay una válida. */
  function imagenValida(objeto, campo) {
    const imagen = objeto && objeto[campo];
    if (typeof imagen === 'string' && imagen.indexOf('data:image/') === 0) { return imagen; }
    return null;
  }

  /**
   * Botón para ver una imagen y el espacio (oculto) donde se pinta. Aparece solo si la visita la tiene:
   * la foto del exhibidor (obligatoria en RN-05 si está vacío o invadido, opcional si está en buen estado)
   * y la selfie del Plan B (RN-01, solo en visitas sin ubicación confiable).
   * DEFENSA: no se carga la foto al pintar la lista; solo al pulsar el botón, para no leer ni descargar
   * todas las fotos (pesan decenas de KB cada una) cuando la persona solo quiere ver la lista.
   * Ver la foto no la modifica, por eso el botón también aparece en visitas enviadas (RN-07 sigue intacta).
   */
  function seccionFoto(resumen, imagen) {
    if (!imagen.existeEn(resumen)) { return ''; }
    const idVisita = raiz.UI.escaparHtml(resumen.idVisita);
    return '<div class="bit-foto">' +
      '<button class="boton boton-secundario" type="button" aria-expanded="false" data-accion="' +
        imagen.accion + '" data-id="' + idVisita + '">' + textoBotonFoto(false, imagen) + '</button>' +
      '<div class="bit-foto-contenido" hidden></div></div>';
  }

  /** Los botones de imagen de una tarjeta (exhibidor y selfie, los que apliquen). */
  function seccionesDeImagenes(resumen) {
    return IMAGENES.map(function (imagen) { return seccionFoto(resumen, imagen); }).join('');
  }

  /** Arma una tarjeta a partir del resumen SIN foto que guarda `DB.encolarVisita`. */
  function tarjetaVisita(resumen) {
    const partes = [
      '<article class="tarjeta">',
      '<h3>' + raiz.UI.escaparHtml(resumen.nombreTienda || resumen.idTienda) + ' · ' +
        etiquetaEstado(resumen.estatusSync) + '</h3>',
      '<dl class="lista-datos">',
      '<dt>Fecha</dt><dd>' + raiz.UI.escaparHtml(raiz.Util.fechaHoraMX(resumen.fecha)) + '</dd>',
      '<dt>Total del pedido</dt><dd>' + raiz.Util.formatoMoneda(resumen.totalPedido) + '</dd>',
      '<dt>Pago</dt><dd>' + raiz.UI.escaparHtml(
        resumen.metodoPago ? raiz.UI.etiqueta('pago', resumen.metodoPago) : 'Sin pedido') + '</dd>',
      '<dt>Ubicación</dt><dd>' + raiz.UI.escaparHtml(raiz.UI.etiquetaUbicacion(resumen.validacionGeocerca, resumen.tieneSelfie)) + '</dd>',
      '<dt>Exhibidor</dt><dd>' + raiz.UI.escaparHtml(raiz.UI.etiqueta('exhibidor', resumen.estadoExhibidor)) +
        (resumen.tieneFoto ? ' ' + raiz.Iconos.html('camara', { tamano: 16 }) : '') + '</dd>'
    ];
    if (resumen.ultimoError) {
      partes.push('<dt>Problema</dt><dd>' + raiz.UI.escaparHtml(resumen.ultimoError) + '</dd>');
    }
    partes.push('</dl>', seccionesDeImagenes(resumen), botonesDeAccion(resumen), '</article>');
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
    const filtrados = filtro === FILTRO_TODOS ? ordenados : ordenados.filter(function (resumen) {
      return resumen.estatusSync === filtro;
    });

    $('#bit-num-pendientes').textContent = contarPorEstado(resumenes, ESTADOS.PENDIENTE) + ' por enviar';
    $('#bit-num-sincronizadas').textContent = contarPorEstado(resumenes, ESTADOS.SINCRONIZADO) + ' enviadas';
    $('#bit-num-errores').textContent = contarPorEstado(resumenes, ESTADOS.ERROR) + ' con problema';

    $('#bit-lista').innerHTML = filtrados.length
      ? filtrados.map(tarjetaVisita).join('')
      : '<p class="alerta alerta-info">Todavía no hay visitas aquí.</p>';
  }

  /** Las del teléfono mandan sobre las del servidor: traen el estatus real (por enviar, con problema). */
  function combinarVisitas() {
    return raiz.HistorialServidor.unirPorIdVisita(resumenesServidor, resumenesLocales);
  }

  /** Texto bajo el filtro: de dónde salen las visitas que se están viendo. */
  function pintarFuente(texto) {
    if (contenedor) { $('#bit-fuente').textContent = texto; }
  }

  /**
   * Pide las visitas de todos los dispositivos y las muestra junto con las del teléfono.
   * DEFENSA (offline-first): SIEMPRE se pregunta, incluso sin internet, porque el Service Worker responde con
   * la última copia guardada (Network First). Solo si tampoco hay copia, la lista queda con lo del teléfono.
   */
  function traerVisitasDelServidor() {
    return raiz.HistorialServidor.pedirVisitas()
      .then(function (servidor) {
        if (!contenedor) { return; }
        if (!servidor.visitas) {
          resumenesServidor = [];
          pintarFuente(raiz.navigator.onLine === false
            ? 'Sin conexión: solo se ven las visitas de este teléfono.'
            : 'No se pudo consultar la oficina: solo se ven las visitas de este teléfono.');
        } else {
          resumenesServidor = servidor.visitas.map(raiz.HistorialServidor.resumirVisita);
          pintarFuente('Se muestran las visitas de todos los dispositivos · Datos de: ' + servidor.descripcion + '.');
        }
        pintar(combinarVisitas());
      });
  }

  /**
   * Primero pinta lo del teléfono (aparece al instante) y después suma lo del servidor.
   * También actualiza el contador de la barra superior.
   */
  function refrescar() {
    if (!contenedor) { return Promise.resolve(); }
    return raiz.DB.obtenerTodos(raiz.DB.STORES.BITACORA)
      .then(function (resumenes) {
        resumenesLocales = resumenes;
        if (contenedor) { pintar(combinarVisitas()); }
        return raiz.App.refrescarPendientes();
      })
      .then(traerVisitasDelServidor)
      .catch(function (error) {
        console.error('[BITACORA] No se pudo leer la bitácora:', error.message);
        if (contenedor) {
          $('#bit-lista').innerHTML = '<p class="alerta alerta-error">No se pudieron mostrar tus visitas. ' +
            'Cierra y vuelve a abrir la aplicación.</p>';
        }
      });
  }

  // ---------------------------------------------------------------------------
  // Acciones
  // ---------------------------------------------------------------------------

  /**
   * "Enviar ahora". DEFENSA: pasa por SyncCliente (Integrante 3), que usa el candado compartido
   * con el Service Worker; así este botón y el evento `sync` nunca envían la misma visita a la vez.
   * El aviso de "N visitas enviadas" y el refresco los hace SyncCliente al emitir SYNC_RESULTADO.
   */
  function sincronizarAhora() {
    return raiz.SyncCliente.sincronizarAhora()
      .then(function (resumen) {
        if (resumen && resumen.pendientes > 0 && resumen.sincronizadas === 0) {
          raiz.UI.toast('No hay señal. Se enviarán solas cuando vuelva.', 'aviso');
        }
        return refrescar();
      })
      .catch(function (error) {
        console.error('[BITACORA] Error al enviar:', error.message);
        raiz.UI.toast('No se pudieron enviar las visitas. Intenta de nuevo.', 'error');
      });
  }

  /** Un registro con problema vuelve a "por enviar" antes de intentar el envío. */
  function reintentar(idVisita) {
    return raiz.DB.actualizarVisita(idVisita, { estatusSync: ESTADOS.PENDIENTE, ultimoError: null })
      .then(sincronizarAhora)
      .catch(function (error) {
        console.error('[BITACORA] No se pudo reintentar:', error.message);
        raiz.UI.toast('No se pudo intentar de nuevo.', 'error');
      });
  }

  function eliminar(idVisita) {
    return raiz.UI.confirmar({
      titulo: '¿Eliminar esta visita?',
      mensaje: 'Se borrará de este teléfono y no se podrá recuperar.',
      textoAceptar: 'Eliminar',
      peligro: true
    }).then(function (acepto) {
      if (!acepto) { return null; }
      return raiz.DB.eliminarVisita(idVisita).then(refrescar);
    }).catch(function (error) {
      console.error('[BITACORA] No se pudo eliminar:', error.message);
      raiz.UI.toast('No se pudo eliminar la visita.', 'error');
    });
  }

  function purgar() {
    return raiz.UI.confirmar({
      titulo: '¿Borrar el historial enviado?',
      mensaje: 'Se borrarán de este teléfono las visitas que ya se enviaron, para liberar espacio. ' +
        'Siguen guardadas en la oficina y las seguirás viendo con internet. Las que faltan por enviar no se tocan.',
      textoAceptar: 'Borrar',
      peligro: true
    }).then(function (acepto) {
      if (!acepto) { return null; }
      return raiz.DB.purgarSincronizadas().then(refrescar);
    }).catch(function (error) {
      console.error('[BITACORA] No se pudo purgar:', error.message);
      raiz.UI.toast('No se pudo borrar el historial.', 'error');
    });
  }

  // ---------------------------------------------------------------------------
  // Foto del exhibidor y selfie (solo lectura)
  // ---------------------------------------------------------------------------

  /**
   * Busca la imagen primero en el teléfono (outbox_visitas, funciona sin internet) y, si ya no está
   * (se borró el historial enviado o la visita es de otro dispositivo), la pide a la oficina.
   * DEFENSA: `bitacora_local` no guarda fotos (es un resumen ligero); la imagen vive en el outbox o en el servidor.
   * @param {string} idVisita
   * @param {Object} imagen IMAGEN_EXHIBIDOR o IMAGEN_SELFIE: dice de qué parte de la visita sacarla
   * @returns {Promise<string|null>} la imagen en base64 o null si no se encontró
   */
  function buscarFoto(idVisita, imagen) {
    return raiz.DB.obtener(raiz.DB.STORES.OUTBOX, idVisita)
      .then(function (visitaLocal) {
        const fotoLocal = imagen.extraerDe(visitaLocal);
        if (fotoLocal) { return fotoLocal; }
        return raiz.HistorialServidor.pedirVisita(idVisita).then(imagen.extraerDe);
      });
  }

  /** Nombre de la tienda de una visita visible, para el texto alternativo de la foto. */
  function nombreTiendaDe(idVisita) {
    const resumen = resumenesVisibles.filter(function (actual) { return actual.idVisita === idVisita; })[0];
    if (!resumen) { return 'la tienda'; }
    return resumen.nombreTienda || resumen.idTienda;
  }

  /** Pinta la foto encontrada o un mensaje que explica por qué no se puede ver. */
  function pintarFoto(caja, foto, idVisita, imagen) {
    if (foto) {
      caja.innerHTML = '<img class="bit-foto-imagen" src="' + raiz.UI.escaparHtml(foto) +
        '" alt="' + imagen.textoAlternativo + raiz.UI.escaparHtml(nombreTiendaDe(idVisita)) + '">';
      caja.setAttribute('data-cargada', 'si');
      return;
    }
    const mensaje = raiz.navigator.onLine === false
      ? 'Sin conexión: ' + imagen.nombre + ' está guardada en la oficina. Vuelve a intentarlo con internet.'
      : 'No se encontró ' + imagen.nombre + ' de esta visita.';
    caja.innerHTML = '<p class="alerta alerta-aviso">' + mensaje + '</p>';
  }

  /** Abre o cierra una imagen de la tarjeta. Solo la busca la primera vez que se abre. */
  function alternarFoto(boton, idVisita, imagen) {
    const caja = boton.parentNode.querySelector('.bit-foto-contenido');
    const abrir = caja.hidden;
    caja.hidden = !abrir;
    boton.setAttribute('aria-expanded', String(abrir));
    boton.innerHTML = textoBotonFoto(abrir, imagen);
    if (!abrir || caja.getAttribute('data-cargada') === 'si') { return; }

    caja.innerHTML = '<p class="vista-subtitulo">Buscando ' + imagen.nombre + '…</p>';
    buscarFoto(idVisita, imagen)
      .then(function (foto) { pintarFoto(caja, foto, idVisita, imagen); })
      .catch(function (error) {
        console.error('[BITACORA] No se pudo leer la imagen:', error.message);
        caja.innerHTML = '<p class="alerta alerta-error">No se pudo mostrar ' + imagen.nombre + '. Intenta de nuevo.</p>';
      });
  }

  function alClicLista(evento) {
    const boton = evento.target.closest('button[data-accion]');
    if (!boton || !contenedor) { return; }
    const idVisita = boton.getAttribute('data-id');
    const accion = boton.getAttribute('data-accion');
    if (accion === ACCIONES.REINTENTAR) {
      reintentar(idVisita);
    } else if (accion === ACCIONES.ELIMINAR) {
      eliminar(idVisita);
    } else if (accion === ACCIONES.VER_FOTO) {
      alternarFoto(boton, idVisita, IMAGEN_EXHIBIDOR);
    } else if (accion === ACCIONES.VER_SELFIE) {
      alternarFoto(boton, idVisita, IMAGEN_SELFIE);
    }
  }

  // ---------------------------------------------------------------------------
  // Ciclo de vida de la vista
  // ---------------------------------------------------------------------------

  raiz.Vistas = raiz.Vistas || {};
  raiz.Vistas.bitacora = {
    montar: function (elemento) {
      contenedor = elemento;
      $('#bit-btn-sincronizar').addEventListener('click', sincronizarAhora);
      $('#bit-btn-purgar').addEventListener('click', purgar);
      $('#bit-filtro').addEventListener('change', function () { pintar(resumenesVisibles); });
      $('#bit-lista').addEventListener('click', alClicLista);

      // El SW (evento `sync`) o SyncCliente avisan con SYNC_RESULTADO; la bitácora solo se refresca.
      cancelarSuscripcion = raiz.App.suscribir('SYNC_RESULTADO', refrescar);
      refrescar();
    },
    desmontar: function () {
      if (cancelarSuscripcion) { cancelarSuscripcion(); }
      cancelarSuscripcion = null;
      resumenesVisibles = [];
      resumenesLocales = [];
      resumenesServidor = [];
      contenedor = null;
    }
  };
})(self);
