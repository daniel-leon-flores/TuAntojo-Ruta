/**
 * Módulo: Generador de íconos y capturas PNG
 * Responsable: Integrante 1 – Arquitectura base e instalabilidad
 * Propósito: Dibuja los íconos de la PWA (un dulce envuelto sobre rosa mexicano) y las capturas
 *            de pantalla que pide el manifest, y los guarda como PNG REALES usando solo módulos
 *            nativos de Node (zlib para comprimir). Al final lee cada archivo y comprueba que sus
 *            dimensiones coincidan con las declaradas (si no, DevTools muestra advertencias).
 * Requisitos que cubre: 4.A (íconos PNG 192x192 y 512x512, apple-touch-icon), 5.A (maskable, screenshots)
 *
 * Uso: node tools/generar-iconos.js
 * Los PNG se pueden reemplazar por el logo del equipo conservando nombres y tamaños.
 */
'use strict';

var fs = require('fs');
var path = require('path');
var zlib = require('zlib');

var RAIZ = path.join(__dirname, '..');

// Paleta "dulce mexicano" (la misma de css/styles.css)
var COLOR = {
  rosa: [194, 24, 91],        // #C2185B
  rosaOscuro: [142, 15, 67],  // #8E0F43
  amarillo: [255, 179, 0],    // #FFB300
  crema: [255, 243, 224],     // #FFF3E0
  fondoApp: [255, 248, 239],  // #FFF8EF
  blanco: [255, 255, 255],
  grisLinea: [234, 222, 210],
  cafe: [107, 58, 30],        // #6B3A1E
  verde: [46, 125, 50]
};

// ---------------------------------------------------------------------------
// Figuras: cada una sabe decir si un punto (x, y) está dentro.
// ---------------------------------------------------------------------------
function rect(x, y, w, h, color, radio) {
  var r = radio || 0;
  return {
    color: color,
    contiene: function (px, py) {
      if (px < x || px > x + w || py < y || py > y + h) { return false; }
      if (!r) { return true; }
      // Esquinas redondeadas: distancia al centro de la esquina más cercana.
      var cx = Math.min(Math.max(px, x + r), x + w - r);
      var cy = Math.min(Math.max(py, y + r), y + h - r);
      return (px - cx) * (px - cx) + (py - cy) * (py - cy) <= r * r;
    }
  };
}

function circulo(cx, cy, r, color) {
  return {
    color: color,
    contiene: function (px, py) { return (px - cx) * (px - cx) + (py - cy) * (py - cy) <= r * r; }
  };
}

function triangulo(a, b, c, color) {
  function signo(p1, p2, p3) { return (p1[0] - p3[0]) * (p2[1] - p3[1]) - (p2[0] - p3[0]) * (p1[1] - p3[1]); }
  return {
    color: color,
    contiene: function (px, py) {
      var p = [px, py];
      var d1 = signo(p, a, b), d2 = signo(p, b, c), d3 = signo(p, c, a);
      var negativo = d1 < 0 || d2 < 0 || d3 < 0;
      var positivo = d1 > 0 || d2 > 0 || d3 > 0;
      return !(negativo && positivo);
    }
  };
}

/** Franjas diagonales dentro de un círculo (el "estampado" del dulce). */
function franjasEnCirculo(cx, cy, r, ancho, color) {
  return {
    color: color,
    contiene: function (px, py) {
      if ((px - cx) * (px - cx) + (py - cy) * (py - cy) > r * r) { return false; }
      return Math.floor((px - py + 10000) / ancho) % 2 === 0;
    }
  };
}

/** Logotipo: dulce envuelto con sombra. R = radio del dulce. */
function logotipo(cx, cy, R) {
  var s = R * 0.08; // desplazamiento de la sombra
  return [
    // sombra
    triangulo([cx - R * 0.85 + s, cy + s], [cx - R * 1.75 + s, cy - R * 0.7 + s], [cx - R * 1.75 + s, cy + R * 0.7 + s], COLOR.rosaOscuro),
    triangulo([cx + R * 0.85 + s, cy + s], [cx + R * 1.75 + s, cy - R * 0.7 + s], [cx + R * 1.75 + s, cy + R * 0.7 + s], COLOR.rosaOscuro),
    circulo(cx + s, cy + s, R, COLOR.rosaOscuro),
    // envoltura
    triangulo([cx - R * 0.85, cy], [cx - R * 1.75, cy - R * 0.7], [cx - R * 1.75, cy + R * 0.7], COLOR.amarillo),
    triangulo([cx + R * 0.85, cy], [cx + R * 1.75, cy - R * 0.7], [cx + R * 1.75, cy + R * 0.7], COLOR.amarillo),
    // dulce con franjas
    circulo(cx, cy, R, COLOR.crema),
    franjasEnCirculo(cx, cy, R, R * 0.42, COLOR.amarillo),
    circulo(cx - R * 0.35, cy - R * 0.35, R * 0.16, COLOR.blanco)
  ];
}

