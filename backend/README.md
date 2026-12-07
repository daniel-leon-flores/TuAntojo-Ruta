# Backend REST — TuAntojo Ruta

Servidor Node con datos en **PostgreSQL**. Usa solo módulos nativos de Node (`http`, `fs`, `path`, `url`) más **una única
dependencia: el paquete [`pg`](https://www.npmjs.com/package/pg)** (cliente oficial de PostgreSQL), una excepción a la regla
de “cero dependencias” que el equipo autorizó solo para el backend.

| Archivo | Para qué sirve |
|---|---|
| `server.js` | Rutas HTTP, CORS y validación de la petición |
| `db/conexion.js` | Pool de conexiones de `pg` a partir de `DATABASE_URL` (TLS automático si la base es externa) |
| `db/repositorio.js` | Todo el SQL de la aplicación |
| `db/esquema.sql` | Tablas: `establecimientos`, `productos` (con la imagen en `bytea`) y `visitas` (documento `jsonb`) |
| `db/sembrar.js` | Carga los datos iniciales: `data/seed.json` + imágenes de `data/imagenes/` |
| `cargar-entorno.js` | Lee `backend/.env` (solo en desarrollo) |

## Correr en local (PostgreSQL instalado en tu equipo)

1. Crea la base de datos (una sola vez). En PowerShell:
   ```powershell
   & "C:\Program Files\PostgreSQL\17\bin\createdb.exe" -U postgres tuantojo
   ```
   (te pedirá la contraseña del usuario `postgres` que definiste al instalar PostgreSQL).
2. Copia `backend/.env.example` a `backend/.env` y pon tu contraseña en `DATABASE_URL`
   (`postgres://postgres:TU_CONTRASENA@localhost:5432/tuantojo`). Ese archivo está en `.gitignore`.
3. Instala la dependencia (una sola vez) y arranca el backend (crea las tablas y carga los datos iniciales solo si están vacías):
   ```bash
   cd backend
   npm install          # instala pg
   npm start            # → http://localhost:3000/api/salud
   ```
   Si solo quieres cargar/recargar los datos iniciales sin levantar el servidor: `npm run sembrar`
   (es seguro repetirlo: actualiza lo existente, no duplica).
   **Ojo con el inventario:** cada pedido recibido en `POST /api/visitas` descuenta `stockDisponible` en la base
   (en la misma transacción que guarda la visita). `npm run sembrar` vuelve a escribir el stock inicial de
   `data/seed.json`, así que úsalo para "rellenar" el almacén antes de una demo.

El frontend detecta `localhost` / `127.0.0.1` y usa `http://<host>:3000` automáticamente (`js/config.js`).
Para servirlo en local usa cualquier servidor estático (por ejemplo la extensión *Live Server* de VS Code, o
`python -m http.server 5050` en la raíz del repositorio). `localhost` cuenta como contexto seguro, así que el
Service Worker funciona sin HTTPS.

## Endpoints

| Método | Ruta | Respuesta |
|---|---|---|
| GET | `/api/salud` | Estado del servicio y de la base de datos (`503` si PostgreSQL no responde). Úsalo para “despertar” el servicio antes de la demo |
| GET | `/api/establecimientos` | Arreglo de tiendas |
| GET | `/api/productos` | Arreglo de productos; `imagenUrl` apunta a `/api/imagenes/:sku` |
| GET | `/api/imagenes/:sku` | Imagen del producto (guardada en PostgreSQL) |
| POST | `/api/visitas` | `201` creada · `200 { duplicado: true }` si el `idVisita` ya existe · `422 { errores }` si viola reglas · `400` JSON/fecha inválidos · `413` cuerpo > 6 MB |
| GET | `/api/visitas?fecha=AAAA-MM-DD` | Visitas del día **sin fotos** (`tieneFoto` del exhibidor y `tieneSelfie` del Plan B: true/false) |
| GET | `/api/visitas/:idVisita` | Visita completa **con foto** |
| GET | `/api/consolidado?fecha=AAAA-MM-DD` | Cantidades y montos por SKU (para almacén) |

Los días se calculan en la zona horaria `America/Mexico_City`.

## Variables de entorno

| Variable | Uso | Ejemplo |
|---|---|---|
| `DATABASE_URL` | **Obligatoria.** Cadena de conexión a PostgreSQL | `postgres://postgres:clave@localhost:5432/tuantojo` |
| `DATABASE_SSL` | Opcional: fuerza TLS (`true`) o lo apaga (`false`). Por defecto se activa solo si el host es externo (con dominio) | `true` |
| `ORIGENES_PERMITIDOS` | Orígenes CORS separados por coma, **sin** la ruta del repo | `https://usuario.github.io` |
| `PORT` | Puerto (el hosting lo asigna) | `3000` |
| `SEMBRAR_AL_ARRANCAR` | `true` = recargar `seed.json` e imágenes en cada arranque (por defecto solo si las tablas están vacías) | `true` |
| `URL_PUBLICA` | Opcional: fuerza la URL con la que se arma `imagenUrl` (normalmente se deduce sola) | `https://mi-api.onrender.com` |

`http://localhost:*` y `http://127.0.0.1:*` siempre están permitidos.

## Desplegar en Render (backend + PostgreSQL)

La PWA se publica en GitHub Pages (HTTPS) y **no puede llamar a un backend `http://`** (contenido mixto), por eso
el backend va en un servicio con HTTPS. Render da HTTPS automáticamente.

### 1. Crear la base de datos
1. En [render.com](https://render.com) → **New → PostgreSQL**.
2. Nombre `tuantojo-db`, región cercana (ej. *Oregon* u *Ohio*), plan **Free**. **Crear**.
3. Cuando diga *Available*, abre la base y copia la **Internal Database URL** (la usará el backend; es más rápida y privada).
   Guarda también la **External Database URL** por si quieres sembrar desde tu computadora.

> ⚠️ Revisa los límites del plan gratuito en la página de precios de Render: las bases gratuitas **caducan** a los
> pocos días/semanas y tienen poco almacenamiento. Crea la base poco antes de la defensa y verifica que siga activa.

### 2. Crear el servicio web
1. **New → Web Service** → conecta tu repositorio de GitHub.
2. Configura:
   - **Language:** Node
   - **Root Directory:** `backend`
   - **Build Command:** `npm install` (instala `pg`)
   - **Start Command:** `npm start`
   - **Instance type:** Free
3. En **Environment** agrega:
   - `DATABASE_URL` = la **Internal Database URL** del paso anterior
   - `ORIGENES_PERMITIDOS` = `https://<tu-usuario>.github.io`
   - `NODE_VERSION` = `22` (se necesita Node 20.12 o superior)
4. **Create Web Service**. En los *Logs* debes ver:
   ```
   [SEED] Datos iniciales cargados: 9 tiendas, 40 productos con imagen
   [DB] PostgreSQL conectado. Visitas guardadas: 0
   TuAntojo Ruta API escuchando en http://localhost:10000
   ```
   La primera vez, el servidor crea las tablas y carga los datos iniciales solo.

### 3. Probarlo
Abre `https://<tu-servicio>.onrender.com/api/salud` (debe decir `"baseDatos":"conectada"`),
`/api/productos` y `/api/imagenes/DUL-001` (debe mostrar el dulce).

### 4. Conectar el frontend
1. En [../js/config.js](../js/config.js) cambia `API_BASE` por `https://<tu-servicio>.onrender.com` (sin `/` ni `/api` al final).
2. Sube `APP_VERSION` en el mismo archivo (así el Service Worker detecta la versión nueva).
3. Haz commit y push; en GitHub: **Settings → Pages → Deploy from a branch → `main` / root**.

### 5. Cambiar los datos iniciales después de desplegar
Por ejemplo, las coordenadas de la **Tienda Demo Aula** (T001) en `data/seed.json`:
- **Opción A:** pon `SEMBRAR_AL_ARRANCAR=true` en Render, haz push (o *Manual Deploy*) y, cuando termine, quítala
  (si la dejas, cada reinicio volverá a escribir el catálogo y restablecerá el `stockDisponible`).
- **Opción B:** desde tu computadora, con la **External Database URL**:
  ```powershell
  cd backend
  $env:DATABASE_URL = "<External Database URL>"
  npm run sembrar
  ```
  (la conexión usa TLS automáticamente porque el host es externo; si no, agrega `DATABASE_SSL=true`).

⚠️ **Plan gratuito del servicio web:** se “duerme” tras unos minutos sin uso y la primera petición tarda ~30–60 s.
**Antes de la demo abre `https://<tu-servicio>.onrender.com/api/salud`** para despertarlo.

## Antes de la defensa

Edita en `data/seed.json` la tienda **T001 “Tienda Demo Aula”**: reemplaza `latitudRef` y `longitudRef`
por las coordenadas del salón (se pueden obtener con Google Maps → clic derecho → copiar coordenadas)
y vuelve a sembrar (ver el punto 5 de arriba o `npm run sembrar` en local).
