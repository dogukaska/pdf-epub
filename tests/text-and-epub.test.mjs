import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import { inflateSync } from "node:zlib";
import { analyze } from "../lib/layout.js";
import { hasMojibake, fixMojibake, normalizeText } from "../lib/turkish.js";
import { buildEpub, buildFixedEpub } from "../lib/epub.js";
import { encodeBlackWhitePng, encodeIndexedPng } from "../lib/indexed-png.js";
import { buildVectorText } from "../lib/vector-text.js";

const require = createRequire(import.meta.url);
globalThis.window = { JSZip: require("../vendor/jszip.min.js") };

function line(text, y, { x = 52, width = 300, height = 13, agree = true } = {}) {
  const words = text.split(" ").map(t => ({ t, c: 100, agree }));
  return { text, words, x0: x, x1: x + width, y0: y, y1: y + height, h: height };
}

test("Türkçe karakterler ve iki eski kodlama biçimi", () => {
  const source = "İstanbul’da ışık, İzmir’de üzüm; Çığ, öğüt, kâğıt, rüzgâr ve mûsiki.";
  const legacy = "Ýstanbul  ýsýk þiþe  dað";
  const utf8asLatin = String.fromCharCode(...new TextEncoder().encode("İstanbul, ışık, şükür, mûsiki"));
  assert.equal(normalizeText(source),source);
  assert.equal(hasMojibake(source),0);
  assert.ok(hasMojibake(legacy)>2);
  assert.equal(fixMojibake(legacy),"İstanbul  ısık şişe  dağ");
  assert.equal(fixMojibake(utf8asLatin),"İstanbul, ışık, şükür, mûsiki");
  assert.equal(normalizeText("bozuk � harf"),"bozuk � harf");
});

test("kitap gövdesindeki tekrarlanan dizeler üst bilgi olarak atılmaz", () => {
  const pages = Array.from({length:3},()=>({height:800,width:500,lines:[
    line("Kitap kenar bilgisi", 17, { height: 8 }),
    line("Bu cümle şiirin nakaratıdır.",65),
    line("İstanbul geceleri ışıl ışıl.",84),
    line("Bu cümle şiirin nakaratıdır.",103),
  ]}));
  const {sections}=analyze(pages,{coverFirst:false});
  const text=sections.flatMap(s=>s.paras.flatMap(p=>p.words.map(w=>w.t))).join(" ");
  assert.equal(text.match(/Bu cümle şiirin nakaratıdır\./g)?.length,6);
  assert.doesNotMatch(text,/Kitap kenar bilgisi/);
});

test("bölüm numaraları korunur ve yalnızca doğrulanabilen Roma rakamı hatası düzeltilir", () => {
  const headings = ["7. Bölüm", "9. Bölüm", "II. Bölüm", "HI. Bölüm", "IV. Bölüm", "VI. Bölüm"];
  const pages = headings.map(title => ({ height: 800, width: 500, lines: [
    line(title, 65, { height: 22, agree: title !== "HI. Bölüm" }),
    line("Bu satır kısa bir paragrafı başlatır.", 105),
    line("Paragraf ikinci satırda tamamlanır.", 124),
  ] }));
  const extractTitles = () => analyze(pages, { coverFirst: false }).sections.map(s => s.title);
  assert.deepEqual(extractTitles(), ["7. Bölüm", "9. Bölüm", "II. Bölüm", "III. Bölüm", "IV. Bölüm", "VI. Bölüm"]);
  pages[3].lines[0].words[0].agree = true;
  assert.deepEqual(extractTitles(), headings);
});

test("seyrek dizilmiş metinde geniş boşluk yeni paragraf olarak kalır", () => {
  const lines = [
    line("İlk satır sayfanın başında durur.", 52),
    line("Son satır sayfanın sonunda durur.", 715),
  ];
  const { sections } = analyze([{ height: 800, width: 500, lines }], { coverFirst: false });
  assert.deepEqual(sections[0].paras.map(p => p.words.map(w => w.t).join(" ")), lines.map(l => l.text));
});

test("yıldızla ayrılan sahnenin metni gövdede, gerçek dipnot ise dipnotta kalır", () => {
  const lines = [
    line("Ayşe ve Şükrü gün batımını birlikte izledi.", 210),
    line("***", 360, { x: 190, width: 20 }),
    line("Ertesi gün Çağrı erken kalktı*.", 450),
    line("Yürüyüşten sonra Gülşah çantasını açtı.", 469),
    line("* Bu bir kaynak açıklamasıdır.", 720, { height: 9 }),
  ];
  const { sections } = analyze([{ height: 800, width: 500, lines }], { coverFirst: false });
  const [section] = sections;
  assert.match(section.paras.flatMap(p => p.words.map(w => w.t)).join(" "), /\*\*\* Ertesi gün Çağrı/);
  assert.equal(section.notes.length, 1);
  assert.equal(section.notes[0].lines.flat().map(w => w.t).join(" "), "Bu bir kaynak açıklamasıdır.");
  assert.equal(section.paras.flatMap(p => p.words).find(w => w.t.startsWith("kalktı")).ref, 1);
});

