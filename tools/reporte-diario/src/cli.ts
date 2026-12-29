#!/usr/bin/env node
/**
 * CLI — Reporte diario fintech USD→MXN
 *
 *   npx tsx src/cli.ts generate [--date YYYY-MM-DD] [--out DIR] [--fixture PATH]
 *   npx tsx src/cli.ts lint-copy --dir reporte-diario/YYYY-MM-DD
 *
 * Nunca publica a redes sociales. Solo escribe borradores locales / artifacts.
 */

import { readFile } from "node:fs/promises";
import path from "node:path";
import { assertCopyClean, lintReport } from "./copyLint.js";
import { draftReport } from "./draft.js";
import { defaultLookbackHours, mexicoCityDate } from "./dates.js";
import { renderStories, renderTikTok } from "./render.js";
import { collectFromFixture, collectLive } from "./sources.js";
import { maybeCreateDraftIssue, writeReportTexts } from "./writeOutput.js";

async function main(): Promise<void> {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd || cmd === "help" || cmd === "--help") {
    printHelp();
    return;
  }
  if (cmd === "generate") {
    await cmdGenerate(parseArgs(rest));
    return;
  }
  if (cmd === "lint-copy") {
    await cmdLintCopy(parseArgs(rest));
    return;
  }
  console.error(`Comando desconocido: ${cmd}`);
  printHelp();
  process.exit(1);
}

async function cmdGenerate(args: Record<string, string | boolean>): Promise<void> {
  const date =
    typeof args.date === "string" && args.date ? args.date : mexicoCityDate();
  const outBase =
    typeof args.out === "string" && args.out
      ? args.out
      : path.resolve(process.cwd(), "reporte-diario");
  const outDir = path.join(outBase, date);
  const lookback =
    typeof args.lookback === "string"
      ? Number(args.lookback)
      : defaultLookbackHours(date);

  console.log(`[reporte-diario] fecha=${date} lookback=${lookback}h out=${outDir}`);

  const forceTemplate =
    args["force-template"] === true || args["force-template"] === "true";
  const collected =
    typeof args.fixture === "string" && args.fixture
      ? await collectFromFixture(path.resolve(String(args.fixture)))
      : await collectLive(lookback, { useLlm: !forceTemplate });

  for (const e of collected.errors) {
    console.warn(`[reporte-diario] aviso: ${e}`);
  }
  console.log(
    `[reporte-diario] ítems=${collected.items.length} fx=${collected.fx ? collected.fx.last : "n/d"}`
  );

  const draft = await draftReport({
    date,
    lookbackHours: lookback,
    items: collected.items,
    fx: collected.fx,
    forceTemplate,
  });

  await writeReportTexts(draft, outDir);

  if (args["skip-render"] !== true && args["skip-render"] !== "true") {
    const pngs = await renderStories(draft.stories, outDir);
    console.log(`[reporte-diario] PNG: ${pngs.join(", ")}`);
    if (args["skip-video"] !== true && args["skip-video"] !== "true") {
      const mp4 = path.join(outDir, "tiktok.mp4");
      await renderTikTok(pngs, mp4);
      console.log(`[reporte-diario] MP4: ${mp4}`);
    }
  }

  if (args["create-issue"] === true || args["create-issue"] === "true") {
    const token = process.env.GITHUB_TOKEN;
    const repoFull = process.env.GITHUB_REPOSITORY; // owner/repo
    if (!token || !repoFull?.includes("/")) {
      console.warn(
        "[reporte-diario] create-issue pedido pero faltan GITHUB_TOKEN / GITHUB_REPOSITORY"
      );
    } else {
      const [owner, repo] = repoFull.split("/");
      const url = await maybeCreateDraftIssue(draft, {
        owner: owner!,
        repo: repo!,
        token,
      });
      console.log(`[reporte-diario] issue: ${url}`);
    }
  }

  console.log(`[reporte-diario] listo (draftedBy=${draft.draftedBy})`);
}

async function cmdLintCopy(args: Record<string, string | boolean>): Promise<void> {
  const dir = typeof args.dir === "string" ? args.dir : "";
  if (!dir) {
    console.error("lint-copy requiere --dir PATH");
    process.exit(1);
  }
  const base = path.resolve(dir);
  const linkedin = await readFile(path.join(base, "linkedin.md"), "utf8");
  const telegram = await readFile(path.join(base, "telegram.md"), "utf8");
  const prospect = await readFile(path.join(base, "prospect.md"), "utf8");
  const xPost = await readFile(path.join(base, "x.txt"), "utf8");
  const meta = JSON.parse(await readFile(path.join(base, "meta.json"), "utf8")) as {
    stories: Array<{ text: string; sourceLine: string }>;
  };
  const result = lintReport({
    linkedin,
    telegram,
    stories: meta.stories,
    prospect,
    xPost,
  });
  if (!result.ok) {
    console.error("Copy lint FAILED:");
    for (const f of result.findings) {
      console.error(`  [${f.rule}] ${f.match} — ${f.excerpt}`);
    }
    process.exit(1);
  }
  assertCopyClean({
    linkedin,
    telegram,
    stories: meta.stories as [
      { text: string; sourceLine: string },
      { text: string; sourceLine: string },
      { text: string; sourceLine: string },
    ],
    prospect,
    xPost,
  });
  console.log("Copy lint OK");
}

function parseArgs(argv: string[]): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith("--")) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) {
      out[key] = true;
    } else {
      out[key] = next;
      i++;
    }
  }
  return out;
}

function printHelp(): void {
  console.log(`Uso:
  tsx src/cli.ts generate [--date YYYY-MM-DD] [--out DIR] [--fixture PATH]
                          [--lookback HORAS] [--skip-render] [--skip-video]
                          [--force-template] [--create-issue]
  tsx src/cli.ts lint-copy --dir reporte-diario/YYYY-MM-DD

Variables opcionales:
  OPENAI_API_KEY   — filtro de relevancia y redacción LLM (si falta → reglas + plantilla)
  OPENAI_BASE_URL  — default https://api.openai.com/v1
  OPENAI_MODEL     — default gpt-4o-mini
  GITHUB_TOKEN + GITHUB_REPOSITORY — solo si --create-issue
`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
