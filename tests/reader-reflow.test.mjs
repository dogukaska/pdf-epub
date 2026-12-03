import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { buildEpub } from "../lib/epub.js";

const require = createRequire(import.meta.url);
const JSZip = require("../vendor/jszip.min.js");
globalThis.window = { JSZip };

test("EPUB düz yazıyı aralıkları esnetmeden ve otomatik heceleme yapmadan akıtır", async () => {
  const first = "Tartıda yüz kilo çeken yirmi iki yaşındaki gence ne dersin? Oğlan, benim oğlum.";
  const second = "İstanbul’da ışık, İzmir’de üzüm; çığ, öğüt, şükür, kâğıt, rüzgâr ve mûsiki.";
  const section = {
    title: "Birinci Bölüm",
    kind: "chapter",
    paras: [{ segs: [{ text: first }] }, { cls: "center", segs: [{ text: second }] }],
    notes: [],
  };

  const book = await buildEpub({ title: "Türkçe Kitap" }, [section]);
  const epub = await JSZip.loadAsync(new Uint8Array(await book.arrayBuffer()));
  const css = await epub.file("OEBPS/style.css").async("string");
  const chapter = await epub.file("OEBPS/bolum001.xhtml").async("string");

  assert.match(css, /(?:^|\n)p \{[^}]*text-align: left;\s*text-align: start;/);
  assert.match(css, /p\.center \{[^}]*text-align: center;/);
  assert.match(css, /(?:^|\n)body \{[^}]*hyphens: manual;/);
  assert.doesNotMatch(css, /text-align:\s*justify|hyphens:\s*auto/);
  assert.deepEqual([...chapter.matchAll(/<p(?: class="center")?>([^<]*)<\/p>/g)].map((match) => match[1]),
    [first, second]);
  assert.doesNotMatch(chapter, /<br\b|\u00ad/);
});
