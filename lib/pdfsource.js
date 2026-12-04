// PDF okuma: metin katmanı, görsel algılama, sayfa görüntüsü
import * as pdfjsLib from "../vendor/pdfjs/pdf.min.mjs";
import { normalizeText } from "./turkish.js?v=20261126e";
import { encodeBlackWhitePng, encodeIndexedPng, encodePagePng } from "./indexed-png.js?v=20261203d";
import { buildVectorText, textOperators } from "./vector-text.js?v=20261203f";

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL("../vendor/pdfjs/pdf.worker.min.mjs", import.meta.url).href;

export async function openPdf(arrayBuffer, { disableFontFace = false } = {}) {
  const doc = await pdfjsLib.getDocument({
    data: arrayBuffer,
    cMapUrl: new URL("../vendor/pdfjs/cmaps/", import.meta.url).href,
    cMapPacked: true,
    standardFontDataUrl: new URL("../vendor/pdfjs/standard_fonts/", import.meta.url).href,
    isEvalSupported: false,
    disableFontFace,
  }).promise;
  let info = {};
  try { info = (await doc.getMetadata()).info || {}; } catch (e) {}
  return { doc, numPages: doc.numPages, info };
}

const O = pdfjsLib.OPS;
const sizedImageOps = new Set([
  O.paintImageXObject, O.paintInlineImageXObject, O.paintImageXObjectRepeat, O.paintImageMaskXObject,
]);
const otherPaintOps = new Set([
  O.stroke, O.closeStroke, O.fill, O.eoFill, O.fillStroke, O.eoFillStroke,
  O.closeFillStroke, O.closeEOFillStroke, O.shadingFill, O.paintXObject,
  O.paintImageMaskXObjectGroup, O.paintInlineImageXObjectGroup,
  O.paintImageMaskXObjectRepeat, O.paintSolidColorImageMask,
]);
const textPaintOps = new Set([O.showText, O.showSpacedText, O.nextLineShowText, O.nextLineSetSpacingShowText]);

// Boş sayfaları, metni ve taranmış sayfaları aynı operatör listesinden ayır.
export async function inspectReadingPage(page) {
  const ops = await page.getOperatorList();
  const vp = page.getViewport({ scale: 1 });
  const pageArea = vp.width * vp.height;
  let ctm = [1, 0, 0, 1, 0, 0];
  let textMode = 0;
  const stack = [];
  let imageCoverage = 0, hasVisibleContent = false;
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i];
    const args = ops.argsArray[i];
    if (fn === O.save || fn === O.paintFormXObjectBegin) {
      stack.push({ ctm, textMode });
      if (fn === O.paintFormXObjectBegin && args?.[0]) ctm = pdfjsLib.Util.transform(ctm, args[0]);
    } else if (fn === O.restore || fn === O.paintFormXObjectEnd) {
      ({ ctm, textMode } = stack.pop() ?? { ctm: [1, 0, 0, 1, 0, 0], textMode: 0 });
    } else if (fn === O.transform) {
      ctm = pdfjsLib.Util.transform(ctm, args);
    } else if (fn === O.setTextRenderingMode) {
      textMode = args[0];
    } else if (sizedImageOps.has(fn)) {
      hasVisibleContent = true;
      const w = Math.hypot(ctm[0], ctm[1]);
      const h = Math.hypot(ctm[2], ctm[3]);
      if (pageArea > 0) imageCoverage = Math.max(imageCoverage, (w * h) / pageArea);
    } else if (otherPaintOps.has(fn)) {
      hasVisibleContent = true;
    } else if (textPaintOps.has(fn) && (textMode & 3) !== 3) {
      const glyphs = args?.at(-1);
      hasVisibleContent ||= Array.isArray(glyphs) && glyphs.some(glyph =>
        typeof glyph === "object" && glyph !== null && !glyph.isSpace && /\S/u.test(glyph.unicode || glyph.fontChar || "□"));
    }
  }
  return { imageCoverage: Math.min(1, imageCoverage), hasVisibleContent };
}

export async function pageImageCoverage(page) {
  return (await inspectReadingPage(page)).imageCoverage;
}

