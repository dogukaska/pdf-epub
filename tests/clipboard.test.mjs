import assert from "node:assert/strict";
import test from "node:test";
import { clipboardFiles, pickClipboardPdf } from "../lib/clipboard.js";

const pdf = new File(["%PDF-1.7\n"], "Türkçe kitap.pdf", { type: "application/pdf" });
const image = new File(["PNG"], "görsel.png", { type: "image/png" });

test("dosya listesi ve dosya türündeki pano öğeleri birlikte okunur", () => {
  const transfer = {
    files: [image],
    items: [
      { kind: "string" },
      { kind: "file", getAsFile: () => null },
      { kind: "file", getAsFile: () => image },
      { kind: "file", getAsFile: () => pdf },
    ],
  };
  assert.deepEqual(clipboardFiles(transfer), [image, pdf]);
  assert.deepEqual(clipboardFiles(null), []);
});

test("görsellerin arasındaki PDF seçilir ve özgün adı korunur", async () => {
  assert.strictEqual(await pickClipboardPdf([image, pdf]), pdf);
});

test("adsız veya türü belirtilmemiş PDF pano dosyası tanınır", async () => {
  for (const type of ["application/pdf", "application/x-pdf", "com.adobe.pdf", "web application/pdf", "application/octet-stream", "public.data", ""]) {
    const source = new File(["%PDF-1.7\n"], "", { type, lastModified: 7 });
    const dest = await pickClipboardPdf([source]);
    assert.equal(dest.name, "Panodan PDF.pdf");
    assert.equal(dest.type, "application/pdf");
    assert.equal(dest.lastModified, 7);
    assert.equal(await dest.text(), await source.text());
  }
});

test("boş pano temsili okunabilir dosyanın önüne geçmez", async () => {
  const empty = new File([], "Önizleme.pdf", { type: "application/pdf" });
  assert.strictEqual(await pickClipboardPdf([empty, pdf]), pdf);
});

test("metin ve PDF olmayan dosyalar kabul edilmez", async () => {
  const text = new File(["https://t.me/somewhere"], "", { type: "application/octet-stream" });
  assert.equal(await pickClipboardPdf([text, image]), null);
});
