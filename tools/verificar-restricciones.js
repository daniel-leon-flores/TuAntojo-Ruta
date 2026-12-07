/**
 * Módulo: Verificador de restricciones no negociables
 * Responsable: Equipo (creado en la Fase 0)
 * Propósito: Recorre el repositorio y FALLA (código de salida 1) si encuentra algo que viole las
 *            restricciones del enunciado (AGENTS.md, sección 1). Se ejecuta al terminar cada fase.
 * Requisitos que cubre: Restricción 1 (vanilla), Restricción 2 (asincronía solo con promesas),
 *                       Restricción 3 (rutas relativas para GitHub Pages),
 *                       AGENTS.md 1.5 (estilo del equipo: solo const / let, nunca var)
 *
 * Uso:
 *   node tools/verificar-restricciones.js             → revisa todo el repositorio
 *   node tools/verificar-restricciones.js --autotest  → demuestra que el verificador SÍ detecta errores
 *
 * Nota: las palabras prohibidas se arman por partes ('asy' + 'nc') para que este mismo archivo
 * no se detecte a sí mismo.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

const RAIZ_REPO = path.join(__dirname, '..');

const PALABRA_ASYNC = 'asy' + 'nc';
const PALABRA_AWAIT = 'awa' + 'it';
const METODOS_PROMISE_PROHIBIDOS = ['ra' + 'ce', 'all' + 'Settled', 'an' + 'y'];
const METODO_FINALLY = 'fin' + 'ally';
const TIPO_MODULO = 'mod' + 'ule';
const PALABRA_VAR = 'va' + 'r';

const CARPETAS_IGNORADAS = ['.git', 'node_modules'];

// Carpetas con código de Node (no se publican como frontend): ahí sí se permiten require(),
// rutas de servidor como '/api/salud', etc. Las palabras clave prohibidas aplican igual.
const CARPETAS_NODE = ['backend', 'tools', 'tests'];

// EXCEPCIÓN autorizada por el equipo: el backend usa el paquete `pg` para hablar con PostgreSQL.
// Es la ÚNICA dependencia npm permitida y solo en backend/package.json (el frontend sigue sin ninguna).
const DEPENDENCIAS_PERMITIDAS = { 'backend/package.json': ['pg'] };

const LIBRERIAS_PROHIBIDAS = [
  'react', 'angular', 'vue', 'svelte', 'jquery', 'workbox', 'dexie', 'pouchdb', 'idb',
  'localforage', 'chart.js', 'chartjs', 'bootstrap', 'tailwind', 'axios', 'lodash', 'moment'
];

// ---------------------------------------------------------------------------
// Reglas: cada una indica a qué extensiones aplica y si es solo para el frontend.
// ---------------------------------------------------------------------------
const REGLAS = [
  {
    id: 'palabra-' + PALABRA_ASYNC,
    extensiones: ['.js', '.html'],
    soloFrontend: false,
    regex: new RegExp('\\b' + PALABRA_ASYNC + '\\b'),
    mensaje: 'Palabra clave prohibida "' + PALABRA_ASYNC + '" (usa new Promise / .then)'
  },
  {
    id: 'palabra-' + PALABRA_AWAIT,
    extensiones: ['.js', '.html'],
    soloFrontend: false,
    regex: new RegExp('\\b' + PALABRA_AWAIT + '\\b'),
    mensaje: 'Palabra clave prohibida "' + PALABRA_AWAIT + '" (usa .then / .catch)'
  },
  {
    id: 'promise-prohibida',
    extensiones: ['.js', '.html'],
    soloFrontend: false,
    regex: new RegExp('Promise\\s*\\.\\s*(' + METODOS_PROMISE_PROHIBIDOS.join('|') + ')\\b'),
    mensaje: 'Método de Promise no permitido (solo new Promise, .then, .catch, Promise.all)'
  },
  {
    id: 'finally',
    extensiones: ['.js', '.html'],
    soloFrontend: false,
    regex: new RegExp('\\.\\s*' + METODO_FINALLY + '\\s*\\('),
    mensaje: '.' + METODO_FINALLY + '() no permitido'
  },
  {
    // Regla del equipo (AGENTS.md 1.5): `var` ignora los bloques { } y permite redeclarar sin aviso.
    id: 'palabra-' + PALABRA_VAR,
    extensiones: ['.js', '.html'],
    soloFrontend: false,
    regex: new RegExp('\\b' + PALABRA_VAR + '\\s+[A-Za-z_$]'),
    mensaje: 'Declaración con "' + PALABRA_VAR + '" prohibida: usa const (o let si la variable se reasigna)'
  },
  {
    id: 'type-' + TIPO_MODULO,
    extensiones: ['.js', '.html'],
    soloFrontend: false,
    regex: new RegExp('type\\s*=\\s*["\']?' + TIPO_MODULO),
    mensaje: 'Módulos ES no permitidos: usa <script src="..." defer>'
  },
  {
    id: 'modulo-es',
    extensiones: ['.js', '.html'],
    soloFrontend: true,
    regex: /^\s*(import|export)\b|\bimport\s*\(/,
    mensaje: 'import/export de módulos ES no permitido en el frontend (scripts clásicos + importScripts)'
  },
  {
    id: 'script-externo',
    extensiones: ['.html'],
    soloFrontend: true,
    regex: /<script[^>]*\ssrc\s*=\s*["'](https?:)?\/\//i,
    mensaje: 'Script externo (CDN) no permitido'
  },
  {
    id: 'recurso-externo',
    extensiones: ['.html'],
    soloFrontend: true,
    regex: /<link[^>]*\shref\s*=\s*["'](https?:)?\/\//i,
    mensaje: 'Hoja de estilo/recurso externo no permitido (rompe el modo offline)'
  },
  {
    id: 'ruta-absoluta-atributo',
    extensiones: ['.js', '.html'],
    soloFrontend: true,
    regex: /\b(href|src|action)\s*=\s*["']\/(?!\/)/,
    mensaje: 'Ruta absoluta en atributo: usa "./..." (GitHub Pages vive en un subdirectorio)'
  },
  {
    id: 'ruta-absoluta-fetch',
    extensiones: ['.js', '.html'],
    soloFrontend: true,
    regex: /\b(fetch|importScripts|register)\s*\(\s*["'`]\/(?!\/)/,
    mensaje: 'Ruta absoluta en fetch/importScripts/register: usa "./..."'
  },
  {
    id: 'ruta-absoluta-css',
    extensiones: ['.css', '.html'],
    soloFrontend: true,
    regex: /url\(\s*["']?\/(?!\/)/,
    mensaje: 'Ruta absoluta en url() de CSS'
  },
  {
    id: 'ruta-absoluta-manifest',
    extensiones: ['.json'],
    soloFrontend: true,
    regex: /"(start_url|scope|id|src)"\s*:\s*"\/(?!\/)/,
    mensaje: 'Ruta absoluta en manifest: usa "./..."'
  },
  {
    id: 'dominio-propio',
    extensiones: ['.js', '.html', '.json', '.css'],
    soloFrontend: true,
    regex: /https?:\/\/[^"'\s)]*github\.io/i,
    mensaje: 'URL absoluta al propio sitio de GitHub Pages: usa rutas relativas "./"'
  }
];

// ---------------------------------------------------------------------------
// Recorrido de archivos
// ---------------------------------------------------------------------------

function listarArchivos(directorio, raizBase) {
  let resultado = [];
  fs.readdirSync(directorio, { withFileTypes: true }).forEach(function (entrada) {
    if (CARPETAS_IGNORADAS.indexOf(entrada.name) !== -1) { return; }
    const completo = path.join(directorio, entrada.name);
    if (entrada.isDirectory()) {
      resultado = resultado.concat(listarArchivos(completo, raizBase));
    } else {
      resultado.push(path.relative(raizBase, completo).split(path.sep).join('/'));
    }
  });
  return resultado;
}

function esCodigoNode(rutaRelativa) {
  const primera = rutaRelativa.split('/')[0];
  return CARPETAS_NODE.indexOf(primera) !== -1;
}

/** Busca librerías prohibidas dentro de src="...", require(...) e importScripts(...). */
function revisarLibrerias(linea) {
  const hallazgos = [];
  const patron = /(src\s*=\s*["'][^"']*["']|require\s*\([^)]*\)|importScripts\s*\([^)]*\))/gi;
  let coincidencia;
  while ((coincidencia = patron.exec(linea)) !== null) {
    const texto = coincidencia[0].toLowerCase();
    LIBRERIAS_PROHIBIDAS.forEach(function (libreria) {
      const escapada = libreria.replace('.', '\\.');
      if (new RegExp('(^|[^a-z0-9])' + escapada + '([^a-z0-9]|$)').test(texto)) {
        hallazgos.push('Librería prohibida "' + libreria + '" en ' + coincidencia[0].trim());
      }
    });
    if (/importscripts\s*\(\s*["'](https?:)?\/\//.test(texto)) {
      hallazgos.push('importScripts de un origen externo no permitido');
    }
  }
  return hallazgos;
}

/** Revisa que un package.json no declare dependencias (salvo las de la lista blanca de ese archivo). */
function revisarPackageJson(rutaRelativa, contenido) {
  const hallazgos = [];
  const permitidas = DEPENDENCIAS_PERMITIDAS[rutaRelativa] || [];
  try {
    const paquete = JSON.parse(contenido);
    ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'].forEach(function (campo) {
      const noPermitidas = Object.keys(paquete[campo] || {}).filter(function (nombre) {
        return permitidas.indexOf(nombre) === -1;
      });
      if (noPermitidas.length > 0) {
        hallazgos.push({ archivo: rutaRelativa, linea: 1, regla: 'dependencias-npm',
          mensaje: 'package.json no debe declarar "' + campo + '"', fragmento: noPermitidas.join(', ') });
      }
    });
  } catch (e) {
    hallazgos.push({ archivo: rutaRelativa, linea: 1, regla: 'json-invalido', mensaje: e.message, fragmento: '' });
  }
  return hallazgos;
}

