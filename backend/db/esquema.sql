-- Esquema de TuAntojo Ruta (PostgreSQL). Es idempotente: se puede ejecutar cuantas veces se quiera.
-- Lo aplica db/sembrar.js al arrancar el servidor o con `npm run sembrar`.

-- Entidad Establecimientos (tiendas de abarrotes).
CREATE TABLE IF NOT EXISTS establecimientos (
  id_tienda       TEXT PRIMARY KEY,
  nombre_tienda   TEXT NOT NULL,
  propietario     TEXT NOT NULL,
  direccion       TEXT NOT NULL,
  latitud_ref     DOUBLE PRECISION NOT NULL,
  longitud_ref    DOUBLE PRECISION NOT NULL,
  limite_credito  NUMERIC(10, 2) NOT NULL CHECK (limite_credito >= 0),
  activo          BOOLEAN NOT NULL DEFAULT TRUE
);

-- Entidad Productos. La imagen vive en la base (BYTEA) y la sirve GET /api/imagenes/:sku.
CREATE TABLE IF NOT EXISTS productos (
  sku               TEXT PRIMARY KEY,
  nombre            TEXT NOT NULL,
  categoria         TEXT NOT NULL,
  precio_unitario   NUMERIC(10, 2) NOT NULL CHECK (precio_unitario > 0),
  precio_mayoreo    NUMERIC(10, 2) NOT NULL CHECK (precio_mayoreo > 0),
  minimo_mayoreo    INTEGER NOT NULL CHECK (minimo_mayoreo > 0),
  stock_disponible  INTEGER NOT NULL CHECK (stock_disponible >= 0),
  imagen            BYTEA NOT NULL,
  imagen_tipo       TEXT NOT NULL
);

-- Visitas recibidas de los preventistas. El documento completo (registroVisita, pedido,
-- observacionesAnaquel con su foto) se guarda como JSONB; las columnas sueltas sirven para
-- buscar rápido (por día y por tienda) y para garantizar la idempotencia por idVisita.
CREATE TABLE IF NOT EXISTS visitas (
  id_visita       TEXT PRIMARY KEY,
  id_tienda       TEXT NOT NULL REFERENCES establecimientos (id_tienda),
  id_preventista  TEXT,
  fecha_creacion  TIMESTAMPTZ NOT NULL,
  recibido_en     TIMESTAMPTZ NOT NULL DEFAULT now(),
  documento       JSONB NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_visitas_fecha_creacion ON visitas (fecha_creacion);
CREATE INDEX IF NOT EXISTS idx_visitas_id_tienda ON visitas (id_tienda);
