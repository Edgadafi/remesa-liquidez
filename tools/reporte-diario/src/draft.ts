/**
 * Redacción de borradores en español (tono frío / preciso).
 * LLM opcional vía OPENAI_API_KEY; si falta o falla → plantilla determinista.
 */

import {
  assertCopyClean,
  countWords,
  lintReport,
  newsItemHasBannedCopy,
} from "./copyLint.js";
import { formatMxDate } from "./dates.js";
import { MIN_ITEMS } from "./relevance.js";
import type { FxSnapshot, NewsItem, ReportDraft, StoryCard } from "./types.js";

const SYSTEM_PROMPT = `Eres editor de un reporte diario fintech USD→MXN para operadores del corredor EE. UU.–México.
Tono: frío, preciso, en español. Sin hype.

REGLAS DURAS (nunca violar):
- Nunca uses: "gratis", "free", "sin costo", "0%", "piloto", "piloto de calibración", "cupos", "founder slots".
- No abras con el tamaño del mercado del corredor ni cifras de remesas agregadas como gancho.
- No afirmes clientes, pilotos firmados ni adopción de TIA.
- Describe TIA solo como prototipo en testnet (compara/cotiza rutas; no ejecuta pagos ni custodia).
- La línea de prospecto debe abrir con el problema (p. ej. si podrían demostrar a un auditor por qué eligieron una ruta USD→MXN).
- Stories: exactamente 3, cada texto ≤ 25 palabras + sourceLine con medio.
- X/Twitter: ≤ 280 caracteres.
- Solo usa hechos de los ítems y del FX provistos; no inventes cifras ni fuentes.
- Incluye enlaces a las fuentes reales cuando cites un dato.

Responde SOLO JSON con keys: linkedin, telegram, stories (array de {text, sourceLine, sourceUrl}), prospect, xPost.`;

export async function draftReport(input: {
  date: string;
  lookbackHours: number;
  items: NewsItem[];
  fx: FxSnapshot | null;
  forceTemplate?: boolean;
}): Promise<ReportDraft> {
  const selected = pickItems(input.items, 5, input);
  let draftedBy: "template" | "llm" = "template";
  let parts: {
    linkedin: string;
    telegram: string;
    stories: [StoryCard, StoryCard, StoryCard];
    prospect: string;
    xPost: string;
  };

  // Con pocas noticias se usa la plantilla para que el LLM no rellene.
  if (!input.forceTemplate && process.env.OPENAI_API_KEY && selected.length >= MIN_ITEMS) {
    try {
      parts = await draftWithLlm({
        date: input.date,
        lookbackHours: input.lookbackHours,
        items: selected,
        fx: input.fx,
      });
      draftedBy = "llm";
    } catch (err) {
      console.warn(`[reporte-diario] LLM falló, uso plantilla: ${String(err)}`);
      parts = draftWithTemplate({
        date: input.date,
        lookbackHours: input.lookbackHours,
        items: selected,
        fx: input.fx,
      });
    }
  } else {
    parts = draftWithTemplate({
      date: input.date,
      lookbackHours: input.lookbackHours,
      items: selected,
      fx: input.fx,
    });
  }

  // Garantiza sourceUrl en stories desde ítems si el LLM omitió alguno.
  parts.stories = ensureStorySources(parts.stories, selected);

  assertCopyClean(parts);

  return {
    date: input.date,
    timezone: "America/Mexico_City",
    lookbackHours: input.lookbackHours,
    fx: input.fx,
    items: selected,
    ...parts,
    draftedBy,
    generatedAt: new Date().toISOString(),
  };
}

