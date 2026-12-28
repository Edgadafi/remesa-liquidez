/**
 * Escribe la carpeta fechada del reporte (solo borradores locales / artifact).
 * Nunca publica a redes sociales.
 */

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ReportDraft } from "./types.js";

export async function writeReportTexts(
  draft: ReportDraft,
  outDir: string
): Promise<void> {
  await mkdir(outDir, { recursive: true });

  await writeFile(path.join(outDir, "linkedin.md"), draft.linkedin + "\n", "utf8");
  await writeFile(path.join(outDir, "telegram.md"), draft.telegram + "\n", "utf8");
  await writeFile(path.join(outDir, "prospect.md"), draft.prospect + "\n", "utf8");
  await writeFile(path.join(outDir, "x.txt"), draft.xPost + "\n", "utf8");

  const storiesMd = draft.stories
    .map(
      (s, i) =>
        `## Story ${i + 1}\n\n${s.text}\n\nFuente: ${s.sourceLine}\n${s.sourceUrl}\n`
    )
    .join("\n");
  await writeFile(path.join(outDir, "stories.md"), storiesMd, "utf8");

  const meta = {
    date: draft.date,
    timezone: draft.timezone,
    lookbackHours: draft.lookbackHours,
    generatedAt: draft.generatedAt,
    draftedBy: draft.draftedBy,
    fx: draft.fx,
    items: draft.items.map((it) => ({
      title: it.title,
      url: it.url,
      source: it.source,
      publishedAt: it.publishedAt,
    })),
    stories: draft.stories,
    note: "Borrador únicamente. No se publica a redes ni se envían mensajes.",
  };
  await writeFile(
    path.join(outDir, "meta.json"),
    JSON.stringify(meta, null, 2) + "\n",
    "utf8"
  );

  const readme = `# Reporte diario ${draft.date}

Borradores generados automáticamente (America/Mexico_City).

| Archivo | Uso |
|---------|-----|
| \`linkedin.md\` | Post LinkedIn |
| \`telegram.md\` | Mensaje Telegram |
| \`stories.md\` + \`story-1/2/3.png\` | Instagram Stories |
| \`x.txt\` | Post X (≤280) |
| \`prospect.md\` | Línea opcional de prospecto |
| \`tiktok.mp4\` | Video silencioso 9:16 |
| \`meta.json\` | Fuentes y FX usados |

**No publicar automáticamente.** Revisar copy lint y cifras antes de pegar en redes.
`;
  await writeFile(path.join(outDir, "README.md"), readme, "utf8");
}

/** Crea un GitHub Issue en draft-like (open issue) con el digest. Opcional. */
export async function maybeCreateDraftIssue(
  draft: ReportDraft,
  opts: { owner: string; repo: string; token: string }
): Promise<string | null> {
  const title = `[draft] Reporte diario fintech USD→MXN — ${draft.date}`;
  const body = [
    `> Borrador automático — **no publicar** sin revisión humana.`,
    ``,
    `## LinkedIn`,
    ``,
    draft.linkedin,
    ``,
    `## Telegram`,
    ``,
    draft.telegram,
    ``,
    `## X`,
    ``,
    draft.xPost,
    ``,
    `## Prospect`,
    ``,
    draft.prospect,
    ``,
    `## Fuentes`,
    ``,
    ...draft.items.map((it) => `- [${it.title}](${it.url}) — ${it.source}`),
    draft.fx
      ? `\nFX: USD/MXN last ${draft.fx.last} (${draft.fx.source}) — ${draft.fx.sourceUrl}`
      : `\nFX: n/d`,
    ``,
    `Generado: ${draft.generatedAt} · motor: ${draft.draftedBy}`,
  ].join("\n");

  const res = await fetch(
    `https://api.github.com/repos/${opts.owner}/${opts.repo}/issues`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${opts.token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        title,
        body,
        labels: ["reporte-diario", "draft"],
      }),
    }
  );
  if (!res.ok) {
    throw new Error(`GitHub issue HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
  const json = (await res.json()) as { html_url?: string };
  return json.html_url ?? null;
}
