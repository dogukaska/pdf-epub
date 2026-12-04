import assert from "node:assert/strict";
import { test } from "node:test";
import { assessReadingLayer, keepsSourceText, repairBrokenGlyphs, useRecognizedPage } from "../lib/reading-source.js";

const paragraph = "İzmir’de yağmur dinmişti. Gülşah sokağa çıktığında, açık pencerelerden şarkı sesleri duyuluyordu.";
const line = text => ({ text, words: text.split(" ").map(t => ({ t })) });

test("temiz Türkçe PDF metni korunur, harf dizileri ve bozuk kodlama OCR denetimine gider", () => {
  assert.equal(assessReadingLayer([line(paragraph)], 0).trusted, true);
  assert.equal(assessReadingLayer([line(paragraph)], .98).trusted, false);
  assert.equal(assessReadingLayer([line("Yürüyüşün sonunda b i r küçük çay içtik.")], 0).trusted, false);
  assert.equal(assessReadingLayer([line(paragraph.replace("yağmur", "ya�mur"))], 0).trusted, false);
});

test("okunabilir metin katmanı eksik veya bozuk OCR sonucu ile değiştirilmez", () => {
  const layer = assessReadingLayer([line(paragraph)], .98);
  assert.equal(useRecognizedPage([line("Gülşah sokağa çıktığında")], layer), false);
  assert.equal(useRecognizedPage([line(paragraph)], layer), true);
  assert.equal(useRecognizedPage([line(paragraph.split(" ").map(t => t + "�").join(" "))], layer), false);
  assert.equal(useRecognizedPage([], layer), false);
});

test("gizli metni olmayan taramada Türkçe metin ve sayısal içerik kabul edilir", () => {
  const layer = assessReadingLayer([], 1);
  assert.equal(useRecognizedPage([line("Iğdır’da çığ, İzmir’de ışık")], layer), true);
  assert.equal(useRecognizedPage([line("12 34 56")], layer), true);
  assert.equal(useRecognizedPage([line("…")], layer), false);
});

test("harfmiş gibi okunan kapak çizgileri ve anlamsız tek harf dizileri dışlanır", () => {
  const cover = assessReadingLayer([], 1);
  const noise = line("e A 7 a i zi ! # ç e O Vi E a r");
  noise.words.forEach(word => { word.c = 27; });
  assert.equal(useRecognizedPage([noise], cover, () => 64), false);
  const clear = line("Özgün Türkçe metin kapakta düzgün okunabilir.");
  clear.words.forEach(word => { word.c = 94; });
  assert.equal(useRecognizedPage([clear], cover, () => 64), true);
});

test("sözlük kanıtı ve sağlam metin tek bir bozuk karakter yüzünden atılmaz", () => {
  const damaged = line("İzmir’de yağmur dinmişti. — Çocuk bah�eye çıktı, gökyüzünde kuşları gördü.");
  const layer = assessReadingLayer([damaged], 0, () => 64);
  assert.equal(layer.trusted, true);
  assert.equal(layer.repairable, true);
  assert.equal(useRecognizedPage([line("Gölge uzadı")], layer, () => 64), false);
});

test("OCR yalnızca eşleşen komşuyla ve sağlam karakterleri koruyarak kayıp glifi tamamlar", () => {
  const damaged = line("Eski merdivenle� gölgesinde bekledi.").words;
  const fallback = line("Eski merdivenlerin gölgesinde bekledi.").words;
  fallback.forEach(word => { word.c = 97; });
  assert.equal(repairBrokenGlyphs(damaged, fallback), 1);
  assert.equal(damaged[1].t, "merdivenlerin");
  const unrelated = line("Usta merdivenle� parçaladı.").words;
  assert.equal(repairBrokenGlyphs(unrelated, fallback), 0);
  assert.match(unrelated[1].t, /�/);
});

test("başka kaynaktan okunan tam sayfa özgün metnin yeterli bölümünü tutar", () => {
  const source = [line(paragraph)];
  assert.equal(keepsSourceText(source, [line(paragraph)]), true);
  const words = paragraph.split(" ");
  assert.equal(keepsSourceText(source, [line(words.slice(0, -2).join(" "))]), false);
  assert.equal(keepsSourceText(source, [line(words.map(() => words[0]).join(" "))]), false);
});