export function draftWithTemplate(input: {
  date: string;
  lookbackHours: number;
  items: NewsItem[];
  fx: FxSnapshot | null;
}): {
  linkedin: string;
  telegram: string;
  stories: [StoryCard, StoryCard, StoryCard];
  prospect: string;
  xPost: string;
} {
  const fecha = formatMxDate(input.date);
  const fxLine = formatFx(input.fx);
  const bullets = input.items.map(
    (it) => `• ${it.title} — ${it.source} (${shortDate(it.publishedAt)})\n  ${it.url}`
  );

  const linkedin = [
    `Reporte diario fintech USD→MXN · ${fecha}`,
    ``,
    fxLine
      ? `FX de referencia (Bitso, live): ${fxLine}`
      : `FX de referencia: sin lectura live en esta corrida.`,
    ``,
    input.items.length < MIN_ITEMS
      ? `Edición breve. ${shortNote(input.items.length, input.lookbackHours)}`
      : `Señales de las últimas ${input.lookbackHours} h relevantes para operadores del corredor:`,
    ...(bullets.length
      ? bullets
      : [`• Revisar fuentes manualmente antes de publicar.`]),
    ``,
    `Contexto TIA: prototipo en testnet (holatia.app) — compara y cotiza rutas USD→MXN; no ejecuta pagos ni custodia fondos.`,
    ``,
    `#Remesas #Fintech #USDMXN #Stellar #LATAM`,
  ].join("\n");

  const telegram = [
    `*Reporte diario USD→MXN* · ${fecha}`,
    fxLine ? `FX Bitso: \`${fxLine}\`` : `FX: n/d esta corrida`,
    ``,
    ...input.items.slice(0, 5).map((it) => `• ${it.title}\n  ${it.url}`),
    input.items.length < MIN_ITEMS
      ? `_${shortNote(input.items.length, input.lookbackHours)}_`
      : ``,
    ``,
    `_Borrador — no publicado automáticamente._`,
  ]
    .filter((l) => l !== undefined)
    .join("\n");

  const stories = buildStories(input.items, input.fx);
  const prospect =
    "¿Podrían demostrar a un auditor por qué eligieron una ruta USD→MXN concreta — con tipo, spread y supuestos publicados? TIA es un prototipo en testnet que compara y cotiza; no ejecuta ni custodia.";

  const xBase = fxLine
    ? `USD/MXN Bitso ${fxLine}. Digest ${fecha}: ${input.items[0]?.title ?? "sin titulares en ventana"}. Prototipo TIA (testnet): compara rutas, no ejecuta. holatia.app`
    : `Digest fintech USD→MXN ${fecha}: ${input.items[0]?.title ?? "sin titulares en ventana"}. Prototipo TIA (testnet): compara rutas, no ejecuta. holatia.app`;
  const xPost = trimTo(xBase, 280);

  return { linkedin, telegram, stories, prospect, xPost };
}

function shortNote(n: number, hours: number): string {
  if (n === 0) return `Sin noticias relevantes para el corredor en las últimas ${hours} h.`;
  const what = n === 1 ? "Solo 1 noticia relevante" : `Solo ${n} noticias relevantes`;
  return `${what} para el corredor en las últimas ${hours} h.`;
}

function buildStories(
  items: NewsItem[],
  fx: FxSnapshot | null
): [StoryCard, StoryCard, StoryCard] {
  const cards: StoryCard[] = [];

  if (fx?.isLive) {
    cards.push({
      text: trimWords(
        `USD/MXN Bitso last ${fx.last.toFixed(3)} · bid ${fx.bid.toFixed(3)} / ask ${fx.ask.toFixed(3)}.`,
        25
      ),
      sourceLine: `Bitso · ${shortDate(fx.fetchedAt)}`,
      sourceUrl: fx.sourceUrl,
    });
  }

  for (const it of items) {
    if (cards.length >= 3) break;
    cards.push({
      text: trimWords(it.title, 25),
      sourceLine: `${it.source} · ${shortDate(it.publishedAt)}`,
      sourceUrl: it.url,
    });
  }

  while (cards.length < 3) {
    cards.push({
      text: "Sin más noticias relevantes en la ventana; verificar fuentes antes de publicar.",
      sourceLine: "TIA · digest",
      sourceUrl: "https://holatia.app",
    });
  }

  return [cards[0]!, cards[1]!, cards[2]!];
}

