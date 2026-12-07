/**
 * Módulo: Imagen por defecto de producto (db/imagen-por-defecto.js)
 * Responsable: Equipo – Backend con PostgreSQL
 * Propósito: Genera en código un SVG (categoría, nombre y SKU) para los productos que no tienen archivo en
 *            data/imagenes/. Así el repositorio no necesita guardar imágenes y la siembra funciona igual
 *            en tu computadora y en Render. Si pones un archivo con el nombre de `archivoImagen`, tiene prioridad.
 * Requisitos que cubre: Catálogo con imagen por producto (GET /api/imagenes/:sku)
 */
'use strict';

const MAX_CARACTERES_POR_RENGLON = 17;
const MAX_RENGLONES = 3;

// Color de la etiqueta y fondo por categoría; las categorías nuevas usan el color de COLORES_POR_DEFECTO.
const COLORES_POR_CATEGORIA = {
  Amaranto: { color: '#B8860B', fondo: '#FFF4D6' },
  Coco: { color: '#7A5C3E', fondo: '#F6EFE6' },
  Leche: { color: '#A0522D', fondo: '#FDEBDD' },
  Tamarindo: { color: '#A3264A', fondo: '#FDE3EA' },
  Obleas: { color: '#D63384', fondo: '#FFE3F1' },
  Cacahuate: { color: '#9C5A1C', fondo: '#FBEBDA' },
  Frutas: { color: '#D9480F', fondo: '#FFE8D9' },
  Piloncillo: { color: '#6B3E14', fondo: '#F3E6D8' }
};
const COLORES_POR_DEFECTO = { color: '#C2185B', fondo: '#FFE3EE' };

function escaparXml(texto) {
  return String(texto)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

/** Parte el nombre en renglones sin cortar palabras. */
function partirEnRenglones(texto) {
  const renglones = [];
  let actual = '';
  texto.split(/\s+/).forEach(function (palabra) {
    const prueba = actual ? actual + ' ' + palabra : palabra;
    if (prueba.length > MAX_CARACTERES_POR_RENGLON && actual) {
      renglones.push(actual);
      actual = palabra;
    } else {
      actual = prueba;
    }
  });
  renglones.push(actual);
  return renglones.slice(0, MAX_RENGLONES);
}

function dibujarDulce(color) {
  return '<path d="M96 120 L64 96 L64 144 Z M204 120 L236 96 L236 144 Z" fill="' + color + '" opacity="0.7"/>' +
    '<circle cx="150" cy="120" r="54" fill="' + color + '"/>' +
    '<path d="M118 92 Q150 120 182 92" stroke="#ffffff" stroke-width="6" fill="none" opacity="0.35"/>';
}

function dibujarNombre(nombre) {
  const renglones = partirEnRenglones(nombre);
  const inicioY = 222 - (renglones.length - 1) * 14;
  return renglones.map(function (renglon, indice) {
    return '<text x="150" y="' + (inicioY + indice * 28) + '" text-anchor="middle" font-size="22" ' +
      'font-weight="700" fill="#2B1B12">' + escaparXml(renglon) + '</text>';
  }).join('');
}

/**
 * @param {{sku: string, nombre: string, categoria: string}} producto
 * @returns {Buffer} SVG listo para guardarse en la columna BYTEA.
 */
function crearImagenPorDefecto(producto) {
  const estilo = COLORES_POR_CATEGORIA[producto.categoria] || COLORES_POR_DEFECTO;
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300" viewBox="0 0 300 300" role="img" ' +
    'aria-label="' + escaparXml(producto.nombre) + '">' +
    '<rect width="300" height="300" rx="24" fill="' + estilo.fondo + '"/>' +
    '<rect x="16" y="16" width="120" height="28" rx="14" fill="' + estilo.color + '"/>' +
    '<g font-family="system-ui, sans-serif">' +
    '<text x="76" y="35" text-anchor="middle" font-size="14" font-weight="700" fill="#ffffff">' +
    escaparXml(producto.categoria) + '</text>' +
    '<text x="284" y="35" text-anchor="end" font-family="monospace" font-size="13" fill="#6B5A4E">' +
    escaparXml(producto.sku) + '</text>' +
    dibujarDulce(estilo.color) + dibujarNombre(producto.nombre) + '</g></svg>\n';
  return Buffer.from(svg, 'utf8');
}

module.exports = { crearImagenPorDefecto: crearImagenPorDefecto };
