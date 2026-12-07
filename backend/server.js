/**
 * Módulo: Backend REST de TuAntojo Ruta
 * Responsable: Equipo (Fase 0) – la revalidación de reglas la conecta el Integrante 4 (Fase 3)
 * Propósito: API REST ligera, SIN dependencias (solo módulos nativos de Node):
 *            catálogos, recepción idempotente de visitas, historial y consolidado por SKU.
 * Requisitos que cubre: Sección 2 del enunciado (backend REST propio), 4.C (POST del Outbox),
 *                       Problema 4 (visibilidad del almacén), prevención de duplicados (idempotencia)
 *
 * Endpoints:
 *   GET  /api/salud
 *   GET  /api/establecimientos
 *   GET  /api/productos
 *   POST /api/visitas                     → 201 creada | 200 { duplicado: true } | 422 { errores } | 400
 *   GET  /api/visitas?fecha=AAAA-MM-DD    → lista SIN fotos
 *   GET  /api/visitas/:idVisita           → visita completa CON foto
 *   GET  /api/consolidado?fecha=AAAA-MM-DD → cantidades por SKU para almacén
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const URL = require('url').URL;

// ---------------------------------------------------------------------------
// Configuración (por variables de entorno en el servicio de hosting)
// ---------------------------------------------------------------------------
const PUERTO = Number(process.env.PORT) || 3000;
const LIMITE_CUERPO_BYTES = 6 * 1024 * 1024; // ~6 MB: alcanza para una foto JPEG en base64
const ZONA_HORARIA = 'America/Mexico_City';
const DIR_DATOS = process.env.DATA_DIR || path.join(__dirname, 'data');
const RUTA_SEMILLA = path.join(__dirname, 'data', 'seed.json');
const RUTA_DB = path.join(DIR_DATOS, 'db.json');

// Orígenes que pueden llamar a la API desde el navegador (CORS).
// En el hosting: ORIGENES_PERMITIDOS=https://<usuario>.github.io   (sin la ruta del repo)
// Cualquier http://localhost:<puerto> y http://127.0.0.1:<puerto> se permite siempre.
const ORIGENES_PERMITIDOS = (process.env.ORIGENES_PERMITIDOS || 'https://USUARIO.github.io')
  .split(',')
  .map(function (o) { return o.trim().replace(/\/+$/, ''); })
  .filter(Boolean);

// ---------------------------------------------------------------------------
// Umbrales compartidos con la app: el MISMO js/config.js que carga el navegador.
// DEFENSA: si en la defensa cambian el radio de la geocerca o el mínimo de compra en config.js,
// el servidor usa el valor nuevo al reiniciarse (no tiene copias propias de esos números).
// ---------------------------------------------------------------------------
const CONFIG = require('../js/config.js');

// ---------------------------------------------------------------------------
// Reglas de negocio compartidas con el frontend (js/reglas-negocio.js, patrón UMD)
// ---------------------------------------------------------------------------
let Reglas = null;
try {
  Reglas = require('../js/reglas-negocio.js');
} catch (e) {
  // Solo se ignora si el archivo todavía no existe; un error de sintaxis sí debe verse.
  if (e.code !== 'MODULE_NOT_FOUND' || String(e.message).indexOf('reglas-negocio') === -1) {
    throw e;
  }
  Reglas = null;
}

// Diccionario sku → producto, armado una sola vez al cargar `seed.json`.
let productosPorSku = {};

/**
 * Revalida una visita del lado servidor (nunca se confía en lo que manda el cliente).
 * DEFENSA: recalcula precios desde el catálogo del servidor, ignora precioAplicado / subtotal /
 * totalPedido enviados y ejecuta validarVisita. Si las reglas rechazan → 422 con la lista.
 * @param {Object} visita documento recibido en el POST
 * @returns {{valida: boolean, errores: Array<{regla, campo, mensaje}>, visita: Object}}
 */