async function draftWithLlm(input: {
  date: string;
  lookbackHours: number;
  items: NewsItem[];
  fx: FxSnapshot | null;
}): Promise<{
  linkedin: string;
  telegram: string;
  stories: [StoryCard, StoryCard, StoryCard];
  prospect: string;
  xPost: string;
}> {
  const baseUrl = (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(
    /\/$/,
    ""
  );
  const model = process.env.OPENAI_MODEL || "gpt-4o-mini";
  const userPayload = {
    date: input.date,
    lookbackHours: input.lookbackHours,
    fx: input.fx,
    items: input.items.map((it) => ({
      title: it.title,
      summary: it.summary,
      url: it.url,
      source: it.source,
      publishedAt: it.publishedAt,
    })),
  };

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      temperature: 0.3,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        {
          role: "user",
          content: `Genera el borrador del reporte con este payload:\n${JSON.stringify(userPayload)}`,
        },
      ],
    }),
  });

  if (!res.ok) {
    throw new Error(`OpenAI HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  const body = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = body.choices?.[0]?.message?.content;
  if (!content) throw new Error("OpenAI sin contenido");
  const parsed = JSON.parse(content) as {
    linkedin: string;
    telegram: string;
    stories: StoryCard[];
    prospect: string;
    xPost: string;
  };
  if (!parsed.linkedin || !parsed.telegram || !parsed.prospect || !parsed.xPost) {
    throw new Error("JSON LLM incompleto");
  }
  if (!Array.isArray(parsed.stories) || parsed.stories.length < 3) {
    throw new Error("LLM no devolvió 3 stories");
  }
  const stories = parsed.stories.slice(0, 3).map((s) => ({
    text: trimWords(String(s.text || ""), 25),
    sourceLine: String(s.sourceLine || "fuente"),
    sourceUrl: String(s.sourceUrl || ""),
  })) as [StoryCard, StoryCard, StoryCard];

  return {
    linkedin: String(parsed.linkedin),
    telegram: String(parsed.telegram),
    stories,
    prospect: String(parsed.prospect),
    xPost: trimTo(String(parsed.xPost), 280),
  };
}

function ensureStorySources(
  stories: [StoryCard, StoryCard, StoryCard],
  items: NewsItem[]
): [StoryCard, StoryCard, StoryCard] {
  return stories.map((s, i) => ({
    ...s,
    sourceUrl: s.sourceUrl || items[i]?.url || "https://holatia.app",
  })) as [StoryCard, StoryCard, StoryCard];
}

/**
 * Selecciona hasta `n` ítems y descarta los que contienen tokens prohibidos
 * (piloto, gratis, 0%, cupos, …) para que la corrida diaria siga produciendo
 * borrador. Con `context`, además prueba cada candidato dentro de la plantilla
 * para atrapar coincidencias que cruzan campos. El lint final se mantiene.
 */
export function pickItems(
  items: NewsItem[],
  n: number,
  context?: { date: string; lookbackHours: number; fx: FxSnapshot | null }
): NewsItem[] {
  const picked: NewsItem[] = [];
  let dropped = 0;
  for (const item of items) {
    if (picked.length >= n) break;
    const banned =
      newsItemHasBannedCopy(item) ||
      (context !== undefined &&
        !lintReport(draftWithTemplate({ ...context, items: [...picked, item] })).ok);
    if (banned) {
      dropped++;
      continue;
    }
    picked.push(item);
  }
  if (dropped > 0) {
    console.warn(
      `[reporte-diario] descartados ${dropped} ítem(s) por tokens prohibidos`
    );
  }
  return picked;
}

function formatFx(fx: FxSnapshot | null): string | null {
  if (!fx) return null;
  const ch =
    fx.change24 != null && Number.isFinite(fx.change24)
      ? ` · Δ24h ${fx.change24 >= 0 ? "+" : ""}${fx.change24.toFixed(3)}`
      : "";
  return `${fx.last.toFixed(3)}${ch} (bid ${fx.bid.toFixed(3)} / ask ${fx.ask.toFixed(3)})`;
}

function shortDate(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return iso;
  return new Intl.DateTimeFormat("es-MX", {
    day: "numeric",
    month: "short",
  }).format(new Date(t));
}

export function trimWords(text: string, max: number): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length <= max) return words.join(" ");
  return words.slice(0, max).join(" ");
}

function trimTo(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, max - 1).trimEnd() + "…";
}

export { countWords, SYSTEM_PROMPT };
