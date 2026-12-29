/**
 * Relevancia para operadores del corredor USD→MXN / remesas.
 * Determinista por defecto; LLM opcional solo puede descartar borderline.
 */

import type { NewsItem } from "./types.js";

export interface RelevanceVerdict {
  relevant: boolean;
  score: number;
  reasons: string[];
}

/** Umbral mínimo de score (tras penalizaciones) para aceptar un ítem. */
export const RELEVANCE_THRESHOLD = 3;

const TOPIC_RULES: Array<{ tag: string; weight: number; pattern: RegExp }> = [
  {
    tag: "fx-usdmxn",
    weight: 4,
    pattern:
      /\b(?:usd\s*\/?\s*mxn|tipo\s+de\s+cambio|peso(?:\s+mexicano)?|d[oó]lar(?:es)?)\b/i,
  },
  {
    tag: "banxico",
    weight: 4,
    pattern: /\b(?:banxico|banco\s+de\s+m[eé]xico)\b/i,
  },
  {
    tag: "fed",
    weight: 3,
    pattern: /\b(?:federal\s+reserve|\bfed\b|fomc|powell)\b/i,
  },
  {
    tag: "remesas",
    weight: 5,
    pattern: /\b(?:remesas?|remittances?)\b/i,
  },
  {
    tag: "regulacion-pagos",
    weight: 4,
    pattern:
      /\b(?:cnbv|spei|fincen|aml|anti-?\s*lavado|kyc|fondos?\s+de\s+pago\s+electr[oó]nico)\b/i,
  },
  {
    tag: "stablecoin-corridor",
    weight: 4,
    pattern:
      /\b(?:stablecoins?|usdc|mxne|on-?ramps?|off-?ramps?)\b/i,
  },
  {
    tag: "stellar",
    weight: 3,
    pattern: /\b(?:stellar|xlm)\b/i,
  },
  {
    tag: "fintech-corredor",
    weight: 2,
    pattern:
      /\b(?:fintechs?|corredor|cross-?\s*border|env[ií]os?\s+de\s+dinero|money\s+transfer)\b/i,
  },
  {
    tag: "migrantes-remesas",
    weight: 3,
    pattern:
      /\bmigrantes?\b.{0,50}\b(?:remesas?|dinero|env[ií]o|transferenc)/i,
  },
];

/** Rechazo duro: opinión, deportes, entretenimiento, política genérica sin FX/remesa. */
const HARD_REJECT: Array<{ tag: string; pattern: RegExp }> = [
  {
    tag: "opinion",
    pattern:
      /\b(?:opini[oó]n|editorial|columna(?:ista)?|cart[oó]n|caricatura)\b/i,
  },
  {
    tag: "sports",
    pattern:
      /\b(?:deportes?|f[uú]tbol|liga\s*mx|mlb|nba|nfl|mundial\s+de\s+f[uú]tbol)\b/i,
  },
  {
    tag: "entertainment",
    pattern:
      /\b(?:espect[aá]culos?|celebridad|far[aá]ndula|telenovela|cine\s+hollywood)\b/i,
  },
  {
    tag: "cuba-politics",
    pattern:
      /\b(?:cuba|habana|la\s+habana|cubano)\b/i,
  },
  {
    tag: "crypto-price-chatter",
    pattern:
      /\b(?:bitcoin|btc|ethereum|eth|nft|meme\s*coins?|crypto\s+market\s+cap)\b/i,
  },
];

/** URL paths típicos de opinión / no noticia de negocio. */
const OPINION_URL =
  /\/(?:opinion|opini[oó]n|editorial|columnas?|blogs?\/opinion|cartones?)(?:\/|$)/i;

/**
 * Evalúa si un ítem sirve a operadores de remesas / fintech USD→MXN.
 * Determinista; no inventa contenido.
 */
