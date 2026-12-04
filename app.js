import { openPdf, inspectReadingPage, textLayerLines, renderPage, renderCover, renderFixedPage, createVectorSource } from "./lib/pdfsource.js?v=20261204b";
import { createOcrPool } from "./lib/ocr.js?v=20261203e";
import { loadDict, dictFreq } from "./lib/dict.js?v=20261126e";
import { reconcilePage, buildBookVocab, makeScorer, correctWord, needsRescan, applyRescan, finalConfidence, markFragments, shouldJoin, repairOcrSpacing } from "./lib/reconcile.js?v=20261203e";
import { analyze } from "./lib/layout.js?v=20261204b";
import { buildEpub, buildFixedEpub } from "./lib/epub.js?v=20261203g";
import { renderPiccoPage } from "./lib/picco.js?v=20261203i";
import { createJpegSource } from "./lib/original-jpeg.js?v=20261203c";
import { normalizeText, hasMojibake, fixMojibake, typography, escapeXml } from "./lib/turkish.js?v=20261126e";
import { assessReadingLayer, hasBrokenGlyph, keepsSourceText, repairBrokenGlyphs, useRecognizedPage } from "./lib/reading-source.js?v=20261204b";
import { createDevicePreview, openReadingPreview } from "./lib/device-preview.js?v=20261203h";

const $ = (id) => document.getElementById(id);
const state = { file: null, pdf: null, pages: null, scannedCovers: null, covers: null, sections: null, fixedResult: null };
const metadataFields = ["m-title", "m-author", "m-translator", "m-publisher"].map($);
const pageLayout = $("page-layout");
const previewPageInput = $("fixed-preview-page");
const previewPageStatus = $("fixed-preview-status");
const devicePreview = createDevicePreview($("device-dialog"));
const downloadDialog = $("download-dialog");
const downloadLink = $("download-link");
let fileRequest = 0;
let converting = false;
let unreadablePages = [];
let downloadRevision = 0;

function clearDownload() {
  downloadRevision++;
  if (!downloadLink.hasAttribute("href")) return;
  URL.revokeObjectURL(downloadLink.href);
  downloadLink.removeAttribute("href");
  downloadLink.hidden = true;
}

function clearFixedResult() {
  if (!state.fixedResult) return;
  URL.revokeObjectURL(state.fixedResult.previewUrl);
  $("fixed-image").removeAttribute("src");
  $("fixed-preview").hidden = true;
  $("step-review").classList.add("hidden");
  state.fixedResult = null;
}

function updateFixedPreviewControls(fixed, page) {
  previewPageInput.value = page;
  previewPageInput.max = fixed.assets.length;
  $("fixed-preview-prev").disabled = page <= 1;
  $("fixed-preview-next").disabled = page >= fixed.assets.length;
}

async function fixedPageBlob(fixed, page) {
  fixed.previewZip ??= window.JSZip.loadAsync(fixed.blob).catch(error => {
    fixed.previewZip = null;
    throw error;
  });
  const zip = await fixed.previewZip;
  const { href, type } = fixed.assets[page - 1];
  const bytes = await zip.file("OEBPS/" + href).async("uint8array");
  return new Blob([bytes], { type });
}

async function setFixedPreviewPage(value) {
  const fixed = state.fixedResult;
  if (!fixed) return;
  const page = Number.isInteger(value)
    ? Math.max(1, Math.min(value, fixed.assets.length))
    : fixed.previewPage;
  const request = ++fixed.previewRequest;
  updateFixedPreviewControls(fixed, page);
  if (page === fixed.previewPage) {
    previewPageStatus.textContent = `/ ${fixed.assets.length}`;
    return;
  }

  previewPageStatus.textContent = "Açılıyor…";
  const stillCurrent = () => state.fixedResult === fixed && request === fixed.previewRequest;
  try {
    const blob = await fixedPageBlob(fixed, page);
    if (!stillCurrent()) return;

    const url = URL.createObjectURL(blob);
    const image = $("fixed-image");
    image.src = url;
    image.alt = `EPUB sayfası ${page}`;
    URL.revokeObjectURL(fixed.previewUrl);
    fixed.previewUrl = url;
    fixed.previewPage = page;
    previewPageStatus.textContent = `/ ${fixed.assets.length}`;
  } catch {
    if (!stillCurrent()) return;
    updateFixedPreviewControls(fixed, fixed.previewPage);
    previewPageStatus.textContent = "Sayfa açılamadı.";
  }
}

previewPageInput.addEventListener("change", () => setFixedPreviewPage(previewPageInput.valueAsNumber));
$("fixed-preview-prev").addEventListener("click", () => setFixedPreviewPage(previewPageInput.valueAsNumber - 1));
$("fixed-preview-next").addEventListener("click", () => setFixedPreviewPage(previewPageInput.valueAsNumber + 1));

function syncLayout() {
  const fixed = pageLayout.value !== "reading";
  $("reading-options").hidden = fixed;
  const hint = $("fixed-layout-hint");
  hint.hidden = !fixed;
  hint.textContent = pageLayout.value === "picco"
    ? "Picco’nun 480 × 800 ekranına sığdırır. Kapakları gri tonlara çevirip kontrastı artırır, siyah-beyaz yazıları koyulaştırır."
    : "Özgün sayfa oranlarını korur. Uygun metin sayfaları yakınlaştırınca da keskin kalır.";
  $("reading-progress-hint").hidden = fixed;
}

pageLayout.addEventListener("change", () => {
  clearDownload();
  clearFixedResult();
  $("step-review").classList.add("hidden");
  $("step-run").classList.add("hidden");
  syncLayout();
});
for (const field of metadataFields) field.addEventListener("input", () => {
  clearDownload();
  clearFixedResult();
});
syncLayout();

