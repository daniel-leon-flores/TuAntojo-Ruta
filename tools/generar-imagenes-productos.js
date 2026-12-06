/**
 * Módulo: Generador de imágenes de productos
 * Responsable: Equipo (Fase 0)
 * Propósito: Crea una imagen SVG por producto de backend/data/seed.json (nombre del dulce, color y
 *            figura por categoría) y el placeholder que el Service Worker muestra sin red.
 *            Hay ≥ 35 productos para poder demostrar la expulsión FIFO de 30 imágenes.
 *            Las imágenes se pueden reemplazar por fotos reales conservando el mismo nombre.
 * Requisitos que cubre: 4.B (caché de imágenes con FIFO), entidad Productos (imagenUrl)
 *
 * Uso: node tools/generar-imagenes-productos.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const SEMILLA = path.join(RAIZ, 'backend', 'data', 'seed.json');
const DIR_SALIDA = path.join(RAIZ, 'img', 'productos');

// Color principal, color de fondo y figura de cada categoría.
const CATEGORIAS = {
  Amaranto:   { color: '#B8860B', fondo: '#FFF4D6', figura: 'barra' },
  Coco:       { color: '#7A5C3E', fondo: '#F6EFE6', figura: 'circulo' },
  Leche:      { color: '#A0522D', fondo: '#FDEBDD', figura: 'cuadro' },
  Tamarindo:  { color: '#A3264A', fondo: '#FDE3EA', figura: 'rollo' },
  Obleas:     { color: '#D63384', fondo: '#FFE3F1', figura: 'oblea' },
  Cacahuate:  { color: '#9C5A1C', fondo: '#FBEBDA', figura: 'barra' },
  Frutas:     { color: '#D9480F', fondo: '#FFE8D9', figura: 'cuadro' },
  Piloncillo: { color: '#6B3E14', fondo: '#F3E6D8', figura: 'cono' }
};
const CATEGORIA_POR_DEFECTO = { color: '#C2185B', fondo: '#FFE3EE', figura: 'circulo' };

function escaparXml(texto) {
  return String(texto)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

/** Parte el nombre en renglones de máximo `maximo` caracteres (sin cortar palabras). */
function partirEnRenglones(texto, maximo) {
  const renglones = [];
  let actual = '';
  texto.split(/\s+/).forEach(function (palabra) {
    const prueba = actual ? actual + ' ' + palabra : palabra;
    if (prueba.length > maximo && actual) {
      renglones.push(actual);
      actual = palabra;
    } else {
      actual = prueba;
    }
  });
  if (actual) { renglones.push(actual); }
  return renglones.slice(0, 3);
}

/** Figura sencilla centrada en (150, 120) según la categoría. */
function dibujarFigura(tipo, color) {
  switch (tipo) {
    case 'barra':
      return '<rect x="70" y="92" width="160" height="56" rx="14" fill="' + color + '"/>' +
        '<g fill="#ffffff" opacity="0.35"><circle cx="100" cy="110" r="5"/><circle cx="130" cy="128" r="5"/>' +
        '<circle cx="160" cy="108" r="5"/><circle cx="190" cy="130" r="5"/><circle cx="210" cy="112" r="4"/></g>';
    case 'cuadro':
      return '<rect x="100" y="70" width="100" height="100" rx="16" fill="' + color + '"/>' +
        '<rect x="114" y="84" width="72" height="20" rx="8" fill="#ffffff" opacity="0.3"/>';
    case 'rollo':
      return '<rect x="66" y="98" width="168" height="44" rx="22" fill="' + color + '"/>' +
        '<circle cx="88" cy="120" r="16" fill="#ffffff" opacity="0.25"/>' +
        '<circle cx="88" cy="120" r="7" fill="' + color + '"/>';
    case 'oblea':
      return '<circle cx="150" cy="120" r="58" fill="' + color + '" opacity="0.85"/>' +
        '<circle cx="150" cy="120" r="44" fill="none" stroke="#ffffff" stroke-width="4" stroke-dasharray="6 8" opacity="0.6"/>';
    case 'cono':
      return '<path d="M150 62 L204 170 L96 170 Z" fill="' + color + '"/>' +
        '<path d="M150 82 L166 116 L134 116 Z" fill="#ffffff" opacity="0.25"/>';
    default: // círculo envuelto (dulce clásico)
      return '<path d="M96 120 L64 96 L64 144 Z M204 120 L236 96 L236 144 Z" fill="' + color + '" opacity="0.7"/>' +
        '<circle cx="150" cy="120" r="54" fill="' + color + '"/>' +
        '<path d="M118 92 Q150 120 182 92" stroke="#ffffff" stroke-width="6" fill="none" opacity="0.35"/>';
  }
}

