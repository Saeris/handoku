/**
 * Reading a symbol that is not flat, by guessing what it is wrapped round.
 *
 * A label on a bottle, a page that lies open or a card that is held in the hand curves one way and stays straight the other. Which way is not measured, and neither is how tightly. There is a short list, sixteen ways to curve and for each of them how tightly, and an entry of it is laid over the whole symbol at once. For each, the camera that shows it as it is seen follows from the patterns that are printed on every symbol of its size, all of them together, and so does one figure for how well those show through it. The best few are read, and error correction says whether one of them was right.
 *
 * A grid laid that way has a dozen numbers in it, whatever the size of the symbol. It cannot follow a crease or a bubble, and what is crumpled stays unread unless error correction makes up for that. In return no part of it can slide off by a module on its own, it never takes data for more than what it is there for, and it costs the same for every guess.
 *
 * All of the shapes are in this file, and {@link SHAPES} turns them off.
 */

import type { GrayImage, Point } from "./types.js";

/** The one switch for symbols that are not flat. With `isOn` set to `false` each is laid flat, in perspective, and nothing else has to change: the tests of what is bent are skipped then. */
export const SHAPES: { readonly isOn: boolean } = { isOn: true };

/** What a repair has to leave over in a symbol that is read through a guessed grid, in bits, beyond what it has to otherwise. Each guess is one more chance for random codewords to add up, and this is for up to 64 of them, so that all together are no likelier to go wrong than one reading is. It only matters where there are few check codewords: no repair of a QR code leaves less than that, whichever grid it is read through. */
export const GUESS_COST = 6;

/** A surface that curves one way, as something wrapped round a cylinder does. */
export interface Shape {
  /** The way it curves, in the symbol, as a vector of length 1. */
  readonly across: number;
  readonly down: number;
  /** How far it turns from the middle of the symbol to a point half its longer side away, in radians. At 0 it is as good as flat over that distance, and still not flat. */
  readonly turn: number;
}

/** Size of a symbol in modules. */
export interface Extent {
  readonly columns: number;
  readonly rows: number;
}

/** A symbol of some size and shape, as a camera sees it. */
export interface Grid extends Extent {
  /** `null` if it is flat. */
  readonly shape: Shape | null;
  /** Three rows of four, which take a point of the surface to one of the image. */
  readonly camera: Float64Array;
}

/** A point of the symbol, in modules from its top left corner, and where it is in the image. Pixel centres are at whole and a half. */
export interface Landmark extends Point {
  readonly column: number;
  readonly row: number;
}

/** Which numbers of the camera there are to find. The first of its last row is 1, and a flat symbol has no depth to look at. */
const UNKNOWNS = {
  flat: [0, 1, 2, 4, 5, 6, 9, 10],
  bent: [0, 1, 2, 3, 4, 5, 6, 7, 9, 10, 11]
} as const;
const unknownsOf = (shape: Shape | null): readonly number[] =>
  shape === null ? UNKNOWNS.flat : UNKNOWNS.bent;

/** Scratch space for {@link surfaceAt}, which is called for every module. */
const POINT = new Float64Array(4);

/** Write where a point of the symbol is on its surface: 1, how far along the curve, how far across it, and how deep. In units of half the longer side, from the middle. */
const surfaceAt = (
  { columns, rows, shape }: Extent & { readonly shape: Shape | null },
  column: number,
  row: number
): void => {
  const half = Math.max(columns, rows) / 2;
  const u = (column - columns / 2) / half;
  const v = (row - rows / 2) / half;
  POINT[0] = 1;
  if (shape === null) {
    POINT[1] = u;
    POINT[2] = v;
    POINT[3] = 0;
    return;
  }
  const { across, down, turn } = shape;
  const along = across * u + down * v;
  const s = (along * turn) ** 2;
  // The sine of the angle and one less its cosine, by their series, so that there is no dividing by a turn of 0.
  POINT[1] = along * (1 - (s / 6) * (1 - (s / 20) * (1 - s / 42)));
  POINT[2] = across * v - down * u;
  POINT[3] = along * along * (1 - (s / 12) * (1 - (s / 30) * (1 - s / 56)));
};

