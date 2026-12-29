/**
 * GS1 DataBar Omnidirectional, on one row or on two.
 *
 * The stickers on loose fruit, and small packages that an EAN-13 does not fit. It always holds a fourteen-digit GTIN. Truncated DataBar is the same symbol cut shorter in height, so it reads here too. Stacked and Stacked Omnidirectional are its two halves one above the other. The limited and the expanded kind are laid out differently and have readers of their own.
 *
 * There are no quiet zones and no start pattern to look for. What marks it is two finders, each between two data characters, and the evidence is in how much has to hold at once: four characters whose widths must add up and have the right parity, two finders out of nine shapes, and a modulo 79 checksum that the finders themselves encode. On two rows there is nothing else, so where the rows are has to be right as well: see `stack.ts`.
 */

import type { ScanRow, Symbology, SymbologyMatch } from "../symbology.js";
import { checkDigit } from "../patterns.js";
import { stackOf, type StackedRow } from "../stack.js";
import {
  firstIn,
  isClear,
  isEachClear,
  isWholeRow,
  readCharacter,
  readFinder,
  type Character,
  type Kind
} from "./databar-characters.js";

/** Runs from the left guard bar, that is, from the first dark one. */
const LEFT_FINDER = 9;
const LEFT_INSIDE = 14;
const RIGHT_INSIDE = 22;
const RIGHT_FINDER = 30;
const RIGHT_OUTSIDE = 35;
const RIGHT_GUARD = 43;
const MINIMUM_RUNS = 45;
/** The right guard bar of the left half when it is printed by itself. In the right half there is a space more at either end. */
const HALF_GUARD = 22;

/** The nine finders. */
const FINDERS = [
  [11, 10, 3],
  [8, 10, 6],
  [6, 10, 8],
  [4, 10, 10],
  [9, 11, 5],
  [7, 11, 7],
  [5, 11, 9],
  [6, 12, 8],
  [4, 12, 10]
];

const OUTSIDE: Kind = {
  modules: 16,
  narrow: 1,
  deciding: 0,
  largest: 12,
  widest: [8, 6, 4, 3, 1],
  radix: [1, 10, 34, 70, 126],
  base: [0, 161, 961, 2015, 2715]
};
const INSIDE: Kind = {
  modules: 15,
  narrow: 0,
  deciding: 1,
  largest: 10,
  widest: [2, 4, 6, 8],
  radix: [4, 20, 48, 81],
  base: [0, 336, 1036, 1516]
};

/** What half a character adds to the checksum: its widths as digits in base nine. */
const portion = (elements: readonly number[], from: 0 | 1): number =>
  elements[from] +
  9 * elements[from + 2] +
  81 * elements[from + 4] +
  729 * elements[from + 6];

/** What the characters add to the checksum, the first of them being the one `first` in the symbol. */
const sumOf = (characters: readonly Character[], first: number): number =>
  characters.reduce(
    (sum, { elements }, i) =>
      sum +
      (portion(elements, 0) + 3 * portion(elements, 1)) * 4 ** (first + i),
    0
  );

/** The GTIN of four characters in the order left outside, left inside, right outside, right inside, or `null` where the finders do not spell the checksum. */
const gtinOf = (
  left: number,
  right: number,
  checksum: number,
  values: readonly number[]
): string | null => {
  // The two finders spell the checksum. Two of their eighty-one combinations are not used, so the numbering closes up over them.
  let expected = 9 * left + right;
  if (expected > 72) expected--;
  if (expected > 8) expected--;
  if (checksum % 79 !== expected) return null;

  let number =
    4_537_077 * (1597 * values[0] + values[1]) + 1597 * values[2] + values[3];
  // The first digit of fourteen possible says a 2D component is printed above. It is not part of the GTIN.
  if (number >= 1e13) number -= 1e13;
  if (number >= 1e13) return null;

  const digits = String(number).padStart(13, `0`);
  return digits + checkDigit(Array.from(digits, Number));
};

const NAMES = { format: `databar`, symbologyIdentifier: `]e0` } as const;
const CAUTION = 2;

