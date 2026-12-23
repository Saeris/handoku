/**
 * Code 128 and GS1-128.
 *
 * What is on parcels, cartons and most labels that have to hold letters. Every character is self-checking to a degree, the whole carries a mandatory modulo 103 check character, and it starts and stops with patterns that are not data. That is a good deal more evidence than an EAN carries. It asks for twice the agreement all the same, because its characters are not held to any limit on how badly they fit.
 *
 * What it lacks is a fixed length, so nothing can be concluded from how many characters were read. The quiet zones and the stop pattern stand in for that: a reading has to start at the edge of something and end at the edge of something.
 *
 * **GS1-128 is not a separate symbology.** It is a Code 128 whose first character is FNC1. The value is reported the way ISO/IEC 15417 transmits it and ZXing-C++ returns it, which is what the BarcodeDetector polyfills built on ZXing hand back as `rawValue`: the leading FNC1 is not in the value, and any later one is an ASCII group separator (`\u001D`), which is what ends a variable-length element such as a batch number. The fact that it was GS1 is reported as the symbology identifier `]C1`, because the value alone cannot say it.
 */

import { isApart } from "../quiet-zone.js";
import type { ScanRow, Symbology, SymbologyMatch } from "../symbology.js";
import {
  characterWidth,
  found,
  moduleTable,
  readCharacter,
  settle
} from "./modules.js";

/** Bar and space widths of characters 0 to 105, from ISO/IEC 15417. The stop pattern is matched apart, being longer. */
const PATTERNS = `
  212222 222122 222221 121223 121322 131222 122213 122312 132212 221213
  221312 231212 112232 122132 122231 113222 123122 123221 223211 221132
  221231 213212 223112 312131 311222 321122 321221 312212 322112 322211
  212123 212321 232121 111323 131123 131321 112313 132113 132311 211313
  231113 231311 112133 112331 132131 113123 113321 133121 313121 211331
  231131 213113 213311 213131 311123 311321 331121 312113 312311 332111
  314111 221411 431111 111224 111422 121124 121421 141122 141221 112214
  112412 122114 122411 142112 142211 241211 221114 413111 241112 134111
  111242 121142 121241 114212 124112 124211 411212 421112 421211 212141
  214121 412121 111143 111341 131141 114113 114311 411113 411311 113141
  114131 311141 411131 211412 211214 211232`;

const SHIFT = 98;
const CODE_C = 99;
const CODE_B = 100;
const CODE_A = 101;
const FNC1 = 102;
const START_A = 103;
const START_C = 105;
/** Six of the stop pattern's seven runs, numbered as the character after the last. */
const STOP = 106;
const STOP_PATTERN = `233111`;

/** What ends a variable-length GS1 element, standing in for every FNC1 but the first. */
const GROUP_SEPARATOR = `\u001D`;

/** Quiet zone required on each side, in modules. The specification asks for ten and real labels often leave less. */
const QUIET = 5;
/** Start, one character, check and stop, with the stop's extra bar. */
const MINIMUM_RUNS = 4 * 6 + 1;

