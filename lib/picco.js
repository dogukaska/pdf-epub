import { encodeIndexedPng, encodePagePng } from "./indexed-png.js?v=20261203d";

const width = 480;
const height = 800;
// Beyaza yakın kâğıt tonunu açık tut, yazının ara tonlarını koyulaştır.
const inkLevels = Uint8Array.from({ length: 256 }, (_, value) =>
  17 * Math.round(15 * (Math.min(value, 248) / 248) ** 1.3));
// Koyu gövdeyi belirginleştirirken yazı kenarındaki açık tonları sabit tut.
const inkCore = [0, 0, 0, 17, 51, 68, 102, 119, 136, 153, 170, 187, 204, 221, 238, 255];

export function fitPicco(viewport) {
  const scale = Math.min(width / viewport.width, height / viewport.height);
  return {
    scale,
    left: Math.round((width - viewport.width * scale) / 2),
    top: Math.round((height - viewport.height * scale) / 2),
  };
}

export function strengthenPiccoInk(data) {
  // Renkli sayfalarda çizimden gelen renkleri koru. Önce bütün sayfayı denetle.
  let paperPixels = 0;
  for (let i = 0; i < data.length; i += 4) {
    const red = data[i], green = data[i + 1], blue = data[i + 2];
    if (data[i + 3] !== 255 || Math.max(red, green, blue) - Math.min(red, green, blue) > 4) return false;
    if (Math.min(red, green, blue) >= 230) paperPixels++;
  }
  const mostlyPaper = paperPixels >= data.length / 4 * 0.72;
  for (let i = 0; i < data.length; i += 4) {
    const gray = inkLevels[Math.round((data[i] + data[i + 1] + data[i + 2]) / 3)];
    data[i] = data[i + 1] = data[i + 2] = mostlyPaper ? inkCore[gray / 17] : gray;
  }
  return true;
}

export function strengthenPiccoCover({ data, width, height }, { left = 0, top = 0, right = width, bottom = height } = {}) {
  const histogram = new Uint32Array(256);
  const grayAt = i => Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) histogram[grayAt((y * width + x) * 4)]++;
  }
  const percentile = fraction => {
    const target = (right - left) * (bottom - top) * fraction;
    let seen = 0;
    for (let gray = 0; gray < histogram.length; gray++) {
      seen += histogram[gray];
      if (seen >= target) return gray;
    }
  };
  // Kontrastı artırırken geçişleri ve uç tonlardaki ayrıntıyı koru.
  const shadow = Math.min(155, percentile(0.025));
  const light = Math.max(shadow + 96, percentile(0.975));
  const tones = Uint8Array.from({ length: 256 }, (_, gray) => {
    const adjusted = Math.max(0, Math.min(1, (gray - shadow) / (light - shadow)));
    return Math.round(0.3 * gray + 0.7 * 255 * adjusted ** 1.12);
  });
  for (let i = 0; i < data.length; i += 4) data[i] = data[i + 1] = data[i + 2] = tones[grayAt(i)];
}

export async function renderPiccoPage(page, { cover = false } = {}) {
  const { scale, left, top } = fitPicco(page.getViewport({ scale: 1 }));
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  try {
    const ctx = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
    await page.render({
      canvasContext: ctx, viewport, intent: "display", background: "#ffffff",
      transform: [1, 0, 0, 1, left, top],
    }).promise;
    if (cover) {
      const pixels = ctx.getImageData(0, 0, width, height);
      strengthenPiccoCover(pixels, {
        left, top,
        right: Math.min(width, left + Math.ceil(viewport.width)),
        bottom: Math.min(height, top + Math.ceil(viewport.height)),
      });
      ctx.putImageData(pixels, 0, 0);
    } else {
      const pixels = ctx.getImageData(0, 0, width, height);
      if (strengthenPiccoInk(pixels.data)) {
        const png = await encodeIndexedPng(pixels).catch(() => null);
        if (png) return { width, height, image: png };
        ctx.putImageData(pixels, 0, 0);
      }
    }
    return { width, height, image: await encodePagePng(canvas) };
  } finally {
    canvas.width = canvas.height = 0;
  }
}
