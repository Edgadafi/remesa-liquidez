import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseRss } from "../src/sources.js";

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
});
