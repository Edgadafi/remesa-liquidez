import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { lintReport } from "../src/copyLint.js";
import { draftReport } from "../src/draft.js";
import { optionalLlmRelevanceFilter, rankRelevant, scoreRelevance } from "../src/relevance.js";
import type { FxSnapshot, NewsItem } from "../src/types.js";

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), "../fixtures");
const load = (name: string) => JSON.parse(readFileSync(path.join(fixtures, name), "utf8"));

type Example = NewsItem & { expected: string };
const { on_topic, off_topic } = load("relevance-examples.json") as {
  on_topic: Example[];
  off_topic: Example[];
};
const { fx } = load("live-snapshot-2026-12-29.json") as { fx: FxSnapshot };

const example = (text: string): Example => {
  const found = [...on_topic, ...off_topic].find((e) => e.title.includes(text));
  assert.ok(found, text);
  return found;
};

describe("relevancia con ejemplos reales", () => {
  it("cubre todos los temas y exclusiones", () => {
    assert.equal(new Set(on_topic.map((e) => e.expected)).size, 8);
    for (const c of ["opinion", "politica", "deportes", "entretenimiento", "cripto"]) {
      assert.ok(off_topic.some((e) => e.expected === c), c);
    }
  });

  for (const item of on_topic) {
    it(`conserva [${item.expected}] ${item.title}`, () => {
      const v = scoreRelevance(item);
      assert.equal(v.relevant, true, v.reasons.join(","));
      assert.equal(v.topic, item.expected);
    });
  }

  for (const item of off_topic) {
    it(`descarta [${item.expected}] ${item.title}`, () => {
      const v = scoreRelevance(item);
      assert.equal(v.relevant, false, v.reasons.join(","));
    });
  }

  it("ignora el nombre y las etiquetas del feed", () => {
    const item = { ...example("Hoy Cuba"), source: "Google News — remesas México", tags: ["remesas", "fx"] };
    assert.equal(scoreRelevance(item).relevant, false);
  });

  it("reconoce al medio aunque falte el campo publisher", () => {
    const { publisher: _p, publisherUrl: _u, ...item } = example("Peso mexicano se debilita");
    assert.equal(scoreRelevance(item).relevant, true);
  });

  it("la sección de opinión gana sobre un tema relevante", () => {
    const item = example("Banxico llega a la Navidad");
    const opinion = { ...item, url: item.url.replace("/economia/", "/opinion/") };
    assert.deepEqual(scoreRelevance(opinion).reasons, ["-seccion-url"]);
    assert.deepEqual(scoreRelevance({ ...item, categories: ["Opinión"] }).reasons, ["-seccion"]);
  });
});

describe("rankRelevant", () => {
  it("solo deja noticias relevantes y alterna temas", () => {
    const ranked = rankRelevant([...off_topic, ...on_topic]);
    const topics = ranked.map((i) => scoreRelevance(i).topic);
    assert.ok(topics.every(Boolean));
    assert.equal(new Set(topics.slice(0, 5)).size, 5);
  });

  it("elimina titulares repetidos", () => {
    const item = example("Cae recepción de remesas");
    assert.equal(rankRelevant([item, { ...item, id: "copia" }]).length, 1);
  });
});

describe("con OPENAI_API_KEY", () => {
  const saved = process.env.OPENAI_API_KEY;
  beforeEach(() => {
    process.env.OPENAI_API_KEY = "test-key";
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = saved;
  });

  const reply = (content: unknown) =>
    new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }));

  it("el LLM solo puede descartar candidatos", async (t) => {
    const items = on_topic.slice(0, 3);
    t.mock.method(globalThis, "fetch", async () => reply({ dropIds: [items[0]!.id, "otro"] }));
    assert.deepEqual(await optionalLlmRelevanceFilter(items), items.slice(1));
  });

  it("si el LLM falla se conservan los resultados de las reglas", async (t) => {
    const items = on_topic.slice(0, 3);
    const mock = t.mock.method(globalThis, "fetch", async () => new Response("", { status: 500 }));
    assert.deepEqual(await optionalLlmRelevanceFilter(items), items);
    mock.mock.mockImplementation(async () => reply({ inesperado: true }));
    assert.deepEqual(await optionalLlmRelevanceFilter(items), items);
  });

  for (const n of [0, 1, 2]) {
    it(`edición breve con ${n} noticia(s), sin relleno ni LLM`, async (t) => {
      const mock = t.mock.method(globalThis, "fetch", async () => reply({}));
      const picked = [example("Cae recepción de remesas"), example("Dividió a Banxico")].slice(0, n);
      const draft = await draftReport({
        date: "2026-12-29",
        lookbackHours: 24,
        items: rankRelevant([...off_topic, ...picked]),
        fx,
      });
      assert.equal(mock.mock.callCount(), 0);
      assert.equal(draft.draftedBy, "template");
      assert.equal(draft.items.length, n);
      assert.match(draft.linkedin, /Edición breve/);
      for (const text of [draft.linkedin, draft.telegram]) {
        assert.ok(text.includes(fx.last.toFixed(3)));
        for (const item of picked) assert.ok(text.includes(item.url));
        for (const item of off_topic) assert.ok(!text.includes(item.url));
      }
      assert.equal(lintReport(draft).ok, true);
    });
  }
});
