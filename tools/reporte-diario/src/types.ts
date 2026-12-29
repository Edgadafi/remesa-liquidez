/** Tipos del reporte diario fintech USD→MXN (borradores únicamente). */

export interface NewsItem {
  id: string;
  title: string;
  summary: string;
  url: string;
  source: string;
  publishedAt: string; // ISO
  tags: string[];
  /** Medio original cuando el feed es un agregador (Google News). */
  publisher?: string;
  publisherUrl?: string;
  /** Secciones declaradas en el RSS (p. ej. "Opinión"). */
  categories?: string[];
}

export interface FxSnapshot {
  pair: "USD/MXN";
  last: number;
  bid: number;
  ask: number;
  change24?: number;
  source: string;
  sourceUrl: string;
  fetchedAt: string;
  isLive: boolean;
}

export interface StoryCard {
  /** Texto principal ≤ 25 palabras. */
  text: string;
  /** Fuente corta (medio + fecha). */
  sourceLine: string;
  /** URL de la fuente. */
  sourceUrl: string;
}

export interface ReportDraft {
  date: string; // YYYY-MM-DD America/Mexico_City
  timezone: "America/Mexico_City";
  lookbackHours: number;
  fx: FxSnapshot | null;
  items: NewsItem[];
  linkedin: string;
  telegram: string;
  stories: [StoryCard, StoryCard, StoryCard];
  prospect: string;
  xPost: string;
  draftedBy: "template" | "llm";
  generatedAt: string;
}

export interface GenerateOptions {
  /** Fecha del reporte (YYYY-MM-DD). Default: hoy en America/Mexico_City. */
  date?: string;
  /** Directorio base de salida (se crea subcarpeta YYYY-MM-DD). */
  outDir: string;
  /** Usar fixture JSON en lugar de fuentes en vivo. */
  fixturePath?: string;
  /** Omitir render de PNG/MP4 (solo textos). */
  skipRender?: boolean;
  /** Omitir solo el MP4. */
  skipVideo?: boolean;
  /** Forzar lookback (horas). Default: 24, o 72 si lunes. */
  lookbackHours?: number;
  /** Crear issue draft en GitHub (requiere GITHUB_TOKEN + REPO). */
  createIssue?: boolean;
}
