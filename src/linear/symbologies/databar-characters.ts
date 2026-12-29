/**
 * What the GS1 DataBar symbols are built from: data characters of four bars and four spaces, and the finders between them.
 *
 * DataBar and DataBar Expanded use the same construction with other numbers, so the numbers are passed in. DataBar Limited is built differently, and is not made of these.
 */

import type { ScanRow } from "../symbology.js";

/** One kind of data character. The tables are from public descriptions of ISO/IEC 24724 and from encoders. */
export interface Kind {
  readonly modules: number;
  /** Which elements always include a single module, as {@link readElements} takes it. */
  readonly narrow: 0 | 1;
  /** Which elements decide the group, counted the same way, and count the slower half of its values. */
  readonly deciding: 0 | 1;
  /** Groups are numbered by how much of the character the elements that decide them take. */
  readonly largest: number;
  /** Widest of the first, third and so on, by group; the others may be up to nine less that. */
  readonly widest: readonly number[];
  /** How many values the faster-counting half of the character has, by group. */
  readonly radix: readonly number[];
  /** The first value in each group. */
  readonly base: readonly number[];
}

/** How many ways there are to divide `total` into so many widths of up to `widest`, with a single module among them if there has to be. */
const waysTo = (
  total: number,
  parts: number,
  widest: number,
  needsNarrow: boolean
): number => {
  if (total < parts || total > parts * widest) return 0;
  if (parts === 0) return needsNarrow ? 0 : 1;
  let ways = 0;
  for (let width = 1; width <= widest; width++) {
    ways += waysTo(total - width, parts - 1, widest, needsNarrow && width > 1);
  }
  return ways;
};

/**
 * Where these widths come in the list of all the ways to divide their total, in order.
 *
 * That is all the value of half a character is. The specification computes it with binomials; counting reaches the same number. The longest list has seventeen thousand entries, and only symbols that passed everything else are counted. `null` where one is wider than `widest`. That a single module is among them where there has to be is not looked at, because {@link readElements} finds the widths by it.
 */
export const rankOf = (
  widths: readonly number[],
  widest: number,
  needsNarrow: boolean
): number | null => {
  let left = widths.reduce((sum, width) => sum + width, 0);
  let needed = needsNarrow;
  let rank = 0;
  for (const [i, width] of widths.entries()) {
    if (width > widest) return null;
    for (let less = 1; less < width; less++) {
      rank += waysTo(
        left - less,
        widths.length - i - 1,
        widest,
        needed && less > 1
      );
    }
    left -= width;
    needed &&= width > 1;
  }
  return rank;
};

/** Runs that were read, whatever they mean. */
export interface Elements {
  /** Modules in each of the runs, and where they are in the row. */
  readonly elements: readonly number[];
  readonly from: number;
  readonly step: 1 | -1;
  readonly unit: number;
}

export interface Character extends Elements {
  readonly value: number;
}

/**
 * The runs starting at `from` and going in the direction of `step`, in whole modules of which there have to be so many together, or `null` where they cannot be.
 *
 * Measured edge to edge, so that spread ink cancels, which leaves one unknown: how much the bars have in common. It is settled by a rule of the symbology, that one half of the elements always includes a single module: `narrow` is `0` where that is the first, third and so on, and `1` where it is the others.
 */
export const readElements = (
  { widths }: ScanRow,
  from: number,
  step: 1 | -1,
  count: number,
  modules: number,
  narrow: 0 | 1
): number[] | null => {
  let total = 0;
  for (let i = 0; i < count; i++) total += widths[from + i * step];

  const elements = [narrow === 0 ? 8 : 1];
  let sum = elements[0];
  for (let i = 0; i < count - 2; i++) {
    const edge = Math.round(
      ((widths[from + i * step] + widths[from + (i + 1) * step]) * modules) /
        total
    );
    elements.push(edge - elements[i]);
    sum += elements[i + 1];
  }
  elements.push(modules - sum);

  let excess = Infinity;
  for (let i: number = narrow; i < count; i += 2) {
    excess = Math.min(excess, elements[i] - 1);
  }
  for (let i = 0; i < count; i++) {
    elements[i] += i % 2 === narrow ? -excess : excess;
    if (elements[i] < 1) return null;
  }
  return elements;
};

/** Read the eight runs starting at `from` and going in the direction of `step`. */
export const readCharacter = (
  row: ScanRow,
  from: number,
  step: 1 | -1,
  kind: Kind,
  unit: number
): Character | null => {
  const { modules, narrow, deciding } = kind;
  const { edges } = row;
  const total =
    step === 1
      ? edges[from + 8] - edges[from]
      : edges[from + 1] - edges[from - 7];
  // As wide, per module, as the finder beside it.
  if (Math.abs(total / modules / unit - 1) > 0.1) return null;

  const elements = readElements(row, from, step, 8, modules, narrow);
  if (elements === null) return null;

  const odd = elements.filter((_, index) => index % 2 === 0);
  const even = elements.filter((_, index) => index % 2 === 1);
  const size =
    elements[deciding] +
    elements[deciding + 2] +
    elements[deciding + 4] +
    elements[deciding + 6];
  const group = (kind.largest - size) / 2;
  if (!Number.isInteger(group) || group < 0 || size < 4) return null;

  const widest = kind.widest[group];
  const oddRank = rankOf(odd, widest, narrow === 0);
  const evenRank = rankOf(even, 9 - widest, narrow === 1);
  if (oddRank === null || evenRank === null) return null;

  return {
    value:
      kind.base[group] +
      (deciding === 1
        ? evenRank * kind.radix[group] + oddRank
        : oddRank * kind.radix[group] + evenRank),
    elements,
    from,
    step,
    unit: total / modules
  };
};

