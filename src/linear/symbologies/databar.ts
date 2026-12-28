/**
 * GS1 DataBar Omnidirectional.
 *
 * The stickers on loose fruit, and small packages that an EAN-13 does not fit. It always holds a fourteen-digit GTIN. Truncated DataBar is the same symbol cut shorter in height, so it reads here too; the stacked, limited and expanded kinds are laid out differently and do not.
 *
 * There are no quiet zones and no start pattern to look for. What marks it is two finders, each between two data characters, and the evidence is in how much has to hold at once: four characters whose widths must add up and have the right parity, two finders out of nine shapes, and a modulo 79 checksum that the finders themselves encode.
 */

import type { ScanRow, Symbology, SymbologyMatch } from "../symbology.js";
import { checkDigit } from "../patterns.js";
import {
  isClear,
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

/** Read GS1 DataBar Omnidirectional and Truncated. */
export const databar = (): Symbology => {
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

    const characters = [
      readCharacter(row, at + 1, 1, OUTSIDE, leftUnit),
      readCharacter(row, at + LEFT_INSIDE + 7, -1, INSIDE, leftUnit),
      readCharacter(row, at + RIGHT_OUTSIDE + 7, -1, OUTSIDE, rightUnit),
      readCharacter(row, at + RIGHT_INSIDE, 1, INSIDE, rightUnit)
    ];

    let checksum = 0;
    const values: number[] = [];
    const read: Character[] = [];
    for (const [index, character] of characters.entries()) {
      if (character === null) return null;
      read.push(character);
      checksum +=
        (portion(character.elements, 0) + 3 * portion(character.elements, 1)) *
        4 ** index;
      values.push(character.value);
    }

    // The two finders spell the checksum. Two of their eighty-one combinations are not used, so the numbering closes up over them.
    let expected = 9 * left + right;
    if (expected > 72) expected--;
    if (expected > 8) expected--;
    if (checksum % 79 !== expected || !isClear(row, read)) return null;

    let number =
      4_537_077 * (1597 * values[0] + values[1]) + 1597 * values[2] + values[3];
    // The first digit of fourteen possible says a 2D component is printed above. It is not part of the GTIN.
    if (number >= 1e13) number -= 1e13;
    if (number >= 1e13) return null;

    const digits = String(number).padStart(13, `0`);
    return {
      value: digits + checkDigit(Array.from(digits, Number)),
      format: `databar`,
      symbologyIdentifier: `]e0`,
      start: edges[at],
      end: edges[at + MINIMUM_RUNS],
      error: Math.abs(leftUnit / rightUnit - 1),
      caution: 2,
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
