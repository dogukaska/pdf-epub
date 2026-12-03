// PDF.js'in çizim yollarını kullanır. Yalnızca eksiksiz aktarılabilen metin sayfalarını kabul eder.
const identity = [1, 0, 0, 1, 0, 0];
const glyphPath = /^[MmLlHhVvCcSsQqTtAaZzEe0-9+.,\s-]*$/u;
const round = value => String(Number(value.toFixed(6)));
const matrix = values => "matrix(" + values.map(round).join(" ") + ")";

export function textOperators(OPS) {
  return new Set([
    OPS.dependency, OPS.save, OPS.restore, OPS.transform,
    OPS.beginText, OPS.endText, OPS.setFont, OPS.setTextMatrix, OPS.moveText,
    OPS.setLeadingMoveText, OPS.nextLine, OPS.setLeading, OPS.setHScale,
    OPS.setCharSpacing, OPS.setWordSpacing, OPS.setTextRise, OPS.setTextRenderingMode,
    OPS.setFillRGBColor, OPS.setStrokeRGBColor, OPS.showText, OPS.setLineWidth,
  ]);
}

export function buildVectorText(page, viewport, operatorList, { OPS, Util }) {
  const definitions = new Map();
  const paths = [];
  const stack = [];
  let state = {
    ctm: identity, textMatrix: identity, x: 0, y: 0, lineX: 0, lineY: 0,
    size: 0, font: null, horizontal: 1, rise: 0, leading: 0,
    charSpacing: 0, wordSpacing: 0, fill: "#000000",
  };
  const resetText = value => {
    state.textMatrix = value;
    state.x = state.y = state.lineX = state.lineY = 0;
  };
  const moveText = (x, y) => {
    state.x = state.lineX += x;
    state.y = state.lineY += y;
  };

  function drawText(glyphs) {
    const { font, size } = state;
    if (!font) return false;
    if (size === 0) return true;
    const placements = [];
    const advance = font.fontMatrix?.[0] ?? 0.001;
    let position = 0;
    for (const glyph of glyphs) {
      if (typeof glyph === "number") {
        position -= glyph * size / 1000;
        continue;
      }
      if (glyph.accent) return false;
      const spacing = state.charSpacing + (glyph.isSpace ? state.wordSpacing : 0);
      const step = glyph.width * size * advance + spacing;
      if (!glyph.isInFont) {
        if (!/^\s$/u.test(glyph.unicode)) return false;
        position += step;
        continue;
      }
      const key = font.loadedName + "_path_" + glyph.fontChar;
      let outline = definitions.get(key);
      if (!outline) {
        if (!page.commonObjs.has(key)) return false;
        const path = page.commonObjs.get(key);
        if (typeof path !== "string" || !glyphPath.test(path)) return false;
        outline = { id: "g" + definitions.size, path };
        definitions.set(key, outline);
      }
      if (outline.path) {
        placements.push(`<use xlink:href="#${outline.id}" x="${round(position / size)}"/>`);
      }
      position += step;
    }
    if (placements.length) {
      const text = [size * state.horizontal, 0, 0, size, state.x, state.y + state.rise];
      const transform = Util.transform(state.ctm, Util.transform(state.textMatrix, text));
      // İnce koyu harflerin küçük ekranlarda yeniden örneklenirken solmasını azalt.
      const stroke = /^#([0-3][\da-f])\1\1$/i.test(state.fill)
        ? ` stroke="${state.fill}" stroke-width="0.03" stroke-linejoin="round"`
        : "";
      paths.push(`<g fill="${state.fill}"${stroke} transform="${matrix(transform)}">${placements.join("")}</g>`);
    }
    state.x += position * state.horizontal;
    return true;
  }

  const { fnArray, argsArray } = operatorList;
  for (let i = 0; i < fnArray.length; i++) {
    const args = argsArray[i];
    switch (fnArray[i]) {
      case OPS.save: stack.push({ ...state }); break;
      case OPS.restore:
        if (!stack.length) return null;
        state = stack.pop();
        break;
      case OPS.transform: state.ctm = Util.transform(state.ctm, args); break;
      case OPS.beginText: resetText(identity); break;
      case OPS.setTextMatrix: resetText(args); break;
      case OPS.moveText: moveText(...args); break;
      case OPS.setLeadingMoveText: state.leading = args[1]; moveText(...args); break;
      case OPS.nextLine: moveText(0, state.leading); break;
      case OPS.setLeading: state.leading = -args[0]; break;
      case OPS.setHScale: state.horizontal = args[0] / 100; break;
      case OPS.setCharSpacing: state.charSpacing = args[0]; break;
      case OPS.setWordSpacing: state.wordSpacing = args[0]; break;
      case OPS.setTextRise: state.rise = args[0]; break;
      case OPS.setTextRenderingMode:
        if (args[0] !== 0) return null;
        break;
      case OPS.setFont: {
        const [id, size] = args;
        if (size < 0 || !page.commonObjs.has(id)) return null;
        const font = page.commonObjs.get(id);
        if (font.vertical || font.isType3Font || font.missingFile || font.remeasure || font.isInvalidPDFjsFont) return null;
        state.font = font;
        state.size = size;
        break;
      }
      case OPS.setFillRGBColor: state.fill = Util.makeHexColor(...args); break;
      case OPS.showText:
        if (!drawText(args[0])) return null;
        break;
      case OPS.dependency:
      case OPS.endText:
      case OPS.setStrokeRGBColor:
      case OPS.setLineWidth:
        break;
      default:
        return null;
    }
  }
  if (!paths.length) return null;
  const defs = Array.from(definitions.values(), ({ id, path }) => path ? `<path id="${id}" d="${path}"/>` : "").join("");
  const dimensions = `${round(viewport.width)} ${round(viewport.height)}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${dimensions}" width="${Math.round(viewport.width)}" height="${Math.round(viewport.height)}" preserveAspectRatio="none"><rect width="100%" height="100%" fill="white"/><defs>${defs}</defs><g transform="${matrix(viewport.transform)}">${paths.join("")}</g></svg>`;
  return new Blob([svg], { type: "image/svg+xml" });
}
