/**
 * Módulo: Backend REST de TuAntojo Ruta
 * Responsable: Equipo (Fase 0) – la revalidación de reglas la conecta el Integrante 4 (Fase 3)
 * Propósito: API REST ligera en Node nativo. Su única dependencia es el paquete `pg`: los datos viven en
 *            PostgreSQL (db/conexion.js y db/repositorio.js): catálogos con imágenes, recepción
 *            idempotente de visitas con revalidación de reglas, historial y consolidado por SKU.
 * Requisitos que cubre: Sección 2 del enunciado (backend REST propio), 4.C (POST del Outbox),
 *                       Problema 4 (visibilidad del almacén), prevención de duplicados (idempotencia)
 *
 * Endpoints:
 *   GET  /api/salud
 *   GET  /api/establecimientos
 *   GET  /api/productos                   → incluye imagenUrl (apunta a /api/imagenes/:sku)
 *   GET  /api/imagenes/:sku               → imagen del producto guardada en PostgreSQL
 *   POST /api/visitas                     → 201 creada | 200 { duplicado: true } | 422 { errores } | 400
 *   GET  /api/visitas?fecha=AAAA-MM-DD    → lista SIN fotos
 *   GET  /api/visitas/:idVisita           → visita completa CON foto
 *   GET  /api/consolidado?fecha=AAAA-MM-DD → cantidades por SKU para almacén
 */
'use strict';

require('./cargar-entorno');
const http = require('http');
const URL = require('url').URL;
const baseDatos = require('./db/conexion');
const Repositorio = require('./db/repositorio');
const Siembra = require('./db/sembrar');

// ---------------------------------------------------------------------------
// Configuración (por variables de entorno en el servicio de hosting)
// ---------------------------------------------------------------------------
const PUERTO = Number(process.env.PORT) || 3000;
const LIMITE_CUERPO_BYTES = 6 * 1024 * 1024; // ~6 MB: alcanza para una foto JPEG en base64
const ZONA_HORARIA = 'America/Mexico_City';
const SEMBRAR_AL_ARRANCAR = process.env.SEMBRAR_AL_ARRANCAR === 'true';
const CACHE_IMAGENES_SEGUNDOS = 3600;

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

/** Rechazo cuando la tienda de la visita no está en el catálogo de PostgreSQL (RN-01). */
function resultadoTiendaInexistente(visita) {
  return {
    valida: false,
    visita: visita,
    errores: [{ regla: 'RN-01', campo: 'idTienda',
      mensaje: 'La tienda ' + visita.idTienda + ' no existe en la lista de TuAntojo.' }]
  };
}

/**
 * Reescribe `pedido` con los valores RECALCULADOS para que lo que se guarda coincida con lo que dicen
 * las reglas (no con lo que envió el cliente).
 */
function aplicarPedidoRecalculado(visita, pedidoRecalculado) {
  if (!visita.pedido || !pedidoRecalculado) { return; }
  const items = pedidoRecalculado.items.map(function (partida) {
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
    totalPedido: pedidoRecalculado.totalPedido
  });
}

/**
 * Revalida una visita del lado servidor (nunca se confía en lo que manda el cliente).
 * DEFENSA: la tienda y los precios se leen de PostgreSQL, se recalculan las partidas ignorando
 * precioAplicado / subtotal / totalPedido enviados y se ejecuta Reglas.validarVisita (el mismo archivo
 * que usa la app). Si las reglas rechazan → 422 con la lista de errores.
 * @param {Object} visita documento recibido en el POST
 * @returns {Promise<{valida: boolean, errores: Array<{regla, campo, mensaje}>, visita: Object}>}
 */
