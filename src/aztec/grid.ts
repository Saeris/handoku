/**
 * Laying a grid over a symbol, from the bullseye outwards.
 *
 * The bullseye places the grid to a fraction of a module, but only where it is: in a symbol of 151 modules an error of a hundredth of its width is off by one at the edge. So the grid is let out a step at a time, and settled at each before the next. What it is settled by is whatever is printed on every symbol of the kind, and in the data, that every module should be of one colour from side to side.
 */

import {
  brightness,
  gridThrough,
  project,
  type Corners
} from "../datamatrix/grid.js";
import type { Transform } from "../qr/sample.js";
import type { GrayImage, Point } from "../types.js";

/**
 * How a symbol is wrapped round something, going by a cylinder.
 *
 * `turn` is how much the surface turns over one module, in radians, as a vector that points the way it is wrapped. `tilt` is where what is further away appears to move to, in modules for every module of depth.
 */
export interface Bow {
  readonly turn: Point;
  readonly tilt: Point;
}

const FLAT: Bow = { turn: { x: 0, y: 0 }, tilt: { x: 0, y: 0 } };

/** A square of modules in the middle of a symbol, and where it is in the image. For a symbol that is not square, a rectangle. */
export interface Fit {
  /** Modules along a side, and from left to right in a rectangle. */
  readonly size: number;
  /** Modules from top to bottom, which in a square are as many. */
  readonly rows: number;
  /** Clockwise from the top left of the symbol, where they would be if it were flat. */
  readonly corners: Corners;
  /** From modules, counted from the top left of the square, to pixels, if it were flat. */
  readonly grid: Transform;
  /** How it is not flat. */
  readonly bow: Bow;
}

/** A grid, and how well the image goes with it: up to 1. */
export interface Settled {
  readonly fit: Fit;
  readonly score: number;
}

/** The grid through four corners. `null` when they do not go round in order. */
export const fitThrough = (
  size: number,
  corners: Corners,
  bow: Bow = FLAT,
  rows = size
): Fit | null => {
  const grid = gridThrough({ rows, columns: size }, corners);
  return grid === null ? null : { size, rows, corners, grid, bow };
};

/** From a point of the square to where it would be if the square were flat, both in modules. */
const flatten = ({
  size,
  rows,
  bow: { turn, tilt }
}: Fit): ((x: number, y: number) => Point) => {
  const middleX = size / 2;
  const middleY = rows / 2;
  // What is flat has a turn of 0, which nothing can be divided by.
  const squared = turn.x * turn.x + turn.y * turn.y || 1;
  const turned = Math.sqrt(squared);
  return (x, y) => {
    // The sine and cosine of the angle on the cylinder, by the first terms of their series.
    const angle = (x - middleX) * turn.x + (y - middleY) * turn.y;
    const square = angle * angle;
    const along = ((-angle * square) / 6) * (1 - square / 20);
    const depth = (square / 2) * (1 - square / 12);
    return {
      x: x + (along * turn.x) / squared + (depth * tilt.x) / turned,
      y: y + (along * turn.y) / squared + (depth * tilt.y) / turned
    };
  };
};

/** The outer corners in the image, however the square is bent. */
export const cornersOf = (fit: Fit): Corners => {
  const flat = flatten(fit);
  const at = (x: number, y: number): Point => {
    const place = flat(x, y);
    return project(fit.grid, place.x, place.y);
  };
  const { size, rows } = fit;
  return [at(0, 0), at(size, 0), at(size, rows), at(0, rows)];
};

/** The brightness of a point of the square, `x` and `y` in modules. */
const readerOf = (
  image: GrayImage,
  fit: Fit
): ((x: number, y: number) => number) => {
  const { a11, a12, a13, a21, a22, a23, a31, a32, a33 } = fit.grid;
  const onFlat = (x: number, y: number): number => {
    const w = a13 * x + a23 * y + a33;
    return brightness(
      image,
      (a11 * x + a21 * y + a31) / w,
      (a12 * x + a22 * y + a32) / w
    );
  };
  if (fit.bow === FLAT) return onFlat;
  const flat = flatten(fit);
  return (left, top) => {
    const { x, y } = flat(left, top);
    return onFlat(x, y);
  };
};

/** A larger or smaller square of the same grid. `null` when it would reach over the horizon, from where its corners no longer go round in order. */
export const resize = ({ size, grid, bow }: Fit, to: number): Fit | null => {
  const low = (size - to) / 2;
  const high = (size + to) / 2;
  return fitThrough(
    to,
    [
      project(grid, low, low),
      project(grid, high, low),
      project(grid, high, high),
      project(grid, low, high)
    ],
    bow
  );
};