// ---------- Dosya seçimi
const drop = $("drop");
$("file").addEventListener("change", (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (file) pickFile(file);
});
["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
drop.addEventListener("drop", (e) => { const f = e.dataTransfer.files[0]; if (f) pickFile(f); });

function guessTitle(name) {
  return name.replace(/\.pdf$/i, "").replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
}

async function pickFile(file, scannedCovers = null) {
  if (converting) return;
  const request = ++fileRequest;
  const previous = state.pdf;
  devicePreview.close();
  clearDownload();
  clearFixedResult();
  Object.assign(state, { file: null, pdf: null, pages: null, scannedCovers: null, covers: null, sections: null });
  for (const id of ["step-opts", "step-run", "step-review"]) $(id).classList.add("hidden");
  $("preview").replaceChildren();
  for (const field of metadataFields) field.value = "";
  previous?.doc.destroy().catch(console.error);
  $("drop-text").textContent = `${file.name} açılıyor…`;
  $("file-status").textContent = "";
  try {
    if (!/pdf$/i.test(file.type) && !/\.pdf$/i.test(file.name)) throw new Error("Lütfen bir PDF dosyası seç.");
    if (!file.size) throw new Error("Bu PDF dosyası boş.");
    const pdf = await openPdf(await file.arrayBuffer());
    if (request !== fileRequest) {
      await pdf.doc.destroy();
      return;
    }
    state.pdf = pdf;
    state.file = file;
    state.scannedCovers = scannedCovers;
  } catch (e) {
    if (request !== fileRequest) return;
    $("drop-text").textContent = "Başka bir dosya seç veya buraya sürükle";
    $("file-status").textContent = file.size && (/pdf$/i.test(file.type) || /\.pdf$/i.test(file.name))
      ? "PDF açılamadı. Dosya bozuk ya da şifreli olabilir."
      : e.message;
    return;
  }
  $("file-status").textContent = "";
  $("drop-text").textContent = `${file.name} (${(file.size / 1048576).toFixed(1)} MB)`;
  const info = state.pdf.info || {};
  const clean = (s) => (s ? normalizeText(String(s)).trim() : "");
  const title = clean(info.Title);
  $("m-title").value = title && !/^(untitled|about:blank|microsoft word|adsız)$|\.(docx?|pdf|indd|odt)$/i.test(title)
    ? title : guessTitle(file.name);
  $("m-author").value = clean(info.Author);
  $("pdf-info").textContent = `${state.pdf.numPages} sayfa bulundu.`;
  $("step-opts").classList.remove("hidden");
  $("step-opts").scrollIntoView({ behavior: "smooth", block: "start" });
}

// ---------- Dönüştürme
$("go").addEventListener("click", async () => {
  if (converting || !state.pdf) return;
  const fixed = pageLayout.value !== "reading";
  const fieldsToLock = fixed ? metadataFields : [];
  converting = $("file").disabled = $("go").disabled = pageLayout.disabled = true;
  $("preview-pdf-device").disabled = true;
  for (const field of fieldsToLock) field.disabled = true;
  clearDownload();
  clearFixedResult();
  $("step-run").classList.remove("hidden");
  $("step-review").classList.add("hidden");
  setStatus("Hazırlanıyor…", 0);
  $("step-run").scrollIntoView({ behavior: "smooth", block: "start" });
  try {
    await keepAwake(true);
    if (fixed) await convertFixed(pageLayout.value === "picco");
    else await convert();
  } catch (e) {
    console.error(e);
    setStatus("Bir hata oluştu: " + (e.message || e));
  } finally {
    if (activePool) { await activePool.terminate().catch(() => {}); activePool = null; }
    await keepAwake(false);
    converting = $("file").disabled = $("go").disabled = pageLayout.disabled = false;
    $("preview-pdf-device").disabled = false;
    for (const field of fieldsToLock) field.disabled = false;
  }
});
let activePool = null;

function setStatus(t, frac) {
  $("status").textContent = t;
  if (frac != null) $("bar-fill").style.width = `${Math.round(frac * 100)}%`;
}

let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && "wakeLock" in navigator) wakeLock = await navigator.wakeLock.request("screen");
    else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch (e) {}
}

function poolSize() {
  const cores = navigator.hardwareConcurrency || 2;
  const mem = navigator.deviceMemory || 4;
  const mobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
  let n = Math.max(1, Math.min(4, cores - 1));
  if (mobile || mem <= 2) return 1;
  if (mem <= 4) n = Math.min(n, 2);
  return n;
}

function showReview(fixed, unreadable = []) {
  unreadablePages = unreadable;
  updateReadingQuality();
  for (const id of ["next-low", "reading-review-hint", "source-actions", "preview"]) $(id).hidden = fixed;
  setStatus("Bitti.", 1);
  $("step-run").classList.add("hidden");
  $("step-review").classList.remove("hidden");
  $("step-review").scrollIntoView({ behavior: "smooth", block: "start" });
}

function updateReadingQuality() {
  let message = "";
  if (!state.fixedResult) {
    if (unreadablePages.length) {
      const numbers = unreadablePages.slice(0, 12).join(", ") + (unreadablePages.length > 12 ? "…" : "");
      message = `Güvenilir metin çıkarılamayan sayfalar: ${numbers}. Bu sayfaları da EPUB’a eklemek için Sayfa düzeni menüsünden PDF görünümünü koru seçeneğini kullan.`;
    } else if ([...$("preview").querySelectorAll(".sec:not(.removed)")].some(section =>
      hasBrokenGlyph(section.querySelector(".sec-title").value) || hasBrokenGlyph(section.querySelector(".sec-body").textContent)
    )) {
      message = "Bazı kaynak karakterler doğrulanamadı. EPUB’ı indirebilir veya Şüpheli kelime düğmesiyle bu kelimeleri kaynak sayfadan kontrol edebilirsin.";
    }
  }
  const warning = $("reading-quality-warning");
  warning.hidden = !message;
  if (warning.textContent !== message) warning.textContent = message;
}

