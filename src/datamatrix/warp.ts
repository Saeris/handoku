/**
 * Bending a grid to a symbol that is not flat, or was not printed evenly.
 *
 * Four corners place every module of a flat symbol. On a bottle, or off a printer that feeds unsteadily, the modules between them drift by a good part of one. So nodes are spread over the symbol, each is moved to where the modules around it match what has been made of them so far, and the modules are read again. The finder pattern is certain from the start, and what is right spreads inwards from it.
 */

import type { Transform } from "../qr/sample.js";
import type { GrayImage, Point } from "../types.js";
import { brightness, locate } from "./grid.js";
import type { SymbolSize } from "./sizes.js";

/** How far each part of the symbol is from where its corners put it, in modules, at nodes spread evenly over it. */
export interface Warp {
  readonly nodesAcross: number;
  readonly nodesDown: number;
  readonly dx: Float64Array;
  readonly dy: Float64Array;
}

/** Modules between nodes, about. */
const SPACING = 5;
/** Half the side of the square of modules a node is judged by. */
const REACH = 4;
/** Where in a module it is looked at, to either side of the middle. */
const SPREAD = 0.27;
/** How far a node may move in one round, and how hard it is held back. */
const STEP = 0.24;
const SMALLEST_STEP = 0.05;
const LIMIT = 0.6;
const STIFFNESS = 0.1;
/** How much of the way a node is drawn to the middle of its neighbours. */
const SMOOTHING = 0.35;

export const flatWarp = ({
  rows,
  columns
}: Pick<SymbolSize, "rows" | "columns">): Warp => {
  const nodesAcross = Math.max(2, Math.round(columns / SPACING) + 1);
  const nodesDown = Math.max(2, Math.round(rows / SPACING) + 1);
  return {
    nodesAcross,
    nodesDown,
    dx: new Float64Array(nodesAcross * nodesDown),
    dy: new Float64Array(nodesAcross * nodesDown)
  };
};

/** The brightness of a point of the symbol, `x` and `y` in modules, by way of the warp. */
const readerThrough = (
  image: GrayImage,
  { rows, columns }: Pick<SymbolSize, "rows" | "columns">,
  { a11, a12, a13, a21, a22, a23, a31, a32, a33 }: Transform,
  { nodesAcross, nodesDown, dx, dy }: Warp
): ((x: number, y: number) => number) => {
  const cellsAcross = (nodesAcross - 1) / columns;
  const cellsDown = (nodesDown - 1) / rows;
  return (x, y) => {
    const u = Math.min(nodesAcross - 1.001, Math.max(0, x * cellsAcross));
    const v = Math.min(nodesDown - 1.001, Math.max(0, y * cellsDown));
    const i = Math.trunc(u);
    const j = Math.trunc(v);
    const s = u - i;
    const t = v - j;
    const at = j * nodesAcross + i;
    const below = at + nodesAcross;
    const nw = (1 - s) * (1 - t);
    const ne = s * (1 - t);
    const sw = (1 - s) * t;
    const se = s * t;
    const px =
      x + nw * dx[at] + ne * dx[at + 1] + sw * dx[below] + se * dx[below + 1];
    const py =
      y + nw * dy[at] + ne * dy[at + 1] + sw * dy[below] + se * dy[below + 1];
    const w = a13 * px + a23 * py + a33;
    return brightness(
      image,
      (a11 * px + a21 * py + a31) / w,
      (a12 * px + a22 * py + a32) / w
    );
  };
};

/** Average brightness of every module, over the middle of it. */
export const sampleWarped = (
  image: GrayImage,
  size: Pick<SymbolSize, "rows" | "columns">,
  grid: Transform,
  warp: Warp
): Float32Array => {
  const { rows, columns } = size;
  const at = readerThrough(image, size, grid, warp);
  const grays = new Float32Array(rows * columns);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      let sum = 0;
      for (let i = 0; i < 9; i++) {
        sum += at(
          x + 0.25 + 0.25 * (i % 3),
          y + 0.25 + 0.25 * Math.trunc(i / 3)
        );
      }
      grays[y * columns + x] = sum / 9;
    }
  }
  return grays;
};

