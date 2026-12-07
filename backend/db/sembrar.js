/**
 * Módulo: Siembra de la base de datos (db/sembrar.js)
 * Responsable: Equipo – Backend con PostgreSQL
 * Propósito: Crea las tablas (esquema.sql) y carga los registros iniciales de data/seed.json
 *            (tiendas y productos) junto con la imagen de cada producto (BYTEA): el archivo de
 *            data/imagenes/ si existe o un SVG generado en código (ver imagen-por-defecto.js).
 *            Es idempotente: se puede ejecutar varias veces (hace INSERT … ON CONFLICT DO UPDATE).
 * Requisitos que cubre: Persistencia en PostgreSQL, catálogo con ≥ 35 productos (FIFO de 30 imágenes)
 *
 * Uso:
 *   npm run sembrar          (desde backend/)   o   node db/sembrar.js
 * El servidor también la llama al arrancar: siembra solo si las tablas están vacías
 * (o siempre, con SEMBRAR_AL_ARRANCAR=true).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crearImagenPorDefecto = require('./imagen-por-defecto').crearImagenPorDefecto;

const RUTA_ESQUEMA = path.join(__dirname, 'esquema.sql');
const RUTA_SEMILLA = path.join(__dirname, '..', 'data', 'seed.json');
const DIR_IMAGENES = path.join(__dirname, '..', 'data', 'imagenes');

const TIPOS_IMAGEN = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp'
};

const SQL_UPSERT_ESTABLECIMIENTO = `
  INSERT INTO establecimientos
    (id_tienda, nombre_tienda, propietario, direccion, latitud_ref, longitud_ref, limite_credito, activo)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
  ON CONFLICT (id_tienda) DO UPDATE SET
    nombre_tienda = EXCLUDED.nombre_tienda, propietario = EXCLUDED.propietario,
    direccion = EXCLUDED.direccion, latitud_ref = EXCLUDED.latitud_ref,
    longitud_ref = EXCLUDED.longitud_ref, limite_credito = EXCLUDED.limite_credito,
    activo = EXCLUDED.activo`;

const SQL_UPSERT_PRODUCTO = `
  INSERT INTO productos
    (sku, nombre, categoria, precio_unitario, precio_mayoreo, minimo_mayoreo, stock_disponible, imagen, imagen_tipo)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
  ON CONFLICT (sku) DO UPDATE SET
    nombre = EXCLUDED.nombre, categoria = EXCLUDED.categoria,
    precio_unitario = EXCLUDED.precio_unitario, precio_mayoreo = EXCLUDED.precio_mayoreo,
    minimo_mayoreo = EXCLUDED.minimo_mayoreo, stock_disponible = EXCLUDED.stock_disponible,
    imagen = EXCLUDED.imagen, imagen_tipo = EXCLUDED.imagen_tipo`;

function leerSemilla() {
  return JSON.parse(fs.readFileSync(RUTA_SEMILLA, 'utf8'));
}

/**
 * Imagen del producto: el archivo de data/imagenes/ si existe (esa carpeta no se sube a git) o, si no,
 * un SVG generado en código. DEFENSA: así el repositorio queda ligero y Render siembra sin archivos.
 */
function leerImagenDelProducto(producto) {
  const rutaImagen = path.join(DIR_IMAGENES, producto.archivoImagen || '');
  if (!producto.archivoImagen || !fs.existsSync(rutaImagen)) {
    return { datos: crearImagenPorDefecto(producto), tipo: TIPOS_IMAGEN['.svg'] };
  }
  const tipo = TIPOS_IMAGEN[path.extname(rutaImagen).toLowerCase()];
  if (!tipo) {
    throw new Error('[SEED] ' + producto.sku + ': formato de imagen no soportado (' + producto.archivoImagen + ')');
  }
  return { datos: fs.readFileSync(rutaImagen), tipo: tipo };
}

function parametrosEstablecimiento(tienda) {
  return [tienda.idTienda, tienda.nombreTienda, tienda.propietario, tienda.direccion,
    tienda.latitudRef, tienda.longitudRef, tienda.limiteCredito, tienda.activo];
}

function parametrosProducto(producto) {
  const imagen = leerImagenDelProducto(producto);
  return [producto.sku, producto.nombre, producto.categoria, producto.precioUnitario, producto.precioMayoreo,
    producto.minimoMayoreo, producto.stockDisponible, imagen.datos, imagen.tipo];
}

/** Ejecuta la misma sentencia una vez por cada lista de parámetros, de una en una. */
function ejecutarEnSecuencia(tx, sql, listaParametros) {
  return listaParametros.reduce(function (cadena, parametros) {
    return cadena.then(function () { return tx.consultar(sql, parametros); });
  }, Promise.resolve());
}

function aplicarEsquema(cliente) {
  return cliente.ejecutarScript(fs.readFileSync(RUTA_ESQUEMA, 'utf8'));
}

/**
 * Carga tiendas, productos e imágenes en UNA transacción: o entra todo o no entra nada.
 * @returns {Promise<{establecimientos: number, productos: number}>}
 */
function sembrar(cliente) {
  return Promise.resolve()
    .then(function () {
      const semilla = leerSemilla();
      return {
        establecimientos: semilla.establecimientos.map(parametrosEstablecimiento),
        productos: semilla.productos.map(parametrosProducto)
      };
    })
    .then(function (filas) {
      return cliente.transaccion(function (tx) {
        return ejecutarEnSecuencia(tx, SQL_UPSERT_ESTABLECIMIENTO, filas.establecimientos)
          .then(function () { return ejecutarEnSecuencia(tx, SQL_UPSERT_PRODUCTO, filas.productos); });
      }).then(function () {
        return { establecimientos: filas.establecimientos.length, productos: filas.productos.length };
      });
    });
}

/**
 * Se llama al arrancar el servidor: crea las tablas y siembra si hace falta.
 * @param {boolean} forzarSiembra true = recargar la semilla aunque las tablas ya tengan datos.
 * @returns {Promise<{sembrada: boolean, establecimientos?: number, productos?: number}>}
 */
function prepararBaseDeDatos(cliente, forzarSiembra) {
  return aplicarEsquema(cliente)
    .then(function () {
      return cliente.consultar('SELECT (SELECT COUNT(*) FROM establecimientos) AS tiendas, ' +
        '(SELECT COUNT(*) FROM productos) AS productos');
    })
    .then(function (resultado) {
      const hayDatos = resultado.filas[0].tiendas > 0 && resultado.filas[0].productos > 0;
      if (hayDatos && !forzarSiembra) { return { sembrada: false }; }
      return sembrar(cliente).then(function (conteo) {
        return { sembrada: true, establecimientos: conteo.establecimientos, productos: conteo.productos };
      });
    });
}

module.exports = { prepararBaseDeDatos: prepararBaseDeDatos, sembrar: sembrar, aplicarEsquema: aplicarEsquema };

if (require.main === module) {
  const cliente = require('./conexion');
  aplicarEsquema(cliente)
    .then(function () { return sembrar(cliente); })
    .then(function (conteo) {
      console.log('[SEED] Listo: ' + conteo.establecimientos + ' tiendas y ' + conteo.productos + ' productos (con imagen) en PostgreSQL.');
      return cliente.cerrar();
    })
    .catch(function (error) {
      console.error('[SEED] No se pudo sembrar la base de datos:', cliente.describirError(error));
      process.exitCode = 1;
      return cliente.cerrar();
    });
}
