/**
 * What the codewords along the two sides say of a symbol: how many rows and columns it has, its error correction level, and where each row is.
 *
 * Every row has one at either end. They count the rows in threes, and take turns at saying the rest, so three rows in a row say everything, and a tall symbol says it many times over.
 */

import type { Point } from "../types.js";
import { checksOf } from "./decode-codewords.js";
import { CODEWORDS } from "./field.js";
import type { Guard } from "./finder.js";
import { CLUSTERS, MODULES } from "./patterns.js";

/** What the rows of a symbol say of the whole of it. */
export interface Shape {
  readonly rows: number;
  readonly columns: number;
  readonly level: number;
}

const MIN_ROWS = 3;
const MAX_ROWS = 90;
/** Numbers that an indicator adds to thirty times its row, a third of it. */
const TURN = 30;

/** What the codeword next to a side is in one of the rows, by `cluster * CODEWORDS + value`: the first of the row, or the last. */
export const indicatorOf = (
  { rows, columns, level }: Shape,
  row: number,
  isFirst: boolean
): number => {
  const cluster = row % CLUSTERS;
  const said = [
    Math.trunc((rows - 1) / CLUSTERS),
    level * CLUSTERS + ((rows - 1) % CLUSTERS),
    columns - 1
  ][(cluster + (isFirst ? 0 : 2)) % CLUSTERS];
  return cluster * CODEWORDS + TURN * Math.trunc(row / CLUSTERS) + said;
};

/** A codeword read next to one of the sides. */
export interface Sighting {
  /** Where along the side, from 0 to 1. */
  readonly at: number;
  /** Which pattern it is, by `cluster * CODEWORDS + value`. */
  readonly pattern: number;
  readonly weight: number;
}

/** Where the rows are along a side. */
export interface RowMap {
  /** Where the middle of a row is, from 0 to 1. */
  readonly placeOf: (row: number) => number;
  /** Which row is at a place. A whole number is the middle of one. */
  readonly rowOf: (at: number) => number;
}

export const between = ([a, b]: readonly [Point, Point], t: number): Point => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t
});

/** How large a module is at a place along a side, in pixels across the bars. In perspective it is not the same all along. */
export const moduleAt = (
  { outer, inner, isStart }: Guard,
  at: number
): number => {
  const [a, b] = outer;
  const { x, y } = between(inner, at);
  const across =
    Math.abs((b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x)) /
    Math.hypot(b.x - a.x, b.y - a.y);
  return across / (MODULES + (isStart ? 0 : 1));
};

/** The share of what is read next to a side that has to agree, on where the rows are and on each thing it says. What is not a symbol gives codewords as well, but of those only a third or so agree, where it is nearly always more than two thirds in one that can be read. */
const MIN_AGREED = 0.4;

/** Counts votes for a few small numbers. */
class Ballot {
  readonly #votes = new Float64Array(TURN + 1);

  add(value: number, weight: number): void {
    this.#votes[value] += weight;
  }

