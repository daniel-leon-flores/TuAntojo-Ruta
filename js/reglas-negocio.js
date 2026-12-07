/**
 * Módulo: Reglas de negocio puras (self.Reglas)
 * Responsable: Integrante 4 – philarvz – Reglas de negocio y panel
 * Propósito: Concentrar la lógica de RN-01 a RN-07 en funciones puras (sin DOM, sin red, sin estado
 *            global) para que la UI del preventista, el backend y los tests obtengan EXACTAMENTE la
 *            misma respuesta. Patrón UMD: en el navegador se expone como `self.Reglas` y en Node
 *            como `module.exports`. Por eso NO toca window ni document.
 * Requisitos que cubre: RN-01 (evidencia de presencia, Plan B con código de tienda),
 *                       RN-02 (geocerca 150 m, precisión 50 m, Haversine),
 *                       RN-03 (precio por volumen: mayoreo cuando cantidad >= minimoMayoreo),
 *                       RN-04 (límite de crédito ACUMULADO: cada pedido a crédito baja el disponible),
 *                       RN-05 (foto obligatoria si vacio/invadido),
 *                       validaciones adicionales (mínimos, stock, tienda inactiva, cantidades enteras),
 *                       validarVisita central que agrega todos los errores con su código RN.
 *
 * Decisiones de diseño:
 *  - Los centavos se manejan como enteros internamente (Math.round) para que 4.5 * 24 no genere
 *    109.99999... y después dé un total distinto entre frontend y backend.
 *  - Ninguna función lanza: todas regresan un objeto { valida, errores } o un valor plano.
 *  - validarVisita recibe `tienda` y `productosPorSku` ya resueltos: así este módulo no depende
 *    de IndexedDB, de red, ni de un orden de carga del equipo.
 */
