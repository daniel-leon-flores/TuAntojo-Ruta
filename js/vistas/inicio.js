/**
 * Módulo: Controlador de la vista Inicio (self.Vistas.inicio)
 * Responsable: Integrante 1 – App Shell
 * Propósito: Selector de rol (Preventista / Supervisor) y ayuda de instalación
 *            (Android: botón; iOS: instrucciones). Si la app ya corre instalada, la tarjeta se oculta.
 * Requisitos que cubre: Sección 6 de AGENTS.md (selector de rol), 4.A (instalación)
 */
(function (raiz) {
  'use strict';

  let contenedor = null;
  let cancelarSuscripcion = null;

  function pintarRol() {
    const rol = raiz.App.obtenerRol();
    const botones = contenedor.querySelectorAll('.opcion-rol');
    Array.prototype.forEach.call(botones, function (boton) {
      boton.setAttribute('aria-pressed', String(boton.getAttribute('data-rol') === rol));
    });
  }

  function pintarInstalacion() {
    const boton = contenedor.querySelector('#inicio-btn-instalar');
    if (raiz.Instalacion.esStandalone()) {
      // Ya instalada: no se muestra nada (ni tarjeta ni mensaje).
      contenedor.querySelector('#inicio-tarjeta-instalar').hidden = true;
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
