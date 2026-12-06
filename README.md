# TuAntojo Ruta

PWA **offline-first** de preventa, logística y auditoría de punto de venta para TuAntojo (dulces tradicionales
mexicanos). 100 % JavaScript vanilla, sin `async/await`, publicada en GitHub Pages.

> README en construcción: la versión completa (arquitectura de IndexedDB, estrategias de caché, sincronización,
> decisiones de diseño) se escribe en la Fase 6.

## Documentación

| Documento | Contenido |
|---|---|
| [Enunciado del proyecto](docs/TuAntojo%20Ruta%20%E2%80%93%20Plataforma%20PWA%20de%20Preventa%2C%20Log%C3%ADst%20a04d171ba493822b9b1181a89396d199.md) | Problema, módulos por integrante, entidades, reglas RN-01…RN-07, requisitos técnicos y protocolo de defensa |
| [AGENTS.md](AGENTS.md) | Reglas permanentes del proyecto: restricciones no negociables, arquitectura y modelo de datos (fuente única para cualquier agente de código) |
| [CLAUDE.md](CLAUDE.md) | Puente para Claude Code: solo importa `AGENTS.md` con `@AGENTS.md`; no lleva reglas propias |
| [docs/PROMPTS.md](docs/PROMPTS.md) | Guía de prompts por fase (0 a 7) y reparto de trabajo entre integrantes |
| [docs/plan-fase0.md](docs/plan-fase0.md) | Matriz de trazabilidad requisito → archivo, ambigüedades y decisiones, plan por fases |
| [backend/README.md](backend/README.md) | Endpoints del servidor REST y cómo desplegarlo con HTTPS |

## Correr en local

Requiere Node 18 o superior (sin `npm install`: no hay dependencias).

```bash
# Terminal 1 – backend REST
node backend/server.js                 # → http://localhost:3000/api/salud

# Terminal 2 – frontend simulando el subdirectorio de GitHub Pages
node tools/servidor-estatico.js        # → http://localhost:5050/tuantojo-ruta/
```

## Herramientas

| Comando | Para qué |
|---|---|
| `node tools/verificar-restricciones.js` | Falla si hay `async/await`, librerías, módulos ES o rutas absolutas (correr al cerrar cada fase) |
| `node tools/verificar-restricciones.js --autotest` | Demuestra que el verificador sí detecta violaciones |
| `node tools/verificar-rutas.js` | Falla si una ruta del precaché/HTML/manifest no existe o si falta un archivo en el precaché |
| `node tools/generar-iconos.js` | Regenera íconos y capturas PNG del manifest |
| `node tools/generar-imagenes-productos.js` | Regenera las imágenes SVG de productos desde `backend/data/seed.json` |

## Módulos por integrante

| Integrante | Módulo |
|---|---|
| 1 | App Shell, `manifest.json`, instalabilidad, `sw.js` (Cache API: Cache First, TTL, FIFO, Network First) |
| 2 | IndexedDB (`db-helper.js`) + patrón Outbox |
| 3 | Background Sync, `postMessage`, fallback iOS, cámara y geolocalización |
| 4 | Reglas de negocio, pedido y panel de supervisión |