// Metin katmanını satırlara dönüştürür (görünüm koordinatlarında, y aşağı doğru)
export async function textLayerLines(page) {
  const vp = page.getViewport({ scale: 1 });
  const tc = await page.getTextContent({ disableNormalization: true });
  const items = [];
  let previous = null;
  let spaceAfter = null;
  for (const it of tc.items) {
    if (!("str" in it)) continue;
    const str = normalizeText(it.str, true);
    const m = pdfjsLib.Util.transform(vp.transform, it.transform);
    const fh = Math.hypot(m[2], m[3]) || Math.abs(it.height) || 10;
    const x = m[4], yBase = m[5];
    if (!str.trim()) {
      if (str && previous && Math.abs(previous.yBase - yBase) < previous.h * 0.25) spaceAfter = previous;
      if (it.hasEOL) previous = spaceAfter = null;
      continue;
    }
    const item = {
      str, x, x1: x + (it.width || 0) * (vp.scale || 1), yBase, h: fh,
      advance: Math.hypot(m[0], m[1]) || fh, font: it.fontName, spaceAfter,
      letters: str.match(/[\p{L}\p{N}]/gu)?.length || 0,
    };
    items.push(item);
    previous = it.hasEOL ? null : item;
    spaceAfter = null;
  }
  // satırlara grupla
  items.sort((a, b) => a.yBase - b.yBase || a.x - b.x);
  const textSizes = items.filter(item => item.letters > 1).map(item => item.h).sort((a, b) => a - b);
  const usualHeight = textSizes[Math.floor(textSizes.length / 2)];
  const lines = [];
  for (const it of items) {
    let L, nearest = Infinity;
    for (const candidate of lines) {
      const distance = Math.abs(candidate.yBase - it.yBase);
      const limit = Math.min(Math.max(candidate.h, it.h), (usualHeight || candidate.h) * 1.25) * 0.45;
      if (distance < limit && distance < nearest) {
        nearest = distance; L = candidate;
      }
    }
    if (!L) {
      L = { yBase: it.yBase, h: it.h, letters: it.letters, items: [] };
      lines.push(L);
    } else if (it.letters > L.letters) {
      // Bir iri baş harf ya da kenardaki bozuk glif gövde satırının ölçüsünü değiştirmesin.
      L.yBase = it.yBase; L.h = it.h; L.letters = it.letters;
    }
    L.items.push(it);
  }
  lines.sort((a, b) => a.yBase - b.yBase);
  const out = [];
  const rows = [];
  for (const L of lines) {
    L.items.sort((a, b) => a.x - b.x);
    const groups = [[]];
    for (const item of L.items) {
      const current = groups.at(-1);
      if (current.length && item.x - current.at(-1).x1 > Math.max(L.h * 3, vp.width * .045)) groups.push([]);
      groups.at(-1).push(item);
    }
    rows.push(groups.map(group => lineFromItems({ ...L, items: group })).filter(Boolean));
  }
  const paired = rows.map((row, index) => ({row,index})).filter(({row}) => row.length === 2 &&
    row[0].x1 - row[0].x0 >= vp.width * .13 && row[1].x1 - row[1].x0 >= vp.width * .13);
  if (paired.length >= 3) {
    const rightStarts = paired.map(({row}) => row[1].x0).sort((a,b) => a-b);
    const rightStart = rightStarts[Math.floor(rightStarts.length / 2)];
    const stable = paired.filter(({row}) => Math.abs(row[1].x0 - rightStart) < vp.width * .045);
    if (stable.length >= 3) {
      const leftEnd = Math.max(...stable.map(({row}) => row[0].x1));
      const divider = (leftEnd + rightStart) / 2;
      const begin = stable[0].index;
      let end = stable.at(-1).index;
      const fits = line => line.x1 <= divider || line.x0 >= divider;
      while (end+1 < rows.length && rows[end+1].length &&
        rows[end+1].every(fits) && rows[end+1][0].y0 - rows[end][0].y1 < rows[end][0].h * 1.5) end++;
      out.push(...rows.slice(0,begin).flat());
      const left = [], right = [];
      const flush = () => { out.push(...left.splice(0), ...right.splice(0)); };
      for (const line of rows.slice(begin,end+1).flat()) {
        if (!fits(line)) { flush(); out.push(line); continue; }
        line.column = line.x0 >= divider ? 2 : 1;
        (line.column === 2 ? right : left).push(line);
      }
      flush();
      out.push(...rows.slice(end+1).flat());
      return {lines:out,width:vp.width,height:vp.height};
    }
  }
  return {lines:lines.map(lineFromItems).filter(Boolean),width:vp.width,height:vp.height};
}

