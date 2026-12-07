/**
 * Módulo: Tarjeta de Pre-Permiso reutilizable (self.PrePermiso)
 * Responsable: Integrante 3 – Background Sync, hardware ético y fallback iOS
 * Propósito: Antes de que el navegador muestre su aviso de permiso (que solo se puede conceder o
 *            bloquear), la app explica QUÉ pide, PARA QUÉ, y qué NO hace. Un solo componente sirve
 *            para el GPS y para la cámara: cambia únicamente el texto (TEXTOS).
 * Requisitos que cubre: 5.D (tarjeta de Pre-Permiso: ícono, qué se pide, para qué, qué no se hace,
 *                       botones "Permitir" y "Ahora no", aviso si el permiso está `denied`)
 *
 * DEFENSA (hardware ético): este componente NUNCA enciende un sensor. Solo dibuja la tarjeta y
 * llama a `alPermitir()` dentro del manejador de clic del botón "Permitir"; es ahí donde la vista
 * invoca Geo.solicitar() o Camara.iniciar(). Sin clic de la persona, el sensor no se toca.
 */
(function (raiz) {
  'use strict';

  const SENSOR_GPS = 'gps';
  const SENSOR_CAMARA = 'camara';
  const SENSOR_SELFIE = 'selfie'; // misma cámara, pero frontal y con otro texto (Plan B del paso 2)

  const TEXTOS = {
    gps: {
      icono: 'gps',
      titulo: 'Necesitamos saber dónde estás',
      queSePide: 'Tu ubicación en este momento, una sola vez.',
      paraQue: 'Comprobar que estás en la tienda que visitas.',
      queNoHacemos: 'No seguimos tus pasos ni guardamos tu recorrido. ' +
        'Solo se guarda donde estabas al hacer esta visita.',
      textoPermitir: 'Permitir ubicación',
      textoRechazar: 'Ahora no',
      comoReactivar: 'La ubicación está bloqueada para esta app. En Android toca el candado ' +
        'junto a la dirección, elige "Permisos" y activa Ubicación. En iPhone entra a Ajustes, ' +
        'Privacidad y seguridad, Localización, Safari. Mientras tanto puedes confirmar la visita ' +
        'con una selfie frente a la tienda.',
      textoRechazarBloqueado: 'Tomar una selfie'
    },
    camara: {
      icono: 'camara',
      titulo: 'Necesitamos tu cámara',
      queSePide: 'Usar la cámara para tomar una foto del exhibidor.',
      paraQue: 'Dejar constancia de cómo está el exhibidor de esta tienda.',
      queNoHacemos: 'La foto solo se guarda en esta visita y no se comparte. ' +
        'La cámara se apaga en cuanto tomas la foto o sales de esta pantalla.',
      textoPermitir: 'Permitir cámara',
      textoRechazar: 'Ahora no',
      comoReactivar: 'La cámara está bloqueada para esta app. En Android toca el candado ' +
        'junto a la dirección, elige "Permisos" y activa Cámara. En iPhone entra a Ajustes, Safari, Cámara. ' +
        'También puedes elegir una foto que ya tengas en el teléfono.',
      textoRechazarBloqueado: 'Entendido'
    },
    selfie: {
      icono: 'camara',
      titulo: 'Necesitamos tu cámara para una selfie',
      queSePide: 'Usar la cámara frontal para una selfie donde se te vea a ti y parte de la fachada de la tienda.',
      paraQue: 'Dejar constancia de que estás en la tienda, porque no pudimos usar tu ubicación.',
      queNoHacemos: 'La selfie solo se guarda en esta visita y no se comparte. ' +
        'La cámara se apaga en cuanto tomas la foto o sales de esta pantalla.',
      textoPermitir: 'Permitir cámara',
      textoRechazar: 'Ahora no',
      comoReactivar: 'La cámara está bloqueada para esta app. En Android toca el candado ' +
        'junto a la dirección, elige "Permisos" y activa Cámara. En iPhone entra a Ajustes, Safari, Cámara. ' +
        'También puedes elegir una selfie que ya tengas en el teléfono.',
      textoRechazarBloqueado: 'Entendido'
    }
  };

  /** Consulta el permiso actual sin pedirlo (Geo y Camara ya saben hacerlo). */
  function consultarPermiso(sensor) {
    if (sensor === SENSOR_GPS && raiz.Geo) { return raiz.Geo.estadoPermiso(); }
    if ((sensor === SENSOR_CAMARA || sensor === SENSOR_SELFIE) && raiz.Camara) { return raiz.Camara.estadoPermiso(); }
    return Promise.resolve('desconocido');
  }

  /** HTML de la tarjeta normal (el permiso aún no se ha decidido). */
  function htmlTarjeta(textos) {
    const escapar = raiz.UI.escaparHtml;
    return '<div class="pre-permiso-encabezado">' +
        '<span class="pre-permiso-icono">' + raiz.Iconos.html(textos.icono, { tamano: 28 }) + '</span>' +
        '<h3>' + escapar(textos.titulo) + '</h3></div>' +
      '<dl class="pre-permiso-datos">' +
        '<dt>' + raiz.Iconos.html('info', { tamano: 16 }) + ' Qué pedimos</dt><dd>' + escapar(textos.queSePide) + '</dd>' +
        '<dt>' + raiz.Iconos.html('correcto', { tamano: 16 }) + ' Para qué</dt><dd>' + escapar(textos.paraQue) + '</dd>' +
        '<dt>' + raiz.Iconos.html('privacidad', { tamano: 16 }) + ' Qué no hacemos</dt><dd>' + escapar(textos.queNoHacemos) + '</dd>' +
      '</dl>' +
      '<div class="acciones">' +
        '<button type="button" class="boton boton-primario" data-pre-permiso="permitir">' + escapar(textos.textoPermitir) + '</button>' +
        '<button type="button" class="boton boton-secundario" data-pre-permiso="rechazar">' + escapar(textos.textoRechazar) + '</button>' +
      '</div>';
  }

  /** HTML cuando el navegador ya reporta el permiso como `denied`: solo se explica cómo reactivarlo. */
  function htmlBloqueado(textos) {
    const escapar = raiz.UI.escaparHtml;
    return '<div class="pre-permiso-encabezado">' +
        '<span class="pre-permiso-icono">' + raiz.Iconos.html('aviso', { tamano: 28 }) + '</span>' +
        '<h3>Permiso bloqueado</h3></div>' +
      '<p>' + escapar(textos.comoReactivar) + '</p>' +
      '<div class="acciones">' +
        '<button type="button" class="boton boton-secundario" data-pre-permiso="rechazar">' +
          escapar(textos.textoRechazarBloqueado) + '</button>' +
      '</div>';
  }

  /**
   * Dibuja la tarjeta dentro de `contenedor`.
   * @param {HTMLElement} contenedor elemento donde se dibuja
   * @param {{sensor: 'gps'|'camara'|'selfie', alPermitir: Function, alRechazar: Function}} opciones
   *        `alPermitir` se ejecuta DENTRO del clic en "Permitir": ahí se enciende el sensor.
   * @returns {Promise<string>} el estado del permiso consultado ('denied' si quedó bloqueada)
   */
  function mostrar(contenedor, opciones) {
    const textos = TEXTOS[opciones.sensor];
    return consultarPermiso(opciones.sensor).then(function (permiso) {
      const bloqueado = permiso === 'denied';
      contenedor.className = 'pre-permiso' + (bloqueado ? ' pre-permiso-bloqueado' : '');
      contenedor.innerHTML = bloqueado ? htmlBloqueado(textos) : htmlTarjeta(textos);
      contenedor.hidden = false;

      // Un solo manejador de clic por tarjeta (la tarjeta se reemplaza completa en cada mostrar()).
      contenedor.onclick = function (evento) {
        const boton = evento.target.closest('button[data-pre-permiso]');
        if (!boton) { return; }
        const accion = boton.getAttribute('data-pre-permiso');
        if (accion === 'permitir') {
          ocultar(contenedor);
          opciones.alPermitir(); // DEFENSA: único punto donde se llega al sensor, dentro del clic
        } else {
          ocultar(contenedor);
          opciones.alRechazar();
        }
      };
      return permiso;
    });
  }

  /** Oculta y limpia la tarjeta. */
  function ocultar(contenedor) {
    contenedor.hidden = true;
    contenedor.onclick = null;
    contenedor.innerHTML = '';
  }

  raiz.PrePermiso = {
    SENSOR_GPS: SENSOR_GPS,
    SENSOR_CAMARA: SENSOR_CAMARA,
    SENSOR_SELFIE: SENSOR_SELFIE,
    mostrar: mostrar,
    ocultar: ocultar
  };
})(self);
