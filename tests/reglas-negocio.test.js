/**
 * Módulo: Tests de reglas-negocio.js
 * Responsable: Integrante 4 – philarvz – Reglas de negocio y panel
 * Propósito: Probar los casos LÍMITE de cada regla (RN-01..RN-05) y las validaciones adicionales
 *            del Integrante 4 (mínimos, stock, tienda inactiva). Sin librerías: solo node:assert.
 *            Se corre con `node tests/reglas-negocio.test.js`. Falla con código 1 si algún caso
 *            no cumple lo esperado.
 * Requisitos que cubre: Fase 3 · entregable 2 del plan (tests de reglas con casos borde)
 */
'use strict';

const assert = require('assert');
const Reglas = require('../js/reglas-negocio.js');

// Datos de referencia reutilizados por los tests ------------------------------------------------
const TIENDA_DEMO = {
  idTienda: 'T001',
  nombreTienda: 'Tienda Demo',
  latitudRef: 18.8506,
  longitudRef: -99.2003,
  limiteCredito: 300,
  activo: true
};

const TIENDA_INACTIVA = Object.assign({}, TIENDA_DEMO, { idTienda: 'T007', activo: false });

const TIENDA_OTRA = Object.assign({}, TIENDA_DEMO, { idTienda: 'T002', activo: true });

const PRODUCTO = {
  sku: 'DUL-001',
  nombre: 'Alegría',
  precioUnitario: 8,
  precioMayoreo: 6.5,
  minimoMayoreo: 24,
  stockDisponible: 100
};

const PRODUCTOS_POR_SKU = { 'DUL-001': PRODUCTO };

function anaquelValido() {
  return {
    estadoExhibidor: 'optimo',
    comentarios: 'sin observaciones',
    evidenciaFotoBase64: null,
    requiereMantenimiento: false
  };
}

function registroEnSitio() {
  return {
    coordenadas: { lat: TIENDA_DEMO.latitudRef, lng: TIENDA_DEMO.longitudRef, precisionMetros: 10 },
    distanciaMetros: 0,
    validacionGeocerca: Reglas.VALIDACION_GEOCERCA.EN_SITIO,
    motivoFueraRango: null,
    planB: null
  };
}

// Mini corredor de tests ------------------------------------------------------------------------
const pruebas = [];
function prueba(nombre, fn) { pruebas.push({ nombre: nombre, fn: fn }); }

function ejecutar() {
  let exitos = 0;
  let fallas = 0;
  pruebas.forEach(function (caso) {
    try {
      caso.fn();
      console.log('  ✔ ' + caso.nombre);
      exitos++;
    } catch (error) {
      console.log('  ✘ ' + caso.nombre + '\n      ' + (error.message || error));
      fallas++;
    }
  });
  console.log('\nResultado: ' + exitos + ' ok, ' + fallas + ' falla(s), de ' + pruebas.length + ' casos.');
  if (fallas > 0) { process.exit(1); }
}

function tieneError(resultado, regla, campoOFragmento) {
  return resultado.errores.some(function (e) {
    const coincideRegla = !regla || e.regla === regla;
    const coincideCampo = !campoOFragmento ||
      (e.campo && String(e.campo).indexOf(campoOFragmento) !== -1) ||
      (e.mensaje && e.mensaje.indexOf(campoOFragmento) !== -1);
    return coincideRegla && coincideCampo;
  });
}

// ---------------------------------------------------------------------------
// RN-03 · precio por volumen (frontera minimoMayoreo)
// ---------------------------------------------------------------------------
prueba('RN-03: cantidad = minimoMayoreo - 1 → precio unitario', function () {
  const partida = Reglas.calcularPartida(PRODUCTO, PRODUCTO.minimoMayoreo - 1);
  assert.strictEqual(partida.tipoPrecio, Reglas.TIPOS_PRECIO.UNITARIO);
  assert.strictEqual(partida.precioAplicado, PRODUCTO.precioUnitario);
  assert.strictEqual(partida.subtotal, 23 * 8);
  assert.strictEqual(partida.errores.length, 0);
});