function gapInEm(left, right) {
  return (right.x - left.x1) / Math.min(left.advance, right.advance);
}

function trackingLimit(items) {
  const spaces = [];
  for (let i = 1; i < items.length; i++) {
    const left = items[i - 1], right = items[i];
    if (right.spaceAfter !== left) continue;
    const gap = gapInEm(left, right);
    if (gap > 0.12 && gap < 0.8) spaces.push(gap);
  }
  if (!spaces.length) return 0.16;
  spaces.sort((a, b) => a - b);
  return Math.min(0.22, Math.max(0.12, spaces[Math.floor(spaces.length / 4)] * 0.72));
}

const LETTER_END = /\p{L}$/u;
const LETTER_START = /^\p{L}/u;
const LETTER_FRAGMENT = /^\p{L}$/u;
const STANDALONE_LETTER = /^[aAoOI]$/u;

function spaceBetween(left, right, limit) {
  if (/\s$/.test(left.str) || /^\s/.test(right.str)) return false;
  if (right.spaceAfter === left) return true;
  if (/\u00AD$/.test(left.str) || /^\u00AD/.test(right.str)) return false;
  const gap = gapInEm(left, right);
  if (gap <= 0.12) return false;
  // Yalnızca aynı yazı tipinde tek harfe ayrılmış gliflerde daha geniş aralığa izin ver.
  const trackedLetter = left.font === right.font
    && Math.abs(left.h - right.h) < Math.min(left.h, right.h) * 0.12
    && LETTER_END.test(left.str) && LETTER_START.test(right.str)
    && !STANDALONE_LETTER.test(left.str) && !STANDALONE_LETTER.test(right.str)
    && (LETTER_FRAGMENT.test(left.str) || LETTER_FRAGMENT.test(right.str));
  return !trackedLetter || gap > limit;
}

function lineFromItems(L) {
    let text = "";
    let prev = null;
    const limit = trackingLimit(L.items);
    for (const it of L.items) {
      if (prev && spaceBetween(prev, it, limit)) text += " ";
      text += it.str;
      prev = it;
    }
    text = text.replace(/\s+/g, " ").trim();
    // satır sonundaki yumuşak tire = heceleme tiresi; diğerleri atılır
    const softEnd = /\u00AD\s*$/.test(text);
    text = text.replace(/\u00AD\s*$/, "-").replace(/\u00AD/g, "");
    text = text.replace(/[¬]\s*$/, "-");
    if (!text) return null;
    const words = text.split(" ").map((t) => ({ t, c: 100 }));
    if (softEnd) words.at(-1).softHyphen = true;
    return {
      text,
      words,
      x0: L.items[0].x,
      x1: Math.max(...L.items.map((i) => i.x1)),
      y0: L.yBase - L.h * 0.8,
      y1: L.yBase + L.h * 0.2,
      h: L.h,
    };
}

// Sayfayı OCR için tuvale çizer
export async function renderPage(page, { dpi = 300, maxSide = 2600, intent = "print" } = {}) {
  let scale = dpi / 72;
  const vp1 = page.getViewport({ scale: 1 });
  const longest = Math.max(vp1.width, vp1.height) * scale;
  if (longest > maxSide) scale *= maxSide / longest;
  const vp = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(vp.width);
  canvas.height = Math.round(vp.height);
  const ctx = canvas.getContext("2d", { willReadFrequently: false });
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp, intent }).promise;
  return { canvas, scale };
}

