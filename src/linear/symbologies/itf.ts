/**
 * Interleaved 2 of 5, and ITF-14 on shipping cases.
 *
 * The classic false positive. The start pattern is four narrow elements and the stop pattern three elements, both of which occur all over any other barcode. There is no check digit in the symbology itself, no fixed length, and every even number of digits is a valid symbol. So a line that crosses only part of a longer one, or a stretch of something that is not ITF at all, decodes as a shorter number with nothing wrong with it.
 *
 * The defences, all of them on unless the caller says otherwise:
 *
 * - **Length.** Only fourteen digits, which is what a shipping case carries. ZXing accepts 6, 8, 10, 12, 14 and anything longer; ZBar anything from 6. Both of those let a partial read through.
 * - **Check digit.** At fourteen digits there is one, by the GS1 rule, so it is required. ZXing does not look.
 * - **Quiet zones.** On both sides, and wider than most of the others ask for.
 * - **Agreement.** Twice as many rows as an EAN-13.
 */

import { isApart } from "../quiet-zone.js";
import type { ScanRow, Symbology, SymbologyMatch } from "../symbology.js";
import { isValid } from "../patterns.js";
import {
  forget,
  isTwoSizes,
  measure,
  note,
  type Limits
} from "./narrow-wide.js";

/** Five elements to a digit, two of them wide, weighted 1, 2, 4, 7 and nothing. Zero comes out as eleven. */
const WEIGHTS = [1, 2, 4, 7, 0];
/** Two digits, one in the bars and one in the spaces between them. */
const PAIR = 10;

/** Options for {@link itf}. */
export interface ItfOptions {
  /**
   * How many digits a symbol may have. Fourteen by default, and nothing else.
   *
   * Name the lengths in use where they are known, and only those: every one added is another length a longer symbol can be misread as.
   */
  lengths?: readonly number[];
  /**
   * Whether the last digit must be a valid GS1 check digit.
   *
   * By default it must at fourteen digits and need not at any other length, because fourteen is the one length whose standard has one. `true` requires it at every length, which is worth doing wherever it holds.
   */
  checkDigit?: boolean;
}

/** Read Interleaved 2 of 5. */
export const itf = ({
  lengths = [14],
  checkDigit
}: ItfOptions = {}): Symbology => {
  if (
    lengths.length === 0 ||
    lengths.some(
      (length) =>
        !Number.isSafeInteger(length) || length < 2 || length % 2 !== 0
    )
  ) {
    throw new RangeError(
      `handoku: itf lengths must be even numbers of digits, got ${lengths.join(`, `) || `none`}`
    );
  }

  const allowed = new Set(lengths);
  const minimumRuns = 4 + Math.min(...lengths) * 5 + 3;
  const longest = Math.max(...lengths);
  const limits: Limits = { bar: 0, space: 0 };

  /** The two digits interleaved in the ten runs from `at`, or `-1`. Leaves the narrow limits it used behind. */
  const readPair = (row: ScanRow, at: number): number => {
    if (at + PAIR > row.count || !measure(row, at, PAIR, limits)) return -1;
    const digits = [0, 0];
    const wide = [0, 0];
    for (let i = 0; i < PAIR; i++) {
      const side = i % 2;
      const limit = side === 0 ? limits.bar : limits.space;
      const width = row.widths[at + i];
      if (width > limit * 2) return -1;
      if (width <= limit) continue;
      wide[side]++;
      digits[side] += WEIGHTS[i >> 1];
    }
    if (wide[0] !== 2 || wide[1] !== 2) return -1;
    note(row, at, PAIR, limits);
    return (digits[0] % 11) * 10 + (digits[1] % 11);
  };

  const readFrom = (row: ScanRow, at: number): SymbologyMatch | null => {
    const { widths, edges, count } = row;

    // Four narrow elements, with a quiet zone before them. ZXing-C++ and ZBar both settle for about six narrow widths where the specification asks for ten.
    const narrow = (edges[at + 4] - edges[at]) / 4;
    if (widths[at - 1] < narrow * 6) return null;

    forget();
    let cursor = at + 4;
    let pair = readPair(row, cursor);
    if (pair === -1) return null;
    for (let i = 0; i < 4; i++) {
      if (widths[at + i] > (i % 2 === 0 ? limits.bar : limits.space)) {
        return null;
      }
    }

    let value = ``;
    let previous = edges[cursor + PAIR] - edges[cursor];
    while (pair !== -1 && value.length < longest) {
      const current = edges[cursor + PAIR] - edges[cursor];
      // A pair is always as wide as the last one: two wide and three narrow, twice.
      if (Math.abs(current - previous) > previous / 5 + 2) return null;
      previous = current;
      value += String(pair).padStart(2, `0`);
      cursor += PAIR;
      const { bar, space } = limits;
      pair = readPair(row, cursor);
      // The stop pattern is measured against the last pair that read.
      if (pair === -1) Object.assign(limits, { bar, space });
    }

    // Wide bar, narrow space, narrow bar, and then nothing.
    if (cursor + 3 >= count) return null;
    if (
      widths[cursor] <= limits.bar ||
      widths[cursor + 1] > limits.space ||
      widths[cursor + 2] > limits.bar ||
      !isApart(row, at, cursor + 3, narrow * 6)
    ) {
      return null;
    }

    if (!allowed.has(value.length) || !isTwoSizes()) return null;
    const valid = isValid(Array.from(value, Number));
    if (!valid && (checkDigit ?? value.length === 14)) return null;

    return {
      value,
      format: `itf`,
      symbologyIdentifier: valid ? `]I1` : `]I0`,
      start: edges[at],
      end: edges[cursor + 3],
      error: 1 / value.length,
      caution: 4,
      wanted: true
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