/** The least that a module spans along any side, in pixels. */
export const moduleOf = ({ size, rows, corners }: Fit): number =>
  Math.min(
    ...corners.map(({ x, y }, i) => {
      const next = corners[(i + 1) % 4];
      return Math.hypot(next.x - x, next.y - y) / (i % 2 === 0 ? size : rows);
    })
  );

/** What a grid is judged by. */
interface Probe {
  /** Places in a dark module, each with the same place in a light one next to it: `x, y, x, y`. */
  readonly pairs: Float64Array;
  /** The middles of modules of unknown colour: `x, y`. */
  readonly cells: Float64Array;
}

/** How far from the middle of a module it is looked at. Points near the edges are what notice a grid that is slightly off. */
const SPREAD = 0.3;

/** Take at most so many entries, evenly from all of them. The step is odd so that it does not keep to modules of one parity. */
const thin = (
  values: readonly number[],
  stride: number,
  most: number
): Float64Array => {
  const step = Math.ceil(values.length / stride / most) | 1;
  return Float64Array.from(
    values.filter((_, i) => Math.trunc(i / stride) % step === 0)
  );
};

/** `known` is the colour of every module of the square: 1 for dark, 0 for light and 2 for unknown. */
const makeProbe = (known: Uint8Array, size: number, most: number): Probe => {
  const pairs: number[] = [];
  const cells: number[] = [];
  const rows = known.length / size;
  for (let i = 0; i < known.length; i++) {
    const x = i % size;
    const y = Math.trunc(i / size);
    if (known[i] === 2) {
      cells.push(x + 0.5, y + 0.5);
      continue;
    }
    if (known[i] !== 1) continue;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1]
    ]) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= size || ny >= rows) continue;
      if (known[ny * size + nx] !== 0) continue;
      for (let corner = 0; corner < 4; corner++) {
        const sx = 0.5 + (corner % 2 === 0 ? -SPREAD : SPREAD);
        const sy = 0.5 + (corner < 2 ? -SPREAD : SPREAD);
        pairs.push(x + sx, y + sy, nx + sx, ny + sy);
      }
    }
  }
  return { pairs: thin(pairs, 4, most), cells: thin(cells, 2, most / 2) };
};

/**
 * How well the image goes with a grid: up to 1 for all of the pattern in place and every module of one colour.
 *
 * Only neighbours are compared, which makes this indifferent to shadows, and no difference counts for more than the contrast of the bullseye, so that one glint cannot outvote a row of modules.
 */
const agreement = (
  image: GrayImage,
  { pairs, cells }: Probe,
  fit: Fit,
  contrast: number
): number => {
  const at = readerOf(image, fit);
  let sum = 0;
  for (let i = 0; i < pairs.length; i += 4) {
    const difference =
      at(pairs[i + 2], pairs[i + 3]) - at(pairs[i], pairs[i + 1]);
    sum += Math.max(-1, Math.min(1, difference / contrast));
  }
  for (let i = 0; i < cells.length; i += 2) {
    const x = cells[i];
    const y = cells[i + 1];
    const unevenness =
      Math.abs(at(x - SPREAD, y - SPREAD) - at(x + SPREAD, y + SPREAD)) +
      Math.abs(at(x + SPREAD, y - SPREAD) - at(x - SPREAD, y + SPREAD));
    sum += 1 - Math.min(2, unevenness / contrast);
  }
  return sum / (pairs.length / 4 + cells.length / 2);
};

const STRAIGHT = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1]
] as const;
const EVERY_WAY = [
  ...STRAIGHT,
  [0.7, 0.7],
  [-0.7, 0.7],
  [0.7, -0.7],
  [-0.7, -0.7]
] as const;

/** Corners to move together, and which ways: each side as a whole, and then each corner. A corner that is out both ways may only look better once it has moved both. */
const GROUPS: ReadonlyArray<
  readonly [
    corners: readonly number[],
    ways: ReadonlyArray<readonly [x: number, y: number]>
  ]
> = [
  [[0, 1], STRAIGHT],
  [[1, 2], STRAIGHT],
  [[2, 3], STRAIGHT],
  [[3, 0], STRAIGHT],
  [[0], EVERY_WAY],
  [[1], EVERY_WAY],
  [[2], EVERY_WAY],
  [[3], EVERY_WAY]
];