/** Read the symbol on one row whose left guard bar is the run `at`, if one starts there. */
const readFrom = (row: ScanRow, at: number): SymbologyMatch | null => {
  const { edges } = row;

  const left = readFinder(row, at + LEFT_FINDER, 1, FINDERS);
  if (left === -1) return null;
  const right = readFinder(row, at + RIGHT_FINDER + 4, -1, FINDERS);
  if (right === -1) return null;

  const spanOf = (from: number, length: number): number =>
    edges[at + from + length] - edges[at + from];
  const leftUnit = spanOf(LEFT_FINDER, 5) / 15;
  const rightUnit = spanOf(RIGHT_FINDER, 5) / 15;

  // The guards are one module each. On the outside they run into whatever is beside the symbol, so only the bars can be checked.
  if (
    spanOf(0, 1) > 2 * leftUnit + 1 ||
    spanOf(RIGHT_GUARD, 1) > 2 * rightUnit + 1
  ) {
    return null;
  }

  const read: Character[] = [];
  for (const character of [
    readCharacter(row, at + 1, 1, OUTSIDE, leftUnit),
    readCharacter(row, at + LEFT_INSIDE + 7, -1, INSIDE, leftUnit),
    readCharacter(row, at + RIGHT_OUTSIDE + 7, -1, OUTSIDE, rightUnit),
    readCharacter(row, at + RIGHT_INSIDE, 1, INSIDE, rightUnit)
  ]) {
    if (character === null) return null;
    read.push(character);
  }

  const value = gtinOf(
    left,
    right,
    sumOf(read, 0),
    read.map((character) => character.value)
  );
  if (value === null || !isClear(row, read)) return null;
  return {
    ...NAMES,
    value,
    start: edges[at],
    end: edges[at + MINIMUM_RUNS],
    error: Math.abs(leftUnit / rightUnit - 1),
    caution: CAUTION,
    wanted: true
  };
};

/**
 * Read one of the two rows of a stacked symbol whose left guard bar is the run `at`, if one starts there.
 *
 * They are the two halves, with a guard on the inside as well. What was read comes out as which half it is, the finder, the sum towards the checksum, and the two values.
 */
const readHalf = (row: ScanRow, at: number): StackedRow | null => {
  const { count, edges, widths } = row;
  for (const half of [0, 1] as const) {
    // The left half starts light and ends dark, so a space comes after it, and in the other one before.
    const guard = at + HALF_GUARD + 2 * half;
    if (guard >= count) continue;
    const from = at + LEFT_FINDER + half;
    const finder =
      half === 0
        ? readFinder(row, from, 1, FINDERS)
        : readFinder(row, from + 4, -1, FINDERS);
    if (finder === -1) continue;

    const unit = (edges[from + 5] - edges[from]) / 15;
    if (
      !isWholeRow(row, at, guard, unit) ||
      widths[at] > 2 * unit + 1 ||
      widths[guard] > 2 * unit + 1 ||
      (half === 1 &&
        (widths[at + 1] > 2 * unit + 1 || widths[guard - 1] > 2 * unit + 1))
    ) {
      continue;
    }

    const [outer, inner] =
      half === 0
        ? [
            readCharacter(row, at + 1, 1, OUTSIDE, unit),
            readCharacter(row, from + 12, -1, INSIDE, unit)
          ]
        : [
            readCharacter(row, from + 12, -1, OUTSIDE, unit),
            readCharacter(row, at + 2, 1, INSIDE, unit)
          ];
    if (outer === null || inner === null) continue;
    const read = [outer, inner];
    if (!isEachClear(row, read)) continue;
    return {
      contents: [half, finder, sumOf(read, 2 * half), outer.value, inner.value],
      start: edges[at],
      end: edges[guard + 1],
      unit
    };
  }
  return null;
};

/** Read GS1 DataBar Omnidirectional and Truncated, and the same on two rows: Stacked and Stacked Omnidirectional. */
export const databar = (): Symbology => ({
  minimumRuns: MINIMUM_RUNS,
  read: (row) => firstIn(row, MINIMUM_RUNS, readFrom),
  stack: stackOf({
    minimumRuns: HALF_GUARD + 1,
    caution: CAUTION,
    read: (row) => firstIn(row, HALF_GUARD + 1, readHalf),
    join: ([top, bottom]) => {
      const [half, left, checksum, ...values] = top.contents;
      const [other, right, rest, ...others] = bottom.contents;
      if (half !== 0 || other !== 1 || top.backwards || bottom.backwards) {
        return null;
      }
      const value = gtinOf(left, right, checksum + rest, [
        ...values,
        ...others
      ]);
      return value === null ? null : { ...NAMES, value };
    }
  })
});
