/**
 * Where a finder pattern sits, and which way its modules run, measured on grey levels.
 *
 * A pose is a centre and two module vectors, which is a local affine frame: enough to read any module near the finder without having located the rest of the symbol. Scores are correlations, so they do not depend on brightness or contrast and a finder under glare is judged like any other.
 */

import type { GrayImage } from "../types.js";
import { formatSequence } from "./format.js";
import { moduleAlong, type FinderCandidate } from "./finders.js";

/** A pattern's centre in image pixels, with the image vectors one module spans along the symbol's x (`u`) and y (`v`) axes. */
export interface Pose {
  readonly x: number;
  readonly y: number;
  readonly ux: number;
  readonly uy: number;
  readonly vx: number;
  readonly vy: number;
  /** Correlation with the pattern, from -1 to 1. */
  readonly score: number;
}

/** The three finders of one symbol. */
export interface Trio {
  readonly topLeft: Pose;
  readonly topRight: Pose;
  readonly bottomLeft: Pose;
}

export const MIN_SIZE = 21;
export const MAX_SIZE = 177;

/** Modules from a symbol's edge to a finder's centre. */
export const FINDER_CENTER = 3.5;

/** Grey level between pixels, clamped to the frame. */
export const sampleGray = (
  { data, width, height }: GrayImage,
  x: number,
  y: number
): number => {
  const cx = x < 0 ? 0 : x > width - 1.001 ? width - 1.001 : x;
  const cy = y < 0 ? 0 : y > height - 1.001 ? height - 1.001 : y;
  const left = Math.trunc(cx);
  const top = Math.trunc(cy);
  const fx = cx - left;
  const fy = cy - top;
  const i = top * width + left;
  const upper = data[i] + (data[i + 1] - data[i]) * fx;
  const lower = data[i + width] + (data[i + width + 1] - data[i + width]) * fx;
  return upper + (lower - upper) * fy;
};

/** Offsets from a point, in modules. */
export interface Offsets {
  readonly x: Float64Array;
  readonly y: Float64Array;
}

/**
 * Read the grey level at `count` offsets from a point into `out`, along the module axes given.
 *
 * Every score in the decoder is a sum over what this reads, and it is where the time goes. It does what {@link sampleGray} does, written out in place because a call for each sample costs more than the sample.
 */
export const gather = (
  { data, width, height }: GrayImage,
  px: number,
  py: number,
  ux: number,
  uy: number,
  vx: number,
  vy: number,
  offsets: Offsets,
  count: number,
  out: Float64Array
): void => {
  const { x: across, y: along } = offsets;
  const maxX = width - 1.001;
  const maxY = height - 1.001;
  for (let i = 0; i < count; i++) {
    let x = px + across[i] * ux + along[i] * vx;
    let y = py + across[i] * uy + along[i] * vy;
    if (x < 0) x = 0;
    else if (x > maxX) x = maxX;
    if (y < 0) y = 0;
    else if (y > maxY) y = maxY;
    // oxlint-disable-next-line no-bitwise -- the coordinates are never negative here, and this is measurably faster than Math.trunc
    const left = x | 0;
    // oxlint-disable-next-line no-bitwise -- as above
    const top = y | 0;
    const fx = x - left;
    const at = top * width + left;
    const upper = data[at] + (data[at + 1] - data[at]) * fx;
    const below = at + width;
    const lower = data[below] + (data[below + 1] - data[below]) * fx;
    out[i] = upper + (lower - upper) * (y - top);
  }
};

/** A pattern to correlate with: sample offsets in modules, whether each is light (1) or dark (-1), and how much it counts. */
interface Template extends Offsets {
  readonly value: Float64Array;
  readonly weight: Float64Array;
  readonly weightSum: number;
  readonly valueSum: number;
  readonly variance: number;
}

interface Sample {
  readonly x: number;
  readonly y: number;
  readonly value: number;
  readonly weight: number;
}

const templateOf = (samples: readonly Sample[]): Template => {
  const weightSum = samples.reduce((sum, { weight }) => sum + weight, 0);
  const valueSum = samples.reduce(
    (sum, { value, weight }) => sum + weight * value,
    0
  );
  return {
    x: Float64Array.from(samples, ({ x }) => x),
    y: Float64Array.from(samples, ({ y }) => y),
    value: Float64Array.from(samples, ({ value }) => value),
    weight: Float64Array.from(samples, ({ weight }) => weight),
    weightSum,
    valueSum,
    // Every value is 1 or -1, so the sum of their squares is the weight.
    variance: weightSum - valueSum ** 2 / weightSum
  };
};

