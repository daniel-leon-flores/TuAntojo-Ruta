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
const CONFIG = require('../js/config.js');
const Reglas = require('../js/reglas-negocio.js');

// Los límites de RN-02 salen de config.js: si en la defensa cambian el radio, las pruebas lo siguen.
const RADIO = CONFIG.RADIO_GEOCERCA_M;
const PRECISION_MAXIMA = CONFIG.PRECISION_MAX_M;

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
// RN-04 · crédito acumulado: el límite baja con cada pedido a crédito previo
// ---------------------------------------------------------------------------

/** Visita a crédito mínima para los tests de crédito acumulado. */
function visitaCreditoPrevia(idTienda, idVisita, totalPedido) {
  return {
    idVisita: idVisita,
    idTienda: idTienda,
    pedido: { metodoPago: 'credito', totalPedido: totalPedido, items: [] }
  };
}

prueba('RN-04: sin pedidos previos, creditoUsado = 0', function () {
  const usado = Reglas.calcularCreditoUsado([], TIENDA_DEMO.idTienda);
  assert.strictEqual(usado, 0);
});

prueba('RN-04: solo cuenta pedidos a crédito de ESA tienda', function () {
  const previas = [
    visitaCreditoPrevia(TIENDA_DEMO.idTienda, 'v1', 100),
    visitaCreditoPrevia(TIENDA_OTRA.idTienda, 'v2', 50),         // otra tienda: no suma
    { idVisita: 'v3', idTienda: TIENDA_DEMO.idTienda,
      pedido: { metodoPago: 'contado', totalPedido: 80, items: [] } }  // contado: no suma
  ];
  const usado = Reglas.calcularCreditoUsado(previas, TIENDA_DEMO.idTienda);
  assert.strictEqual(usado, 100);
});

prueba('RN-04: calcularCreditoUsado excluye la visita actual (reenvío)', function () {
  const previas = [
    visitaCreditoPrevia(TIENDA_DEMO.idTienda, 'vieja', 100),
    visitaCreditoPrevia(TIENDA_DEMO.idTienda, 'actual', 50)
  ];
  const usado = Reglas.calcularCreditoUsado(previas, TIENDA_DEMO.idTienda, 'actual');
  assert.strictEqual(usado, 100);
});

prueba('RN-04: calcularCreditoDisponible resta y nunca es negativo', function () {
  assert.strictEqual(Reglas.calcularCreditoDisponible(TIENDA_DEMO, 0), 300);
  assert.strictEqual(Reglas.calcularCreditoDisponible(TIENDA_DEMO, 250), 50);
  assert.strictEqual(Reglas.calcularCreditoDisponible(TIENDA_DEMO, 300), 0);
  assert.strictEqual(Reglas.calcularCreditoDisponible(TIENDA_DEMO, 500), 0);
});

prueba('RN-04: pedido nuevo cabe en el crédito disponible', function () {
  // Límite 300, ya usados 100, pedido nuevo 150 → total acumulado 250, cabe.
  const resultado = Reglas.validarCredito(
    { metodoPago: 'credito', totalPedido: 150 }, TIENDA_DEMO, 100);
  assert.strictEqual(resultado.valida, true);
});

prueba('RN-04: pedido nuevo NO cabe porque la tienda ya adeuda a crédito', function () {
  // Límite 300, ya usados 250, pedido nuevo 100 → total acumulado 350 > 300: rechaza.
  const resultado = Reglas.validarCredito(
    { metodoPago: 'credito', totalPedido: 100 }, TIENDA_DEMO, 250);
  assert.strictEqual(resultado.valida, false);
  assert.strictEqual(resultado.errores[0].regla, 'RN-04');
  // El mensaje acumulado menciona lo que ya debe y lo que queda disponible.
  assert.ok(resultado.errores[0].mensaje.indexOf('disponible') !== -1 ||
    resultado.errores[0].mensaje.indexOf('adeuda') !== -1);
});

