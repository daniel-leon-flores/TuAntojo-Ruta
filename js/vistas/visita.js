/**
 * Módulo: Controlador del asistente de visita (self.Vistas.visita)
 * Responsable: Integrante 4 – philarvz – Reglas de negocio y panel (pasos 1, 3 y 5)
 *              Integrante 3 – Hardware ético y sincronización (pasos 2 y 4, y el envío al cerrar)
 * Propósito: Asistente (wizard) de 5 pasos, uno por pantalla, con barra de progreso y botones
 *            Regresar / Continuar (solo se avanza al completar el paso actual): 1) tienda, 2) evidencia de presencia (pre-permiso, GPS, Plan B con selfie),
 *            3) pedido con RN-03/RN-04, 4) anaquel (pre-permiso, cámara, RN-05/RN-06) y 5) resumen con
 *            checklist de RN y cierre. Todo el cálculo de precios, créditos y validaciones pasa por
 *            self.Reglas (módulo UMD), así no se duplica lógica entre vista, servidor y tests.
 *            Los sensores viven en self.Geo y self.Camara; el envío al cerrar, en self.SyncCliente.
 * Requisitos que cubre: RN-01..RN-06 en la UI, mínimos de compra y stock, 5.C (flujo al cerrar),
 *                       5.D (hardware ético), Sección 6 de AGENTS.md (asistente)
 *
 * DEFENSA (hardware ético): en este archivo, Geo.solicitar / Geo.mejorarPrecision y Camara.iniciar
 * están SOLO dentro de `leerGps`, `abrirCamara` y `abrirCamaraSelfie`. Las tres se ejecutan únicamente
 * como `alPermitir` de la tarjeta de pre-permiso, es decir, dentro del clic en "Permitir". Nada se
 * enciende al cargar.
 */
