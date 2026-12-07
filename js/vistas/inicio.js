/**
 * Módulo: Controlador de la vista Inicio (self.Vistas.inicio)
 * Responsable: Integrante 1 – App Shell
 * Propósito: Selector de rol (Preventista / Supervisor), accesos rápidos según el rol,
 *            y ayuda de instalación (Android: botón; iOS: instrucciones).
 * Requisitos que cubre: Sección 6 de AGENTS.md (selector de rol), 4.A (instalación)
 */
(function (raiz) {
  'use strict';

  const ACCESOS = {
    preventista: [
      { ruta: 'visita', icono: 'ubicacion', titulo: 'Nueva visita', detalle: 'Pedido y foto del exhibidor' },
      { ruta: 'bitacora', icono: 'bitacora', titulo: 'Mis visitas', detalle: 'Las que ya se enviaron y las que faltan' },
      { ruta: 'almacenamiento', icono: 'almacenamiento', titulo: 'Espacio en el teléfono', detalle: 'Cuánto ocupa la app' }
    ],
    supervisor: [
      { ruta: 'supervisor', icono: 'panel', titulo: 'Resumen del día', detalle: 'Ventas, visitas y productos a surtir' },
      { ruta: 'bitacora', icono: 'bitacora', titulo: 'Visitas', detalle: 'Las registradas en este teléfono' },
      { ruta: 'almacenamiento', icono: 'almacenamiento', titulo: 'Espacio en el teléfono', detalle: 'Cuánto ocupa la app' }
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
      return '<a class="acceso" href="#/' + a.ruta + '"><span class="icono" aria-hidden="true">' + raiz.Iconos.html(a.icono, { tamano: 28 }) + '</span>' +
        '<span>' + a.titulo + '<small>' + a.detalle + '</small></span></a>';
    }).join('');
  }

  function pintarInstalacion() {
    const texto = contenedor.querySelector('#inicio-estado-instalacion');
    const boton = contenedor.querySelector('#inicio-btn-instalar');
    if (raiz.Instalacion.esStandalone()) {
      texto.innerHTML = raiz.Iconos.html('correcto') + ' Ya estás usando la app instalada.';
      boton.hidden = true;
    } else if (raiz.Instalacion.puedeInstalar()) {
      boton.textContent = 'Instalar ahora';
    } else if (raiz.Instalacion.esIOS()) {
      boton.textContent = 'Ver cómo instalarla en iPhone';
    } else {
      boton.textContent = '¿Cómo instalar?';
    }
  }

  function alPedirInstalacion() {
    if (raiz.Instalacion.puedeInstalar() || raiz.Instalacion.esIOS()) {
      raiz.Instalacion.instalar();
    } else {
      raiz.UI.toast('Abre el menú del navegador y elige "Instalar app" o "Agregar a pantalla de inicio".', 'info', 6000);
    }
  }

  raiz.Vistas = raiz.Vistas || {};
  raiz.Vistas.inicio = {
    montar: function (elemento) {
      contenedor = elemento;
      contenedor.querySelector('.selector-rol').addEventListener('click', function (evento) {
        const boton = evento.target.closest('.opcion-rol');
        if (!boton) { return; }
        raiz.App.cambiarRol(boton.getAttribute('data-rol')); // emite ROL_CAMBIADO → pintarRol()
      });
      contenedor.querySelector('#inicio-btn-instalar').addEventListener('click', alPedirInstalacion);
      cancelarSuscripcion = raiz.App.suscribir('ROL_CAMBIADO', pintarRol);

      pintarRol();
      pintarInstalacion();
    },
    desmontar: function () {
      if (cancelarSuscripcion) { cancelarSuscripcion(); }
      cancelarSuscripcion = null;
      contenedor = null;
    }
  };
})(self);
