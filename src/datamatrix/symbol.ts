/**
 * From two solid edges to a decoded symbol.
 *
 * The alternating edges opposite them give the size and place the far corner. The grid through all four corners is then fitted to everything the size alone says is printed, and decoded only if those modules read as they should.
 */

import { softModules } from "../qr/soft-modules.js";
import { shareWrong, type Leftovers } from "../readings.js";
import type { Attempts } from "../patches.js";
import {
  GUESS_COST,
  gridThrough,
  layShapes,
  outlineGrid,
  pairsOf,
  placeOn,
  sampleGrid,
  settle,
  settleOutwards,
  type Grid,
  type Landmark,
  type Layer,
  type Pairs
} from "../shapes.js";
import type { GrayImage, Point } from "../types.js";
import { decodeModules, type DataMatrixDecodeResult } from "./decode-matrix.js";
import type { Legs } from "./finder.js";
import {
  brightness,
  knownModules,
  placeGrid,
  settleGrid,
  type Corners,
  type Fit
} from "./grid.js";
import { sharpen } from "./sharpen.js";
import type { SymbolSize } from "./sizes.js";
import { followTiming, type TimingEdge } from "./timing.js";

/** A symbol that was read, and where it is. */
export interface Reading {
  readonly payload: DataMatrixDecodeResult;
  /** The outer corners, clockwise as seen in the image from the symbol's own top left. */
  readonly corners: Corners;
}

/** Least difference in brightness between a leg and the margin beside it. */
const MIN_CONTRAST = 6;
/** Sizes to fit a grid for. The count along the edges is exact when they are clean, and off by a few when they are not. */
const MAX_FITS = 4;
/** Agreement with the fixed pattern at which no other size needs trying, and below which there is no symbol. */
const CLEAR_FIT = 0.85;
const MIN_FIT = 0.38;
/** The most that agreement is expected to gain from settling a grid that is roughly in place. A size that would need more to win is left there. */
const MOST_GAIN = 0.15;
/** The share of the finder's modules, solid and alternating, that may read as the wrong colour: 4 of the 36 in a 10x10, 11 of the 92 in a 24x24. */
const MAX_WRONG = 0.12;
/** The same through a bent grid: one of the 36, and 4 of the 92. The best of many grids makes some of what is wrong look right, a solid line where an alternating edge belongs among it. */
const MAX_WRONG_BENT = 0.05;

const distance = (a: Point, b: Point): number =>
  Math.hypot(b.x - a.x, b.y - a.y);

/** How much lighter the outside of the legs is than the inside: the median along both. */
const contrastOf = (
  image: GrayImage,
  { corner, first, second, module }: Legs
): number => {
  const differences: number[] = [];
  for (const [end, other] of [
    [first, second],
    [second, first]
  ]) {
    const scale = module / distance(corner, other);
    const dx = (other.x - corner.x) * scale;
    const dy = (other.y - corner.y) * scale;
    for (let i = 1; i < 12; i++) {
      const x = corner.x + ((end.x - corner.x) * i) / 12;
      const y = corner.y + ((end.y - corner.y) * i) / 12;
      differences.push(
        brightness(image, x - 0.6 * dx, y - 0.6 * dy) -
          brightness(image, x + 0.5 * dx, y + 0.5 * dy)
      );
    }
  }
  differences.sort((a, b) => a - b);
  return differences[differences.length >> 1];
};

/** The alternating edges, named by the leg they start from. */
interface Edges {
  readonly fromFirst: TimingEdge | null;
  readonly fromSecond: TimingEdge | null;
}

/** The more telling of two readings of one edge. */
const better = (
  a: TimingEdge | null,
  b: TimingEdge | null
): TimingEdge | null => {
  if (a === null || b === null) return a ?? b;
  if (a.isWhole !== b.isWhole) return a.isWhole ? a : b;
  return b.modules > a.modules ? b : a;
};

const followEdges = (
  image: GrayImage,
  { corner, first, second, module }: Legs,
  contrast: number,
  expired: () => boolean
): Edges => {
  const followFirst = (size: number): TimingEdge | null =>
    followTiming(image, corner, first, second, size, contrast, expired);
  const followSecond = (size: number): TimingEdge | null =>
    followTiming(image, corner, second, first, size, contrast, expired);

  const fromFirst = followFirst(module);
  const fromSecond = followSecond(module);
  // An edge that was followed to its end says how large a module is far better than the thickness of a leg does.
  if (fromFirst?.isWhole === true && fromSecond?.isWhole !== true) {
    const measured = distance(corner, second) / fromFirst.modules;
    return {
      fromFirst,
      fromSecond: better(fromSecond, followSecond(measured))
    };
  }
  if (fromSecond?.isWhole === true && fromFirst?.isWhole !== true) {
    const measured = distance(corner, first) / fromSecond.modules;
    return { fromFirst: better(fromFirst, followFirst(measured)), fromSecond };
  }
  return { fromFirst, fromSecond };
};

