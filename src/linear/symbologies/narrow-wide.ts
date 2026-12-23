/**
 * Characters made of narrow and wide: Interleaved 2 of 5, Code 39 and Codabar.
 *
 * Here a run is one of only two widths, so nothing has to be measured in modules, only sorted. Bars and spaces are sorted apart, because ink spreads: every bar gains what the space beside it loses, and one threshold over both would put a fat narrow bar among the wide ones.
 */

import type { ScanRow } from "../symbology.js";

/** The widest that still counts as narrow, for bars and for spaces. */
export interface Limits {
  bar: number;
  space: number;
}

/**
 * Find where narrow ends and wide begins, in the runs from `at`, or say there is no such place.
 *
 * What rejects a stretch of ordinary artwork is that its widths are not two sizes. The specifications put a wide element at two to three times a narrow one, so anything past four is something else, and bars and spaces come from the same printer, so they may differ but not by much.
 */
export const measure = (
  { widths }: ScanRow,
  at: number,
  length: number,
  limits: Limits
): boolean => {
  let barMin = Infinity;
  let barMax = 0;
  let spaceMin = Infinity;
  let spaceMax = 0;
  for (let i = 0; i < length; i++) {
    const width = widths[at + i];
    if (i % 2 === 0) {
      if (width < barMin) barMin = width;
      if (width > barMax) barMax = width;
    } else {
      if (width < spaceMin) spaceMin = width;
      if (width > spaceMax) spaceMax = width;
    }
  }

  // The `+ 1`s are the pixel an edge can be out by, which at two pixels a bar is half of it.
  if (barMax > 4 * (barMin + 1) || spaceMax > 4 * (spaceMin + 1)) return false;
  if (barMax > 3 * spaceMax || spaceMax > 3 * barMax) return false;
  if (barMin > 2 * (spaceMin + 1) || spaceMin > 2 * (barMin + 1)) return false;

  // Halfway, but never so close to narrow that a pixel of noise crosses it.
  limits.bar = Math.max((barMin + barMax) / 2, barMin * 1.5);
  limits.space = Math.max((spaceMin + spaceMax) / 2, spaceMin * 1.5);
  return true;
};

const limits: Limits = { bar: 0, space: 0 };

/**
 * The character in the runs from `at`, one bit per run, first run highest, 1 for wide. `-1` where they are not narrow and wide.
 */
export const wideBits = (row: ScanRow, at: number, length: number): number => {
  if (at + length > row.count || !measure(row, at, length, limits)) return -1;
  let bits = 0;
  for (let i = 0; i < length; i++) {
    const width = row.widths[at + i];
    const limit = i % 2 === 0 ? limits.bar : limits.space;
    if (width > limit * 2) return -1;
    bits = bits * 2 + (width > limit ? 1 : 0);
  }
  return bits;
};

/** Look up characters by their bits. */
export const bitTable = (
  alphabet: string,
  patterns: readonly number[]
): ReadonlyMap<number, string> =>
  new Map(patterns.map((bits, index) => [bits, alphabet[index]]));

/** What {@link readDiscrete} found. */
export interface DiscreteText {
  /** Every character, start and stop included. */
  readonly text: string;
  readonly end: number;
}

/**
 * Read a symbol whose characters stand apart, each with a narrow gap after it: Code 39 and Codabar.
 *
 * `isEnd` says whether a character opens or closes a symbol. Quiet zones are required on both sides, except where the frame itself ends: cutting a symbol short cannot make one of its data characters into a start or a stop, so a tight crop is not the danger it is for Interleaved 2 of 5.
 */
export const readDiscrete = (
  row: ScanRow,
  at: number,
  length: number,
  table: ReadonlyMap<number, string>,
  isEnd: (character: string) => boolean,
  quietShare: number
): DiscreteText | null => {
  const { widths, edges, count } = row;
  if (at + length > count) return null;
  let width = edges[at + length] - edges[at];
  if (at > 1 && widths[at - 1] < width * quietShare) return null;

  let text = table.get(wideBits(row, at, length)) ?? ``;
  if (text === `` || !isEnd(text)) return null;

  let cursor = at + length;
  for (;;) {
    // The gap carries no data and its width is loosely specified, but it is a gap and not a quiet zone.
    if (cursor + 1 + length > count || widths[cursor] > width / 2) return null;
    cursor++;

    const character = table.get(wideBits(row, cursor, length));
    if (character === undefined) return null;
    const current = edges[cursor + length] - edges[cursor];
    if (Math.abs(current - width) > width / 4 + 2) return null;
    width = current;
    text += character;
    cursor += length;
    if (isEnd(character)) break;
  }

  if (cursor + 1 < count && widths[cursor] < width * quietShare) return null;
  return { text, end: cursor };
};
