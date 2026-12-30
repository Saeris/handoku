/**
 * Reading a symbol whose sides have been found.
 *
 * There are two ways to. One goes by where bars start and end, which is quick, and is all that most symbols take. The other goes by what each codeword looks like as a whole, and takes blur and grain that have left no edges.
 */

import { GUESS_COST, placeOn } from "../shapes.js";
import type { GrayImage, Point } from "../types.js";
import { checksOf, type Pdf417DecodeResult } from "./decode-codewords.js";
import { createEdges, lengthOf } from "./edges.js";
import { FarSide } from "./far-side.js";
import { CODEWORDS } from "./field.js";
import type { Guard } from "./finder.js";
import {
  ROW,
  columnsOf,
  layoutsOf,
  lineOn,
  type Corners,
  type Layout
} from "./layout.js";
import { CLUSTERS, MODULES } from "./patterns.js";
import {
  edgeReader,
  openByEdges,
  openByLooks,
  pointAlong,
  readEdges,
  rowOf,
  type Buffers,
  type Line
} from "./rows.js";
import {
  WIDENINGS,
  indicatorAt,
  linesFrom,
  settleGuard,
  surveySides,
  type LineReader,
  type Sides,
  type Span
} from "./sides.js";
import {
  GUARD_LOOKS,
  blurPatterns,
  createStrip,
  locateGuard,
  matchSoft,
  readStrip
} from "./soft.js";
import {
  indicatorOf,
  mapRows,
  type RowMap,
  type Shape,
  type Sighting
} from "./survey.js";
import { Votes, decodeVotes } from "./votes.js";

/** What a symbol says, and where in the image it is. */
export interface Reading {
  readonly payload: Pdf417DecodeResult;
  readonly rows: number;
  readonly columns: number;
  /** Clockwise from where the first row starts, or the other way round if the symbol is mirrored. */
  readonly corners: readonly [Point, Point, Point, Point];
}

/** How far rows may lean from straight across, as a slope, in the first look at a symbol of which one side is known. One codeword is so near that a few will do. */
const LEANS = [0, 0.15, -0.15, 0.3, -0.3];

/** Where in a row to read lines, from its middle. A line that is a quarter off still is in it if the row is not quite where it should be. */
const EDGE_LINES = [0, -0.25, 0.25];
/** Where to read the lines that are averaged into one, as many of them as the row is pixels high. */
const SOFT_LINES = [0, -0.12, 0.12, -0.24, 0.24, -0.36, 0.36];

/** How many more rows to read lines for past either end of the sides, as a share of all there are. */
const PAST_ENDS = 1 / 3;

/** How many lines to read the codewords next to the sides on, for every row, and at the least and the most. */
const SURVEYED = { each: 4, least: 12, most: 72 } as const;

/** The least places to a module to read a line for its looks at. */
const MIN_DENSITY = 3;

/** Ways that a symbol can lie to try before anything else is, which only one with a single side has more of. By looks there is no more than that, because what is not laid well enough for the first few is nearly always read by its edges, if at all. */
const LIKELY = 12;
/** The most to try once nothing likelier has read the symbol. A wide one could lie in more ways than that, but each takes as long to try as it takes to read a flat symbol. */
const UNLIKELY = 100;

/** What a repair has to leave over in a symbol that is read through a guess, when so many grids have been laid over it, in bits. Every one is one more chance for a wrong text to come out. {@link GUESS_COST} makes up for the first 64 of them, and from there on the next one is asked for as much more as there were before it, so that hundreds of them add little. */
export const costOf = (tried: number): number =>
  Math.max(GUESS_COST, Math.ceil(Math.log2(tried)));

/** A symbol to be read, one way or the other. */
export interface SymbolReader {
  /** By where bars start and end. */
  readonly byEdges: () => Reading | null;
  /** The same, laid over the shapes that a label can be bent into. */
  readonly byShapes: () => Reading | null;
  /** By what codewords look like. Several times slower. */
  readonly byLooks: () => Reading | null;
  /** Through what is left of the ways that it can lie, once there is nothing likelier to try. */
  readonly byGuesses: () => Reading | null;
}

