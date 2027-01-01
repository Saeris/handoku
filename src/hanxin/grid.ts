/**
 * Laying a grid over a Han Xin symbol by what is printed on every one of its size.
 *
 * It goes as with a QR code: the corner patterns give the start, and where stepped lines cross the symbol, so does every corner of theirs that can be made out. Then the grid is settled on all of it together. What the data looks like has no say in it.
 */

import {
  laidThrough,
  laidThroughMost,
  poseOn,
  seekAll,
  type AlignmentPlace,
  type Anchor
} from "../qr/grid.js";
import {
  patternOf,
  refineFinder,
  sampleGray,
  seekFinder,
  type Pattern,
  type Pose
} from "../qr/pose.js";
import {
  gridThrough,
  pairsOf,
  settle,
  type Grid,
  type Landmark,
  type Layer,
  type Pairs,
  type Print
} from "../shapes.js";
import type { GrayImage } from "../types.js";
import type { Group } from "./groups.js";
import { VERSIONS, colourOf, linesOf, planOf, sizeOf } from "./layout.js";

/** Modules from a symbol's edge to the middle of a corner pattern. */
const FINDER_CENTER = 3.5;

/** Which sides of a corner pattern its lines are on, by corner: whether the right and not the left, and whether the bottom and not the top. */
const SIDES = [
  [false, false],
  [true, false],
  [true, true],
  // The one at the bottom left is turned round.
  [true, false]
] as const;

/** Each corner pattern, from three modules to either side of its middle, with the light ones round it. Those count for less, as they do round a QR code's. */
const FINDERS: readonly Pattern[] = SIDES.map(([isRight, isBelow]) =>
  patternOf(4, 0.25, (column, row) => {
    if (Math.max(Math.abs(column), Math.abs(row)) === 4) {
      return { value: 1, weight: 0.3 };
    }
    const across = isRight ? 3 - column : 3 + column;
    const down = isBelow ? 3 - row : 3 + row;
    const ring = Math.min(across, down);
    return { value: ring === 1 || ring === 3 ? 1 : -1, weight: 1 };
  })
);

/** Where the middle of each corner pattern is, in modules. */
const centerOf = (
  corner: number,
  size: number
): Pick<Anchor, "column" | "row"> => ({
  column: corner === 0 || corner === 3 ? FINDER_CENTER : size - FINDER_CENTER,
  row: corner < 2 ? FINDER_CENTER : size - FINDER_CENTER
});

/** The same for the square in it, where a candidate has its place. */
const squareOf = (
  corner: number,
  size: number
): Pick<Anchor, "column" | "row"> => {
  const { column, row } = centerOf(corner, size);
  const [isRight, isBelow] = SIDES[corner];
  return { column: column + (isRight ? -2 : 2), row: row + (isBelow ? -2 : 2) };
};

/** Where the square of the corner that is missing is in the image by the other three, as if the symbol were seen straight on. Three do not say how it leans. It is reckoned from the corner opposite, along the two sides that meet there. */
export const placeMissing = (
  corners: ReadonlyArray<Landmark | null>,
  size: number
): Landmark | null => {
  const missing = corners.indexOf(null);
  const [from, a, b] = [2, 1, 3].map((on) => corners[(missing + on) % 4]);
  if (missing < 0 || !from || !a || !b) return null;
  const { column, row } = squareOf(missing, size);
  const across = [a.column - from.column, b.column - from.column];
  const down = [a.row - from.row, b.row - from.row];
  const area = across[0] * down[1] - across[1] * down[0];
  const [dx, dy] = [column - from.column, row - from.row];
  const toA = (dx * down[1] - dy * across[1]) / area;
  const toB = (dy * across[0] - dx * down[0]) / area;
  return {
    column,
    row,
    x: from.x + toA * (a.x - from.x) + toB * (b.x - from.x),
    y: from.y + toA * (a.y - from.y) + toB * (b.y - from.y)
  };
};

/** The corner patterns of one symbol as they are in the grey image, by corner. */
export type Finders = ReadonlyArray<Pose | null>;

/** A corner pattern that shows worse than this is none. */
const MIN_FINDER = 0.5;
/** Fewer corners do not hold a grid. */
const MIN_FINDERS = 3;
/** How far to look for a corner pattern that was not found, in modules from where the others have it. */
const FAR = 4;