/** Turn the characters between start and check into text, or `null` where they make no sense. */
const textOf = (
  codes: readonly number[]
): { value: string; identifier: string } | null => {
  // Start A, B and C are 103, 104 and 105, and the switches to the same sets 101, 100 and 99.
  let set = START_A + CODE_A - codes[0];

  let value = ``;
  let identifier = `]C0`;
  let shifted = false;
  // FNC4 adds 128 to the next character, or twice in a row to all of them until it is doubled again.
  let extendNext = false;
  let extendAll = false;

  for (let i = 1; i < codes.length - 1; i++) {
    const code = codes[i];

    if (code === FNC1) {
      if (i === 1) identifier = `]C1`;
      else if (
        identifier === `]C0` &&
        /^(?:[A-Za-z]|\d\d)$/.test(value) &&
        i === 2
      ) {
        // Second place, after one letter or two digits: an industry's own identifier, assigned by AIM.
        identifier = `]C2`;
      } else value += GROUP_SEPARATOR;
      continue;
    }

    if (set === CODE_C) {
      if (code < 100) value += String(code).padStart(2, `0`);
      else set = code;
      continue;
    }

    const current = shifted ? (set === CODE_A ? CODE_B : CODE_A) : set;

    if (code === SHIFT) {
      if (shifted) return null;
      shifted = true;
      continue;
    }

    if (code < 96) {
      // Set A swaps the lower-case letters for control characters.
      const base = current === CODE_A && code >= 64 ? code - 64 : code + 32;
      value += String.fromCharCode(
        extendNext === extendAll ? base : base + 128
      );
      extendNext = false;
    } else if (code === CODE_C) set = CODE_C;
    else if (code === current) {
      // The code that would switch to the set already in use is FNC4.
      if (extendNext) extendAll = !extendAll;
      extendNext = !extendNext;
    } else if (code === CODE_A || code === CODE_B) set = code;
    // What is left is FNC2 and FNC3, which speak to the scanner and are not data.

    shifted = false;
  }

  return value === `` ? null : { value, identifier };
};

/** Read Code 128, GS1-128 included. */
export const code128 = (): Symbology => {
  const table = moduleTable(11, PATTERNS + STOP_PATTERN);

  const readFrom = (row: ScanRow, at: number): SymbologyMatch | null => {
    const { widths, edges, count } = row;

    // All three start patterns open with a bar of two modules, then a space and a bar of one. Cheap to check, and it turns away nearly every position.
    const [bar, space, next] = [widths[at], widths[at + 1], widths[at + 2]];
    if (bar < space || bar < next) return null;
    const width = characterWidth(row, at);
    const quiet = (width * QUIET) / 11;
    // Checked again at the other end with the rest. Here it turns away most positions before they cost anything.
    if (widths[at - 1] < quiet) return null;
    if (!readCharacter(row, at, table)) return null;
    if (found.character < START_A || found.character > START_C) return null;

    const codes = [found.character];
    let { error } = found;
    let previous = width;
    let cursor = at + 6;

    for (;;) {
      if (!readCharacter(row, cursor, table)) return null;
      const { character } = found;
      error += found.error;

      // Every character is as wide as its neighbour, or these are not one symbol's.
      const current = characterWidth(row, cursor);
      if (Math.abs(current - previous) > previous / 4 + 1) return null;
      previous = current;
      cursor += 6;

      if (character === STOP) break;
      if (character >= START_A) return null;
      codes.push(character);
    }

    // The bar that ends the stop pattern, and then nothing.
    if (codes.length < 3 || cursor + 1 >= count) return null;
    if (widths[cursor] > previous / 4 + 1) return null;
    if (!isApart(row, at, cursor + 1, quiet)) return null;

    // Every weight is smaller than 103, which is prime, so one wrong character never passes.
    const symbol = [...codes, STOP];
    if (!settle(row, at, symbol, table, START_A, 2)) return null;
    codes.splice(0, codes.length, ...symbol.slice(0, -1));

    let sum = codes[0];
    for (let i = 1; i < codes.length - 1; i++) sum += codes[i] * i;
    if (sum % 103 !== codes.at(-1)) return null;

    const text = textOf(codes);
    return (
      text && {
        value: text.value,
        format: `code_128`,
        symbologyIdentifier: text.identifier,
        start: edges[at],
        end: edges[cursor + 1],
        error: error / (codes.length + 1),
        caution: 2,
        wanted: true
      }
    );
  };

  return {
    minimumRuns: MINIMUM_RUNS,
    read: (row) => {
      for (let at = 1; at + MINIMUM_RUNS <= row.count; at += 2) {
        const match = readFrom(row, at);
        if (match !== null) return match;
      }
      return null;
    }
  };
};
