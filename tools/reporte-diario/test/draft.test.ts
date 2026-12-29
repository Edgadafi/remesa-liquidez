import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { lintReport } from "../src/copyLint.js";
import { draftReport, draftWithTemplate, pickItems } from "../src/draft.js";
import type { FxSnapshot, NewsItem } from "../src/types.js";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

describe("draftWithTemplate", () => {
  it("produce copy limpio con fixture ficticio", async () => {
    const fixturePath = path.join(__dirname, "../fixtures/fictional-test-items.json");
    const raw = JSON.parse(await readFile(fixturePath, "utf8")) as {
      items: NewsItem[];
      fx: FxSnapshot;
    };
    const clean = pickItems(raw.items, 5);
    const parts = draftWithTemplate({
      date: "2026-12-28",
      lookbackHours: 24,
      items: clean,
      fx: raw.fx,
    });
    const result = lintReport(parts);
    assert.equal(result.ok, true, JSON.stringify(result.findings, null, 2));
    assert.ok(parts.linkedin.includes("19.894") || parts.linkedin.includes("Bitso"));
    assert.ok(parts.stories.length === 3);
    assert.ok(parts.xPost.length <= 280);
    assert.match(parts.prospect, /auditor|ruta/i);
    assert.ok(!/piloto|gratis|cupos|founder slots/i.test(parts.linkedin));
    assert.ok(!/Banxico|CNBV|Federal Reserve/i.test(parts.linkedin));
  });

  it("no inventa FX si falta snapshot", () => {
    const parts = draftWithTemplate({
      date: "2026-12-28",
      lookbackHours: 24,
      items: [],
      fx: null,
    });
    assert.match(parts.linkedin, /sin lectura live|n\/d|FX de referencia/i);
    const result = lintReport(parts);
    assert.equal(result.ok, true, JSON.stringify(result.findings));
  });
});

describe("pickItems / draftReport robustness", () => {
  it("descarta ítems con tokens prohibidos y aún produce borrador", async () => {
    const items: NewsItem[] = [
      {
        id: "bad",
        title: "Nuevo piloto SPEI con cupos founder slots gratis",
        summary: "free sin costo 0%",
        url: "https://example.com/bad",
        source: "Example Wire",
        publishedAt: "2026-12-29T10:00:00.000Z",
        tags: ["test"],
      },
      {
        id: "good",
        title: "USD/MXN cierra estable; operadores revisan spreads Bitso",
        summary: "Movimiento intradía del peso",
        url: "https://example.com/good",
        source: "Example Wire",
        publishedAt: "2026-12-29T11:00:00.000Z",
        tags: ["fx"],
      },
    ];
    const picked = pickItems(items, 5);
    assert.equal(picked.length, 1);
    assert.equal(picked[0]!.id, "good");

    const draft = await draftReport({
      date: "2026-12-29",
      lookbackHours: 24,
      items,
      fx: {
        pair: "USD/MXN",
        last: 19.9,
        bid: 19.89,
        ask: 19.91,
        source: "Bitso",
        sourceUrl: "https://api.bitso.com/v3/ticker/?book=usd_mxn",
        fetchedAt: "2026-12-29T12:00:00.000Z",
        isLive: true,
      },
      forceTemplate: true,
    });
    assert.equal(draft.items.length, 1);
    assert.ok(!/piloto|gratis|cupos/i.test(draft.linkedin));
    assert.match(draft.linkedin, /USD\/MXN cierra estable/);
  });
});
