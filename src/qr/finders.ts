/**
 * Finding finder patterns in a thresholded image.
 *
 * The threshold is only trusted this far: to say roughly where the finders are and how wide their rings look from each direction. Everything after this works on grey levels, because a threshold that is wrong for one part of a photograph destroys information no later stage can recover.
 */

import type { BitMatrix } from "../types.js";

/** A possible finder pattern, in the pixels of the matrix it was found in. */
export interface FinderCandidate {
  readonly x: number;
  readonly y: number;
  /** Rough module size. It is an average over directions, so {@link moduleAlong} is what to use under perspective. */
  readonly module: number;
  /** How much the rings around the centre look like a finder's. A clean one scores about 15, and texture that happens to match on one row about 6. */
  readonly quality: number;
  readonly matrix: BitMatrix;
}

const RAYS = 16;
const COS = Array.from({ length: RAYS }, (_, i) =>
  Math.cos((i * 2 * Math.PI) / RAYS)
);
const SIN = Array.from({ length: RAYS }, (_, i) =>
  Math.sin((i * 2 * Math.PI) / RAYS)
);

/** Below this score a candidate is texture. */
const MIN_QUALITY = 4;

/** Rows can match this often before the frame is taken to be grain, which holds no finder this scan could pick out. */
const GRAIN_LIMIT = 6000;

/** Rows that must cross a finder, per pixel of module size. Its core is three modules tall, so a true one has plenty to spare. */
const MIN_ROWS = 0.8;

/** How far to look for a finder's edge, in modules. */
const RAY_REACH = 9;

/**
 * Walk outwards from inside the core, recording the distance to each colour change until `edges` is full.
 *
 * Returns whether both edges of the light ring were found, which is all a caller can rely on: a symbol printed to the edge of the image has no pixels past its outer ring.
 */
const walkRings = (
  { bits, width, height }: BitMatrix,
  x: number,
  y: number,
  dx: number,
  dy: number,
  reach: number,
  edges: Float64Array
): boolean => {
  let expected = 1;
  let found = 0;
  edges.fill(0);

  for (let distance = 0.5; distance < reach; distance += 0.5) {
    const px = Math.trunc(x + dx * distance);
    const py = Math.trunc(y + dy * distance);
    if (px < 0 || py < 0 || px >= width || py >= height) break;
    if (bits[py * width + px] === expected) continue;

    edges[found++] = distance - 0.25;
    if (found === edges.length) break;
    expected ^= 1;
  }
  return found >= 2;
};

/**
 * Module size along one direction, measured from the light ring.
 *
 * Foreshortening shrinks modules by a different amount in each direction, so a single size per finder misjudges how many modules lie between two of them.
 */
export const moduleAlong = (
  { matrix, x, y, module }: FinderCandidate,
  dx: number,
  dy: number
): number => {
  const edges = new Float64Array(2);
  let sum = 0;
  let count = 0;

  // A small fan each way, so that one speck does not decide it.
  for (const slant of [0, 0.09, -0.09]) {
    const rx = dx - slant * dy;
    const ry = dy + slant * dx;
    for (const sign of [1, -1]) {
      const reach = module * RAY_REACH;
      if (!walkRings(matrix, x, y, sign * rx, sign * ry, reach, edges)) {
        continue;
      }
      // The ring's edges lie 1.5 and 2.5 modules out.
      sum += (edges[1] / 2.5) * 0.6 + (edges[0] / 1.5) * 0.4;
      count++;
    }
  }
  return count === 0 ? module : sum / count;
};

interface Sighting {
  x: number;
  y: number;
  module: number;
  count: number;
}

/**
 * Check a core found on a row by the column through it.
 *
 * Returns the vertical centre, or `null` when the column does not look like a finder's.
 */
const confirmColumn = (
  { bits, width, height }: BitMatrix,
  column: number,
  row: number,
  core: number,
  reach: number
): number | null => {
  let top = row;
  let bottom = row;
  while (
    top > 0 &&
    bits[(top - 1) * width + column] === 1 &&
    row - top < reach
  ) {
    top--;
  }
  while (
    bottom < height - 1 &&
    bits[(bottom + 1) * width + column] === 1 &&
    bottom - row < reach
  ) {
    bottom++;
  }

  const tall = bottom - top + 1;
  if (tall < 2 || tall >= reach || tall > core * 5 || tall * 5 < core) {
    return null;
  }

  let above = top - 1;
  let below = bottom + 1;
  while (
    above >= 0 &&
    bits[above * width + column] === 0 &&
    top - above < reach
  ) {
    above--;
  }
  while (
    below < height &&
    bits[below * width + column] === 0 &&
    below - bottom < reach
  ) {
    below++;
  }
  if (above < 0 || below >= height) return null;

  const upper = top - 1 - above;
  const lower = below - bottom - 1;
  const module = (tall + upper + lower) / 5;
  if (
    Math.abs(upper - lower) > 0.9 * module + 1 ||
    tall < 1.6 * module ||
    tall > 4.1 * module + 0.5
  ) {
    return null;
  }
  return (top + bottom + 1) / 2;
};

/** Whether a later row could still cross the same finder. Every limit in {@link nearest} and {@link confirmColumn} is a multiple of the module size, and together they come to less than this. */
const isWithinReach = (sighting: Sighting, row: number): boolean =>
  row - sighting.y < 10 * sighting.module + 2;