function fullPageImage(page, { fnArray, argsArray }) {
  if (page.rotate !== 0) return null;
  const [left, bottom, right, top] = page.view;
  const box = [right - left, 0, 0, top - bottom, left, bottom];
  const { OPS, Util } = pdfjsLib;
  const stack = [];
  let matrix = [1, 0, 0, 1, 0, 0];
  let image;
  for (let i = 0; i < fnArray.length; i++) {
    switch (fnArray[i]) {
      case OPS.save: stack.push(matrix); break;
      case OPS.restore: matrix = stack.pop() || matrix; break;
      case OPS.transform: matrix = Util.transform(matrix, argsArray[i]); break;
      case OPS.dependency: break;
      case OPS.paintImageXObject:
        if (image || matrix.some((value, j) => Math.abs(value - box[j]) > 0.01)) return null;
        image = argsArray[i];
        break;
      default: return null;
    }
  }
  return image;
}

async function nativeBlackWhite(page, id, width, height) {
  if (typeof CompressionStream === "undefined") return null;
  const cache = id.startsWith("g_") ? page.commonObjs : page.objs;
  if (!cache.has(id)) return null;
  const decoded = cache.get(id);
  if (!decoded || decoded.width !== width || decoded.height !== height) return null;
  if (decoded.kind === pdfjsLib.ImageKind.GRAYSCALE_1BPP && decoded.data) {
    return encodeBlackWhitePng(decoded.data, width, height);
  }
  if (!decoded.bitmap || width * height > 16_000_000) return null;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  try {
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(decoded.bitmap, 0, 0);
    const pixels = ctx.getImageData(0, 0, width, height);
    const { data } = pixels;
    for (let p = 0; p < data.length; p += 4) {
      const gray = data[p];
      if ((gray !== 0 && gray !== 255) || gray !== data[p + 1] || gray !== data[p + 2] || data[p + 3] !== 255) return null;
    }
    return await encodeIndexedPng(pixels);
  } finally {
    canvas.width = canvas.height = 0;
  }
}

const supportedText = textOperators(pdfjsLib.OPS);

export function createVectorSource(file) {
  let source;
  return {
    async render(pageNumber, viewport) {
      source ??= file.arrayBuffer().then(bytes => openPdf(bytes, { disableFontFace: true }));
      const { doc } = await source;
      const page = await doc.getPage(pageNumber);
      try {
        const ops = await page.getOperatorList({ intent: "display" });
        return buildVectorText(page, viewport, ops, pdfjsLib);
      } finally {
        page.cleanup();
      }
    },
    async close() {
      const opened = await source?.catch(() => null);
      if (opened) await opened.doc.destroy();
    },
  };
}

export async function renderFixedPage(page, originalJpeg, vectorSource) {
  // PDF puanlarını EPUB görünümündeki CSS piksellerine çevir. Görseli ayrı çözünürlükte çiz.
  const viewport = page.getViewport({ scale: 96 / 72 });
  const width = Math.round(viewport.width);
  const height = Math.round(viewport.height);
  const ops = await page.getOperatorList({ intent: "display" }).catch(() => null);
  if (ops && vectorSource && ops.fnArray.includes(pdfjsLib.OPS.showText) &&
      ops.fnArray.every(op => supportedText.has(op))) {
    const image = await vectorSource.render(page.pageNumber, viewport).catch(() => null);
    if (image) return { width, height, image };
  }
  const fullImage = ops && fullPageImage(page, ops);
  if (fullImage) {
    const [id, imageWidth, imageHeight] = fullImage;
    const jpeg = await originalJpeg?.(page.pageNumber, imageWidth, imageHeight);
    const image = jpeg ?? await nativeBlackWhite(page, id, imageWidth, imageHeight).catch(() => null);
    if (image) return { width, height, image };
  }
  const { canvas } = await renderPage(page, { dpi: 240, maxSide: 2600, intent: "display" });
  try {
    return { width, height, image: await encodePagePng(canvas) };
  } finally {
    canvas.width = canvas.height = 0;
  }
}

export async function renderCover(page, maxSide = 1600) {
  const { canvas } = await renderPage(page, { dpi: 200, maxSide });
  const blob = await new Promise((r) => canvas.toBlob(r, "image/png"));
  canvas.width = canvas.height = 0;
  return blob;
}
