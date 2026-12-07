/**
 * Módulo: Carga de variables de entorno (cargar-entorno.js)
 * Responsable: Equipo – Backend con PostgreSQL
 * Propósito: Si existe backend/.env (solo en desarrollo; NO se sube a git) lo carga en process.env.
 *            En el hosting (Render) no hay .env: las variables se configuran en su panel.
 *            Las variables que ya existen en el sistema NO se sobrescriben.
 * Requisitos que cubre: Configuración del backend sin secretos en el código
 */
'use strict';

const fs = require('fs');
const path = require('path');

const RUTA_ENV = path.join(__dirname, '.env');

if (fs.existsSync(RUTA_ENV)) {
  if (typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(RUTA_ENV);
  } else {
    console.warn('[ENV] Tu versión de Node no puede leer .env (se necesita 20.12 o superior). Define las variables en el sistema.');
  }
}
