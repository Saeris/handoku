/**
 * GS1 DataBar Expanded.
 *
 * On fresh food sold by weight, coupons and medicine: a GTIN and whatever goes with it, such as a weight, a price, a batch or a date, up to 74 digits or 41 letters.
 *
 * Where a label is too narrow for that it is stacked, with so many pairs to a row, and every row but the last as long as the first.
 *
 * It is a chain of pairs, each a finder between two data characters, with one guard bar at either end. There are two to eleven pairs, and the last may lack its second character. As with the other DataBars there is no clear space to ask for. The evidence is in how much has to hold at once. The first character says how many there are, and that says which finder has to be in every pair. Every character has to add up and have the right parity. A modulo 211 checksum covers all of them, and the bits have to spell a message to the end.
 */

import type { ScanRow, Symbology, SymbologyMatch } from "../symbology.js";
import { stackOf, type PlacedRow, type StackedRow } from "../stack.js";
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
import { readExpandedText } from "./databar-text.js";

/** Runs in a pair: a character, the finder and another character. */
const PAIR = 21;
const FINDER = 8;
/** Two pairs and the guards. */
const MINIMUM_RUNS = 2 * PAIR + 3;
/** Runs in a row of a stacked symbol that holds one character and its finder, and the guard bars. */
const SMALLEST_PART = FINDER + 5 + 2;
/** Characters in the smallest symbol and in the largest, the check character included. */
const FEWEST = 4;
const MOST = 22;
/** Pairs in the largest. */
const MOST_PAIRS = MOST / 2;

const KIND: Kind = {
  modules: 17,
  narrow: 0,
  deciding: 0,
  largest: 12,
  widest: [7, 5, 4, 3, 1],
  radix: [4, 20, 52, 104, 204],
  base: [0, 348, 1388, 2948, 3988]
};

/** The six finders, A to F. */
const FINDERS = [
  [9, 12, 5],
  [9, 10, 5],
  [7, 10, 7],
  [5, 10, 9],
  [8, 11, 6],
  [4, 11, 10]
];

/** Which finder is in each pair, by how many pairs there are, from two. Every other one is drawn backwards. */
const SEQUENCES = /* @__PURE__ */ (() =>
  [
    `AA`,
    `ABB`,
    `ACBD`,
    `AEBDC`,
    `AEBDDF`,
    `AEBDEFF`,
    `AABBCCDD`,
    `AABBCCDEE`,
    `AABBCCDEFF`,
    `AABBCDDEEFF`
  ].map((sequence) =>
    Array.from(sequence, (name) => `ABCDEF`.indexOf(name))
  ))();

/** The powers of three that weigh a character's elements in the checksum. Each combination of a finder, its direction and the side of it has eight of its own. */
const WEIGHTS: readonly number[] = /* @__PURE__ */ (() => {
  const weights = [1];
  while (weights.length < 23 * 8) {
    weights.push(((weights.at(-1) ?? 0) * 3) % 211);
  }
  return weights;
})();

/** Which weights the character on that side of a finder has, or `-1` for the one that is the check character itself. */
const groupOf = (finder: number, backwards: number, side: number): number =>
  (finder * 2 + backwards) * 2 + side - 1;

/** What a character adds to the checksum. */
const weigh = ({ elements }: Character, group: number): number =>
  elements.reduce(
    (sum, modules, i) => sum + modules * WEIGHTS[group * 8 + i],
    0
  );

/** How many characters there are, the check character included, by its value. */
const lengthOf = (check: number): number => Math.floor(check / 211) + FEWEST;

/** Twelve bits. The few values above are for the check character. */
const LARGEST = 0xfff;

/** The text in the characters after the check character. */
const textOf = (values: readonly number[]): string | null =>
  readExpandedText(
    values.map((value) => value.toString(2).padStart(12, `0`)).join(``),
    values.length + 1
  );