/** The sighting of the same finder from an earlier row, if there is one. The latest are the likeliest, so they are tried first. */
const nearest = (
  open: readonly Sighting[],
  x: number,
  y: number,
  module: number
): Sighting | undefined =>
  open.findLast((other) => {
    const reach = 1.6 * Math.max(other.module, module);
    return (
      Math.abs(other.x - x) < reach &&
      Math.abs(other.y - y) < reach &&
      other.module < 2.5 * module &&
      module < 2.5 * other.module
    );
  });

/** Rows to scan between looks at the clock. */
const ROWS_PER_CHECK = 16;

/**
 * Collect every place a row crosses something shaped like a finder.
 *
 * Only the inner light-dark-light runs are held to the 1:3:1 ratio. The outer ring merges with whatever is printed against it when a symbol has no quiet zone, so its runs only have to exist.
 */
const sightings = (matrix: BitMatrix, expired: () => boolean): Sighting[] => {
  const { bits, width, height } = matrix;
  const found: Sighting[] = [];
  let open: Sighting[] = [];
  const starts = new Int32Array(width + 2);

  for (let y = 1; y < height; y++) {
    if (y % ROWS_PER_CHECK === 0) {
      if (expired()) return [];
      const row = y;
      open = open.filter((sighting) => isWithinReach(sighting, row));
    }
    const row = y * width;
    let runs = 0;
    let previous = -1;
    for (let x = 0; x < width; x++) {
      const bit = bits[row + x];
      if (bit === previous) continue;
      starts[runs++] = x;
      previous = bit;
    }
    starts[runs] = width;

    for (let i = bits[row] === 1 ? 0 : 1; i + 4 < runs; i += 2) {
      const left = starts[i + 2] - starts[i + 1];
      const core = starts[i + 3] - starts[i + 2];
      const right = starts[i + 4] - starts[i + 3];
      const module = (left + core + right) / 5;
      if (
        module < 0.8 ||
        Math.abs(left - right) > 0.8 * module + 1 ||
        core < 1.7 * module ||
        core > 4 * module + 0.5 ||
        Math.min(left, right) < 0.35 * module ||
        starts[i + 1] - starts[i] < 0.4 * module ||
        starts[i + 5] - starts[i + 4] < 0.4 * module
      ) {
        continue;
      }

      const x = (starts[i + 2] + starts[i + 3]) / 2;
      const center = confirmColumn(matrix, Math.trunc(x), y, core, module * 12);
      if (center === null) continue;

      const known = nearest(open, x, center, module);
      if (known === undefined) {
        if (found.length > GRAIN_LIMIT) return [];
        const sighting = { x, y: center, module, count: 1 };
        found.push(sighting);
        open.push(sighting);
        continue;
      }
      known.count++;
      known.x += (x - known.x) / known.count;
      known.y += (center - known.y) / known.count;
      known.module += (module - known.module) / known.count;
    }
  }
  return found;
};

/** Score a sighting by its rings in every direction, and centre it on them. */
const examine = (
  matrix: BitMatrix,
  { x, y, module, count }: Sighting
): FinderCandidate => {
  const half = RAYS / 2;
  const inner = new Float64Array(RAYS);
  const outer = new Float64Array(RAYS);
  const border = new Float64Array(RAYS);
  const edges = new Float64Array(3);
  let cx = x;
  let cy = y;
  let score = 0;

  for (let pass = 0; pass < 2; pass++) {
    for (let ray = 0; ray < RAYS; ray++) {
      const reach = module * RAY_REACH;
      const seen = walkRings(matrix, cx, cy, COS[ray], SIN[ray], reach, edges);
      inner[ray] = seen ? edges[0] : 0;
      outer[ray] = seen ? edges[1] : 0;
      border[ray] = seen ? edges[2] : 0;
    }

    score = 0;
    let shiftX = 0;
    let shiftY = 0;
    let used = 0;
    // Opposite rays are judged together, so that perspective pushing the centre off does not count against a true finder.
    for (let ray = 0; ray < half; ray++) {
      const back = ray + half;
      if (inner[ray] === 0 || inner[back] === 0) continue;

      const ratio = (outer[ray] + outer[back]) / (inner[ray] + inner[back]);
      const error = Math.abs(Math.log(ratio / (5 / 3)));
      if (error > 0.45) continue;

      score += 1 - error / 0.45;
      score -= Math.min(0.5, Math.abs(Math.log(outer[ray] / outer[back])));
      for (const side of [ray, back]) {
        if (border[side] === 0) continue;
        const spread = Math.abs(Math.log(border[side] / outer[side] / 1.4));
        if (spread < 0.35) score += 0.35 * (1 - spread / 0.35);
      }

      const offset = (outer[ray] - outer[back]) / 2;
      if (Math.abs(offset) < module * 1.5) {
        shiftX += offset * COS[ray];
        shiftY += offset * SIN[ray];
        used++;
      }
    }

    if (pass === 0 && used > 3) {
      cx += (2 * shiftX) / used;
      cy += (2 * shiftY) / used;
    }
  }

  return {
    x: cx,
    y: cy,
    module,
    quality: score >= MIN_QUALITY ? score + Math.min(2, count / module) : 0,
    matrix
  };
};

/** Find the `limit` most finder-like places in a matrix, best first. Finds nothing if `expired` turns true on the way. */
export const detectFinders = (
  matrix: BitMatrix,
  expired: () => boolean = () => false,
  limit = 48
): FinderCandidate[] =>
  sightings(matrix, expired)
    .filter(({ count, module }) => count >= MIN_ROWS * module)
    .flatMap((sighting) => (expired() ? [] : [examine(matrix, sighting)]))
    .filter(({ quality }) => quality > 0)
    .toSorted((a, b) => b.quality - a.quality)
    .slice(0, limit);
