import { hasMojibake, textQuality, wordKey } from "./turkish.js?v=20261126e";

const unreadableCharacter = /[\p{Co}\uFFFD]/u;
const singleLetter = /^[a-zçğıöşüâîû]$/u;
const lettersIn = word => word.match(/\p{L}/gu)?.length || 0;
const knownNothing = () => 0;

export function hasBrokenGlyph(word) {
  return unreadableCharacter.test(word);
}

function readingEvidence(lines, knownWord) {
  const words = lines.flatMap(line => line.words);
  let letters = 0, longWords = 0, known = 0, singles = 0, damaged = 0, confidentLetters = 0;
  for (const { t, c } of words) {
    const length = lettersIn(t);
    letters += length;
    if (unreadableCharacter.test(t)) damaged++;
    if (length > 1 && (c == null || c >= 72)) confidentLetters += length;
    if (length >= 3) {
      longWords++;
      if (!unreadableCharacter.test(t) && knownWord(t) >= 16) known++;
    } else if (length === 1 && !/^(?:[oO]|\p{Lu}\.)$/u.test(t)) {
      singles++;
    }
  }
  // A dash between speakers and a stray punctuation mark are not bad words.
  const quality = textQuality(words.map(word => word.t).filter(word => /[\p{L}\p{N}\uFFFD]/u.test(word)));
  const knownShare = known / Math.max(1, longWords);
  const fewSingles = singles <= Math.max(1, words.length * .17);
  const strongLexicon = known >= 3 && knownShare >= .67 && quality >= .55;
  return { words, letters, quality, knownShare, strongLexicon, fewSingles, damaged, confidentLetters };
}

export function assessReadingLayer(lines, imageCoverage, knownWord = knownNothing) {
  const evidence = readingEvidence(lines, knownWord);
  const { words, letters, quality, knownShare, strongLexicon, fewSingles, damaged } = evidence;
  const text = lines.map(line => line.text).join("\n");
  const repairable = damaged > 0 && damaged <= Math.max(1, words.length * .02) && strongLexicon && letters >= 45;
  const plausible = fewSingles && (quality >= .84 || strongLexicon)
    && (!damaged || repairable) && !hasMojibake(text);
  // The normal word check accepts isolated letters. Several adjacent ones in
  // running text warrant checking the visible page as well.
  const spacedLines = lines.filter(line => line.words.length >= 6 && line.words.some((word, index, row) =>
    word.t !== "o" && singleLetter.test(word.t) && singleLetter.test(row[index + 1]?.t || "")
  ));
  const hasLetterRuns = spacedLines.length >= 2 || spacedLines.some(line =>
    line.words.some((word, index, row) => singleLetter.test(word.t) &&
      singleLetter.test(row[index + 1]?.t || "") && singleLetter.test(row[index + 2]?.t || ""))
  );
  return {
    text, letters, knownShare, repairable,
    plausible,
    useful: words.length >= 5 && quality > .45,
    trusted: plausible && words.length > 0 && !hasLetterRuns && imageCoverage < .55
      && (words.length >= 12 || imageCoverage < .15),
  };
}

export function useRecognizedPage(lines, layer, knownWord = knownNothing) {
  const { words, letters, quality, strongLexicon, fewSingles, knownShare, confidentLetters, damaged } = readingEvidence(lines, knownWord);
  if (!letters) {
    return layer.letters === 0 && words.some(({ t, c }) => /^\d+[.,:)]*$/.test(t) && (c == null || c >= 72));
  }
  // Covers and decorations can generate hundreds of character fragments with
  // very low OCR confidence. Their length alone is no evidence of real text.
  if (damaged || !fewSingles || confidentLetters < Math.max(2, letters * .48)
      || (quality < .7 && !strongLexicon)) return false;
  if (!layer.plausible || layer.letters < 45) return true;
  return letters >= layer.letters * .8 && (layer.knownShare < .5 || knownShare >= layer.knownShare - .15);
}