/** Put the patterns of a group in their places in the grey image, which is `scale` times the size of the one they were found in, and look for the one that is missing. `null` if there are too few. */
export const placeFinders = (
  image: GrayImage,
  { corners, size }: Group,
  scale: number
): Finders | null => {
  const extent = { columns: size, rows: size };
  const found = corners.map((candidate, corner) =>
    candidate === null
      ? null
      : {
          ...squareOf(corner, size),
          x: candidate.x * scale,
          y: candidate.y * scale
        }
  );
  const landmarks = [...found, placeMissing(found, size)].filter(
    (landmark) => landmark !== null
  );
  const grid = gridThrough(image, extent, null, landmarks);
  if (grid === null) return null;
  const finders = corners.map((candidate, corner) => {
    const { column, row } = centerOf(corner, size);
    const start = poseOn(grid, column, row);
    const pattern = FINDERS[corner];
    const poses =
      candidate === null
        ? seekFinder(image, start, FAR, pattern)
        : [refineFinder(image, start, pattern)];
    return poses.find(({ score }) => score >= MIN_FINDER) ?? null;
  });
  const count = finders.filter((finder) => finder !== null).length;
  return count < MIN_FINDERS ? null : finders;
};

/** A corner pattern that shows better than this is where it seems to be. */
const CLEAR = 0.9;

/** The same without the one that shows worst, because something that lies over a part of it can take it out of its place. `null` if all of them are clear, or if there would be too few. */
export const withoutDoubtful = (finders: Finders): Finders | null => {
  const scores = finders.map((finder) => finder?.score ?? 0);
  const least = Math.min(...scores);
  return least === 0 || least >= CLEAR
    ? null
    : finders.map((finder, i) => (i === scores.indexOf(least) ? null : finder));
};

/** Modules along a side by how far apart the corner patterns are, across and down, before rounding to a size there is. */
const estimateSizes = (finders: Finders): number[] => {
  const sizes: number[][] = [[], []];
  for (const [corner, one] of finders.entries()) {
    const other = finders[(corner + 1) % finders.length];
    if (one === null || other === null) continue;
    const isAcross = corner % 2 === 0;
    const [a, b] = [one, other].map(({ ux, uy, vx, vy }) =>
      isAcross ? Math.hypot(ux, uy) : Math.hypot(vx, vy)
    );
    // Exact under perspective, as with a QR code.
    const modules =
      Math.hypot(other.x - one.x, other.y - one.y) / Math.sqrt(a * b);
    sizes[corner % 2].push(modules + 2 * FINDER_CENTER);
  }
  return sizes.map(
    (some) => some.reduce((sum, size) => sum + size, 0) / some.length
  );
};

/** How far the size may be from the estimate, as a share of it. */
const SIZE_SLACK = 0.05;

/** The versions that a symbol with these corner patterns could be, the likeliest first. One that is wrapped round something has its corners turned away, which makes it look larger the way that it curves and not the other, so there the smaller estimate is the better one. */
export const versionsFor = (finders: Finders, isBent: boolean): number[] => {
  const [across, down] = estimateSizes(finders);
  const size = isBent ? Math.min(across, down) : (across + down) / 2;
  const estimate = (size - sizeOf(0)) / 2;
  const slack = Math.max(1, (SIZE_SLACK * size) / 2);
  const versions: number[] = [];
  const from = Math.max(1, Math.ceil(estimate - slack));
  const to = Math.min(VERSIONS, Math.floor(estimate + slack));
  for (let version = from; version <= to; version++) versions.push(version);
  return versions.toSorted(
    (a, b) => Math.abs(a - estimate) - Math.abs(b - estimate)
  );
};

/** The most pairs a grid is settled on. */
const MOST_PAIRS = 700;
/** How much a pair counts in the stepped lines, where one in a corner pattern counts 1. */
const LINE_WEIGHT = 3;
/** The share of the pairs in a corner pattern that is enough to place it by, as one in so many. */
const THINNING = 3;

const PAIRS = new Map<number, Pairs>();
const pairsFor = (version: number): Pairs => {
  const made = PAIRS.get(version);
  if (made !== undefined) return made;
  const { known, size } = planOf(version);
  const isFinder = (x: number, y: number): boolean =>
    Math.min(x, size - 1 - x) < 8 && Math.min(y, size - 1 - y) < 8;
  const pairs = pairsOf(
    { columns: size, rows: size },
    // The quiet zone is left out, because it may not be there.
    (x, y) =>
      x >= 0 && y >= 0 && x < size && y < size ? known[y * size + x] : 2,
    MOST_PAIRS,
    (x, y) => (isFinder(x, y) ? 1 : LINE_WEIGHT),
    (x, y) => (isFinder(x, y) ? THINNING : 1)
  );
  PAIRS.set(version, pairs);
  return pairs;
};

