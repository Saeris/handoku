/**
 * Code 39.
 *
 * Asset tags, library books, ID cards, automotive and defence labels. Three of a character's nine elements are wide, which makes each one self-checking: no single run misjudged turns one character into another. But there is no check character unless the user of the code added one, no length, and nothing that says whether they did. So a reading is as good as its characters and its quiet zones, and a short one is not very good.
 */

import { lightOf } from "../light.js";
import type { ScanRow, Symbology, SymbologyMatch } from "../symbology.js";
import { isOnPaper } from "./framed.js";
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

/** What a Code 39 can be returned as: itself, or one of the medicine numbers that are printed as one. */
export type Code39Format = "code_39" | "code_32" | "pzn";

/** The 32 characters of Code 32: digits and consonants. */
const BASE_32 = `0123456789BCDFGHJKLMNPQRSTUVWXYZ`;

/** Narrow elements in a character and the gap after it, where a wide one is two and a half. */
const CHARACTER = 14.5;

/**
 * The number of an Italian medicine: eight digits and a check digit, written as six characters in base 32.
 *
 * It is printed with an `A` before it that is not in the bars, and everything that reads it puts one there.
 */
const readCode32 = (text: string): string | null => {
  if (text.length !== 6) return null;
  let number = 0;
  for (const character of text) {
    const digit = BASE_32.indexOf(character);
    if (digit === -1) return null;
    number = number * 32 + digit;
  }
  const digits = String(number).padStart(9, `0`);
  if (digits.length > 9) return null;
  let sum = 0;
  for (let i = 0; i < 8; i++) {
    const weighed = Number(digits[i]) * (1 + (i % 2));
    sum += weighed > 9 ? weighed - 9 : weighed;
  }
  return sum % 10 === Number(digits[8]) ? `A${digits}` : null;
};

/**
 * The number of a German medicine: a dash, then seven digits or, since 2013, eight, the last of them a check digit.
 *
 * The dash is in every one of them and is not part of the number. A check that comes to ten has no digit, so those numbers are not given out.
 */
const readPzn = (text: string): string | null => {
  if (!/^-\d{7,8}$/.test(text)) return null;
  const digits = Array.from(text.slice(1), Number);
  const check = digits.pop();
  // The seventh digit has weight seven in both, so the first has one or two.
  const first = 8 - digits.length;
  const sum = digits.reduce(
    (total, digit, i) => total + digit * (first + i),
    0
  );
  return sum % 11 === check ? text.slice(1) : null;
};

/** Options for {@link code39}. */
export interface Code39Options {
  /**
   * Which of them to return. Only `code_39` by default.
   *
   * `code_32` is the Italian Pharmacode and `pzn` the German Pharmazentralnummer. Both are an ordinary Code 39 that happens to pass a check of one digit, so ask for them where medicines are expected: about one in eleven of the other codes written the same way is taken for one. Asked for together with `code_39`, a symbol that is a right medicine number is returned as that, and every other as it is printed. Without `code_39` nothing else is returned.
   */
  formats?: readonly Code39Format[];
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
  formats = [`code_39`],
  checkCharacter = false,
  fullAscii = false
}: Code39Options = {}): Symbology => {
  const table = bitTable(ALPHABET, PATTERNS);
  const numbers = (
    [
      [`code_32`, readCode32],
      [`pzn`, readPzn]
    ] as const
  ).filter(([format]) => formats.includes(format));

  const readFrom = (row: ScanRow, at: number): SymbologyMatch | null => {
    // The specification's quiet zone is ten narrow elements, two thirds of a character. ZXing asks for a third, having found real labels that leave no more.
    const symbol = readDiscrete(row, at, ELEMENTS, table, isAsterisk, 1 / 3);
    if (symbol === null) return null;

    let value = symbol.text.slice(1, -1);
    const { length } = value;
    if (length === 0) return null;

    const found = {
      start: row.edges[at],
      end: row.edges[symbol.end],
      error: 1 / length,
      caution: 4,
      wanted: true
    };
    for (const [format, readNumber] of numbers) {
      const number = readNumber(value);
      if (number === null) continue;
      // A PZN of eight digits that lost its last one is one of seven about one time in eleven. What is left of its end is either faint or nearer than six narrow elements, which a Code 39 by itself may be to other print.
      const light = lightOf(row, at, symbol.end);
      const narrow = (found.end - found.start) / symbol.text.length / CHARACTER;
      return {
        ...found,
        value: number,
        format,
        symbologyIdentifier: `]A0`,
        refused:
          light !== null && !isOnPaper(row, light, at, symbol.end, narrow)
      };
    }
    if (!formats.includes(`code_39`)) return null;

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
      ...found,
      value: expanded ?? value,
      format: `code_39`,
      // The modifier adds 3 for a check character verified and removed, and 4 for full ASCII.
      symbologyIdentifier: `]A${(checkCharacter ? 3 : 0) + (expanded === null ? 0 : 4)}`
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