prueba('RN-03: cantidad = minimoMayoreo → precio mayoreo', function () {
  const partida = Reglas.calcularPartida(PRODUCTO, PRODUCTO.minimoMayoreo);
  assert.strictEqual(partida.tipoPrecio, Reglas.TIPOS_PRECIO.MAYOREO);
  assert.strictEqual(partida.precioAplicado, PRODUCTO.precioMayoreo);
  assert.strictEqual(partida.subtotal, 24 * 6.5);
  assert.strictEqual(partida.errores.length, 0);
});

prueba('RN-03: cantidad no entera → error', function () {
  const partida = Reglas.calcularPartida(PRODUCTO, 2.5);
  assert.ok(partida.errores.length > 0, 'debe reportar error de cantidad');
  assert.strictEqual(partida.errores[0].regla, 'RN-03');
});

prueba('RN-03: SKU desconocido → error', function () {
  const partida = Reglas.calcularPartida(null, 5);
  assert.ok(partida.errores.length > 0);
  assert.strictEqual(partida.errores[0].regla, 'RN-03');
});

prueba('calcularPedido: suma en centavos sin arrastres binarios', function () {
  // 0.1 + 0.2 en flotante da 0.30000000000000004 — aquí NO debe filtrarse ese ruido.
  const productoCentavos = { sku: 'X', precioUnitario: 0.1, precioMayoreo: 0.1, minimoMayoreo: 999, stockDisponible: 100 };
  const pedido = Reglas.calcularPedido({ items: [{ sku: 'X', cantidad: 3 }] }, { X: productoCentavos });
  assert.strictEqual(pedido.totalPedido, 0.30);
});

// ---------------------------------------------------------------------------
// RN-04 · límite de crédito (frontera exacta)
// ---------------------------------------------------------------------------
prueba('RN-04: total = limiteCredito → crédito aceptado', function () {
  const resultado = Reglas.validarCredito(
    { metodoPago: 'credito', totalPedido: 300 }, TIENDA_DEMO);
  assert.strictEqual(resultado.valida, true);
});

prueba('RN-04: total = limiteCredito + 0.01 → crédito rechazado', function () {
  const resultado = Reglas.validarCredito(
    { metodoPago: 'credito', totalPedido: 300.01 }, TIENDA_DEMO);
  assert.strictEqual(resultado.valida, false);
  assert.strictEqual(resultado.errores[0].regla, 'RN-04');
});

prueba('RN-04: contado NO exige límite', function () {
  const resultado = Reglas.validarCredito(
    { metodoPago: 'contado', totalPedido: 99999 }, TIENDA_DEMO);
  assert.strictEqual(resultado.valida, true);
});

// ---------------------------------------------------------------------------
// RN-02 · geocerca (149 / 150 / 151 m) y precisión (50 / 51 m)
// ---------------------------------------------------------------------------

// Aproximación: 1 grado de latitud ≈ 111320 m. Para desplazar N metros en latitud:
//   dLat = N / 111320
function moverNorte(punto, metros) {
  return { lat: punto.lat + metros / 111320, lng: punto.lng };
}

prueba('RN-02: distancia 149 m → en_sitio', function () {
  const coords = { lat: moverNorte({ lat: TIENDA_DEMO.latitudRef, lng: TIENDA_DEMO.longitudRef }, 149).lat,
    lng: TIENDA_DEMO.longitudRef, precisionMetros: 10 };
  const evaluacion = Reglas.evaluarGeocerca(coords, TIENDA_DEMO);
  assert.strictEqual(evaluacion.validacionGeocerca, Reglas.VALIDACION_GEOCERCA.EN_SITIO);
  assert.ok(evaluacion.distanciaMetros <= 150);
});