export function keepsSourceText(sourceLines, recognizedLines) {
  const reads = new Map();
  const core = word => !hasBrokenGlyph(word.t) && wordKey(word.t);
  for (const line of recognizedLines) for (const word of line.words) {
    const key = core(word);
    if (key) reads.set(key, (reads.get(key) || 0) + 1);
  }
  let total = 0, kept = 0;
  for (const line of sourceLines) for (const word of line.words) {
    const key = core(word);
    if (!key || key.length < 3) continue;
    total++;
    if (reads.get(key) > 0) {
      kept++;
      reads.set(key, reads.get(key) - 1);
    }
  }
  return total >= 8 && kept >= total * .93;
}

function wordSpan(text) {
  return /[\p{L}\p{Co}\uFFFD](?:[\p{L}\p{M}\p{N}\p{Co}\uFFFD’'-]*[\p{L}\p{M}\p{Co}\uFFFD])?/u.exec(text);
}

const comparable = text => text.toLocaleLowerCase("tr").replace(/’/g, "'");

function repairPattern(original) {
  const parts = original.map(character => hasBrokenGlyph(character) ? "([\\p{L}]{1,3}|[ '-])" : comparable(character));
  return new RegExp("^" + parts.join("") + "$", "u");
}

function fillGlyphs(original, candidate, match) {
  let offset = 0, index = 1;
  return original.map(character => {
    if (!hasBrokenGlyph(character)) {
      offset += comparable(character).length;
      return character;
    }
    const size = match[index++].length;
    const value = candidate.slice(offset, offset + size);
    offset += size;
    return value;
  }).join("");
}

// Fill only missing PDF characters. Agreement on a neighboring token prevents
// a similar-looking word elsewhere in the scanned line from being substituted.
export function repairBrokenGlyphs(words, recognized, knownWord = knownNothing) {
  const recognizedKeys = recognized.map(word => wordKey(word.t));
  const originalKeys = words.map(word => hasBrokenGlyph(word.t) ? "" : wordKey(word.t));
  let repaired = 0;
  words.forEach((word, index) => {
    if (!hasBrokenGlyph(word.t)) return;
    const broken = wordSpan(word.t);
    if (!broken) return;
    const original = Array.from(broken[0]);
    const intact = original.filter(character => /\p{L}/u.test(character)).length;
    const pattern = repairPattern(original);
    const before = originalKeys[index - 1], after = originalKeys[index + 1];
    const matches = new Map();
    for (let i = 0; i < recognized.length; i++) {
      const scanned = wordSpan(recognized[i].t);
      if (!scanned) continue;
      const second = recognized[i + 1] && wordSpan(recognized[i + 1].t);
      for (const width of [1, 2]) {
        if (width === 2 && !second) continue;
        const candidate = width === 1 ? scanned[0] : scanned[0] + " " + second[0];
        const confidence = width === 1 ? recognized[i].c : Math.min(recognized[i].c, recognized[i + 1].c);
        if (confidence < 55 || hasBrokenGlyph(candidate)) continue;
        const match = pattern.exec(comparable(candidate));
        if (!match) continue;
        const previousMatches = before && before === recognizedKeys[i - 1];
        const nextMatches = after && after === recognizedKeys[i + width];
        if (!(previousMatches || nextMatches)) continue;
        const both = previousMatches && nextMatches;
        if (intact < 2 && !(both && confidence >= 87)
            && !(intact === 1 && confidence >= 88 && knownWord(candidate) >= 512)) continue;
        if (confidence < 72 && !(both && knownWord(candidate) >= 32)) continue;
        const fixed = fillGlyphs(original, candidate, match);
        matches.set(fixed, Math.max(confidence, matches.get(fixed) || 0));
      }
    }
    if (matches.size !== 1) return;
    const [[fixed, confidence]] = matches;
    word.t = word.t.slice(0, broken.index) + fixed + word.t.slice(broken.index + broken[0].length);
    word.c = confidence;
    word.confirmed = true;
    repaired++;
  });
  return repaired;
}
