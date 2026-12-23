/**
 * GS1 DataBar Omnidirectional.
 *
 * The stickers on loose fruit, and small packages that an EAN-13 does not fit. It always holds a fourteen-digit GTIN. Truncated DataBar is the same symbol cut shorter in height, so it reads here too; the stacked, limited and expanded kinds are laid out differently and do not.
 *
 * There are no quiet zones and no start pattern to look for. What marks it is two finders, each between two data characters, and the evidence is in how much has to hold at once: four characters whose widths must add up and have the right parity, two finders out of nine shapes, and a modulo 79 checksum that the finders themselves encode.
 */

import type { ScanRow, Symbology, SymbologyMatch } from "../symbology.js";
import { checkDigit } from "../patterns.js";

/** Runs from the left guard bar, that is, from the first dark one. */
const LEFT_FINDER = 9;
const LEFT_INSIDE = 14;
const RIGHT_INSIDE = 22;
const RIGHT_FINDER = 30;
const RIGHT_OUTSIDE = 35;
const RIGHT_GUARD = 43;
const MINIMUM_RUNS = 45;

/** The nine finders, as sums of neighbouring elements, which is how they are compared. */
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

/** One of the two kinds of data character, from ISO/IEC 24724 tables 2 and 3. */
interface Kind {
  readonly modules: number;
  /** Groups are numbered by how much of the character the elements that decide them take. */
  readonly largest: number;
  /** Widest element among those at even positions, by group; the others may be up to nine less that. */
  readonly widest: readonly number[];
  /** How many values the faster-counting half of the character has, by group. */
  readonly radix: readonly number[];
  /** The first value in each group. */
  readonly base: readonly number[];
}

const OUTSIDE: Kind = {
  modules: 16,
  largest: 12,
  widest: [8, 6, 4, 3, 1],
  radix: [1, 10, 34, 70, 126],
  base: [0, 161, 961, 2015, 2715]
};
const INSIDE: Kind = {
  modules: 15,
  largest: 10,
  widest: [2, 4, 6, 8],
  radix: [4, 20, 48, 81],
  base: [0, 336, 1036, 1516]
};

/**
 * Where four widths come in the list of all the ways to divide their total, in order.
 *
 * That is all the value of half a character is. The specification computes it with binomials; counting reaches the same number, and no list here has more than a few hundred entries. `null` where the widths are not in the list.
 */
const rankOf = (
  widths: readonly number[],
  widest: number,
  needsNarrow: boolean
): number | null => {
  const total = widths[0] + widths[1] + widths[2] + widths[3];
  let rank = 0;
  for (let a = 1; a <= widest; a++) {
    for (let b = 1; b <= widest; b++) {
      for (let c = 1; c <= widest; c++) {
        const d = total - a - b - c;
        if (d < 1 || d > widest) continue;
        if (needsNarrow && a > 1 && b > 1 && c > 1 && d > 1) continue;
        if (a === widths[0] && b === widths[1] && c === widths[2]) return rank;
        rank++;
      }
    }
  }
  return null;
};

interface Character {
  readonly value: number;
  readonly checksum: number;
  /** Modules in each of the eight runs, and where they are in the row. */
  readonly elements: readonly number[];
  readonly from: number;
  readonly step: 1 | -1;
  readonly unit: number;
}

/** What half a character adds to the checksum: its widths as digits in base nine. */
const portion = (half: readonly number[]): number =>
  half[0] + 9 * half[1] + 81 * half[2] + 729 * half[3];

/** Read the eight runs starting at `from` and going in the direction of `step`. */
const readCharacter = (
  { widths }: ScanRow,
  from: number,
  step: 1 | -1,
  kind: Kind,
  unit: number
): Character | null => {
  const { modules } = kind;
  let total = 0;
  for (let i = 0; i < 8; i++) total += widths[from + i * step];
  // As wide, per module, as the finder beside it.
  if (Math.abs(total / modules / unit - 1) > 0.1) return null;

  // Edge to edge, so that spread ink cancels, which leaves one unknown: how much the bars have in common. It is settled by a rule of the symbology, that one half of the elements always includes a single module.
  const inside = kind === INSIDE;
  const elements = [inside ? 8 : 1];
  let sum = elements[0];
  for (let i = 0; i < 6; i++) {
    const edge = Math.round(
      ((widths[from + i * step] + widths[from + (i + 1) * step]) * modules) /
        total
    );
    elements.push(edge - elements[i]);
    sum += elements[i + 1];
  }
  elements.push(modules - sum);

  const parity = inside ? 0 : 1;
  const excess =
    Math.min(
      elements[parity],
      elements[parity + 2],
      elements[parity + 4],
      elements[parity + 6]
    ) - 1;
  for (let i = 0; i < 8; i++) {
    elements[i] += i % 2 === parity ? -excess : excess;
    if (elements[i] < 1) return null;
  }

  const odd = elements.filter((_, index) => index % 2 === 0);
  const even = elements.filter((_, index) => index % 2 === 1);
  const deciding = inside ? even : odd;
  const size = deciding[0] + deciding[1] + deciding[2] + deciding[3];
  const group = (kind.largest - size) / 2;
  if (!Number.isInteger(group) || group < 0 || size < 4) return null;

  const widest = kind.widest[group];
  const oddRank = rankOf(odd, widest, inside);
  const evenRank = rankOf(even, 9 - widest, !inside);
  if (oddRank === null || evenRank === null) return null;

  return {
    value:
      kind.base[group] +
      (inside
        ? evenRank * kind.radix[group] + oddRank
        : oddRank * kind.radix[group] + evenRank),
    checksum: portion(odd) + 3 * portion(even),
    elements,
    from,
    step,
    unit: total / modules
  };
};