/** Place nodes again, one at a time, by what is around each. */
const placeNodes = (
  image: GrayImage,
  size: Pick<SymbolSize, "rows" | "columns">,
  grid: Transform,
  warp: Warp,
  /** How light each module should be, from -1 to 1, and NaN for no idea. */
  lightness: Float64Array,
  isWanted: (i: number, j: number) => boolean,
  expired: () => boolean
): Warp | null => {
  const { rows, columns } = size;
  const { nodesAcross, nodesDown } = warp;
  const at = readerThrough(image, size, grid, warp);
  const movedX = warp.dx.slice();
  const movedY = warp.dy.slice();
  const xs: number[] = [];
  const ys: number[] = [];
  const expected: number[] = [];

  /** How well the modules gathered match the image when all are shifted by this much. */
  const match = (dx: number, dy: number): number => {
    let sum = 0;
    let total = 0;
    let squares = 0;
    let cross = 0;
    let own = 0;
    const count = expected.length;
    for (let k = 0; k < count; k++) {
      const gray = at(xs[k] + dx, ys[k] + dy);
      const value = expected[k];
      sum += gray;
      total += value;
      squares += gray * gray;
      own += value * value;
      cross += gray * value;
    }
    const spread = squares - (sum * sum) / count;
    const variety = own - (total * total) / count;
    // Next to no contrast says nothing about where this is.
    if (spread < count || variety <= 0) return 0;
    return (
      (cross - (sum * total) / count) / Math.sqrt(spread * variety) -
      STIFFNESS * (dx * dx + dy * dy)
    );
  };

  for (let j = 0; j < nodesDown; j++) {
    for (let i = 0; i < nodesAcross; i++) {
      if (!isWanted(i, j)) continue;
      if (expired()) return null;
      const column = Math.round((i * columns) / (nodesAcross - 1));
      const row = Math.round((j * rows) / (nodesDown - 1));
      xs.length = 0;
      ys.length = 0;
      expected.length = 0;
      // One module of the quiet zone counts too, because the outer edges are half of what holds the outer nodes.
      const right = Math.min(columns + 1, column + REACH);
      const bottom = Math.min(rows + 1, row + REACH);
      for (let y = Math.max(-1, row - REACH); y < bottom; y++) {
        for (let x = Math.max(-1, column - REACH); x < right; x++) {
          const isOutside = x < 0 || y < 0 || x >= columns || y >= rows;
          const value = isOutside ? 1 : lightness[y * columns + x];
          if (Number.isNaN(value)) continue;
          for (let k = 0; k < 4; k++) {
            xs.push(x + 0.5 + (k % 2 === 0 ? -SPREAD : SPREAD));
            ys.push(y + 0.5 + (k < 2 ? -SPREAD : SPREAD));
            expected.push(value);
          }
        }
      }

      let bestX = 0;
      let bestY = 0;
      let best = match(0, 0);
      for (let step = STEP; step >= SMALLEST_STEP; step /= 2) {
        for (let hasMoved = true; hasMoved;) {
          hasMoved = false;
          for (const [ox, oy] of [
            [step, 0],
            [-step, 0],
            [0, step],
            [0, -step]
          ]) {
            const x = bestX + ox;
            const y = bestY + oy;
            if (Math.abs(x) > LIMIT || Math.abs(y) > LIMIT) continue;
            const score = match(x, y);
            // Asked this way round, a score that is not a number is no improvement, where the other way it would be one for ever.
            if (score > best + 1e-4) {
              best = score;
              bestX = x;
              bestY = y;
              hasMoved = true;
            }
          }
        }
      }
      movedX[j * nodesAcross + i] += bestX;
      movedY[j * nodesAcross + i] += bestY;
    }
  }
  return { nodesAcross, nodesDown, dx: movedX, dy: movedY };
};

/**
 * Fill in a value over the symbol from its values along the four edges, so that each edge keeps its own and what is between them passes from one to the other.
 */
const fill = (
  values: Float64Array,
  nodesAcross: number,
  nodesDown: number
): Float64Array => {
  const last = nodesAcross - 1;
  const lowest = (nodesDown - 1) * nodesAcross;
  return values.map((_, node) => {
    const i = node % nodesAcross;
    const row = node - i;
    const u = i / last;
    const v = row / lowest;
    const down = (1 - v) * values[i] + v * values[lowest + i];
    const across = (1 - u) * values[row] + u * values[row + last];
    const corners =
      (1 - v) * ((1 - u) * values[0] + u * values[last]) +
      v * ((1 - u) * values[lowest] + u * values[lowest + last]);
    return down + across - corners;
  });
};

const EDGE_ROUNDS = 2;
/** How near a boundary has to be to a node, in modules, to have a say in where it is. */
const NEAR = 2.6;

/** Where one module gives way to the next along the alternating edges, in the image, when every one of them was seen: from the left along the top, and from the bottom up the right side. */
export interface EdgeBoundaries {
  readonly top: readonly Point[] | null;
  readonly right: readonly Point[] | null;
}

/** How far the boundaries near a place are from where the grid has them, in modules. */
const drift = (
  offsets: readonly number[],
  /** The place, in modules from where the edge starts. */
  place: number
): number => {
  let sum = 0;
  let weights = 0;
  for (const [i, offset] of offsets.entries()) {
    const weight = Math.max(0, NEAR - Math.abs(i + 1 - place));
    sum += weight * offset;
    weights += weight;
  }
  return weights === 0 ? 0 : sum / weights;
};

