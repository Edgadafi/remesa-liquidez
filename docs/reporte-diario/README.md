# Reporte diario fintech USD→MXN

Generador **aislado** de borradores para el digest diario que TIA publica a mano
(~12:00 America/Mexico_City). Sirve como mantenimiento visible para revisiones
BAF / Stellar (diciembre 2026).

**Nunca publica a redes ni envía mensajes.** Solo escribe una carpeta fechada y,
en CI, un artifact (y opcionalmente un GitHub Issue).

Código: [`tools/reporte-diario/`](../../tools/reporte-diario/).

---

## Qué genera

Por fecha `YYYY-MM-DD` (zona `America/Mexico_City`):

| Archivo | Contenido |
|---------|-----------|
| `linkedin.md` | Post LinkedIn (ES, tono frío) |
| `telegram.md` | Mensaje Telegram |
| `stories.md` + `story-1.png` … `story-3.png` | 3 Stories ≤25 palabras + fuente (1080×1920) |
| `x.txt` | Post X ≤280 caracteres |
| `prospect.md` | Línea opcional de prospecto (abre con el problema) |
| `tiktok.mp4` | ~5 s/card, H.264 yuv420p, sin audio |
| `meta.json` | FX + fuentes con URL (solo datos reales) |

Ventana de noticias: **24 h** (días laborables) / **72 h** los **lunes**.

---

## Cómo correrlo en local

```bash
cd tools/reporte-diario
npm install
npm test
# En vivo (Bitso + RSS públicos):
npx tsx src/cli.ts generate --out ../../reporte-diario
# Sin red (datos reales capturados el 2026-12-29):
npx tsx src/cli.ts generate \
  --fixture fixtures/live-snapshot-2026-12-29.json \
  --out ../../reporte-diario \
  --date 2026-12-29 \
  --force-template
```
Requisitos: Node ≥20, `ffmpeg`, fuente DejaVu Sans (o Arial fallback en SVG).

---

## Activar el schedule en GitHub

1. Mergear el PR que añade `.github/workflows/reporte-diario.yml`.
2. En el repo: **Actions → Reporte diario fintech USD→MXN → Enable workflow**.
3. Cron: `0 18 * * 1-5` (≈12:00 CST / 13:00 CDT America/Mexico_City).
4. También: **Run workflow** (`workflow_dispatch`) con fecha opcional.

El job sube un **artifact** `reporte-diario-<run_id>` (retención 30 días).

### Secrets opcionales

| Secret | Uso |
|--------|-----|
| `OPENAI_API_KEY` | Revisión de relevancia y redacción LLM. Si falta o falla → reglas y plantilla deterministas. |
| `OPENAI_BASE_URL` | Override (default `https://api.openai.com/v1`). |
| `OPENAI_MODEL` | Override (default `gpt-4o-mini`). |

`GITHUB_TOKEN` lo provee Actions si se usa `--create-issue` (permiso `issues: write`).

**No commitear secrets.** Documentados también en [`.env.example`](../../.env.example).

---

## Relevancia de noticias

`src/relevance.ts` decide qué noticias entran al borrador:

1. **Exclusiones:** secciones de opinión, deportes y espectáculos (por ruta de URL o categoría RSS), redes sociales y sitios de comparadores o conversores, casinos y comentarios de precio cripto.
2. **Temas con puntaje** (mínimo 3): FX USD/MXN y sus factores, Banxico, Fed, remesas, regulación de pagos y antilavado en México y EE. UU., stablecoins y rampas en México, pagos en Stellar y operadores del corredor. El tema debe estar en el titular; el nombre del feed no cuenta. Las notas de otros corredores se descartan y las cotizaciones diarias puntúan menos.
3. **Orden:** por puntaje, sin titulares repetidos y alternando temas.
4. **LLM opcional:** con `OPENAI_API_KEY` revisa los candidatos y solo puede descartar. Si falla, se conservan los de las reglas.

**Menos de 3 noticias:** se genera una edición breve con plantilla, el tipo de cambio y lo encontrado. No se rellena con notas fuera de tema.

Feeds: Stellar, Reserva Federal (política monetaria), Expansión Economía, CoinDesk y cuatro búsquedas de Google News. Los enlaces de Google News ocultan la sección, así que una columna con titular informativo puede pasar el filtro determinista.

Para ajustar reglas, agregar ejemplos reales a `fixtures/relevance-examples.json`.

---

## Reglas de copy (lint obligatorio)

Enforzadas en `src/copyLint.ts` y tests:

- Prohibido: `gratis`, `free`, `sin costo`, `0%` (solo aislado; `2.0%`, `10%`, `20%` y `0.5%` pasan), `piloto`, `piloto de calibración`, `cupos`, `founder slots`.
- **Selección:** las noticias cuyo titular, resumen, URL o medio romperían el lint se descartan antes de redactar; el lint final queda como red de seguridad.
- No abrir con tamaño de mercado del corredor.
- No afirmar clientes, pilotos firmados ni adopción.
- TIA = **prototipo en testnet** (compara/cotiza; no ejecuta ni custodia).
- Prospecto abre con el problema (p. ej. evidencia ante un auditor de por qué se eligió una ruta USD→MXN).
- Stories ≤25 palabras; X ≤280 caracteres.

Ejemplo versionado: `tools/reporte-diario/sample/2026-12-29/`. Se generó con `fixtures/live-snapshot-2026-12-29.json`, un subconjunto de datos reales capturados ese día, que también usan los tests y CI.

```bash
npx tsx src/cli.ts lint-copy --dir sample/2026-12-29
```

---

## Aislamiento

Esta feature **no** toca el path de request del backend: x402/Puls3, `webhookUrl`,
recibos, Etherfuse, Soroban ni feature flags. Vive solo bajo `tools/reporte-diario/`
+ workflows + docs.
