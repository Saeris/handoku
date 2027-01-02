/**
 * Laying a grid over a QR code by what is printed on every one of its size.
 *
 * The finders give the start, and in a symbol from version 7 on so does every alignment pattern that can be made out. Then the grid is settled on all of them and on the timing patterns together. What the data looks like has no say in it.
 */

import {
  gridThrough,
  pairsOf,
  placeOn,
  scaleOf,
  settle,
  settleOnEdges,
  type Grid,
  type Landmark,
  type Layer,
  type Pairs,
  type Print,
  type Settled,
  type Shape
} from "../shapes.js";
import type { GrayImage, Point } from "../types.js";
import { alignmentCentersFor } from "./alignment.js";
import { knownModules } from "./known-modules.js";
import {
  FINDER_CENTER,
  sampleGray,
  seekAlignment,
  type Pattern,
  type Pose,
  type Trio
} from "./pose.js";

/** A pattern whose place in the symbol is known, in modules from the symbol's corner. */
export interface Anchor {
  readonly pose: Pose;
  readonly column: number;
  readonly row: number;
  /** From its middle to its edge, in modules. */
  readonly reach: number;
}

/** The most pairs a grid is settled on. */
const MOST_PAIRS = 700;
/** How much a pair counts in the timing patterns and in an alignment pattern, where a finder's counts 1. The three finders are most of what is printed on a small symbol and all lie at its corners, so by numbers alone the rest would hardly be heard, and the rest is what says how the paper lies between them. */
const WEIGHT = { timing: 3, alignment: 6 } as const;

/** The share of a finder's pairs that is enough to place it by, as one in so many. */
const THINNING = 3;

const PAIRS = new Map<number, Pairs>();
const pairsFor = (size: number): Pairs => {
  const made = PAIRS.get(size);
  if (made !== undefined) return made;
  const known = knownModules(size);
  const last = size - 2 * FINDER_CENTER - 1;
  const isFinder = (x: number, y: number): boolean =>
    (x < 8 && (y < 8 || y >= last)) || (x >= last && y < 8);
  const pairs = pairsOf(
    { columns: size, rows: size },
    // The quiet zone is left out, because many symbols have none.
    (x, y) => {
      const isInside = x >= 0 && y >= 0 && x < size && y < size;
      const lightness = isInside ? known[y * size + x] : 0;
      return lightness === 0 ? 2 : (1 - lightness) / 2;
    },
    MOST_PAIRS,
    (x, y) => {
      if (isFinder(x, y)) return 1;
      return x === 6 || y === 6 ? WEIGHT.timing : WEIGHT.alignment;
    },
    (x, y) => (isFinder(x, y) ? THINNING : 1)
  );
  PAIRS.set(size, pairs);
  return pairs;
};

/** The pose that a grid gives a module coordinate. */
export const poseOn = (
  grid: Grid,
  column: number,
  row: number
): Omit<Pose, "score"> => {
  const at = placeOn(grid, column, row);
  const right = placeOn(grid, column + 0.5, row);
  const left = placeOn(grid, column - 0.5, row);
  const below = placeOn(grid, column, row + 0.5);
  const above = placeOn(grid, column, row - 0.5);
  return {
    x: at.x - 0.5,
    y: at.y - 0.5,
    ux: right.x - left.x,
    uy: right.y - left.y,
    vx: below.x - above.x,
    vy: below.y - above.y
  };
};

/** The four corners of the square that a pattern reaches to. */
const cornersOf = ({ pose, column, row, reach }: Anchor): Landmark[] =>
  [
    [-reach, -reach],
    [reach, -reach],
    [reach, reach],
    [-reach, reach]
  ].map(([dx, dy]) => ({
    column: column + dx,
    row: row + dy,
    x: pose.x + 0.5 + dx * pose.ux + dy * pose.vx,
    y: pose.y + 0.5 + dx * pose.uy + dy * pose.vy
  }));

