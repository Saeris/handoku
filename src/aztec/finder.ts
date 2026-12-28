/**
 * Finding bullseyes: squares inside squares, each a module thick, dark in the middle.
 *
 * A line through the middle of one crosses rings of equal width whichever way it runs, so they are looked for along the rows first, and what is found is checked down the column. Only then is the outline followed, by casting rays from the middle.
 */

import type { BitMatrix, Point } from "../types.js";
import type { Corners } from "../datamatrix/grid.js";

/** Numbers to a bullseye in a list of them: where its middle is and how wide a module of it seems. */
const STRIDE = 3;

/** Bullseyes that may be there, as `x, y, module` for each. Numbers and not objects, because a page of fine print can have thousands. */
export type Bullseyes = Float64Array;

/** Runs that a line through the middle has inside the square of 7 modules: light at both ends, and four light and three dark in all. Both kinds of symbol have these. */
const RUNS = 7;
/** Narrowest module to look at, in pixels. */
const MIN_MODULE = 1.2;
/** How far two neighbouring runs together may be from two modules, in modules. Together, because a thick print or a poor threshold takes from one what it gives to the other. */
const MAX_UNEVEN = 0.7;
/** The narrowest that one run may be, in modules. */
const MIN_RUN = 0.3;

/** The width of a module if the last runs are those of a bullseye, or 0. `runs` is a ring buffer whose oldest entry is at `next`. */
const moduleOf = (runs: Int32Array, next: number): number => {
  let sum = 0;
  for (let i = 0; i < RUNS; i++) sum += runs[i];
  const module = sum / RUNS;
  if (module < MIN_MODULE) return 0;
  // A pixel of rounding at each end.
  const slack = MAX_UNEVEN * module + 0.5;
  for (let i = 0; i < RUNS; i++) {
    const run = runs[(next + i) % RUNS];
    if (run < MIN_RUN * module) return 0;
    if (i === RUNS - 1) break;
    const pair = run + runs[(next + i + 1) % RUNS];
    if (Math.abs(pair - 2 * module) > slack) return 0;
  }
  return module;
};

/** Runs to each side of the middle one that are followed when a bullseye is checked across. */
const SIDE_RUNS = 3;

/**
 * Follow the runs from a pixel up and down, or left and right, and return where the middle of them is and how wide a module of them is. `null` if they are not a bullseye's.
 *
 * `step` is the distance in the array between one pixel and the next, `at` how far along its line the pixel is and `length` how long the line is.
 */