const template = (
  reach: number,
  offsets: readonly number[],
  module: (ring: number) => { value: number; weight: number }
): Template => {
  const samples: Sample[] = [];
  for (let row = -reach; row <= reach; row++) {
    for (let column = -reach; column <= reach; column++) {
      const cell = module(Math.max(Math.abs(row), Math.abs(column)));
      for (const dy of offsets) {
        for (const dx of offsets) {
          samples.push({ x: column + dx, y: row + dy, ...cell });
        }
      }
    }
  }
  return templateOf(samples);
};

// The ring past the finder is its separator, but on a symbol without a quiet zone two sides of it are not light, so it counts for less.
const finderModule = (ring: number): { value: number; weight: number } => ({
  value: ring === 2 || ring === 4 ? 1 : -1,
  weight: ring === 4 ? 0.3 : 1
});
const alignmentModule = (ring: number): { value: number; weight: number } => ({
  value: ring === 1 ? 1 : -1,
  weight: 1
});

const FINDER = template(4, [-0.25, 0.25], finderModule);
const FINDER_COARSE = template(4, [0], finderModule);
const ALIGNMENT = template(2, [-0.22, 0.22], alignmentModule);
const ALIGNMENT_COARSE = template(2, [0], alignmentModule);

/** Scratch space for {@link correlate}, larger than any template. */
const SAMPLES = new Float64Array(400);

/** Correlate a template with the image. `at` is a pose's six numbers in order, mutable so that a search allocates nothing. */
const correlate = (
  image: GrayImage,
  pattern: Template,
  at: Float64Array,
  /** Grey-level variance below which there is nothing to correlate with. */
  floor: number
): number => {
  const { value, weight, weightSum, valueSum, variance } = pattern;
  const count = value.length;
  gather(
    image,
    at[0],
    at[1],
    at[2],
    at[3],
    at[4],
    at[5],
    pattern,
    count,
    SAMPLES
  );
  let sum = 0;
  let squares = 0;
  let cross = 0;
  for (let i = 0; i < count; i++) {
    const weighted = weight[i] * SAMPLES[i];
    sum += weighted;
    squares += weighted * SAMPLES[i];
    cross += weighted * value[i];
  }

  const spread = squares - (sum * sum) / weightSum;
  if (spread < floor * weightSum) return 0;
  return (cross - (sum * valueSum) / weightSum) / Math.sqrt(spread * variance);
};

const FINDER_FLOOR = 9;
const ALIGNMENT_FLOOR = 16;

/** Side of the square with a module's area, in pixels. */
export const moduleSize = ({
  ux,
  uy,
  vx,
  vy
}: Pick<Pose, "ux" | "uy" | "vx" | "vy">): number =>
  Math.sqrt(Math.abs(ux * vy - uy * vx));

/** First steps for the centre and the axes, in modules, and how many passes to make: the first `steady` at full step, and each one after at six tenths of the last. */
interface Search {
  readonly shift: number;
  readonly bend: number;
  readonly passes: number;
  readonly steady: number;
}

const FINDER_SEARCH: Search = { shift: 0.5, bend: 0.1, passes: 6, steady: 1 };
const ALIGNMENT_SEARCH: Search = {
  shift: 0.2,
  bend: 0.08,
  passes: 4,
  steady: 0
};

/** Coordinate ascent on all six numbers of a pose. */
const climb = (
  image: GrayImage,
  pattern: Template,
  floor: number,
  start: Omit<Pose, "score">,
  { shift, bend, passes, steady }: Search
): Pose => {
  const at = Float64Array.of(
    start.x,
    start.y,
    start.ux,
    start.uy,
    start.vx,
    start.vy
  );
  const module = moduleSize(start) || 1;
  const step = Float64Array.of(shift, shift, bend, bend, bend, bend).map(
    (size) => size * module
  );

  let best = correlate(image, pattern, at, floor);
  for (let pass = 0; pass < passes; pass++) {
    for (let i = 0; i < at.length; i++) {
      const before = at[i];
      for (const sign of [1, -1]) {
        at[i] = before + sign * step[i];
        const score = correlate(image, pattern, at, floor);
        if (score > best) {
          best = score;
          break;
        }
        at[i] = before;
      }
      if (pass >= steady) step[i] *= 0.6;
    }
  }
  return {
    x: at[0],
    y: at[1],
    ux: at[2],
    uy: at[3],
    vx: at[4],
    vy: at[5],
    score: best
  };
};

/** Move a pose onto the finder it is near. */
export const refineFinder = (
  image: GrayImage,
  start: Omit<Pose, "score">
): Pose => climb(image, FINDER, FINDER_FLOOR, start, FINDER_SEARCH);

