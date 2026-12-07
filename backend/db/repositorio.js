/**
 * Módulo: Repositorio (db/repositorio.js)
 * Responsable: Equipo – Backend con PostgreSQL
 * Propósito: Todas las consultas SQL del backend en un solo lugar. server.js no escribe SQL:
 *            solo llama a estas funciones, que regresan objetos con los nombres EXACTOS del enunciado
 *            (idTienda, nombreTienda, precioUnitario…).
 * Requisitos que cubre: Entidades Establecimientos, Productos y RegistroVisita; idempotencia por idVisita;
 *                       inventario (stockDisponible) que baja al guardar un pedido
 */
'use strict';

const baseDatos = require('./conexion');

const ZONA_HORARIA = 'America/Mexico_City';
const RUTA_FOTO = '{observacionesAnaquel,evidenciaFotoBase64}';
const RUTA_SELFIE = '{registroVisita,planB,selfieBase64}';
const CODIGO_STOCK_INSUFICIENTE = 'STOCK_INSUFICIENTE';

// Las columnas se renombran con comillas ("idTienda") para que el resultado ya tenga forma de JSON de la API.
const COLUMNAS_ESTABLECIMIENTO = `
  id_tienda AS "idTienda", nombre_tienda AS "nombreTienda", propietario, direccion,
  latitud_ref AS "latitudRef", longitud_ref AS "longitudRef",
  limite_credito AS "limiteCredito", activo`;

// La imagen (BYTEA) NO se incluye aquí: se pide aparte en obtenerImagen() para no cargarla en cada catálogo.
const COLUMNAS_PRODUCTO = `
  sku, nombre, categoria, precio_unitario AS "precioUnitario", precio_mayoreo AS "precioMayoreo",
  minimo_mayoreo AS "minimoMayoreo", stock_disponible AS "stockDisponible"`;

// ---------------------------------------------------------------------------
// Catálogos
// ---------------------------------------------------------------------------
function obtenerEstablecimientos() {
  return baseDatos.consultar('SELECT' + COLUMNAS_ESTABLECIMIENTO + ' FROM establecimientos ORDER BY id_tienda')
    .then(function (resultado) { return resultado.filas; });
}

function obtenerEstablecimiento(idTienda) {
  return baseDatos.consultar('SELECT' + COLUMNAS_ESTABLECIMIENTO + ' FROM establecimientos WHERE id_tienda = $1', [idTienda])
    .then(function (resultado) { return resultado.filas[0] || null; });
}

/**
 * @param {string} urlPublica Dirección pública del backend (ej. https://mi-api.onrender.com).
 *        Con ella se arma imagenUrl, que apunta a GET /api/imagenes/:sku.
 */
function obtenerProductos(urlPublica) {
  return baseDatos.consultar('SELECT' + COLUMNAS_PRODUCTO + ' FROM productos ORDER BY sku')
    .then(function (resultado) {
      return resultado.filas.map(function (producto) {
        producto.imagenUrl = urlPublica + '/api/imagenes/' + producto.sku;
        return producto;
      });
    });
}

/**
 * Diccionario { sku: producto } con precios, mayoreo y existencias. Lo usa la revalidación de visitas
 * (Reglas.validarVisita) para recalcular precios desde la base y no desde lo que mande el cliente.
 */
function obtenerProductosPorSku() {
  return baseDatos.consultar('SELECT' + COLUMNAS_PRODUCTO + ' FROM productos')
    .then(function (resultado) {
      const productosPorSku = {};
      resultado.filas.forEach(function (producto) { productosPorSku[producto.sku] = producto; });
      return productosPorSku;
    });
}

/** Mapa { sku: nombre } para rotular el consolidado. */
function obtenerNombresPorSku() {
  return baseDatos.consultar('SELECT sku, nombre FROM productos')
    .then(function (resultado) {
      const nombresPorSku = {};
      resultado.filas.forEach(function (fila) { nombresPorSku[fila.sku] = fila.nombre; });
      return nombresPorSku;
    });
}

/** @returns {Promise<{datos: Buffer, tipo: string}|null>} */
function obtenerImagen(sku) {
  return baseDatos.consultar('SELECT imagen, imagen_tipo FROM productos WHERE sku = $1', [sku])
    .then(function (resultado) {
      const fila = resultado.filas[0];
      return fila ? { datos: fila.imagen, tipo: fila.imagen_tipo } : null;
    });
}

