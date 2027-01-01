/**
 * MSI, also called Modified Plessey.
 *
 * Shelf labels and stock boxes. Digits only, four bits to a digit, and a bit is one bar and one space: narrow and wide for a 0, wide and narrow for a 1. Any such row of pairs is some number, so nothing in the bars refuses a wrong one, and the check digits at the end are all there is. Which of six schemes was used is not in the symbol either, so the reader has to be told.
 */

import type { ScanRow, Symbology, SymbologyMatch } from "../symbology.js";
import { readFramed } from "./framed.js";

const START = `31`;
const STOP = `131`;
/** Runs to a digit. */
const ELEMENTS = 8;
/** Digits below which ordinary artwork reads as a symbol too often, checks included. */
const MINIMUM_LENGTH = 4;
const MINIMUM_RUNS = START.length + MINIMUM_LENGTH * ELEMENTS + STOP.length;

/** The digits without the check digits at their end, or `null` if those are wrong. */
type Strip = (digits: readonly number[]) => readonly number[] | null;

/** One digit, by the rule bank cards use: every second one doubled, from the last. */
const mod10: Strip = (digits) => {
  const last = digits.length - 1;
  let sum = 0;
  for (const [index, digit] of digits.entries()) {
    const weighed = digit * (1 + ((last - index) % 2));
    sum += weighed > 9 ? weighed - 9 : weighed;
  }
  return sum % 10 === 0 ? digits.slice(0, last) : null;
};

/** A number from 0 to 10, by weights that go from two up to `most` and round again, from the last digit. */
const weigh = (digits: readonly number[], most: number): number => {
  let sum = 0;
  for (const [index, digit] of digits.entries()) {
    sum += digit * (2 + ((digits.length - 1 - index) % (most - 1)));
  }
  return (11 - (sum % 11)) % 11;
};

/**
 * One digit by {@link weigh}, or two where it comes to ten.
 *
 * So a `0` at the end can be a check of its own or half of one, and where both are right the symbol says two things.
 */
const mod11 =
  (most: number): Strip =>
  (digits) => {
    const one = digits.slice(0, -1);
    const two = digits.slice(0, -2);
    const isOne = weigh(one, most) === digits.at(-1);
    const isTwo =
      digits.at(-2) === 1 && digits.at(-1) === 0 && weigh(two, most) === 10;
    if (isOne === isTwo) return null;
    return isOne ? one : two;
  };

const both =
  (last: Strip, first: Strip): Strip =>
  (digits) => {
    const rest = last(digits);
    return rest && first(rest);
  };

/** IBM weighs by 2 to 7, NCR by 2 to 9. */
const SCHEMES = {
  mod_10: mod10,
  mod_10_10: both(mod10, mod10),
  mod_11: mod11(7),
  mod_11_10: both(mod10, mod11(7)),
  ncr_mod_11: mod11(9),
  ncr_mod_11_10: both(mod10, mod11(9))
} as const satisfies Record<string, Strip>;

/** How the check digits of an MSI symbol are worked out. */
export type MsiCheck = keyof typeof SCHEMES;

/** Options for {@link msi}. */
export interface MsiOptions {
  /**
   * Which check digits the symbols have: one modulo 10 by default. They are required, and taken off the value.
   *
   * Say which, if it is not that one. A symbol does not, and its check digits look like the rest of it: read as `mod_10`, one that was made with two check digits comes back with the first of them on its end. There is no way to read symbols without any, because then nothing would tell a right number from a wrong one.
   */
  checkDigits?: MsiCheck;
}

/** Read MSI. */
export const msi = ({ checkDigits = `mod_10` }: MsiOptions = {}): Symbology => {
  const names = Object.keys(SCHEMES);
  if (!names.includes(checkDigits)) {
    throw new RangeError(
      `handoku: msi checkDigits must be one of ${names.join(`, `)}, got ${checkDigits}`
    );
  }
  const strip: Strip = SCHEMES[checkDigits];

  const readFrom = (row: ScanRow, at: number): SymbologyMatch | null => {
    const symbol = readFramed(row, at, START.length, 4);
    if (symbol === null || symbol.runs.length < MINIMUM_RUNS) return null;
    const { runs, end } = symbol;
    if (!runs.startsWith(START) || !runs.endsWith(STOP)) return null;

    const bits = runs.slice(START.length, -STOP.length);
    if (bits.length % ELEMENTS !== 0) return null;
    const digits: number[] = [];
    for (let i = 0; i < bits.length; i += ELEMENTS) {
      let digit = 0;
      for (let pair = i; pair < i + ELEMENTS; pair += 2) {
        if (bits[pair] === bits[pair + 1]) return null;
        digit = digit * 2 + (bits[pair] === `3` ? 1 : 0);
      }
      if (digit > 9) return null;
      digits.push(digit);
    }

    const value = strip(digits)?.join(``) ?? ``;
    if (value === ``) return null;
    return {
      value,
      format: `msi`,
      // One or more check digits verified, and none of them sent.
      symbologyIdentifier: `]M1`,
      start: row.edges[at],
      end: row.edges[end],
      error: 1 / digits.length,
      caution: 4,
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
