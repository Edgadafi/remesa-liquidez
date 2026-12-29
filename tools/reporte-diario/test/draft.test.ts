import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertCopyClean, lintReport } from "../src/copyLint.js";
import { draftReport, draftWithTemplate, pickItems } from "../src/draft.js";
import type { FxSnapshot, NewsItem } from "../src/types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function loadFixture() {
  const fixturePath = path.join(__dirname, "../fixtures/live-snapshot-2026-12-29.json");
  return JSON.parse(await readFile(fixturePath, "utf8")) as {
    items: NewsItem[];
    fx: FxSnapshot;
  };
}

/** Ítem sintético para probar el filtro; nunca se guarda como salida. */
function testItem(id: string, over: Partial<NewsItem> = {}): NewsItem {
  return {
    id,
    title: `Titular de prueba ${id}`,
    summary: "Resumen de prueba",
    url: `https://example.com/${id}`,
    source: "Fuente de prueba",
    publishedAt: "2026-12-29T10:00:00.000Z",
    tags: ["test"],
    ...over,
  };
}

describe("draftWithTemplate", () => {
  it("produce copy limpio con el snapshot real", async () => {
    const raw = await loadFixture();
    const parts = draftWithTemplate({
      date: "2026-12-29",
      lookbackHours: 24,
      items: raw.items,
      fx: raw.fx,
    });
    const result = lintReport(parts);
    assert.equal(result.ok, true, JSON.stringify(result.findings, null, 2));
    assert.ok(parts.linkedin.includes(raw.fx.last.toFixed(3)));
    for (const item of raw.items) assert.ok(parts.linkedin.includes(item.url));
    assert.equal(parts.stories.length, 3);
    assert.ok(parts.xPost.length <= 280);
    assert.match(parts.prospect, /auditor|ruta/i);
  });

  it("no inventa FX si falta snapshot", () => {
    const parts = draftWithTemplate({
      date: "2026-12-29",
      lookbackHours: 24,
      items: [],
      fx: null,
    });
    assert.match(parts.linkedin, /sin lectura live/i);
    const result = lintReport(parts);
    assert.equal(result.ok, true, JSON.stringify(result.findings));
  });

  it("digest corto si hay <3 ítems (no rellena con fuera de tema)", async () => {
    const { fx } = await loadFixture();
    const one = [
      testItem("solo", {
        title: "Cae recepción de remesas en Parral",
        summary: "Remesas locales",
        url: "https://example.com/remesas-parral",
      }),
    ];
    const parts = draftWithTemplate({
      date: "2026-12-29",
      lookbackHours: 24,
      items: one,
      fx,
    });
    assert.match(parts.linkedin, /solo 1 tras filtro/i);
    assert.ok(parts.linkedin.includes(one[0]!.url));
    assert.ok(!/cuba|fiasco|bitcoin/i.test(parts.linkedin));
    assert.equal(lintReport(parts).ok, true);
  });
});

describe("selección de noticias", () => {
  const banned = [
    "piloto",
    "gratis",
    "free",
    "sin costo",
    "0%",
    "cupos",
    "founder slots",
    "adopción masiva",
  ];

  for (const word of banned) {
    it(`descarta "${word}" en titular y en resumen`, () => {
      const picked = pickItems(
        [
          testItem("t", { title: `Titular con ${word} hoy` }),
          testItem("s", { summary: `Resumen con ${word} hoy` }),
          testItem("ok"),
        ],
        5
      );
      assert.deepEqual(picked.map((i) => i.id), ["ok"]);
    });
  }

  it("descarta tokens prohibidos en la URL y completa los 5 lugares", () => {
    const items = [
      testItem("u", { url: "https://example.com/programa-piloto" }),
      ...["a", "b", "c", "d", "e", "f"].map((id) => testItem(id)),
    ];
    assert.deepEqual(pickItems(items, 5).map((i) => i.id), ["a", "b", "c", "d", "e"]);
  });

  it("conserva titulares con porcentajes distintos de 0%", () => {
    const items = ["2.0%", "10%", "20%", "0.5%"].map((pct, i) =>
      testItem(`p${i}`, { title: `Indicador de prueba sube ${pct}` })
    );
    assert.equal(pickItems(items, 5).length, 4);
  });

  it("produce borrador aunque haya ítems prohibidos", async () => {
    const { items, fx } = await loadFixture();
    const draft = await draftReport({
      date: "2026-12-29",
      lookbackHours: 24,
      items: [
        testItem("bad", { title: "Titular de prueba con piloto" }),
        testItem("size", { title: "USD 60 mil millones en remesas" }),
        // Solo coincide al unir titular y medio dentro de la plantilla.
        testItem("cross", { title: "Monto de US$60B", source: "Fuente de remesas" }),
        ...items,
      ],
      fx,
      forceTemplate: true,
    });
    assert.deepEqual(draft.items.map((i) => i.id), items.map((i) => i.id));
    assert.equal(lintReport(draft).ok, true);
  });

  it("produce borrador aunque todos los ítems se descarten", async () => {
    const draft = await draftReport({
      date: "2026-12-29",
      lookbackHours: 24,
      items: [testItem("bad", { title: "Envíos gratis" })],
      fx: null,
      forceTemplate: true,
    });
    assert.equal(draft.items.length, 0);
    assert.equal(lintReport(draft).ok, true);
  });

  it("el lint final sigue rechazando copy prohibido", () => {
    const parts = draftWithTemplate({
      date: "2026-12-29",
      lookbackHours: 24,
      items: [testItem("bad", { title: "Titular de prueba con piloto" })],
      fx: null,
    });
    assert.throws(() => assertCopyClean(parts), /Copy lint failed/);
  });
});
