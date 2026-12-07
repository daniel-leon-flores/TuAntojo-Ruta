/**
 * Módulo: Controlador del panel de supervisión (self.Vistas.supervisor)
 * Responsable: Integrante 4 – philarvz – Reglas de negocio y panel
 * Propósito: Indicadores del día (visitas, geocerca, exhibidores, pendientes), consolidado por SKU
 *            para almacén y fuente de los datos (local / servidor + hora de actualización).
 *            Siempre usa los datos locales (IndexedDB) y, si el usuario lo pide, los combina con
 *            GET /api/visitas (Network First en el SW) sin contar dos veces la misma visita.
 * Requisitos que cubre: Sección 6 de AGENTS.md (panel), Fase 3 · entregable 5
 *                       (gráficas en CSS/SVG puro, sin librerías)
 */
(function (raiz) {
  'use strict';

  const UI = raiz.UI;
  const Util = raiz.Util;
  const Reglas = raiz.Reglas;
  const DB = raiz.DB;

  // Valores de la cabecera `x-sw-fuente` que pone sw.js (sin cabecera = respuesta de la red).
  const FUENTE_SW = { COPIA: 'cache', SIN_COPIA: 'sin-copia' };

  let contenedor = null;
  let cancelarSuscripcion = null;
  let productosPorSku = {};

  function $(selector) { return contenedor ? contenedor.querySelector(selector) : null; }

  // ---------------------------------------------------------------------------
  // Lectura de datos locales (IndexedDB)
  // ---------------------------------------------------------------------------

  /** Resúmenes de bitacora_local del día (America/Mexico_City). */
  function leerBitacoraDelDia(fecha) {
    return DB.obtenerTodos(DB.STORES.BITACORA).then(function (resumenes) {
      return resumenes.filter(function (resumen) {
        return Util.diaMX(resumen.fecha || resumen.fechaCreacion) === fecha;
      });
    });
  }

  /** Visitas completas del Outbox del día (traen las partidas del pedido y la foto). */
  function leerVisitasOutboxDelDia(fecha) {
    return DB.obtenerTodos(DB.STORES.OUTBOX).then(function (visitas) {
      return visitas.filter(function (visita) {
        return Util.diaMX(visita.fechaCreacion) === fecha;
      });
    });
  }

  // ---------------------------------------------------------------------------
  // Lectura de datos del servidor (GET /api/visitas, Network First en el SW)
  // ---------------------------------------------------------------------------

  /**
   * Visitas del día en el servidor (sin fotos). Nunca lanza.
   * DEFENSA: se lee la cabecera `x-sw-fuente` para decirle al supervisor si el dato es EN VIVO o una
   * copia guardada por el Service Worker (y de qué hora), como pide la sección 6.
   * @param {string} fecha AAAA-MM-DD
   * @returns {Promise<{ visitas: Array|null, descripcion: string }>}
   */
  function pedirVisitasServidor(fecha) {
    return Util.fetchConTimeout(Util.urlApi('visitas') + '?fecha=' + encodeURIComponent(fecha))
      .then(function (respuesta) {
        const fuente = respuesta.headers.get('x-sw-fuente');
        if (fuente === FUENTE_SW.SIN_COPIA) {
          return { visitas: null, descripcion: 'servidor no disponible (sin conexión y sin copia guardada)' };
        }
        if (!respuesta.ok) {
          return { visitas: null, descripcion: 'servidor no disponible (HTTP ' + respuesta.status + ')' };
        }
        return respuesta.json().then(function (visitas) {
          return { visitas: visitas, descripcion: describirFuenteServidor(respuesta, fuente) };
        });
      })
      .catch(function (error) {
        console.warn('[SUPERVISOR] Sin visitas del servidor:', error.message);
        return { visitas: null, descripcion: 'servidor no disponible (' + error.message + ')' };
      });
  }

  /** "servidor (en vivo)" o "servidor (copia guardada sin conexión, del <fecha y hora>)". */
  function describirFuenteServidor(respuesta, fuente) {
    if (fuente !== FUENTE_SW.COPIA) { return 'servidor (en vivo)'; }
    const guardadaEn = Number(respuesta.headers.get('x-sw-timestamp'));
    return 'servidor (copia guardada sin conexión, del ' + Util.fechaHoraMX(new Date(guardadaEn).toISOString()) + ')';
  }

  // ---------------------------------------------------------------------------
  // Combinación local + servidor
  // ---------------------------------------------------------------------------

  /**
   * Une dos listas de visitas (o resúmenes) por idVisita, sin duplicar.
   * DEFENSA: una visita ya sincronizada está en los DOS lados; si se sumaran ambas listas se
   * contaría dos veces. Lo local gana porque trae el estatusSync real y la foto.
   */
  function unirPorIdVisita(listaServidor, listaLocal) {
    const porId = {};
    listaServidor.forEach(function (elemento) { porId[elemento.idVisita] = elemento; });
    listaLocal.forEach(function (elemento) { porId[elemento.idVisita] = elemento; });
    return Object.keys(porId).map(function (idVisita) { return porId[idVisita]; });
  }

  /** Convierte una visita del servidor al mismo resumen que guarda bitacora_local. */
  function resumirVisitaServidor(visita) {
    const resumen = DB.resumenParaBitacora(visita);
    const anaquel = visita.observacionesAnaquel || {};
    // Si está en el servidor, está sincronizada (el documento trae el estatus con que se envió).
    resumen.estatusSync = DB.ESTADOS_SYNC.SINCRONIZADO;
    // El servidor quita la foto del listado, pero avisa si la tiene.
    resumen.tieneFoto = Boolean(anaquel.tieneFoto);
    return resumen;
  }

  /**
   * Lee y combina todo lo que necesita el panel.
   * @param {string} fecha AAAA-MM-DD
   * @param {boolean} usarServidor true si el supervisor marcó "Combinar con datos del servidor"
   * @returns {Promise<{ resumenes: Array, visitas: Array, fuentes: string[] }>}
   */
  function leerDatosDelPanel(fecha, usarServidor) {
    let promesaServidor = Promise.resolve({ visitas: null, descripcion: null });
    if (usarServidor) { promesaServidor = pedirVisitasServidor(fecha); }

    return Promise.all([leerBitacoraDelDia(fecha), leerVisitasOutboxDelDia(fecha), promesaServidor])
      .then(function (datos) {
        const servidor = datos[2];
        const visitasServidor = servidor.visitas || [];
        const fuentes = ['este dispositivo (IndexedDB)'];
        if (servidor.descripcion) { fuentes.push(servidor.descripcion); }
        return {
          resumenes: unirPorIdVisita(visitasServidor.map(resumirVisitaServidor), datos[0]),
          visitas: unirPorIdVisita(visitasServidor, datos[1]),
          fuentes: fuentes
        };
      });
  }

  // ---------------------------------------------------------------------------
  // Cálculo de indicadores
  // ---------------------------------------------------------------------------

  /** Agrupa resúmenes por un campo y devuelve un diccionario valor → cantidad. */
  function contarPorCampo(resumenes, campo) {
    const totales = {};
    resumenes.forEach(function (resumen) {
      const valor = resumen[campo] || 'sin_dato';
      totales[valor] = (totales[valor] || 0) + 1;
    });
    return totales;
  }

  /** Suma el total de pedidos y lo separa por método de pago (contado vs crédito), en centavos. */
  function sumarMontos(resumenes) {
    let totalCentavos = 0;
    let contadoCentavos = 0;
    let creditoCentavos = 0;
    resumenes.forEach(function (resumen) {
      const centavos = Math.round((Number(resumen.totalPedido) || 0) * 100);
      totalCentavos += centavos;
      if (resumen.metodoPago === Reglas.METODOS_PAGO.CREDITO) {
        creditoCentavos += centavos;
      } else if (resumen.metodoPago === Reglas.METODOS_PAGO.CONTADO) {
        contadoCentavos += centavos;
      }
    });
    return {
      total: totalCentavos / 100,
      contado: contadoCentavos / 100,
      credito: creditoCentavos / 100
    };
  }

  /** Exhibidores que requieren mantenimiento, del más reciente al más antiguo. */
  function obtenerMantenimientos(resumenes) {
    return resumenes
      .filter(function (resumen) { return resumen.requiereMantenimiento; })
      .sort(function (a, b) { return String(b.fecha).localeCompare(String(a.fecha)); });
  }

  /** Diccionario idVisita → foto (solo las visitas locales la tienen; el servidor no la lista). */
  function fotosPorVisita(visitas) {
    const fotos = {};
    visitas.forEach(function (visita) {
      const anaquel = visita.observacionesAnaquel || {};
      const foto = anaquel.evidenciaFotoBase64;
      if (typeof foto === 'string' && foto.indexOf('data:image/') === 0) {
        fotos[visita.idVisita] = foto;
      }
    });
    return fotos;
  }

  /** Suma piezas, importe y número de pedidos por SKU (consolidado para almacén). */
  function consolidarPorSku(visitas) {
    const porSku = {};
    visitas.forEach(function (visita) {
      if (!visita.pedido || !Array.isArray(visita.pedido.items)) { return; }
      visita.pedido.items.forEach(function (item) {
        if (!porSku[item.sku]) {
          const producto = productosPorSku[item.sku] || {};
          porSku[item.sku] = { sku: item.sku, nombre: producto.nombre || item.sku,
            cantidadTotal: 0, montoCentavos: 0, pedidos: 0 };
        }
        porSku[item.sku].cantidadTotal += Number(item.cantidad) || 0;
        porSku[item.sku].montoCentavos += Math.round((Number(item.subtotal) || 0) * 100);
        porSku[item.sku].pedidos += 1;
      });
    });
    return Object.keys(porSku).map(function (sku) {
      const fila = porSku[sku];
      return { sku: fila.sku, nombre: fila.nombre, cantidadTotal: fila.cantidadTotal,
        montoTotal: fila.montoCentavos / 100, pedidos: fila.pedidos };
    }).sort(function (a, b) { return b.cantidadTotal - a.cantidadTotal; });
  }

  // ---------------------------------------------------------------------------
  // Pintado (gráficas en CSS puro)
  // ---------------------------------------------------------------------------

  /** Gráfica de barras horizontales: el ancho de cada barra es su porcentaje (CSS, sin librerías). */
  function pintarGraficaBarras(selector, datos, etiquetas) {
    const elemento = $(selector);
    if (!elemento) { return; }
    const claves = Object.keys(datos);
    if (claves.length === 0) {
      elemento.innerHTML = '<p class="vista-subtitulo">Sin datos para esta fecha.</p>';
      return;
    }
    const total = claves.reduce(function (suma, clave) { return suma + datos[clave]; }, 0);
    elemento.innerHTML = claves.map(function (clave) {
      const cantidad = datos[clave];
      const porcentaje = total === 0 ? 0 : Math.round((cantidad / total) * 100);
      const etiqueta = (etiquetas && etiquetas[clave]) || clave;
      return '<div class="barra"><span class="barra-etiqueta">' + UI.escaparHtml(etiqueta) +
        '</span><span class="barra-pista"><span class="barra-relleno" style="width:' + porcentaje +
        '%" role="img" aria-label="' + cantidad + ' de ' + total + '"></span></span>' +
        '<span class="barra-valor">' + cantidad + ' (' + porcentaje + '%)</span></div>';
    }).join('');
  }

  /** Miniatura de la foto si está en este dispositivo; si no, un ícono que dice dónde está. */
  function htmlFotoMantenimiento(resumen, fotos) {
    const foto = fotos[resumen.idVisita];
    if (foto) {
      return '<img class="mant-miniatura" src="' + UI.escaparHtml(foto) + '" alt="Foto del exhibidor de ' +
        UI.escaparHtml(resumen.nombreTienda || resumen.idTienda) + '">';
    }
    if (resumen.tieneFoto) {
      return '<span class="mant-chip" title="La foto está en el servidor">📸</span>';
    }
    return '<span class="mant-chip mant-sin-foto" title="Sin foto">📷✗</span>';
  }

  function pintarMantenimientos(lista, fotos) {
    if (lista.length === 0) {
      $('#sup-mantenimiento').innerHTML = '<li class="vista-subtitulo">Ningún exhibidor requiere mantenimiento hoy.</li>';
      return;
    }
    $('#sup-mantenimiento').innerHTML = lista.map(function (resumen) {
      return '<li class="tarjeta mant">' + htmlFotoMantenimiento(resumen, fotos) +
        '<div><strong>' + UI.escaparHtml(resumen.nombreTienda || resumen.idTienda) + '</strong>' +
        '<small>' + UI.escaparHtml(resumen.estadoExhibidor || '—') + ' · ' + Util.horaMX(resumen.fecha) +
        '</small></div></li>';
    }).join('');
  }

  function pintarConsolidado(lista) {
    if (lista.length === 0) {
      $('#sup-consolidado').innerHTML = '<p class="vista-subtitulo">Sin pedidos aún para esta fecha.</p>';
      return;
    }
    const totalesGenerales = lista.reduce(function (acumulado, fila) {
      acumulado.cantidad += fila.cantidadTotal;
      acumulado.monto += fila.montoTotal;
      return acumulado;
    }, { cantidad: 0, monto: 0 });

    const filas = lista.map(function (fila) {
      return '<tr><td>' + UI.escaparHtml(fila.sku) + '</td>' +
        '<td>' + UI.escaparHtml(fila.nombre) + '</td>' +
        '<td class="numero">' + fila.cantidadTotal + '</td>' +
        '<td class="numero">' + fila.pedidos + '</td>' +
        '<td class="numero">' + Util.formatoMoneda(fila.montoTotal) + '</td></tr>';
    }).join('');

    $('#sup-consolidado').innerHTML =
      '<table class="tabla"><thead><tr><th>SKU</th><th>Producto</th>' +
      '<th class="numero">Piezas</th><th class="numero">Pedidos</th>' +
      '<th class="numero">Importe</th></tr></thead><tbody>' + filas + '</tbody>' +
      '<tfoot><tr><th colspan="2">Totales del día</th>' +
      '<th class="numero">' + totalesGenerales.cantidad + '</th><th></th>' +
      '<th class="numero">' + Util.formatoMoneda(totalesGenerales.monto) + '</th></tr></tfoot></table>';
  }

  const ETIQUETAS_GEOCERCA = {
    en_sitio: '✅ En sitio',
    fuera_rango: '⚠️ Fuera de rango',
    manual: '📋 Plan B (manual)',
    sin_dato: '— Sin dato'
  };
  const ETIQUETAS_EXHIBIDOR = {
    optimo: '🟢 Óptimo',
    parcial: '🟡 Parcial',
    vacio: '🔴 Vacío',
    invadido: '🔴 Invadido',
    sin_dato: '— Sin dato'
  };

  /** Tarjetas de números grandes: visitas, pendientes, monto vendido y mantenimientos. */
  function pintarIndicadores(resumenes, mantenimientos) {
    const montos = sumarMontos(resumenes);
    const pendientes = resumenes.filter(function (resumen) {
      return resumen.estatusSync === DB.ESTADOS_SYNC.PENDIENTE;
    }).length;
    $('#sup-kpi-visitas').textContent = String(resumenes.length);
    $('#sup-kpi-pendientes').textContent = pendientes + ' pendiente(s) por sincronizar';
    $('#sup-kpi-monto').textContent = Util.formatoMoneda(montos.total);
    $('#sup-kpi-pagos').textContent = 'Contado: ' + Util.formatoMoneda(montos.contado) +
      ' · Crédito: ' + Util.formatoMoneda(montos.credito);
    $('#sup-kpi-mant').textContent = String(mantenimientos.length);
  }

  /** Pinta todo el panel con los datos ya combinados (local + servidor). */
  function pintarPanel(datos) {
    if (!contenedor) { return; } // el usuario cambió de vista mientras se leían los datos
    const mantenimientos = obtenerMantenimientos(datos.resumenes);
    pintarIndicadores(datos.resumenes, mantenimientos);
    pintarGraficaBarras('#sup-barras-geocerca',
      contarPorCampo(datos.resumenes, 'validacionGeocerca'), ETIQUETAS_GEOCERCA);
    pintarGraficaBarras('#sup-barras-exhibidor',
      contarPorCampo(datos.resumenes, 'estadoExhibidor'), ETIQUETAS_EXHIBIDOR);
    pintarMantenimientos(mantenimientos, fotosPorVisita(datos.visitas));
    pintarConsolidado(consolidarPorSku(datos.visitas));
    $('#sup-fuente').textContent = 'Fuente: ' + datos.fuentes.join(' + ') +
      ' · Actualizado: ' + Util.fechaHoraMX(new Date().toISOString());
  }

  function cargarPanel() {
    const fecha = $('#sup-fecha').value || Util.diaMX(new Date().toISOString());
    leerDatosDelPanel(fecha, $('#sup-usar-servidor').checked)
      .then(pintarPanel)
      .catch(function (error) {
        console.error('[SUPERVISOR] No se pudo armar el panel:', error);
        UI.toast('No se pudo cargar el panel: ' + error.message, 'error');
      });
  }

  // ---------------------------------------------------------------------------
  // Ciclo de vida
  // ---------------------------------------------------------------------------

  function cargarCatalogoProductos() {
    return raiz.Catalogos.obtenerProductos().then(function (lista) {
      productosPorSku = {};
      (lista || []).forEach(function (producto) { productosPorSku[producto.sku] = producto; });
    });
  }

  raiz.Vistas = raiz.Vistas || {};
  raiz.Vistas.supervisor = {
    montar: function (elemento) {
      contenedor = elemento;
      $('#sup-fecha').value = Util.diaMX(new Date().toISOString());
      $('#sup-btn-actualizar').addEventListener('click', cargarPanel);
      $('#sup-usar-servidor').addEventListener('change', cargarPanel);
      $('#sup-fecha').addEventListener('change', cargarPanel);
      // Al sincronizar una visita hay que refrescar los KPIs (el conteo de pendientes baja).
      cancelarSuscripcion = raiz.App.suscribir('SYNC_RESULTADO', cargarPanel);
      cargarCatalogoProductos().then(cargarPanel);
    },
    desmontar: function () {
      if (cancelarSuscripcion) { cancelarSuscripcion(); }
      cancelarSuscripcion = null;
      contenedor = null;
      productosPorSku = {};
    }
  };
})(self);
