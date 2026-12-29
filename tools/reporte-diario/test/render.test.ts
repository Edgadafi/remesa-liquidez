import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  renderStories,
  renderStoryPng,
  renderTikTok,
  storySvg,
  STORY_H,
  STORY_W,
} from "../src/render.js";

describe("render stories", () => {
  it("SVG incluye texto, fuente y footer TIA", () => {
    const svg = storySvg({
      text: "USD/MXN Bitso last 19.894.",
      sourceLine: "Bitso · 28 dic",
      sourceUrl: "https://api.bitso.com/v3/ticker/?book=usd_mxn",
    });
    assert.match(svg, /USD\/MXN Bitso/);
    assert.match(svg, /Bitso · 28 dic/);
    assert.match(svg, /TIA · holatia\.app/);
    assert.match(svg, new RegExp(`width="${STORY_W}"`));
    assert.match(svg, new RegExp(`height="${STORY_H}"`));
  });

  it("escribe PNG 1080×1920", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "tia-story-"));
    try {
      const file = path.join(dir, "story-1.png");
      await renderStoryPng(
        {
          text: "Banxico mantiene tasa; mercado ajusta el peso.",
          sourceLine: "Banxico · 27 dic",
          sourceUrl: "https://www.banxico.org.mx/",
        },
        file
      );
      const buf = await readFile(file);
      assert.ok(buf.length > 1000);
      // PNG magic
      assert.equal(buf[0], 0x89);
      assert.equal(buf[1], 0x50);
      // IHDR width/height big-endian at byte 16
      const w = buf.readUInt32BE(16);
      const h = buf.readUInt32BE(20);
      assert.equal(w, STORY_W);
      assert.equal(h, STORY_H);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("ensambla tiktok.mp4 silencioso si ffmpeg está disponible", async () => {
    const ff = spawnSync("ffmpeg", ["-version"], { encoding: "utf8" });
    if (ff.status !== 0) {
      console.log("skip: ffmpeg no instalado");
      return;
    }
    const dir = await mkdtemp(path.join(os.tmpdir(), "tia-tiktok-"));
    try {
      const stories = [
        {
          text: "USD/MXN Bitso last 19.894.",
          sourceLine: "Bitso · 28 dic",
          sourceUrl: "https://example.com/1",
        },
        {
          text: "CNBV actualiza criterios de supervisión.",
          sourceLine: "CNBV · 27 dic",
          sourceUrl: "https://example.com/2",
        },
        {
          text: "Stellar: actualizaciones de pagos cross-border.",
          sourceLine: "Stellar · 26 dic",
          sourceUrl: "https://example.com/3",
        },
      ] as const;
      const pngs = await renderStories([...stories], dir);
      const mp4 = path.join(dir, "tiktok.mp4");
      await renderTikTok(pngs, mp4);
      const st = await stat(mp4);
      assert.ok(st.size > 1000);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
