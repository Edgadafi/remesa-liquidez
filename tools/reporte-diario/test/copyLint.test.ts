import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { lintReport, lintText } from "../src/copyLint.js";

const cleanStories = [
  {
    text: "USD/MXN Bitso last 19.894 · bid 19.894 / ask 19.895.",
    sourceLine: "Bitso · 28 dic",
  },
  {
    text: "Banxico mantiene tasa; mercado ajusta expectativas del peso.",
    sourceLine: "Banxico · 27 dic",
  },
  {
    text: "CNBV actualiza criterios para fondos de pago electrónico.",
    sourceLine: "CNBV · 27 dic",
  },
] as const;

const cleanProspect =
  "¿Podrían demostrar a un auditor por qué eligieron una ruta USD→MXN concreta — con tipo, spread y supuestos publicados? TIA es un prototipo en testnet que compara y cotiza; no ejecuta ni custodia.";

describe("copyLint forbidden tokens", () => {
  it("rechaza gratis / free / sin costo / 0%", () => {
    for (const bad of ["es gratis", "totally free", "sin costo hoy", "spread 0%"]) {
      const f = lintText(bad);
      assert.ok(f.length >= 1, `debería fallar: ${bad}`);
    }
  });

  it("rechaza piloto / cupos / founder slots", () => {
    for (const bad of [
      "piloto de calibración",
      "3 cupos",
      "founder slots available",
      "nuestro piloto",
    ]) {
      const f = lintText(bad);
      assert.ok(f.length >= 1, `debería fallar: ${bad}`);
    }
  });

  it("rechaza apertura por tamaño de corredor en linkedin", () => {
    const f = lintText(
      "El corredor EE. UU.–México mueve US$63B en remesas cada año y nosotros...",
      { role: "linkedin" }
    );
    assert.ok(f.some((x) => x.rule.startsWith("no-open") || x.rule.includes("market")));
  });

  it("acepta un reporte limpio completo", () => {
    const result = lintReport({
      linkedin:
        "Reporte diario fintech USD→MXN · 28 dic 2026\n\nFX Bitso last 19.894.\n\nContexto TIA: prototipo en testnet.",
      telegram: "Digest FX Bitso 19.894 — sin hype.",
      stories: [...cleanStories],
      prospect: cleanProspect,
      xPost: "USD/MXN Bitso 19.894. Digest 28 dic. Prototipo TIA (testnet). holatia.app",
    });
    assert.equal(result.ok, true, JSON.stringify(result.findings));
  });

  it("falla si story supera 25 palabras", () => {
    const long =
      "uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte veintiuno veintidos veintitres veinticuatro veinticinco veintiseis";
    const result = lintReport({
      linkedin: "ok",
      telegram: "ok",
      stories: [
        { text: long, sourceLine: "x" },
        cleanStories[1],
        cleanStories[2],
      ],
      prospect: cleanProspect,
      xPost: "ok corto",
    });
    assert.equal(result.ok, false);
    assert.ok(result.findings.some((f) => f.rule === "story-max-25-words"));
  });

  it("falla si X supera 280 caracteres", () => {
    const result = lintReport({
      linkedin: "ok",
      telegram: "ok",
      stories: [...cleanStories],
      prospect: cleanProspect,
      xPost: "x".repeat(281),
    });
    assert.ok(result.findings.some((f) => f.rule === "x-max-280"));
  });
});
