/**
 * GS1 DataBar Expanded.
 *
 * On fresh food sold by weight, coupons and medicine: a GTIN and whatever goes with it, such as a weight, a price, a batch or a date, up to 74 digits or 41 letters.
 *
 * It is a chain of pairs, each a finder between two data characters, with one guard bar at either end. There are two to eleven pairs, and the last may lack its second character. As with the other DataBars there is no clear space to ask for. The evidence is in how much has to hold at once. The first character says how many there are, and that says which finder has to be in every pair. Every character has to add up and have the right parity. A modulo 211 checksum covers all of them, and the bits have to spell a message to the end.
 */

import type { ScanRow, Symbology, SymbologyMatch } from "../symbology.js";
import {
  isClear,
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
/** Characters in the smallest symbol and in the largest, the check character included. */
const FEWEST = 4;
const MOST = 22;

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
const SEQUENCES = [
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
].map((sequence) => Array.from(sequence, (name) => `ABCDEF`.indexOf(name)));

/** The powers of three that weigh a character's elements in the checksum. Each combination of a finder, its direction and the side of it has eight of its own. */
const WEIGHTS: readonly number[] = /* @__PURE__ */ (() => {
  const weights = [1];
  while (weights.length < 23 * 8) {
    weights.push(((weights.at(-1) ?? 0) * 3) % 211);
  }
  return weights;
})();

/** Read the symbol whose left guard bar is the run `at`, if one starts there. */
const readFrom = (row: ScanRow, at: number): SymbologyMatch | null => {
  const { count, edges, widths } = row;

  const unitOf = (pair: number): number => {
    const from = at + 1 + pair * PAIR + FINDER;
    return (edges[from + 5] - edges[from]) / 15;
  };

  // The guards are one module each. On the outside they run into whatever is beside the symbol, so only the bars can be checked.
  if (readFinder(row, at + 1 + FINDER, 1, [FINDERS[0]]) === -1) return null;
  if (widths[at] > 2 * unitOf(0) + 1) return null;

  const check = readCharacter(row, at + 1, 1, KIND, unitOf(0));
  if (check === null) return null;
  const characters = Math.floor(check.value / 211) + FEWEST;
  if (characters > MOST) return null;

  const sequence = SEQUENCES[Math.ceil(characters / 2) - 2];
  const end = at + 1 + characters * 8 + sequence.length * 5;
  // An odd number of pairs ends light, and the guard bar is next. An even one ends dark, and a space comes first.
  const guard = end % 2 === 1 ? end : end + 1;
  if (guard >= count) return null;
  const lastUnit = unitOf(sequence.length - 1);
  for (let i = end; i <= guard; i++) {
    if (widths[i] > 2 * lastUnit + 1) return null;
  }

  const read: Character[] = [check];
  let checksum = 0;
  let bits = ``;
  for (const [pair, finder] of sequence.entries()) {
    const backwards = pair % 2;
    const start = at + 1 + pair * PAIR;
    if (
      readFinder(
        row,
        start + FINDER + (backwards === 1 ? 4 : 0),
        backwards === 1 ? -1 : 1,
        [FINDERS[finder]]
      ) === -1
    ) {
      return null;
    }

    for (const side of [0, 1] as const) {
      const index = pair * 2 + side;
      if (index === 0 || index === characters) continue;
      const character = readCharacter(
        row,
        side === 0 ? start : start + PAIR - 1,
        side === 0 ? 1 : -1,
        KIND,
        unitOf(pair)
      );
      // Twelve bits. The few values above are for the check character.
      if (character === null || character.value > 0xfff) return null;
      read.push(character);
      bits += character.value.toString(2).padStart(12, `0`);
      const weights = ((finder * 2 + backwards) * 2 + side - 1) * 8;
      for (const [i, modules] of character.elements.entries()) {
        checksum += modules * WEIGHTS[weights + i];
      }
    }
  }
  if (checksum % 211 !== check.value % 211 || !isClear(row, read)) {
    return null;
  }

  const value = readExpandedText(bits, characters);
  if (value === null) return null;
  return {
    value,
    format: `databar_expanded`,
    symbologyIdentifier: `]e0`,
    start: edges[at],
    end: edges[guard + 1],
    error: Math.abs(unitOf(0) / lastUnit - 1),
    caution: 2,
    wanted: true
  };
};

/** Read GS1 DataBar Expanded. */
export const databarExpanded = (): Symbology => ({
  minimumRuns: MINIMUM_RUNS,
  read: (row) => {
    for (let at = 1; at + MINIMUM_RUNS <= row.count; at += 2) {
      const match = readFrom(row, at);
      if (match !== null) return match;
    }
    return null;
  }
});
