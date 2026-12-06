/**
 * Módulo: Controlador de la vista Inicio (self.Vistas.inicio)
 * Responsable: Integrante 1 – App Shell
 * Propósito: Selector de rol (Preventista / Supervisor), accesos rápidos según el rol,
 *            ayuda de instalación (Android: botón; iOS: instrucciones) y estado de la app.
 * Requisitos que cubre: Sección 6 de AGENTS.md (selector de rol), 4.A (instalación)
 */
(function (raiz) {
  'use strict';

  const ACCESOS = {
    preventista: [
      { ruta: 'visita', icono: '📍', titulo: 'Nueva visita', detalle: 'GPS, pedido y foto del exhibidor' },
      { ruta: 'bitacora', icono: '📋', titulo: 'Mi bitácora', detalle: 'Visitas pendientes y sincronizadas' },
      { ruta: 'almacenamiento', icono: '💾', titulo: 'Espacio del teléfono', detalle: 'Cachés y cuota' }
    ],
    supervisor: [
      { ruta: 'supervisor', icono: '📊', titulo: 'Panel del día', detalle: 'Indicadores y consolidado por SKU' },
      { ruta: 'bitacora', icono: '📋', titulo: 'Bitácora', detalle: 'Visitas registradas en este equipo' },
      { ruta: 'almacenamiento', icono: '💾', titulo: 'Almacenamiento', detalle: 'Cachés y cuota' }
    ]
  };

  let contenedor = null;
  let cancelarSuscripcion = null;

  function pintarRol() {
    const rol = raiz.App.obtenerRol();
    const botones = contenedor.querySelectorAll('.opcion-rol');
    Array.prototype.forEach.call(botones, function (boton) {
      boton.setAttribute('aria-pressed', String(boton.getAttribute('data-rol') === rol));
    });

    const accesos = rol ? ACCESOS[rol] : [];
    contenedor.querySelector('#titulo-accesos').hidden = accesos.length === 0;
    contenedor.querySelector('#accesos-rapidos').innerHTML = accesos.map(function (a) {
      return '<a class="acceso" href="#/' + a.ruta + '"><span class="icono" aria-hidden="true">' + a.icono + '</span>' +
        '<span>' + a.titulo + '<small>' + a.detalle + '</small></span></a>';
    }).join('');
  }

  function pintarInstalacion() {
    const texto = contenedor.querySelector('#inicio-estado-instalacion');
    const boton = contenedor.querySelector('#inicio-btn-instalar');
    if (raiz.Instalacion.esStandalone()) {
      texto.textContent = '✅ Ya estás usando la app instalada.';
      boton.hidden = true;
    } else if (raiz.Instalacion.puedeInstalar()) {
      boton.textContent = 'Instalar ahora';
    } else if (raiz.Instalacion.esIOS()) {
      boton.textContent = 'Ver instrucciones para iPhone';
    } else {
      boton.textContent = '¿Cómo instalar?';
    }
  }

  function alPedirInstalacion() {
    if (raiz.Instalacion.puedeInstalar() || raiz.Instalacion.esIOS()) {
      raiz.Instalacion.instalar();
    } else {
      raiz.UI.toast('Abre el menú del navegador (⋮) y elige "Instalar app" o "Agregar a pantalla de inicio".', 'info', 6000);
    }
  }

  function pintarEstado() {
    contenedor.querySelector('#inicio-version').textContent = raiz.CONFIG.APP_VERSION;
    contenedor.querySelector('#inicio-preventista').textContent = raiz.App.obtenerIdPreventista();
    const offline = contenedor.querySelector('#inicio-offline');
    if (!('serviceWorker' in raiz.navigator)) {
      offline.textContent = 'No disponible en este navegador';
      return;
    }
    // ready se resuelve cuando hay un SW activo; controller indica si ya controla ESTA página.
    raiz.navigator.serviceWorker.ready.then(function () {
      if (!contenedor) { return; }
      offline.textContent = raiz.navigator.serviceWorker.controller ? '✅ Listo' : 'Listo al recargar';
    });
  }

  raiz.Vistas = raiz.Vistas || {};
  raiz.Vistas.inicio = {
    montar: function (elemento) {
      contenedor = elemento;
      contenedor.querySelector('.selector-rol').addEventListener('click', function (evento) {
        const boton = evento.target.closest('.opcion-rol');
        if (!boton) { return; }
        raiz.App.cambiarRol(boton.getAttribute('data-rol')); // emite ROL_CAMBIADO → pintarRol()
        raiz.UI.toast('Rol: ' + (boton.getAttribute('data-rol') === 'preventista' ? 'Preventista' : 'Supervisor'), 'ok');
      });
      contenedor.querySelector('#inicio-btn-instalar').addEventListener('click', alPedirInstalacion);
      cancelarSuscripcion = raiz.App.suscribir('ROL_CAMBIADO', pintarRol);

      pintarRol();
      pintarInstalacion();
      pintarEstado();
    },
    desmontar: function () {
      if (cancelarSuscripcion) { cancelarSuscripcion(); }
      cancelarSuscripcion = null;
      contenedor = null;
    }
  };
})(self);
