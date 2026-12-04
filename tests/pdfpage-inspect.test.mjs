import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectReadingPage, pageImageCoverage } from "../lib/pdfsource.js";
import { OPS } from "../vendor/pdfjs/pdf.min.mjs";

function pageWith(operators) {
  return {
    getViewport: () => ({ width: 300, height: 400 }),
    getOperatorList: async () => ({
      fnArray: operators.map(([op]) => op),
      argsArray: operators.map(([, args]) => args),
    }),
  };
}

test("boş ve yalnızca görünmez metin taşıyan PDF sayfası çizilmiş içerik sayılmaz", async () => {
  const blank = { imageCoverage: 0, hasVisibleContent: false };
  assert.deepEqual(await inspectReadingPage(pageWith([])), blank);
  assert.deepEqual(await inspectReadingPage(pageWith([
    [OPS.save], [OPS.setTextRenderingMode, [3]], [OPS.showText, [[{ unicode: "Ç" }]]], [OPS.restore],
    [OPS.showText, [[{ unicode: " ", isSpace: true }]]],
  ])), blank);
});

test("karakter ve boyalı vektör çizimleri boş sayfa olarak işaretlenmez", async () => {
  for (const operators of [[[OPS.showText, [[{ unicode: "ğ" }]]]], [[OPS.constructPath], [OPS.fill]]]) {
    assert.deepEqual(await inspectReadingPage(pageWith(operators)), {
      imageCoverage: 0, hasVisibleContent: true,
    });
  }
});

test("kapak ile metin sayfasındaki küçük görsel tek operatör geçişinde ayırt edilir", async () => {
  const cover = pageWith([
    [OPS.paintFormXObjectBegin, [[300, 0, 0, 400, 0, 0]]],
    [OPS.paintImageXObject],
    [OPS.paintFormXObjectEnd],
  ]);
  const ornament = pageWith([
    [OPS.showText, [[{ unicode: "Ü" }]]],
    [OPS.save], [OPS.transform, [3, 0, 0, 4, 0, 0]], [OPS.paintImageXObject], [OPS.restore],
  ]);
  assert.deepEqual(await inspectReadingPage(cover), { imageCoverage: 1, hasVisibleContent: true });
  assert.equal(await pageImageCoverage(cover), 1);
  assert.deepEqual(await inspectReadingPage(ornament), { imageCoverage: 0.0001, hasVisibleContent: true });
});
