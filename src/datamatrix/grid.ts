/**
 * A grid laid over the image, and how well what is printed on every symbol of that size shows through it.
 */

import type { Transform } from "../qr/sample.js";
import type { GrayImage, Point } from "../types.js";
import type { SymbolSize } from "./sizes.js";

/** The outer corners of a symbol in the image: top left, top right, bottom right, bottom left, as the symbol is printed. */
export type Corners = readonly [Point, Point, Point, Point];

/** The brightness between pixels. Pixel centres are at whole and a half. */
export const brightness = (
  { data, width, height }: GrayImage,
  x: number,
  y: number
): number => {
  const sx = Math.min(width - 1, Math.max(0, x - 0.5));
  const sy = Math.min(height - 1, Math.max(0, y - 0.5));
  const x0 = Math.trunc(sx);
  const y0 = Math.trunc(sy);
  const fx = sx - x0;
  const fy = sy - y0;
  const at = y0 * width + x0;
  const right = x0 + 1 < width ? 1 : 0;
  const below = y0 + 1 < height ? width : 0;
  const upper = data[at] + (data[at + right] - data[at]) * fx;
  const lower =
    data[at + below] + (data[at + below + right] - data[at + below]) * fx;
  return upper + (lower - upper) * fy;
};

/**
 * The transform from modules, `columns` across and `rows` down, to pixels. `null` when the corners do not go round in order, which no view of a flat symbol does.
 *
 * Four points fix it exactly, so it is written out here instead of solved for: a search for the grid needs thousands of them.
 */
export const gridThrough = (
  { rows, columns }: Pick<SymbolSize, "rows" | "columns">,
  [topLeft, topRight, bottomRight, bottomLeft]: Corners
): Transform | null => {
  const rightX = topRight.x - bottomRight.x;
  const rightY = topRight.y - bottomRight.y;
  const bottomX = bottomLeft.x - bottomRight.x;
  const bottomY = bottomLeft.y - bottomRight.y;
  // How far the corners are from being a parallelogram's is what the perspective has to account for.
  const skewX = topLeft.x - topRight.x + bottomRight.x - bottomLeft.x;
  const skewY = topLeft.y - topRight.y + bottomRight.y - bottomLeft.y;
  const area = rightX * bottomY - bottomX * rightY;
  const across = (skewX * bottomY - bottomX * skewY) / area;
  const down = (rightX * skewY - skewX * rightY) / area;
  if (!(across > -1 && down > -1 && across + down > -1)) return null;
  return {
    a11: (topRight.x - topLeft.x + across * topRight.x) / columns,
    a12: (topRight.y - topLeft.y + across * topRight.y) / columns,
    a13: across / columns,
    a21: (bottomLeft.x - topLeft.x + down * bottomLeft.x) / rows,
    a22: (bottomLeft.y - topLeft.y + down * bottomLeft.y) / rows,
    a23: down / rows,
    a31: topLeft.x,
    a32: topLeft.y,
    a33: 1
  };
};

/** Where a point of the symbol falls in the image. */
export const project = (t: Transform, x: number, y: number): Point => {
  const w = t.a13 * x + t.a23 * y + t.a33;
  return {
    x: (t.a11 * x + t.a21 * y + t.a31) / w,
    y: (t.a12 * x + t.a22 * y + t.a32) / w
  };
};

/** Where a point of the image falls in the symbol: the inverse of {@link project}. `null` on the horizon, where nothing does. */
export const locate = (
  { a11, a12, a13, a21, a22, a23, a31, a32, a33 }: Transform,
  { x, y }: Point
): Point | null => {
  // The point gives two equations that are linear in the answer.
  const ax = a11 - a13 * x;
  const ay = a21 - a23 * x;
  const bx = a12 - a13 * y;
  const by = a22 - a23 * y;
  const cx = a33 * x - a31;
  const cy = a33 * y - a32;
  const determinant = ax * by - ay * bx;
  if (determinant === 0) return null;
  return {
    x: (cx * by - ay * cy) / determinant,
    y: (ax * cy - cx * bx) / determinant
  };
};

/** Modules whose colour is known from the size alone: 1 for dark, 0 for light, and 2 for the rest. */
export const knownModules = ({
  rows,
  columns,
  regionsDown,
  regionsAcross
}: SymbolSize): Uint8Array => {
  const known = new Uint8Array(rows * columns).fill(2);
  const down = rows / regionsDown;
  const across = columns / regionsAcross;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      const i = y * columns + x;
      const row = y % down;
      const column = x % across;
      if (column === 0 || row === down - 1) known[i] = 1;
      else if (row === 0) known[i] = column % 2 === 0 ? 1 : 0;
      else if (column === across - 1) known[i] = row % 2 === 1 ? 1 : 0;
    }
  }
  return known;
};

/** What a grid is judged by: places in the symbol, in modules, each with the place it is compared with. As `x, y, x, y` for each pair, the first dark in a symbol of this size and the second light. */
type Pairs = Float64Array;

/** Few pairs to find roughly where the grid goes, and more to settle it. */
interface Probe {
  readonly rough: Pairs;
  readonly fine: Pairs;
}

const ROUGH_PAIRS = 150;
const FINE_PAIRS = 600;

/** How far from the middle of a module it is looked at. Points near the edges are what notice a grid that is slightly off. */
const SPREAD = 0.3;

/**
 * Pairs of neighbours, one dark and one light, wherever the size alone says so.
 *
 * Along the solid edges the light one is in the quiet zone. Comparing only neighbours makes this indifferent to shadows and to how much contrast there is.
 */