/** Where a point of the symbol is in the image. */
export const placeOn = (grid: Grid, column: number, row: number): Point => {
  surfaceAt(grid, column, row);
  const { camera: c } = grid;
  const a = POINT[1];
  const b = POINT[2];
  const z = POINT[3];
  const w = c[8] + c[9] * a + c[10] * b + c[11] * z;
  return {
    x: (c[0] + c[1] * a + c[2] * b + c[3] * z) / w,
    y: (c[4] + c[5] * a + c[6] * b + c[7] * z) / w
  };
};

/** Pixels to a module in the middle of the symbol. */
export const scaleOf = (grid: Grid): number => {
  const column = grid.columns / 2;
  const row = grid.rows / 2;
  const at = placeOn(grid, column, row);
  const right = placeOn(grid, column + 1, row);
  const below = placeOn(grid, column, row + 1);
  const area =
    (right.x - at.x) * (below.y - at.y) - (right.y - at.y) * (below.x - at.x);
  return Math.sqrt(Math.abs(area)) || 1;
};

/** Solve equations given as rows with the right side at the end, in place. `null` if they have no one answer. */
const solve = (m: Float64Array, count: number): Float64Array | null => {
  const width = count + 1;
  for (let i = 0; i < count; i++) {
    let pivot = i;
    for (let r = i + 1; r < count; r++) {
      if (Math.abs(m[r * width + i]) > Math.abs(m[pivot * width + i])) {
        pivot = r;
      }
    }
    if (Math.abs(m[pivot * width + i]) < 1e-12) return null;
    for (let k = i; k < width; k++) {
      const swapped = m[i * width + k];
      m[i * width + k] = m[pivot * width + k];
      m[pivot * width + k] = swapped;
    }
    for (let r = i + 1; r < count; r++) {
      const factor = m[r * width + i] / m[i * width + i];
      for (let k = i; k < width; k++) {
        m[r * width + k] -= factor * m[i * width + k];
      }
    }
  }
  const found = new Float64Array(count);
  for (let i = count - 1; i >= 0; i--) {
    let sum = m[i * width + count];
    for (let k = i + 1; k < count; k++) sum -= m[i * width + k] * found[k];
    found[i] = sum / m[i * width + i];
  }
  return found.every((value) => Number.isFinite(value)) ? found : null;
};

/** How much nearer than its middle the nearest part of a symbol may be, as what the camera divides by there. */
const LEAST_DEPTH = 0.12;
/** Whether the whole symbol is before the camera. */
const isInSight = (grid: Grid): boolean => {
  const { columns, rows, camera } = grid;
  for (let i = 0; i < 25; i++) {
    surfaceAt(grid, (columns * (i % 5)) / 4, (rows * Math.trunc(i / 5)) / 4);
    const depth =
      1 + camera[9] * POINT[1] + camera[10] * POINT[2] + camera[11] * POINT[3];
    if (!(depth > LEAST_DEPTH)) return false;
  }
  return true;
};

/** How strongly a number that the landmarks do not settle is held at 0, and the same for the tilt of the depth, which hardly shows and is the first to go astray. */
const HOLD = { any: 1e-6, depth: 1e-3 } as const;