function crearSvgProducto(producto) {
  const estilo = CATEGORIAS[producto.categoria] || CATEGORIA_POR_DEFECTO;
  const renglones = partirEnRenglones(producto.nombre, 17);
  const inicioY = 222 - (renglones.length - 1) * 14;
  const textoNombre = renglones.map(function (renglon, i) {
    return '<text x="150" y="' + (inicioY + i * 28) + '" text-anchor="middle" font-size="22" font-weight="700" fill="#2B1B12">' +
      escaparXml(renglon) + '</text>';
  }).join('');

  return '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300" viewBox="0 0 300 300" role="img" aria-label="' +
    escaparXml(producto.nombre) + '">' +
    '<rect width="300" height="300" rx="24" fill="' + estilo.fondo + '"/>' +
    '<rect x="16" y="16" width="120" height="28" rx="14" fill="' + estilo.color + '"/>' +
    '<text x="76" y="35" text-anchor="middle" font-family="system-ui, sans-serif" font-size="14" font-weight="700" fill="#ffffff">' +
    escaparXml(producto.categoria) + '</text>' +
    '<text x="284" y="35" text-anchor="end" font-family="monospace" font-size="13" fill="#6B5A4E">' + escaparXml(producto.sku) + '</text>' +
    '<g font-family="system-ui, sans-serif">' + dibujarFigura(estilo.figura, estilo.color) + textoNombre + '</g>' +
    '</svg>\n';
}

function crearSvgPlaceholder() {
  return '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300" viewBox="0 0 300 300" role="img" aria-label="Imagen no disponible sin conexión">' +
    '<rect width="300" height="300" rx="24" fill="#EFE7E1"/>' +
    '<path d="M108 120 L80 100 L80 140 Z M192 120 L220 100 L220 140 Z" fill="#B9A89C"/>' +
    '<circle cx="150" cy="120" r="44" fill="#B9A89C"/>' +
    '<g font-family="system-ui, sans-serif" fill="#5E4B3F" text-anchor="middle">' +
    '<text x="150" y="208" font-size="20" font-weight="700">Imagen no disponible</text>' +
    '<text x="150" y="236" font-size="16">sin conexión</text></g>' +
    '</svg>\n';
}

// ---------------------------------------------------------------------------
const semilla = JSON.parse(fs.readFileSync(SEMILLA, 'utf8'));
fs.mkdirSync(DIR_SALIDA, { recursive: true });

let errores = 0;
semilla.productos.forEach(function (producto) {
  const nombreArchivo = producto.sku.toLowerCase() + '.svg';
  const esperado = './img/productos/' + nombreArchivo;
  if (producto.imagenUrl !== esperado) {
    console.error('✘ ' + producto.sku + ': imagenUrl debería ser ' + esperado + ' (es ' + producto.imagenUrl + ')');
    errores++;
  }
  fs.writeFileSync(path.join(DIR_SALIDA, nombreArchivo), crearSvgProducto(producto), 'utf8');
});
fs.writeFileSync(path.join(RAIZ, 'img', 'placeholder-producto.svg'), crearSvgPlaceholder(), 'utf8');

console.log('✔ ' + semilla.productos.length + ' imágenes en img/productos/ + img/placeholder-producto.svg');
process.exit(errores ? 1 : 0);