const NAMES = {
  format: `databar_expanded`,
  symbologyIdentifier: `]e0`
} as const;
const CAUTION = 2;

/** The run of the right guard bar, where the characters and finders end before `end`. An odd number of pairs ends light, and the guard bar is next. An even one ends dark, and a space comes first. */
const guardAfter = (end: number): number => (end % 2 === 1 ? end : end + 1);

/** Whether the guard after `end` can be one, being one module wide. */
const isGuard = (
  { count, widths }: ScanRow,
  end: number,
  unit: number
): boolean => {
  const guard = guardAfter(end);
  if (guard >= count) return false;
  for (let i = end; i <= guard; i++) {
    if (widths[i] > 2 * unit + 1) return false;
  }
  return true;
};

/** Pixels in a module, by the finder in the pair that starts at `start`. */
const unitAt = ({ edges }: ScanRow, start: number): number =>
  (edges[start + FINDER + 5] - edges[start + FINDER]) / 15;

/** Which of these finders is in the pair that starts at `start`. */
const finderAt = (
  row: ScanRow,
  start: number,
  backwards: number,
  finders: typeof FINDERS
): number =>
  readFinder(
    row,
    start + FINDER + 4 * backwards,
    backwards === 1 ? -1 : 1,
    finders
  );

/** The character on that side of the finder in the pair that starts at `start`. */
const characterAt = (
  row: ScanRow,
  start: number,
  side: number,
  unit: number
): Character | null =>
  readCharacter(
    row,
    side === 0 ? start : start + PAIR - 1,
    side === 0 ? 1 : -1,
    KIND,
    unit
  );

/** Read the symbol on one row whose left guard bar is the run `at`, if one starts there. */
const readFrom = (row: ScanRow, at: number): SymbologyMatch | null => {
  const { edges, widths } = row;

  // The guards are one module each. On the outside they run into whatever is beside the symbol, so only the bars can be checked.
  if (finderAt(row, at + 1, 0, [FINDERS[0]]) === -1) return null;
  const unit = unitAt(row, at + 1);
  if (widths[at] > 2 * unit + 1) return null;

  const check = characterAt(row, at + 1, 0, unit);
  if (check === null) return null;
  const characters = lengthOf(check.value);
  if (characters > MOST) return null;

  const sequence = SEQUENCES[Math.ceil(characters / 2) - 2];
  const end = at + 1 + characters * 8 + sequence.length * 5;
  const lastUnit = unitAt(row, at + 1 + (sequence.length - 1) * PAIR);
  if (!isGuard(row, end, lastUnit)) return null;

  const read: Character[] = [];
  let checksum = 0;
  for (const [pair, finder] of sequence.entries()) {
    const backwards = pair % 2;
    const start = at + 1 + pair * PAIR;
    if (finderAt(row, start, backwards, [FINDERS[finder]]) === -1) return null;

    for (const side of [0, 1]) {
      const index = pair * 2 + side;
      if (index === 0 || index === characters) continue;
      const character = characterAt(row, start, side, unitAt(row, start));
      if (character === null || character.value > LARGEST) return null;
      read.push(character);
      checksum += weigh(character, groupOf(finder, backwards, side));
    }
  }
  if (checksum % 211 !== check.value % 211 || !isClear(row, [check, ...read])) {
    return null;
  }

  const value = textOf(read.map((character) => character.value));
  if (value === null) return null;
  return {
    ...NAMES,
    value,
    start: edges[at],
    end: edges[guardAfter(end) + 1],
    error: Math.abs(unit / lastUnit - 1),
    caution: CAUTION,
    wanted: true
  };
};

/**
 * Read one of the rows of a stacked symbol whose left guard bar is the run `at`, if one starts there.
 *
 * A line can start a row in every pair of another, so what one start may cost is bounded by the pairs a symbol can have, and the clock is looked at before each of them.
 *
 * It holds as many pairs as there are up to the guard bar with clear space after it. What was read comes out as whether the first pair is a backwards one, the sum towards the checksum, how many characters there are, their values, and the finders.
 */