function revalidarVisita(visita) {
  if (!Reglas || typeof Reglas.validarVisita !== 'function') {
    // Caída grave: el servidor no debería aceptar visitas sin reglas.
    return Promise.resolve({ valida: false, visita: visita, errores: [{ regla: 'RN-01', campo: 'servidor',
      mensaje: 'Reglas de negocio no disponibles en el servidor.' }] });
  }
  // DEFENSA RN-04: sumamos el crédito que esa tienda ya debe (excluyendo esta misma visita por si
  // llegó duplicada) para que el límite se trate como un TOPE acumulado y no por pedido.
  return Promise.all([
    Repositorio.obtenerEstablecimiento(visita.idTienda),
    Repositorio.obtenerProductosPorSku(),
    Repositorio.sumarCreditoUsado(visita.idTienda, visita.idVisita)
  ]).then(function (datos) {
    const tienda = datos[0];
    const productosPorSku = datos[1];
    const creditoUsado = datos[2];
    if (!tienda) { return resultadoTiendaInexistente(visita); }
    const resultado = Reglas.validarVisita(visita, tienda, productosPorSku, { creditoUsado: creditoUsado });
    aplicarPedidoRecalculado(visita, resultado.pedidoRecalculado);
    return { valida: resultado.valida, errores: resultado.errores, visita: visita };
  });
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

function fechaIsoValida(texto) {
  return typeof texto === 'string' && !isNaN(Date.parse(texto));
}

function crearErrorHttp(estadoHttp, mensaje) {
  const error = new Error(mensaje);
  error.estadoHttp = estadoHttp;
  return error;
}

/** Los errores esperados (400, 413…) se explican al cliente; los inesperados solo se registran en consola. */
function responderError(res, error) {
  if (error.estadoHttp) {
    return responderJson(res, error.estadoHttp, { error: error.message });
  }
  // Códigos SQLSTATE de la clase 22 = "data exception" (ej. fecha 2026-02-31): es culpa del dato enviado, no del servidor.
  if (error.code && String(error.code).indexOf('22') === 0) {
    return responderJson(res, 400, { error: 'Algún dato tiene un formato inválido' });
  }
  console.error('[DB] Error inesperado:', error);
  responderJson(res, 500, { error: 'Error interno del servidor' });
}

/** Resuelve la promesa con los datos y los envía como JSON 200; cualquier fallo → responderError. */
function responderConsulta(res, promesa) {
  return promesa
    .then(function (datos) { responderJson(res, 200, datos); })
    .catch(function (error) { responderError(res, error); });
}

/** Dirección pública del backend (para armar imagenUrl). URL_PUBLICA la fuerza si hace falta. */
function urlPublica(req) {
  if (process.env.URL_PUBLICA) { return process.env.URL_PUBLICA.replace(/\/+$/, ''); }
  const protocolo = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
  return protocolo + '://' + req.headers.host;
}

// ---------------------------------------------------------------------------
// Manejadores de cada endpoint
// ---------------------------------------------------------------------------
function getSalud(req, res) {
  return Repositorio.contarVisitas()
    .then(function (total) {
      responderJson(res, 200, {
        ok: true,
        servicio: 'tuantojo-ruta-api',
        hora: new Date().toISOString(),
        baseDatos: 'conectada',
        visitasRegistradas: total,
        reglasConectadas: Boolean(Reglas && typeof Reglas.validarVisita === 'function')
      });
    })
    .catch(function (error) {
      console.error('[DB] /api/salud:', error.message);
      responderJson(res, 503, { ok: false, servicio: 'tuantojo-ruta-api', baseDatos: 'sin conexión' });
    });
}

function getProductos(req, res) {
  return responderConsulta(res, Repositorio.obtenerProductos(urlPublica(req)));
}

function getImagen(req, res, sku) {
  return Repositorio.obtenerImagen(sku)
    .then(function (imagen) {
      if (!imagen) { throw crearErrorHttp(404, 'Imagen no encontrada'); }
      res.statusCode = 200;
      res.setHeader('Content-Type', imagen.tipo);
      res.setHeader('Content-Length', imagen.datos.length);
      res.setHeader('Cache-Control', 'public, max-age=' + CACHE_IMAGENES_SEGUNDOS);
      // Un SVG puede traer scripts: estas cabeceras impiden que se ejecuten si alguien abre la URL directo.
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
      res.end(imagen.datos);
    })
    .catch(function (error) { responderError(res, error); });
}

function getVisitas(req, res, parametros) {
  const fecha = parametros.get('fecha');
  if (fecha && !fechaValida(fecha)) {
    return responderJson(res, 400, { error: 'Parámetro fecha inválido (usa AAAA-MM-DD)' });
  }
  return responderConsulta(res, Repositorio.listarVisitas(fecha));
}

function getVisitaPorId(req, res, idVisita) {
  return Repositorio.obtenerVisita(idVisita)
    .then(function (visita) {
      if (!visita) { throw crearErrorHttp(404, 'Visita no encontrada'); }
      responderJson(res, 200, visita);
    })
    .catch(function (error) { responderError(res, error); });
}

/** Suma cantidades y montos por SKU a partir de las partidas de todos los pedidos del día. */
function sumarPorSku(listasDeItems, nombresPorSku) {
  const porSku = {};
  listasDeItems.forEach(function (items) {
    items.forEach(function (item) {
      if (!porSku[item.sku]) {
        porSku[item.sku] = { sku: item.sku, nombre: nombresPorSku[item.sku] || item.sku,
          cantidadTotal: 0, montoTotal: 0, pedidos: 0 };
      }
      porSku[item.sku].cantidadTotal += Number(item.cantidad) || 0;
      // Suma en centavos enteros para evitar errores de punto flotante.
      porSku[item.sku].montoTotal = Math.round(porSku[item.sku].montoTotal * 100 +
        Math.round((Number(item.subtotal) || 0) * 100)) / 100;
      porSku[item.sku].pedidos += 1;
    });
  });
  return Object.keys(porSku).sort().map(function (sku) { return porSku[sku]; });
}

function getConsolidado(req, res, parametros) {
  const fecha = parametros.get('fecha') || diaMX(new Date().toISOString());
  if (!fechaValida(fecha)) {
    return responderJson(res, 400, { error: 'Parámetro fecha inválido (usa AAAA-MM-DD)' });
  }
  const consolidado = Promise.all([Repositorio.obtenerItemsDelDia(fecha), Repositorio.obtenerNombresPorSku()])
    .then(function (resultados) {
      return { fecha: fecha, productos: sumarPorSku(resultados[0], resultados[1]) };
    });
  return responderConsulta(res, consolidado);
}

/** Convierte el cuerpo del POST en objeto visita o lanza un error 400 con un mensaje claro. */
function leerVisitaDelCuerpo(texto) {
  let visita;
  try {
    visita = JSON.parse(texto);
  } catch (e) {
    throw crearErrorHttp(400, 'JSON inválido');
  }
  if (!visita || typeof visita.idVisita !== 'string' || typeof visita.idTienda !== 'string') {
    throw crearErrorHttp(400, 'Faltan idVisita o idTienda');
  }
  if (!fechaIsoValida(visita.fechaCreacion)) {
    throw crearErrorHttp(400, 'fechaCreacion inválida (usa formato ISO 8601)');
  }
  return visita;
}

function responderDuplicado(res, idVisita) {
  responderJson(res, 200, { ok: true, duplicado: true, idVisita: idVisita });
}

/**
 * Otra venta se llevó las piezas entre la validación y el guardado: la visita se rechaza completa con 422
 * (la app la deja como "con problema" y muestra este mensaje en lugar de reintentar sin fin).
 */
function responderStockInsuficiente(res, error) {
  responderJson(res, 422, { ok: false, errores: [{ regla: 'STOCK', campo: 'pedido', mensaje: error.message }] });
}

/**
 * Marca la visita como sincronizada y la guarda descontando el inventario; si otro POST ya la guardó,
 * responde "duplicado" (sin descontar de nuevo).
 */
function guardarVisitaValida(res, visita) {
  const ahora = new Date().toISOString();
  visita.estatusSync = 'sincronizado';
  visita.sincronizadoEn = ahora;
  visita.recibidoEn = ahora;
  if (visita.registroVisita) { visita.registroVisita.estatusSync = 'sincronizado'; }

  return Repositorio.guardarVisitaDescontandoStock(visita)
    .then(function (creada) {
      if (!creada) { return responderDuplicado(res, visita.idVisita); }
      responderJson(res, 201, { ok: true, idVisita: visita.idVisita, recibidoEn: ahora });
    })
    .catch(function (error) {
      if (error.codigo !== Repositorio.CODIGO_STOCK_INSUFICIENTE) { throw error; }
      responderStockInsuficiente(res, error);
    });
}

function validarYGuardarVisita(res, visita) {
  return revalidarVisita(visita).then(function (resultado) {
    if (!resultado.valida) {
      return responderJson(res, 422, { ok: false, errores: resultado.errores });
    }
    return guardarVisitaValida(res, resultado.visita);
  });
}

function postVisita(req, res) {
  return leerCuerpo(req)
    .then(function (texto) {
      const visita = leerVisitaDelCuerpo(texto);
      // IDEMPOTENCIA (capa 4 contra duplicados): un reenvío responde éxito sin volver a guardar.
      // Además, PostgreSQL lo garantiza con la llave primaria (ver Repositorio.guardarVisitaDescontandoStock).
      return Repositorio.existeVisita(visita.idVisita).then(function (existe) {
        if (existe) { return responderDuplicado(res, visita.idVisita); }
        return validarYGuardarVisita(res, visita);
      });
    })
    .catch(function (error) { responderError(res, error); });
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
  const coincideImagen = ruta.match(/^\/api\/imagenes\/([A-Za-z0-9-]+)$/);

  try {
    if (req.method === 'GET' && (ruta === '/' || ruta === '/api')) {
      return responderJson(res, 200, { servicio: 'tuantojo-ruta-api', salud: './api/salud' });
    }
    if (req.method === 'GET' && ruta === '/api/salud') { return getSalud(req, res); }
    if (req.method === 'GET' && ruta === '/api/establecimientos') { return responderConsulta(res, Repositorio.obtenerEstablecimientos()); }
    if (req.method === 'GET' && ruta === '/api/productos') { return getProductos(req, res); }
    if (req.method === 'GET' && coincideImagen) { return getImagen(req, res, coincideImagen[1]); }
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
// Arranque: primero se prepara la base de datos y solo entonces se abre el puerto
// ---------------------------------------------------------------------------
function iniciarServidor() {
  http.createServer(manejarSolicitud).listen(PUERTO, function () {
    console.log('TuAntojo Ruta API escuchando en http://localhost:' + PUERTO);
    console.log('  Reglas de negocio: ' + (Reglas ? 'conectadas' : 'NO encontradas: toda visita se rechaza con 422'));
    console.log('  Umbrales (js/config.js): geocerca ' + CONFIG.RADIO_GEOCERCA_M + ' m, precisión ' +
      CONFIG.PRECISION_MAX_M + ' m, mínimo de compra $' + CONFIG.MONTO_MINIMO_PEDIDO);
    console.log('  Orígenes CORS: ' + ORIGENES_PERMITIDOS.join(', ') + ' + localhost');
  });
}

Siembra.prepararBaseDeDatos(baseDatos, SEMBRAR_AL_ARRANCAR)
  .then(function (resumen) {
    if (resumen.sembrada) {
      console.log('[SEED] Datos iniciales cargados: ' + resumen.establecimientos + ' tiendas, ' + resumen.productos + ' productos con imagen');
    }
    return Repositorio.contarVisitas();
  })
  .then(function (totalVisitas) {
    console.log('[DB] PostgreSQL conectado. Visitas guardadas: ' + totalVisitas);
    iniciarServidor();
  })
  .catch(function (error) {
    console.error('[DB] No se pudo preparar la base de datos: ' + baseDatos.describirError(error));
    process.exit(1);
  });