prueba('RN-02: distancia 150 m exactos → en_sitio', function () {
  const coords = { lat: moverNorte({ lat: TIENDA_DEMO.latitudRef, lng: TIENDA_DEMO.longitudRef }, 150).lat,
    lng: TIENDA_DEMO.longitudRef, precisionMetros: 10 };
  const evaluacion = Reglas.evaluarGeocerca(coords, TIENDA_DEMO);
  // La frontera `distancia > 150` es exclusiva: 150.0 exactos todavía es EN_SITIO.
  assert.strictEqual(evaluacion.validacionGeocerca, Reglas.VALIDACION_GEOCERCA.EN_SITIO);
});

prueba('RN-02: distancia 151 m → fuera_rango con exigeMotivo', function () {
  const coords = { lat: moverNorte({ lat: TIENDA_DEMO.latitudRef, lng: TIENDA_DEMO.longitudRef }, 200).lat,
    lng: TIENDA_DEMO.longitudRef, precisionMetros: 10 };
  const evaluacion = Reglas.evaluarGeocerca(coords, TIENDA_DEMO);
  assert.strictEqual(evaluacion.validacionGeocerca, Reglas.VALIDACION_GEOCERCA.FUERA_RANGO);
  assert.strictEqual(evaluacion.exigeMotivo, true);
});

prueba('RN-02: precisión 50 m → sigue evaluando (en_sitio)', function () {
  const coords = { lat: TIENDA_DEMO.latitudRef, lng: TIENDA_DEMO.longitudRef, precisionMetros: 50 };
  const evaluacion = Reglas.evaluarGeocerca(coords, TIENDA_DEMO);
  assert.strictEqual(evaluacion.validacionGeocerca, Reglas.VALIDACION_GEOCERCA.EN_SITIO);
});

prueba('RN-02: precisión 51 m → manual (exige Plan B)', function () {
  const coords = { lat: TIENDA_DEMO.latitudRef, lng: TIENDA_DEMO.longitudRef, precisionMetros: 51 };
  const evaluacion = Reglas.evaluarGeocerca(coords, TIENDA_DEMO);
  assert.strictEqual(evaluacion.validacionGeocerca, Reglas.VALIDACION_GEOCERCA.MANUAL);
});

prueba('RN-02: fuera_rango sin motivo suficiente → error en validarEvidenciaPresencia', function () {
  const registro = {
    coordenadas: { lat: TIENDA_DEMO.latitudRef + 0.01, lng: TIENDA_DEMO.longitudRef, precisionMetros: 10 },
    validacionGeocerca: Reglas.VALIDACION_GEOCERCA.FUERA_RANGO,
    motivoFueraRango: 'corto'
  };
  const r = Reglas.validarEvidenciaPresencia(registro, TIENDA_DEMO);
  assert.strictEqual(r.valida, false);
  assert.ok(tieneError(r, 'RN-02', 'motivoFueraRango'));
});

// ---------------------------------------------------------------------------
// RN-05 · foto obligatoria en vacio/invadido
// ---------------------------------------------------------------------------
prueba('RN-05: exhibidor vacio sin foto → error', function () {
  const r = Reglas.validarAnaquel({ estadoExhibidor: 'vacio', evidenciaFotoBase64: null });
  assert.strictEqual(r.valida, false);
  assert.ok(tieneError(r, 'RN-05', 'evidenciaFotoBase64'));
});

prueba('RN-05: exhibidor invadido sin foto → error', function () {
  const r = Reglas.validarAnaquel({ estadoExhibidor: 'invadido', evidenciaFotoBase64: null });
  assert.strictEqual(r.valida, false);
  assert.ok(tieneError(r, 'RN-05', 'evidenciaFotoBase64'));
});

prueba('RN-05: exhibidor optimo sin foto → válido', function () {
  const r = Reglas.validarAnaquel({ estadoExhibidor: 'optimo', evidenciaFotoBase64: null });
  assert.strictEqual(r.valida, true);
});

prueba('RN-05: exhibidor vacio con foto base64 → válido', function () {
  const r = Reglas.validarAnaquel({ estadoExhibidor: 'vacio',
    evidenciaFotoBase64: 'data:image/jpeg;base64,/9j/4AAQAAAA' });
  assert.strictEqual(r.valida, true);
});