/** Move the pose of a square of modules to where the image shows what is printed on them: 1 for dark, -1 for light and 0 for unknown. The square may be up to ten modules a side, and the pose is that of its middle. */
export const refineModules = (
  image: GrayImage,
  start: Omit<Pose, "score">,
  side: number,
  printed: (column: number, row: number) => number
): Pose => {
  const offsets = [-0.25, 0.25];
  const samples = Array.from({ length: side * side }, (_, i) => ({
    column: i % side,
    row: Math.trunc(i / side)
  }))
    .filter(({ column, row }) => printed(column, row) !== 0)
    .flatMap(({ column, row }) =>
      offsets.flatMap((dy) =>
        offsets.map((dx) => ({
          x: column + 0.5 - side / 2 + dx,
          y: row + 0.5 - side / 2 + dy,
          value: -printed(column, row),
          weight: 1
        }))
      )
    );
  return climb(image, templateOf(samples), FINDER_FLOOR, start, FINDER_SEARCH);
};

/** A pose from the threshold alone: the candidate's centre, its axes pointed at the other two finders. */
const facing = (
  candidate: FinderCandidate,
  right: readonly [number, number],
  down: readonly [number, number],
  scale: number
): Pose => {
  const [rx, ry] = right.map((d) => d / Math.hypot(...right));
  const [dx, dy] = down.map((d) => d / Math.hypot(...down));
  const across = moduleAlong(candidate, rx, ry) * scale;
  const along = moduleAlong(candidate, dx, dy) * scale;
  return {
    x: candidate.x * scale - 0.5,
    y: candidate.y * scale - 0.5,
    ux: rx * across,
    uy: ry * across,
    vx: dx * along,
    vy: dy * along,
    score: 0
  };
};

/** Three candidates taken as a symbol's top-left, top-right and bottom-left finders. */
export type CandidateTrio = readonly [
  FinderCandidate,
  FinderCandidate,
  FinderCandidate
];

/** The poses three candidates imply, in the pixels of an image `scale` times the size of the one they were found in. */
export const roughTrio = ([a, b, c]: CandidateTrio, scale: number): Trio => {
  const right = [b.x - a.x, b.y - a.y] as const;
  const down = [c.x - a.x, c.y - a.y] as const;
  return {
    topLeft: facing(a, right, down, scale),
    topRight: facing(b, right, down, scale),
    bottomLeft: facing(c, right, down, scale)
  };
};

/** Modules along a side, before rounding to a legal size. */
export const estimateSize = ({
  topLeft: a,
  topRight: b,
  bottomLeft: c
}: Trio): number => {
  // The geometric mean of the two ends is exact for the count under perspective, where either end alone is not.
  const across =
    Math.hypot(b.x - a.x, b.y - a.y) /
    Math.sqrt(Math.hypot(a.ux, a.uy) * Math.hypot(b.ux, b.uy));
  const along =
    Math.hypot(c.x - a.x, c.y - a.y) /
    Math.sqrt(Math.hypot(a.vx, a.vy) * Math.hypot(c.vx, c.vy));
  return (across + along) / 2 + 2 * FINDER_CENTER;
};

const nearestSize = (estimate: number): number =>
  Math.max(
    MIN_SIZE,
    Math.min(MAX_SIZE, Math.round((estimate - 17) / 4) * 4 + 17)
  );

/** One timing line: its end points, and the module vector at each. */
interface TimingArm {
  readonly from: Pose;
  readonly to: Pose;
  readonly down: boolean;
}

const timingArm = (
  image: GrayImage,
  { from, to, down }: TimingArm,
  size: number
): number => {
  const span = size - 2 * FINDER_CENTER;
  // The line runs three modules off the finders' centres, on the inner side.
  const fromX = from.x + 3 * (down ? from.ux : from.vx);
  const fromY = from.y + 3 * (down ? from.uy : from.vy);
  const toX = to.x + 3 * (down ? to.ux : to.vx);
  const toY = to.y + 3 * (down ? to.uy : to.vy);
  const fromDx = span * (down ? from.vx : from.ux);
  const fromDy = span * (down ? from.vy : from.uy);
  const toDx = span * (down ? to.vx : to.ux);
  const toDy = span * (down ? to.vy : to.uy);

  const count = size - 16;
  let cross = 0;
  let sum = 0;
  let squares = 0;
  let valueSum = 0;
  for (let i = 8; i < size - 8; i++) {
    // Cubic Hermite, so the spacing follows perspective and the line follows a bend.
    const t = (i + 0.5 - FINDER_CENTER) / span;
    const t2 = t * t;
    const t3 = t2 * t;
    const h0 = 2 * t3 - 3 * t2 + 1;
    const h1 = t3 - 2 * t2 + t;
    const h2 = 3 * t2 - 2 * t3;
    const h3 = t3 - t2;
    const gray = sampleGray(
      image,
      h0 * fromX + h1 * fromDx + h2 * toX + h3 * toDx,
      h0 * fromY + h1 * fromDy + h2 * toY + h3 * toDy
    );
    const value = i % 2 === 1 ? 1 : -1;
    cross += value * gray;
    sum += gray;
    squares += gray * gray;
    valueSum += value;
  }

  const spread = squares - (sum * sum) / count;
  if (spread < 4 * count) return 0;
  return (
    (cross - (sum * valueSum) / count) /
    Math.sqrt(spread * (count - (valueSum * valueSum) / count))
  );
};