prueba('RN-04: frontera exacta (creditoUsado + total = limite) → aceptado', function () {
  // Límite 300, ya usados 100, pedido nuevo 200 → total acumulado exacto 300.
  const resultado = Reglas.validarCredito(
    { metodoPago: 'credito', totalPedido: 200 }, TIENDA_DEMO, 100);
  assert.strictEqual(resultado.valida, true);
});

// ---------------------------------------------------------------------------
// RN-02 · geocerca (149 / 150 / 151 m) y precisión (50 / 51 m)
// ---------------------------------------------------------------------------

// Metros que mide 1 grado de latitud en la MISMA esfera que usa Haversine (radio 6 371 000 m).
// Con 111320 (el valor del elipsoide) "150 m" daba 149.8 m y la frontera no se probaba de verdad.
const METROS_POR_GRADO = 6371000 * Math.PI / 180;

/** Coordenadas a `metros` al norte de la tienda demo, con la precisión indicada. */
function coordenadasAlNorte(metros, precisionMetros) {
  return {
    lat: TIENDA_DEMO.latitudRef + metros / METROS_POR_GRADO,
    lng: TIENDA_DEMO.longitudRef,
    precisionMetros: precisionMetros === undefined ? 10 : precisionMetros
  };
}

prueba('RN-02: distancia RADIO - 1 (149 m) → en_sitio', function () {
  const evaluacion = Reglas.evaluarGeocerca(coordenadasAlNorte(RADIO - 1), TIENDA_DEMO);
  assert.strictEqual(evaluacion.validacionGeocerca, Reglas.VALIDACION_GEOCERCA.EN_SITIO);
  assert.strictEqual(evaluacion.distanciaMetros, RADIO - 1);
});

prueba('RN-02: distancia RADIO exacto (150 m) → en_sitio', function () {
  const evaluacion = Reglas.evaluarGeocerca(coordenadasAlNorte(RADIO), TIENDA_DEMO);
  // La frontera `distancia > RADIO` es exclusiva: 150 m exactos todavía es EN_SITIO.
  assert.strictEqual(evaluacion.validacionGeocerca, Reglas.VALIDACION_GEOCERCA.EN_SITIO);
  assert.strictEqual(evaluacion.distanciaMetros, RADIO);
});

prueba('RN-02: distancia RADIO + 1 (151 m) → fuera_rango con exigeMotivo', function () {
  const evaluacion = Reglas.evaluarGeocerca(coordenadasAlNorte(RADIO + 1), TIENDA_DEMO);
  assert.strictEqual(evaluacion.validacionGeocerca, Reglas.VALIDACION_GEOCERCA.FUERA_RANGO);
  assert.strictEqual(evaluacion.exigeMotivo, true);
  assert.strictEqual(evaluacion.distanciaMetros, RADIO + 1);
});

prueba('RN-02: precisión = PRECISION_MAX_M (50 m) → sigue evaluando (en_sitio)', function () {
  const evaluacion = Reglas.evaluarGeocerca(coordenadasAlNorte(0, PRECISION_MAXIMA), TIENDA_DEMO);
  assert.strictEqual(evaluacion.validacionGeocerca, Reglas.VALIDACION_GEOCERCA.EN_SITIO);
});

prueba('RN-02: precisión PRECISION_MAX_M + 1 (51 m) → manual (exige Plan B)', function () {
  const evaluacion = Reglas.evaluarGeocerca(coordenadasAlNorte(0, PRECISION_MAXIMA + 1), TIENDA_DEMO);
  assert.strictEqual(evaluacion.validacionGeocerca, Reglas.VALIDACION_GEOCERCA.MANUAL);
});

