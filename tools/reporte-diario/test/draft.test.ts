import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { lintReport } from "../src/copyLint.js";
import { draftWithTemplate } from "../src/draft.js";
import type { FxSnapshot, NewsItem } from "../src/types.js";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

describe("draftWithTemplate", () => {
  it("produce copy limpio con fixture", async () => {
    const fixturePath = path.join(__dirname, "../fixtures/sample-items.json");
    const raw = JSON.parse(await readFile(fixturePath, "utf8")) as {
      items: NewsItem[];
      fx: FxSnapshot;
    };
    const parts = draftWithTemplate({
      date: "2026-12-28",
      lookbackHours: 24,
      items: raw.items,
      fx: raw.fx,
    });
    const result = lintReport(parts);
    assert.equal(result.ok, true, JSON.stringify(result.findings, null, 2));
    assert.ok(parts.linkedin.includes("19.894") || parts.linkedin.includes("Bitso"));
    assert.ok(parts.stories.length === 3);
    assert.ok(parts.xPost.length <= 280);
    assert.match(parts.prospect, /auditor|ruta/i);
    assert.ok(!/piloto|gratis|cupos|founder slots/i.test(parts.linkedin));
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