function revalidarVisita(visita) {
  const errores = [];
  const tienda = estado.establecimientos.filter(function (t) { return t.idTienda === visita.idTienda; })[0];
  if (!tienda) {
    errores.push({ regla: 'RN-01', campo: 'idTienda',
      mensaje: 'La tienda ' + visita.idTienda + ' no existe en el catálogo del servidor.' });
    return { valida: false, errores: errores, visita: visita };
  }

  if (!Reglas || typeof Reglas.validarVisita !== 'function') {
    // Caída grave: el servidor no debería arrancar sin reglas. Se reporta como 500 lógico.
    errores.push({ regla: 'RN-01', campo: 'servidor',
      mensaje: 'Reglas de negocio no disponibles en el servidor.' });
    return { valida: false, errores: errores, visita: visita };
  }

  const resultado = Reglas.validarVisita(visita, tienda, productosPorSku);
  // Reescribimos `pedido` con los valores RECALCULADOS para que lo que se guarda coincida con lo
  // que dicen las reglas (no con lo que envió el cliente).
  if (visita.pedido && resultado.pedidoRecalculado) {
    const items = resultado.pedidoRecalculado.items.map(function (partida) {
      return {
        sku: partida.sku,
        cantidad: partida.cantidad,
        tipoPrecio: partida.tipoPrecio,
        precioAplicado: partida.precioAplicado,
        subtotal: partida.subtotal
      };
    });
    visita.pedido = Object.assign({}, visita.pedido, {
      items: items,
      totalPedido: resultado.pedidoRecalculado.totalPedido
    });
  }
  return { valida: resultado.valida, errores: resultado.errores, visita: visita };
}

// ---------------------------------------------------------------------------
// Estado en memoria + persistencia en JSON
// ---------------------------------------------------------------------------
// Los catálogos se leen SIEMPRE de seed.json (así basta editarlo y reiniciar).
// db.json solo guarda las visitas recibidas.
const estado = {
  establecimientos: [],
  productos: [],
  visitas: [],
  visitasPorId: {}
};

function cargarDatos() {
  const semilla = JSON.parse(fs.readFileSync(RUTA_SEMILLA, 'utf8'));
  estado.establecimientos = semilla.establecimientos || [];
  estado.productos = semilla.productos || [];

  if (!fs.existsSync(DIR_DATOS)) {
    fs.mkdirSync(DIR_DATOS, { recursive: true });
  }
  if (fs.existsSync(RUTA_DB)) {
    const guardado = JSON.parse(fs.readFileSync(RUTA_DB, 'utf8'));
    estado.visitas = guardado.visitas || [];
  }
  estado.visitasPorId = {};
  estado.visitas.forEach(function (v) { estado.visitasPorId[v.idVisita] = v; });

  // Índice sku → producto para revalidar precios sin recorrer el arreglo en cada POST.
  productosPorSku = {};
  estado.productos.forEach(function (p) { productosPorSku[p.sku] = p; });
}

/** Escritura atómica: primero a un archivo temporal y luego rename (nunca queda un JSON a medias). */
function escribirAtomico() {
  return new Promise(function (resolve, reject) {
    const temporal = RUTA_DB + '.tmp';
    const contenido = JSON.stringify({ visitas: estado.visitas }, null, 2);
    fs.writeFile(temporal, contenido, 'utf8', function (errorEscritura) {
      if (errorEscritura) { return reject(errorEscritura); }
      fs.rename(temporal, RUTA_DB, function (errorRenombrar) {
        if (errorRenombrar) { return reject(errorRenombrar); }
        resolve();
      });
    });
  });
}

// Cola de escrituras: cada persistencia espera a la anterior (evita dos escrituras simultáneas).
let colaEscritura = Promise.resolve();
function persistir() {
  colaEscritura = colaEscritura.catch(function () { /* un fallo previo no bloquea la cola */ })
    .then(escribirAtomico);
  return colaEscritura;
}

// ---------------------------------------------------------------------------
// Utilidades HTTP
// ---------------------------------------------------------------------------
function origenPermitido(origen) {
  if (!origen) { return false; }
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origen)) { return true; }
  return ORIGENES_PERMITIDOS.indexOf(origen) !== -1;
}

function aplicarCors(req, res) {
  const origen = req.headers.origin;
  if (origenPermitido(origen)) {
    res.setHeader('Access-Control-Allow-Origin', origen);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '600');
  }
}

function responderJson(res, estadoHttp, cuerpo) {
  res.statusCode = estadoHttp;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  // El Service Worker decide cuánto tiempo guardar (TTL); la caché HTTP no debe interferir.
  res.setHeader('Cache-Control', 'no-cache');
  res.end(cuerpo === undefined ? '' : JSON.stringify(cuerpo));
}

