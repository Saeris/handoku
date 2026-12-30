/**
 * Finding bullseyes: three dark rings round a light middle.
 *
 * A line from the middle of one crosses the rings in the same proportions whichever way it runs, so they are looked for along the rows first, and what is found is checked in eight directions. Most of them will do, because something may be over a part of it. Only then are the rings followed all the way round.
 */

import type { BitMatrix } from "../types.js";
import { OUTER_RADIUS } from "./layout.js";

/** Numbers to a bullseye in a list of them: where its middle is and how wide a module of it seems. */
const STRIDE = 3;

/** Bullseyes that may be there, as `x, y, module` for each. Numbers and not objects, because a page of fine print can have thousands. */
export type Bullseyes = Float64Array;

/** Runs from the middle out to the outside of the outermost ring, without the middle itself. */
const SIDE_RUNS = 5;
/** Runs that give one away along a row: the middle, all of one side, and the innermost ring on the other. */
const RUNS = SIDE_RUNS + 2;
/** What a bullseye has to be like. */
interface Demands {
  /** Narrowest module to look at, in pixels. The rings are three quarters of one thick. */
  readonly module: number;
  /** How far two neighbouring runs together may be from twice their average, in runs and in pixels on top of that. Together, because a thick print or a poor threshold takes from one what it gives to the other. */
  readonly uneven: number;
  readonly slack: number;
  /** In how many of eight directions the rings have to be crossed. */
  readonly crossed: number;
}
/** One that is there from every side. */
const WHOLE: Demands = { module: 1.6, uneven: 0.7, slack: 0.75, crossed: 8 };
/** One with a scratch or a label over one side of it. In fine noise there are thousands of places that have as much of one by chance, so it has to be larger and more even. */
const DAMAGED: Demands = { module: 3, uneven: 0.5, slack: 0.5, crossed: 5 };

/** How wide the light middle may be as a share of what is inside the outermost ring. Encoders draw it at 0.16 and at up to 0.29, and the rings share what is left. */
const MIN_MIDDLE = 0.05;
const MAX_MIDDLE = 0.38;
/** The narrowest that one run may be, in runs of average width. */
const MIN_RUN = 0.25;

/** The width of a module if these are the runs from the middle outwards, or 0. `middle` is how wide all of that is. */
const moduleOf = (
  demands: Demands,
  middle: number,
  first: number,
  second: number,
  third: number,
  fourth: number,
  outermost: number
): number => {
  // The outermost ring runs into the modules next to it wherever ink has spread, so it only has to be there.
  const run = (first + second + third + fourth) / 4;
  const inside = middle + 8 * run;
  if (middle < MIN_MIDDLE * inside || middle > MAX_MIDDLE * inside) return 0;
  const module = (middle / 2 + SIDE_RUNS * run) / OUTER_RADIUS;
  if (module < demands.module) return 0;
  const slack = demands.uneven * run + demands.slack;
  return Math.min(first, second, third, fourth, outermost) >= MIN_RUN * run &&
    Math.abs(first + second - 2 * run) <= slack &&
    Math.abs(second + third - 2 * run) <= slack &&
    Math.abs(third + fourth - 2 * run) <= slack
    ? module
    : 0;
};

/** The eight ways to go from a pixel to the next, each after the one opposite. */
const DIRECTIONS = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
  [-1, -1],
  [1, 1],
  [1, -1],
  [-1, 1]
] as const;
/** The most that a module may seem larger one way than another. Seen from the side, a bullseye is up to twice as high as it is wide. */
const MAX_STRETCH = 2.5;

/** How many pixels there are from one to the edge of the image. */
const roomFor = (
  { width, height }: BitMatrix,
  x: number,
  y: number,
  [dx, dy]: (typeof DIRECTIONS)[number]
): number =>
  Math.min(
    dx === 0 ? Infinity : dx < 0 ? x : width - 1 - x,
    dy === 0 ? Infinity : dy < 0 ? y : height - 1 - y
  );

/** How many more pixels are light from one on, or -1 if that is more than there can be in the middle. */
const lightFrom = (
  matrix: BitMatrix,
  x: number,
  y: number,
  direction: (typeof DIRECTIONS)[number],
  most: number
): number => {
  const { bits, width } = matrix;
  const room = roomFor(matrix, x, y, direction);
  const step = direction[1] * width + direction[0];
  let at = y * width + x;
  let length = 0;
  while (length < room && length <= most && bits[at + step] === 0) {
    at += step;
    length++;
  }
  return length < room && length <= most ? length : -1;
};

/** The width of a module as it seems in one direction from the middle, or 0 if the rings are not there. */
const moduleAlong = (
  demands: Demands,
  matrix: BitMatrix,
  x: number,
  y: number,
  direction: (typeof DIRECTIONS)[number],
  module: number,
  middle: number
): number => {
  const { bits, width } = matrix;
  const room = roomFor(matrix, x, y, direction);
  const step = direction[1] * width + direction[0];
  const longest = MAX_STRETCH * module + 2;
  const start = y * width + x;
  const ends = [0, 0, 0, 0, 0, 0];
  let position = 0;
  for (let run = 0; run <= SIDE_RUNS; run++) {
    const from = position;
    while (
      position < room &&
      position - from <= longest &&
      bits[start + (position + 1) * step] === run % 2
    ) {
      position++;
    }
    // Only the last may go on, into the modules beyond it.
    if (position - from > longest && run < SIDE_RUNS) return 0;
    ends[run] = position;
  }
  const [a, b, c, d, e, f] = ends;
  return moduleOf(demands, middle, b - a, c - b, d - c, e - d, f - e);
};

