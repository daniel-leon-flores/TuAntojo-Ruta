/**
 * Módulo: Cliente de sincronización en la página (self.SyncCliente)
 * Responsable: Integrante 3 – Background Sync, hardware ético y fallback iOS
 * Propósito: Todo lo que la PÁGINA hace para que una visita llegue al servidor:
 *            1. al cerrar la visita: POST inmediato; si falla, encolar y registrar Background Sync;
 *            2. en navegadores SIN Background Sync (Safari/iOS): reintentar al abrir la app, al
 *               volver la red (`online`) y al volver a primer plano (`visibilitychange`);
 *            3. escuchar los mensajes del Service Worker (SYNC_INICIO / SYNC_RESULTADO) para refrescar
 *               el contador, la bitácora y mostrar un toast.
 *            El envío real lo hace SyncCore (compartido con sw.js); aquí solo se decide CUÁNDO.
 * Requisitos que cubre: 5.C (flujo Outbox, evento online, fallback Safari/iOS), 4 capas contra
 *                       condiciones de carrera, comunicación SW → página con postMessage
 *
 * LAS 4 CAPAS CONTRA DUPLICADOS (pregunta probable de defensa):
 *   1. UNA SOLA RUTA por navegador: con SyncManager, `online` solo re-registra 'sync-visitas' y
 *      el envío lo hace el Service Worker; sin SyncManager, lo hace la página. Nunca las dos.
 *   2. CANDADO: SyncCore.procesarOutboxExclusivo() usa navigator.locks (compartido con el SW) o,
 *      si no existe, una bandera en memoria.
 *   3. RE-VERIFICACIÓN: SyncCore vuelve a leer cada visita y confirma que siga `pendiente`
 *      justo antes de enviarla.
 *   4. IDEMPOTENCIA en el backend: reenviar un idVisita ya recibido responde 200 { duplicado: true }
 *      y se trata como éxito.
 */