/** The grid of a symbol of this shape that comes nearest to all of the landmarks together, or `null` if none does that a camera could see. */
export const gridThrough = (
  { columns, rows }: Extent,
  shape: Shape | null,
  landmarks: readonly Landmark[]
): Grid | null => {
  const unknowns = unknownsOf(shape);
  const count = unknowns.length;
  const width = count + 1;
  // Measured from their middle and in units of their spread, to keep the equations well conditioned.
  const middle = { x: 0, y: 0 };
  for (const { x, y } of landmarks) {
    middle.x += x / landmarks.length;
    middle.y += y / landmarks.length;
  }
  const spread = Math.max(
    1,
    ...landmarks.map(({ x, y }) => Math.hypot(x - middle.x, y - middle.y))
  );

  const equations = new Float64Array(count * width);
  const terms = new Float64Array(12);
  const add = (at: number, goal: number): void => {
    terms.fill(0);
    for (let k = 0; k < 4; k++) {
      terms[at + k] = POINT[k];
      terms[8 + k] = -goal * POINT[k];
    }
    for (let i = 0; i < count; i++) {
      const term = terms[unknowns[i]];
      if (term === 0) continue;
      for (let j = 0; j < count; j++) {
        equations[i * width + j] += term * terms[unknowns[j]];
      }
      equations[i * width + count] += term * goal;
    }
  };
  for (const { column, row, x, y } of landmarks) {
    surfaceAt({ columns, rows, shape }, column, row);
    add(0, (x - middle.x) / spread);
    add(4, (y - middle.y) / spread);
  }
  for (const [i, unknown] of unknowns.entries()) {
    const hold = unknown === 11 ? HOLD.depth : HOLD.any;
    equations[i * width + i] += hold * landmarks.length;
  }
  const found = solve(equations, count);
  if (found === null) return null;

  const camera = new Float64Array(12);
  camera[8] = 1;
  for (const [i, unknown] of unknowns.entries()) camera[unknown] = found[i];
  for (let k = 0; k < 4; k++) {
    camera[k] = camera[k] * spread + middle.x * camera[8 + k];
    camera[4 + k] = camera[4 + k] * spread + middle.y * camera[8 + k];
  }
  const grid = { columns, rows, shape, camera };
  return isInSight(grid) ? grid : null;
};

/** Grey level between pixels, whose centres are at whole and a half. */
const grayAt = (
  { data, width, height }: GrayImage,
  px: number,
  py: number
): number => {
  let x = px - 0.5;
  let y = py - 0.5;
  // Asked this way round, a place that is not a number is one in the image.
  if (!(x > 0)) x = 0;
  else if (x > width - 1.001) x = width - 1.001;
  if (!(y > 0)) y = 0;
  else if (y > height - 1.001) y = height - 1.001;
  const left = Math.trunc(x);
  const top = Math.trunc(y);
  const fx = x - left;
  const at = top * width + left;
  const below = at + width;
  const upper = data[at] + (data[at + 1] - data[at]) * fx;
  const lower = data[below] + (data[below + 1] - data[below]) * fx;
  return upper + (lower - upper) * (y - top);
};

/** How far from the middle of a module it is looked at. Averaging most of it is what survives specks and worn print, and places near its edges are what notice a grid that is slightly off. */
const SPREAD = 0.28;

/** Average grey level of every module, row by row. */
export const sampleGrid = (image: GrayImage, grid: Grid): Float32Array => {
  const { columns, rows } = grid;
  const grays = new Float32Array(columns * rows);
  for (let row = 0; row < rows; row++) {
    let { x, y } = placeOn(grid, 0.5, row + 0.5);
    for (let column = 0; column < columns; column++) {
      const right = placeOn(grid, column + 1.5, row + 0.5);
      const below = placeOn(grid, column + 0.5, row + 1.5);
      const ux = (right.x - x) * SPREAD;
      const uy = (right.y - y) * SPREAD;
      const vx = (below.x - x) * SPREAD;
      const vy = (below.y - y) * SPREAD;
      let sum = 0;
      for (let b = -1; b <= 1; b++) {
        for (let a = -1; a <= 1; a++) {
          sum += grayAt(image, x + a * ux + b * vx, y + a * uy + b * vy);
        }
      }
      grays[row * columns + column] = sum / 9;
      ({ x, y } = right);
    }
  }
  return grays;
};

/** Places in modules beside each other of which one is dark and the other light on every symbol of a size, as `x, y` in the dark one, `x, y` in the light one, and how much they count. Comparing neighbours makes this indifferent to shadows. */
export type Pairs = Float64Array;
const PAIR = 5;

/**
 * The pairs for a size, at most about so many and taken evenly from all over it.
 *
 * `colourOf` says what is printed on every symbol of the size, 1 for dark, 0 for light and anything else for what differs from one to the next, and is asked about the modules just outside it as well. `weightOf` says how much a module counts, and where `thinningOf` is 3 one in three pairs is kept and counts for all of them.
 */
