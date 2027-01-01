/**
 * POSTNET and PLANET, which the United States Postal Service used before the Intelligent Mail barcode.
 *
 * Bars are tall or short and stand on one line, so none goes down. Five of them make a digit: two are tall in POSTNET and three in PLANET, which is POSTNET with tall and short changed over. A tall bar at each end frames the symbol, and the last digit brings the sum of all to a multiple of ten.
 */

import { ascendersOf, groupsOf, withBitsSet } from "./bars.js";

const DIGIT_BARS = 5;
const ALL_TALL = 2 ** DIGIT_BARS - 1;

/** What the five bars of a digit are worth. Zero is the one digit whose two tall bars come to eleven. */
const WORTH = [7, 4, 2, 1, 0];

/** The digit for each pair of tall bars. */
const DIGITS = new Map(
  withBitsSet(DIGIT_BARS, 2).map((tall) => {
    const sum = WORTH.reduce(
      (total, worth, i) => total + worth * ((tall >> (DIGIT_BARS - 1 - i)) & 1),
      0
    );
    return [tall, sum % 11] as const;
  })
);

const readFramed = (
  bars: string,
  lengths: readonly number[],
  inverted: number
): string | null => {
  const count = (bars.length - 2) / DIGIT_BARS;
  if (!lengths.includes(count - 1) || !/^A[AT]*A$/.test(bars)) return null;
  let sum = 0;
  let value = ``;
  for (const group of groupsOf(bars.slice(1, -1), DIGIT_BARS)) {
    const digit = DIGITS.get(ascendersOf(group) ^ inverted);
    if (digit === undefined) return null;
    sum += digit;
    value += digit;
  }
  // Strokes that repeat every five, such as the marks of a ruler, can be one digit over and over, and are a far more likely thing to meet.
  if (new Set(value).size === 1) return null;
  return sum % 10 === 0 ? value.slice(0, -1) : null;
};

/** How many digits a symbol can hold, without the one that checks them. */
export const POSTNET_LENGTHS: readonly number[] = [5, 9, 11];
export const PLANET_LENGTHS: readonly number[] = [11, 13];

/** Read a POSTNET symbol the right way up into the ZIP code it holds, of 5, 9 or 11 digits, without the check digit. Returns `null` if it is not one, not of one of `lengths`, or one digit over and over. */
export const readPostnet = (
  bars: string,
  lengths = POSTNET_LENGTHS
): string | null => readFramed(bars, lengths, 0);

/** Read a PLANET symbol into its 11 or 13 digits, likewise. */
export const readPlanet = (
  bars: string,
  lengths = PLANET_LENGTHS
): string | null => readFramed(bars, lengths, ALL_TALL);