(function (raiz) {
  'use strict';

  const ESTADOS = raiz.DB.ESTADOS_SYNC;
  const RESULTADO_CIERRE = {
    SINCRONIZADA: 'sincronizada',
    PENDIENTE: 'pendiente',
    ERROR: 'error'
  };
  const MENSAJE_SIN_CONEXION = 'No hay señal. Se enviará cuando vuelva.';

  // ---------------------------------------------------------------------------
  // Soporte del navegador
  // ---------------------------------------------------------------------------

  /** ¿El navegador tiene Background Sync? (Chrome/Edge en Android y escritorio; Safari NO). */
  function soportaBackgroundSync() {
    return 'serviceWorker' in raiz.navigator && 'SyncManager' in raiz;
  }

  // ---------------------------------------------------------------------------
  // Registro de Background Sync (navegadores que lo soportan)
  // ---------------------------------------------------------------------------

  /**
   * Pide al navegador que dispare el evento `sync` con la etiqueta 'sync-visitas' cuando haya red,
   * incluso con la app cerrada (Chrome Android).
   * @returns {Promise<boolean>} true si quedó registrado; false si no se pudo (queda el fallback)
   */
  function registrarSync() {
    if (!soportaBackgroundSync()) { return Promise.resolve(false); }
    return raiz.navigator.serviceWorker.ready
      .then(function (registro) { return registro.sync.register(raiz.CONFIG.SYNC_TAG); })
      .then(function () {
        console.info('[SYNC] Background Sync registrado: ' + raiz.CONFIG.SYNC_TAG);
        return true;
      })
      .catch(function (error) {
        console.warn('[SYNC] No se pudo registrar Background Sync:', error.message);
        return false;
      });
  }

  // ---------------------------------------------------------------------------
  // Flujo al cerrar la visita
  // ---------------------------------------------------------------------------

  /** Copia de la visita con el motivo del último fallo, para que la bitácora lo muestre. */
  function conUltimoError(visita, mensaje) {
    return Object.assign({}, visita, { ultimoError: mensaje || null });
  }

  /**
   * Guarda la visita en IndexedDB según el resultado del POST inmediato.
   * DEFENSA: siempre pasa primero por `encolarVisita` (estatus pendiente) y DESPUÉS se marca
   * sincronizada/error. Así, si la pestaña se cierra entre ambos pasos, la visita queda pendiente y
   * se reenvía; el backend la reconoce por idVisita (idempotencia) y no se duplica.
   */
  function guardarSegunResultado(visita, resultado) {
    const mensajeFallo = resultado.estado === ESTADOS.PENDIENTE ? resultado.mensaje : null;
    return raiz.DB.encolarVisita(conUltimoError(visita, mensajeFallo))
      .then(function () {
        if (resultado.estado === ESTADOS.SINCRONIZADO) {
          return raiz.DB.marcarSincronizada(visita.idVisita, new Date().toISOString());
        }
        if (resultado.estado === ESTADOS.ERROR) {
          return raiz.DB.marcarError(visita.idVisita, resultado.mensaje);
        }
        return null;
      });
  }

  /**
   * Vuelve a descargar los catálogos (el servidor ya descontó el stock del pedido) y avisa a las vistas
   * con CATALOGO_ACTUALIZADO para que repinten las existencias. No se espera: no debe retrasar el aviso
   * de "visita enviada", y si falla (sin señal) la app sigue con el catálogo guardado.
   */
  function refrescarCatalogos() {
    if (!raiz.Catalogos || raiz.navigator.onLine === false) { return Promise.resolve(); }
    return raiz.Catalogos.cargar()
      .then(function () { raiz.App.emitir('CATALOGO_ACTUALIZADO', { tipo: 'CATALOGO_ACTUALIZADO' }); })
      .catch(function (error) {
        console.warn('[SYNC] Catálogo sin actualizar tras enviar la visita:', error.message);
      });
  }

  /** Traduce el estado de SyncCore al resultado que entiende la vista de visita. */
  function resultadoParaLaVista(resultado) {
    if (resultado.estado === ESTADOS.SINCRONIZADO) {
      return { estado: RESULTADO_CIERRE.SINCRONIZADA, duplicado: Boolean(resultado.duplicado) };
    }
    if (resultado.estado === ESTADOS.ERROR) {
      return { estado: RESULTADO_CIERRE.ERROR, mensaje: resultado.mensaje };
    }
    return { estado: RESULTADO_CIERRE.PENDIENTE, mensaje: resultado.mensaje };
  }

  /**
   * Flujo completo de "Cerrar visita" (AGENTS.md 5.C, Outbox paso 1 a 4).
   *  - Con red: POST inmediato. 2xx o duplicado → sincronizada; 4xx → error; red/5xx → pendiente.
   *  - Sin red (navigator.onLine === false): ni se intenta el POST (ahorra 8 s de espera) y queda pendiente.
   *  - Si queda pendiente se registra Background Sync (o se usa el fallback de la página).
   * @param {Object} visita documento completo de la visita (ya validada con las RN)
   * @returns {Promise<{estado: string, duplicado?: boolean, mensaje?: string}>}
   */
  function cerrarVisita(visita) {
    const hayRed = raiz.navigator.onLine !== false;
    const envio = hayRed
      ? raiz.SyncCore.enviarVisita(visita)
      : Promise.resolve({ estado: ESTADOS.PENDIENTE, mensaje: MENSAJE_SIN_CONEXION });

    return envio
      .then(function (resultado) {
        return guardarSegunResultado(visita, resultado).then(function () { return resultado; });
      })
      .then(function (resultado) {
        if (resultado.estado === ESTADOS.PENDIENTE) {
          registrarSync(); // no se espera: guardar la visita ya terminó
        }
        if (resultado.estado === ESTADOS.SINCRONIZADO && visita.pedido) {
          refrescarCatalogos(); // el servidor ya descontó el stock
        }
        return resultadoParaLaVista(resultado);
      });
  }

  // ---------------------------------------------------------------------------
  // Procesar la cola desde la página (fallback y botón "Sincronizar ahora")
  // ---------------------------------------------------------------------------

  /**
   * Procesa el Outbox desde la página, con candado, y avisa a la app con el mismo evento que usa
   * el Service Worker (SYNC_RESULTADO), así contador, bitácora y toast se actualizan igual.
   * @param {string} origen quién lo pidió: 'arranque' | 'online' | 'visible' | 'manual'
   * @returns {Promise<{sincronizadas:number, pendientes:number, errores:number}|null>} `null` si
   *          se omitió porque otro ya estaba procesando
   */
  function procesarDesdePagina(origen) {
    return raiz.SyncCore.procesarOutboxExclusivo({ esperar: false })
      .then(function (resumen) {
        if (!resumen) {
          console.info('[SYNC] (' + origen + ') omitido: otro proceso ya está sincronizando.');
          return null;
        }
        raiz.App.emitir('SYNC_RESULTADO', Object.assign({ tipo: 'SYNC_RESULTADO', origen: origen }, resumen));
        return resumen;
      });
  }

  /** Botón "Enviar ahora" de la bitácora: siempre desde la página, con candado. */
  function sincronizarAhora() {
    return procesarDesdePagina('manual');
  }

  /** ¿Hay visitas pendientes? Evita trabajo (y avisos) cuando la cola está vacía. */
  function hayPendientes() {
    return raiz.DB.contar(raiz.DB.STORES.OUTBOX, 'estatusSync', ESTADOS.PENDIENTE)
      .then(function (cantidad) { return cantidad > 0; })
      .catch(function () { return false; });
  }

  /**
   * Punto único de decisión para `arranque`, `online` y `visible` (capa 1).
   *  - Con Background Sync: solo se vuelve a registrar la etiqueta; el Service Worker envía.
   *  - Sin Background Sync (iOS): la página procesa la cola.
   */
  function alRecuperarOportunidad(origen) {
    if (raiz.navigator.onLine === false) { return Promise.resolve(); }
    return hayPendientes().then(function (pendientes) {
      if (!pendientes) { return null; }
      if (!soportaBackgroundSync()) { return procesarDesdePagina(origen); }
      // Con Background Sync el envío lo hace el SW; solo si el navegador rechaza el registro
      // (ej. permiso de sincronización en segundo plano desactivado) se usa la ruta de la página.
      return registrarSync().then(function (registrado) {
        return registrado ? null : procesarDesdePagina(origen);
      });
    }).catch(function (error) {
      console.error('[SYNC] (' + origen + ') falló:', error.message);
    });
  }

  // ---------------------------------------------------------------------------
  // Mensajes del Service Worker y de la propia página
  // ---------------------------------------------------------------------------

  /** SYNC_RESULTADO: refresca el contador y avisa solo cuando hubo algo que contar. */
  function alTerminarSync(datos) {
    raiz.App.refrescarPendientes();
    if (datos.sincronizadas > 0) {
      refrescarCatalogos(); // las visitas enviadas descontaron stock en el servidor
      raiz.UI.toast(datos.sincronizadas === 1 ? 'Visita enviada.' : datos.sincronizadas + ' visitas enviadas.', 'ok');
    }
    if (datos.errores > 0) {
      raiz.UI.toast('Hay visitas con problema. Revísalas en Visitas.', 'aviso', 6000);
    }
  }

  // ---------------------------------------------------------------------------
  // Arranque
  // ---------------------------------------------------------------------------

  /** Conecta todos los disparadores. Lo llama App.iniciar() una sola vez. */
  function iniciar() {
    raiz.App.suscribir('SYNC_RESULTADO', alTerminarSync);

    raiz.addEventListener('online', function () { alRecuperarOportunidad('online'); });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') { alRecuperarOportunidad('visible'); }
    });
    alRecuperarOportunidad('arranque');

    console.info('[SYNC] Cliente iniciado. Background Sync: ' + (soportaBackgroundSync() ? 'sí' : 'no (fallback de la página)'));
  }

  raiz.SyncCliente = {
    RESULTADO_CIERRE: RESULTADO_CIERRE,
    soportaBackgroundSync: soportaBackgroundSync,
    registrarSync: registrarSync,
    cerrarVisita: cerrarVisita,
    sincronizarAhora: sincronizarAhora,
    iniciar: iniciar
  };
})(self);
