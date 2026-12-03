import assert from "node:assert/strict";
import { test } from "node:test";
import { textLayerLines } from "../lib/pdfsource.js";

function textRun(str, x, y, width, { advance = 10, fontName = "body" } = {}) {
  return { str, width, height: 10, transform: [advance, 0, 0, 10, x, y], fontName };
}

function pageWith(items) {
  return {
    getViewport: () => ({ width: 480, height: 700, scale: 1, transform: [1, 0, 0, -1, 0, 700] }),
    getTextContent: async () => ({ items }),
  };
}

test("PDF gliflerine ayrılmış kelimeler harf aralığından birleştirilir", async () => {
  const { lines } = await textLayerLines(pageWith([
    textRun("Tartıda yüz kilo çeken", 40, 600, 100),
    textRun(" ", 140, 600, 3.4),
    textRun("v", 143.4, 600, 5),
    textRun("e", 150.2, 600, 5),
    textRun(" ", 155.2, 600, 3.5),
    textRun("benim", 158.7, 600, 24),
    textRun(" ", 182.7, 600, 3.5),
    textRun("e", 186.2, 600, 5),
    textRun("n", 193.1, 600, 5),
    textRun(" ", 198.1, 600, 3.5),
    textRun("sıkı", 201.6, 600, 16),
    textRun("yaşındak", 40, 585, 36),
    textRun("i", 78, 585, 4),
    textRun(" ", 82, 585, 3.5),
    textRun("gence", 85.5, 585, 28),
  ]));
  assert.deepEqual(lines.map(line => line.text), ["Tartıda yüz kilo çeken ve benim en sıkı", "yaşındaki gence"]);
  assert.equal(lines[0].x0, 40);
  assert.equal(lines[0].x1, 217.6);
});

test("dar ama açıkça işaretlenmiş sözcük araları ve yazı tipi sınırı korunur", async () => {
  const { lines } = await textLayerLines(pageWith([
    textRun("O", 40, 600, 7),
    textRun(" ", 47, 600, 1),
    textRun("gence", 48, 600, 28),
    textRun(" ", 76, 600, 3),
    textRun("b", 79, 600, 5, { fontName: "italic" }),
    textRun("için", 85.5, 600, 14),
    textRun("sen", 40, 585, 15, { advance: 5 }),
    textRun("de", 55.9, 585, 9, { advance: 5 }),
    textRun("A", 40, 570, 7),
    textRun("B", 48.4, 570, 7),
  ]));
  assert.deepEqual(lines.map(line => line.text), ["O gence b için", "sen de", "A B"]);
});
