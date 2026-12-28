/**
 * GS1 DataBar Limited.
 *
 * On things too small for the others, medicine above all. A fourteen-digit GTIN that starts with 0 or 1, in two long characters with a check character between them and one guard bar at either end.
 *
 * It has no finder, and that makes it the one of the family that bars of another kind can pass for. The check character is one out of 89, spelt by a pattern that has to be one of those 89, and the characters have to add up and have the right parity. That is not enough by itself: a whole ITF is one in some way about once in 500,000 and a whole DataBar once in five million. Two things tell those apart. Their bars are not whole modules of this symbol, so the widths chosen for them fit badly. And they have something on a side where this one has paper: since pieces of a UPC-A were read as it, a symbol has to have five modules of clear space on its right.
 *
 * The rules are from public descriptions of ISO/IEC 24724 and from encoders and readers. The standard itself was not consulted.
 */

import type { ScanRow, Symbology, SymbologyMatch } from "../symbology.js";
import { checkDigit } from "../patterns.js";
import {
  isClear,
  MARGIN,
  misfitIn,
  rankOf,
  readElements,
  type Elements
} from "./databar-characters.js";

/** Runs in each of the three characters. */
const RUNS = 14;
const CHECK = 1 + RUNS;
const RIGHT = CHECK + RUNS;
const GUARD = RIGHT + RUNS;
/** From one guard bar to the other. */
const MINIMUM_RUNS = GUARD + 2;

const DATA_MODULES = 26;
const CHECK_MODULES = 18;
const MODULES = 2 * DATA_MODULES + CHECK_MODULES;

/** Clear space on the right, in modules. It is five, and half a one is what ink may spread. */
const CLEAR = 4.5;
/**
 * And on the left, where the standard asks for none, from other bars. The guard of an EAN-8 with another EAN-8 to its right makes a Limited to the hundredth of a module, one in 200,000 times, and the space inside a guard is one module.
 */
const BESIDE = 2;
/** The same from the edge of the frame, where there are no other bars to be a piece of. One module, less what ink may spread. */
const CROPPED = 0.75;

/** Runs of a character and distances between its edges of the same kind, which is what {@link misfitIn} adds up. */
const TERMS = 2 * RUNS - 1;
/** Squared pixels that rounding an edge to one is worth, for each of those. */
const ROUNDING = 0.3;
/** Squared modules that the light and the print are worth, and the most that both may come to. */
const UNEVEN = 0.06;
const WORST = 0.09;

/** The groups of data characters: modules in the first, third and so on, the widest of those, how many values the others have, and the first value. */
const GROUPS = [
  [17, 6, 28, 0],
  [13, 5, 728, 183_064],
  [9, 3, 6454, 820_064],
  [15, 5, 203, 1_000_776],
  [11, 4, 2408, 1_491_021],
  [19, 8, 1, 1_979_845],
  [7, 1, 16_632, 1_996_939]
];
/** Values of the right character for one of the left. */
const RADIX = 2_013_571;
/** Added to the number when a 2D component is printed above. */
const LINKED = 2_015_133_531_096;

/** Which of the 441 patterns of a check character stand for a remainder, in order, as first and last of each stretch. */
const CHECKS: ReadonlyMap<number, number> = /* @__PURE__ */ (() =>
  new Map(
    [
      [0, 43],
      [45, 45],
      [52, 52],
      [57, 57],
      [63, 66],
      [73, 79],
      [82, 82],
      [126, 130],
      [132, 132],
      [141, 146],
      [210, 217],
      [220, 220],
      [316, 320],
      [322, 323],
      [326, 326],
      [337, 337]
    ]
      .flatMap(([first, last]) =>
        Array.from({ length: last - first + 1 }, (_, i) => first + i)
      )
      .map((pattern, remainder) => [pattern, remainder] as const)
  ))();

const every = (elements: readonly number[], from: 0 | 1): number[] =>
  elements.filter((_, index) => index % 2 === from);

/**
 * What can be wrong with a data character that the checksum does not see: a module or two taken from some elements and given to others, so that the sum of the weights changes by a multiple of 89.
 *
 * There are nineteen such changes and their opposites. In 3 million symbols read at 1 to 2.2 pixels per module, 3 were wrong in one of these ways before they were looked for.
 */
const unseenChanges = (): number[][] => {
  const weights = [1];
  while (weights.length < RUNS) weights.push(((weights.at(-1) ?? 0) * 3) % 89);
  const moves = weights.flatMap((gained, to) =>
    weights.map((lost, from) => ({ to, from, by: gained - lost }))
  );

  const changes = new Map<string, number[]>();
  for (const first of moves) {
    for (const second of moves) {
      if ((first.by + second.by) % 89 !== 0) continue;
      const change = weights.map(() => 0);
      for (const { to, from } of [first, second]) {
        change[to]++;
        change[from]--;
      }
      // The first, third and so on add up to an odd number in every character.
      const odd = every(change, 0).reduce((total, by) => total + by, 0);
      if (odd % 2 === 0 && change.some((by) => by !== 0)) {
        changes.set(change.join(","), change);
      }
    }
  }
  return [...changes.values()];
};

