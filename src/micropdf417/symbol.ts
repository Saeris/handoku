/**
 * Reading a symbol through a grid that was laid over it.
 *
 * There are two ways to. One goes by where bars start and end, which is quick, and is all that most symbols take. The other goes by what each codeword looks like as a whole, and takes blur and grain that have left no edges.
 */

import { placesAlong } from "../pdf417/edges.js";
import { CODEWORDS } from "../pdf417/field.js";
import { MODULES } from "../pdf417/patterns.js";
import {
  edgeReader,
  readEdges,
  softReader,
  type Buffers,
  type Reader
} from "../pdf417/rows.js";
import { blurPatterns, readStrip } from "../pdf417/soft.js";
import { unreadOf } from "../patches.js";
import { GUESS_COST, placeOn } from "../shapes.js";
import type { GrayImage, Point } from "../types.js";
import {
  decodeSized,
  type MicroPdf417DecodeResult
} from "./decode-codewords.js";
import { ROW, type Layout } from "./layout.js";
import { clusterOf, type Parts } from "./sizes.js";

/** Where to read the lines that are averaged into one, as many of them as the row is pixels high. */
const SOFT_LINES = [0, -0.12, 0.12, -0.24, 0.24, -0.36, 0.36];
/** The least places to a module to read a line for its looks at. */
const MIN_DENSITY = 3;

/** What a repair has to leave over in a symbol that is read through a guess, when so many grids have been laid in an image, in bits. Every one is one more chance for a wrong text to come out. {@link GUESS_COST} makes up for the first 64 of them. */
export const costOf = (laid: number): number =>
  Math.max(GUESS_COST, Math.ceil(Math.log2(laid)));

/** The most modules from one point of a line to the next. In between, a module is taken to be as wide as the one before it, and in perspective or round a tube it is not. */
const PIECE = 5;

/** Where along a row the points of a line are, in modules: where the parts of it start, and in between. */
const pointsOf = ({ starts }: Parts): readonly number[] => [
  0,
  ...starts.slice(1).flatMap((end, i) => {
    const start = starts[i];
    const pieces = Math.ceil((end - start) / PIECE);
    return Array.from(
      { length: pieces },
      (_, piece) => start + ((end - start) * (piece + 1)) / pieces
    );
  })
];

/** The lines that go along the rows of a symbol as it is laid. */
interface Lines {
  /** The points on a line so many rows down, for each of `columns`. */
  readonly on: (row: number) => Point[];
  /** Those of the line in the middle of a row and of others beside it. */
  readonly beside: (row: number) => Point[][];
  /** Where the points are, in modules. */
  readonly columns: readonly number[];
  /** Places from each to the next on a line that is read for its looks. */
  readonly steps: readonly number[];
  /** Places to a module on such a line. */
  readonly density: number;
}

const linesOf = ({ plan, grid }: Layout): Lines => {
  const { extent, parts, size } = plan;
  const columns = pointsOf(parts);
  const on = (row: number): Point[] =>
    columns.map((column) => placeOn(grid, column, row * ROW));
  const middle = on(size.rows / 2);
  const last = middle.at(-1) ?? middle[0];
  const length = Math.hypot(last.x - middle[0].x, last.y - middle[0].y);
  const above = placeOn(grid, extent.columns / 2, extent.rows / 2);
  const below = placeOn(grid, extent.columns / 2, extent.rows / 2 + ROW);
  const high = Math.hypot(below.x - above.x, below.y - above.y);
  const beside = SOFT_LINES.slice(0, Math.max(1, Math.round(high)));
  const density = Math.max(MIN_DENSITY, Math.ceil(length / extent.columns));
  return {
    on,
    beside: (row) => beside.map((by) => on(row + by)),
    columns,
    steps: columns.slice(1).map((column, i) => (column - columns[i]) * density),
    density
  };
};

/** Read a line for its edges, and say where they are in modules and not in pixels, going by the grid alone. So a module is as wide at the far end of a codeword as at the near one. */
const openByEdges = (
  image: GrayImage,
  path: readonly Point[],
  columns: readonly number[],
  { isInverted, spread }: Layout,
  buffers: Buffers
): Reader | null => {
  const places = placesAlong(path);
  if (places === null) return null;
  const margin = (3 * places[1]) / columns[1];
  const edges = readEdges(image, path, margin, isInverted, buffers);
  if (edges === null) return null;
  const { at, count } = edges;
  let piece = 1;
  for (let i = 0; i < count; i++) {
    while (piece < places.length - 1 && at[i] > places[piece]) piece++;
    const share =
      (at[i] - places[piece - 1]) / (places[piece] - places[piece - 1]);
    at[i] = columns[piece - 1] + share * (columns[piece] - columns[piece - 1]);
  }
  return edgeReader(edges, spread, buffers.match);
};

/** Blur that codewords are compared with, in modules, and how much wider bars are for it than they should be. One will do for all: what is sharper than this or blurred to nearly twice as much still looks more like itself than like any other codeword. */
const BLUR = { sigma: 0.5, spread: 0 } as const;

let looks: Float32Array | undefined;

/** What codewords look like. It takes several milliseconds to work out, and is the same for all symbols. */
const looksOf = (): Float32Array => {
  looks ??= blurPatterns(BLUR);
  return looks;
};

/** Read a symbol as it is laid, by its edges or by what its codewords look like. */
export const readThrough = (
  image: GrayImage,
  layout: Layout,
  isByLooks: boolean,
  cost: number,
  buffers: Buffers,
  expired: () => boolean
): MicroPdf417DecodeResult | null => {
  const { plan, isInverted } = layout;
  const { size, parts } = plan;
  const { rows, columns } = size;
  const { match, strip } = buffers;
  const { on, beside, columns: points, steps, density } = linesOf(layout);
  // What a line is read into is in modules for edges, and has so many places to a module for looks.
  const unit = isByLooks ? density : 1;
  const open = (row: number): Reader | null => {
    if (!isByLooks) {
      return openByEdges(image, on(row), points, layout, buffers);
    }
    readStrip(image, beside(row), steps, 3 * density, isInverted, strip);
    return softReader(strip, looksOf(), match);
  };

  const read = new Int16Array(rows * columns).fill(-1);
  for (let row = 0; row < rows; row++) {
    if (expired()) return null;
    const reader = open(row + 0.5);
    if (reader === null) continue;
    const cluster = clusterOf(size, row);
    for (const [column, part] of parts.codewords.entries()) {
      const from = parts.starts[part] * unit;
      const place = { from, to: from + MODULES * unit };
      // Edges are matched to the patterns of all clusters, and one that is from another says nothing of this row.
      if (!reader(place, cluster)) continue;
      if (Math.trunc(match.pattern / CODEWORDS) !== cluster) continue;
      read[row * columns + column] = match.pattern % CODEWORDS;
    }
  }
  // What lies over a codeword mostly keeps it from being read at all, so there is no more to be guessed here.
  const codewords = read.map((value) => Math.max(0, value));
  for (const at of unreadOf(read)) codewords[at] = -1;
  return decodeSized(codewords, size, expired, cost);
};
