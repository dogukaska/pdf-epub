import { hasMojibake, textQuality } from "./turkish.js?v=20261126e";

const unreadableCharacter = /[\p{Co}\uFFFD]/u;
const singleLetter = /^[a-zçğıöşüâîû]$/u;

const wordsOf = lines => lines.flatMap(line => line.words.map(word => word.t));
const countLetters = words => words.reduce((total, word) => total + (word.match(/\p{L}/gu)?.length || 0), 0);

export function assessReadingLayer(lines, imageCoverage) {
  const words = wordsOf(lines);
  const text = lines.map(line => line.text).join("\n");
  const quality = textQuality(words);
  const hasEncodingDamage = unreadableCharacter.test(text) || hasMojibake(text) !== 0;
  const plausible = quality >= .84 && !hasEncodingDamage;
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
    text,
    letters: countLetters(words),
    plausible,
    useful: words.length >= 5 && quality > .45,
    trusted: plausible && words.length > 0 && !hasLetterRuns && imageCoverage < .55
      && (words.length >= 12 || imageCoverage < .15),
  };
}

export function useRecognizedPage(lines, layer) {
  const words = wordsOf(lines);
  const letters = countLetters(words);
  if (!letters) return layer.letters === 0 && words.some(word => /\p{N}/u.test(word));
  // OCR may return only the center of a page or skip a column. Retain an
  // otherwise readable text layer when the alternative drops much of it.
  return !layer.plausible || layer.letters < 45
    || (letters >= layer.letters * .8 && textQuality(words) >= .7);
}
