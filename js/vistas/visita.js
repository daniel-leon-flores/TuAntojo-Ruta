/**
 * Módulo: Controlador del asistente de visita (self.Vistas.visita)
 * Responsable: Integrante 4 – philarvz – Reglas de negocio y panel
 * Propósito: Implementa los pasos 1 (tienda), 3 (pedido con RN-03/RN-04) y 5 (resumen con checklist
 *            de RN) del asistente, y deja los pasos 2 (GPS) y 4 (cámara) como MARCADORES TEMPORALES
 *            etiquetados, listos para que el Integrante 3 los reemplace en la Fase 4.
 *            Todo el cálculo de precios, créditos y validaciones pasa por self.Reglas (módulo UMD),
 *            así no se duplica lógica entre vista, servidor y tests.
 * Requisitos que cubre: RN-01..RN-05 en la UI, mínimos de compra y stock,
 *                       Sección 6 de AGENTS.md (asistente), Fase 3 · entregable 4
 */
(function (raiz) {
  'use strict';

  const Reglas = raiz.Reglas;
  const UI = raiz.UI;
  const Util = raiz.Util;

  // Constantes del ciclo RN (siguen el patrón del resto del proyecto: cadenas en un solo lugar).
  const SIMULACION_EN_SITIO = 'en_sitio';
  const SIMULACION_FUERA_RANGO = 'fuera_rango';
  const SIMULACION_PLAN_B = 'plan_b';
  const SIMULACION_LIMPIAR = 'limpiar';

  // DEFENSA: Fase 3 entrega los pasos 2 y 4 como MARCADORES. El Integrante 3 los reemplaza en Fase 4.
  const MARCA_FOTO_SIMULADA =
    'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AL+AP//Z';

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
      partidas: [],         // [{ sku, cantidad }]
      metodoPago: Reglas.METODOS_PAGO.CONTADO,
      anaquel: {
        estadoExhibidor: 'optimo',
        comentarios: '',
        requiereMantenimiento: false,
        evidenciaFotoBase64: null,
        fotoSimulada: false
      }
    };
  }

  // ---------------------------------------------------------------------------
  // Progreso de pasos
  // ---------------------------------------------------------------------------

  const PASOS = [
    { clave: 'tienda',   titulo: '1 · Tienda' },
    { clave: 'gps',      titulo: '2 · Presencia' },
    { clave: 'pedido',   titulo: '3 · Pedido' },
    { clave: 'anaquel',  titulo: '4 · Anaquel' },
    { clave: 'resumen',  titulo: '5 · Resumen' }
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
      return '<li class="' + clase + '"><span aria-hidden="true">' +
        (completados[paso.clave] ? '✓' : '•') + '</span> ' + UI.escaparHtml(paso.titulo) + '</li>';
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
        (inactiva ? ' · <em>Inactiva</em>' : '') + '</small>' +
        '<small>Límite de crédito: ' + Util.formatoMoneda(t.limiteCredito) + '</small>' +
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
    // Al cambiar de tienda el Plan B queda inválido; también el fuera_rango (distancia cambia).
    estado.registroVisita = null;
    $('#vis-tienda-detalle').hidden = false;
    $('#vis-tienda-detalle').innerHTML =
      '<strong>' + UI.escaparHtml(tienda.nombreTienda) + '</strong><br>' +
      UI.escaparHtml(tienda.direccion || '') + '<br>' +
      'Límite de crédito: ' + Util.formatoMoneda(tienda.limiteCredito);
    pintarListaTiendas();
    pintarResumenGps();
    pintarAvisoCredito();
    revalidarYPintarResumen();
  }

  // ---------------------------------------------------------------------------
  // Paso 2 · Evidencia de presencia (MARCADOR TEMPORAL – lo completa Fase 4)
  // ---------------------------------------------------------------------------

  function alternarCamposGps(tipo) {
    $('#vis-fuera-rango').hidden = tipo !== SIMULACION_FUERA_RANGO;
    $('#vis-plan-b').hidden = tipo !== SIMULACION_PLAN_B;
  }

  function construirRegistroEnSitio() {
    const tienda = estado.tiendaSeleccionada;
    return {
      idVisita: null,
      idTienda: tienda.idTienda,
      coordenadas: { lat: tienda.latitudRef, lng: tienda.longitudRef, precisionMetros: 10 },
      distanciaMetros: 0,
      validacionGeocerca: Reglas.VALIDACION_GEOCERCA.EN_SITIO,
      motivoFueraRango: null,
      planB: null
    };
  }

  function construirRegistroFueraRango() {
    const tienda = estado.tiendaSeleccionada;
    // Desplazamos 200 m al norte para que la geocerca detecte fuera_rango automáticamente.
    const coordenadas = { lat: tienda.latitudRef + (200 / 111320), lng: tienda.longitudRef, precisionMetros: 10 };
    const evaluacion = Reglas.evaluarGeocerca(coordenadas, tienda);
    return {
      idVisita: null,
      idTienda: tienda.idTienda,
      coordenadas: coordenadas,
      distanciaMetros: evaluacion.distanciaMetros,
      validacionGeocerca: evaluacion.validacionGeocerca,
      motivoFueraRango: ($('#vis-motivo').value || '').trim() || null,
      planB: null
    };
  }

  function construirRegistroPlanB() {
    const justificacion = $('#vis-plan-justificacion').value;
    const codigo = ($('#vis-plan-codigo').value || '').trim();
    return {
      idVisita: null,
      idTienda: estado.tiendaSeleccionada.idTienda,
      coordenadas: null,
      distanciaMetros: null,
      validacionGeocerca: Reglas.VALIDACION_GEOCERCA.MANUAL,
      motivoFueraRango: null,
      planB: { justificacion: justificacion, codigoTiendaCapturado: codigo }
    };
  }

  function alSimularGps(tipo) {
    if (!estado.tiendaSeleccionada) {
      UI.toast('Primero elige una tienda en el paso 1.', 'aviso');
      return;
    }
    if (tipo === SIMULACION_LIMPIAR) {
      estado.registroVisita = null;
      alternarCamposGps(null);
      pintarResumenGps();
      revalidarYPintarResumen();
      return;
    }
    alternarCamposGps(tipo);
    if (tipo === SIMULACION_EN_SITIO) { estado.registroVisita = construirRegistroEnSitio(); }
    if (tipo === SIMULACION_FUERA_RANGO) { estado.registroVisita = construirRegistroFueraRango(); }
    if (tipo === SIMULACION_PLAN_B) { estado.registroVisita = construirRegistroPlanB(); }
    pintarResumenGps();
    revalidarYPintarResumen();
  }

  function pintarResumenGps() {
    const resumen = $('#vis-resumen-gps');
    if (!estado.registroVisita) {
      resumen.hidden = true;
      resumen.innerHTML = '';
      return;
    }
    const r = estado.registroVisita;
    const partes = [
      '<dt>Validación</dt><dd>' + UI.escaparHtml(r.validacionGeocerca) + '</dd>'
    ];
    if (r.coordenadas) {
      partes.push('<dt>Coordenadas</dt><dd>' + r.coordenadas.lat.toFixed(5) + ', ' +
        r.coordenadas.lng.toFixed(5) + ' (precisión ' + r.coordenadas.precisionMetros + ' m)</dd>');
    }
    if (r.distanciaMetros !== null && r.distanciaMetros !== undefined) {
      partes.push('<dt>Distancia a la tienda</dt><dd>' + r.distanciaMetros + ' m</dd>');
    }
    if (r.motivoFueraRango) {
      partes.push('<dt>Motivo</dt><dd>' + UI.escaparHtml(r.motivoFueraRango) + '</dd>');
    }
    if (r.planB) {
      partes.push('<dt>Plan B</dt><dd>' + UI.escaparHtml(r.planB.justificacion) +
        ' · código ' + UI.escaparHtml(r.planB.codigoTiendaCapturado || '(vacío)') + '</dd>');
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
        '<small>' + UI.escaparHtml(p.sku) + ' · ' + UI.escaparHtml(p.categoria || '') + '</small>' +
        '<small>Unitario: ' + Util.formatoMoneda(p.precioUnitario) + ' · Mayoreo: ' +
        Util.formatoMoneda(p.precioMayoreo) + ' (desde ' + p.minimoMayoreo + ') · Stock: ' + p.stockDisponible + '</small>' +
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
      UI.toast('Escribe una cantidad entera mayor que cero (0 quita la partida).', 'aviso');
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
      $('#vis-partidas').innerHTML = '<p class="vista-subtitulo">Aún no agregas partidas al pedido.</p>';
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
          UI.escaparHtml(partida.tipoPrecio) + '</span></td>' +
        '<td class="numero" data-celda="precio">' + Util.formatoMoneda(partida.precioAplicado) + '</td>' +
        '<td class="numero" data-celda="subtotal">' + Util.formatoMoneda(partida.subtotal) + '</td>' +
        '<td><button type="button" class="boton boton-peligro" data-quitar="' + UI.escaparHtml(partida.sku) +
          '" aria-label="Quitar ' + UI.escaparHtml(producto.nombre || partida.sku) + '">✕</button></td>' +
        '</tr>';
    }).join('');
    $('#vis-partidas').innerHTML =
      '<table class="tabla"><thead><tr><th>Producto</th><th>Cantidad</th><th>Tipo</th>' +
      '<th class="numero">Precio</th><th class="numero">Subtotal</th><th></th></tr></thead>' +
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
  // Paso 4 · Anaquel (MARCADOR TEMPORAL – lo completa Fase 4)
  // ---------------------------------------------------------------------------

  function pintarEstadoFoto() {
    const anaquel = estado.anaquel;
    const etiqueta = $('#vis-foto-estado');
    const exige = Reglas.ESTADOS_QUE_EXIGEN_FOTO.indexOf(anaquel.estadoExhibidor) !== -1;
    if (anaquel.evidenciaFotoBase64) {
      etiqueta.innerHTML = '📸 Foto adjunta' +
        (anaquel.fotoSimulada ? ' <strong>(SIMULADA Fase 3)</strong>' : '') + '.';
    } else if (exige) {
      etiqueta.innerHTML = '⚠️ Estado "' + UI.escaparHtml(anaquel.estadoExhibidor) +
        '" exige foto (RN-05).';
    } else {
      etiqueta.textContent = 'Sin foto (no es obligatoria para este estado).';
    }
  }

  function adjuntarFotoSimulada() {
    estado.anaquel.evidenciaFotoBase64 = MARCA_FOTO_SIMULADA;
    estado.anaquel.fotoSimulada = true;
    pintarEstadoFoto();
    revalidarYPintarResumen();
  }

  function quitarFoto() {
    estado.anaquel.evidenciaFotoBase64 = null;
    estado.anaquel.fotoSimulada = false;
    pintarEstadoFoto();
    revalidarYPintarResumen();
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
  const CHECKLIST_BASE = [
    { regla: Reglas.RN.EVIDENCIA, descripcion: 'RN-01 · Evidencia de presencia (GPS o Plan B válido)' },
    { regla: Reglas.RN.GEOCERCA, descripcion: 'RN-02 · Geocerca y precisión ≤ 50 m' },
    { regla: Reglas.RN.PRECIO, descripcion: 'RN-03 · Precios y mínimos del pedido' },
    { regla: Reglas.RN.CREDITO, descripcion: 'RN-04 · Límite de crédito' },
    { regla: Reglas.RN.ANAQUEL, descripcion: 'RN-05 · Observaciones y foto del anaquel' },
    { regla: Reglas.RN.IMAGEN, descripcion: 'RN-06 · Foto optimizada (800 px / JPEG 0.7)' }
  ];

  function pintarChecklist(errores) {
    const porRegla = {};
    (errores || []).forEach(function (error) {
      (porRegla[error.regla] = porRegla[error.regla] || []).push(error.mensaje);
    });
    $('#vis-checklist').innerHTML = CHECKLIST_BASE.map(function (item) {
      const problemas = porRegla[item.regla] || [];
      const ok = problemas.length === 0;
      // RN-06 es responsabilidad del Integrante 3; aquí solo señala que falta validación real.
      if (item.regla === Reglas.RN.IMAGEN) {
        return '<li class="paso-pendiente"><span aria-hidden="true">⌛</span> ' +
          UI.escaparHtml(item.descripcion) + ' <em>(lo valida la cámara del Integrante 3)</em></li>';
      }
      return '<li class="' + (ok ? 'paso-ok' : 'paso-error') + '">' +
        '<span aria-hidden="true">' + (ok ? '✓' : '✗') + '</span> ' +
        UI.escaparHtml(item.descripcion) +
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
      $('#vis-errores').innerHTML = '<strong>Faltan datos para cerrar la visita:</strong>' +
        '<ul>' + ultimaValidacion.errores.map(function (e) {
          return '<li>[' + UI.escaparHtml(e.regla) + '] ' + UI.escaparHtml(e.mensaje) + '</li>';
        }).join('') + '</ul>';
    }
    pintarProgreso();
  }

  // ---------------------------------------------------------------------------
  // Cierre de la visita: encolar en el Outbox (NO envía al servidor: eso es Fase 4)
  // ---------------------------------------------------------------------------

  function cerrarVisita() {
    if (!ultimaValidacion || !ultimaValidacion.valida) {
      UI.toast('Aún hay reglas sin cumplir; revisa el checklist.', 'error');
      return;
    }
    const visita = construirVisitaBorrador();
    raiz.DB.encolarVisita(visita)
      .then(function (guardada) {
        UI.toast('Visita cerrada y encolada como pendiente de sincronizar.', 'ok');
        $('#vis-salida').innerHTML = '✔ Visita <strong>' + UI.escaparHtml(guardada.idVisita) +
          '</strong> guardada en el Outbox. Folio local: ' +
          UI.escaparHtml(guardada.pedido ? guardada.pedido.folioLocal : '(sin pedido)') + '.';
        raiz.App.refrescarPendientes();
        reiniciarAsistente(false);
      })
      .catch(function (error) {
        console.error('[VISITA] No se pudo encolar la visita:', error);
        UI.toast('No se pudo cerrar la visita: ' + error.message, 'error');
      });
  }

  function reiniciarAsistente(limpiarSalida) {
    Object.assign(estado, crearEstadoVacio());
    $('#vis-buscador').value = '';
    $('#vis-buscador-producto').value = '';
    $('#vis-tienda-detalle').hidden = true;
    $('#vis-tienda-detalle').innerHTML = '';
    $('#vis-motivo').value = '';
    $('#vis-plan-codigo').value = '';
    $('#vis-plan-justificacion').value = 'permiso_denegado';
    $('#vis-estado-exhibidor').value = 'optimo';
    $('#vis-comentarios').value = '';
    $('#vis-mantenimiento').checked = false;
    contenedor.querySelector('input[name="vis-metodo"][value="contado"]').checked = true;
    alternarCamposGps(null);
    pintarListaTiendas();
    pintarListaProductos();
    pintarPartidas();
    pintarResumenGps();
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
        UI.toast('Los catálogos aún no se descargaron. Conéctate y abre la app una vez.', 'aviso', 6000);
      }
    });
  }

  function conectarEventos() {
    $('#vis-buscador').addEventListener('input', pintarListaTiendas);
    $('#vis-lista-tiendas').addEventListener('click', alElegirTienda);

    $('#vis-paso-gps').addEventListener('click', function (evento) {
      const boton = evento.target.closest('button[data-simular]');
      if (boton) { alSimularGps(boton.getAttribute('data-simular')); }
    });
    $('#vis-motivo').addEventListener('input', function () {
      if (estado.registroVisita && estado.registroVisita.validacionGeocerca === Reglas.VALIDACION_GEOCERCA.FUERA_RANGO) {
        estado.registroVisita.motivoFueraRango = $('#vis-motivo').value.trim() || null;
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
    $('#vis-btn-foto').addEventListener('click', adjuntarFotoSimulada);
    $('#vis-btn-sin-foto').addEventListener('click', quitarFoto);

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
      // Intenta refrescar catálogos en segundo plano por si hay red; la UI usa IndexedDB.
      if (raiz.Catalogos && raiz.navigator.onLine !== false) {
        raiz.Catalogos.cargar().catch(function () { /* sin red: se usa lo guardado */ });
      }
      cargarCatalogos().then(revalidarYPintarResumen);
    },
    desmontar: function () {
      contenedor = null;
      tiendas = [];
      productos = [];
      productosPorSku = {};
      Object.assign(estado, crearEstadoVacio());
      ultimaValidacion = null;
    }
  };
})(self);