export const pairsOf = (
  { columns, rows }: Extent,
  colourOf: (column: number, row: number) => number,
  most: number,
  weightOf: (column: number, row: number) => number = () => 1,
  thinningOf: (column: number, row: number) => number = () => 1
): Pairs => {
  const pairs: number[][] = [];
  let seen = 0;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      if (colourOf(x, y) !== 1) continue;
      const beside: ReadonlyArray<readonly [number, number]> = [
        [x + 1, y],
        [x - 1, y],
        [x, y + 1],
        [x, y - 1]
      ];
      for (const [lightX, lightY] of beside) {
        if (colourOf(lightX, lightY) !== 0) continue;
        for (const at of [0.5 - SPREAD, 0.5 + SPREAD]) {
          const thinning = thinningOf(x, y);
          if (seen++ % thinning > 0) continue;
          const weight = thinning * weightOf(x, y);
          pairs.push([x + at, y + at, lightX + at, lightY + at, weight]);
        }
      }
    }
  }
  // The step is odd so that it does not keep to one side of the modules.
  const step = 2 * Math.trunc(pairs.length / most / 2) + 1;
  return Float64Array.from(pairs.filter((_, i) => i % step === 0).flat());
};

/** A grid, and how well what is printed on every symbol shows through all of it, from about 0 for no relation to 1. */
export interface Settled {
  readonly grid: Grid;
  readonly score: number;
}

/** What the image is asked at each place of a pair: how light it is there, and to either side of it both ways. */
const LOOKS = [
  [0, 0],
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1]
] as const;
/** The most rounds, unless fewer are asked for. Most are done after four or five. */
const ROUNDS = 12;
/** How far to either side that is, in modules: far while the grid may be half a module off, and then near. */
const REACH = { first: 0.5, least: 0.2, shrink: 0.8 } as const;
/** An improvement that is too small to go on for. */
const LITTLE = 0.004;
/** How cautiously to move: at first, at the least and at the most. */
const CAUTION = { first: 0.01, least: 0.001, most: 100 } as const;

/**
 * Move the camera to where the patterns show best.
 *
 * All pairs of all patterns pull on the same dozen numbers, each by how much of its contrast is missing, up to all of it, so that a glint or a scratch on one pattern does not outvote the others.
 */
