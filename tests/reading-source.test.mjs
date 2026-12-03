import assert from "node:assert/strict";
import { test } from "node:test";
import { assessReadingLayer, useRecognizedPage } from "../lib/reading-source.js";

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