function bookMetadata() {
  return {
    title: $("m-title").value.trim(),
    author: $("m-author").value.trim(),
    translator: $("m-translator").value.trim(),
    publisher: $("m-publisher").value.trim(),
    lang: "tr",
  };
}

function fixedCoverOptions() {
  const count = state.pdf.numPages;
  return {
    count,
    front: state.scannedCovers?.front === true,
    back: state.scannedCovers?.back === true,
    autoCover: !state.scannedCovers && count > 1,
  };
}

function isFixedCover(page, { front, back, autoCover, count }) {
  return (page === 1 && (front || autoCover)) || (page === count && back);
}

$("preview-pdf-device").addEventListener("click", () => {
  if (converting || !state.pdf) return;
  const { doc, numPages } = state.pdf;
  const picco = pageLayout.value === "picco";
  const covers = fixedCoverOptions();
  devicePreview.open(picco ? "Picco dönüşüm önizlemesi" : "Kaynak PDF önizlemesi", () => ({
    count: numPages,
    async read(index, device) {
      const page = await doc.getPage(index + 1);
      let canvas;
      try {
        if (picco) return (await renderPiccoPage(page, { cover: isFixedCover(index + 1, covers) })).image;
        const { width, height } = page.getViewport({ scale: 1 });
        const dpi = Math.min(device.width / width, device.height / height) * 72;
        ({ canvas } = await renderPage(page, { dpi, maxSide: device.height, intent: "display" }));
        return await new Promise((resolve, reject) => canvas.toBlob(blob => {
          if (blob) resolve(blob);
          else reject(Error("PDF sayfası açılamadı."));
        }));
      } finally {
        if (canvas) canvas.width = canvas.height = 0;
        page.cleanup();
      }
    },
  }));
});

$("preview-epub-device").addEventListener("click", () => {
  const fixed = state.fixedResult;
  devicePreview.open("EPUB önizlemesi", async () => fixed ? {
    count: fixed.assets.length,
    first: fixed.previewPage - 1,
    read: index => fixedPageBlob(fixed, index + 1),
  } : openReadingPreview(await buildEpub(bookMetadata(), reviewSections(), state.covers)));
});

async function convertFixed(picco) {
  const { doc, numPages } = state.pdf;
  $("preview").replaceChildren();
  state.pages = state.sections = state.covers = null;
  const meta = bookMetadata();
  const start = performance.now();
  const originalJpeg = picco ? null : createJpegSource(state.file);
  const vectorSource = picco ? null : createVectorSource(state.file);
  const covers = fixedCoverOptions();
  let firstImage;
  const assets = [];
  async function* pages() {
    for (let n = 1; n <= numPages; n++) {
      setStatus(`Sayfa ${n}/${numPages} hazırlanıyor…`, (n - 1) / numPages * 0.9);
      const page = await doc.getPage(n);
      let rendered;
      try {
        rendered = picco
          ? await renderPiccoPage(page, { cover: isFixedCover(n, covers) })
          : await renderFixedPage(page, originalJpeg, vectorSource);
      } catch {
        throw Error(`PDF’nin ${n}. sayfası görsele dönüştürülemedi.`);
      } finally {
        page.cleanup();
      }
      if (n === 1) firstImage = rendered.image;
      yield rendered;
    }
    setStatus("EPUB hazırlanıyor…", 0.92);
  }
  let blob;
  try {
    blob = await buildFixedEpub(meta, pages(), {
      ...covers,
      onPageAsset: asset => assets.push(asset),
    });
  } finally {
    await vectorSource?.close().catch(() => {});
  }
  const previewUrl = URL.createObjectURL(firstImage);
  const fixed = { blob, meta, previewUrl, picco, assets, previewPage: 1, previewRequest: 0, previewZip: null };
  state.fixedResult = fixed;
  $("fixed-image").src = previewUrl;
  $("fixed-image").alt = "EPUB sayfası 1";
  updateFixedPreviewControls(fixed, 1);
  previewPageStatus.textContent = `/ ${assets.length}`;
  $("fixed-preview").classList.toggle("picco-preview", picco);
  $("fixed-preview").hidden = false;
  $("summary").textContent = `${numPages} sayfa ${fmtTime((performance.now() - start) / 1000)} içinde PDF düzeniyle hazırlandı.`;
  const format = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 2 });
  const size = bytes => bytes >= 1048576 ? `${format.format(bytes / 1048576)} MB` : `${format.format(bytes / 1024)} KB`;
  $("summary").textContent += ` ${picco ? "Picco 480 × 800 · " : ""}PDF ${size(state.file.size)} · EPUB ${size(blob.size)}`;
  showReview(true);
}