export const settle = (
  image: GrayImage,
  start: Grid,
  pairs: Pairs,
  /** Difference in brightness between dark and light. */
  contrast: number,
  /** The most rounds of moving it, the first of which only looks at where it is. */
  rounds = ROUNDS
): Settled => {
  const unknowns = unknownsOf(start.shape);
  const count = unknowns.length;
  const width = count + 1;
  const scale = scaleOf(start);
  // Where on the surface each place is, which moving the camera does not change.
  const places = new Float64Array((pairs.length / PAIR) * 8);
  let weights = 0;
  for (let i = 0, to = 0; i < pairs.length; i += PAIR, to += 8) {
    surfaceAt(start, pairs[i], pairs[i + 1]);
    places.set(POINT, to);
    surfaceAt(start, pairs[i + 2], pairs[i + 3]);
    places.set(POINT, to + 4);
    weights += pairs[i + 4];
  }

  const { data } = image;
  const right = image.width - 1.001;
  const bottom = image.height - 1.001;
  const slopes = new Float64Array(12);
  const slope = new Float64Array(count);
  const looks = new Float64Array(LOOKS.length);
  let best: Settled = { grid: start, score: -Infinity };
  let pull = new Float64Array(0);
  let { grid } = best;
  let caution: number = CAUTION.first;
  let reach: number = REACH.first;

  for (let round = 0; round < rounds; round++) {
    const { camera: c } = grid;
    const equations = new Float64Array(count * width);
    const h = Math.max(0.5, reach * scale);
    let sum = 0;
    for (let i = 0, from = 0; i < pairs.length; i += PAIR, from += 8) {
      slopes.fill(0);
      let difference = 0;
      for (let end = 0; end < 2; end++) {
        const at = from + 4 * end;
        const a = places[at + 1];
        const b = places[at + 2];
        const z = places[at + 3];
        const w = c[8] + c[9] * a + c[10] * b + c[11] * z;
        const x = (c[0] + c[1] * a + c[2] * b + c[3] * z) / w;
        const y = (c[4] + c[5] * a + c[6] * b + c[7] * z) / w;
        // This is where the time goes, so it does what `grayAt` does without a call for each.
        for (let look = 0; look < looks.length; look++) {
          let px = x - 0.5 + h * LOOKS[look][0];
          let py = y - 0.5 + h * LOOKS[look][1];
          if (!(px > 0)) px = 0;
          else if (px > right) px = right;
          if (!(py > 0)) py = 0;
          else if (py > bottom) py = bottom;
          const left = Math.trunc(px);
          const top = Math.trunc(py);
          const fx = px - left;
          const above = top * image.width + left;
          const below = above + image.width;
          const upper = data[above] + (data[above + 1] - data[above]) * fx;
          const lower = data[below] + (data[below + 1] - data[below]) * fx;
          looks[look] = upper + (lower - upper) * (py - top);
        }
        const sign = (end === 0 ? -1 : 1) / contrast;
        difference += sign * looks[0];
        const part = sign / (2 * h * w);
        const alongX = part * (looks[1] - looks[2]);
        const alongY = part * (looks[3] - looks[4]);
        const back = -(alongX * x + alongY * y);
        for (let k = 0; k < 4; k++) {
          const place = places[at + k];
          slopes[k] += alongX * place;
          slopes[4 + k] += alongY * place;
          slopes[8 + k] += back * place;
        }
      }
      const weight = pairs[i + 4];
      sum += weight * Math.max(-1, Math.min(1, difference));
      if (difference >= 1) continue;
      const missing = weight * Math.min(1, 1 - difference);
      for (let k = 0; k < count; k++) slope[k] = slopes[unknowns[k]];
      for (let k = 0; k < count; k++) {
        const weighted = weight * slope[k];
        for (let l = k; l < count; l++) {
          equations[k * width + l] += weighted * slope[l];
        }
        equations[k * width + count] += slope[k] * missing;
      }
    }

    const score = sum / weights;
    const gain = score - best.score;
    if (gain > 0) {
      best = { grid, score };
      if (gain < LITTLE && round > 1) break;
      pull = equations;
      caution = Math.max(CAUTION.least, caution / 5);
      reach = Math.max(REACH.least, reach * REACH.shrink);
    } else {
      caution *= 10;
      if (caution > CAUTION.most) break;
    }

    const damped = pull.slice();
    for (let k = 0; k < count; k++) {
      for (let l = 0; l < k; l++) damped[k * width + l] = damped[l * width + k];
      damped[k * width + k] = damped[k * width + k] * (1 + caution) + 1e-9;
    }
    const by = solve(damped, count);
    if (by === null) break;
    const camera = best.grid.camera.slice();
    for (const [k, unknown] of unknowns.entries()) camera[unknown] += by[k];
    grid = { ...start, camera };
    if (!isInSight(grid)) break;
  }
  return best;
};

/** How far to either side of an edge it is looked for, in modules, and at how many places. */
const BESIDE_EDGE = 0.45;
const ALONG_EDGE = 10;
/** The least of the contrast that has to be there for an edge to count, and how far off one may be, in modules, before it counts for less. */
const CLEAR_EDGE = 0.25;
const FAR_OFF = 0.15;
const EDGE_PASSES = 3;