function leerCuerpo(req) {
  return new Promise(function (resolve, reject) {
    const trozos = [];
    let total = 0;
    let excedido = false;
    req.on('data', function (trozo) {
      if (excedido) { return; }
      total += trozo.length;
      if (total > LIMITE_CUERPO_BYTES) {
        excedido = true;
        const error = new Error('El cuerpo excede ' + (LIMITE_CUERPO_BYTES / 1024 / 1024) + ' MB');
        error.estadoHttp = 413;
        reject(error);
        return;
      }
      trozos.push(trozo);
    });
    req.on('end', function () {
      if (!excedido) { resolve(Buffer.concat(trozos).toString('utf8')); }
    });
    req.on('error', reject);
  });
}

function diaMX(fechaIso) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONA_HORARIA, year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date(fechaIso));
}

function fechaValida(texto) {
  return /^\d{4}-\d{2}-\d{2}$/.test(texto || '');
}

/** Copia de la visita sin la foto (para listados ligeros). */
function sinFoto(visita) {
  const copia = JSON.parse(JSON.stringify(visita));
  if (copia.observacionesAnaquel) {
    copia.observacionesAnaquel.tieneFoto = Boolean(copia.observacionesAnaquel.evidenciaFotoBase64);
    copia.observacionesAnaquel.evidenciaFotoBase64 = null;
  }
  return copia;
}

function visitasDelDia(fecha) {
  return estado.visitas.filter(function (v) {
    return !fecha || diaMX(v.fechaCreacion) === fecha;
  });
}

// ---------------------------------------------------------------------------
// Manejadores de cada endpoint
// ---------------------------------------------------------------------------
function getSalud(req, res) {
  responderJson(res, 200, {
    ok: true,
    servicio: 'tuantojo-ruta-api',
    hora: new Date().toISOString(),
    visitasRegistradas: estado.visitas.length,
    reglasConectadas: Boolean(Reglas && typeof Reglas.validarVisita === 'function')
  });
}

function getVisitas(req, res, parametros) {
  const fecha = parametros.get('fecha');
  if (fecha && !fechaValida(fecha)) {
    return responderJson(res, 400, { error: 'Parámetro fecha inválido (usa AAAA-MM-DD)' });
  }
  responderJson(res, 200, visitasDelDia(fecha).map(sinFoto));
}

function getVisitaPorId(req, res, idVisita) {
  const visita = estado.visitasPorId[idVisita];
  if (!visita) {
    return responderJson(res, 404, { error: 'Visita no encontrada' });
  }
  responderJson(res, 200, visita);
}

function getConsolidado(req, res, parametros) {
  const fecha = parametros.get('fecha') || diaMX(new Date().toISOString());
  if (!fechaValida(fecha)) {
    return responderJson(res, 400, { error: 'Parámetro fecha inválido (usa AAAA-MM-DD)' });
  }
  const porSku = {};
  visitasDelDia(fecha).forEach(function (visita) {
    if (!visita.pedido || !Array.isArray(visita.pedido.items)) { return; }
    visita.pedido.items.forEach(function (item) {
      if (!porSku[item.sku]) {
        const producto = estado.productos.filter(function (p) { return p.sku === item.sku; })[0];
        porSku[item.sku] = { sku: item.sku, nombre: producto ? producto.nombre : item.sku,
          cantidadTotal: 0, montoTotal: 0, pedidos: 0 };
      }
      porSku[item.sku].cantidadTotal += Number(item.cantidad) || 0;
      // Suma en centavos enteros para evitar errores de punto flotante.
      porSku[item.sku].montoTotal = Math.round(porSku[item.sku].montoTotal * 100 +
        Math.round((Number(item.subtotal) || 0) * 100)) / 100;
      porSku[item.sku].pedidos += 1;
    });
  });
  const lista = Object.keys(porSku).sort().map(function (sku) { return porSku[sku]; });
  responderJson(res, 200, { fecha: fecha, productos: lista });
}

