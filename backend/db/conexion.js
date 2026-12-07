/**
 * Módulo: Conexión compartida a PostgreSQL (db/conexion.js)
 * Responsable: Equipo – Backend con PostgreSQL
 * Propósito: Crea UN pool de conexiones con el paquete `pg` a partir de DATABASE_URL y lo expone con una
 *            interfaz sencilla en español (consultar, ejecutarScript, transaccion, cerrar) que usan el
 *            repositorio, el servidor y el script de siembra.
 * Requisitos que cubre: Persistencia en PostgreSQL
 */
'use strict';

require('../cargar-entorno');
const pg = require('pg');

const OID_INT8 = 20;      // COUNT(*) y BIGINT: pg los entrega como texto para no perder precisión
const OID_NUMERIC = 1700; // NUMERIC(10,2): precios y límites de crédito
const MAX_CONEXIONES = 5;
const TIMEOUT_CONEXION_MS = 10000;

// DEFENSA: pg devuelve NUMERIC y BIGINT como texto. Aquí los volvemos número porque en este proyecto
// los valores son pequeños (precios con 2 decimales, conteos) y así el JSON de la API trae números.
pg.types.setTypeParser(OID_INT8, Number);
pg.types.setTypeParser(OID_NUMERIC, Number);

if (!process.env.DATABASE_URL) {
  throw new Error('[DB] Falta la variable DATABASE_URL. Copia backend/.env.example a backend/.env y ajústala ' +
    '(en Render, agrégala en Environment).');
}

/**
 * ¿Hay que cifrar la conexión (TLS)? Render lo exige cuando te conectas desde fuera (host con dominio
 * completo, ej. dpg-xxxx.oregon-postgres.render.com). En local y en la red interna de Render (host sin
 * puntos) no hace falta. Se puede forzar con DATABASE_SSL=true o DATABASE_SSL=false.
 */
function necesitaTls(urlConexion) {
  if (process.env.DATABASE_SSL === 'true') { return true; }
  if (process.env.DATABASE_SSL === 'false') { return false; }
  const host = new URL(urlConexion).hostname;
  const esLocal = host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  return !esLocal && host.indexOf('.') !== -1;
}

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  // DEFENSA: rejectUnauthorized:false cifra el tráfico pero no valida el certificado del hosting
  // (aceptable en este proyecto escolar).
  ssl: necesitaTls(process.env.DATABASE_URL) ? { rejectUnauthorized: false } : false,
  max: MAX_CONEXIONES,
  connectionTimeoutMillis: TIMEOUT_CONEXION_MS
});

// Sin este manejador, una conexión inactiva que el hosting corte tumbaría todo el proceso de Node.
pool.on('error', function (error) {
  console.error('[DB] Conexión inactiva cerrada por PostgreSQL:', error.message);
});

/**
 * @param {string} sql Sentencia con parámetros $1, $2… (los valores viajan aparte: no hay inyección SQL).
 * @param {Array} [parametros]
 * @returns {Promise<{filas: Object[]}>}
 */
function consultar(sql, parametros) {
  return pool.query(sql, parametros || []).then(function (resultado) {
    return { filas: resultado.rows };
  });
}

/** Varias sentencias separadas por ";" (sin parámetros). Se usa para crear las tablas. */
function ejecutarScript(sql) {
  return pool.query(sql);
}

/**
 * Ejecuta `trabajo(tx)` dentro de BEGIN … COMMIT (o ROLLBACK si falla).
 * DEFENSA: una transacción debe usar SIEMPRE la misma conexión; por eso se pide una al pool (connect)
 * y se devuelve al terminar (release).
 */
function transaccion(trabajo) {
  return pool.connect().then(function (conexion) {
    const tx = {
      consultar: function (sql, parametros) {
        return conexion.query(sql, parametros || []).then(function (resultado) {
          return { filas: resultado.rows };
        });
      }
    };
    return conexion.query('BEGIN')
      .then(function () { return trabajo(tx); })
      .then(function (valor) {
        return conexion.query('COMMIT').then(function () { return valor; });
      })
      .catch(function (error) {
        const volverAFallar = function () { throw error; };
        return conexion.query('ROLLBACK').then(volverAFallar, volverAFallar);
      })
      .then(
        function (valor) { conexion.release(); return valor; },
        function (error) { conexion.release(); throw error; }
      );
  });
}

function cerrar() {
  return pool.end();
}

/**
 * Cuando "localhost" resuelve a IPv4 e IPv6 y ambas fallan, Node lanza un AggregateError con el mensaje
 * vacío. Esta función siempre regresa un texto que explique qué pasó.
 */
function describirError(error) {
  const interno = error.errors && error.errors[0] ? error.errors[0] : error;
  const motivo = error.message || interno.message || interno.code || 'error desconocido';
  if (interno.code === 'ECONNREFUSED') {
    return motivo + ' (¿está encendido PostgreSQL y es correcto DATABASE_URL?)';
  }
  return motivo;
}

module.exports = {
  consultar: consultar,
  ejecutarScript: ejecutarScript,
  transaccion: transaccion,
  cerrar: cerrar,
  describirError: describirError
};
