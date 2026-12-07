/**
 * Módulo: Arranque de la aplicación (self.App)
 * Responsable: Integrante 1 – App Shell
 * Propósito:
 *   1. Router por hash (#/inicio, #/visita, ...): descarga ./views/<vista>.html con fetch (el SW la
 *      sirve desde caché, así funciona offline) y llama al controlador de la vista (self.Vistas.<nombre>).
 *   2. Selector de rol Preventista / Supervisor (guardado en localStorage).
 *   3. Registro del Service Worker y flujo de actualización con banner (sin skipWaiting automático).
 *   4. Canal de mensajes con el Service Worker (postMessage en ambos sentidos).
 *   5. Indicador de conexión y contador de visitas pendientes en la barra superior.
 * Requisitos que cubre: 4.A (App Shell), 4.B (registro del SW, actualización), 4.C (postMessage),
 *                       Sección 6 de AGENTS.md (rol, barra superior, router)
 *
 * Cómo agrega su pantalla otro integrante:
 *   - Crea views/<nombre>.html (solo el fragmento, sin <html>/<head>).
 *   - Crea js/vistas/<nombre>.js con:  self.Vistas.<nombre> = { montar: function (contenedor) {...},
 *                                                              desmontar: function () {...} };
 *   - Agrega ambos archivos a ARCHIVOS_APP_SHELL en sw.js y el <script defer> en index.html.
 */
