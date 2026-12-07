/**
 * Módulo: Instalación de la PWA (self.Instalacion)
 * Responsable: Integrante 1 – Instalabilidad multiplataforma
 * Propósito:
 *   - Android / Chrome / Edge: el navegador dispara `beforeinstallprompt` cuando la app es instalable.
 *     Lo interceptamos (preventDefault), guardamos el evento y mostramos NUESTRO botón "Instalar app".
 *     Al tocarlo llamamos evento.prompt() y leemos la decisión con evento.userChoice.then(...).
 *   - iOS / iPadOS (Safari): NO existe beforeinstallprompt ni instalación programática. Detectamos
 *     el dispositivo y, si la app no está ya instalada, mostramos la tarjeta
 *     "Compartir → Agregar a pantalla de inicio".
 *   - Si la app ya corre instalada (modo standalone) no se muestra nada.
 * Requisitos que cubre: 4.A (beforeinstallprompt con botón propio, detección de iOS e instrucciones)
 */
(function (raiz) {
  'use strict';

  const CLAVE_IOS_CERRADA = 'ta-ios-instrucciones-cerradas';

  let eventoInstalacion = null; // se guarda el beforeinstallprompt para usarlo con el clic

  // ---------------------------------------------------------------------------
  // Detección de entorno
  // ---------------------------------------------------------------------------

  /** ¿La app ya está abierta como app instalada (sin barra del navegador)? */
  function esStandalone() {
    const porMediaQuery = raiz.matchMedia && raiz.matchMedia('(display-mode: standalone)').matches;
    const porSafari = raiz.navigator.standalone === true; // propiedad exclusiva de iOS
    return Boolean(porMediaQuery || porSafari);
  }

  /**
   * ¿El navegador es el de iPhone / iPad (WebKit de iOS), que solo permite instalar A MANO?
   *
   * DEFENSA: NO leemos navigator.userAgent ni navigator.platform. Esas cadenas se pueden falsificar,
   * cambian entre versiones (desde iPadOS 13 el iPad dice ser "Macintosh") y están siendo
   * recortadas por los navegadores. En su lugar usamos DETECCIÓN DE CARACTERÍSTICAS
   * (feature detection): preguntamos qué SABE HACER el navegador, no cómo se llama.
   *
   *  1. `'standalone' in navigator` → propiedad que solo implementa el WebKit de iOS/iPadOS
   *     (Safari y también Chrome/Firefox de iPhone, que por obligación usan WebKit).
   *     Cubre el iPad moderno sin trucos extra.
   *  2. `!('onbeforeinstallprompt' in window)` → el navegador NO ofrece instalación programática,
   *     así que hay que mostrar las instrucciones "Compartir → Agregar a pantalla de inicio".
   *
   * @returns {boolean} true si hay que mostrar la tarjeta de instalación manual de iOS (4.A)
   */
  function esIOS() {
    const tienePropiedadStandaloneDeIOS = 'standalone' in raiz.navigator;
    const soportaInstalacionProgramatica = 'onbeforeinstallprompt' in raiz;
    return tienePropiedadStandaloneDeIOS && !soportaInstalacionProgramatica;
  }

  function puedeInstalar() {
    return eventoInstalacion !== null;
  }

  // ---------------------------------------------------------------------------
  // Android / Chrome
  // ---------------------------------------------------------------------------

  function botonInstalar() {
    return document.getElementById('btn-instalar');
  }

  function alAnunciarInstalacion(evento) {
    // Evita el mini-aviso automático del navegador: nosotros decidimos cuándo ofrecerlo.
    evento.preventDefault();
    eventoInstalacion = evento;
    if (!esStandalone()) {
      botonInstalar().hidden = false;
    }
  }

  /** Abre el cuadro nativo de instalación. Debe llamarse dentro de un clic del usuario. */
  function instalar() {
    if (!eventoInstalacion) {
      if (esIOS()) { mostrarInstruccionesIOS(true); }
      return Promise.resolve('no-disponible');
    }
    const evento = eventoInstalacion;
    eventoInstalacion = null; // prompt() solo se puede usar una vez por evento
    botonInstalar().hidden = true;
    evento.prompt();
    return evento.userChoice.then(function (eleccion) {
      if (eleccion.outcome === 'accepted') {
        raiz.UI.toast('Instalando TuAntojo Ruta…', 'ok');
      } else {
        raiz.UI.toast('Puedes instalarla después desde el menú del navegador.', 'info');
      }
      return eleccion.outcome;
    });
  }

  function alInstalarse() {
    eventoInstalacion = null;
    botonInstalar().hidden = true;
    raiz.UI.toast('¡App instalada! Ábrela desde tu pantalla de inicio.', 'ok');
  }

  // ---------------------------------------------------------------------------
  // iOS
  // ---------------------------------------------------------------------------

  /**
   * Muestra la tarjeta de instrucciones.
   * @param {boolean} forzar  true = mostrarla aunque el usuario la haya cerrado antes (botón "¿Cómo instalar?")
   */
  function mostrarInstruccionesIOS(forzar) {
    const tarjeta = document.getElementById('tarjeta-ios');
    if (!tarjeta || esStandalone()) { return; }
    let cerrada = false;
    try { cerrada = raiz.localStorage.getItem(CLAVE_IOS_CERRADA) === '1'; } catch (e) { cerrada = false; }
    if (cerrada && !forzar) { return; }
    tarjeta.hidden = false;
    if (forzar) { tarjeta.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  }

  function cerrarInstruccionesIOS() {
    document.getElementById('tarjeta-ios').hidden = true;
    try { raiz.localStorage.setItem(CLAVE_IOS_CERRADA, '1'); } catch (e) { /* modo privado: se ignora */ }
  }

  // ---------------------------------------------------------------------------
  // Arranque
  // ---------------------------------------------------------------------------
  // Los eventos del navegador se escuchan EN CUANTO se evalúa este archivo (no en iniciar()),
  // para no perder un beforeinstallprompt que llegue antes de que arranque app.js.
  raiz.addEventListener('beforeinstallprompt', alAnunciarInstalacion);
  raiz.addEventListener('appinstalled', alInstalarse);

  function iniciar() {
    botonInstalar().addEventListener('click', instalar);
    document.getElementById('btn-cerrar-ios').addEventListener('click', cerrarInstruccionesIOS);

    if (esIOS() && !esStandalone()) {
      mostrarInstruccionesIOS(false);
    }
  }

  raiz.Instalacion = {
    iniciar: iniciar,
    instalar: instalar,
    puedeInstalar: puedeInstalar,
    esIOS: esIOS,
    esStandalone: esStandalone,
    mostrarInstruccionesIOS: mostrarInstruccionesIOS
  };
})(self);