function postVisita(req, res) {
  return leerCuerpo(req).then(function (texto) {
    let visita;
    try {
      visita = JSON.parse(texto);
    } catch (e) {
      return responderJson(res, 400, { error: 'JSON inválido' });
    }
    if (!visita || typeof visita.idVisita !== 'string' || typeof visita.idTienda !== 'string') {
      return responderJson(res, 400, { error: 'Faltan idVisita o idTienda' });
    }

    // IDEMPOTENCIA (capa 4 contra duplicados): si ya existe, se responde éxito sin volver a guardar.
    // La revisión y la inserción ocurren en el mismo turno del event loop (sin promesas de por medio),
    // así dos POST simultáneos con el mismo idVisita no pueden guardarse dos veces.
    if (estado.visitasPorId[visita.idVisita]) {
      return responderJson(res, 200, { ok: true, duplicado: true, idVisita: visita.idVisita });
    }

    const resultado = revalidarVisita(visita);
    if (!resultado.valida) {
      return responderJson(res, 422, { ok: false, errores: resultado.errores });
    }

    const ahora = new Date().toISOString();
    const guardada = resultado.visita;
    guardada.estatusSync = 'sincronizado';
    guardada.sincronizadoEn = ahora;
    guardada.recibidoEn = ahora;
    if (guardada.registroVisita) { guardada.registroVisita.estatusSync = 'sincronizado'; }

    estado.visitas.push(guardada);
    estado.visitasPorId[guardada.idVisita] = guardada;

    return persistir().then(function () {
      responderJson(res, 201, { ok: true, idVisita: guardada.idVisita, recibidoEn: ahora });
    }, function (error) {
      // Si no se pudo escribir, se deshace en memoria para que el cliente reintente.
      estado.visitas = estado.visitas.filter(function (v) { return v.idVisita !== guardada.idVisita; });
      delete estado.visitasPorId[guardada.idVisita];
      console.error('Error al persistir:', error);
      responderJson(res, 500, { error: 'No se pudo guardar la visita' });
    });
  }).catch(function (error) {
    responderJson(res, error.estadoHttp || 500, { error: error.message });
  });
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------
function manejarSolicitud(req, res) {
  aplicarCors(req, res);
  res.on('finish', function () {
    console.log(new Date().toISOString() + '  ' + req.method + ' ' + req.url + ' → ' + res.statusCode);
  });

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    return res.end();
  }

  const url = new URL(req.url, 'http://localhost');
  const ruta = url.pathname.replace(/\/+$/, '') || '/';
  const coincideVisita = ruta.match(/^\/api\/visitas\/([A-Za-z0-9-]+)$/);

  try {
    if (req.method === 'GET' && (ruta === '/' || ruta === '/api')) {
      return responderJson(res, 200, { servicio: 'tuantojo-ruta-api', salud: './api/salud' });
    }
    if (req.method === 'GET' && ruta === '/api/salud') { return getSalud(req, res); }
    if (req.method === 'GET' && ruta === '/api/establecimientos') { return responderJson(res, 200, estado.establecimientos); }
    if (req.method === 'GET' && ruta === '/api/productos') { return responderJson(res, 200, estado.productos); }
    if (req.method === 'GET' && ruta === '/api/visitas') { return getVisitas(req, res, url.searchParams); }
    if (req.method === 'GET' && coincideVisita) { return getVisitaPorId(req, res, coincideVisita[1]); }
    if (req.method === 'GET' && ruta === '/api/consolidado') { return getConsolidado(req, res, url.searchParams); }
    if (req.method === 'POST' && ruta === '/api/visitas') { return postVisita(req, res); }
    responderJson(res, 404, { error: 'Ruta no encontrada: ' + req.method + ' ' + ruta });
  } catch (error) {
    console.error(error);
    responderJson(res, 500, { error: 'Error interno' });
  }
}

// ---------------------------------------------------------------------------
// Arranque
// ---------------------------------------------------------------------------
cargarDatos();
http.createServer(manejarSolicitud).listen(PUERTO, function () {
  console.log('TuAntojo Ruta API escuchando en http://localhost:' + PUERTO);
  console.log('  Catálogo: ' + estado.establecimientos.length + ' tiendas, ' + estado.productos.length + ' productos');
  console.log('  Visitas guardadas: ' + estado.visitas.length + '  (' + RUTA_DB + ')');
  console.log('  Reglas de negocio: ' + (Reglas ? 'conectadas' : 'NO encontradas: toda visita se rechaza con 422'));
  console.log('  Umbrales (js/config.js): geocerca ' + CONFIG.RADIO_GEOCERCA_M + ' m, precisión ' +
    CONFIG.PRECISION_MAX_M + ' m, mínimo de compra $' + CONFIG.MONTO_MINIMO_PEDIDO);
  console.log('  Orígenes CORS: ' + ORIGENES_PERMITIDOS.join(', ') + ' + localhost');
});
