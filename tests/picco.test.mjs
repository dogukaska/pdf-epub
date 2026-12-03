import assert from "node:assert/strict";
import { test } from "node:test";
import { fitPicco, strengthenPiccoCover, strengthenPiccoInk } from "../lib/picco.js";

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

test("soluk Picco kapağında koyu ve açık ayrıntılar gri tonlarda belirginleşir", () => {
  const colors = [[170, 140, 130], [181, 148, 139], [206, 202, 190], [217, 212, 205]];
  const pixels = Uint8ClampedArray.from(colors.flatMap(color => [...color, 255]));
  strengthenPiccoCover({ data: pixels, width: 4, height: 1 });
  const tones = [];
  for (let i = 0; i < pixels.length; i += 4) {
    assert.equal(pixels[i], pixels[i + 1]);
    assert.equal(pixels[i], pixels[i + 2]);
    assert.equal(pixels[i + 3], 255);
    tones.push(pixels[i]);
  }
  assert.ok(tones[3] - tones[0] > 105);
  assert.ok(tones.every((tone, i) => i === 0 || tone > tones[i - 1]));
  assert.ok(tones[0] > 0 && tones[3] < 255);

  const blackAndWhite = Uint8ClampedArray.of(0, 0, 0, 255, 255, 255, 255, 255);
  strengthenPiccoCover({ data: blackAndWhite, width: 2, height: 1 });
  assert.deepEqual([...blackAndWhite], [0, 0, 0, 255, 255, 255, 255, 255]);
});