/** How well both timing patterns alternate when a symbol is taken to be `size` modules wide, from -1 to 1. */
export const timingScore = (
  image: GrayImage,
  { topLeft, topRight, bottomLeft }: Trio,
  size: number
): number =>
  (timingArm(image, { from: topLeft, to: topRight, down: false }, size) +
    timingArm(image, { from: topLeft, to: bottomLeft, down: true }, size)) /
  2;

/** The best timing score of the sizes near the estimate. It is what separates three finders of one symbol from three of several. */
export const bestTiming = (image: GrayImage, trio: Trio): number => {
  const near = nearestSize(estimateSize(trio));
  let best = 0;
  for (let step = -2; step <= 2; step++) {
    const size = near + 4 * step;
    if (size < MIN_SIZE || size > MAX_SIZE) continue;
    const score = timingScore(image, trio, size) - 0.05 * Math.abs(step);
    best = Math.max(best, score);
  }
  return best;
};

/** A size a symbol could have, and its timing score. */
export interface SizeGuess {
  readonly size: number;
  readonly timing: number;
}

/** Sizes worth trying, most plausible first. A tenth either way of the estimate covers what a bent symbol does to it. */
export const rankSizes = (image: GrayImage, trio: Trio): SizeGuess[] => {
  const estimate = estimateSize(trio);
  const near = nearestSize(estimate);
  const reach = Math.max(1, Math.round((near * 0.1) / 4));
  const guesses: Array<SizeGuess & { rank: number }> = [];
  for (let step = -reach; step <= reach; step++) {
    const size = near + 4 * step;
    if (size < MIN_SIZE || size > MAX_SIZE) continue;
    const timing = timingScore(image, trio, size);
    const rank = timing - (Math.abs(size - estimate) / estimate) * 1.5;
    guesses.push({ size, timing, rank });
  }
  return guesses.toSorted((a, b) => b.rank - a.rank);
};

/** Read modules around a finder as signed darkness, taking the finder's own rings as the reference for dark and light. */
const readerNear = (
  image: GrayImage,
  pose: Pose
): ((x: number, y: number) => number) => {
  const at = (x: number, y: number): number =>
    sampleGray(
      image,
      pose.x + x * pose.ux + y * pose.vx,
      pose.y + x * pose.uy + y * pose.vy
    );

  let dark = 0;
  let light = 0;
  for (let y = -3; y <= 3; y++) {
    for (let x = -3; x <= 3; x++) {
      if (Math.max(Math.abs(x), Math.abs(y)) === 2) light += at(x, y) / 16;
      else dark += at(x, y) / 33;
    }
  }
  const middle = (dark + light) / 2;
  const half = Math.max(2, (light - dark) / 2);
  return (x, y) => Math.max(-1, Math.min(1, (middle - at(x, y)) / half));
};

/**
 * How well the format field matches any legal format, from -1 to 1, read from the finder poses alone.
 *
 * The field runs along the inner edges of the finders, so it can be checked before anything is known about the rest of the symbol. That makes it the cheapest evidence there is that three finders belong together: of the finder trios in photographs with no QR symbol, this and the timing score reject 94%.
 */