  /** What has the most votes, or -1 if nothing has any or they are all over the place. */
  get winner(): number {
    const all = this.#votes.reduce((sum, votes) => sum + votes, 0);
    const most = Math.max(...this.#votes);
    return all > 0 && most >= MIN_AGREED * all ? this.#votes.indexOf(most) : -1;
  }
}

/** Sightings that are paired up to look for a line through them. The surest are enough. */
const PAIRED = 48;

/** How far off, in rows, a sighting may be from the line through the others. Each can be anywhere in its row. */
const MAX_OFF = 0.8;

/** Find where the rows are, from what was read of some of them, some of it wrongly. */
export const mapRows = (sightings: readonly Sighting[]): RowMap | null => {
  const seen = sightings
    .map(({ at, pattern, weight }) => ({
      at,
      weight,
      row:
        Math.trunc((pattern % CODEWORDS) / TURN) * CLUSTERS +
        Math.trunc(pattern / CODEWORDS)
    }))
    .toSorted((a, b) => b.weight - a.weight);

  // The line through two of them that the most of the others are on.
  let most = 0;
  let slope = 0;
  let level = 0;
  const paired = seen.slice(0, PAIRED);
  for (const [i, one] of paired.entries()) {
    for (const other of paired.slice(i + 1)) {
      if (other.at === one.at || other.row === one.row) continue;
      const a = (other.row - one.row) / (other.at - one.at);
      // More rows than there can be, or fewer.
      if (Math.abs(a) > 4 * MAX_ROWS || Math.abs(a) < 1) continue;
      const b = one.row - a * one.at;
      let votes = 0;
      for (const { at, row, weight } of seen) {
        if (Math.abs(a * at + b - row) < MAX_OFF) votes += weight;
      }
      if (votes > most) {
        most = votes;
        slope = a;
        level = b;
      }
    }
  }
  const all = seen.reduce((sum, { weight }) => sum + weight, 0);
  if (most === 0 || most < MIN_AGREED * all) return null;

  // Then the best fit to those. In perspective rows get narrower along the side, so there is a third number to it: row = (level + slope * at) / (1 + bend * at).
  let bend = 0;
  for (let round = 0; round < 3; round++) {
    // Normal equations for level, slope and bend, with a little weight against any bend.
    const m = [0, 0, 0, 0, 0, 0];
    const v = [0, 0, 0];
    let count = 0;
    let first = MAX_ROWS;
    let last = 0;
    for (const { at, row, weight } of seen) {
      if (Math.abs((level + slope * at) / (1 + bend * at) - row) > MAX_OFF) {
        continue;
      }
      count++;
      first = Math.min(first, row);
      last = Math.max(last, row);
      const c = -at * row;
      m[0] += weight;
      m[1] += weight * at;
      m[2] += weight * c;
      m[3] += weight * at * at;
      m[4] += weight * at * c;
      m[5] += weight * c * c;
      v[0] += weight * row;
      v[1] += weight * row * at;
      v[2] += weight * row * c;
    }
    if (count < 3 || last === first) return null;
    const [aa, ab, ac, bb, bc] = m;
    // Few rows say nothing of perspective.
    const cc = m[5] + (last - first < 6 ? 1e9 : 0.02 * m[0]);
    const p = bb * cc - bc * bc;
    const q = ac * bc - ab * cc;
    const r = ab * bc - ac * bb;
    const determinant = aa * p + ab * q + ac * r;
    if (Math.abs(determinant) < 1e-9) return null;
    level = (v[0] * p + v[1] * q + v[2] * r) / determinant;
    slope =
      (v[0] * q + v[1] * (aa * cc - ac * ac) + v[2] * (ab * ac - aa * bc)) /
      determinant;
    bend =
      (v[0] * r + v[1] * (ab * ac - aa * bc) + v[2] * (aa * bb - ab * ab)) /
      determinant;
  }
  return {
    placeOf: (row) => (row - level) / (slope - bend * row),
    rowOf: (at) => (level + slope * at) / (1 + bend * at)
  };
};

/** What the codewords along the sides come to. */
export interface Survey {
  readonly shape: Shape;
  /** Where the rows are along each side, or `null` if too few were read there. */
  readonly startRows: RowMap | null;
  readonly stopRows: RowMap | null;
}

/** Work out the shape of a symbol, or return `null` if what was read makes none. */
export const surveyOf = (
  starts: readonly Sighting[],
  stops: readonly Sighting[]
): Survey | null => {
  const thirds = new Ballot();
  const rest = new Ballot();
  const widths = new Ballot();
  const levels = new Ballot();
  // The two sides say the same three things, each on other rows.
  for (const [offset, sightings] of [starts, stops].entries()) {
    for (const { pattern, weight } of sightings) {
      const cluster = Math.trunc(pattern / CODEWORDS);
      const said = (pattern % CODEWORDS) % TURN;
      const turn = (cluster + 2 * offset) % CLUSTERS;
      if (turn === 0) {
        thirds.add(said, weight);
      } else if (turn === 1) {
        rest.add(said % CLUSTERS, weight);
        levels.add(Math.trunc(said / CLUSTERS), weight);
      } else {
        widths.add(said + 1, weight);
      }
    }
  }
  const rows = thirds.winner * CLUSTERS + rest.winner + 1;
  const columns = widths.winner;
  const level = levels.winner;
  // They cannot say that there are more than 90 rows or 30 columns, and a level over the highest has more check codewords than there can be codewords.
  if (
    thirds.winner < 0 ||
    rest.winner < 0 ||
    level < 0 ||
    columns < 1 ||
    rows < MIN_ROWS ||
    rows * columns >= CODEWORDS ||
    rows * columns <= checksOf(level)
  ) {
    return null;
  }
  const startRows = mapRows(starts);
  const stopRows = mapRows(stops);
  return startRows || stopRows
    ? { shape: { rows, columns, level }, startRows, stopRows }
    : null;
};
