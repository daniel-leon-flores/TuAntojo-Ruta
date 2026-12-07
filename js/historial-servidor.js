/**
 * Módulo: Historial de visitas del servidor (self.HistorialServidor)
 * Responsable: Integrante 4 – philarvz – Reglas de negocio y panel
 * Propósito: Pedir al servidor las visitas que ya recibió (de TODOS los dispositivos) para que el panel del
 *            supervisor y "Mis visitas" no dependan solo de lo guardado en este teléfono. Como la app no maneja
 *            sesiones, cualquiera que abra la app ve lo mismo que hay en la oficina.
 * Requisitos que cubre: Problema 4 (visibilidad sin que el vendedor regrese), sección 5.B (GET /visitas con
 *                       Network First en el SW), sección 6 (indicar la fuente de los datos)
 */
(function (raiz) {
  'use strict';

  const DB = raiz.DB;
  const Util = raiz.Util;

  // Valores de la cabecera `x-sw-fuente` que pone sw.js (sin cabecera = respuesta de la red).
  const FUENTE_SW = { COPIA: 'cache', SIN_COPIA: 'sin-copia' };

  /** "oficina (al momento)" o "oficina (copia guardada el <fecha y hora>)". */
  function describirFuente(respuesta, fuente) {
    if (fuente !== FUENTE_SW.COPIA) { return 'oficina (al momento)'; }
    const guardadaEn = Number(respuesta.headers.get('x-sw-timestamp'));
    return 'oficina (copia guardada el ' + Util.fechaHoraMX(new Date(guardadaEn).toISOString()) + ')';
  }

  /**
   * Visitas que tiene el servidor (sin fotos). Nunca rechaza la promesa: si no hay internet, el servidor
   * no responde a tiempo (ej. un plan gratuito "dormido") o no hay copia guardada, regresa `visitas: null`.
   * DEFENSA: se lee la cabecera `x-sw-fuente` para decir si el dato es EN VIVO o una copia guardada por el
   * Service Worker (y de qué hora), como pide la sección 6.
   * @param {string} [fecha] AAAA-MM-DD; sin fecha regresa todas las visitas.
   * @returns {Promise<{ visitas: Array|null, descripcion: string|null }>}
   */
  function pedirVisitas(fecha) {
    const consulta = fecha ? '?fecha=' + encodeURIComponent(fecha) : '';
    return Util.fetchConTimeout(Util.urlApi('visitas') + consulta)
      .then(function (respuesta) {
        const fuente = respuesta.headers.get('x-sw-fuente');
        if (fuente === FUENTE_SW.SIN_COPIA || !respuesta.ok) {
          return { visitas: null, descripcion: null };
        }
        return respuesta.json().then(function (visitas) {
          return { visitas: visitas, descripcion: describirFuente(respuesta, fuente) };
        });
      })
      .catch(function (error) {
        console.warn('[HISTORIAL] Sin visitas del servidor:', error.message);
        return { visitas: null, descripcion: null };
      });
  }

  /**
   * Una sola visita COMPLETA, con foto (GET /api/visitas/:idVisita). Sirve para ver la foto del exhibidor o la selfie
   * cuando ya no está en este teléfono (se borró el historial enviado o la tomó otro dispositivo).
   * Nunca rechaza la promesa: sin internet y sin copia guardada (el SW responde 503) regresa null.
   * DEFENSA: la foto se pide solo cuando la persona la quiere ver; el listado viaja sin fotos para
   * no gastar datos móviles en zonas con mala señal.
   * @param {string} idVisita
   * @returns {Promise<Object|null>} la visita completa o null
   */
  function pedirVisita(idVisita) {
    return Util.fetchConTimeout(Util.urlApi('visitas/' + encodeURIComponent(idVisita)))
      .then(function (respuesta) {
        if (!respuesta.ok) { return null; }
        return respuesta.json();
      })
      .catch(function (error) {
        console.warn('[HISTORIAL] No se pudo traer la visita ' + idVisita + ':', error.message);
        return null;
      });
  }

  /** Convierte una visita del servidor al mismo resumen ligero que guarda `bitacora_local`. */
  function resumirVisita(visita) {
    const resumen = DB.resumenParaBitacora(visita);
    const anaquel = visita.observacionesAnaquel || {};
    const planB = (visita.registroVisita && visita.registroVisita.planB) || {};
    // Si está en el servidor, ya está sincronizada (el servidor la guarda con ese estatus).
    resumen.estatusSync = DB.ESTADOS_SYNC.SINCRONIZADO;
    // El servidor quita las fotos del listado, pero avisa si las tiene.
    resumen.tieneFoto = Boolean(anaquel.tieneFoto);
    resumen.tieneSelfie = Boolean(planB.tieneSelfie);
    return resumen;
  }

  /**
   * Une dos listas de visitas (o resúmenes) por idVisita, sin duplicar.
   * DEFENSA: una visita ya sincronizada está en los DOS lados (teléfono y servidor); si se sumaran ambas
   * listas se contaría dos veces. Lo local gana porque trae el estatusSync real y la foto.
   */
  function unirPorIdVisita(listaServidor, listaLocal) {
    const porId = {};
    listaServidor.forEach(function (elemento) { porId[elemento.idVisita] = elemento; });
    listaLocal.forEach(function (elemento) { porId[elemento.idVisita] = elemento; });
    return Object.keys(porId).map(function (idVisita) { return porId[idVisita]; });
  }

  raiz.HistorialServidor = {
    pedirVisitas: pedirVisitas,
    pedirVisita: pedirVisita,
    resumirVisita: resumirVisita,
    unirPorIdVisita: unirPorIdVisita
  };
})(self);