/**
 * How much better the characters read have to fit than another set that could be meant, in squared pixels.
 *
 * The checksum is only modulo 79 and the finders that spell it are read with a tolerance, so wrong numbers pass. In 6 million symbols at 1 to 2.2 pixels per module 178 did without this, 3 at 8 and none here, and no photograph is lost.
 */
const MARGIN = 12;

/**
 * Whether the characters can be told from their nearest neighbours.
 *
 * The nearest have two edges moved by a module, because one alone would make the odd elements add up to an odd number, which none does. The two characters with the closest neighbours decide, as in the other symbologies.
 */
const isClear = (
  { widths }: ScanRow,
  characters: readonly Character[]
): boolean => {
  const isBar = ({ from, step }: Character, i: number): boolean =>
    (from + i * step) % 2 === 1;

  // How much wider than drawn a bar is.
  let growth = 0;
  for (const character of characters) {
    const { elements, from, step, unit } = character;
    for (const [i, modules] of elements.entries()) {
      if (isBar(character, i)) {
        growth += widths[from + i * step] - modules * unit;
      }
    }
  }
  growth /= characters.length * 4;

  const leads = characters.map((character) => {
    const { elements, from, step, unit } = character;
    const measured = elements.map(
      (_, i) =>
        widths[from + i * step] - (isBar(character, i) ? growth : -growth)
    );
    const misfit = (modules: readonly number[]): number => {
      let sum = 0;
      let previous = 0;
      for (const [i, width] of measured.entries()) {
        const off = width - modules[i] * unit;
        sum += off ** 2;
        if (i > 0) sum += (off + previous) ** 2;
        previous = off;
      }
      return sum;
    };

    const own = misfit(elements);
    let lead = Infinity;
    for (let first = 0; first < 6; first++) {
      for (let second = first + 1; second < 7; second++) {
        for (const [a, b] of [
          [1, 1],
          [1, -1],
          [-1, 1],
          [-1, -1]
        ]) {
          const moved = [...elements];
          moved[first] += a;
          moved[first + 1] -= a;
          moved[second] += b;
          moved[second + 1] -= b;
          if (moved.every((modules) => modules > 0)) {
            lead = Math.min(lead, misfit(moved) - own);
          }
        }
      }
    }
    return lead;
  });

  const [closest, next] = leads.toSorted((a, b) => a - b);
  return closest + next >= MARGIN;
};

/** Which finder the five runs from `from` are, or `-1`. */
const readFinder = (
  { widths }: ScanRow,
  from: number,
  step: 1 | -1
): number => {
  const [a, b, c, d, e] = [0, 1, 2, 3, 4].map((i) => widths[from + i * step]);
  // The middle pair is ten to twelve modules and the last pair always two, which turns away nearly everything before any arithmetic. The constants are the pixel an edge may be out by.
  const wide = 2 * (b + c);
  const narrow = d + e;
  if (wide + 5 <= 9 * narrow || wide - 5 >= 13 * narrow) return -1;

  const unit = (a + b + c + d + e) / 15;
  let best = 2;
  let match = -1;
  for (const [index, [ab, bc, cd]] of FINDERS.entries()) {
    const error =
      Math.abs(Math.round((a + b) / unit) - ab) +
      Math.abs(Math.round((b + c) / unit) - bc) +
      Math.abs(Math.round((c + d) / unit) - cd);
    if (error < best) {
      best = error;
      match = index;
    }
  }
  return match;
};

/** Read GS1 DataBar Omnidirectional and Truncated. */
export const databar = (): Symbology => {
  const readFrom = (row: ScanRow, at: number): SymbologyMatch | null => {
    const { edges } = row;

    const left = readFinder(row, at + LEFT_FINDER, 1);
    if (left === -1) return null;
    const right = readFinder(row, at + RIGHT_FINDER + 4, -1);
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
      checksum += character.checksum * 4 ** index;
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