/** The three finders, and how far their corners are from their middles. */
export const findersOf = (
  { topLeft, topRight, bottomLeft }: Trio,
  size: number
): Anchor[] => {
  const far = size - FINDER_CENTER;
  const reach = FINDER_CENTER;
  return [
    { pose: topLeft, column: FINDER_CENTER, row: FINDER_CENTER, reach },
    { pose: topRight, column: far, row: FINDER_CENTER, reach },
    { pose: bottomLeft, column: FINDER_CENTER, row: far, reach }
  ];
};

/** With more patterns than this, how large and how turned each alignment pattern is adds nothing but time. With fewer, a piece of data that passed for a finder would outweigh them. */
const MANY = 12;
/** What there is of these patterns to lay a grid through: their corners, or of an alignment pattern only the middle where there are many. */
const landmarksOf = (anchors: readonly Anchor[]): Landmark[] =>
  anchors.flatMap((anchor) => {
    const { pose, column, row, reach } = anchor;
    return anchors.length > MANY && reach < FINDER_CENTER
      ? [{ column, row, x: pose.x + 0.5, y: pose.y + 0.5 }]
      : cornersOf(anchor);
  });

/** The grid of a symbol of this shape that comes nearest to all of these patterns, without a look at the image. */
export const laidThrough = (
  image: GrayImage,
  anchors: readonly Anchor[],
  size: number,
  shape: Shape | null
): Grid | null =>
  gridThrough(
    image,
    { columns: size, rows: size },
    shape,
    landmarksOf(anchors)
  );

/** Difference in brightness between the dark and the light of the finders, the middle one of the three. */
const contrastOf = (
  image: GrayImage,
  { topLeft, topRight, bottomLeft }: Trio
): number => {
  const contrasts = [topLeft, topRight, bottomLeft].map(
    ({ x, y, ux, uy, vx, vy }) => {
      const sums = { dark: 0, light: 0 };
      for (let row = -3; row <= 3; row++) {
        for (let column = -3; column <= 3; column++) {
          const isLight = Math.max(Math.abs(row), Math.abs(column)) === 2;
          sums[isLight ? `light` : `dark`] += sampleGray(
            image,
            x + column * ux + row * vx,
            y + column * uy + row * vy
          );
        }
      }
      return sums.light / 16 - sums.dark / 33;
    }
  );
  return Math.max(4, contrasts.toSorted((a, b) => a - b)[1]);
};

/** What is printed on every symbol of a size, for one with these finders. */
export const printOn = (image: GrayImage, trio: Trio, size: number): Print => ({
  image,
  pairs: pairsFor(size),
  contrast: contrastOf(image, trio)
});

/** How much less the patterns may show through a grid once it was moved to their edges. Where modules are narrower than half a module of error, as at the sides of a bottle, the nearest edge is often the next one. */
const MOST_LOST = 0.1;

/** The symbol's four outer corners as seen through a grid that it was read through, from its own top left clockwise. */
export const outlineOn = (
  image: GrayImage,
  trio: Trio,
  grid: Grid
): [Point, Point, Point, Point] => {
  const { columns: size } = grid;
  const contrast = contrastOf(image, trio);
  const pairs = pairsFor(size);
  const onEdges = settleOnEdges(image, grid, pairs, contrast);
  // A single round looks at where a grid is and does not move it.
  const shown = (one: Grid): number =>
    settle(image, one, pairs, contrast, 1).score;
  const settled = shown(onEdges) < shown(grid) - MOST_LOST ? grid : onEdges;
  return [
    placeOn(settled, 0, 0),
    placeOn(settled, size, 0),
    placeOn(settled, size, size),
    placeOn(settled, 0, size)
  ];
};

/** From the middle of an alignment pattern to the light ring in it, in modules. */
export const ALIGNMENT_REACH = 2;

/** The smallest symbol with alignment patterns all over it, which is version 7. */
const MIN_COVERED = 45;
/** How far from where a flat grid has it to look for an alignment pattern, in modules. */
const REACH = 2.5;
/** Landmarks farther off than this, in modules, or than so many times what is usual, are taken for something else that looks like one. */
const MAX_OFF = 0.5;
const MAX_TIMES = 2.5;
const TRIMS = 4;

