/**
 * Code 39.
 *
 * Asset tags, library books, ID cards, automotive and defence labels. Three of a character's nine elements are wide, which makes each one self-checking: no single run misjudged turns one character into another. But there is no check character unless the user of the code added one, no length, and nothing that says whether they did. So a reading is as good as its characters and its quiet zones, and a short one is not very good.
 */

import type { ScanRow, Symbology, SymbologyMatch } from "../symbology.js";
import { expandAscii } from "./full-ascii.js";
import { bitTable, readDiscrete } from "./narrow-wide.js";

const ALPHABET = `0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%*`;

/** Wide elements of each character, from ISO/IEC 16388. Nine bits, the first bar highest. */
const PATTERNS = [
  0x034, 0x121, 0x061, 0x160, 0x031, 0x130, 0x070, 0x025, 0x124, 0x064, 0x109,
  0x049, 0x148, 0x019, 0x118, 0x058, 0x00d, 0x10c, 0x04c, 0x01c, 0x103, 0x043,
  0x142, 0x013, 0x112, 0x052, 0x007, 0x106, 0x046, 0x016, 0x181, 0x0c1, 0x1c0,
  0x091, 0x190, 0x0d0, 0x085, 0x184, 0x0c4, 0x0a8, 0x0a2, 0x08a, 0x02a, 0x094
];

const ELEMENTS = 9;
/** Start, one character and stop, with the gaps between them. */
const MINIMUM_RUNS = 3 * ELEMENTS + 2;

const isAsterisk = (character: string): boolean => character === `*`;

/** Options for {@link code39}. */
export interface Code39Options {
  /**
   * Require the optional modulo 43 check character, and take it off the value.
   *
   * Turn it on when the codes being read have one. It cannot be detected: without this it is simply the last character of the value, and one code in forty-three without a check character looks as if it had one.
   */
  checkCharacter?: boolean;
  /**
   * Read `+A` as `a`, `$M` as a carriage return and so on, which is how Code 39 spells what its alphabet lacks.
   *
   * Off by default, because `$`, `%`, `/` and `+` are also ordinary characters and nothing in the symbol says which was meant. A value that does not parse this way comes back as it was printed.
   */
  fullAscii?: boolean;
}

/** Read Code 39. */
export const code39 = ({
  checkCharacter = false,
  fullAscii = false
}: Code39Options = {}): Symbology => {
  const table = bitTable(ALPHABET, PATTERNS);

  const readFrom = (row: ScanRow, at: number): SymbologyMatch | null => {
    // The specification's quiet zone is ten narrow elements, two thirds of a character. ZXing asks for a third, having found real labels that leave no more.
    const symbol = readDiscrete(row, at, ELEMENTS, table, isAsterisk, 1 / 3);
    if (symbol === null) return null;

    let value = symbol.text.slice(1, -1);
    const { length } = value;
    if (length === 0) return null;

    if (checkCharacter) {
      let sum = 0;
      for (const character of value.slice(0, -1)) {
        sum += ALPHABET.indexOf(character);
      }
      if (length < 2 || ALPHABET[sum % 43] !== value.at(-1)) return null;
      value = value.slice(0, -1);
    }

    const expanded =
      fullAscii && /[$%/+]/.test(value) ? expandAscii(value, `$%/+`) : null;

    return {
      value: expanded ?? value,
      format: `code_39`,
      // The modifier adds 3 for a check character verified and removed, and 4 for full ASCII.
      symbologyIdentifier: `]A${(checkCharacter ? 3 : 0) + (expanded === null ? 0 : 4)}`,
      start: row.edges[at],
      end: row.edges[symbol.end],
      error: 1 / length,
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