prueba('RN-02: fuera_rango sin motivo suficiente → error en validarEvidenciaPresencia', function () {
  const registro = {
    coordenadas: coordenadasAlNorte(RADIO + 50),
    validacionGeocerca: Reglas.VALIDACION_GEOCERCA.FUERA_RANGO,
    motivoFueraRango: 'corto'
  };
  const r = Reglas.validarEvidenciaPresencia(registro, TIENDA_DEMO);
  assert.strictEqual(r.valida, false);
  assert.ok(tieneError(r, 'RN-02', 'motivoFueraRango'));
});

prueba('RN-02: fuera_rango con motivo suficiente → válido', function () {
  const registro = {
    coordenadas: coordenadasAlNorte(RADIO + 50),
    validacionGeocerca: Reglas.VALIDACION_GEOCERCA.FUERA_RANGO,
    motivoFueraRango: 'La tienda estaba cerrada; atendí al dueño en su domicilio'
  };
  assert.strictEqual(Reglas.validarEvidenciaPresencia(registro, TIENDA_DEMO).valida, true);
});

prueba('RN-02: 5 km declarados como "en_sitio" → error (la geocerca se recalcula)', function () {
  const registro = {
    coordenadas: coordenadasAlNorte(5000),
    distanciaMetros: 3, // mentira del cliente: se ignora
    validacionGeocerca: Reglas.VALIDACION_GEOCERCA.EN_SITIO
  };
  const r = Reglas.validarEvidenciaPresencia(registro, TIENDA_DEMO);
  assert.strictEqual(r.valida, false);
  assert.ok(tieneError(r, 'RN-02', 'validacionGeocerca'));
});

prueba('RN-02: en sitio declarado como "fuera_rango" → error (no coincide con lo calculado)', function () {
  const registro = {
    coordenadas: coordenadasAlNorte(10),
    validacionGeocerca: Reglas.VALIDACION_GEOCERCA.FUERA_RANGO,
    motivoFueraRango: 'motivo suficientemente largo'
  };
  const r = Reglas.validarEvidenciaPresencia(registro, TIENDA_DEMO);
  assert.strictEqual(r.valida, false);
  assert.ok(tieneError(r, 'RN-02', 'validacionGeocerca'));
});

