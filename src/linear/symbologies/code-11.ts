/**
 * Code 11, also called USD-8.
 *
 * Labels on telephone equipment. Digits and a dash, five elements to a character with a narrow gap after it. One run misjudged turns some characters into others, so the code was given check characters: one, called C, or two, C and K. How many a symbol has is not written in it.
 */

import type { ScanRow, Symbology, SymbologyMatch } from "../symbology.js";
import { isDoubted, readFramed } from "./framed.js";

const ALPHABET = `0123456789-`;

const PATTERNS = [
  `11113`,
  `31113`,
  `13113`,
  `33111`,
  `11313`,
  `31311`,
  `13311`,
  `11133`,
  `31131`,
  `31111`,
  `11311`
];
/** What opens a symbol and what closes it. */
const FRAME = `11331`;

const ELEMENTS = 5;
/** Characters below which ordinary artwork reads as a symbol too often, checks included. */
const MINIMUM_LENGTH = 4;
/** Characters of the longest symbol encoders make, checks included. */
const MAXIMUM_LENGTH = 142;

/** How many runs so many characters are, between the two that open and close the symbol. */
const runsOf = (characters: number): number =>
  (characters + 2) * (ELEMENTS + 1) - 1;

/** The most characters a symbol with one check character has, that one included. Encoders add the second from ten characters of data, or from eleven, and a symbol of ten and one is the same length whichever it was. */
const SHORT = 11;

/** What the last of these characters has to be: the sum of the others modulo 11, weighed from one up to `most` and round again, from the last. */
const isChecked = (codes: readonly number[], most: number): boolean => {
  let sum = 0;
  for (let i = codes.length - 2, weight = 1; i >= 0; i--) {
    sum += codes[i] * weight;
    weight = weight === most ? 1 : weight + 1;
  }
  return sum % 11 === codes.at(-1);
};

const hasOne = (codes: readonly number[]): boolean => isChecked(codes, 10);
const hasTwo = (codes: readonly number[]): boolean =>
  isChecked(codes, 9) && isChecked(codes.slice(0, -1), 10);

/** Options for {@link code11}. */
export interface Code11Options {
  /**
   * How many check characters the symbols have. They are required, and taken off the value.
   *
   * Left out, it goes by length, as most encoders do: one up to ten characters of data and two from there on. Some print two whatever the length, and a short symbol with two is always a right one with one as well. So a short symbol that could be either is not read until this says which, and that is also one in eleven of those that have one. A long symbol with one comes back without its last character about one time in a hundred, where that one and the check happen to be right as two.
   */
  checkCharacters?: 1 | 2;
  /**
   * How many characters a value may have, without the check characters. Any number by default, as long as there are four with them.
   *
   * Name the lengths in use where they are known. Where a label is covered or washed out at one end, what is left can be a shorter Code 11, whose last character is a right check one time in eleven.
   */
  lengths?: readonly number[];
}

/** Read Code 11. */
export const code11 = ({
  checkCharacters,
  lengths
}: Code11Options = {}): Symbology => {
  if (![undefined, 1, 2].includes(checkCharacters)) {
    throw new RangeError(
      `handoku: code11 checkCharacters must be 1 or 2, got ${String(checkCharacters)}`
    );
  }
  if (
    lengths?.length === 0 ||
    lengths?.some((length) => !Number.isSafeInteger(length) || length < 1)
  ) {
    throw new RangeError(
      `handoku: code11 lengths must be numbers of characters, got ${lengths.join(`, `) || `none`}`
    );
  }
  // At least one check comes after them, and two at the most.
  const minimumRuns = runsOf(
    lengths ? Math.min(...lengths) + 1 : MINIMUM_LENGTH
  );
  const longest = runsOf(lengths ? Math.max(...lengths) + 2 : MAXIMUM_LENGTH);
  const table = new Map(PATTERNS.map((pattern, code) => [pattern, code]));

  /** How many characters at the end are checks, or none if they are wrong or it cannot be told. */
  const countChecks = (codes: readonly number[]): number => {
    if (checkCharacters === 1) return hasOne(codes) ? 1 : 0;
    if (checkCharacters === 2) return hasTwo(codes) ? 2 : 0;
    if (codes.length > SHORT) return hasTwo(codes) ? 2 : 0;
    return hasOne(codes) && !hasTwo(codes) ? 1 : 0;
  };

  const readFrom = (row: ScanRow, at: number): SymbologyMatch | null => {
    const symbol = readFramed(row, at, ELEMENTS, 9, longest);
    if (symbol === null || symbol.runs.length < minimumRuns) return null;
    const { runs, end } = symbol;
    if (
      (runs.length + 1) % (ELEMENTS + 1) !== 0 ||
      !runs.startsWith(FRAME) ||
      !runs.endsWith(FRAME)
    ) {
      return null;
    }

    const codes: number[] = [];
    for (let i = ELEMENTS; i < runs.length; i += ELEMENTS + 1) {
      if (runs[i] !== `1`) return null;
      if (i + 1 + ELEMENTS === runs.length) break;
      const code = table.get(runs.slice(i + 1, i + 1 + ELEMENTS));
      if (code === undefined) return null;
      codes.push(code);
    }

    const checks = countChecks(codes);
    if (checks === 0) return null;
    if (lengths && !lengths.includes(codes.length - checks)) return null;
    return {
      value: codes
        .slice(0, -checks)
        .map((code) => ALPHABET[code])
        .join(``),
      format: `code_11`,
      start: row.edges[at],
      end: row.edges[end],
      error: 1 / codes.length,
      caution: 4,
      wanted: true,
      refused: isDoubted(row, at, symbol, true)
    };
  };

  return {
    minimumRuns,
    read: (row) => {
      for (let at = 1; at + minimumRuns <= row.count; at += 2) {
        const match = readFrom(row, at);
        if (match !== null) return match;
      }
      return null;
    }
  };
};
