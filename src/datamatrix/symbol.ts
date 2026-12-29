/**
 * From two solid edges to a decoded symbol.
 *
 * The alternating edges opposite them give the size and place the far corner. The grid through all four corners is then fitted to everything the size alone says is printed, and decoded only if those modules read as they should.
 */

import { softModules } from "../qr/soft-modules.js";
import { readEachWay, shareWrong, type Leftovers } from "../readings.js";
import type { Attempts } from "../patches.js";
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
import { bendToFinder, bendToModules, flatWarp, sampleWarped } from "./warp.js";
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
  expired: () => boolean,
  attempts?: Attempts
): DataMatrixDecodeResult | null =>
  decodeModules(
    Uint8Array.from(soft, (value) => (value > 0 ? 1 : 0)),
    size,
    { attempts, expired }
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

/** How dark each module seems, and the share of the finder that seems wrong. */
interface Attempt {
  readonly soft: Float32Array;
  readonly wrong: number;
}

/** Rounds of bending the grid to a symbol that would not read flat, and the share of the finder that may be wrong for it to be worth that. */
const MAX_BENDS = 4;
const MAX_BENT = 0.3;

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
  const [topLeft, topRight, bottomRight, bottomLeft] = fit.corners;
  const known = knownModules(size);

  const corners: Corners = isMirrored
    ? [topLeft, bottomLeft, bottomRight, topRight]
    : [topLeft, topRight, bottomRight, bottomLeft];
  const leaveSoft = (soft: Float32Array, found: Corners): void => {
    const wrong = shareWrong(soft, known);
    if (wrong > MAX_WRONG) return;
    leftovers.leave(wrong, (attempts, isLate) => {
      const payload = decodeSoft(soft, size, isLate, attempts);
      return payload && { payload, corners: found };
    });
  };

  /** Read the modules under a grid, keeping what came nearest to a symbol for later. */
  let likeliest: Attempt | null = null;
  const attempt = (grays: Float32Array): DataMatrixDecodeResult | null =>
    readEachWay(
      grays,
      {
        judge: (seen) => judgeModules(seen, size),
        sharpen: (plain) => sharpen(plain, known, size.columns),
        decode: (soft) => {
          const wrong = shareWrong(soft, known);
          if (likeliest === null || wrong < likeliest.wrong) {
            likeliest = { soft, wrong };
          }
          return wrong > MAX_WRONG ? null : decodeSoft(soft, size, expired);
        },
        leave: (soft) => leaveSoft(soft, corners)
      },
      expired
    );

  let warp = flatWarp(size);
  let payload = attempt(sampleWarped(image, size, fit.grid, warp));
  // Something that lies over a symbol leaves the grid as good as it was, and bending that takes longer than this.
  const covered = payload === null ? leftovers.retry(expired, 1) : null;
  if (covered !== null) return covered;
  for (let round = 0; round < MAX_BENDS; round++) {
    const best = likeliest as Attempt | null;
    if (payload !== null || best === null || best.wrong > MAX_BENT) break;
    const bent =
      round === 0
        ? bendToFinder(
            image,
            size,
            fit.grid,
            known,
            {
              top: allOf(
                fitted.isMirrored
                  ? fitted.edges.fromSecond
                  : fitted.edges.fromFirst,
                size.columns
              ),
              right: allOf(
                fitted.isMirrored
                  ? fitted.edges.fromFirst
                  : fitted.edges.fromSecond,
                size.rows
              )
            },
            expired
          )
        : bendToModules(image, size, fit.grid, warp, best.soft, known, expired);
    if (bent === null) return null;
    warp = bent;
    payload = attempt(sampleWarped(image, size, fit.grid, warp));
  }
  if (payload !== null) return { payload, corners };

  // A mirrored rectangle shows itself by lying the wrong way round, but a mirrored square has the finder it always had. It gets one try, since each is another chance of reading something that is not there.
  const best = likeliest as Attempt | null;
  if (best === null || best.wrong > MAX_WRONG) return null;
  if (size.rows !== size.columns) return null;
  const flipped = flip(best.soft, size.rows);
  const flippedCorners: Corners = [bottomRight, bottomLeft, topLeft, topRight];
  const mirrored = decodeSoft(flipped, size, expired);
  if (mirrored !== null) {
    return { payload: mirrored, corners: flippedCorners };
  }
  leaveSoft(flipped, flippedCorners);
  return null;
};
