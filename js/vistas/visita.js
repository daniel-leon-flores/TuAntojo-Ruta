/**
 * Módulo: Controlador del asistente de visita (self.Vistas.visita)
 * Responsable: Integrante 4 – philarvz – Reglas de negocio y panel (pasos 1, 3 y 5)
 *              Integrante 3 – Hardware ético y sincronización (pasos 2 y 4, y el envío al cerrar)
 * Propósito: Asistente de 5 pasos: 1) tienda, 2) evidencia de presencia (pre-permiso, GPS, Plan B),
 *            3) pedido con RN-03/RN-04, 4) anaquel (pre-permiso, cámara, RN-05/RN-06) y 5) resumen con
 *            checklist de RN y cierre. Todo el cálculo de precios, créditos y validaciones pasa por
 *            self.Reglas (módulo UMD), así no se duplica lógica entre vista, servidor y tests.
 *            Los sensores viven en self.Geo y self.Camara; el envío al cerrar, en self.SyncCliente.
 * Requisitos que cubre: RN-01..RN-06 en la UI, mínimos de compra y stock, 5.C (flujo al cerrar),
 *                       5.D (hardware ético), Sección 6 de AGENTS.md (asistente)
 *
 * DEFENSA (hardware ético): en este archivo, Geo.solicitar / Geo.mejorarPrecision y Camara.iniciar
 * están SOLO dentro de `leerGps` y `abrirCamara`. Ambas se ejecutan únicamente como `alPermitir`
 * de la tarjeta de pre-permiso, es decir, dentro del clic en "Permitir". Nada se enciende al cargar.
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
    PLAN_B: 'plan_b'         // sin GPS confiable: justificación + código de tienda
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
  const estado = crearEstadoVacio();

  function $(selector) { return contenedor ? contenedor.querySelector(selector) : null; }
  function $$(selector) { return contenedor ? Array.prototype.slice.call(contenedor.querySelectorAll(selector)) : []; }

  function crearEstadoVacio() {
    return {
      tiendaSeleccionada: null,
      registroVisita: null,
      // Paso 2: `lectura` guarda las coordenadas leídas para reevaluar la geocerca si cambia la tienda.
      gps: { modo: MODO_GPS.INICIAL, lectura: null },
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
    { clave: 'tienda',   titulo: '1 · Tienda' },
    { clave: 'gps',      titulo: '2 · Ubicación' },
    { clave: 'pedido',   titulo: '3 · Pedido' },
    { clave: 'anaquel',  titulo: '4 · Exhibidor' },
    { clave: 'resumen',  titulo: '5 · Cerrar' }
  ];

  function pintarProgreso() {
    const paso1 = Boolean(estado.tiendaSeleccionada);
    const paso2 = Boolean(estado.registroVisita);
    const paso3 = estado.partidas.length > 0;
    const paso4 = Boolean(estado.anaquel.estadoExhibidor);
    const paso5 = ultimaValidacion && ultimaValidacion.valida;
    const completados = { tienda: paso1, gps: paso2, pedido: paso3, anaquel: paso4, resumen: paso5 };
    $('#vis-progreso').innerHTML = PASOS.map(function (paso) {
      const clase = completados[paso.clave] ? 'paso paso-ok' : 'paso paso-pendiente';
      const icono = Iconos.html(completados[paso.clave] ? 'marca' : 'punto', { tamano: 14 });
      return '<li class="' + clase + '">' + icono + ' ' + UI.escaparHtml(paso.titulo) + '</li>';
    }).join('');
  }

  // ---------------------------------------------------------------------------
  // Paso 1 · Tienda
  // ---------------------------------------------------------------------------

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
        '<small>Crédito: ' + Util.formatoMoneda(t.limiteCredito) + '</small>' +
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
    $('#vis-tienda-detalle').hidden = false;
    $('#vis-tienda-detalle').innerHTML =
      '<strong>' + UI.escaparHtml(tienda.nombreTienda) + '</strong><br>' +
      UI.escaparHtml(tienda.direccion || '') + '<br>' +
      'Crédito: ' + Util.formatoMoneda(tienda.limiteCredito);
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
      planB: { justificacion: justificacion, codigoTiendaCapturado: ($('#vis-plan-codigo').value || '').trim() }
    };
    $('#vis-plan-justificacion').value = justificacion;
    pintarPasoGps();
    revalidarYPintarResumen();
  }

  /** Botón "Intentar de nuevo": vuelve a la tarjeta de pre-permiso. */
  function reiniciarPasoGps() {
    raiz.Geo.detener();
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
    // Con el código de la tienda no hay nada que resumir: el campo ya está a la vista.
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
    if (registro.planB) {
      partes.push('<dt>Código de la tienda</dt><dd>' +
        UI.escaparHtml(registro.planB.codigoTiendaCapturado || 'Falta escribirlo') + '</dd>');
    }
    resumen.hidden = false;
    resumen.innerHTML = partes.join('');
  }

  // ---------------------------------------------------------------------------
  // Paso 3 · Pedido (RN-03, RN-04, mínimo de compra, stock)
  // ---------------------------------------------------------------------------

  function pintarListaProductos() {
    const filtro = ($('#vis-buscador-producto').value || '').toLowerCase().trim();
    const filtrados = productos.filter(function (p) {
      if (!filtro) { return true; }
      return (p.nombre + ' ' + p.sku + ' ' + (p.categoria || '')).toLowerCase().indexOf(filtro) !== -1;
    }).slice(0, 10);

    if (filtrados.length === 0) {
      $('#vis-lista-productos').innerHTML = '<li class="alerta alerta-info">Sin productos que coincidan.</li>';
      return;
    }
    $('#vis-lista-productos').innerHTML = filtrados.map(function (p) {
      return '<li class="producto-opcion"><div><strong>' + UI.escaparHtml(p.nombre) + '</strong>' +
        '<small>' + UI.escaparHtml(p.categoria || '') + '</small>' +
        '<small>Pieza: ' + Util.formatoMoneda(p.precioUnitario) + ' · Mayoreo: ' +
        Util.formatoMoneda(p.precioMayoreo) + ' (desde ' + p.minimoMayoreo + ' piezas) · Quedan: ' + p.stockDisponible + '</small>' +
        '</div>' +
        '<button type="button" class="boton boton-secundario" data-agregar="' + UI.escaparHtml(p.sku) +
        '">Agregar</button></li>';
    }).join('');
  }

  function agregarPartida(sku) {
    const existente = estado.partidas.filter(function (p) { return p.sku === sku; })[0];
    if (existente) {
      existente.cantidad += 1;
    } else {
      estado.partidas.push({ sku: sku, cantidad: 1 });
    }
    pintarPartidas();
    pintarAvisoCredito();
    revalidarYPintarResumen();
  }

  function buscarPartida(sku) {
    return estado.partidas.filter(function (partida) { return partida.sku === sku; })[0] || null;
  }

  /**
   * Mientras el preventista TECLEA la cantidad (evento `input`).
   * DEFENSA: aquí NO se vuelve a dibujar la tabla: si se reemplazara el <input> en cada tecla, el
   * campo perdería el foco y solo entraría el primer dígito ("24" quedaba en "2"). Solo se
   * actualizan las celdas de texto (tipo, precio, subtotal) y el total. Un campo vacío o con 0
   * se ignora mientras escribe: puede estar borrando para teclear otro número.
   */
  function alEscribirCantidad(campo) {
    const partida = buscarPartida(campo.getAttribute('data-cantidad'));
    const cantidad = Number(campo.value);
    if (!partida || !Number.isInteger(cantidad) || cantidad <= 0) { return; }
    partida.cantidad = cantidad;
    actualizarCeldasPartidas();
    pintarAvisoCredito();
    revalidarYPintarResumen();
  }

  /**
   * Cuando el preventista TERMINA de editar (evento `change`: sale del campo o pulsa Enter).
   * 0 quita la partida; un valor vacío o inválido regresa a la última cantidad válida.
   */
  function alConfirmarCantidad(campo) {
    const sku = campo.getAttribute('data-cantidad');
    const cantidad = Number(campo.value);
    if (campo.value !== '' && cantidad === 0) {
      quitarPartida(sku);
      return;
    }
    if (!Number.isInteger(cantidad) || cantidad < 0 || campo.value === '') {
    }
    pintarPartidas();
  }

  function quitarPartida(sku) {
    estado.partidas = estado.partidas.filter(function (p) { return p.sku !== sku; });
    pintarPartidas();
    pintarAvisoCredito();
    revalidarYPintarResumen();
  }

  /** Dibuja la tabla de partidas con precio NO editable (texto, nunca input) · RN-03. */
  function pintarPartidas() {
    const pedidoCalc = calcularPedidoActual();
    if (estado.partidas.length === 0) {
      $('#vis-partidas').innerHTML = '<p class="vista-subtitulo">Todavía no agregas productos. El pedido es opcional.</p>';
      $('#vis-total').textContent = Util.formatoMoneda(0);
      return;
    }
    const filas = pedidoCalc.items.map(function (partida) {
      const producto = productosPorSku[partida.sku] || {};
      return '<tr data-fila="' + UI.escaparHtml(partida.sku) + '">' +
        '<td><strong>' + UI.escaparHtml(producto.nombre || partida.sku) + '</strong>' +
          '<small>' + UI.escaparHtml(partida.sku) + '</small></td>' +
        '<td><input class="campo campo-cantidad" type="number" min="0" step="1" inputmode="numeric" value="' +
          partida.cantidad + '" data-cantidad="' + UI.escaparHtml(partida.sku) + '" aria-label="Cantidad de ' +
          UI.escaparHtml(producto.nombre || partida.sku) + '"></td>' +
        '<td><span class="chip ' + claseChipTipoPrecio(partida.tipoPrecio) + '" data-celda="tipo">' +
          UI.escaparHtml(ETIQUETAS_TIPO_PRECIO[partida.tipoPrecio] || partida.tipoPrecio) + '</span></td>' +
        '<td class="numero" data-celda="precio">' + Util.formatoMoneda(partida.precioAplicado) + '</td>' +
        '<td class="numero" data-celda="subtotal">' + Util.formatoMoneda(partida.subtotal) + '</td>' +
        '<td><button type="button" class="boton boton-peligro" data-quitar="' + UI.escaparHtml(partida.sku) +
          '" aria-label="Quitar ' + UI.escaparHtml(producto.nombre || partida.sku) + '">' +
          Iconos.html('cerrar') + '</button></td>' +
        '</tr>';
    }).join('');
    $('#vis-partidas').innerHTML =
      '<table class="tabla"><thead><tr><th>Producto</th><th>Cantidad</th><th>Precio</th>' +
      '<th class="numero">Por pieza</th><th class="numero">Importe</th><th></th></tr></thead>' +
      '<tbody>' + filas + '</tbody></table>';
    $('#vis-total').textContent = Util.formatoMoneda(pedidoCalc.totalPedido);
  }

  /** Verde para mayoreo, azul para unitario: el preventista ve de un vistazo qué precio aplicó (RN-03). */
  function claseChipTipoPrecio(tipoPrecio) {
    if (tipoPrecio === Reglas.TIPOS_PRECIO.MAYOREO) { return 'chip-ok'; }
    return 'chip-info';
  }

  /**
   * Actualiza solo los TEXTOS de cada fila (tipo, precio, subtotal) y el total, sin tocar los
   * <input> de cantidad, para no quitarle el foco al preventista mientras escribe.
   */
  function actualizarCeldasPartidas() {
    const pedidoCalc = calcularPedidoActual();
    pedidoCalc.items.forEach(function (partida) {
      const fila = $('tr[data-fila="' + partida.sku + '"]');
      if (!fila) { return; }
      const chipTipo = fila.querySelector('[data-celda="tipo"]');
      chipTipo.textContent = partida.tipoPrecio;
      chipTipo.className = 'chip ' + claseChipTipoPrecio(partida.tipoPrecio);
      fila.querySelector('[data-celda="precio"]').textContent = Util.formatoMoneda(partida.precioAplicado);
      fila.querySelector('[data-celda="subtotal"]').textContent = Util.formatoMoneda(partida.subtotal);
    });
    $('#vis-total').textContent = Util.formatoMoneda(pedidoCalc.totalPedido);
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
      totalPedido: pedidoCalc.totalPedido }, tienda);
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
    if (contenedor) { $('#vis-camara').hidden = true; }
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

  /**
   * RN-06 la garantiza camera-helper: TODA foto pasa por el canvas (800 px, JPEG 0.7) antes de llegar
   * aquí, tanto la de la cámara como la del respaldo <input type="file">. El checklist solo avisa
   * si no hay foto; el tamaño y el peso reales se pueden revisar en fotoInfo.
   */
  function detalleRn06() {
    if (estado.anaquel.evidenciaFotoBase64 && estado.anaquel.fotoInfo) { return ''; }
    return ' (no hay foto)';
  }

  function pintarChecklist(errores) {
    const porRegla = {};
    (errores || []).forEach(function (error) {
      (porRegla[error.regla] = porRegla[error.regla] || []).push(error.mensaje);
    });
    $('#vis-checklist').innerHTML = CHECKLIST_BASE.map(function (item) {
      const problemas = porRegla[item.regla] || [];
      const ok = problemas.length === 0;
      const detalle = item.regla === Reglas.RN.IMAGEN ? UI.escaparHtml(detalleRn06()) : '';
      return '<li class="' + (ok ? 'paso-ok' : 'paso-error') + '">' +
        Iconos.html(ok ? 'marca' : 'cerrar', { tamano: 16 }) + ' ' +
        UI.escaparHtml(item.descripcion) + detalle +
        (ok ? '' : '<ul>' + problemas.map(function (m) {
          return '<li>' + UI.escaparHtml(m) + '</li>';
        }).join('') + '</ul>') +
        '</li>';
    }).join('');
  }

  function revalidarYPintarResumen() {
    if (!contenedor) { return; }
    const tienda = estado.tiendaSeleccionada;
    if (!tienda) {
      ultimaValidacion = { valida: false, errores: [{ regla: Reglas.RN.EVIDENCIA, campo: 'idTienda',
        mensaje: 'Elige una tienda para empezar.' }] };
      pintarChecklist(ultimaValidacion.errores);
      $('#vis-btn-cerrar').disabled = true;
      $('#vis-errores').hidden = true;
      pintarProgreso();
      return;
    }
    const visita = construirVisitaBorrador();
    ultimaValidacion = Reglas.validarVisita(visita, tienda, productosPorSku);
    pintarChecklist(ultimaValidacion.errores);
    $('#vis-btn-cerrar').disabled = !ultimaValidacion.valida;
    $('#vis-errores').hidden = ultimaValidacion.valida;
    if (!ultimaValidacion.valida) {
      $('#vis-errores').innerHTML = '<strong>Para cerrar la visita falta:</strong>' +
        '<ul>' + ultimaValidacion.errores.map(function (e) {
          return '<li>' + UI.escaparHtml(e.mensaje) + '</li>';
        }).join('') + '</ul>';
    }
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
    Object.assign(estado, crearEstadoVacio());
    $('#vis-buscador').value = '';
    $('#vis-buscador-producto').value = '';
    $('#vis-tienda-detalle').hidden = true;
    $('#vis-tienda-detalle').innerHTML = '';
    $('#vis-motivo').value = '';
    $('#vis-plan-codigo').value = '';
    $('#vis-plan-justificacion').value = 'permiso_denegado';
    $('#vis-estado-exhibidor').value = '';
    $('#vis-comentarios').value = '';
    $('#vis-mantenimiento').checked = false;
    contenedor.querySelector('input[name="vis-metodo"][value="contado"]').checked = true;
    pintarListaTiendas();
    pintarListaProductos();
    pintarPartidas();
    pintarPasoGps();
    prepararPasoGps();
    pintarAvisoCredito();
    pintarEstadoFoto();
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
    $('#vis-plan-codigo').addEventListener('input', function () {
      if (estado.registroVisita && estado.registroVisita.planB) {
        estado.registroVisita.planB.codigoTiendaCapturado = $('#vis-plan-codigo').value.trim();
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

    $('#vis-buscador-producto').addEventListener('input', pintarListaProductos);
    $('#vis-lista-productos').addEventListener('click', function (evento) {
      const boton = evento.target.closest('button[data-agregar]');
      if (boton) { agregarPartida(boton.getAttribute('data-agregar')); }
    });
    $('#vis-partidas').addEventListener('input', function (evento) {
      const campo = evento.target.closest('input[data-cantidad]');
      if (campo) { alEscribirCantidad(campo); }
    });
    $('#vis-partidas').addEventListener('change', function (evento) {
      const campo = evento.target.closest('input[data-cantidad]');
      if (campo) { alConfirmarCantidad(campo); }
    });
    $('#vis-partidas').addEventListener('click', function (evento) {
      const boton = evento.target.closest('button[data-quitar]');
      if (boton) { quitarPartida(boton.getAttribute('data-quitar')); }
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
      prepararPasoGps();
      // Intenta refrescar catálogos en segundo plano por si hay red; la UI usa IndexedDB.
      if (raiz.Catalogos && raiz.navigator.onLine !== false) {
        raiz.Catalogos.cargar().catch(function () { /* sin red: se usa lo guardado */ });
      }
      cargarCatalogos().then(revalidarYPintarResumen);
    },
    desmontar: function () {
      // DEFENSA: al salir de la vista la cámara se apaga y se cancela cualquier lectura de GPS.
      document.removeEventListener('visibilitychange', alCambiarVisibilidad);
      raiz.Camara.detener();
      raiz.Geo.detener();
      contenedor = null;
      tiendas = [];
      productos = [];
      productosPorSku = {};
      Object.assign(estado, crearEstadoVacio());
      ultimaValidacion = null;
    }
  };
})(self);
