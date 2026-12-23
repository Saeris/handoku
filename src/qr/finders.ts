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
const COS = Array.from({ length: RAYS / 2 }, (_, i) =>
  Math.cos((i * 2 * Math.PI) / RAYS)
);
const SIN = Array.from({ length: RAYS / 2 }, (_, i) =>
  Math.sin((i * 2 * Math.PI) / RAYS)
);

/** Below this score a candidate is texture. */
const MIN_QUALITY = 4;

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
  readonly order: number;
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

/**
 * The finders a later row could still cross, filed by column so that a row is compared only with what is above it.
 *
 * Printed texture, such as cloth or a halftone, matches thousands of times in a photograph. Comparing each match with every other one near its row costs more than the rest of the search together.
 */
class OpenSightings {
  static readonly #COLUMNS = 32;
  readonly #files: Sighting[][];

  constructor(width: number) {
    this.#files = Array.from(
      { length: Math.trunc(width / OpenSightings.#COLUMNS) + 1 },
      () => []
    );
  }

  #fileOf(x: number): number {
    return Math.max(
      0,
      Math.min(this.#files.length - 1, Math.trunc(x / OpenSightings.#COLUMNS))
    );
  }

  add(sighting: Sighting): void {
    this.#files[this.#fileOf(sighting.x)].push(sighting);
  }

  /** The latest sighting that could be the same finder, if there is one. */
  nearest(x: number, y: number, module: number): Sighting | undefined {
    // The two module sizes may differ 2.5 times and the reach is 1.6 of the larger.
    const farthest = 4 * module;
    const last = this.#fileOf(x + farthest);
    let latest: Sighting | undefined;
    for (let file = this.#fileOf(x - farthest); file <= last; file++) {
      for (const other of this.#files[file]) {
        if (latest !== undefined && other.order < latest.order) continue;
        const reach = 1.6 * Math.max(other.module, module);
        if (
          Math.abs(other.x - x) < reach &&
          Math.abs(other.y - y) < reach &&
          other.module < 2.5 * module &&
          module < 2.5 * other.module
        ) {
          latest = other;
        }
      }
    }
    return latest;
  }

  /** Average another crossing into a sighting. */
  merge(sighting: Sighting, x: number, y: number, module: number): void {
    const before = this.#fileOf(sighting.x);
    sighting.count++;
    sighting.x += (x - sighting.x) / sighting.count;
    sighting.y += (y - sighting.y) / sighting.count;
    sighting.module += (module - sighting.module) / sighting.count;
    if (this.#fileOf(sighting.x) === before) return;
    const file = this.#files[before];
    file.splice(file.indexOf(sighting), 1);
    this.add(sighting);
  }

  /** Forget what no row from this one on could cross. Every limit in {@link nearest} and {@link confirmColumn} is a multiple of the module size, and together they come to less than this. */
  closeAbove(row: number): void {
    for (const [i, file] of this.#files.entries()) {
      this.#files[i] = file.filter(
        ({ y, module }) => row - y < 10 * module + 2
      );
    }
  }
}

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
  const open = new OpenSightings(width);
  const starts = new Int32Array(width + 2);

  for (let y = 1; y < height; y++) {
    if (y % ROWS_PER_CHECK === 0) {
      if (expired()) return [];
      open.closeAbove(y);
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

      const known = open.nearest(x, center, module);
      if (known !== undefined) {
        open.merge(known, x, center, module);
        continue;
      }
      const order = found.length;
      const sighting = { x, y: center, module, count: 1, order };
      found.push(sighting);
      open.add(sighting);
    }
  }
  return found;
};

/** The most a pair of opposite rays can add to a score. */
const MAX_PER_PAIR = 1.7;
/** The score a sighting needs before it is centred on its rings, which can only help it so far: of 7,605 that ended above 6, 37 began below this, and none of the 1,401 that ended above 8. */
const MIN_FIRST = 2;

/** What the outer edge of the dark ring adds, if it was found and is about where a finder has it. */
const borderScore = (edges: Float64Array): number => {
  const outer = edges[1];
  const border = edges[2];
  if (border === 0) return 0;
  const spread = Math.abs(Math.log(border / outer / 1.4));
  return spread < 0.35 ? 0.35 * (1 - spread / 0.35) : 0;
};

