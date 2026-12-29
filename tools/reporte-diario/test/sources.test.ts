import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { collectFromFixture, collectLive, parseRss } from "../src/sources.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

describe("parseRss", () => {
  it("parsea RSS 2.0 mínimo", () => {
    const xml = `<?xml version="1.0"?>
<rss version="2.0"><channel>
<title>Test</title>
<item>
  <title>Mexico remittance flows and MXN volatility</title>
  <link>https://example.com/a</link>
  <description>USD/MXN and Banxico notes</description>
  <pubDate>Sun, 27 Dec 2026 12:00:00 GMT</pubDate>
</item>
</channel></rss>`;
    const items = parseRss(xml, {
      source: "Test",
      url: "https://example.com/rss",
      tags: ["test"],
    });
    assert.equal(items.length, 1);
    assert.equal(items[0]!.title.includes("Mexico"), true);
    assert.equal(items[0]!.url, "https://example.com/a");
    assert.ok(items[0]!.publishedAt.startsWith("2026-12-27"));
  });

  it("lee el medio original y las categorías", () => {
    const xml = `<rss><channel><item>
  <title>Titular - Medio</title><link>https://news.google.com/rss/articles/x</link>
  <pubDate>Tue, 29 Dec 2026 12:00:00 GMT</pubDate>
  <category>Opinión</category><category>Opinión</category>
  <source url="https://medio.mx">Medio</source>
</item></channel></rss>`;
    const [item] = parseRss(xml, { source: "Test", url: "", tags: [] });
    assert.equal(item!.publisher, "Medio");
    assert.equal(item!.publisherUrl, "https://medio.mx");
    assert.deepEqual(item!.categories, ["Opinión"]);
  });
});

describe("filtro de tokens prohibidos al recolectar", () => {
  it("conserva todos los ítems del snapshot real", async () => {
    const result = await collectFromFixture(
      path.join(__dirname, "../fixtures/live-snapshot-2026-12-29.json")
    );
    assert.equal(result.items.length, 5);
    assert.equal(result.fx?.source, "Bitso");
  });

  it("omite ítems prohibidos de un fixture", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "tia-fixture-"));
    try {
      const file = path.join(dir, "f.json");
      const base = {
        url: "https://example.com/a",
        source: "Fuente de prueba",
        publishedAt: "2026-12-29T10:00:00.000Z",
        tags: [],
        summary: "",
      };
      await writeFile(
        file,
        JSON.stringify({
          fx: null,
          items: [
            {
              ...base,
              id: "bad",
              title: "Remesas con piloto SPEI",
              summary: "con piloto",
            },
            {
              ...base,
              id: "ok",
              title: "Cae recepción de remesas en el norte",
              url: "https://example.com/ok",
            },
            {
              ...base,
              id: "off",
              title: "Hoy Cuba, ¿mañana quién?",
              url: "https://example.com/off",
            },
          ],
        })
      );
      const result = await collectFromFixture(file);
      assert.deepEqual(result.items.map((i) => i.id), ["ok"]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("relevancia + copy ban antes de recortar a 12 en collectLive", async (t) => {
    const now = new Date().toUTCString();
    const entry = (title: string, slug: string) =>
      `<item><title>${title}</title><link>https://example.com/${slug}</link><description>${title}</description><pubDate>${now}</pubDate></item>`;
    const xml =
      "<rss><channel>" +
      Array.from({ length: 10 }, (_, i) =>
        entry(`Hoy Cuba opinión ${i}`, `cuba-${i}`)
      ).join("") +
      Array.from({ length: 3 }, (_, i) =>
        entry(`Remesas con piloto ${i}`, `piloto-${i}`)
      ).join("") +
      entry("Tipo de cambio peso dólar: Banxico publica referencia", "ok") +
      "</channel></rss>";
    t.mock.method(globalThis, "fetch", async (url: string) =>
      String(url).includes("bitso")
        ? new Response("{}", { status: 503 })
        : new Response(xml, { status: 200 })
    );
    const result = await collectLive(24, { useLlm: false });
    assert.deepEqual(
      [...new Set(result.items.map((i) => i.url))],
      ["https://example.com/ok"]
    );
  });
});
