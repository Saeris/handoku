/**
 * Code 93.
 *
 * Designed to replace Code 39 in less space, and used by Canada Post and on electronic components. It has two mandatory check characters, modulo 47 with different weights, so a reading that survives both is about as well supported as a linear barcode gets.
 */

import { isApart } from "../quiet-zone.js";
import type { ScanRow, Symbology, SymbologyMatch } from "../symbology.js";
import { expandAscii } from "./full-ascii.js";
import {
  characterWidth,
  found,
  moduleTable,
  readCharacter,
  settle
} from "./modules.js";

/** The last four are the shifts, which are characters of their own here and have no printed form. */
const ALPHABET = `0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%abcd*`;

/** Bar and space widths, in the order of {@link ALPHABET}, from AIM BC5. */
const PATTERNS = `
  131112 111213 111312 111411 121113 121212 121311 111114 131211 141111
  211113 211212 211311 221112 221211 231111 112113 112212 112311 122112
  132111 111123 111222 111321 121122 131121 212112 212211 211122 211221
  221121 222111 112122 112221 122121 123111 121131 311112 311211 321111
  112131 113121 211131 121221 312111 311121 122211 111141`;

const STOP = /* @__PURE__ */ ALPHABET.indexOf(`*`);
/** Quiet zone required on each side, in modules, where the specification asks for ten. */
const QUIET = 5;
/** Start, one character, two checks and stop, and the bar that ends it. */
const MINIMUM_RUNS = 5 * 6 + 1;

/** Weights count up from the right and start again after `cycle`. */
const checks = (
  codes: readonly number[],
  at: number,
  cycle: number
): boolean => {
  let sum = 0;
  for (let i = 0; i < at; i++) sum += codes[i] * (((at - 1 - i) % cycle) + 1);
  return sum % 47 === codes[at];
};

/** Read Code 93. */
export const code93 = (): Symbology => {
  const table = moduleTable(9, PATTERNS);

  const readFrom = (row: ScanRow, at: number): SymbologyMatch | null => {
    const { widths, edges, count } = row;

    const width = characterWidth(row, at);
    const quiet = (width * QUIET) / 9;
    // Checked again at the other end with the rest. Here it turns away most positions before they cost anything.
    if (widths[at - 1] < quiet) return null;
    // Start and stop are the same pattern: four single modules, then a space of four.
    if (widths[at + 4] * 2 < width - widths[at + 4]) return null;
    if (!readCharacter(row, at, table) || found.character !== STOP) return null;

    const codes: number[] = [];
    let { error } = found;
    let previous = width;
    let cursor = at + 6;

    for (;;) {
      if (!readCharacter(row, cursor, table)) return null;
      const { character } = found;
      error += found.error;
      const current = characterWidth(row, cursor);
      if (Math.abs(current - previous) > previous / 4 + 1) return null;
      previous = current;
      cursor += 6;
      if (character === STOP) break;
      codes.push(character);
    }

    // One more bar, and then nothing.
    if (codes.length < 3 || cursor + 1 >= count) return null;
    if (widths[cursor] > previous / 4 + 1) return null;
    if (!isApart(row, at, cursor + 1, quiet)) return null;

    // Up to fourteen characters the two weights of each differ by one, and then two wrong ones cannot satisfy both checks: it takes three.
    const symbol = [STOP, ...codes, STOP];
    if (!settle(row, at, symbol, table, STOP, codes.length > 16 ? 2 : 3)) {
      return null;
    }
    codes.splice(0, codes.length, ...symbol.slice(1, -1));

    const last = codes.length - 1;
    if (!checks(codes, last - 1, 20) || !checks(codes, last, 15)) return null;

    const text = codes
      .slice(0, -2)
      .map((code) => ALPHABET[code])
      .join(``);
    const value = expandAscii(text, `abcd`);
    if (value === null) return null;

    return {
      value,
      format: `code_93`,
      symbologyIdentifier: `]G0`,
      start: edges[at],
      end: edges[cursor + 1],
      error: error / (codes.length + 2),
      caution: 2,
      wanted: true
    };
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