(function (raiz) {
  'use strict';

  // ---------------------------------------------------------------------------
  // Fuente de umbrales: SIEMPRE js/config.js.
  //  - Navegador y Service Worker: config.js ya se cargó antes (<script defer> / importScripts).
  //  - Node (backend y tests): no hay <script>, así que se carga el mismo archivo con require.
  // DEFENSA: no hay números de respaldo aquí. Si en la defensa cambian el radio de la geocerca en
  // config.js, la app, el servidor y las pruebas usan el valor nuevo (antes el servidor seguía
  // con 150 m y rechazaba con 422 las visitas que la app sí aceptaba).
  // ---------------------------------------------------------------------------
  function obtenerConfig() {
    if (!raiz.CONFIG && typeof require === 'function') {
      require('./config.js'); // config.js se registra solo en globalThis.CONFIG
    }
    return raiz.CONFIG;
  }

  // Códigos de error estandarizados: la UI y el backend los muestran tal cual.
  const RN = {
    EVIDENCIA: 'RN-01',
    GEOCERCA: 'RN-02',
    PRECIO: 'RN-03',
    CREDITO: 'RN-04',
    ANAQUEL: 'RN-05',
    IMAGEN: 'RN-06',
    INMUTABILIDAD: 'RN-07'
  };

  // Métodos de pago y estados del exhibidor del enunciado (nunca cadenas sueltas).
  const METODOS_PAGO = { CONTADO: 'contado', CREDITO: 'credito' };
  const ESTADOS_EXHIBIDOR = ['optimo', 'parcial', 'vacio', 'invadido'];
  const ESTADOS_QUE_EXIGEN_FOTO = ['vacio', 'invadido'];
  // Cómo se nombra cada estado en los mensajes que lee la persona usuaria.
  const DESCRIPCION_ESTADO_CON_FOTO = { vacio: 'vacío', invadido: 'con productos de otra marca' };
  const TIPOS_PRECIO = { UNITARIO: 'unitario', MAYOREO: 'mayoreo' };

  // Justificaciones válidas del Plan B (RN-01).
  const JUSTIFICACIONES_PLAN_B = [
    'permiso_denegado',
    'sin_senal_gps',
    'tiempo_agotado',
    'precision_insuficiente',
    'dispositivo_sin_gps'
  ];

  // Estados de la geocerca.
  const VALIDACION_GEOCERCA = {
    EN_SITIO: 'en_sitio',
    FUERA_RANGO: 'fuera_rango',
    MANUAL: 'manual'
  };

  // ---------------------------------------------------------------------------
  // Utilidades numéricas
  // ---------------------------------------------------------------------------

  /** Convierte a número finito; si no lo es regresa `valorSiInvalido` (por defecto 0). */
  function numero(valor, valorSiInvalido) {
    const convertido = Number(valor);
    if (Number.isFinite(convertido)) { return convertido; }
    if (valorSiInvalido === undefined) { return 0; }
    return valorSiInvalido;
  }

  /** Redondea pesos a centavos (ej. 108.005 → 108.01); evita arrastrar binarios del flotante. */
  function pesos(centavos) {
    return Math.round(centavos) / 100;
  }

  /** Convierte pesos a centavos enteros para sumar sin pérdida de precisión. */
  function aCentavos(mxn) {
    return Math.round(numero(mxn) * 100);
  }

  function esEnteroPositivo(valor) {
    return Number.isInteger(valor) && valor > 0;
  }

  function texto(valor) {
    return typeof valor === 'string' ? valor.trim() : '';
  }

  // ---------------------------------------------------------------------------
  // RN-02 · Distancia Haversine (metros)
  // ---------------------------------------------------------------------------

  const RADIO_TIERRA_M = 6371000;

  function enRadianes(grados) {
    return (grados * Math.PI) / 180;
  }

  /**
   * Distancia en línea recta entre dos puntos (lat, lng) en metros.
   * DEFENSA: Haversine tratando la Tierra como esfera; suficiente para distancias de pocos km como
   * una geocerca de 150 m. Si llega un valor inválido devuelve Infinity para que la regla falle.
   */
  function distanciaMetros(a, b) {
    if (!a || !b ||
        !Number.isFinite(numero(a.lat, NaN)) || !Number.isFinite(numero(a.lng, NaN)) ||
        !Number.isFinite(numero(b.lat, NaN)) || !Number.isFinite(numero(b.lng, NaN))) {
      return Infinity;
    }
    const lat1 = enRadianes(a.lat);
    const lat2 = enRadianes(b.lat);
    const dLat = enRadianes(b.lat - a.lat);
    const dLng = enRadianes(b.lng - a.lng);
    const h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
    return RADIO_TIERRA_M * c;
  }

  // ---------------------------------------------------------------------------
  // RN-03 · Precio por volumen (mayoreo si cantidad >= minimoMayoreo)
  // ---------------------------------------------------------------------------

  /**
   * Calcula la partida de UN producto del pedido.
   * @param {Object} producto del catálogo del servidor (sku, precioUnitario, precioMayoreo, minimoMayoreo)
   * @param {number} cantidad piezas pedidas
   * @returns {Object} { sku, cantidad, tipoPrecio, precioAplicado, subtotal, errores }
   */
  function calcularPartida(producto, cantidad) {
    const resultado = {
      sku: producto ? producto.sku : null,
      cantidad: numero(cantidad),
      tipoPrecio: TIPOS_PRECIO.UNITARIO,
      precioAplicado: 0,
      subtotal: 0,
      errores: []
    };

    if (!producto || !producto.sku) {
      resultado.errores.push({ regla: RN.PRECIO, campo: 'sku',
        mensaje: 'Ese producto no está en la lista.' });
      return resultado;
    }
    if (!esEnteroPositivo(resultado.cantidad)) {
      resultado.errores.push({ regla: RN.PRECIO, campo: 'cantidad',
        mensaje: 'La cantidad de ' + (producto.nombre || producto.sku) + ' debe ser un número entero mayor que cero.' });
      return resultado;
    }

    const unitario = numero(producto.precioUnitario);
    const mayoreo = numero(producto.precioMayoreo);
    const minimo = numero(producto.minimoMayoreo);

    // DEFENSA RN-03: si la cantidad iguala o supera el mínimo de mayoreo, el precio es mayoreo.
    const aplicaMayoreo = minimo > 0 && resultado.cantidad >= minimo && mayoreo > 0;
    resultado.tipoPrecio = aplicaMayoreo ? TIPOS_PRECIO.MAYOREO : TIPOS_PRECIO.UNITARIO;
    resultado.precioAplicado = aplicaMayoreo ? mayoreo : unitario;

    // Suma en centavos enteros y regresa pesos con 2 decimales.
    resultado.subtotal = pesos(aCentavos(resultado.precioAplicado) * resultado.cantidad);
    return resultado;
  }

  /**
   * Recalcula TODAS las partidas de un pedido ignorando precioAplicado/subtotal que haya enviado el
   * cliente (así el backend no confía en la UI) y arma el total con sumas en centavos.
   * @param {Object} pedido con items: [{ sku, cantidad }]
   * @param {Object} productosPorSku diccionario sku → producto del catálogo
   * @returns {Object} { items, totalPedido, errores }
   */
  function calcularPedido(pedido, productosPorSku) {
    const resultado = { items: [], totalPedido: 0, errores: [] };
    if (!pedido || !Array.isArray(pedido.items)) { return resultado; }

    let centavos = 0;
    pedido.items.forEach(function (item) {
      const producto = (productosPorSku || {})[item && item.sku];
      const partida = calcularPartida(producto, item ? item.cantidad : 0);
      if (partida.errores.length > 0) {
        resultado.errores = resultado.errores.concat(partida.errores);
      } else {
        centavos += aCentavos(partida.subtotal);
      }
      resultado.items.push(partida);
    });
    resultado.totalPedido = pesos(centavos);
    return resultado;
  }

  // ---------------------------------------------------------------------------
  // Validaciones del pedido (mínimos, stock, al menos una partida, método de pago)
  // ---------------------------------------------------------------------------

  /**
   * Revisa mínimos de compra, stock y cantidades del pedido ya recalculado.
   * @param {Object} pedidoCalculado salida de calcularPedido
   * @param {Object} productosPorSku diccionario del catálogo
   * @param {Object} [opciones] { exigirPedido: boolean } – true si en este flujo el pedido es obligatorio
   */
  function validarMinimos(pedidoCalculado, productosPorSku, opciones) {
    const errores = [];
    const CONFIG = obtenerConfig();
    const exigirPedido = !!(opciones && opciones.exigirPedido);
    const items = (pedidoCalculado && pedidoCalculado.items) || [];

    if (items.length === 0) {
      if (exigirPedido) {
        errores.push({ regla: RN.PRECIO, campo: 'items',
          mensaje: 'Agrega al menos un producto al pedido.' });
      }
      return { valida: errores.length === 0, errores: errores };
    }

    const skusVistos = {};
    items.forEach(function (partida) {
      const producto = (productosPorSku || {})[partida.sku];
      if (!producto) { return; } // ya se reportó en calcularPartida

      // DEFENSA: el mismo SKU en dos partidas permitiría pedir más que el stock (2 × 251 con stock 500).
      if (skusVistos[partida.sku]) {
        errores.push({ regla: RN.PRECIO, campo: 'items[' + partida.sku + ']',
          mensaje: (producto.nombre || partida.sku) + ' aparece más de una vez: junta las cantidades en una sola.' });
        return;
      }
      skusVistos[partida.sku] = true;

      const stock = numero(producto.stockDisponible);
      if (partida.cantidad > stock) {
        errores.push({ regla: RN.PRECIO, campo: 'items[' + partida.sku + '].cantidad',
          mensaje: 'Solo hay ' + stock + ' piezas de ' + (producto.nombre || producto.sku) +
            ' y pediste ' + partida.cantidad + '.' });
      }
    });

    const total = numero(pedidoCalculado.totalPedido);
    const minimo = numero(CONFIG.MONTO_MINIMO_PEDIDO);
    // DEFENSA: comparación en centavos para evitar 99.999999 < 100 por redondeo binario.
    if (aCentavos(total) < aCentavos(minimo)) {
      errores.push({ regla: RN.PRECIO, campo: 'totalPedido',
        mensaje: 'El pedido suma $' + total.toFixed(2) + ' y la compra mínima es de $' +
          minimo.toFixed(2) + '.' });
    }

    return { valida: errores.length === 0, errores: errores };
  }

  // ---------------------------------------------------------------------------
  // RN-04 · Límite de crédito
  // ---------------------------------------------------------------------------

  /**
   * Suma el total de los pedidos a crédito que esa tienda YA le debe a TuAntojo.
   * DEFENSA: el `limiteCredito` del catálogo es el TOPE acumulado, no por pedido: cada venta a crédito
   * ocupa una parte y el disponible baja. Así una tienda con límite $1000 y $700 ya a crédito solo
   * puede llevar hasta $300 más a crédito, aunque un solo pedido de $700 "quepa" en el límite.
   * Suma en centavos enteros para no arrastrar errores de punto flotante.
   * @param {Array<Object>} visitasPrevias visitas ya guardadas (locales o del servidor)
   * @param {string} idTienda
   * @param {string} [idVisitaActual] si se pasa, se ignora esa visita (recalcular una existente sin
   *   contarse a sí misma)
   * @returns {number} total adeudado en pesos (con 2 decimales)
   */
  function calcularCreditoUsado(visitasPrevias, idTienda, idVisitaActual) {
    if (!Array.isArray(visitasPrevias) || !idTienda) { return 0; }
    let centavos = 0;
    visitasPrevias.forEach(function (visita) {
      if (!visita || visita.idTienda !== idTienda) { return; }
      if (idVisitaActual && visita.idVisita === idVisitaActual) { return; }
      const pedido = visita.pedido;
      if (!pedido || pedido.metodoPago !== METODOS_PAGO.CREDITO) { return; }
      centavos += aCentavos(pedido.totalPedido);
    });
    return pesos(centavos);
  }

  /**
   * Crédito disponible = limiteCredito - creditoUsado (nunca menor que cero).
   * @param {Object} tienda registro del catálogo
   * @param {number} creditoUsado suma de pedidos a crédito ya adeudados (pesos)
   * @returns {number} disponible en pesos (con 2 decimales)
   */
  function calcularCreditoDisponible(tienda, creditoUsado) {
    if (!tienda) { return 0; }
    const limite = aCentavos(tienda.limiteCredito);
    const usado = aCentavos(creditoUsado);
    const restante = limite - usado;
    return pesos(restante < 0 ? 0 : restante);
  }

  /**
   * Compara el total del pedido contra el crédito disponible (limiteCredito − creditoUsado).
   * DEFENSA: la comparación se hace en centavos enteros (`<=`). Con `creditoUsado = 0` el cálculo
   * equivale a la regla original: compara contra `limiteCredito`. Por eso el tercer parámetro es
   * opcional y las partes del código que todavía no lo pasan siguen funcionando como antes.
   * @param {Object} pedido { metodoPago, totalPedido }
   * @param {Object} tienda registro del catálogo
   * @param {number} [creditoUsado] total adeudado a crédito antes de este pedido (pesos)
   */
  function validarCredito(pedido, tienda, creditoUsado) {
    const errores = [];
    if (!pedido || !tienda) { return { valida: true, errores: errores }; }
    if (pedido.metodoPago !== METODOS_PAGO.CREDITO) {
      return { valida: true, errores: errores };
    }
    const total = aCentavos(pedido.totalPedido);
    const limite = aCentavos(tienda.limiteCredito);
    const usado = aCentavos(creditoUsado);
    const disponible = limite - usado;
    if (total > disponible) {
      const nombre = tienda.nombreTienda || tienda.idTienda;
      const mensaje = usado > 0
        ? 'El pedido ($' + pesos(total).toFixed(2) + ') no cabe en el crédito disponible de "' +
          nombre + '": quedan $' + pesos(disponible < 0 ? 0 : disponible).toFixed(2) + ' de $' +
          pesos(limite).toFixed(2) + ' (ya adeuda $' + pesos(usado).toFixed(2) + '). ' +
          'Elige pago de contado o quita productos.'
        : 'El pedido ($' + pesos(total).toFixed(2) + ') pasa del crédito que tiene "' +
          nombre + '" ($' + pesos(limite).toFixed(2) + '). Elige pago de contado o quita productos.';
      errores.push({ regla: RN.CREDITO, campo: 'metodoPago', mensaje: mensaje });
    }
    return { valida: errores.length === 0, errores: errores };
  }

  // ---------------------------------------------------------------------------
  // RN-02 · Geocerca y precisión de GPS
  // ---------------------------------------------------------------------------

  /**
   * Evalúa el resultado del GPS contra la tienda. Regresa el objeto que debe guardarse en
   * `registroVisita`: coordenadas, distanciaMetros y validacionGeocerca.
   * @param {Object} coordenadas { lat, lng, precisionMetros } o null si no se obtuvo
   * @param {Object} tienda { latitudRef, longitudRef }
   * @returns {Object} { distanciaMetros, validacionGeocerca, exigeMotivo }
   */
  function evaluarGeocerca(coordenadas, tienda) {
    const CONFIG = obtenerConfig();
    const resultado = {
      distanciaMetros: null,
      validacionGeocerca: VALIDACION_GEOCERCA.MANUAL,
      exigeMotivo: false
    };
    if (!coordenadas || !tienda) { return resultado; }

    const precision = numero(coordenadas.precisionMetros, Infinity);
    // DEFENSA RN-02: precisión > 50 m → no se puede garantizar la ubicación; queda `manual` (Plan B).
    if (precision > numero(CONFIG.PRECISION_MAX_M)) {
      resultado.validacionGeocerca = VALIDACION_GEOCERCA.MANUAL;
      return resultado;
    }

    const distancia = distanciaMetros(coordenadas, { lat: tienda.latitudRef, lng: tienda.longitudRef });
    resultado.distanciaMetros = Number.isFinite(distancia) ? Math.round(distancia) : null;

    // DEFENSA RN-02: la frontera 150 m va con `>`, no con `>=`: a 150 m exactos sigue siendo "en sitio".
    if (distancia > numero(CONFIG.RADIO_GEOCERCA_M)) {
      resultado.validacionGeocerca = VALIDACION_GEOCERCA.FUERA_RANGO;
      resultado.exigeMotivo = true;
    } else {
      resultado.validacionGeocerca = VALIDACION_GEOCERCA.EN_SITIO;
    }
    return resultado;
  }

  // ---------------------------------------------------------------------------
  // RN-01 · Evidencia de presencia (GPS o Plan B con código de tienda)
  // ---------------------------------------------------------------------------

  /**
   * ¿Las coordenadas sirven como evidencia? Deben existir y tener precisión <= PRECISION_MAX_M.
   * @param {Object|null} coordenadas { lat, lng, precisionMetros }
   * @returns {boolean}
   */
  function tieneGpsConfiable(coordenadas) {
    if (!coordenadas) { return false; }
    const latitudValida = Number.isFinite(numero(coordenadas.lat, NaN));
    const longitudValida = Number.isFinite(numero(coordenadas.lng, NaN));
    const precision = numero(coordenadas.precisionMetros, Infinity);
    return latitudValida && longitudValida && precision <= numero(obtenerConfig().PRECISION_MAX_M);
  }

  /**
   * Camino A de RN-01/RN-02: hay GPS confiable.
   * DEFENSA: la geocerca se RECALCULA aquí con Haversine; no se confía en la `validacionGeocerca`
   * que manda el cliente. Así el backend rechaza una visita a 5 km marcada como "en_sitio".
   * @param {Object} registro registroVisita con coordenadas, validacionGeocerca y motivoFueraRango
   * @param {Object} tienda tienda del catálogo (latitudRef, longitudRef)
   * @returns {Array<{regla, campo, mensaje}>} errores encontrados
   */
  function validarPresenciaConGps(registro, tienda) {
    const errores = [];
    const calculada = evaluarGeocerca(registro.coordenadas, tienda);

    if (registro.validacionGeocerca !== calculada.validacionGeocerca) {
      errores.push({ regla: RN.GEOCERCA, campo: 'validacionGeocerca',
        mensaje: 'La ubicación de la visita no coincide con la distancia a la tienda (' +
          describirDistancia(calculada.distanciaMetros) + ').' });
      return errores;
    }

    // RN-02: fuera de la geocerca se exige un motivo con un mínimo de caracteres.
    const minimoCaracteres = numero(obtenerConfig().MIN_CARACTERES_MOTIVO);
    if (calculada.exigeMotivo && texto(registro.motivoFueraRango).length < minimoCaracteres) {
      errores.push({ regla: RN.GEOCERCA, campo: 'motivoFueraRango',
        mensaje: 'Escribe por qué atiendes lejos de la tienda (al menos ' + minimoCaracteres + ' letras).' });
    }
    return errores;
  }

  /** Texto de la distancia para los mensajes de error ("87 m" o "desconocida"). */
  function describirDistancia(distanciaMetros) {
    if (distanciaMetros === null) { return 'desconocida'; }
    return distanciaMetros + ' m';
  }

  /**
   * Camino B de RN-01: sin GPS confiable el Plan B es obligatorio (justificación + código de tienda).
   * @param {Object} registro registroVisita con planB y validacionGeocerca
   * @param {Object} tienda tienda seleccionada; el código capturado debe coincidir con su idTienda
   * @returns {Array<{regla, campo, mensaje}>} errores encontrados
   */
  function validarPlanB(registro, tienda) {
    const errores = [];
    const planB = registro.planB;
    if (!planB) {
      errores.push({ regla: RN.EVIDENCIA, campo: 'planB',
        mensaje: 'No hay una ubicación confiable: elige el motivo y escribe el código de la tienda.' });
      return errores;
    }
    if (JUSTIFICACIONES_PLAN_B.indexOf(texto(planB.justificacion)) === -1) {
      errores.push({ regla: RN.EVIDENCIA, campo: 'planB.justificacion',
        mensaje: 'Elige por qué no se pudo usar la ubicación.' });
    }

    // DEFENSA RN-01: el código debe coincidir con la tienda elegida (que además existe y está activa).
    const codigo = texto(planB.codigoTiendaCapturado);
    if (!codigo) {
      errores.push({ regla: RN.EVIDENCIA, campo: 'planB.codigoTiendaCapturado',
        mensaje: 'Escribe el código de la tienda.' });
    } else if (codigo !== tienda.idTienda) {
      errores.push({ regla: RN.EVIDENCIA, campo: 'planB.codigoTiendaCapturado',
        mensaje: 'El código escrito (' + codigo + ') no coincide con la tienda elegida (' +
          tienda.idTienda + ').' });
    }

    if (registro.validacionGeocerca !== VALIDACION_GEOCERCA.MANUAL) {
      errores.push({ regla: RN.GEOCERCA, campo: 'validacionGeocerca',
        mensaje: 'Sin ubicación confiable, la visita debe quedar confirmada con el código de la tienda.' });
    }
    return errores;
  }

  /**
   * RN-01 + RN-02: la visita necesita evidencia de presencia (GPS confiable dentro de la geocerca,
   * fuera de ella con motivo, o Plan B) en una tienda activa.
   * @param {Object} registroVisita registro con coordenadas / planB / validacionGeocerca
   * @param {Object} tienda tienda del catálogo ya resuelta por el llamador
   * @returns {{ valida: boolean, errores: Array<{regla, campo, mensaje}> }}
   */
  function validarEvidenciaPresencia(registroVisita, tienda) {
    if (!tienda) {
      return { valida: false, errores: [{ regla: RN.EVIDENCIA, campo: 'idTienda',
        mensaje: 'Elige una tienda para poder cerrar la visita.' }] };
    }
    let errores = [];
    if (!tienda.activo) {
      errores.push({ regla: RN.EVIDENCIA, campo: 'idTienda',
        mensaje: 'La tienda "' + (tienda.nombreTienda || tienda.idTienda) +
          '" está inactiva y no recibe visitas.' });
    }

    const registro = registroVisita || {};
    if (tieneGpsConfiable(registro.coordenadas)) {
      errores = errores.concat(validarPresenciaConGps(registro, tienda));
    } else {
      errores = errores.concat(validarPlanB(registro, tienda));
    }
    return { valida: errores.length === 0, errores: errores };
  }

  // ---------------------------------------------------------------------------
  // RN-05 · Foto obligatoria del anaquel
  // ---------------------------------------------------------------------------

  function validarAnaquel(observacionesAnaquel) {
    const errores = [];
    const anaquel = observacionesAnaquel || {};
    const estado = texto(anaquel.estadoExhibidor);

    if (ESTADOS_EXHIBIDOR.indexOf(estado) === -1) {
      errores.push({ regla: RN.ANAQUEL, campo: 'estadoExhibidor',
        mensaje: 'Elige cómo está el exhibidor.' });
      return { valida: false, errores: errores };
    }

    // DEFENSA RN-05: solo `vacio` e `invadido` exigen foto; `optimo` y `parcial` no.
    if (ESTADOS_QUE_EXIGEN_FOTO.indexOf(estado) !== -1) {
      const foto = texto(anaquel.evidenciaFotoBase64);
      if (!foto || foto.indexOf('data:image/') !== 0) {
        errores.push({ regla: RN.ANAQUEL, campo: 'evidenciaFotoBase64',
          mensaje: 'Si el exhibidor está ' + DESCRIPCION_ESTADO_CON_FOTO[estado] + ', hay que tomar una foto.' });
      }
    }

    return { valida: errores.length === 0, errores: errores };
  }

  // ---------------------------------------------------------------------------
  // Validador central: arma la lista completa de errores de la visita.
  // ---------------------------------------------------------------------------

  /**
   * Valida la visita completa. Esta función es el ÚNICO punto por el que la UI y el backend
   * deciden si se puede cerrar o guardar.
   * @param {Object} visita documento completo (registroVisita, pedido, observacionesAnaquel)
   * @param {Object} tienda registro del catálogo (ya resuelto por el llamador)
   * @param {Object} productosPorSku diccionario sku → producto del catálogo
   * @param {Object} [contexto] datos extra para la validación
   * @param {number} [contexto.creditoUsado] total ya adeudado a crédito por esa tienda; se usa en
   *   RN-04 para descontar del límite. Si no se pasa, se asume 0 (comportamiento anterior).
   * @returns {{ valida: boolean, errores: Array<{regla, campo, mensaje}>, pedidoRecalculado: Object }}
   */
  function validarVisita(visita, tienda, productosPorSku, contexto) {
    const errores = [];
    const datosVisita = visita || {};
    const creditoUsado = contexto && contexto.creditoUsado ? numero(contexto.creditoUsado) : 0;

    // RN-01 + RN-02 + tienda activa + idTienda coherente.
    const evidencia = validarEvidenciaPresencia(datosVisita.registroVisita, tienda);
    errores.push.apply(errores, evidencia.errores);

    if (tienda && datosVisita.idTienda && tienda.idTienda !== datosVisita.idTienda) {
      errores.push({ regla: RN.EVIDENCIA, campo: 'idTienda',
        mensaje: 'La tienda enviada (' + tienda.idTienda +
          ') no coincide con la tienda de la visita (' + datosVisita.idTienda + ').' });
    }

    // RN-03: recalcular precios desde el catálogo; descartar lo que mandó el cliente.
    const pedidoRecalculado = datosVisita.pedido ? calcularPedido(datosVisita.pedido, productosPorSku) : null;
    if (pedidoRecalculado) {
      errores.push.apply(errores, pedidoRecalculado.errores);

      // Mínimos del pedido (si el preventista eligió hacer pedido).
      const minimos = validarMinimos(pedidoRecalculado, productosPorSku, { exigirPedido: true });
      errores.push.apply(errores, minimos.errores);

      // RN-04: límite de crédito con el total RECALCULADO (no el enviado) y descontando lo que la
      // tienda ya debe a crédito (contexto.creditoUsado). El llamador recorta de esa suma la propia
      // visita si ya estaba guardada (así recalcular una visita existente no se cuenta a sí misma).
      const pedidoParaCredito = {
        metodoPago: datosVisita.pedido.metodoPago,
        totalPedido: pedidoRecalculado.totalPedido
      };
      const credito = validarCredito(pedidoParaCredito, tienda, creditoUsado);
      errores.push.apply(errores, credito.errores);

      // Método de pago válido.
      if ([METODOS_PAGO.CONTADO, METODOS_PAGO.CREDITO].indexOf(datosVisita.pedido.metodoPago) === -1) {
        errores.push({ regla: RN.PRECIO, campo: 'metodoPago',
          mensaje: 'Elige la forma de pago: de contado o a crédito.' });
      }
    }

    // RN-05: anaquel obligatorio en toda visita.
    const anaquel = validarAnaquel(datosVisita.observacionesAnaquel);
    errores.push.apply(errores, anaquel.errores);

    return {
      valida: errores.length === 0,
      errores: errores,
      pedidoRecalculado: pedidoRecalculado
    };
  }

  // ---------------------------------------------------------------------------
  // API pública
  // ---------------------------------------------------------------------------
  const Reglas = {
    RN: RN,
    METODOS_PAGO: METODOS_PAGO,
    ESTADOS_EXHIBIDOR: ESTADOS_EXHIBIDOR,
    ESTADOS_QUE_EXIGEN_FOTO: ESTADOS_QUE_EXIGEN_FOTO,
    TIPOS_PRECIO: TIPOS_PRECIO,
    JUSTIFICACIONES_PLAN_B: JUSTIFICACIONES_PLAN_B,
    VALIDACION_GEOCERCA: VALIDACION_GEOCERCA,
    distanciaMetros: distanciaMetros,
    calcularPartida: calcularPartida,
    calcularPedido: calcularPedido,
    validarMinimos: validarMinimos,
    validarCredito: validarCredito,
    calcularCreditoUsado: calcularCreditoUsado,
    calcularCreditoDisponible: calcularCreditoDisponible,
    evaluarGeocerca: evaluarGeocerca,
    validarEvidenciaPresencia: validarEvidenciaPresencia,
    validarAnaquel: validarAnaquel,
    validarVisita: validarVisita
  };

  raiz.Reglas = Reglas;

  // En Node (backend y tests) también se usa con require('../js/reglas-negocio.js').
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Reglas;
  }
})(typeof self !== 'undefined' ? self : globalThis);
