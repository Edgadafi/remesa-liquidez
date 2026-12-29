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
| `OPENAI_API_KEY` | Redacción LLM. Si falta o falla → plantilla determinista. |
| `OPENAI_BASE_URL` | Override (default `https://api.openai.com/v1`). |
| `OPENAI_MODEL` | Override (default `gpt-4o-mini`). |

`GITHUB_TOKEN` lo provee Actions si se usa `--create-issue` (permiso `issues: write`).

**No commitear secrets.** Documentados también en [`.env.example`](../../.env.example).

---

## Reglas de copy (lint obligatorio)

Enforzadas en `src/copyLint.ts` y tests:

- Prohibido: `gratis`, `free`, `sin costo`, `0%` (solo aislado; `2.0%`, `10%`, `20%` y `0.5%` pasan), `piloto`, `piloto de calibración`, `cupos`, `founder slots`.
- **Selección:** las noticias cuyo titular, resumen, URL o medio romperían el lint se descartan antes de redactar; el lint final queda como red de seguridad.
- **Relevancia:** `src/relevance.ts` puntúa FX USD/MXN, Banxico/Fed, remesas, regulación pagos/AML, stablecoins México, Stellar. Descarta opinión/Cuba sin FX, deportes, entretenimiento y chatter crypto. Si quedan &lt;3 ítems, el digest es corto (FX + lo encontrado); no rellena con fuera de tema. LLM opcional (`OPENAI_API_KEY`) solo puede descartar borderline.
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