// ---------------------------------------------------------------------------
// Visitas
// ---------------------------------------------------------------------------
function contarVisitas() {
  return baseDatos.consultar('SELECT COUNT(*) AS total FROM visitas')
    .then(function (resultado) { return resultado.filas[0].total; });
}

function existeVisita(idVisita) {
  return baseDatos.consultar('SELECT 1 AS existe FROM visitas WHERE id_visita = $1', [idVisita])
    .then(function (resultado) { return resultado.filas.length > 0; });
}

const SQL_INSERTAR_VISITA = `
  INSERT INTO visitas (id_visita, id_tienda, id_preventista, fecha_creacion, documento)
  VALUES ($1, $2, $3, $4, $5::jsonb)
  ON CONFLICT (id_visita) DO NOTHING
  RETURNING id_visita`;

// DEFENSA: el descuento y la comprobación van en UNA sola sentencia. Si dos preventistas piden las últimas
// piezas al mismo tiempo, PostgreSQL bloquea la fila: el segundo ya no encuentra stock suficiente y no se
// actualiza nada (así el inventario nunca queda negativo, aunque la validación previa haya pasado).
const SQL_DESCONTAR_STOCK = `
  UPDATE productos
  SET stock_disponible = stock_disponible - $2
  WHERE sku = $1 AND stock_disponible >= $2
  RETURNING sku`;

/** Piezas pedidas por SKU en la visita: { 'DUL-001': 24, ... }. Una visita sin pedido regresa {}. */
function piezasPorSku(visita) {
  const piezas = {};
  const items = visita.pedido && Array.isArray(visita.pedido.items) ? visita.pedido.items : [];
  items.forEach(function (item) {
    piezas[item.sku] = (piezas[item.sku] || 0) + Number(item.cantidad);
  });
  return piezas;
}

/** Resta `piezas` al inventario de `sku`; si no alcanza lanza un error con codigo STOCK_INSUFICIENTE. */
function descontarStock(tx, sku, piezas) {
  return tx.consultar(SQL_DESCONTAR_STOCK, [sku, piezas]).then(function (resultado) {
    if (resultado.filas.length > 0) { return; }
    const error = new Error('Ya no alcanza el inventario de ' + sku + ' para surtir ' + piezas + ' piezas.');
    error.codigo = CODIGO_STOCK_INSUFICIENTE;
    error.sku = sku;
    throw error;
  });
}

/**
 * Guarda la visita completa y descuenta del inventario las piezas del pedido, TODO en una transacción:
 * o se guardan la visita y el descuento, o no se guarda nada.
 * DEFENSA (idempotencia): la llave primaria (id_visita) con ON CONFLICT DO NOTHING no inserta un duplicado ni
 * siquiera si dos POST llegan al mismo tiempo, y el stock solo se descuenta cuando la visita SÍ se creó;
 * por eso un reenvío de la misma visita nunca descuenta dos veces.
 * @param {Object} visita visita ya revalidada (con el pedido recalculado)
 * @returns {Promise<boolean>} true si se creó; false si el idVisita ya existía.
 * @throws error con `codigo === 'STOCK_INSUFICIENTE'` si otra venta se llevó las piezas mientras tanto.
 */
function guardarVisitaDescontandoStock(visita) {
  const parametros = [visita.idVisita, visita.idTienda, visita.idPreventista || null, visita.fechaCreacion, JSON.stringify(visita)];
  return baseDatos.transaccion(function (tx) {
    return tx.consultar(SQL_INSERTAR_VISITA, parametros).then(function (resultado) {
      if (resultado.filas.length === 0) { return false; }
      const piezas = piezasPorSku(visita);
      // Orden alfabético fijo: dos transacciones que piden los mismos SKU no se bloquean entre sí (deadlock).
      return Object.keys(piezas).sort().reduce(function (cadena, sku) {
        return cadena.then(function () { return descontarStock(tx, sku, piezas[sku]); });
      }, Promise.resolve()).then(function () { return true; });
    });
  });
}

function obtenerVisita(idVisita) {
  return baseDatos.consultar('SELECT documento FROM visitas WHERE id_visita = $1', [idVisita])
    .then(function (resultado) { return resultado.filas.length ? resultado.filas[0].documento : null; });
}

