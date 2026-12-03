const devices = [
  { name: "BOOX Picco", inches: "3,97", width: 480, height: 800, ppi: 235 },
  { name: "Kobo Clara BW", inches: "6", width: 1072, height: 1448, ppi: 300 },
  { name: "Kindle Paperwhite (2024)", inches: "7", width: 1264, height: 1680, ppi: 300 },
  { name: "Kobo Libra Colour", inches: "7", width: 1264, height: 1680, ppi: 300, color: true },
  { name: "PocketBook InkPad 4", inches: "7,8", width: 1404, height: 1872, ppi: 300 },
  { name: "BOOX Go 10.3", inches: "10,3", width: 1860, height: 2480, ppi: 300 },
];

const PAGED_CSS = `
  html, body { width:100%; height:100%; margin:0; overflow:hidden; }
  body { position:relative; color:#191919; background:#fff; font:16px/1.45 Georgia, "Times New Roman", serif; }
  body::after { content:""; position:absolute; top:0; left:var(--reader-end, 0); width:1px; height:1px; }
  #reader-pages {
    box-sizing:border-box; width:100vw; height:100vh; padding:16px;
    column-width:calc(100vw - 32px); column-gap:32px; column-fill:auto;
  }
  #reader-pages img { display:block; margin:auto; max-width:100%; max-height:calc(100vh - 32px); }
`;

export async function openReadingPreview(blob) {
  const zip = await window.JSZip.loadAsync(blob);
  const read = (path, type = "text") => zip.file("OEBPS/" + path).async(type);
  const [opf, css] = await Promise.all([read("content.opf"), read("style.css")]);
  const parse = xml => new DOMParser().parseFromString(xml, "application/xml");
  const packageDoc = parse(opf);
  const manifest = new Map([...packageDoc.querySelectorAll("manifest item")].map(item =>
    [item.getAttribute("id"), item.getAttribute("href")]));
  const pages = [...packageDoc.querySelectorAll("spine itemref")].map(item => manifest.get(item.getAttribute("idref")));
  return {
    count: pages.length,
    first: Math.max(0, pages.findIndex(href => href.startsWith("bolum"))),
    reading: true,
    async read(index) {
      const doc = parse(await read(pages[index]));
      const body = doc.querySelector("body");
      for (const img of body.querySelectorAll("img[src]")) {
        const data = await read(img.getAttribute("src"), "base64");
        img.setAttribute("src", "data:image/png;base64," + data);
      }
      return `<!doctype html><html lang="tr"><head><meta charset="UTF-8">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
        <style>${css}\n${PAGED_CSS}</style></head>
        <body><main id="reader-pages" class="${body.getAttribute("class") || ""}">${body.innerHTML}</main></body></html>`;
    },
  };
}