/** Where two lines cross, each through two points. */
const crossing = (
  [a, b]: readonly [Point, Point],
  [c, d]: readonly [Point, Point]
): Point | null => {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const cdx = d.x - c.x;
  const cdy = d.y - c.y;
  const denominator = abx * cdy - aby * cdx;
  if (Math.abs(denominator) < 1e-6) return null;
  const t = ((c.x - a.x) * cdy - (c.y - a.y) * cdx) / denominator;
  return { x: a.x + t * abx, y: a.y + t * aby };
};

/** The corner that nothing solid reaches: where the outsides of the alternating edges meet, or for want of one of those, where a flat symbol would have it. */
const farCorner = (
  { corner, first, second, module }: Legs,
  { fromFirst, fromSecond }: Edges
): Point => {
  const flat = {
    x: first.x + second.x - corner.x,
    y: first.y + second.y - corner.y
  };
  const outside = (edge: TimingEdge | null, start: Point): [Point, Point] => {
    if (edge === null) return [start, flat];
    // The edge was followed along its middle, half a module in.
    const scale = (0.5 * module) / distance(corner, start);
    const dx = (start.x - corner.x) * scale;
    const dy = (start.y - corner.y) * scale;
    const from = edge.boundaries[0];
    const to = edge.boundaries.at(-1) ?? from;
    return [
      { x: from.x + dx, y: from.y + dy },
      { x: to.x + dx, y: to.y + dy }
    ];
  };
  return (
    crossing(outside(fromFirst, first), outside(fromSecond, second)) ?? flat
  );
};

interface Candidate {
  readonly size: SymbolSize;
  /** The rows run along the first leg in a symbol as printed, and along the second in the mirror image of a rectangle. For a square there is no telling yet. */
  readonly isMirrored: boolean;
  readonly distance: number;
}

/** The most one edge can count against a size, so that a right count of the other outweighs a wrong one of this. */
const MAX_OFF = 3;

/** How far a count along an edge is from what a size would have there. */
const off = (modules: number, edge: TimingEdge | null): number => {
  if (edge === null) return 2;
  const short = modules - edge.modules;
  // An edge that was lost part of the way along says only that there are at least so many.
  return edge.isWhole || short < 0
    ? Math.min(MAX_OFF, Math.abs(short))
    : Math.min(MAX_OFF, short * 0.4);
};

/** The sizes that go with what was counted, the nearest first. */
const likelySizes = (
  sizes: readonly SymbolSize[],
  { fromFirst, fromSecond }: Edges,
  { corner, first, second }: Legs
): Candidate[] => {
  const ratio = distance(corner, first) / distance(corner, second);
  const found: Candidate[] = [];
  for (const size of sizes) {
    for (const isMirrored of size.rows === size.columns
      ? [false]
      : [false, true]) {
      const alongFirst = isMirrored ? size.columns : size.rows;
      const alongSecond = isMirrored ? size.rows : size.columns;
      // Perspective foreshortens one side against the other, up to about a half.
      const skew = Math.abs(Math.log((ratio * alongSecond) / alongFirst));
      if (skew > 0.8) continue;
      // Each leg is as long as the alternating edge that starts from the other one's end.
      const distanceOff =
        off(alongFirst, fromSecond) + off(alongSecond, fromFirst) + 2 * skew;
      if (distanceOff < 6) {
        found.push({ size, isMirrored, distance: distanceOff });
      }
    }
  }
  return found.toSorted((a, b) => a.distance - b.distance);
};

/** How dark each module is against its surroundings. A rectangle is repeated until it is as tall as it is wide, because that is the shape `softModules` takes. */
const judgeModules = (
  grays: Float32Array,
  { rows, columns }: SymbolSize
): Float32Array => {
  if (rows === columns) return softModules(grays, rows);
  const square = new Float32Array(columns * columns);
  for (let i = 0; i < square.length; i++) square[i] = grays[i % grays.length];
  return softModules(square, columns).slice(0, grays.length);
};

/** Flip a square over the diagonal from bottom left to top right, which leaves its finder pattern where it was. */
const flip = (soft: Float32Array, side: number): Float32Array => {
  const out = new Float32Array(soft.length);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      out[(side - 1 - x) * side + (side - 1 - y)] = soft[y * side + x];
    }
  }
  return out;
};

/** Read modules by their colours, and, if there are `attempts`, as if something lay over the symbol. */
const decodeSoft = (
  soft: Float32Array,
  size: SymbolSize,
  cost: number,
  expired: () => boolean,
  attempts?: Attempts
): DataMatrixDecodeResult | null =>
  decodeModules(
    Uint8Array.from(soft, (value) => (value > 0 ? 1 : 0)),
    size,
    { attempts, cost, expired }
  );