const distance = (a: Point, b: Point): number =>
  Math.hypot(b.x - a.x, b.y - a.y);

/** Take on the symbol between two sides. */
export const openSymbol = (
  image: GrayImage,
  sides: Sides,
  expired: () => boolean
): SymbolReader | null => {
  const known = sides.start ?? sides.stop;
  if (known === null) return null;
  const { isInverted } = known;
  const isPair = sides.start !== null && sides.stop !== null;
  const spread =
    sides.start && sides.stop
      ? (sides.start.spread + sides.stop.spread) / 2
      : known.spread;
  const size = 2 * Math.max(image.width, image.height);
  const buffers: Buffers = {
    profile: { length: 0, first: 0, values: new Float32Array(size) },
    edges: createEdges(size),
    strip: createStrip(2 * size),
    match: { pattern: 0, weight: 0 }
  };
  const { match, strip } = buffers;

  /** Grids that were laid over the symbol so far. */
  let laid = 0;

  /** Read a symbol as it is laid, by looks if it is given any. `seen` has where the rows are next to the one side that there is, once that was found out, for each place that it may be in. */
  const readThrough = (
    { plan, grid, isGuess, beside }: Layout,
    looks: Float32Array | null,
    seen: Map<Corners, RowMap | null>
  ): Reading | null => {
    laid++;
    const { shape, ends, extent } = plan;
    const { rows, columns, level } = shape;
    const starts = columnsOf(plan);
    const widths = starts.slice(1).map((start, i) => start - starts[i]);
    const middle = lineOn(grid, starts, extent.rows / 2);
    const length = distance(middle[0], middle.at(-1) ?? middle[0]);
    // What looks no longer than a codeword or so in all has no codewords to read.
    if (!(length > MODULES * (columns + 2))) return null;
    const density = Math.max(MIN_DENSITY, Math.ceil(length / extent.columns));
    const high = distance(
      placeOn(grid, extent.columns / 2, extent.rows / 2),
      placeOn(grid, extent.columns / 2, extent.rows / 2 + ROW)
    );
    const thickness = Math.max(1, Math.round(high));

    /** Open a line, or a piece of it from one of its columns to another. */
    const open = (
      row: number,
      first = 0,
      last = starts.length - 1
    ): Line | null => {
      const some = starts.slice(first, last + 1);
      const path = lineOn(grid, some, row);
      if (looks === null) {
        return openByEdges(image, path, isInverted, spread, buffers);
      }
      const paths = SOFT_LINES.slice(0, thickness).map((by) =>
        by === 0 ? path : lineOn(grid, some, row + by * ROW)
      );
      return openByLooks(
        image,
        paths,
        widths.slice(first, last),
        density,
        isInverted,
        looks,
        buffers
      );
    };

    // Which row each line is in, by the codewords next to the sides.
    const lines = Math.min(
      SURVEYED.most,
      Math.max(SURVEYED.least, SURVEYED.each * rows)
    );
    const surveyed = (isFirst: boolean): RowMap | null => {
      const before = beside && seen.get(beside);
      if (before !== undefined) return before;
      const sightings: Sighting[] = [];
      const from = isFirst ? 0 : starts.length - 3;
      for (let i = 0; i < lines; i++) {
        if (expired()) return null;
        const at = (i + 0.5) / lines;
        const line = open(at * extent.rows, from, from + 2);
        if (line === null) continue;
        const { places, read } = line;
        const place = isFirst
          ? { from: places[1], to: places[2] }
          : { from: places[0], to: places[1] };
        if (read(place, -1)) {
          sightings.push({ at, pattern: match.pattern, weight: match.weight });
        }
      }
      const map = mapRows(sightings);
      if (beside) seen.set(beside, map);
      return map;
    };
    const startRows = ends === `stop` ? null : surveyed(true);
    const stopRows = ends === `start` ? null : surveyed(false);
    // One side can do for both.
    const [firstRows, lastRows] = [
      startRows ?? stopRows,
      stopRows ?? startRows
    ];
    if (firstRows === null || lastRows === null) return null;
    // In a mirrored symbol the last row comes first.
    const isDown = firstRows.rowOf(0) < firstRows.rowOf(1);

    const farSide =
      ends === `both` ? null : new FarSide(columns, ends === `start`);
    const votes = new Votes(rows * columns);
    const spare = checksOf(level) - 2;
    let unread = 0;
    let done = 0;
    /** Where a line is, from 0 to 1. There is one to every row that there should be, as evenly apart as rows are, whether or not that is where they turn out to be. */
    const placeOf = (line: number): number =>
      (isDown ? line + 0.5 : rows - line - 0.5) / rows;
    const rowsAt = (line: number): readonly [least: number, most: number] => {
      const at = placeOf(line);
      const [first, last] = [firstRows.rowOf(at), lastRows.rowOf(at)];
      return [Math.min(first, last), Math.max(first, last)];
    };
    // Where an end of a side is covered, there are more rows past what shows of it. Whether it is does not show, so they are always looked for.
    const past = Math.ceil(rows * PAST_ENDS);
    for (let line = -past; line < rows + past; line++) {
      for (const off of looks === null ? EDGE_LINES : [0]) {
        if (expired()) return null;
        const at = placeOf(line + off);
        const opened = open(at * extent.rows);
        if (opened === null) continue;
        const { places, read, path } = opened;
        const [first, last] = [firstRows.rowOf(at), lastRows.rowOf(at)];
        for (let column = 0; column < starts.length - 2; column++) {
          const place = { from: places[column + 1], to: places[column + 2] };
          const expected =
            first + ((last - first) * column) / Math.max(1, starts.length - 3);
          const cluster = (Math.round(expected) + 2 * CLUSTERS) % CLUSTERS;
          if (!read(place, cluster)) continue;
          const own = rowOf(match, expected);
          if (own < 0 || own >= rows) continue;
          const isIndicator = column === 0 || column > columns;
          if (
            farSide &&
            off === 0 &&
            column <= columns + 1 &&
            (!isIndicator ||
              match.pattern === indicatorOf(shape, own, column === 0))
          ) {
            farSide.add(
              column,
              own,
              place,
              (along) => pointAlong(opened, along),
              path
            );
          }
          if (isIndicator) continue;
          votes.add(
            own * columns + column - 1,
            match.pattern % CODEWORDS,
            match.weight
          );
        }
      }
      // Nothing more is read of the rows that the lines have left behind.
      const behind = Math.min(rows, Math.floor(rowsAt(line)[0]) - 1);
      if (behind <= done) continue;
      unread += votes.unread(done * columns, behind * columns);
      done = behind;
      if (unread > spare) return null;
    }

    const cost = isGuess ? costOf(laid) : 0;
    const payload = decodeVotes(votes, rows * columns, level, expired, cost);
    if (payload === null) return null;
    const spanAt = (row: number): Span => [
      placeOn(grid, 0, firstRows.placeOf(row) * extent.rows),
      placeOn(grid, extent.columns, lastRows.placeOf(row) * extent.rows)
    ];
    const [[topLeft, topRight], [bottomLeft, bottomRight]] = farSide?.edges(
      spanAt,
      rows
    ) ?? [spanAt(-0.5), spanAt(rows - 0.5)];
    return {
      payload,
      rows,
      columns,
      corners: [topLeft, topRight, bottomRight, bottomLeft]
    };
  };

  /** What the codewords next to the sides say, if that is something and the symbol does not read flat. */
  let bent: Shape | null = null;

  /** What is left to try once nothing likelier has read the symbol. */
  const leftovers: Array<() => Reading | null> = [];

  /** Read a symbol through the likeliest ways that it can lie, and leave the others for later. */
  const readAny = (
    from: Sides,
    shape: Shape,
    isBent: boolean,
    looks: Float32Array | null
  ): Reading | null => {
    const seen = new Map<Corners, RowMap | null>();
    const how = { isBent, isBlurred: looks !== null };
    const layouts = layoutsOf(image, from, shape, how, expired);
    const readNext = (most: number): Reading | null => {
      for (let i = 0; i < most; i++) {
        const { value: layout, done } = layouts.next();
        if (done === true || expired()) return null;
        const reading = readThrough(layout, looks, seen);
        if (reading !== null) return reading;
      }
      if (looks === null) leftovers.push(() => readNext(UNLIKELY));
      return null;
    };
    return readNext(LIKELY);
  };

  /** How the codewords next to the sides may lie, the likeliest first. With one side, that is how far the rows lean, and with both, how much wider they look than the patterns do. */
  const ways: ReadonlyArray<readonly [lean: number, widening: number]> = isPair
    ? WIDENINGS.map((widening) => [0, widening])
    : LEANS.map((lean) => [lean, 1]);

  /** Survey the codewords next to the sides, and read a symbol of the shape that they say it has. One side alone can say different things for different ways to lean, of which one is right. */
  const readShapes = (
    from: Sides,
    readBy: (widening: number) => LineReader,
    readShape: (shape: Shape) => Reading | null
  ): Reading | null => {
    const tried = new Set<string>();
    for (const [lean, widening] of ways) {
      if (expired()) return null;
      const read = readBy(widening);
      const survey = surveySides(from, lean, read, match, expired);
      if (survey === null) continue;
      const { rows, columns, level } = survey.shape;
      const key = [rows, columns, level].join(` `);
      if (tried.has(key)) continue;
      tried.add(key);
      const reading = readShape(survey.shape);
      if (reading !== null || isPair) return reading;
    }
    return null;
  };

  const byEdges = (): Reading | null =>
    readShapes(
      sides,
      (widening) => (span, module, isStart) => {
        const edges = readEdges(image, span, 2 * module, isInverted, buffers);
        if (edges === null) return false;
        const place = indicatorAt(span, module, isStart, widening);
        return edgeReader(edges, spread, match)(place, 0);
      },
      (shape) => {
        bent ??= shape;
        return readAny(sides, shape, false, null);
      }
    );

  const byShapes = (): Reading | null =>
    bent && readAny(sides, bent, true, null);

  /** Read a line and those to either side of it, for as far as they are likely to be in the same row, into the strip. */
  const readBeside = (span: Span, module: number): void => {
    const [from, to] = span;
    const length = lengthOf(from, to);
    const x = -(to.y - from.y) / length;
    const y = (to.x - from.x) / length;
    const most = Math.min(2, Math.round(0.8 * known.module));
    const lines = Array.from({ length: 2 * most + 1 }, (_, i): Span => {
      const by = 0.75 * (i - most);
      return [
        { x: from.x + x * by, y: from.y + y * by },
        { x: to.x + x * by, y: to.y + y * by }
      ];
    });
    readStrip(image, lines, [length], 2 * module, isInverted, strip);
  };

  const byLooks = (): Reading | null => {
    const [startLooks, stopLooks] = GUARD_LOOKS;
    // Once along the patterns at the sides, to see where they are and how blurred. Lines straight across bars show them best, whichever way the rows run.
    const scores = new Float64Array(startLooks.looks.length);
    const settled = (guard: Guard | null, other: Guard | null): Guard | null =>
      guard &&
      settleGuard(
        guard,
        linesFrom(guard, other, 0),
        (span, place, isStart) => {
          readBeside(span, (place.to - place.from) / MODULES);
          const guards = isStart ? startLooks : stopLooks;
          return locateGuard(strip, place, guards, scores);
        },
        expired
      );
    const start = settled(sides.start, sides.stop);
    const stop = settled(sides.stop, sides.start);
    const best = Math.max(...scores);
    // What follows is a step of several milliseconds that nothing interrupts.
    if (best <= 0 || expired()) return null;
    const looks = blurPatterns(startLooks.looks[scores.indexOf(best)][0]);

    // And once more for the codewords next to them.
    return readShapes(
      { start, stop },
      (widening) => (span, module, isStart) => {
        readBeside(span, module);
        const place = indicatorAt(span, module, isStart, widening);
        return matchSoft(strip, place, looks, -1, match);
      },
      // A bent symbol takes long this way, and as good as none was read by it that was not by its edges.
      (shape) => readAny({ start, stop }, shape, false, looks)
    );
  };

  const byGuesses = (): Reading | null => {
    for (const read of leftovers.splice(0)) {
      if (expired()) return null;
      const reading = read();
      if (reading !== null) return reading;
    }
    return null;
  };

  return { byEdges, byShapes, byLooks, byGuesses };
};