export function createDevicePreview(dialog) {
  const get = id => dialog.querySelector("#" + id);
  const select = get("preview-device");
  const screen = get("device-screen");
  const number = get("device-page");
  const status = get("device-status");
  const prev = get("device-prev");
  const next = get("device-next");
  select.replaceChildren(...devices.map((device, index) => new Option(device.name, index)));

  let source, section, column, columns, frame, imageUrl, viewportWidth;
  let request = 0;
  let busy = false;
  const profile = () => devices[select.selectedIndex];
  const scaleFrame = () => {
    if (frame) frame.style.transform = `scale(${screen.clientWidth / viewportWidth})`;
  };
  const observer = new ResizeObserver(scaleFrame);

  function setDevice() {
    const { inches, width, height, ppi, color } = profile();
    viewportWidth = Math.round(width * 96 / ppi);
    screen.style.setProperty("--reader-width", viewportWidth + "px");
    screen.style.setProperty("--reader-ratio", width / height);
    screen.classList.toggle("monochrome", !color);
    get("device-specs").textContent = `${inches}″ · ${width} × ${height}`;
  }

  function clearScreen() {
    frame = null;
    screen.replaceChildren();
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    imageUrl = null;
  }

  function updatePager(message) {
    const reading = source?.reading;
    prev.disabled = busy || !source || (section === 0 && column === 0);
    next.disabled = busy || !source || (section === source.count - 1 && column === columns - 1);
    get("device-page-label").hidden = !source || reading;
    number.disabled = busy;
    if (source && !reading) {
      number.max = source.count;
      number.value = section + 1;
    }
    status.textContent = message ?? (reading
      ? `Bölüm ${section + 1}/${source.count} · Sayfa ${column + 1}/${columns}`
      : `/ ${source.count}`);
  }

  function goToColumn(value) {
    column = value;
    frame.contentDocument.body.scrollLeft = column * viewportWidth;
    updatePager();
  }

  async function show(index, position = 0) {
    const current = ++request;
    section = index;
    column = 0;
    columns = 1;
    busy = true;
    clearScreen();
    updatePager("Açılıyor…");
    const device = profile();

    const failed = () => {
      if (request !== current) return;
      clearScreen();
      busy = false;
      updatePager("Sayfa açılamadı.");
    };

    try {
      const content = await source.read(index, device);
      if (request !== current) return;
      if (source.reading) {
        frame = document.createElement("iframe");
        frame.title = "EPUB sayfa içeriği";
        frame.setAttribute("sandbox", "allow-same-origin");
        frame.style.width = viewportWidth + "px";
        frame.style.height = Math.round(viewportWidth * device.height / device.width) + "px";
        frame.onload = () => {
          if (request !== current) return;
          const reader = frame.contentDocument?.body;
          if (!reader?.querySelector("#reader-pages")) return failed();
          columns = Math.max(1, Math.ceil(reader.scrollWidth / viewportWidth));
          reader.style.setProperty("--reader-end", columns * viewportWidth - 1 + "px");
          busy = false;
          goToColumn(Math.min(columns - 1, Math.floor(position * columns)));
          reader.addEventListener("scroll", () => {
            if (request !== current) return;
            column = Math.min(columns - 1, Math.round(reader.scrollLeft / viewportWidth));
            updatePager();
          });
        };
        frame.srcdoc = content;
        screen.append(frame);
        scaleFrame();
      } else {
        imageUrl = URL.createObjectURL(content);
        const image = new Image();
        image.alt = `Sayfa ${index + 1}`;
        image.src = imageUrl;
        await image.decode();
        if (request !== current) return;
        screen.append(image);
        busy = false;
        updatePager();
      }
    } catch {
      failed();
    }
  }

  function turn(direction) {
    const target = column + direction;
    if (frame && target >= 0 && target < columns) goToColumn(target);
    else show(section + direction, direction < 0 ? 1 : 0);
  }

  function reset() {
    request++;
    source = null;
    observer.disconnect();
    clearScreen();
  }

  get("close-device").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => {
    if (!dialog.open) reset();
  });
  select.addEventListener("change", () => {
    setDevice();
    if (source) show(section, column / columns);
  });
  prev.addEventListener("click", () => turn(-1));
  next.addEventListener("click", () => turn(1));
  number.addEventListener("change", () => {
    const value = number.valueAsNumber;
    if (Number.isInteger(value)) show(Math.max(0, Math.min(source.count - 1, value - 1)));
    else updatePager();
  });

  return {
    close() {
      if (dialog.open) dialog.close();
      reset();
    },
    async open(title, load) {
      reset();
      const current = request;
      get("device-title").textContent = title;
      setDevice();
      busy = true;
      updatePager("Açılıyor…");
      dialog.showModal();
      observer.observe(screen);
      try {
        const book = await load();
        if (!dialog.open || request !== current) return;
        source = book;
        await show(book.first ?? 0);
      } catch (error) {
        if (dialog.open && request === current) updatePager(error.message || "Önizleme açılamadı.");
      }
    },
  };
}
