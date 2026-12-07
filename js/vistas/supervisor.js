/**
 * Módulo: Controlador del panel de supervisión (self.Vistas.supervisor)
 * Responsable: Integrante 4 – philarvz – Reglas de negocio y panel
 * Propósito: Indicadores del día (visitas, geocerca, exhibidores, pendientes), consolidado por SKU
 *            para almacén y fuente de los datos (local / servidor + hora de actualización).
 *            Lee la bitácora local (IndexedDB, nunca el servidor) y, si el usuario lo pide,
 *            combina con GET /api/visitas y GET /api/consolidado (Network First en el SW).
 * Requisitos que cubre: Sección 6 de AGENTS.md (panel), Fase 3 · entregable 5
 *                       (gráficas en CSS/SVG puro, sin librerías)
 */
(function (raiz) {
  'use strict';

  const UI = raiz.UI;
  const Util = raiz.Util;
  const Reglas = raiz.Reglas;

  let contenedor = null;
  let cancelarSuscripcion = null;
  let productosPorSku = {};

  function $(selector) { return contenedor ? contenedor.querySelector(selector) : null; }

  // ---------------------------------------------------------------------------
  // Lectura de datos
  // ---------------------------------------------------------------------------

  /** Lee los resúmenes de bitácora_local de la fecha (America/Mexico_City). */
  function leerBitacoraDelDia(fecha) {
    return raiz.DB.obtenerTodos(raiz.DB.STORES.BITACORA).then(function (resumenes) {
      return resumenes.filter(function (resumen) {
        return Util.diaMX(resumen.fecha || resumen.fechaCreacion) === fecha;
      });
    });
  }

  /** Lee visitas del Outbox (incluye el pedido con items para el consolidado por SKU). */
  function leerVisitasOutboxDelDia(fecha) {
    return raiz.DB.obtenerTodos(raiz.DB.STORES.OUTBOX).then(function (visitas) {
      return visitas.filter(function (visita) {
        return Util.diaMX(visita.fechaCreacion) === fecha;
      });
    });
  }

  /** Descarga el consolidado del servidor (Network First en el SW). Nunca lanza: regresa null. */
  function pedirConsolidadoServidor(fecha) {
    return Util.fetchConTimeout(Util.urlApi('consolidado') + '?fecha=' + encodeURIComponent(fecha))
      .then(function (respuesta) {
        if (!respuesta.ok) { return null; }
        return respuesta.json();
      })
      .catch(function (error) {
        console.warn('[SUPERVISOR] Sin consolidado del servidor:', error.message);
        return null;
      });
  }

  function pedirVisitasServidor(fecha) {
    return Util.fetchConTimeout(Util.urlApi('visitas') + '?fecha=' + encodeURIComponent(fecha))
      .then(function (respuesta) {
        if (!respuesta.ok) { return []; }
        return respuesta.json();
      })
      .catch(function (error) {
        console.warn('[SUPERVISOR] Sin visitas del servidor:', error.message);
        return null;
      });
  }

  // ---------------------------------------------------------------------------
  // Cálculo de indicadores
  // ---------------------------------------------------------------------------

  /** Agrupa resúmenes por categoría y devuelve un diccionario clave → cantidad. */
  function contarPorCampo(resumenes, campo) {
    const totales = {};
    resumenes.forEach(function (r) {
      const valor = r && r[campo] ? r[campo] : 'sin_dato';
      totales[valor] = (totales[valor] || 0) + 1;
    });
    return totales;
  }

  /** Suma el total de pedidos y agrupa por método de pago (contado vs crédito). */
  function sumarMontos(resumenes) {
    let totalCentavos = 0;
    let contadoCentavos = 0;
    let creditoCentavos = 0;
    resumenes.forEach(function (r) {
      const centavos = Math.round((Number(r.totalPedido) || 0) * 100);
      totalCentavos += centavos;
      if (r.metodoPago === Reglas.METODOS_PAGO.CREDITO) {
        creditoCentavos += centavos;
      } else if (r.metodoPago === Reglas.METODOS_PAGO.CONTADO) {
        contadoCentavos += centavos;
      }
    });
    return {
      total: totalCentavos / 100,
      contado: contadoCentavos / 100,
      credito: creditoCentavos / 100
    };
  }

  /** Lista de exhibidores que requieren mantenimiento (con miniatura si hay foto). */
  function obtenerMantenimientos(resumenes) {
    return resumenes
      .filter(function (r) { return r.requiereMantenimiento; })
      .sort(function (a, b) { return String(b.fecha).localeCompare(String(a.fecha)); });
  }

  /** Suma por SKU desde el Outbox local (incluye los items detallados). */
  function consolidarPorSku(visitasOutbox) {
    const porSku = {};
    visitasOutbox.forEach(function (visita) {
      if (!visita.pedido || !Array.isArray(visita.pedido.items)) { return; }
      visita.pedido.items.forEach(function (item) {
        if (!porSku[item.sku]) {
          const producto = productosPorSku[item.sku] || {};
          porSku[item.sku] = {
            sku: item.sku,
            nombre: producto.nombre || item.sku,
            cantidadTotal: 0,
            montoCentavos: 0,
            pedidos: 0
          };
        }
        porSku[item.sku].cantidadTotal += Number(item.cantidad) || 0;
        porSku[item.sku].montoCentavos += Math.round((Number(item.subtotal) || 0) * 100);
        porSku[item.sku].pedidos += 1;
      });
    });
    return Object.keys(porSku).map(function (sku) {
      const fila = porSku[sku];
      return {
        sku: fila.sku,
        nombre: fila.nombre,
        cantidadTotal: fila.cantidadTotal,
        montoTotal: fila.montoCentavos / 100,
        pedidos: fila.pedidos
      };
    }).sort(function (a, b) { return b.cantidadTotal - a.cantidadTotal; });
  }

  /** Combina el consolidado local con el del servidor por SKU, sin duplicar lo que ya era local. */
  function fusionarConsolidados(local, servidor) {
    if (!servidor || !Array.isArray(servidor.productos)) { return local; }
    const porSku = {};
    local.forEach(function (fila) { porSku[fila.sku] = fila; });
    servidor.productos.forEach(function (fila) {
      if (porSku[fila.sku]) {
        porSku[fila.sku] = {
          sku: fila.sku,
          nombre: porSku[fila.sku].nombre || fila.nombre,
          cantidadTotal: Math.max(porSku[fila.sku].cantidadTotal, fila.cantidadTotal),
          montoTotal: Math.max(porSku[fila.sku].montoTotal, fila.montoTotal),
          pedidos: Math.max(porSku[fila.sku].pedidos, fila.pedidos)
        };
      } else {
        porSku[fila.sku] = {
          sku: fila.sku, nombre: fila.nombre, cantidadTotal: fila.cantidadTotal,
          montoTotal: fila.montoTotal, pedidos: fila.pedidos
        };
      }
    });
    return Object.keys(porSku).map(function (sku) { return porSku[sku]; })
      .sort(function (a, b) { return b.cantidadTotal - a.cantidadTotal; });
  }

  // ---------------------------------------------------------------------------
  // Pintado (gráficas en CSS puro)
  // ---------------------------------------------------------------------------

  /** Genera una gráfica de barras horizontales con proporciones calculadas en CSS. */
  function pintarGraficaBarras(selector, datos, etiquetas) {
    const elemento = $(selector);
    if (!elemento) { return; }
    const entradas = Object.keys(datos);
    if (entradas.length === 0) {
      elemento.innerHTML = '<p class="vista-subtitulo">Sin datos para esta fecha.</p>';
      return;
    }
    const total = entradas.reduce(function (suma, k) { return suma + datos[k]; }, 0);
    const html = entradas.map(function (clave) {
      const cantidad = datos[clave];
      const porcentaje = total === 0 ? 0 : Math.round((cantidad / total) * 100);
      const etiqueta = (etiquetas && etiquetas[clave]) || clave;
      return '<div class="barra"><span class="barra-etiqueta">' + UI.escaparHtml(etiqueta) +
        '</span><span class="barra-pista"><span class="barra-relleno" style="width:' + porcentaje +
        '%" role="img" aria-label="' + cantidad + ' de ' + total + '"></span></span>' +
        '<span class="barra-valor">' + cantidad + ' (' + porcentaje + '%)</span></div>';
    }).join('');
    elemento.innerHTML = html;
  }

  function pintarMantenimientos(lista) {
    if (lista.length === 0) {
      $('#sup-mantenimiento').innerHTML = '<li class="vista-subtitulo">Ningún exhibidor requiere mantenimiento hoy.</li>';
      return;
    }
    $('#sup-mantenimiento').innerHTML = lista.map(function (resumen) {
      const hora = Util.horaMX(resumen.fecha);
      const foto = resumen.tieneFoto
        ? '<span class="mant-chip" aria-label="Tiene foto">📸</span>'
        : '<span class="mant-chip mant-sin-foto" aria-label="Sin foto">📷✗</span>';
      return '<li class="tarjeta mant">' + foto +
        '<div><strong>' + UI.escaparHtml(resumen.nombreTienda || resumen.idTienda) + '</strong>' +
        '<small>' + UI.escaparHtml(resumen.estadoExhibidor || '—') + ' · ' + hora + '</small></div></li>';
    }).join('');
  }

  function pintarConsolidado(lista) {
    if (lista.length === 0) {
      $('#sup-consolidado').innerHTML = '<p class="vista-subtitulo">Sin pedidos aún para esta fecha.</p>';
      return;
    }
    const totalesGenerales = lista.reduce(function (acum, fila) {
      acum.cantidad += fila.cantidadTotal;
      acum.monto += fila.montoTotal;
      return acum;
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

  // ---------------------------------------------------------------------------
  // Carga completa del panel
  // ---------------------------------------------------------------------------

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

  function cargarPanel() {
    const fecha = $('#sup-fecha').value || Util.diaMX(new Date().toISOString());
    const usarServidor = $('#sup-usar-servidor').checked;
    const promesasLocales = Promise.all([
      leerBitacoraDelDia(fecha),
      leerVisitasOutboxDelDia(fecha)
    ]);
    const promesaServidor = usarServidor
      ? Promise.all([pedirVisitasServidor(fecha), pedirConsolidadoServidor(fecha)])
      : Promise.resolve([null, null]);

    Promise.all([promesasLocales, promesaServidor])
      .then(function (datos) {
        if (!contenedor) { return; }
        const resumenes = datos[0][0];
        const visitasOutbox = datos[0][1];
        const visitasServidor = datos[1][0];
        const consolidadoServidor = datos[1][1];

        // KPIs básicos
        const montos = sumarMontos(resumenes);
        $('#sup-kpi-visitas').textContent = String(resumenes.length);
        $('#sup-kpi-pendientes').textContent = resumenes.filter(function (r) {
          return r.estatusSync === raiz.DB.ESTADOS_SYNC.PENDIENTE;
        }).length + ' pendiente(s) por sincronizar';
        $('#sup-kpi-monto').textContent = Util.formatoMoneda(montos.total);
        $('#sup-kpi-pagos').textContent = 'Contado: ' + Util.formatoMoneda(montos.contado) +
          ' · Crédito: ' + Util.formatoMoneda(montos.credito);
        const mantenimientos = obtenerMantenimientos(resumenes);
        $('#sup-kpi-mant').textContent = String(mantenimientos.length);

        // Distribuciones
        pintarGraficaBarras('#sup-barras-geocerca',
          contarPorCampo(resumenes, 'validacionGeocerca'), ETIQUETAS_GEOCERCA);
        pintarGraficaBarras('#sup-barras-exhibidor',
          contarPorCampo(resumenes, 'estadoExhibidor'), ETIQUETAS_EXHIBIDOR);
        pintarMantenimientos(mantenimientos);

        // Consolidado por SKU: local + servidor cuando aplique.
        const consolidadoLocal = consolidarPorSku(visitasOutbox);
        const consolidadoFinal = usarServidor
          ? fusionarConsolidados(consolidadoLocal, consolidadoServidor)
          : consolidadoLocal;
        pintarConsolidado(consolidadoFinal);

        // Fuente visible y hora.
        const fuentes = ['local'];
        if (usarServidor && (visitasServidor || consolidadoServidor)) { fuentes.push('servidor'); }
        $('#sup-fuente').textContent = 'Fuente: ' + fuentes.join(' + ') +
          ' · Actualizado: ' + Util.fechaHoraMX(new Date().toISOString());
      })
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
      (lista || []).forEach(function (p) { productosPorSku[p.sku] = p; });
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