test("EPUB Türkçe dilini, dipnotu ve yinelenen dipnot bağlarını korur", async () => {
  const chapter={title:"Çığ ve ışık",kind:"chapter",paras:[
    {segs:[{text:"İlk cümle"},{ref:1,label:"1"},{text:". Aynı dipnot"},{ref:1,label:"1"},{text:"."}]},
    {segs:[{text:"İkinci paragraf ve özel ad: Gülşah."}]},
  ],notes:[{id:1,label:"1",text:"Türkçe dipnot: Kâğıt, rüzgâr, mûsiki."}]};
  const blob=await buildEpub({title:"Türkçe Kitap",author:"Gülşah",lang:"tr"},[chapter],null);
  const zip=await window.JSZip.loadAsync(new Uint8Array(await blob.arrayBuffer()));
  assert.equal(Object.keys(zip.files)[0],"mimetype");
  assert.equal(await zip.file("mimetype").async("string"),"application/epub+zip");
  const chapterXml=await zip.file("OEBPS/bolum001.xhtml").async("string");
  assert.match(chapterXml,/xml:lang="tr"/);
  assert.equal(chapterXml.match(/href="#n1_1"/g)?.length,2);
  assert.match(chapterXml,/id="r1_1_1"/);
  assert.match(chapterXml,/id="r1_1_2"/);
  assert.match(chapterXml,/href="#r1_1_1"/);
  assert.match(chapterXml,/Kâğıt, rüzgâr, mûsiki/);
  assert.match(await zip.file("OEBPS/content.opf").async("string"),/<dc:language>tr<\/dc:language>/);
  await assert.rejects(buildEpub({title:"Boş"},[],null),/eklenecek metin yok/);
});

test("sabit düzen her PDF sayfasını kendi ölçüsü ve sırasıyla paketler", async () => {
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aKxQAAAAASUVORK5CYII=", "base64");
  const image = new Blob([png], { type: "image/png" });
  const sizes = [[800, 1067], [1024, 768], [640, 960]];
  async function* pages() {
    for (const [width, height] of sizes) yield { width, height, image };
  }
  const meta = { title: "Işık & Gölge", lang: "tr" };
  const assets = [];
  const blob = await buildFixedEpub(meta, pages(), {
    count: 3, front: true, back: true, onPageAsset: asset => assets.push(asset.href),
  });
  assert.deepEqual(assets, ["sayfa-001.png", "sayfa-001.png", "sayfa-001.png"]);
  const zip = await window.JSZip.loadAsync(new Uint8Array(await blob.arrayBuffer()));
  const opf = await zip.file("OEBPS/content.opf").async("string");
  const nav = await zip.file("OEBPS/nav.xhtml").async("string");
  assert.equal(Object.keys(zip.files)[0], "mimetype");
  assert.match(opf, /<dc:title>Işık &amp; Gölge<\/dc:title>/);
  assert.match(opf, /<meta property="rendition:layout">pre-paginated<\/meta>/);
  assert.match(opf, /<meta property="rendition:spread">none<\/meta>/);
  assert.match(opf, /id="sayfa-001-img"[^>]+properties="cover-image"/);
  assert.deepEqual([...opf.matchAll(/<itemref idref="([^"]+)"\/>/g)].map(match => match[1]),
    ["sayfa-001", "sayfa-002", "sayfa-003"]);
  assert.match(nav, /href="sayfa-001.xhtml">Ön Kapak/);
  assert.match(nav, /href="sayfa-003.xhtml">Arka Kapak/);
  for (const [i, [width, height]] of sizes.entries()) {
    const path = "OEBPS/sayfa-00" + (i + 1);
    const markup = await zip.file(path + ".xhtml").async("string");
    assert.ok(markup.includes(`content="width=${width}, height=${height}"`));
    assert.match(markup, /<img src="sayfa-001\.png"/);
  }
  assert.deepEqual(zip.file(/OEBPS\/sayfa-.*\.png/).map(file => file.name), ["OEBPS/sayfa-001.png"]);
  assert.deepEqual(await zip.file("OEBPS/sayfa-001.png").async("nodebuffer"), png);
  await assert.rejects(buildFixedEpub(meta, pages(), { count: 4 }), /bütün PDF sayfaları/);
});

