import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dictFreq, loadDict } from "../lib/dict.js?v=20261126e";
import { repairOcrSpacing } from "../lib/reconcile.js";

const dictionary = await readFile(new URL("../lang/tr-words.txt.gz", import.meta.url));
await loadDict(`data:application/gzip;base64,${dictionary.toString("base64")}`);

function scan(parts) {
  const words = [];
  let x = 0;
  for (const [t, gap, c = 84] of parts) {
    const x0 = x + gap;
    x = x0 + t.length * 6;
    words.push({ t, c, box: [x0, 20, x, 31] });
  }
  return { words, text: words.map(w => w.t).join(" ") };
}

test("dar aralıklı OCR parçaları Türkçe harfler ve noktalama korunarak birleşir", () => {
  const line = scan([
    ["çeken", 0], ["v", 7, 78], ["e", 1, 69], ["benim", 8], ["en", 7],
    ["sıkı", 7], ["b", 7], ["i", 1], ["r", 1], ["yaşındak", 8], ["i.", 1],
  ]);
  assert.equal(repairOcrSpacing(line, dictFreq), 3);
  assert.equal(line.text, "çeken ve benim en sıkı bir yaşındaki.");
  assert.equal(line.words[1].c, 69);
  assert.equal(line.words[1].ocr, "v e");
  assert.deepEqual(line.words[1].box, [37, 20, 50, 31]);
});

test("normal sözcük araları, tek harfli etiketler ve Türkçe ünlemler korunur", () => {
  const line = scan([["C", 0], ["vitamini", 8], ["v", 8], ["e", 8], ["o", 8], ["ne", 8], ["dersin?", 8]]);
  const original = line.text;
  assert.equal(repairOcrSpacing(line, dictFreq), 0);
  assert.equal(line.text, original);
});

test("PDF metin öğesinin içindeki kopmuş harfler geometrisiz olarak onarılır", () => {
  const text = "v e e n sıkı yumruğumun iki k atı sert yumruk atan yirmi iki yaşındak i kapı gibi b i r gence n e dersin?";
  const line = { text, words: text.split(" ").map(t => ({ t, c: 100, agree: true })) };
  assert.equal(repairOcrSpacing(line, dictFreq, { textLayer: true }), 6);
  assert.equal(line.text, "ve en sıkı yumruğumun iki katı sert yumruk atan yirmi iki yaşındaki kapı gibi bir gence ne dersin?");
  assert.ok(line.words.every(w => w.agree));
});

test("metin katmanı, bağımsız sözcükleri ve harf dizilerini değiştirmez", () => {
  const text = "A B C; X ışını, e o ne bileyim, güzel de oldu, benim de bir sözüm var.";
  const line = { text, words: text.split(" ").map(t => ({ t, c: 100, agree: true })) };
  assert.equal(repairOcrSpacing(line, dictFreq, { textLayer: true }), 0);
  assert.equal(line.text, text);
});

test("satır sonundaki heceleme işareti sonraki aşamaya aktarılır", () => {
  const line = { words: [{ t: "b", c: 100 }, { t: "i", c: 100 }, { t: "r-", c: 100, softHyphen: true }] };
  assert.equal(repairOcrSpacing(line, dictFreq, { textLayer: true }), 1);
  assert.equal(line.text, "bir-");
  assert.equal(line.words[0].softHyphen, true);
});
