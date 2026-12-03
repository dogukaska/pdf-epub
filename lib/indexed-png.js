const signature = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value;
});

function chunk(type, payload) {
  const bytes = new Uint8Array(payload.length + 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, payload.length);
  for (let i = 0; i < type.length; i++) bytes[i + 4] = type.charCodeAt(i);
  bytes.set(payload, 8);
  let crc = 0xffffffff;
  for (let i = 4; i < bytes.length - 4; i++) crc = crcTable[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  view.setUint32(bytes.length - 4, crc ^ 0xffffffff);
  return bytes;
}

function scanlines(pixels, width, height, depth) {
  const stride = Math.ceil(width * depth / 8);
  const filtered = new Uint8Array((stride + 1) * height);
  // PNG dizinleri her satırda yeniden bayt sınırına hizalanır.
  for (let y = 0; y < height; y++) {
    const offset = y * (stride + 1) + 1;
    if (depth === 8) {
      filtered.set(pixels.subarray(y * width, (y + 1) * width), offset);
    } else {
      for (let x = 0; x < width; x++) {
        const bit = x * depth;
        filtered[offset + (bit >>> 3)] |= pixels[y * width + x] << (8 - depth - (bit % 8));
      }
    }
  }
  return filtered;
}

export async function encodeIndexedPng({ data, width, height }) {
  if (typeof CompressionStream === "undefined") return null;
  const colors = new Map();
  const palette = [];
  const pixels = new Uint8Array(width * height);
  let lastColor = -1;
  let index = 0;
  for (let p = 0, i = 0; p < pixels.length; p++, i += 4) {
    const red = data[i], green = data[i + 1], blue = data[i + 2];
    if (data[i + 3] !== 255) return null;
    const color = (red << 16) | (green << 8) | blue;
    if (color !== lastColor) {
      index = colors.get(color);
      if (index === undefined) {
        index = colors.size;
        if (index === 256) return null;
        colors.set(color, index);
        palette.push(red, green, blue);
      }
      lastColor = color;
    }
    pixels[p] = index;
  }
  const depth = colors.size <= 2 ? 1 : colors.size <= 4 ? 2 : colors.size <= 16 ? 4 : 8;
  return packPng(scanlines(pixels, width, height, depth), width, height, depth, Uint8Array.from(palette));
}

export async function encodeBlackWhitePng(data, width, height) {
  if (typeof CompressionStream === "undefined") return null;
  const stride = Math.ceil(width / 8);
  if (data.length !== stride * height) return null;
  const rows = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    rows.set(data.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  return packPng(rows, width, height, 1, Uint8Array.of(0, 0, 0, 255, 255, 255));
}

async function packPng(rows, width, height, depth, palette) {
  const stream = new Blob([rows]).stream().pipeThrough(new CompressionStream("deflate"));
  const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = depth;
  header[9] = 3;
  return new Blob([
    signature, chunk("IHDR", header), chunk("PLTE", palette),
    chunk("IDAT", compressed), chunk("IEND", new Uint8Array()),
  ], { type: "image/png" });
}

export async function encodePagePng(canvas) {
  const png = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
  if (!png) throw Error("Sayfa görseli oluşturulamadı.");
  if (typeof CompressionStream === "undefined") return png;
  try {
    const pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
    const indexed = await encodeIndexedPng(pixels);
    return indexed && indexed.size < png.size ? indexed : png;
  } catch {
    return png;
  }
}