/** Score a sighting by its rings in every direction, and centre it on them. Most are texture, so it stops once the score cannot come to enough. */
const examine = (
  matrix: BitMatrix,
  { x, y, module, count }: Sighting
): FinderCandidate | null => {
  const half = RAYS / 2;
  const reach = module * RAY_REACH;
  const front = new Float64Array(3);
  const behind = new Float64Array(3);
  let cx = x;
  let cy = y;
  let score = 0;

  for (const least of [MIN_FIRST, MIN_QUALITY]) {
    score = 0;
    let shiftX = 0;
    let shiftY = 0;
    let used = 0;
    // Opposite rays are judged together, so that perspective pushing the centre off does not count against a true finder.
    for (let ray = 0; ray < half; ray++) {
      if (score + (half - ray) * MAX_PER_PAIR < least) return null;
      const dx = COS[ray];
      const dy = SIN[ray];
      if (
        !walkRings(matrix, cx, cy, dx, dy, reach, front) ||
        !walkRings(matrix, cx, cy, -dx, -dy, reach, behind)
      ) {
        continue;
      }

      const ratio = (front[1] + behind[1]) / (front[0] + behind[0]);
      const error = Math.abs(Math.log(ratio / (5 / 3)));
      if (error > 0.45) continue;

      score += 1 - error / 0.45;
      score -= Math.min(0.5, Math.abs(Math.log(front[1] / behind[1])));
      score += borderScore(front) + borderScore(behind);

      const offset = (front[1] - behind[1]) / 2;
      if (Math.abs(offset) < module * 1.5) {
        shiftX += offset * dx;
        shiftY += offset * dy;
        used++;
      }
    }
    if (score < least) return null;

    if (least === MIN_FIRST && used > 3) {
      cx += (2 * shiftX) / used;
      cy += (2 * shiftY) / used;
    }
  }

  return {
    x: cx,
    y: cy,
    module,
    quality: score + Math.min(2, count / module),
    matrix
  };
};

/** Crossings, per pixel of module size, of a finder seen at once. A whole one has three, and texture that matches by chance seldom has two in line. */
const SEEN_AT_ONCE = 1.5;
/** Places to look among first: the three of one symbol and room for what is mistaken for one. */
const FIRST_LOOK = 12;
/** Places to consider in the end. */
const LONG_LOOK = 48;
/** Rows can match this often before the frame is taken to be covered in texture or grain. A finder that stands out from that is still found, and one that does not cannot be picked out of it. */
const TEXTURED = 6000;

const best = (
  candidates: readonly FinderCandidate[],
  limit: number
): FinderCandidate[] =>
  candidates.toSorted((a, b) => b.quality - a.quality).slice(0, limit);

/** A finder search that can stop early. */
export interface FinderSearch {
  /** The few places that stand out most, best first. */
  readonly clearest: readonly FinderCandidate[];
  /** Everywhere that could be a finder, best first. Examines the places left out so far, unless there is no time to or the frame is so full of texture that nothing faint could be told from it. */
  readonly all: () => readonly FinderCandidate[];
}

/**
 * Look for finders in a matrix, the ones that stand out first.
 *
 * Cloth, gravel or a halftone behind a symbol matches the rough test for a finder thousands of times over, and examining each match takes far longer than reading the symbol. The finders of a sharp symbol are not hard to tell apart from it: many rows in line cross them. So those places are examined at once and the rest only if the symbol does not read.
 *
 * Finds nothing if `expired` turns true on the way.
 */
export const searchFinders = (
  matrix: BitMatrix,
  expired: () => boolean = () => false
): FinderSearch => {
  const examineAll = (some: readonly Sighting[]): FinderCandidate[] => {
    const candidates: FinderCandidate[] = [];
    for (const sighting of some) {
      if (expired()) return [];
      const candidate = examine(matrix, sighting);
      if (candidate !== null) candidates.push(candidate);
    }
    return candidates;
  };

  const clear: Sighting[] = [];
  const faint: Sighting[] = [];
  const found = sightings(matrix, expired);
  for (const sighting of found) {
    const crossings = sighting.count / sighting.module;
    if (crossings >= SEEN_AT_ONCE) clear.push(sighting);
    else if (crossings >= MIN_ROWS) faint.push(sighting);
  }
  const examined = examineAll(clear);
  const clearest = best(examined, FIRST_LOOK);
  let all = found.length > TEXTURED ? clearest : null;
  return {
    clearest,
    all: () => {
      all ??= best([...examined, ...examineAll(faint)], LONG_LOOK);
      return all;
    }
  };
};

/** Find the most finder-like places in a matrix, best first. Finds nothing if `expired` turns true on the way. */
export const detectFinders = (
  matrix: BitMatrix,
  expired?: () => boolean
): readonly FinderCandidate[] => searchFinders(matrix, expired).all();
