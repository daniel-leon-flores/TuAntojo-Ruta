/**
 * Módulo: Verificador de rutas, precaché y manifest
 * Responsable: Integrante 1 – App Shell y Cache API
 * Propósito: Evitar los dos errores que más rompen una PWA en GitHub Pages:
 *   - un 404 en el precaché (cache.addAll falla completo y el SW NO se instala), y
 *   - un archivo del App Shell que se olvidó precachear (en modo avión esa parte no carga).
 * Revisa:
 *   1. ARCHIVOS_APP_SHELL de sw.js: empiezan con "./", existen y no se repiten.
 *   2. Todo archivo de css/, js/, views/ e img/icons/ está en el precaché.
 *   3. Cada <script src> / <link href> relativo de index.html existe y su JS está precacheado.
 *   4. manifest.json: campos obligatorios, íconos y capturas existen y su tamaño REAL (leído del PNG)
 *      coincide con el declarado; hay ícono maskable y capturas wide + narrow.
 *   5. Cada cadena './algo.ext' en el frontend (JS/HTML) apunta a un archivo existente.
 *   6. Cada imagenUrl de backend/data/seed.json existe.
 * Requisitos que cubre: 4.A, 4.B, Entregable 2 (sin errores 404 ni advertencias en DevTools)
 *
 * Uso: node tools/verificar-rutas.js   (sale con código 1 si encuentra problemas)
 */
'use strict';

const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const errores = [];
const avisos = [];

function error(mensaje) { errores.push(mensaje); }
function existe(rutaRelativa) {
  const limpia = rutaRelativa.replace(/^\.\//, '').split('#')[0].split('?')[0];
  if (limpia === '') { return fs.existsSync(path.join(RAIZ, 'index.html')); }
  return fs.existsSync(path.join(RAIZ, limpia)) && fs.statSync(path.join(RAIZ, limpia)).isFile();
}
function leer(rutaRelativa) { return fs.readFileSync(path.join(RAIZ, rutaRelativa), 'utf8'); }

/** Quita renglones de comentario (// ..., /* ..., * ...) para no revisar código comentado (ej. TODOs). */
function sinComentarios(codigo) {
  return codigo.split(/\r?\n/).filter(function (linea) { return !/^\s*(\/\/|\/\*|\*)/.test(linea); }).join('\n');
}

function listar(carpeta) {
  const absoluta = path.join(RAIZ, carpeta);
  if (!fs.existsSync(absoluta)) { return []; }
  let resultado = [];
  fs.readdirSync(absoluta, { withFileTypes: true }).forEach(function (e) {
    const relativa = carpeta + '/' + e.name;
    if (e.isDirectory()) { resultado = resultado.concat(listar(relativa)); } else { resultado.push('./' + relativa); }
  });
  return resultado;
}

// ---------------------------------------------------------------------------
// 1 y 2. Precaché de sw.js
// ---------------------------------------------------------------------------
const sw = leer('sw.js');
const bloque = sw.match(/const\s+ARCHIVOS_APP_SHELL\s*=\s*\[([\s\S]*?)\];/);
let precache = [];
if (!bloque) {
  error('sw.js: no se encontró el arreglo ARCHIVOS_APP_SHELL');
} else {
  precache = (bloque[1].match(/['"][^'"]+['"]/g) || []).map(function (s) { return s.slice(1, -1); });
  const vistos = {};
  precache.forEach(function (ruta) {
    if (ruta.indexOf('./') !== 0) { error('Precaché: "' + ruta + '" debe empezar con "./"'); }
    if (!existe(ruta)) { error('Precaché: "' + ruta + '" NO existe (cache.addAll fallaría y el SW no se instalaría)'); }
    if (vistos[ruta]) { error('Precaché: "' + ruta + '" está repetido'); }
    vistos[ruta] = true;
  });

  const obligatorios = ['./index.html', './manifest.json', './img/placeholder-producto.svg']
    .concat(listar('css'), listar('js'), listar('views'), listar('img/icons'));
  obligatorios.forEach(function (ruta) {
    if (!vistos[ruta]) { error('Precaché: falta "' + ruta + '" en ARCHIVOS_APP_SHELL de sw.js (no cargará sin red)'); }
  });
}

// importScripts del SW
(sinComentarios(sw).match(/importScripts\(([^)]*)\)/g) || []).forEach(function (llamada) {
  (llamada.match(/['"][^'"]+['"]/g) || []).forEach(function (s) {
    const ruta = s.slice(1, -1);
    if (!existe(ruta)) { error('sw.js importScripts: "' + ruta + '" no existe'); }
  });
});