prueba('RN-05: estado inválido → error', function () {
  const r = Reglas.validarAnaquel({ estadoExhibidor: 'inexistente', evidenciaFotoBase64: null });
  assert.strictEqual(r.valida, false);
  assert.ok(tieneError(r, 'RN-05', 'estadoExhibidor'));
});

// ---------------------------------------------------------------------------
// RN-01 · Plan B (código válido, inactivo, de otra tienda, justificación)
// ---------------------------------------------------------------------------
prueba('RN-01: Plan B con código válido y justificación → ok', function () {
  const registro = {
    coordenadas: null,
    validacionGeocerca: Reglas.VALIDACION_GEOCERCA.MANUAL,
    planB: { justificacion: 'sin_senal_gps', codigoTiendaCapturado: TIENDA_DEMO.idTienda }
  };
  const r = Reglas.validarEvidenciaPresencia(registro, TIENDA_DEMO);
  assert.strictEqual(r.valida, true);
});

prueba('RN-01: Plan B sin código → error', function () {
  const registro = {
    coordenadas: null, validacionGeocerca: Reglas.VALIDACION_GEOCERCA.MANUAL,
    planB: { justificacion: 'permiso_denegado', codigoTiendaCapturado: '' }
  };
  const r = Reglas.validarEvidenciaPresencia(registro, TIENDA_DEMO);
  assert.strictEqual(r.valida, false);
  assert.ok(tieneError(r, 'RN-01', 'codigoTiendaCapturado'));
});

prueba('RN-01: Plan B con código de OTRA tienda → error', function () {
  const registro = {
    coordenadas: null, validacionGeocerca: Reglas.VALIDACION_GEOCERCA.MANUAL,
    planB: { justificacion: 'permiso_denegado', codigoTiendaCapturado: TIENDA_OTRA.idTienda }
  };
  const r = Reglas.validarEvidenciaPresencia(registro, TIENDA_DEMO);
  assert.strictEqual(r.valida, false);
  assert.ok(tieneError(r, 'RN-01', 'no coincide'));
});

prueba('RN-01: tienda inactiva → error', function () {
  const registro = registroEnSitio();
  const r = Reglas.validarEvidenciaPresencia(registro, TIENDA_INACTIVA);
  assert.strictEqual(r.valida, false);
  assert.ok(tieneError(r, 'RN-01', 'inactiva'));
});

prueba('RN-01: Plan B con justificación inválida → error', function () {
  const registro = {
    coordenadas: null, validacionGeocerca: Reglas.VALIDACION_GEOCERCA.MANUAL,
    planB: { justificacion: 'se_me_hizo_tarde', codigoTiendaCapturado: TIENDA_DEMO.idTienda }
  };
  const r = Reglas.validarEvidenciaPresencia(registro, TIENDA_DEMO);
  assert.strictEqual(r.valida, false);
  assert.ok(tieneError(r, 'RN-01', 'justificacion'));
});

// ---------------------------------------------------------------------------
// Validaciones del Integrante 4: mínimo de compra, stock, método de pago
// ---------------------------------------------------------------------------
prueba('Pedido vacío cuando se exige → error', function () {
  const pedidoRecalculado = Reglas.calcularPedido({ items: [] }, PRODUCTOS_POR_SKU);
  const r = Reglas.validarMinimos(pedidoRecalculado, PRODUCTOS_POR_SKU, { exigirPedido: true });
  assert.strictEqual(r.valida, false);
  assert.ok(tieneError(r, 'RN-03', 'items'));
});

prueba('Total < MONTO_MINIMO_PEDIDO (100) → error', function () {
  // 10 piezas * 8 = 80 (unitario, < 24 → no mayoreo).
  const pedidoRecalculado = Reglas.calcularPedido(
    { items: [{ sku: 'DUL-001', cantidad: 10 }] }, PRODUCTOS_POR_SKU);
  assert.strictEqual(pedidoRecalculado.totalPedido, 80);
  const r = Reglas.validarMinimos(pedidoRecalculado, PRODUCTOS_POR_SKU, { exigirPedido: true });
  assert.strictEqual(r.valida, false);
  assert.ok(tieneError(r, 'RN-03', 'totalPedido'));
});

