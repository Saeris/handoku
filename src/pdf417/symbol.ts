/**
 * Reading a symbol whose sides have been found.
 *
 * There are two ways to. One goes by where bars start and end, which is quick, and is all that most symbols take. The other goes by what each codeword looks like as a whole, and takes blur and grain that have left no edges.
 */

import type { GrayImage, Point } from "../types.js";
import type { Place } from "./codeword.js";
import { checksOf, type Pdf417DecodeResult } from "./decode-codewords.js";
import { createEdges, lengthOf } from "./edges.js";
import { FarSide } from "./far-side.js";
import { CODEWORDS } from "./field.js";
import type { Guard } from "./finder.js";
import { MODULES } from "./patterns.js";
import {
  Traces,
  edgeReader,
  flatLayout,
  followRow,
  readEdges,
  softReader,
  type Buffers,
  type Layout,
  type Reader
} from "./rows.js";
import {
  aheadOf,
  indicatorAt,
  linesFrom,
  moduleAlong,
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
import { between, indicatorOf, type Survey } from "./survey.js";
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
/** And how many ways to try once it is known how long they are. Each is a module and a half on from the one before. */
const FINE_LEANS = 41;
/** Modules from a side to the middle of the codeword that says which row it is. */
const TO_INDICATOR = 1.5 * MODULES;

/** Where every row runs. */
type Spans = (row: number) => Span;

/** Every way that rows could run. Two sides settle it, and one leaves it open how far they lean, near to what it was surveyed at. */
const spansOf = (
  { start, stop }: Sides,
  { shape: { columns }, startRows, stopRows }: Survey,
  surveyed: number
): readonly Spans[] => {
  if (start && stop && startRows && stopRows) {
    return [
      (row) => [
        between(start.outer, startRows.placeOf(row)),
        between(stop.outer, stopRows.placeOf(row))
      ]
    ];
  }
  const side = startRows ? start : stop;
  const rows = startRows ?? stopRows;
  if (side === null || rows === null) return [];
  const [a, b] = side.outer;
  const height = Math.hypot(b.x - a.x, b.y - a.y);
  // Room for modules to be larger further on.
  const modules = 1.2 * MODULES * (columns + 4);
  return Array.from({ length: FINE_LEANS }, (_, i) => {
    const off = ((i % 2 === 0 ? 1 : -1) * Math.ceil(i / 2) * 1.5) / modules;
    // It was the codeword next to the side whose row was read, so that is what the line turns about.
    const shift = (off * TO_INDICATOR * side.module) / height;
    return (row: number) =>
      aheadOf(
        side,
        rows.placeOf(row) - shift,
        modules * side.module,
        surveyed + off
      );
  });
};

/** Where in a row to read lines, from its middle. A line that is a quarter off still is in it if the row is not quite where it should be. */
const EDGE_LINES = [0, -0.25, 0.25];
/** Where to read the lines that are averaged into one, as many of them as the row is pixels high. */
const SOFT_LINES = [0, -0.12, 0.12, -0.24, 0.24, -0.36, 0.36];

/** What a survey came to, and how it was made. */
interface Found {
  readonly sides: Sides;
  readonly survey: Survey;
  readonly lean: number;
}

/** What a reading leaves for another to go on. */
interface Findings {
  readonly votes: Votes;
  readonly layout: Layout;
  readonly spans: Spans;
  /** Where rows end on the side that is missing, if one is. */
  readonly farSide: FarSide | null;
}

/** A symbol to be read, one way or the other. */
export interface SymbolReader {
  /** By where bars start and end. */
  readonly byEdges: () => Reading | null;
  /** By what codewords look like. Several times slower. */
  readonly byLooks: () => Reading | null;
}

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
    strip: createStrip(size),
    match: { pattern: 0, weight: 0 }
  };
  const { match, strip } = buffers;

  /** Read all rows, by looks if it is given any. */
  const readRows = (
    { sides: { start, stop }, survey, lean }: Found,
    looks: Float32Array | null,
    learned: Layout | null
  ): Findings | null => {
    const {
      shape: { rows, columns },
      startRows,
      stopRows
    } = survey;
    const ways = spansOf({ start, stop }, survey, lean);
    const layout =
      learned ??
      flatLayout(
        columns,
        start && stop && ways.length === 1 ? start.module / stop.module : 1
      );

    const readRow = (
      spans: Spans,
      row: number,
      off: number,
      give: (column: number, place: Place, at: number, length: number) => void
    ): void => {
      const span = spans(row + off);
      const length = lengthOf(...span);
      if (!(length > MODULES * columns)) return;
      const modules = [
        start && startRows
          ? moduleAlong(start, startRows.placeOf(row), span)
          : 0,
        stop && stopRows ? moduleAlong(stop, stopRows.placeOf(row), span) : 0
      ] as const;
      const margin = 3 * Math.max(...modules);
      let read: Reader;
      if (looks === null) {
        const edges = readEdges(image, span, margin, isInverted, buffers);
        if (edges === null) return;
        read = edgeReader(edges, spread, match);
      } else {
        const [a] = spans(row);
        const [b] = spans(row + 1);
        const height = Math.round(Math.hypot(b.x - a.x, b.y - a.y));
        readStrip(
          image,
          SOFT_LINES.slice(0, Math.max(1, height)).map((by) => spans(row + by)),
          length,
          margin,
          isInverted,
          strip
        );
        read = softReader(strip, looks, match);
      }
      followRow(
        layout,
        learned !== null,
        modules,
        length,
        row,
        read,
        match,
        (column, place, at) => {
          give(column, place, at, length);
        }
      );
    };

    // Rows run the way that has the most codewords where they belong.
    let spans = ways.at(0);
    if (spans === undefined) return null;
    let most = 0;
    const scoreOf = (way: Spans): number => {
      const seen = { weight: 0 };
      const count = (row: number, _: number, __: Place, at: number): void => {
        if (at === row) seen.weight += match.weight;
      };
      for (let row = 0; row < rows; row += Math.ceil(rows / 10)) {
        if (expired()) break;
        readRow(way, row, 0, count.bind(null, row));
      }
      return seen.weight;
    };
    for (const way of ways.length > 1 ? ways : []) {
      if (expired()) return null;
      const score = scoreOf(way);
      if (score > most) {
        most = score;
        spans = way;
      }
    }

    const farSide =
      ways.length > 1 ? new FarSide(columns, startRows !== null) : null;
    const votes = new Votes(rows * columns);
    const traces = new Traces(columns);
    for (let row = -1; row <= rows; row++) {
      for (const off of looks === null ? EDGE_LINES : [0]) {
        if (expired()) return null;
        readRow(spans, row, off, (column, { from, to }, at, length) => {
          if (off === 0) {
            traces.add(column, from / length);
            traces.add(column + 1, to / length);
          }
          if (at < 0 || at >= rows) return;
          const isIndicator = column === 0 || column > columns;
          if (
            off === 0 &&
            (!isIndicator ||
              match.pattern === indicatorOf(survey.shape, at, column === 0))
          ) {
            farSide?.add(column, at, { from, to }, spans(row), length);
          }
          if (isIndicator) return;
          votes.add(
            at * columns + column - 1,
            match.pattern % CODEWORDS,
            match.weight
          );
        });
      }
    }
    return { votes, layout: traces.correct(layout), spans, farSide };
  };

  /** What was read, if it decodes. */
  const settle = (
    { survey: { shape } }: Found,
    { votes, spans, farSide }: Findings
  ): Reading | null => {
    const { rows, columns, level } = shape;
    const payload = decodeVotes(votes, rows * columns, level, expired);
    if (payload === null) return null;
    const [[topLeft, topRight], [bottomLeft, bottomRight]] = farSide?.edges(
      spans,
      rows
    ) ?? [spans(-0.5), spans(rows - 0.5)];
    return {
      payload,
      rows,
      columns,
      corners: [topLeft, topRight, bottomRight, bottomLeft]
    };
  };

  /** What reading by edges found, for reading by looks to start from. */
  let sharp: Found | null = null;
  let findings: Findings | null = null;

  const readIndicator: LineReader = (span, module, isStart) => {
    const edges = readEdges(image, span, 2 * module, isInverted, buffers);
    if (edges === null) return false;
    const place = indicatorAt(span, module, isStart);
    return edgeReader(edges, spread, match)(place, isStart, 0);
  };

  const byEdges = (): Reading | null => {
    for (const lean of isPair ? [0] : LEANS) {
      const survey = surveySides(sides, lean, readIndicator, match, expired);
      if (survey === null) continue;
      sharp = { sides, survey, lean };
      findings = readRows(sharp, null, null);
      return findings && settle(sharp, findings);
    }
    return null;
  };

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
    readStrip(image, lines, length, 2 * module, isInverted, strip);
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

    for (const lean of isPair ? [0] : LEANS) {
      // And once more for the codewords next to them.
      const survey = surveySides(
        { start, stop },
        lean,
        (span, module, isStart) => {
          readBeside(span, module);
          const place = indicatorAt(span, module, isStart);
          return matchSoft(strip, place, looks, -1, match);
        },
        match,
        expired
      );
      const found = survey && { sides: { start, stop }, survey, lean };
      for (const one of [sharp, found]) {
        if (one === null) continue;
        const { rows, columns, level } = one.survey.shape;
        const learned =
          sharp?.survey.shape.columns === columns ? findings?.layout : null;
        let layout = learned ?? null;
        for (const isLast of [false, true]) {
          const soft = readRows(one, looks, layout);
          const reading = soft && settle(one, soft);
          if (reading !== null) return reading;
          // Once most codewords were read, they tell better where they all are than what this went by.
          const unread = soft?.votes.unread(rows * columns) ?? Infinity;
          if (isLast || unread > checksOf(level) / 4) break;
          layout = soft?.layout ?? null;
        }
      }
      if (found !== null) return null;
    }
    return null;
  };

  return { byEdges, byLooks };
};