const crossCheck = (
  bits: Uint8Array,
  start: number,
  step: number,
  at: number,
  length: number,
  module: number
): readonly [middle: number, module: number] | null => {
  if (bits[start] !== 1) return null;
  const runs = new Int32Array(RUNS);
  // Seen from the side, a bullseye is up to twice as high as it is wide.
  const longest = 3 * module + 2;
  let before = 0;
  let after = 0;
  for (const direction of [-1, 1]) {
    const room = direction < 0 ? at : length - 1 - at;
    let position = 0;
    for (let run = 0; run <= SIDE_RUNS; run++) {
      const colour = run % 2 === 0 ? 1 : 0;
      const from = position;
      while (
        position < room &&
        position - from <= longest &&
        bits[start + direction * (position + 1) * step] === colour
      ) {
        position++;
      }
      if (run === 0) {
        if (direction < 0) before = position;
        else after = position;
      } else {
        // The first pixel of this run is one past where the last one ended.
        runs[SIDE_RUNS + direction * run] = position - from;
      }
      if (position - from > longest) return null;
    }
  }
  runs[SIDE_RUNS] = before + after + 1;
  const found = moduleOf(runs, 0);
  if (!(found > module / 2.5 && found < module * 2.5)) return null;
  return [at + (after - before) / 2, found];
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

/** Every place that looks like the middle of a bullseye. If time runs out, what was found by then is returned. */
export const findBullseyes = (
  { bits, width, height }: BitMatrix,
  isStrict: boolean,
  expired: () => boolean
): Bullseyes => {
  const found = new Collection(width, height);
  /** Whether the two diagonals cross the rings too, which in noise they hardly ever do. */
  const isCrossedAslant = (y: number, x: number, module: number): boolean =>
    [1, -1].every((slope) => {
      const before = Math.min(y, slope > 0 ? x : width - 1 - x);
      const after = Math.min(height - 1 - y, slope > 0 ? width - 1 - x : x);
      return (
        crossCheck(
          bits,
          y * width + x,
          width + slope,
          before,
          before + after + 1,
          module
        ) !== null
      );
    });
  const runs = new Int32Array(RUNS);
  for (let y = 0; y < height; y++) {
    if (expired()) break;
    const row = y * width;
    runs.fill(0);
    let next = 0;
    let start = 0;
    for (let x = 1; x < width; x++) {
      if (bits[row + x] === bits[row + x - 1]) continue;
      runs[next] = x - start;
      next = (next + 1) % RUNS;
      start = x;
      // Only where a light run has ended.
      if (bits[row + x] !== 1) continue;
      const module = moduleOf(runs, next);
      if (module === 0) continue;

      // From here back over three runs and half of the middle one.
      let back = runs[(next + SIDE_RUNS) % RUNS] / 2;
      for (let i = SIDE_RUNS + 1; i < RUNS; i++) {
        back += runs[(next + i) % RUNS];
      }
      const column = Math.trunc(x - back);
      const down = crossCheck(bits, row + column, width, y, height, module);
      if (down === null) continue;
      const line = Math.trunc(down[0] + 0.5);
      const across = crossCheck(
        bits,
        line * width + column,
        1,
        column,
        width,
        module
      );
      if (across === null) continue;
      const middle = Math.trunc(across[0] + 0.5);
      if (isStrict && !isCrossedAslant(line, middle, module)) continue;
      found.add(across[0] + 0.5, down[0] + 0.5, Math.sqrt(across[1] * down[1]));
    }
  }
  return found.all;
};

/** Bullseyes in a list. */
export const countOf = (bullseyes: Bullseyes): number =>
  bullseyes.length / STRIDE;

/** Directions to look in for the outline of a bullseye. */
const RAYS = 64;
/** Changes of colour from the middle to the outside of the light ring that is 7 modules across. */
const CHANGES = 4;

/** Where the line through the points nearest to it runs: a point on it and its direction. `null` for fewer than two points. */
const lineThrough = (
  points: readonly Point[]
): readonly [Point, Point] | null => {
  if (points.length < 2) return null;
  let sumX = 0;
  let sumY = 0;
  for (const { x, y } of points) {
    sumX += x;
    sumY += y;
  }
  const middle = { x: sumX / points.length, y: sumY / points.length };
  let xx = 0;
  let xy = 0;
  let yy = 0;
  for (const { x, y } of points) {
    const dx = x - middle.x;
    const dy = y - middle.y;
    xx += dx * dx;
    xy += dx * dy;
    yy += dy * dy;
  }
  const angle = Math.atan2(2 * xy, xx - yy) / 2;
  return [middle, { x: Math.cos(angle), y: Math.sin(angle) }];
};

/** Where two lines cross. Not a number if they do not, which no grid can be laid through. */
const crossing = (
  [a, u]: readonly [Point, Point],
  [b, v]: readonly [Point, Point]
): Point => {
  const t = ((b.x - a.x) * v.y - (b.y - a.y) * v.x) / (u.x * v.y - u.y * v.x);
  return { x: a.x + t * u.x, y: a.y + t * u.y };
};

/**
 * The corners of the square 6 modules across in the middle of a bullseye, clockwise as seen in the image. `null` if it has no such outline.
 *
 * It runs along the middle of the outermost light ring that both kinds have, halfway between the edges of it, because ink that has spread moves those two in opposite directions. In a finder pattern of QR the ring that wide is the dark one, whose outside is one change of colour nearer.
 */
export const squareOf = (
  { bits, width, height }: BitMatrix,
  { x: cx, y: cy }: Point,
  module: number,
  ringEnd = CHANGES
): Corners | null => {
  const points: Point[] = [];
  const longest = 12 * module;
  for (let ray = 0; ray < RAYS; ray++) {
    const angle = (2 * Math.PI * ray) / RAYS;
    const dx = Math.cos(angle) / 2;
    const dy = Math.sin(angle) / 2;
    let colour = 1;
    let changes = 0;
    let inner = 0;
    for (let step = 1; step < 2 * longest; step++) {
      const x = cx + step * dx;
      const y = cy + step * dy;
      if (!(x >= 0 && y >= 0 && x < width && y < height)) break;
      const here = bits[Math.trunc(y) * width + Math.trunc(x)];
      if (here === colour) continue;
      colour = here;
      changes++;
      if (changes === ringEnd - 1) inner = step;
      if (changes < ringEnd) continue;
      const middle = (inner + step - 1) / 2;
      points.push({ x: cx + middle * dx, y: cy + middle * dy });
      break;
    }
  }
  if (points.length === 0) return null;

  // A diagonal first: the point furthest from the middle, and the one furthest from that. The other corners are furthest to either side of it.
  const furthest = (away: (point: Point) => number): Point => {
    let best = points[0];
    let most = -Infinity;
    for (const point of points) {
      const distance = away(point);
      if (distance > most) {
        most = distance;
        best = point;
      }
    }
    return best;
  };
  const a = furthest(({ x, y }) => (x - cx) ** 2 + (y - cy) ** 2);
  const c = furthest(({ x, y }) => (x - a.x) ** 2 + (y - a.y) ** 2);
  const side = ({ x, y }: Point): number =>
    (c.x - a.x) * (y - a.y) - (c.y - a.y) * (x - a.x);
  const b = furthest((point) => -side(point));
  const d = furthest(side);

  const rough = [a, b, c, d];
  const sides = rough.map((from, i) => {
    const to = rough[(i + 1) % 4];
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    // Points well along this side and near it. The ones at the corners belong to two.
    const near = points.filter(({ x, y }) => {
      const along =
        ((x - from.x) * (to.x - from.x) + (y - from.y) * (to.y - from.y)) /
        (length * length);
      const off =
        ((x - from.x) * (to.y - from.y) - (y - from.y) * (to.x - from.x)) /
        length;
      return along > 0.08 && along < 0.92 && Math.abs(off) < 0.12 * length;
    });
    return lineThrough(near);
  });
  const corners: Point[] = [];
  for (const [i, next] of sides.entries()) {
    const before = sides[(i + 3) % 4];
    if (next === null || before === null) return null;
    corners.push(crossing(before, next));
  }
  return [corners[0], corners[1], corners[2], corners[3]];
};
