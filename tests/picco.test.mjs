import assert from "node:assert/strict";
import { test } from "node:test";
import { fitPicco, strengthenPiccoInk } from "../lib/picco.js";

test("Picco sayfaları 480 × 800 ekrana oranları koruyarak ortalar", () => {
  assert.deepEqual(fitPicco({ width: 450, height: 675 }), { scale: 480 / 450, left: 0, top: 40 });
  assert.deepEqual(fitPicco({ width: 240, height: 800 }), { scale: 1, left: 120, top: 0 });
  assert.deepEqual(fitPicco({ width: 960, height: 480 }), { scale: 0.5, left: 0, top: 280 });
});

test("Picco ara tonları koyulaştırırken beyaz kâğıdı ve siyah yazıyı korur", () => {
  const pixels = Uint8ClampedArray.of(0, 0, 0, 255, 128, 128, 128, 255, 248, 248, 248, 255, 255, 255, 255, 255);
  assert.equal(strengthenPiccoInk(pixels), true);
  assert.deepEqual([...pixels], [0, 0, 0, 255, 102, 102, 102, 255, 255, 255, 255, 255, 255, 255, 255, 255]);

  const color = Uint8ClampedArray.of(128, 128, 128, 255, 180, 60, 50, 255);
  const original = color.slice();
  assert.equal(strengthenPiccoInk(color), false);
  assert.deepEqual(color, original);
});

test("açık kâğıttaki koyu yazı güçlenirken harf kenarlarının tonu korunur", () => {
  const pixels = new Uint8ClampedArray(16 * 4).fill(255);
  pixels.set([60, 60, 60, 255, 180, 180, 180, 255]);
  assert.equal(strengthenPiccoInk(pixels), true);
  assert.deepEqual([...pixels.slice(0, 8)], [0, 0, 0, 255, 170, 170, 170, 255]);
  assert.ok(pixels.slice(8).every(channel => channel === 255));
});