const makeProbe = (size: SymbolSize): Probe => {
  const { rows, columns } = size;
  const known = knownModules(size);
  const pairs: number[] = [];
  const add = (dx: number, dy: number, lx: number, ly: number): void => {
    for (const [sx, sy] of [
      [-SPREAD, -SPREAD],
      [SPREAD, -SPREAD],
      [SPREAD, SPREAD],
      [-SPREAD, SPREAD]
    ]) {
      pairs.push(dx + 0.5 + sx, dy + 0.5 + sy, lx + 0.5 + sx, ly + 0.5 + sy);
    }
  };
  const isDark = (x: number, y: number): boolean =>
    known[y * columns + x] === 1;
  const isLight = (x: number, y: number): boolean =>
    x < 0 || y < 0 || x >= columns || y >= rows || known[y * columns + x] === 0;

  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      if (!isDark(x, y)) continue;
      if (isLight(x + 1, y)) add(x, y, x + 1, y);
      if (isLight(x - 1, y)) add(x, y, x - 1, y);
      if (isLight(x, y + 1)) add(x, y, x, y + 1);
      if (isLight(x, y - 1)) add(x, y, x, y - 1);
    }
  }
  /** At most this many, taken evenly from all round the symbol. The step is odd so that it does not keep to one side of the modules. */
  const thin = (most: number): Pairs => {
    const step = Math.ceil(pairs.length / 4 / most) | 1;
    return Float64Array.from(
      pairs.filter((_, i) => Math.trunc(i / 4) % step === 0)
    );
  };
  return { rough: thin(ROUGH_PAIRS), fine: thin(FINE_PAIRS) };
};

const probes = new Map<SymbolSize, Probe>();

/** The probe for a size, made when it is first asked for. */
const probeOf = (size: SymbolSize): Probe => {
  const made = probes.get(size) ?? makeProbe(size);
  probes.set(size, made);
  return made;
};

/**
 * How well the image agrees with the pattern, from about 0 for no relation to 1 for all of it.
 *
 * Each pair counts by the sign of its difference and, up to the contrast of the legs, by its size, so one glint cannot outvote a row of modules.
 */
const agreement = (
  image: GrayImage,
  pairs: Pairs,
  grid: Transform,
  contrast: number
): number => {
  const { a11, a12, a13, a21, a22, a23, a31, a32, a33 } = grid;
  const at = (x: number, y: number): number => {
    const w = a13 * x + a23 * y + a33;
    return brightness(
      image,
      (a11 * x + a21 * y + a31) / w,
      (a12 * x + a22 * y + a32) / w
    );
  };
  let sum = 0;
  for (let i = 0; i < pairs.length; i += 4) {
    const difference =
      at(pairs[i + 2], pairs[i + 3]) - at(pairs[i], pairs[i + 1]);
    sum += Math.max(-1, Math.min(1, difference / contrast));
  }
  return (sum * 4) / pairs.length;
};

/** Distances to move a corner by, in modules, while finding roughly where the grid goes and while settling it. */
const ROUGH_NUDGES = [0.5, 0.25] as const;
const FINE_NUDGES = [0.12, 0.06] as const;
const DIRECTIONS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [0.7, 0.7],
  [-0.7, 0.7],
  [0.7, -0.7],
  [-0.7, -0.7]
] as const;

/** Corners to move together: each side as a whole, and then each corner. A long symbol whose corners only moved one by one would be left in whatever perspective first looked better. */
const GROUPS: ReadonlyArray<readonly number[]> = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 0],
  [0],
  [1],
  [2],
  [3]
];

export interface Fit {
  readonly corners: Corners;
  readonly grid: Transform;
  readonly score: number;
}

const span = (a: Point, b: Point): number => Math.hypot(b.x - a.x, b.y - a.y);

/** Move the corners about for as long as the pattern shows through better. */
const improve = (
  image: GrayImage,
  size: SymbolSize,
  start: Corners,
  contrast: number,
  pairs: Pairs,
  nudges: readonly number[],
  expired: () => boolean
): Fit | null => {
  const first = gridThrough(size, start);
  if (first === null) return null;
  let best: Fit = {
    corners: start,
    grid: first,
    score: agreement(image, pairs, first, contrast)
  };
  const module = Math.min(
    span(start[0], start[1]) / size.columns,
    span(start[3], start[2]) / size.columns,
    span(start[0], start[3]) / size.rows,
    span(start[1], start[2]) / size.rows
  );

  for (const nudge of nudges) {
    for (let round = 0; round < 4; round++) {
      const before = best.score;
      for (const group of GROUPS) {
        if (expired()) return best;
        for (const [dx, dy] of DIRECTIONS) {
          const moved = best.corners.map((point, i) =>
            group.includes(i)
              ? {
                  x: point.x + dx * nudge * module,
                  y: point.y + dy * nudge * module
                }
              : point
          );
          const corners: Corners = [moved[0], moved[1], moved[2], moved[3]];
          const grid = gridThrough(size, corners);
          if (grid === null) continue;
          const score = agreement(image, pairs, grid, contrast);
          if (score > best.score + 1e-4) best = { corners, grid, score };
        }
      }
      if (best.score < before + 0.002) break;
    }
  }
  return best;
};

/** Find roughly where the grid goes, which is enough to tell whether the size is worth more. */
export const placeGrid = (
  image: GrayImage,
  size: SymbolSize,
  start: Corners,
  contrast: number,
  expired: () => boolean
): Fit | null =>
  improve(
    image,
    size,
    start,
    contrast,
    probeOf(size).rough,
    ROUGH_NUDGES,
    expired
  );

/** Settle a grid that is roughly in place. */
export const settleGrid = (
  image: GrayImage,
  size: SymbolSize,
  { corners }: Fit,
  contrast: number,
  expired: () => boolean
): Fit | null =>
  improve(
    image,
    size,
    corners,
    contrast,
    probeOf(size).fine,
    FINE_NUDGES,
    expired
  );
