const hasPdfName = file => /\.pdf$/i.test(file.name);
const hasPdfType = file => /^(?:application\/(?:x-)?pdf|com\.adobe\.pdf|web application\/pdf)(?:\s*;|$)/i.test(file.type);

export function clipboardFiles(data) {
  if (!data) return [];
  // Safari ve Chromium dosyayı bu iki listeden biriyle verebilir.
  const fromItems = Array.from(data.items ?? [], item => item.kind === "file" ? item.getAsFile() : null);
  return [...new Set([...Array.from(data.files ?? []), ...fromItems.filter(Boolean)])];
}

function asPdf(file) {
  if (hasPdfName(file)) return file;
  const name = file.name.trim() || "Panodan PDF";
  return new File([file], name + ".pdf", { type: "application/pdf", lastModified: file.lastModified });
}

export async function pickClipboardPdf(files) {
  const identified = files.find(file => file.size && (hasPdfType(file) || hasPdfName(file)));
  if (identified) return asPdf(identified);

  for (const file of files) {
    if (!file.size) continue;
    try {
      const header = new TextDecoder().decode(await file.slice(0, 1024).arrayBuffer());
      if (header.includes("%PDF-")) return asPdf(file);
    } catch {
      // Okunamayan dosya varsa sıradaki pano öğesini dene.
    }
  }
  return null;
}
