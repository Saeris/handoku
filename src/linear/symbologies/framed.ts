/**
 * Symbols made of narrow and wide that are sorted as a whole: Code 11, MSI and Telepen.
 *
 * Their characters say too little to be sorted one at a time. A digit of MSI differs from another by where one edge lies, and a character of Telepen can be narrow all through. But a whole symbol of any of them always has both sizes in both colours, and clear space before and after it. So the clear space is looked for first, and everything between is sorted by all of it.
 */

import { isApart } from "../quiet-zone.js";
import type { ScanRow } from "../symbology.js";
import {
  forget,
  isTwoSizes,
  measure,
  note,
  type Limits
} from "./narrow-wide.js";

/** Clear space on each side, in narrow elements. The descriptions of all three ask for ten or twelve, and a wide space has three. */
const QUIET = 6;

const limits: Limits = { bar: 0, space: 0 };

/** The runs between two clear spaces. */
export interface Framed {
  /** One character for each run, bar first: `1` for narrow and `3` for wide, which is how encoders spell them. */
  readonly runs: string;
  /** The clear space after the last one. */
  readonly end: number;
}

/**
 * Sort the runs from `at` to the next clear space, or `null` if they are not a symbol of narrow and wide between clear spaces.
 *
 * `length` runs open the symbol and are `modules` narrow elements wide at the most, which is what the clear space is judged by until the symbol has been sorted.
 */
export const readFramed = (
  row: ScanRow,
  at: number,
  length: number,
  modules: number
): Framed | null => {
  const { widths, edges, count } = row;
  if (at + length >= count) return null;
  const needed = (QUIET * (edges[at + length] - edges[at])) / modules;
  if (widths[at - 1] < needed) return null;

  let end = at + 1;
  while (end < count && widths[end] < needed) end += 2;
  if (end >= count || !measure(row, at, end - at, limits)) return null;
  forget();
  note(row, at, end - at, limits);
  if (!isTwoSizes()) return null;

  let runs = ``;
  let narrow = 0;
  let sum = 0;
  for (let i = at; i < end; i++) {
    const wide = widths[i] > (i % 2 === 1 ? limits.bar : limits.space);
    runs += wide ? `3` : `1`;
    if (wide) continue;
    narrow++;
    sum += widths[i];
  }
  return isApart(row, at, end, (QUIET * sum) / narrow) ? { runs, end } : null;
};