/** Move a grid once towards where the edges of the patterns are, or return `null` if that leads nowhere. */
const moveToEdges = (
  image: GrayImage,
  grid: Grid,
  pairs: Pairs,
  contrast: number
): Grid | null => {
  const unknowns = unknownsOf(grid.shape);
  const count = unknowns.length;
  const width = count + 1;
  const slopes = new Float64Array(12);
  const equations = new Float64Array(count * width);
  const most = FAR_OFF * scaleOf(grid);
  for (let i = 0; i < pairs.length; i += PAIR) {
    const isAcross = pairs[i + 1] === pairs[i + 3];
    const from = pairs[i + (isAcross ? 0 : 1)];
    const to = pairs[i + (isAcross ? 2 : 3)];
    const along = pairs[i + (isAcross ? 1 : 0)];
    const edge = Math.max(Math.floor(from), Math.floor(to));
    const side = from < to ? BESIDE_EDGE : -BESIDE_EDGE;
    const place = (off: number, beside = 0): Point =>
      isAcross
        ? placeOn(grid, edge + off, along + beside)
        : placeOn(grid, along + beside, edge + off);

    const inDark = place(-side);
    const inLight = place(side);
    const dx = inLight.x - inDark.x;
    const dy = inLight.y - inDark.y;
    const step = 1 / (ALONG_EDGE - 1);
    const dark = grayAt(image, inDark.x, inDark.y);
    const light = grayAt(image, inLight.x, inLight.y);
    if (!(light - dark > CLEAR_EDGE * contrast)) continue;
    let sum = (dark + light) / 2;
    for (let k = 1; k < ALONG_EDGE - 1; k++) {
      const share = k * step;
      sum += grayAt(image, inDark.x + share * dx, inDark.y + share * dy);
    }
    const share = (dark + light - 2 * sum * step) / (2 * (light - dark));
    const off = Math.max(-0.5, Math.min(0.5, share));

    // Along the edge it shows nothing, so only what is square to it counts.
    const before = place(0, -0.2);
    const after = place(0, 0.2);
    const length = Math.hypot(after.x - before.x, after.y - before.y);
    const nx = (after.y - before.y) / length;
    const ny = (before.x - after.x) / length;
    const goal = off * (dx * nx + dy * ny);
    const { x, y } = place(0);
    const { camera: c } = grid;
    const depth = c[8] + c[9] * POINT[1] + c[10] * POINT[2] + c[11] * POINT[3];
    for (let k = 0; k < 4; k++) {
      slopes[k] = (nx * POINT[k]) / depth;
      slopes[4 + k] = (ny * POINT[k]) / depth;
      slopes[8 + k] = -((nx * x + ny * y) * POINT[k]) / depth;
    }
    const weight = pairs[i + 4] * Math.min(1, most / Math.abs(goal));
    for (let k = 0; k < count; k++) {
      const weighted = weight * slopes[unknowns[k]];
      for (let l = 0; l < count; l++) {
        equations[k * width + l] += weighted * slopes[unknowns[l]];
      }
      equations[k * width + count] += weighted * goal;
    }
  }
  for (let k = 0; k < count; k++) {
    equations[k * width + k] = equations[k * width + k] * 1.001 + 1e-9;
  }
  const by = solve(equations, count);
  if (by === null) return null;
  const camera = grid.camera.slice();
  for (const [k, unknown] of unknowns.entries()) camera[unknown] += by[k];
  const moved = { ...grid, camera };
  return isInSight(moved) ? moved : null;
};

/**
 * The same grid, moved to where the edges of the patterns are.
 *
 * In a clear image a grid can be off by a fifth of a module and every module of the patterns still shows in full, so {@link settle} leaves it there. Where nothing is printed at the far corner of a symbol, that puts the corner most of a module off. An edge between a dark and a light module says to a tenth of a pixel where it is: the darker it is between the two on the whole, the farther it lies towards the light one. Again all of them pull on the camera together.
 */
export const settleOnEdges = (
  image: GrayImage,
  start: Grid,
  pairs: Pairs,
  contrast: number,
  passes = EDGE_PASSES
): Grid => {
  let grid = start;
  for (let pass = 0; pass < passes; pass++) {
    const moved = moveToEdges(image, grid, pairs, contrast);
    if (moved === null) break;
    grid = moved;
  }
  return grid;
};

/** Settle a grid that is only sure in one part of the symbol, on that and then on more and more round it. Each of `steps` holds the pairs of the last and those further out. Each step ends on the edges, because what is a little off in one part is far off in the next. `passes` says how often the grid is moved to them. If `expired` turns true, it stops with the step that it is at. */
export const settleOutwards = (
  image: GrayImage,
  start: Grid,
  steps: readonly Pairs[],
  contrast: number,
  expired: () => boolean,
  passes = EDGE_PASSES
): Settled => {
  let settled: Settled = { grid: start, score: 0 };
  for (const pairs of steps) {
    if (expired()) break;
    settled = settle(image, settled.grid, pairs, contrast);
    if (expired()) break;
    const grid = settleOnEdges(image, settled.grid, pairs, contrast, passes);
    settled = { ...settled, grid };
  }
  return settled;
};

