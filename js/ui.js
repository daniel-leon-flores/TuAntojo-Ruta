/**
 * Módulo: Componentes de interfaz compartidos (self.UI)
 * Responsable: Integrante 1 – App Shell
 * Propósito: Avisos (toasts) y ventana de confirmación propios, porque el proyecto NO usa
 *            alert() ni confirm() nativos (bloquean la página y se ven distinto en cada sistema).
 *            Cualquier integrante los usa así:
 *              UI.toast('Visita guardada', 'ok');
 *              UI.confirmar({ titulo: '¿Purgar?', mensaje: '...', textoAceptar: 'Purgar', peligro: true })
 *                .then(function (acepto) { if (acepto) { ... } });
 * Requisitos que cubre: Sección 6 de AGENTS.md (sin alert/confirm nativos)
 */
(function (raiz) {
  'use strict';

  const DURACION_TOAST_MS = 3500;

  /** Escapa texto antes de insertarlo como HTML (evita inyección de código). */
  function escaparHtml(texto) {
    return String(texto === undefined || texto === null ? '' : texto)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /**
   * Muestra un aviso temporal.
   * @param {string} mensaje
   * @param {'info'|'ok'|'aviso'|'error'} [tipo]
   * @param {number} [duracionMs]
   */
  function toast(mensaje, tipo, duracionMs) {
    const contenedor = document.getElementById('toasts');
    if (!contenedor) { return; }
    const elemento = document.createElement('div');
    elemento.className = 'toast toast-' + (tipo || 'info');
    elemento.setAttribute('role', tipo === 'error' ? 'alert' : 'status');
    elemento.textContent = mensaje;
    contenedor.appendChild(elemento);
    setTimeout(function () {
      if (elemento.parentNode) { elemento.parentNode.removeChild(elemento); }
    }, duracionMs || DURACION_TOAST_MS);
  }

  /**
   * Ventana de confirmación. Regresa una promesa que resuelve true (Aceptar) o false (Cancelar / Esc).
   * @param {{titulo: string, mensaje: string, textoAceptar?: string, textoCancelar?: string, peligro?: boolean}} opciones
   */
  function confirmar(opciones) {
    const o = opciones || {};
    const fondo = document.getElementById('modal');
    const titulo = document.getElementById('modal-titulo');
    const mensaje = document.getElementById('modal-mensaje');
    const aceptar = document.getElementById('modal-aceptar');
    const cancelar = document.getElementById('modal-cancelar');
    const enfoqueAnterior = document.activeElement;

    return new Promise(function (resolve) {
      titulo.textContent = o.titulo || '¿Confirmar?';
      mensaje.textContent = o.mensaje || '';
      aceptar.textContent = o.textoAceptar || 'Aceptar';
      cancelar.textContent = o.textoCancelar || 'Cancelar';
      aceptar.className = 'boton ' + (o.peligro ? 'boton-peligro' : 'boton-primario');
      fondo.hidden = false;
      cancelar.focus();

      function cerrar(resultado) {
        fondo.hidden = true;
        aceptar.removeEventListener('click', alAceptar);
        cancelar.removeEventListener('click', alCancelar);
        document.removeEventListener('keydown', alTeclado);
        fondo.removeEventListener('click', alClicFondo);
        if (enfoqueAnterior && enfoqueAnterior.focus) { enfoqueAnterior.focus(); }
        resolve(resultado);
      }
      function alAceptar() { cerrar(true); }
      function alCancelar() { cerrar(false); }
      function alTeclado(evento) { if (evento.key === 'Escape') { cerrar(false); } }
      function alClicFondo(evento) { if (evento.target === fondo) { cerrar(false); } }

      aceptar.addEventListener('click', alAceptar);
      cancelar.addEventListener('click', alCancelar);
      document.addEventListener('keydown', alTeclado);
      fondo.addEventListener('click', alClicFondo);
    });
  }

  // ---------------------------------------------------------------------------
  // Etiquetas en lenguaje cotidiano
  // ---------------------------------------------------------------------------

  // DEFENSA: los datos guardados usan valores fijos ('en_sitio', 'vacio'...); aquí se traducen
  // a palabras que entienda cualquier persona. Así la base de datos no cambia, solo lo que se ve.
  const ETIQUETAS = {
    ubicacion: {
      en_sitio: 'En la tienda',
      fuera_rango: 'Lejos de la tienda',
      manual: 'Confirmada sin ubicación',
      manual_selfie: 'Confirmada con selfie',
      sin_dato: 'Sin dato'
    },
    exhibidor: {
      optimo: 'En buen estado',
      parcial: 'Con pocos productos',
      vacio: 'Vacío',
      invadido: 'Con productos de otra marca',
      sin_dato: 'Sin dato'
    },
    pago: {
      contado: 'De contado',
      credito: 'A crédito'
    }
  };

  /**
   * Traduce un valor guardado a su texto para pantalla.
   * @param {'ubicacion'|'exhibidor'|'pago'} grupo
   * @param {string} valor valor guardado (por ejemplo 'en_sitio')
   * @returns {string} texto para mostrar; '—' si no hay valor
   */
  function etiqueta(grupo, valor) {
    if (!valor) { return '—'; }
    const traducciones = ETIQUETAS[grupo] || {};
    return traducciones[valor] || valor;
  }

  /**
   * Texto de la ubicación de una visita.
   * DEFENSA: `manual` ya existía antes de la selfie (entonces se confirmaba con el código de la tienda), así que
   * solo se dice "con selfie" cuando la visita realmente la tiene; las anteriores quedan como "sin ubicación".
   * @param {string} validacionGeocerca 'en_sitio' | 'fuera_rango' | 'manual'
   * @param {boolean} tieneSelfie true si la visita guardó la selfie del Plan B
   * @returns {string} texto para mostrar
   */
  function etiquetaUbicacion(validacionGeocerca, tieneSelfie) {
    if (validacionGeocerca === 'manual' && tieneSelfie) { return etiqueta('ubicacion', 'manual_selfie'); }
    return etiqueta('ubicacion', validacionGeocerca);
  }

  raiz.UI = {
    escaparHtml: escaparHtml,
    toast: toast,
    confirmar: confirmar,
    ETIQUETAS: ETIQUETAS,
    etiqueta: etiqueta,
    etiquetaUbicacion: etiquetaUbicacion
  };
})(self);