/** A size with the grid that suits it, and the edges that led to it. */
interface Fitted extends Candidate {
  readonly fit: Fit;
  readonly edges: Edges;
}

/** The boundaries along an edge, if all of them were seen. */
const allOf = (
  edge: TimingEdge | null,
  modules: number
): readonly Point[] | null =>
  edge?.isWhole === true && edge.boundaries.length === modules - 1
    ? edge.boundaries
    : null;

/** Fit a grid for each likely size and keep the one that shows best. */
const fitGrid = (
  image: GrayImage,
  legs: Legs,
  sizes: readonly SymbolSize[],
  contrast: number,
  expired: () => boolean
): Fitted | null => {
  const edges = followEdges(image, legs, contrast, expired);
  // Of the symbols read while this was written, every one had an edge that could be followed to its end, and half of what was not a symbol had none.
  if (edges.fromFirst?.isWhole !== true && edges.fromSecond?.isWhole !== true) {
    return null;
  }
  const { corner, first, second } = legs;
  const far = farCorner(legs, edges);

  const placed: Fitted[] = [];
  for (const candidate of likelySizes(sizes, edges, legs).slice(0, MAX_FITS)) {
    if (expired()) return null;
    const corners: Corners = candidate.isMirrored
      ? [second, far, first, corner]
      : [first, far, second, corner];
    const fit = placeGrid(image, candidate.size, corners, contrast, expired);
    if (fit === null) continue;
    placed.push({ ...candidate, fit, edges });
    if (fit.score > CLEAR_FIT) break;
  }
  placed.sort((a, b) => b.fit.score - a.fit.score);

  let best: Fitted | null = null;
  for (const candidate of placed) {
    if (expired()) return null;
    const least = Math.max(MIN_FIT, best?.fit.score ?? 0);
    if (candidate.fit.score + MOST_GAIN < least) break;
    const fit = settleGrid(
      image,
      candidate.size,
      candidate.fit,
      contrast,
      expired
    );
    if (fit === null || (best !== null && fit.score <= best.fit.score)) {
      continue;
    }
    best = { ...candidate, fit };
    if (fit.score > CLEAR_FIT) break;
  }
  return best === null || best.fit.score < MIN_FIT ? null : best;
};

/** The modules under a grid by how dark each seems, and the share of the finder that seems wrong. */
interface Attempt {
  readonly soft: Float32Array;
  readonly wrong: number;
  readonly grid: Grid;
}

/** Bent grids to read a symbol through that would not read flat, and the share of the finder that may be wrong in the flat one for it to be worth that. */
const MOST_BENT = 4;
const MAX_BENT = 0.3;
/** How well what is printed on every symbol has to show through a bent grid for it to be read. */
const MIN_SHOWN = 0.4;
/** The most pairs a grid is settled on. */
const MOST_PAIRS = 400;

const PAIRS = new Map<SymbolSize, Pairs>();
const pairsFor = (size: SymbolSize): Pairs => {
  const made = PAIRS.get(size);
  if (made !== undefined) return made;
  const { columns, rows } = size;
  const known = knownModules(size);
  const pairs = pairsOf(
    size,
    // Every symbol has a quiet zone, and half of what holds the solid edges is that it is light.
    (x, y) =>
      x < 0 || y < 0 || x >= columns || y >= rows ? 0 : known[y * columns + x],
    MOST_PAIRS
  );
  PAIRS.set(size, pairs);
  return pairs;
};

/** Lays a symbol by its corners and by where one module gives way to the next along the alternating edges, which says how it is spread along each side. */
const createLayer = (
  image: GrayImage,
  { size, isMirrored, fit, edges }: Fitted,
  contrast: number,
  expired: () => boolean
): Layer => {
  const { columns, rows } = size;
  const { fromFirst, fromSecond } = edges;
  const top = allOf(isMirrored ? fromSecond : fromFirst, columns) ?? [];
  const right = allOf(isMirrored ? fromFirst : fromSecond, rows) ?? [];
  const [topLeft, topRight, bottomRight, bottomLeft] = fit.corners;
  const landmarks: Landmark[] = [
    { column: 0, row: 0, ...topLeft },
    { column: columns, row: 0, ...topRight },
    { column: columns, row: rows, ...bottomRight },
    { column: 0, row: rows, ...bottomLeft },
    // Each was followed along the middle of its modules, the one on the right from the bottom up.
    ...top.map((at, i) => ({ column: i + 1, row: 0.5, ...at })),
    ...right.map((at, i) => ({
      column: columns - 0.5,
      row: rows - i - 1,
      ...at
    }))
  ];
  return (shape) => {
    const grid = gridThrough(image, size, shape, landmarks);
    return (
      grid && settleOutwards(image, grid, [pairsFor(size)], contrast, expired)
    );
  };
};

