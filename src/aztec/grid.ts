/**
 * Placing the pattern in the middle of a symbol, whose colours are all known.
 *
 * It is small enough to be flat whatever the rest of the symbol does. Its four corners are moved about until it shows as well as it can.
 */

import {
  brightness,
  gridThrough,
  project,
  type Corners
} from "../datamatrix/grid.js";
import type { Transform } from "../qr/sample.js";
import type { GrayImage } from "../types.js";

/** A square of modules in the middle of a symbol, and where it is in the image. */
export interface Fit {
  /** Modules along a side. */
  readonly size: number;
  /** Clockwise from the top left of the symbol, as seen in the image or as the symbol names them. */
  readonly corners: Corners;
  /** From modules, counted from the top left of the square, to pixels. */
  readonly grid: Transform;
}

/** A grid, and how well the image goes with it: up to 1. */
export interface Settled {
  readonly fit: Fit;
  readonly score: number;
}

/** The grid through four corners. `null` when they do not go round in order. */
export const fitThrough = (size: number, corners: Corners): Fit | null => {
  const grid = gridThrough({ rows: size, columns: size }, corners);
  return grid === null ? null : { size, corners, grid };
};

/** The brightness of a point of the square, `x` and `y` in modules. */
const readerOf = (
  image: GrayImage,
  fit: Fit
): ((x: number, y: number) => number) => {
  const { a11, a12, a13, a21, a22, a23, a31, a32, a33 } = fit.grid;
  return (x, y) => {
    const w = a13 * x + a23 * y + a33;
    return brightness(
      image,
      (a11 * x + a21 * y + a31) / w,
      (a12 * x + a22 * y + a32) / w
    );
  };
};

/** A larger or smaller square of the same grid. `null` when it would reach over the horizon, from where its corners no longer go round in order. */
export const resize = ({ size, grid }: Fit, to: number): Fit | null => {
  const low = (size - to) / 2;
  const high = (size + to) / 2;
  return fitThrough(to, [
    project(grid, low, low),
    project(grid, high, low),
    project(grid, high, high),
    project(grid, low, high)
  ]);
};

/** The shortest side of a square, in pixels to a module. */
export const moduleOf = ({ size, corners }: Fit): number =>
  Math.min(
    ...corners.map(({ x, y }, i) => {
      const next = corners[(i + 1) % 4];
      return Math.hypot(next.x - x, next.y - y);
    })
  ) / size;

/** Places in a dark module, each with the same place in a light one next to it: `x, y, x, y`. */
type Pairs = Float64Array;

/** How far from the middle of a module it is looked at. Points near the edges are what notice a grid that is slightly off. */
const SPREAD = 0.3;

/** The pairs of a square. `colours` has 1 for dark and 0 for light, module by module. */
const pairsOf = (colours: Uint8Array, size: number): Pairs => {
  const pairs: number[] = [];
  for (const [i, colour] of colours.entries()) {
    if (colour !== 1) continue;
    const x = i % size;
    const y = Math.trunc(i / size);
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1]
    ]) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
      if (colours[ny * size + nx] !== 0) continue;
      for (let corner = 0; corner < 4; corner++) {
        const sx = 0.5 + (corner % 2 === 0 ? -SPREAD : SPREAD);
        const sy = 0.5 + (corner < 2 ? -SPREAD : SPREAD);
        pairs.push(x + sx, y + sy, nx + sx, ny + sy);
      }
    }
  }
  return Float64Array.from(pairs);
};

/**
 * How well the image goes with a grid: up to 1 for all of the pattern in place.
 *
 * Only neighbours are compared, which makes this indifferent to shadows, and no difference counts for more than the contrast of the pattern, so that one glint cannot outvote a row of modules.
 */
const agreement = (
  image: GrayImage,
  pairs: Pairs,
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
  return sum / (pairs.length / 4);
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

/** Move the corners about for as long as the image goes with the grid better, by each of these distances in modules. A grid that goes with it worse than `least` to begin with is left as it is. If time runs out, the best so far is returned. */
export const settle = (
  image: GrayImage,
  start: Fit,
  colours: Uint8Array,
  contrast: number,
  nudges: readonly number[],
  least: number,
  expired: () => boolean
): Settled => {
  const pairs = pairsOf(colours, start.size);
  const module = moduleOf(start);
  let best = start;
  let most = agreement(image, pairs, start, contrast);
  if (!(most >= least)) return { fit: start, score: most };
  for (const nudge of nudges) {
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
          const fit = fitThrough(start.size, [a, b, c, d]);
          if (fit === null) continue;
          const score = agreement(image, pairs, fit, contrast);
          if (score > most + 1e-4) {
            most = score;
            best = fit;
          }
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
  return Float32Array.from({ length: fit.size ** 2 }, (_, module) => {
    const x = (module % fit.size) + 0.25;
    const y = Math.trunc(module / fit.size) + 0.25;
    let sum = 0;
    for (let i = 0; i < 9; i++) {
      sum += at(x + 0.25 * (i % 3), y + 0.25 * Math.trunc(i / 3));
    }
    return sum / 9;
  });
};