/**
 * Listado SIN fotos: PostgreSQL quita del JSONB la foto del exhibidor y la selfie del Plan B, y avisa si
 * había alguna (tieneFoto / tieneSelfie). Así el listado no manda cientos de KB por visita.
 */
function listarVisitas(fecha) {
  const filtroDia = fecha ? 'WHERE (fecha_creacion AT TIME ZONE $2)::date = $1::date' : '';
  const sql = `
    SELECT ((documento #- '${RUTA_FOTO}') #- '${RUTA_SELFIE}') AS documento,
           (documento #>> '${RUTA_FOTO}') IS NOT NULL AS "tieneFoto",
           (documento #>> '${RUTA_SELFIE}') IS NOT NULL AS "tieneSelfie"
    FROM visitas ${filtroDia}
    ORDER BY fecha_creacion`;
  const parametros = fecha ? [fecha, ZONA_HORARIA] : [];
  return baseDatos.consultar(sql, parametros).then(function (resultado) {
    return resultado.filas.map(function (fila) {
      const visita = fila.documento;
      if (visita.observacionesAnaquel) {
        visita.observacionesAnaquel.tieneFoto = fila.tieneFoto;
        visita.observacionesAnaquel.evidenciaFotoBase64 = null;
      }
      if (visita.registroVisita && visita.registroVisita.planB) {
        visita.registroVisita.planB.tieneSelfie = fila.tieneSelfie;
        visita.registroVisita.planB.selfieBase64 = null;
      }
      return visita;
    });
  });
}

/**
 * Suma los totales de los pedidos a crédito ya guardados para una tienda.
 * DEFENSA RN-04: el `limiteCredito` del catálogo es el TOPE acumulado; cada pedido a crédito baja
 * lo que la tienda puede volver a pedir a crédito. Esta suma se descuenta antes de validar en el POST.
 * `idVisitaExcluir` evita contar la propia visita si llega un reenvío con el mismo idVisita.
 * @param {string} idTienda
 * @param {string} [idVisitaExcluir]
 * @returns {Promise<number>} total adeudado en pesos (0 si no hay pedidos a crédito)
 */
function sumarCreditoUsado(idTienda, idVisitaExcluir) {
  const sql = `
    SELECT COALESCE(SUM((documento -> 'pedido' ->> 'totalPedido')::numeric), 0) AS total
    FROM visitas
    WHERE id_tienda = $1
      AND documento -> 'pedido' ->> 'metodoPago' = 'credito'
      AND id_visita <> COALESCE($2, '')`;
  return baseDatos.consultar(sql, [idTienda, idVisitaExcluir || null])
    .then(function (resultado) { return Number(resultado.filas[0].total) || 0; });
}

/** Partidas (items) de todos los pedidos del día, para sumar por SKU en el consolidado. */
function obtenerItemsDelDia(fecha) {
  const sql = `
    SELECT documento -> 'pedido' -> 'items' AS items
    FROM visitas
    WHERE (fecha_creacion AT TIME ZONE $2)::date = $1::date
      AND jsonb_typeof(documento -> 'pedido' -> 'items') = 'array'
    ORDER BY fecha_creacion`;
  return baseDatos.consultar(sql, [fecha, ZONA_HORARIA]).then(function (resultado) {
    return resultado.filas.map(function (fila) { return fila.items; });
  });
}

module.exports = {
  obtenerEstablecimientos: obtenerEstablecimientos,
  obtenerEstablecimiento: obtenerEstablecimiento,
  obtenerProductos: obtenerProductos,
  obtenerProductosPorSku: obtenerProductosPorSku,
  obtenerNombresPorSku: obtenerNombresPorSku,
  obtenerImagen: obtenerImagen,
  contarVisitas: contarVisitas,
  existeVisita: existeVisita,
  guardarVisitaDescontandoStock: guardarVisitaDescontandoStock,
  CODIGO_STOCK_INSUFICIENTE: CODIGO_STOCK_INSUFICIENTE,
  obtenerVisita: obtenerVisita,
  listarVisitas: listarVisitas,
  obtenerItemsDelDia: obtenerItemsDelDia,
  sumarCreditoUsado: sumarCreditoUsado
};