const readPart = (
  row: ScanRow,
  at: number,
  spent: () => boolean
): StackedRow | null => {
  const { count, edges, widths } = row;

  for (const first of [0, 1]) {
    // A backwards pair starts dark, so there is a space between it and the guard bar.
    const from = at + 1 + first;
    const read: Character[] = [];
    const finders: number[] = [];
    let checksum = 0;
    let end = from;
    let unit = 0;

    // Until something is not a finder with a character before it.
    for (
      let start = from;
      start + FINDER + 5 < count && finders.length < MOST_PAIRS;
      start += PAIR
    ) {
      const backwards = (first + finders.length) % 2;
      const finder = finderAt(row, start, backwards, FINDERS);
      if (finder === -1) break;
      if (spent()) return null;
      unit = unitAt(row, start);
      const left = characterAt(row, start, 0, unit);
      if (left === null) break;
      finders.push(finder);
      read.push(left);
      const group = groupOf(finder, backwards, 0);
      if (group >= 0) checksum += weigh(left, group);
      if (group >= 0 && left.value > LARGEST) return null;
      end = start + FINDER + 5;

      const right =
        start + PAIR < count ? characterAt(row, start, 1, unit) : null;
      if (right === null || right.value > LARGEST) break;
      read.push(right);
      checksum += weigh(right, groupOf(finder, backwards, 1));
      end = start + PAIR;
    }

    const guard = guardAfter(end);
    if (
      finders.length === 0 ||
      !isGuard(row, end, unit) ||
      !isWholeRow(row, at, guard, unit) ||
      widths[at] > 2 * unit + 1 ||
      (first === 1 && widths[at + 1] > 2 * unit + 1) ||
      !isEachClear(row, read)
    ) {
      continue;
    }
    return {
      contents: [
        first,
        checksum % 211,
        read.length,
        ...read.map((character) => character.value),
        ...finders
      ],
      start: edges[at],
      end: edges[guard + 1],
      unit
    };
  }
  return null;
};

/** Put the rows of a stacked symbol together, if they are all of one. */
const joinParts = (rows: readonly PlacedRow[]): string | null => {
  const values: number[] = [];
  const finders: number[] = [];
  let checksum = 0;
  let width = 0;
  for (const [index, { contents, backwards }] of rows.entries()) {
    const [first, sum, length, ...read] = contents;
    const own = read.slice(length);
    // Every row holds as many pairs as the first, except that the last can have fewer. Where that is an even number every other row is printed from right to left, except for a last one with an odd number, which would begin with the wrong colour.
    if (index === 0) width = own.length;
    if (
      first !== finders.length % 2 ||
      backwards !== (width % 2 === 0 && index % 2 === 1 && own.length % 2 === 0)
    ) {
      return null;
    }
    values.push(...read.slice(0, length));
    finders.push(...own);
    checksum += sum;
  }

  const [check, ...data] = values;
  const sequence = SEQUENCES[Math.ceil(lengthOf(check) / 2) - 2] ?? [];
  return lengthOf(check) === values.length &&
    checksum % 211 === check % 211 &&
    sequence.join(",") === finders.join(",")
    ? textOf(data)
    : null;
};

/** Read GS1 DataBar Expanded, on one row or stacked. */
export const databarExpanded = (): Symbology => ({
  minimumRuns: MINIMUM_RUNS,
  read: (row) => firstIn(row, MINIMUM_RUNS, readFrom),
  stack: stackOf({
    minimumRuns: SMALLEST_PART,
    caution: CAUTION,
    read: (row, spent) =>
      firstIn(row, SMALLEST_PART, (line, at) => readPart(line, at, spent)),
    join: (rows) => {
      const value = joinParts(rows);
      return value === null ? null : { ...NAMES, value };
    }
  })
});
