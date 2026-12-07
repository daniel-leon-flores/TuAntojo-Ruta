/**
 * Módulo: Repositorio (db/repositorio.js)
 * Responsable: Equipo – Backend con PostgreSQL
 * Propósito: Todas las consultas SQL del backend en un solo lugar. server.js no escribe SQL:
 *            solo llama a estas funciones, que regresan objetos con los nombres EXACTOS del enunciado
 *            (idTienda, nombreTienda, precioUnitario…).
 * Requisitos que cubre: Entidades Establecimientos, Productos y RegistroVisita; idempotencia por idVisita
 */
'use strict';

const baseDatos = require('./conexion');

const ZONA_HORARIA = 'America/Mexico_City';
const RUTA_FOTO = '{observacionesAnaquel,evidenciaFotoBase64}';
const RUTA_SELFIE = '{registroVisita,planB,selfieBase64}';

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

/**
 * Guarda la visita completa. DEFENSA: la idempotencia la garantiza PostgreSQL con la llave primaria
 * (id_visita): ON CONFLICT DO NOTHING no inserta un duplicado ni siquiera si dos POST llegan al mismo tiempo.
 * @returns {Promise<boolean>} true si se creó; false si el idVisita ya existía.
 */
function guardarVisita(visita) {
  const sql = `
    INSERT INTO visitas (id_visita, id_tienda, id_preventista, fecha_creacion, documento)
    VALUES ($1, $2, $3, $4, $5::jsonb)
    ON CONFLICT (id_visita) DO NOTHING
    RETURNING id_visita`;
  const parametros = [visita.idVisita, visita.idTienda, visita.idPreventista || null, visita.fechaCreacion, JSON.stringify(visita)];
  return baseDatos.consultar(sql, parametros)
    .then(function (resultado) { return resultado.filas.length > 0; });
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
  guardarVisita: guardarVisita,
  obtenerVisita: obtenerVisita,
  listarVisitas: listarVisitas,
  obtenerItemsDelDia: obtenerItemsDelDia,
  sumarCreditoUsado: sumarCreditoUsado
};
