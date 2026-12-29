/**
 * Lint de copy para borradores del reporte diario.
 * Reglas duras (BAF / Stellar / mantenimiento TIA): nunca inventar
 * oferta comercial ni adopción; TIA = prototipo en testnet.
 */

export interface CopyLintFinding {
  rule: string;
  match: string;
  excerpt: string;
}

export interface CopyLintResult {
  ok: boolean;
  findings: CopyLintFinding[];
}

/** Frases / tokens prohibidos en cualquier superficie del reporte. */
export const FORBIDDEN_PATTERNS: Array<{ rule: string; pattern: RegExp }> = [
  { rule: "no-gratis", pattern: /\bgratis\b/i },
  { rule: "no-free", pattern: /\bfree\b/i },
  { rule: "no-sin-costo", pattern: /\bsin\s+costo\b/i },
  // Solo "0%" aislado: no coincide dentro de 2.0%, 2,0%, 10%, 20% ni 0.5%.
  { rule: "no-cero-porciento", pattern: /(?<![\p{L}\p{N}_])(?<!\d[.,])0\s*%/u },
  { rule: "no-piloto", pattern: /\bpiloto(?:s)?\b/i },
  { rule: "no-piloto-calibracion", pattern: /piloto\s+de\s+calibraci[oó]n/i },
  { rule: "no-cupos", pattern: /\bcupos?\b/i },
  { rule: "no-founder-slots", pattern: /\bfounder\s+slots?\b/i },
  {
    rule: "no-clientes-claim",
    pattern:
      /\b(?:tenemos|contamos con|ya tenemos)\s+\d*\s*clientes?\b|\bclientes?\s+de\s+pago\b|\bpilotos?\s+firmad/i,
  },
  {
    rule: "no-adopcion-claim",
    pattern: /\b(?:en\s+producci[oó]n\s+con\s+clientes|adopci[oó]n\s+masiva|miles\s+de\s+fintechs)\b/i,
  },
];

/** Aperturas que no deben iniciar el prospect line ni el LinkedIn. */
export const FORBIDDEN_OPENERS: Array<{ rule: string; pattern: RegExp }> = [
  {
    rule: "no-open-corridor-size",
    pattern:
      /^(?:el\s+corredor|el\s+mercado\s+de\s+remesas|las\s+remesas\s+(?:ee\.?\s*uu|usa|estados\s+unidos).{0,40}(?:millones|billones|mmd|usd\s*\$?\s*\d))/i,
  },
];

const MARKET_SIZE_IN_BODY =
  /\b(?:US\$|USD)\s*\d+(?:[.,]\d+)?\s*(?:B|billones|mil\s+millones)\b.{0,40}(?:corredor|remesas)/i;

/**
 * True si algún campo de una noticia rompería el copy lint. La URL y el medio
 * también se revisan porque la plantilla los copia al borrador.
 */
export function newsItemHasBannedCopy(item: {
  title: string;
  summary?: string;
  url?: string;
  source?: string;
}): boolean {
  return [item.title, item.summary, item.url, item.source].some(
    (field) =>
      !!field &&
      (MARKET_SIZE_IN_BODY.test(field) ||
        FORBIDDEN_PATTERNS.some(({ pattern }) => pattern.test(field)))
  );
}

export function lintText(
  text: string,
  opts: { role?: "prospect" | "linkedin" | "generic" } = {}
): CopyLintFinding[] {
  const findings: CopyLintFinding[] = [];
  const trimmed = text.trim();
  if (!trimmed) return findings;

  for (const { rule, pattern } of FORBIDDEN_PATTERNS) {
    const m = trimmed.match(pattern);
    if (m) {
      findings.push({
        rule,
        match: m[0],
        excerpt: excerptAround(trimmed, m.index ?? 0, m[0].length),
      });
    }
  }

  if (opts.role === "prospect" || opts.role === "linkedin") {
    for (const { rule, pattern } of FORBIDDEN_OPENERS) {
      const m = trimmed.match(pattern);
      if (m) {
        findings.push({
          rule,
          match: m[0],
          excerpt: excerptAround(trimmed, 0, Math.min(80, trimmed.length)),
        });
      }
    }
  }

  if (MARKET_SIZE_IN_BODY.test(trimmed) && opts.role === "linkedin") {
    const m = trimmed.match(MARKET_SIZE_IN_BODY)!;
    findings.push({
      rule: "no-corridor-market-size-lede",
      match: m[0],
      excerpt: excerptAround(trimmed, m.index ?? 0, m[0].length),
    });
  }

  return findings;
}

export function lintReport(parts: {
  linkedin: string;
  telegram: string;
  stories: Array<{ text: string; sourceLine: string }>;
  prospect: string;
  xPost: string;
}): CopyLintResult {
  const findings: CopyLintFinding[] = [
    ...lintText(parts.linkedin, { role: "linkedin" }),
    ...lintText(parts.telegram),
    ...lintText(parts.prospect, { role: "prospect" }),
    ...lintText(parts.xPost),
  ];

  for (const [i, story] of parts.stories.entries()) {
    const wordCount = countWords(story.text);
    if (wordCount > 25) {
      findings.push({
        rule: "story-max-25-words",
        match: `${wordCount} palabras`,
        excerpt: `story-${i + 1}: ${story.text}`,
      });
    }
    findings.push(...lintText(story.text));
    findings.push(...lintText(story.sourceLine));
  }

  if (parts.xPost.length > 280) {
    findings.push({
      rule: "x-max-280",
      match: `${parts.xPost.length} chars`,
      excerpt: parts.xPost.slice(0, 100),
    });
  }

  // Prospect debe abrir con el problema (auditoría / ruta / evidencia), no con pitch.
  const prospectStart = parts.prospect.trim();
  if (
    prospectStart.length > 0 &&
    !/^(?:¿|si\s+|cuando\s+|para\s+(?:un|una|el|la)\s+|el\s+problema|probar|demostrar|eviden)/i.test(
      prospectStart
    )
  ) {
    // Soft check: allow if it mentions auditor / ruta / por qué eligieron
    if (!/\b(?:auditor|ruta|por\s+qu[eé]\s+elig|evidencia|trazabil)/i.test(prospectStart)) {
      findings.push({
        rule: "prospect-open-with-problem",
        match: prospectStart.slice(0, 60),
        excerpt: prospectStart.slice(0, 120),
      });
    }
  }

  return { ok: findings.length === 0, findings };
}

export function assertCopyClean(parts: Parameters<typeof lintReport>[0]): void {
  const result = lintReport(parts);
  if (!result.ok) {
    const msg = result.findings
      .map((f) => `[${f.rule}] "${f.match}" — ${f.excerpt}`)
      .join("\n");
    throw new Error(`Copy lint failed:\n${msg}`);
  }
}

export function countWords(text: string): number {
  return text
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0).length;
}

function excerptAround(text: string, index: number, len: number): string {
  const start = Math.max(0, index - 24);
  const end = Math.min(text.length, index + len + 24);
  return text.slice(start, end).replace(/\s+/g, " ");
}
