/**
 * Symbols made of narrow and wide that are sorted as a whole: Code 11, MSI and Telepen.
 *
 * Their characters say too little to be sorted one at a time. A digit of MSI differs from another by where one edge lies, and a character of Telepen can be narrow all through. But a whole symbol of any of them always has both sizes in both colours, and clear space before and after it. So the clear space is looked for first, and everything between is sorted by all of it.
 */

import {
  isInked,
  isPaper,
  lightOf,
  type Light,
  type Stretch
} from "../light.js";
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
  /** How wide a narrow element is on average, in pixels. */
  readonly narrow: number;
}

/**
 * Sort the runs from `at` to the next clear space, or `null` if they are not a symbol of narrow and wide between clear spaces.
 *
 * `length` runs open the symbol and are `modules` narrow elements wide at the most, which is what the clear space is judged by until the symbol has been sorted. `longest` is the most runs a symbol has. Without it a line made up of openings with no end to them would be walked to its end from every one.
 */
export const readFramed = (
  row: ScanRow,
  at: number,
  length: number,
  modules: number,
  longest: number
): Framed | null => {
  const { widths, edges, count } = row;
  if (at + length >= count) return null;
  const needed = (QUIET * (edges[at + length] - edges[at])) / modules;
  if (widths[at - 1] < needed) return null;

  const last = Math.min(count - 1, at + longest);
  let end = at + 1;
  while (end <= last && widths[end] < needed) end += 2;
  if (end > last || !measure(row, at, end - at, limits)) return null;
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
  const unit = sum / narrow;
  return isApart(row, at, end, QUIET * unit)
    ? { runs, end, narrow: unit }
    : null;
};

/** Narrow elements beside a bar that its own blur may darken. */
const BLURRED = 1.5;

/** How far the ink in a bar and the space beside it may be from what they are taken for, in narrow elements. Of the wrong readings of a soft symbol that were looked at, all were out by 0.3 or more, and of the right ones one in fifteen. */
const INK_MISFIT = 0.3;

/** Every bar with the space after it, and how much of the two is ink. */
const pairsOf = (
  { edges }: ScanRow,
  at: number,
  { runs, end, narrow }: Framed
): Stretch[] => {
  const wides = runs.split(`3`).length - 1;
  // How many narrow elements a wide one is, which is for whoever prints it to choose.
  const wide =
    ((edges[end] - edges[at]) / narrow - (runs.length - wides)) / wides;
  return Array.from({ length: runs.length >> 1 }, (_, i) => {
    const dark = runs[2 * i] === `3` ? wide : 1;
    const modules = dark + (runs[2 * i + 1] === `3` ? wide : 1);
    // None is beyond doubt, but a few that are wrong do not change what the others say of the light.
    return {
      from: at + 2 * i,
      runs: 2,
      modules,
      dark,
      sure: true,
      limit: INK_MISFIT
    };
  });
};

/**
 * Whether what is beside the runs from `at` up to `end` is paper, where a narrow element is `narrow` pixels.
 *
 * A bar too faint to be one of the runs can stand where the clear space should be. In a picture that is out of focus a narrow bar between two wide spaces is sometimes lighter than the threshold, and what is before it then passes for a whole symbol.
 */
export const isOnPaper = (
  { edges, count }: ScanRow,
  light: Light,
  at: number,
  end: number,
  narrow: number
): boolean => {
  const [near, far] = [narrow * BLURRED, narrow * QUIET];
  return (
    isPaper(light, Math.max(0, edges[at] - far), edges[at] - near) &&
    isPaper(light, edges[end] + near, Math.min(edges[count], edges[end] + far))
  );
};

/**
 * Whether the light says that the widths are not to be believed.
 *
 * `weighed` asks about the ink as well, for a symbology whose characters and check let a run that was misjudged through.
 */
export const isDoubted = (
  row: ScanRow,
  at: number,
  symbol: Framed,
  weighed: boolean
): boolean => {
  const light = lightOf(row, at, symbol.end);
  // A row of bits never had any.
  if (light === null) return false;
  const { end, narrow } = symbol;
  return (
    !isOnPaper(row, light, at, end, narrow) ||
    (weighed && !isInked(row, light, at, end, narrow, pairsOf(row, at, symbol)))
  );
};