prueba('Cantidad > stockDisponible → error', function () {
  const productoBajoStock = Object.assign({}, PRODUCTO, { stockDisponible: 5 });
  const catalogo = { 'DUL-001': productoBajoStock };
  const pedidoRecalculado = Reglas.calcularPedido(
    { items: [{ sku: 'DUL-001', cantidad: 10 }] }, catalogo);
  const r = Reglas.validarMinimos(pedidoRecalculado, catalogo, { exigirPedido: true });
  assert.strictEqual(r.valida, false);
  assert.ok(tieneError(r, 'RN-03', 'stock'));
});

// ---------------------------------------------------------------------------
// validarVisita: casos integrales
// ---------------------------------------------------------------------------

function visitaCompleta(overrides) {
  const base = {
    idVisita: 'uuid-demo',
    idTienda: TIENDA_DEMO.idTienda,
    idPreventista: 'P01',
    fechaCreacion: new Date('2026-12-06T12:00:00Z').toISOString(),
    registroVisita: registroEnSitio(),
    pedido: {
      folioLocal: 'TA-P01-20261206-0001',
      idTienda: TIENDA_DEMO.idTienda,
      fechaCreacion: new Date('2026-12-06T12:00:00Z').toISOString(),
      items: [{ sku: 'DUL-001', cantidad: 24 }],
      // El precio y total vienen del cliente; validarVisita DEBE recalcularlos.
      totalPedido: 999,
      metodoPago: 'contado'
    },
    observacionesAnaquel: anaquelValido()
  };
  return Object.assign(base, overrides || {});
}

prueba('validarVisita: feliz (24 al mayoreo, contado) → válida y recalcula total', function () {
  const r = Reglas.validarVisita(visitaCompleta(), TIENDA_DEMO, PRODUCTOS_POR_SKU);
  assert.strictEqual(r.valida, true, 'errores: ' + JSON.stringify(r.errores));
  assert.strictEqual(r.pedidoRecalculado.totalPedido, 24 * 6.5); // 156
});

prueba('validarVisita: tienda del catálogo distinta → error RN-01', function () {
  const v = visitaCompleta({ idTienda: 'T002' });
  const r = Reglas.validarVisita(v, TIENDA_DEMO, PRODUCTOS_POR_SKU);
  assert.strictEqual(r.valida, false);
  assert.ok(tieneError(r, 'RN-01'));
});

prueba('validarVisita: método de pago inválido → error', function () {
  const v = visitaCompleta();
  v.pedido.metodoPago = 'tarjeta';
  const r = Reglas.validarVisita(v, TIENDA_DEMO, PRODUCTOS_POR_SKU);
  assert.strictEqual(r.valida, false);
  assert.ok(tieneError(r, 'RN-03', 'metodoPago'));
});

prueba('validarVisita: crédito que excede → error RN-04 con total RECALCULADO', function () {
  // 48 piezas al mayoreo = 48 * 6.5 = 312; límite 300 → debe rechazarse aunque el cliente
  // haya mandado un total mentiroso de 10.
  const v = visitaCompleta({ pedido: {
    folioLocal: 'TA-P01-20261206-0002', idTienda: TIENDA_DEMO.idTienda,
    fechaCreacion: new Date().toISOString(),
    items: [{ sku: 'DUL-001', cantidad: 48 }], totalPedido: 10, metodoPago: 'credito'
  } });
  const r = Reglas.validarVisita(v, TIENDA_DEMO, PRODUCTOS_POR_SKU);
  assert.strictEqual(r.valida, false);
  assert.ok(tieneError(r, 'RN-04'));
  assert.strictEqual(r.pedidoRecalculado.totalPedido, 312);
});

ejecutar();
