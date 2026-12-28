/**
 * Render de Stories 1080×1920 (PNG) y tiktok.mp4 (~5 s/card, H.264 yuv420p, sin audio).
 * Fondo sólido oscuro, tipografía sans blanca, fuente abajo, footer TIA · holatia.app.
 */

import { spawnSync } from "node:child_process";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import type { StoryCard } from "./types.js";

export const STORY_W = 1080;
export const STORY_H = 1920;
const BG = "#0F2318"; // brand forest
const FG = "#F5F0E8"; // cream
const MUTED = "#7AAE8A";
const SECONDS_PER_CARD = 5;

export async function renderStories(
  stories: [StoryCard, StoryCard, StoryCard],
  outDir: string
): Promise<string[]> {
  await mkdir(outDir, { recursive: true });
  const paths: string[] = [];
  for (let i = 0; i < 3; i++) {
    const file = path.join(outDir, `story-${i + 1}.png`);
    await renderStoryPng(stories[i]!, file);
    paths.push(file);
  }
  return paths;
}

export async function renderStoryPng(card: StoryCard, outPath: string): Promise<void> {
  const svg = storySvg(card);
  await sharp(Buffer.from(svg)).png().toFile(outPath);
}

export async function renderTikTok(
  storyPngs: string[],
  outPath: string
): Promise<void> {
  if (storyPngs.length === 0) throw new Error("sin PNGs para video");
  const listFile = outPath + ".ffconcat.txt";
  const abs = (p: string) => path.resolve(p).replace(/'/g, "'\\''");
  const lines = ["ffconcat version 1.0"];
  for (const png of storyPngs) {
    lines.push(`file '${abs(png)}'`);
    lines.push(`duration ${SECONDS_PER_CARD}`);
  }
  // ffmpeg concat demuxer needs the last file repeated for the final duration
  lines.push(`file '${abs(storyPngs[storyPngs.length - 1]!)}'`);
  await writeFile(listFile, lines.join("\n"), "utf8");

  const args = [
    "-y",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    listFile,
    "-vf",
    `scale=${STORY_W}:${STORY_H}:force_original_aspect_ratio=decrease,pad=${STORY_W}:${STORY_H}:(ow-iw)/2:(oh-ih)/2`,
    "-r",
    "30",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-an",
    "-movflags",
    "+faststart",
    outPath,
  ];
  const res = spawnSync("ffmpeg", args, { encoding: "utf8" });
  try {
    await unlink(listFile);
  } catch {
    /* ignore */
  }
  if (res.status !== 0) {
    throw new Error(`ffmpeg falló: ${res.stderr?.slice(-500) || res.stdout}`);
  }
}

/** Escape XML text content. */
function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function wrapText(text: string, maxChars: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (next.length > maxChars && cur) {
      lines.push(cur);
      cur = w;
    } else {
      cur = next;
    }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 8);
}

export function storySvg(card: StoryCard): string {
  const lines = wrapText(card.text, 22);
  const lineH = 72;
  const blockH = lines.length * lineH;
  const startY = Math.floor(STORY_H / 2 - blockH / 2);
  const textTs = lines
    .map((ln, i) => {
      const y = startY + i * lineH;
      return `<text x="50%" y="${y}" text-anchor="middle" fill="${FG}" font-family="DejaVu Sans, Arial, sans-serif" font-size="54" font-weight="700">${esc(ln)}</text>`;
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${STORY_W}" height="${STORY_H}" viewBox="0 0 ${STORY_W} ${STORY_H}">
  <rect width="100%" height="100%" fill="${BG}"/>
  ${textTs}
  <text x="50%" y="${STORY_H - 160}" text-anchor="middle" fill="${MUTED}" font-family="DejaVu Sans, Arial, sans-serif" font-size="28">${esc(card.sourceLine)}</text>
  <text x="50%" y="${STORY_H - 100}" text-anchor="middle" fill="${MUTED}" font-family="DejaVu Sans, Arial, sans-serif" font-size="24">TIA · holatia.app</text>
</svg>`;
}