/** Difference in brightness between the dark and the light of the corner patterns, the middle one of them. */
const contrastOf = (image: GrayImage, finders: Finders): number => {
  const contrasts = finders
    .flatMap((pose, corner) => (pose === null ? [] : [{ pose, corner }]))
    .map(({ pose: { x, y, ux, uy, vx, vy }, corner }) => {
      const { value, x: across, y: down } = FINDERS[corner].coarse;
      const sums = { dark: 0, light: 0 };
      const counts = { dark: 0, light: 0 };
      for (const [i, is] of value.entries()) {
        const [column, row] = [across[i], down[i]];
        // What is round it may be anything.
        if (Math.max(Math.abs(column), Math.abs(row)) > 3) continue;
        const key = is > 0 ? `light` : `dark`;
        counts[key]++;
        sums[key] += sampleGray(
          image,
          x + column * ux + row * vx,
          y + column * uy + row * vy
        );
      }
      return sums.light / counts.light - sums.dark / counts.dark;
    })
    .toSorted((a, b) => a - b);
  return Math.max(4, contrasts[contrasts.length >> 1]);
};

/** What is printed on every symbol of a version, for one with these corner patterns. */
export const printOn = (
  image: GrayImage,
  finders: Finders,
  version: number
): Print => ({
  image,
  pairs: pairsFor(version),
  contrast: contrastOf(image, finders)
});

/** From where stepped lines meet to how far along them to look, in modules. */
const LINE_REACH = 4;

/** What is printed round the places where two stepped lines meet. There are two kinds, which take turns. */
const MEETINGS: readonly Pattern[] = [2, 3].map((down) => {
  // Any version with places of both kinds that are far from its edges would do.
  const version = 60;
  const { step } = linesOf(version);
  const [x, y] = [sizeOf(version) - 1 - 2 * step, down * step];
  return patternOf(LINE_REACH, 0.22, (column, row) => {
    const colour = colourOf(x + column, y + row, version);
    return colour === 2 ? null : { value: 1 - 2 * colour, weight: 1 };
  });
});

/** Every place where two stepped lines meet inside of a symbol. */
function* meetings(version: number): Generator<AlignmentPlace> {
  const { step, count } = linesOf(version);
  const size = sizeOf(version);
  for (let j = 1; j <= count; j++) {
    for (let i = 1; i <= count; i++) {
      yield {
        column: size - 0.5 - i * step,
        row: j * step + 0.5,
        // Smaller than a corner pattern, though it shows as far.
        reach: 2,
        pattern: MEETINGS[(i + j) % 2]
      };
    }
  }
}

/** The corner patterns as something to lay a grid through. */
const anchorsOf = (finders: Finders, size: number): Anchor[] =>
  finders.flatMap((pose, corner) =>
    pose === null
      ? []
      : [{ pose, ...centerOf(corner, size), reach: FINDER_CENTER }]
  );

/** Lays a symbol through its corner patterns alone, for a first look. */
export const createRoughLayer =
  (
    { image, pairs, contrast }: Print,
    finders: Finders,
    version: number
  ): Layer =>
  (shape) => {
    const size = sizeOf(version);
    const grid = laidThrough(image, anchorsOf(finders, size), size, shape);
    return grid && settle(image, grid, pairs, contrast);
  };

/** Get ready to lay a symbol that this grid is about right for. `null` if `expired` turns true first. */
export const createLayer = (
  { image, pairs, contrast }: Print,
  finders: Finders,
  version: number,
  rough: Grid,
  expired: () => boolean
): Layer | null => {
  const size = sizeOf(version);
  const places = seekAll(image, rough, meetings(version), expired);
  if (places === null) return null;
  const all = [...anchorsOf(finders, size), ...places];
  const lay = places.length < 2 ? laidThrough : laidThroughMost;
  return (shape) => {
    const grid = lay(image, all, size, shape);
    return grid && settle(image, grid, pairs, contrast);
  };
};
