/**
 * Fuentes públicas para el reporte diario.
 * Solo datos reales con URL; nunca inventar cifras.
 */

import { XMLParser } from "fast-xml-parser";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { newsItemHasBannedCopy } from "./copyLint.js";
import { optionalLlmRelevanceFilter, rankRelevant } from "./relevance.js";
import type { FxSnapshot, NewsItem } from "./types.js";

const BITSO_URL = "https://api.bitso.com/v3/ticker/?book=usd_mxn";
const FETCH_TIMEOUT_MS = 12_000;
const MAX_CANDIDATES = 12;

interface Feed {
  source: string;
  url: string;
  tags: string[];
}

function googleNews(query: string, lang: "es" | "en" = "es"): string {
  const locale =
    lang === "es" ? "hl=es-419&gl=MX&ceid=MX:es-419" : "hl=en-US&gl=US&ceid=US:en";
  return `https://news.google.com/rss/search?q=${encodeURIComponent(`${query} when:3d`)}&${locale}`;
}

/** Feeds RSS públicos. Todo ítem pasa por el filtro de relevancia. */
export const DEFAULT_FEEDS: Feed[] = [
  {
    source: "Stellar",
    url: "https://stellar.org/blog/rss.xml",
    tags: ["stellar", "pagos"],
  },
  {
    source: "Federal Reserve",
    url: "https://www.federalreserve.gov/feeds/press_monetary.xml",
    tags: ["fed", "macro"],
  },
  {
    source: "Expansión",
    url: "https://expansion.mx/rss/economia",
    tags: ["mexico", "macro"],
  },
  {
    source: "CoinDesk",
    url: "https://www.coindesk.com/arc/outboundfeeds/rss/",
    tags: ["crypto", "stablecoins"],
  },
  {
    source: "Google News — remesas México",
    url: googleNews('(remesas OR Banxico OR CNBV OR SPEI OR "ley fintech" OR "ley antilavado")'),
    tags: ["remesas", "mexico", "regulacion"],
  },
  {
    source: "Google News — USD MXN",
    url: googleNews('("peso mexicano" OR "USD/MXN" OR ("tipo de cambio" peso dólar))'),
    tags: ["fx", "mxn"],
  },
  {
    source: "Google News — stablecoins, Fed y operadores",
    url: googleNews(
      '(stablecoins OR Bitso OR "Western Union" OR Remitly OR Intermex OR MoneyGram OR "Félix Pago" OR "minutas de la Reserva Federal" OR "tasas de la Reserva Federal")'
    ),
    tags: ["operadores", "stablecoins", "fed"],
  },
  {
    source: "Google News — FinCEN y Stellar",
    url: googleNews(
      '(FinCEN OR "money transmitter" OR "Stellar payments" OR "payments on Stellar" OR "stablecoin on Stellar" OR "remittances to Mexico")',
      "en"
    ),
    tags: ["regulacion", "stellar", "remesas"],
  },
];

export interface CollectResult {
  items: NewsItem[];
  fx: FxSnapshot | null;
  errors: string[];
}

export async function collectLive(
  lookbackHours: number,
  opts: { useLlm?: boolean } = {}
): Promise<CollectResult> {
  const errors: string[] = [];
  const cutoff = Date.now() - lookbackHours * 3600_000;

  const [fxSettled, ...feedSettled] = await Promise.allSettled([
    fetchFxBitso(),
    ...DEFAULT_FEEDS.map((f) => fetchRssFeed(f)),
  ]);

  let fx: FxSnapshot | null = null;
  if (fxSettled.status === "fulfilled") {
    fx = fxSettled.value;
  } else {
    errors.push(`FX Bitso: ${String(fxSettled.reason)}`);
  }

  const rawItems: NewsItem[] = [];
  for (let i = 0; i < feedSettled.length; i++) {
    const feed = DEFAULT_FEEDS[i]!;
    const settled = feedSettled[i]!;
    if (settled.status === "rejected") {
      errors.push(`RSS ${feed.source}: ${String(settled.reason)}`);
      continue;
    }
    for (const item of settled.value) {
      const ts = Date.parse(item.publishedAt);
      if (!Number.isFinite(ts) || ts < cutoff) continue;
      if (newsItemHasBannedCopy(item)) continue;
      rawItems.push(item);
    }
  }

  const deduped = dedupe(rawItems);
  let items = rankRelevant(deduped);
  console.log(
    `[reporte-diario] relevancia: ${items.length} de ${deduped.length} ítem(s) conservados`
  );
  items = items.slice(0, MAX_CANDIDATES);
  if (opts.useLlm !== false) items = await optionalLlmRelevanceFilter(items);
  return { items, fx, errors };
}

export async function collectFromFixture(path: string): Promise<CollectResult> {
  const raw = JSON.parse(await readFile(path, "utf8")) as {
    items: NewsItem[];
    fx: FxSnapshot | null;
  };
  // Mismos filtros deterministas que en vivo; sin llamadas al LLM.
  const items = rankRelevant(
    (raw.items ?? []).filter((it) => !newsItemHasBannedCopy(it))
  );
  return { items, fx: raw.fx ?? null, errors: [] };
}