// ---------------------------------------------------------------------------
// 3. index.html
// ---------------------------------------------------------------------------
const html = leer('index.html');
const referencias = html.match(/(src|href)="[^"]+"/g) || [];
referencias.forEach(function (atributo) {
  const ruta = atributo.replace(/^(src|href)="/, '').replace(/"$/, '');
  if (ruta.charAt(0) === '#' || /^(https?:|mailto:|data:)/.test(ruta)) { return; }
  if (ruta.indexOf('./') !== 0) { error('index.html: "' + ruta + '" debe ser relativa con "./"'); return; }
  if (!existe(ruta)) { error('index.html: "' + ruta + '" no existe (404)'); }
});
(html.match(/<script[^>]*\ssrc="[^"]+"[^>]*>/g) || []).forEach(function (etiqueta) {
  const ruta = etiqueta.match(/src="([^"]+)"/)[1];
  if (!/\sdefer\b/.test(etiqueta)) { error('index.html: <script src="' + ruta + '"> debe llevar defer'); }
  if (precache.indexOf(ruta) === -1) { error('index.html carga "' + ruta + '" pero no está en el precaché'); }
});
['rel="manifest"', 'rel="apple-touch-icon"', 'name="viewport"', 'name="theme-color"',
  'name="apple-mobile-web-app-capable"', 'name="mobile-web-app-capable"',
  'name="apple-mobile-web-app-status-bar-style"', 'name="apple-mobile-web-app-title"'].forEach(function (marca) {
  if (html.indexOf(marca) === -1) { error('index.html: falta la etiqueta con ' + marca); }
});

