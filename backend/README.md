# Backend REST — TuAntojo Ruta

Servidor Node **sin dependencias** (solo `http`, `fs`, `path`, `url`). Guarda las visitas en
`data/db.json` con escritura atómica y lee los catálogos de `data/seed.json` en cada arranque.

## Correr en local

```bash
cd backend
npm start            # o: node server.js
# → http://localhost:3000/api/salud
```

El frontend detecta `localhost` / `127.0.0.1` y usa `http://<host>:3000` automáticamente (`js/config.js`).
Para servir el frontend como si fuera GitHub Pages (en un subdirectorio), en otra terminal:

```bash
node tools/servidor-estatico.js   # → http://localhost:5050/tuantojo-ruta/
```

## Endpoints

| Método | Ruta | Respuesta |
|---|---|---|
| GET | `/api/salud` | Estado del servicio (úsalo para “despertarlo” antes de la demo) |
| GET | `/api/establecimientos` | Arreglo de tiendas |
| GET | `/api/productos` | Arreglo de productos |
| POST | `/api/visitas` | `201` creada · `200 { duplicado: true }` si el `idVisita` ya existe · `422 { errores }` si viola reglas · `400` JSON inválido · `413` cuerpo > 6 MB |
| GET | `/api/visitas?fecha=AAAA-MM-DD` | Visitas del día **sin foto** (`tieneFoto: true/false`) |
| GET | `/api/visitas/:idVisita` | Visita completa **con foto** |
| GET | `/api/consolidado?fecha=AAAA-MM-DD` | Cantidades y montos por SKU (para almacén) |

Los días se calculan en la zona horaria `America/Mexico_City`.

## Variables de entorno

| Variable | Uso | Ejemplo |
|---|---|---|
| `PORT` | Puerto (el hosting lo asigna) | `3000` |
| `ORIGENES_PERMITIDOS` | Orígenes CORS separados por coma, **sin** la ruta del repo | `https://usuario.github.io` |
| `DATA_DIR` | Carpeta donde se escribe `db.json` (si el hosting ofrece disco persistente) | `/var/data` |

`http://localhost:*` y `http://127.0.0.1:*` siempre están permitidos.

## Desplegar con HTTPS

La PWA se publica en GitHub Pages (HTTPS) y **no puede llamar a un backend `http://`** (contenido mixto).
Cualquier servicio que ejecute Node con HTTPS sirve; por ejemplo, en Render:

1. *New → Web Service* → conecta el repositorio.
2. **Root directory:** `backend` · **Build command:** *(vacío)* · **Start command:** `node server.js`.
3. Variable `ORIGENES_PERMITIDOS = https://<usuario>.github.io`.
4. Copia la URL HTTPS que te asignen y ponla en `API_BASE` de `js/config.js` (rama de producción).

⚠️ **Planes gratuitos:**
- El servicio se “duerme” tras un rato sin uso y la primera petición tarda ~30–60 s.
  **Antes de la demo abre `https://<tu-backend>/api/salud`** para despertarlo.
- El disco suele ser efímero: `db.json` se pierde al redesplegar o reiniciar. Es aceptable para la demo;
  si necesitas conservar datos, usa un disco persistente y `DATA_DIR`.

## Antes de la defensa

Edita en `data/seed.json` la tienda **T001 “Tienda Demo Aula”**: reemplaza `latitudRef` y `longitudRef`
por las coordenadas del salón (se pueden obtener con Google Maps → clic derecho → copiar coordenadas)
y reinicia/redespliega el servidor.