async function convert() {
  const t0 = performance.now();
  const { doc, numPages } = state.pdf;
  const mode = $("o-mode").value;            // "best" | "fast"
  const dpi = parseInt($("o-dpi").value, 10);
  const coverFirst = state.scannedCovers?.front === true;
  const backCoverLast = state.scannedCovers?.back === true;
  const firstPage = coverFirst ? 2 : 1;
  const lastPage = backCoverLast ? numPages - 1 : numPages;
  if (firstPage > lastPage) throw Error("EPUB için Belge Tarayıcı’da en az bir iç sayfa ekle.");
  const dictPromise = loadDict(new URL("lang/tr-words.txt.gz", location.href).href)
    .catch(error => console.warn("Türkçe sözlük yüklenemedi", error));
  const dictionaryScore = makeScorer(new Map());

  // 1) PDF'in kendi metnini incele
  const pages = [];
  let repairedPages = 0;
  for (let i = 1; i <= numPages; i++) {
    if (i < firstPage || i > lastPage) {
      pages.push({n:i, layer:{lines:[],width:0,height:0}});
      continue;
    }
    setStatus(`PDF inceleniyor: sayfa ${i}/${numPages}`, (i / numPages) * 0.05);
    const page = await doc.getPage(i);
    try {
      const content = await inspectReadingPage(page).catch(() => ({ imageCoverage: 0, hasVisibleContent: true }));
      const layer = await textLayerLines(page).catch(() => {
        const {width,height} = page.getViewport({scale:1});
        return {lines:[],width,height};
      });
      await dictPromise;
      const raw = layer.lines.map(l => l.text).join("\n");
      const errors = hasMojibake(raw);
      let repaired = false;
      if (errors) {
        for (const { words } of layer.lines) for (const word of words) {
          const corrected = fixMojibake(word.t);
          if (corrected !== word.t && (errors >= 2 || dictionaryScore(corrected) >= 16)) {
            word.t = corrected;
            repaired = true;
          }
        }
      }
      if (repaired) repairedPages++;
      for (const line of layer.lines) {
        line.text = line.words.map(w => w.t).join(" ");
        repairOcrSpacing(line, dictionaryScore, { textLayer: true });
      }
      const layerInfo = assessReadingLayer(layer.lines, content.imageCoverage, dictFreq);
      if (layerInfo.trusted) {
        for (const line of layer.lines) for (const word of line.words) word.agree = !hasBrokenGlyph(word.t);
      }
      pages.push({ n:i, layer, layerInfo, content });
    } finally {
      page.cleanup();
    }
  }
  const work = pages.slice(firstPage - 1,lastPage);
  const scanPages = work.filter(p => p.content.hasVisibleContent && !p.layerInfo.trusted);
  const repairPages = work.filter(p => p.layerInfo.trusted && p.layerInfo.repairable);
  const useOcr = scanPages.length > 0;

  // 2) Kapak
  const covers = {};
  async function loadCover(n,label) {
    setStatus(label+" hazırlanıyor…",0.05);
    const page = await doc.getPage(n);
    try {
      const image = await renderCover(page);
      if (!image) throw Error();
      return image;
    } catch {
      throw Error(label+" görsele dönüştürülemedi.");
    } finally { page.cleanup(); }
  }
  if (coverFirst) covers.front = await loadCover(1,"Ön kapak");
  // Dosyadan açılan kitaplarda ilk sayfa eskisi gibi kapak görselidir; metni de işlenir.
  if (!state.scannedCovers && numPages > 1) {
    covers.front = await loadCover(1,"Ön kapak").catch(() => null);
  }
  if (backCoverLast) covers.back = await loadCover(numPages,"Arka kapak");
  state.covers = covers;

  const stats = { fromLayer: 0, corrected: 0, rescannedLines: 0, rescanFixes: 0, glyphFixes: 0, acceptedRereads: 0 };
  let pool = null;
  if (useOcr || repairPages.length) {
    const size = Math.min(poolSize(), scanPages.length + repairPages.length);
    pool = activePool = await createOcrPool(size, (t) => setStatus(t, 0.06), { quality: mode });
  }

  // 3) OCR
  if (useOcr) {
    let done = 0;
    const tStart = performance.now();
    const queue = [...scanPages];
    const total = queue.length;
    async function runner() {
      while (queue.length) {
        const item = queue.shift();
        const page = await doc.getPage(item.n);
        let canvas;
        try {
          const raster = await renderPage(page, { dpi, maxSide: dpi >= 400 ? 3400 : 2700 });
          canvas = raster.canvas;
          const lines = await pool.recognize(canvas);
          for (const line of lines) {
            for (const word of line.words) word.t = normalizeText(word.t);
            line.text = line.words.map(w => w.t).join(" ");
            repairOcrSpacing(line, dictionaryScore);
          }
          if (useRecognizedPage(lines, item.layerInfo, dictFreq)) {
            item.ocr = { lines, width:canvas.width, height:canvas.height, pxPerPt:raster.scale };
          }
        } finally {
          if (canvas) canvas.width = canvas.height = 0;
          page.cleanup();
        }
        done++;
        const el = (performance.now() - tStart) / 1000;
        setStatus(`1. tarama (Türkçe OCR): sayfa ${done}/${total} · kalan yaklaşık ${fmtTime((el / done) * (total - done))}`, 0.07 + (done / total) * 0.6);
      }
    }
    const completed = await Promise.allSettled(Array.from({ length: Math.min(pool.size, scanPages.length) }, runner));
    const failure = completed.find(result => result.status === "rejected");
    if (failure) throw failure.reason;
  }

  if (repairPages.length) {
    let done = 0;
    for (const p of repairPages) {
      setStatus(`Kaynak karakterler denetleniyor: ${++done}/${repairPages.length}`, .68 + (done / repairPages.length) * .045);
      const page = await doc.getPage(p.n);
      let raster;
      try {
        raster = await renderPage(page, { dpi: Math.max(380, dpi), maxSide: 3200 });
        for (const line of p.layer.lines) {
          if (!line.words.some(w => hasBrokenGlyph(w.t))) continue;
          const words = await rescanLine(pool, raster.canvas, raster.scale, line);
          for (const word of words) word.t = normalizeText(word.t);
          const read = { words, text: "" };
          repairOcrSpacing(read, dictionaryScore);
          stats.glyphFixes += repairBrokenGlyphs(line.words, read.words, dictFreq);
          line.text = line.words.map(w => w.t).join(" ");
        }
        const pending = p.layer.lines.filter(line => line.words.some(word => hasBrokenGlyph(word.t)));
        if (pending.length) {
          // Full-page recognition supplies neighboring words when a tight
          // line crop missed the edges or treated two letters as one glyph.
          const recognized = await pool.recognize(raster.canvas).catch(() => []);
          for (const line of recognized) {
            for (const word of line.words) word.t = normalizeText(word.t);
            repairOcrSpacing(line, dictionaryScore);
          }
          for (const line of pending) {
            const { scale } = raster;
            const center = (line.y0 + line.y1) * scale / 2;
            const near = recognized.filter(other =>
              Math.abs((other.y0 + other.y1) / 2 - center) < line.h * scale * 1.35
              && other.x1 > line.x0 * scale && other.x0 < line.x1 * scale
            );
            stats.glyphFixes += repairBrokenGlyphs(line.words, near.flatMap(other => other.words), dictFreq);
          }
          if (pending.some(line => line.words.some(word => hasBrokenGlyph(word.t)))
              && useRecognizedPage(recognized, p.layerInfo, dictFreq)
              && keepsSourceText(p.layer.lines, recognized)) {
            p.ocr = { lines: recognized, width: raster.canvas.width, height: raster.canvas.height, pxPerPt: raster.scale };
            stats.acceptedRereads++;
          }
        }
      } finally {
        if (raster) raster.canvas.width = raster.canvas.height = 0;
        page.cleanup();
      }
    }
  }

  const chosen = p => p.ocr || (p.layerInfo?.plausible ? p.layer : { ...p.layer, lines: [] });
  const structPages = () => pages.map(chosen);

  // 4) İki kaynağı karşılaştır
  let score = makeScorer(buildBookVocab(structPages()));
  if (scanPages.some(p => p.ocr && p.layerInfo.useful)) {
    setStatus("OCR ile PDF metni kelime kelime karşılaştırılıyor…", 0.68);
    for (const p of work) {
      if (!p.ocr || !p.layerInfo.useful) continue;
      stats.fromLayer += reconcilePage(p.ocr.lines, p.layerInfo.text, { score, layerTrusted:false });
      await tick();
    }
    score = makeScorer(buildBookVocab(structPages()));
  }

  markFragments(structPages());

  // 6) Şüpheli satırları yüksek çözünürlükte yeniden tara
  if (useOcr && mode === "best") {
    const targets = [];
    for (const p of work) {
      if (!p.ocr) continue;
      const ls = p.ocr.lines.filter((l) => l.words.some((w) => needsRescan(w, score)));
      if (ls.length) targets.push({ p, ls });
    }
    const totalLines = Math.min(800, targets.reduce((n, t) => n + t.ls.length, 0));
    let doneLines = 0;
    const tStart = performance.now();
    let budget = totalLines;
    for (const { p, ls: all } of targets) {
      if (budget <= 0) break;
      const ls = all.slice(0, budget);
      budget -= ls.length;
      const page = await doc.getPage(p.n);
      const hiDpi = Math.min(dpi * 1.7, 520);
      let raster;
      try {
        raster = await renderPage(page, { dpi: hiDpi, maxSide: 4400 });
        const factor = raster.scale / p.ocr.pxPerPt;
        // Yalnızca aynı anda okunabilecek kadar tuval oluştur; uzun
        // sayfalarda mobil tarayıcı belleğini gereksizce tüketme.
        for (let offset = 0; offset < ls.length; offset += pool.size) {
          await Promise.all(ls.slice(offset, offset + pool.size).map(async line => {
            const words = await rescanLine(pool, raster.canvas, factor, line);
            if (words?.length) {
              for (const word of words) word.t = normalizeText(word.t);
              const rescanned = { words, text: "" };
              repairOcrSpacing(rescanned, dictionaryScore);
              stats.rescanFixes += applyRescan(line, rescanned.words, score);
              stats.rescanFixes += repairOcrSpacing(line, dictionaryScore);
            }
            doneLines++;
            stats.rescannedLines++;
            const el = (performance.now() - tStart) / 1000;
            setStatus(`2. tarama (şüpheli satırlar): ${doneLines}/${totalLines} · kalan yaklaşık ${fmtTime((el / doneLines) * (totalLines - doneLines))}`, 0.74 + (doneLines / totalLines) * 0.22);
          }));
        }
      } finally {
        if (raster) raster.canvas.width = raster.canvas.height = 0;
        page.cleanup();
      }
    }
  }
  if (pool) { await pool.terminate(); activePool = null; }

  for (const p of structPages()) for (const l of p.lines) l.text = l.words.map((w) => w.t).join(" ");

  if (!work.some(p => chosen(p).lines.length)) {
    throw Error("Güvenilir metin bulunamadı. Sayfaları görsel olarak aktarmak için PDF görünümünü koru seçeneğini kullan.");
  }

  // 8) Yapıyı çıkar
  setStatus("Bölümler ve paragraflar düzenleniyor…", 0.97);
  state.pages = pages.slice(0,lastPage).map(p => {
    if (!p.ocr) {
      const layer = chosen(p);
      return { ...layer, unreadable: p.content?.hasVisibleContent && !layer.lines.length };
    }
    const { lines,width,height,pxPerPt } = p.ocr;
    const size = key => key / pxPerPt;
    return {width:size(width),height:size(height),lines:lines.map(l => ({
      ...l, x0:size(l.x0), x1:size(l.x1), y0:size(l.y0), y1:size(l.y1), h:size(l.h),
    }))};
  });
  const { sections } = analyze(state.pages, { coverFirst, score });
  if (!sections.some(s => s.paras.some(p => p.words.length) || s.notes.length)) throw Error("EPUB oluşturmak için okunabilir metin bulunamadı.");

  // 7) Birleştirilmiş tam kelimeleri sözlük ve kitabın kendi kelimeleriyle düzelt
  setStatus("Türkçe sözlükle kelimeler kontrol ediliyor…", 0.98);
  score = makeScorer(buildBookVocab(state.pages));
  const finalWords = [];
  for (const s of sections) {
    for (const p of s.paras) finalWords.push(...p.words);
    for (const n of s.notes) for (const line of n.lines) finalWords.push(...line);
  }
  // konuşma dili "bi’" (bir): OCR'ın "b”", "b?", "bi”" diye okuduğu biçimler
  for (const s of sections) for (const p of s.paras) p.words.forEach((w, i) => {
    const next = p.words[i + 1];
    const m = w.t.match(/^([“"‘']?)([bB])(i?)[”?"'’]$/);
    if (!w.agree && m && next && /^[a-zçğıöşü]/.test(next.t) && (m[3] || w.c < 90)) { w.t = `${m[1]}${m[2]}i’`; w.c = Math.max(w.c, 85); }
  });
  let k = 0;
  for (const w of finalWords) {
    if (/[-‐¬]$/.test(w.t)) continue;
    if (correctWord(w, score)) stats.corrected++;
    finalConfidence(w, score);
    if (++k % 3000 === 0) await tick();
  }
  state.sections = sections;
  state.score = score;
  renderPreview(sections);

  const secs = (performance.now() - t0) / 1000;
  const chapters = sections.filter((s) => s.kind === "chapter").length;
  const paras = sections.reduce((n, s) => n + s.paras.length, 0);
  const parts = [`${numPages} sayfa ${fmtTime(secs)} içinde işlendi`];
  if (covers.front || covers.back) {
    const labels = [covers.front && "ön kapak",covers.back && "arka kapak"].filter(Boolean);
    parts.push(labels.join(" ve ") + " renkli görsel olarak eklendi");
  }
  const layerPages = work.filter(p => p.layerInfo.plausible && !p.ocr).length;
  if (layerPages) parts.push(`${layerPages} sayfada PDF metni korundu`);
  if (useOcr) parts.push(`${scanPages.length} sayfa Türkçe OCR ile incelendi`);
  if (stats.acceptedRereads) parts.push(`${stats.acceptedRereads} hasarlı sayfa kaynakla eşleşen OCR’dan alındı`);
  if (repairedPages) parts.push(`${repairedPages} sayfada Türkçe kodlama düzeltildi`);
  const blankPages = work.filter(p => !p.content.hasVisibleContent && !chosen(p).lines.length).length;
  if (blankPages) parts.push(`${blankPages} boş sayfa`);
  const missing = work.filter(p => p.content.hasVisibleContent && !chosen(p).lines.length
    && !(p.n === 1 && covers.front && p.content.imageCoverage >= .8)).map(p => p.n);
  if (stats.glyphFixes) parts.push(`${stats.glyphFixes} kaynak karakter OCR ile doğrulandı`);
  const unresolvedWords = finalWords.filter(w => hasBrokenGlyph(w.t)).length;
  if (unresolvedWords) parts.push(`${unresolvedWords} kelimede kaynak karakteri doğrulanamadı`);
  if (stats.corrected + stats.rescanFixes) parts.push(`${stats.corrected + stats.rescanFixes} kelime düzeltildi`);
  if (stats.rescannedLines) parts.push(`${stats.rescannedLines} satır yeniden tarandı`);
  parts.push(`${chapters} bölüm, ${paras} paragraf`);
  $("summary").textContent = parts.join(" · ") + ".";
  showReview(false, missing);
}

async function rescanLine(pool, canvas, factor, line) {
  const pad = line.h * 0.35;
  const x = Math.max(0, (line.x0 - pad) * factor);
  const y = Math.max(0, (line.y0 - pad) * factor);
  const width = Math.min(canvas.width - x, (line.x1 - line.x0 + pad * 2) * factor);
  const height = Math.min(canvas.height - y, (line.y1 - line.y0 + pad * 2) * factor);
  if (width < 8 || height < 8) return [];
  const crop = document.createElement("canvas");
  crop.width = Math.round(width);
  crop.height = Math.round(height);
  try {
    const ctx = crop.getContext("2d");
    ctx.drawImage(canvas, x, y, width, height, 0, 0, crop.width, crop.height);
    return await pool.recognizeLine(crop);
  } catch (error) {
    console.warn("Satır yeniden okunamadı", error);
    return [];
  } finally {
    crop.width = crop.height = 0;
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0));

function fmtTime(s) {
  s = Math.round(s);
  if (s < 60) return `${s} sn`;
  return `${Math.floor(s / 60)} dk ${s % 60} sn`;
}

// ---------- Önizleme (düzenlenebilir)
const LOW = 72;

function wordsToHtml(words, noteLabels = new Map()) {
  // \u0001/\u0002: şüpheli kelime sınırı, \u0003n\u0003: dipnot işareti
  const parts = words.map((w) => {
    let t = w.t;
    if (w.ref) {
      const pos = Math.min(w.refPos ?? t.length, t.length);
      t = t.slice(0, pos) + `\u0003${w.ref}\u0003` + t.slice(pos);
    }
    return w.c < LOW && !w.fixed ? `\u0001${w.p || 0}\u0001${t}\u0002` : t;
  });
  let s = typography(parts.join(" "));
  s = escapeXml(s);
  s = s.replace(/\u0001(\d+)\u0001/g,'<mark data-page="$1">').replace(/\u0002/g,"</mark>");
  s = s.replace(/\u0003(\d+)\u0003/g,(_,id) => `<sup class="ref" contenteditable="false" data-ref="${id}">${escapeXml(noteLabels.get(Number(id)) || "*")}</sup>`);
  return s;
}

function noteText(n) {
  const words = [];
  for (const line of n.lines) {
    line.forEach((w, j) => {
      const prev = words[words.length - 1];
      if (j === 0 && prev && /[A-Za-zçğıöşüÇĞİÖŞÜ]-$/.test(prev.t) && /^[a-zçğıöşü]/.test(w.t)) prev.t = prev.t.slice(0,-1) + w.t;
      else if (j === 0 && prev && !(prev.agree && w.agree) && state.score && shouldJoin(prev.t,w.t,state.score)) prev.t = prev.t + w.t;
      else words.push({ ...w, p:n.page });
    });
  }
  return words;
}

function renderPreview(sections) {
  const root = $("preview");
  root.innerHTML = "";
  sections.forEach(s => {
    const sec = document.createElement("div");
    sec.className = "sec";
    sec.dataset.kind = s.kind;
    const head = document.createElement("div");
    head.className = "sec-head";
    const inp = document.createElement("input");
    inp.type = "text";
    inp.value = s.title;
    inp.className = "sec-title";
    const del = document.createElement("button");
    del.textContent = "Sil";
    del.title = "Bu bölümü EPUB'a ekleme";
    del.addEventListener("click", () => {
      sec.classList.toggle("removed");
      del.textContent = sec.classList.contains("removed") ? "Geri al" : "Sil";
      clearDownload();
      updateLowCount();
    });
    head.append(inp, del);
    const badge = document.createElement("span");
    badge.className = "badge";
    badge.textContent = s.kind === "front" ? "ön sayfalar" : s.kind === "back" ? "arka kapak" : `${s.paras.length} paragraf`;
    head.append(badge);
    const body = document.createElement("div");
    body.className = "sec-body";
    const noteLabels = new Map(s.notes.map(n => [n.id,n.mark]));
    for (const p of s.paras) {
      if (!p.words.length) continue;
      const el = document.createElement("p");
      if (p.cls) el.className = p.cls;
      el.contentEditable = "true";
      el.spellcheck = false;
      el.lang = "tr";
      el.innerHTML = wordsToHtml(p.words,noteLabels);
      body.append(el);
    }
    if (s.notes.length) {
      const nb = document.createElement("div");
      nb.className = "notes";
      s.notes.forEach((n) => {
        const el = document.createElement("p");
        el.contentEditable = "true";
        el.dataset.note = n.id;
        el.dataset.noteLabel = n.mark || "*";
        el.innerHTML = `<sup class="ref" contenteditable="false">${escapeXml(n.mark || "*")}</sup> ` + wordsToHtml(noteText(n));
        nb.append(el);
      });
      body.append(nb);
    }
    sec.append(head, body);
    root.append(sec);
  });
  updateLowCount();
}

let currentLow = null;
const reviewMarks = () => [...document.querySelectorAll("#preview .sec:not(.removed) mark")];

function selectReviewMark(mark) {
  currentLow?.classList.remove("current");
  currentLow = mark;
  currentLow?.classList.add("current");
  const page = Number(currentLow?.dataset.page);
  $("review-source").textContent = page ? `Kaynak PDF sayfası: ${page}` : "";
  $("show-source").hidden = !page;
}

function updateLowCount() {
  const marks = reviewMarks();
  $("low-count").textContent = marks.length;
  $("next-low").disabled = !marks.length;
  if (!marks.includes(currentLow)) selectReviewMark(null);
  if (!$("step-review").classList.contains("hidden")) updateReadingQuality();
}
$("next-low").addEventListener("click", () => {
  const all = reviewMarks();
  const damaged = all.filter(mark => hasBrokenGlyph(mark.textContent));
  const marks = damaged.length ? damaged : all;
  if (!marks.length) return;
  const next = marks[(marks.indexOf(currentLow) + 1) % marks.length];
  selectReviewMark(next);
  next.scrollIntoView({ behavior: "smooth", block: "center" });
});

const sourceDialog = $("source-dialog");
let sourceRequest = 0;
$("show-source").addEventListener("click",async () => {
  const doc = state.pdf?.doc, n = Number(currentLow?.dataset.page);
  if (!doc || !n || sourceDialog.open) return;
  const request = ++sourceRequest;
  const title = $("source-title");
  title.textContent = `PDF · Sayfa ${n}`;
  $("source-status").textContent = "Sayfa hazırlanıyor…";
  sourceDialog.showModal();
  let page, canvas;
  try {
    page = await doc.getPage(n);
    ({canvas} = await renderPage(page,{dpi:135,maxSide:1550}));
    if (request !== sourceRequest || !sourceDialog.open) return;
    canvas.setAttribute("role","img");
    canvas.setAttribute("aria-label",title.textContent);
    $("source-image").append(canvas);
    canvas = null;
    $("source-status").textContent = "";
  } catch {
    if (request === sourceRequest) $("source-status").textContent = "Kaynak sayfa gösterilemedi.";
  } finally {
    if (canvas) canvas.width = canvas.height = 0;
    page?.cleanup();
  }
});
$("close-source").addEventListener("click",() => sourceDialog.close());
sourceDialog.addEventListener("close",() => {
  sourceRequest++;
  const canvas = $("source-image").querySelector("canvas");
  if (canvas) canvas.width = canvas.height = 0;
  $("source-image").replaceChildren();
});
// Düzeltilen şüpheli kelimenin işaretini kaldır
$("preview").addEventListener("input", () => {
  clearDownload();
  const sel = window.getSelection();
  const node = sel && sel.anchorNode;
  const mark = node && (node.nodeType === 1 ? node : node.parentElement)?.closest("mark");
  if (mark && !hasBrokenGlyph(mark.textContent)) mark.replaceWith(...mark.childNodes);
  updateLowCount();
});

function readSegments(el) {
  const segs = [];
  function add(text) {
    const clean = normalizeText(text).replace(/\s+/g," ");
    const last = segs.at(-1);
    if (last && last.text != null) last.text = (last.text + clean).replace(/ {2,}/g," ");
    else segs.push({text:clean});
  }
  const walk = (node) => {
    for (const ch of node.childNodes) {
      if (ch.nodeType === 3) add(ch.nodeValue);
      else if (ch.nodeType === 1) {
        if (ch.matches("sup.ref")) {
          if (ch.dataset.ref) segs.push({ref:parseInt(ch.dataset.ref,10),label:ch.textContent});
        } else if (ch.tagName === "BR") add(" ");
        else {
          const block = ["DIV","P","LI"].includes(ch.tagName);
          if (block && segs.length) add(" ");
          walk(ch);
          if (block) add(" ");
        }
      }
    }
  };
  walk(el);
  for (const g of segs) if (g.text != null) g.text = g.text.replace(/ +([,.;:!?…])(?=\s|$)/g,"$1");
  return segs;
}

function reviewSections() {
  const sections = [];
  document.querySelectorAll("#preview .sec:not(.removed)").forEach((sec) => {
    const title = sec.querySelector(".sec-title").value.trim() || "Bölüm";
    const paras = [...sec.querySelectorAll(".sec-body > p")].map((p) => ({ cls: p.className || "", segs: readSegments(p) }));
    const notes = [...sec.querySelectorAll(".notes p")].map((p) => {
      const segs = readSegments(p).filter((g) => g.text != null);
      return {id:parseInt(p.dataset.note,10), label:p.dataset.noteLabel, text:segs.map(g => g.text).join("").trim()};
    });
    sections.push({ title, kind: sec.dataset.kind, paras, notes });
  });
  return sections;
}

$("download").addEventListener("click", () => {
  if (downloadLink.hasAttribute("href")) downloadLink.click();
  else if (!state.fixedResult && unreadablePages.length) downloadDialog.showModal();
  else downloadEpub();
});

$("confirm-download").addEventListener("click", () => {
  downloadDialog.close();
  downloadEpub();
});

async function downloadEpub() {
  const btn = $("download");
  const revision = downloadRevision;
  btn.disabled = true;
  btn.textContent = "Hazırlanıyor…";
  try {
    const fixed = state.fixedResult;
    const meta = fixed?.meta ?? bookMetadata();
    const blob = fixed?.blob ?? await buildEpub(meta, reviewSections(), state.covers);
    if (revision !== downloadRevision) return;
    const suffix = fixed?.picco ? "-picco.epub" : fixed ? "-sabit-duzen.epub" : ".epub";
    downloadLink.download = asciiName(meta.title || "kitap") + suffix;
    downloadLink.href = URL.createObjectURL(blob);
    downloadLink.hidden = false;
    downloadLink.click();
  } catch (e) {
    console.error(e);
    alert("EPUB oluşturulamadı: " + (e.message || e));
  } finally {
    btn.disabled = false;
    btn.textContent = "EPUB'ı indir";
  }
}

function asciiName(s) {
  const map = { ı: "i", İ: "I", ş: "s", Ş: "S", ğ: "g", Ğ: "G", ç: "c", Ç: "C", ö: "o", Ö: "O", ü: "u", Ü: "U", â: "a", î: "i", û: "u" };
  return s.replace(/[ıİşŞğĞçÇöÖüÜâîû]/g, (c) => map[c]).normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "_").slice(0, 80) || "kitap";
}

$("restart").addEventListener("click", () => location.reload());

// Belge Tarayıcı'dan "EPUB'a çevir" ile gelen kitap (aynı adres, ortak depo)
(async () => {
  const params = new URLSearchParams(location.search);
  if (params.get("kaynak") !== "belge") return;
  const key = params.get("aktarim") || "son";
  if (params.has("aktarim") && !/^[0-9a-f-]{36}$/i.test(key)) {
    $("file-status").textContent = "PDF aktarım adresi geçersiz. Belge Tarayıcı’dan yeniden gönder.";
    return;
  }
  const request = fileRequest;
  let db;
  try {
    db = await new Promise((res, rej) => {
      const r = indexedDB.open("paylasim", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("dosyalar");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const item = await new Promise((res, rej) => {
      const t = db.transaction("dosyalar", "readwrite");
      const s = t.objectStore("dosyalar");
      const g = s.get(key);
      g.onsuccess = () => { if (g.result) s.delete(key); };
      t.oncomplete = () => res(g.result);
      t.onabort = () => rej(t.error);
    });
    params.delete("kaynak");
    params.delete("aktarim");
    const query = params.toString();
    history.replaceState(null, "", location.pathname + (query ? "?" + query : "") + location.hash);
    if (request !== fileRequest) return;
    const data = item?.bytes || item?.blob;
    if (!data) throw new Error("Aktarılmış PDF bulunamadı.");
    await pickFile(new File([data], item.name || "kitap.pdf", { type: "application/pdf" }), item.covers ?? {});
  } catch {
    if (request === fileRequest) $("file-status").textContent = "Aktarılan PDF açılamadı. Belge Tarayıcı’dan yeniden gönder veya bir PDF seç.";
  } finally { db?.close(); }
})();