// ---------------------------------------------------------------------------
// 4. manifest.json
// ---------------------------------------------------------------------------
function dimensionesPNG(rutaRelativa) {
  const datos = fs.readFileSync(path.join(RAIZ, rutaRelativa.replace(/^\.\//, '')));
  const firma = '89504e470d0a1a0a';
  if (datos.slice(0, 8).toString('hex') !== firma) { return null; }
  return datos.readUInt32BE(16) + 'x' + datos.readUInt32BE(20);
}

const manifest = JSON.parse(leer('manifest.json'));
['id', 'name', 'short_name', 'description', 'lang', 'start_url', 'scope', 'display', 'theme_color',
  'background_color', 'icons', 'screenshots'].forEach(function (campo) {
  if (!manifest[campo]) { error('manifest.json: falta "' + campo + '"'); }
});
if (manifest.display !== 'standalone') { error('manifest.json: display debe ser "standalone"'); }
if (manifest.start_url !== './index.html') { error('manifest.json: start_url debe ser "./index.html"'); }
if (manifest.scope !== './') { error('manifest.json: scope debe ser "./"'); }

function revisarImagenes(lista, etiqueta) {
  (lista || []).forEach(function (img) {
    if (!existe(img.src)) { error('manifest ' + etiqueta + ': "' + img.src + '" no existe'); return; }
    const real = dimensionesPNG(img.src);
    if (!real) { error('manifest ' + etiqueta + ': "' + img.src + '" no es un PNG real'); return; }
    if (real !== img.sizes) {
      error('manifest ' + etiqueta + ': "' + img.src + '" declara ' + img.sizes + ' pero mide ' + real);
    }
  });
}
revisarImagenes(manifest.icons, 'icons');
revisarImagenes(manifest.screenshots, 'screenshots');

const tamanosAny = (manifest.icons || []).filter(function (i) { return (i.purpose || 'any').indexOf('any') !== -1; })
  .map(function (i) { return i.sizes; });
['192x192', '512x512'].forEach(function (t) {
  if (tamanosAny.indexOf(t) === -1) { error('manifest.json: falta ícono ' + t + ' con purpose "any"'); }
});
if (!(manifest.icons || []).some(function (i) { return (i.purpose || '').indexOf('maskable') !== -1; })) {
  error('manifest.json: falta un ícono con purpose "maskable"');
}
['wide', 'narrow'].forEach(function (formato) {
  if (!(manifest.screenshots || []).some(function (s) { return s.form_factor === formato; })) {
    error('manifest.json: falta una captura con form_factor "' + formato + '"');
  }
});
const appleIcon = (html.match(/rel="apple-touch-icon" href="([^"]+)"/) || [])[1];
if (appleIcon && existe(appleIcon) && dimensionesPNG(appleIcon) !== '180x180') {
  avisos.push('apple-touch-icon debería medir 180x180 (mide ' + dimensionesPNG(appleIcon) + ')');
}

// ---------------------------------------------------------------------------
// 5. Cadenas './algo.ext' en JS y HTML del frontend
// ---------------------------------------------------------------------------
const archivosFrontend = ['./index.html', './sw.js'].concat(listar('js'), listar('views'))
  .filter(function (r) { return /\.(js|html)$/.test(r); });
// require('./x.js') es la excepción: Node lo resuelve desde la carpeta del ARCHIVO, no desde la raíz
// del sitio (ej. js/reglas-negocio.js hace require('./config.js') → js/config.js).
const PATRON_REQUIRE = /require\(\s*['"](\.\/[^'"]+)['"]\s*\)/g;

archivosFrontend.forEach(function (archivo) {
  const relativo = archivo.replace(/^\.\//, '');
  let contenido = sinComentarios(leer(relativo));

  contenido = contenido.replace(PATRON_REQUIRE, function (llamada, ruta) {
    const rutaDesdeRaiz = path.posix.join(path.posix.dirname(relativo), ruta);
    if (!existe(rutaDesdeRaiz)) { error(archivo + ': require("' + ruta + '") no existe (' + rutaDesdeRaiz + ')'); }
    return ''; // ya se revisó: que no la vuelva a revisar el patrón general
  });

  (contenido.match(/['"]\.\/[^'"\s]+\.(html|js|css|json|png|svg|jpg)['"]/g) || []).forEach(function (cadena) {
    const ruta = cadena.slice(1, -1);
    if (!existe(ruta)) { error(archivo + ': referencia a "' + ruta + '" que no existe'); }
  });
});

// ---------------------------------------------------------------------------
// 6. Imágenes del catálogo semilla
// ---------------------------------------------------------------------------
const semilla = JSON.parse(leer('backend/data/seed.json'));
(semilla.productos || []).forEach(function (p) {
  if (!existe(p.imagenUrl)) { error('seed.json: ' + p.sku + ' imagenUrl "' + p.imagenUrl + '" no existe'); }
});
if ((semilla.productos || []).length <= 30) {
  avisos.push('Hay ' + semilla.productos.length + ' productos: se necesitan más de 30 para demostrar el FIFO');
}

// ---------------------------------------------------------------------------
avisos.forEach(function (a) { console.log('  ⚠ ' + a); });
if (errores.length) {
  console.log('✘ verificar-rutas: ' + errores.length + ' problema(s):');
  errores.forEach(function (e) { console.log('  ✗ ' + e); });
  process.exit(1);
}
console.log('✔ verificar-rutas: ' + precache.length + ' archivos en el precaché, todos existen; manifest e íconos correctos; ' +
  (semilla.productos || []).length + ' imágenes de productos.');