test("kayıpsız PNG paleti tam renkleri ve tek sayılı satır genişliğini korur", async () => {
  const data = Uint8ClampedArray.of(
    255, 255, 255, 255, 12, 48, 96, 255, 255, 255, 255, 255,
    128, 72, 24, 255, 255, 255, 255, 255, 12, 48, 96, 255,
  );
  const blob = await encodeIndexedPng({ data, width: 3, height: 2 });
  const bytes = Buffer.from(await blob.arrayBuffer());
  const chunks = new Map();
  for (let i = 8; i < bytes.length;) {
    const length = bytes.readUInt32BE(i);
    chunks.set(bytes.toString("ascii", i + 4, i + 8), bytes.subarray(i + 8, i + 8 + length));
    i += length + 12;
  }
  assert.deepEqual(chunks.get("PLTE"), Buffer.from([255, 255, 255, 12, 48, 96, 128, 72, 24]));
  assert.deepEqual(inflateSync(chunks.get("IDAT")), Buffer.from([0, 0x10, 0, 0x84]));
  data[3] = 254;
  assert.equal(await encodeIndexedPng({ data, width: 3, height: 2 }), null);
});

test("sabit düzende özgün yazı şekilleri ve aralıkları SVG olarak paketlenir", async () => {
  const OPS = new Proxy({}, { get: (_, operation) => operation });
  const Util = { transform: ([a, b, c, d, x, y], [e, f, g, h, r, s]) => [
    a * e + c * f, b * e + d * f, a * g + c * h, b * g + d * h,
    a * r + c * s + x, b * r + d * s + y,
  ] };
  const font = { loadedName: "font", fontMatrix: [0.001] };
  const shape = "M0 0L.5 1L1 0Z";
  const commonObjs = new Map([["font", font], ["font_path_İ", shape], ["font_path_ş", shape]]);
  const viewport = { width: 300, height: 200, transform: [1, 0, 0, -1, 0, 200] };
  const ops = {
    fnArray: [OPS.beginText, OPS.setFont, OPS.setTextMatrix, OPS.showText, OPS.endText],
    argsArray: [null, ["font", 12], [1, 0, 0, 1, 20, 180], [[
      { fontChar: "İ", width: 400, isInFont: true },
      { unicode: " ", width: 200, isInFont: false, isSpace: true },
      { fontChar: "ş", width: 500, isInFont: true },
    ]], null],
  };
  const image = buildVectorText({ commonObjs }, viewport, ops, { OPS, Util });
  const markup = await image.text();
  assert.match(markup, /viewBox="0 0 300 200"/);
  assert.match(markup, /stroke="#000000" stroke-width="0.03"/);
  assert.match(markup, /transform="matrix\(12 0 0 12 20 180\)"/);
  assert.match(markup, /xlink:href="#g1" x="0.6"/);
  assert.equal(buildVectorText({ commonObjs }, viewport, {
    fnArray: [...ops.fnArray, OPS.paintImageXObject], argsArray: [...ops.argsArray, []],
  }, { OPS, Util }), null);

  const book = await buildFixedEpub({ title: "İstanbul" }, [{ width: 300, height: 200, image }], { count: 1 });
  const zip = await window.JSZip.loadAsync(new Uint8Array(await book.arrayBuffer()));
  assert.match(await zip.file("OEBPS/content.opf").async("string"), /href="sayfa-001.svg" media-type="image\/svg\+xml"/);
  assert.match(await zip.file("OEBPS/sayfa-001.xhtml").async("string"), /<img src="sayfa-001.svg" width="300" height="200"/);
  assert.equal(await zip.file("OEBPS/sayfa-001.svg").async("string"), markup);
});

test("1 bit PNG taramanın özgün bitlerini ve satır sınırlarını korur", async () => {
  const raw = Uint8Array.of(0b10100001, 0b10000000, 0b01101110, 0b00000000);
  const blob = await encodeBlackWhitePng(raw, 9, 2);
  const bytes = Buffer.from(await blob.arrayBuffer());
  assert.equal(bytes.readUInt32BE(16), 9);
  assert.equal(bytes.readUInt32BE(20), 2);
  assert.equal(bytes[24], 1);
  const type = bytes.indexOf("IDAT", 32);
  const size = bytes.readUInt32BE(type - 4);
  assert.deepEqual(inflateSync(bytes.subarray(type + 4, type + 4 + size)),
    Buffer.of(0, raw[0], raw[1], 0, raw[2], raw[3]));
});
