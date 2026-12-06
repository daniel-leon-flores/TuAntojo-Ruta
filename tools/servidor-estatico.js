/**
 * Módulo: Servidor estático de desarrollo
 * Responsable: Equipo (Fase 0)
 * Propósito: Sirve el frontend en http://localhost:5050/tuantojo-ruta/ para SIMULAR GitHub Pages,
 *            que publica el sitio en un subdirectorio (https://<usuario>.github.io/<repo>/).
 *            Si alguien escribe una ruta absoluta ("/js/app.js"), aquí falla igual que en producción.
 *            localhost cuenta como contexto seguro, así que el Service Worker funciona sin HTTPS.
 * Requisitos que cubre: Restricción 3 (rutas relativas bajo un subdirectorio)
 *
 * Uso: node tools/servidor-estatico.js   (otro puerto: PUERTO=5051 node tools/servidor-estatico.js)
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const PUERTO = Number(process.env.PUERTO) || 5050;
const PREFIJO = '/tuantojo-ruta/';
const RAIZ = path.join(__dirname, '..');

const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.md': 'text/plain; charset=utf-8'
};

// Carpetas que no se publican (equivalente a no subirlas a Pages o a que no sirvan al navegador).
const BLOQUEADAS = ['.git', 'node_modules', 'backend/data'];

function responder(res, codigo, texto) {
  res.writeHead(codigo, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(texto);
}

http.createServer(function (req, res) {
  const ruta = decodeURIComponent(req.url.split('?')[0]);

  if (ruta === '/' || ruta === PREFIJO.slice(0, -1)) {
    res.writeHead(302, { Location: PREFIJO });
    return res.end();
  }
  if (ruta.indexOf(PREFIJO) !== 0) {
    return responder(res, 404, '404 – fuera de ' + PREFIJO + ' (¿una ruta absoluta?): ' + ruta);
  }

  const relativa = path.normalize(ruta.slice(PREFIJO.length)).replace(/^([\\/])+/, '');
  const relativaPosix = relativa.split(path.sep).join('/');
  if (relativa.indexOf('..') === 0 || BLOQUEADAS.some(function (b) { return relativaPosix.indexOf(b) === 0; })) {
    return responder(res, 403, '403');
  }

  let archivo = path.join(RAIZ, relativa);
  fs.stat(archivo, function (errorStat, info) {
    if (!errorStat && info.isDirectory()) {
      archivo = path.join(archivo, 'index.html');
    }
    fs.readFile(archivo, function (errorLectura, contenido) {
      if (errorLectura) {
        console.log('404  ' + ruta);
        return responder(res, 404, '404 – no existe: ' + ruta);
      }
      res.writeHead(200, {
        'Content-Type': TIPOS[path.extname(archivo).toLowerCase()] || 'application/octet-stream',
        // En desarrollo se pide revalidar siempre (GitHub Pages usa max-age=600).
        'Cache-Control': 'no-cache'
      });
      res.end(contenido);
    });
  });
}).on('error', function (error) {
  if (error.code === 'EADDRINUSE') {
    console.error('El puerto ' + PUERTO + ' está ocupado por otro programa. Usa otro: PUERTO=5051 node tools/servidor-estatico.js');
    process.exit(1);
  }
  throw error;
}).listen(PUERTO, function () {
  console.log('Frontend (simulando GitHub Pages) en http://localhost:' + PUERTO + PREFIJO);
});
