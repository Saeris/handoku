/**
 * Where a symbol ends on the side where its pattern is missing.
 *
 * Compact symbols are made without the pattern that rows end with, and either may be torn off. How long the rows are is then only known by the codewords that were read, and so is where a corner is: at the end of the last of them, or as far on from there as the layout has the data end.
 */

import type { Point } from "../types.js";
import type { Place } from "./codeword.js";
import { MODULES } from "./patterns.js";
import type { Span } from "./sides.js";

/** The share of what the best column has that a column needs to be taken for the last. Under grain, the far ones are read only here and there. */
const MIN_READ = 0.2;

/** How much the rows that were read have to be spread out, as a variance where the height of the symbol is 1, before what they say of the first and the last is believed over all rows being as long as each other. Read evenly from top to bottom they come to eight times this. */
const STIFFNESS = 1e-2;

/** Gathers where the codewords of each column end, on the far side of them. */
export class FarSide {
  /** Whether the pattern that is missing is the one rows end with. */
  readonly #isEnd: boolean;
  readonly #columns: number;
  /** The end of every codeword that was read, by its column, the indicators' included, and the row it is from. */
  readonly #seen: Array<Array<readonly [row: number, end: Point]>>;

  constructor(columns: number, isEnd: boolean) {
    this.#isEnd = isEnd;
    this.#columns = columns;
    this.#seen = Array.from({ length: columns + 2 }, () => []);
  }

  /** Take note of a codeword. An indicator has to be the right one, because compact symbols have none on this side, and what is printed next to one can look like a codeword. `path` is the line it was read on, by where its columns start, the pattern's first. */
  add(
    column: number,
    row: number,
    { from, to }: Place,
    pointAt: (place: number) => Point,
    path: readonly Point[]
  ): void {
    // The rows of a compact symbol end in a bar of one module, right after the data.
    const bar = column > this.#columns ? 0 : (to - from) / MODULES;
    const { x, y } = pointAt(this.#isEnd ? to + bar : from);
    const [here, there] = this.#isEnd
      ? [path[column + 2], path[Math.max(column, this.#columns) + 2]]
      : [path[column + 1], path[Math.min(column, 1) + 1]];
    this.#seen[column].push([
      row,
      { x: x + there.x - here.x, y: y + there.y - here.y }
    ]);
  }

  /** The upper and lower edge of the symbol, from one side to the other, or `null` if nothing was read. `spans` are lines along its rows that are right on the side that is known. */
  edges(
    spans: (row: number) => Span,
    rows: number
  ): readonly [first: Span, last: Span] | null {
    const most = Math.max(...this.#seen.map(({ length }) => length));
    if (most === 0) return null;
    const isRead = ({ length }: readonly unknown[]): boolean =>
      length >= MIN_READ * most;
    const seen =
      (this.#isEnd ? this.#seen.findLast(isRead) : this.#seen.find(isRead)) ??
      [];

    const nearAt = (row: number): Point => spans(row)[this.#isEnd ? 0 : 1];
    // How far across it is changes evenly from the first row to the last, by the best fit to all of them.
    const [first, last] = [nearAt(-0.5), nearAt(rows - 0.5)];
    const [height, down] = [last.x - first.x, last.y - first.y];
    const square = height ** 2 + down ** 2;
    const ends = seen.map(([row, { x, y }]) => {
      const near = nearAt(row);
      return {
        at: ((near.x - first.x) * height + (near.y - first.y) * down) / square,
        x: x - near.x,
        y: y - near.y
      };
    });
    const mean = (of: (end: (typeof ends)[number]) => number): number =>
      ends.reduce((sum, end) => sum + of(end), 0) / ends.length;
    const middle = {
      at: mean(({ at }) => at),
      x: mean(({ x }) => x),
      y: mean(({ y }) => y)
    };
    const spread = mean(({ at }) => (at - middle.at) ** 2) + STIFFNESS;
    const slope = {
      x: mean(({ at, x }) => (at - middle.at) * (x - middle.x)) / spread,
      y: mean(({ at, y }) => (at - middle.at) * (y - middle.y)) / spread
    };
    const edgeFrom = (near: Point, at: number): Span => {
      const far = {
        x: near.x + middle.x + slope.x * (at - middle.at),
        y: near.y + middle.y + slope.y * (at - middle.at)
      };
      return this.#isEnd ? [near, far] : [far, near];
    };
    return [edgeFrom(first, 0), edgeFrom(last, 1)];
  }
}