function revisarArchivo(raizBase, rutaRelativa) {
  const extension = path.extname(rutaRelativa).toLowerCase();
  let hallazgos = [];
  const contenido = fs.readFileSync(path.join(raizBase, rutaRelativa), 'utf8');

  if (path.basename(rutaRelativa) === 'package.json') {
    hallazgos = hallazgos.concat(revisarPackageJson(rutaRelativa, contenido));
  }

  const esNode = esCodigoNode(rutaRelativa);
  const reglasAplicables = REGLAS.filter(function (regla) {
    return regla.extensiones.indexOf(extension) !== -1 && !(regla.soloFrontend && esNode);
  });
  const revisarLibs = ['.js', '.html'].indexOf(extension) !== -1;
  if (reglasAplicables.length === 0 && !revisarLibs) { return hallazgos; }

  contenido.split(/\r?\n/).forEach(function (linea, indice) {
    reglasAplicables.forEach(function (regla) {
      if (regla.regex.test(linea)) {
        hallazgos.push({ archivo: rutaRelativa, linea: indice + 1, regla: regla.id,
          mensaje: regla.mensaje, fragmento: linea.trim().slice(0, 120) });
      }
    });
    if (revisarLibs) {
      revisarLibrerias(linea).forEach(function (mensaje) {
        hallazgos.push({ archivo: rutaRelativa, linea: indice + 1, regla: 'libreria',
          mensaje: mensaje, fragmento: linea.trim().slice(0, 120) });
      });
    }
  });
  return hallazgos;
}