/** Start from the boundaries that were counted, which say how the modules are spread along each side however unevenly that is. */
const spreadAlong = (
  { rows, columns }: Pick<SymbolSize, "rows" | "columns">,
  grid: Transform,
  { top, right }: EdgeBoundaries
): Warp => {
  const { nodesAcross, nodesDown } = flatWarp({ rows, columns });
  // A boundary that is nowhere in the symbol says nothing about how far it is from its place.
  const across = (top ?? []).map((point, i) => {
    const found = locate(grid, point);
    return found === null ? 0 : found.x - (i + 1);
  });
  const up = (right ?? []).map((point, i) => {
    const found = locate(grid, point);
    return found === null ? 0 : found.y - (rows - i - 1);
  });
  const dx = new Float64Array(nodesAcross * nodesDown);
  const dy = new Float64Array(nodesAcross * nodesDown);
  for (let node = 0; node < dx.length; node++) {
    const i = node % nodesAcross;
    const j = Math.trunc(node / nodesAcross);
    // The corners were fitted to all of the finder, and stay where they are.
    if (i > 0 && i < nodesAcross - 1) {
      dx[node] = drift(across, (i * columns) / (nodesAcross - 1));
    }
    if (j > 0 && j < nodesDown - 1) {
      dy[node] = drift(up, rows - (j * rows) / (nodesDown - 1));
    }
  }
  return { nodesAcross, nodesDown, dx, dy };
};

/**
 * Bend the grid so that the finder pattern falls where it is printed, going by nothing else. Returns `null` if time runs out.
 *
 * This is what gets a symbol wrapped round a bottle close enough for its data to be made out at all. The solid edges say nothing about where along them a module is, so for that each takes the word of the alternating edge opposite.
 */
export const bendToFinder = (
  image: GrayImage,
  size: Pick<SymbolSize, "rows" | "columns">,
  grid: Transform,
  known: Uint8Array,
  boundaries: EdgeBoundaries,
  expired: () => boolean
): Warp | null => {
  let warp = spreadAlong(size, grid, boundaries);
  const { nodesAcross, nodesDown } = warp;
  const lightness = Float64Array.from(known, (colour) =>
    colour === 2 ? Number.NaN : 1 - 2 * colour
  );
  const isEdge = (i: number, j: number): boolean =>
    i === 0 || j === 0 || i === nodesAcross - 1 || j === nodesDown - 1;
  const lowest = (nodesDown - 1) * nodesAcross;

  for (let round = 0; round < EDGE_ROUNDS; round++) {
    const placed = placeNodes(
      image,
      size,
      grid,
      warp,
      lightness,
      isEdge,
      expired
    );
    if (placed === null) return null;
    const { dx, dy } = placed;
    for (let i = 1; i < nodesAcross - 1; i++) dx[lowest + i] = dx[i];
    for (let j = 1; j < nodesDown - 1; j++) {
      dy[j * nodesAcross] = dy[(j + 1) * nodesAcross - 1];
    }
    warp = {
      nodesAcross,
      nodesDown,
      dx: fill(dx, nodesAcross, nodesDown),
      dy: fill(dy, nodesAcross, nodesDown)
    };
  }
  return warp;
};

/**
 * Bend the grid to what has been made of the modules so far. Returns `null` if time runs out.
 *
 * `soft` is how dark each module seems, and `known` which are certain (1 dark, 0 light, 2 neither).
 */
export const bendToModules = (
  image: GrayImage,
  size: Pick<SymbolSize, "rows" | "columns">,
  grid: Transform,
  warp: Warp,
  soft: Float32Array,
  known: Uint8Array,
  expired: () => boolean
): Warp | null => {
  const placed = placeNodes(
    image,
    size,
    grid,
    warp,
    Float64Array.from(soft, (value, i) =>
      known[i] === 2 ? -Math.tanh(2 * value) : 1 - 2 * known[i]
    ),
    () => true,
    expired
  );
  if (placed === null) return null;

  const { nodesAcross, nodesDown } = placed;
  // Paper bends, it does not jump, so a node that went its own way is brought back towards the line through its neighbours.
  const smooth = (moved: Float64Array): Float64Array =>
    moved.map((value, node) => {
      const i = node % nodesAcross;
      const j = Math.trunc(node / nodesAcross);
      let sum = 0;
      let count = 0;
      if (i > 0 && i < nodesAcross - 1) {
        sum += moved[node - 1] + moved[node + 1];
        count += 2;
      }
      if (j > 0 && j < nodesDown - 1) {
        sum += moved[node - nodesAcross] + moved[node + nodesAcross];
        count += 2;
      }
      return count === 0 ? value : value + SMOOTHING * (sum / count - value);
    });
  return {
    nodesAcross,
    nodesDown,
    dx: smooth(placed.dx),
    dy: smooth(placed.dy)
  };
};