/** Rounds of moving every corner by one distance before a shorter one is tried. */
const MAX_ROUNDS = 4;
/** What a round has to gain for another to be worth it. */
const LEAST_GAIN = 0.002;

/** What bending a flat grid at all has to gain. Blur makes a grid of any shape go about as well, and a flat one is likelier. */
const LEAST_BEND = 0.01;

/** Points to judge a grid by, unless told otherwise. */
const MOST_POINTS = 500;

/** Move the corners about for as long as the image goes with the grid better, by each of these distances in modules, and bend it too if it `canBow`. A grid that goes with it worse than `least` to begin with is left as it is. If time runs out, the best so far is returned. */
export const settle = (
  image: GrayImage,
  start: Fit,
  known: Uint8Array,
  contrast: number,
  nudges: readonly number[],
  least: number,
  canBow: boolean,
  expired: () => boolean,
  points = MOST_POINTS
): Settled => {
  const probe = makeProbe(known, start.size, points);
  const module = moduleOf(start);
  const reach = Math.max(start.size, start.rows) / 2;
  let best = start;
  let most = agreement(image, probe, start, contrast);
  if (!(most >= least)) return { fit: start, score: most };
  const attempt = (fit: Fit | null, gain = 1e-4): void => {
    if (fit === null) return;
    const score = agreement(image, probe, fit, contrast);
    if (score > most + gain) {
      most = score;
      best = fit;
    }
  };
  for (const nudge of nudges) {
    // As much of a turn as moves the edges by twice the nudge.
    const turnBy = Math.sqrt((12 * nudge) / reach ** 3);
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const before = most;
      for (const [group, ways] of GROUPS) {
        if (expired()) return { fit: best, score: most };
        for (const [dx, dy] of ways) {
          const [a, b, c, d] = best.corners.map((point, i) =>
            group.includes(i)
              ? {
                  x: point.x + dx * nudge * module,
                  y: point.y + dy * nudge * module
                }
              : point
          );
          attempt(fitThrough(start.size, [a, b, c, d], best.bow, start.rows));
        }
      }
      if (canBow) {
        if (expired()) return { fit: best, score: most };
        const isFlat = best.bow === FLAT;
        for (const [dx, dy] of STRAIGHT) {
          const { turn, tilt } = best.bow;
          attempt(
            {
              ...best,
              bow: {
                turn: { x: turn.x + dx * turnBy, y: turn.y + dy * turnBy },
                tilt
              }
            },
            isFlat ? LEAST_BEND : undefined
          );
        }
        for (const [dx, dy] of STRAIGHT) {
          const { turn, tilt } = best.bow;
          const angle = Math.hypot(turn.x, turn.y);
          if (angle === 0) break;
          const by = (2 * nudge) / (angle * reach ** 2);
          attempt({
            ...best,
            bow: { turn, tilt: { x: tilt.x + dx * by, y: tilt.y + dy * by } }
          });
        }
      }
      if (!(most >= before + LEAST_GAIN)) break;
    }
  }
  return { fit: best, score: most };
};

/** Average brightness of every module, over the middle of it. */
export const sample = (image: GrayImage, fit: Fit): Float32Array => {
  const at = readerOf(image, fit);
  return Float32Array.from({ length: fit.size * fit.rows }, (_, module) => {
    const x = (module % fit.size) + 0.25;
    const y = Math.trunc(module / fit.size) + 0.25;
    let sum = 0;
    for (let i = 0; i < 9; i++) {
      sum += at(x + 0.25 * (i % 3), y + 0.25 * Math.trunc(i / 3));
    }
    return sum / 9;
  });
};

/** An image of nothing but the symbol, and its grid in that. */
export interface Straightened {
  readonly image: GrayImage;
  readonly grid: Transform;
}

/** Pixels to a module in an image that has been straightened. */
const SCALE = 4;

/** The square or rectangle laid flat, in an image of its own. */
export const straighten = (image: GrayImage, fit: Fit): Straightened => {
  const at = readerOf(image, fit);
  const width = fit.size * SCALE;
  const height = fit.rows * SCALE;
  const data = Uint8ClampedArray.from({ length: width * height }, (_, i) =>
    at(((i % width) + 0.5) / SCALE, (Math.trunc(i / width) + 0.5) / SCALE)
  );
  return {
    image: { data, width, height },
    grid: {
      a11: SCALE,
      a12: 0,
      a13: 0,
      a21: 0,
      a22: SCALE,
      a23: 0,
      a31: 0,
      a32: 0,
      a33: 1
    }
  };
};