/** Where the middle of a bullseye is and how wide a module of it is, going from a light pixel somewhere in it. `null` if there is none. */
const crossCheck = (
  demands: Demands,
  matrix: BitMatrix,
  startX: number,
  startY: number,
  module: number
): readonly [x: number, y: number, module: number] | null => {
  const { bits, width } = matrix;
  if (bits[startY * width + startX] !== 0) return null;
  const most = 2 * MAX_STRETCH * module;
  const [left, right, up, down] = DIRECTIONS;
  const above = lightFrom(matrix, startX, startY, up, most);
  const below = lightFrom(matrix, startX, startY, down, most);
  if (above < 0 || below < 0) return null;
  const middleY = startY + (below - above) / 2;
  const y = Math.trunc(middleY + 0.5);
  const before = lightFrom(matrix, startX, y, left, most);
  const after = lightFrom(matrix, startX, y, right, most);
  if (before < 0 || after < 0) return null;
  const middleX = startX + (after - before) / 2;
  const x = Math.trunc(middleX + 0.5);
  if (bits[y * width + x] !== 0) return null;

  let crossed = 0;
  let sum = 0;
  for (let i = 0; i < DIRECTIONS.length; i += 2) {
    const one = DIRECTIONS[i];
    const other = DIRECTIONS[i + 1];
    const there = lightFrom(matrix, x, y, one, most);
    const back = lightFrom(matrix, x, y, other, most);
    if (there >= 0 && back >= 0) {
      for (const direction of [one, other]) {
        const found = moduleAlong(
          demands,
          matrix,
          x,
          y,
          direction,
          module,
          there + back + 1
        );
        if (!(found * MAX_STRETCH > module && found < module * MAX_STRETCH)) {
          continue;
        }
        crossed++;
        // From one pixel to the next is further on a diagonal.
        sum += found * Math.hypot(...direction);
      }
    }
    if (crossed + DIRECTIONS.length - 2 - i < demands.crossed) return null;
  }
  return [middleX + 0.5, middleY + 0.5, sum / crossed];
};

/** Side of the cells that bullseyes already found are looked up in, in pixels. */
const CELL = 4;
/** How near the middles of two have to be to be one, in modules. The next few rows find each again. */
const SAME = 0.6;

/** Bullseyes as they are found, without repeats. */
class Collection {
  readonly #found: number[] = [];
  readonly #across: number;
  readonly #down: number;
  /** Which bullseye was last found in each cell, counting from 1. */
  readonly #cells: Int32Array;

  constructor(width: number, height: number) {
    this.#across = Math.ceil(width / CELL);
    this.#down = Math.ceil(height / CELL);
    this.#cells = new Int32Array(this.#across * this.#down);
  }

  get all(): Bullseyes {
    return Float64Array.from(this.#found);
  }

  add(x: number, y: number, module: number): void {
    const near = SAME * module;
    const right = Math.min(this.#across - 1, Math.trunc((x + near) / CELL));
    const bottom = Math.min(this.#down - 1, Math.trunc((y + near) / CELL));
    for (let j = Math.trunc(Math.max(0, y - near) / CELL); j <= bottom; j++) {
      for (let i = Math.trunc(Math.max(0, x - near) / CELL); i <= right; i++) {
        const known = this.#cells[j * this.#across + i] - 1;
        if (known < 0) continue;
        const dx = this.#found[STRIDE * known] - x;
        const dy = this.#found[STRIDE * known + 1] - y;
        if (dx * dx + dy * dy < near * near) return;
      }
    }
    this.#found.push(x, y, module);
    this.#cells[Math.trunc(y / CELL) * this.#across + Math.trunc(x / CELL)] =
      this.#found.length / STRIDE;
  }
}

/** How many pixels of a row to go over before the clock is looked at again. No photograph is as wide. An image that is one line of twelve million pixels is, and all of it would be one step. */
const MAX_UNWATCHED = 50_000;

/** Every place that looks like the middle of a bullseye. If time runs out, what was found by then is returned. */
export const findBullseyes = (
  matrix: BitMatrix,
  mayBeDamaged: boolean,
  expired: () => boolean
): Bullseyes => {
  const demands = mayBeDamaged ? DAMAGED : WHOLE;
  const { bits, width, height } = matrix;
  const found = new Collection(width, height);
  /** The last few runs, the oldest first, and where the last one ends. */
  const runs = new Int32Array(RUNS);
  for (let y = 0; y < height; y++) {
    if (expired()) break;
    const row = y * width;
    runs.fill(0);
    let start = 0;
    for (let x = 1; x <= width; x++) {
      if (x % MAX_UNWATCHED === 0 && expired()) return found.all;
      if (x < width && bits[row + x] === bits[row + x - 1]) continue;
      runs.copyWithin(0, 1);
      runs[RUNS - 1] = x - start;
      start = x;
      // Only where a dark run has ended.
      if (bits[row + x - 1] !== 1) continue;
      const [a, b, c, d, e, f, g] = runs;
      // With all of one side to the left of the middle, or to the right.
      for (const [module, middle] of [
        [moduleOf(demands, f, e, d, c, b, a), x - g - f / 2],
        [moduleOf(demands, b, c, d, e, f, g), x - g - f - e - d - c - b / 2]
      ]) {
        if (module === 0) continue;
        const bullseye = crossCheck(
          demands,
          matrix,
          Math.trunc(middle),
          y,
          module
        );
        if (bullseye !== null) found.add(...bullseye);
      }
    }
  }
  return found.all;
};

/** Bullseyes in a list. */
export const countOf = (bullseyes: Bullseyes): number =>
  bullseyes.length / STRIDE;