// ---------------------------------------------------------------------------
// Rasterizado con suavizado (supersampling n x n por píxel)
// ---------------------------------------------------------------------------
function renderizar(ancho, alto, fondo, figuras, muestras) {
  var n = muestras || 3;
  var pixeles = Buffer.alloc(ancho * alto * 3);
  for (var y = 0; y < alto; y++) {
    for (var x = 0; x < ancho; x++) {
      var r = 0, g = 0, b = 0;
      for (var i = 0; i < n; i++) {
        for (var j = 0; j < n; j++) {
          var px = x + (i + 0.5) / n;
          var py = y + (j + 0.5) / n;
          var color = fondo;
          for (var k = 0; k < figuras.length; k++) {
            if (figuras[k].contiene(px, py)) { color = figuras[k].color; }
          }
          r += color[0]; g += color[1]; b += color[2];
        }
      }
      var desplazamiento = (y * ancho + x) * 3;
      pixeles[desplazamiento] = Math.round(r / (n * n));
      pixeles[desplazamiento + 1] = Math.round(g / (n * n));
      pixeles[desplazamiento + 2] = Math.round(b / (n * n));
    }
  }
  return pixeles;
}

// ---------------------------------------------------------------------------
// Codificación PNG (firma + IHDR + IDAT + IEND, cada bloque con su CRC32)
// ---------------------------------------------------------------------------
var TABLA_CRC = (function () {
  var tabla = new Uint32Array(256);
  for (var n = 0; n < 256; n++) {
    var c = n;
    for (var k = 0; k < 8; k++) { c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); }
    tabla[n] = c >>> 0;
  }
  return tabla;
})();

function crc32(buffer) {
  var c = 0xFFFFFFFF;
  for (var i = 0; i < buffer.length; i++) { c = TABLA_CRC[(c ^ buffer[i]) & 0xFF] ^ (c >>> 8); }
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function bloque(tipo, datos) {
  var longitud = Buffer.alloc(4);
  longitud.writeUInt32BE(datos.length, 0);
  var tipoYDatos = Buffer.concat([Buffer.from(tipo, 'ascii'), datos]);
  var crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(tipoYDatos), 0);
  return Buffer.concat([longitud, tipoYDatos, crc]);
}

function codificarPNG(ancho, alto, rgb) {
  // Cada renglón empieza con un byte de filtro (0 = sin filtro).
  var bytesPorRenglon = ancho * 3;
  var crudo = Buffer.alloc((bytesPorRenglon + 1) * alto);
  for (var y = 0; y < alto; y++) {
    crudo[y * (bytesPorRenglon + 1)] = 0;
    rgb.copy(crudo, y * (bytesPorRenglon + 1) + 1, y * bytesPorRenglon, (y + 1) * bytesPorRenglon);
  }
  var cabecera = Buffer.alloc(13);
  cabecera.writeUInt32BE(ancho, 0);
  cabecera.writeUInt32BE(alto, 4);
  cabecera[8] = 8;  // 8 bits por canal
  cabecera[9] = 2;  // tipo de color 2 = RGB (opaco: iOS pinta de negro la transparencia)
  cabecera[10] = 0; cabecera[11] = 0; cabecera[12] = 0;
  var firma = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
  return Buffer.concat([
    firma,
    bloque('IHDR', cabecera),
    bloque('IDAT', zlib.deflateSync(crudo, { level: 9 })),
    bloque('IEND', Buffer.alloc(0))
  ]);
}

/** Lee ancho y alto reales de un PNG (bytes 16–23 del bloque IHDR). */
function leerDimensionesPNG(rutaArchivo) {
  var datos = fs.readFileSync(rutaArchivo);
  return { ancho: datos.readUInt32BE(16), alto: datos.readUInt32BE(20) };
}

// ---------------------------------------------------------------------------
// Escenas
// ---------------------------------------------------------------------------
function escenaIcono(tamano, esMaskable) {
  // maskable: el sistema recorta hasta un círculo de 40 % del tamaño → el dulce va más pequeño.
  var R = tamano * (esMaskable ? 0.19 : 0.23);
  return { fondo: COLOR.rosa, figuras: logotipo(tamano / 2, tamano / 2, R) };
}