/** The value of a data character, or `null` where the widths are not one. */
const valueOf = (elements: readonly number[]): number | null => {
  const odd = every(elements, 0);
  const total = odd.reduce((sum, width) => sum + width, 0);
  const group = GROUPS.find(([modules]) => modules === total);
  if (group === undefined) return null;
  const [, widest, radix, base] = group;
  const oddRank = rankOf(odd, widest, false);
  const evenRank = rankOf(every(elements, 1), 9 - widest, true);
  return oddRank === null || evenRank === null
    ? null
    : base + oddRank * radix + evenRank;
};

/** The remainder a check character stands for, or `undefined` where the widths are not one. */
const remainderOf = (elements: readonly number[]): number | undefined => {
  // The last two are always one module each, and not counted.
  const spaces = rankOf(every(elements, 0).slice(0, -1), 3, false);
  const bars = rankOf(every(elements, 1).slice(0, -1), 3, false);
  if (
    spaces === null ||
    bars === null ||
    elements[RUNS - 2] !== 1 ||
    elements[RUNS - 1] !== 1
  ) {
    return undefined;
  }
  return CHECKS.get(spaces * 21 + bars);
};

/**
 * Whether the widths chosen for each character are as near to the ones in the row as they would be if it were one.
 *
 * Bars of another kind are not whole modules of this symbol, and stay a tenth of a squared module or more from the nearest ones, whatever size they are printed. Those of a true one are only out by what rounding, blur and ink make of them, and the first of those is less of a module the larger the symbol is. So the limit gets tighter with the size.
 */
const isFitting = (row: ScanRow, read: readonly Elements[]): boolean => {
  const misfit = misfitIn(row, read);
  return read.every((character) => {
    const { elements, unit } = character;
    const limit = Math.min(WORST, ROUNDING / unit ** 2 + UNEVEN);
    return misfit(character, elements) / unit ** 2 / TERMS <= limit;
  });
};

/** Read GS1 DataBar Limited. */
export const databarLimited = (): Symbology => {
  const unseen = unseenChanges();

  /** Whether each data character fits better by enough than any the checksum takes for it. */
  const isAlone = (row: ScanRow, read: readonly Elements[]): boolean => {
    const misfit = misfitIn(row, read);
    return [read[0], read[2]].every((character) => {
      const { elements } = character;
      const own = misfit(character, elements);
      return unseen.every((change) => {
        const moved = elements.map((modules, i) => modules + change[i]);
        return (
          moved.some((modules) => modules < 1) ||
          misfit(character, moved) - own >= MARGIN
        );
      });
    });
  };

  const readFrom = (row: ScanRow, at: number): SymbologyMatch | null => {
    const { edges, widths } = row;
    const unit = (edges[at + GUARD] - edges[at + 1]) / MODULES;
    if (
      widths[at - 1] < (at === 1 ? CROPPED : BESIDE) * unit ||
      widths[at + MINIMUM_RUNS] < CLEAR * unit ||
      widths[at] > 2 * unit + 1 ||
      widths[at + GUARD] > 2 * unit + 1 ||
      widths[at + GUARD + 1] > 2 * unit + 1
    ) {
      return null;
    }

    const read: Elements[] = [];
    for (const [from, modules] of [
      [1, DATA_MODULES],
      [CHECK, CHECK_MODULES],
      [RIGHT, DATA_MODULES]
    ]) {
      const own = (edges[at + from + RUNS] - edges[at + from]) / modules;
      if (Math.abs(own / unit - 1) > 0.1) return null;
      const elements = readElements(row, at + from, 1, RUNS, modules, 1);
      if (elements === null) return null;
      read.push({ elements, from: at + from, step: 1, unit: own });
    }

    const [left, check, right] = read;
    const remainder = remainderOf(check.elements);
    if (remainder === undefined) return null;
    let checksum = 0;
    let weight = 1;
    for (const modules of [...left.elements, ...right.elements]) {
      checksum += modules * weight;
      weight = (weight * 3) % 89;
    }
    if (
      checksum % 89 !== remainder ||
      !isFitting(row, read) ||
      !isClear(row, read) ||
      !isAlone(row, read)
    ) {
      return null;
    }

    const [high, low] = [valueOf(left.elements), valueOf(right.elements)];
    if (high === null || low === null) return null;
    let number = high * RADIX + low;
    if (number >= LINKED) number -= LINKED;
    if (number >= 2e12) return null;

    const digits = String(number).padStart(13, `0`);
    return {
      value: digits + checkDigit(Array.from(digits, Number)),
      format: `databar_limited`,
      symbologyIdentifier: `]e0`,
      start: edges[at],
      end: edges[at + MINIMUM_RUNS],
      error: Math.abs(left.unit / right.unit - 1),
      caution: 2,
      wanted: true
    };
  };

  return {
    minimumRuns: MINIMUM_RUNS,
    read: (row) => {
      for (let at = 1; at + MINIMUM_RUNS < row.count; at += 2) {
        const match = readFrom(row, at);
        if (match !== null) return match;
      }
      return null;
    }
  };
};
