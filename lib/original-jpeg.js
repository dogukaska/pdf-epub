let library;
const jfif = Uint8Array.of(74, 70, 73, 70, 0);

function loadPdfLib() {
  library ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = new URL("../vendor/pdf-lib.min.js?v=1.17.1", import.meta.url).href;
    script.onload = () => window.PDFLib ? resolve(window.PDFLib) : reject(Error("PDF kitaplığı açılamadı."));
    script.onerror = () => reject(Error("PDF kitaplığı yüklenemedi."));
    document.head.append(script);
  }).catch(() => null);
  return library;
}

function matchesJpeg(bytes, width, height, components) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
  let offset = 2;
  let hasFrame = false;
  let hasJfif = false;
  while (offset + 3 < bytes.length && bytes[offset] === 0xff) {
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === 0xda) return hasFrame && (components === 1 || hasJfif);
    // EXIF geçişleri ve renk profilleri PDF ve görüntü okuyucusu arasında farklı yorumlanabilir.
    if (marker === 0xe1 || marker === 0xe2 || marker === 0xed || marker === 0xee) return false;
    const length = bytes[offset] * 256 + bytes[offset + 1];
    if (length < 2 || offset + length > bytes.length) return false;
    if (marker === 0xe0 && length >= 16 && jfif.every((byte, index) => byte === bytes[offset + 2 + index])) hasJfif = true;
    if ([0xc0, 0xc1, 0xc2].includes(marker)) {
      if (length < 8 || bytes[offset + 2] !== 8 || bytes[offset + 7] !== components ||
          (bytes[offset + 3] * 256 + bytes[offset + 4]) !== height ||
          (bytes[offset + 5] * 256 + bytes[offset + 6]) !== width) return false;
      hasFrame = true;
    }
    offset += length;
  }
  return false;
}

function jpegWithProfile(bytes, profile) {
  if (!profile) return new Blob([bytes], { type: "image/jpeg" });
  const label = new TextEncoder().encode("ICC_PROFILE\0");
  const payloadSize = 65_519;
  const count = Math.ceil(profile.length / payloadSize);
  // JFIF başlığı JPEG başlangıcının hemen ardından kalmalı.
  const offset = bytes[2] === 0xff && bytes[3] === 0xe0 ? 4 + bytes[4] * 256 + bytes[5] : 2;
  const parts = [bytes.subarray(0, offset)];
  for (let i = 0; i < count; i++) {
    const payload = profile.subarray(i * payloadSize, (i + 1) * payloadSize);
    const marker = new Uint8Array(18);
    marker.set([0xff, 0xe2]);
    new DataView(marker.buffer).setUint16(2, payload.length + 16);
    marker.set(label, 4);
    marker[16] = i + 1;
    marker[17] = count;
    parts.push(marker, payload);
  }
  parts.push(bytes.subarray(offset));
  return new Blob(parts, { type: "image/jpeg" });
}

// Arşivde kullanılabilecek tek JPEG akışını PDF dosyasından yeniden kodlamadan okur.
export function createJpegSource(file) {
  let source;
  return async (pageNumber, width, height) => {
    const lib = await loadPdfLib();
    if (!lib) return null;
    const { PDFDocument, PDFDict, PDFName, PDFNumber, PDFRawStream, PDFArray, decodePDFRawStream } = lib;
    const key = name => PDFName.of(name);
    try {
      source ??= file.arrayBuffer().then(bytes => PDFDocument.load(bytes, { updateMetadata: false })).catch(() => null);
      const pdf = await source;
      if (!pdf) return null;
      const resources = pdf.getPage(pageNumber - 1).node.Resources();
      const objects = resources?.lookupMaybe(key("XObject"), PDFDict);
      const names = objects?.keys();
      if (names?.length !== 1) return null;
      const image = objects.lookup(names[0]);
      if (!(image instanceof PDFRawStream)) return null;
      const { dict } = image;
      const name = entry => dict.lookupMaybe(key(entry), PDFName)?.asString();
      const number = entry => dict.lookupMaybe(key(entry), PDFNumber)?.asNumber();
      const filter = dict.lookup(key("Filter"));
      const compression = filter instanceof PDFArray && filter.size() === 1 ? filter.lookup(0) : filter;
      if (!(compression instanceof PDFName) || compression.asString() !== "/DCTDecode" ||
          name("Subtype") !== "/Image" || number("Width") !== width || number("Height") !== height ||
          number("BitsPerComponent") !== 8 ||
          ["Mask", "SMask", "SMaskInData", "ImageMask", "Decode", "DecodeParms"].some(entry => dict.has(key(entry)))) return null;

      const colorSpace = dict.lookup(key("ColorSpace"));
      let components = 0;
      let profile;
      if (colorSpace instanceof PDFName) {
        const defaults = resources.lookupMaybe(key("ColorSpace"), PDFDict);
        const color = colorSpace.asString();
        if (color === "/DeviceRGB" && !defaults?.has(key("DefaultRGB"))) components = 3;
        if (color === "/DeviceGray" && !defaults?.has(key("DefaultGray"))) components = 1;
      } else if (colorSpace instanceof PDFArray && colorSpace.size() === 2 && colorSpace.lookup(0)?.toString() === "/ICCBased") {
        const stream = colorSpace.lookup(1);
        if (!(stream instanceof PDFRawStream) || stream.dict.has(key("Range"))) return null;
        components = stream.dict.lookupMaybe(key("N"), PDFNumber)?.asNumber();
        const color = components === 3 ? "RGB " : components === 1 ? "GRAY" : "";
        if (!color) return null;
        profile = decodePDFRawStream(stream).decode();
        const header = new TextDecoder().decode(profile.subarray(16, 20));
        const signature = new TextDecoder().decode(profile.subarray(36, 40));
        if (profile.length < 128 || profile.length > 65_519 * 255 || header !== color || signature !== "acsp") return null;
      }
      const bytes = image.getContents();
      return components && matchesJpeg(bytes, width, height, components) ? jpegWithProfile(bytes, profile) : null;
    } catch {
      return null;
    }
  };
}
