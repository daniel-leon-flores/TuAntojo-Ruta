/**
 * Módulo: Wrapper de IndexedDB (self.DB)
 * Responsable: Integrante 2 – Andrea Aquino – Motor de persistencia y patrón Outbox
 * Propósito: Mini-wrapper propio (sin librerías) sobre los tres stores de la app:
 *            `catalogos`, `outbox_visitas` y `bitacora_local`. Expone una promesa por operación
 *            y concentra aquí la regla RN-07 para que se cumpla también desde la consola.
 *            Se carga en la página (<script defer>) y en el Service Worker (importScripts),
 *            por eso NO usa window ni document.
 * Requisitos que cubre: 3.2 (stores, keyPath, índices y estados), 5.C (API mínima del wrapper),
 *                       RN-07 (inmutabilidad de registros sincronizados), 4.B (cuota / QuotaExceededError)
 */
(function (raiz) {
  'use strict';

  const CONFIG = raiz.CONFIG || {};
  const NOMBRE_BD = CONFIG.DB_NOMBRE || 'tuantojo-ruta';
  const VERSION_BD = CONFIG.DB_VERSION || 1;

  // Nombres de stores e índices en un solo lugar: evitar cadenas repetidas en todo el módulo.
  const STORES = {
    CATALOGOS: 'catalogos',
    OUTBOX: 'outbox_visitas',
    BITACORA: 'bitacora_local'
  };
  const INDICE_ESTATUS = 'estatusSync';
  const INDICE_TIPO = 'tipo';
  const INDICE_TIENDA = 'idTienda';
  const INDICE_FECHA = 'fecha';

  // DEFENSA: estados en constantes, nunca cadenas sueltas; sync-core y la bitácora los reutilizan.
  const ESTADOS_SYNC = {
    PENDIENTE: 'pendiente',
    SINCRONIZADO: 'sincronizado',
    ERROR: 'error'
  };

  // Cada tipo de catálogo se identifica por un campo distinto del enunciado.
  const TIPOS_CATALOGO = {
    establecimiento: 'idTienda',
    producto: 'sku'
  };

  // DEFENSA: RN-07 protege la visita completa Y su resumen; ambos comparten keyPath `idVisita`.
  const STORES_PROTEGIDOS = [STORES.OUTBOX, STORES.BITACORA];
  function esStoreProtegido(store) {
    return STORES_PROTEGIDOS.indexOf(store) !== -1;
  }

  // Conexión reutilizada: TODAS las operaciones comparten la misma promesa de apertura.
  let promesaConexion = null;

  // ---------------------------------------------------------------------------
  // Errores legibles
  // ---------------------------------------------------------------------------

  /**
   * Convierte cualquier error de IndexedDB en uno con mensaje entendible y prefijo de módulo.
   * @param {*} error error original (puede ser DOMException o undefined)
   * @param {string} accion qué se estaba haciendo
   * @returns {Error} error con mensaje para desarrollador y para la UI
   */
  function errorLegible(error, accion) {
    let detalle = error && error.message ? error.message : String(error || 'error desconocido');
    // DEFENSA: QuotaExceededError es el que más confunde en campo (fotos en base64 llenan la cuota).
    if (error && error.name === 'QuotaExceededError') {
      detalle = 'No hay espacio en el teléfono. Borra el historial enviado en Visitas ' +
        'o libera espacio y vuelve a intentar.';
    }
    const resultado = new Error('[DB] ' + accion + ': ' + detalle);
    resultado.causa = error || null;
    // La interfaz usa esta bandera para mostrar un mensaje sencillo en lugar del texto técnico.
    resultado.sinEspacio = Boolean(error && error.name === 'QuotaExceededError');
    return resultado;
  }

  // ---------------------------------------------------------------------------
  // Apertura y creación de la base
  // ---------------------------------------------------------------------------

  /** Crea los tres stores con sus índices, solo la primera vez (onupgradeneeded). */
  function crearStores(conexion) {
    if (!conexion.objectStoreNames.contains(STORES.CATALOGOS)) {
      const catalogos = conexion.createObjectStore(STORES.CATALOGOS, { keyPath: 'clave' });
      catalogos.createIndex(INDICE_TIPO, INDICE_TIPO, { unique: false });
    }
    if (!conexion.objectStoreNames.contains(STORES.OUTBOX)) {
      const outbox = conexion.createObjectStore(STORES.OUTBOX, { keyPath: 'idVisita' });
      outbox.createIndex(INDICE_ESTATUS, INDICE_ESTATUS, { unique: false });
      outbox.createIndex(INDICE_TIENDA, INDICE_TIENDA, { unique: false });
      outbox.createIndex('fechaCreacion', 'fechaCreacion', { unique: false });
    }
    if (!conexion.objectStoreNames.contains(STORES.BITACORA)) {
      const bitacora = conexion.createObjectStore(STORES.BITACORA, { keyPath: 'idVisita' });
      bitacora.createIndex(INDICE_ESTATUS, INDICE_ESTATUS, { unique: false });
      bitacora.createIndex(INDICE_FECHA, INDICE_FECHA, { unique: false });
    }
  }

  /**
   * Abre (una sola vez) la base `tuantojo-ruta`.
   * @returns {Promise<IDBDatabase>} la conexión reutilizada
   */
  function abrir() {
    if (promesaConexion) { return promesaConexion; }

    promesaConexion = new Promise(function (resolve, reject) {
      let solicitud;
      try {
        solicitud = indexedDB.open(NOMBRE_BD, VERSION_BD);
      } catch (error) {
        reject(errorLegible(error, 'abrir la base de datos'));
        return;
      }

      solicitud.onupgradeneeded = function (evento) {
        crearStores(evento.target.result);
      };
      solicitud.onsuccess = function (evento) {
        const conexion = evento.target.result;
        // DEFENSA: si otra pestaña pide una versión nueva, cerramos para no bloquear su actualización.
        conexion.onversionchange = function () {
          conexion.close();
          promesaConexion = null;
        };
        resolve(conexion);
      };
      solicitud.onerror = function () {
        reject(errorLegible(solicitud.error, 'abrir la base de datos'));
      };
      solicitud.onblocked = function () {
        // No rechazamos: en cuanto se cierren las pestañas viejas, la actualización continúa.
        console.warn('[DB] Actualización bloqueada: cierra las otras pestañas de TuAntojo Ruta.');
      };
    });

    // Si la apertura falla (ej. modo privado), se olvida la promesa para permitir reintentar.
    promesaConexion = promesaConexion.catch(function (error) {
      promesaConexion = null;
      throw error;
    });
    return promesaConexion;
  }

  // ---------------------------------------------------------------------------
  // Helper transaccional
  // ---------------------------------------------------------------------------

  /**
   * Ejecuta `operar` dentro de una transacción y regresa una promesa.
   * DEFENSA: la promesa se resuelve en tx.oncomplete, NO en request.onsuccess. Así garantizamos
   * que todas las escrituras fueron confirmadas antes de avisar a la UI (pregunta de defensa).
   * Si `operar` falla de forma síncrona, se aborta la transacción: nunca quedan escrituras parciales.
   * @param {string|string[]} nombresStores uno o varios stores de la MISMA transacción
   * @param {'readonly'|'readwrite'} modo modo de la transacción
   * @param {Function} operar recibe (stores, abortar, fijarResultado)
   * @param {string} descripcion texto para el error si algo falla
   * @returns {Promise<*>} lo que `operar` fijó o devolvió
   */
  function transaccion(nombresStores, modo, operar, descripcion) {
    return abrir().then(function (conexion) {
      return new Promise(function (resolve, reject) {
        const lista = Array.isArray(nombresStores) ? nombresStores : [nombresStores];
        let tx;
        let resultado;
        let terminado = false;
        let motivoAborto = null;

        try {
          tx = conexion.transaction(lista, modo);
        } catch (error) {
          reject(errorLegible(error, descripcion));
          return;
        }

        function abortar(mensaje) {
          motivoAborto = errorLegible(new Error(mensaje), descripcion);
          tx.abort();
        }
        function fijarResultado(valor) {
          resultado = valor;
        }

        tx.oncomplete = function () {
          if (terminado) { return; }
          terminado = true;
          resolve(resultado);
        };
        tx.onerror = function () {
          if (terminado) { return; }
          terminado = true;
          console.error('[DB] Falló la transacción: ' + descripcion);
          reject(motivoAborto || errorLegible(tx.error, descripcion));
        };
        tx.onabort = function () {
          if (terminado) { return; }
          terminado = true;
          reject(motivoAborto || errorLegible(tx.error, 'transacción abortada al ' + descripcion));
        };

        try {
          const valorInicial = operar(lista.map(function (nombre) { return tx.objectStore(nombre); }),
            abortar, fijarResultado);
          if (valorInicial !== undefined) { resultado = valorInicial; }
        } catch (error) {
          if (terminado) { return; }
          terminado = true;
          const fallo = errorLegible(error, descripcion);
          // DEFENSA: abortar explícitamente evita que se confirmen las escrituras ya encoladas.
          // `terminado` ya es true, así que onabort/onerror no rechazan una segunda vez.
          try {
            tx.abort();
          } catch (ignorado) {
            // La transacción ya estaba cerrada: no queda nada que abortar.
          }
          reject(fallo);
        }
      });
    });
  }

  // ---------------------------------------------------------------------------
  // Operaciones genéricas
  // ---------------------------------------------------------------------------

  /**
   * Guarda o reemplaza un objeto por su keyPath.
   * DEFENSA: en Outbox y en Bitácora se bloquea sobrescribir un registro sincronizado, aunque se
   * llame desde la consola (RN-07 aplica a TODA la capa de datos, no solo a la vista).
   */
  function poner(store, objeto) {
    return transaccion(store, 'readwrite', function (stores, abortar) {
      if (!esStoreProtegido(store) || !objeto || !objeto.idVisita) {
        stores[0].put(objeto);
        return objeto;
      }
      stores[0].get(objeto.idVisita).onsuccess = function (evento) {
        const anterior = evento.target.result;
        if (anterior && anterior.estatusSync === ESTADOS_SYNC.SINCRONIZADO) {
          abortar('El registro ' + objeto.idVisita + ' de ' + store +
            ' es sincronizado y no se puede sobrescribir (RN-07).');
          return;
        }
        stores[0].put(objeto);
      };
      return objeto;
    }, 'guardar en ' + store + ': ' + (objeto && objeto.idVisita ? objeto.idVisita : ''));
  }

  /** Lee un objeto por clave, o `null` si no existe. */
  function obtener(store, clave) {
    return transaccion(store, 'readonly', function (stores, abortar, fijar) {
      stores[0].get(clave).onsuccess = function (evento) {
        fijar(evento.target.result || null);
      };
    }, 'leer ' + store);
  }

  /** Devuelve todos los objetos de un store. */
  function obtenerTodos(store) {
    return transaccion(store, 'readonly', function (stores, abortar, fijar) {
      stores[0].getAll().onsuccess = function (evento) {
        fijar(evento.target.result || []);
      };
    }, 'listar ' + store);
  }

  /** Devuelve todos los objetos cuyo índice coincide exactamente con `valor`. */
  function obtenerPorIndice(store, indice, valor) {
    return transaccion(store, 'readonly', function (stores, abortar, fijar) {
      stores[0].index(indice).getAll(valor).onsuccess = function (evento) {
        fijar(evento.target.result || []);
      };
    }, 'consultar ' + store + ' por ' + indice);
  }

  /** Borra un objeto por clave; resuelve `true` aunque no existiera (RN-07 en ambos stores). */
  function eliminar(store, clave) {
    return transaccion(store, 'readwrite', function (stores, abortar) {
      if (!esStoreProtegido(store)) {
        stores[0].delete(clave);
        return true;
      }
      stores[0].get(clave).onsuccess = function (evento) {
        const anterior = evento.target.result;
        if (anterior && anterior.estatusSync === ESTADOS_SYNC.SINCRONIZADO) {
          abortar('El registro ' + clave + ' de ' + store +
            ' es sincronizado y no se puede eliminar (RN-07).');
          return;
        }
        stores[0].delete(clave);
      };
      return true;
    }, 'eliminar de ' + store);
  }

  /** Cuenta todos los registros, o solo los que coinciden con un índice. */
  function contar(store, indice, valor) {
    return transaccion(store, 'readonly', function (stores, abortar, fijar) {
      const peticion = indice ? stores[0].index(indice).count(valor) : stores[0].count();
      peticion.onsuccess = function (evento) {
        fijar(evento.target.result || 0);
      };
    }, 'contar ' + store);
  }

  // ---------------------------------------------------------------------------
  // Catálogos y visita (API específica del Outbox)
  // ---------------------------------------------------------------------------

  /**
   * Guarda un catálogo completo en UNA sola transacción.
   * @param {'establecimiento'|'producto'} tipo
   * @param {Array<Object>} lista objetos del catálogo del servidor
   * @returns {Promise<number>} número de registros guardados
   */
  function guardarCatalogo(tipo, lista) {
    return transaccion(STORES.CATALOGOS, 'readwrite', function (stores, abortar, fijar) {
      const campoClave = TIPOS_CATALOGO[tipo];
      if (!campoClave) {
        abortar('Tipo de catálogo desconocido: ' + tipo);
        return;
      }
      const actualizadoEn = new Date().toISOString();
      const elementos = Array.isArray(lista) ? lista : [];
      elementos.forEach(function (datos) {
        stores[0].put({
          clave: tipo + ':' + datos[campoClave],
          tipo: tipo,
          datos: datos,
          actualizadoEn: actualizadoEn
        });
      });
      fijar(elementos.length);
    }, 'guardar catálogo ' + tipo);
  }

  /** Copia profunda sencilla: nunca modificamos el objeto que recibió el llamador. */
  function copiar(objeto) {
    return JSON.parse(JSON.stringify(objeto));
  }

  /** Prepara una visita antes de encolarla: valores por defecto y sincronización pendiente. */
  function prepararVisita(visita) {
    if (!visita || !visita.idVisita) {
      throw new Error('Falta idVisita');
    }
    const copia = copiar(visita);
    copia.estatusSync = ESTADOS_SYNC.PENDIENTE;
    copia.intentosSync = Number(copia.intentosSync) || 0;
    copia.ultimoError = copia.ultimoError || null;
    copia.sincronizadoEn = copia.sincronizadoEn || null;
    copia.fechaCreacion = copia.fechaCreacion || new Date().toISOString();
    if (copia.registroVisita) {
      copia.registroVisita.estatusSync = copia.estatusSync;
    }
    return copia;
  }

  /**
   * Resumen ligero para `bitacora_local`: SIN foto, con lo que necesitan bitácora y panel.
   * @param {Object} visita visita completa del outbox
   * @returns {Object} resumen
   */
  function resumenParaBitacora(visita) {
    const registro = visita.registroVisita || {};
    const pedido = visita.pedido || {};
    const anaquel = visita.observacionesAnaquel || {};
    return {
      idVisita: visita.idVisita,
      idTienda: visita.idTienda,
      nombreTienda: visita.nombreTienda || null,
      idPreventista: visita.idPreventista || null,
      fecha: visita.fechaCreacion,
      fechaCreacion: visita.fechaCreacion,
      estatusSync: visita.estatusSync,
      intentosSync: visita.intentosSync || 0,
      ultimoError: visita.ultimoError || null,
      sincronizadoEn: visita.sincronizadoEn || null,
      totalPedido: pedido.totalPedido || 0,
      metodoPago: pedido.metodoPago || null,
      validacionGeocerca: registro.validacionGeocerca || null,
      distanciaMetros: registro.distanciaMetros || null,
      estadoExhibidor: anaquel.estadoExhibidor || null,
      requiereMantenimiento: Boolean(anaquel.requiereMantenimiento),
      tieneFoto: Boolean(anaquel.evidenciaFotoBase64),
      tieneSelfie: Boolean(registro.planB && registro.planB.selfieBase64)
    };
  }

  /** Actualiza o crea el resumen de bitácora dentro de una transacción ya abierta. */
  function actualizarResumenEnTransaccion(storeBitacora, visita) {
    storeBitacora.get(visita.idVisita).onsuccess = function (evento) {
      const anterior = evento.target.result;
      // DEFENSA: un resumen sincronizado es inmutable; solo purgarSincronizadas() lo borra.
      if (anterior && anterior.estatusSync === ESTADOS_SYNC.SINCRONIZADO) { return; }
      storeBitacora.put(Object.assign({}, anterior || {}, resumenParaBitacora(visita)));
    };
  }

  /**
   * Encola una visita en `outbox_visitas` y su resumen en `bitacora_local`, en una transacción.
   * Rechaza si el idVisita ya estaba sincronizado (RN-07).
   * @param {Object} visita documento completo de la visita
   * @returns {Promise<Object>} la visita guardada
   */
  function encolarVisita(visita) {
    return transaccion([STORES.OUTBOX, STORES.BITACORA], 'readwrite', function (stores, abortar, fijar) {
      let normal;
      try {
        normal = prepararVisita(visita);
      } catch (error) {
        abortar(error.message);
        return;
      }
      stores[0].get(normal.idVisita).onsuccess = function (evento) {
        const anterior = evento.target.result;
        if (anterior && anterior.estatusSync === ESTADOS_SYNC.SINCRONIZADO) {
          abortar('La visita ' + normal.idVisita + ' ya está sincronizada; no se puede volver a encolar (RN-07).');
          return;
        }
        // DEFENSA: aunque el outbox se hubiera purgado, un resumen sincronizado no se sobrescribe.
        stores[1].get(normal.idVisita).onsuccess = function (eventoBitacora) {
          const resumenAnterior = eventoBitacora.target.result;
          if (resumenAnterior && resumenAnterior.estatusSync === ESTADOS_SYNC.SINCRONIZADO) {
            abortar('El resumen ' + normal.idVisita + ' es sincronizado y no se puede sobrescribir (RN-07).');
            return;
          }
          stores[0].put(normal);
          stores[1].put(resumenParaBitacora(normal));
          fijar(normal);
        };
      };
    }, 'encolar visita');
  }

  /** Confirma sincronización: actualiza outbox y bitácora. Un duplicado del servidor no cambia nada. */
  function marcarSincronizada(idVisita, fecha) {
    return transaccion([STORES.OUTBOX, STORES.BITACORA], 'readwrite', function (stores, abortar, fijar) {
      stores[0].get(idVisita).onsuccess = function (evento) {
        const visita = evento.target.result;
        if (!visita) {
          abortar('No existe la visita ' + idVisita);
          return;
        }
        // DEFENSA: idempotencia local; si ya estaba sincronizada, no se toca (RN-07).
        if (visita.estatusSync === ESTADOS_SYNC.SINCRONIZADO) {
          fijar(visita);
          return;
        }
        visita.estatusSync = ESTADOS_SYNC.SINCRONIZADO;
        visita.sincronizadoEn = fecha || new Date().toISOString();
        visita.ultimoError = null;
        if (visita.registroVisita) {
          visita.registroVisita.estatusSync = visita.estatusSync;
        }
        stores[0].put(visita);
        actualizarResumenEnTransaccion(stores[1], visita);
        fijar(visita);
      };
    }, 'marcar visita sincronizada');
  }

  /** Cambia el estatus de sincronización de una visita NO sincronizada (marcarError / reintentar). */
  function cambiarEstatus(idVisita, estatus, mensaje, incrementarIntentos, descripcion) {
    return transaccion([STORES.OUTBOX, STORES.BITACORA], 'readwrite', function (stores, abortar, fijar) {
      stores[0].get(idVisita).onsuccess = function (evento) {
        const visita = evento.target.result;
        if (!visita) {
          abortar('No existe la visita ' + idVisita);
          return;
        }
        // DEFENSA: RN-07 también bloquea los cambios de metadatos sobre registros sincronizados.
        if (visita.estatusSync === ESTADOS_SYNC.SINCRONIZADO) {
          abortar('La visita ' + idVisita + ' ya está sincronizada (RN-07).');
          return;
        }
        visita.estatusSync = estatus;
        visita.ultimoError = mensaje || null;
        if (incrementarIntentos) {
          visita.intentosSync = (Number(visita.intentosSync) || 0) + 1;
        }
        if (visita.registroVisita) {
          visita.registroVisita.estatusSync = estatus;
        }
        stores[0].put(visita);
        actualizarResumenEnTransaccion(stores[1], visita);
        fijar(visita);
      };
    }, descripcion);
  }

  /** El servidor rechazó la visita con 4xx: estatus `error` y motivo visible. */
  function marcarError(idVisita, mensaje) {
    return cambiarEstatus(idVisita, ESTADOS_SYNC.ERROR, mensaje, false, 'marcar error de visita');
  }

  /** Fallo de red o 5xx: sigue `pendiente`, cuenta el intento y guarda el último motivo. */
  function registrarIntentoFallido(idVisita, mensaje) {
    return cambiarEstatus(idVisita, ESTADOS_SYNC.PENDIENTE, mensaje, true, 'registrar intento fallido');
  }

  /**
   * Actualiza una visita pendiente o en error (metadatos de sincronización).
   * Si `cambios.estatusSync` viene, actualiza también `registroVisita.estatusSync`.
   * Rechaza explícitamente si alguien intenta marcar `sincronizado` por esta vía.
   */
  function actualizarVisita(idVisita, cambios) {
    return transaccion([STORES.OUTBOX, STORES.BITACORA], 'readwrite', function (stores, abortar, fijar) {
      stores[0].get(idVisita).onsuccess = function (evento) {
        const visita = evento.target.result;
        if (!visita) {
          abortar('No existe la visita ' + idVisita);
          return;
        }
        if (visita.estatusSync === ESTADOS_SYNC.SINCRONIZADO) {
          abortar('La visita ' + idVisita + ' es sincronizada y no se puede editar (RN-07).');
          return;
        }
        if (cambios && cambios.estatusSync === ESTADOS_SYNC.SINCRONIZADO) {
          abortar('Para confirmar sincronización usa marcarSincronizada().');
          return;
        }
        const actualizada = Object.assign({}, visita, cambios || {}, { idVisita: idVisita });
        // DEFENSA: bitacora.js usa esta función para volver a encolar un `error`; el estatus del
        // registro de visita debe acompañar al de la visita (mismo criterio que marcarSincronizada).
        if (cambios && cambios.estatusSync && actualizada.registroVisita) {
          actualizada.registroVisita = Object.assign({}, actualizada.registroVisita, {
            estatusSync: cambios.estatusSync
          });
        }
        stores[0].put(actualizada);
        actualizarResumenEnTransaccion(stores[1], actualizada);
        fijar(actualizada);
      };
    }, 'actualizar visita');
  }

  /** Elimina una visita NO sincronizada de ambos stores, en una transacción. */
  function eliminarVisita(idVisita) {
    return transaccion([STORES.OUTBOX, STORES.BITACORA], 'readwrite', function (stores, abortar, fijar) {
      stores[0].get(idVisita).onsuccess = function (evento) {
        const visita = evento.target.result;
        if (!visita) {
          fijar(false);
          return;
        }
        if (visita.estatusSync === ESTADOS_SYNC.SINCRONIZADO) {
          abortar('La visita ' + idVisita + ' es sincronizada y no se puede eliminar (RN-07).');
          return;
        }
        stores[0].delete(idVisita);
        stores[1].delete(idVisita);
        fijar(true);
      };
    }, 'eliminar visita');
  }

  /**
   * Purgar Historial Sincronizado: recorre el índice `estatusSync` con un cursor y borra TODAS
   * las sincronizadas de `outbox_visitas` (y sus resúmenes) en UNA sola transacción (RN-07).
   * @returns {Promise<number>} número de visitas purgadas
   */
  function purgarSincronizadas() {
    return transaccion([STORES.OUTBOX, STORES.BITACORA], 'readwrite', function (stores, abortar, fijar) {
      let purgadas = 0;
      stores[0].index(INDICE_ESTATUS).openCursor(ESTADOS_SYNC.SINCRONIZADO).onsuccess = function (evento) {
        const cursor = evento.target.result;
        if (!cursor) {
          fijar(purgadas);
          return;
        }
        const idVisita = cursor.value.idVisita;
        cursor.delete();
        stores[1].delete(idVisita);
        purgadas++;
        cursor.continue();
      };
    }, 'purgar historial sincronizado');
  }

  raiz.DB = {
    ESTADOS_SYNC: ESTADOS_SYNC,
    STORES: STORES,
    abrir: abrir,
    poner: poner,
    obtener: obtener,
    obtenerTodos: obtenerTodos,
    obtenerPorIndice: obtenerPorIndice,
    eliminar: eliminar,
    contar: contar,
    guardarCatalogo: guardarCatalogo,
    encolarVisita: encolarVisita,
    marcarSincronizada: marcarSincronizada,
    marcarError: marcarError,
    registrarIntentoFallido: registrarIntentoFallido,
    actualizarVisita: actualizarVisita,
    eliminarVisita: eliminarVisita,
    purgarSincronizadas: purgarSincronizadas,
    // Función pura (no toca IndexedDB): el panel de supervisión la usa para resumir también las
    // visitas que llegan del servidor con el mismo formato que la bitácora local.
    resumenParaBitacora: resumenParaBitacora
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = raiz.DB;
  }
})(typeof self !== 'undefined' ? self : globalThis);