/** Read the symbol that has these legs, or return `null` if they are not a symbol's or it is past reading. */
export const readSymbol = (
  image: GrayImage,
  legs: Legs,
  sizes: readonly SymbolSize[],
  leftovers: Leftovers<Reading>,
  expired: () => boolean
): Reading | null => {
  const contrast = contrastOf(image, legs);
  if (contrast < MIN_CONTRAST) return null;
  const fitted = fitGrid(image, legs, sizes, contrast, expired);
  if (fitted === null || expired()) return null;

  const { size, isMirrored, fit } = fitted;
  const { columns, rows } = size;
  const [topLeft, topRight, bottomRight, bottomLeft] = fit.corners;
  const known = knownModules(size);
  const flat = gridThrough(image, size, null, [
    { column: 0, row: 0, ...topLeft },
    { column: columns, row: 0, ...topRight },
    { column: columns, row: rows, ...bottomRight },
    { column: 0, row: rows, ...bottomLeft }
  ]);
  if (flat === null) return null;

  /** The corners of a symbol read through this grid, or of its mirror image, which has its own top left where the grid has its bottom right. */
  const outline = (
    grid: Grid,
    isFlipped: boolean,
    isLate: () => boolean
  ): Corners => {
    const layer = createLayer(image, fitted, contrast, isLate);
    const shown =
      grid === flat
        ? outlineGrid(
            [layer],
            settle(image, flat, pairsFor(size), contrast),
            isLate
          )
        : null;
    // Where it is flat, the corners were moved one by one to where the patterns show best.
    const seen = shown?.shape ? shown : grid;
    const a = placeOn(seen, 0, 0);
    const b = placeOn(seen, columns, 0);
    const c = placeOn(seen, columns, rows);
    const d = placeOn(seen, 0, rows);
    if (isFlipped) return [c, d, a, b];
    return isMirrored ? [a, d, c, b] : [a, b, c, d];
  };

  /** Read modules that were taken through a grid, or keep them for later. */
  const readModules = (
    { soft, wrong, grid }: Attempt,
    isFlipped: boolean,
    cost: number,
    kept: Leftovers<Reading>,
    isLate: () => boolean
  ): Reading | null => {
    if (wrong > (cost === 0 ? MAX_WRONG : MAX_WRONG_BENT)) return null;
    const read = (
      isOver: () => boolean,
      attempts?: Attempts
    ): Reading | null => {
      const payload = decodeSoft(soft, size, cost, isOver, attempts);
      return payload && { payload, corners: outline(grid, isFlipped, isOver) };
    };
    const reading = read(isLate);
    if (reading === null) {
      kept.leave(wrong, (attempts, isOver) => read(isOver, attempts));
    }
    return reading;
  };

  /** Read a symbol through each of these grids until one reads, and then through the best as a mirror image. */
  const readThrough = (
    grids: readonly Grid[],
    cost: number,
    kept: Leftovers<Reading>,
    isLate: () => boolean
  ): { readonly reading: Reading | null; readonly wrong: number } => {
    const attempts: Attempt[] = [];
    for (const grid of grids) {
      if (isLate()) break;
      const plain = judgeModules(sampleGrid(image, grid), size);
      for (const isSharpened of [false, true]) {
        if (isLate()) break;
        const soft = isSharpened ? sharpen(plain, known, columns) : plain;
        const attempt = { soft, wrong: shareWrong(soft, known), grid };
        const reading = readModules(attempt, false, cost, kept, isLate);
        if (reading !== null) return { reading, wrong: attempt.wrong };
        attempts.push(attempt);
      }
    }
    if (attempts.length === 0) return { reading: null, wrong: 1 };

    // A mirrored rectangle shows itself by lying the wrong way round, but a mirrored square has the finder it always had. It gets one try, since each is another chance of reading something that is not there.
    const [best] = attempts.toSorted((a, b) => a.wrong - b.wrong);
    if (rows !== columns || isLate()) {
      return { reading: null, wrong: best.wrong };
    }
    const mirrored = { ...best, soft: flip(best.soft, rows) };
    return {
      reading: readModules(mirrored, true, cost, kept, isLate),
      wrong: best.wrong
    };
  };

  const { reading, wrong } = readThrough([flat], 0, leftovers, expired);
  if (reading === null && wrong <= MAX_BENT) {
    leftovers.bend((kept, isLate) => {
      const layer = createLayer(image, fitted, contrast, isLate);
      const bent = layShapes(flat, [layer], [flat], isLate)
        .filter(({ score }) => score >= MIN_SHOWN)
        .slice(0, MOST_BENT)
        .map(({ grid }) => grid);
      return readThrough(bent, GUESS_COST, kept, isLate).reading;
    });
  }
  return reading;
};