/**
 * How much better the characters read have to fit than another set that could be meant, in squared pixels.
 *
 * The checksum of a DataBar is only modulo 79 and the finders that spell it are read with a tolerance, so wrong numbers pass. In 6 million symbols at 1 to 2.2 pixels per module 178 did without this, 3 at 8 and none here, and no photograph is lost.
 */
export const MARGIN = 12;

/** How far a character is from the widths given, in squared pixels, by its runs and by the distance between edges of the same kind. */
export type Misfit = (
  character: Elements,
  modules: readonly number[]
) => number;

/** Measure how much wider than drawn the bars of these characters are, all of them alike, and compare with that taken off. */
export const misfitIn = (
  { widths }: ScanRow,
  characters: readonly Elements[]
): Misfit => {
  const isBar = ({ from, step }: Elements, i: number): boolean =>
    (from + i * step) % 2 === 1;

  let growth = 0;
  let bars = 0;
  for (const character of characters) {
    const { elements, from, step, unit } = character;
    for (const [i, modules] of elements.entries()) {
      if (isBar(character, i)) {
        growth += widths[from + i * step] - modules * unit;
        bars++;
      }
    }
  }
  growth /= bars;

  return (character, modules) => {
    const { from, step, unit } = character;
    let sum = 0;
    let previous = 0;
    for (const [i, expected] of modules.entries()) {
      const spread = isBar(character, i) ? growth : -growth;
      const off = widths[from + i * step] - spread - expected * unit;
      sum += off ** 2;
      if (i > 0) sum += (off + previous) ** 2;
      previous = off;
    }
    return sum;
  };
};

/**
 * How much worse a character's nearest neighbour fits than the character itself.
 *
 * The nearest have two edges moved by a module, because one alone would make the odd elements add up to an odd number, which none does.
 */
export const leadOf = (character: Elements, misfit: Misfit): number => {
  const { elements } = character;
  const own = misfit(character, elements);
  let lead = Infinity;
  for (let first = 0; first < elements.length - 2; first++) {
    for (let second = first + 1; second < elements.length - 1; second++) {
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
          lead = Math.min(lead, misfit(character, moved) - own);
        }
      }
    }
  }
  return lead;
};

/** Clear space on either side of one printed row of several, in modules. */
const CLEAR = 3;

/**
 * Whether the bars from the guard bar `at` to the guard bar `end` are all of a printed row.
 *
 * The standard asks for no clear space, and a symbol on one row is read without any, because one always has the same number of runs or says how many it has. A row of several does not, so what it runs into has to be paper, or the edge of the frame. Here the edge will do: a row cut short is no danger, since the others and the checksum have to go with it.
 */
export const isWholeRow = (
  { count, widths }: ScanRow,
  at: number,
  end: number,
  unit: number
): boolean =>
  (at === 1 || widths[at - 1] >= CLEAR * unit) &&
  (end + 2 === count || widths[end + 1] >= CLEAR * unit);

/** Whether each character of one printed row of several can be told from its nearest neighbours, by half of {@link MARGIN}: the one that is next closest may be in another row. */
export const isEachClear = (
  row: ScanRow,
  characters: readonly Elements[]
): boolean => {
  const misfit = misfitIn(row, characters);
  return characters.every(
    (character) => leadOf(character, misfit) >= MARGIN / 2
  );
};

/** Whether the characters can be told from their nearest neighbours. The two with the closest ones decide, as in the other symbologies, because the checksum notices any one of them being wrong. */
export const isClear = (
  row: ScanRow,
  characters: readonly Elements[]
): boolean => {
  const misfit = misfitIn(row, characters);
  const [closest, next] = characters
    .map((character) => leadOf(character, misfit))
    .toSorted((a, b) => a - b);
  return closest + next >= MARGIN;
};

/**
 * Which of the finders given the five runs from `from` are, or `-1`.
 *
 * Each is given as the sums of its neighbouring elements, first to fourth, which is how they are compared. All of a finder together is fifteen modules.
 */
export const readFinder = (
  { widths }: ScanRow,
  from: number,
  step: 1 | -1,
  finders: ReadonlyArray<readonly number[]>
): number => {
  const [a, b, c, d, e] = [0, 1, 2, 3, 4].map((i) => widths[from + i * step]);
  // The middle pair is ten to twelve modules and the last pair always two, which turns away nearly everything before any arithmetic. The constants are the pixel an edge may be out by.
  const wide = 2 * (b + c);
  const narrow = d + e;
  if (wide + 5 <= 9 * narrow || wide - 5 >= 13 * narrow) return -1;

  const unit = (a + b + c + d + e) / 15;
  let best = 2;
  let match = -1;
  for (const [index, [ab, bc, cd]] of finders.entries()) {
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

/** The first thing `readFrom` finds in the row, trying every dark run that has enough of them left. */
export const firstIn = <T>(
  row: ScanRow,
  runs: number,
  readFrom: (row: ScanRow, at: number) => T | null
): T | null => {
  for (let at = 1; at + runs <= row.count; at += 2) {
    const found = readFrom(row, at);
    if (found !== null) return found;
  }
  return null;
};