/** Where an alignment pattern should be. */
export interface AlignmentPlace extends Omit<Anchor, "pose"> {
  /** What is there, if it is not QR's. */
  readonly pattern?: Pattern;
}

/** Every alignment pattern that shows near where a grid has it, or `null` if `expired` turns true on the way. */
export const seekAll = (
  image: GrayImage,
  grid: Grid,
  places: Iterable<AlignmentPlace>,
  expired: () => boolean
): Anchor[] | null => {
  const found: Anchor[] = [];
  for (const { pattern, ...at } of places) {
    if (expired()) return null;
    const expected = poseOn(grid, at.column, at.row);
    const poses = seekAlignment(image, expected, REACH, pattern).slice(0, 1);
    found.push(...poses.map((pose) => ({ pose, ...at })));
  }
  return found;
};

/** The places of QR's, apart from those where the finders are. */
function* alignmentPlaces(size: number): Generator<AlignmentPlace> {
  const centers = alignmentCentersFor((size - 17) / 4);
  const last = centers.length - 1;
  for (const [j, y] of centers.entries()) {
    for (const [i, x] of centers.entries()) {
      if ((i === 0 && (j === 0 || j === last)) || (i === last && j === 0)) {
        continue;
      }
      yield { column: x + 0.5, row: y + 0.5, reach: ALIGNMENT_REACH };
    }
  }
}

/** The grid that comes nearest to most of these patterns. A piece of data can pass for one, and where there are others to go by, they show it. */
export const laidThroughMost = (
  image: GrayImage,
  all: readonly Anchor[],
  size: number,
  shape: Shape | null
): Grid | null => {
  let kept = all;
  let grid = laidThrough(image, kept, size, shape);
  for (let trim = 0; trim < TRIMS && grid !== null; trim++) {
    const from = grid;
    const scale = scaleOf(from);
    const off = all.map(({ pose, column, row }) => {
      const at = placeOn(from, column, row);
      return Math.hypot(at.x - pose.x - 0.5, at.y - pose.y - 0.5) / scale;
    });
    const usual = off.toSorted((a, b) => a - b)[off.length >> 1];
    const most = Math.max(MAX_OFF, MAX_TIMES * usual);
    const next = all.filter((_, i) => off[i] <= most);
    if (next.length === kept.length) break;
    kept = next;
    grid = laidThrough(image, kept, size, shape);
  }
  return grid;
};

/**
 * Get ready to lay a symbol whose finders are known.
 *
 * `corners` has the places where the alignment pattern nearest its fourth corner could be, and each gives a way to lay it, as does going without. Where there are such patterns all over the symbol, that one is only the start for finding the others, and there is one way. There is none if `expired` turns true first.
 */
export const createLayers = (
  image: GrayImage,
  trio: Trio,
  size: number,
  corners: readonly Anchor[],
  expired: () => boolean
): Layer[] => {
  const contrast = contrastOf(image, trio);
  const pairs = pairsFor(size);

  const layBy = (
    anchors: readonly Anchor[],
    shape: Shape | null
  ): Settled | null => {
    const all = [...findersOf(trio, size), ...anchors];
    const lay = anchors.length < 2 ? laidThrough : laidThroughMost;
    const grid = lay(image, all, size, shape);
    return grid === null ? null : settle(image, grid, pairs, contrast);
  };

  const starts = [...corners.map((corner) => [corner]), []];
  if (size < MIN_COVERED) {
    return starts.map((start) => (shape) => layBy(start, shape));
  }

  const laid = starts
    .map((start) => layBy(start, null))
    .filter((settled) => settled !== null)
    .toSorted((a, b) => b.score - a.score);
  if (laid.length === 0) return [];
  const anchors = seekAll(image, laid[0].grid, alignmentPlaces(size), expired);
  if (anchors === null) return [];
  return [(shape) => layBy(anchors, shape)];
};