export async function fetchFxBitso(): Promise<FxSnapshot> {
  const res = await fetchWithTimeout(BITSO_URL);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = (await res.json()) as {
    success: boolean;
    payload?: {
      last: string;
      bid: string;
      ask: string;
      change_24?: string;
    };
  };
  if (!body.success || !body.payload) throw new Error("Bitso payload inválido");
  const last = num(body.payload.last, "last");
  const bid = num(body.payload.bid, "bid");
  const ask = num(body.payload.ask, "ask");
  const change24 = body.payload.change_24
    ? num(body.payload.change_24, "change_24")
    : undefined;
  return {
    pair: "USD/MXN",
    last,
    bid,
    ask,
    change24,
    source: "Bitso",
    sourceUrl: BITSO_URL,
    fetchedAt: new Date().toISOString(),
    isLive: true,
  };
}

async function fetchRssFeed(feed: Feed): Promise<NewsItem[]> {
  const get = () =>
    fetchWithTimeout(feed.url, {
      headers: { Accept: "application/rss+xml, application/xml, text/xml, */*" },
    });
  let res = await get();
  if (res.status === 429) {
    // Google News limita ráfagas; un solo reintento con espera aleatoria.
    await new Promise((r) => setTimeout(r, 2000 + Math.random() * 4000));
    res = await get();
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const xml = await res.text();
  return parseRss(xml, feed);
}

export function parseRss(
  xml: string,
  feed: Feed
): NewsItem[] {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    trimValues: true,
  });
  const doc = parser.parse(xml);
  const channel = doc?.rss?.channel ?? doc?.feed;
  if (!channel) return [];

  let entries: unknown[] = [];
  if (channel.item) {
    entries = Array.isArray(channel.item) ? channel.item : [channel.item];
  } else if (channel.entry) {
    entries = Array.isArray(channel.entry) ? channel.entry : [channel.entry];
  }

  const items: NewsItem[] = [];
  for (const raw of entries) {
    const e = raw as Record<string, unknown>;
    const title = textOf(e.title);
    const link = linkOf(e);
    const summary = textOf(e.description ?? e.summary ?? e["content:encoded"] ?? "");
    const publishedAt = normalizeDate(
      textOf(e.pubDate ?? e.published ?? e.updated ?? e["dc:date"] ?? "")
    );
    if (!title || !link || !publishedAt) continue;
    const id = createHash("sha256").update(`${feed.source}|${link}`).digest("hex").slice(0, 16);
    const publisher = stripHtml(textOf(e.source));
    const publisherUrl =
      e.source && typeof e.source === "object"
        ? String((e.source as Record<string, unknown>)["@_url"] ?? "")
        : "";
    const categories = [
      ...new Set(
        (Array.isArray(e.category) ? e.category : [e.category])
          .map((c: unknown) => stripHtml(textOf(c)))
          .filter(Boolean)
      ),
    ];
    items.push({
      id,
      title: stripHtml(title),
      summary: stripHtml(summary).slice(0, 400),
      url: link,
      source: feed.source,
      publishedAt,
      tags: [...feed.tags],
      ...(publisher ? { publisher } : {}),
      ...(publisherUrl ? { publisherUrl } : {}),
      ...(categories.length ? { categories } : {}),
    });
  }
  return items;
}

function dedupe(items: NewsItem[]): NewsItem[] {
  const seen = new Set<string>();
  const out: NewsItem[] = [];
  for (const item of items) {
    const key = item.url.replace(/#.*$/, "").toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {}
): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

function num(value: string | undefined, field: string): number {
  const n = Number.parseFloat(value ?? "");
  if (!Number.isFinite(n)) throw new Error(`campo '${field}' inválido`);
  return n;
}

function textOf(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number") return String(v);
  if (typeof v === "object" && v !== null && "#text" in v) {
    return String((v as { "#text": unknown })["#text"] ?? "");
  }
  return String(v);
}

function linkOf(e: Record<string, unknown>): string {
  if (typeof e.link === "string") return e.link;
  if (Array.isArray(e.link)) {
    const first = e.link[0];
    if (typeof first === "string") return first;
    if (first && typeof first === "object" && "@_href" in first) {
      return String((first as { "@_href": string })["@_href"]);
    }
  }
  if (e.link && typeof e.link === "object" && "@_href" in (e.link as object)) {
    return String((e.link as { "@_href": string })["@_href"]);
  }
  if (typeof e.guid === "string" && /^https?:/i.test(e.guid)) return e.guid;
  return "";
}

function normalizeDate(raw: string): string {
  if (!raw) return "";
  const t = Date.parse(raw);
  if (!Number.isFinite(t)) return "";
  return new Date(t).toISOString();
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}