(function (raiz) {
  'use strict';

  const CLAVE_ROL = 'ta-rol';
  const CLAVE_PREVENTISTA = 'ta-id-preventista';

  /**
   * Rutas de la app. `roles` decide en qué navegación aparece cada una
   * (no es seguridad: cualquier rol puede abrir cualquier ruta escribiendo el hash).
   */
  const RUTAS = {
    inicio:         { archivo: './views/inicio.html',         titulo: 'Inicio',     icono: 'inicio', roles: ['preventista', 'supervisor'] },
    visita:         { archivo: './views/visita.html',         titulo: 'Visita',     icono: 'ubicacion', roles: ['preventista'] },
    bitacora:       { archivo: './views/bitacora.html',       titulo: 'Visitas',    icono: 'bitacora', roles: ['preventista', 'supervisor'] },
    supervisor:     { archivo: './views/supervisor.html',     titulo: 'Resumen',    icono: 'panel', roles: ['supervisor'] },
    almacenamiento: { archivo: './views/almacenamiento.html', titulo: 'Espacio',    icono: 'almacenamiento', roles: ['preventista', 'supervisor'] }
  };
  const RUTA_INICIAL = 'inicio';

  let vistaActual = null;        // { nombre, controlador }
  let numeroNavegacion = 0;      // descarta respuestas de navegaciones viejas si el usuario cambia rápido
  let registroSW = null;
  let actualizacionAceptada = false;
  const suscriptores = {};         // tipo de mensaje → [funciones]

  // ===========================================================================
  // Mini bus de eventos: otros módulos se suscriben a mensajes del SW o de la app.
  //   App.suscribir('SYNC_RESULTADO', function (datos) { ... });
  // ===========================================================================
  function suscribir(tipo, funcion) {
    (suscriptores[tipo] = suscriptores[tipo] || []).push(funcion);
    return function cancelar() {
      suscriptores[tipo] = (suscriptores[tipo] || []).filter(function (f) { return f !== funcion; });
    };
  }

  function emitir(tipo, datos) {
    (suscriptores[tipo] || []).forEach(function (funcion) {
      try { funcion(datos); } catch (error) { console.error('Error en suscriptor de ' + tipo, error); }
    });
  }

  // ===========================================================================
  // Rol y preventista
  // ===========================================================================
  function leerLocal(clave) {
    try { return raiz.localStorage.getItem(clave); } catch (e) { return null; }
  }

  function guardarLocal(clave, valor) {
    try { raiz.localStorage.setItem(clave, valor); } catch (e) { /* modo privado: se ignora */ }
  }

  function obtenerRol() {
    const rol = leerLocal(CLAVE_ROL);
    return rol === 'preventista' || rol === 'supervisor' ? rol : null;
  }

  function cambiarRol(rol) {
    guardarLocal(CLAVE_ROL, rol);
    construirNavegacion();
    emitir('ROL_CAMBIADO', { rol: rol });
  }

  function obtenerIdPreventista() {
    return leerLocal(CLAVE_PREVENTISTA) || raiz.CONFIG.ID_PREVENTISTA_PREDETERMINADO;
  }

  // ===========================================================================
  // Router por hash
  // ===========================================================================
  function rutaDesdeHash() {
    const nombre = raiz.location.hash.replace(/^#\/?/, '').split('?')[0];
    return RUTAS[nombre] ? nombre : RUTA_INICIAL;
  }

  function irA(nombre) {
    raiz.location.hash = '#/' + nombre;
  }

  function construirNavegacion() {
    const rol = obtenerRol();
    const nav = document.getElementById('navegacion');
    const actual = rutaDesdeHash();
    nav.innerHTML = Object.keys(RUTAS)
      .filter(function (nombre) { return rol ? RUTAS[nombre].roles.indexOf(rol) !== -1 : nombre === RUTA_INICIAL; })
      .map(function (nombre) {
        const ruta = RUTAS[nombre];
        return '<a href="#/' + nombre + '"' + (nombre === actual ? ' aria-current="page"' : '') + '>' +
          '<span class="icono" aria-hidden="true">' + raiz.Iconos.html(ruta.icono, { tamano: 24 }) + '</span>' +
          ruta.titulo + '</a>';
      }).join('');
  }

  function marcarNavegacionActiva(nombre) {
    const enlaces = document.querySelectorAll('#navegacion a');
    Array.prototype.forEach.call(enlaces, function (enlace) {
      if (enlace.getAttribute('href') === '#/' + nombre) {
        enlace.setAttribute('aria-current', 'page');
      } else {
        enlace.removeAttribute('aria-current');
      }
    });
  }

  function desmontarVistaActual() {
    if (vistaActual && vistaActual.controlador && typeof vistaActual.controlador.desmontar === 'function') {
      try { vistaActual.controlador.desmontar(); } catch (error) { console.error(error); }
    }
    vistaActual = null;
  }

  function navegar() {
    // Enlaces internos de la página (ej. "Saltar al contenido" → #contenido) no son rutas.
    if (raiz.location.hash && raiz.location.hash.indexOf('#/') !== 0) { return; }

    const nombre = rutaDesdeHash();
    const ruta = RUTAS[nombre];
    const contenedor = document.getElementById('contenido');
    const miNavegacion = ++numeroNavegacion;

    // Primero se apaga la vista anterior (ej. la cámara del Integrante 3 se libera aquí).
    desmontarVistaActual();
    marcarNavegacionActiva(nombre);
    document.title = ruta.titulo + ' · TuAntojo Ruta';

    fetch(ruta.archivo)
      .then(function (respuesta) {
        if (!respuesta.ok) { throw new Error('HTTP ' + respuesta.status + ' al cargar ' + ruta.archivo); }
        return respuesta.text();
      })
      .then(function (html) {
        if (miNavegacion !== numeroNavegacion) { return; } // el usuario ya se fue a otra vista
        contenedor.innerHTML = html;
        raiz.Iconos.rellenar(contenedor); // iconos SVG de las vistas (data-icono)
        const controlador = raiz.Vistas && raiz.Vistas[nombre];
        vistaActual = { nombre: nombre, controlador: controlador };
        if (controlador && typeof controlador.montar === 'function') {
          controlador.montar(contenedor);
        }
        // Accesibilidad: llevar el foco al título de la vista nueva.
        const titulo = contenedor.querySelector('h1');
        if (titulo) {
          titulo.setAttribute('tabindex', '-1');
          titulo.focus({ preventScroll: true });
        }
        raiz.scrollTo(0, 0);
        emitir('VISTA_MONTADA', { nombre: nombre });
      })
      .catch(function (error) {
        if (miNavegacion !== numeroNavegacion) { return; }
        console.error(error);
        contenedor.innerHTML = '<section class="vista"><h1>No se pudo abrir esta pantalla</h1>' +
          '<p class="alerta alerta-error">Cierra la aplicación y vuelve a abrirla.</p>' +
          '<a class="boton boton-primario" href="#/inicio">Volver al inicio</a></section>';
      });
  }

  // ===========================================================================
  // Barra superior: conexión y pendientes
  // ===========================================================================
  function actualizarConexion() {
    const enLinea = raiz.navigator.onLine;
    const chip = document.getElementById('estado-conexion');
    chip.classList.toggle('en-linea', enLinea);
    chip.classList.toggle('sin-conexion', !enLinea);
    chip.querySelector('.chip-texto').textContent = enLinea ? 'En línea' : 'Sin conexión';
    emitir('CONEXION', { enLinea: enLinea });
  }

  /** Muestra el número de visitas pendientes. Se llama al arrancar y tras cada sincronización. */
  function mostrarPendientes(cantidad) {
    const chip = document.getElementById('contador-pendientes');
    const n = Number(cantidad) || 0;
    chip.querySelector('.chip-numero').textContent = String(n);
    chip.setAttribute('aria-label', n + ' visita(s) por enviar');
    chip.hidden = n === 0;
  }

  /** Cuenta los pendientes en IndexedDB (db-helper.js, Integrante 2). Se llama al arrancar y tras cada sincronización. */
  function refrescarPendientes() {
    if (!raiz.DB || typeof raiz.DB.contar !== 'function') {
      return Promise.resolve(0);
    }
    return raiz.DB.contar('outbox_visitas', 'estatusSync', 'pendiente')
      .then(function (cantidad) {
        mostrarPendientes(cantidad);
        return cantidad;
      })
      .catch(function (error) {
        console.error('No se pudieron contar los pendientes', error);
        return 0;
      });
  }

  // ===========================================================================
  // Service Worker: registro y actualización
  // ===========================================================================

  /**
   * Flujo de actualización (sin skipWaiting automático):
   *  1. Se publica una versión nueva (APP_VERSION en config.js) → el navegador instala el SW nuevo,
   *     que queda en estado "waiting" mientras la versión vieja controle la página.
   *  2. Aquí lo detectamos y mostramos el banner "Hay una nueva versión".
   *  3. Si el usuario acepta, le mandamos { tipo: 'SKIP_WAITING' }; el SW nuevo se activa.
   *  4. Se dispara `controllerchange` y recargamos UNA sola vez.
   * Así nunca se cambia el código a la mitad de una visita en curso.
   */
  function mostrarBannerActualizacion(trabajadorEnEspera) {
    const banner = document.getElementById('banner-actualizacion');
    const boton = document.getElementById('btn-actualizar');
    banner.hidden = false;
    boton.onclick = function () {
      actualizacionAceptada = true;
      boton.disabled = true;
      trabajadorEnEspera.postMessage({ tipo: 'SKIP_WAITING' });
    };
  }

  function vigilarActualizaciones(registro) {
    // Caso 1: ya había una versión esperando cuando se abrió la app.
    if (registro.waiting && raiz.navigator.serviceWorker.controller) {
      mostrarBannerActualizacion(registro.waiting);
    }
    // Caso 2: se encuentra una versión nueva mientras la app está abierta.
    registro.addEventListener('updatefound', function () {
      const nuevo = registro.installing;
      if (!nuevo) { return; }
      nuevo.addEventListener('statechange', function () {
        // Si no hay controlador es la PRIMERA instalación: no es una "actualización".
        if (nuevo.state === 'installed' && raiz.navigator.serviceWorker.controller) {
          mostrarBannerActualizacion(nuevo);
        }
      });
    });
  }

  function registrarServiceWorker() {
    if (!('serviceWorker' in raiz.navigator)) { return; }

    const sw = raiz.navigator.serviceWorker;

    sw.addEventListener('controllerchange', function () {
      // Solo recargamos si el usuario pidió actualizar (la primera instalación también dispara
      // controllerchange por clients.claim(), y ahí NO hay que recargar).
      if (!actualizacionAceptada) { return; }
      actualizacionAceptada = false; // evita recargar dos veces
      raiz.location.reload();
    });

    sw.addEventListener('message', function (evento) {
      recibirMensajeSW(evento.data || {});
    });

    // updateViaCache: 'none' → el navegador nunca usa la caché HTTP para buscar sw.js nuevo.
    sw.register('./sw.js', { scope: './', updateViaCache: 'none' })
      .then(function (registro) {
        registroSW = registro;
        vigilarActualizaciones(registro);
      })
      .catch(function (error) {
        console.error('[SW] No se pudo registrar el Service Worker', error);
      });

    // Una PWA instalada puede quedarse abierta días: al volver a primer plano buscamos versión nueva.
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && registroSW) {
        registroSW.update().catch(function () { /* sin red: se intentará después */ });
      }
    });
  }

  // ===========================================================================
  // Mensajes Página ↔ Service Worker
  // ===========================================================================
  let avisoCatalogoMostrado = false;

  /** SW → página. Los tipos están documentados en AGENTS.md 5.C. */
  function recibirMensajeSW(datos) {
    // DEFENSA: AGENTS.md 5.B pide avisar a la UI cuando se sirve un catálogo vencido; se muestra una sola vez.
    if (datos.tipo === 'CATALOGO_DESACTUALIZADO' && !avisoCatalogoMostrado) {
      avisoCatalogoMostrado = true;
      raiz.UI.toast('Sin internet: los precios y productos podrían no estar al día.', 'aviso', 5000);
    }
    // SYNC_INICIO / SYNC_RESULTADO (los envía el evento `sync` de sw.js; los atiende js/sync-cliente.js)
    // y cualquier otro tipo se reenvían a los suscriptores.
    emitir(datos.tipo, datos);
  }

  /**
   * Página → SW con respuesta. Usa un MessageChannel: el SW contesta por el puerto 2.
   *   App.enviarAlSW({ tipo: 'OBTENER_VERSION' }).then(function (r) { ... });
   */
  function enviarAlSW(mensaje, msMaximo) {
    return new Promise(function (resolve, reject) {
      const controlador = raiz.navigator.serviceWorker && raiz.navigator.serviceWorker.controller;
      if (!controlador) {
        reject(new Error('Aún no hay Service Worker controlando la página'));
        return;
      }
      const canal = new MessageChannel();
      const temporizador = setTimeout(function () {
        reject(new Error('El Service Worker no respondió a ' + mensaje.tipo));
      }, msMaximo || 5000);
      canal.port1.onmessage = function (evento) {
        clearTimeout(temporizador);
        const datos = evento.data || {};
        if (datos.tipo === 'ERROR') {
          reject(new Error(datos.mensaje || 'Error en el Service Worker'));
        } else {
          resolve(datos);
        }
      };
      controlador.postMessage(mensaje, [canal.port2]);
    });
  }

  // ===========================================================================
  // Arranque
  // ===========================================================================
  function iniciar() {
    raiz.Instalacion.iniciar();
    raiz.Iconos.rellenar(document); // iconos del App Shell (barra superior, tarjeta de iOS)

    actualizarConexion();
    raiz.addEventListener('online', actualizarConexion);
    raiz.addEventListener('offline', actualizarConexion);

    if (!raiz.location.hash) {
      raiz.history.replaceState(null, '', '#/' + RUTA_INICIAL);
    }
    construirNavegacion();
    raiz.addEventListener('hashchange', navegar);
    navegar();

    registrarServiceWorker();
    refrescarPendientes();
    raiz.SyncCliente.iniciar(); // Integrante 3: Background Sync, fallback de iOS y avisos del SW
    emitir('APP_LISTA', { version: raiz.CONFIG.APP_VERSION });
  }

  raiz.App = {
    irA: irA,
    obtenerRol: obtenerRol,
    cambiarRol: cambiarRol,
    obtenerIdPreventista: obtenerIdPreventista,
    suscribir: suscribir,
    emitir: emitir,
    enviarAlSW: enviarAlSW,
    refrescarPendientes: refrescarPendientes,
    mostrarPendientes: mostrarPendientes
  };

  document.addEventListener('DOMContentLoaded', iniciar);
})(self);