export const formatEvidence = (
  image: GrayImage,
  { topLeft, topRight, bottomLeft }: Trio
): number => {
  const a = readerNear(image, topLeft);
  const b = readerNear(image, topRight);
  const c = readerNear(image, bottomLeft);

  // Each bit is written twice. The second pair of rows is the same field read from a mirrored symbol, where the axes trade places.
  const plain: number[] = [];
  const mirrored: number[] = [];
  const add = (x: number, y: number): void => {
    plain.push(a(x, y));
    mirrored.push(a(y, x));
  };
  for (let x = 0; x <= 5; x++) add(x - 3, 5);
  add(4, 5);
  add(5, 5);
  add(5, 4);
  for (let y = 5; y >= 0; y--) add(5, y - 3);
  for (let i = 0; i < 7; i++) {
    plain[i] += c(5, 3 - i);
    mirrored[i] += b(3 - i, 5);
  }
  for (let i = 7; i < 15; i++) {
    plain[i] += b(i - 11, 5);
    mirrored[i] += c(5, i - 11);
  }

  let best = 0;
  for (let index = 0; index < 32; index++) {
    const sequence = formatSequence(index);
    let upright = 0;
    let flipped = 0;
    for (let bit = 0; bit < 15; bit++) {
      const value = ((sequence >> (14 - bit)) & 1) === 1 ? 1 : -1;
      upright += value * plain[bit];
      flipped += value * mirrored[bit];
    }
    best = Math.max(best, upright / 30, flipped / 30);
  }
  return best;
};

/** Local maxima of a template swept over a square of module offsets, best first. */
const sweep = (
  image: GrayImage,
  pattern: Template,
  floor: number,
  center: Omit<Pose, "score">,
  /** Half the side of the square, and the grid spacing, in modules. */
  { reach, step }: { reach: number; step: number },
  { threshold, apart }: { threshold: number; apart: number }
): Array<{ x: number; y: number; score: number }> => {
  const { x, y, ux, uy, vx, vy } = center;
  const half = Math.ceil(reach / step);
  const side = 2 * half + 1;
  const scores = new Float32Array(side * side);
  const at = Float64Array.of(0, 0, ux, uy, vx, vy);
  const place = (row: number, column: number): void => {
    const across = step * (column - half);
    const along = step * (row - half);
    at[0] = x + across * ux + along * vx;
    at[1] = y + across * uy + along * vy;
  };

  for (let row = 0; row < side; row++) {
    for (let column = 0; column < side; column++) {
      place(row, column);
      if (
        at[0] < 0 ||
        at[1] < 0 ||
        at[0] >= image.width ||
        at[1] >= image.height
      ) {
        continue;
      }
      scores[row * side + column] = correlate(image, pattern, at, floor);
    }
  }

  const isPeak = (row: number, column: number, score: number): boolean => {
    for (let j = -apart; j <= apart; j++) {
      for (let i = -apart; i <= apart; i++) {
        const r = row + j;
        const c = column + i;
        if (r < 0 || c < 0 || r >= side || c >= side) continue;
        if (scores[r * side + c] > score) return false;
      }
    }
    return true;
  };

  const peaks: Array<{ x: number; y: number; score: number }> = [];
  for (let row = 0; row < side; row++) {
    for (let column = 0; column < side; column++) {
      const score = scores[row * side + column];
      if (score < threshold || !isPeak(row, column, score)) continue;
      place(row, column);
      peaks.push({ x: at[0], y: at[1], score });
    }
  }
  return peaks.toSorted((a, b) => b.score - a.score);
};

/** Look for a finder near where one is expected. */
export const seekFinder = (
  image: GrayImage,
  expected: Omit<Pose, "score">,
  reach: number
): Pose[] =>
  sweep(
    image,
    FINDER_COARSE,
    FINDER_FLOOR,
    expected,
    { reach, step: 0.7 },
    { threshold: 0.4, apart: 2 }
  )
    .slice(0, 2)
    .map(({ x, y }) => refineFinder(image, { ...expected, x, y }))
    .filter(({ score }) => score > 0.5);

/** Look for alignment patterns near where one is expected. Data can imitate one, so this returns several for the caller to try. */
export const seekAlignment = (
  image: GrayImage,
  expected: Omit<Pose, "score">,
  reach: number
): Pose[] => {
  const found: Pose[] = [];
  const module = moduleSize(expected);
  const peaks = sweep(
    image,
    ALIGNMENT_COARSE,
    ALIGNMENT_FLOOR,
    expected,
    { reach, step: 0.34 },
    { threshold: 0.5, apart: 1 }
  );
  for (const { x, y } of peaks.slice(0, 6)) {
    const pose = climb(
      image,
      ALIGNMENT,
      ALIGNMENT_FLOOR,
      { ...expected, x, y },
      ALIGNMENT_SEARCH
    );
    const repeated = found.some(
      (other) => Math.hypot(other.x - pose.x, other.y - pose.y) < module
    );
    if (pose.score >= 0.55 && !repeated) found.push(pose);
  }
  return found.toSorted((a, b) => b.score - a.score).slice(0, 3);
};