prueba('RN-02: las reglas usan el radio de config.js (si se cambia, cambia el resultado)', function () {
  const radioOriginal = CONFIG.RADIO_GEOCERCA_M;
  try {
    CONFIG.RADIO_GEOCERCA_M = radioOriginal + 100;
    const evaluacion = Reglas.evaluarGeocerca(coordenadasAlNorte(radioOriginal + 50), TIENDA_DEMO);
    assert.strictEqual(evaluacion.validacionGeocerca, Reglas.VALIDACION_GEOCERCA.EN_SITIO);
  } catch (error) {
    CONFIG.RADIO_GEOCERCA_M = radioOriginal;
    throw error;
  }
  CONFIG.RADIO_GEOCERCA_M = radioOriginal;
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
// RN-01 · Plan B (selfie obligatoria, tienda inactiva, justificación)
// ---------------------------------------------------------------------------
// Imagen mínima en formato data URL: basta con que empiece como una imagen (camera-helper la genera real).
const SELFIE_PRUEBA = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

prueba('RN-01: Plan B con selfie y justificación → ok', function () {
  const registro = {
    coordenadas: null,
    validacionGeocerca: Reglas.VALIDACION_GEOCERCA.MANUAL,
    planB: { justificacion: 'sin_senal_gps', selfieBase64: SELFIE_PRUEBA }
  };
  const r = Reglas.validarEvidenciaPresencia(registro, TIENDA_DEMO);
  assert.strictEqual(r.valida, true);
});

prueba('RN-01: Plan B sin selfie → error', function () {
  const registro = {
    coordenadas: null, validacionGeocerca: Reglas.VALIDACION_GEOCERCA.MANUAL,
    planB: { justificacion: 'permiso_denegado', selfieBase64: null }
  };
  const r = Reglas.validarEvidenciaPresencia(registro, TIENDA_DEMO);
  assert.strictEqual(r.valida, false);
  assert.ok(tieneError(r, 'RN-01', 'selfieBase64'));
});

prueba('RN-01: Plan B con un texto que no es imagen → error', function () {
  const registro = {
    coordenadas: null, validacionGeocerca: Reglas.VALIDACION_GEOCERCA.MANUAL,
    planB: { justificacion: 'permiso_denegado', selfieBase64: 'T001' }
  };
  const r = Reglas.validarEvidenciaPresencia(registro, TIENDA_DEMO);
  assert.strictEqual(r.valida, false);
  assert.ok(tieneError(r, 'RN-01', 'selfieBase64'));
});

prueba('RN-01: el código de la tienda ya no sustituye a la selfie', function () {
  const registro = {
    coordenadas: null, validacionGeocerca: Reglas.VALIDACION_GEOCERCA.MANUAL,
    planB: { justificacion: 'permiso_denegado', codigoTiendaCapturado: TIENDA_DEMO.idTienda }
  };
  const r = Reglas.validarEvidenciaPresencia(registro, TIENDA_DEMO);
  assert.strictEqual(r.valida, false);
  assert.ok(tieneError(r, 'RN-01', 'selfieBase64'));
});

prueba('RN-01: sin GPS y sin Plan B → error', function () {
  const registro = { coordenadas: null, validacionGeocerca: Reglas.VALIDACION_GEOCERCA.MANUAL, planB: null };
  const r = Reglas.validarEvidenciaPresencia(registro, TIENDA_DEMO);
  assert.strictEqual(r.valida, false);
  assert.ok(tieneError(r, 'RN-01', 'planB'));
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
    planB: { justificacion: 'se_me_hizo_tarde', selfieBase64: SELFIE_PRUEBA }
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
  assert.ok(tieneError(r, 'RN-03', 'Solo hay'));
});

prueba('Mismo SKU en dos partidas → error (no se puede saltar el stock)', function () {
  const mitadMasUno = PRODUCTO.stockDisponible / 2 + 1; // 2 × 51 = 102 > stock 100
  const pedidoRecalculado = Reglas.calcularPedido(
    { items: [{ sku: 'DUL-001', cantidad: mitadMasUno }, { sku: 'DUL-001', cantidad: mitadMasUno }] },
    PRODUCTOS_POR_SKU);
  const r = Reglas.validarMinimos(pedidoRecalculado, PRODUCTOS_POR_SKU, { exigirPedido: true });
  assert.strictEqual(r.valida, false);
  assert.ok(tieneError(r, 'RN-03', 'más de una vez'));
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

prueba('validarVisita: contexto.creditoUsado descuenta del límite', function () {
  // 24 piezas al mayoreo = 24 * 6.5 = 156; límite 300. Sin crédito usado cabe; con 250 adeudados
  // (acumulado 406 > 300) debe rechazarse.
  const pedidoBase = {
    folioLocal: 'TA-P01-20261206-0003', idTienda: TIENDA_DEMO.idTienda,
    fechaCreacion: new Date().toISOString(),
    items: [{ sku: 'DUL-001', cantidad: 24 }], totalPedido: 156, metodoPago: 'credito'
  };
  const sinContexto = Reglas.validarVisita(visitaCompleta({ pedido: pedidoBase }), TIENDA_DEMO, PRODUCTOS_POR_SKU);
  assert.strictEqual(sinContexto.valida, true, 'sin crédito usado el pedido debe caber');

  const conContexto = Reglas.validarVisita(
    visitaCompleta({ pedido: pedidoBase }), TIENDA_DEMO, PRODUCTOS_POR_SKU, { creditoUsado: 250 });
  assert.strictEqual(conContexto.valida, false, 'con crédito usado el pedido debe rechazarse');
  assert.ok(tieneError(conContexto, 'RN-04'));
});

ejecutar();