/** The farthest that two grids of one size are apart anywhere, in modules. */
export const apart = (one: Grid, other: Grid): number => {
  const { columns, rows } = one;
  let most = 0;
  for (let i = 0; i < 49; i++) {
    const column = (columns * (i % 7)) / 6;
    const row = (rows * Math.trunc(i / 7)) / 6;
    const a = placeOn(one, column, row);
    const b = placeOn(other, column, row);
    most = Math.max(most, Math.hypot(a.x - b.x, a.y - b.y));
  }
  return most / scaleOf(one);
};

/** Ways for a symbol to curve that are on the list, over half a turn. The other half is the same again. */
const WAYS = 16;
/** How tightly it may curve. Two are enough to tell the ways apart by: how deep a symbol bends is for the camera to say, and all that is left for this is how much narrower its modules get towards the ends. */
const TURNS = [0, 1] as const;
/** How tightly it may curve besides, which is only laid for the likeliest way. */
const FINER = [0.5, 0.75] as const;
/** How far apart the ways are that are laid first, and then to either side of the best so far. */
const FIRST = 4;
const BESIDE = [2, 1] as const;
/** Grids that are nowhere farther apart than this, in modules, read the same. */
const SAME = 0.25;

/** Lays one symbol, flat or over a shape, by the same landmarks every time. Returns `null` if it cannot be seen like that. */
export type Layer = (shape: Shape | null) => Settled | null;

/**
 * Lay a symbol over the shapes on the list, and return the grids by how well the patterns show through them, the best first.
 *
 * There can be several layers, when it is open what the landmarks are. All of them are asked for a few ways to curve that are well apart, then the one that laid the best of those for the ways to either side of it, and in the end for the best way curving more and less tightly. Grids that are the same as another that is better, or as one of `known`, are left out. If `expired` turns true, what there is by then has to do.
 */
export const layShapes = (
  layers: readonly Layer[],
  known: readonly Grid[],
  expired: () => boolean
): Settled[] => {
  if (!SHAPES.isOn) return [];
  const laid: Array<Settled & { readonly way: number; readonly lay: Layer }> =
    [];
  let isLate = false;
  const tryOut = (lay: Layer, way: number, turn: number): void => {
    isLate ||= expired();
    if (isLate) return;
    const angle = (way * Math.PI) / WAYS;
    const shape = { across: Math.cos(angle), down: Math.sin(angle), turn };
    const settled = lay(shape);
    if (settled !== null) laid.push({ ...settled, way, lay });
  };

  for (let way = 0; way < WAYS; way += FIRST) {
    for (const turn of TURNS) {
      for (const lay of layers) tryOut(lay, way, turn);
    }
  }
  const byScore = (a: Settled, b: Settled): number => b.score - a.score;
  laid.sort(byScore);
  if (laid.length === 0) return [];
  for (const beside of BESIDE) {
    const [{ lay, way }] = laid;
    for (const turn of TURNS) {
      tryOut(lay, way - beside, turn);
      tryOut(lay, way + beside, turn);
    }
    laid.sort(byScore);
  }
  const [{ lay: suited, way: likeliest }] = laid;
  for (const turn of FINER) tryOut(suited, likeliest, turn);
  laid.sort(byScore);

  const distinct: Settled[] = [];
  for (const { grid, score } of laid) {
    const isSame = (other: Grid): boolean => apart(other, grid) < SAME;
    if (known.some(isSame) || distinct.some((other) => isSame(other.grid))) {
      continue;
    }
    distinct.push({ grid, score });
  }
  return distinct;
};

/** The patterns show this well through a grid that is right in an image with nothing wrong with it. */
const CLEARLY = 0.9;
/** How much better they have to show through one shape than through another for it to be the likelier. */
const BETTER = 0.03;

/** The grid to outline a symbol by that was read through `read`. Error correction makes up for a flat grid on what is not quite flat, and its corners are then modules off, so if the patterns show better through one of the shapes, it is that one. */
export const outlineGrid = (
  layers: readonly Layer[],
  read: Settled,
  expired: () => boolean
): Grid => {
  if (read.score > CLEARLY) return read.grid;
  const best = layShapes(layers, [read.grid], expired).at(0);
  return best !== undefined && best.score > read.score + BETTER
    ? best.grid
    : read.grid;
};