export function scoreRelevance(item: NewsItem): RelevanceVerdict {
  // No usar el nombre del feed RSS (p. ej. "Google News — remesas México"):
  // inflaba scores de piezas off-topic. Solo título, resumen y URL.
  const text = `${item.title}\n${item.summary}`;
  const blob = `${text}\n${item.url}`;
  const reasons: string[] = [];
  let score = 0;

  // Boost suave para blog oficial Stellar (pagos), aún sujeto a umbral/rechazos.
  if (/^stellar$/i.test(item.source) || /stellar\.org/i.test(item.url)) {
    score += 2;
    reasons.push("+stellar-source");
  }

  for (const rule of TOPIC_RULES) {
    if (rule.pattern.test(blob)) {
      score += rule.weight;
      reasons.push(`+${rule.tag}`);
    }
  }

  /** Ancla fuerte en el cuerpo (no en el nombre del feed). */
  const hasStrongAnchor =
    /\b(?:remesas?|remittances?|usd\s*\/?\s*mxn|tipo\s+de\s+cambio|banxico|cnbv|spei|usdc|mxne|on-?ramps?|off-?ramps?)\b/i.test(
      text
    ) ||
    (/\b(?:peso(?:\s+mexicano)?|d[oó]lar(?:es)?)\b/i.test(text) &&
      /\b(?:tipo\s+de\s+cambio|banxico|fed|federal\s+reserve|deprecia|aprecia|referencia)\b/i.test(
        text
      ));

  // "stablecoin" genérico sin México/USDC/ramp no cuenta como ancla de corredor.
  const hasMexicoStablecoin =
    /\b(?:usdc|mxne|on-?ramps?|off-?ramps?)\b/i.test(text) ||
    (/\bstablecoins?\b/i.test(text) &&
      /\b(?:m[eé]xico|mexico|mxn|spei|remesas?)\b/i.test(text));

  const hasCorridorAnchor = hasStrongAnchor || hasMexicoStablecoin;

  for (const rule of HARD_REJECT) {
    if (!rule.pattern.test(blob)) continue;

    // Crypto price chatter: solo se perdona con ancla México/USDC/ramp/remesas.
    if (rule.tag === "crypto-price-chatter") {
      if (hasStrongAnchor || hasMexicoStablecoin) {
        reasons.push(`~${rule.tag}-waived`);
        continue;
      }
      return {
        relevant: false,
        score: 0,
        reasons: [`-${rule.tag}`, ...reasons],
      };
    }
    // Cuba/política: solo si el texto ancla FX/remesas (no el feed).
    if (rule.tag === "cuba-politics") {
      if (hasStrongAnchor) {
        reasons.push(`~${rule.tag}-waived`);
        continue;
      }
      return {
        relevant: false,
        score: 0,
        reasons: [`-${rule.tag}`, ...reasons],
      };
    }
    // Opinión / deportes / entretenimiento: rechazo.
    return {
      relevant: false,
      score: 0,
      reasons: [`-${rule.tag}`, ...reasons],
    };
  }

  if (OPINION_URL.test(item.url)) {
    return {
      relevant: false,
      score: 0,
      reasons: ["-opinion-url", ...reasons],
    };
  }

  // Retórica de opinión sin markers explícitos (p. ej. "¿mañana quién?").
  if (
    /¿[^?]{0,80}\?/.test(item.title) &&
    !hasStrongAnchor &&
    /\b(?:qui[eé]n|fiasco|ma[ñn]ana|habana|cuba)\b/i.test(item.title)
  ) {
    return {
      relevant: false,
      score: 0,
      reasons: ["-opinion-rhetoric", ...reasons],
    };
  }

  if (!hasCorridorAnchor) {
    return {
      relevant: false,
      score,
      reasons: ["-no-corridor-anchor", ...reasons],
    };
  }

  const relevant = score >= RELEVANCE_THRESHOLD;
  if (!relevant) reasons.push("-below-threshold");
  return { relevant, score, reasons };
}

export function isRelevantItem(item: NewsItem): boolean {
  return scoreRelevance(item).relevant;
}

export function filterRelevant(items: NewsItem[]): NewsItem[] {
  return items.filter(isRelevantItem);
}

/**
 * Pase opcional LLM: solo puede descartar ítems borderline (score justo en umbral).
 * Si falta OPENAI_API_KEY o falla → se dejan los deterministas.
 */
export async function optionalLlmRelevanceFilter(
  items: NewsItem[]
): Promise<NewsItem[]> {
  if (!process.env.OPENAI_API_KEY || items.length === 0) return items;

  const borderline = items.filter((it) => {
    const v = scoreRelevance(it);
    return v.relevant && v.score <= RELEVANCE_THRESHOLD + 1;
  });
  if (borderline.length === 0) return items;

  try {
    const dropIds = await askLlmWhichToDrop(borderline);
    if (dropIds.size === 0) return items;
    const kept = items.filter((it) => !dropIds.has(it.id));
    console.warn(
      `[reporte-diario] LLM relevancia descartó ${items.length - kept.length} borderline`
    );
    return kept;
  } catch (err) {
    console.warn(`[reporte-diario] LLM relevancia falló, uso solo reglas: ${String(err)}`);
    return items;
  }
}

async function askLlmWhichToDrop(items: NewsItem[]): Promise<Set<string>> {
  const baseUrl = (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(
    /\/$/,
    ""
  );
  const model = process.env.OPENAI_MODEL || "gpt-4o-mini";
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: `Eres filtro de relevancia para un digest fintech USD→MXN.
Conserva solo noticias útiles a operadores de remesas EE.UU.–México:
FX USD/MXN y drivers (Banxico/Fed), flujos de remesas, regulación pagos/AML (CNBV/SPEI/FinCEN),
stablecoins on/off-ramp en México, pagos Stellar, operadores del corredor.
Descarta: opinión/editorial, política general (p. ej. Cuba sin FX), deportes, entretenimiento,
chatter de precio crypto sin ancla México/remesas.
Responde JSON { "dropIds": string[] } con ids a descartar. Si ninguno, [].`,
        },
        {
          role: "user",
          content: JSON.stringify(
            items.map((it) => ({
              id: it.id,
              title: it.title,
              summary: it.summary,
              source: it.source,
              url: it.url,
            }))
          ),
        },
      ],
    }),
  });
  if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}`);
  const body = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = body.choices?.[0]?.message?.content;
  if (!content) throw new Error("sin contenido LLM");
  const parsed = JSON.parse(content) as { dropIds?: unknown };
  const ids = Array.isArray(parsed.dropIds)
    ? parsed.dropIds.filter((x): x is string => typeof x === "string")
    : [];
  const allowed = new Set(items.map((i) => i.id));
  return new Set(ids.filter((id) => allowed.has(id)));
}