function revisarDirectorio(raizBase) {
  const extensionesRevisadas = ['.js', '.html', '.css', '.json'];
  return listarArchivos(raizBase, raizBase)
    .filter(function (ruta) { return extensionesRevisadas.indexOf(path.extname(ruta).toLowerCase()) !== -1; })
    .reduce(function (todos, ruta) { return todos.concat(revisarArchivo(raizBase, ruta)); }, []);
}

function imprimirHallazgos(hallazgos) {
  hallazgos.forEach(function (h) {
    console.log('  ✗ ' + h.archivo + ':' + h.linea + '  [' + h.regla + '] ' + h.mensaje);
    if (h.fragmento) { console.log('      → ' + h.fragmento); }
  });
}

// ---------------------------------------------------------------------------
// Autotest: crea archivos de ejemplo en una carpeta temporal y comprueba que se detecten.
// ---------------------------------------------------------------------------
function autotest() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ta-verificador-'));
  let exito = false;
  try {
    fs.mkdirSync(path.join(dir, 'js'));
    fs.writeFileSync(path.join(dir, 'js', 'malo.js'), [
      '// Archivo de ejemplo con violaciones intencionales',
      PALABRA_ASYNC + ' function cargar() {',
      '  ' + PALABRA_VAR + ' r = ' + PALABRA_AWAIT + " fetch('/api/datos');",
      '  return r;',
      '}',
      'Promise.' + METODOS_PROMISE_PROHIBIDOS[0] + '([]);',
      // Se arma por partes para que este archivo no se detecte a sí mismo.
      'import' + "Scripts('https://cdn.jsdelivr.net/npm/work" + "box-sw/build/work" + "box-sw.js');"
    ].join('\n'));
    fs.writeFileSync(path.join(dir, 'index.html'),
      '<script type="' + TIPO_MODULO + '" src="/app.js"></script>\n');
    fs.writeFileSync(path.join(dir, 'js', 'bueno.js'),
      "self.Ejemplo = { cargar: function () { return fetch('./datos.json').then(function (r) { return r.json(); }); } };\n");

    const hallazgos = revisarDirectorio(dir);
    const reglasDetectadas = hallazgos.map(function (h) { return h.regla; });
    const esperadas = [
      'palabra-' + PALABRA_ASYNC, 'palabra-' + PALABRA_AWAIT, 'promise-prohibida',
      'ruta-absoluta-fetch', 'libreria', 'type-' + TIPO_MODULO, 'ruta-absoluta-atributo',
      'palabra-' + PALABRA_VAR
    ];
    const faltantes = esperadas.filter(function (r) { return reglasDetectadas.indexOf(r) === -1; });
    const falsosPositivos = hallazgos.filter(function (h) { return h.archivo === 'js/bueno.js'; });

    console.log('Autotest: archivos de ejemplo en ' + dir);
    imprimirHallazgos(hallazgos);
    if (faltantes.length === 0 && falsosPositivos.length === 0) {
      console.log('\n✔ Autotest correcto: se detectaron las ' + esperadas.length +
        ' violaciones esperadas y el archivo correcto no tuvo hallazgos.');
      exito = true;
    } else {
      if (faltantes.length) { console.log('\n✘ No se detectaron: ' + faltantes.join(', ')); }
      if (falsosPositivos.length) { console.log('✘ Falsos positivos en js/bueno.js'); }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  process.exit(exito ? 0 : 1);
}

// ---------------------------------------------------------------------------
// Programa principal
// ---------------------------------------------------------------------------
if (require.main === module) {
  if (process.argv.indexOf('--autotest') !== -1) {
    autotest();
  } else {
    const hallazgos = revisarDirectorio(RAIZ_REPO);
    if (hallazgos.length === 0) {
      console.log('✔ verificar-restricciones: sin hallazgos (vanilla, sin palabras clave prohibidas, rutas relativas).');
      process.exit(0);
    }
    console.log('✘ verificar-restricciones: ' + hallazgos.length + ' hallazgo(s):');
    imprimirHallazgos(hallazgos);
    process.exit(1);
  }
}

module.exports = { revisarDirectorio: revisarDirectorio };