/** Tarjeta blanca con franja de color y "renglones" de texto simulados. */
function tarjeta(x, y, w, h, colorFranja) {
  return [
    rect(x + 3, y + 4, w, h, COLOR.grisLinea, 16),
    rect(x, y, w, h, COLOR.blanco, 16),
    rect(x, y + 16, 8, h - 32, colorFranja, 4),
    rect(x + 28, y + 22, w * 0.5, 16, COLOR.cafe, 8),
    rect(x + 28, y + 52, w * 0.7, 12, COLOR.grisLinea, 6),
    rect(x + 28, y + 74, w * 0.4, 12, COLOR.grisLinea, 6)
  ];
}

function escenaCapturaAngosta() { // 720 x 1280 (teléfono)
  var f = [rect(0, 0, 720, 140, COLOR.rosa)].concat(logotipo(80, 70, 26));
  f.push(rect(150, 52, 260, 34, COLOR.crema, 17));
  f.push(rect(560, 48, 120, 44, COLOR.amarillo, 22));
  var colores = [COLOR.verde, COLOR.amarillo, COLOR.rosa, COLOR.verde, COLOR.amarillo];
  for (var i = 0; i < 5; i++) { f = f.concat(tarjeta(40, 190 + i * 170, 640, 130, colores[i])); }
  f.push(rect(0, 1140, 720, 140, COLOR.blanco));
  for (var j = 0; j < 4; j++) { f.push(circulo(90 + j * 180, 1195, 26, j === 0 ? COLOR.rosa : COLOR.grisLinea)); }
  return { ancho: 720, alto: 1280, fondo: COLOR.fondoApp, figuras: f };
}

function escenaCapturaAncha() { // 1280 x 720 (escritorio)
  var f = [rect(0, 0, 1280, 100, COLOR.rosa)].concat(logotipo(70, 50, 22));
  f.push(rect(130, 34, 300, 32, COLOR.crema, 16));
  f.push(rect(1080, 28, 160, 44, COLOR.amarillo, 22));
  var colores = [COLOR.verde, COLOR.amarillo, COLOR.rosa];
  for (var col = 0; col < 3; col++) {
    for (var fila = 0; fila < 3; fila++) {
      f = f.concat(tarjeta(60 + col * 400, 150 + fila * 180, 360, 140, colores[(col + fila) % 3]));
    }
  }
  return { ancho: 1280, alto: 720, fondo: COLOR.fondoApp, figuras: f };
}

// ---------------------------------------------------------------------------
// Archivos a generar (deben coincidir con manifest.json e index.html)
// ---------------------------------------------------------------------------
var SALIDAS = [
  { archivo: 'img/icons/icon-192.png', ancho: 192, alto: 192, escena: function () { return escenaIcono(192, false); } },
  { archivo: 'img/icons/icon-512.png', ancho: 512, alto: 512, escena: function () { return escenaIcono(512, false); } },
  { archivo: 'img/icons/icon-maskable-512.png', ancho: 512, alto: 512, escena: function () { return escenaIcono(512, true); } },
  { archivo: 'img/icons/apple-touch-icon.png', ancho: 180, alto: 180, escena: function () { return escenaIcono(180, false); } },
  { archivo: 'img/screenshots/narrow.png', ancho: 720, alto: 1280, escena: escenaCapturaAngosta, muestras: 2 },
  { archivo: 'img/screenshots/wide.png', ancho: 1280, alto: 720, escena: escenaCapturaAncha, muestras: 2 }
];

var fallos = 0;
SALIDAS.forEach(function (salida) {
  var escena = salida.escena();
  var rgb = renderizar(salida.ancho, salida.alto, escena.fondo, escena.figuras, salida.muestras);
  var destino = path.join(RAIZ, salida.archivo);
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.writeFileSync(destino, codificarPNG(salida.ancho, salida.alto, rgb));

  var real = leerDimensionesPNG(destino);
  var correcto = real.ancho === salida.ancho && real.alto === salida.alto;
  if (!correcto) { fallos++; }
  console.log((correcto ? '✔ ' : '✘ ') + salida.archivo + '  declarado ' + salida.ancho + 'x' + salida.alto +
    ' · real ' + real.ancho + 'x' + real.alto + ' · ' + (fs.statSync(destino).size / 1024).toFixed(1) + ' KB');
});
process.exit(fallos ? 1 : 0);
