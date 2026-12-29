import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  filterRelevant,
  scoreRelevance,
} from "../src/relevance.js";
import type { NewsItem } from "../src/types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function loadExamples() {
  const raw = JSON.parse(
    await readFile(path.join(__dirname, "../fixtures/relevance-examples.json"), "utf8")
  ) as { on_topic: NewsItem[]; off_topic: NewsItem[] };
  return raw;
}

describe("scoreRelevance — ejemplos reales capturados", () => {
  it("conserva on_topic (FX Banxico, remesas, tipo de cambio)", async () => {
    const { on_topic } = await loadExamples();
    assert.ok(on_topic.length >= 3);
    for (const item of on_topic) {
      const v = scoreRelevance(item);
      assert.equal(
        v.relevant,
        true,
        `debería KEEP: ${item.title} → ${v.reasons.join(",")}`
      );
      assert.ok(v.score >= 3, item.title);
    }
  });

  it("descarta off_topic (Cuba opinión, crypto BTC, migrantes sin remesa)", async () => {
    const { off_topic } = await loadExamples();
    assert.ok(off_topic.length >= 3);
    for (const item of off_topic) {
      const v = scoreRelevance(item);
      assert.equal(
        v.relevant,
        false,
        `debería DROP: ${item.title} → score=${v.score} ${v.reasons.join(",")}`
      );
    }
  });

  it("no se deja inflar por el nombre del feed 'remesas México'", () => {
    const item: NewsItem = {
      id: "feed-inflate",
      title: "Hoy Cuba, ¿mañana quién?",
      summary: "Columna de política internacional",
      url: "https://example.com/cuba-opinion",
      source: "Google News — remesas México",
      publishedAt: "2026-12-29T12:00:00.000Z",
      tags: ["remesas"],
    };
    assert.equal(scoreRelevance(item).relevant, false);
  });

  it("filterRelevant mezcla on+off y solo deja on_topic", async () => {
    const { on_topic, off_topic } = await loadExamples();
    const kept = filterRelevant([...off_topic, ...on_topic]);
    assert.equal(kept.length, on_topic.length);
    assert.ok(kept.every((k) => on_topic.some((o) => o.id === k.id)));
  });

  it("permite FX con mención a Cuba si el ancla es tipo de cambio", () => {
    const item: NewsItem = {
      id: "fx-cuba",
      title:
        "Peso mexicano se deprecia frente al dólar tras ataque de EU a Cuba; cierra en 19.90",
      summary: "Tipo de cambio USD/MXN reacciona a titulares geopolíticos",
      url: "https://example.com/fx-cuba",
      source: "Google News — USD MXN",
      publishedAt: "2026-12-29T12:00:00.000Z",
      tags: ["fx"],
    };
    const v = scoreRelevance(item);
    assert.equal(v.relevant, true, v.reasons.join(","));
    assert.ok(v.reasons.some((r) => r.includes("cuba-politics-waived")));
  });
});
