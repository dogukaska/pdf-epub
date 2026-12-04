import assert from "node:assert/strict";
import { test } from "node:test";
import { textLayerLines } from "../lib/pdfsource.js";

function textRun(str, x, y, width, { advance = 10, fontName = "body", height = 10 } = {}) {
  return { str, width, height, transform: [advance, 0, 0, height, x, y], fontName };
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

test("kenardaki aşırı yüksek glif komşu gövde satırlarının okuma sırasını değiştirmez", async () => {
  const { lines } = await textLayerLines(pageWith([
    textRun("İlk satır burada.", 40, 600, 95),
    textRun("ı", 160, 594, 3, { height: 5 }),
    textRun("İkinci satır burada.", 40, 586, 104),
    textRun("�", 165, 573, 12, { height: 50 }),
    textRun("Üçüncü satır burada.", 40, 572, 112),
    textRun("Dördüncü satır burada.", 40, 559, 118),
  ]));
  assert.deepEqual(lines.filter(line => line.words.length > 1).map(line => line.words[0].t),
    ["İlk", "İkinci", "Üçüncü", "Dördüncü"]);
  assert.ok(lines.every((line, i) => !i || line.y0 > lines[i - 1].y0));
  assert.equal(lines.find(line => line.text.startsWith("Üçüncü")).h, 10);
});

test("iri baş harf ve dipnot işareti kendi satırında, çift sütunlar kendi sırasındadır", async () => {
  const { lines } = await textLayerLines(pageWith([
    textRun("B", 35, 600, 10, { height: 36 }),
    textRun("irinci satır gezintisi bitirdi.", 45, 600, 128),
    textRun("¹", 173, 602, 3, { height: 5 }),
    textRun("Sağ sütun burada başlar.", 260, 600, 135),
    textRun("Solda ikinci satır bulunuyor.", 35, 586, 136),
    textRun("Sağda ikinci satır bulunuyor.", 260, 586, 136),
    textRun("Solda üçüncü satır bulunuyor.", 35, 572, 132),
    textRun("Sağda üçüncü satır bulunuyor.", 260, 572, 132),
  ]));
  assert.match(lines[0].text, /^Birinci.*¹$/);
  assert.equal(lines[0].h, 10);
  assert.deepEqual(lines.map(line => line.column), [1, 1, 1, 2, 2, 2]);
});