(function (raiz) {
  'use strict';

  const Reglas = raiz.Reglas;
  const UI = raiz.UI;
  const Util = raiz.Util;
  const Iconos = raiz.Iconos;
  const CONFIG = raiz.CONFIG;

  // Modos del paso 2 (evidencia de presencia).
  const MODO_GPS = {
    INICIAL: 'inicial',      // se muestra la tarjeta de pre-permiso
    BUSCANDO: 'buscando',    // leyendo el GPS
    RESULTADO: 'resultado',  // hay lectura utilizable (en sitio / fuera de rango)
    PLAN_B: 'plan_b'         // sin GPS confiable: justificación + selfie en la tienda
  };

  // Traducción del error de Geo a la justificación del Plan B (valores de AGENTS.md 3.3).
  const JUSTIFICACION_POR_ERROR = {
    PERMISO_DENEGADO: 'permiso_denegado',
    NO_DISPONIBLE: 'sin_senal_gps',
    TIEMPO_AGOTADO: 'tiempo_agotado'
  };
  const JUSTIFICACION_SIN_GPS = 'dispositivo_sin_gps';
  const JUSTIFICACION_PRECISION = 'precision_insuficiente';
  const JUSTIFICACION_RECHAZO = 'permiso_denegado';

  // Color del distintivo según el resultado de la ubicación; el texto sale de UI.etiqueta('ubicacion', ...).
  const CLASES_GEOCERCA = {
    en_sitio: 'chip-ok',
    fuera_rango: 'chip-aviso',
    manual: 'chip-neutro'
  };
  const ETIQUETAS_TIPO_PRECIO = { unitario: 'Normal', mayoreo: 'Mayoreo' };

  // Estado interno del asistente (reset en cada montaje).
  let contenedor = null;
  let tiendas = [];
  let productos = [];
  let productosPorSku = {};
  // DEFENSA RN-04: por tienda, cuánto crédito ya debe (suma de visitas a crédito previas, locales y
  // del servidor). Baja lo mostrado como "disponible" y entra en validarVisita para bloquear un
  // pedido a crédito que, sumado a lo adeudado, pase del límite del catálogo.
  let creditoUsadoPorTienda = {};
  let cancelarSuscripcionSync = null;
  let cancelarSuscripcionCatalogo = null;
  const estado = crearEstadoVacio();

  function $(selector) { return contenedor ? contenedor.querySelector(selector) : null; }
  function $$(selector) { return contenedor ? Array.prototype.slice.call(contenedor.querySelectorAll(selector)) : []; }

  function crearEstadoVacio() {
    return {
      pasoActual: 0,        // índice dentro de PASOS: solo se ve una pantalla a la vez
      tiendaSeleccionada: null,
      registroVisita: null,
      // Paso 2: `lectura` guarda las coordenadas leídas para reevaluar la geocerca si cambia la tienda.
      gps: { modo: MODO_GPS.INICIAL, lectura: null },
      // Selfie del Plan B (RN-01). Vive aparte del registro para no perderla si se reintenta el GPS.
      selfie: { dataUrl: null, info: null },   // info = { anchoPx, altoPx, pesoKb } (RN-06)
      partidas: [],         // [{ sku, cantidad }]
      metodoPago: Reglas.METODOS_PAGO.CONTADO,
      anaquel: {
        estadoExhibidor: '',          // vacío a propósito: la persona debe elegirlo (RN-05)
        comentarios: '',
        requiereMantenimiento: false,
        evidenciaFotoBase64: null,
        fotoInfo: null       // { anchoPx, altoPx, pesoKb } de la foto optimizada (RN-06)
      }
    };
  }

  // ---------------------------------------------------------------------------
  // Progreso de pasos
  // ---------------------------------------------------------------------------

  const PASOS = [
    { clave: 'tienda',   titulo: 'Tienda' },
    { clave: 'gps',      titulo: 'Ubicación' },
    { clave: 'pedido',   titulo: 'Pedido' },
    { clave: 'anaquel',  titulo: 'Exhibidor' },
    { clave: 'resumen',  titulo: 'Resumen' }
  ];

  // Reglas que revisa cada paso antes de dejar pasar al siguiente (los errores salen de Reglas.validarVisita).
  const REGLAS_POR_PASO = {
    gps: [Reglas.RN.EVIDENCIA, Reglas.RN.GEOCERCA],
    pedido: [Reglas.RN.PRECIO, Reglas.RN.CREDITO],
    anaquel: [Reglas.RN.ANAQUEL, Reglas.RN.IMAGEN]
  };

  // Lo que se le dice a la persona mientras el botón Continuar está bloqueado y no hay un error más específico.
  const PISTAS_POR_PASO = {
    tienda: 'Elige una tienda para continuar.',
    gps: 'Confirma que estás en la tienda para continuar.',
    anaquel: 'Elige cómo está el exhibidor para continuar.'
  };
  const PISTA_PEDIDO_OPCIONAL = 'El pedido es opcional: puedes continuar sin agregar productos.';

  /** Errores de validarVisita que pertenecen al paso indicado. */
  function erroresDelPaso(clave) {
    const reglas = REGLAS_POR_PASO[clave] || [];
    if (!ultimaValidacion) { return []; }
    return ultimaValidacion.errores.filter(function (error) {
      return reglas.indexOf(error.regla) !== -1;
    });
  }

  /**
   * ¿Se puede salir de este paso hacia el siguiente?
   * DEFENSA: es la regla que impide avanzar con datos a medias; usa las mismas validaciones
   * (self.Reglas) que el cierre de la visita, solo filtradas por paso.
   */
  function pasoCompleto(clave) {
    if (clave === 'tienda') { return Boolean(estado.tiendaSeleccionada); }
    if (clave === 'gps') { return Boolean(estado.registroVisita) && erroresDelPaso(clave).length === 0; }
    if (clave === 'pedido') { return erroresDelPaso(clave).length === 0; } // el pedido es opcional
    if (clave === 'anaquel') { return Boolean(estado.anaquel.estadoExhibidor) && erroresDelPaso(clave).length === 0; }
    return Boolean(ultimaValidacion && ultimaValidacion.valida);
  }

  /** Texto de ayuda bajo los botones: dice qué falta, o nada si ya se puede continuar. */
  function textoPista(clave) {
    if (clave === 'pedido' && pasoCompleto(clave) && estado.partidas.length === 0) { return PISTA_PEDIDO_OPCIONAL; }
    if (pasoCompleto(clave)) { return ''; }
    const errores = erroresDelPaso(clave);
    if (clave !== 'gps' || estado.registroVisita) {
      if (errores.length > 0) { return errores[0].mensaje; }
    }
    return PISTAS_POR_PASO[clave] || '';
  }

  /** Muestra u oculta Regresar / Continuar y bloquea Continuar hasta completar el paso. */
  function pintarNavegacion() {
    const clave = PASOS[estado.pasoActual].clave;
    const esUltimo = estado.pasoActual === PASOS.length - 1;
    $('#vis-btn-regresar').hidden = estado.pasoActual === 0;
    $('#vis-btn-continuar').hidden = esUltimo;
    $('#vis-btn-continuar').disabled = !pasoCompleto(clave);
    $('#vis-pista').textContent = esUltimo ? '' : textoPista(clave);
  }

  /** Barra de progreso + puntos numerados (✓ en los pasos ya completados). */
  function pintarProgreso() {
    const actual = estado.pasoActual;
    const porcentaje = Math.round(((actual + 1) / PASOS.length) * 100);
    $('#vis-progreso-texto').textContent = 'Paso ' + (actual + 1) + ' de ' + PASOS.length + ' · ' + PASOS[actual].titulo;
    $('#vis-progreso-barra').style.width = porcentaje + '%';
    $('#vis-progreso-barra').parentNode.setAttribute('aria-valuenow', String(porcentaje));
    $('#vis-progreso').innerHTML = PASOS.map(function (paso, indice) {
      const terminado = indice < actual && pasoCompleto(paso.clave);
      const clase = 'punto-paso' + (terminado ? ' paso-ok' : '') + (indice === actual ? ' paso-actual' : '');
      const contenido = terminado ? Iconos.html('marca', { tamano: 14 }) : String(indice + 1);
      return '<li class="' + clase + '">' + contenido + '</li>';
    }).join('');
    pintarNavegacion();
  }

  /** Muestra SOLO la pantalla del paso indicado; los demás pasos conservan lo que se capturó. */
  function irAPaso(indice) {
    const claveAnterior = PASOS[estado.pasoActual].clave;
    if ((claveAnterior === 'anaquel' || claveAnterior === 'gps') && indice !== estado.pasoActual) {
      // DEFENSA (hardware ético): la cámara (foto del exhibidor o selfie) no se queda encendida al cambiar de pantalla.
      cerrarPanelCamara();
      raiz.PrePermiso.ocultar($('#vis-foto-prepermiso'));
      raiz.PrePermiso.ocultar($('#vis-selfie-prepermiso'));
    }
    estado.pasoActual = indice;
    const claveNueva = PASOS[indice].clave;
    PASOS.forEach(function (paso) {
      $('#vis-paso-' + paso.clave).hidden = paso.clave !== claveNueva;
    });
    if (claveNueva === 'gps') { prepararPasoGps(); }
    if (claveNueva === 'resumen') { pintarResumenFinal(); }
    pintarProgreso();
    raiz.scrollTo(0, 0);
  }

  /** Botón Continuar: solo avanza si el paso actual está completo. */
  function alContinuar() {
    if (!pasoCompleto(PASOS[estado.pasoActual].clave)) { return; }
    irAPaso(estado.pasoActual + 1);
  }

  // ---------------------------------------------------------------------------
  // Paso 1 · Tienda
  // ---------------------------------------------------------------------------

  /** Cuánto crédito YA le debe esa tienda a TuAntojo, excluyendo el borrador actual. */
  function creditoUsadoDe(idTienda) {
    if (!idTienda) { return 0; }
    return Number(creditoUsadoPorTienda[idTienda]) || 0;
  }

  /** Lo que todavía puede comprar a crédito: `limiteCredito − creditoUsado` (nunca menor a cero). */
  function creditoDisponibleDe(tienda) {
    if (!tienda) { return 0; }
    return Reglas.calcularCreditoDisponible(tienda, creditoUsadoDe(tienda.idTienda));
  }

  /** Texto corto para la lista: "Crédito disponible: $300 de $1,500". */
  function textoCreditoDisponible(tienda) {
    if (!tienda) { return ''; }
    const disponible = creditoDisponibleDe(tienda);
    return 'Crédito disponible: ' + Util.formatoMoneda(disponible) + ' de ' +
      Util.formatoMoneda(tienda.limiteCredito);
  }

  function pintarListaTiendas() {
    const filtro = ($('#vis-buscador').value || '').toLowerCase().trim();
    const filtradas = tiendas.filter(function (t) {
      if (!filtro) { return true; }
      const texto = (t.nombreTienda + ' ' + t.propietario + ' ' + t.idTienda + ' ' + (t.direccion || '')).toLowerCase();
      return texto.indexOf(filtro) !== -1;
    });

    if (filtradas.length === 0) {
      $('#vis-lista-tiendas').innerHTML = '<li class="alerta alerta-info">Sin coincidencias en el catálogo guardado.</li>';
      return;
    }
    $('#vis-lista-tiendas').innerHTML = filtradas.slice(0, 12).map(function (t) {
      const inactiva = !t.activo;
      const seleccion = estado.tiendaSeleccionada && estado.tiendaSeleccionada.idTienda === t.idTienda;
      return '<li><button type="button" class="opcion-tienda' +
        (inactiva ? ' opcion-inactiva' : '') + (seleccion ? ' opcion-activa' : '') +
        '" data-tienda="' + UI.escaparHtml(t.idTienda) + '" ' +
        (inactiva ? 'disabled aria-disabled="true"' : '') + '>' +
        '<strong>' + UI.escaparHtml(t.nombreTienda) + '</strong>' +
        '<small>' + UI.escaparHtml(t.idTienda) + ' · ' + UI.escaparHtml(t.propietario || '') +
        (inactiva ? ' · <em>No disponible</em>' : '') + '</small>' +
        '<small>' + UI.escaparHtml(textoCreditoDisponible(t)) + '</small>' +
        '</button></li>';
    }).join('');
  }

  function alElegirTienda(evento) {
    const boton = evento.target.closest('button[data-tienda]');
    if (!boton || boton.disabled) { return; }
    const idTienda = boton.getAttribute('data-tienda');
    const tienda = tiendas.filter(function (t) { return t.idTienda === idTienda; })[0];
    if (!tienda) { return; }
    estado.tiendaSeleccionada = tienda;
    $('#vis-salida').textContent = '';
    $('#vis-tienda-detalle').hidden = false;
    $('#vis-tienda-detalle').innerHTML =
      '<strong>' + UI.escaparHtml(tienda.nombreTienda) + '</strong><br>' +
      UI.escaparHtml(tienda.direccion || '') + '<br>' +
      UI.escaparHtml(textoCreditoDisponible(tienda));
    pintarListaTiendas();
    alCambiarTienda();
    pintarAvisoCredito();
    revalidarYPintarResumen();
  }

  // ---------------------------------------------------------------------------
  // Paso 2 · Evidencia de presencia (Integrante 3): pre-permiso → GPS → resultado o Plan B
  // ---------------------------------------------------------------------------

  /** Muestra un mensaje de estado del GPS (buscando, mejorando precisión o falta elegir tienda). */
  function mostrarMensajeGps(nombreIcono, texto, girando) {
    const mensaje = $('#vis-gps-estado');
    mensaje.innerHTML = Iconos.html(nombreIcono, { clase: girando ? 'icono-girando' : '' }) + ' ' + UI.escaparHtml(texto);
    mensaje.hidden = false;
  }

  function ocultarMensajeGps() {
    $('#vis-gps-estado').hidden = true;
  }

  /** Muestra u oculta cada bloque del paso 2 según el modo actual. */
  function pintarPasoGps() {
    const modo = estado.gps.modo;
    const registro = estado.registroVisita;
    const fueraRango = Boolean(registro) && registro.validacionGeocerca === Reglas.VALIDACION_GEOCERCA.FUERA_RANGO;
    $('#vis-fuera-rango').hidden = !fueraRango;
    $('#vis-plan-b').hidden = modo !== MODO_GPS.PLAN_B;
    $('#vis-btn-gps-reintentar').hidden = modo !== MODO_GPS.RESULTADO && modo !== MODO_GPS.PLAN_B;
    if (modo !== MODO_GPS.BUSCANDO) { ocultarMensajeGps(); }
    pintarResumenGps();
    pintarEstadoSelfie();
  }

  /** Paso 2 sin lectura todavía: pide tienda o muestra la tarjeta de pre-permiso. */
  function prepararPasoGps() {
    if (!contenedor || estado.gps.modo !== MODO_GPS.INICIAL) { return; }
    if (!estado.tiendaSeleccionada) {
      raiz.PrePermiso.ocultar($('#vis-gps-prepermiso'));
      mostrarMensajeGps('info', 'Primero elige la tienda en el paso 1.', false);
      return;
    }
    ocultarMensajeGps();
    if (!raiz.Geo.disponible()) {
      entrarEnPlanB(JUSTIFICACION_SIN_GPS);
      return;
    }
    raiz.PrePermiso.mostrar($('#vis-gps-prepermiso'), {
      sensor: raiz.PrePermiso.SENSOR_GPS,
      alPermitir: leerGps,
      alRechazar: alRechazarGps
    });
  }

  /**
   * "Permitir" en la tarjeta de pre-permiso del GPS. Esta función se ejecuta DENTRO del clic.
   * DEFENSA RN-02: primero una lectura; si la precisión es peor que PRECISION_MAX_M se intenta
   * mejorar con watchPosition hasta GPS_TIMEOUT_MS; si sigue peor, queda como `manual` + Plan B.
   */
  function leerGps() {
    estado.gps.modo = MODO_GPS.BUSCANDO;
    pintarPasoGps();
    mostrarMensajeGps('cargando', 'Buscando tu ubicación…', true);
    raiz.Geo.solicitar()
      .then(mejorarLecturaSiHaceFalta)
      .then(alObtenerLectura)
      .catch(alFallarGps);
  }

  function mejorarLecturaSiHaceFalta(lectura) {
    if (lectura.precisionMetros <= CONFIG.PRECISION_MAX_M) { return lectura; }
    mostrarMensajeGps('cargando', 'Afinando tu ubicación, espera unos segundos…', true);
    return raiz.Geo.mejorarPrecision(CONFIG.PRECISION_MAX_M, CONFIG.GPS_TIMEOUT_MS)
      .then(function (mejorLectura) {
        return mejorLectura.precisionMetros < lectura.precisionMetros ? mejorLectura : lectura;
      })
      .catch(function () { return lectura; }); // si no mejora, nos quedamos con la primera lectura
  }

  function alObtenerLectura(lectura) {
    if (!contenedor) { return; } // la persona salió de la vista mientras se leía el GPS
    estado.gps.lectura = {
      lat: lectura.lat,
      lng: lectura.lng,
      precisionMetros: Math.round(lectura.precisionMetros)
    };
    aplicarLectura();
  }

  function alFallarGps(error) {
    if (!contenedor || error.codigo === raiz.Geo.ERRORES.CANCELADO) { return; }
    console.warn('[GEO] No se obtuvo la ubicación:', error.codigo, error.message);
    entrarEnPlanB(JUSTIFICACION_POR_ERROR[error.codigo] || JUSTIFICACION_POR_ERROR.NO_DISPONIBLE);
  }

  /** "Ahora no" en la tarjeta de pre-permiso: el sensor NO se enciende y se pasa al Plan B. */
  function alRechazarGps() {
    entrarEnPlanB(JUSTIFICACION_RECHAZO);
  }

  /**
   * Evalúa la lectura guardada contra la tienda actual (RN-02) y arma el registro de visita.
   * DEFENSA: la evaluación usa Reglas.evaluarGeocerca, la MISMA función que usa el backend.
   */
  function aplicarLectura() {
    const tienda = estado.tiendaSeleccionada;
    const coordenadas = estado.gps.lectura;
    const evaluacion = Reglas.evaluarGeocerca(coordenadas, tienda);

    if (evaluacion.validacionGeocerca === Reglas.VALIDACION_GEOCERCA.MANUAL) {
      entrarEnPlanB(JUSTIFICACION_PRECISION); // precisión > 50 m: se guardan las coordenadas y se exige Plan B
      return;
    }
    estado.registroVisita = {
      idVisita: null,
      idTienda: tienda.idTienda,
      coordenadas: coordenadas,
      distanciaMetros: evaluacion.distanciaMetros,
      validacionGeocerca: evaluacion.validacionGeocerca,
      motivoFueraRango: ($('#vis-motivo').value || '').trim() || null,
      planB: null
    };
    estado.gps.modo = MODO_GPS.RESULTADO;
    pintarPasoGps();
    revalidarYPintarResumen();
  }

  /** Sin GPS confiable: validación manual + Plan B con la justificación indicada (RN-01). */
  function entrarEnPlanB(justificacion) {
    if (!contenedor || !estado.tiendaSeleccionada) { return; }
    raiz.PrePermiso.ocultar($('#vis-gps-prepermiso'));
    estado.gps.modo = MODO_GPS.PLAN_B;
    estado.registroVisita = {
      idVisita: null,
      idTienda: estado.tiendaSeleccionada.idTienda,
      coordenadas: estado.gps.lectura, // imprecisas si las hubo; null si no hubo lectura
      distanciaMetros: null,
      validacionGeocerca: Reglas.VALIDACION_GEOCERCA.MANUAL,
      motivoFueraRango: null,
      planB: { justificacion: justificacion, selfieBase64: estado.selfie.dataUrl }
    };
    $('#vis-plan-justificacion').value = justificacion;
    pintarPasoGps();
    revalidarYPintarResumen();
  }

  /** Botón "Intentar de nuevo": vuelve a la tarjeta de pre-permiso. */
  function reiniciarPasoGps() {
    raiz.Geo.detener();
    cerrarPanelCamara();
    raiz.PrePermiso.ocultar($('#vis-selfie-prepermiso'));
    estado.registroVisita = null;
    estado.gps = { modo: MODO_GPS.INICIAL, lectura: null };
    pintarPasoGps();
    prepararPasoGps();
    revalidarYPintarResumen();
  }

  /**
   * Al elegir otra tienda: si ya había coordenadas se reevalúa la geocerca contra la tienda nueva
   * (no hace falta volver a pedir el GPS); si había Plan B se ajusta la tienda del registro.
   */
  function alCambiarTienda() {
    if (estado.gps.modo === MODO_GPS.BUSCANDO) { return; }
    if (estado.gps.lectura) {
      aplicarLectura();
      return;
    }
    if (estado.registroVisita) {
      estado.registroVisita.idTienda = estado.tiendaSeleccionada.idTienda;
      pintarPasoGps();
      revalidarYPintarResumen();
      return;
    }
    prepararPasoGps();
    revalidarYPintarResumen();
  }

  /** Datos del paso 2 para que el preventista vea qué se guardará. */
  function pintarResumenGps() {
    const resumen = $('#vis-resumen-gps');
    const registro = estado.registroVisita;
    // Con Plan B no hay nada que resumir: la selfie ya está a la vista.
    if (!registro || registro.planB) {
      resumen.hidden = true;
      resumen.innerHTML = '';
      return;
    }
    const textoUbicacion = UI.etiqueta('ubicacion', registro.validacionGeocerca);
    const partes = ['<dt>Ubicación</dt><dd><span class="chip ' + CLASES_GEOCERCA[registro.validacionGeocerca] + '">' +
      UI.escaparHtml(textoUbicacion) + '</span></dd>'];
    if (registro.distanciaMetros !== null && registro.distanciaMetros !== undefined) {
      partes.push('<dt>Distancia a la tienda</dt><dd>' + registro.distanciaMetros + ' metros</dd>');
    }
    if (registro.motivoFueraRango) {
      partes.push('<dt>Motivo</dt><dd>' + UI.escaparHtml(registro.motivoFueraRango) + '</dd>');
    }
    resumen.hidden = false;
    resumen.innerHTML = partes.join('');
  }

  // ---------------------------------------------------------------------------
  // Paso 2 (Plan B) · Selfie en la tienda: pre-permiso → cámara frontal → selfie optimizada (RN-01, RN-06)
  // ---------------------------------------------------------------------------

  function pintarEstadoSelfie() {
    const selfie = estado.selfie;
    const figura = $('#vis-selfie-figura');
    const etiqueta = $('#vis-selfie-estado');
    figura.hidden = !selfie.dataUrl;
    if (selfie.dataUrl && selfie.info) {
      $('#vis-selfie-imagen').src = selfie.dataUrl;
      etiqueta.innerHTML = Iconos.html('correcto') + ' Selfie lista (' + selfie.info.pesoKb + ' KB).';
    } else {
      etiqueta.innerHTML = Iconos.html('aviso') + ' Falta la selfie: que se vea tu cara y parte de la fachada.';
    }
  }

  /** Botón "Tomar selfie": solo muestra la tarjeta de pre-permiso; la cámara sigue apagada. */
  function pedirPermisoSelfie() {
    cerrarPanelCamara();
    if (!raiz.Camara.disponible()) {
      UI.toast('No se puede abrir la cámara aquí. Usa "Elegir de mis fotos".', 'aviso', 6000);
      return;
    }
    raiz.PrePermiso.mostrar($('#vis-selfie-prepermiso'), {
      sensor: raiz.PrePermiso.SENSOR_SELFIE,
      alPermitir: abrirCamaraSelfie,
      alRechazar: pintarEstadoSelfie
    });
  }

  /** "Permitir" en la tarjeta de pre-permiso de la selfie. Se ejecuta DENTRO del clic. */
  function abrirCamaraSelfie() {
    raiz.Camara.iniciar($('#vis-selfie-video'), raiz.Camara.MODO_FRONTAL)
      .then(function () {
        if (!contenedor) { raiz.Camara.detener(); return; }
        $('#vis-selfie-camara').hidden = false;
        // DEFENSA: con el visor abierto se oculta la fila externa para que "Tomar selfie"
        // no esté dos veces en pantalla y el segundo botón no vuelva a pedir permiso.
        $('#vis-selfie-acciones').hidden = true;
      })
      .catch(alFallarCamara);
  }

  function capturarSelfie() {
    raiz.Camara.capturar()
      .then(guardarSelfie)
      .then(cerrarPanelCamara)
      .catch(function (error) {
        console.error('[CAMARA] No se pudo tomar la selfie:', error.message);
        UI.toast('No se pudo tomar la selfie. Intenta de nuevo.', 'error');
      });
  }

  /** Respaldo: archivo de la app de cámara del sistema; pasa por el mismo canvas de RN-06. */
  function alElegirArchivoSelfie(evento) {
    const archivo = evento.target.files && evento.target.files[0];
    if (!archivo) { return; }
    raiz.Camara.procesarArchivo(archivo)
      .then(guardarSelfie)
      .catch(function (error) {
        console.error('[CAMARA] No se pudo leer la selfie:', error.message);
        UI.toast('No se pudo usar esa foto. Elige otra.', 'error');
      });
    evento.target.value = ''; // permite elegir de nuevo el mismo archivo
  }

  /** Guarda la selfie en el estado y en el Plan B del registro (si ya existe). */
  function guardarSelfie(foto) {
    if (!contenedor) { return; }
    estado.selfie = { dataUrl: foto.dataUrl, info: { anchoPx: foto.anchoPx, altoPx: foto.altoPx, pesoKb: foto.pesoKb } };
    if (estado.registroVisita && estado.registroVisita.planB) {
      estado.registroVisita.planB.selfieBase64 = foto.dataUrl;
    }
    pintarEstadoSelfie();
    revalidarYPintarResumen();
  }

  function quitarSelfie() {
    cerrarPanelCamara();
    raiz.PrePermiso.ocultar($('#vis-selfie-prepermiso'));
    estado.selfie = { dataUrl: null, info: null };
    if (estado.registroVisita && estado.registroVisita.planB) {
      estado.registroVisita.planB.selfieBase64 = null;
    }
    pintarEstadoSelfie();
    revalidarYPintarResumen();
  }

  // ---------------------------------------------------------------------------
  // Paso 3 · Pedido (RN-03, RN-04, mínimo de compra, stock)
  // ---------------------------------------------------------------------------

  /** Cantidad pedida de un producto (0 si todavía no está en el pedido). */
  function cantidadDe(sku) {
    const partida = estado.partidas.filter(function (p) { return p.sku === sku; })[0];
    return partida ? partida.cantidad : 0;
  }

  /** Una fila del catálogo: imagen, datos del producto y los controles - cantidad +. */
  function htmlProducto(producto) {
    const sku = UI.escaparHtml(producto.sku);
    const nombre = UI.escaparHtml(producto.nombre);
    return '<li class="producto-opcion" data-producto="' + sku + '">' +
      '<img class="producto-imagen" src="' + UI.escaparHtml(producto.imagenUrl || './img/placeholder-producto.svg') +
        '" alt="" width="56" height="56" loading="lazy">' +
      '<div class="producto-info"><strong>' + nombre + '</strong>' +
        '<small>' + UI.escaparHtml(producto.categoria || '') + '</small>' +
        '<small>Pieza: ' + Util.formatoMoneda(producto.precioUnitario) + ' · Mayoreo: ' +
          Util.formatoMoneda(producto.precioMayoreo) + ' (desde ' + producto.minimoMayoreo + ' piezas) · Quedan: ' +
          producto.stockDisponible + '</small>' +
        '<small class="producto-detalle" data-celda="detalle"></small></div>' +
      '<div class="selector-cantidad">' +
        '<button type="button" class="boton-cantidad" data-menos="' + sku + '" aria-label="Quitar una pieza de ' + nombre + '">−</button>' +
        '<input class="campo campo-cantidad" type="number" min="0" step="1" inputmode="numeric" value="0" data-cantidad="' +
          sku + '" aria-label="Piezas de ' + nombre + '">' +
        '<button type="button" class="boton-cantidad" data-mas="' + sku + '" aria-label="Agregar una pieza de ' + nombre + '">+</button>' +
      '</div></li>';
  }

  function pintarListaProductos() {
    const filtro = ($('#vis-buscador-producto').value || '').toLowerCase().trim();
    const filtrados = productos.filter(function (p) {
      if (!filtro) { return true; }
      return (p.nombre + ' ' + p.sku + ' ' + (p.categoria || '')).toLowerCase().indexOf(filtro) !== -1;
    });

    if (filtrados.length === 0) {
      $('#vis-lista-productos').innerHTML = '<li class="alerta alerta-info">No hay productos con ese nombre.</li>';
      return;
    }
    $('#vis-lista-productos').innerHTML = filtrados.map(htmlProducto).join('');
    actualizarFilasProductos();
  }

  /**
   * Sincroniza cada fila con el pedido: cantidad visible, botones - y + habilitados o no, precio aplicado
   * (RN-03: se muestra como texto, nunca como campo editable) y total.
   * DEFENSA: NO se vuelve a dibujar la lista al teclear una cantidad: si se reemplazara el <input> en cada
   * tecla perdería el foco y "24" quedaría en "2". Por eso solo se actualizan textos y botones, y el valor
   * del campo únicamente cuando la persona no lo está editando.
   */
  function actualizarFilasProductos() {
    const pedidoCalc = calcularPedidoActual();
    const partidaPorSku = {};
    pedidoCalc.items.forEach(function (partida) { partidaPorSku[partida.sku] = partida; });

    $$('#vis-lista-productos li[data-producto]').forEach(function (fila) {
      const sku = fila.getAttribute('data-producto');
      const cantidad = cantidadDe(sku);
      const producto = productosPorSku[sku] || {};
      const campo = fila.querySelector('input[data-cantidad]');
      if (document.activeElement !== campo) { campo.value = String(cantidad); }
      fila.classList.toggle('producto-seleccionado', cantidad > 0);
      fila.querySelector('[data-menos]').disabled = cantidad === 0;
      fila.querySelector('[data-mas]').disabled = cantidad >= Number(producto.stockDisponible);
      fila.querySelector('[data-celda="detalle"]').textContent = textoDetallePartida(partidaPorSku[sku]);
    });
    $('#vis-total').textContent = Util.formatoMoneda(pedidoCalc.totalPedido);
  }

  /** "Precio aplicado: $4.50 (Mayoreo) · Importe: $108.00", o vacío si el producto no está en el pedido. */
  function textoDetallePartida(partida) {
    if (!partida) { return ''; }
    return 'Precio aplicado: ' + Util.formatoMoneda(partida.precioAplicado) + ' (' +
      (ETIQUETAS_TIPO_PRECIO[partida.tipoPrecio] || partida.tipoPrecio) + ') · Importe: ' +
      Util.formatoMoneda(partida.subtotal);
  }

  /**
   * Fija la cantidad de un producto. Con 0 el producto se quita del pedido; la primera vez que
   * pasa de 0 a más se avisa con un mensaje de confirmación.
   */
  function fijarCantidad(sku, cantidad) {
    const anterior = cantidadDe(sku);
    const partida = estado.partidas.filter(function (p) { return p.sku === sku; })[0];
    if (cantidad <= 0) {
      estado.partidas = estado.partidas.filter(function (p) { return p.sku !== sku; });
    } else if (partida) {
      partida.cantidad = cantidad;
    } else {
      estado.partidas.push({ sku: sku, cantidad: cantidad });
    }
    if (anterior === 0 && cantidad > 0) {
      const producto = productosPorSku[sku] || {};
      UI.toast((producto.nombre || sku) + ' se agregó al pedido.', 'ok');
    }
    actualizarFilasProductos();
    pintarAvisoCredito();
    revalidarYPintarResumen();
  }

  /** Clic en - o + (un solo manejador para toda la lista). */
  function alPulsarCantidad(evento) {
    const botonMas = evento.target.closest('button[data-mas]');
    const botonMenos = evento.target.closest('button[data-menos]');
    if (botonMas) {
      const sku = botonMas.getAttribute('data-mas');
      fijarCantidad(sku, cantidadDe(sku) + 1);
    } else if (botonMenos) {
      const sku = botonMenos.getAttribute('data-menos');
      fijarCantidad(sku, cantidadDe(sku) - 1);
    }
  }

  /**
   * Mientras la persona TECLEA la cantidad (evento `input`). Un campo vacío o con 0 se ignora aquí:
   * puede estar borrando para escribir otro número; se resuelve al terminar (`change`).
   */
  function alEscribirCantidad(campo) {
    const cantidad = Number(campo.value);
    if (campo.value === '' || !Number.isInteger(cantidad) || cantidad <= 0) { return; }
    fijarCantidad(campo.getAttribute('data-cantidad'), cantidad);
  }

  /** Cuando termina de editar: 0 quita el producto; un valor vacío o inválido regresa a la cantidad guardada. */
  function alConfirmarCantidad(campo) {
    const sku = campo.getAttribute('data-cantidad');
    const cantidad = Number(campo.value);
    if (campo.value !== '' && Number.isInteger(cantidad) && cantidad >= 0) {
      fijarCantidad(sku, cantidad);
    }
    campo.value = String(cantidadDe(sku));
  }

  function calcularPedidoActual() {
    const pedidoBruto = { items: estado.partidas.map(function (p) { return { sku: p.sku, cantidad: p.cantidad }; }) };
    return Reglas.calcularPedido(pedidoBruto, productosPorSku);
  }

  /**
   * RN-04 en vivo: si con el total actual no entra en el crédito, la opción se deshabilita y se explica.
   * DEFENSA: si el preventista YA había elegido crédito, NO se cambia solo a contado (cerraría como
   * contado una venta pactada a crédito sin que nadie lo decidiera). Se queda en crédito y
   * validarVisita marca RN-04, así el cierre queda bloqueado hasta que él cambie a contado o reduzca
   * partidas, como pide el enunciado.
   */
  function pintarAvisoCredito() {
    const tienda = estado.tiendaSeleccionada;
    const radioCredito = contenedor.querySelector('input[name="vis-metodo"][value="credito"]');
    const aviso = $('#vis-credito-aviso');
    if (!tienda || estado.partidas.length === 0) {
      radioCredito.disabled = !tienda;
      aviso.hidden = true;
      return;
    }
    const pedidoCalc = calcularPedidoActual();
    const resultado = Reglas.validarCredito({ metodoPago: Reglas.METODOS_PAGO.CREDITO,
      totalPedido: pedidoCalc.totalPedido }, tienda, creditoUsadoDe(tienda.idTienda));
    if (resultado.valida) {
      radioCredito.disabled = false;
      aviso.hidden = true;
      return;
    }
    radioCredito.disabled = true;
    aviso.hidden = false;
    aviso.textContent = resultado.errores[0].mensaje;
  }

  // ---------------------------------------------------------------------------
  // Paso 4 · Anaquel (Integrante 3): pre-permiso → cámara → foto optimizada (RN-05, RN-06)
  // ---------------------------------------------------------------------------

  function pintarEstadoFoto() {
    const anaquel = estado.anaquel;
    const etiqueta = $('#vis-foto-estado');
    const exige = Reglas.ESTADOS_QUE_EXIGEN_FOTO.indexOf(anaquel.estadoExhibidor) !== -1;
    if (anaquel.evidenciaFotoBase64 && anaquel.fotoInfo) {
      etiqueta.innerHTML = Iconos.html('correcto') + ' Foto lista.';
    } else if (exige) {
      etiqueta.innerHTML = Iconos.html('aviso') + ' Con este estado hay que tomar una foto.';
    } else {
      etiqueta.textContent = 'La foto es opcional.';
    }
    pintarVistaPreviaFoto();
  }

  function pintarVistaPreviaFoto() {
    const figura = $('#vis-foto-figura');
    figura.hidden = !estado.anaquel.evidenciaFotoBase64;
    if (estado.anaquel.evidenciaFotoBase64) {
      $('#vis-foto-imagen').src = estado.anaquel.evidenciaFotoBase64;
    }
  }

  /** Botón "Tomar foto": solo muestra la tarjeta de pre-permiso; la cámara sigue apagada. */
  function pedirPermisoCamara() {
    cerrarPanelCamara();
    if (!raiz.Camara.disponible()) {
      UI.toast('No se puede abrir la cámara aquí. Usa "Elegir de mis fotos".', 'aviso', 6000);
      return;
    }
    raiz.PrePermiso.mostrar($('#vis-foto-prepermiso'), {
      sensor: raiz.PrePermiso.SENSOR_CAMARA,
      alPermitir: abrirCamara,
      alRechazar: alRechazarCamara
    });
  }

  /** "Permitir" en la tarjeta de pre-permiso de la cámara. Se ejecuta DENTRO del clic. */
  function abrirCamara() {
    raiz.Camara.iniciar($('#vis-video'), raiz.Camara.MODO_TRASERA)
      .then(function () {
        if (!contenedor) { raiz.Camara.detener(); return; }
        $('#vis-camara').hidden = false;
      })
      .catch(alFallarCamara);
  }

  function alFallarCamara(error) {
    if (!contenedor) { return; }
    console.warn('[CAMARA] No se pudo encender:', error.codigo, error.message);
    UI.toast('No se pudo abrir la cámara. Puedes elegir una de tus fotos.', 'aviso', 6000);
  }

  /** "Ahora no" en la cámara: no pasa nada hasta que la persona decida tomar o elegir una foto. */
  function alRechazarCamara() {
    pintarEstadoFoto();
  }

  function alternarCamara() {
    raiz.Camara.alternar().catch(alFallarCamara);
  }

  /** Apaga la cámara y esconde el visor. Se usa al capturar, al cerrar, al quitar foto y al salir. */
  function cerrarPanelCamara() {
    raiz.Camara.detener();
    if (contenedor) {
      $('#vis-camara').hidden = true;
      $('#vis-selfie-camara').hidden = true;
      // Al cerrar el visor vuelven a aparecer "Tomar selfie" / "Elegir de mis fotos" / "Quitar selfie".
      $('#vis-selfie-acciones').hidden = false;
    }
  }

  function capturarFoto() {
    raiz.Camara.capturar()
      .then(guardarFoto)
      .then(cerrarPanelCamara)
      .catch(function (error) {
        console.error('[CAMARA] No se pudo tomar la foto:', error.message);
        UI.toast('No se pudo tomar la foto. Intenta de nuevo.', 'error');
      });
  }

  /** Respaldo: archivo de la app de cámara del sistema; pasa por el mismo canvas de RN-06. */
  function alElegirArchivo(evento) {
    const archivo = evento.target.files && evento.target.files[0];
    if (!archivo) { return; }
    raiz.Camara.procesarArchivo(archivo)
      .then(guardarFoto)
      .catch(function (error) {
        console.error('[CAMARA] No se pudo leer la foto:', error.message);
        UI.toast('No se pudo usar esa foto. Elige otra.', 'error');
      });
    evento.target.value = ''; // permite elegir de nuevo el mismo archivo
  }

  function guardarFoto(foto) {
    if (!contenedor) { return; }
    estado.anaquel.evidenciaFotoBase64 = foto.dataUrl;
    estado.anaquel.fotoInfo = { anchoPx: foto.anchoPx, altoPx: foto.altoPx, pesoKb: foto.pesoKb };
    pintarEstadoFoto();
    revalidarYPintarResumen();
  }

  function quitarFoto() {
    cerrarPanelCamara();
    raiz.PrePermiso.ocultar($('#vis-foto-prepermiso'));
    estado.anaquel.evidenciaFotoBase64 = null;
    estado.anaquel.fotoInfo = null;
    pintarEstadoFoto();
    revalidarYPintarResumen();
  }

  /** La cámara se apaga sola al pasar a segundo plano (camera-helper); aquí se esconde el visor. */
  function alCambiarVisibilidad() {
    if (document.visibilityState === 'hidden' && contenedor) { cerrarPanelCamara(); }
  }

  // ---------------------------------------------------------------------------
  // Paso 5 · Resumen con checklist RN-01..RN-06
  // ---------------------------------------------------------------------------

  let ultimaValidacion = null;

  function construirVisitaBorrador() {
    const tienda = estado.tiendaSeleccionada;
    const pedidoCalc = calcularPedidoActual();
    const anaquel = estado.anaquel;
    const ahora = new Date().toISOString();
    const idVisita = Util.uuid();
    const registro = estado.registroVisita
      ? Object.assign({}, estado.registroVisita, { idVisita: idVisita })
      : null;

    return {
      idVisita: idVisita,
      idTienda: tienda ? tienda.idTienda : null,
      nombreTienda: tienda ? tienda.nombreTienda : null,
      idPreventista: raiz.App.obtenerIdPreventista(),
      fechaCreacion: ahora,
      registroVisita: registro,
      pedido: estado.partidas.length > 0 ? {
        folioLocal: generarFolio(raiz.App.obtenerIdPreventista(), ahora),
        idTienda: tienda ? tienda.idTienda : null,
        fechaCreacion: ahora,
        // Las partidas llevan precios recalculados: el backend los recalculará otra vez de todos modos.
        items: pedidoCalc.items.map(function (partida) {
          return {
            sku: partida.sku, cantidad: partida.cantidad, tipoPrecio: partida.tipoPrecio,
            precioAplicado: partida.precioAplicado, subtotal: partida.subtotal
          };
        }),
        totalPedido: pedidoCalc.totalPedido,
        metodoPago: estado.metodoPago
      } : null,
      observacionesAnaquel: {
        estadoExhibidor: anaquel.estadoExhibidor,
        comentarios: anaquel.comentarios || '',
        evidenciaFotoBase64: anaquel.evidenciaFotoBase64 || null,
        requiereMantenimiento: Boolean(anaquel.requiereMantenimiento)
      }
    };
  }

  /** Folio local: TA-<idPreventista>-<AAAAMMDD>-<secuencia> (decisión 12 del plan). */
  function generarFolio(idPreventista, fechaIso) {
    const dia = Util.diaMX(fechaIso).replace(/-/g, '');
    const secuencia = String((Date.now() % 10000)).padStart(4, '0');
    return 'TA-' + idPreventista + '-' + dia + '-' + secuencia;
  }

  /** Lista fija de las RN que el preventista ve antes de cerrar. */
  // DEFENSA: el enunciado pide ver RN-01..RN-06; internamente cada punto sigue ligado a su regla,
  // pero en pantalla se escribe con palabras sencillas.
  const CHECKLIST_BASE = [
    { regla: Reglas.RN.EVIDENCIA, descripcion: 'Confirmaste que estás en la tienda' },
    { regla: Reglas.RN.GEOCERCA, descripcion: 'La distancia a la tienda es correcta' },
    { regla: Reglas.RN.PRECIO, descripcion: 'El pedido y los precios están bien' },
    { regla: Reglas.RN.CREDITO, descripcion: 'El pedido cabe en el crédito de la tienda' },
    { regla: Reglas.RN.ANAQUEL, descripcion: 'Revisaste el exhibidor' },
    { regla: Reglas.RN.IMAGEN, descripcion: 'La foto está lista' }
  ];
  const TEXTO_SIN_FOTO_NECESARIA = 'Sin foto (no hace falta)';

  /**
   * RN-06 la garantiza camera-helper: TODA foto pasa por el canvas (800 px, JPEG 0.7) antes de llegar
   * aquí, tanto la de la cámara como la del respaldo <input type="file">. El checklist solo dice si
   * hay foto; el tamaño y el peso reales se pueden revisar en fotoInfo.
   */
  function descripcionDelItem(item) {
    if (item.regla !== Reglas.RN.IMAGEN) { return item.descripcion; }
    return estado.anaquel.evidenciaFotoBase64 ? item.descripcion : TEXTO_SIN_FOTO_NECESARIA;
  }

  function pintarChecklist(errores) {
    const porRegla = {};
    (errores || []).forEach(function (error) {
      (porRegla[error.regla] = porRegla[error.regla] || []).push(error.mensaje);
    });
    $('#vis-checklist').innerHTML = CHECKLIST_BASE.map(function (item) {
      const problemas = porRegla[item.regla] || [];
      const ok = problemas.length === 0;
      return '<li class="' + (ok ? 'paso-ok' : 'paso-error') + '">' +
        Iconos.html(ok ? 'marca' : 'cerrar', { tamano: 16 }) + ' ' +
        UI.escaparHtml(descripcionDelItem(item)) +
        (ok ? '' : '<ul>' + problemas.map(function (m) {
          return '<li>' + UI.escaparHtml(m) + '</li>';
        }).join('') + '</ul>') +
        '</li>';
    }).join('');
  }

  /** Una fila "dato: valor" del ticket; el valor ya viene con el texto escapado. */
  function filaTicket(titulo, valorHtml) {
    return '<dt>' + titulo + '</dt><dd>' + valorHtml + '</dd>';
  }

  function textoUbicacionResumen(registro) {
    const conSelfie = Boolean(registro.planB && registro.planB.selfieBase64);
    const partes = [UI.etiquetaUbicacion(registro.validacionGeocerca, conSelfie)];
    if (registro.distanciaMetros !== null && registro.distanciaMetros !== undefined) {
      partes.push('a ' + registro.distanciaMetros + ' m de la tienda');
    }
    if (registro.motivoFueraRango) { partes.push('motivo: ' + registro.motivoFueraRango); }
    return UI.escaparHtml(partes.join(' · '));
  }

  function textoExhibidorResumen(anaquel) {
    const partes = [UI.etiqueta('exhibidor', anaquel.estadoExhibidor)];
    if (anaquel.requiereMantenimiento) { partes.push('necesita arreglo'); }
    partes.push(anaquel.evidenciaFotoBase64 ? 'con foto' : 'sin foto');
    if (anaquel.comentarios) { partes.push('comentario: ' + anaquel.comentarios); }
    return UI.escaparHtml(partes.join(' · '));
  }

  /** Una fila de la tabla de productos del ticket: cantidad, nombre e importe. */
  function filaProductoTicket(partida) {
    const producto = productosPorSku[partida.sku] || {};
    return '<tr><td class="numero">' + partida.cantidad + '</td>' +
      '<td>' + UI.escaparHtml(producto.nombre || partida.sku) + '</td>' +
      '<td class="numero">' + UI.escaparHtml(Util.formatoMoneda(partida.subtotal)) + '</td></tr>';
  }

  /** Tabla de productos del ticket, o un aviso cuando la visita se cierra sin venta. */
  function htmlProductosTicket(pedidoCalc) {
    if (pedidoCalc.items.length === 0) {
      return '<p class="ticket-sin-pedido">Visita sin pedido</p>';
    }
    return '<table class="ticket-tabla">' +
      '<thead><tr><th class="numero">Cant.</th><th>Producto</th><th class="numero">Importe</th></tr></thead>' +
      '<tbody>' + pedidoCalc.items.map(filaProductoTicket).join('') + '</tbody></table>';
  }

  /** Total y forma de pago al pie del ticket (solo si hay pedido). */
  function htmlTotalTicket(pedidoCalc) {
    if (pedidoCalc.items.length === 0) { return ''; }
    return '<div class="ticket-total"><span>Total</span><strong>' +
      UI.escaparHtml(Util.formatoMoneda(pedidoCalc.totalPedido)) + '</strong></div>' +
      '<p class="ticket-pago">Forma de pago: ' + UI.escaparHtml(UI.etiqueta('pago', estado.metodoPago)) + '</p>';
  }

  /**
   * Paso 5: resumen en forma de ticket para revisar lo capturado antes de confirmar.
   * Orden del ticket: tienda → datos de la visita → productos → total.
   */
  function pintarResumenFinal() {
    const tienda = estado.tiendaSeleccionada;
    const registro = estado.registroVisita;
    if (!tienda || !registro) { return; }
    const pedidoCalc = calcularPedidoActual();
    $('#vis-resumen-final').innerHTML =
      '<div class="ticket-encabezado"><strong>' + UI.escaparHtml(tienda.nombreTienda) + '</strong>' +
        '<small>' + UI.escaparHtml(tienda.direccion || '') + '</small></div>' +
      '<dl class="ticket-datos">' +
        filaTicket('Ubicación', textoUbicacionResumen(registro)) +
        filaTicket('Exhibidor', textoExhibidorResumen(estado.anaquel)) +
      '</dl>' +
      htmlProductosTicket(pedidoCalc) +
      htmlTotalTicket(pedidoCalc);
  }

  function revalidarYPintarResumen() {
    if (!contenedor) { return; }
    const tienda = estado.tiendaSeleccionada;
    if (!tienda) {
      ultimaValidacion = { valida: false, errores: [{ regla: Reglas.RN.EVIDENCIA, campo: 'idTienda',
        mensaje: 'Elige una tienda para empezar.' }] };
      pintarChecklist(ultimaValidacion.errores);
      $('#vis-btn-cerrar').disabled = true;
      pintarProgreso();
      return;
    }
    const visita = construirVisitaBorrador();
    ultimaValidacion = Reglas.validarVisita(visita, tienda, productosPorSku,
      { creditoUsado: creditoUsadoDe(tienda.idTienda) });
    pintarChecklist(ultimaValidacion.errores);
    $('#vis-btn-cerrar').disabled = !ultimaValidacion.valida;
    pintarProgreso();
  }

  // ---------------------------------------------------------------------------
  // Cierre de la visita (Integrante 3): POST inmediato → si falla, Outbox + Background Sync
  // ---------------------------------------------------------------------------

  /** Texto y tipo de aviso para cada resultado del cierre (SyncCliente.cerrarVisita). */
  function describirCierre(resultado) {
    const RESULTADOS = raiz.SyncCliente.RESULTADO_CIERRE;
    if (resultado.estado === RESULTADOS.SINCRONIZADA) {
      return { tipo: 'ok', icono: 'correcto', texto: 'Visita enviada.' };
    }
    if (resultado.estado === RESULTADOS.ERROR) {
      return { tipo: 'error', icono: 'error',
        texto: 'No se pudo enviar la visita: ' + resultado.mensaje + ' Revísala en Visitas.' };
    }
    return { tipo: 'aviso', icono: 'reloj',
      texto: 'No hay señal. La visita quedó guardada y se enviará sola cuando vuelva.' };
  }

  function alCerrarVisitaConResultado(visita, resultado) {
    const cierre = describirCierre(resultado);
    UI.toast(cierre.texto, cierre.tipo, 5000);
    raiz.App.refrescarPendientes();
    if (!contenedor) { return; }
    const folio = visita.pedido ? ' Folio del pedido: ' + visita.pedido.folioLocal + '.' : '';
    reiniciarAsistente(false);
    $('#vis-salida').innerHTML = Iconos.html(cierre.icono) + ' ' + UI.escaparHtml(cierre.texto + folio);
    // DEFENSA RN-04: la visita recién cerrada ya apartó crédito; recalculamos para que el disponible
    // baje de inmediato en la lista (sin esperar al próximo montaje).
    recargarCreditoUsadoPorTienda();
  }

  function cerrarVisita() {
    if (!ultimaValidacion || !ultimaValidacion.valida) {
      return;
    }
    const visita = construirVisitaBorrador();
    // Se deshabilita el botón para que un segundo toque no genere otra visita (otro idVisita).
    $('#vis-btn-cerrar').disabled = true;
    cerrarPanelCamara();
    raiz.SyncCliente.cerrarVisita(visita)
      .then(function (resultado) { alCerrarVisitaConResultado(visita, resultado); })
      .catch(function (error) {
        console.error('[VISITA] No se pudo guardar la visita:', error);
        UI.toast(error.sinEspacio
          ? 'No hay espacio en el teléfono. Borra el historial enviado en Visitas.'
          : 'No se pudo guardar la visita. Intenta de nuevo.', 'error');
        revalidarYPintarResumen();
      });
  }

  function reiniciarAsistente(limpiarSalida) {
    raiz.Geo.detener();
    cerrarPanelCamara();
    raiz.PrePermiso.ocultar($('#vis-gps-prepermiso'));
    raiz.PrePermiso.ocultar($('#vis-foto-prepermiso'));
    raiz.PrePermiso.ocultar($('#vis-selfie-prepermiso'));
    Object.assign(estado, crearEstadoVacio());
    $('#vis-buscador').value = '';
    $('#vis-buscador-producto').value = '';
    $('#vis-tienda-detalle').hidden = true;
    $('#vis-tienda-detalle').innerHTML = '';
    $('#vis-motivo').value = '';
    $('#vis-plan-justificacion').value = 'permiso_denegado';
    $('#vis-estado-exhibidor').value = '';
    $('#vis-comentarios').value = '';
    $('#vis-mantenimiento').checked = false;
    contenedor.querySelector('input[name="vis-metodo"][value="contado"]').checked = true;
    pintarListaTiendas();
    pintarListaProductos();
    pintarPasoGps();
    pintarAvisoCredito();
    pintarEstadoFoto();
    irAPaso(0);
    revalidarYPintarResumen();
    if (limpiarSalida) { $('#vis-salida').textContent = ''; }
  }

  // ---------------------------------------------------------------------------
  // Carga de catálogos (desde IndexedDB, no desde el servidor) y conexión de eventos
  // ---------------------------------------------------------------------------

  function cargarCatalogos() {
    return Promise.all([
      raiz.Catalogos.obtenerEstablecimientos(),
      raiz.Catalogos.obtenerProductos()
    ]).then(function (lista) {
      tiendas = (lista[0] || []).slice().sort(function (a, b) {
        return a.nombreTienda.localeCompare(b.nombreTienda);
      });
      productos = (lista[1] || []).slice().sort(function (a, b) {
        return a.nombre.localeCompare(b.nombre);
      });
      productosPorSku = {};
      productos.forEach(function (p) { productosPorSku[p.sku] = p; });

      pintarListaTiendas();
      pintarListaProductos();
      if (tiendas.length === 0 || productos.length === 0) {
        UI.toast('Aún no hay tiendas ni productos guardados. Abre la app una vez con internet.', 'aviso', 6000);
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Crédito acumulado por tienda (RN-04 descontado)
  // ---------------------------------------------------------------------------

  /**
   * Visitas locales a tomar en cuenta: todo lo del Outbox (pendiente/sincronizado/error).
   * DEFENSA: usamos el Outbox, no solo bitácora, porque el Outbox guarda el `pedido` completo y la
   * bitácora solo el resumen ligero. Un pedido local pendiente también "aparta" crédito aunque
   * todavía no haya llegado al servidor.
   */
  function pedidosLocales() {
    return raiz.DB.obtenerTodos(raiz.DB.STORES.OUTBOX).then(null, function (error) {
      console.warn('[VISITA] No se pudo leer el Outbox para calcular crédito:', error.message);
      return [];
    });
  }

  /** Visitas que ya tiene el servidor (de TODOS los dispositivos); sin red → arreglo vacío. */
  function pedidosServidor() {
    if (!raiz.HistorialServidor) { return Promise.resolve([]); }
    return raiz.HistorialServidor.pedirVisitas().then(function (resultado) {
      return (resultado && resultado.visitas) || [];
    });
  }

  /**
   * Recarga la tabla `creditoUsadoPorTienda` sumando las deudas a crédito de cada tienda.
   * DEFENSA: una visita puede estar tanto en el servidor como en el Outbox local (misma `idVisita`);
   * Reglas.calcularCreditoUsado trabaja por id para evitar doble conteo, por eso unimos ambas fuentes
   * por `idVisita` antes de sumar.
   * @returns {Promise<Object>} mapa { idTienda: creditoUsadoEnPesos }
   */
  function recargarCreditoUsadoPorTienda() {
    return Promise.all([pedidosLocales(), pedidosServidor()]).then(function (fuentes) {
      const porId = {};
      fuentes[0].forEach(function (visita) { if (visita && visita.idVisita) { porId[visita.idVisita] = visita; } });
      fuentes[1].forEach(function (visita) {
        if (visita && visita.idVisita && !porId[visita.idVisita]) { porId[visita.idVisita] = visita; }
      });
      const visitas = Object.keys(porId).map(function (idVisita) { return porId[idVisita]; });
      const mapa = {};
      tiendas.forEach(function (tienda) {
        mapa[tienda.idTienda] = Reglas.calcularCreditoUsado(visitas, tienda.idTienda);
      });
      creditoUsadoPorTienda = mapa;
      pintarListaTiendas();
      if (estado.tiendaSeleccionada) {
        $('#vis-tienda-detalle').innerHTML =
          '<strong>' + UI.escaparHtml(estado.tiendaSeleccionada.nombreTienda) + '</strong><br>' +
          UI.escaparHtml(estado.tiendaSeleccionada.direccion || '') + '<br>' +
          UI.escaparHtml(textoCreditoDisponible(estado.tiendaSeleccionada));
      }
      pintarAvisoCredito();
      revalidarYPintarResumen();
      return mapa;
    }).catch(function (error) {
      console.warn('[VISITA] No se pudo calcular el crédito usado:', error.message);
      return {};
    });
  }

  function conectarEventos() {
    $('#vis-buscador').addEventListener('input', pintarListaTiendas);
    $('#vis-lista-tiendas').addEventListener('click', alElegirTienda);

    $('#vis-btn-gps-reintentar').addEventListener('click', reiniciarPasoGps);
    $('#vis-motivo').addEventListener('input', function () {
      if (estado.registroVisita && estado.registroVisita.validacionGeocerca === Reglas.VALIDACION_GEOCERCA.FUERA_RANGO) {
        estado.registroVisita.motivoFueraRango = $('#vis-motivo').value.trim() || null;
        pintarResumenGps();
        revalidarYPintarResumen();
      }
    });
    $('#vis-plan-justificacion').addEventListener('change', function () {
      if (estado.registroVisita && estado.registroVisita.planB) {
        estado.registroVisita.planB.justificacion = $('#vis-plan-justificacion').value;
        pintarResumenGps();
        revalidarYPintarResumen();
      }
    });
    $('#vis-btn-selfie').addEventListener('click', pedirPermisoSelfie);
    $('#vis-btn-selfie-capturar').addEventListener('click', capturarSelfie);
    $('#vis-btn-selfie-cerrar').addEventListener('click', cerrarPanelCamara);
    $('#vis-btn-selfie-archivo').addEventListener('click', function () { $('#vis-input-selfie').click(); });
    $('#vis-input-selfie').addEventListener('change', alElegirArchivoSelfie);
    $('#vis-btn-selfie-quitar').addEventListener('click', quitarSelfie);

    $('#vis-buscador-producto').addEventListener('input', pintarListaProductos);
    $('#vis-lista-productos').addEventListener('click', alPulsarCantidad);
    $('#vis-lista-productos').addEventListener('input', function (evento) {
      const campo = evento.target.closest('input[data-cantidad]');
      if (campo) { alEscribirCantidad(campo); }
    });
    $('#vis-lista-productos').addEventListener('change', function (evento) {
      const campo = evento.target.closest('input[data-cantidad]');
      if (campo) { alConfirmarCantidad(campo); }
    });
    $$('input[name="vis-metodo"]').forEach(function (radio) {
      radio.addEventListener('change', function () {
        estado.metodoPago = radio.value;
        revalidarYPintarResumen();
      });
    });

    $('#vis-estado-exhibidor').addEventListener('change', function () {
      estado.anaquel.estadoExhibidor = $('#vis-estado-exhibidor').value;
      pintarEstadoFoto();
      revalidarYPintarResumen();
    });
    $('#vis-comentarios').addEventListener('input', function () {
      estado.anaquel.comentarios = $('#vis-comentarios').value;
    });
    $('#vis-mantenimiento').addEventListener('change', function () {
      estado.anaquel.requiereMantenimiento = $('#vis-mantenimiento').checked;
    });
    $('#vis-btn-foto').addEventListener('click', pedirPermisoCamara);
    $('#vis-btn-capturar').addEventListener('click', capturarFoto);
    $('#vis-btn-girar').addEventListener('click', alternarCamara);
    $('#vis-btn-cerrar-camara').addEventListener('click', cerrarPanelCamara);
    $('#vis-btn-archivo').addEventListener('click', function () { $('#vis-input-foto').click(); });
    $('#vis-input-foto').addEventListener('change', alElegirArchivo);
    $('#vis-btn-sin-foto').addEventListener('click', quitarFoto);
    document.addEventListener('visibilitychange', alCambiarVisibilidad);

    $('#vis-btn-regresar').addEventListener('click', function () { irAPaso(estado.pasoActual - 1); });
    $('#vis-btn-continuar').addEventListener('click', alContinuar);
    $('#vis-btn-cerrar').addEventListener('click', cerrarVisita);
    $('#vis-btn-reiniciar').addEventListener('click', function () { reiniciarAsistente(true); });
  }

  // ---------------------------------------------------------------------------
  // Ciclo de vida
  // ---------------------------------------------------------------------------

  raiz.Vistas = raiz.Vistas || {};
  raiz.Vistas.visita = {
    montar: function (elemento) {
      contenedor = elemento;
      conectarEventos();
      pintarEstadoFoto();
      irAPaso(0);
      // Intenta refrescar catálogos en segundo plano por si hay red; la UI usa IndexedDB.
      if (raiz.Catalogos && raiz.navigator.onLine !== false) {
        raiz.Catalogos.cargar().catch(function () { /* sin red: se usa lo guardado */ });
      }
      cargarCatalogos()
        .then(recargarCreditoUsadoPorTienda)
        .then(revalidarYPintarResumen);
      // Cuando el SW avisa que terminó de sincronizar, el crédito usado puede cambiar: lo recalculamos.
      cancelarSuscripcionSync = raiz.App.suscribir('SYNC_RESULTADO', recargarCreditoUsadoPorTienda);
      // DEFENSA: el servidor descuenta el stock al recibir el pedido; cuando el catálogo nuevo llega a
      // IndexedDB se vuelve a leer para que la lista muestre las piezas que de verdad quedan.
      cancelarSuscripcionCatalogo = raiz.App.suscribir('CATALOGO_ACTUALIZADO', function () {
        cargarCatalogos().then(revalidarYPintarResumen);
      });
    },
    desmontar: function () {
      // DEFENSA: al salir de la vista la cámara se apaga y se cancela cualquier lectura de GPS.
      document.removeEventListener('visibilitychange', alCambiarVisibilidad);
      raiz.Camara.detener();
      raiz.Geo.detener();
      if (cancelarSuscripcionSync) { cancelarSuscripcionSync(); }
      cancelarSuscripcionSync = null;
      if (cancelarSuscripcionCatalogo) { cancelarSuscripcionCatalogo(); }
      cancelarSuscripcionCatalogo = null;
      contenedor = null;
      tiendas = [];
      productos = [];
      productosPorSku = {};
      creditoUsadoPorTienda = {};
      Object.assign(estado, crearEstadoVacio());
      ultimaValidacion = null;
    }
  };
})(self);
